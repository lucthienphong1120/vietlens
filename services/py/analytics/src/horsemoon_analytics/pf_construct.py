"""How the portfolio backtest turns one day's factor score into target weights (pure numpy, no DB).

Three constructions over the eligible names (finite score, ADV and price), ranked by score with ties broken by
symbol order: `topk` (the k best), `exclude_bottom` (all but the bottom fraction q) and `tilt` (the top
fraction f, weighted by rank inside the book). An optional rank buffer keeps a holding while its rank
is within floor(buffer * book size). Weight cut off by the per-name cap stays in cash.
"""

import math
from dataclasses import dataclass

import numpy as np

METHODS = ("topk", "exclude_bottom", "tilt")


@dataclass(frozen=True, order=True)
class Construction:
    method: str
    k: int = 0  # topk: names held
    q: float = 0.0  # exclude_bottom: bottom fraction dropped
    f: float = 0.0  # tilt: top fraction held
    lam: float = 0.0  # tilt strength
    buffer: float = 1.0  # keep a holding while rank <= floor(buffer * m); 1 = no buffer

    def label(self) -> str:
        b = f" b={self.buffer:g}" if self.buffer != 1.0 or self.method == "topk" else ""
        if self.method == "topk":
            return f"topk k={self.k}{b}"
        if self.method == "exclude_bottom":
            return f"exclude_bottom q={self.q:g}{b}"
        return f"tilt f={self.f:g} lam={self.lam:g}{b}"


EQUAL_WEIGHT = Construction("exclude_bottom")


def validate(c: Construction) -> None:
    if c.method not in METHODS:
        raise ValueError(f"unknown construction method {c.method!r}")
    if not isinstance(c.k, int) or isinstance(c.k, bool):
        raise ValueError(f"k must be an int, got {c.k!r}")
    if c.method == "topk" and c.k < 1:
        raise ValueError(f"topk k must be at least 1, got {c.k}")
    if c.method == "exclude_bottom" and not 0 <= c.q < 1:
        raise ValueError(f"exclude_bottom q must be in [0, 1), got {c.q}")
    if c.method == "tilt" and not 0 < c.f <= 1:
        raise ValueError(f"tilt f must be in (0, 1], got {c.f}")
    if c.method == "tilt" and not 0 <= c.lam < 2:
        raise ValueError(f"tilt lam must be in [0, 2), got {c.lam}")
    if not math.isfinite(c.buffer) or c.buffer < 1:
        raise ValueError(f"buffer must be at least 1, got {c.buffer}")


def book_size(c: Construction, n: int) -> int:
    """Names in the book for n eligible names (0 when n = 0). Fractions are rounded to 9 places first."""
    if n < 1:
        return 0
    if c.method == "topk":
        return min(c.k, n)
    if c.method == "exclude_bottom":
        return n - math.floor(round(c.q * n, 9))
    return min(n, max(1, math.ceil(round(c.f * n, 9))))


def target_weights(
    score: np.ndarray, eligible: np.ndarray, held: np.ndarray, c: Construction, beta: float, max_weight: float
) -> np.ndarray:
    """(S,) weights >= 0 for one decision column; 0 outside the book, sum <= beta."""
    validate(c)
    w = np.zeros(len(score))
    idx = np.flatnonzero(eligible & np.isfinite(score))
    if idx.size == 0 or beta <= 0:
        return w
    order = idx[np.argsort(-score[idx], kind="stable")]
    m = book_size(c, idx.size)
    book = [int(i) for i in order[:m]]
    if c.buffer > 1:
        limit = min(idx.size, math.floor(round(c.buffer * m, 9)))
        keep = [int(i) for i in order[:limit] if held[i]][:m]
        if keep:
            kept = set(keep)
            fill = [int(i) for i in order if int(i) not in kept][: m - len(keep)]
            rank = {int(i): r for r, i in enumerate(order)}
            book = sorted(keep + fill, key=rank.__getitem__)
    if c.method == "tilt":
        pos = np.arange(m)
        u = (m - 1 - pos) / (m - 1) - 0.5 if m > 1 else np.zeros(1)
        share = beta * (1 + c.lam * u) / m
    else:
        share = np.full(m, beta / m)
    w[book] = np.minimum(share, max_weight)
    return w
