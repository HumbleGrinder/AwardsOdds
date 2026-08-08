from sqlalchemy import (
    Boolean, Date, DateTime, ForeignKey, Integer, Text,
    UniqueConstraint, Index, func
)
from sqlalchemy.orm import DeclarativeBase, mapped_column


class Base(DeclarativeBase):
    pass


class Event(Base):
    __tablename__ = "events"

    id = mapped_column(Integer, primary_key=True)
    slug = mapped_column(Text, nullable=False, unique=True)
    name = mapped_column(Text, nullable=False)
    ceremony_date = mapped_column(Date, nullable=True)
    active = mapped_column(Boolean, nullable=False, server_default="true")
    created_at = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())


class Category(Base):
    __tablename__ = "categories"
    __table_args__ = (
        UniqueConstraint("event_id", "slug", name="uq_categories_event_slug"),
    )

    id = mapped_column(Integer, primary_key=True)
    event_id = mapped_column(ForeignKey("events.id", ondelete="CASCADE"), nullable=False)
    slug = mapped_column(Text, nullable=False)
    name = mapped_column(Text, nullable=False)
    display_order = mapped_column(Integer, nullable=False, server_default="0")


class Nominee(Base):
    __tablename__ = "nominees"
    __table_args__ = (
        UniqueConstraint("category_id", "slug", name="uq_nominees_category_slug"),
    )

    id = mapped_column(Integer, primary_key=True)
    category_id = mapped_column(ForeignKey("categories.id", ondelete="CASCADE"), nullable=False)
    slug = mapped_column(Text, nullable=False)
    name = mapped_column(Text, nullable=False)
    display_order = mapped_column(Integer, nullable=False, server_default="0")


class Odds(Base):
    __tablename__ = "odds"
    __table_args__ = (
        UniqueConstraint("nominee_id", "source", name="uq_odds_nominee_source"),
        Index("ix_odds_nominee_source", "nominee_id", "source"),
    )

    id = mapped_column(Integer, primary_key=True)
    nominee_id = mapped_column(ForeignKey("nominees.id", ondelete="CASCADE"), nullable=False)
    source = mapped_column(Text, nullable=False)
    american_odds = mapped_column(Integer, nullable=False)
    scraped_at = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
