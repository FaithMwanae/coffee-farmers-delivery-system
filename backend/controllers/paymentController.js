import pool from '../config/pool.js';
import {
  initiateB2C,
  initiateStkPush,
  queryStkPush,
} from '../services/mpesaService.js';

// ============================================================
// SHARED HELPERS
// ============================================================

const getRatePerKg = async (db = pool) => {
  const result = await db.query(
    'SELECT rate_per_kg FROM settings LIMIT 1'
  );

  return Number(result.rows[0]?.rate_per_kg || 80);
};

const validAmount = (amount) =>
  Number.isFinite(Number(amount)) &&
  Number(amount) > 0 &&
  Number.isInteger(Number(amount));

const getFarmerPhone = (farmer) =>
  farmer.mpesa_number || farmer.phone || null;

const normalizeMethod = (method) =>
  String(method || '').trim().toLowerCase();

const isMpesaMethod = (method) =>
  normalizeMethod(method) === 'm-pesa';

const ALLOWED_PAYMENT_METHODS = [
  'm-pesa',
  'cash',
  'bank transfer',
];

const validPaymentMethod = (method) =>
  ALLOWED_PAYMENT_METHODS.includes(normalizeMethod(method));

const makePaymentReference = (prefix = 'PAY') =>
  `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;

const getFarmerNetPayable = async (db, farmerId, rate) => {
  const result = await db.query(
    `SELECT
       f.id,
       f.total_delivered,

       COALESCE(SUM(
         CASE
           WHEN t.type = 'Advance'
             AND t.status = 'Completed'
           THEN t.amount ELSE 0
         END
       ), 0) AS advances,

       COALESCE(SUM(
         CASE
           WHEN t.type = 'Deduction'
             AND t.status = 'Completed'
           THEN t.amount ELSE 0
         END
       ), 0) AS deductions,

       COALESCE(SUM(
         CASE
           WHEN t.type = 'Payment'
             AND t.status = 'Completed'
             AND t.input_id IS NULL
           THEN t.amount ELSE 0
         END
       ), 0) AS payments,

       COUNT(*) FILTER (
         WHERE t.type = 'Payment'
           AND t.input_id IS NULL
           AND t.status IN ('Pending', 'Processing', 'Approved')
       ) AS pending_payments

     FROM farmers f
     LEFT JOIN transactions t ON t.farmer_id = f.id
     WHERE f.id = $1
     GROUP BY f.id`,
    [farmerId]
  );

  if (result.rows.length === 0) {
    return null;
  }

  const row = result.rows[0];

  const gross = Number(row.total_delivered) * rate;
  const advances = Number(row.advances);
  const deductions = Number(row.deductions);
  const payments = Number(row.payments);

  return {
    gross,
    advances,
    deductions,
    payments,
    pendingPayments: Number(row.pending_payments),
    net: gross - advances - deductions - payments,
  };
};

// ============================================================
// PROCESS ONE COFFEE PAYOUT
// ============================================================

const processCoffeePayout = async ({
  farmerId,
  method,
  reference,
  releasedBy,
  description = 'Season Coffee Payout',
}) => {
  const paymentMethod = String(method || '').trim();

  if (!validPaymentMethod(paymentMethod)) {
    return {
      success: false,
      error: 'Invalid payment method. Use M-Pesa, Cash or Bank Transfer.',
    };
  }

  const mpesa = isMpesaMethod(paymentMethod);

  const client = await pool.connect();

  let transaction;
  let farmer;

  try {
    await client.query('BEGIN');

    // Lock farmer to prevent simultaneous payout requests.
    const farmerResult = await client.query(
      `SELECT id, name, phone, mpesa_number
       FROM farmers
       WHERE id = $1
       FOR UPDATE`,
      [farmerId]
    );

    if (farmerResult.rows.length === 0) {
      await client.query('ROLLBACK');

      return {
        success: false,
        error: 'Farmer not found.',
      };
    }

    farmer = farmerResult.rows[0];

    if (mpesa && !getFarmerPhone(farmer)) {
      await client.query('ROLLBACK');

      return {
        success: false,
        error: 'Farmer has no phone number on file.',
      };
    }

    const rate = await getRatePerKg(client);

    const payable = await getFarmerNetPayable(
      client,
      farmerId,
      rate
    );

    if (!payable || payable.net <= 0) {
      await client.query('ROLLBACK');

      return {
        success: false,
        error: 'No outstanding payment is available.',
      };
    }

    if (payable.pendingPayments > 0) {
      await client.query('ROLLBACK');

      return {
        success: false,
        error: 'This farmer already has a payment awaiting confirmation.',
      };
    }

    const amount = Math.round(payable.net);

    if (!validAmount(amount)) {
      await client.query('ROLLBACK');

      return {
        success: false,
        error: 'Invalid payment amount.',
      };
    }

    const internalReference =
      reference || makePaymentReference('PAY');

    // Reserve payment before contacting Safaricom.
    const txResult = await client.query(
      `INSERT INTO transactions
       (
         farmer_id,
         type,
         amount,
         description,
         status,
         reference,
         payment_method,
         released_by,
         released_at
       )
       VALUES ($1, 'Payment', $2, $3, 'Pending', $4, $5, $6, NOW())
       RETURNING *`,
      [
        farmerId,
        amount,
        `${description} (${paymentMethod})`,
        internalReference,
        paymentMethod,
        releasedBy || null,
      ]
    );

    transaction = txResult.rows[0];

    await client.query('COMMIT');

  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {}

    throw error;

  } finally {
    client.release();
  }

  // Manual payment methods.
  // Staff must only select these after actually completing
  // the corresponding cash or bank transfer.
  if (!mpesa) {
    const completed = await pool.query(
      `UPDATE transactions
       SET status = 'Completed',
           notes = $1
       WHERE id = $2
       RETURNING *`,
      [
        'Manually recorded as completed by authorized staff.',
        transaction.id,
      ]
    );

    return {
      success: true,
      transaction: completed.rows[0],
      farmerName: farmer.name,
      amount: Number(transaction.amount),
      status: 'Completed',
    };
  }

  // Initiate B2C outside the database transaction.
  try {
    const response = await initiateB2C({
      phone: getFarmerPhone(farmer),
      amount: Number(transaction.amount),
      remarks: `Coffee payment for ${farmer.name}`,
      occasion: 'KFCS Payout',
    });

    const originatorId = response?.OriginatorConversationID;
    const conversationId = response?.ConversationID;

    
    if (!originatorId) {
      
      await pool.query(
        `UPDATE transactions
         SET notes = $1
         WHERE id = $2`,
        [
          'B2C response did not contain an OriginatorConversationID. Manual reconciliation required.',
          transaction.id,
        ]
      );

      return {
        success: true,
        transactionId: transaction.id,
        farmerName: farmer.name,
        amount: Number(transaction.amount),
        status: 'Pending',
        message: 'B2C response requires manual reconciliation. Do not retry this payment yet.',
      };
    }

    const updated = await pool.query(
      `UPDATE transactions
       SET originator_conversation_id = $1,
           conversation_id = $2,
           reference = $1,
           notes = $3
       WHERE id = $4
       RETURNING *`,
      [
        originatorId,
        conversationId || null,
        'B2C request accepted. Awaiting Safaricom result callback.',
        transaction.id,
      ]
    );

    return {
      success: true,
      transaction: updated.rows[0],
      farmerName: farmer.name,
      amount: Number(transaction.amount),
      status: 'Pending',
      message: 'M-Pesa B2C initiated. Awaiting Safaricom confirmation.',
    };

  } catch (error) {
    console.error(
      'B2C initiation error:',
      error.response?.data || error.message
    );

    // An HTTP response indicates a rejected API request.
    if (error.response) {
      await pool.query(
        `UPDATE transactions
         SET status = 'Failed',
             notes = $1
         WHERE id = $2
           AND status = 'Pending'`,
        [
          JSON.stringify(error.response.data || error.message),
          transaction.id,
        ]
      );

      return {
        success: false,
        transactionId: transaction.id,
        error: 'Safaricom rejected the B2C request.',
        details: error.response.data || error.message,
      };
    }

    // Network errors and timeouts are ambiguous.
    // Retain Pending to prevent accidental duplicate payouts.
    await pool.query(
      `UPDATE transactions
       SET notes = $1
       WHERE id = $2
         AND status = 'Pending'`,
      [
        `B2C outcome uncertain: ${error.message}. Reconcile with Safaricom before retrying.`,
        transaction.id,
      ]
    );

    return {
      success: true,
      transactionId: transaction.id,
      farmerName: farmer.name,
      amount: Number(transaction.amount),
      status: 'Pending',
      message: 'B2C outcome is uncertain. Check the transaction before attempting another payout.',
    };
  }
};

// ============================================================
// GET /api/payments/schedule
// ============================================================

export const getPaymentSchedule = async (req, res) => {
  try {
    const rate = await getRatePerKg();
    const currentYear = new Date().getFullYear();

    const result = await pool.query(
      `SELECT
         f.id,
         f.member_no,
         f.name AS farmer_name,
         f.phone,
         f.mpesa_number,
         f.total_delivered,

         COALESCE(SUM(
           CASE
             WHEN t.type = 'Advance'
               AND t.status = 'Completed'
             THEN t.amount ELSE 0
           END
         ), 0) AS advances,

         COALESCE(SUM(
           CASE
             WHEN t.type = 'Deduction'
               AND t.status = 'Completed'
             THEN t.amount ELSE 0
           END
         ), 0) AS deductions,

         COALESCE(SUM(
           CASE
             WHEN t.type = 'Payment'
               AND t.status = 'Completed'
               AND t.input_id IS NULL
             THEN t.amount ELSE 0
           END
         ), 0) AS payments,

         COUNT(*) FILTER (
           WHERE t.type = 'Payment'
             AND t.input_id IS NULL
             AND t.status IN ('Pending', 'Processing', 'Approved')
         ) AS pending_payments

       FROM farmers f
       LEFT JOIN transactions t ON t.farmer_id = f.id
       GROUP BY f.id
       ORDER BY f.member_no`
    );

    const schedule = result.rows.map((row) => {
      const gross = Number(row.total_delivered) * rate;
      const advances = Number(row.advances);
      const deductions = Number(row.deductions);
      const payments = Number(row.payments);
      const pendingPayments = Number(row.pending_payments);

      const net = gross - advances - deductions - payments;

      return {
        id: row.id,
        farmerId: row.id,
        memberNo: row.member_no,
        farmerName: row.farmer_name,
        phone: row.phone,
        mpesaNumber: row.mpesa_number,
        totalWeight: Number(row.total_delivered),
        rate,
        gross,
        advances,
        deductions,
        payments,
        net: Math.max(0, net),
        pendingPayments,
        status:
          pendingPayments > 0
            ? 'Processing'
            : net > 0
              ? 'Pending'
              : 'Paid',
        season: currentYear,
      };
    });

    return res.json(schedule);

  } catch (error) {
    console.error('Payment schedule error:', error);

    return res.status(500).json({
      message: 'Server error loading payment schedule.',
    });
  }
};

// ============================================================
// GET /api/payments/released
// ============================================================

export const getReleasedPayments = async (req, res) => {
  try {
    const year =
      Number(req.query.season) || new Date().getFullYear();

    const result = await pool.query(
      `SELECT
         t.id,
         t.farmer_id,
         t.amount,
         t.date,
         t.payment_method,
         t.reference,
         t.status,
         t.mpesa_receipt,
         t.description,
         f.member_no,
         f.name AS farmer_name,
         f.phone,
         u.name AS released_by_name

       FROM transactions t
       JOIN farmers f ON f.id = t.farmer_id
       LEFT JOIN users u ON u.id = t.released_by

       WHERE t.type = 'Payment'
         AND t.input_id IS NULL
         AND EXTRACT(YEAR FROM t.date) = $1

       ORDER BY COALESCE(t.released_at, t.date) DESC, t.id DESC`,
      [year]
    );

    return res.json(
      result.rows.map((row) => ({
        id: row.id,
        farmerId: row.farmer_id,
        farmerName: row.farmer_name,
        memberNo: row.member_no,
        phone: row.phone,
        amount: Number(row.amount),
        date: row.date,
        method: row.payment_method,
        reference: row.reference,
        status: row.status,
        receipt: row.mpesa_receipt,
        description: row.description,
        releasedBy: row.released_by_name,
        season: year,
      }))
    );

  } catch (error) {
    console.error('Released payments error:', error);

    return res.status(500).json({
      message: 'Server error loading released payments.',
    });
  }
};

// ============================================================
// POST /api/payments/release/:farmerId
// ============================================================

export const releasePayment = async (req, res) => {
  const { farmerId } = req.params;
  const { method, reference } = req.body;

  if (!method) {
    return res.status(400).json({
      message: 'Payment method is required.',
    });
  }

  if (!Number.isInteger(Number(farmerId)) || Number(farmerId) <= 0) {
    return res.status(400).json({
      message: 'Invalid farmer ID.',
    });
  }

  try {
    const result = await processCoffeePayout({
      farmerId: Number(farmerId),
      method,
      reference,
      releasedBy: req.user?.id,
    });

    if (!result.success) {
      return res.status(400).json({
        success: false,
        message: result.error,
        details: result.details,
      });
    }

    return res.status(200).json({
      success: true,
      message:
        result.message ||
        (result.status === 'Pending'
          ? 'Payment is awaiting confirmation.'
          : 'Payment recorded successfully.'),
      ...result,
    });

  } catch (error) {
    console.error(
      'Release payment error:',
      error.response?.data || error
    );

    return res.status(500).json({
      success: false,
      message: 'Unable to release payment.',
      details: error.response?.data || error.message,
    });
  }
};

// ============================================================
// POST /api/payments/bulk
// ============================================================

export const bulkReleasePayments = async (req, res) => {
  const { farmerIds, method } = req.body;

  if (!Array.isArray(farmerIds) || farmerIds.length === 0) {
    return res.status(400).json({
      message: 'No farmers selected.',
    });
  }

  if (!method || !validPaymentMethod(method)) {
    return res.status(400).json({
      message: 'A valid payment method is required.',
    });
  }

  const uniqueIds = [
    ...new Set(
      farmerIds.map(Number).filter(
        (id) => Number.isInteger(id) && id > 0
      )
    ),
  ];

  if (uniqueIds.length === 0) {
    return res.status(400).json({
      message: 'No valid farmer IDs were supplied.',
    });
  }

  const results = {
    success: [],
    failed: [],
  };

  for (const farmerId of uniqueIds) {
    try {
      const result = await processCoffeePayout({
        farmerId,
        method,
        releasedBy: req.user?.id,
        description: 'Bulk Season Coffee Payout',
      });

      if (result.success) {
        results.success.push({
          farmerId,
          farmerName: result.farmerName,
          amount: result.amount,
          transactionId:
            result.transaction?.id || result.transactionId,
          status: result.status,
          message: result.message,
        });
      } else {
        results.failed.push({
          farmerId,
          error: result.error,
        });
      }

    } catch (error) {
      console.error(
        `Bulk payment failed for farmer ${farmerId}:`,
        error.response?.data || error.message
      );

      results.failed.push({
        farmerId,
        error:
          error.response?.data?.errorMessage ||
          error.message ||
          'Payment failed.',
      });
    }
  }

  return res.json({
    success: results.failed.length === 0,
    message:
      `Processed ${results.success.length} payments. ` +
      `${results.failed.length} failed.`,
    results,
  });
};

// ============================================================
// POST /api/payments/collect/stk
// STK PUSH FOR FARM INPUT UPFRONT PAYMENTS
// ============================================================

export const collectViaStk = async (req, res) => {
  const { farmerId, inputId, accountRef, description } = req.body;

  if (
    !Number.isInteger(Number(farmerId)) ||
    Number(farmerId) <= 0 ||
    !Number.isInteger(Number(inputId)) ||
    Number(inputId) <= 0
  ) {
    return res.status(400).json({
      message: 'Valid farmer ID and input ID are required.',
    });
  }

  const client = await pool.connect();

  let reservationMade = false;
  let stkAccepted = false;

  try {
    await client.query('BEGIN');

    const inputRes = await client.query(
      `SELECT
         i.id,
         i.farmer_id,
         i.upfront_amount,
         i.upfront_payment_method,
         i.upfront_payment_status,
         i.mpesa_checkout_id,
         f.name AS farmer_name,
         f.phone,
         f.mpesa_number

       FROM inputs i
       JOIN farmers f ON f.id = i.farmer_id
       WHERE i.id = $1
         AND i.farmer_id = $2
       FOR UPDATE OF i`,
      [inputId, farmerId]
    );

    if (inputRes.rows.length === 0) {
      await client.query('ROLLBACK');

      return res.status(404).json({
        message: 'Input not found for this farmer.',
      });
    }

    const input = inputRes.rows[0];

    if (input.upfront_payment_method !== 'M-Pesa STK') {
      await client.query('ROLLBACK');

      return res.status(400).json({
        message: 'This input is not configured for M-Pesa STK payment.',
      });
    }

    if (input.upfront_payment_status !== 'Pending') {
      await client.query('ROLLBACK');

      return res.status(400).json({
        message: `Payment cannot be initiated. Current status: ${input.upfront_payment_status}.`,
      });
    }

    if (input.mpesa_checkout_id) {
      await client.query('ROLLBACK');

      return res.status(409).json({
        message: 'An STK request has already been sent for this input.',
        checkoutRequestId: input.mpesa_checkout_id,
      });
    }

    const amount = Math.round(Number(input.upfront_amount));

    if (!validAmount(amount)) {
      await client.query('ROLLBACK');

      return res.status(400).json({
        message: 'Invalid upfront payment amount.',
      });
    }

    const phone = getFarmerPhone(input);

    if (!phone) {
      await client.query('ROLLBACK');

      return res.status(400).json({
        message: 'Farmer has no phone number on file.',
      });
    }

    const transactionRes = await client.query(
      `SELECT id
       FROM transactions
       WHERE input_id = $1
         AND farmer_id = $2
         AND type = 'Payment'
         AND payment_method = 'M-Pesa STK'
         AND status = 'Pending'
       ORDER BY id DESC
       LIMIT 1
       FOR UPDATE`,
      [inputId, farmerId]
    );

    if (transactionRes.rows.length === 0) {
      await client.query('ROLLBACK');

      return res.status(404).json({
        message: 'Pending input payment transaction not found.',
      });
    }

    const transactionId = transactionRes.rows[0].id;

    // Reserve the input before sending the STK request.
    await client.query(
      `UPDATE inputs
       SET upfront_payment_status = 'Processing'
       WHERE id = $1`,
      [inputId]
    );

    await client.query('COMMIT');
    reservationMade = true;

    // Send the STK request.
    let stkResponse;

    try {
      stkResponse = await initiateStkPush({
        phone,
        amount,
        accountReference: accountRef || `INPUT-${inputId}`,
        description:
          description || `Input payment for ${input.farmer_name}`,
      });

      // Safaricom returned a successful HTTP response.
      stkAccepted = true;

    } catch (stkError) {
      // Only an explicit HTTP rejection allows resetting
      // the reservation. Network errors are ambiguous.
      if (stkError.response) {
        await pool.query(
          `UPDATE inputs
           SET upfront_payment_status = 'Pending'
           WHERE id = $1
             AND upfront_payment_status = 'Processing'
             AND mpesa_checkout_id IS NULL`,
          [inputId]
        );

        await pool.query(
          `UPDATE transactions
           SET notes = $1
           WHERE id = $2
             AND status = 'Pending'`,
          [
            `Safaricom rejected STK request: ${JSON.stringify(stkError.response.data || stkError.message)}`,
            transactionId,
          ]
        );
      } else {
        await pool.query(
          `UPDATE transactions
           SET notes = $1
           WHERE id = $2`,
          [
            `STK outcome uncertain: ${stkError.message}. Check Safaricom before retrying.`,
            transactionId,
          ]
        );
      }

      throw stkError;
    }

    const checkoutRequestId = stkResponse?.CheckoutRequestID;

    if (!checkoutRequestId) {
      // Safaricom responded but did not provide the ID.
      // Keep Processing to prevent duplicate requests.
      await pool.query(
        `UPDATE transactions
         SET notes = $1
         WHERE id = $2`,
        [
          'STK response received without CheckoutRequestID. Manual reconciliation required.',
          transactionId,
        ]
      );

      return res.status(202).json({
        success: true,
        status: 'Processing',
        message: 'STK response requires manual reconciliation. Do not retry yet.',
        transactionId,
      });
    }

    // Save the CheckoutRequestID.
    await client.query('BEGIN');

    await client.query(
      `UPDATE transactions
       SET checkout_request_id = $1,
           reference = $1,
           notes = $2
       WHERE id = $3
         AND input_id = $4`,
      [
        checkoutRequestId,
        'M-Pesa STK request sent. Awaiting Safaricom confirmation.',
        transactionId,
        inputId,
      ]
    );

    await client.query(
      `UPDATE inputs
       SET mpesa_checkout_id = $1,
           upfront_payment_status = 'Pending'
       WHERE id = $2`,
      [checkoutRequestId, inputId]
    );

    await client.query('COMMIT');

    return res.json({
      success: true,
      message: 'STK Push sent successfully. Ask the farmer to enter their M-Pesa PIN.',
      checkoutRequestId,
      transactionId,
      amount,
      farmerName: input.farmer_name,
    });

  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {}

    // Never reset after an accepted or ambiguous STK request.
    if (reservationMade && !stkAccepted && !error.response) {
      console.warn(
        `STK outcome uncertain for input ${inputId}. Keeping Processing status.`
      );
    }

    console.error(
      'STK Push Error:',
      error.response?.data || error.message
    );

    if (res.headersSent) {
      return;
    }

    return res.status(error.response ? 400 : 202).json({
      success: false,
      status: error.response ? 'Rejected' : 'Processing',
      message: error.response
        ? 'Safaricom rejected the STK request.'
        : 'STK request outcome is uncertain. Check the transaction before retrying.',
      details: error.response?.data || error.message,
    });

  } finally {
    client.release();
  }
};

// ============================================================
// B2C CALLBACK
// ============================================================

export const mpesaB2CCallback = async (req, res) => {
  const client = await pool.connect();

  let transactionStarted = false;

  try {
    const result = req.body?.Result;

    if (!result) {
      return res.status(400).json({
        message: 'Invalid B2C callback body.',
      });
    }

    const {
      OriginatorConversationID,
      ConversationID,
      ResultCode,
      ResultDesc,
      ResultParameters,
    } = result;

    if (!OriginatorConversationID) {
      return res.status(400).json({
        message: 'Missing OriginatorConversationID.',
      });
    }

    const parameters = ResultParameters?.ResultParameter || [];

    const receipt =
      parameters.find(
        (item) => item.Key === 'TransactionReceipt'
      )?.Value || null;

    await client.query('BEGIN');
    transactionStarted = true;

    const txRes = await client.query(
      `SELECT id, status
       FROM transactions
       WHERE type = 'Payment'
         AND input_id IS NULL
         AND (
           originator_conversation_id = $1
           OR reference = $1
         )
       ORDER BY id DESC
       LIMIT 1
       FOR UPDATE`,
      [OriginatorConversationID]
    );

    if (txRes.rows.length === 0) {
      // Cannot safely associate an unmatched callback.
      console.warn(
        '[B2C Callback] Transaction not found. Manual reconciliation required:',
        OriginatorConversationID,
        ConversationID
      );

      await client.query('COMMIT');
      transactionStarted = false;

      // Acknowledge receipt, but do not mark any payment successful.
      return res.json({
        ResultCode: 0,
        ResultDesc: 'Callback received. Transaction requires reconciliation.',
      });
    }

    const transaction = txRes.rows[0];

    if (!['Completed', 'Failed'].includes(transaction.status)) {
      const successful = Number(ResultCode) === 0;

      await client.query(
        `UPDATE transactions
         SET status = $1,
             originator_conversation_id = $2,
             conversation_id = $3,
             reference = $2,
             mpesa_receipt = $4,
             mpesa_result_code = $5,
             callback_processed_at = NOW(),
             notes = $6
         WHERE id = $7`,
        [
          successful ? 'Completed' : 'Failed',
          OriginatorConversationID,
          ConversationID || null,
          receipt,
          Number(ResultCode),
          ResultDesc || null,
          transaction.id,
        ]
      );
    }

    await client.query('COMMIT');
    transactionStarted = false;

    console.log(
      `[B2C Callback] ${OriginatorConversationID}: ${ResultDesc}`
    );

    return res.json({
      ResultCode: 0,
      ResultDesc: 'Accepted',
    });

  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query('ROLLBACK');
      } catch {}
    }

    console.error('B2C Callback Error:', error);

    return res.status(500).end();

  } finally {
    client.release();
  }
};

// ============================================================
// STK CALLBACK
// ============================================================

export const mpesaStkCallback = async (req, res) => {
  console.log('========== STK CALLBACK RECEIVED ==========');
  console.log('Received at:', new Date().toISOString());
  console.log('Body keys:', Object.keys(req.body || {}));
  console.log('Has STK callback:', Boolean(req.body?.Body?.stkCallback));

  let client;
  let transactionStarted = false;

  try {
    client = await pool.connect();

    const cb = req.body?.Body?.stkCallback;

    if (!cb) {
      console.warn('[STK Callback] Invalid callback payload.');
      return res.status(400).json({ message: 'Invalid STK callback.' });
    }

    console.log('[STK Callback] CheckoutRequestID:', cb.CheckoutRequestID);
    console.log('[STK Callback] ResultCode:', cb.ResultCode);

    const { CheckoutRequestID, ResultCode, ResultDesc, CallbackMetadata } = cb;
    const items = CallbackMetadata?.Item || [];
    const getValue = (name) => items.find((i) => i.Name === name)?.Value;

    const receipt = getValue('MpesaReceiptNumber');
    const successful = Number(ResultCode) === 0;

    await client.query('BEGIN');
    transactionStarted = true;

    // Find the transaction by CheckoutRequestID
    const txRes = await client.query(
      `SELECT id, input_id, status
       FROM transactions
       WHERE checkout_request_id = $1
         AND type = 'Payment'
         AND input_id IS NOT NULL
       LIMIT 1
       FOR UPDATE`,
      [CheckoutRequestID]
    );

    if (txRes.rows.length > 0) {
      const transaction = txRes.rows[0];

      await client.query(
        `UPDATE transactions
         SET status = $1,
             mpesa_receipt = $2,
             notes = $3,
             callback_processed_at = NOW()
         WHERE id = $4`,
        [
          successful ? 'Completed' : 'Failed',
          receipt || null,
          ResultDesc || null,
          transaction.id,
        ]
      );

      // Update the input record
      if (transaction.input_id) {
        await client.query(
          `UPDATE inputs
           SET upfront_payment_status = $1,
               upfront_payment_method = 'M-Pesa STK'
           WHERE id = $2`,
          [
            successful ? 'Paid' : 'Failed',
            transaction.input_id,
          ]
        );
      }

      console.log(
        `[STK Callback] ${CheckoutRequestID}: ${successful ? 'PAID' : 'FAILED'}`
      );
    } else {
      console.warn(
        '[STK Callback] No matching transaction for CheckoutRequestID:',
        CheckoutRequestID
      );
    }

    await client.query('COMMIT');
    transactionStarted = false;

    return res.json({ ResultCode: 0, ResultDesc: 'Accepted' });

  } catch (error) {
    if (transactionStarted) {
      try { await client.query('ROLLBACK'); } catch {}
    }
    console.error('STK Callback Error:', error);
    return res.status(500).end();
  } finally {
    client?.release();
  }
};

// ============================================================
// M-PESA TIMEOUT CALLBACK
// ============================================================

export const mpesaTimeout = async (req, res) => {
  console.warn('[M-Pesa Timeout Callback]:', req.body);

  return res.json({
    ResultCode: 0,
    ResultDesc: 'Accepted',
  });
};

// ============================================================
// POST /api/payments/query/stk
// CHECK EXISTING STK PAYMENT STATUS
// ============================================================

export const stkQuery = async (req, res) => {
  const { transactionId } = req.body;

  if (
    !Number.isInteger(Number(transactionId)) ||
    Number(transactionId) <= 0
  ) {
    return res.status(400).json({
      success: false,
      message: 'A valid transaction ID is required.',
    });
  }

  try {
    // Find the existing STK transaction.
    const result = await pool.query(
      `SELECT
         id,
         input_id,
         amount,
         status,
         checkout_request_id,
         payment_method
       FROM transactions
       WHERE id = $1
         AND type = 'Payment'
         AND input_id IS NOT NULL
         AND payment_method = 'M-Pesa STK'
       LIMIT 1`,
      [Number(transactionId)]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'STK payment transaction not found.',
      });
    }

    const transaction = result.rows[0];

    if (!transaction.checkout_request_id) {
      return res.status(400).json({
        success: false,
        message: 'This transaction has no CheckoutRequestID.',
      });
    }

    if (['Completed', 'Failed'].includes(transaction.status)) {
      return res.json({
        success: true,
        message: 'Transaction already has a final status.',
        transaction,
      });
    }

    // Ask Safaricom about the existing payment.
    const darajaResponse = await queryStkPush(
      transaction.checkout_request_id
    );

    return res.json({
      success: true,
      message: 'STK Query submitted successfully.',
      transactionId: transaction.id,
      inputId: transaction.input_id,
      checkoutRequestId: transaction.checkout_request_id,
      currentDatabaseStatus: transaction.status,
      darajaResponse,
    });

  } catch (error) {
    console.error(
      '[STK Query Controller Error]:',
      error.response?.data || error.message
    );

    return res.status(500).json({
      success: false,
      message: 'Unable to query the M-Pesa transaction.',
      details: error.response?.data || error.message,
    });
  }
};

// ============================================================
// GET /api/payments/pending-approvals
// ============================================================

export const getPendingApprovals = async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT
         t.id,
         t.farmer_id,
         t.amount,
         t.date,
         t.payment_method,
         t.description,
         t.status,
         t.reference,
         t.mpesa_receipt,
         f.name AS farmer_name,
         f.member_no

       FROM transactions t
       JOIN farmers f ON f.id = t.farmer_id

       WHERE t.status = 'Pending'
         AND t.type = 'Payment'
         AND t.input_id IS NULL

       ORDER BY t.date DESC, t.id DESC`
    );

    return res.json(result.rows);

  } catch (error) {
    console.error('Pending approvals error:', error);

    return res.status(500).json({
      message: 'Unable to load pending approvals.',
    });
  }
};

// ============================================================
// POST /api/payments/:id/approve
// APPROVAL WORKFLOW NOT YET IMPLEMENTED
// ============================================================

export const approvePayment = async (req, res) => {
  return res.status(501).json({
    success: false,
    message: 'Payment approval workflow has not been implemented yet.',
  });
};