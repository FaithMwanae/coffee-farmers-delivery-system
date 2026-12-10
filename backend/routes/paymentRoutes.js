
import express from 'express';

import { authenticate } from '../middleware/auth.js';
import { allowRoles } from '../middleware/roleCheck.js';

import {
  releasePayment,
  mpesaB2CCallback,
  mpesaTimeout,
  collectViaStk,
  mpesaStkCallback,
  stkQuery,
  getPaymentSchedule,
  getReleasedPayments,
  bulkReleasePayments,
  getPendingApprovals,
  approvePayment,
  markB2CPaymentFailed,
} from '../controllers/paymentController.js';

const router = express.Router();

// ============================================================
// PUBLIC ROUTES — SAFARICOM CALLBACKS
// Keep these BEFORE authentication middleware.
// Optional hardening via MPESA_CALLBACK_SECRET and MPESA_ALLOWED_IPS.
// ============================================================

export const verifyMpesaCallback = (req, res, next) => {
  const secret = process.env.MPESA_CALLBACK_SECRET;
  if (secret) {
    const providedToken =
      req.query?.token || req.headers['x-mpesa-callback-secret'];
    if (providedToken !== secret) {
      return res.status(403).json({
        ResultCode: 1,
        ResultDesc: 'Forbidden: invalid callback token.',
      });
    }
  }

  const allowedIpsRaw = process.env.MPESA_ALLOWED_IPS;
  if (allowedIpsRaw) {
    const allowedIps = allowedIpsRaw
      .split(',')
      .map((ip) => ip.trim())
      .filter(Boolean);
    const forwardedFor = req.headers['x-forwarded-for'];
    const clientIp = (
      Array.isArray(forwardedFor)
        ? forwardedFor[0]
        : String(forwardedFor || '').split(',')[0]
    ).trim() || req.ip;

    if (allowedIps.length > 0 && !allowedIps.includes(clientIp)) {
      return res.status(403).json({
        ResultCode: 1,
        ResultDesc: 'Forbidden: unauthorized callback source.',
      });
    }
  }

  return next();
};

router.post('/mpesa/b2c-callback', verifyMpesaCallback, mpesaB2CCallback);
router.post('/mpesa/timeout', verifyMpesaCallback, mpesaTimeout);
router.post('/mpesa/stk-callback', verifyMpesaCallback, mpesaStkCallback);

// Alternate callback route aliases so configured Daraja callback URLs
// never fall through to JWT authentication.
router.post('/stk-result', verifyMpesaCallback, mpesaStkCallback);
router.post('/stk-callback', verifyMpesaCallback, mpesaStkCallback);
router.post('/b2c-result', verifyMpesaCallback, mpesaB2CCallback);
router.post('/b2c-callback', verifyMpesaCallback, mpesaB2CCallback);
router.post('/timeout', verifyMpesaCallback, mpesaTimeout);
router.post('/b2c-timeout', verifyMpesaCallback, mpesaTimeout);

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
// INPUT PAYMENT COLLECTION — STK PUSH
// ============================================================

router.post('/collect/stk', collectViaStk);

// ============================================================
// STK QUERY — CHECK EXISTING PAYMENT STATUS
// ============================================================

router.post('/query/stk', stkQuery);

// ============================================================
// PAYMENT APPROVALS
// ============================================================

router.get('/pending-approvals', getPendingApprovals);

router.post('/:id/approve', approvePayment);
router.post('/:id/mark-failed', markB2CPaymentFailed);

export default router;
