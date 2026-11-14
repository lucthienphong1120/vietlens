"""Stability and regime-coherence checks of the LLM layer (off by default).

A check repeats a call with the cache bypassed and compares the answers. Nothing is validated or stored.
"""

from __future__ import annotations

import datetime as dt
import itertools
from collections import Counter

from . import llm_client, llm_miner, llm_screener

NAN = float("nan")


def label_agreement(labels) -> float:
    """Share of the most common label; NaN for no labels."""
    labels = list(labels)
    if not labels:
        return NAN
    return Counter(labels).most_common(1)[0][1] / len(labels)


def set_overlap(sets) -> float:
    """Mean pairwise Jaccard index; NaN for fewer than 2 sets; two empty sets are identical (1.0)."""
    sets = [set(s) for s in sets]
    if len(sets) < 2:
        return NAN
    scores = [1.0 if not (a | b) else len(a & b) / len(a | b) for a, b in itertools.combinations(sets, 2)]
    return sum(scores) / len(scores)


def stability(conn, client, what: str, n: int, day: dt.date) -> dict:
    """Repeat diagnose or propose n times (2..10) uncached; a failed repeat is counted, not raised."""
    if what not in ("diagnose", "propose"):
        raise ValueError(f"what must be diagnose or propose, not {what!r}")
    if not 2 <= n <= 10:
        raise ValueError(f"n must be in 2..10, got {n}")
    ok: list = []
    errors: list[str] = []
    for _ in range(n):
        try:
            if what == "diagnose":
                outcome = llm_screener.diagnose(conn, client, day, use_cache=False, stability=True)
                if outcome.get("regime") is not None:
                    ok.append(outcome)
                else:
                    errors.append(f"{outcome.get('status', 'invalid')}: {outcome.get('error')}")
            else:
                reply, accepted, _rejected = llm_miner.ask(conn, client, day, use_cache=False)
                if reply.status == "ok":
                    ok.append(set(accepted))
                else:
                    errors.append(f"{reply.status}: {reply.error or reply.refusal}")
        except llm_client.BudgetExceeded as e:  # more repeats cannot succeed today
            errors.append(f"{type(e).__name__}: {e}")
            break
        except Exception as e:  # noqa: BLE001 - a failed repeat is data for this check, not an error
            errors.append(f"{type(e).__name__}: {e}")
    out = {"n_ok": len(ok), "n_failed": n - len(ok), "errors": errors, "status": "ok"}
    if not ok:  # nothing to compare: the CLI exits 1
        out["status"], out["error"] = "error", errors[-1] if errors else "no usable repeat"
    if what == "propose":
        out["jaccard"] = set_overlap(ok)
        return out
    conf = [float(o["confidence"]) for o in ok]
    mean = sum(conf) / len(conf) if conf else NAN
    out["agreement"] = label_agreement(o["regime"] for o in ok)
    out["confidence_variance"] = sum((c - mean) ** 2 for c in conf) / len(conf) if conf else NAN
    return out


def coherence_rate(conn, days: int = 60) -> tuple[float, int]:
    """Share of recent ok screener outcomes judged coherent, stability repeats left out; (NaN, 0) for none."""
    rows = conn.execute(
        "SELECT outcome FROM mkt.llm_calls WHERE role = 'screener' AND status = 'ok' "
        "AND created_at >= now() - make_interval(days => %s)",
        (days,),
    ).fetchall()
    verdicts = [
        r[0]["coherent"]
        for r in rows
        if isinstance(r[0], dict) and isinstance(r[0].get("coherent"), bool) and not r[0].get("stability")
    ]
    if not verdicts:
        return NAN, 0
    return sum(verdicts) / len(verdicts), len(verdicts)
