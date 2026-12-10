
import pool from '../config/pool.js';
import { sendSMS } from '../services/smsService.js';

// ============================================
// GET /api/staff/deliveries
// Get all coffee deliveries
// ============================================
export const getAllDeliveries = async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT
         d.*,
         f.name AS farmer_name,
         f.member_no
       FROM deliveries d
       JOIN farmers f ON f.id = d.farmer_id
       ORDER BY d.date DESC, d.id DESC`
    );

    const deliveries = result.rows.map((d) => ({
      id: d.id,
      farmerId: d.farmer_id,
      farmerName: d.farmer_name,
      farmer_name: d.farmer_name,
      memberNo: d.member_no,
      member_no: d.member_no,
      date: d.date,
      weight: Number(d.weight),
      receipt: d.receipt_no,
      receipt_no: d.receipt_no,
      quality: d.quality,
      notes: d.notes,
      status: d.status,
    }));

    return res.json(deliveries);
  } catch (error) {
    console.error('Get deliveries error:', error);

    return res.status(500).json({
      success: false,
      message: 'Server error loading deliveries.',
    });
  }
};

// ============================================
// INTERNAL: SEND DELIVERY SMS
// Supports accepted and rejected deliveries
// ============================================
const sendDeliverySMS = async ({
  delivery,
  farmer,
  cumulativeTotal,
  isRejected = false,
}) => {
  const summary = {
    requested: true,
    submitted: false,
    failed: false,
    skipped: false,
    reason: null,
  };

  let smsLogId = null;

  try {
    // ----------------------------------------
    // 1. Check global administrator SMS setting
    // ----------------------------------------
    const settingsResult = await pool.query(
      `SELECT sms_notifications
       FROM settings
       LIMIT 1`
    );

    const smsEnabled =
      settingsResult.rows[0]?.sms_notifications === true;

    if (!smsEnabled) {
      summary.skipped = true;
      summary.reason = 'Global SMS notifications are disabled.';
      return summary;
    }

    // ----------------------------------------
    // 2. Prepare SMS message
    // ----------------------------------------
    let message;

    if (isRejected) {
      const quality = String(delivery.quality || '')
        .toLowerCase()
        .trim();

      let reason = 'poor quality';

      if (quality.includes('fermented')) {
        reason = 'fermented';
      } else if (quality.includes('overripe')) {
        reason = 'overripe';
      } else if (quality.includes('unripe')) {
        reason = 'unripe';
      }

      message =
        `Hello ${farmer.name}, your coffee delivery of ` +
        `${Number(delivery.weight)} kg has been REJECTED by ` +
        `Kaliluni FCS because the coffee cherries were ${reason}. ` +
        `Please ensure your cherries meet the required quality standards.`;
    } else {
      message =
        `Hello ${farmer.name}, Kaliluni FCS confirms receipt of ` +
        `${Number(delivery.weight)} kg of coffee cherries. ` +
        `Receipt: ${delivery.receipt_no}. ` +
        `Your cumulative delivered weight is ${cumulativeTotal} kg. Thank you.`;
    }

    // ----------------------------------------
    // 3. Create unique SMS log
    // ----------------------------------------
    const logResult = await pool.query(
      `INSERT INTO delivery_sms_logs
        (delivery_id, farmer_id, phone, message, status)
       VALUES ($1, $2, $3, $4, 'pending')
       ON CONFLICT (delivery_id) DO NOTHING
       RETURNING id`,
      [
        delivery.id,
        farmer.id,
        farmer.phone,
        message,
      ]
    );

    if (logResult.rows.length === 0) {
      summary.skipped = true;
      summary.reason =
        'An SMS log already exists for this delivery.';
      return summary;
    }

    smsLogId = logResult.rows[0].id;

    // ----------------------------------------
    // 4. Submit SMS through Africa's Talking
    // ----------------------------------------
    const smsResponse = await sendSMS({
      to: farmer.phone,
      message,
    });

    // ----------------------------------------
    // 5. Log actual provider response
    // ----------------------------------------
    console.log(
      '[DELIVERY SMS] Africa\'s Talking response:',
      JSON.stringify(smsResponse, null, 2)
    );

    const smsData = smsResponse?.SMSMessageData;
    const recipient = smsData?.Recipients?.[0];

    // ----------------------------------------
    // 6. Validate provider response
    // ----------------------------------------
    if (!recipient || Number(recipient.statusCode) !== 100) {
      const providerError =
        recipient?.status ||
        smsData?.Message ||
        'Africa\'s Talking did not confirm SMS submission.';

      throw new Error(providerError);
    }

    // ----------------------------------------
    // 7. Update SMS log after acceptance
    // ----------------------------------------
    await pool.query(
      `UPDATE delivery_sms_logs
       SET status = 'submitted',
           provider_message_id = $1,
           provider_status = $2,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $3`,
      [
        recipient.messageId || null,
        recipient.status || 'Success',
        smsLogId,
      ]
    );

    summary.submitted = true;

    return summary;

  } catch (error) {
    console.error(
      '[DELIVERY SMS] Error:',
      error.message
    );

    summary.failed = true;
    summary.reason = error.message;

    // ----------------------------------------
    // 8. Record failed SMS
    // ----------------------------------------
    if (smsLogId) {
      try {
        await pool.query(
          `UPDATE delivery_sms_logs
           SET status = 'failed',
               error_message = $1,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $2`,
          [error.message, smsLogId]
        );
      } catch (logError) {
        console.error(
          '[DELIVERY SMS] Log update error:',
          logError.message
        );
      }
    }

    return summary;
  }
};

// ============================================
// POST /api/staff/deliveries
// Record accepted or rejected coffee delivery
// ============================================
export const recordDelivery = async (req, res) => {
  const { farmerId, weight, quality, notes } = req.body;

  // ------------------------------------------
  // 1. Validate request
  // ------------------------------------------
  if (
    !farmerId ||
    weight === undefined ||
    weight === null ||
    weight === ''
  ) {
    return res.status(400).json({
      success: false,
      message: 'Farmer ID and weight are required.',
    });
  }

  const deliveryWeight = Number(weight);

  if (!Number.isFinite(deliveryWeight) || deliveryWeight <= 0) {
    return res.status(400).json({
      success: false,
      message: 'Weight must be a valid number greater than zero.',
    });
  }

  // ------------------------------------------
  // 2. Quality control
  // ------------------------------------------
  const normalizedQuality = String(quality || '')
    .toLowerCase()
    .trim();

  const rejectedQualities = [
    'unripe',
    'overripe',
    'fermented',
    'poor',
  ];

  const isRejected = rejectedQualities.some((item) =>
    normalizedQuality.includes(item)
  );

  let client;
  let farmer;
  let savedDelivery;
  let cumulative = 0;

  try {
    client = await pool.connect();

    await client.query('BEGIN');

    // ----------------------------------------
    // 3. Find and lock farmer
    // ----------------------------------------
    const farmerResult = await client.query(
      `SELECT *
       FROM farmers
       WHERE id = $1
       FOR UPDATE`,
      [farmerId]
    );

    if (farmerResult.rows.length === 0) {
      await client.query('ROLLBACK');

      return res.status(404).json({
        success: false,
        message: 'Farmer not found.',
      });
    }

    farmer = farmerResult.rows[0];

    // ----------------------------------------
    // 4. Prevent simultaneous receipt generation
    // ----------------------------------------
    await client.query(
      'SELECT pg_advisory_xact_lock(4812026)'
    );

    // ----------------------------------------
    // 5. Generate receipt number
    // ----------------------------------------
    const lastResult = await client.query(
      `SELECT receipt_no
       FROM deliveries
       WHERE receipt_no IS NOT NULL
       ORDER BY id DESC
       LIMIT 1`
    );

    let nextNo = 481;

    if (lastResult.rows.length > 0) {
      const lastReceipt = lastResult.rows[0].receipt_no;
      const match = String(lastReceipt).match(/(\d+)$/);

      if (match) {
        nextNo = parseInt(match[1], 10) + 1;
      }
    }

    const receiptNo =
      `KAL-2026-${String(nextNo).padStart(4, '0')}`;

    // ----------------------------------------
    // 6. Save delivery
    // ----------------------------------------
    const deliveryResult = await client.query(
      `INSERT INTO deliveries
        (farmer_id, weight, receipt_no, quality, notes, status)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [
        farmerId,
        deliveryWeight,
        receiptNo,
        quality || 'Good',
        notes || '',
        isRejected ? 'Rejected' : 'Processed',
      ]
    );

    savedDelivery = deliveryResult.rows[0];

    // ----------------------------------------
    // 7. Update farmer cumulative weight
    // Rejected deliveries do not count
    // ----------------------------------------
    cumulative = Number(farmer.total_delivered || 0);

    if (!isRejected) {
      const updatedFarmer = await client.query(
        `UPDATE farmers
         SET total_delivered = COALESCE(total_delivered, 0) + $1
         WHERE id = $2
         RETURNING total_delivered`,
        [deliveryWeight, farmerId]
      );

      cumulative = Number(
        updatedFarmer.rows[0].total_delivered
      );
    }

    // ----------------------------------------
    // 8. Save audit log
    // ----------------------------------------
    await client.query(
      `INSERT INTO audit_logs
        (user_name, role, action, details, ip)
       VALUES ($1, $2, 'RECORD_DELIVERY', $3, $4)`,
      [
        req.user.name || req.user.email,
        req.user.role,
        isRejected
          ? `REJECTED ${deliveryWeight} kg for ${farmer.name} (${receiptNo}) - Reason: ${quality}`
          : `Accepted ${deliveryWeight} kg for ${farmer.name} (${receiptNo})`,
        req.ip || '127.0.0.1',
      ]
    );

    // ----------------------------------------
    // 9. Commit transaction
    // ----------------------------------------
    await client.query('COMMIT');

  } catch (error) {
    if (client) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error(
          'Delivery rollback error:',
          rollbackError.message
        );
      }
    }

    console.error('Record delivery error:', error);

    return res.status(500).json({
      success: false,
      message: 'Server error recording delivery.',
    });
  } finally {
    if (client) {
      client.release();
    }
  }

  // ==========================================
  // 10. SMS notification AFTER successful commit
  // ==========================================
  let smsSummary = {
    requested: true,
    submitted: false,
    failed: false,
    skipped: false,
    reason: null,
  };

  if (farmer.sms_opt_in !== true) {
    smsSummary.skipped = true;
    smsSummary.reason =
      'Farmer has not enabled SMS notifications.';
  } else if (!farmer.phone) {
    smsSummary.skipped = true;
    smsSummary.reason = 'Farmer phone number is missing.';
  } else {
    smsSummary = await sendDeliverySMS({
      delivery: savedDelivery,
      farmer,
      cumulativeTotal: cumulative,
      isRejected,
    });
  }

  // ==========================================
  // 11. Return response
  // ==========================================
  return res.status(201).json({
    success: true,
    isRejected,

    message: isRejected
      ? `Delivery REJECTED for ${farmer.name}. Coffee quality is unacceptable.`
      : `Delivery recorded for ${farmer.name}`,

    delivery: {
      id: savedDelivery.id,
      farmerId: savedDelivery.farmer_id,
      farmerName: farmer.name,
      farmer_name: farmer.name,
      memberNo: farmer.member_no,
      member_no: farmer.member_no,
      date: savedDelivery.date,
      weight: Number(savedDelivery.weight),
      receipt: savedDelivery.receipt_no,
      receipt_no: savedDelivery.receipt_no,
      quality: savedDelivery.quality,
      notes: savedDelivery.notes,
      status: savedDelivery.status,
      cumulativeTotal: cumulative,
    },

    smsSummary,
  });
};
