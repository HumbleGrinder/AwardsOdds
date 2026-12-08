from __future__ import annotations

import json
import math
from decimal import Decimal
from typing import Any

from collectors.http_client import HttpClient
from collectors.models import MarketQuote
from collectors.normalize import normalize_probability, quantize_optional_usd

GAMMA_API_BASE = "https://gamma-api.polymarket.com"


def parse_json_list(raw: Any) -> list[Any]:
    if raw is None:
        return []
    if isinstance(raw, list):
        return raw
    if isinstance(raw, str):
        stripped = raw.strip()
        if not stripped:
            return []
        try:
            parsed = json.loads(stripped)
        except (TypeError, ValueError):
            return []
        return parsed if isinstance(parsed, list) else []
    return []


def _parse_optional_float(raw: Any) -> float | None:
    if raw is None or raw == "":
        return None
    try:
        val = float(raw)
    except (TypeError, ValueError):
        return None
    return val if math.isfinite(val) else None


def parse_polymarket_event(
    event: Any,
    show_slug: str,
    category_slug: str,
    max_spread_pct: float = 10.0,
) -> list[MarketQuote]:
    if isinstance(event, list):
        if not event:
            raise ValueError(f"Empty Polymarket event array for {show_slug}/{category_slug}")
        event = event[0]

    if not isinstance(event, dict):
        raise ValueError(f"Unexpected Polymarket payload type for {show_slug}/{category_slug}")

    markets = event.get("markets")
    if not isinstance(markets, list) or len(markets) == 0:
        raise ValueError(f"No markets returned in Polymarket event for {show_slug}/{category_slug}")

    quotes: list[MarketQuote] = []
    for market in markets:
        if not isinstance(market, dict):
            continue
        if market.get("archived") is True or market.get("closed") is True:
            continue
        if market.get("active") is False:
            continue

        outcomes = parse_json_list(market.get("outcomes"))
        prices = parse_json_list(market.get("outcomePrices"))
        if not outcomes or not prices:
            continue

        yes_idx = next(
            (i for i, outcome in enumerate(outcomes) if str(outcome).strip().lower() == "yes"),
            None,
        )
        if yes_idx is None or yes_idx >= len(prices):
            continue

        external_id = str(market.get("id") or market.get("conditionId") or "").strip()
        external_name = str(market.get("groupItemTitle") or market.get("question") or "").strip()
        if not external_id or not external_name:
            continue

        yes_raw = _parse_optional_float(prices[yes_idx])
        outcome_yes_pct = yes_raw * 100.0 if yes_raw is not None else None

        last_trade_raw = _parse_optional_float(market.get("lastTradePrice"))
        last_trade_pct = last_trade_raw * 100.0 if last_trade_raw is not None else None

        last_pct = outcome_yes_pct if outcome_yes_pct is not None else last_trade_pct

        bid_raw = _parse_optional_float(market.get("bestBid"))
        ask_raw = _parse_optional_float(market.get("bestAsk"))
        bid_pct = bid_raw * 100.0 if bid_raw is not None else None
        ask_pct = ask_raw * 100.0 if ask_raw is not None else None

        volume_usd: Decimal | None = quantize_optional_usd(
            market.get("volumeNum") if market.get("volumeNum") is not None else market.get("volume")
        )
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
                source="polymarket",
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


def fetch_polymarket_category(
    client: HttpClient,
    show_slug: str,
    category_slug: str,
    cfg: dict[str, Any],
    max_spread_pct: float = 10.0,
    api_base: str = GAMMA_API_BASE,
) -> list[MarketQuote]:
    event_slug = str(cfg.get("event_slug") or "").strip()
    if not event_slug:
        raise ValueError(f"Missing Polymarket event_slug for {show_slug}/{category_slug}")

    url = f"{api_base.rstrip('/')}/events/slug/{event_slug}"
    payload = client.get_json(url)
    return parse_polymarket_event(
        payload,
        show_slug=show_slug,
        category_slug=category_slug,
        max_spread_pct=max_spread_pct,
    )
