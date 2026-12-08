/**
 * List Huawei Customers Client
 */

class ListHuaweiCustomersClient {
  constructor(httpClient, config) {
    this.client = httpClient;
    this.config = config;
    this.endpoint = config.getEndpoint('listHuaweiCustomers');
  }

  async listCustomers({ manufacturer = 'Huawei' }) {
    return this.client.post(
      this.endpoint,
      { manufacturer },
      { signRequest: !this.config.isEdge() }
    );
  }
}

module.exports = ListHuaweiCustomersClient;
