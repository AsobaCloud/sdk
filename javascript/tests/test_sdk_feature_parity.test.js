// Behavioral tests for SDK feature parity (issue #1721).
// RED: these fail until the Node SDK exposes the missing terminal
// methods (plan, device-registry, forecast-run, forecast-schedule,
// forecast-status) and the missing facade services
// (gapDetection, globalTraining, anomaly, assetIntelligence,
// solarResource, listHuaweiCustomers, standardization).

const { OnaSDK } = require('../src/index');

const PLAN_METHODS = [
  'createPlan', 'listPlans', 'getPlan', 'updatePlan', 'addTaskToPlan', 'removeTaskFromPlan',
];
const BOM_ORDER_TRACK_METHODS = [
  'buildBOM', 'listBOMs', 'createOrder', 'listOrders', 'subscribeTracking', 'listTracking',
];
const DEVICE_REGISTRY_METHODS = ['listDeviceRegistry', 'registerDevice', 'removeDevice'];
const FORECAST_METHODS = [
  'runForecastOnDemand', 'getForecastStatus',
  'enableForecastSchedule', 'disableForecastSchedule', 'getForecastScheduleStatus',
];
const MISSING_SERVICES = [
  'gapDetection', 'globalTraining', 'anomaly', 'assetIntelligence',
  'solarResource', 'listHuaweiCustomers', 'standardization',
];

describe('SDK feature parity (issue #1721)', () => {
  let sdk;
  beforeEach(() => {
    sdk = new OnaSDK({ apiKey: 'test-key' });
  });

  test('terminal exposes plan methods', () => {
    for (const m of PLAN_METHODS) {
      expect(typeof sdk.terminal[m]).toBe('function');
    }
  });

  test('terminal exposes bom/order/track methods', () => {
    for (const m of BOM_ORDER_TRACK_METHODS) {
      expect(typeof sdk.terminal[m]).toBe('function');
    }
  });

  test('terminal exposes device-registry methods', () => {
    for (const m of DEVICE_REGISTRY_METHODS) {
      expect(typeof sdk.terminal[m]).toBe('function');
    }
  });

  test('terminal exposes forecast methods', () => {
    for (const m of FORECAST_METHODS) {
      expect(typeof sdk.terminal[m]).toBe('function');
    }
  });

  test('facade exposes missing services', () => {
    for (const s of MISSING_SERVICES) {
      expect(sdk[s]).toBeDefined();
    }
  });
});
