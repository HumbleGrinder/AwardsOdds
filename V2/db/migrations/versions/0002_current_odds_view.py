"""current_odds view"""

from alembic import op

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
    CREATE VIEW current_odds AS
    SELECT
        e.slug AS event_slug,
        e.name AS event_name,
        c.slug AS category_slug,
        c.name AS category_name,
        c.display_order AS category_order,
        n.slug AS nominee_slug,
        n.name AS nominee_name,
        n.display_order AS nominee_order,
        o.source,
        o.american_odds,
        o.scraped_at
    FROM odds o
    JOIN nominees n ON n.id = o.nominee_id
    JOIN categories c ON c.id = n.category_id
    JOIN events e ON e.id = c.event_id
    WHERE e.active = true
    ORDER BY c.display_order, n.display_order, o.source;
    """)


def downgrade() -> None:
    op.execute("DROP VIEW IF EXISTS current_odds;")
