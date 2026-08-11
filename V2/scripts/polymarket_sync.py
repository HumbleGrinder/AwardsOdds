import json
import re
import sys
import unicodedata
import requests
from sqlalchemy import text
from app.db import SessionLocal

SOURCE = "polymarket"

EVENT_SLUGS = {
    "best-picture": "oscars-2027-best-picture-winner-20260727173620857",
    "best-director": "oscars-2027-best-director-winner-20260727173335231",
    "best-actor": "oscars-2027-best-actor-winner-20260727174302919",
    "best-actress": "oscars-2027-best-actress-winner-20260727174350980",
    "best-supporting-actor": "oscars-2027-best-supporting-actor-winner-1754500000000",
    "best-supporting-actress": "oscars-2027-best-supporting-actress-winner-1754500000000",
    "best-adapted-screenplay": "oscars-2027-best-adapted-screenplay-winner-1754500000000",
    "best-original-screenplay": "oscars-2027-best-original-screenplay-winner-1754500000000",
    "best-cinematography": "oscars-2027-best-cinematography-winner-1754500000000",
    "best-visual-effects": "oscars-2027-best-visual-effects-winner-1754500000000",
    "best-casting": "oscars-2027-best-casting-winner-1754500000000",
    "best-documentary-feature-film": "oscars-2027-best-documentary-feature-film-winner-1754500000000",
    "best-international-feature-film": "oscars-2027-best-international-feature-film-winner-1754500000000",
    "best-animated-feature-film": "oscars-2027-best-animated-feature-film-winner-1754500000000",
    "best-original-score": "oscars-2027-best-original-score-winner-1754500000000",
}

def slugify(value: str) -> str:
    value = unicodedata.normalize("NFKD", value)
    value = value.encode("ascii", "ignore").decode("ascii")
    value = value.lower().strip()
    value = value.replace("'", "")
    value = re.sub(r"^(the|a|an)\s+", "", value)
    value = re.sub(r"[^a-z0-9]+", "-", value)
    value = re.sub(r"-+", "-", value).strip("-")
    return value

def probability_to_american(prob: float):
    if prob <= 0 or prob >= 1:
        return None
    if prob > 0.5:
        return int(round(-(prob / (1 - prob)) * 100))
    return int(round(((1 - prob) / prob) * 100))

def fetch_event(slug: str) -> dict:
    r = requests.get(f"https://gamma-api.polymarket.com/events/slug/{slug}", timeout=30)
    r.raise_for_status()
    return r.json()

def sync_category(db, event_slug: str, category_slug: str):
    event = fetch_event(event_slug)
    markets = event.get("markets") or []
    if not markets:
        print(f"Skipping {category_slug}: no markets")
        return 0

    nominee_rows = db.execute(
        text("""
            SELECT n.id, n.slug
            FROM nominees n
            JOIN categories c ON c.id = n.category_id
            JOIN events e ON e.id = c.event_id
            WHERE e.slug = :event_slug AND c.slug = :category_slug
        """),
        {"event_slug": "oscars-2027", "category_slug": category_slug},
    ).mappings().all()

    nominee_by_slug = {row["slug"]: row["id"] for row in nominee_rows}
    updates = []

    for market in markets:
        nominee_name = market.get("groupItemTitle") or market.get("question") or ""
        raw_outcomes = market.get("outcomes")
        raw_prices = market.get("outcomePrices")
        if not nominee_name or not raw_outcomes or not raw_prices:
            continue

        outcomes = json.loads(raw_outcomes)
        prices = json.loads(raw_prices)
        yes_idx = next((i for i, x in enumerate(outcomes) if str(x).lower() == "yes"), None)
        if yes_idx is None:
            continue

        american = probability_to_american(float(prices[yes_idx]))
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
                DO UPDATE SET american_odds = EXCLUDED.american_odds,
                              scraped_at = now()
            """),
            {"nominee_id": nominee_id, "source": SOURCE, "american_odds": american},
        )
        updates.append((nominee_name, nominee_slug, american))

    db.commit()
    print(f"{category_slug}: upserted {len(updates)} rows")
    return len(updates)

def main():
    db = SessionLocal()
    try:
        total = 0
        for category_slug, event_slug in EVENT_SLUGS.items():
            try:
                total += sync_category(db, event_slug, category_slug)
            except Exception as e:
                print(f"Failed {category_slug}: {e}")
        print(f"Total upserted: {total}")
    finally:
        db.close()

if __name__ == "__main__":
    main()
