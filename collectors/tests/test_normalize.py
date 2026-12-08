from __future__ import annotations

import unittest
from decimal import Decimal

from collectors.normalize import (
    canonical_slug,
    extract_parenthetical_hint,
    is_ignored_label,
    match_keys,
    normalize_probability,
    quantize_pct,
)


class NormalizeTests(unittest.TestCase):
    def test_canonical_slug_preserves_articles_and_folds_accents(self) -> None:
        self.assertEqual(canonical_slug("The Odyssey"), "the-odyssey")
        self.assertEqual(canonical_slug("Timothée Chalamet"), "timothee-chalamet")
        self.assertEqual(canonical_slug("Sandra Hüller"), "sandra-huller")
        self.assertEqual(canonical_slug("Alejandro G. Iñárritu"), "alejandro-g-inarritu")
        self.assertEqual(canonical_slug("Lupita Nyong'o"), "lupita-nyongo")

    def test_match_keys_handle_articles_conjunctions_and_parentheticals(self) -> None:
        odyssey_keys = match_keys("The Odyssey", is_person_cat=False)
        self.assertIn("the-odyssey", odyssey_keys)
        self.assertIn("odyssey", odyssey_keys)

        lord_or = match_keys("Phil Lord or Christopher Miller", is_person_cat=True)
        lord_amp = match_keys("Phil Lord & Christopher Miller", is_person_cat=True)
        self.assertTrue(lord_or & lord_amp)

        damon_paren = match_keys("Matt Damon (The Odyssey)", is_person_cat=True)
        self.assertIn("matt-damon", damon_paren)

        name, hint = extract_parenthetical_hint("Matt Damon (The Odyssey)")
        self.assertEqual(name, "Matt Damon")
        self.assertEqual(hint, "The Odyssey")

    def test_normalize_probability_midpoint_and_fallbacks(self) -> None:
        # Tight spread uses midpoint
        prob, bid, ask = normalize_probability(34.0, 36.0, 31.0, volume_usd=5000.0)
        self.assertEqual(prob, Decimal("35.00"))
        self.assertEqual(bid, Decimal("34.00"))
        self.assertEqual(ask, Decimal("36.00"))

        # Wide spread falls back to last trade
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

        # Zero-bid longshot uses last trade
        prob, _, _ = normalize_probability(0.0, 1.5, 1.2, volume_usd=120.0)
        self.assertEqual(prob, Decimal("1.20"))

        # 99% favorite (ask == 100) uses last trade
        prob, _, _ = normalize_probability(98.0, 100.0, 99.0, volume_usd=10000.0)
        self.assertEqual(prob, Decimal("99.00"))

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
        self.assertFalse(is_ignored_label("The Odyssey", ["Other", "Field"]))


if __name__ == "__main__":
    unittest.main()
