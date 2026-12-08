from __future__ import annotations

from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Any

from collectors.models import (
    ContenderRecord,
    LastSnapshot,
    MappingInsert,
    MarketQuote,
    ShowContext,
    SnapshotInsert,
    UnmappedUpsert,
)
from collectors.normalize import format_raw_odds_pct, is_ignored_label, match_keys


def _as_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def should_write_snapshot(
    last: LastSnapshot | None,
    new_prob: Decimal,
    now: datetime,
    min_delta_pct: Decimal = Decimal("0.30"),
    heartbeat_hours: float = 4.0,
    force_write: bool = False,
) -> bool:
    if force_write or last is None:
        return True
    if abs(new_prob - last.prob_pct) >= min_delta_pct:
        return True
    now_utc = _as_utc(now)
    last_utc = _as_utc(last.captured_at)
    if (now_utc - last_utc) >= timedelta(hours=heartbeat_hours):
        return True
    if now_utc.date() > last_utc.date():
        return True
    return False


def _build_category_index(
    ctx: ShowContext,
) -> dict[int, dict[str, list[ContenderRecord]]]:
    index: dict[int, dict[str, list[ContenderRecord]]] = {}
    for cat_id, contenders in ctx.contenders_by_category.items():
        key_map: dict[str, list[ContenderRecord]] = {}
        for contender in contenders:
            if not contender.is_active:
                continue
            keys = match_keys(contender.name, contender.is_person_cat) | match_keys(
                contender.slug, contender.is_person_cat
            )
            for key in keys:
                bucket = key_map.setdefault(key, [])
                if all(existing.id != contender.id for existing in bucket):
                    bucket.append(contender)
        index[cat_id] = key_map
    return index


def resolve_quotes_for_source(
    ctx: ShowContext,
    show_cfg: dict[str, Any],
    source: str,
    quotes: list[MarketQuote],
    now: datetime,
    min_delta_pct: Decimal,
    heartbeat_hours: float,
    force_write: bool = False,
) -> tuple[
    list[SnapshotInsert],
    list[MappingInsert],
    list[UnmappedUpsert],
    dict[str, int],
]:
    now_utc = _as_utc(now)
    category_index = _build_category_index(ctx)
    mappings = dict(ctx.mappings)
    latest_snapshots = dict(ctx.latest_snapshots)

    phase = str(show_cfg.get("phase") or "open").strip().lower()
    quarantine_floor = Decimal(str(show_cfg.get("quarantine_min_prob_pct", 0.0)))
    ignore_labels = list(show_cfg.get("ignore_labels") or [])

    snapshots: list[SnapshotInsert] = []
    new_mappings: list[MappingInsert] = []
    unmapped: list[UnmappedUpsert] = []

    seen_snapshots: set[int] = set()
    seen_unmapped: set[str] = set()

    stats: dict[str, int] = {
        "matched": 0,
        "auto_linked": 0,
        "unmapped": 0,
        "skipped_dedup": 0,
        "skipped_inactive": 0,
        "skipped_ignored": 0,
        "skipped_below_floor": 0,
        "skipped_unknown_category": 0,
    }

    for quote in quotes:
        # Tier 1: Exact external_mappings lookup
        mapped_id = mappings.get((source, quote.external_id))
        if mapped_id is not None:
            contender = ctx.contenders_by_id.get(mapped_id)
            if contender is None or not contender.is_active:
                stats["skipped_inactive"] += 1
                continue

            stats["matched"] += 1
            if mapped_id in seen_snapshots:
                continue

            last = latest_snapshots.get((mapped_id, source))
            if should_write_snapshot(
                last,
                quote.prob_pct,
                now_utc,
                min_delta_pct=min_delta_pct,
                heartbeat_hours=heartbeat_hours,
                force_write=force_write,
            ):
                snapshots.append(
                    SnapshotInsert(
                        contender_id=mapped_id,
                        source=source,
                        prob_pct=quote.prob_pct,
                        bid_pct=quote.bid_pct,
                        ask_pct=quote.ask_pct,
                        volume_usd=quote.volume_usd,
                        captured_at=now_utc,
                    )
                )
                latest_snapshots[(mapped_id, source)] = LastSnapshot(quote.prob_pct, now_utc)
                seen_snapshots.add(mapped_id)
            else:
                stats["skipped_dedup"] += 1
            continue

        # Tier 2: Deterministic canonical auto-link against existing active contenders in the category
        cat_info = ctx.categories_by_slug.get(quote.category_slug)
        if cat_info is not None:
            cat_id, is_person_cat = cat_info
            keys = match_keys(quote.external_name, is_person_cat=is_person_cat)
            candidates: dict[int, ContenderRecord] = {}
            cat_key_map = category_index.get(cat_id, {})

            for key in keys:
                for contender in cat_key_map.get(key, []):
                    candidates[contender.id] = contender

                synthetic_id = ctx.mappings.get((source, f"{quote.category_slug}::{key}"))
                if synthetic_id is not None:
                    syn_contender = ctx.contenders_by_id.get(synthetic_id)
                    if (
                        syn_contender is not None
                        and syn_contender.category_id == cat_id
                        and syn_contender.is_active
                    ):
                        candidates[syn_contender.id] = syn_contender

            if len(candidates) == 1:
                matched = next(iter(candidates.values()))
                mappings[(source, quote.external_id)] = matched.id
                new_mappings.append(
                    MappingInsert(
                        show_id=ctx.show_id,
                        source=source,
                        external_id=quote.external_id,
                        external_name=quote.external_name,
                        contender_id=matched.id,
                    )
                )
                stats["auto_linked"] += 1
                stats["matched"] += 1

                if matched.id not in seen_snapshots:
                    last = latest_snapshots.get((matched.id, source))
                    if should_write_snapshot(
                        last,
                        quote.prob_pct,
                        now_utc,
                        min_delta_pct=min_delta_pct,
                        heartbeat_hours=heartbeat_hours,
                        force_write=force_write,
                    ):
                        snapshots.append(
                            SnapshotInsert(
                                contender_id=matched.id,
                                source=source,
                                prob_pct=quote.prob_pct,
                                bid_pct=quote.bid_pct,
                                ask_pct=quote.ask_pct,
                                volume_usd=quote.volume_usd,
                                captured_at=now_utc,
                            )
                        )
                        latest_snapshots[(matched.id, source)] = LastSnapshot(
                            quote.prob_pct, now_utc
                        )
                        seen_snapshots.add(matched.id)
                    else:
                        stats["skipped_dedup"] += 1
                continue
        else:
            stats["skipped_unknown_category"] += 1

        # Tier 3: Phase-aware quarantine into unmapped_outcomes
        if (source, quote.external_id) in ctx.resolved_unmapped or is_ignored_label(
            quote.external_name, ignore_labels
        ):
            stats["skipped_ignored"] += 1
            continue

        if phase == "open" and quote.prob_pct < quarantine_floor:
            stats["skipped_below_floor"] += 1
            continue

        if quote.external_id in seen_unmapped:
            continue
        seen_unmapped.add(quote.external_id)

        unmapped.append(
            UnmappedUpsert(
                show_id=ctx.show_id,
                source=source,
                external_id=quote.external_id,
                external_name=quote.external_name,
                category_hint=quote.category_slug,
                raw_odds=format_raw_odds_pct(quote.prob_pct),
            )
        )
        stats["unmapped"] += 1

    return snapshots, new_mappings, unmapped, stats
