"""Terminal API client for OODA workflow operations."""

from __future__ import annotations

import logging
from datetime import date, datetime
from typing import Any

import requests

from ..config import OnaConfig
from ..exceptions import AuthenticationError, ServiceUnavailableError
from ..models.intelligence import SiteSummary

logger = logging.getLogger(__name__)


class TerminalClient:
    """Client for the Terminal API (OODA workflow) at api.asoba.co/terminal/*.

    Obtains and caches a JWT from AuthClient automatically on first call.
    Call client.auth.login() once before using terminal methods.
    On 401, the token is refreshed and the request retried once.
    """

    def __init__(self, config: OnaConfig, auth_client=None):
        self.config = config
        self._auth_client = auth_client
        self._base_url = f"{config.terminal_endpoint.rstrip('/')}/terminal"
        self._session = requests.Session()
        self._session.headers.update({"Content-Type": "application/json"})

    def _get_token(self) -> str | None:
        """Return the current JWT from AuthClient, if available."""
        if self._auth_client is None:
            return None
        return self._auth_client.get_token()

    def _apply_auth(self):
        """Set Authorization header from the current token."""
        token = self._get_token()
        if token:
            self._session.headers["Authorization"] = f"Bearer {token}"
        elif "Authorization" in self._session.headers:
            del self._session.headers["Authorization"]

    def _post(self, path: str, body: dict) -> dict[str, Any]:
        """POST to /terminal/{path}, refreshing JWT on 401."""
        self._apply_auth()
        url = f"{self._base_url}/{path}"
        try:
            resp = self._session.post(url, json=body, timeout=self.config.timeout)
        except requests.exceptions.RequestException as e:
            raise ServiceUnavailableError(f"Terminal API request failed: {e}") from e

        # On 401 try to refresh token once
        if resp.status_code == 401 and self._auth_client is not None:
            try:
                self._auth_client.refresh_token()
                self._apply_auth()
                resp = self._session.post(url, json=body, timeout=self.config.timeout)
            except Exception:
                pass

        if resp.status_code == 401:
            raise AuthenticationError(
                "Terminal API: unauthorized. Call client.auth.login() first."
            )
        if resp.status_code == 403:
            raise AuthenticationError(
                "Terminal API: forbidden. Token may lack access to this resource."
            )
        if resp.status_code >= 500:
            raise ServiceUnavailableError(
                f"Terminal API error {resp.status_code}: {resp.text}"
            )

        try:
            return resp.json()
        except Exception as e:
            raise ServiceUnavailableError(
                f"Terminal API returned non-JSON response: {e}"
            ) from e

    # ------------------------------------------------------------------
    # Asset Management
    # ------------------------------------------------------------------

    def list_assets(self, customer_id: str) -> list[dict[str, Any]]:
        """List all assets for a customer."""
        result = self._post("assets", {"action": "list", "customer_id": customer_id})
        return result.get("assets", [])

    def get_asset(self, customer_id: str, asset_id: str) -> dict[str, Any] | None:
        """Get a specific asset by ID. Returns None if not found."""
        result = self._post("assets", {
            "action": "get",
            "customer_id": customer_id,
            "asset_id": asset_id,
        })
        if result.get("statusCode") == 404:
            return None
        return result

    def add_asset(
        self,
        customer_id: str,
        asset_id: str,
        name: str,
        asset_type: str,
        capacity_kw: float,
        location: str,
        timezone: str = "Africa/Johannesburg",
        components: list[dict] | None = None,
        capacity_kwh: float | None = None,
        warranty_expiry_date: str | None = None,
        warranty_throughput_kwh: float | None = None,
    ) -> dict[str, Any]:
        """Add a new asset."""
        body: dict[str, Any] = {
            "action": "add",
            "customer_id": customer_id,
            "asset_id": asset_id,
            "name": name,
            "type": asset_type,
            "capacity_kw": capacity_kw,
            "location": location,
            "timezone": timezone,
            "components": components or [],
        }
        if capacity_kwh is not None:
            body["capacity_kwh"] = capacity_kwh
        if warranty_expiry_date:
            body["warranty_expiry_date"] = warranty_expiry_date
        if warranty_throughput_kwh is not None:
            body["warranty_throughput_kwh"] = warranty_throughput_kwh
        return self._post("assets", body)

    # ------------------------------------------------------------------
    # Detection (Observe)
    # ------------------------------------------------------------------

    def run_detection(
        self,
        customer_id: str,
        asset_id: str,
        lookback_hours: int = 6,
    ) -> dict[str, Any]:
        """Run ML-backed fault detection on an asset."""
        return self._post("detect", {
            "action": "run",
            "customer_id": customer_id,
            "asset_id": asset_id,
            "lookback_hours": lookback_hours,
        })

    def list_detections(self, customer_id: str) -> list[dict[str, Any]]:
        """List recent detections for a customer."""
        result = self._post("detect", {"action": "list", "customer_id": customer_id})
        return result.get("detections", [])

    def run_pv_insight_synthesis(
        self,
        detection: dict,
        user_query: str = "Analyze JEPA Anomaly & Recommend BOM",
    ) -> dict:
        """Delegate to pvInsightService for RAG + Nehanda synthesis on a detection."""
        return self._post("detect", {
            "action": "pv-insight",
            "detection": detection,
            "user_query": user_query,
        })

    def get_pv_insight_status(self, job_id: str) -> dict[str, Any]:
        """Poll a Terminal pv-insight synthesis job status by job_id."""
        return self._post("detect", {
            "action": "pv-insight-status",
            "job_id": job_id,
        })

    def get_model_observatory(
        self,
        customer_id: str,
        site: str | None = None,
    ) -> dict[str, Any]:
        """Get Model Observatory data (promoted production model and challenger metrics)."""
        payload: dict[str, Any] = {"customer_id": customer_id}
        if site:
            payload["site"] = site
        return self._post("model-observatory", payload)

    # ------------------------------------------------------------------
    # Diagnostics (Orient)
    # ------------------------------------------------------------------

    def run_diagnostics(
        self,
        customer_id: str,
        asset_id: str,
        detection_id: str,
        lookback_hours: int = 6,
    ) -> dict[str, Any]:
        """Run AI diagnostics on a detected fault."""
        return self._post("diagnose", {
            "action": "run",
            "customer_id": customer_id,
            "asset_id": asset_id,
            "detection_id": detection_id,
            "lookback_hours": lookback_hours,
        })

    def list_diagnostics(self, customer_id: str) -> list[dict[str, Any]]:
        """List recent diagnostics for a customer."""
        result = self._post("diagnose", {"action": "list", "customer_id": customer_id})
        return result.get("diagnostics", [])

    # ------------------------------------------------------------------
    # Scheduling (Decide)
    # ------------------------------------------------------------------

    def create_schedule(
        self,
        customer_id: str,
        asset_id: str,
        description: str,
        priority: str = "Medium",
        estimated_duration_hours: int = 4,
        **kwargs,
    ) -> dict[str, Any]:
        """Create a maintenance schedule."""
        return self._post("schedule", {
            "action": "create",
            "customer_id": customer_id,
            "asset_id": asset_id,
            "description": description,
            "priority": priority,
            "estimated_duration_hours": estimated_duration_hours,
            **kwargs,
        })

    def list_schedules(self, customer_id: str) -> list[dict[str, Any]]:
        """List maintenance schedules for a customer."""
        result = self._post("schedule", {"action": "list", "customer_id": customer_id})
        return result.get("schedules", [])

    def approve_plan(self, customer_id: str, plan_id: str) -> dict[str, Any]:
        """Approve a maintenance plan."""
        return self._post("schedule", {
            "action": "approve",
            "customer_id": customer_id,
            "plan_id": plan_id,
        })

    def reject_plan(self, customer_id: str, plan_id: str) -> dict[str, Any]:
        """Reject a maintenance plan."""
        return self._post("schedule", {
            "action": "reject",
            "customer_id": customer_id,
            "plan_id": plan_id,
        })

    # ------------------------------------------------------------------
    # Issues Management
    # ------------------------------------------------------------------

    def list_issues(self, customer_id: str) -> list[dict[str, Any]]:
        """List issues for a customer."""
        result = self._post("issues", {"action": "list", "customer_id": customer_id})
        return result.get("issues", [])

    def create_issue(
        self,
        customer_id: str,
        component: str,
        site: str,
        issue_type: str,
        description: str,
        priority: str = "Medium",
        **kwargs,
    ) -> dict[str, Any]:
        """Create a new issue."""
        return self._post("issues", {
            "action": "create",
            "customer_id": customer_id,
            "component": component,
            "site": site,
            "issue_type": issue_type,
            "description": description,
            "priority": priority,
            **kwargs,
        })

    # ------------------------------------------------------------------
    # Activity Stream
    # ------------------------------------------------------------------

    def list_activities(self, customer_id: str) -> list[dict[str, Any]]:
        """List recent activities across all OODA phases."""
        result = self._post("activities", {"action": "list", "customer_id": customer_id})
        return result.get("activities", [])

    # ------------------------------------------------------------------
    # ML Integration
    # ------------------------------------------------------------------

    def get_forecast_results(self, customer_id: str) -> list[dict[str, Any]]:
        """Get ML forecast results for a customer."""
        result = self._post("forecast", {"customer_id": customer_id})
        return result.get("forecast_results", [])

    def get_interpolation_results(self, customer_id: str) -> list[dict[str, Any]]:
        """Get interpolation results for a customer."""
        result = self._post("interpolation", {"customer_id": customer_id})
        return result.get("interpolation_results", [])

    def get_ml_models(self) -> list[dict[str, Any]]:
        """Get ML model registry (shared across customers)."""
        result = self._post("ml-models", {})
        return result.get("model_metrics", [])

    def get_ml_ooda_summaries(self, customer_id: str) -> list[dict[str, Any]]:
        """Get ML-enhanced OODA summaries for a customer."""
        result = self._post("ooda", {"customer_id": customer_id})
        return result.get("ml_enhanced_activities", [])

    # ------------------------------------------------------------------
    # Site Summary & Nowcast
    # ------------------------------------------------------------------

    def get_site_summary(self, site_id: str) -> SiteSummary:
        """Get high-level site summary with KPIs and asset intelligence data."""
        result = self._post("telemetry", {"action": "site-summary", "site_id": site_id})
        return result.get("summary", {})

    def get_ear_report(self, customer_id: str, site_id: str) -> dict[str, Any]:
        """Get Energy Asset Recovery (EAR) report and root-cause split for a site."""
        return self._post("telemetry", {
            "action": "ear-report",
            "customer_id": customer_id,
            "site_id": site_id,
        })

    def get_nowcast_data(
        self,
        customer_id: str,
        time_range: str = "1h",
        asset_filter: list[str] | None = None,
    ) -> dict[str, Any]:
        """Get nowcast data for monitoring dashboard."""
        result = self._post("nowcastUI", {
            "action": "list",
            "customer_id": customer_id,
            "time_range": time_range,
            "asset_filter": asset_filter or [],
        })
        return result.get("data", {})

    # ------------------------------------------------------------------
    # Battery Health (static helper — no network call)
    # ------------------------------------------------------------------

    @staticmethod
    def calculate_remaining_warranty_life(
        warranty_expiry_date: str | None,
        warranty_throughput_kwh: float | None,
        current_throughput_kwh: float | None = None,
    ) -> dict[str, Any]:
        """Calculate remaining warranty life for a battery asset.

        Returns:
            Dict with days_remaining, throughput_remaining_pct,
            warranty_status, and limiting_factor.
        """
        today = date.today()
        days_remaining = None
        throughput_remaining_pct = None
        date_status = "unknown"
        throughput_status = "unknown"

        if warranty_expiry_date:
            try:
                expiry = datetime.strptime(warranty_expiry_date, "%Y-%m-%d").date()
                days_remaining = (expiry - today).days
                if days_remaining < 0:
                    date_status = "out_of_warranty"
                elif days_remaining < 90:
                    date_status = "expiring_soon"
                else:
                    date_status = "in_warranty"
            except (ValueError, TypeError):
                days_remaining = None

        if warranty_throughput_kwh and current_throughput_kwh is not None and warranty_throughput_kwh > 0:
            remaining = max(0, warranty_throughput_kwh - current_throughput_kwh)
            throughput_remaining_pct = (remaining / warranty_throughput_kwh) * 100
            if current_throughput_kwh >= warranty_throughput_kwh:
                throughput_status = "out_of_warranty"
            elif current_throughput_kwh >= warranty_throughput_kwh * 0.8:
                throughput_status = "expiring_soon"
            else:
                throughput_status = "in_warranty"

        if date_status == "out_of_warranty" or throughput_status == "out_of_warranty":
            warranty_status = "out_of_warranty"
        elif date_status == "expiring_soon" or throughput_status == "expiring_soon":
            warranty_status = "expiring_soon"
        elif date_status == "in_warranty" or throughput_status == "in_warranty":
            warranty_status = "in_warranty"
        else:
            warranty_status = "unknown"

        if days_remaining is not None and throughput_remaining_pct is not None:
            limiting_factor = "throughput" if throughput_remaining_pct < 20 else "date"
        elif days_remaining is not None:
            limiting_factor = "date"
        elif throughput_remaining_pct is not None:
            limiting_factor = "throughput"
        else:
            limiting_factor = None

        return {
            "days_remaining": days_remaining,
            "throughput_remaining_pct": (
                round(throughput_remaining_pct, 1)
                if throughput_remaining_pct is not None
                else None
            ),
            "warranty_status": warranty_status,
            "limiting_factor": limiting_factor,
        }

    # ------------------------------------------------------------------
    # Maintenance Plans (plan/task hierarchy)
    # ------------------------------------------------------------------

    def create_plan(self, customer_id: str, **plan_fields: Any) -> dict[str, Any]:
        """Create a maintenance plan."""
        body: dict[str, Any] = {"action": "create", "customer_id": customer_id}
        body.update(plan_fields)
        return self._post("plan", body)

    def list_plans(self, customer_id: str) -> list[dict[str, Any]]:
        """List maintenance plans for a customer."""
        result = self._post("plan", {"action": "list", "customer_id": customer_id})
        return result.get("plans", [])

    def get_plan(self, customer_id: str, plan_id: str) -> dict[str, Any] | None:
        """Get a maintenance plan by ID. Returns None if not found."""
        result = self._post("plan", {
            "action": "get",
            "customer_id": customer_id,
            "plan_id": plan_id,
        })
        if result.get("statusCode") == 404:
            return None
        return result

    def update_plan(self, customer_id: str, plan_id: str, **updates: Any) -> dict[str, Any]:
        """Update a maintenance plan."""
        body: dict[str, Any] = {
            "action": "update",
            "customer_id": customer_id,
            "plan_id": plan_id,
        }
        body.update(updates)
        return self._post("plan", body)

    def add_task_to_plan(
        self, customer_id: str, plan_id: str, **task_fields: Any
    ) -> dict[str, Any]:
        """Add a task to a maintenance plan."""
        body: dict[str, Any] = {
            "action": "add_task",
            "customer_id": customer_id,
            "plan_id": plan_id,
        }
        body.update(task_fields)
        return self._post("plan", body)

    def remove_task_from_plan(
        self, customer_id: str, plan_id: str, task_id: str
    ) -> dict[str, Any]:
        """Remove a task from a maintenance plan."""
        return self._post("plan", {
            "action": "remove_task",
            "customer_id": customer_id,
            "plan_id": plan_id,
            "task_id": task_id,
        })

    # ------------------------------------------------------------------
    # Bill of Materials
    # ------------------------------------------------------------------

    def build_bom(
        self, customer_id: str, asset_id: str, schedule_id: str | None = None
    ) -> dict[str, Any]:
        """Build a BOM for an asset (optionally within a schedule)."""
        body: dict[str, Any] = {
            "action": "build",
            "customer_id": customer_id,
            "asset_id": asset_id,
        }
        if schedule_id is not None:
            body["schedule_id"] = schedule_id
        return self._post("bom", body)

    def list_boms(self, customer_id: str) -> list[dict[str, Any]]:
        """List BOMs for a customer."""
        result = self._post("bom", {"action": "list", "customer_id": customer_id})
        return result.get("boms", [])

    def add_bom_item(
        self, customer_id: str, sku: str, qty: int = 1, **extra: Any
    ) -> dict[str, Any]:
        """Add an item to the customer's working BOM."""
        return self._post("bom", {
            "action": "add",
            "customer_id": customer_id,
            "sku": sku,
            "qty": qty,
            **extra,
        })

    def remove_bom_item(self, customer_id: str, sku: str) -> dict[str, Any]:
        """Remove an item from the customer's working BOM."""
        return self._post("bom", {
            "action": "remove",
            "customer_id": customer_id,
            "sku": sku,
        })

    # ------------------------------------------------------------------
    # Work Orders
    # ------------------------------------------------------------------

    def create_order(
        self, customer_id: str, asset_id: str, bom_id: str
    ) -> dict[str, Any]:
        """Create a work order for an asset (via a BOM)."""
        return self._post("order", {
            "action": "create",
            "customer_id": customer_id,
            "asset_id": asset_id,
            "bom_id": bom_id,
        })

    def list_orders(self, customer_id: str) -> list[dict[str, Any]]:
        """List work orders for a customer."""
        result = self._post("order", {"action": "list", "customer_id": customer_id})
        return result.get("orders", [])

    # ------------------------------------------------------------------
    # Job Tracking
    # ------------------------------------------------------------------

    def subscribe_tracking(self, customer_id: str, job_id: str) -> dict[str, Any]:
        """Subscribe to a job's tracking updates."""
        return self._post("track", {
            "action": "subscribe",
            "customer_id": customer_id,
            "job_id": job_id,
        })

    def list_tracking(self, customer_id: str) -> list[dict[str, Any]]:
        """List tracking subscriptions for a customer."""
        result = self._post("track", {"action": "list", "customer_id": customer_id})
        return result.get("tracking", [])

    # ------------------------------------------------------------------
    # Device Registry
    # ------------------------------------------------------------------

    def list_device_registry(self, site_id: str) -> dict[str, Any]:
        """List the device registry for a site."""
        result = self._post("device-registry", {"action": "list", "site_id": site_id})
        return result.get("registry") or {}

    def register_device(self, site_id: str, device: dict[str, Any]) -> dict[str, Any]:
        """Register a device in the site registry."""
        return self._post("device-registry", {
            "action": "register",
            "site_id": site_id,
            "device": device,
        })

    def remove_device(self, site_id: str, device_id: str) -> dict[str, Any]:
        """Remove a device from the site registry."""
        return self._post("device-registry", {
            "action": "remove",
            "site_id": site_id,
            "device_id": device_id,
        })

    # ------------------------------------------------------------------
    # Forecast On-Demand, Status, and Schedule
    # ------------------------------------------------------------------

    def run_forecast_on_demand(self, site_id: str) -> dict[str, Any]:
        """Start an on-demand site-level forecast (async; poll status)."""
        return self._post("forecast-run", {"site_id": site_id})

    def get_forecast_status(self, site_id: str) -> dict[str, Any]:
        """Get the latest forecast for a site (for polling)."""
        return self._post("forecast-status", {"site_id": site_id})

    def enable_forecast_schedule(self, customer_id: str) -> dict[str, Any]:
        """Enable the forecast schedule for a customer."""
        return self._post("forecast-schedule", {
            "action": "enable",
            "customer_id": customer_id,
        })

    def disable_forecast_schedule(self, customer_id: str) -> dict[str, Any]:
        """Disable the forecast schedule for a customer."""
        return self._post("forecast-schedule", {
            "action": "disable",
            "customer_id": customer_id,
        })

    def get_forecast_schedule_status(self, customer_id: str) -> dict[str, Any]:
        """Get the forecast schedule status for a customer."""
        return self._post("forecast-schedule", {
            "action": "status",
            "customer_id": customer_id,
        })

    # ------------------------------------------------------------------
    # Site Topology & Commercial Arrangement
    # ------------------------------------------------------------------

    def update_site_config(
        self,
        customer_id: str,
        commercial_arrangement: str | None = None,
        export_limit_kw: float | None = None,
        load_kw: float | None = None,
        dispatch: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """Update site commercial-arrangement and topology metadata."""
        body: dict[str, Any] = {
            "action": "update_site",
            "customer_id": customer_id,
        }
        if commercial_arrangement is not None:
            body["commercial_arrangement"] = commercial_arrangement
        if export_limit_kw is not None:
            body["export_limit_kw"] = export_limit_kw
        if load_kw is not None:
            body["load_kw"] = load_kw
        if dispatch is not None:
            body["dispatch"] = dispatch
        return self._post("site-config", body)
