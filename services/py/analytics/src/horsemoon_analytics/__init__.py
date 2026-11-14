"""Horsemoon internal analytics (docs/02-architecture.md §7, docs/10-analytics-methodology.md).

Results are precomputed nightly and written to scores_* tables; the FastAPI app
only serves on-demand work (custom backtests, complex screeners) internally.
"""

MODEL_VERSION = "0.2.0"  # doc 10 v0.2; bump on any formula/parameter change (§11)
FACTORS_VERSION = "1.1.0"  # bump on any operator, panel or metric change (docs/10 §11, §15)
