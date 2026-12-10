import client from './client';

export const paymentApi = {
  // ============================================
  // PAYMENTS (STAFF / ADMIN)
  // ============================================
  getSchedule: async () => {
    const { data } = await client.get('/payments/schedule');
    return data;
  },

  getReleased: async (season) => {
    const { data } = await client.get('/payments/released', {
      params: season ? { season } : {},
    });
    return data;
  },

  release: async (farmerId, payload) => {
    const { data } = await client.post(
      `/payments/release/${farmerId}`,
      payload
    );
    return data;
  },

  bulkRelease: async (farmerIds, method) => {
    const { data } = await client.post('/payments/bulk', {
      farmerIds,
      method,
    });
    return data;
  },

  // ============================================
  // M-PESA STK PUSH - FARM INPUT PAYMENTS
  // ============================================
  collectMpesa: async (payload) => {
    const { data } = await client.post(
      '/payments/collect/stk',
      {
        farmerId: payload.farmerId,
        inputId: payload.inputId,
        accountRef: payload.accountRef,
        description: payload.description,
      }
    );

    return data;
  },

  // ⭐ NEW: Query the live status of an STK payment
  queryStkPayment: async (transactionId) => {
    const { data } = await client.post('/payments/query/stk', {
      transactionId,
    });
    return data;
  },

  // ============================================
  // ADMIN APPROVALS
  // ============================================
  getPendingApprovals: async () => {
    const { data } = await client.get('/payments/pending-approvals');
    return data;
  },

  approvePayment: async (id) => {
    const { data } = await client.post(`/payments/${id}/approve`);
    return data;
  },

  markFailed: async (id, reason) => {
    const { data } = await client.post(`/payments/${id}/mark-failed`, {
      reason,
    });
    return data;
  },
};

export default paymentApi;