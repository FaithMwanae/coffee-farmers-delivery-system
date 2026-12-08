import client from './client';

export const staffApi = {
  // ============================================
  // DASHBOARD
  // ============================================
  getDashboardStats: async () => {
    const { data } = await client.get('/staff/dashboard');
    return data;
  },

  getRecentDeliveries: async () => {
    const { data } = await client.get('/staff/dashboard');
    return data.recentDeliveries || [];
  },

  // ============================================
  // DELIVERIES
  // Separate backend delivery routes
  // ============================================
  getAllDeliveries: async () => {
    const { data } = await client.get('/staff/deliveries');
    return data;
  },

  recordDelivery: async (payload) => {
    const { data } = await client.post('/staff/deliveries', payload);
    return data;
  },

  // ============================================
  // FARMERS
  // ============================================
  getAllFarmers: async () => {
    const { data } = await client.get('/staff/farmers');
    return data;
  },

  getFarmerAdvanceInfo: async (farmerId) => {
    const { data } = await client.get(
      `/staff/farmers/${farmerId}/advance-info`
    );
    return data;
  },

  registerFarmer: async (payload) => {
    const { data } = await client.post('/staff/farmers', payload);
    return data.farmer;
  },

  // ============================================
  // FARM INPUTS
  // ============================================
  getAllInputs: async () => {
    const { data } = await client.get('/staff/inputs');
    return data;
  },

  getPendingInputsCount: async () => {
    const { data } = await client.get('/staff/inputs/count');
    return data;
  },

  // ⭐ NEW: Fetch inputs filtered by date range (daily, weekly, monthly, yearly)
  getFilteredInputs: async (range = 'yearly') => {
    const { data } = await client.get('/staff/inputs/filtered', {
      params: { range },
    });
    return data;
  },

  recordInput: async (payload) => {
    const { data } = await client.post('/staff/inputs', payload);
    return data;
  },

  updateInputStatus: async (id, status) => {
    const { data } = await client.put(
      `/staff/inputs/${id}/status`,
      { status }
    );
    return data;
  },

  issueInput: async (id, payload) => {
    const { data } = await client.post(
      `/staff/inputs/${id}/issue`,
      payload
    );
    return data;
  },

  getInputSettings: async () => {
    const { data } = await client.get('/staff/settings/input-rules');
    return data;
  },

  getFarmInputs: async () => {
    const { data } = await client.get('/admin/farm-inputs');
    return data;
  },

  // ============================================
  // TRANSACTIONS
  // ============================================
  getAllTransactions: async (params = {}) => {
    const { data } = await client.get('/staff/transactions', { params });
    return data;
  },

  recordTransaction: async (payload) => {
    const { data } = await client.post('/staff/transactions', payload);
    return data.transaction;
  },

  // ============================================
  // PAYMENTS
  // ============================================
  getPaymentSchedule: async () => {
    const { data } = await client.get('/staff/payments');
    return data;
  },

  getReleasedPayments: async (season) => {
    const { data } = await client.get('/staff/payments/released', {
      params: season ? { season } : {},
    });
    return data;
  },

  getPaymentsGrouped: async (groupBy = 'bank') => {
    const { data } = await client.get('/staff/payments/grouped', {
      params: { groupBy },
    });
    return data;
  },

  bulkReleasePayments: async (farmerIds, method) => {
    const { data } = await client.post('/payments/bulk', {
      farmerIds,
      method,
    });
    return data;
  },

  releasePayment: async (farmerId, payload) => {
    const { data } = await client.post(
      `/payments/release/${farmerId}`,
      payload
    );
    return data;
  },

  // ============================================
  // REPORTS AND CHARTS
  // ============================================
  getReportSummary: async () => {
    const { data } = await client.get('/staff/reports/summary');
    return data;
  },

  getChartData: async (range = 'weekly') => {
    const { data } = await client.get('/staff/charts', {
      params: { range },
    });
    return data;
  },

  getDeliveryReportByFarmer: async (range = 'all') => {
    const { data } = await client.get(
      '/staff/reports/delivery-by-farmer',
      { params: { range } }
    );
    return data;
  },

  // ============================================
  // ANNOUNCEMENTS
  // ============================================
  getAnnouncements: async () => {
    const { data } = await client.get('/announcements');
    return data;
  },

  createAnnouncement: async (formData) => {
    const { data } = await client.post('/announcements', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return data.announcement;
  },

  deleteAnnouncement: async (id) => {
    const { data } = await client.delete(`/announcements/${id}`);
    return data;
  },
};

export default staffApi;