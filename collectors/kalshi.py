from __future__ import annotations

import math
from decimal import Decimal
from typing import Any

from collectors.http_client import HttpClient
from collectors.models import MarketQuote
from collectors.normalize import normalize_probability, quantize_optional_usd

DEFAULT_KALSHI_BASE = "https://api.elections.kalshi.com/trade-api/v2"
_OPEN_STATUSES = frozenset({"open", "active"})


def _parse_float(raw: Any) -> float | None:
    if raw is None or raw == "":
        return None
    try:
        val = float(raw)
    except (TypeError, ValueError):
        return None
    return val if math.isfinite(val) else None


def _parse_kalshi_pct(market: dict[str, Any], dollars_key: str, cents_key: str) -> float | None:
    dollars = _parse_float(market.get(dollars_key))
    if dollars is not None:
        return dollars * 100.0
    cents = _parse_float(market.get(cents_key))
    if cents is not None:
        return cents
    return None


def parse_kalshi_markets(
    markets: list[dict[str, Any]],
    show_slug: str,
    category_slug: str,
    max_spread_pct: float = 10.0,
    ignore_tickers: set[str] | frozenset[str] | None = None,
) -> list[MarketQuote]:
    ignored = ignore_tickers or frozenset()
    quotes: list[MarketQuote] = []
    for market in markets:
        if not isinstance(market, dict):
            continue

        status_raw = market.get("status")
        if status_raw is not None and str(status_raw).strip() != "":
            if str(status_raw).strip().lower() not in _OPEN_STATUSES:
                continue

        external_id = str(market.get("ticker") or "").strip()
        if external_id in ignored:
            continue
        external_name = str(
            market.get("yes_sub_title")
            or market.get("subtitle")
            or market.get("title")
            or ""
        ).strip()
        if not external_id or not external_name:
            continue

        bid_pct = _parse_kalshi_pct(market, "yes_bid_dollars", "yes_bid")
        ask_pct = _parse_kalshi_pct(market, "yes_ask_dollars", "yes_ask")
        last_pct = _parse_kalshi_pct(market, "last_price_dollars", "last_price")

        raw_volume = (
            market.get("dollar_volume")
            if market.get("dollar_volume") is not None
            else (
                market.get("volume_fp")
                if market.get("volume_fp") is not None
                else market.get("volume")
            )
        )
        volume_usd: Decimal | None = quantize_optional_usd(raw_volume)
        volume_float = float(volume_usd) if volume_usd is not None else None

        prob_pct, bid_dec, ask_dec = normalize_probability(
            bid_pct=bid_pct,
            ask_pct=ask_pct,
            last_pct=last_pct,
            volume_usd=volume_float,
            max_spread_pct=max_spread_pct,
        )
        if prob_pct is None:
            continue

        quotes.append(
            MarketQuote(
                source="kalshi",
                show_slug=show_slug,
                category_slug=category_slug,
                external_id=external_id,
                external_name=external_name,
                prob_pct=prob_pct,
                bid_pct=bid_dec,
                ask_pct=ask_dec,
                volume_usd=volume_usd,
            )
        )

    return quotes


def fetch_kalshi_category(
    client: HttpClient,
    show_slug: str,
    category_slug: str,
    cfg: dict[str, Any],
    api_base: str = DEFAULT_KALSHI_BASE,
    max_spread_pct: float = 10.0,
) -> list[MarketQuote]:
    event_ticker = str(cfg.get("event_ticker") or "").strip()
    series_ticker = str(cfg.get("series_ticker") or "").strip()
    if not event_ticker and not series_ticker:
        raise ValueError(f"Missing Kalshi event_ticker or series_ticker for {show_slug}/{category_slug}")

    url = f"{api_base.rstrip('/')}/markets"
    all_markets: list[dict[str, Any]] = []
    seen_cursors: set[str] = set()
    cursor: str | None = None

    for _ in range(10):
        params: dict[str, Any] = {
            "status": "open",
            "limit": 200,
        }
        if event_ticker:
            params["event_ticker"] = event_ticker
        if series_ticker:
            params["series_ticker"] = series_ticker
        if cursor:
            params["cursor"] = cursor

        payload = client.get_json(url, params=params)
        if not isinstance(payload, dict):
            raise ValueError(f"Unexpected Kalshi response shape for {show_slug}/{category_slug}")

        page_markets = payload.get("markets")
        if isinstance(page_markets, list):
            all_markets.extend(m for m in page_markets if isinstance(m, dict))

        next_cursor = str(payload.get("cursor") or "").strip()
        if not next_cursor or next_cursor in seen_cursors:
            break
        seen_cursors.add(next_cursor)
        cursor = next_cursor

    if len(all_markets) == 0:
        ticker_label = event_ticker or series_ticker
        raise ValueError(f"No open Kalshi markets returned for {show_slug}/{category_slug} ({ticker_label})")

    ignore_tickers = {
        str(t).strip()
        for t in (cfg.get("ignore_tickers") or [])
        if str(t).strip()
    }
    return parse_kalshi_markets(
        all_markets,
        show_slug=show_slug,
        category_slug=category_slug,
        max_spread_pct=max_spread_pct,
        ignore_tickers=ignore_tickers,
    )
