import pytest
from analytics_synth import make_inputs


@pytest.fixture(autouse=True)
def _llm_off_by_default(monkeypatch):
    """A developer's shell must never turn the LLM layer on inside tests."""
    monkeypatch.delenv("HM_LLM_ENABLED", raising=False)
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)


@pytest.fixture(scope="session")
def synthetic_inputs():
    return make_inputs()
