"""Admin endpoints (all require the X-Admin-Key header)."""

from __future__ import annotations

from datetime import datetime, time, timedelta, timezone
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, or_, select, tuple_
from sqlalchemy.orm import Session, selectinload

from ..db import get_db
from ..deps import require_admin
from ..models import DatasetEntry, Detection, Evaluation, Feedback, Ruleset, Scan, utcnow
from ..pipeline import build_draft, evaluate_ruleset, get_active
from ..schemas import (
    Category,
    FeedbackReviewIn,
    FeedbackStatus,
    FeedbackType,
    Label,
    dataset_entry_out,
    evaluation_out,
    feedback_out,
    iso,
    ruleset_doc,
    scan_out,
)
from ..scoring import CATEGORIES, LABELS, normalize_text

router = APIRouter(prefix="/api", tags=["admin"], dependencies=[Depends(require_admin)])

Limit = Annotated[int, Query(ge=1, le=200)]
Offset = Annotated[int, Query(ge=0)]
FEEDBACK_TYPES = ("correct", "incorrect", "wrong_category", "missed")


# ------------------------------------------------------------------ stats


@router.get("/admin/stats")
def stats(db: Session = Depends(get_db)):
    def count(model, *where):
        return db.scalar(select(func.count()).select_from(model).where(*where)) or 0

    totals = {
        "scans": count(Scan),
        "detections": count(Detection),
        "feedback": count(Feedback),
        "pending": count(Feedback, Feedback.status == "pending"),
        "approved": count(Feedback, Feedback.status == "approved"),
        "rejected": count(Feedback, Feedback.status == "rejected"),
        "dataset": count(DatasetEntry),
    }

    by_category = {c: 0 for c in CATEGORIES}
    for cat, n in db.execute(select(Detection.category, func.count()).group_by(Detection.category)):
        by_category[cat] = n

    by_type = {t: 0 for t in FEEDBACK_TYPES}
    for ftype, n in db.execute(select(Feedback.type, func.count()).group_by(Feedback.type)):
        by_type[ftype] = n

    today = utcnow().date()
    start_day = today - timedelta(days=13)
    start = datetime.combine(start_day, time.min, tzinfo=timezone.utc)
    per_day = {start_day + timedelta(days=i): 0 for i in range(14)}
    for (created,) in db.execute(select(Feedback.created_at).where(Feedback.created_at >= start)):
        if created.tzinfo is None:
            created = created.replace(tzinfo=timezone.utc)
        day = created.astimezone(timezone.utc).date()
        if day in per_day:
            per_day[day] += 1

    domain_rows = db.execute(
        select(Scan.domain, func.count(Scan.id), func.coalesce(func.sum(Scan.detection_count), 0))
        .group_by(Scan.domain)
        .order_by(func.count(Scan.id).desc(), Scan.domain)
        .limit(10)
    ).all()

    active = get_active(db)
    return {
        "totals": totals,
        "detections_by_category": by_category,
        "feedback_by_type": by_type,
        "feedback_by_day": [{"date": d.isoformat(), "count": n} for d, n in per_day.items()],
        "top_domains": [
            {"domain": d or "(unknown)", "count": n, "detections": int(dets)} for d, n, dets in domain_rows
        ],
        "active_version": active.version if active else None,
    }


# ------------------------------------------------------------------ scans


@router.get("/scans")
def list_scans(
    db: Session = Depends(get_db),
    domain: Annotated[str | None, Query(max_length=255)] = None,
    limit: Limit = 50,
    offset: Offset = 0,
):
    where = []
    if domain:
        d = domain.strip().lower()
        where.append(Scan.domain == (d[4:] if d.startswith("www.") else d))
    total = db.scalar(select(func.count(Scan.id)).where(*where)) or 0
    rows = db.scalars(
        select(Scan)
        .where(*where)
        .options(selectinload(Scan.detections))
        .order_by(Scan.created_at.desc())
        .limit(limit)
        .offset(offset)
    ).all()
    return {"items": [scan_out(s) for s in rows], "total": total}


# ------------------------------------------------------------------ feedback


def _consensus_map(db: Session, rows: list[Feedback]) -> dict[tuple[str, str], int]:
    keys = {(r.text.lower(), r.type) for r in rows}
    if not keys:
        return {}
    lowered = func.lower(Feedback.text)
    result = db.execute(
        select(lowered, Feedback.type, func.count())
        .where(tuple_(lowered, Feedback.type).in_(list(keys)))
        .group_by(lowered, Feedback.type)
    ).all()
    return {(t, ty): n for t, ty, n in result}


@router.get("/feedback")
def list_feedback(
    db: Session = Depends(get_db),
    status: FeedbackStatus | None = None,
    type: FeedbackType | None = None,
    category: Category | None = None,
    limit: Limit = 50,
    offset: Offset = 0,
):
    where = []
    if status:
        where.append(Feedback.status == status)
    if type:
        where.append(Feedback.type == type)
    if category:
        where.append(or_(Feedback.category == category, Feedback.suggested_category == category))
    total = db.scalar(select(func.count(Feedback.id)).where(*where)) or 0
    rows = db.scalars(
        select(Feedback).where(*where).order_by(Feedback.created_at.desc()).limit(limit).offset(offset)
    ).all()
    consensus = _consensus_map(db, list(rows))
    return {
        "items": [feedback_out(f, consensus.get((f.text.lower(), f.type), 1)) for f in rows],
        "total": total,
    }


DEFAULT_LABEL = {
    "correct": lambda f: f.category,
    "incorrect": lambda f: "none",
    "wrong_category": lambda f: f.suggested_category,
    "missed": lambda f: f.suggested_category,
}


@router.patch("/admin/feedback/{feedback_id}")
def review_feedback(feedback_id: str, body: FeedbackReviewIn, db: Session = Depends(get_db)):
    fb = db.get(Feedback, feedback_id)
    if fb is None:
        raise HTTPException(status_code=404, detail="Feedback not found.")
    if fb.status == "approved":
        raise HTTPException(
            status_code=409, detail="This feedback was already approved and added to the dataset."
        )

    entry = None
    if body.status == "approved":
        label = body.label or DEFAULT_LABEL[fb.type](fb)
        if label not in LABELS:
            raise HTTPException(status_code=422, detail="A valid label is required to approve this feedback.")
        text = normalize_text(fb.text)
        entry = db.scalars(
            select(DatasetEntry).where(func.lower(DatasetEntry.text) == text.lower(), DatasetEntry.label == label)
        ).first()
        if entry is None:
            entry = DatasetEntry(text=text, label=label, source="feedback", feedback_id=fb.id, url=fb.url)
            db.add(entry)
        fb.admin_label = label
    else:
        fb.admin_label = body.label

    fb.status = body.status
    if body.admin_note is not None:
        fb.admin_note = body.admin_note or None
    fb.reviewed_at = utcnow()
    db.commit()

    consensus = _consensus_map(db, [fb]).get((fb.text.lower(), fb.type), 1)
    out = feedback_out(fb, consensus)
    out["dataset_entry"] = dataset_entry_out(entry) if entry is not None else None
    return out


# ------------------------------------------------------------------ dataset


@router.get("/admin/dataset")
def list_dataset(
    db: Session = Depends(get_db),
    label: Label | None = None,
    source: Annotated[str | None, Query(pattern="^(seed|feedback)$")] = None,
    limit: Limit = 50,
    offset: Offset = 0,
):
    where = []
    if label:
        where.append(DatasetEntry.label == label)
    if source:
        where.append(DatasetEntry.source == source)
    total = db.scalar(select(func.count(DatasetEntry.id)).where(*where)) or 0
    rows = db.scalars(
        select(DatasetEntry).where(*where).order_by(DatasetEntry.created_at.desc(), DatasetEntry.id.desc())
        .limit(limit).offset(offset)
    ).all()
    counts = {lbl: 0 for lbl in LABELS}
    for lbl, n in db.execute(select(DatasetEntry.label, func.count()).group_by(DatasetEntry.label)):
        counts[lbl] = n
    return {"items": [dataset_entry_out(e) for e in rows], "total": total, "counts_by_label": counts}


# ------------------------------------------------------------------ rulesets


def _get_ruleset(db: Session, version: int) -> Ruleset:
    rs = db.scalars(select(Ruleset).where(Ruleset.version == version)).first()
    if rs is None:
        raise HTTPException(status_code=404, detail=f"Ruleset v{version} not found.")
    return rs


def _eval_summary(e: Evaluation | None) -> dict | None:
    if e is None:
        return None
    return {
        "id": e.id,
        "dataset_size": e.dataset_size,
        "precision": e.precision,
        "recall": e.recall,
        "f1": e.f1,
        "created_at": iso(e.created_at),
    }


def _ruleset_summary(rs: Ruleset, latest: Evaluation | None) -> dict:
    rules = (rs.rules or {}).get("rules", [])
    return {
        "version": rs.version,
        "status": rs.status,
        "rule_count": len(rules),
        "enabled_rule_count": sum(1 for r in rules if r.get("enabled", True)),
        "threshold": (rs.rules or {}).get("threshold", 0.5),
        "parent_version": rs.parent_version,
        "changelog": rs.changelog or [],
        "created_at": iso(rs.created_at),
        "latest_evaluation": _eval_summary(latest),
    }


def _latest_evaluations(db: Session) -> dict[int, Evaluation]:
    latest: dict[int, Evaluation] = {}
    for e in db.scalars(select(Evaluation).order_by(Evaluation.created_at, Evaluation.id)):
        latest[e.ruleset_version] = e
    return latest


@router.get("/admin/rulesets")
def list_rulesets(db: Session = Depends(get_db)):
    latest = _latest_evaluations(db)
    rows = db.scalars(select(Ruleset).order_by(Ruleset.version.desc())).all()
    return [_ruleset_summary(r, latest.get(r.version)) for r in rows]


@router.post("/admin/rulesets/build")
def build_ruleset(db: Session = Depends(get_db)):
    try:
        draft, active, changelog = build_draft(db)
    except LookupError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    draft_eval = evaluate_ruleset(db, draft)
    active_eval = evaluate_ruleset(db, active)
    db.commit()
    return {
        "version": draft.version,
        "parent_version": active.version,
        "status": draft.status,
        "changelog": changelog,
        "rule_count": len(draft.rules.get("rules", [])),
        "evaluation": evaluation_out(draft_eval),
        "active_evaluation": evaluation_out(active_eval),
    }


@router.get("/admin/rulesets/{version}")
def get_ruleset(version: int, db: Session = Depends(get_db)):
    rs = _get_ruleset(db, version)
    latest = _latest_evaluations(db).get(rs.version)
    return {**_ruleset_summary(rs, latest), **ruleset_doc(rs)}


@router.post("/admin/rulesets/{version}/evaluate")
def evaluate(version: int, db: Session = Depends(get_db)):
    rs = _get_ruleset(db, version)
    e = evaluate_ruleset(db, rs)
    db.commit()
    return evaluation_out(e)


@router.post("/admin/rulesets/{version}/activate")
def activate(version: int, db: Session = Depends(get_db)):
    rs = _get_ruleset(db, version)
    if rs.status != "active":
        for other in db.scalars(select(Ruleset).where(Ruleset.status == "active", Ruleset.id != rs.id)):
            other.status = "archived"
        db.flush()
        rs.status = "active"
        db.commit()
    latest = _latest_evaluations(db).get(rs.version)
    return _ruleset_summary(rs, latest)


@router.get("/admin/evaluations")
def list_evaluations(db: Session = Depends(get_db)):
    rows = db.scalars(select(Evaluation).order_by(Evaluation.created_at, Evaluation.id)).all()
    return [evaluation_out(e) for e in rows]
