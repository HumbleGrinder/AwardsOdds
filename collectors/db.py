from __future__ import annotations

import os
from pathlib import Path
from typing import Any

from collectors.models import (
    ContenderRecord,
    LastSnapshot,
    ShowContext,
    SourceRunPlan,
)

REPO_ROOT = Path(__file__).resolve().parent.parent


def load_env_file(env_path: Path = REPO_ROOT / ".env") -> None:
    if not env_path.exists():
        return
    for raw in env_path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        key = key.strip()
        val = val.strip()
        if (val.startswith('"') and val.endswith('"')) or (
            val.startswith("'") and val.endswith("'")
        ):
            val = val[1:-1]
        if key and key not in os.environ:
            os.environ[key] = val


def get_database_url(env_path: Path = REPO_ROOT / ".env") -> str:
    load_env_file(env_path)
    url = os.environ.get("DATABASE_URL", "").strip()
    if not url:
        raise RuntimeError(
            "DATABASE_URL is not set. Configure DATABASE_URL in .env or environment variables (see .env.example)."
        )
    return url


def open_connection(dsn: str | None = None) -> Any:
    try:
        import psycopg
    except ImportError as exc:  # pragma: no cover - requires Pi venv psycopg
        raise RuntimeError(
            "psycopg is not installed. Run inside ~/bots-venv or install collectors/requirements.txt."
        ) from exc

    conn_str = dsn or get_database_url()
    return psycopg.connect(conn_str, connect_timeout=15)


def load_show_contexts(dsn: str, show_slugs: list[str]) -> dict[str, ShowContext]:
    if not show_slugs:
        return {}

    contexts: dict[str, ShowContext] = {}
    with open_connection(dsn) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT id, slug, status
                FROM award_shows
                WHERE slug = ANY(%s)
                """,
                (show_slugs,),
            )
            show_rows = cur.fetchall()
            if not show_rows:
                return {}

            show_ids: list[int] = []
            by_show_id: dict[int, ShowContext] = {}
            for show_id, slug, status in show_rows:
                ctx = ShowContext(
                    show_id=show_id,
                    slug=slug,
                    status=status,
                    categories_by_slug={},
                    contenders_by_id={},
                    contenders_by_category={},
                    mappings={},
                    resolved_unmapped=set(),
                    latest_snapshots={},
                )
                contexts[slug] = ctx
                by_show_id[show_id] = ctx
                show_ids.append(show_id)

            cur.execute(
                """
                SELECT id, show_id, slug, is_person_cat
                FROM categories
                WHERE show_id = ANY(%s) AND is_active = TRUE
                """,
                (show_ids,),
            )
            for cat_id, show_id, cat_slug, is_person_cat in cur.fetchall():
                ctx = by_show_id.get(show_id)
                if ctx is not None:
                    ctx.categories_by_slug[cat_slug] = (cat_id, bool(is_person_cat))

            cur.execute(
                """
                SELECT c.id, cat.show_id, c.category_id, cat.slug, cat.is_person_cat,
                       c.slug, c.name, c.is_active
                FROM contenders c
                JOIN categories cat ON cat.id = c.category_id
                WHERE cat.show_id = ANY(%s)
                ORDER BY c.id ASC
                """,
                (show_ids,),
            )
            for (
                contender_id,
                show_id,
                category_id,
                cat_slug,
                is_person_cat,
                c_slug,
                c_name,
                is_active,
            ) in cur.fetchall():
                ctx = by_show_id.get(show_id)
                if ctx is None:
                    continue
                rec = ContenderRecord(
                    id=contender_id,
                    category_id=category_id,
                    category_slug=cat_slug,
                    is_person_cat=bool(is_person_cat),
                    slug=c_slug,
                    name=c_name,
                    is_active=bool(is_active),
                )
                ctx.contenders_by_id[contender_id] = rec
                ctx.contenders_by_category.setdefault(category_id, []).append(rec)

            cur.execute(
                """
                SELECT show_id, source, external_id, contender_id
                FROM external_mappings
                WHERE show_id = ANY(%s)
                """,
                (show_ids,),
            )
            for show_id, source, external_id, contender_id in cur.fetchall():
                ctx = by_show_id.get(show_id)
                if ctx is not None:
                    ctx.mappings[(source, external_id)] = contender_id

            cur.execute(
                """
                SELECT show_id, source, external_id
                FROM unmapped_outcomes
                WHERE show_id = ANY(%s) AND resolved = TRUE
                """,
                (show_ids,),
            )
            for show_id, source, external_id in cur.fetchall():
                ctx = by_show_id.get(show_id)
                if ctx is not None:
                    ctx.resolved_unmapped.add((source, external_id))

            cur.execute(
                """
                SELECT DISTINCT ON (ms.contender_id, ms.source)
                       cat.show_id, ms.contender_id, ms.source, ms.prob_pct, ms.captured_at
                FROM market_snapshots ms
                JOIN contenders c ON c.id = ms.contender_id
                JOIN categories cat ON cat.id = c.category_id
                WHERE cat.show_id = ANY(%s)
                ORDER BY ms.contender_id, ms.source, ms.captured_at DESC
                """,
                (show_ids,),
            )
            for show_id, contender_id, source, prob_pct, captured_at in cur.fetchall():
                ctx = by_show_id.get(show_id)
                if ctx is not None:
                    ctx.latest_snapshots[(contender_id, source)] = LastSnapshot(
                        prob_pct=prob_pct,
                        captured_at=captured_at,
                    )

    return contexts


def persist_source_run(
    conn: Any,
    plan: SourceRunPlan,
    resolved_temp_ids: dict[int, int] | None = None,
) -> None:
    error_message = "; ".join(plan.errors)[:2000] if plan.errors else None
    local_resolved: dict[int, int] = {}

    def _resolve_id(contender_id: int) -> int:
        if contender_id >= 0:
            return contender_id
        if contender_id in local_resolved:
            return local_resolved[contender_id]
        if resolved_temp_ids is not None and contender_id in resolved_temp_ids:
            return resolved_temp_ids[contender_id]
        raise RuntimeError(f"Unresolved temporary contender_id={contender_id}")

    with conn.transaction():
        with conn.cursor() as cur:
            for c in plan.new_contenders:
                cur.execute(
                    """
                    INSERT INTO contenders (category_id, slug, name, film_sub, has_pic, is_active)
                    VALUES (%s, %s, %s, %s, %s, TRUE)
                    ON CONFLICT (category_id, slug) DO UPDATE SET
                      name = EXCLUDED.name,
                      film_sub = CASE WHEN EXCLUDED.film_sub <> '' THEN EXCLUDED.film_sub ELSE contenders.film_sub END
                    RETURNING id
                    """,
                    (c.category_id, c.slug, c.name, c.film_sub, c.has_pic),
                )
                row = cur.fetchone()
                if not row:
                    raise RuntimeError(f"Failed to upsert contender {c.category_slug}::{c.slug}")
                local_resolved[c.temp_id] = int(row[0])

            if plan.new_mappings:
                cur.executemany(
                    """
                    INSERT INTO external_mappings (show_id, source, external_id, external_name, contender_id)
                    VALUES (%s, %s, %s, %s, %s)
                    ON CONFLICT (show_id, source, external_id) DO UPDATE SET
                      external_name = EXCLUDED.external_name,
                      contender_id = EXCLUDED.contender_id
                    """,
                    [
                        (
                            m.show_id,
                            m.source,
                            m.external_id,
                            m.external_name,
                            _resolve_id(m.contender_id),
                        )
                        for m in plan.new_mappings
                    ],
                )
                cur.executemany(
                    """
                    UPDATE unmapped_outcomes
                    SET resolved = TRUE
                    WHERE show_id = %s AND source = %s AND external_id = %s AND resolved = FALSE
                    """,
                    [(m.show_id, m.source, m.external_id) for m in plan.new_mappings],
                )

            if plan.snapshots:
                cur.executemany(
                    """
                    INSERT INTO market_snapshots (contender_id, source, prob_pct, bid_pct, ask_pct, volume_usd, captured_at)
                    VALUES (%s, %s, %s, %s, %s, %s, %s)
                    """,
                    [
                        (
                            _resolve_id(s.contender_id),
                            s.source,
                            s.prob_pct,
                            s.bid_pct,
                            s.ask_pct,
                            s.volume_usd,
                            s.captured_at,
                        )
                        for s in plan.snapshots
                    ],
                )

            if plan.unmapped:
                cur.executemany(
                    """
                    INSERT INTO unmapped_outcomes (show_id, source, external_id, external_name, category_hint, raw_odds, last_seen_at, resolved)
                    VALUES (%s, %s, %s, %s, %s, %s, NOW(), FALSE)
                    ON CONFLICT (show_id, source, external_id) DO UPDATE SET
                      external_name = EXCLUDED.external_name,
                      category_hint = EXCLUDED.category_hint,
                      raw_odds = EXCLUDED.raw_odds,
                      last_seen_at = NOW()
                    """,
                    [
                        (
                            u.show_id,
                            u.source,
                            u.external_id,
                            u.external_name,
                            u.category_hint,
                            u.raw_odds,
                        )
                        for u in plan.unmapped
                    ],
                )

            cur.execute(
                """
                INSERT INTO ingest_runs (show_id, source, status, rows_written, unmapped_cnt, error_message, started_at, finished_at)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                """,
                (
                    plan.show_id,
                    plan.source,
                    plan.status,
                    len(plan.snapshots),
                    len(plan.unmapped),
                    error_message,
                    plan.started_at,
                    plan.finished_at,
                ),
            )

    if resolved_temp_ids is not None and local_resolved:
        resolved_temp_ids.update(local_resolved)


def persist_all_runs(dsn: str, plans: list[SourceRunPlan]) -> list[str]:
    if not plans:
        return []
    db_errors: list[str] = []
    resolved_temp_ids: dict[int, int] = {}
    with open_connection(dsn) as conn:
        for plan in plans:
            try:
                persist_source_run(conn, plan, resolved_temp_ids=resolved_temp_ids)
            except Exception as exc:
                db_errors.append(f"{plan.show_slug}/{plan.source}: {exc}")
    return db_errors
