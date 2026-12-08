/**
 * Anomaly Client (JEPA world model anomaly detection)
 */

class AnomalyClient {
  constructor(httpClient, config) {
    this.client = httpClient;
    this.config = config;
    this.endpoint = config.getEndpoint('anomaly');
  }

  async detect({ customer_id, asset_id, records, rated_capacity_kw = 150.0 }) {
    return this.client.post(
      this.endpoint,
      { customer_id, asset_id, records, rated_capacity_kw },
      { signRequest: !this.config.isEdge() }
    );
  }

  async health() {
    return this.client.post(
      this.endpoint,
      { action: 'health' },
      { signRequest: !this.config.isEdge() }
    );
  }
}

module.exports = AnomalyClient;
