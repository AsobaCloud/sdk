/**
 * Standardization Client (data standardization)
 */

class StandardizationClient {
  constructor(httpClient, config) {
    this.client = httpClient;
    this.config = config;
    this.endpoint = config.getEndpoint('standardization');
  }

  async standardize({ customer_id, dataset_key, ...kwargs }) {
    return this.client.post(
      this.endpoint,
      { customer_id, dataset_key, ...kwargs },
      { signRequest: !this.config.isEdge() }
    );
  }
}

module.exports = StandardizationClient;
