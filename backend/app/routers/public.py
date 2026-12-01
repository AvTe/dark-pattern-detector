"""Public endpoints used by the extension."""

from __future__ import annotations

import logging
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse
from sqlalchemy import and_, func, or_, select, text
from sqlalchemy.orm import Session

from .. import groq_client
from ..config import get_settings
from ..db import get_db
from ..deps import domain_of
from ..models import Detection, Feedback, Scan, utcnow
from ..pipeline import get_active
from ..schemas import ExplainIn, FeedbackIn, ScanIn, feedback_out, ruleset_doc
from ..scoring import normalize_text

log = logging.getLogger(__name__)
router = APIRouter(prefix="/api", tags=["public"])

RATE_LIMIT_PER_HOUR = 30
DUPLICATE_WINDOW = timedelta(hours=24)


@router.get("/health")
def health(db: Session = Depends(get_db)):
    try:
        db.execute(text("SELECT 1"))
        return {"status": "ok", "db": "ok"}
    except Exception:  # noqa: BLE001 - health must report, not raise
        log.exception("Health check: database unreachable")
        return JSONResponse(status_code=503, content={"status": "degraded", "db": "error"})


@router.get("/rulesets/active")
def active_ruleset(db: Session = Depends(get_db)):
    active = get_active(db)
    if active is None:
        raise HTTPException(status_code=404, detail="No active ruleset has been published yet.")
    return ruleset_doc(active)


@router.post("/scans", status_code=201)
def create_scan(body: ScanIn, db: Session = Depends(get_db)):
    scan = Scan(
        url=body.url,
        domain=domain_of(body.url),
        page_title=body.page_title,
        ruleset_version=body.ruleset_version,
        install_id=body.install_id,
        detection_count=len(body.detections),
    )
    db.add(scan)
    db.flush()
    created = []
    for d in body.detections:
        det = Detection(
            scan_id=scan.id,
            category=d.category,
            text=normalize_text(d.text),
            selector=d.selector,
            confidence=d.confidence,
            reason=d.reason,
            rule_ids=list(d.rule_ids),
        )
        db.add(det)
        db.flush()
        created.append({"id": det.id, "client_id": d.client_id})
    db.commit()
    return {"scan_id": scan.id, "detections": created}


def _unprocessable(message: str) -> HTTPException:
    return HTTPException(status_code=422, detail=message)


@router.post("/feedback", status_code=201)
def create_feedback(body: FeedbackIn, db: Session = Depends(get_db)):
    text_norm = normalize_text(body.text)

    # --- hard checks: required fields per type (422)
    if len(text_norm) < 3:
        raise _unprocessable("text must be between 3 and 500 characters.")
    category = body.category
    suggested = body.suggested_category
    if body.type == "missed":
        if suggested is None:
            raise _unprocessable("Feedback of type 'missed' needs a suggested_category.")
        category = None
    else:
        if category is None:
            raise _unprocessable(f"Feedback of type '{body.type}' needs the detected category.")
        if body.type == "wrong_category":
            if suggested is None:
                raise _unprocessable("Feedback of type 'wrong_category' needs a suggested_category.")
            if suggested == category:
                raise _unprocessable("suggested_category must differ from the detected category.")
        else:
            suggested = None

    now = utcnow()

    # --- rate limit (429)
    recent = db.scalar(
        select(func.count(Feedback.id)).where(
            Feedback.install_id == body.install_id,
            Feedback.created_at >= now - timedelta(hours=1),
        )
    )
    if (recent or 0) >= RATE_LIMIT_PER_HOUR:
        raise HTTPException(
            status_code=429,
            detail=f"Too much feedback from this install: the limit is {RATE_LIMIT_PER_HOUR} per hour.",
        )

    # --- soft check: does the referenced detection exist?
    detection = db.get(Detection, body.detection_id) if body.detection_id else None
    detection_id = detection.id if detection else None

    # --- duplicate (409)
    dup_query = select(Feedback.id).where(
        Feedback.install_id == body.install_id,
        Feedback.type == body.type,
        Feedback.created_at >= now - DUPLICATE_WINDOW,
    )
    # Each popup open creates a new scan (new detection ids), so the same element on the same page
    # must also count as a duplicate — not only the same detection id.
    same_element = and_(func.lower(Feedback.text) == text_norm.lower(), Feedback.url == body.url)
    if detection_id and body.type != "missed":
        dup_query = dup_query.where(or_(Feedback.detection_id == detection_id, same_element))
    else:
        dup_query = dup_query.where(same_element)
    if db.scalar(dup_query.limit(1)):
        raise HTTPException(status_code=409, detail="You already sent this feedback in the last 24 hours.")

    # --- soft flags
    text_matches = None
    if detection is not None:
        a, b = text_norm.lower(), normalize_text(detection.text).lower()
        text_matches = a == b or a in b or b in a
    previous = db.scalar(
        select(func.count(Feedback.id)).where(
            func.lower(Feedback.text) == text_norm.lower(), Feedback.type == body.type
        )
    )
    validation = {
        "detection_exists": detection is not None,
        "text_matches_detection": text_matches,
        "consensus": (previous or 0) + 1,
    }
    if body.detection_id and detection is None:
        validation["unknown_detection_id"] = body.detection_id

    fb = Feedback(
        detection_id=detection_id,
        type=body.type,
        category=category,
        suggested_category=suggested,
        url=body.url,
        domain=domain_of(body.url),
        text=text_norm,
        selector=body.selector or None,
        comment=body.comment or None,
        install_id=body.install_id,
        ruleset_version=body.ruleset_version,
        status="pending",
        validation=validation,
        created_at=now,
    )
    db.add(fb)
    db.commit()
    return feedback_out(fb, consensus=validation["consensus"])


@router.post("/explain")
async def explain(body: ExplainIn):
    settings = get_settings()
    if not settings.groq_api_key:
        raise HTTPException(
            status_code=503,
            detail="AI explanations are not available: GROQ_API_KEY is not configured on the server.",
        )
    try:
        explanation = await groq_client.explain(
            settings.groq_api_key,
            settings.groq_model,
            body.category,
            normalize_text(body.text),
            normalize_text(body.reason),
        )
    except groq_client.GroqError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    return {"explanation": explanation}
