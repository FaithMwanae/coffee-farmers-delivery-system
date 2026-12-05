
import express from 'express';

import { authenticate } from '../middleware/auth.js';
import { allowRoles } from '../middleware/roleCheck.js';

import {
  releasePayment,
  mpesaB2CCallback,
  mpesaTimeout,
  collectViaStk,
  mpesaStkCallback,
  getPaymentSchedule,
  getReleasedPayments,
  bulkReleasePayments,
  getPendingApprovals,
  approvePayment,
} from '../controllers/paymentController.js';

const router = express.Router();

// ============================================================
// PUBLIC ROUTES — SAFARICOM CALLBACKS
// These must remain BEFORE authentication middleware.
// ============================================================



router.post('/mpesa/b2c-callback', mpesaB2CCallback);

router.post('/mpesa/timeout', mpesaTimeout);

router.post('/mpesa/stk-callback', mpesaStkCallback);

// ============================================================
// PROTECTED ROUTES — STAFF / ADMIN
// ============================================================

router.use(authenticate);

router.use(allowRoles('staff', 'admin'));

// ============================================================
// PAYMENT SCHEDULE AND HISTORY
// ============================================================

router.get('/schedule', getPaymentSchedule);

router.get('/released', getReleasedPayments);

// ============================================================
// FARMER PAYMENT RELEASE — B2C
// ============================================================

router.post('/release/:farmerId', releasePayment);

router.post('/bulk', bulkReleasePayments);

// ============================================================
// FARMER INPUT PAYMENT COLLECTION — STK PUSH
// ============================================================

router.post('/collect/stk', collectViaStk);

// ============================================================
// PAYMENT APPROVALS
// ============================================================

router.get('/pending-approvals', getPendingApprovals);

router.post('/:id/approve', approvePayment);

export default router;
