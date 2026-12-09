from __future__ import annotations

import json
import random
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

try:
    import requests as _requests
except ImportError:  # pragma: no cover - stdlib fallback when requests isn't installed
    _requests = None

RETRYABLE_STATUS_CODES = frozenset({429, 500, 502, 503, 504})


class HttpError(RuntimeError):
    def __init__(self, status_code: int | None, url: str, message: str) -> None:
        self.status_code = status_code
        self.url = url
        self.message = message
        prefix = f"HTTP {status_code}" if status_code is not None else "Network error"
        super().__init__(f"{prefix} for {url}: {message}")


def _parse_retry_after(raw: str | None, cap_seconds: float = 10.0) -> float | None:
    if not raw:
        return None
    try:
        secs = float(raw.strip())
    except ValueError:
        return None
    if secs <= 0:
        return 0.0
    return min(secs, cap_seconds)


class HttpClient:
    def __init__(
        self,
        connect_timeout: float = 5.0,
        read_timeout: float = 15.0,
        max_retries: int = 4,
        backoff_base: float = 1.0,
        user_agent: str = "awardsodds-collector/5.2 (+https://awardsodds.com)",
    ) -> None:
        self.connect_timeout = connect_timeout
        self.read_timeout = read_timeout
        self.max_retries = max_retries
        self.backoff_base = backoff_base
        self.user_agent = user_agent
        self._session = _requests.Session() if _requests is not None else None
        if self._session is not None:
            self._session.headers.update(
                {
                    "Accept": "application/json",
                    "User-Agent": self.user_agent,
                }
            )

    def __enter__(self) -> HttpClient:
        return self

    def __exit__(self, *_exc: object) -> None:
        self.close()

    def close(self) -> None:
        if self._session is not None:
            self._session.close()
            self._session = None

    def _sleep_for_retry(self, attempt: int, retry_after: float | None = None) -> None:
        if retry_after is not None:
            delay = retry_after
        else:
            delay = self.backoff_base * (2**attempt) + random.uniform(0.05, 0.25)
        time.sleep(delay)

    def _get_via_requests(self, url: str, params: dict[str, Any] | None) -> Any:
        assert self._session is not None
        assert _requests is not None
        resp = self._session.get(
            url,
            params=params,
            timeout=(self.connect_timeout, self.read_timeout),
        )
        if resp.status_code >= 400:
            retry_after = _parse_retry_after(resp.headers.get("Retry-After"))
            raise _StatusFailure(resp.status_code, resp.url, resp.text[:240], retry_after)
        return resp.json()

    def _get_via_urllib(self, url: str, params: dict[str, Any] | None) -> Any:
        full_url = url
        if params:
            clean_params = {k: str(v) for k, v in params.items() if v is not None}
            if clean_params:
                sep = "&" if "?" in url else "?"
                full_url = f"{url}{sep}{urllib.parse.urlencode(clean_params)}"

        req = urllib.request.Request(
            full_url,
            headers={
                "Accept": "application/json",
                "User-Agent": self.user_agent,
            },
            method="GET",
        )
        try:
            with urllib.request.urlopen(req, timeout=self.read_timeout) as resp:
                raw_bytes = resp.read()
                return json.loads(raw_bytes.decode("utf-8"))
        except urllib.error.HTTPError as err:
            retry_after = _parse_retry_after(err.headers.get("Retry-After") if err.headers else None)
            body = ""
            try:
                body = err.read().decode("utf-8", errors="replace")[:240]
            except Exception:
                body = str(err.reason)
            raise _StatusFailure(err.code, full_url, body, retry_after) from err

    def get_json(self, url: str, params: dict[str, Any] | None = None) -> Any:
        for attempt in range(self.max_retries + 1):
            try:
                if self._session is not None:
                    return self._get_via_requests(url, params)
                return self._get_via_urllib(url, params)
            except _StatusFailure as exc:
                if exc.status_code in RETRYABLE_STATUS_CODES and attempt < self.max_retries:
                    self._sleep_for_retry(attempt, exc.retry_after)
                    continue
                raise HttpError(exc.status_code, exc.url, exc.message) from exc
            except HttpError:
                raise
            except (ValueError, json.JSONDecodeError) as exc:
                raise HttpError(None, url, f"Invalid JSON response: {exc}") from exc
            except Exception as exc:
                if attempt < self.max_retries:
                    self._sleep_for_retry(attempt)
                    continue
                raise HttpError(None, url, str(exc)) from exc

        raise HttpError(None, url, "Exhausted HTTP retries")


class _StatusFailure(Exception):
    def __init__(
        self,
        status_code: int,
        url: str,
        message: str,
        retry_after: float | None = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.url = url
        self.message = message
        self.retry_after = retry_after
