from __future__ import annotations

import unittest
from decimal import Decimal

from collectors.normalize import (
    canonical_slug,
    extract_parenthetical_hint,
    is_ignored_label,
    match_keys,
    normalize_probability,
    preferred_display_name,
    quantize_pct,
)


class NormalizeTests(unittest.TestCase):
    def test_canonical_slug_preserves_articles_and_folds_accents(self) -> None:
        self.assertEqual(canonical_slug("The Odyssey"), "the-odyssey")
        self.assertEqual(canonical_slug("Timothée Chalamet"), "timothee-chalamet")
        self.assertEqual(canonical_slug("Sandra Hüller"), "sandra-huller")
        self.assertEqual(canonical_slug("Alejandro G. Iñárritu"), "alejandro-g-inarritu")
        self.assertEqual(canonical_slug("Lupita Nyong'o"), "lupita-nyongo")

    def test_match_keys_handle_articles_conjunctions_commas_and_parentheticals(self) -> None:
        odyssey_keys = match_keys("The Odyssey", is_person_cat=False)
        self.assertIn("the-odyssey", odyssey_keys)
        self.assertIn("odyssey", odyssey_keys)

        lord_or = match_keys("Phil Lord or Christopher Miller", is_person_cat=True)
        lord_amp = match_keys("Phil Lord & Christopher Miller", is_person_cat=True)
        self.assertTrue(lord_or & lord_amp)

        comma_dirs = match_keys("Nathan Fielder, Lance Oppenheim", is_person_cat=True)
        amp_dirs = match_keys("Nathan Fielder & Lance Oppenheim", is_person_cat=True)
        or_dirs = match_keys("Nathan Fielder or Lance Oppenheim", is_person_cat=True)
        self.assertTrue(comma_dirs & amp_dirs & or_dirs)

        damon_paren = match_keys("Matt Damon (The Odyssey)", is_person_cat=True)
        self.assertIn("matt-damon", damon_paren)

        name, hint = extract_parenthetical_hint("Matt Damon (The Odyssey)")
        self.assertEqual(name, "Matt Damon")
        self.assertEqual(hint, "The Odyssey")

    def test_preferred_display_name(self) -> None:
        self.assertEqual(
            preferred_display_name("Javier Calvo or Javier Ambrossi", is_person_cat=True),
            ("Javier Calvo & Javier Ambrossi", ""),
        )
        self.assertEqual(
            preferred_display_name("Nathan Fielder, Lance Oppenheim", is_person_cat=True),
            ("Nathan Fielder & Lance Oppenheim", ""),
        )
        self.assertEqual(
            preferred_display_name("Robert Downey, Jr. (Film)", is_person_cat=True),
            ("Robert Downey, Jr.", "Film"),
        )
        self.assertEqual(
            preferred_display_name("The Odyssey", is_person_cat=False),
            ("The Odyssey", ""),
        )
        self.assertEqual(
            preferred_display_name("La Nieve - La Bola Negra", is_person_cat=False),
            ("La Nieve", "La Bola Negra"),
        )
        self.assertEqual(
            preferred_display_name(
                "This City May Have Chewed Me Up (But It Hasn't Spit Me Out) - The Debut",
                is_person_cat=False,
            ),
            ("This City May Have Chewed Me Up (But It Hasn't Spit Me Out)", "The Debut"),
        )
        self.assertTrue(
            match_keys("La Nieve", is_person_cat=False)
            & match_keys("La Nieve - La Bola Negra", is_person_cat=False)
        )
        self.assertTrue(
            match_keys("When I\u2019m Home", is_person_cat=False)
            & match_keys("When I'm Home - The Odyssey", is_person_cat=False)
        )

    def test_normalize_probability_midpoint_boundary_and_clamping(self) -> None:
        # Tight spread uses midpoint
        prob, bid, ask = normalize_probability(34.0, 36.0, 31.0, volume_usd=5000.0)
        self.assertEqual(prob, Decimal("35.00"))
        self.assertEqual(bid, Decimal("34.00"))
        self.assertEqual(ask, Decimal("36.00"))

        # Boundary tight book bid=0, ask=1 overrides stale last=4
        prob, _, _ = normalize_probability(0.0, 1.0, 4.0, volume_usd=100.0)
        self.assertEqual(prob, Decimal("0.50"))

        # Boundary tight book bid=98, ask=100 computes midpoint 99.00 even without last
        prob, _, _ = normalize_probability(98.0, 100.0, None, volume_usd=10000.0)
        self.assertEqual(prob, Decimal("99.00"))

        # Wide spread clamps stale last_price inside [bid, ask]
        prob, _, _ = normalize_probability(10.0, 30.0, 45.0, volume_usd=1000.0)
        self.assertEqual(prob, Decimal("30.00"))
        prob, _, _ = normalize_probability(10.0, 30.0, 5.0, volume_usd=1000.0)
        self.assertEqual(prob, Decimal("10.00"))

        # Wide spread within [bid, ask] uses last_price
        prob, _, _ = normalize_probability(20.0, 45.0, 31.25, volume_usd=1000.0)
        self.assertEqual(prob, Decimal("31.25"))

        # Empty [0, 100] book never creates fake 50% midpoint
        prob, _, _ = normalize_probability(0.0, 100.0, None, volume_usd=0.0)
        self.assertIsNone(prob)

        prob, _, _ = normalize_probability(0.0, 100.0, 0.0, volume_usd=0.0)
        self.assertIsNone(prob)

        # Empty book with real last trade falls back to last trade
        prob, _, _ = normalize_probability(0.0, 100.0, 25.0, volume_usd=250.0)
        self.assertEqual(prob, Decimal("25.00"))

    def test_malformed_book_and_clamping(self) -> None:
        # Inverted bid > ask discarded, falls back to last
        prob, bid, ask = normalize_probability(60.0, 40.0, 48.5, volume_usd=500.0)
        self.assertEqual(prob, Decimal("48.50"))
        self.assertIsNone(bid)
        self.assertIsNone(ask)

        self.assertEqual(quantize_pct(-5.0), Decimal("0.00"))
        self.assertEqual(quantize_pct(105.0), Decimal("100.00"))

    def test_ignored_labels(self) -> None:
        self.assertTrue(is_ignored_label("Any Other Film", ["Other", "Any Other Film"]))
        self.assertTrue(is_ignored_label("  other  ", ["Other", "Field"]))
        self.assertTrue(is_ignored_label("Tie", ["Other", "Tie"]))
        self.assertFalse(is_ignored_label("The Odyssey", ["Other", "Field"]))


if __name__ == "__main__":
    unittest.main()
