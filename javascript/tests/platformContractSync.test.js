'use strict';

const assert = require('node:assert/strict');
const http = require('node:http');
const { test } = require('node:test');
const { OnaSDK } = require('../src/index');

async function fixture(t, handler) {
  const server = http.createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) { chunks.push(chunk); }
    const [status, body] = handler(request, JSON.parse(Buffer.concat(chunks).toString() || '{}'));
    response.writeHead(status, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(body));
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test('SDK #3: historical and streamed battery fields survive JavaScript telemetry parsing', async t => {
  const battery = {
    asset_id: 'BESS-THK-01', site_id: 'Thokoza', timestamp: '2026-12-06T10:00:00',
    power: -20, kWh: 1.5, inverter_state: 1, run_state: 1,
    soc: 0, soh: 97.5, bms_status: 0, dispatch_mode: 'charging',
  };
  const { soc, soh, bms_status, dispatch_mode, ...base } = battery;
  const legacy = { ...base, asset_id: 'INV-THK-01' };
  const url = await fixture(t, request => {
    if (request.headers['x-api-key'] !== 'contract-test') {
      return [401, { error: 'Unauthorized' }];
    }
    if (request.url.startsWith('/telemetry/site?')) {
      return [200, { records: { [battery.asset_id]: [battery], [legacy.asset_id]: [legacy] } }];
    }
    return [200, { records: [battery] }];
  });
  const sdk = new OnaSDK({ mode: 'edge', apiKey: 'contract-test' });
  const telemetry = sdk.inverterTelemetry;
  // The production constructor requires HTTPS. Point the real transport at the loopback fixture.
  telemetry._endpoint = url;
  const query = {
    asset_id: battery.asset_id, site_id: battery.site_id,
    time_range: { start: '2026-12-06T09:00:00', end: '2026-12-06T11:00:00' },
  };
  const [single] = await telemetry.getInverterTelemetry(query);
  const site = await telemetry.getSiteTelemetry(query);
  const stream = telemetry.streamInverter(query);
  const { value: streamed } = await stream.next();
  await stream.return();
  for (const record of [single, site[battery.asset_id][0], streamed]) {
    assert.deepEqual(
      [record.power, record.soc, record.soh, record.bms_status, record.dispatch_mode],
      [battery.power, soc, soh, bms_status, dispatch_mode],
    );
  }
  assert.deepEqual(
    [site[legacy.asset_id][0].bms_status, site[legacy.asset_id][0].dispatch_mode],
    [null, null],
  );
});

test('SDK #3: direct PVInsight preserves flat incident evidence and nullable synthesis', async t => {
  const incident = {
    reference_type: 'physics', cumulative_deficit_kwh: 31,
    economic_inputs: { tariff_per_kwh: '2.50', currency: 'ZAR' },
  };
  const dossier = {
    reference_type: 'physics', cumulative_deficit_kwh: 31,
    economic_exposure: { status: 'unavailable', amount: null, currency: null },
  };
  const url = await fixture(t, (request, body) => {
    if (request.url !== '/analyze' ||
        (body.detection.incident && JSON.stringify(body.detection.incident) !== JSON.stringify(incident))) {
      return [400, { error: 'Unexpected request' }];
    }
    return [200, {
      ...body.detection, llm_analysis: null,
      ...(body.detection.incident ? { incident_dossier: dossier } : {}),
    }];
  });
  const sdk = new OnaSDK({ mode: 'edge', apiKey: 'contract-test', endpoints: { pvinsight: url } });
  const detection = { asset_id: 'BESS-THK-01', severity_label: 'normal' };
  assert.deepEqual(await sdk.pvInsight.analyze({ detection }), { ...detection, llm_analysis: null });
  assert.deepEqual(await sdk.pvInsight.analyze({ detection: { ...detection, incident } }), {
    ...detection, incident, llm_analysis: null, incident_dossier: dossier,
  });
});

test('SDK #3: Terminal returns running, completed and failed PVInsight job outcomes', async t => {
  const job_id = 'pvjob-fixture';
  const outcomes = [
    { job_id, status: 'running' },
    { job_id, status: 'completed', detection: null, llm_analysis: { status: 'ok' } },
    { job_id, status: 'failed', error: 'PV Insight synthesis failed' },
  ];
  const url = await fixture(t, (request, body) => {
    if (request.url === '/detect' && body.action === 'pv-insight') {
      return [202, { job_id, status: 'running', async: true }];
    }
    if (request.url === '/detect' && body.action === 'pv-insight-status' && body.job_id === job_id) {
      return [200, outcomes.shift()];
    }
    return [400, { error: 'Unexpected request' }];
  });
  const sdk = new OnaSDK({ mode: 'edge', apiKey: 'contract-test', endpoints: { terminal: url } });
  const started = await sdk.terminal.runPvInsightSynthesis({ detection: { asset_id: 'INV-THK-01' } });
  assert.equal(started.status, 'running');
  const query = { job_id: started.job_id };
  assert.equal((await sdk.terminal.getPvInsightStatus(query)).status, 'running');
  assert.equal((await sdk.terminal.getPvInsightStatus(query)).llm_analysis.status, 'ok');
  assert.equal((await sdk.terminal.getPvInsightStatus(query)).error, 'PV Insight synthesis failed');
});
