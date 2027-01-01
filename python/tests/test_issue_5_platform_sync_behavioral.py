"""Behavioral contract tests for SDK #5: platform sync (#1762-#1790)."""

import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from urllib.parse import urlsplit

import pytest

from asoba import OnaClient
from asoba.config import OnaConfig


@pytest.fixture
def sdk_server():
    recorded = []

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            path = urlsplit(self.path).path
            recorded.append(("GET", path, None))
            if path == "/api/ai-services":
                self.reply(200, {"services": [{"service": "synthesis", "endpoint": "https://llm.example/v1", "api_key": "****"}]})
            elif path == "/api/ai-services/synthesis":
                self.reply(200, {"service": "synthesis", "endpoint": "https://llm.example/v1", "api_key": "****"})
            elif path == "/api/ai-services/synthesis/models":
                self.reply(200, {"models": [{"id": "asoba/nehanda-v4.3-27B"}]})
            else:
                self.reply(404, {"error": f"Unknown GET {path}"})

        def do_PUT(self):
            path = urlsplit(self.path).path
            length = int(self.headers.get("Content-Length", "0"))
            body = json.loads(self.rfile.read(length)) if length else {}
            recorded.append(("PUT", path, body))
            if path == "/api/ai-services/synthesis":
                self.reply(200, {"service": "synthesis", "endpoint": body["endpoint"], "api_key": "****"})
            else:
                self.reply(404, {"error": f"Unknown PUT {path}"})

        def do_POST(self):
            path = urlsplit(self.path).path
            length = int(self.headers.get("Content-Length", "0"))
            body = json.loads(self.rfile.read(length)) if length else {}
            recorded.append(("POST", path, body))

            if path == "/terminal/schedule" and body.get("action") in ("approve", "reject"):
                status = "approved" if body["action"] == "approve" else "rejected"
                self.reply(200, {"plan_id": body["plan_id"], "status": status})
            elif path == "/terminal/bom" and body.get("action") == "add":
                self.reply(200, {"success": True, "parts": [{"sku": body.get("sku"), "qty": body.get("qty", 1)}]})
            elif path == "/terminal/bom" and body.get("action") == "remove":
                self.reply(200, {"success": True, "parts": []})
            elif path == "/terminal/site-config" and body.get("action") == "update_site":
                self.reply(200, {
                    "success": True,
                    "customer_id": body["customer_id"],
                    "site": {
                        "customer_id": body["customer_id"],
                        "commercial_arrangement": body.get("commercial_arrangement"),
                        "export_limit_kw": body.get("export_limit_kw"),
                    },
                })
            elif path == "/terminal/telemetry" and body.get("action") == "ear-report":
                self.reply(200, {
                    "site_id": body["site_id"],
                    "root_cause_split": {
                        "hardware_pct": 65.0,
                        "weather_pct": 35.0,
                        "hardware_kwh": 130.0,
                        "weather_kwh": 70.0,
                    },
                })
            elif path == "/analyze":
                self.reply(200, {
                    "detection": body["detection"],
                    "user_query": body.get("user_query"),
                    "llm_analysis": {"recommendation": "**Operator Answer:** Urgent repair."},
                })
            elif path == "/api/ai-services/synthesis/apply":
                self.reply(200, {"service": "synthesis", "restart_command": "docker compose restart pvinsight"})
            else:
                self.reply(404, {"error": f"Unknown POST {path}", "body": body})

        def reply(self, code, payload):
            raw = json.dumps(payload).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def log_message(self, *args):
            return

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_address[1]}"
    client = OnaClient(OnaConfig(
        mode="edge",
        api_key="contract-test",
        terminal_endpoint=base,
        pvinsight_endpoint=base,
        auth_endpoint=base,
    ))
    try:
        yield client, recorded
    finally:
        server.shutdown()


def test_terminal_plan_approve_reject_and_bom_add_remove(sdk_server):
    client, _ = sdk_server
    approved = client.terminal.approve_plan("cust-1", "plan-123")
    rejected = client.terminal.reject_plan("cust-1", "plan-124")
    added = client.terminal.add_bom_item("cust-1", sku="INV-FUSE-30A", qty=2)
    removed = client.terminal.remove_bom_item("cust-1", sku="INV-FUSE-30A")

    assert approved["status"] == "approved"
    assert rejected["status"] == "rejected"
    assert added["parts"][0]["sku"] == "INV-FUSE-30A"
    assert removed["parts"] == []


def test_terminal_site_config_and_ear_report(sdk_server):
    client, _ = sdk_server
    site_res = client.terminal.update_site_config(
        "cust-1",
        commercial_arrangement="net_metering",
        export_limit_kw=250.0,
    )
    ear_res = client.terminal.get_ear_report("cust-1", "site-1")

    assert site_res["site"]["commercial_arrangement"] == "net_metering"
    assert site_res["site"]["export_limit_kw"] == 250.0
    assert ear_res["root_cause_split"]["hardware_pct"] == 65.0


def test_pv_insight_threads_user_query(sdk_server):
    client, _ = sdk_server
    res = client.pv_insight.analyze(
        detection={"asset_id": "INV-1", "severity_label": "critical"},
        user_query="How long can I wait to repair this issue?",
    )
    assert res["user_query"] == "How long can I wait to repair this issue?"
    assert "Operator Answer" in res["llm_analysis"]["recommendation"]


def test_ai_services_client_e2e(sdk_server):
    client, _ = sdk_server
    listed = client.ai_services.list()
    got = client.ai_services.get("synthesis")
    updated = client.ai_services.upsert("synthesis", endpoint="https://llm.example/v1", api_key="secret")
    applied = client.ai_services.apply("synthesis")
    models = client.ai_services.list_models("synthesis")

    assert listed["services"][0]["service"] == "synthesis"
    assert got["api_key"] == "****"
    assert updated["endpoint"] == "https://llm.example/v1"
    assert "docker compose" in applied["restart_command"]
    assert models["models"][0]["id"] == "asoba/nehanda-v4.3-27B"
