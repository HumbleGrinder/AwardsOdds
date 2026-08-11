from sqlalchemy import text
from sqlalchemy.dialects.postgresql import insert

from app.models import Event, Category, Nominee, Odds


def list_events(db):
    return (
        db.query(Event)
        .order_by(Event.active.desc(), Event.ceremony_date.desc(), Event.id.asc())
        .all()
    )


def list_categories(db, event_slug: str):
    return (
        db.query(Category)
        .join(Event, Category.event_id == Event.id)
        .filter(Event.slug == event_slug)
        .order_by(Category.display_order.asc(), Category.id.asc())
        .all()
    )


def list_event_odds(db, event_slug: str):
    result = db.execute(
        text("""
            SELECT
                event_slug,
                event_name,
                category_slug,
                category_name,
                category_order,
                nominee_slug,
                nominee_name,
                nominee_order,
                source,
                american_odds,
                scraped_at
            FROM current_odds
            WHERE event_slug = :event_slug
            ORDER BY category_order, nominee_order, source
        """),
        {"event_slug": event_slug},
    )
    return [dict(row._mapping) for row in result]


def list_category_odds(db, event_slug: str, category_slug: str):
    result = db.execute(
        text("""
            SELECT
                event_slug,
                event_name,
                category_slug,
                category_name,
                category_order,
                nominee_slug,
                nominee_name,
                nominee_order,
                source,
                american_odds,
                scraped_at
            FROM current_odds
            WHERE event_slug = :event_slug
              AND category_slug = :category_slug
            ORDER BY nominee_order, source
        """),
        {"event_slug": event_slug, "category_slug": category_slug},
    )
    return [dict(row._mapping) for row in result]


def create_event(db, payload):
    obj = Event(**payload.model_dump())
    db.add(obj)
    db.commit()
    db.refresh(obj)
    return obj


def create_category(db, payload):
    obj = Category(**payload.model_dump())
    db.add(obj)
    db.commit()
    db.refresh(obj)
    return obj


def create_nominee(db, payload):
    obj = Nominee(**payload.model_dump())
    db.add(obj)
    db.commit()
    db.refresh(obj)
    return obj


def upsert_odds(db, payload):
    stmt = insert(Odds).values(
        nominee_id=payload.nominee_id,
        source=payload.source,
        american_odds=payload.american_odds,
    )
    stmt = stmt.on_conflict_do_update(
        constraint="uq_odds_nominee_source",
        set_={"american_odds": payload.american_odds},
    )
    db.execute(stmt)
    db.commit()
    return {
        "nominee_id": payload.nominee_id,
        "source": payload.source,
        "american_odds": payload.american_odds,
        "status": "ok",
    }


def bulk_create_nominees(db, payload):
    rows = [
        {
            "category_id": payload.category_id,
            "slug": item.slug,
            "name": item.name,
            "display_order": item.display_order,
        }
        for item in payload.nominees
    ]

    stmt = insert(Nominee).values(rows)
    stmt = stmt.on_conflict_do_nothing(
        index_elements=["category_id", "slug"]
    )

    result = db.execute(stmt)
    db.commit()

    return {
        "inserted": result.rowcount or 0,
        "category_id": payload.category_id,
    }
