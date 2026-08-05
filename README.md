# AwardsOdds v2

Odds ingestion and comparison-data platform for [awardsodds.com](https://awardsodds.com).

## Status

**Phase 0: repository foundation.**

The immediate focus is a reliable Raspberry Pi-hosted ingestion platform for the active Oscars cycle. Final public website design and source-scraper implementation are intentionally deferred.

## Planned Stack

- Python 3.12+ with pip
- PostgreSQL
- Docker Compose
- FastAPI
- SQLAlchemy and Alembic
- systemd timers using `America/Toronto`
- Nginx and Cloudflare
- Tailscale for private administration

## Key Principles

- Preserve source payloads and append-only odds history.
- Promote only fully validated observations.
- Use explicit source aliases; never use fuzzy nominee matching in production.
- Keep secrets, logs, payload archives, and backups out of Git.
- Make Pi deployment and recovery repeatable.

## Documentation

- `handoff.md` — architecture, scope, lessons learned, and build order; source of truth
- `docs/runbook.md` — operational commands and incident procedures
- `docs/seasonal-activation.md` — annual event and market activation process
- `docs/source-notes.md` — source API behavior and mapping notes
- `docs/data-migration.md` — legacy Firebase migration notes

## Development Status

No application runtime exists yet. Follow the phased plan in `handoff.md`; do not deploy or add source scraping logic during Phase 0.
