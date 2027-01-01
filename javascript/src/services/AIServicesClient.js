/**
 * AI Services Configuration Client (/api/ai-services)
 */

'use strict';

class AIServicesClient {
  /**
   * @param {HTTPClient} httpClient - HTTP client instance
   * @param {Config} config - SDK configuration
   */
  constructor(httpClient, config) {
    this.client = httpClient;
    this.config = config;
    this.endpoint = config.getEndpoint('aiServices') || config.getEndpoint('terminal') || 'https://api.asoba.co';
  }

  /**
   * List all configured AI/ML services (with masked API keys).
   * @returns {Promise<Object>}
   */
  async list() {
    return this.client.get(`${this.endpoint}/api/ai-services`, {}, {
      signRequest: !this.config.isEdge(),
    });
  }

  /**
   * Get configuration for a specific AI/ML service.
   * @param {string} service - Service key (e.g. 'synthesis', 'forecast', 'anomaly')
   * @returns {Promise<Object>}
   */
  async get(service) {
    if (!service) { throw new Error('service is required'); }
    return this.client.get(`${this.endpoint}/api/ai-services/${service}`, {}, {
      signRequest: !this.config.isEdge(),
    });
  }

  /**
   * Create or update configuration for an AI/ML service.
   * @param {string} service - Service key
   * @param {Object} params - Configuration payload
   * @param {string} params.endpoint - Upstream service endpoint URL
   * @param {string} [params.api_key] - Optional API key
   * @param {Object} [params.extra_args] - Optional extra arguments
   * @returns {Promise<Object>}
   */
  async upsert(service, { endpoint, api_key, extra_args } = {}) {
    if (!service) { throw new Error('service is required'); }
    if (!endpoint) { throw new Error('endpoint is required'); }
    const payload = { endpoint };
    if (api_key !== undefined && api_key !== null) {
      payload.api_key = api_key;
    }
    if (extra_args !== undefined && extra_args !== null) {
      payload.extra_args = extra_args;
    }
    return this.client.put(`${this.endpoint}/api/ai-services/${service}`, payload, {
      signRequest: !this.config.isEdge(),
    });
  }

  /**
   * Persist and trigger restart command for an AI/ML service.
   * @param {string} service - Service key
   * @returns {Promise<Object>}
   */
  async apply(service) {
    if (!service) { throw new Error('service is required'); }
    return this.client.post(`${this.endpoint}/api/ai-services/${service}/apply`, {}, {
      signRequest: !this.config.isEdge(),
    });
  }

  /**
   * Proxy /v1/models from the configured endpoint for a service.
   * @param {string} service - Service key
   * @returns {Promise<Object>}
   */
  async listModels(service) {
    if (!service) { throw new Error('service is required'); }
    return this.client.get(`${this.endpoint}/api/ai-services/${service}/models`, {}, {
      signRequest: !this.config.isEdge(),
    });
  }
}

module.exports = AIServicesClient;
