import pool from '../config/pool.js';
import {
  initiateB2C,
  initiateB2CTest,
  initiateStkPush,
  queryStkPush,
} from '../services/mpesaService.js';
import {
  getCooperativeRates,
  calculateFarmerPayable,
} from '../utils/paymentCalculations.js';

// ============================================================
// SHARED HELPERS
// ============================================================

const MIN_B2C_AMOUNT = 1;
const MAX_B2C_AMOUNT = 250000;

const validAmount = (amount) => {
  const value = Number(amount);
  return (
    Number.isFinite(value) &&
    Number.isInteger(value) &&
    value >= MIN_B2C_AMOUNT &&
    value <= MAX_B2C_AMOUNT
  );
};

const getFarmerPhone = (farmer) => {
  const value = farmer?.mpesa_number || farmer?.phone || null;
  return value ? String(value).trim() : null;
};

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

/**
 * Safaricom OriginatorConversationID must stay short (< 20 chars).
 * Example output: PAY3316433277123 (16 chars).
 */
const makePaymentReference = (prefix = 'PAY') => {
  const cleanPrefix =
    String(prefix || 'PAY')
      .replace(/[^A-Za-z0-9]/g, '')
      .slice(0, 5) || 'PAY';
  const timePart = Date.now().toString().slice(-8);
  const randomPart = Math.floor(Math.random() * 900 + 100);
  return `${cleanPrefix}${timePart}${randomPart}`;
};

const getFarmerNetPayable = async (db, farmerId, rates) => {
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
           WHEN t.type = 'Deduction'
             AND t.status = 'Completed'
             AND (
               t.description ILIKE '%coop%'
               OR t.description ILIKE '%society fee%'
               OR t.description ILIKE '%annual fee%'
             )
           THEN t.amount ELSE 0
         END
       ), 0) AS manual_coop_fee,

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
  const payable = calculateFarmerPayable({
    totalDelivered: row.total_delivered,
    advances: row.advances,
    manualDeductions: row.deductions,
    manualCoopFee: row.manual_coop_fee,
    payments: row.payments,
    ...rates,
  });

  return {
    ...payable,
    pendingPayments: Number(row.pending_payments),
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

  // Always generate a short fresh reference for M-Pesa B2C.
  const internalReference = mpesa
    ? makePaymentReference('PAY')
    : reference || makePaymentReference('PAY');

  try {
    await client.query('BEGIN');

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

    const rates = await getCooperativeRates(client);

    const payable = await getFarmerNetPayable(
      client,
      farmerId,
      rates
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
        error: mpesa
          ? `Payment amount must be a whole number between KES ${MIN_B2C_AMOUNT} and KES ${MAX_B2C_AMOUNT}.`
          : 'Invalid payment amount.',
      };
    }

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
      conversationId: internalReference,
    });

    const originatorId =
      response?.OriginatorConversationID ||
      response?.OriginatorConversationId ||
      internalReference;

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
        message:
          'B2C response requires manual reconciliation. Do not retry this payment yet.',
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
      error.response?.data || error.data || error.message
    );

    if (
      error.response ||
      error.isDarajaRejection ||
      error.isPreRequestError
    ) {
      await pool.query(
        `UPDATE transactions
         SET status = 'Failed',
             notes = $1
         WHERE id = $2
           AND status = 'Pending'`,
        [
          JSON.stringify(
            error.response?.data || error.data || error.message
          ),
          transaction.id,
        ]
      );

      return {
        success: false,
        transactionId: transaction.id,
        error: error.isPreRequestError
          ? error.message
          : 'Safaricom rejected the B2C request.',
        details:
          error.response?.data || error.data || error.message,
      };
    }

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
      message:
        'B2C outcome is uncertain. Check the transaction before attempting another payout.',
    };
  }
};

// ============================================================
// GET /api/payments/schedule
// ============================================================

export const getPaymentSchedule = async (req, res) => {
  try {
    const rates = await getCooperativeRates(pool);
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
             WHEN t.type = 'Deduction'
               AND t.status = 'Completed'
               AND (
                 t.description ILIKE '%coop%'
                 OR t.description ILIKE '%society fee%'
                 OR t.description ILIKE '%annual fee%'
               )
             THEN t.amount ELSE 0
           END
         ), 0) AS manual_coop_fee,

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
      const pendingPayments = Number(row.pending_payments);
      const payable = calculateFarmerPayable({
        totalDelivered: row.total_delivered,
        advances: row.advances,
        manualDeductions: row.deductions,
        manualCoopFee: row.manual_coop_fee,
        payments: row.payments,
        ...rates,
      });

      return {
        id: row.id,
        farmerId: row.id,
        memberNo: row.member_no,
        farmerName: row.farmer_name,
        phone: row.phone,
        mpesaNumber: row.mpesa_number,
        totalWeight: Number(row.total_delivered),
        rate: rates.ratePerKg,
        gross: payable.gross,
        advances: payable.advances,
        manualDeductions: payable.manualDeductions,
        cooperativeFee: payable.cooperativeFee,
        loanInterest: payable.loanInterest,
        deductions: payable.deductions,
        payments: payable.payments,
        net: payable.net,
        pendingPayments,
        status:
          pendingPayments > 0
            ? 'Processing'
            : payable.net > 0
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
         t.released_at,
         t.payment_method,
         t.reference,
         t.originator_conversation_id,
         t.status,
         t.mpesa_receipt,
         t.mpesa_result_code,
         t.notes,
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
        createdAt: row.released_at || row.date,
        method: row.payment_method,
        reference: row.reference,
        hasDarajaRef: Boolean(row.originator_conversation_id),
        status: row.status,
        receipt: row.mpesa_receipt,
        resultCode: row.mpesa_result_code ?? null,
        notes: row.notes || null,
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

  const BATCH_SIZE = 5;

  for (let i = 0; i < uniqueIds.length; i += BATCH_SIZE) {
    const batch = uniqueIds.slice(i, i + BATCH_SIZE);

    await Promise.all(
      batch.map(async (farmerId) => {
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
            error.response?.data || error.data || error.message
          );

          results.failed.push({
            farmerId,
            error:
              error.response?.data?.errorMessage ||
              error.data?.ResponseDescription ||
              error.message ||
              'Payment failed.',
          });
        }
      })
    );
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

    if (!['Pending', 'Failed'].includes(input.upfront_payment_status)) {
      await client.query('ROLLBACK');
      return res.status(400).json({
        message: `Payment cannot be initiated. Current status: ${input.upfront_payment_status}.`,
      });
    }

    if (
      input.upfront_payment_status === 'Pending' &&
      input.mpesa_checkout_id
    ) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        message: 'An STK request has already been sent for this input.',
        checkoutRequestId: input.mpesa_checkout_id,
      });
    }

    const previousInputStatus = input.upfront_payment_status;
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
      `SELECT id, status
       FROM transactions
       WHERE input_id = $1
         AND farmer_id = $2
         AND type = 'Payment'
         AND payment_method = 'M-Pesa STK'
         AND status IN ('Pending', 'Failed')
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
    const previousTxStatus = transactionRes.rows[0].status;

    if (previousTxStatus === 'Failed' || previousInputStatus === 'Failed') {
      await client.query(
        `UPDATE transactions
         SET status = 'Pending',
             checkout_request_id = NULL,
             mpesa_receipt = NULL,
             mpesa_result_code = NULL,
             callback_processed_at = NULL,
             notes = 'Retrying M-Pesa STK payment.'
         WHERE id = $1`,
        [transactionId]
      );
    }

    await client.query(
      `UPDATE inputs
       SET upfront_payment_status = 'Processing',
           mpesa_checkout_id = NULL
       WHERE id = $1`,
      [inputId]
    );

    await client.query('COMMIT');
    reservationMade = true;

    let stkResponse;

    try {
      stkResponse = await initiateStkPush({
        phone,
        amount,
        accountReference: accountRef || `INPUT-${inputId}`,
        description:
          description || `Input payment for ${input.farmer_name}`,
      });

      stkAccepted = true;

    } catch (stkError) {
      const isRejected = Boolean(
        stkError.response ||
          stkError.isDarajaRejection ||
          stkError.isPreRequestError
      );

      if (isRejected) {
        await pool.query(
          `UPDATE inputs
           SET upfront_payment_status = $1
           WHERE id = $2
             AND upfront_payment_status = 'Processing'
             AND mpesa_checkout_id IS NULL`,
          [previousInputStatus, inputId]
        );

        await pool.query(
          `UPDATE transactions
           SET status = $1,
               notes = $2
           WHERE id = $3
             AND status = 'Pending'`,
          [
            previousTxStatus,
            `Safaricom rejected STK request: ${JSON.stringify(
              stkError.response?.data ||
                stkError.data ||
                stkError.message
            )}`,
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
        message:
          'STK response requires manual reconciliation. Do not retry yet.',
        transactionId,
      });
    }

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
      message:
        'STK Push sent successfully. Ask the farmer to enter their M-Pesa PIN.',
      checkoutRequestId,
      transactionId,
      amount,
      farmerName: input.farmer_name,
    });

  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {}

    if (
      reservationMade &&
      !stkAccepted &&
      !error.response &&
      !error.isDarajaRejection &&
      !error.isPreRequestError
    ) {
      console.warn(
        `STK outcome uncertain for input ${inputId}. Keeping Processing status.`
      );
    }

    console.error(
      'STK Push Error:',
      error.response?.data || error.data || error.message
    );

    if (res.headersSent) {
      return;
    }

    const isRejected = Boolean(
      error.response ||
        error.isDarajaRejection ||
        error.isPreRequestError
    );

    return res.status(isRejected ? 400 : 202).json({
      success: false,
      status: isRejected ? 'Rejected' : 'Processing',
      message: error.isPreRequestError
        ? error.message
        : isRejected
          ? 'Safaricom rejected the STK request.'
          : 'STK request outcome is uncertain. Check the transaction before retrying.',
      details: error.response?.data || error.data || error.message,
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
      TransactionID,
    } = result;

    if (!OriginatorConversationID) {
      return res.status(400).json({
        message: 'Missing OriginatorConversationID.',
      });
    }

    const rawParams = ResultParameters?.ResultParameter;
    const parameters = Array.isArray(rawParams)
      ? rawParams
      : rawParams
        ? [rawParams]
        : [];

    const parsedResultCode =
      ResultCode !== undefined &&
      ResultCode !== null &&
      String(ResultCode).trim() !== ''
        ? Number(ResultCode)
        : NaN;
    const successful = parsedResultCode === 0;

    const receipt =
      parameters.find(
        (item) => item.Key === 'TransactionReceipt'
      )?.Value ||
      (successful ? TransactionID || null : null);

    const callbackAmount = parameters.find(
      (item) => item.Key === 'TransactionAmount'
    )?.Value;

    await client.query('BEGIN');
    transactionStarted = true;

    const txRes = await client.query(
      `SELECT id, status, amount
       FROM transactions
       WHERE type = 'Payment'
         AND input_id IS NULL
         AND (
           originator_conversation_id = $1
           OR reference = $1
           OR ($2::text IS NOT NULL AND conversation_id = $2)
         )
       ORDER BY id DESC
       LIMIT 1
       FOR UPDATE`,
      [OriginatorConversationID, ConversationID || null]
    );

    if (txRes.rows.length === 0) {
      console.warn(
        '[B2C Callback] Transaction not found. Manual reconciliation required:',
        OriginatorConversationID,
        ConversationID
      );

      await client.query('COMMIT');
      transactionStarted = false;

      return res.json({
        ResultCode: 0,
        ResultDesc:
          'Callback received. Transaction requires reconciliation.',
      });
    }

    const transaction = txRes.rows[0];

    if (!['Completed', 'Failed'].includes(transaction.status)) {
      const amountMismatch =
        successful &&
        callbackAmount != null &&
        Number.isFinite(Number(callbackAmount)) &&
        Math.abs(
          Number(callbackAmount) - Number(transaction.amount)
        ) > 1;

      if (amountMismatch) {
        console.warn(
          `[B2C Callback] Amount mismatch for tx ${transaction.id}: expected ${transaction.amount}, got ${callbackAmount}`
        );

        await client.query(
          `UPDATE transactions
           SET originator_conversation_id = $1,
               conversation_id = $2,
               mpesa_receipt = $3,
               mpesa_result_code = $4,
               callback_processed_at = NOW(),
               notes = $5
           WHERE id = $6`,
          [
            OriginatorConversationID,
            ConversationID || null,
            receipt,
            Number.isFinite(parsedResultCode)
              ? parsedResultCode
              : null,
            `Callback amount mismatch (expected ${transaction.amount}, got ${callbackAmount}). Manual reconciliation required.`,
            transaction.id,
          ]
        );
      } else {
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
            Number.isFinite(parsedResultCode)
              ? parsedResultCode
              : null,
            ResultDesc || null,
            transaction.id,
          ]
        );
      }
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
  console.log(
    'Has STK callback:',
    Boolean(req.body?.Body?.stkCallback)
  );

  let client;
  let transactionStarted = false;

  try {
    client = await pool.connect();

    const cb = req.body?.Body?.stkCallback;

    if (!cb) {
      console.warn('[STK Callback] Invalid callback payload.');
      return res
        .status(400)
        .json({ message: 'Invalid STK callback.' });
    }

    console.log(
      '[STK Callback] CheckoutRequestID:',
      cb.CheckoutRequestID
    );
    console.log('[STK Callback] ResultCode:', cb.ResultCode);

    const {
      CheckoutRequestID,
      ResultCode,
      ResultDesc,
      CallbackMetadata,
    } = cb;
    const rawItems = CallbackMetadata?.Item;
    const items = Array.isArray(rawItems)
      ? rawItems
      : rawItems
        ? [rawItems]
        : [];
    const getValue = (name) =>
      items.find((i) => i.Name === name)?.Value;

    const receipt = getValue('MpesaReceiptNumber');
    const paidAmount = getValue('Amount');
    const parsedResultCode =
      ResultCode !== undefined &&
      ResultCode !== null &&
      String(ResultCode).trim() !== ''
        ? Number(ResultCode)
        : NaN;
    const successful = parsedResultCode === 0;

    await client.query('BEGIN');
    transactionStarted = true;

    const txRes = await client.query(
      `SELECT id, input_id, status, amount, mpesa_receipt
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

      if (['Completed', 'Failed'].includes(transaction.status)) {
        if (
          transaction.status === 'Completed' &&
          successful &&
          receipt &&
          (!transaction.mpesa_receipt ||
            transaction.mpesa_receipt === 'STK-RECONCILED')
        ) {
          await client.query(
            `UPDATE transactions
             SET mpesa_receipt = $1,
                 mpesa_result_code = $2,
                 callback_processed_at = NOW()
             WHERE id = $3`,
            [
              receipt,
              Number.isFinite(parsedResultCode)
                ? parsedResultCode
                : null,
              transaction.id,
            ]
          );
        }
      } else {
        const amountMismatch =
          successful &&
          paidAmount != null &&
          Number.isFinite(Number(paidAmount)) &&
          Math.abs(
            Number(paidAmount) -
              Math.round(Number(transaction.amount))
          ) > 1;

        if (amountMismatch) {
          console.warn(
            `[STK Callback] Amount mismatch for tx ${transaction.id}: expected ${transaction.amount}, got ${paidAmount}`
          );

          await client.query(
            `UPDATE transactions
             SET mpesa_receipt = $1,
                 mpesa_result_code = $2,
                 callback_processed_at = NOW(),
                 notes = $3
             WHERE id = $4`,
            [
              receipt || null,
              Number.isFinite(parsedResultCode)
                ? parsedResultCode
                : null,
              `STK callback amount mismatch (expected ${transaction.amount}, got ${paidAmount}). Manual reconciliation required.`,
              transaction.id,
            ]
          );
        } else {
          await client.query(
            `UPDATE transactions
             SET status = $1,
                 mpesa_receipt = $2,
                 mpesa_result_code = $3,
                 notes = $4,
                 callback_processed_at = NOW()
             WHERE id = $5`,
            [
              successful ? 'Completed' : 'Failed',
              receipt || null,
              Number.isFinite(parsedResultCode)
                ? parsedResultCode
                : null,
              ResultDesc || null,
              transaction.id,
            ]
          );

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
        }
      }
    } else {
      console.warn(
        '[STK Callback] No matching transaction for CheckoutRequestID:',
        CheckoutRequestID
      );
    }

    await client.query('COMMIT');
    transactionStarted = false;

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

  const payload = req.body?.Result || req.body || {};
  const originatorId = payload.OriginatorConversationID;
  const conversationId = payload.ConversationID;
  const resultDesc =
    payload.ResultDesc ||
    'M-Pesa request timed out on Safaricom queue.';

  if (originatorId || conversationId) {
    const client = await pool.connect();
    let txStarted = false;

    try {
      await client.query('BEGIN');
      txStarted = true;

      const txRes = await client.query(
        `SELECT id, status
         FROM transactions
         WHERE type = 'Payment'
           AND input_id IS NULL
           AND status = 'Pending'
           AND (
             ($1::text IS NOT NULL AND (originator_conversation_id = $1 OR reference = $1))
             OR ($2::text IS NOT NULL AND conversation_id = $2)
           )
         ORDER BY id DESC
         LIMIT 1
         FOR UPDATE`,
        [originatorId || null, conversationId || null]
      );

      if (txRes.rows.length > 0) {
        await client.query(
          `UPDATE transactions
           SET status = 'Failed',
               mpesa_result_code = COALESCE($1, mpesa_result_code),
               notes = $2,
               callback_processed_at = NOW()
           WHERE id = $3`,
          [
            payload.ResultCode != null &&
            Number.isFinite(Number(payload.ResultCode))
              ? Number(payload.ResultCode)
              : null,
            resultDesc,
            txRes.rows[0].id,
          ]
        );
      }

      await client.query('COMMIT');
      txStarted = false;
    } catch (error) {
      if (txStarted) {
        try {
          await client.query('ROLLBACK');
        } catch {}
      }
      console.error('[M-Pesa Timeout Callback Error]:', error);
    } finally {
      client.release();
    }
  }

  return res.json({
    ResultCode: 0,
    ResultDesc: 'Accepted',
  });
};

// ============================================================
// SHARED HELPER: APPLY STK QUERY RESULT TO DATABASE
// ============================================================

const TERMINAL_STK_FAILURE_CODES = [
  '1037',
  '1032',
  '1',
  '2001',
  '1001',
  '1019',
  '1025',
  '1036',
  '9999',
];

const updateStkTransactionOutcome = async (
  transactionId,
  { status, receipt = null, resultCode = null, notes }
) => {
  const client = await pool.connect();
  let txStarted = false;

  try {
    await client.query('BEGIN');
    txStarted = true;

    const txRes = await client.query(
      `SELECT id, input_id, status, mpesa_receipt
       FROM transactions
       WHERE id = $1
         AND type = 'Payment'
         AND input_id IS NOT NULL
       LIMIT 1
       FOR UPDATE`,
      [transactionId]
    );

    if (txRes.rows.length === 0) {
      await client.query('COMMIT');
      txStarted = false;
      return null;
    }

    const tx = txRes.rows[0];

    if (['Completed', 'Failed'].includes(tx.status)) {
      await client.query('COMMIT');
      txStarted = false;
      return tx.status;
    }

    const isCompleted = status === 'Completed';
    const resolvedReceipt = isCompleted
      ? tx.mpesa_receipt || receipt || 'STK-RECONCILED'
      : tx.mpesa_receipt;

    await client.query(
      `UPDATE transactions
       SET status = $1,
           mpesa_receipt = $2,
           mpesa_result_code = $3,
           notes = $4,
           callback_processed_at = NOW()
       WHERE id = $5`,
      [status, resolvedReceipt, resultCode, notes, tx.id]
    );

    if (tx.input_id) {
      await client.query(
        `UPDATE inputs
         SET upfront_payment_status = $1
         WHERE id = $2`,
        [isCompleted ? 'Paid' : 'Failed', tx.input_id]
      );
    }

    await client.query('COMMIT');
    txStarted = false;
    return status;
  } catch (error) {
    if (txStarted) {
      try {
        await client.query('ROLLBACK');
      } catch {}
    }
    throw error;
  } finally {
    client.release();
  }
};

export const applyStkDarajaOutcome = async (
  transactionId,
  darajaResponse,
  source = 'STK Query'
) => {
  const resultCode = String(darajaResponse?.ResultCode ?? '');
  const resultDesc = darajaResponse?.ResultDesc || '';

  const isSuccess = resultCode === '0';
  const isFailure =
    TERMINAL_STK_FAILURE_CODES.includes(resultCode);

  if (!isSuccess && !isFailure) {
    return null;
  }

  if (isSuccess) {
    const receiptMatch = resultDesc.match(
      /TransactionReceipt:\s*([A-Z0-9]+)/i
    );

    return updateStkTransactionOutcome(transactionId, {
      status: 'Completed',
      receipt: receiptMatch ? receiptMatch[1] : null,
      resultCode: 0,
      notes: `Confirmed via ${source}`,
    });
  }

  return updateStkTransactionOutcome(transactionId, {
    status: 'Failed',
    resultCode: Number(resultCode),
    notes: `${source} Failed: ${resultDesc}`,
  });
};

export const markStkTransactionFailed = async (
  transactionId,
  reason,
  resultCode = null
) => {
  return updateStkTransactionOutcome(transactionId, {
    status: 'Failed',
    resultCode,
    notes: reason,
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
        currentDatabaseStatus: transaction.status,
        transaction,
      });
    }

    const darajaResponse = await queryStkPush(
      transaction.checkout_request_id
    );

    const syncedStatus = await applyStkDarajaOutcome(
      transaction.id,
      darajaResponse,
      'STK Query'
    );

    return res.json({
      success: true,
      message: 'STK Query submitted successfully.',
      transactionId: transaction.id,
      inputId: transaction.input_id,
      checkoutRequestId: transaction.checkout_request_id,
      currentDatabaseStatus:
        syncedStatus || transaction.status,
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
// ============================================================

export const approvePayment = async (req, res) => {
  return res.status(501).json({
    success: false,
    message:
      'Payment approval workflow has not been implemented yet.',
  });
};

// ============================================================
// POST /api/payments/:id/mark-failed
// RESOLVE STUCK PENDING B2C PAYOUT
// ============================================================

export const markB2CPaymentFailed = async (req, res) => {
  const transactionId = Number(req.params.id);

  if (!Number.isInteger(transactionId) || transactionId <= 0) {
    return res.status(400).json({
      success: false,
      message: 'A valid transaction ID is required.',
    });
  }

  const reason =
    String(req.body?.reason || '').trim() ||
    'Marked failed by staff after missing Safaricom callback.';

  const client = await pool.connect();
  let txStarted = false;

  try {
    await client.query('BEGIN');
    txStarted = true;

    const txRes = await client.query(
      `SELECT id, status, payment_method
       FROM transactions
       WHERE id = $1
         AND type = 'Payment'
         AND input_id IS NULL
       LIMIT 1
       FOR UPDATE`,
      [transactionId]
    );

    if (txRes.rows.length === 0) {
      await client.query('ROLLBACK');
      txStarted = false;
      return res.status(404).json({
        success: false,
        message: 'Payout transaction not found.',
      });
    }

    const tx = txRes.rows[0];

    if (tx.status !== 'Pending') {
      await client.query('ROLLBACK');
      txStarted = false;
      return res.status(400).json({
        success: false,
        message: `Only Pending payouts can be marked failed. Current status: ${tx.status}.`,
      });
    }

    await client.query(
      `UPDATE transactions
       SET status = 'Failed',
           notes = $1,
           callback_processed_at = NOW()
       WHERE id = $2`,
      [reason, transactionId]
    );

    await client.query('COMMIT');
    txStarted = false;

    return res.json({
      success: true,
      message:
        'Pending payout marked as Failed. You can now retry payment.',
    });
  } catch (error) {
    if (txStarted) {
      try {
        await client.query('ROLLBACK');
      } catch {}
    }

    console.error('Mark B2C payment failed error:', error);
    return res.status(500).json({
      success: false,
      message: 'Unable to update payout status.',
    });
  } finally {
    client.release();
  }
};

// ============================================================
// POST /api/payments/test/b2c
// SANDBOX B2C TEST — DOES NOT CREATE A FARMER PAYMENT
// ============================================================

export const testB2CPayment = async (req, res) => {
  if (
    String(process.env.MPESA_ENV || '')
      .trim()
      .toLowerCase() !== 'sandbox'
  ) {
    return res.status(403).json({
      success: false,
      message: 'B2C test payments are only allowed in sandbox mode.',
    });
  }

  const testModeEnabled =
    String(process.env.MPESA_B2C_TEST_MODE || '')
      .trim()
      .toLowerCase() === 'true';

  if (!testModeEnabled) {
    return res.status(403).json({
      success: false,
      message: 'B2C sandbox test mode is disabled.',
    });
  }

  const amount = Number(req.body?.amount ?? 10);

  if (!validAmount(amount)) {
    return res.status(400).json({
      success: false,
      message: 'Enter a valid whole-number test amount.',
    });
  }

  if (amount > 1000) {
    return res.status(400).json({
      success: false,
      message: 'Sandbox test amount cannot exceed KES 1,000.',
    });
  }

  const testReference = makePaymentReference('B2CT');

  try {
    console.log('[B2C SANDBOX TEST] Starting test:', {
      reference: testReference,
      amount,
      initiatedBy: req.user?.id || null,
    });

    const darajaResponse = await initiateB2CTest({
      amount,
      remarks: 'KaliluniFCS B2C sandbox test',
      occasion: 'Sandbox Test',
      conversationId: testReference,
    });

    console.log('[B2C SANDBOX TEST] Daraja response received:', {
      reference: testReference,
      conversationId: darajaResponse?.ConversationID || null,
      originatorConversationId:
        darajaResponse?.OriginatorConversationID || null,
      responseCode: darajaResponse?.ResponseCode ?? null,
      responseDescription:
        darajaResponse?.ResponseDescription || null,
    });

    return res.status(200).json({
      success: true,
      test: true,
      environment: 'sandbox',
      status: 'Submitted',
      message:
        'B2C sandbox request submitted. This does not confirm that a payment was completed.',
      reference: testReference,
      amount,
      darajaResponse,
      farmerPaymentCreated: false,
    });
  } catch (error) {
    const isRejected = Boolean(
      error.response ||
        error.isDarajaRejection ||
        error.isPreRequestError
    );

    console.error('[B2C SANDBOX TEST] Request failed:', {
      reference: testReference,
      message: error.message,
      response: error.response?.data || error.data || null,
    });

    return res.status(isRejected ? 400 : 202).json({
      success: false,
      test: true,
      environment: 'sandbox',
      status: isRejected ? 'Rejected' : 'Uncertain',
      message: isRejected
        ? 'Daraja rejected the B2C sandbox test request.'
        : 'The B2C test outcome is uncertain. Check Daraja before retrying.',
      reference: testReference,
      amount,
      details: error.response?.data || error.data || error.message,
      farmerPaymentCreated: false,
    });
  }
};