"""Minimal Groq Chat Completions client used by /api/explain."""

from __future__ import annotations

from collections import OrderedDict

import httpx

GROQ_URL = "https://api.groq.com/openai/v1/chat/completions"
TIMEOUT_SECONDS = 15.0
CACHE_SIZE = 500

SYSTEM_PROMPT = (
    "You help everyday online shoppers understand manipulative website design (dark patterns). "
    "You receive a piece of text a detector flagged on a web page, the dark-pattern category, and "
    "the detector's reason. Reply in 1 to 3 short, plain sentences: explain why this wording may "
    "pressure or mislead the shopper, and say what they should check before acting (for example "
    "the real final price, whether the timer or stock claim is genuine, or whether a guest option "
    "exists). If the text looks legitimate, say so plainly. No preamble, no markdown, no lists."
)

CATEGORY_NAMES = {
    "fake_urgency": "Fake Urgency",
    "scarcity": "Scarcity",
    "confirmshaming": "Confirmshaming",
    "hidden_costs": "Hidden Costs",
    "forced_action": "Forced Action",
}


class GroqError(Exception):
    """Raised when Groq returns an error or an unusable response."""


_cache: OrderedDict[tuple[str, str, str, str], str] = OrderedDict()


def _cache_get(key: tuple[str, str, str, str]) -> str | None:
    value = _cache.get(key)
    if value is not None:
        _cache.move_to_end(key)
    return value


def _cache_put(key: tuple[str, str, str, str], value: str) -> None:
    _cache[key] = value
    _cache.move_to_end(key)
    while len(_cache) > CACHE_SIZE:
        _cache.popitem(last=False)


def _error_message(response: httpx.Response) -> str:
    try:
        body = response.json()
        message = body.get("error", {}).get("message") if isinstance(body, dict) else None
    except ValueError:
        message = None
    return message or response.text[:200] or response.reason_phrase


async def explain(api_key: str, model: str, category: str, text: str, reason: str) -> str:
    key = (model, category, text, reason)
    cached = _cache_get(key)
    if cached is not None:
        return cached

    user_message = (
        f"Category: {CATEGORY_NAMES.get(category, category)}\n"
        f"Flagged text: \"{text}\"\n"
        f"Detector reason: {reason or 'n/a'}"
    )
    payload = {
        "model": model,
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": user_message},
        ],
        "temperature": 0.3,
        "max_completion_tokens": 400,
    }
    if model.startswith("openai/gpt-oss"):
        # Reasoning models: keep thinking short and out of the returned message.
        payload["reasoning_effort"] = "low"
        payload["include_reasoning"] = False
    try:
        async with httpx.AsyncClient(timeout=TIMEOUT_SECONDS) as client:
            response = await client.post(
                GROQ_URL,
                json=payload,
                headers={"Authorization": f"Bearer {api_key}"},
            )
    except httpx.TimeoutException as exc:
        raise GroqError("The AI explanation service timed out. Please try again.") from exc
    except httpx.HTTPError as exc:
        raise GroqError(f"Could not reach the AI explanation service ({exc.__class__.__name__}).") from exc

    if response.status_code != 200:
        raise GroqError(
            f"The AI explanation service returned an error ({response.status_code}): {_error_message(response)}"
        )
    try:
        content = response.json()["choices"][0]["message"]["content"]
    except (ValueError, KeyError, IndexError, TypeError) as exc:
        raise GroqError("The AI explanation service returned an unexpected response.") from exc

    explanation = " ".join(str(content or "").replace("‑", "-").split()).strip()
    if not explanation:
        raise GroqError("The AI explanation service returned an empty explanation.")
    _cache_put(key, explanation)
    return explanation
