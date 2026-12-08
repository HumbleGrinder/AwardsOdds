from __future__ import annotations

import math
import re
import unicodedata
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Iterable

_TWO_PLACES = Decimal("0.01")
_ZERO = Decimal("0.00")
_HUNDRED = Decimal("100.00")

_LEADING_ARTICLE_RE = re.compile(r"^(?:the|a|an)\s+", re.IGNORECASE)
_CONJUNCTION_RE = re.compile(r"\s+(?:&|and|or)\s+", re.IGNORECASE)
_TRAILING_PAREN_RE = re.compile(r"^(.*?)\s*\(([^()]+)\)\s*$")


def strip_accents(value: str) -> str:
    normalized = unicodedata.normalize("NFKD", value)
    return normalized.encode("ascii", "ignore").decode("ascii")


def canonical_slug(value: str) -> str:
    ascii_text = strip_accents(value).lower().strip()
    ascii_text = ascii_text.replace("'", "").replace("\u2019", "").replace("`", "")
    slug = re.sub(r"[^a-z0-9]+", "-", ascii_text)
    return re.sub(r"-+", "-", slug).strip("-")


def extract_parenthetical_hint(value: str) -> tuple[str, str]:
    stripped = value.strip()
    match = _TRAILING_PAREN_RE.match(stripped)
    if not match:
        return stripped, ""
    prefix = match.group(1).strip()
    hint = match.group(2).strip()
    if not prefix:
        return stripped, ""
    return prefix, hint


def _keys_for_text(text: str) -> set[str]:
    cleaned = text.strip()
    if not cleaned:
        return set()

    keys: set[str] = set()
    no_article = _LEADING_ARTICLE_RE.sub("", cleaned).strip()
    conj_full = _CONJUNCTION_RE.sub(" and ", cleaned)
    conj_no_article = _LEADING_ARTICLE_RE.sub("", conj_full).strip()

    for candidate in (cleaned, no_article, conj_full, conj_no_article):
        slug = canonical_slug(candidate)
        if slug:
            keys.add(slug)
    return keys


def match_keys(value: str, is_person_cat: bool = False) -> set[str]:
    keys = _keys_for_text(value)
    if is_person_cat:
        prefix, _ = extract_parenthetical_hint(value)
        if prefix and prefix != value.strip():
            keys.update(_keys_for_text(prefix))
    return keys


def is_ignored_label(label: str, ignore_labels: Iterable[str]) -> bool:
    target = canonical_slug(label)
    if not target:
        return True
    ignored = {canonical_slug(item) for item in ignore_labels if item and item.strip()}
    return target in ignored


def quantize_pct(val: float | Decimal) -> Decimal:
    if isinstance(val, Decimal):
        dec = val
    else:
        if not math.isfinite(val):
            raise ValueError(f"Non-finite probability value: {val}")
        dec = Decimal(str(val))
    if dec < _ZERO:
        dec = _ZERO
    elif dec > _HUNDRED:
        dec = _HUNDRED
    return dec.quantize(_TWO_PLACES, rounding=ROUND_HALF_UP)


def quantize_optional_usd(val: object) -> Decimal | None:
    if val is None or val == "":
        return None
    try:
        dec = Decimal(str(val))
    except (InvalidOperation, ValueError):
        return None
    if not dec.is_finite() or dec < Decimal("0"):
        return None
    return dec.quantize(_TWO_PLACES, rounding=ROUND_HALF_UP)


def _valid_pct(val: float | None) -> float | None:
    if val is None or not math.isfinite(val):
        return None
    if val < 0.0 or val > 100.0:
        return None
    return float(val)


def normalize_probability(
    bid_pct: float | None,
    ask_pct: float | None,
    last_pct: float | None,
    volume_usd: float | None = None,
    max_spread_pct: float = 10.0,
) -> tuple[Decimal | None, Decimal | None, Decimal | None]:
    clean_bid = _valid_pct(bid_pct)
    clean_ask = _valid_pct(ask_pct)
    clean_last = _valid_pct(last_pct)

    if clean_bid is not None and clean_ask is not None and clean_bid > clean_ask:
        clean_bid = None
        clean_ask = None

    clean_bid_dec = quantize_pct(clean_bid) if clean_bid is not None else None
    clean_ask_dec = quantize_pct(clean_ask) if clean_ask is not None else None

    empty_book = clean_bid == 0.0 and clean_ask is not None and clean_ask >= 99.0

    prob: float | None = None
    if (
        not empty_book
        and clean_bid is not None
        and clean_ask is not None
        and clean_bid > 0.0
        and clean_ask < 100.0
        and (clean_ask - clean_bid) <= max_spread_pct
    ):
        prob = (clean_bid + clean_ask) / 2.0
    elif clean_last is not None:
        if (
            clean_last == 0.0
            and (volume_usd is None or volume_usd <= 0.0)
            and not (clean_bid is not None and clean_bid > 0.0)
        ):
            return None, clean_bid_dec, clean_ask_dec
        prob = clean_last
    else:
        return None, clean_bid_dec, clean_ask_dec

    return quantize_pct(prob), clean_bid_dec, clean_ask_dec


def format_raw_odds_pct(prob_pct: Decimal) -> str:
    return f"{prob_pct:.1f}%"
