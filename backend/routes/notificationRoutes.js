import express from 'express';
import { testSMS } from '../controllers/notificationController.js';
import { authenticate } from '../middleware/auth.js';
import { allowRoles } from '../middleware/roleCheck.js';

const router = express.Router();

router.post('/test-sms', authenticate, allowRoles('staff', 'admin', 'ceo'), testSMS);

export default router;