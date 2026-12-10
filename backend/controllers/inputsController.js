
import pool from '../config/pool.js';

const mapInputRow = (r) => ({
  id: r.id,
  farmerId: r.farmer_id,
  farmerName: r.farmer_name,
  memberNo: r.member_no,
  inputType: r.input_type,
  description: r.description,
  quantity: Number(r.quantity),
  unit: r.unit,
  unitCost: Number(r.unit_cost),
  totalCost: Number(r.total_cost),
  date: r.date,
  status: r.status,
  requestedBy: r.requested_by,
  upfrontPercentage: Number(r.upfront_percentage || 0),
  upfrontAmount: Number(r.upfront_amount || 0),
  deductedAmount: Number(r.deducted_amount || 0),
  upfrontPaymentMethod: r.upfront_payment_method,
  upfrontPaymentReference: r.upfront_payment_reference,
  upfrontPaymentStatus: r.upfront_payment_status || 'Pending',
  mpesaCheckoutId: r.mpesa_checkout_id || null,
  mpesaReceipt: r.mpesa_receipt || null,
  defaultPrice:
    r.inventory_price != null ? Number(r.inventory_price) : null,
});

const queryInputs = async (whereClause = '', params = []) => {
  const result = await pool.query(
    `SELECT
        i.*,
        f.name AS farmer_name,
        f.member_no,
        inv.price AS inventory_price
     FROM inputs i
     JOIN farmers f ON f.id = i.farmer_id
     LEFT JOIN farm_inputs_inventory inv
       ON (
         inv.name ILIKE '%' || i.input_type || '%'
         OR i.input_type ILIKE '%' || inv.name || '%'
       )
       AND inv.is_active = TRUE
     ${whereClause}
     ORDER BY i.date DESC, i.id DESC`,
    params
  );

  return result.rows.map(mapInputRow);
};

// ============================================
// GET /api/staff/inputs
// GET ALL FARM INPUT REQUESTS
// ============================================
export const getAllInputs = async (req, res) => {
  try {
    res.json(await queryInputs());
  } catch (error) {
    console.error('Get inputs error:', error);

    res.status(500).json({
      message: 'Server error loading inputs.',
    });
  }
};

// ============================================
// GET /api/staff/inputs/filtered
// GET INPUTS FILTERED BY DATE RANGE
// ============================================
export const getFilteredInputs = async (req, res) => {
  const { range = 'yearly' } = req.query;

  const intervals = {
    daily: '1 day',
    weekly: '7 days',
    monthly: '1 month',
    yearly: '1 year',
  };
  const interval = intervals[range] || '1 year';

  try {
    res.json(
      await queryInputs('WHERE i.date >= NOW() - $1::interval', [interval])
    );
  } catch (error) {
    console.error('Get filtered inputs error:', error);

    res.status(500).json({
      message: 'Server error loading filtered inputs.',
    });
  }
};

// ============================================
// GET /api/staff/inputs/count
// GET PENDING INPUT REQUEST COUNT
// ============================================
export const getPendingInputsCount = async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT COUNT(*)
       FROM inputs
       WHERE status = 'Requested'`
    );

    res.json({
      count: Number(result.rows[0].count),
    });
  } catch (error) {
    console.error('Pending inputs count error:', error);

    res.status(500).json({
      message: 'Server error loading pending inputs count.',
    });
  }
};

// ============================================
// PUT /api/staff/inputs/:id/status
// APPROVE OR REJECT INPUT REQUEST
// ============================================
export const updateInputStatus = async (req, res) => {
  const { id } = req.params;
  const { status } = req.body;

  if (!['Approved', 'Rejected'].includes(status)) {
    return res.status(400).json({
      message: 'Invalid status.',
    });
  }

  try {
    const result = await pool.query(
      `UPDATE inputs
       SET status = $1
       WHERE id = $2
         AND status = 'Requested'
       RETURNING *`,
      [status, id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        message: 'Request not found or already processed.',
      });
    }

    return res.json({
      success: true,
      message: `Request ${status.toLowerCase()} successfully.`,
    });
  } catch (error) {
    console.error('Update input status error:', error);

    return res.status(500).json({
      message: 'Server error updating input status.',
    });
  }
};

// ============================================
// POST /api/staff/inputs/:id/issue
// ISSUE APPROVED INPUT TO FARMER
// ============================================
export const issueInput = async (req, res) => {
  const { id } = req.params;
  const {
    unitCost,
    upfrontPercentage,
    paymentMethod,
    reference,
  } = req.body;

  const cost = Number(unitCost);
  const upPercent = Number(upfrontPercentage);

  const allowedMethods = [
    'Cash',
    'M-Pesa STK',
    'M-Pesa Code',
    'Bank Transfer',
  ];

  if (!Number.isFinite(cost) || cost <= 0) {
    return res.status(400).json({
      message: 'Enter a valid unit cost.',
    });
  }

  if (
    !Number.isFinite(upPercent) ||
    upPercent < 0 ||
    upPercent > 100
  ) {
    return res.status(400).json({
      message: 'Upfront percentage must be between 0 and 100.',
    });
  }

  if (!allowedMethods.includes(paymentMethod)) {
    return res.status(400).json({
      message: 'Select a valid payment method.',
    });
  }

  if (
    upPercent > 0 &&
    paymentMethod !== 'Cash' &&
    !String(reference || '').trim() &&
    paymentMethod !== 'M-Pesa STK'
  ) {
    return res.status(400).json({
      message: 'Enter the payment reference.',
    });
  }

  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // Lock the approved input against duplicate issuing.
    const inputResult = await client.query(
      `SELECT *
       FROM inputs
       WHERE id = $1
         AND status = 'Approved'
       FOR UPDATE`,
      [id]
    );

    if (inputResult.rows.length === 0) {
      await client.query('ROLLBACK');

      return res.status(404).json({
        message: 'Input not found or not approved.',
      });
    }

    const input = inputResult.rows[0];

    const total = Number(
      (Number(input.quantity) * cost).toFixed(2)
    );

    const rawUpfront = total * (upPercent / 100);
    const upfrontAmount =
      paymentMethod === 'M-Pesa STK'
        ? Math.round(rawUpfront)
        : Number(rawUpfront.toFixed(2));

    const deductedAmount = Number(
      (total - upfrontAmount).toFixed(2)
    );

    let upfrontStatus = 'Not Required';
    let transactionStatus = null;

    if (upfrontAmount > 0) {
      if (paymentMethod === 'Cash') {
        upfrontStatus = 'Paid';
        transactionStatus = 'Completed';
      } else {
        upfrontStatus = 'Pending';
        transactionStatus = 'Pending';
      }
    }

    // 1. Update input details.
    const updatedInput = await client.query(
      `UPDATE inputs
       SET status = 'Issued',
           unit_cost = $1,
           total_cost = $2,
           upfront_percentage = $3,
           upfront_amount = $4,
           deducted_amount = $5,
           upfront_payment_method = $6,
           upfront_payment_reference = $7,
           upfront_payment_status = $8,
           date = CURRENT_DATE
       WHERE id = $9
       RETURNING *`,
      [
        cost,
        total,
        upPercent,
        upfrontAmount,
        deductedAmount,
        paymentMethod,
        reference?.trim() || null,
        upfrontStatus,
        id,
      ]
    );

    // 2. Record upfront payment.
    // STK and other non-cash methods remain Pending.
    if (upfrontAmount > 0) {
      await client.query(
        `INSERT INTO transactions (
           farmer_id,
           type,
           amount,
           description,
           status,
           input_id,
           requested_by,
           payment_method,
           reference
         )
         VALUES ($1, 'Payment', $2, $3, $4, $5, 'staff', $6, $7)`,
        [
          input.farmer_id,
          upfrontAmount,
          `Upfront (${upPercent}%) for ${input.quantity} ${input.unit} ${input.input_type}`,
          transactionStatus,
          id,
          paymentMethod,
          reference?.trim() || null,
        ]
      );
    }

    // 3. Record remaining deduction.
    if (deductedAmount > 0) {
      await client.query(
        `INSERT INTO transactions (
           farmer_id,
           type,
           amount,
           description,
           status,
           input_id,
           requested_by
         )
         VALUES ($1, 'Deduction', $2, $3, 'Completed', $4, 'staff')`,
        [
          input.farmer_id,
          deductedAmount,
          `Deduction for ${input.quantity} ${input.unit} ${input.input_type}`,
          id,
        ]
      );
    }

    await client.query('COMMIT');

    return res.json({
      success: true,
      message: 'Input issued and financial details saved.',
      input: {
        id: updatedInput.rows[0].id,
        farmerId: updatedInput.rows[0].farmer_id,
        totalCost: Number(updatedInput.rows[0].total_cost),
        upfrontAmount: Number(updatedInput.rows[0].upfront_amount),
        deductedAmount: Number(updatedInput.rows[0].deducted_amount),
        upfrontPaymentMethod:
          updatedInput.rows[0].upfront_payment_method,
        upfrontPaymentStatus:
          updatedInput.rows[0].upfront_payment_status,
      },
    });
  } catch (error) {
    await client.query('ROLLBACK');

    console.error('Issue input error:', error);

    return res.status(500).json({
      message: 'Server error issuing input.',
    });
  } finally {
    client.release();
  }
};

// ============================================
// POST /api/staff/inputs
// DIRECT INPUT ENTRY
// ============================================
export const recordInput = async (req, res) => {
  const {
    farmerId,
    inputType,
    description,
    quantity,
    unit,
    unitCost,
  } = req.body;

  const qty = Number(quantity);
  const cost = Number(unitCost || 0);

  if (
    !farmerId ||
    !inputType ||
    !Number.isFinite(qty) ||
    qty <= 0 ||
    !Number.isFinite(cost) ||
    cost < 0
  ) {
    return res.status(400).json({
      message: 'Provide valid farmer, input type, quantity and cost.',
    });
  }

  try {
    const farmerResult = await pool.query(
      `SELECT id FROM farmers WHERE id = $1`,
      [farmerId]
    );

    if (farmerResult.rows.length === 0) {
      return res.status(404).json({
        message: 'Farmer not found.',
      });
    }

    const result = await pool.query(
      `INSERT INTO inputs (
         farmer_id,
         input_type,
         description,
         quantity,
         unit,
         unit_cost,
         total_cost,
         status,
         requested_by
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'Issued', 'staff')
       RETURNING *`,
      [
        farmerId,
        inputType.trim(),
        description || null,
        qty,
        unit || 'unit',
        cost,
        Number((qty * cost).toFixed(2)),
      ]
    );

    return res.status(201).json({
      success: true,
      message: 'Input recorded successfully.',
      input: result.rows[0],
    });
  } catch (error) {
    console.error('Record input error:', error);

    return res.status(500).json({
      message: 'Server error recording input.',
    });
  }
};
