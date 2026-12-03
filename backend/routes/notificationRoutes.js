import express from 'express';
import { testSMS } from '../controllers/notificationController.js';

const router = express.Router();

router.post('/test-sms', testSMS);

export default router;