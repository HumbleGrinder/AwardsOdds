from __future__ import annotations

import unittest
from datetime import datetime, timedelta, timezone
from decimal import Decimal

from collectors.matcher import resolve_quotes_for_source, should_write_snapshot
from collectors.models import ContenderRecord, LastSnapshot, MarketQuote, ShowContext


def _make_context() -> ShowContext:
    pic_odyssey = ContenderRecord(
        id=1,
        category_id=10,
        category_slug="best-picture",
        is_person_cat=False,
        slug="the-odyssey",
        name="The Odyssey",
        is_active=True,
    )
    pic_dropped = ContenderRecord(
        id=2,
        category_id=10,
        category_slug="best-picture",
        is_person_cat=False,
        slug="dropped-film",
        name="Dropped Film",
        is_active=False,
    )
    dir_chalamet = ContenderRecord(
        id=3,
        category_id=20,
        category_slug="best-actor",
        is_person_cat=True,
        slug="timothee-chalamet",
        name="Timothée Chalamet",
        is_active=True,
    )
    dir_lord = ContenderRecord(
        id=4,
        category_id=30,
        category_slug="best-director",
        is_person_cat=True,
        slug="phil-lord-christopher-miller",
        name="Phil Lord & Christopher Miller",
        is_active=True,
    )
    amb_1 = ContenderRecord(
        id=5,
        category_id=10,
        category_slug="best-picture",
        is_person_cat=False,
        slug="avatar-fire",
        name="The Avatar",
        is_active=True,
    )
    amb_2 = ContenderRecord(
        id=6,
        category_id=10,
        category_slug="best-picture",
        is_person_cat=False,
        slug="avatar",
        name="Avatar",
        is_active=True,
    )

    all_recs = [pic_odyssey, pic_dropped, dir_chalamet, dir_lord, amb_1, amb_2]
    by_id = {r.id: r for r in all_recs}
    by_cat: dict[int, list[ContenderRecord]] = {}
    for r in all_recs:
        by_cat.setdefault(r.category_id, []).append(r)

    return ShowContext(
        show_id=1,
        slug="oscars",
        status="live",
        categories_by_slug={
            "best-picture": (10, False),
            "best-actor": (20, True),
            "best-director": (30, True),
        },
        contenders_by_id=by_id,
        contenders_by_category=by_cat,
        mappings={
            ("polymarket", "pm-dropped"): 2,
            ("polymarket", "pm-mapped-active"): 1,
            ("kalshi", "best-picture::the-odyssey"): 1,
        },
        resolved_unmapped={("polymarket", "pm-muted-before")},
        latest_snapshots={},
    )


class MatcherTests(unittest.TestCase):
    def test_should_write_snapshot_dedup_heartbeat_rollover_and_force(self) -> None:
        t0 = datetime(2026, 12, 7, 18, 0, tzinfo=timezone.utc)
        last = LastSnapshot(prob_pct=Decimal("35.00"), captured_at=t0)

        self.assertTrue(should_write_snapshot(None, Decimal("35.00"), t0))
        self.assertFalse(
            should_write_snapshot(last, Decimal("35.20"), t0 + timedelta(minutes=30))
        )
        self.assertTrue(
            should_write_snapshot(last, Decimal("35.30"), t0 + timedelta(minutes=30))
        )
        self.assertTrue(
            should_write_snapshot(last, Decimal("35.05"), t0 + timedelta(hours=4))
        )
        # UTC midnight rollover triggers write even if < 4h and flat
        late_night = LastSnapshot(
            prob_pct=Decimal("35.00"),
            captured_at=datetime(2026, 12, 7, 23, 30, tzinfo=timezone.utc),
        )
        after_midnight = datetime(2026, 12, 8, 0, 15, tzinfo=timezone.utc)
        self.assertTrue(should_write_snapshot(late_night, Decimal("35.00"), after_midnight))
        self.assertTrue(
            should_write_snapshot(
                last,
                Decimal("35.00"),
                t0 + timedelta(minutes=5),
                force_write=True,
            )
        )

    def test_three_tier_resolution_open_phase(self) -> None:
        ctx = _make_context()
        now = datetime(2026, 12, 7, 18, 0, tzinfo=timezone.utc)
        show_cfg = {
            "phase": "open",
            "quarantine_min_prob_pct": 1.5,
            "ignore_labels": ["Other", "Field"],
        }

        quotes = [
            # Tier 1 active hit
            MarketQuote("polymarket", "oscars", "best-picture", "pm-mapped-active", "The Odyssey", Decimal("34.50")),
            # Tier 1 inactive contender -> silently skipped
            MarketQuote("polymarket", "oscars", "best-picture", "pm-dropped", "Dropped Film", Decimal("0.50")),
            # Tier 2 unambiguous accent match
            MarketQuote("polymarket", "oscars", "best-actor", "pm-chalamet", "Timothee Chalamet (Dune)", Decimal("19.00")),
            # Tier 2 unambiguous conjunction match
            MarketQuote("polymarket", "oscars", "best-director", "pm-lord", "Phil Lord or Christopher Miller", Decimal("8.00")),
            # Tier 2 ambiguous match -> falls through to Tier 3 quarantine
            MarketQuote("polymarket", "oscars", "best-picture", "pm-ambig", "Avatar", Decimal("6.00")),
            # Tier 3 ignored label
            MarketQuote("polymarket", "oscars", "best-picture", "pm-other", "Other", Decimal("12.00")),
            # Tier 3 previously resolved=TRUE
            MarketQuote("polymarket", "oscars", "best-picture", "pm-muted-before", "Old Noise", Decimal("5.00")),
            # Tier 3 below open floor (1.5%)
            MarketQuote("polymarket", "oscars", "best-picture", "pm-tiny", "Tiny Longshot", Decimal("0.90")),
            # Tier 3 above open floor -> quarantined
            MarketQuote("polymarket", "oscars", "best-picture", "pm-emerging", "Emerging Indie", Decimal("4.20")),
        ]

        snaps, new_maps, unmapped, stats = resolve_quotes_for_source(
            ctx=ctx,
            show_cfg=show_cfg,
            source="polymarket",
            quotes=quotes,
            now=now,
            min_delta_pct=Decimal("0.30"),
            heartbeat_hours=4.0,
        )

        self.assertEqual([s.contender_id for s in snaps], [1, 3, 4])
        self.assertEqual([(m.external_id, m.contender_id) for m in new_maps], [("pm-chalamet", 3), ("pm-lord", 4)])
        self.assertEqual([(u.external_id, u.raw_odds) for u in unmapped], [("pm-ambig", "6.0%"), ("pm-emerging", "4.2%")])
        self.assertEqual(stats["skipped_inactive"], 1)
        self.assertEqual(stats["skipped_ignored"], 2)
        self.assertEqual(stats["skipped_below_floor"], 1)

    def test_locked_phase_quarantines_all_unmapped_even_low_prob(self) -> None:
        ctx = _make_context()
        now = datetime(2026, 12, 7, 18, 0, tzinfo=timezone.utc)
        show_cfg = {
            "phase": "locked",
            "quarantine_min_prob_pct": 0.0,
            "ignore_labels": ["Other"],
        }
        quotes = [
            MarketQuote("kalshi", "oscars", "best-picture", "KX-SURPRISE", "Surprise Nominee", Decimal("0.80")),
        ]
        _, _, unmapped, _ = resolve_quotes_for_source(
            ctx=ctx,
            show_cfg=show_cfg,
            source="kalshi",
            quotes=quotes,
            now=now,
            min_delta_pct=Decimal("0.30"),
            heartbeat_hours=4.0,
        )
        self.assertEqual(len(unmapped), 1)
        self.assertEqual(unmapped[0].external_id, "KX-SURPRISE")


if __name__ == "__main__":
    unittest.main()
