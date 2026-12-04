
import express from 'express';

import {
  login,
  register,
  getCurrentUser,
  forgotPassword,
  verifyResetCode,
  resetPassword,
  handleResetLink,
  changePassword,
  getMaintenanceStatus,
  resendResetCode,
} from '../controllers/authController.js';

import { authenticate } from '../middleware/auth.js';

const router = express.Router();

// ============================================
// PUBLIC AUTHENTICATION ROUTES
// ============================================

// Login and registration
router.post('/login', login);
router.post('/register', register);

// Forgot password
router.post('/forgot-password', forgotPassword);
router.post('/verify-reset-code', verifyResetCode);
router.post('/reset-password', resetPassword);
router.post('/resend-reset-code', resendResetCode);

// Password reset link
router.get('/reset-link/:token', handleResetLink);

// System status
router.get('/maintenance-status', getMaintenanceStatus);

// ============================================
// AUTHENTICATED ROUTES
// ============================================

// Current logged-in user
router.get('/me', authenticate, getCurrentUser);

// Change password while logged in
router.post('/change-password', authenticate, changePassword);

export default router;
