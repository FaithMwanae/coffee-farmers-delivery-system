
import express from 'express';

import {
  getAllDeliveries,
  recordDelivery,
} from '../controllers/deliveryController.js';

import { authenticate } from '../middleware/auth.js';
import { allowRoles } from '../middleware/roleCheck.js';

const router = express.Router();

router.use(authenticate);
router.use(allowRoles('staff', 'admin', 'ceo'));

router.get('/', getAllDeliveries);
router.post('/', recordDelivery);

export default router;
