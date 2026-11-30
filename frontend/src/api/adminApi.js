import client from './client';

export const adminApi = {
  // Dashboard
  getDashboardStats: async () => {
    const { data } = await client.get('/admin/dashboard');
    return data;
  },

  getRecentActivity: async () => {
    const { data } = await client.get('/admin/activity');
    return data;
  },

  getRoleDistribution: async () => {
    const { data } = await client.get('/admin/roles');
    return data;
  },

  // Charts
  getChartData: async () => {
    const { data } = await client.get('/admin/charts');
    return data;
  },

  // Analytics
  getAnalytics: async () => {
    const { data } = await client.get('/admin/analytics');
    return data;
  },

  // Users
  getAllUsers: async () => {
    const { data } = await client.get('/admin/users');
    return data;
  },

  createUser: async (payload) => {
    const { data } = await client.post('/admin/users', payload);
    return data.user;
  },

  updateUser: async (id, payload) => {
    const { data } = await client.put(`/admin/users/${id}`, payload);
    return data.user;
  },

  toggleUserStatus: async (id) => {
    const { data } = await client.patch(`/admin/users/${id}/toggle-status`);
    return data.user;
  },

  // Settings
  getSettings: async () => {
    const { data } = await client.get('/admin/settings');
    return data;
  },

  updateSettings: async (payload) => {
    const { data } = await client.put('/admin/settings', payload);
    return data.settings;
  },

  // Farm Inputs Inventory (NEW)
  getFarmInputs: async () => {
    const { data } = await client.get('/admin/farm-inputs');
    return data;
  },

  createFarmInput: async (payload) => {
    const { data } = await client.post('/admin/farm-inputs', payload);
    return data;
  },

  deleteFarmInput: async (id) => {
    const { data } = await client.delete(`/admin/farm-inputs/${id}`);
    return data;
  },

  // Audit Logs
  getAuditLogs: async () => {
    const { data } = await client.get('/admin/audit-logs');
    return data;
  },
};

export default adminApi;