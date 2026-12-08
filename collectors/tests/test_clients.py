from __future__ import annotations

import unittest
from decimal import Decimal

from collectors.http_client import HttpError
from collectors.kalshi import fetch_kalshi_category, parse_kalshi_markets
from collectors.polymarket import fetch_polymarket_category, parse_polymarket_event


class FakeHttpClient:
    def __init__(self, responses: list[object]) -> None:
        self._responses = list(responses)
        self.calls: list[tuple[str, dict | None]] = []

    def get_json(self, url: str, params: dict | None = None) -> object:
        self.calls.append((url, params))
        if not self._responses:
            raise AssertionError(f"Unexpected HTTP call: {url}")
        next_item = self._responses.pop(0)
        if isinstance(next_item, Exception):
            raise next_item
        return next_item


class ClientParserTests(unittest.TestCase):
    def test_polymarket_parses_json_strings_list_and_nonzero_yes_index(self) -> None:
        payload = {
            "id": "evt-1",
            "markets": [
                {
                    "id": "551001",
                    "groupItemTitle": "The Odyssey",
                    "outcomes": '["No", "Yes"]',
                    "outcomePrices": '["0.65", "0.35"]',
                    "bestBid": 0.34,
                    "bestAsk": 0.36,
                    "lastTradePrice": 0.35,
                    "volumeNum": 125000.5,
                    "active": True,
                    "closed": False,
                    "archived": False,
                },
                {
                    "id": "551002",
                    "groupItemTitle": "Dune: Part Three",
                    "outcomes": ["Yes", "No"],
                    "outcomePrices": ["0.18", "0.82"],
                    "volume": "42000",
                    "active": True,
                    "closed": False,
                    "archived": False,
                },
                {
                    "id": "551003",
                    "groupItemTitle": "Closed Contender",
                    "outcomes": '["Yes", "No"]',
                    "outcomePrices": '["1.0", "0.0"]',
                    "closed": True,
                },
                {
                    "id": "551004",
                    "groupItemTitle": "Archived Contender",
                    "outcomes": '["Yes", "No"]',
                    "outcomePrices": '["0.05", "0.95"]',
                    "archived": True,
                },
                {
                    "id": "551005",
                    "groupItemTitle": "Inactive Contender",
                    "outcomes": '["Yes", "No"]',
                    "outcomePrices": '["0.05", "0.95"]',
                    "active": False,
                },
            ],
        }

        quotes = parse_polymarket_event(payload, "oscars", "best-picture")
        self.assertEqual(len(quotes), 2)
        self.assertEqual(quotes[0].external_id, "551001")
        self.assertEqual(quotes[0].external_name, "The Odyssey")
        self.assertEqual(quotes[0].prob_pct, Decimal("35.00"))
        self.assertEqual(quotes[0].volume_usd, Decimal("125000.50"))
        self.assertEqual(quotes[1].external_id, "551002")
        self.assertEqual(quotes[1].prob_pct, Decimal("18.00"))

    def test_fetch_polymarket_category_handles_404_and_empty_event(self) -> None:
        client_404 = FakeHttpClient([HttpError(404, "https://example.com", "not found")])
        with self.assertRaises(HttpError):
            fetch_polymarket_category(
                client_404,  # type: ignore[arg-type]
                "oscars",
                "best-picture",
                {"event_slug": "missing-slug"},
            )

        client_empty = FakeHttpClient([[]])
        with self.assertRaises(ValueError):
            fetch_polymarket_category(
                client_empty,  # type: ignore[arg-type]
                "oscars",
                "best-picture",
                {"event_slug": "empty-slug"},
            )

    def test_kalshi_dollars_and_legacy_cents_and_pagination(self) -> None:
        page1 = {
            "markets": [
                {
                    "ticker": "KXOSCARPIC-27-ODY",
                    "yes_sub_title": "The Odyssey",
                    "status": "open",
                    "yes_bid_dollars": "0.3300",
                    "yes_ask_dollars": "0.3500",
                    "last_price_dollars": "0.3400",
                    "dollar_volume": "8900.25",
                },
                {
                    "ticker": "KXOSCARPIC-27-SETTLED",
                    "yes_sub_title": "Settled Film",
                    "status": "settled",
                    "yes_bid": 99,
                    "yes_ask": 100,
                    "last_price": 99,
                },
            ],
            "cursor": "cur-2",
        }
        page2 = {
            "markets": [
                {
                    "ticker": "KXOSCARPIC-27-WHN",
                    "subtitle": "Wild Horse Nine",
                    "status": "active",
                    "yes_bid": 21,
                    "yes_ask": 23,
                    "last_price": 22,
                    "volume": 1200,
                },
                {
                    "ticker": "KXOSCARPIC-27-FALLBACK",
                    "title": "Dune: Part Three",
                    "status": "open",
                    "last_price": 15,
                },
            ],
            "cursor": "",
        }
        client = FakeHttpClient([page1, page2])
        quotes = fetch_kalshi_category(
            client,  # type: ignore[arg-type]
            "oscars",
            "best-picture",
            {"event_ticker": "KXOSCARPIC-27"},
        )
        self.assertEqual(len(client.calls), 2)
        self.assertEqual(client.calls[0][1]["event_ticker"], "KXOSCARPIC-27")
        self.assertEqual(client.calls[1][1]["cursor"], "cur-2")

        self.assertEqual(len(quotes), 3)
        self.assertEqual(quotes[0].external_name, "The Odyssey")
        self.assertEqual(quotes[0].prob_pct, Decimal("34.00"))
        self.assertEqual(quotes[1].external_name, "Wild Horse Nine")
        self.assertEqual(quotes[1].prob_pct, Decimal("22.00"))
        self.assertEqual(quotes[2].external_name, "Dune: Part Three")
        self.assertEqual(quotes[2].prob_pct, Decimal("15.00"))

    def test_kalshi_empty_markets_raises(self) -> None:
        client = FakeHttpClient([{"markets": [], "cursor": ""}])
        with self.assertRaises(ValueError):
            fetch_kalshi_category(
                client,  # type: ignore[arg-type]
                "oscars",
                "best-picture",
                {"series_ticker": "KXOSCARPIC"},
            )


if __name__ == "__main__":
    unittest.main()
