/**
 * Terminal API Client
 * Provides OODA workflow operations (Observe, Orient, Decide, Act)
 */

const {
  validateRequired,
  validateCustomerId,
  validateAssetId
} = require('../utils/validators');

/**
 * Client for Terminal API (OODA workflow)
 */
class TerminalClient {
  /**
   * Create a new TerminalClient
   * @param {HTTPClient} httpClient - HTTP client instance
   * @param {Config} config - SDK configuration
   */
  constructor(httpClient, config) {
    this.client = httpClient;
    this.config = config;
    this.endpoint = config.getEndpoint('terminal');
  }

  /**
   * List all assets for a customer
   * @param {Object} params - Parameters
   * @param {string} params.customer_id - Customer ID
   * @returns {Promise<Object>} List of assets. Battery assets include capacity_kwh,
   * warranty_expiry_date, and warranty_throughput_kwh fields.
   */
  async listAssets({ customer_id }) {
    validateCustomerId(customer_id);

    return this.client.post(
      `${this.endpoint}/assets`,
      {
        action: 'list',
        customer_id
      },
      { signRequest: !this.config.isEdge() }
    );
  }

  /**
   * Add a new asset
   * @param {Object} params - Asset parameters
   * @param {string} params.customer_id - Customer ID
   * @param {string} params.asset_id - Asset ID
   * @param {string} params.name - Asset name
   * @param {string} params.type - Asset type
   * @param {number} params.capacity_kw - Asset capacity in kW
   * @param {string} params.location - Asset location
   * @param {string} [params.timezone='Africa/Johannesburg'] - Asset timezone
   * @param {Array} [params.components=[]] - Asset components
   * @param {number} [params.capacity_kwh] - Optional battery capacity in kWh
   * @param {string} [params.warranty_expiry_date] - Optional warranty expiry date (YYYY-MM-DD)
   * @param {number} [params.warranty_throughput_kwh] - Optional warranty throughput limit in kWh
   * @returns {Promise<Object>} Created asset
   */
  async addAsset(params) {
    validateRequired(params, ['customer_id', 'asset_id', 'name', 'type', 'capacity_kw', 'location']);

    return this.client.post(
      `${this.endpoint}/assets`,
      {
        action: 'add',
        ...params
      },
      { signRequest: !this.config.isEdge() }
    );
  }

  /**
   * Get a specific asset
   * @param {Object} params - Parameters
   * @param {string} params.customer_id - Customer ID
   * @param {string} params.asset_id - Asset ID
   * @returns {Promise<Object|null>} Asset details or null if not found
   */
  async getAsset({ customer_id, asset_id }) {
    validateCustomerId(customer_id);
    validateAssetId(asset_id);

    try {
      return await this.client.post(
        `${this.endpoint}/assets`,
        {
          action: 'get',
          customer_id,
          asset_id
        },
        { signRequest: !this.config.isEdge() }
      );
    } catch (error) {
      if (error.statusCode === 404) {
        return null;
      }
      throw error;
    }
  }

  /**
   * Calculate remaining warranty life for a battery asset.
   *
   * @param {Object} params - Parameters
   * @param {string} [params.warranty_expiry_date] - Warranty expiry date in ISO format (YYYY-MM-DD)
   * @param {number} [params.warranty_throughput_kwh] - Total warranty throughput limit in kWh
   * @param {number} [params.current_throughput_kwh] - Current cumulative throughput in kWh
   * @returns {Object} Warranty life information with keys:
   * - days_remaining: Days until date-based warranty expiry (null if no date)
   * - throughput_remaining_pct: Percentage of throughput warranty remaining (null if no limit)
   * - warranty_status: 'in_warranty', 'expiring_soon', 'out_of_warranty', or 'unknown'
   * - limiting_factor: 'date' or 'throughput' indicating which constraint is tighter
   */
  static calculateRemainingWarrantyLife({
    warranty_expiry_date,
    warranty_throughput_kwh,
    current_throughput_kwh,
  }) {
    // Use UTC for consistent date math across timezones
    const now = new Date();
    const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

    let days_remaining = null;
    let throughput_remaining_pct = null;
    let warranty_status = 'unknown';
    let limiting_factor = null;
    let date_status = 'unknown';
    let throughput_status = 'unknown';

    // Check date-based warranty
    if (warranty_expiry_date) {
      // Parse YYYY-MM-DD as UTC
      const [year, month, day] = warranty_expiry_date.split('-').map(Number);
      const expiry = new Date(Date.UTC(year, month - 1, day));
      
      if (!isNaN(expiry.getTime())) {
        days_remaining = Math.round((expiry - today) / (1000 * 60 * 60 * 24));
        if (days_remaining < 0) {
          date_status = 'out_of_warranty';
        } else if (days_remaining < 90) {
          date_status = 'expiring_soon';
        } else {
          date_status = 'in_warranty';
        }
      }
    }

    // Check throughput-based warranty
    if (warranty_throughput_kwh && current_throughput_kwh !== undefined && current_throughput_kwh !== null) {
      if (warranty_throughput_kwh > 0) {
        const throughput_remaining = Math.max(0, warranty_throughput_kwh - current_throughput_kwh);
        throughput_remaining_pct = (throughput_remaining / warranty_throughput_kwh) * 100;
        if (current_throughput_kwh >= warranty_throughput_kwh) {
          throughput_status = 'out_of_warranty';
        } else if (current_throughput_kwh >= warranty_throughput_kwh * 0.8) {
          throughput_status = 'expiring_soon';
        } else {
          throughput_status = 'in_warranty';
        }
      }
    }

    // Determine overall warranty status (worst of the two)
    if (date_status === 'out_of_warranty' || throughput_status === 'out_of_warranty') {
      warranty_status = 'out_of_warranty';
    } else if (date_status === 'expiring_soon' || throughput_status === 'expiring_soon') {
      warranty_status = 'expiring_soon';
    } else if (date_status === 'in_warranty' || throughput_status === 'in_warranty') {
      warranty_status = 'in_warranty';
    }

    // Determine limiting factor
    if (days_remaining !== null && throughput_remaining_pct !== null) {
      if (throughput_remaining_pct < 20) {
        limiting_factor = 'throughput';
      } else if (days_remaining < 90) {
        limiting_factor = 'date';
      } else {
        limiting_factor = 'date';
      }
    } else if (days_remaining !== null) {
      limiting_factor = 'date';
    } else if (throughput_remaining_pct !== null) {
      limiting_factor = 'throughput';
    }

    return {
      days_remaining,
      throughput_remaining_pct: throughput_remaining_pct !== null ? Math.round(throughput_remaining_pct * 10) / 10 : null,
      warranty_status,
      limiting_factor,
    };
  }

  /**
   * Run fault detection on an asset (Observe phase)
   * @param {Object} params - Detection parameters
   * @param {string} params.customer_id - Customer ID
   * @param {string} params.asset_id - Asset ID
   * @param {number} [params.lookback_hours=6] - Hours of data to analyze
   * @returns {Promise<Object>} Detection results
   */
  async runDetection({ customer_id, asset_id, lookback_hours = 6 }) {
    validateCustomerId(customer_id);
    validateAssetId(asset_id);

    return this.client.post(
      `${this.endpoint}/detect`,
      {
        action: 'run',
        customer_id,
        asset_id,
        lookback_hours
      },
      { signRequest: !this.config.isEdge() }
    );
  }

  /**
   * List detections for a customer
   * @param {Object} params - Parameters
   * @param {string} params.customer_id - Customer ID
   * @returns {Promise<Object>} List of detections
   */
  async listDetections({ customer_id }) {
    validateCustomerId(customer_id);

    return this.client.post(
      `${this.endpoint}/detect`,
      {
        action: 'list',
        customer_id
      },
      { signRequest: !this.config.isEdge() }
    );
  }

  /**
   * Run pv-insight O&M synthesis on a JEPA detection (Observe phase).
   * Delegates to pvInsightService for RAG + Nehanda synthesis.
   * @param {Object} params - Parameters
   * @param {Object} params.detection - Detection object (e.g. from runDetection) with
   *   asset_id, severity_label, severity_score, fault_type, summary, metrics,
   *   and energy_at_risk_kw fields.
   * @param {string} [params.user_query='Analyze JEPA Anomaly & Recommend BOM'] -
   *   Natural-language prompt for the synthesis model.
   * @returns {Promise<Object>} Result with detection (echo) and llm_analysis
   *   ({ status, recommendation, cited_sources })
   */
  async runPvInsightSynthesis({ detection, user_query = 'Analyze JEPA Anomaly & Recommend BOM' }) {
    validateRequired({ detection }, ['detection']);
    return this.client.post(
      `${this.endpoint}/detect`,
      { action: 'pv-insight', detection, user_query },
      { signRequest: !this.config.isEdge() }
    );
  }

  /**
   * Poll a Terminal pv-insight synthesis job status by job_id.
   * @param {Object} params - Parameters
   * @param {string} params.job_id - Job ID
   * @returns {Promise<Object>} running, completed (with detection/llm_analysis) or failed (with error) job outcome
   */
  async getPvInsightStatus({ job_id }) {
    validateRequired({ job_id }, ['job_id']);
    return this.client.post(
      `${this.endpoint}/detect`,
      { action: 'pv-insight-status', job_id },
      { signRequest: !this.config.isEdge() }
    );
  }

  /**
   * Get Model Observatory data (promoted production model and challenger metrics).
   * @param {Object} params - Parameters
   * @param {string} params.customer_id - Customer ID
   * @param {string} [params.site=null] - Optional site name
   * @returns {Promise<Object>} Model Observatory status and challenger models
   */
  async getModelObservatory({ customer_id, site = null }) {
    validateRequired({ customer_id }, ['customer_id']);
    const payload = { customer_id };
    if (site) payload.site = site;
    return this.client.post(
      `${this.endpoint}/model-observatory`,
      payload,
      { signRequest: !this.config.isEdge() }
    );
  }

  /**
   * Run diagnostics on a detected fault (Orient phase)
   * @param {Object} params - Diagnostic parameters
   * @param {string} params.customer_id - Customer ID
   * @param {string} params.asset_id - Asset ID
   * @param {string} params.detection_id - Detection ID
   * @param {number} [params.lookback_hours=6] - Hours of data to analyze
   * @returns {Promise<Object>} Diagnostic results
   */
  async runDiagnostics({ customer_id, asset_id, detection_id, lookback_hours = 6 }) {
    validateRequired({ customer_id, asset_id, detection_id }, ['customer_id', 'asset_id', 'detection_id']);

    return this.client.post(
      `${this.endpoint}/diagnose`,
      {
        action: 'run',
        customer_id,
        asset_id,
        detection_id,
        lookback_hours
      },
      { signRequest: !this.config.isEdge() }
    );
  }

  /**
   * List diagnostics for a customer
   * @param {Object} params - Parameters
   * @param {string} params.customer_id - Customer ID
   * @returns {Promise<Object>} List of diagnostics
   */
  async listDiagnostics({ customer_id }) {
    validateCustomerId(customer_id);

    return this.client.post(
      `${this.endpoint}/diagnose`,
      {
        action: 'list',
        customer_id
      },
      { signRequest: !this.config.isEdge() }
    );
  }

  /**
   * Create a maintenance schedule (Decide phase)
   * @param {Object} params - Schedule parameters
   * @param {string} params.customer_id - Customer ID
   * @param {Object} scheduleData - Schedule data
   * @returns {Promise<Object>} Created schedule
   */
  async createSchedule({ customer_id, ...scheduleData }) {
    validateCustomerId(customer_id);

    return this.client.post(
      `${this.endpoint}/schedule`,
      {
        action: 'create',
        customer_id,
        ...scheduleData
      },
      { signRequest: !this.config.isEdge() }
    );
  }

  /**
   * List maintenance schedules for a customer
   * @param {Object} params - Parameters
   * @param {string} params.customer_id - Customer ID
   * @returns {Promise<Object>} List of schedules
   */
  async listSchedules({ customer_id }) {
    validateCustomerId(customer_id);

    return this.client.post(
      `${this.endpoint}/schedule`,
      {
        action: 'list',
        customer_id
      },
      { signRequest: !this.config.isEdge() }
    );
  }

  /**
   * Approve a maintenance plan
   * @param {Object} params - Parameters
   * @param {string} params.customer_id - Customer ID
   * @param {string} params.plan_id - Plan ID
   * @returns {Promise<Object>} Approval confirmation
   */
  async approvePlan({ customer_id, plan_id }) {
    validateCustomerId(customer_id);
    if (!plan_id) { throw new Error('plan_id is required'); }

    return this.client.post(
      `${this.endpoint}/schedule`,
      {
        action: 'approve',
        customer_id,
        plan_id
      },
      { signRequest: !this.config.isEdge() }
    );
  }

  /**
   * Reject a maintenance plan
   * @param {Object} params - Parameters
   * @param {string} params.customer_id - Customer ID
   * @param {string} params.plan_id - Plan ID
   * @returns {Promise<Object>} Rejection confirmation
   */
  async rejectPlan({ customer_id, plan_id }) {
    validateCustomerId(customer_id);
    if (!plan_id) { throw new Error('plan_id is required'); }

    return this.client.post(
      `${this.endpoint}/schedule`,
      {
        action: 'reject',
        customer_id,
        plan_id
      },
      { signRequest: !this.config.isEdge() }
    );
  }

  /**
   * Build a Bill of Materials (Act phase)
   * @param {Object} params - BOM parameters
   * @param {string} params.customer_id - Customer ID
   * @param {string} params.asset_id - Asset ID
   * @param {string} [params.schedule_id] - Schedule ID
   * @returns {Promise<Object>} BOM details
   */
  async buildBOM({ customer_id, asset_id, schedule_id }) {
    validateCustomerId(customer_id);
    validateAssetId(asset_id);

    return this.client.post(
      `${this.endpoint}/bom`,
      {
        action: 'build',
        customer_id,
        asset_id,
        schedule_id
      },
      { signRequest: !this.config.isEdge() }
    );
  }

  /**
   * List BOMs for a customer
   * @param {Object} params - Parameters
   * @param {string} params.customer_id - Customer ID
   * @returns {Promise<Object>} List of BOMs
   */
  async listBOMs({ customer_id }) {
    validateCustomerId(customer_id);

    return this.client.post(
      `${this.endpoint}/bom`,
      {
        action: 'list',
        customer_id
      },
      { signRequest: !this.config.isEdge() }
    );
  }

  /**
   * Add an item to the customer's working BOM
   * @param {Object} params - Parameters
   * @param {string} params.customer_id - Customer ID
   * @param {string} params.sku - Part SKU
   * @param {number} [params.qty=1] - Quantity
   * @returns {Promise<Object>} Updated BOM parts
   */
  async addBOMItem({ customer_id, sku, qty = 1, ...extra }) {
    validateCustomerId(customer_id);
    if (!sku) { throw new Error('sku is required'); }

    return this.client.post(
      `${this.endpoint}/bom`,
      {
        action: 'add',
        customer_id,
        sku,
        qty,
        ...extra
      },
      { signRequest: !this.config.isEdge() }
    );
  }

  /**
   * Remove an item from the customer's working BOM
   * @param {Object} params - Parameters
   * @param {string} params.customer_id - Customer ID
   * @param {string} params.sku - Part SKU
   * @returns {Promise<Object>} Updated BOM parts
   */
  async removeBOMItem({ customer_id, sku }) {
    validateCustomerId(customer_id);
    if (!sku) { throw new Error('sku is required'); }

    return this.client.post(
      `${this.endpoint}/bom`,
      {
        action: 'remove',
        customer_id,
        sku
      },
      { signRequest: !this.config.isEdge() }
    );
  }

  /**
   * Create a work order (Act phase)
   * @param {Object} params - Order parameters
   * @param {string} params.customer_id - Customer ID
   * @param {string} params.asset_id - Asset ID
   * @param {string} [params.bom_id] - BOM ID
   * @returns {Promise<Object>} Created order
   */
  async createOrder({ customer_id, asset_id, bom_id }) {
    validateCustomerId(customer_id);
    validateAssetId(asset_id);

    return this.client.post(
      `${this.endpoint}/order`,
      {
        action: 'create',
        customer_id,
        asset_id,
        bom_id
      },
      { signRequest: !this.config.isEdge() }
    );
  }

  /**
   * List orders for a customer
   * @param {Object} params - Parameters
   * @param {string} params.customer_id - Customer ID
   * @returns {Promise<Object>} List of orders
   */
  async listOrders({ customer_id }) {
    validateCustomerId(customer_id);

    return this.client.post(
      `${this.endpoint}/order`,
      {
        action: 'list',
        customer_id
      },
      { signRequest: !this.config.isEdge() }
    );
  }

  /**
   * Subscribe to job tracking
   * @param {Object} params - Tracking parameters
   * @param {string} params.customer_id - Customer ID
   * @param {string} params.job_id - Job ID
   * @returns {Promise<Object>} Tracking subscription
   */
  async subscribeTracking({ customer_id, job_id }) {
    validateRequired({ customer_id, job_id }, ['customer_id', 'job_id']);

    return this.client.post(
      `${this.endpoint}/track`,
      {
        action: 'subscribe',
        customer_id,
        job_id
      },
      { signRequest: !this.config.isEdge() }
    );
  }

  /**
   * List tracking subscriptions for a customer
   * @param {Object} params - Parameters
   * @param {string} params.customer_id - Customer ID
   * @returns {Promise<Object>} List of tracking subscriptions
   */
  async listTracking({ customer_id }) {
    validateCustomerId(customer_id);

    return this.client.post(
      `${this.endpoint}/track`,
      {
        action: 'list',
        customer_id
      },
      { signRequest: !this.config.isEdge() }
    );
  }

  /**
   * List activities across all OODA phases
   * @param {Object} params - Parameters
   * @param {string} params.customer_id - Customer ID
   * @returns {Promise<Object>} List of activities
   */
  async listActivities({ customer_id }) {
    validateCustomerId(customer_id);

    return this.client.post(
      `${this.endpoint}/activities`,
      {
        action: 'list',
        customer_id
      },
      { signRequest: !this.config.isEdge() }
    );
  }

  /**
   * List issues for a customer
   * @param {Object} params - Parameters
   * @param {string} params.customer_id - Customer ID
   * @returns {Promise<Object>} List of issues
   */
  async listIssues({ customer_id }) {
    validateCustomerId(customer_id);

    return this.client.post(
      `${this.endpoint}/issues`,
      {
        action: 'list',
        customer_id
      },
      { signRequest: !this.config.isEdge() }
    );
  }

  /**
   * Create a new issue
   * @param {Object} params - Issue parameters
   * @param {string} params.customer_id - Customer ID
   * @param {Object} issueData - Issue data
   * @returns {Promise<Object>} Created issue
   */
  async createIssue({ customer_id, ...issueData }) {
    validateCustomerId(customer_id);

    return this.client.post(
      `${this.endpoint}/issues`,
      {
        action: 'create',
        customer_id,
        ...issueData
      },
      { signRequest: !this.config.isEdge() }
    );
  }

  /**
   * Get high-level site summary with KPIs and asset intelligence data.
   * Includes fleet PR, availability, and intelligence sections (battery, soiling, prognostics) if available.
   * @param {Object} params - Parameters
   * @param {string} params.site_id - Site or customer identifier
   * @returns {Promise<Object>} Site summary data
   */
  async getSiteSummary({ site_id }) {
    if (!site_id) {throw new Error('site_id is required');}

    return this.client.post(
      `${this.endpoint}/telemetry`,
      {
        action: 'site-summary',
        site_id
      },
      { signRequest: !this.config.isEdge() }
    );
  }

  /**
   * Get Energy Asset Recovery (EAR) report and root-cause split for a site
   * @param {Object} params - Parameters
   * @param {string} params.customer_id - Customer ID
   * @param {string} params.site_id - Site ID
   * @returns {Promise<Object>} EAR report data
   */
  async getEarReport({ customer_id, site_id }) {
    validateCustomerId(customer_id);
    if (!site_id) { throw new Error('site_id is required'); }

    return this.client.post(
      `${this.endpoint}/telemetry`,
      {
        action: 'ear-report',
        customer_id,
        site_id
      },
      { signRequest: !this.config.isEdge() }
    );
  }

  /**
   * Get nowcast UI data for monitoring dashboard
   * @param {Object} params - Parameters
   * @param {string} params.customer_id - Customer ID
   * @param {string} [params.time_range='1h'] - Time range (1h, 6h, 24h, 7d, latest)
   * @param {Array<string>} [params.asset_filter=[]] - Filter by specific assets
   * @returns {Promise<Object>} Nowcast data
   */
  async getNowcastData({ customer_id, time_range = '1h', asset_filter = [] }) {
    validateCustomerId(customer_id);

    return this.client.post(
      `${this.endpoint}/nowcastUI`,
      {
        action: 'list',
        customer_id,
        time_range,
        asset_filter
      },
      { signRequest: !this.config.isEdge() }
    );
  }

  /**
   * Get forecast results
   * @param {Object} params - Parameters
   * @param {string} params.customer_id - Customer ID
   * @returns {Promise<Object>} Forecast results
   */
  async getForecastResults({ customer_id }) {
    validateCustomerId(customer_id);

    return this.client.post(
      `${this.endpoint}/forecast`,
      { customer_id },
      { signRequest: !this.config.isEdge() }
    );
  }

  /**
   * Get interpolation results
   * @param {Object} params - Parameters
   * @param {string} params.customer_id - Customer ID
   * @returns {Promise<Object>} Interpolation results
   */
  async getInterpolationResults({ customer_id }) {
    validateCustomerId(customer_id);

    return this.client.post(
      `${this.endpoint}/interpolation`,
      { customer_id },
      { signRequest: !this.config.isEdge() }
    );
  }

  /**
   * Get ML model registry
   * @returns {Promise<Object>} Model registry
   */
  async getMLModels() {
    return this.client.post(
      `${this.endpoint}/ml-models`,
      {},
      { signRequest: !this.config.isEdge() }
    );
  }

  /**
   * Get ML-enhanced OODA data
   * @param {Object} params - Parameters
   * @param {string} params.customer_id - Customer ID
   * @returns {Promise<Object>} ML-enhanced activities
   */
  async getMLOODA({ customer_id }) {
    validateCustomerId(customer_id);

    return this.client.post(
      `${this.endpoint}/ooda`,
      { customer_id },
      { signRequest: !this.config.isEdge() }
    );
  }

  /**
   * Create a maintenance plan
   * @param {Object} params - Plan parameters
   * @param {string} params.customer_id - Customer ID
   * @param {Object} params.planData - Plan fields (title, status, priority, etc.)
   */
  async createPlan({ customer_id, ...planFields }) {
    validateCustomerId(customer_id);

    return this.client.post(
      `${this.endpoint}/plan`,
      { action: 'create', customer_id, ...planFields },
      { signRequest: !this.config.isEdge() }
    );
  }

  /**
   * List maintenance plans for a customer
   * @param {Object} params - Parameters
   * @param {string} params.customer_id - Customer ID
   */
  async listPlans({ customer_id }) {
    validateCustomerId(customer_id);

    return this.client.post(
      `${this.endpoint}/plan`,
      { action: 'list', customer_id },
      { signRequest: !this.config.isEdge() }
    );
  }

  /**
   * Get a maintenance plan by ID
   * @param {Object} params - Parameters
   * @param {string} params.customer_id - Customer ID
   * @param {string} params.plan_id - Plan ID
   */
  async getPlan({ customer_id, plan_id }) {
    validateCustomerId(customer_id);

    return this.client.post(
      `${this.endpoint}/plan`,
      { action: 'get', customer_id, plan_id },
      { signRequest: !this.config.isEdge() }
    );
  }

  /**
   * Update a maintenance plan
   * @param {Object} params - Parameters
   * @param {string} params.customer_id - Customer ID
   * @param {string} params.plan_id - Plan ID
   * @param {Object} params.updates - Plan fields to update
   */
  async updatePlan({ customer_id, plan_id, ...updates }) {
    validateCustomerId(customer_id);

    return this.client.post(
      `${this.endpoint}/plan`,
      { action: 'update', customer_id, plan_id, ...updates },
      { signRequest: !this.config.isEdge() }
    );
  }

  /**
   * Add a task to a maintenance plan
   * @param {Object} params - Parameters
   * @param {string} params.customer_id - Customer ID
   * @param {string} params.plan_id - Plan ID
   * @param {Object} params.taskFields - Task fields
   */
  async addTaskToPlan({ customer_id, plan_id, ...taskFields }) {
    validateCustomerId(customer_id);

    return this.client.post(
      `${this.endpoint}/plan`,
      { action: 'add_task', customer_id, plan_id, ...taskFields },
      { signRequest: !this.config.isEdge() }
    );
  }

  /**
   * Remove a task from a maintenance plan
   * @param {Object} params - Parameters
   * @param {string} params.customer_id - Customer ID
   * @param {string} params.plan_id - Plan ID
   * @param {string} params.task_id - Task ID
   */
  async removeTaskFromPlan({ customer_id, plan_id, task_id }) {
    validateCustomerId(customer_id);

    return this.client.post(
      `${this.endpoint}/plan`,
      { action: 'remove_task', customer_id, plan_id, task_id },
      { signRequest: !this.config.isEdge() }
    );
  }

  /**
   * List the device registry for a site
   * @param {Object} params - Parameters
   * @param {string} params.site_id - Site ID
   */
  async listDeviceRegistry({ site_id }) {
    if (!site_id) { throw new Error('site_id is required'); }

    return this.client.post(
      `${this.endpoint}/device-registry`,
      { action: 'list', site_id },
      { signRequest: !this.config.isEdge() }
    );
  }

  /**
   * Register a device in the site registry
   * @param {Object} params - Parameters
   * @param {string} params.site_id - Site ID
   * @param {Object} params.device - Device object
   */
  async registerDevice({ site_id, device }) {
    if (!site_id || !device) { throw new Error('site_id and device are required'); }

    return this.client.post(
      `${this.endpoint}/device-registry`,
      { action: 'register', site_id, device },
      { signRequest: !this.config.isEdge() }
    );
  }

  /**
   * Remove a device from the site registry
   * @param {Object} params - Parameters
   * @param {string} params.site_id - Site ID
   * @param {string} params.device_id - Device ID
   */
  async removeDevice({ site_id, device_id }) {
    if (!site_id || !device_id) { throw new Error('site_id and device_id are required'); }

    return this.client.post(
      `${this.endpoint}/device-registry`,
      { action: 'remove', site_id, device_id },
      { signRequest: !this.config.isEdge() }
    );
  }

  /**
   * Start an on-demand site-level forecast (async; poll status)
   * @param {Object} params - Parameters
   * @param {string} params.site_id - Site ID
   */
  async runForecastOnDemand({ site_id }) {
    if (!site_id) { throw new Error('site_id is required'); }

    return this.client.post(
      `${this.endpoint}/forecast-run`,
      { site_id },
      { signRequest: !this.config.isEdge() }
    );
  }

  /**
   * Get the latest forecast for a site (for polling)
   * @param {Object} params - Parameters
   * @param {string} params.site_id - Site ID
   */
  async getForecastStatus({ site_id }) {
    if (!site_id) { throw new Error('site_id is required'); }

    return this.client.post(
      `${this.endpoint}/forecast-status`,
      { site_id },
      { signRequest: !this.config.isEdge() }
    );
  }

  /**
   * Enable the forecast schedule for a customer
   * @param {Object} params - Parameters
   * @param {string} params.customer_id - Customer ID
   */
  async enableForecastSchedule({ customer_id }) {
    validateCustomerId(customer_id);

    return this.client.post(
      `${this.endpoint}/forecast-schedule`,
      { action: 'enable', customer_id },
      { signRequest: !this.config.isEdge() }
    );
  }

  /**
   * Disable the forecast schedule for a customer
   * @param {Object} params - Parameters
   * @param {string} params.customer_id - Customer ID
   */
  async disableForecastSchedule({ customer_id }) {
    validateCustomerId(customer_id);

    return this.client.post(
      `${this.endpoint}/forecast-schedule`,
      { action: 'disable', customer_id },
      { signRequest: !this.config.isEdge() }
    );
  }

  /**
   * Get the forecast schedule status for a customer
   * @param {Object} params - Parameters
   * @param {string} params.customer_id - Customer ID
   */
  async getForecastScheduleStatus({ customer_id }) {
    validateCustomerId(customer_id);

    return this.client.post(
      `${this.endpoint}/forecast-schedule`,
      { action: 'status', customer_id },
      { signRequest: !this.config.isEdge() }
    );
  }

  /**
   * Update site commercial-arrangement and topology metadata
   * @param {Object} params - Site configuration parameters
   * @param {string} params.customer_id - Customer ID
   * @param {string} [params.commercial_arrangement] - Commercial arrangement type
   * @param {number} [params.export_limit_kw] - Export limit in kW
   * @param {number} [params.load_kw] - Site load in kW
   * @param {Object} [params.dispatch] - Dispatch configuration
   * @returns {Promise<Object>} Updated site configuration
   */
  async updateSiteConfig({ customer_id, commercial_arrangement, export_limit_kw, load_kw, dispatch }) {
    validateCustomerId(customer_id);

    const body = { action: 'update_site', customer_id };
    if (commercial_arrangement !== undefined && commercial_arrangement !== null) {
      body.commercial_arrangement = commercial_arrangement;
    }
    if (export_limit_kw !== undefined && export_limit_kw !== null) {
      body.export_limit_kw = export_limit_kw;
    }
    if (load_kw !== undefined && load_kw !== null) {
      body.load_kw = load_kw;
    }
    if (dispatch !== undefined && dispatch !== null) {
      body.dispatch = dispatch;
    }

    return this.client.post(
      `${this.endpoint}/site-config`,
      body,
      { signRequest: !this.config.isEdge() }
    );
  }
}

module.exports = TerminalClient;
