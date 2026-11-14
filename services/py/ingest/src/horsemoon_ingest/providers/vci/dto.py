"""Raw VCI payload shapes. Unknown fields are ignored; nothing here is canonical."""

from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field


class BarsDaily(BaseModel):
    """One symbol's columnar gap-chart response."""

    model_config = ConfigDict(populate_by_name=True)

    symbol: str
    t: list[str]  # epoch seconds, 00:00 UTC == the ICT trading date
    # null prices/volume do occur for single sessions (SCC, 08/11/2026); to_bars drops those rows
    o: list[float | None]
    h: list[float | None]
    l: list[float | None]  # noqa: E741 - wire field name
    c: list[float | None]
    v: list[int | None]
    # million VND; may be absent on an empty payload
    accumulated_value: list[float | None] = Field(default_factory=list, alias="accumulatedValue")


class SymbolRow(BaseModel):
    """One row of symbols/getAll."""

    symbol: str
    type: str
    board: str
    organShortName: str | None = None  # noqa: N815 - wire field name; null on some live rows
    icbCode2: str | None = None  # noqa: N815 - wire field name
