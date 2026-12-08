/**
 * Asset Intelligence Client (KPI rollups, soiling, prognostics)
 */

class AssetIntelligenceClient {
  constructor(httpClient, config) {
    this.client = httpClient;
    this.config = config;
    this.endpoint = config.getEndpoint('assetIntelligence');
  }

  async runAllSites() {
    return this.client.post(
      this.endpoint,
      { source: 'aws.events', 'detail-type': 'Scheduled Event' },
      { signRequest: !this.config.isEdge() }
    );
  }

  async runSite({ site_id, window_days = 30 }) {
    return this.client.post(
      this.endpoint,
      { site_id, window_days },
      { signRequest: !this.config.isEdge() }
    );
  }
}

module.exports = AssetIntelligenceClient;
