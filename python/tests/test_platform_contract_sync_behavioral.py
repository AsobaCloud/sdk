"""Behavioral coverage of the December platform contracts (SDK #3)."""

import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from urllib.parse import urlsplit

import pytest

from asoba import OnaClient
from asoba.config import OnaConfig
from asoba.models.telemetry import TimeRange

BATTERY = {
    "asset_id": "BESS-THK-01", "site_id": "Thokoza", "timestamp": "2026-12-06T10:00:00",
    "power": -20, "kWh": 1.5, "inverter_state": 1, "run_state": 1,
    "soc": 0, "soh": 97.5, "bms_status": 0, "dispatch_mode": "charging",
}
INVERTER = {
    key: value for key, value in (BATTERY | {"asset_id": "INV-THK-01"}).items()
    if key not in {"soc", "soh", "bms_status", "dispatch_mode"}
}
INCIDENT = {
    "reference_type": "peer", "cumulative_deficit_kwh": 31,
    "economic_inputs": {"tariff_per_kwh": "2.50", "currency": "ZAR"},
}
DOSSIER = {
    "reference_type": "peer", "cumulative_deficit_kwh": 31,
    "economic_exposure": {"status": "available", "amount": 77.50, "currency": "ZAR"},
}
INCIDENT_PHYSICS = {
    "reference_type": "physics", "cumulative_deficit_kwh": 31,
    "economic_inputs": {"tariff_per_kwh": "2.50", "currency": "ZAR"},
}
DOSSIER_PHYSICS = {
    "reference_type": "physics", "cumulative_deficit_kwh": 31,
    "economic_exposure": {"status": "unavailable", "amount": None, "currency": None},
}


_TERMINAL_STATUS_OUTCOMES = [
    {"status": "running", "job_id": "pvjob-fixture"},
    {
        "status": "completed", "job_id": "pvjob-fixture", "detection": None,
        "llm_analysis": {"status": "ok", "recommendation": "Verify meter readings."},
    },
    {"status": "failed", "job_id": "pvjob-fixture", "error": "PV Insight synthesis failed"},
]
_TERMINAL_STATUS_CALLS = 0


@pytest.fixture
def sdk():
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            path = urlsplit(self.path).path
            if self.headers.get("x-api-key") != "contract-test":
                self.reply(401, {"error": "Unauthorized"})
            elif path == "/telemetry/inverter":
                self.reply(200, {"records": [BATTERY]})
            elif path == "/telemetry/site":
                self.reply(200, {"records": {
                    BATTERY["asset_id"]: [BATTERY], INVERTER["asset_id"]: [INVERTER],
                }})
            else:
                self.reply(404, {"error": "Unknown route"})

        def do_POST(self):
            global _TERMINAL_STATUS_CALLS
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            detection = body.get("detection", {})
            if self.path == "/analyze" and detection.get("incident") in (None, INCIDENT, INCIDENT_PHYSICS):
                result = {**detection, "llm_analysis": None}
                if "incident" in detection:
                    result["incident_dossier"] = (
                        DOSSIER if detection["incident"] == INCIDENT else DOSSIER_PHYSICS
                    )
                self.reply(200, result)
            elif self.path == "/terminal/detect" and body.get("action") == "pv-insight":
                self.reply(202, {"status": "running", "job_id": "pvjob-fixture", "async": True})
            elif self.path == "/terminal/detect" and body == {
                "action": "pv-insight-status", "job_id": "pvjob-fixture",
            }:
                status = _TERMINAL_STATUS_OUTCOMES[_TERMINAL_STATUS_CALLS % len(_TERMINAL_STATUS_OUTCOMES)]
                _TERMINAL_STATUS_CALLS += 1
                self.reply(200, status)
            else:
                self.reply(400, {"error": "Unexpected request"})

        def reply(self, status, response):
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps(response).encode())

        def log_message(self, *_args):
            pass

    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        worker = Thread(target=server.serve_forever, daemon=True)
        worker.start()
        base_url = f"http://127.0.0.1:{server.server_port}"
        try:
            yield OnaClient(config=OnaConfig(
                mode="edge", api_key="contract-test", terminal_endpoint=base_url,
                pvinsight_endpoint=base_url, telemetry_endpoint=base_url,
            ))
        finally:
            server.shutdown()
            worker.join()


def test_battery_fields_survive_asset_and_site_queries(sdk):
    time_range = TimeRange("2026-12-06T09:00:00", "2026-12-06T11:00:00")
    battery = sdk.inverter_telemetry.get_inverter_telemetry(
        BATTERY["asset_id"], "Thokoza", time_range,
    )[0]
    site = sdk.inverter_telemetry.get_site_telemetry("Thokoza", time_range)
    for record in (battery, site[BATTERY["asset_id"]][0]):
        assert (record.power, record.soc, record.soh) == (-20, 0, 97.5)
        assert (record.bms_status, record.dispatch_mode) == (0, "charging")
    legacy = site[INVERTER["asset_id"]][0]
    assert (legacy.bms_status, legacy.dispatch_mode) == (None, None)


def test_direct_pvinsight_preserves_incident_dossier_and_legacy_result(sdk):
    detection = {"asset_id": "INV-THK-01", "severity_label": "normal"}
    assert sdk.pv_insight.analyze(detection) == {**detection, "llm_analysis": None}
    with_incident = {**detection, "incident": INCIDENT}
    assert sdk.pv_insight.analyze(with_incident) == {
        **with_incident, "llm_analysis": None, "incident_dossier": DOSSIER,
    }
    with_physics_incident = {**detection, "incident": INCIDENT_PHYSICS}
    assert sdk.pv_insight.analyze(with_physics_incident) == {
        **with_physics_incident, "llm_analysis": None, "incident_dossier": DOSSIER_PHYSICS,
    }


def test_terminal_synthesis_job_can_be_checked_after_submission(sdk):
    started = sdk.terminal.run_pv_insight_synthesis({"asset_id": "INV-THK-01"})
    assert started["status"] == "running"
    running = sdk.terminal.get_pv_insight_status(started["job_id"])
    assert running["job_id"] == started["job_id"]
    assert running["status"] == "running"
    completed = sdk.terminal.get_pv_insight_status(started["job_id"])
    assert completed["job_id"] == started["job_id"]
    assert completed["status"] == "completed"
    assert completed["llm_analysis"]["recommendation"] == "Verify meter readings."
    failed = sdk.terminal.get_pv_insight_status(started["job_id"])
    assert failed["job_id"] == started["job_id"]
    assert failed["status"] == "failed"
    assert failed["error"] == "PV Insight synthesis failed"
