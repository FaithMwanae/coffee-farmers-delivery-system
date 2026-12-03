import pool from '../config/pool.js';

// ============================================
// GET /api/staff/dashboard
// ============================================
export const getDashboard = async (req, res) => {
  try {
    const today = new Date().toISOString().split('T')[0];

    const todayRes = await pool.query(
      `SELECT COALESCE(SUM(weight), 0) AS total, COUNT(*) AS count
       FROM deliveries WHERE date = $1 AND status = 'Processed'`,
      [today]
    );

    const farmersRes = await pool.query('SELECT COUNT(*) FROM farmers');

    const recentRes = await pool.query(
      `SELECT d.*, f.name AS farmer_name, f.member_no
       FROM deliveries d
       JOIN farmers f ON f.id = d.farmer_id
       ORDER BY d.date DESC, d.id DESC
       LIMIT 5`
    );

    res.json({
      todayIntake: Number(todayRes.rows[0].total),
      todayFarmers: Number(todayRes.rows[0].count),
      pendingPayments: Number(farmersRes.rows[0].count),
      totalFarmers: Number(farmersRes.rows[0].count),
      season: '2026',
      recentDeliveries: recentRes.rows.map((d) => ({
        id: d.id,
        receipt: d.receipt_no,
        receipt_no: d.receipt_no,
        farmerName: d.farmer_name,
        farmer_name: d.farmer_name,
        memberNo: d.member_no,
        member_no: d.member_no,
        weight: Number(d.weight),
        date: d.date,
        quality: d.quality,
        status: d.status,
      })),
    });
  } catch (error) {
    console.error('Staff dashboard error:', error);
    res.status(500).json({ message: 'Server error loading dashboard.' });
  }
};

// ============================================
// GET /api/staff/deliveries
// ============================================
export const getAllDeliveries = async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT d.*, f.name AS farmer_name, f.member_no
       FROM deliveries d
       JOIN farmers f ON f.id = d.farmer_id
       ORDER BY d.date DESC, d.id DESC`
    );

    const mapped = result.rows.map((d) => ({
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

    res.json(mapped);
  } catch (error) {
    console.error('Get deliveries error:', error);
    res.status(500).json({ message: 'Server error loading deliveries.' });
  }
};

// ============================================
// POST /api/staff/deliveries (UPDATED WITH BULLETPROOF QUALITY CONTROL)
// ============================================
export const recordDelivery = async (req, res) => {
  const { farmerId, weight, quality, notes } = req.body;

  if (!farmerId || !weight) {
    return res.status(400).json({ message: 'Farmer ID and weight are required.' });
  }

  if (Number(weight) <= 0) {
    return res.status(400).json({ message: 'Weight must be greater than zero.' });
  }

  // ⭐ BULLETPROOF QUALITY CONTROL
  const normalizedQuality = (quality || '').toLowerCase().trim();
  
  const isRejected = 
    normalizedQuality.includes('unripe') || 
    normalizedQuality.includes('overripe') || 
    normalizedQuality.includes('fermented') || 
    normalizedQuality.includes('poor');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const farmerRes = await client.query(
      'SELECT * FROM farmers WHERE id = $1',
      [farmerId]
    );
    if (farmerRes.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Farmer not found.' });
    }
    const farmer = farmerRes.rows[0];

    const lastRes = await client.query(
      `SELECT receipt_no FROM deliveries WHERE receipt_no IS NOT NULL ORDER BY id DESC LIMIT 1`
    );
    let nextNo = 481;
    if (lastRes.rows.length > 0) {
      const match = lastRes.rows[0].receipt_no.match(/(\d+)$/);
      if (match) nextNo = parseInt(match[1]) + 1;
    }
    const receiptNo = `KAL-2026-${String(nextNo).padStart(4, '0')}`;

    const deliveryRes = await client.query(
      `INSERT INTO deliveries (farmer_id, weight, receipt_no, quality, notes, status)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [farmerId, weight, receiptNo, quality || 'Good', notes || '', isRejected ? 'Rejected' : 'Processed']
    );

    let cumulative = Number(farmer.total_delivered || 0);
    if (!isRejected) {
      const updatedFarmer = await client.query(
        `UPDATE farmers
         SET total_delivered = total_delivered + $1
         WHERE id = $2
         RETURNING *`,
        [weight, farmerId]
      );
      cumulative = Number(updatedFarmer.rows[0].total_delivered);
    }

    await client.query(
      `INSERT INTO audit_logs (user_name, role, action, details, ip)
       VALUES ($1, $2, 'RECORD_DELIVERY', $3, $4)`,
      [
        req.user.name || req.user.email,
        req.user.role,
        isRejected 
          ? `REJECTED ${weight} kg for ${farmer.name} (${receiptNo}) - Reason: ${quality}` 
          : `Accepted ${weight} kg for ${farmer.name} (${receiptNo})`,
        req.ip || '127.0.0.1',
      ]
    );

    await client.query('COMMIT');

    const savedDelivery = deliveryRes.rows[0];

    res.status(201).json({
      success: true,
      isRejected,
      message: isRejected 
        ? `Delivery REJECTED for ${farmer.name}. Coffee quality is unacceptable.` 
        : `Delivery recorded for ${farmer.name}`,
      delivery: {
        id: savedDelivery.id,
        farmerId: savedDelivery.farmer_id,
        farmerName: farmer.name,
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
    });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Record delivery error:', error);
    res.status(500).json({ message: 'Server error recording delivery.' });
  } finally {
    client.release();
  }
};

// ============================================
// GET /api/staff/farmers
// ============================================
export const getAllFarmers = async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT
        f.*,
        u.email,
        u.status AS user_status
       FROM farmers f
       LEFT JOIN users u ON u.id = f.user_id
       ORDER BY f.id`
    );

    const mapped = result.rows.map((f) => ({
      id: f.id,
      userId: f.user_id,
      memberNo: f.member_no,
      member_no: f.member_no,
      name: f.name,
      phone: f.phone,
      location: f.location,
      coffeeTrees: f.coffee_trees,
      coffee_trees: f.coffee_trees,
      totalDelivered: Number(f.total_delivered),
      total_delivered: Number(f.total_delivered),
      status: f.status,
      joinDate: f.join_date,
      join_date: f.join_date,
      email: f.email,
    }));

    res.json(mapped);
  } catch (error) {
    console.error('Get farmers error:', error);
    res.status(500).json({ message: 'Server error loading farmers.' });
  }
};

// ============================================
// GET /api/staff/farmers/:id/advance-info
// ============================================
export const getFarmerAdvanceInfo = async (req, res) => {
  const farmerId = Number(req.params.id);

  try {
    const farmerRes = await pool.query(
      'SELECT id, name, member_no, total_delivered FROM farmers WHERE id = $1',
      [farmerId]
    );
    if (farmerRes.rows.length === 0) {
      return res.status(404).json({ message: 'Farmer not found.' });
    }
    const farmer = farmerRes.rows[0];

    const settingsRes = await pool.query(
      'SELECT advance_rate_per_kg FROM settings LIMIT 1'
    );
    const rate = Number(settingsRes.rows[0]?.advance_rate_per_kg || 30);

    const advanceRes = await pool.query(
      `SELECT
         COALESCE(SUM(CASE WHEN status IN ('Requested','Pending','Completed') THEN amount END), 0) AS total,
         COALESCE(SUM(CASE WHEN status = 'Completed' THEN amount END), 0) AS approved,
         COALESCE(SUM(CASE WHEN status = 'Pending' THEN amount END), 0) AS pending,
         COALESCE(SUM(CASE WHEN status = 'Requested' THEN amount END), 0) AS requested
       FROM transactions
       WHERE farmer_id = $1 AND type = 'Advance'`,
      [farmerId]
    );

    const totalAdvanced = Number(advanceRes.rows[0].total);
    const approvedAdvanced = Number(advanceRes.rows[0].approved);
    const pendingAdvanced = Number(advanceRes.rows[0].pending);
    const requestedAdvanced = Number(advanceRes.rows[0].requested);

    const totalDelivered = Number(farmer.total_delivered);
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
      approvedAdvanced,
      pendingAdvanced,
      requestedAdvanced,
      available,
    });
  } catch (error) {
    console.error('Get advance info error:', error);
    res.status(500).json({ message: 'Server error.' });
  }
};

// ============================================
// POST /api/staff/farmers
// ============================================
export const registerFarmer = async (req, res) => {
  const { name, email, phone, location, coffeeTrees, password } = req.body;

  if (!name || !email || !phone || !location || !password) {
    return res.status(400).json({
      message: 'Name, email, phone, location, and password are required.',
    });
  }

  if (password.length < 6) {
    return res.status(400).json({ message: 'Password must be at least 6 characters.' });
  }

  const cleanEmail = email.toLowerCase().trim();
  const cleanName = name.trim();

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const exists = await client.query(
      'SELECT id FROM users WHERE LOWER(email) = $1',
      [cleanEmail]
    );
    if (exists.rows.length > 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ message: 'Email already registered.' });
    }

    const userRes = await client.query(
      `INSERT INTO users (name, email, password, role, status)
       VALUES ($1, $2, $3, 'farmer', 'Active')
       RETURNING *`,
      [cleanName, cleanEmail, password]
    );
    const newUser = userRes.rows[0];

    const countRes = await client.query('SELECT COUNT(*) FROM farmers');
    const nextNum = 100 + Number(countRes.rows[0].count) + 1;
    const memberNo = `KFCS-${String(nextNum).padStart(5, '0')}`;

    const farmerRes = await client.query(
      `INSERT INTO farmers
        (user_id, member_no, name, phone, location, total_delivered, status)
       VALUES ($1, $2, $3, $4, $5, 0, 'Active')
       RETURNING *`,
      [newUser.id, memberNo, cleanName, phone.trim(), location.trim()]
    );
    const newFarmer = farmerRes.rows[0];

    await client.query(
      `INSERT INTO audit_logs (user_name, role, action, details, ip)
       VALUES ($1, $2, 'REGISTER_FARMER', $3, $4)`,
      [
        req.user.name || req.user.email,
        req.user.role,
        `Registered farmer ${cleanName} (${memberNo})`,
        req.ip || '127.0.0.1',
      ]
    );

    await client.query('COMMIT');

    res.status(201).json({
      success: true,
      message: `Farmer ${cleanName} registered as ${memberNo}`,
      farmer: {
        id: newFarmer.id,
        userId: newFarmer.user_id,
        memberNo: newFarmer.member_no,
        member_no: newFarmer.member_no,
        name: newFarmer.name,
        phone: newFarmer.phone,
        location: newFarmer.location,
        totalDelivered: 0,
        status: newFarmer.status,
        joinDate: newFarmer.join_date,
        join_date: newFarmer.join_date,
        email: cleanEmail,
      },
      user: {
        id: newUser.id,
        name: newUser.name,
        email: newUser.email,
        role: newUser.role,
      },
    });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Register farmer error:', error);
    res.status(500).json({ message: 'Server error registering farmer.' });
  } finally {
    client.release();
  }
};

// ============================================
// GET /api/staff/transactions (WITH DATE FILTER)
// ============================================
export const getAllTransactions = async (req, res) => {
  const { startDate, endDate } = req.query;

  try {
    let query = `
      SELECT t.*, f.name AS farmer_name, f.member_no
      FROM transactions t
      JOIN farmers f ON f.id = t.farmer_id
    `;
    const values = [];

    // Add date filters if provided
    if (startDate && endDate) {
      query += ` WHERE t.date >= $1 AND t.date <= $2`;
      values.push(startDate, endDate);
    }

    query += ` ORDER BY t.date DESC, t.id DESC`;

    const result = await pool.query(query, values);

    const mapped = result.rows.map((t) => ({
      id: t.id,
      farmerId: t.farmer_id,
      farmerName: t.farmer_name,
      farmer_name: t.farmer_name,
      memberNo: t.member_no,
      member_no: t.member_no,
      date: t.date,
      type: t.type,
      amount: Number(t.amount),
      description: t.description,
      status: t.status,
      paymentMethod: t.payment_method,
      reference: t.reference,
      requestedBy: t.requested_by,
      approvedAt: t.approved_at,
      rejectionReason: t.rejection_reason,
    }));

    res.json(mapped);
  } catch (error) {
    console.error('Get transactions error:', error);
    res.status(500).json({ message: 'Server error loading transactions.' });
  }
};

// ============================================
// POST /api/staff/transactions
// ============================================
export const recordTransaction = async (req, res) => {
  const { farmerId, type, amount, description } = req.body;

  if (!farmerId || !type || !amount || !description) {
    return res.status(400).json({ message: 'All fields are required.' });
  }

  if (!['Advance', 'Deduction', 'Payment'].includes(type)) {
    return res.status(400).json({ message: 'Invalid transaction type.' });
  }

  if (Number(amount) <= 0) {
    return res.status(400).json({ message: 'Amount must be greater than zero.' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const farmerRes = await client.query(
      'SELECT * FROM farmers WHERE id = $1',
      [farmerId]
    );
    if (farmerRes.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Farmer not found.' });
    }
    const farmer = farmerRes.rows[0];

    if (type === 'Advance') {
      const settingsRes = await client.query(
        'SELECT advance_rate_per_kg FROM settings LIMIT 1'
      );
      const rate = Number(settingsRes.rows[0]?.advance_rate_per_kg || 30);

      const advRes = await client.query(
        `SELECT COALESCE(SUM(amount), 0) AS total
         FROM transactions
         WHERE farmer_id = $1 AND type = 'Advance'
           AND status IN ('Requested','Pending','Completed')`,
        [farmerId]
      );
      const alreadyAdvanced = Number(advRes.rows[0].total);

      const eligible = Number(farmer.total_delivered) * rate;
      const available = Math.max(0, eligible - alreadyAdvanced);

      if (Number(amount) > available) {
        await client.query('ROLLBACK');
        return res.status(400).json({
          message: `Advance exceeds eligibility. Available: KES ${available.toLocaleString()} (delivered ${farmer.total_delivered} kg × KES ${rate}/kg − already advanced KES ${alreadyAdvanced.toLocaleString()}).`,
          available,
          eligible,
          alreadyAdvanced,
          rate,
        });
      }
    }

    const initialStatus = type === 'Advance' ? 'Pending' : 'Completed';

    const result = await client.query(
      `INSERT INTO transactions
         (farmer_id, type, amount, description, status, requested_by)
       VALUES ($1, $2, $3, $4, $5, 'staff')
       RETURNING *`,
      [farmerId, type, amount, description, initialStatus]
    );
    const tx = result.rows[0];

    await client.query(
      `INSERT INTO audit_logs (user_name, role, action, details, ip)
       VALUES ($1, $2, 'RECORD_TRANSACTION', $3, $4)`,
      [
        req.user.name || req.user.email,
        req.user.role,
        `${type} of KES ${amount} for ${farmer.name} (${initialStatus})`,
        req.ip || '127.0.0.1',
      ]
    );

    await client.query('COMMIT');

    res.status(201).json({
      success: true,
      message:
        type === 'Advance'
          ? 'Advance recorded — pending CEO approval.'
          : 'Transaction recorded.',
      transaction: {
        id: tx.id,
        farmerId: tx.farmer_id,
        farmerName: farmer.name,
        farmer_name: farmer.name,
        memberNo: farmer.member_no,
        member_no: farmer.member_no,
        date: tx.date,
        type: tx.type,
        amount: Number(tx.amount),
        description: tx.description,
        status: tx.status,
      },
    });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Record transaction error:', error);
    res.status(500).json({ message: 'Server error recording transaction.' });
  } finally {
    client.release();
  }
};

// ============================================
// GET /api/staff/payments
// ============================================
export const getPaymentSchedule = async (req, res) => {
  try {
    const settingsRes = await pool.query('SELECT rate_per_kg FROM settings LIMIT 1');
    const rate = Number(settingsRes.rows[0]?.rate_per_kg || 80);
    const currentYear = new Date().getFullYear();

    const result = await pool.query(
      `SELECT
        f.id,
        f.member_no,
        f.name AS farmer_name,
        f.phone,
        f.total_delivered,
        COALESCE(SUM(CASE WHEN t.type = 'Advance' AND t.status = 'Completed' THEN t.amount END), 0) AS advances,
        COALESCE(SUM(CASE WHEN t.type = 'Deduction' AND t.status = 'Completed' THEN t.amount END), 0) AS deductions,
        COALESCE(SUM(CASE WHEN t.type = 'Payment' AND t.status = 'Completed' THEN t.amount END), 0) AS payments,
        COALESCE(SUM(
          CASE WHEN t.type = 'Payment' AND t.status = 'Completed'
                    AND EXTRACT(YEAR FROM t.date) = $1
               THEN t.amount END
        ), 0) AS paid_this_year
       FROM farmers f
       LEFT JOIN transactions t ON t.farmer_id = f.id
       GROUP BY f.id
       ORDER BY f.member_no`,
      [currentYear]
    );

    const schedule = result.rows.map((row) => {
      const gross = Number(row.total_delivered) * rate;
      const advances = Number(row.advances);
      const deductions = Number(row.deductions);
      const payments = Number(row.payments);
      const paidThisYear = Number(row.paid_this_year);
      const net = gross - advances - deductions - payments;

      return {
        id: row.id,
        farmerId: row.id,
        memberNo: row.member_no,
        farmerName: row.farmer_name,
        phone: row.phone,
        totalWeight: Number(row.total_delivered),
        rate,
        gross,
        advances,
        deductions,
        payments,
        net,
        status: paidThisYear > 0 ? 'Released' : 'Pending',
        season: currentYear,
      };
    });

    res.json(schedule);
  } catch (error) {
    console.error('Payment schedule error:', error);
    res.status(500).json({ message: 'Server error loading payment schedule.' });
  }
};

// ============================================
// GET /api/staff/payments/released
// ============================================
export const getReleasedPayments = async (req, res) => {
  try {
    const year = Number(req.query.season) || new Date().getFullYear();

    const result = await pool.query(
      `SELECT
         t.id,
         t.farmer_id,
         t.amount,
         t.date,
         t.payment_method,
         t.reference,
         t.approved_at,
         f.member_no,
         f.name AS farmer_name,
         f.phone,
         u.name AS released_by_name
       FROM transactions t
       JOIN farmers f ON f.id = t.farmer_id
       LEFT JOIN users u ON u.id = t.approved_by
       WHERE t.type = 'Payment'
         AND t.status = 'Completed'
         AND EXTRACT(YEAR FROM t.date) = $1
       ORDER BY t.date DESC, t.id DESC`,
      [year]
    );

    res.json(
      result.rows.map((r) => ({
        id: r.id,
        farmerId: r.farmer_id,
        farmerName: r.farmer_name,
        memberNo: r.member_no,
        phone: r.phone,
        amount: Number(r.amount),
        date: r.date,
        method: r.payment_method,
        reference: r.reference,
        releasedBy: r.released_by_name,
        approvedAt: r.approved_at,
        season: year,
      }))
    );
  } catch (error) {
    console.error('Released payments error:', error);
    res.status(500).json({ message: 'Server error.' });
  }
};

// ============================================
// GET /api/staff/reports/summary
// ============================================
export const getReportSummary = async (req, res) => {
  try {
    const [farmersRes, deliveriesRes, txRes] = await Promise.all([
      pool.query('SELECT COUNT(*) FROM farmers'),
      pool.query("SELECT COALESCE(SUM(weight), 0) AS total FROM deliveries WHERE status = 'Processed'"),
      pool.query('SELECT COUNT(*) FROM transactions'),
    ]);

    res.json({
      totalFarmers: Number(farmersRes.rows[0].count),
      totalWeight: Number(deliveriesRes.rows[0].total),
      totalTransactions: Number(txRes.rows[0].count),
      pendingPayments: Number(farmersRes.rows[0].count),
    });
  } catch (error) {
    console.error('Report summary error:', error);
    res.status(500).json({ message: 'Server error loading report summary.' });
  }
};

// ============================================
// GET /api/staff/charts (UPDATED WITH RANGE)
// ============================================
export const getChartData = async (req, res) => {
  const { range = 'weekly' } = req.query;

  try {
    let interval = '8 weeks';
    let dateFormat = 'DD Mon';
    let groupBy = "DATE_TRUNC('week', date)";

    if (range === 'monthly') {
      interval = '12 months';
      dateFormat = 'Mon YYYY';
      groupBy = "DATE_TRUNC('month', date)";
    } else if (range === 'yearly') {
      interval = '5 years';
      dateFormat = 'YYYY';
      groupBy = "DATE_TRUNC('year', date)";
    } else if (range === 'season') {
      interval = '1 year';
      dateFormat = 'Mon YYYY';
      groupBy = "DATE_TRUNC('month', date)";
    }

    const intakeQuery = `
      SELECT
        TO_CHAR(${groupBy}, '${dateFormat}') AS label,
        SUM(weight) AS weight
      FROM deliveries
      WHERE date >= NOW() - INTERVAL '${interval}' AND status = 'Processed'
      GROUP BY ${groupBy}
      ORDER BY ${groupBy}
    `;

    const weeklyIntake = await pool.query(intakeQuery);

    const topFarmers = await pool.query(`
      SELECT name, total_delivered AS weight
      FROM farmers
      ORDER BY total_delivered DESC
      LIMIT 5
    `);

    res.json({
      labels: weeklyIntake.rows.map((r) => r.label),
      values: weeklyIntake.rows.map((r) => Number(r.weight)),
      topFarmers: topFarmers.rows.map((r) => ({
        name: r.name,
        weight: Number(r.weight),
      })),
    });
  } catch (error) {
    console.error('Staff charts error:', error);
    res.status(500).json({ message: 'Server error loading chart data.' });
  }
};

// ============================================
// GET /api/staff/reports/delivery-by-farmer (UPDATED WITH TIME FILTER)
// ============================================
export const getDeliveryReportByFarmer = async (req, res) => {
  const { range = 'all' } = req.query;

  try {
    // Build the date filter based on the requested range
    let dateFilter = '';
    if (range === 'daily') dateFilter = `AND d.date >= NOW() - INTERVAL '1 day'`;
    else if (range === 'weekly') dateFilter = `AND d.date >= NOW() - INTERVAL '7 days'`;
    else if (range === 'monthly') dateFilter = `AND d.date >= NOW() - INTERVAL '1 month'`;
    else if (range === 'yearly') dateFilter = `AND d.date >= NOW() - INTERVAL '1 year'`;
    // 'all' requires no date filter

    const result = await pool.query(`
      SELECT 
        f.member_no,
        f.name AS farmer_name,
        f.phone,
        COUNT(CASE WHEN d.status = 'Processed' ${dateFilter} THEN 1 END) AS total_deliveries,
        COALESCE(SUM(CASE WHEN d.status = 'Processed' ${dateFilter} THEN d.weight ELSE 0 END), 0) AS total_weight,
        MAX(CASE WHEN d.status = 'Processed' ${dateFilter} THEN d.date END) AS last_delivery_date
      FROM farmers f
      LEFT JOIN deliveries d ON d.farmer_id = f.id
      GROUP BY f.id, f.member_no, f.name, f.phone
      ORDER BY total_weight DESC
    `);

    res.json(result.rows.map(r => ({
      memberNo: r.member_no,
      farmerName: r.farmer_name,
      phone: r.phone,
      totalDeliveries: Number(r.total_deliveries),
      totalWeight: Number(r.total_weight),
      lastDeliveryDate: r.last_delivery_date,
    })));
  } catch (error) {
    console.error('Delivery report error:', error);
    res.status(500).json({ message: 'Server error.' });
  }
};

// ============================================
// GET /api/staff/payments/grouped
// ============================================
export const getPaymentsGrouped = async (req, res) => {
  try {
    const groupBy = req.query.groupBy === 'method' ? 'method' : 'bank';
    const currentYear = new Date().getFullYear();

    const result = await pool.query(
      `SELECT
        f.id,
        f.member_no,
        f.name,
        f.phone,
        f.mpesa_number,
        f.bank_name,
        f.bank_account_no,
        f.bank_branch,
        f.preferred_payment_method,
        f.total_delivered,
        (SELECT rate_per_kg FROM settings LIMIT 1) AS rate,
        COALESCE(SUM(CASE WHEN t.type = 'Advance' AND t.status = 'Completed' THEN t.amount END), 0) AS advances,
        COALESCE(SUM(CASE WHEN t.type = 'Deduction' AND t.status = 'Completed' THEN t.amount END), 0) AS deductions,
        COALESCE(SUM(CASE WHEN t.type = 'Payment' AND t.status = 'Completed' THEN t.amount END), 0) AS payments,
        COALESCE(SUM(
          CASE WHEN t.type = 'Payment' AND t.status = 'Completed'
                    AND EXTRACT(YEAR FROM t.date) = $1
               THEN t.amount END
        ), 0) AS paid_this_year
       FROM farmers f
       LEFT JOIN transactions t ON t.farmer_id = f.id
       GROUP BY f.id
       ORDER BY f.bank_name NULLS LAST, f.member_no`,
      [currentYear]
    );

    const groups = {};

    result.rows.forEach((row) => {
      const gross = Number(row.total_delivered) * Number(row.rate || 80);
      const advances = Number(row.advances);
      const deductions = Number(row.deductions);
      const payments = Number(row.payments);
      const net = gross - advances - deductions - payments;
      const paidThisYear = Number(row.paid_this_year);

      if (net <= 0 || paidThisYear > 0) return;

      const key =
        groupBy === 'bank'
          ? row.bank_name || 'No Bank Account'
          : row.preferred_payment_method || 'M-Pesa';

      if (!groups[key]) {
        groups[key] = {
          groupName: key,
          farmers: [],
          totalAmount: 0,
        };
      }

      groups[key].farmers.push({
        id: row.id,
        memberNo: row.member_no,
        name: row.name,
        phone: row.phone,
        mpesaNumber: row.mpesa_number,
        bankName: row.bank_name,
        bankAccountNo: row.bank_account_no,
        bankBranch: row.bank_branch,
        preferredPaymentMethod: row.preferred_payment_method,
        totalWeight: Number(row.total_delivered),
        gross,
        advances,
        deductions,
        net,
      });

      groups[key].totalAmount += net;
    });

    res.json(Object.values(groups));
  } catch (error) {
    console.error('Grouped payments error:', error);
    res.status(500).json({ message: 'Server error loading grouped payments.' });
  }
};

// ============================================
// GET /api/staff/settings/input-rules
// ============================================
export const getInputSettings = async (req, res) => {
  try {
    const result = await pool.query('SELECT input_upfront_percentage FROM settings LIMIT 1');
    const row = result.rows[0] || {};
    res.json({
      inputUpfrontPercentage: Number(row.input_upfront_percentage ?? 25),
    });
  } catch (error) {
    console.error('Get input settings error:', error);
    res.status(500).json({ message: 'Server error.' });
  }
};

// ============================================
// GET /api/staff/inputs
// ============================================
export const getAllInputs = async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT 
        i.*, 
        f.name AS farmer_name, 
        f.member_no,
        inv.price AS unit_cost
      FROM inputs i
      JOIN farmers f ON f.id = i.farmer_id
      LEFT JOIN farm_inputs_inventory inv ON LOWER(TRIM(inv.name)) = LOWER(TRIM(i.input_type))
      ORDER BY i.date DESC, i.id DESC
    `);

    const mapped = result.rows.map((r) => ({
      id: r.id,
      farmerId: r.farmer_id,
      farmerName: r.farmer_name,
      memberNo: r.member_no,
      inputType: r.input_type,
      description: r.description,
      quantity: r.quantity,
      unit: r.unit,
      status: r.status,
      date: r.date,
      totalCost: Number(r.total_cost || 0),
      upfrontAmount: Number(r.upfront_amount || 0),
      deductedAmount: Number(r.deducted_amount || 0),
      upfrontPaymentMethod: r.upfront_payment_method,
      upfrontPercentage: r.upfront_percentage,
      unitCost: r.unit_cost !== null ? Number(r.unit_cost) : null
    }));

    res.json(mapped);
  } catch (error) {
    console.error('Get all inputs error:', error);
    res.status(500).json({ message: 'Server error loading inputs.' });
  }
};

// ============================================
// GET /api/staff/inputs/count
// ============================================
export const getPendingInputsCount = async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT COUNT(*) FROM inputs WHERE status = 'Pending'`
    );
    res.json({ count: Number(result.rows[0].count) });
  } catch (error) {
    console.error('Pending inputs count error:', error);
    res.status(500).json({ message: 'Server error.' });
  }
};

// ============================================
// PUT /api/staff/inputs/:id/status
// ============================================
export const updateInputStatus = async (req, res) => {
  const inputId = Number(req.params.id);
  const { status, upfrontAmount, deductedAmount, upfrontPaymentMethod } = req.body;

  if (!['Pending', 'Approved', 'Rejected', 'Issued'].includes(status)) {
    return res.status(400).json({ message: 'Invalid status value.' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const inputRes = await client.query(
      'SELECT * FROM inputs WHERE id = $1',
      [inputId]
    );
    if (inputRes.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Input record not found.' });
    }
    const input = inputRes.rows[0];

    await client.query(
      `UPDATE inputs
       SET status = $1,
           upfront_amount = $2,
           deducted_amount = $3,
           upfront_payment_method = $4
       WHERE id = $5`,
      [status, upfrontAmount || 0, deductedAmount || 0, upfrontPaymentMethod || null, inputId]
    );

    await client.query(
      `INSERT INTO audit_logs (user_name, role, action, details, ip)
       VALUES ($1, $2, 'UPDATE_INPUT_STATUS', $3, $4)`,
      [
        req.user.name || req.user.email,
        req.user.role,
        `Updated input ID ${inputId} status to ${status}`,
        req.ip || '127.0.0.1',
      ]
    );

    await client.query('COMMIT');
    res.json({ success: true, message: `Input status updated to ${status}` });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Update input status error:', error);
    res.status(500).json({ message: 'Server error updating input status.' });
  } finally {
    client.release();
  }
};

// ============================================
// POST /api/staff/inputs/:id/issue
// ============================================
export const issueInput = async (req, res) => {
  const { id } = req.params;
  const { unitCost, upfrontPercentage, paymentMethod, reference } = req.body;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const inputRes = await client.query('SELECT * FROM inputs WHERE id = $1', [id]);
    if (inputRes.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Input request not found.' });
    }
    const input = inputRes.rows[0];

    const totalCost = Number(unitCost) * Number(input.quantity);
    const upfrontAmount = totalCost * (Number(upfrontPercentage) / 100);
    const deductedAmount = totalCost - upfrontAmount;

    await client.query(
      `UPDATE inputs 
       SET status = 'Issued', 
           total_cost = $1,
           upfront_amount = $2,
           deducted_amount = $3,
           upfront_payment_method = $4,
           upfront_percentage = $5
       WHERE id = $6`,
      [totalCost, upfrontAmount, deductedAmount, paymentMethod, upfrontPercentage, id]
    );

    await client.query('COMMIT');
    res.json({ success: true, message: 'Input issued successfully.' });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Issue input error:', error);
    res.status(500).json({ message: 'Server error issuing input.' });
  } finally {
    client.release();
  }
};