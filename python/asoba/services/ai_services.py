"""AI Services configuration client (user-management /api/ai-services)."""

from __future__ import annotations

from typing import Any

import requests

from ..config import OnaConfig
from ..exceptions import ServiceUnavailableError, ValidationError
from .base import BaseServiceClient


class AIServicesClient(BaseServiceClient):
    """Client for operator-managed AI/ML service configuration endpoints."""

    def __init__(self, config: OnaConfig, base_url: str | None = None):
        super().__init__(config)
        resolved = base_url or config.auth_endpoint or config.terminal_endpoint
        self.base_url = resolved.rstrip("/")

    def _request(self, method: str, path: str, body: dict[str, Any] | None = None) -> dict[str, Any]:
        url = f"{self.base_url}{path}"
        headers = {"Content-Type": "application/json"}
        if self.config.api_key:
            headers["x-api-key"] = self.config.api_key
        try:
            resp = requests.request(
                method,
                url,
                json=body,
                headers=headers,
                timeout=self.config.timeout,
            )
            resp.raise_for_status()
            return resp.json()
        except requests.exceptions.RequestException as exc:
            raise ServiceUnavailableError(f"AI services request failed: {exc}") from exc

    def list(self) -> dict[str, Any]:
        """List all configured AI/ML services (with masked API keys)."""
        return self._request("GET", "/api/ai-services")

    def get(self, service: str) -> dict[str, Any]:
        """Get configuration for a specific AI/ML service."""
        if not service:
            raise ValidationError("service is required")
        return self._request("GET", f"/api/ai-services/{service}")

    def upsert(
        self,
        service: str,
        endpoint: str,
        api_key: str | None = None,
        extra_args: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """Create or update configuration for an AI/ML service."""
        if not service:
            raise ValidationError("service is required")
        if not endpoint:
            raise ValidationError("endpoint is required")
        payload: dict[str, Any] = {"endpoint": endpoint}
        if api_key is not None:
            payload["api_key"] = api_key
        if extra_args is not None:
            payload["extra_args"] = extra_args
        return self._request("PUT", f"/api/ai-services/{service}", payload)

    def apply(self, service: str) -> dict[str, Any]:
        """Persist and trigger restart command for an AI/ML service."""
        if not service:
            raise ValidationError("service is required")
        return self._request("POST", f"/api/ai-services/{service}/apply", {})

    def list_models(self, service: str) -> dict[str, Any]:
        """Proxy /v1/models from the configured endpoint for a service."""
        if not service:
            raise ValidationError("service is required")
        return self._request("GET", f"/api/ai-services/{service}/models")
