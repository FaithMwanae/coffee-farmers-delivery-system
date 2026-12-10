
import pool from '../config/pool.js';
import {
  getCooperativeRates,
  calculateFarmerPayable,
} from '../utils/paymentCalculations.js';

// ============================================
// HELPER FUNCTIONS
// ============================================

// Get farmer profile for logged-in user
const getFarmerForUser = async (userId) => {
  const result = await pool.query(
    'SELECT * FROM farmers WHERE user_id = $1',
    [userId]
  );

  return result.rows[0];
};

// Format Kenyan phone numbers
const formatKenyanPhone = (phone) => {
  if (!phone) return null;

  let cleaned = String(phone).replace(/\D/g, '');

  if (cleaned.startsWith('0')) {
    cleaned = '254' + cleaned.slice(1);
  }

  if (cleaned.length > 12) {
    cleaned = cleaned.slice(0, 12);
  }

  return cleaned;
};

// ============================================
// 1. FARMER DASHBOARD
// GET /api/farmer/dashboard
// ============================================

export const getDashboard = async (req, res) => {
  try {
    const farmer = await getFarmerForUser(req.user.id);

    if (!farmer) {
      return res.status(404).json({
        message: 'Farmer profile not found.',
      });
    }

    const deliveries = await pool.query(
      `SELECT * FROM deliveries
       WHERE farmer_id = $1
       ORDER BY date DESC
       LIMIT 5`,
      [farmer.id]
    );

    const txResult = await pool.query(
      `SELECT
        COALESCE(SUM(CASE WHEN type = 'Advance' AND status = 'Completed' THEN amount END), 0) AS advances,
        COALESCE(SUM(CASE WHEN type = 'Payment' AND status = 'Completed' AND input_id IS NULL THEN amount END), 0) AS payments,
        COALESCE(SUM(CASE WHEN type = 'Deduction' AND status = 'Completed' THEN amount END), 0) AS deductions,
        COALESCE(SUM(
          CASE
            WHEN type = 'Deduction'
              AND status = 'Completed'
              AND (
                description ILIKE '%coop%'
                OR description ILIKE '%society fee%'
                OR description ILIKE '%annual fee%'
              )
            THEN amount ELSE 0
          END
        ), 0) AS manual_coop_fee
       FROM transactions
       WHERE farmer_id = $1`,
      [farmer.id]
    );

    const announcements = await pool.query(
      `SELECT * FROM announcements
       ORDER BY date DESC
       LIMIT 3`
    );

    const { advances, payments, deductions, manual_coop_fee } = txResult.rows[0];

    const totalDelivered = Number(farmer.total_delivered || 0);
    const rates = await getCooperativeRates(pool);

    const mappedDeliveries = deliveries.rows.map((d) => ({
      ...d,
      receipt: d.receipt_no,
      weight: Number(d.weight),
    }));

    const payable = calculateFarmerPayable({
      totalDelivered,
      advances,
      manualDeductions: deductions,
      manualCoopFee: manual_coop_fee,
      payments,
      ...rates,
    });

    res.json({
      season: '2026',
      totalDeliveries: totalDelivered,
      pendingPayment: payable.net,
      advancesTaken: payable.advances,
      totalPaid: payable.payments,
      cooperativeFee: payable.cooperativeFee,
      loanInterest: payable.loanInterest,
      totalDeductions: payable.deductions,
      recentDeliveries: mappedDeliveries,
      announcements: announcements.rows,
      smsOptIn: farmer.sms_opt_in === true,
    });

  } catch (error) {
    console.error('Dashboard error:', error);

    res.status(500).json({
      message: 'Server error loading dashboard.',
    });
  }
};

// ============================================
// 2. GET MY DELIVERIES
// GET /api/farmer/deliveries
// ============================================

export const getMyDeliveries = async (req, res) => {
  try {
    const farmer = await getFarmerForUser(req.user.id);

    if (!farmer) {
      return res.status(404).json({
        message: 'Farmer profile not found.',
      });
    }

    const result = await pool.query(
      `SELECT * FROM deliveries
       WHERE farmer_id = $1
       ORDER BY date DESC`,
      [farmer.id]
    );

    const mapped = result.rows.map((d) => ({
      ...d,
      receipt: d.receipt_no,
      weight: Number(d.weight),
    }));

    res.json(mapped);

  } catch (error) {
    console.error('Get deliveries error:', error);

    res.status(500).json({
      message: 'Server error loading deliveries.',
    });
  }
};

// ============================================
// 3. GET MY TRANSACTIONS
// GET /api/farmer/transactions
// ============================================

export const getMyTransactions = async (req, res) => {
  try {
    const farmer = await getFarmerForUser(req.user.id);

    if (!farmer) {
      return res.status(404).json({
        message: 'Farmer profile not found.',
      });
    }

    const result = await pool.query(
      `SELECT * FROM transactions
       WHERE farmer_id = $1
       ORDER BY date DESC`,
      [farmer.id]
    );

    const mapped = result.rows.map((t) => ({
      ...t,
      amount: Number(t.amount),
    }));

    res.json(mapped);

  } catch (error) {
    console.error('Get transactions error:', error);

    res.status(500).json({
      message: 'Server error loading transactions.',
    });
  }
};

// ============================================
// 4. GET ANNOUNCEMENTS
// GET /api/farmer/announcements
// ============================================

export const getAnnouncements = async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT * FROM announcements ORDER BY date DESC'
    );

    res.json(result.rows);

  } catch (error) {
    console.error('Get announcements error:', error);

    res.status(500).json({
      message: 'Server error loading announcements.',
    });
  }
};

// ============================================
// 5. GET FORMS
// GET /api/farmer/forms
// ============================================

export const getForms = async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT * FROM forms ORDER BY upload_date DESC'
    );

    const mapped = result.rows.map((f) => ({
      ...f,
      uploadDate: f.upload_date,
    }));

    res.json(mapped);

  } catch (error) {
    console.error('Get forms error:', error);

    res.status(500).json({
      message: 'Server error loading forms.',
    });
  }
};

// ============================================
// 6. GET FARMER PROFILE
// GET /api/farmer/profile
// ============================================

export const getProfile = async (req, res) => {
  try {
    const farmer = await getFarmerForUser(req.user.id);

    if (!farmer) {
      return res.status(404).json({
        message: 'Farmer profile not found.',
      });
    }

    res.json({
      ...farmer,
      memberNo: farmer.member_no,
      totalDelivered: Number(farmer.total_delivered),
      joinDate: farmer.join_date,
      email: req.user.email,
      smsOptIn: farmer.sms_opt_in === true,
    });

  } catch (error) {
    console.error('Get profile error:', error);

    res.status(500).json({
      message: 'Server error loading profile.',
    });
  }
};

// ============================================
// 7. UPDATE FARMER PROFILE
// PUT /api/farmer/profile
// ============================================

export const updateProfile = async (req, res) => {
  try {
    const farmer = await getFarmerForUser(req.user.id);

    if (!farmer) {
      return res.status(404).json({
        message: 'Farmer profile not found.',
      });
    }

    const { phone, location, name } = req.body;

    let formattedPhone = farmer.phone;

    if (phone) {
      formattedPhone = formatKenyanPhone(phone);

      if (!/^(2547|2541)\d{8}$/.test(formattedPhone || '')) {
        return res.status(400).json({
          message: 'Phone must be a valid 12-digit number starting with 2547 or 2541.',
        });
      }
    }

    if (name) {
      await pool.query(
        'UPDATE users SET name = $1 WHERE id = $2',
        [name, req.user.id]
      );
    }

    const result = await pool.query(
      `UPDATE farmers
       SET phone = COALESCE($1, phone),
           location = COALESCE($2, location),
           name = COALESCE($3, name)
       WHERE id = $4
       RETURNING *`,
      [formattedPhone, location, name, farmer.id]
    );

    const updated = result.rows[0];

    res.json({
      success: true,
      message: 'Profile updated successfully.',
      farmer: {
        ...updated,
        memberNo: updated.member_no,
        totalDelivered: Number(updated.total_delivered),
        joinDate: updated.join_date,
        email: req.user.email,
        smsOptIn: updated.sms_opt_in === true,
      },
    });

  } catch (error) {
    console.error('Update profile error:', error);

    res.status(500).json({
      message: 'Server error updating profile.',
    });
  }
};

// ============================================
// 8. ENABLE FARMER PROFILE
// POST /api/farmer/enable
// ============================================

export const enableFarmerProfile = async (req, res) => {
  const { phone, location, coffeeTrees } = req.body;

  if (!phone || !location) {
    return res.status(400).json({
      message: 'Phone and location are required.',
    });
  }

  const numTrees = Number(coffeeTrees);

  if (
    isNaN(numTrees) ||
    !Number.isInteger(numTrees) ||
    numTrees <= 0
  ) {
    return res.status(400).json({
      message: 'Number of coffee trees must be a positive integer.',
    });
  }

  const formattedPhone = formatKenyanPhone(phone);

  if (!/^(2547|2541)\d{8}$/.test(formattedPhone || '')) {
    return res.status(400).json({
      message: 'Phone must be a valid 12-digit number starting with 2547 or 2541.',
    });
  }

  try {
    const existing = await pool.query(
      'SELECT * FROM farmers WHERE user_id = $1',
      [req.user.id]
    );

    if (existing.rows.length > 0) {
      return res.status(409).json({
        message: 'You already have a farmer profile.',
        farmer: existing.rows[0],
      });
    }

    const memberNo = `KFCS-${String(100 + req.user.id).padStart(5, '0')}`;

    const result = await pool.query(
      `INSERT INTO farmers
        (user_id, member_no, name, phone, location, coffee_trees,
         total_delivered, status, sms_opt_in)
       VALUES ($1, $2, $3, $4, $5, $6, 0, 'Active', FALSE)
       RETURNING *`,
      [
        req.user.id,
        memberNo,
        req.user.name,
        formattedPhone,
        location.trim(),
        numTrees,
      ]
    );

    try {
      await pool.query(
        `INSERT INTO audit_logs
          (user_name, role, action, details, ip)
         VALUES ($1, $2, 'ENABLE_FARMER_PROFILE', $3, $4)`,
        [
          req.user.name || req.user.email,
          req.user.role,
          `Enabled farmer profile (${memberNo})`,
          req.ip || '127.0.0.1',
        ]
      );
    } catch (auditError) {
      console.error('Farmer profile audit log error:', auditError.message);
    }

    res.status(201).json({
      success: true,
      message: `You are now registered as a farmer (${memberNo}).`,
      farmer: {
        ...result.rows[0],
        smsOptIn: false,
      },
    });

  } catch (error) {
    console.error('Enable farmer profile error:', error);

    res.status(500).json({
      message: 'Server error.',
    });
  }
};

// ============================================
// 9. UPDATE SMS CONSENT
// PUT /api/farmer/sms-consent
// ============================================

export const updateSmsConsent = async (req, res) => {
  try {
    const farmer = await getFarmerForUser(req.user.id);

    if (!farmer) {
      return res.status(404).json({
        message: 'Farmer profile not found.',
      });
    }

    const { smsOptIn } = req.body;

    if (typeof smsOptIn !== 'boolean') {
      return res.status(400).json({
        message: 'smsOptIn must be true or false.',
      });
    }

    const result = await pool.query(
      `UPDATE farmers
       SET sms_opt_in = $1
       WHERE id = $2
       RETURNING id, name, phone, sms_opt_in`,
      [smsOptIn, farmer.id]
    );

    try {
      await pool.query(
        `INSERT INTO audit_logs
          (user_name, role, action, details, ip)
         VALUES ($1, $2, 'UPDATE_SMS_CONSENT', $3, $4)`,
        [
          req.user.name || req.user.email,
          req.user.role,
          `SMS notifications ${smsOptIn ? 'enabled' : 'disabled'} for ${farmer.member_no}`,
          req.ip || '127.0.0.1',
        ]
      );
    } catch (auditError) {
      console.error('SMS consent audit log error:', auditError.message);
    }

    return res.json({
      success: true,
      message: smsOptIn
        ? 'SMS notifications enabled successfully.'
        : 'SMS notifications disabled successfully.',
      smsOptIn: result.rows[0].sms_opt_in,
    });

  } catch (error) {
    console.error('Update SMS consent error:', error);

    return res.status(500).json({
      message: 'Server error updating SMS preferences.',
    });
  }
};

// ============================================
// 10. ADVANCE ELIGIBILITY
// GET /api/farmer/advances/eligibility
// ============================================

export const getAdvanceEligibility = async (req, res) => {
  try {
    const farmer = await getFarmerForUser(req.user.id);

    if (!farmer) {
      return res.status(404).json({
        message: 'Farmer profile not found.',
      });
    }

    const settingsRes = await pool.query(
      'SELECT advance_rate_per_kg FROM settings LIMIT 1'
    );

    const rate = Number(settingsRes.rows[0]?.advance_rate_per_kg || 30);

    const advanceRes = await pool.query(
      `SELECT
         COALESCE(SUM(CASE WHEN status IN ('Requested','Pending','Completed') THEN amount END), 0) AS total,
         COALESCE(SUM(CASE WHEN status = 'Completed' THEN amount END), 0) AS disbursed,
         COALESCE(SUM(CASE WHEN status = 'Pending' THEN amount END), 0) AS pending,
         COALESCE(SUM(CASE WHEN status = 'Requested' THEN amount END), 0) AS requested
       FROM transactions
       WHERE farmer_id = $1 AND type = 'Advance'`,
      [farmer.id]
    );

    const totalAdvanced = Number(advanceRes.rows[0].total);
    const disbursed = Number(advanceRes.rows[0].disbursed);
    const pending = Number(advanceRes.rows[0].pending);
    const requested = Number(advanceRes.rows[0].requested);

    const totalDelivered = Number(farmer.total_delivered || 0);
    const eligible = totalDelivered * rate;
    const available = Math.max(0, eligible - totalAdvanced);

    res.json({
      farmerId: farmer.id,
      farmerName: farmer.name,
      memberNo: farmer.member_no,
      totalDelivered,
      rate,
      eligible,
      totalAdvanced,
      disbursed,
      pending,
      requested,
      available,
    });

  } catch (error) {
    console.error('Advance eligibility error:', error);

    res.status(500).json({
      message: 'Server error.',
    });
  }
};

// ============================================
// 11. REQUEST ADVANCE
// POST /api/farmer/advances/request
// ============================================

export const requestAdvance = async (req, res) => {
  const { amount, purpose } = req.body;

  if (!amount || Number(amount) <= 0) {
    return res.status(400).json({
      message: 'Please enter a valid amount.',
    });
  }

  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const farmerRes = await client.query(
      'SELECT * FROM farmers WHERE user_id = $1',
      [req.user.id]
    );

    if (farmerRes.rows.length === 0) {
      await client.query('ROLLBACK');

      return res.status(404).json({
        message: 'Farmer profile not found.',
      });
    }

    const farmer = farmerRes.rows[0];

    const settingsRes = await client.query(
      'SELECT advance_rate_per_kg FROM settings LIMIT 1'
    );

    const rate = Number(settingsRes.rows[0]?.advance_rate_per_kg || 30);

    const advanceRes = await client.query(
      `SELECT COALESCE(SUM(amount), 0) AS total
       FROM transactions
       WHERE farmer_id = $1
         AND type = 'Advance'
         AND status IN ('Requested','Pending','Completed')`,
      [farmer.id]
    );

    const alreadyReserved = Number(advanceRes.rows[0].total);

    const totalDelivered = Number(farmer.total_delivered || 0);
    const eligible = totalDelivered * rate;
    const available = Math.max(0, eligible - alreadyReserved);

    const requestAmount = Number(amount);

    if (requestAmount > available) {
      await client.query('ROLLBACK');

      return res.status(400).json({
        message: `Amount exceeds your available balance of KES ${available.toLocaleString()}.`,
        available,
        eligible,
        alreadyReserved,
        rate,
      });
    }

    const txRes = await client.query(
      `INSERT INTO transactions
         (farmer_id, type, amount, description, status, requested_by)
       VALUES ($1, 'Advance', $2, $3, 'Requested', 'farmer')
       RETURNING *`,
      [
        farmer.id,
        requestAmount,
        purpose ? String(purpose).trim() : 'Advance request',
      ]
    );

    const tx = txRes.rows[0];

    await client.query(
      `INSERT INTO audit_logs
        (user_name, role, action, details, ip)
       VALUES ($1, $2, 'REQUEST_ADVANCE', $3, $4)`,
      [
        req.user.name || req.user.email,
        req.user.role,
        `Requested KES ${requestAmount.toLocaleString()} advance (${farmer.member_no})`,
        req.ip || '127.0.0.1',
      ]
    );

    await client.query('COMMIT');

    res.status(201).json({
      success: true,
      message: 'Advance request submitted. Awaiting CEO approval.',
      request: {
        id: tx.id,
        amount: Number(tx.amount),
        description: tx.description,
        status: tx.status,
        date: tx.date,
      },
      remainingAvailable: available - requestAmount,
    });

  } catch (error) {
    await client.query('ROLLBACK');

    console.error('Request advance error:', error);

    res.status(500).json({
      message: 'Server error submitting request.',
    });

  } finally {
    client.release();
  }
};

// ============================================
// 12. GET MY ADVANCES
// GET /api/farmer/advances
// ============================================

export const getMyAdvances = async (req, res) => {
  try {
    const farmer = await getFarmerForUser(req.user.id);

    if (!farmer) {
      return res.status(404).json({
        message: 'Farmer profile not found.',
      });
    }

    const result = await pool.query(
      `SELECT id, date, amount, description, status, requested_by,
              approved_at, rejection_reason
       FROM transactions
       WHERE farmer_id = $1 AND type = 'Advance'
       ORDER BY date DESC, id DESC`,
      [farmer.id]
    );

    res.json(result.rows.map((t) => ({
      id: t.id,
      date: t.date,
      amount: Number(t.amount),
      description: t.description,
      status: t.status,
      requestedBy: t.requested_by,
      approvedAt: t.approved_at,
      rejectionReason: t.rejection_reason,
    })));

  } catch (error) {
    console.error('Get my advances error:', error);

    res.status(500).json({
      message: 'Server error.',
    });
  }
};

// ============================================
// 13. GET PAYMENT DETAILS
// GET /api/farmer/payment-details
// ============================================

export const getPaymentDetails = async (req, res) => {
  try {
    const farmer = await getFarmerForUser(req.user.id);

    if (!farmer) {
      return res.status(404).json({
        message: 'Farmer profile not found.',
      });
    }

    res.json({
      mpesaNumber: farmer.mpesa_number || '',
      bankName: farmer.bank_name || '',
      bankAccountNo: farmer.bank_account_no || '',
      bankBranch: farmer.bank_branch || '',
      preferredPaymentMethod: farmer.preferred_payment_method || 'M-Pesa',
      paymentDetailsVerified: farmer.payment_details_verified || false,
    });

  } catch (error) {
    console.error('Get payment details error:', error);

    res.status(500).json({
      message: 'Server error.',
    });
  }
};

// ============================================
// 14. UPDATE PAYMENT DETAILS
// PUT /api/farmer/payment-details
// ============================================

export const updatePaymentDetails = async (req, res) => {
  try {
    const farmer = await getFarmerForUser(req.user.id);

    if (!farmer) {
      return res.status(404).json({
        message: 'Farmer profile not found.',
      });
    }

    const {
      mpesaNumber,
      bankName,
      bankAccountNo,
      bankBranch,
      preferredPaymentMethod,
    } = req.body;

    if (
      preferredPaymentMethod &&
      !['M-Pesa', 'Bank Transfer'].includes(preferredPaymentMethod)
    ) {
      return res.status(400).json({
        message: 'Preferred method must be M-Pesa or Bank Transfer.',
      });
    }

    let formattedMpesa = farmer.mpesa_number;

    if (mpesaNumber && mpesaNumber.trim()) {
      formattedMpesa = formatKenyanPhone(mpesaNumber);

      if (!/^(2547|2541)\d{8}$/.test(formattedMpesa || '')) {
        return res.status(400).json({
          message: 'M-Pesa number must be a valid 12-digit number starting with 2547 or 2541.',
        });
      }
    }

    const result = await pool.query(
      `UPDATE farmers
       SET mpesa_number = COALESCE($1, mpesa_number),
           bank_name = COALESCE($2, bank_name),
           bank_account_no = COALESCE($3, bank_account_no),
           bank_branch = COALESCE($4, bank_branch),
           preferred_payment_method = COALESCE($5, preferred_payment_method),
           payment_details_verified = FALSE
       WHERE id = $6
       RETURNING *`,
      [
        formattedMpesa || null,
        bankName || null,
        bankAccountNo || null,
        bankBranch || null,
        preferredPaymentMethod || null,
        farmer.id,
      ]
    );

    const updated = result.rows[0];

    await pool.query(
      `INSERT INTO audit_logs
        (user_name, role, action, details, ip)
       VALUES ($1, $2, 'UPDATE_PAYMENT_DETAILS', $3, $4)`,
      [
        req.user.name || req.user.email,
        req.user.role,
        `Updated payment details for ${farmer.member_no}`,
        req.ip || '127.0.0.1',
      ]
    );

    res.json({
      success: true,
      message: 'Payment details saved. They will be verified by staff.',
      paymentDetails: {
        mpesaNumber: updated.mpesa_number || '',
        bankName: updated.bank_name || '',
        bankAccountNo: updated.bank_account_no || '',
        bankBranch: updated.bank_branch || '',
        preferredPaymentMethod: updated.preferred_payment_method || 'M-Pesa',
        paymentDetailsVerified: updated.payment_details_verified || false,
      },
    });

  } catch (error) {
    console.error('Update payment details error:', error);

    res.status(500).json({
      message: 'Server error saving payment details.',
    });
  }
};

// ============================================
// 15. REQUEST FARM INPUTS
// POST /api/farmer/inputs/request
// ============================================

export const requestInput = async (req, res) => {
  const { inputType, quantity, unit, description } = req.body;

  if (!inputType || !quantity) {
    return res.status(400).json({
      message: 'Input type and quantity required.',
    });
  }

  try {
    const farmer = await getFarmerForUser(req.user.id);

    if (!farmer) {
      return res.status(404).json({
        message: 'Farmer profile not found.',
      });
    }

    await pool.query(
      `INSERT INTO inputs
        (farmer_id, input_type, description, quantity, unit, status, requested_by)
       VALUES ($1, $2, $3, $4, $5, 'Requested', 'farmer')`,
      [
        farmer.id,
        inputType,
        description || null,
        quantity,
        unit || 'unit',
      ]
    );

    res.status(201).json({
      success: true,
      message: 'Input request submitted for approval.',
    });

  } catch (error) {
    console.error('Request input error:', error);

    res.status(500).json({
      message: 'Server error.',
    });
  }
};

// ============================================
// 16. GET MY INPUTS
// GET /api/farmer/inputs
// ============================================

export const getMyInputs = async (req, res) => {
  try {
    const farmer = await getFarmerForUser(req.user.id);

    if (!farmer) {
      return res.status(404).json({
        message: 'Farmer profile not found.',
      });
    }

    const result = await pool.query(
      `SELECT id, input_type, description, quantity, unit, total_cost,
              status, date, upfront_amount, deducted_amount,
              upfront_payment_method
       FROM inputs
       WHERE farmer_id = $1
       ORDER BY date DESC`,
      [farmer.id]
    );

    res.json(result.rows);

  } catch (error) {
    console.error('Get my inputs error:', error);

    res.status(500).json({
      message: 'Server error.',
    });
  }
};

// ============================================
// 17. GET AVAILABLE INPUTS
// GET /api/farmer/inputs/inventory
// ============================================

export const getAvailableInputs = async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, name, unit, price
       FROM farm_inputs_inventory
       WHERE is_active = TRUE
       ORDER BY name`
    );

    res.json(result.rows);

  } catch (error) {
    console.error('Get available inputs error:', error);

    res.status(500).json({
      message: 'Server error.',
    });
  }
};
