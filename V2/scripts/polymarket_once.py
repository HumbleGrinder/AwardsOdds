import json
import math
import re
import sys
from typing import Optional

import requests
from sqlalchemy import text

from app.db import SessionLocal

EVENT_SLUG = "oscars-2027-best-picture-winner-20260727173620857"
EVENT_DB_SLUG = "oscars-2027"
CATEGORY_DB_SLUG = "best-picture"
SOURCE = "polymarket"


def slugify(value: str) -> str:
    value = value.lower().strip()
    value = re.sub(r"^(the|a|an)\s+", "", value)
    value = re.sub(r"[^a-z0-9]+", "-", value)
    value = re.sub(r"-+", "-", value).strip("-")
    return value


def probability_to_american(prob: float) -> Optional[int]:
    if prob <= 0 or prob >= 1:
        return None
    if prob > 0.5:
        return int(round(-(prob / (1 - prob)) * 100))
    return int(round(((1 - prob) / prob) * 100))


def fetch_event(slug: str) -> dict:
    url = f"https://gamma-api.polymarket.com/events/slug/{slug}"
    r = requests.get(url, timeout=30)
    r.raise_for_status()
    return r.json()


def main():
    event = fetch_event(EVENT_SLUG)
    markets = event.get("markets") or []
    if not markets:
        print("No markets found")
        sys.exit(1)

    db = SessionLocal()
    try:
        nominee_rows = db.execute(
            text("""
                SELECT n.id, n.slug, n.name
                FROM nominees n
                JOIN categories c ON c.id = n.category_id
                JOIN events e ON e.id = c.event_id
                WHERE e.slug = :event_slug
                  AND c.slug = :category_slug
            """),
            {"event_slug": EVENT_DB_SLUG, "category_slug": CATEGORY_DB_SLUG},
        ).mappings().all()

        nominee_by_slug = {row["slug"]: row["id"] for row in nominee_rows}
        updates = []

        for market in markets:
            nominee_name = market.get("groupItemTitle") or market.get("question") or ""
            if not nominee_name:
                continue

            raw_outcomes = market.get("outcomes")
            raw_prices = market.get("outcomePrices")
            if not raw_outcomes or not raw_prices:
                continue

            outcomes = json.loads(raw_outcomes)
            prices = json.loads(raw_prices)

            yes_idx = next((i for i, x in enumerate(outcomes) if str(x).lower() == "yes"), None)
            if yes_idx is None:
                continue

            prob = float(prices[yes_idx])
            american = probability_to_american(prob)
            if american is None:
                continue

            nominee_slug = slugify(nominee_name)
            nominee_id = nominee_by_slug.get(nominee_slug)
            if nominee_id is None:
                print(f"Skipping unmatched nominee: {nominee_name} -> {nominee_slug}")
                continue

            db.execute(
                text("""
                    INSERT INTO odds (nominee_id, source, american_odds)
                    VALUES (:nominee_id, :source, :american_odds)
                    ON CONFLICT (nominee_id, source)
                    DO UPDATE SET
                        american_odds = EXCLUDED.american_odds,
                        scraped_at = now()
                """),
                {
                    "nominee_id": nominee_id,
                    "source": SOURCE,
                    "american_odds": american,
                },
            )
            updates.append((nominee_name, nominee_slug, american))

        db.commit()
        print(f"Upserted {len(updates)} odds rows")
        for row in updates:
            print(row)

    finally:
        db.close()


if __name__ == "__main__":
    main()
