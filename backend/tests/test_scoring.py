import json
import shutil
import subprocess
from pathlib import Path

import pytest

from app.scoring import normalize_text, round2, score

RULESET = {
    "version": 1,
    "threshold": 0.5,
    "rules": [
        {"id": "u.hurry", "category": "fake_urgency", "pattern": "\\bhurry\\b", "weight": 0.6, "enabled": True},
        {"id": "u.timer", "category": "fake_urgency", "pattern": "ends\\s+in\\s+\\d{1,2}:\\d{2}", "weight": 0.8, "enabled": True},
        {"id": "u.today", "category": "fake_urgency", "pattern": "\\btoday\\b", "weight": 0.9, "enabled": True},
        {"id": "u.off", "category": "fake_urgency", "pattern": "flash", "weight": 0.95, "enabled": False},
        {"id": "s.left", "category": "scarcity", "pattern": "\\bonly\\s+\\d+\\s+left\\b", "weight": 0.8, "enabled": True},
        {"id": "s.weak", "category": "scarcity", "pattern": "\\bpopular\\b", "weight": 0.4, "enabled": True},
        {"id": "h.fee", "category": "hidden_costs", "pattern": "service\\s+fee", "weight": 0.65, "enabled": True},
        {"id": "x.bad", "category": "hidden_costs", "pattern": "(unclosed", "weight": 0.9, "enabled": True},
    ],
}

CASES = [
    ("Hurry!", {"fake_urgency": (0.6, ["u.hurry"])}),
    ("HURRY, sale ends in 09:59", {"fake_urgency": (0.88, ["u.hurry", "u.timer"])}),
    ("Hurry today, ends in 05:00", {"fake_urgency": (0.99, ["u.hurry", "u.timer", "u.today"])}),
    ("  Only\n\t 2   left  ", {"scarcity": (0.8, ["s.left"])}),
    ("A popular choice", {}),
    ("Popular: only 3 left", {"scarcity": (0.88, ["s.left", "s.weak"])}),
    ("Flash deal", {}),
    ("Service   Fee $2", {"hidden_costs": (0.65, ["h.fee"])}),
    ("", {}),
    ("Nothing to see", {}),
]


@pytest.mark.parametrize("text,expected", CASES)
def test_score_cases(text, expected):
    result = score(text, RULESET)
    assert {c: (v["confidence"], v["rule_ids"]) for c, v in result.items()} == expected


def test_normalize_and_round():
    assert normalize_text("  a \n\t b  ") == "a b"
    assert round2(0.8 + 0.08) == 0.88
    assert round2(0.125) == 0.13  # half up like JS Math.round


def test_threshold_respected():
    rs = {**RULESET, "threshold": 0.9}
    assert score("Hurry", rs) == {}
    assert score("Hurry today", rs)["fake_urgency"]["confidence"] == 0.98


@pytest.mark.skipif(shutil.which("node") is None, reason="node not installed")
def test_parity_with_extension_js(tmp_path):
    """Runs the extension's scoring.js on the same inputs and compares outputs."""
    js = Path(__file__).resolve().parents[2] / "extension" / "lib" / "scoring.js"
    if not js.is_file():
        pytest.skip("extension/lib/scoring.js not present")
    texts = [t for t, _ in CASES] + ["No thanks, I don't like saving money", "Only 2 left — 14 people viewing"]
    default = Path(__file__).resolve().parents[2] / "extension" / "rules" / "default.json"
    rulesets = [RULESET] + ([json.loads(default.read_text(encoding="utf-8"))] if default.is_file() else [])
    script = tmp_path / "run.cjs"
    script.write_text(
        "const S = require(process.argv[2]);\n"
        "const input = JSON.parse(require('fs').readFileSync(0, 'utf8'));\n"
        "const out = input.rulesets.map(rs => input.texts.map(t => S.score(t, rs)));\n"
        "process.stdout.write(JSON.stringify(out));\n",
        encoding="utf-8",
    )
    proc = subprocess.run(
        ["node", str(script), str(js)],
        input=json.dumps({"texts": texts, "rulesets": rulesets}),
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=30,
    )
    assert proc.returncode == 0, proc.stderr
    js_out = json.loads(proc.stdout)
    py_out = [[score(t, rs) for t in texts] for rs in rulesets]
    assert js_out == py_out
