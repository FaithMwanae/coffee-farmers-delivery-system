
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import pool from '../config/pool.js';
import { generateToken } from '../utils/tokenUtils.js';
import { sendEmail } from '../config/email.js';
import { validateStrongPassword } from '../utils/passwordValidator.js';

// ============================================
// HELPERS — MAP DATABASE ROWS
// ============================================

const mapFarmer = (f) => ({
  id: f.id,
  userId: f.user_id,
  memberNo: f.member_no,
  name: f.name,
  phone: f.phone,
  location: f.location,
  coffeeTrees: f.coffee_trees,
  totalDelivered: Number(f.total_delivered || 0),
  status: f.status,
  joinDate: f.join_date,
});

const mapUser = (u) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  role: u.role,
  status: u.status,
});

// ============================================
// HELPERS — PASSWORD VERIFICATION
// ============================================

const verifyPassword = async (inputPassword, storedPassword) => {
  if (!storedPassword) return false;

  if (
    typeof storedPassword === 'string' &&
    /^\$2[aby]\$/.test(storedPassword)
  ) {
    try {
      return await bcrypt.compare(inputPassword, storedPassword);
    } catch (error) {
      console.error('Bcrypt compare error:', error.message);
      return false;
    }
  }

  // Legacy plaintext password compatibility.
  return inputPassword === storedPassword;
};

// ============================================
// HELPERS — HTML ESCAPING
// ============================================

const escapeHtml = (value = '') => {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[char]);
};

// ============================================
// HELPERS — MAINTENANCE MODE
// ============================================

const isMaintenanceActive = async () => {
  try {
    const result = await pool.query(
      `SELECT maintenance_mode, maintenance_start, maintenance_end
       FROM settings
       LIMIT 1`
    );

    if (result.rows.length === 0) {
      return { active: false };
    }

    const settings = result.rows[0];
    let active = Boolean(settings.maintenance_mode);

    if (settings.maintenance_start && settings.maintenance_end) {
      const now = new Date();

      if (
        now >= new Date(settings.maintenance_start) &&
        now <= new Date(settings.maintenance_end)
      ) {
        active = true;
      }
    }

    return { active, settings };
  } catch (error) {
    console.error('Maintenance check error:', error.message);
    return { active: false };
  }
};

// ============================================
// HELPERS — GENERATE SECURE OTP
// ============================================

const generateResetCode = () => {
  return crypto.randomInt(100000, 1000000).toString();
};

// ============================================
// HELPERS — PASSWORD RESET EMAIL TEMPLATE
// ============================================

const createPasswordResetEmail = (user, code) => {
  const safeName = escapeHtml(user.name);

  const html = `
    <!DOCTYPE html>
    <html>
    <body style="margin:0;padding:20px;background:#f4f7f4;font-family:Arial,sans-serif;">

      <div style="max-width:600px;margin:auto;background:#ffffff;border-radius:10px;padding:30px;border:1px solid #e5e7eb;">

        <div style="text-align:center;padding-bottom:20px;border-bottom:2px solid #1a4d2e;">

          <h1 style="color:#1a4d2e;letter-spacing:3px;margin:0;">
            KALILUNI
          </h1>

          <p style="color:#c8952b;font-size:11px;letter-spacing:2px;">
            COFFEE MANAGEMENT SYSTEM
          </p>

        </div>

        <div style="padding-top:20px;">

          <h2 style="color:#1a4d2e;">Password Reset Request</h2>

          <p>Hello <strong>${safeName}</strong>,</p>

          <p>
            We received a request to reset your Kaliluni account password.
            Use the verification code below:
          </p>

          <div style="text-align:center;margin:35px 0;">

            <div style="display:inline-block;padding:20px 35px;background:#f0f4f1;border:2px dashed #1a4d2e;border-radius:8px;">

              <span style="font-size:34px;font-weight:bold;letter-spacing:8px;color:#1a4d2e;font-family:monospace;">
                ${code}
              </span>

            </div>

          </div>

          <p style="color:#6b7280;font-size:14px;">
            This verification code expires in
            <strong>10 minutes</strong>.
          </p>

          <p style="color:#6b7280;font-size:14px;">
            If you did not request a password reset, please ignore this email.
            Your password will remain unchanged.
          </p>

        </div>

        <hr style="border:none;border-top:1px solid #e5e7eb;margin:25px 0;"/>

        <div style="text-align:center;">

          <p style="font-size:12px;color:#9ca3af;">
            Kaliluni Farmers Co-operative Society
          </p>

          <p style="font-size:11px;color:#9ca3af;">
            Automated notification. Please do not reply.
          </p>

        </div>

      </div>

    </body>
    </html>
  `;

  const text = `
Hello ${user.name},

We received a request to reset your Kaliluni account password.

Your verification code is: ${code}

This code expires in 10 minutes.

If you did not request this reset, please ignore this email.

Kaliluni Farmers Co-operative Society.
  `;

  return {
    html,
    text,
    subject: 'Kaliluni - Password Reset Verification Code',
  };
};

// ============================================
// HELPERS — SEND PASSWORD RESET CODE
// ============================================

const sendPasswordResetCode = async (user) => {
  const cleanEmail = user.email.toLowerCase().trim();

  const code = generateResetCode();
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // Invalidate previous codes
    await client.query(
      `UPDATE password_resets
       SET used = TRUE
       WHERE LOWER(email) = $1
         AND used = FALSE`,
      [cleanEmail]
    );

    // Insert new reset code
    await client.query(
      `INSERT INTO password_resets
        (email, code, token, expires_at, used)
       VALUES ($1, $2, $3, $4, FALSE)`,
      [cleanEmail, code, token, expiresAt]
    );

    await client.query('COMMIT');

  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }

  // Send through Brevo HTTP API
  try {
    const emailContent = createPasswordResetEmail(user, code);

    const result = await sendEmail({
      to: cleanEmail,
      subject: emailContent.subject,
      html: emailContent.html,
      text: emailContent.text,
    });

    if (!result || !result.success) {
      throw new Error(
        result?.reason || 'Brevo email submission failed'
      );
    }

    console.log(
      `✅ Password reset email submitted to Brevo: ${cleanEmail}`
    );

    return code;

  } catch (error) {

    // Invalidate code if email submission fails
    await pool.query(
      `UPDATE password_resets
       SET used = TRUE
       WHERE LOWER(email) = $1
         AND code = $2`,
      [cleanEmail, code]
    );

    console.error('Brevo password email error:', error.message);

    throw error;
  }
};

// ============================================
// POST /api/auth/login
// ============================================

export const login = async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({
      message: 'Email and password are required.',
    });
  }

  console.log('🔍 LOGIN ATTEMPT:', email);

  try {
    const cleanEmail = email.toLowerCase().trim();

    const result = await pool.query(
      `SELECT *
       FROM users
       WHERE LOWER(email) = $1`,
      [cleanEmail]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({
        message: 'Invalid email or password.',
      });
    }

    const user = result.rows[0];

    if (user.status !== 'Active') {
      return res.status(403).json({
        message: 'Account is deactivated. Contact admin.',
      });
    }

    const isMatch = await verifyPassword(password, user.password);

    if (!isMatch) {
      return res.status(401).json({
        message: 'Invalid email or password.',
      });
    }

    // Maintenance mode
    const maintenance = await isMaintenanceActive();

    if (
      maintenance.active &&
      !['admin', 'ceo'].includes(user.role)
    ) {
      return res.status(503).json({
        message: 'System is currently under maintenance. Only administrators can log in.',
        maintenance: true,
      });
    }

    // Update last login
    try {
      await pool.query(
        `UPDATE users
         SET last_login = NOW()
         WHERE id = $1`,
        [user.id]
      );
    } catch (error) {
      console.error('Last login update failed:', error.message);
    }

    // Generate authentication token
    const token = generateToken({
      id: user.id,
      email: user.email,
      role: user.role,
      name: user.name,
    });

    // Farmer profile
    let profile = null;

    const farmerResult = await pool.query(
      `SELECT *
       FROM farmers
       WHERE user_id = $1`,
      [user.id]
    );

    if (farmerResult.rows.length > 0) {
      profile = mapFarmer(farmerResult.rows[0]);
    }

    // Audit log
    try {
      await pool.query(
        `INSERT INTO audit_logs
          (user_name, role, action, details, ip)
         VALUES ($1, $2, 'LOGIN', 'Successful login', $3)`,
        [
          user.name,
          user.role,
          req.ip || '127.0.0.1',
        ]
      );
    } catch (error) {
      console.error('Login audit log failed:', error.message);
    }

    return res.status(200).json({
      success: true,
      token,
      user: {
        ...mapUser(user),
        profile,
      },
    });

  } catch (error) {
    console.error('Login error:', error);

    return res.status(500).json({
      message: 'Server error during login.',
    });
  }
};

// ============================================
// GET /api/auth/maintenance-status
// ============================================

export const getMaintenanceStatus = async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT
        maintenance_mode,
        maintenance_message,
        maintenance_start,
        maintenance_end
       FROM settings
       LIMIT 1`
    );

    if (result.rows.length === 0) {
      return res.json({ active: false });
    }

    const settings = result.rows[0];
    const now = new Date();

    let active = Boolean(settings.maintenance_mode);

    if (
      settings.maintenance_start &&
      settings.maintenance_end
    ) {
      if (
        now >= new Date(settings.maintenance_start) &&
        now <= new Date(settings.maintenance_end)
      ) {
        active = true;
      }
    }

    return res.json({
      active,
      message:
        settings.maintenance_message ||
        'We are currently performing scheduled maintenance.',
      start: settings.maintenance_start,
      end: settings.maintenance_end,
    });

  } catch (error) {
    console.error('Maintenance status error:', error.message);

    return res.json({ active: false });
  }
};

// ============================================
// POST /api/auth/register
// ============================================

export const register = async (req, res) => {
  const {
    name,
    email,
    phone,
    location,
    coffeeTrees,
    password,
  } = req.body;

  if (!name || !email || !phone || !location || !password) {
    return res.status(400).json({
      message: 'Name, email, phone, location, and password are required.',
    });
  }

  const maintenance = await isMaintenanceActive();

  if (maintenance.active) {
    return res.status(503).json({
      message: 'Registration is temporarily disabled during maintenance.',
    });
  }

  const numTrees = Number(coffeeTrees);

  if (
    !Number.isInteger(numTrees) ||
    numTrees <= 0
  ) {
    return res.status(400).json({
      message: 'Number of coffee trees must be a positive integer.',
    });
  }

  const passCheck = validateStrongPassword(password);

  if (!passCheck.isValid) {
    return res.status(400).json({
      message: passCheck.message,
      details: passCheck.errors,
    });
  }

  const cleanEmail = email.toLowerCase().trim();
  const cleanName = name.trim();

  const client = await pool.connect();

  let transactionStarted = false;

  try {
    await client.query('BEGIN');
    transactionStarted = true;

    const exists = await client.query(
      `SELECT id
       FROM users
       WHERE LOWER(email) = $1`,
      [cleanEmail]
    );

    if (exists.rows.length > 0) {
      await client.query('ROLLBACK');
      transactionStarted = false;

      return res.status(409).json({
        message: 'Email already registered.',
      });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const userResult = await client.query(
      `INSERT INTO users
        (name, email, password, role, status)
       VALUES ($1, $2, $3, 'farmer', 'Active')
       RETURNING id, name, email, role, status`,
      [cleanName, cleanEmail, hashedPassword]
    );

    const user = userResult.rows[0];

    const memberNo =
      `KFCS-${String(100 + Number(user.id)).padStart(5, '0')}`;

    const farmerResult = await client.query(
      `INSERT INTO farmers
        (user_id, member_no, name, phone, location,
         coffee_trees, total_delivered, status)
       VALUES ($1, $2, $3, $4, $5, $6, 0, 'Active')
       RETURNING *`,
      [
        user.id,
        memberNo,
        cleanName,
        phone.trim(),
        location.trim(),
        numTrees,
      ]
    );

    const farmer = farmerResult.rows[0];

    await client.query('COMMIT');
    transactionStarted = false;

    console.log(
      `✅ NEW FARMER: ${cleanName} | ${cleanEmail} | ${memberNo}`
    );

    return res.status(201).json({
      success: true,
      message: `Registration successful. Your member number is ${memberNo}.`,
      user: mapUser(user),
      profile: mapFarmer(farmer),
    });

  } catch (error) {
    if (transactionStarted) {
      await client.query('ROLLBACK');
    }

    console.error('Register error:', error);

    return res.status(500).json({
      message: 'Server error during registration.',
    });

  } finally {
    client.release();
  }
};

// ============================================
// GET /api/auth/me
// ============================================

export const getCurrentUser = async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, name, email, role, status
       FROM users
       WHERE id = $1`,
      [req.user.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        message: 'User not found.',
      });
    }

    const user = result.rows[0];

    let profile = null;

    const farmerResult = await pool.query(
      `SELECT *
       FROM farmers
       WHERE user_id = $1`,
      [user.id]
    );

    if (farmerResult.rows.length > 0) {
      profile = mapFarmer(farmerResult.rows[0]);
    }

    return res.json({
      ...mapUser(user),
      profile,
    });

  } catch (error) {
    console.error('Get current user error:', error.message);

    return res.status(500).json({
      message: 'Server error.',
    });
  }
};

// ============================================
// POST /api/auth/forgot-password
// ============================================

export const forgotPassword = async (req, res) => {
  const { email } = req.body;

  if (!email || typeof email !== 'string') {
    return res.status(400).json({
      success: false,
      message: 'Email is required.',
    });
  }

  const cleanEmail = email.toLowerCase().trim();

  try {
    const result = await pool.query(
      `SELECT id, name, email
       FROM users
       WHERE LOWER(email) = $1`,
      [cleanEmail]
    );

    if (result.rows.length > 0) {
      try {
        const code = await sendPasswordResetCode(
          result.rows[0]
        );

        console.log(`📧 Reset code submitted for ${cleanEmail}`);

        return res.json({
          success: true,
          message: 'If that email exists, a verification code has been sent.',
          ...(process.env.NODE_ENV === 'development'
            ? { devCode: code }
            : {}),
        });

      } catch (emailError) {
        console.error(
          'Forgot password email error:',
          emailError.message
        );
      }
    }

    // Prevent account enumeration
    return res.json({
      success: true,
      message: 'If that email exists, a verification code has been sent.',
    });

  } catch (error) {
    console.error('Forgot password error:', error.message);

    return res.status(500).json({
      success: false,
      message: 'Unable to process your request. Please try again.',
    });
  }
};

// ============================================
// POST /api/auth/resend-reset-code
// ============================================

export const resendResetCode = async (req, res) => {
  const { email } = req.body;

  if (!email || typeof email !== 'string') {
    return res.status(400).json({
      success: false,
      message: 'Email is required.',
    });
  }

  const cleanEmail = email.toLowerCase().trim();

  try {
    const result = await pool.query(
      `SELECT id, name, email
       FROM users
       WHERE LOWER(email) = $1`,
      [cleanEmail]
    );

    if (result.rows.length > 0) {
      try {
        const code = await sendPasswordResetCode(
          result.rows[0]
        );

        console.log(`📧 New reset code submitted for ${cleanEmail}`);

        return res.json({
          success: true,
          message: 'If that email exists, a new verification code has been sent.',
          ...(process.env.NODE_ENV === 'development'
            ? { devCode: code }
            : {}),
        });

      } catch (emailError) {
        console.error(
          'Resend reset code error:',
          emailError.message
        );
      }
    }

    return res.json({
      success: true,
      message: 'If that email exists, a new verification code has been sent.',
    });

  } catch (error) {
    console.error('Resend reset code error:', error.message);

    return res.status(500).json({
      success: false,
      message: 'Unable to process your request.',
    });
  }
};

// ============================================
// POST /api/auth/verify-reset-code
// ============================================

export const verifyResetCode = async (req, res) => {
  const { email, code } = req.body;

  if (!email || !code) {
    return res.status(400).json({
      valid: false,
      message: 'Email and code are required.',
    });
  }

  const cleanEmail = email.toLowerCase().trim();
  const cleanCode = String(code).trim();

  try {
    const result = await pool.query(
      `SELECT id
       FROM password_resets
       WHERE LOWER(email) = $1
         AND code = $2
         AND used = FALSE
         AND expires_at > NOW()
       ORDER BY id DESC
       LIMIT 1`,
      [cleanEmail, cleanCode]
    );

    if (result.rows.length === 0) {
      return res.status(400).json({
        valid: false,
        message: 'Invalid or expired verification code.',
      });
    }

    const userResult = await pool.query(
      `SELECT name
       FROM users
       WHERE LOWER(email) = $1`,
      [cleanEmail]
    );

    if (userResult.rows.length === 0) {
      return res.status(400).json({
        valid: false,
        message: 'Invalid verification request.',
      });
    }

    return res.json({
      valid: true,
      email: cleanEmail,
      name: userResult.rows[0].name,
      message: 'Verification code accepted.',
    });

  } catch (error) {
    console.error('Verify reset code error:', error.message);

    return res.status(500).json({
      valid: false,
      message: 'Unable to verify code.',
    });
  }
};

// ============================================
// POST /api/auth/reset-password
// ============================================

export const resetPassword = async (req, res) => {
  const {
    email,
    code,
    password,
    confirmPassword,
  } = req.body;

  if (!email || !code || !password || !confirmPassword) {
    return res.status(400).json({
      message: 'All fields are required.',
    });
  }

  if (password !== confirmPassword) {
    return res.status(400).json({
      message: 'Passwords do not match.',
    });
  }

  const passCheck = validateStrongPassword(password);

  if (!passCheck.isValid) {
    return res.status(400).json({
      message: passCheck.message,
      details: passCheck.errors,
    });
  }

  const cleanEmail = email.toLowerCase().trim();
  const cleanCode = String(code).trim();

  const client = await pool.connect();

  let transactionStarted = false;

  try {
    await client.query('BEGIN');
    transactionStarted = true;

    // Lock the valid reset record to prevent simultaneous reuse
    const resetResult = await client.query(
      `SELECT *
       FROM password_resets
       WHERE LOWER(email) = $1
         AND code = $2
         AND used = FALSE
         AND expires_at > NOW()
       ORDER BY id DESC
       LIMIT 1
       FOR UPDATE`,
      [cleanEmail, cleanCode]
    );

    if (resetResult.rows.length === 0) {
      await client.query('ROLLBACK');
      transactionStarted = false;

      return res.status(400).json({
        message: 'Invalid or expired verification code.',
      });
    }

    // Find user
    const userResult = await client.query(
      `SELECT id, name, email, role
       FROM users
       WHERE LOWER(email) = $1
       FOR UPDATE`,
      [cleanEmail]
    );

    if (userResult.rows.length === 0) {
      await client.query('ROLLBACK');
      transactionStarted = false;

      return res.status(400).json({
        message: 'User account not found.',
      });
    }

    const user = userResult.rows[0];

    // Hash new password
    const hashedPassword = await bcrypt.hash(password, 10);

    // Update password
    await client.query(
      `UPDATE users
       SET password = $1
       WHERE id = $2`,
      [hashedPassword, user.id]
    );

    // Invalidate all reset codes for this email
    await client.query(
      `UPDATE password_resets
       SET used = TRUE
       WHERE LOWER(email) = $1
         AND used = FALSE`,
      [cleanEmail]
    );

    // Audit log
    await client.query(
      `INSERT INTO audit_logs
        (user_name, role, action, details, ip)
       VALUES ($1, $2, 'PASSWORD_RESET',
               'Password reset via email verification code', $3)`,
      [
        user.name,
        user.role,
        req.ip || '127.0.0.1',
      ]
    );

    await client.query('COMMIT');
    transactionStarted = false;

    console.log(`✅ Password reset successful for ${cleanEmail}`);

    return res.json({
      success: true,
      message: 'Password reset successful. Please sign in.',
    });

  } catch (error) {
    if (transactionStarted) {
      await client.query('ROLLBACK');
    }

    console.error('Reset password error:', error.message);

    return res.status(500).json({
      message: 'Unable to reset password. Please try again.',
    });

  } finally {
    client.release();
  }
};

// ============================================
// GET /api/auth/reset-link/:token
// LEGACY RESET LINK
// ============================================

export const handleResetLink = async (req, res) => {
  const frontendUrl =
    process.env.FRONTEND_URL || 'http://localhost:5173';

  return res.redirect(`${frontendUrl}/forgot-password`);
};

// ============================================
// POST /api/auth/change-password
// AUTHENTICATED USERS
// ============================================

export const changePassword = async (req, res) => {
  const {
    currentPassword,
    newPassword,
    confirmPassword,
  } = req.body;

  if (!currentPassword || !newPassword) {
    return res.status(400).json({
      message: 'Current and new passwords are required.',
    });
  }

  if (
    confirmPassword &&
    newPassword !== confirmPassword
  ) {
    return res.status(400).json({
      message: 'New passwords do not match.',
    });
  }

  const passCheck = validateStrongPassword(newPassword);

  if (!passCheck.isValid) {
    return res.status(400).json({
      message: passCheck.message,
      details: passCheck.errors,
    });
  }

  try {
    const result = await pool.query(
      `SELECT *
       FROM users
       WHERE id = $1`,
      [req.user.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        message: 'User not found.',
      });
    }

    const user = result.rows[0];

    const isMatch = await verifyPassword(
      currentPassword,
      user.password
    );

    if (!isMatch) {
      return res.status(400).json({
        message: 'Current password does not match.',
      });
    }

    const hashedPassword = await bcrypt.hash(
      newPassword,
      10
    );

    await pool.query(
      `UPDATE users
       SET password = $1
       WHERE id = $2`,
      [hashedPassword, user.id]
    );

    await pool.query(
      `INSERT INTO audit_logs
        (user_name, role, action, details, ip)
       VALUES ($1, $2, 'PASSWORD_CHANGE',
               'Password changed', $3)`,
      [
        user.name,
        user.role,
        req.ip || '127.0.0.1',
      ]
    );

    return res.json({
      success: true,
      message: 'Password updated successfully!',
    });

  } catch (error) {
    console.error('Change password error:', error.message);

    return res.status(500).json({
      message: 'Unable to change password.',
    });
  }
};
