"""Internal FastAPI app. Never exposed to the internet (docs/02-architecture.md §9).

uv run uvicorn horsemoon_analytics.app:app --port 8090
"""

from __future__ import annotations

from fastapi import FastAPI, Query

from . import MODEL_VERSION
from .sectors_rrg import classify_phase

app = FastAPI(title="Horsemoon Analytics (internal)", version=MODEL_VERSION)


@app.get("/healthz")
def healthz() -> dict[str, str]:
    return {"status": "ok", "modelVersion": MODEL_VERSION}


@app.get("/v1/rrg/phase")
def rrg_phase(
    rs_ratio: float = Query(alias="rsRatio"), rs_mom: float = Query(alias="rsMom")
) -> dict[str, str]:
    phase = classify_phase(rs_ratio, rs_mom)
    return {"key": phase.value, "label": phase.label}
