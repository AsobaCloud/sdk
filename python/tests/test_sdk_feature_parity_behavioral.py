"""Behavioral tests for SDK feature parity (issue #1721).

RED: these fail until TerminalClient exposes methods for the platform
/terminal/* endpoints: plan, bom, order, track, device-registry,
forecast-run, forecast-schedule, forecast-status.
"""

from asoba import OnaClient

PLAN_METHODS = [
    "create_plan", "list_plans", "get_plan", "update_plan",
    "add_task_to_plan", "remove_task_from_plan",
]
BOM_METHODS = ["build_bom", "list_boms"]
ORDER_METHODS = ["create_order", "list_orders"]
TRACK_METHODS = ["subscribe_tracking", "list_tracking"]
DEVICE_REGISTRY_METHODS = ["list_device_registry", "register_device", "remove_device"]
FORECAST_METHODS = [
    "run_forecast_on_demand", "get_forecast_status",
    "enable_forecast_schedule", "disable_forecast_schedule",
    "get_forecast_schedule_status",
]


def _terminal():
    return OnaClient(api_key="test-key").terminal


def test_plan_methods_exist():
    t = _terminal()
    for m in PLAN_METHODS:
        assert hasattr(t, m), f"TerminalClient missing {m}"


def test_bom_order_track_methods_exist():
    t = _terminal()
    for m in BOM_METHODS + ORDER_METHODS + TRACK_METHODS:
        assert hasattr(t, m), f"TerminalClient missing {m}"


def test_device_registry_methods_exist():
    t = _terminal()
    for m in DEVICE_REGISTRY_METHODS:
        assert hasattr(t, m), f"TerminalClient missing {m}"


def test_forecast_methods_exist():
    t = _terminal()
    for m in FORECAST_METHODS:
        assert hasattr(t, m), f"TerminalClient missing {m}"
