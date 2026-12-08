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

    def test_open_phase_quarantine_and_inactive_non_resurrection(self) -> None:
        ctx = _make_context()
        now = datetime(2026, 12, 7, 18, 0, tzinfo=timezone.utc)
        show_cfg = {
            "phase": "open",
            "auto_add_min_prob_pct": 2.0,
            "quarantine_min_prob_pct": 1.5,
            "ignore_labels": ["Other", "Field", "Tie"],
        }

        quotes = [
            MarketQuote("polymarket", "oscars", "best-picture", "pm-mapped-active", "The Odyssey", Decimal("34.50")),
            MarketQuote("polymarket", "oscars", "best-picture", "pm-dropped", "Dropped Film", Decimal("0.50")),
            # Unmapped quote matching an inactive contender by name must NOT resurrect or quarantine
            MarketQuote("kalshi", "oscars", "best-picture", "KX-DROPPED", "Dropped Film", Decimal("5.00")),
            MarketQuote("polymarket", "oscars", "best-actor", "pm-chalamet", "Timothee Chalamet (Dune)", Decimal("19.00")),
            MarketQuote("polymarket", "oscars", "best-director", "pm-lord", "Phil Lord or Christopher Miller", Decimal("8.00")),
            # Ambiguous match stays quarantined instead of auto-adding duplicate
            MarketQuote("polymarket", "oscars", "best-picture", "pm-ambig", "Avatar", Decimal("6.00")),
            MarketQuote("polymarket", "oscars", "best-picture", "pm-other", "Other", Decimal("12.00")),
            MarketQuote("polymarket", "oscars", "best-picture", "pm-muted-before", "Old Noise", Decimal("5.00")),
            # Between [1.5%, 2.0%) -> quarantined without auto-adding
            MarketQuote("polymarket", "oscars", "best-picture", "pm-mid", "Mid Quarantine", Decimal("1.75")),
            # Below 1.5% -> dropped silently
            MarketQuote("polymarket", "oscars", "best-picture", "pm-tiny", "Tiny Longshot", Decimal("0.90")),
        ]

        snaps, new_contenders, new_maps, unmapped, stats = resolve_quotes_for_source(
            ctx=ctx,
            show_cfg=show_cfg,
            source="polymarket",
            quotes=quotes,
            now=now,
            min_delta_pct=Decimal("0.30"),
            heartbeat_hours=4.0,
        )

        self.assertEqual([s.contender_id for s in snaps], [1, 3, 4])
        self.assertEqual(new_contenders, [])
        self.assertEqual(
            [(m.external_id, m.contender_id) for m in new_maps],
            [("pm-chalamet", 3), ("pm-lord", 4)],
        )
        self.assertEqual(
            [(u.external_id, u.raw_odds) for u in unmapped],
            [("pm-ambig", "6.0%"), ("pm-mid", "1.8%")],
        )
        self.assertEqual(stats["skipped_inactive"], 2)
        self.assertEqual(stats["skipped_ignored"], 2)
        self.assertEqual(stats["skipped_below_floor"], 1)

    def test_open_phase_auto_add_and_cross_exchange_aliases_share_temp_id(self) -> None:
        ctx = _make_context()
        now = datetime(2026, 12, 7, 18, 0, tzinfo=timezone.utc)
        show_cfg = {
            "phase": "open",
            "auto_add_min_prob_pct": 2.0,
            "quarantine_min_prob_pct": 1.5,
            "ignore_labels": ["Other", "Tie"],
            "aliases": {
                "the-black-ball": {
                    "canonical_slug": "la-bola-negra",
                    "canonical_name": "La Bola Negra",
                },
                "lance-oppenheim": {
                    "canonical_slug": "nathan-fielder-and-lance-oppenheim",
                    "canonical_name": "Nathan Fielder & Lance Oppenheim",
                },
            },
        }

        pm_quotes = [
            MarketQuote("polymarket", "oscars", "best-picture", "pm-bola", "La Bola Negra", Decimal("10.50")),
            MarketQuote("polymarket", "oscars", "best-director", "pm-lance", "Lance Oppenheim", Decimal("10.65")),
        ]
        pm_snaps, pm_new_contenders, pm_new_maps, pm_unmapped, _ = resolve_quotes_for_source(
            ctx=ctx,
            show_cfg=show_cfg,
            source="polymarket",
            quotes=pm_quotes,
            now=now,
            min_delta_pct=Decimal("0.30"),
            heartbeat_hours=4.0,
        )

        self.assertEqual(len(pm_new_contenders), 2)
        self.assertEqual(pm_new_contenders[0].slug, "la-bola-negra")
        self.assertEqual(pm_new_contenders[0].temp_id, -1)
        self.assertEqual(pm_new_contenders[1].slug, "nathan-fielder-and-lance-oppenheim")
        self.assertEqual(pm_new_contenders[1].name, "Nathan Fielder & Lance Oppenheim")
        self.assertEqual(pm_new_contenders[1].temp_id, -2)
        self.assertEqual(pm_unmapped, [])
        self.assertEqual([s.contender_id for s in pm_snaps], [-1, -2])

        # Same run: Kalshi sees alias "The Black Ball" and comma co-directors -> binds to shared temp_ids -1 and -2!
        kx_quotes = [
            MarketQuote("kalshi", "oscars", "best-picture", "KX-BLA", "The Black Ball", Decimal("10.50")),
            MarketQuote("kalshi", "oscars", "best-director", "KX-NAT", "Nathan Fielder, Lance Oppenheim", Decimal("25.50")),
        ]
        kx_snaps, kx_new_contenders, kx_new_maps, kx_unmapped, _ = resolve_quotes_for_source(
            ctx=ctx,
            show_cfg=show_cfg,
            source="kalshi",
            quotes=kx_quotes,
            now=now,
            min_delta_pct=Decimal("0.30"),
            heartbeat_hours=4.0,
        )

        self.assertEqual(kx_new_contenders, [])
        self.assertEqual(kx_unmapped, [])
        self.assertEqual([(m.external_id, m.contender_id) for m in kx_new_maps], [("KX-BLA", -1), ("KX-NAT", -2)])
        self.assertEqual([s.contender_id for s in kx_snaps], [-1, -2])
        self.assertEqual(len(pm_new_maps), 2)

    def test_locked_phase_quarantines_normally_and_auto_adds_when_bootstrap_locked(self) -> None:
        show_cfg = {
            "phase": "locked",
            "auto_add_min_prob_pct": None,
            "quarantine_min_prob_pct": 0.0,
            "ignore_labels": ["Other", "Tie"],
        }
        now = datetime(2026, 12, 7, 18, 0, tzinfo=timezone.utc)
        quotes = [
            MarketQuote("kalshi", "critics-choice", "best-picture", "KX-TIE", "Tie", Decimal("1.00")),
            MarketQuote("kalshi", "critics-choice", "best-picture", "KX-SURPRISE", "Surprise Nominee", Decimal("0.80")),
        ]

        ctx_normal = _make_context()
        _, new_contenders, _, unmapped, stats = resolve_quotes_for_source(
            ctx=ctx_normal,
            show_cfg=show_cfg,
            source="kalshi",
            quotes=quotes,
            now=now,
            min_delta_pct=Decimal("0.30"),
            heartbeat_hours=4.0,
            bootstrap_locked=False,
        )
        self.assertEqual(new_contenders, [])
        self.assertEqual(len(unmapped), 1)
        self.assertEqual(unmapped[0].external_id, "KX-SURPRISE")
        self.assertEqual(stats["skipped_ignored"], 1)

        ctx_boot = _make_context()
        snaps, new_contenders_b, new_maps_b, unmapped_b, stats_b = resolve_quotes_for_source(
            ctx=ctx_boot,
            show_cfg=show_cfg,
            source="kalshi",
            quotes=quotes,
            now=now,
            min_delta_pct=Decimal("0.30"),
            heartbeat_hours=4.0,
            bootstrap_locked=True,
        )
        self.assertEqual(unmapped_b, [])
        self.assertEqual(len(new_contenders_b), 1)
        self.assertEqual(new_contenders_b[0].slug, "surprise-nominee")
        self.assertEqual(len(new_maps_b), 1)
        self.assertEqual(len(snaps), 1)
        self.assertEqual(stats_b["skipped_ignored"], 1)


if __name__ == "__main__":
    unittest.main()
