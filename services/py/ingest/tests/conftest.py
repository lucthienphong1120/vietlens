"""Unit tests never reach the shared database, even when the shell exported infra/.env."""

from __future__ import annotations

import pytest


@pytest.fixture(autouse=True)
def _no_shared_db(monkeypatch: pytest.MonkeyPatch) -> None:
    # record_crash() and env_engine() read INGEST_DATABASE_URL; a crash test once wrote a run row
    # into the shared DB. DB round trips use HM_TEST_DATABASE_URL (a temp database) instead.
    monkeypatch.delenv("INGEST_DATABASE_URL", raising=False)
