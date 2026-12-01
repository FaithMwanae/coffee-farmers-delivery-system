import express from 'express';
import pool from '../config/pool.js';

const router = express.Router();

// ============================================
// 1. STK PUSH CALLBACK (For Farm Inputs)
// Endpoint: https://kaliluni-backend.onrender.com/api/mpesa/callback
// ============================================
router.post('/callback', async (req, res) => {
  console.log('STK Callback Received:', JSON.stringify(req.body, null, 2));
  
  const { Body: { stkCallback } } = req.body;
  const { CheckoutRequestID, ResultCode, CallbackMetadata } = stkCallback;

  // Always respond to Safaricom immediately to prevent them from retrying
  res.json({ ResultCode: 0, ResultDesc: 'Success' });

  try {
    if (ResultCode === 0) {
      // Payment Successful
      const receipt = CallbackMetadata.Item.find(i => i.Name === 'MpesaReceiptNumber')?.Value;
      await pool.query(
        `UPDATE inputs 
         SET status = 'Approved', upfront_payment_status = 'Paid', mpesa_receipt = $1 
         WHERE mpesa_checkout_id = $2`,
        [receipt, CheckoutRequestID]
      );
      console.log(`✅ Input payment successful: ${receipt}`);
    } else {
      // Payment Failed or Cancelled
      await pool.query(
        `UPDATE inputs 
         SET upfront_payment_status = 'Failed' 
         WHERE mpesa_checkout_id = $1`,
        [CheckoutRequestID]
      );
      console.log(`❌ Input payment failed for CheckoutID: ${CheckoutRequestID}`);
    }
  } catch (error) {
    console.error('Error processing STK callback:', error);
  }
});

// ============================================
// 2. B2C RESULT CALLBACK (For Farmer Payouts)
// Endpoint: https://kaliluni-backend.onrender.com/api/mpesa/b2c/result
// ============================================
router.post('/b2c/result', async (req, res) => {
  console.log('B2C Result Received:', JSON.stringify(req.body, null, 2));

  const { Result } = req.body;
  const { ResultCode, OriginatorConversationID } = Result;

  res.json({ ResultCode: 0, ResultDesc: 'Success' });

  try {
    if (ResultCode === 0) {
      const receipt = Result.ResultParameters.ResultParameter.find(i => i.Key === 'TransactionReceipt')?.Value;
      await pool.query(
        `UPDATE transactions 
         SET status = 'Completed', reference = $1 
         WHERE reference = $2`,
        [receipt, OriginatorConversationID]
      );
      console.log(`✅ B2C payout successful: ${receipt}`);
    } else {
      await pool.query(
        `UPDATE transactions 
         SET status = 'Failed' 
         WHERE reference = $1`,
        [OriginatorConversationID]
      );
      console.log(`❌ B2C payout failed for ID: ${OriginatorConversationID}`);
    }
  } catch (error) {
    console.error('Error processing B2C result:', error);
  }
});

// ============================================
// 3. B2C TIMEOUT CALLBACK
// Endpoint: https://kaliluni-backend.onrender.com/api/mpesa/b2c/timeout
// ============================================
router.post('/b2c/timeout', async (req, res) => {
  console.log('B2C Timeout Received:', JSON.stringify(req.body, null, 2));
  res.json({ ResultCode: 0, ResultDesc: 'Success' });
  
  // You can optionally update the transaction status to 'Timeout' here
});

export default router;