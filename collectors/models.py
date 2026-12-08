from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from decimal import Decimal


@dataclass(frozen=True)
class MarketQuote:
    source: str
    show_slug: str
    category_slug: str
    external_id: str
    external_name: str
    prob_pct: Decimal
    bid_pct: Decimal | None = None
    ask_pct: Decimal | None = None
    volume_usd: Decimal | None = None


@dataclass(frozen=True)
class ContenderRecord:
    id: int
    category_id: int
    category_slug: str
    is_person_cat: bool
    slug: str
    name: str
    is_active: bool


@dataclass(frozen=True)
class ContenderCreate:
    temp_id: int
    category_id: int
    category_slug: str
    slug: str
    name: str
    film_sub: str
    has_pic: bool


@dataclass(frozen=True)
class LastSnapshot:
    prob_pct: Decimal
    captured_at: datetime


@dataclass
class ShowContext:
    show_id: int
    slug: str
    status: str
    categories_by_slug: dict[str, tuple[int, bool]]
    contenders_by_id: dict[int, ContenderRecord]
    contenders_by_category: dict[int, list[ContenderRecord]]
    mappings: dict[tuple[str, str], int]
    resolved_unmapped: set[tuple[str, str]]
    latest_snapshots: dict[tuple[int, str], LastSnapshot]
    next_temp_id: int = -1


@dataclass(frozen=True)
class SnapshotInsert:
    contender_id: int
    source: str
    prob_pct: Decimal
    bid_pct: Decimal | None
    ask_pct: Decimal | None
    volume_usd: Decimal | None
    captured_at: datetime


@dataclass(frozen=True)
class MappingInsert:
    show_id: int
    source: str
    external_id: str
    external_name: str
    contender_id: int


@dataclass(frozen=True)
class UnmappedUpsert:
    show_id: int
    source: str
    external_id: str
    external_name: str
    category_hint: str
    raw_odds: str


@dataclass
class SourceRunPlan:
    show_id: int
    show_slug: str
    source: str
    status: str
    fetched_count: int = 0
    new_contenders: list[ContenderCreate] = field(default_factory=list)
    snapshots: list[SnapshotInsert] = field(default_factory=list)
    new_mappings: list[MappingInsert] = field(default_factory=list)
    unmapped: list[UnmappedUpsert] = field(default_factory=list)
    skipped_dedup: int = 0
    skipped_inactive: int = 0
    skipped_ignored: int = 0
    skipped_below_floor: int = 0
    errors: list[str] = field(default_factory=list)
    started_at: datetime | None = None
    finished_at: datetime | None = None
