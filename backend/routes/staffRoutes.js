import express from 'express';
import {
  getDashboard, getAllDeliveries, recordDelivery,
  getAllFarmers, registerFarmer, getAllTransactions,
  recordTransaction, getReportSummary, getChartData,
  getFarmerAdvanceInfo, getPaymentsGrouped,
  getInputSettings,
  // ⭐ NEW IMPORTS — these were missing
  getDeliveryReportByFarmer,
  getPaymentSchedule,
  getReleasedPayments,
  getAllInputs,
  getPendingInputsCount,
  updateInputStatus,
  issueInput,
} from '../controllers/staffController.js';

import { authenticate } from '../middleware/auth.js';
import { allowRoles } from '../middleware/roleCheck.js';
import { auditLogger } from '../middleware/auditLogger.js';

const router = express.Router();

// ============================================
// AUTHENTICATED ROUTES
// ============================================
router.use(authenticate);
router.use(allowRoles('staff', 'admin', 'ceo'));

// Dashboard
router.get('/dashboard', getDashboard);

// Deliveries
router.get('/deliveries', getAllDeliveries);
router.post('/deliveries', auditLogger('RECORD_DELIVERY', (req) => `${req.body.weight} kg`), recordDelivery);

// Farmers
router.get('/farmers', getAllFarmers);
router.get('/farmers/:id/advance-info', getFarmerAdvanceInfo);
router.post('/farmers', auditLogger('REGISTER_FARMER', (req) => req.body.name), registerFarmer);

// Transactions
router.get('/transactions', getAllTransactions);
router.post('/transactions', auditLogger('RECORD_TRANSACTION', (req) => `${req.body.type} KES ${req.body.amount}`), recordTransaction);

// Payments — grouped, schedule, released
router.get('/payments/grouped', getPaymentsGrouped);
router.get('/payments', getPaymentSchedule);
router.get('/payments/released', getReleasedPayments);

// ============================================
// FARM INPUTS
// ============================================
router.get('/inputs', getAllInputs);
router.get('/inputs/count', getPendingInputsCount);   // ⭐ was 404ing → broke the badge, not reports
router.put('/inputs/:id/status', updateInputStatus);
router.post('/inputs/:id/issue', issueInput);

// ============================================
// REPORTS & ANALYTICS (Staff + CEO)
// ============================================
router.get('/reports/summary', getReportSummary);
router.get('/reports/delivery-by-farmer', getDeliveryReportByFarmer);  // ⭐ THIS was missing
router.get('/charts', getChartData);

// ============================================
// STAFF SETTINGS
// ============================================
router.get('/settings/input-rules', getInputSettings);

// Payment Schedule, Release, and STK Push logic are in paymentRoutes.js
// mounted at /api/payments in server.js

export default router;