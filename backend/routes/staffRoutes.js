import express from 'express';

import {
  getDashboard,
  getAllFarmers,
  registerFarmer,
  getAllTransactions,
  recordTransaction,
  getReportSummary,
  getChartData,
  getFarmerAdvanceInfo,
  getPaymentsGrouped,
  getInputSettings,
  getDeliveryReportByFarmer,
  getPaymentSchedule,
  getReleasedPayments,
  getAllInputs,
  getPendingInputsCount,
  updateInputStatus,
  issueInput,
  getFilteredInputs, // ⭐ NEW: Import for date-filtered inputs
} from '../controllers/staffController.js';

import { authenticate } from '../middleware/auth.js';
import { allowRoles } from '../middleware/roleCheck.js';
import { auditLogger } from '../middleware/auditLogger.js';
import { verifyMpesaCallback } from './paymentRoutes.js';
import {
  mpesaB2CCallback,
  mpesaTimeout,
  mpesaStkCallback,
} from '../controllers/paymentController.js';

const router = express.Router();

// ============================================
// PUBLIC SAFARICOM CALLBACK ALIASES
// Keep BEFORE authentication middleware for legacy /api/staff/mpesa/* URLs.
// ============================================
router.post('/mpesa/callback', verifyMpesaCallback, mpesaStkCallback);
router.post('/mpesa/b2c/callback', verifyMpesaCallback, mpesaB2CCallback);
router.post('/mpesa/b2c/timeout', verifyMpesaCallback, mpesaTimeout);

// ============================================
// AUTHENTICATION AND AUTHORIZATION
// ============================================
router.use(authenticate);
router.use(allowRoles('staff', 'admin', 'ceo'));

// ============================================
// DASHBOARD
// ============================================
router.get('/dashboard', getDashboard);

// ============================================
// FARMERS
// ============================================
router.get('/farmers', getAllFarmers);

router.get(
  '/farmers/:id/advance-info',
  getFarmerAdvanceInfo
);

router.post(
  '/farmers',
  auditLogger('REGISTER_FARMER', (req) => req.body.name),
  registerFarmer
);

// ============================================
// TRANSACTIONS
// ============================================
router.get('/transactions', getAllTransactions);

router.post(
  '/transactions',
  auditLogger(
    'RECORD_TRANSACTION',
    (req) => `${req.body.type} KES ${req.body.amount}`
  ),
  recordTransaction
);

// ============================================
// PAYMENTS
// ============================================
router.get('/payments/grouped', getPaymentsGrouped);
router.get('/payments', getPaymentSchedule);
router.get('/payments/released', getReleasedPayments);

// ============================================
// FARM INPUTS
// ============================================
router.get('/inputs', getAllInputs);
router.get('/inputs/count', getPendingInputsCount);

// ⭐ NEW: Fetch inputs filtered by date range (daily, weekly, monthly, yearly)
router.get('/inputs/filtered', getFilteredInputs);

router.put('/inputs/:id/status', updateInputStatus);
router.post('/inputs/:id/issue', issueInput);

// ============================================
// REPORTS AND ANALYTICS
// ============================================
router.get('/reports/summary', getReportSummary);
router.get('/reports/delivery-by-farmer', getDeliveryReportByFarmer);
router.get('/charts', getChartData);

// ============================================
// STAFF SETTINGS
// ============================================
router.get('/settings/input-rules', getInputSettings);

// Payment schedule, release and STK Push
// are handled by paymentRoutes.js.

export default router;