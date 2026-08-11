from fastapi import Depends, FastAPI
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.db import get_db
from app import crud, schemas

app = FastAPI(title="AwardsOdds API", version="0.1.0")


@app.get("/health")
def health(db: Session = Depends(get_db)):
    db.execute(text("SELECT 1"))
    return {"status": "ok"}


@app.get("/events", response_model=list[schemas.EventOut])
def get_events(db: Session = Depends(get_db)):
    return crud.list_events(db)


@app.get("/events/{event_slug}/categories", response_model=list[schemas.CategoryOut])
def get_categories(event_slug: str, db: Session = Depends(get_db)):
    return crud.list_categories(db, event_slug)


@app.get("/events/{event_slug}/odds", response_model=list[schemas.OddsRowOut])
def get_event_odds(event_slug: str, db: Session = Depends(get_db)):
    return crud.list_event_odds(db, event_slug)


@app.get("/events/{event_slug}/categories/{category_slug}/odds", response_model=list[schemas.OddsRowOut])
def get_category_odds(event_slug: str, category_slug: str, db: Session = Depends(get_db)):
    return crud.list_category_odds(db, event_slug, category_slug)


@app.post("/admin/events", response_model=schemas.EventOut)
def post_event(payload: schemas.EventCreate, db: Session = Depends(get_db)):
    return crud.create_event(db, payload)


@app.post("/admin/categories", response_model=schemas.CategoryOut)
def post_category(payload: schemas.CategoryCreate, db: Session = Depends(get_db)):
    return crud.create_category(db, payload)


@app.post("/admin/nominees", response_model=schemas.NomineeOut)
def post_nominee(payload: schemas.NomineeCreate, db: Session = Depends(get_db)):
    return crud.create_nominee(db, payload)


@app.post("/admin/odds/upsert", response_model=schemas.OddsUpsertOut)
def post_odds(payload: schemas.OddsUpsert, db: Session = Depends(get_db)):
    return crud.upsert_odds(db, payload)


@app.post("/admin/nominees/bulk", response_model=schemas.NomineeBulkOut)
def post_nominees_bulk(payload: schemas.NomineeBulkCreate, db: Session = Depends(get_db)):
    return crud.bulk_create_nominees(db, payload)
