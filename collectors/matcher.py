from __future__ import annotations

from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Any

from collectors.models import (
    ContenderCreate,
    ContenderRecord,
    LastSnapshot,
    MappingInsert,
    MarketQuote,
    ShowContext,
    SnapshotInsert,
    UnmappedUpsert,
)
from collectors.normalize import (
    canonical_slug,
    format_raw_odds_pct,
    is_ignored_label,
    match_keys,
    preferred_display_name,
)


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


def _index_contender(
    index: dict[int, dict[str, list[ContenderRecord]]],
    contender: ContenderRecord,
) -> None:
    key_map = index.setdefault(contender.category_id, {})
    keys = match_keys(contender.name, contender.is_person_cat) | match_keys(
        contender.slug, contender.is_person_cat
    )
    for key in keys:
        bucket = key_map.setdefault(key, [])
        if all(existing.id != contender.id for existing in bucket):
            bucket.append(contender)


def _build_category_indexes(
    ctx: ShowContext,
) -> tuple[
    dict[int, dict[str, list[ContenderRecord]]],
    dict[int, dict[str, list[ContenderRecord]]],
]:
    active_index: dict[int, dict[str, list[ContenderRecord]]] = {}
    inactive_index: dict[int, dict[str, list[ContenderRecord]]] = {}
    for contenders in ctx.contenders_by_category.values():
        for contender in contenders:
            if contender.is_active:
                _index_contender(active_index, contender)
            else:
                _index_contender(inactive_index, contender)
    return active_index, inactive_index


def _resolve_alias(
    keys: set[str],
    aliases_cfg: dict[str, Any],
) -> tuple[str | None, str | None]:
    if not aliases_cfg:
        return None, None
    for raw_alias, raw_target in aliases_cfg.items():
        alias_slug = canonical_slug(str(raw_alias))
        if not alias_slug or alias_slug not in keys:
            continue
        if isinstance(raw_target, dict):
            target_slug = canonical_slug(str(raw_target.get("canonical_slug") or ""))
            target_name = str(raw_target.get("canonical_name") or "").strip()
        else:
            target_slug = canonical_slug(str(raw_target))
            target_name = str(raw_target).strip()
        if not target_slug:
            continue
        if not target_name:
            target_name = target_slug.replace("-", " ").title()
        return target_slug, target_name
    return None, None


def resolve_quotes_for_source(
    ctx: ShowContext,
    show_cfg: dict[str, Any],
    source: str,
    quotes: list[MarketQuote],
    now: datetime,
    min_delta_pct: Decimal,
    heartbeat_hours: float,
    force_write: bool = False,
    bootstrap_locked: bool = False,
) -> tuple[
    list[SnapshotInsert],
    list[ContenderCreate],
    list[MappingInsert],
    list[UnmappedUpsert],
    dict[str, int],
]:
    now_utc = _as_utc(now)
    active_index, inactive_index = _build_category_indexes(ctx)
    mappings = dict(ctx.mappings)
    latest_snapshots = dict(ctx.latest_snapshots)

    phase = str(show_cfg.get("phase") or "open").strip().lower()
    quarantine_floor = Decimal(str(show_cfg.get("quarantine_min_prob_pct", 0.0)))
    auto_add_raw = show_cfg.get("auto_add_min_prob_pct")
    auto_add_floor = Decimal(str(auto_add_raw)) if auto_add_raw is not None else None
    ignore_labels = list(show_cfg.get("ignore_labels") or [])
    aliases_cfg = dict(show_cfg.get("aliases") or {})

    snapshots: list[SnapshotInsert] = []
    new_contenders: list[ContenderCreate] = []
    new_mappings: list[MappingInsert] = []
    unmapped: list[UnmappedUpsert] = []

    seen_snapshots: set[int] = set()
    seen_unmapped: set[str] = set()

    stats: dict[str, int] = {
        "matched": 0,
        "auto_linked": 0,
        "auto_added": 0,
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

        # Tier 2: Deterministic canonical auto-link against existing contenders in the category
        cat_info = ctx.categories_by_slug.get(quote.category_slug)
        alias_slug: str | None = None
        alias_name: str | None = None
        has_ambiguous_match = False

        if cat_info is not None:
            cat_id, is_person_cat = cat_info
            keys = match_keys(quote.external_name, is_person_cat=is_person_cat)
            alias_slug, alias_name = _resolve_alias(keys, aliases_cfg)
            if alias_slug:
                keys.add(alias_slug)
            if alias_name:
                keys.update(match_keys(alias_name, is_person_cat=is_person_cat))

            candidates: dict[int, ContenderRecord] = {}
            cat_key_map = active_index.get(cat_id, {})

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

            if len(candidates) > 1:
                has_ambiguous_match = True
            else:
                inactive_key_map = inactive_index.get(cat_id, {})
                if any(inactive_key_map.get(key) for key in keys):
                    stats["skipped_inactive"] += 1
                    continue
        else:
            stats["skipped_unknown_category"] += 1

        # Tier 3: Ignore check, optional auto-add, or phase-aware quarantine
        if (source, quote.external_id) in ctx.resolved_unmapped or is_ignored_label(
            quote.external_name, ignore_labels
        ):
            stats["skipped_ignored"] += 1
            continue

        should_auto_add = (
            phase == "open"
            and auto_add_floor is not None
            and quote.prob_pct >= auto_add_floor
        ) or (bootstrap_locked and phase == "locked")

        if should_auto_add and cat_info is not None and not has_ambiguous_match:
            cat_id, is_person_cat = cat_info
            if alias_slug and alias_name:
                new_slug, new_name, new_film_sub = alias_slug, alias_name, ""
            else:
                clean_name, film_hint = preferred_display_name(
                    quote.external_name, is_person_cat=is_person_cat
                )
                new_slug = canonical_slug(clean_name)
                new_name = clean_name
                new_film_sub = film_hint

            if new_slug and new_name:
                inactive_slug_hit = any(
                    c.slug == new_slug and not c.is_active
                    for c in ctx.contenders_by_category.get(cat_id, [])
                )
                if inactive_slug_hit:
                    stats["skipped_inactive"] += 1
                    continue

                temp_id = ctx.next_temp_id
                ctx.next_temp_id -= 1

                created = ContenderCreate(
                    temp_id=temp_id,
                    category_id=cat_id,
                    category_slug=quote.category_slug,
                    slug=new_slug,
                    name=new_name,
                    film_sub=new_film_sub,
                    has_pic=is_person_cat,
                )
                new_contenders.append(created)

                rec = ContenderRecord(
                    id=temp_id,
                    category_id=cat_id,
                    category_slug=quote.category_slug,
                    is_person_cat=is_person_cat,
                    slug=new_slug,
                    name=new_name,
                    is_active=True,
                )
                ctx.contenders_by_id[temp_id] = rec
                ctx.contenders_by_category.setdefault(cat_id, []).append(rec)
                _index_contender(active_index, rec)

                mappings[(source, quote.external_id)] = temp_id
                new_mappings.append(
                    MappingInsert(
                        show_id=ctx.show_id,
                        source=source,
                        external_id=quote.external_id,
                        external_name=quote.external_name,
                        contender_id=temp_id,
                    )
                )
                snapshots.append(
                    SnapshotInsert(
                        contender_id=temp_id,
                        source=source,
                        prob_pct=quote.prob_pct,
                        bid_pct=quote.bid_pct,
                        ask_pct=quote.ask_pct,
                        volume_usd=quote.volume_usd,
                        captured_at=now_utc,
                    )
                )
                latest_snapshots[(temp_id, source)] = LastSnapshot(quote.prob_pct, now_utc)
                seen_snapshots.add(temp_id)

                stats["auto_added"] += 1
                stats["auto_linked"] += 1
                stats["matched"] += 1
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

    return snapshots, new_contenders, new_mappings, unmapped, stats
