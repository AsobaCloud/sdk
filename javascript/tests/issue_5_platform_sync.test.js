'use strict';

const assert = require('node:assert/strict');
const http = require('node:http');
const { test } = require('node:test');
const { OnaSDK } = require('../src/index');

async function startFixture(t) {
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
    const url = req.url;

    const reply = (code, payload) => {
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
    };

    if (req.method === 'GET' && url === '/api/ai-services') {
      return reply(200, { services: [{ service: 'synthesis', endpoint: 'https://llm.example/v1', api_key: '****' }] });
    }
    if (req.method === 'GET' && url === '/api/ai-services/synthesis') {
      return reply(200, { service: 'synthesis', endpoint: 'https://llm.example/v1', api_key: '****' });
    }
    if (req.method === 'GET' && url === '/api/ai-services/synthesis/models') {
      return reply(200, { models: [{ id: 'asoba/nehanda-v4.3-27B' }] });
    }
    if (req.method === 'PUT' && url === '/api/ai-services/synthesis') {
      return reply(200, { service: 'synthesis', endpoint: body.endpoint, api_key: '****' });
    }
    if (req.method === 'POST' && url === '/api/ai-services/synthesis/apply') {
      return reply(200, { service: 'synthesis', restart_command: 'docker compose restart pvinsight' });
    }
    if (req.method === 'POST' && (url === '/schedule' || url === '/terminal/schedule') && (body.action === 'approve' || body.action === 'reject')) {
      return reply(200, { plan_id: body.plan_id, status: body.action === 'approve' ? 'approved' : 'rejected' });
    }
    if (req.method === 'POST' && (url === '/bom' || url === '/terminal/bom') && body.action === 'add') {
      return reply(200, { success: true, parts: [{ sku: body.sku, qty: body.qty || 1 }] });
    }
    if (req.method === 'POST' && (url === '/bom' || url === '/terminal/bom') && body.action === 'remove') {
      return reply(200, { success: true, parts: [] });
    }
    if (req.method === 'POST' && (url === '/site-config' || url === '/terminal/site-config') && body.action === 'update_site') {
      return reply(200, {
        success: true,
        customer_id: body.customer_id,
        site: {
          customer_id: body.customer_id,
          commercial_arrangement: body.commercial_arrangement,
          export_limit_kw: body.export_limit_kw,
        },
      });
    }
    if (req.method === 'POST' && (url === '/telemetry' || url === '/terminal/telemetry') && body.action === 'ear-report') {
      return reply(200, {
        site_id: body.site_id,
        root_cause_split: { hardware_pct: 65.0, weather_pct: 35.0, hardware_kwh: 130.0, weather_kwh: 70.0 },
      });
    }
    if (req.method === 'POST' && url === '/analyze') {
      return reply(200, {
        detection: body.detection,
        user_query: body.user_query,
        llm_analysis: { recommendation: '**Operator Answer:** Urgent repair.' },
      });
    }
    return reply(404, { error: `Unknown ${req.method} ${url}` });
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test('SDK #5: terminal plan approve/reject, BOM add/remove, site-config, ear-report, pvInsight user_query, and aiServices', async t => {
  const base = await startFixture(t);
  const sdk = new OnaSDK({
    mode: 'edge',
    apiKey: 'contract-test',
    endpoints: { terminal: base, pvinsight: base, aiServices: base },
  });

  const approved = await sdk.terminal.approvePlan({ customer_id: 'cust-1', plan_id: 'plan-123' });
  const rejected = await sdk.terminal.rejectPlan({ customer_id: 'cust-1', plan_id: 'plan-124' });
  assert.equal(approved.status, 'approved');
  assert.equal(rejected.status, 'rejected');

  const added = await sdk.terminal.addBOMItem({ customer_id: 'cust-1', sku: 'INV-FUSE-30A', qty: 2 });
  const removed = await sdk.terminal.removeBOMItem({ customer_id: 'cust-1', sku: 'INV-FUSE-30A' });
  assert.equal(added.parts[0].sku, 'INV-FUSE-30A');
  assert.deepEqual(removed.parts, []);

  const siteRes = await sdk.terminal.updateSiteConfig({
    customer_id: 'cust-1',
    commercial_arrangement: 'net_metering',
    export_limit_kw: 250.0,
  });
  assert.equal(siteRes.site.commercial_arrangement, 'net_metering');

  const earRes = await sdk.terminal.getEarReport({ customer_id: 'cust-1', site_id: 'site-1' });
  assert.equal(earRes.root_cause_split.hardware_pct, 65.0);

  const insight = await sdk.pvInsight.analyze({
    detection: { asset_id: 'INV-1', severity_label: 'critical' },
    user_query: 'How long can I wait to repair this issue?',
  });
  assert.equal(insight.user_query, 'How long can I wait to repair this issue?');

  const listed = await sdk.aiServices.list();
  const got = await sdk.aiServices.get('synthesis');
  const updated = await sdk.aiServices.upsert('synthesis', { endpoint: 'https://llm.example/v1', api_key: 'secret' });
  const applied = await sdk.aiServices.apply('synthesis');
  const models = await sdk.aiServices.listModels('synthesis');

  assert.equal(listed.services[0].service, 'synthesis');
  assert.equal(got.api_key, '****');
  assert.equal(updated.endpoint, 'https://llm.example/v1');
  assert.match(applied.restart_command, /docker compose/);
  assert.equal(models.models[0].id, 'asoba/nehanda-v4.3-27B');
});
