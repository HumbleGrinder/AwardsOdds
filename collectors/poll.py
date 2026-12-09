from __future__ import annotations

import argparse
import json
import os
import sys
import time
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path
from typing import Any

if __package__ is None or __package__ == "":
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from collectors.db import REPO_ROOT, get_database_url, load_env_file, load_show_contexts, persist_all_runs
from collectors.http_client import HttpClient
from collectors.kalshi import DEFAULT_KALSHI_BASE, fetch_kalshi_category
from collectors.matcher import resolve_quotes_for_source
from collectors.models import MarketQuote, ShowContext, SourceRunPlan
from collectors.polymarket import GAMMA_API_BASE, fetch_polymarket_category

DEFAULT_CONFIG_PATH = REPO_ROOT / "collectors" / "markets.json"
SOURCES = ("polymarket", "kalshi")


def load_markets_config(config_path: Path) -> dict[str, Any]:
    raw = json.loads(config_path.read_text(encoding="utf-8"))
    if not isinstance(raw, dict) or not isinstance(raw.get("shows"), dict):
        raise ValueError(f"Invalid markets config at {config_path}: missing 'shows' object")
    return raw


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Poll Polymarket & Kalshi public APIs into AwardsOdds PostgreSQL."
    )
    parser.add_argument(
        "--config",
        type=Path,
        default=DEFAULT_CONFIG_PATH,
        help="Path to declarative markets config JSON (default: collectors/markets.json)",
    )
    parser.add_argument(
        "--show",
        action="append",
        dest="shows",
        help="Show slug to poll (repeatable). Defaults to all enabled shows.",
    )
    parser.add_argument(
        "--source",
        choices=("all", "polymarket", "kalshi"),
        default="all",
        help="Exchange source to poll (default: all)",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Fetch and match without writing to PostgreSQL",
    )
    parser.add_argument(
        "--no-db",
        action="store_true",
        help="Requires --dry-run. Fetch live APIs and print parsed quotes without connecting to Postgres.",
    )
    parser.add_argument(
        "--force-write",
        action="store_true",
        help="Bypass snapshot write-deduplication and insert all active matched quotes",
    )
    parser.add_argument(
        "--bootstrap-locked",
        action="store_true",
        help="One-time bootstrap: auto-add all unmatched live nominees for phase='locked' shows",
    )
    parser.add_argument(
        "--include-disabled",
        action="store_true",
        help="Also poll shows with enabled=false or status='archived'",
    )
    parser.add_argument(
        "--verbose",
        action="store_true",
        help="Print per-quote matching details",
    )
    return parser.parse_args(argv)


def _fetch_category_quotes(
    client: HttpClient,
    source: str,
    show_slug: str,
    cat_slug: str,
    src_cfg: dict[str, Any],
    max_spread_pct: float,
    polymarket_base: str,
    kalshi_base: str,
) -> list[MarketQuote]:
    if source == "polymarket":
        return fetch_polymarket_category(
            client,
            show_slug=show_slug,
            category_slug=cat_slug,
            cfg=src_cfg,
            max_spread_pct=max_spread_pct,
            api_base=polymarket_base,
        )
    if source == "kalshi":
        return fetch_kalshi_category(
            client,
            show_slug=show_slug,
            category_slug=cat_slug,
            cfg=src_cfg,
            api_base=kalshi_base,
            max_spread_pct=max_spread_pct,
        )
    raise ValueError(f"Unsupported source: {source}")


def _print_dry_run_details(plan: SourceRunPlan, ctx: ShowContext, verbose: bool) -> None:
    if not verbose:
        return
    for c in plan.new_contenders:
        print(f"    [auto-add] {c.category_slug}::{c.slug} ('{c.name}', temp_id={c.temp_id})")
    for s in plan.snapshots:
        rec = ctx.contenders_by_id.get(s.contender_id)
        label = f"{rec.category_slug}::{rec.name}" if rec else f"contender_id={s.contender_id}"
        print(f"    [snap] {label} -> {s.prob_pct}% (bid={s.bid_pct}, ask={s.ask_pct})")
    for m in plan.new_mappings:
        print(f"    [auto-link] {m.external_id} ('{m.external_name}') -> contender_id={m.contender_id}")
    for u in plan.unmapped:
        print(
            f"    [quarantine] {u.category_hint} | {u.external_id} ('{u.external_name}') @ {u.raw_odds}"
        )


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    if args.no_db and not args.dry_run:
        print("[poll] ERROR: --no-db can only be used together with --dry-run.", file=sys.stderr)
        return 2

    load_env_file()

    try:
        config = load_markets_config(args.config)
    except Exception as exc:
        print(f"[poll] Failed to load config: {exc}", file=sys.stderr)
        return 1

    defaults = config.get("defaults") or {}
    min_delta_pct = Decimal(str(defaults.get("min_write_delta_pct", 0.3)))
    heartbeat_hours = float(defaults.get("heartbeat_hours", 4.0))
    max_spread_pct = float(defaults.get("max_spread_pct", 10.0))
    request_delay_sec = float(defaults.get("request_delay_sec", 0.25))
    source_delays = {
        "polymarket": float(defaults.get("polymarket_delay_sec", request_delay_sec)),
        "kalshi": float(defaults.get("kalshi_delay_sec", max(request_delay_sec, 0.5))),
    }
    polymarket_base = os.environ.get("POLYMARKET_API_BASE") or str(
        defaults.get("polymarket_api_base") or GAMMA_API_BASE
    )
    kalshi_base = os.environ.get("KALSHI_API_BASE") or str(
        defaults.get("kalshi_api_base") or DEFAULT_KALSHI_BASE
    )

    shows_cfg: dict[str, Any] = config["shows"]
    target_shows = args.shows if args.shows else list(shows_cfg.keys())

    selected_shows: list[tuple[str, dict[str, Any]]] = []
    for show_slug in target_shows:
        scfg = shows_cfg.get(show_slug)
        if not isinstance(scfg, dict):
            print(f"[poll] Unknown show '{show_slug}' in {args.config}", file=sys.stderr)
            return 1
        if not scfg.get("enabled", True) and not args.include_disabled and not args.shows:
            print(f"[poll] Skipping disabled show '{show_slug}'")
            continue
        selected_shows.append((show_slug, scfg))

    if not selected_shows:
        print("[poll] No enabled shows selected.")
        return 0

    selected_sources = SOURCES if args.source == "all" else (args.source,)

    dsn: str | None = None
    contexts: dict[str, ShowContext] = {}
    if not args.no_db:
        try:
            dsn = get_database_url()
            contexts = load_show_contexts(dsn, [slug for slug, _ in selected_shows])
        except Exception as exc:
            print(f"[poll] Database pre-load failed: {exc}", file=sys.stderr)
            return 1

    plans: list[SourceRunPlan] = []
    total_attempted = 0
    total_errored = 0
    made_http_call = False

    with HttpClient() as client:
        for show_slug, scfg in selected_shows:
            ctx = contexts.get(show_slug)
            if not args.no_db:
                if ctx is None:
                    print(
                        f"[poll] Show '{show_slug}' not found in award_shows table; skipping.",
                        file=sys.stderr,
                    )
                    continue
                if ctx.status == "archived" and not args.include_disabled:
                    print(f"[poll] Skipping archived show '{show_slug}'")
                    continue

            categories_cfg = scfg.get("categories") or {}

            for source in selected_sources:
                configured_cats: list[tuple[str, dict[str, Any]]] = []
                for cat_slug, cat_entry in categories_cfg.items():
                    if not isinstance(cat_entry, dict):
                        continue
                    src_cfg = cat_entry.get(source)
                    if isinstance(src_cfg, dict) and src_cfg:
                        configured_cats.append((cat_slug, src_cfg))

                if not configured_cats:
                    continue

                total_attempted += 1
                started_at = datetime.now(timezone.utc)
                all_quotes: list[MarketQuote] = []
                errors: list[str] = []

                src_delay = source_delays.get(source, request_delay_sec)
                for cat_slug, src_cfg in configured_cats:
                    if made_http_call and src_delay > 0:
                        time.sleep(src_delay)
                    made_http_call = True
                    try:
                        cat_quotes = _fetch_category_quotes(
                            client=client,
                            source=source,
                            show_slug=show_slug,
                            cat_slug=cat_slug,
                            src_cfg=src_cfg,
                            max_spread_pct=max_spread_pct,
                            polymarket_base=polymarket_base,
                            kalshi_base=kalshi_base,
                        )
                        all_quotes.extend(cat_quotes)
                        if args.verbose:
                            print(
                                f"  [fetch] {show_slug}/{source}/{cat_slug}: {len(cat_quotes)} quote(s)"
                            )
                    except Exception as exc:
                        err_msg = f"{cat_slug}: {exc}"
                        errors.append(err_msg)
                        print(f"  [error] {show_slug}/{source}/{err_msg}", file=sys.stderr)

                finished_at = datetime.now(timezone.utc)
                if len(errors) == 0:
                    status = "ok"
                elif len(errors) < len(configured_cats):
                    status = "partial"
                else:
                    status = "error"
                    total_errored += 1

                if args.no_db:
                    print(
                        f"[poll --dry-run --no-db] {show_slug}/{source} status={status} "
                        f"categories={len(configured_cats) - len(errors)}/{len(configured_cats)} "
                        f"quotes={len(all_quotes)}"
                    )
                    if args.verbose:
                        for q in all_quotes:
                            print(
                                f"    [quote] {q.category_slug} | {q.external_id} | "
                                f"{q.external_name} -> {q.prob_pct}% (bid={q.bid_pct}, ask={q.ask_pct})"
                            )
                    continue

                assert ctx is not None
                snapshots, new_contenders, new_mappings, unmapped, stats = resolve_quotes_for_source(
                    ctx=ctx,
                    show_cfg=scfg,
                    source=source,
                    quotes=all_quotes,
                    now=finished_at,
                    min_delta_pct=min_delta_pct,
                    heartbeat_hours=heartbeat_hours,
                    force_write=args.force_write,
                    bootstrap_locked=args.bootstrap_locked,
                )

                plan = SourceRunPlan(
                    show_id=ctx.show_id,
                    show_slug=show_slug,
                    source=source,
                    status=status,
                    fetched_count=len(all_quotes),
                    new_contenders=new_contenders,
                    snapshots=snapshots,
                    new_mappings=new_mappings,
                    unmapped=unmapped,
                    skipped_dedup=stats["skipped_dedup"],
                    skipped_inactive=stats["skipped_inactive"],
                    skipped_ignored=stats["skipped_ignored"],
                    skipped_below_floor=stats["skipped_below_floor"],
                    errors=errors,
                    started_at=started_at,
                    finished_at=finished_at,
                )
                plans.append(plan)

                mode_tag = "DRY-RUN" if args.dry_run else "PLAN"
                print(
                    f"[poll {mode_tag}] {show_slug}/{source} status={plan.status} "
                    f"fetched={plan.fetched_count} write_snaps={len(plan.snapshots)} "
                    f"auto_added={len(plan.new_contenders)} auto_linked={len(plan.new_mappings)} "
                    f"unmapped={len(plan.unmapped)} dedup_skip={plan.skipped_dedup} "
                    f"ignored={plan.skipped_ignored} below_floor={plan.skipped_below_floor} "
                    f"inactive={plan.skipped_inactive}"
                )
                if args.dry_run:
                    _print_dry_run_details(plan, ctx, args.verbose)

    if args.no_db:
        if total_attempted > 0 and total_errored == total_attempted:
            return 1
        return 0

    if args.dry_run:
        return 1 if (total_attempted > 0 and total_errored == total_attempted) else 0

    if plans:
        assert dsn is not None
        db_errors = persist_all_runs(dsn, plans)
        if db_errors:
            for msg in db_errors:
                print(f"[poll] DB write error: {msg}", file=sys.stderr)
            return 1
        total_contenders = sum(len(p.new_contenders) for p in plans)
        total_snaps = sum(len(p.snapshots) for p in plans)
        total_links = sum(len(p.new_mappings) for p in plans)
        total_unmapped = sum(len(p.unmapped) for p in plans)
        print(
            f"[poll] Committed {len(plans)} run(s): {total_contenders} new contender(s), "
            f"{total_snaps} snapshot(s), {total_links} new mapping(s), {total_unmapped} quarantined outcome(s)."
        )

    if total_attempted > 0 and total_errored == total_attempted:
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
