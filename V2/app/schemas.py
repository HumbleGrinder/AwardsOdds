from datetime import date, datetime
from pydantic import BaseModel, ConfigDict


class EventCreate(BaseModel):
    slug: str
    name: str
    ceremony_date: date | None = None
    active: bool = True


class CategoryCreate(BaseModel):
    event_id: int
    slug: str
    name: str
    display_order: int = 0


class NomineeCreate(BaseModel):
    category_id: int
    slug: str
    name: str
    display_order: int = 0


class OddsUpsert(BaseModel):
    nominee_id: int
    source: str
    american_odds: int


class EventOut(BaseModel):
    id: int
    slug: str
    name: str
    ceremony_date: date | None
    active: bool

    model_config = ConfigDict(from_attributes=True)


class CategoryOut(BaseModel):
    id: int
    event_id: int
    slug: str
    name: str
    display_order: int

    model_config = ConfigDict(from_attributes=True)


class NomineeOut(BaseModel):
    id: int
    category_id: int
    slug: str
    name: str
    display_order: int

    model_config = ConfigDict(from_attributes=True)


class OddsUpsertOut(BaseModel):
    nominee_id: int
    source: str
    american_odds: int
    status: str


class OddsRowOut(BaseModel):
    event_slug: str
    event_name: str
    category_slug: str
    category_name: str
    category_order: int
    nominee_slug: str
    nominee_name: str
    nominee_order: int
    source: str
    american_odds: int
    scraped_at: datetime

class NomineeBulkItem(BaseModel):
    slug: str
    name: str
    display_order: int = 0


class NomineeBulkCreate(BaseModel):
    category_id: int
    nominees: list[NomineeBulkItem]


class NomineeBulkOut(BaseModel):
    inserted: int
    category_id: int
