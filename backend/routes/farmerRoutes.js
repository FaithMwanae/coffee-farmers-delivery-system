
import express from 'express';

import {
  getDashboard,
  getMyDeliveries,
  getMyTransactions,
  getAnnouncements,
  getForms,
  getProfile,
  updateProfile,
  enableFarmerProfile,
  getAdvanceEligibility,
  requestAdvance,
  getMyAdvances,
  getPaymentDetails,
  updatePaymentDetails,
  requestInput,
  getMyInputs,
  getAvailableInputs,
  updateSmsConsent,
} from '../controllers/farmerController.js';

import { authenticate } from '../middleware/auth.js';
import { allowRoles } from '../middleware/roleCheck.js';

const router = express.Router();

// All routes require authentication
router.use(authenticate);

// Allow authenticated users to enable a farmer profile
router.post('/enable', enableFarmerProfile);

// Farmer-related routes
router.use(allowRoles('farmer', 'staff', 'admin'));

// Dashboard
router.get('/dashboard', getDashboard);

// Deliveries and transactions
router.get('/deliveries', getMyDeliveries);
router.get('/transactions', getMyTransactions);

// Announcements and forms
router.get('/announcements', getAnnouncements);
router.get('/forms', getForms);

// Farmer profile
router.get('/profile', getProfile);
router.put('/profile', updateProfile);

// SMS notification preferences
router.put('/sms-consent', updateSmsConsent);

// Payment details
router.get('/payment-details', getPaymentDetails);
router.put('/payment-details', updatePaymentDetails);

// Advances
router.get('/advances/eligibility', getAdvanceEligibility);
router.get('/advances', getMyAdvances);
router.post('/advances/request', requestAdvance);

// Farm inputs
router.get('/inputs', getMyInputs);
router.post('/inputs/request', requestInput);
router.get('/inputs/inventory', getAvailableInputs);

export default router;
