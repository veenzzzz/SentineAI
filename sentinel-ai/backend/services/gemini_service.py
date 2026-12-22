"""Gemini API client wrapper using the official google-genai SDK."""

from __future__ import annotations

import asyncio
import logging
import time
from dataclasses import dataclass

from google import genai
from google.genai import errors as genai_errors

from backend.core.config import Settings

logger = logging.getLogger(__name__)


class GeminiNotConfiguredError(RuntimeError):
    """Raised when GEMINI_API_KEY is missing from the runtime environment."""


@dataclass(frozen=True, slots=True)
class GeminiProbeResult:
    """Structured outcome returned by a live Gemini health probe."""

    model: str
    latency_ms: float
    response_text: str


class GeminiService:
    """Thin, timeout-bounded wrapper around google-genai for Phase 1 connectivity checks."""

    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._client: genai.Client | None = None

    @property
    def is_configured(self) -> bool:
        """Return True if a non-empty Gemini API key is present."""
        return self._settings.has_gemini_api_key

    @property
    def model(self) -> str:
        """Return the configured Gemini model identifier."""
        return self._settings.gemini_model

    def _get_client(self) -> genai.Client:
        if not self.is_configured or self._settings.gemini_api_key is None:
            raise GeminiNotConfiguredError(
                "GEMINI_API_KEY is not configured. Set it in your local .env or environment."
            )

        if self._client is None:
            self._client = genai.Client(
                api_key=self._settings.gemini_api_key.get_secret_value()
            )
        return self._client

    def _generate_sync(self, prompt: str) -> str:
        client = self._get_client()
        response = client.models.generate_content(
            model=self._settings.gemini_model,
            contents=prompt,
        )
        return (response.text or "").strip()

    async def probe(self, prompt: str = "Reply with exactly: SENTINEL_OK") -> GeminiProbeResult:
        """Execute a bounded probe call with retry backoff and explicit error propagation."""
        if not self.is_configured:
            raise GeminiNotConfiguredError(
                "GEMINI_API_KEY is not configured. Set it in your local .env or environment."
            )

        attempts = self._settings.gemini_max_retries + 1
        last_error: Exception | None = None

        for attempt in range(1, attempts + 1):
            started = time.perf_counter()
            try:
                text = await asyncio.wait_for(
                    asyncio.to_thread(self._generate_sync, prompt),
                    timeout=self._settings.gemini_timeout_seconds,
                )
                elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)
                logger.info(
                    "Gemini probe succeeded",
                    extra={
                        "model": self._settings.gemini_model,
                        "latency_ms": elapsed_ms,
                        "attempt": attempt,
                    },
                )
                return GeminiProbeResult(
                    model=self._settings.gemini_model,
                    latency_ms=elapsed_ms,
                    response_text=text,
                )
            except (TimeoutError, genai_errors.APIError) as exc:
                last_error = exc
                is_retryable = isinstance(exc, TimeoutError) or (
                    isinstance(exc, genai_errors.APIError)
                    and getattr(exc, "code", None) in {429, 500, 503, 504}
                )
                logger.warning(
                    "Gemini probe attempt failed",
                    extra={
                        "model": self._settings.gemini_model,
                        "attempt": attempt,
                        "max_attempts": attempts,
                        "retryable": is_retryable,
                        "error_type": type(exc).__name__,
                    },
                )
                if not is_retryable or attempt >= attempts:
                    raise
                await asyncio.sleep(0.5 * (2 ** (attempt - 1)))

        if last_error is not None:
            raise last_error
        raise RuntimeError("Gemini probe failed without an explicit exception.")
