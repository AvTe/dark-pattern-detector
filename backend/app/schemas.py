"""Pydantic v2 request schemas and serializers."""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from .models import DatasetEntry, Detection, Evaluation, Feedback, Ruleset, Scan

Category = Literal["fake_urgency", "scarcity", "confirmshaming", "hidden_costs", "forced_action"]
Label = Literal["fake_urgency", "scarcity", "confirmshaming", "hidden_costs", "forced_action", "none"]
FeedbackType = Literal["correct", "incorrect", "wrong_category", "missed"]
FeedbackStatus = Literal["pending", "approved", "rejected"]

MAX_URL = 2048
MAX_TEXT = 500
MAX_SELECTOR = 1000
MAX_COMMENT = 1000
MAX_REASON = 1000
MAX_TITLE = 500


def _truncate(value: object, limit: int) -> object:
    if isinstance(value, str) and len(value) > limit:
        return value[:limit]
    return value


class _Strict(BaseModel):
    model_config = ConfigDict(extra="ignore", str_strip_whitespace=True)


# Page URLs are stored and later rendered as links in the admin UI: only http(s) is accepted.
PageUrl = Annotated[str, Field(min_length=1, max_length=MAX_URL, pattern=r"^[hH][tT][tT][pP][sS]?://\S+$")]


# ---------- scans ----------


class ScanDetectionIn(_Strict):
    client_id: Annotated[str, Field(min_length=1, max_length=100)]
    category: Category
    text: Annotated[str, Field(min_length=1)]
    selector: str = ""
    confidence: Annotated[float, Field(ge=0, le=1)]
    reason: str = ""
    rule_ids: Annotated[list[Annotated[str, Field(max_length=200)]], Field(max_length=50)] = []

    # Detections are machine generated from arbitrary page content: long element
    # text / deep selectors are truncated instead of rejecting the whole scan.
    @field_validator("text", mode="before")
    @classmethod
    def _cut_text(cls, v: object) -> object:
        return _truncate(v, MAX_TEXT)

    @field_validator("selector", mode="before")
    @classmethod
    def _cut_selector(cls, v: object) -> object:
        return _truncate("" if v is None else v, MAX_SELECTOR)

    @field_validator("reason", mode="before")
    @classmethod
    def _cut_reason(cls, v: object) -> object:
        return _truncate("" if v is None else v, MAX_REASON)


class ScanIn(_Strict):
    url: PageUrl
    page_title: str = ""
    ruleset_version: Annotated[int, Field(ge=0)] | None = None
    install_id: Annotated[str, Field(min_length=1, max_length=100)]
    detections: Annotated[list[ScanDetectionIn], Field(max_length=500)] = []

    @field_validator("page_title", mode="before")
    @classmethod
    def _cut_title(cls, v: object) -> object:
        return _truncate("" if v is None else v, MAX_TITLE)


# ---------- feedback ----------


class FeedbackIn(_Strict):
    detection_id: Annotated[str, Field(max_length=36)] | None = None
    type: FeedbackType
    category: Category | None = None
    suggested_category: Category | None = None
    url: PageUrl
    text: Annotated[str, Field(max_length=MAX_TEXT)]
    selector: Annotated[str, Field(max_length=MAX_SELECTOR)] | None = None
    comment: Annotated[str, Field(max_length=MAX_COMMENT)] | None = None
    install_id: Annotated[str, Field(min_length=1, max_length=100)]
    ruleset_version: Annotated[int, Field(ge=0)] | None = None


class FeedbackReviewIn(_Strict):
    status: Literal["approved", "rejected"]
    label: Label | None = None
    admin_note: Annotated[str, Field(max_length=MAX_COMMENT)] | None = None


class ExplainIn(_Strict):
    category: Category
    text: Annotated[str, Field(min_length=1, max_length=MAX_TEXT)]
    reason: Annotated[str, Field(max_length=MAX_REASON)] = ""


# ---------- serializers ----------


def iso(dt: datetime | None) -> str | None:
    return dt.isoformat() if dt else None


def detection_out(d: Detection) -> dict:
    return {
        "id": d.id,
        "scan_id": d.scan_id,
        "category": d.category,
        "text": d.text,
        "selector": d.selector,
        "confidence": d.confidence,
        "reason": d.reason,
        "rule_ids": d.rule_ids or [],
        "created_at": iso(d.created_at),
    }


def scan_out(s: Scan) -> dict:
    return {
        "id": s.id,
        "url": s.url,
        "domain": s.domain,
        "page_title": s.page_title,
        "ruleset_version": s.ruleset_version,
        "install_id": s.install_id,
        "detection_count": s.detection_count,
        "created_at": iso(s.created_at),
        "detections": [detection_out(d) for d in s.detections],
    }


def feedback_out(f: Feedback, consensus: int | None = None) -> dict:
    out = {
        "id": f.id,
        "detection_id": f.detection_id,
        "type": f.type,
        "category": f.category,
        "suggested_category": f.suggested_category,
        "url": f.url,
        "domain": f.domain,
        "text": f.text,
        "selector": f.selector,
        "comment": f.comment,
        "install_id": f.install_id,
        "ruleset_version": f.ruleset_version,
        "status": f.status,
        "validation": f.validation or {},
        "admin_label": f.admin_label,
        "admin_note": f.admin_note,
        "reviewed_at": iso(f.reviewed_at),
        "created_at": iso(f.created_at),
    }
    if consensus is not None:
        out["consensus"] = consensus
    return out


def dataset_entry_out(e: DatasetEntry) -> dict:
    return {
        "id": e.id,
        "text": e.text,
        "label": e.label,
        "source": e.source,
        "feedback_id": e.feedback_id,
        "url": e.url,
        "created_at": iso(e.created_at),
    }


def evaluation_out(e: Evaluation) -> dict:
    return {
        "id": e.id,
        "ruleset_version": e.ruleset_version,
        "dataset_size": e.dataset_size,
        "metrics": e.metrics,
        "precision": e.precision,
        "recall": e.recall,
        "f1": e.f1,
        "created_at": iso(e.created_at),
    }


def ruleset_doc(r: Ruleset) -> dict:
    """The ruleset document as consumed by the extension (CONTRACT section 2)."""
    doc = r.rules or {}
    return {
        "version": r.version,
        "threshold": doc.get("threshold", 0.5),
        "rules": doc.get("rules", []),
    }
