/**
 * Solar Resource Client (P50/P90 peak sun hours)
 */

class SolarResourceClient {
  constructor(httpClient, config) {
    this.client = httpClient;
    this.config = config;
    this.endpoint = config.getEndpoint('solarResource');
  }

  async getP50P90({ lat, lon }) {
    return this.client.post(
      this.endpoint,
      { lat, lon },
      { signRequest: !this.config.isEdge() }
    );
  }

  async refreshIndex() {
    return this.client.post(
      this.endpoint,
      {},
      { signRequest: !this.config.isEdge() }
    );
  }
}

module.exports = SolarResourceClient;
