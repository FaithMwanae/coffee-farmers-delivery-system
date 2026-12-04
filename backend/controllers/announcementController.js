
import pool from '../config/pool.js';
import multer from 'multer';
import { v2 as cloudinary } from 'cloudinary';
import { CloudinaryStorage } from 'multer-storage-cloudinary';
import { sendSMS } from '../services/smsService.js';
import { sendEmail } from '../config/email.js';

// ============================================
// 1. CLOUDINARY CONFIGURATION
// ============================================

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

// ============================================
// 2. MULTER / CLOUDINARY STORAGE
// ============================================

const storage = new CloudinaryStorage({
  cloudinary,
  params: {
    folder: 'kaliluni_announcements',
    allowed_formats: ['jpg', 'jpeg', 'png', 'pdf', 'doc', 'docx'],
  },
});

export const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
});

// ============================================
// 3. HELPER: CHECK NOTIFICATION REQUEST
// ============================================

const shouldSendSMS = (value) => {
  return value === true ||
    String(value).toLowerCase() === 'true' ||
    value === '1' ||
    value === 'on';
};

// ============================================
// 4. HELPER: ESCAPE HTML
// ============================================

const escapeHTML = (value) => {
  return String(value || '').replace(/[&<>"']/g, (char) => {
    const entities = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    };

    return entities[char];
  });
};

// ============================================
// 5. HELPER: SEND ANNOUNCEMENT EMAILS
// ============================================

const sendAnnouncementEmails = async (announcement) => {
  const summary = {
    requested: true,
    eligible: 0,
    submitted: 0,
    failed: 0,
    skipped: 0,
  };

  // Get farmers and their registered email addresses.
  const farmersResult = await pool.query(
    `SELECT
       f.id AS farmer_id,
       f.name,
       u.email
     FROM farmers f
     INNER JOIN users u ON u.id = f.user_id
     WHERE u.email IS NOT NULL
       AND TRIM(u.email) <> ''
     ORDER BY f.id`
  );

  const farmers = farmersResult.rows;

  summary.eligible = farmers.length;

  if (farmers.length === 0) {
    return summary;
  }

  const title = String(announcement.title || '').trim();
  const content = String(announcement.content || '').trim();

  const safeTitle = escapeHTML(title);
  const safeContent = escapeHTML(content).replace(/\n/g, '<br>');
  const safeAuthor = escapeHTML(announcement.author || 'Kaliluni FCS');

  const attachmentHTML = announcement.attachment_url
    ? `<p>
         <a href="${escapeHTML(announcement.attachment_url)}"
            target="_blank"
            rel="noopener noreferrer">
           View announcement attachment
         </a>
       </p>`
    : '';

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: auto; color: #333;">
      <div style="background-color: #166534; padding: 20px; text-align: center;">
        <h2 style="color: white; margin: 0;">KaliluniFcs</h2>
        <p style="color: white; margin-bottom: 0;">
          Kaliluni Factory Co-operative Society
        </p>
      </div>

      <div style="padding: 25px;">
        <p>Dear Farmer,</p>

        <h2 style="color: #166534;">${safeTitle}</h2>

        <p style="line-height: 1.7;">${safeContent}</p>

        ${attachmentHTML}

        <p style="margin-top: 25px;">
          Thank you,<br />
          <strong>${safeAuthor}</strong><br />
          Kaliluni Factory Co-operative Society
        </p>
      </div>

      <div style="background-color: #f3f4f6; padding: 15px; text-align: center;">
        <small>Official announcement from Kaliluni FCS.</small>
      </div>
    </div>
  `;

  const text = `
KaliluniFcs
Kaliluni Factory Co-operative Society

Dear Farmer,

${title}

${content}

${announcement.attachment_url
    ? `View attachment: ${announcement.attachment_url}`
    : ''}

Thank you,
${announcement.author || 'Kaliluni FCS'}
Kaliluni Factory Co-operative Society
  `;

  // Send emails sequentially.
  for (const farmer of farmers) {
    try {
      const result = await sendEmail({
        to: farmer.email.trim(),
        subject: `Kaliluni FCS Announcement: ${title}`,
        html,
        text,
      });

      if (result?.success) {
        summary.submitted++;

        console.log(
          `Announcement email submitted for farmer ${farmer.farmer_id}`
        );
      } else {
        summary.failed++;

        console.error(
          `Announcement email failed for farmer ${farmer.farmer_id}:`,
          result?.reason || 'Unknown email error'
        );
      }

    } catch (error) {
      summary.failed++;

      console.error(
        `Announcement email error for farmer ${farmer.farmer_id}:`,
        error.message
      );
    }
  }

  return summary;
};

// ============================================
// 6. HELPER: SEND ANNOUNCEMENT SMS
// ============================================

const sendAnnouncementSMS = async (announcement) => {
  const summary = {
    requested: true,
    eligible: 0,
    submitted: 0,
    failed: 0,
    skippedDuplicates: 0,
  };

  const farmersResult = await pool.query(
    `SELECT id, name, phone
     FROM farmers
     WHERE sms_opt_in = TRUE
       AND phone IS NOT NULL
       AND TRIM(phone) <> ''
     ORDER BY id`
  );

  const farmers = farmersResult.rows;
  summary.eligible = farmers.length;

  if (farmers.length === 0) {
    return summary;
  }

  const title = String(announcement.title || '').trim();
  const content = String(announcement.content || '').trim();

  for (const farmer of farmers) {
    let logId = null;

    const message =
      `Hello ${farmer.name}, Kaliluni FCS: ${title}. ${content}`;

    try {
      const logResult = await pool.query(
        `INSERT INTO sms_notification_logs
          (announcement_id, farmer_id, phone, message, status)
         VALUES ($1, $2, $3, $4, 'pending')
         ON CONFLICT (announcement_id, farmer_id)
         DO NOTHING
         RETURNING id`,
        [
          String(announcement.id),
          farmer.id,
          farmer.phone,
          message,
        ]
      );

      if (logResult.rows.length === 0) {
        summary.skippedDuplicates++;
        continue;
      }

      logId = logResult.rows[0].id;

      const smsResponse = await sendSMS({
        to: farmer.phone,
        message,
      });

      const recipient =
        smsResponse?.SMSMessageData?.Recipients?.[0] || {};

      await pool.query(
        `UPDATE sms_notification_logs
         SET status = 'submitted',
             provider_message_id = $1,
             provider_status = $2,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $3`,
        [
          recipient.messageId || null,
          recipient.status || 'Accepted by provider',
          logId,
        ]
      );

      summary.submitted++;

    } catch (error) {
      console.error(
        `Announcement SMS failed for farmer ${farmer.id}:`,
        error.message
      );

      if (logId !== null) {
        try {
          await pool.query(
            `UPDATE sms_notification_logs
             SET status = 'failed',
                 error_message = $1,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = $2`,
            [error.message, logId]
          );
        } catch (logError) {
          console.error(
            'Could not update SMS failure log:',
            logError.message
          );
        }
      }

      summary.failed++;
    }
  }

  return summary;
};

// ============================================
// 7. GET ALL ANNOUNCEMENTS
// ============================================

export const getAllAnnouncements = async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT * FROM announcements ORDER BY date DESC'
    );

    res.json(result.rows);

  } catch (error) {
    console.error('Get announcements error:', error);

    res.status(500).json({
      message: 'Server error.',
    });
  }
};

// ============================================
// 8. CREATE ANNOUNCEMENT
// ============================================

export const createAnnouncement = async (req, res) => {
  const { title, content, priority } = req.body;

  const author = req.user ? req.user.name : 'Admin';
  const attachmentUrl = req.file ? req.file.path : null;

  const sendSms = shouldSendSMS(req.body.send_sms);

  if (!title || !content) {
    return res.status(400).json({
      message: 'Title and content are required.',
    });
  }

  try {
    // Save the announcement first.
    const result = await pool.query(
      `INSERT INTO announcements
        (title, content, author, priority, attachment_url, date)
       VALUES ($1, $2, $3, $4, $5, NOW())
       RETURNING *`,
      [
        title,
        content,
        author,
        priority || 'normal',
        attachmentUrl,
      ]
    );

    const announcement = result.rows[0];

    let emailSummary = null;
    let smsSummary = null;

    // Email notifications are automatic.
    // Email failure must not undo the announcement.
    try {
      emailSummary = await sendAnnouncementEmails(announcement);
    } catch (emailError) {
      console.error(
        'Announcement email processing error:',
        emailError.message
      );

      emailSummary = {
        requested: true,
        eligible: 0,
        submitted: 0,
        failed: 0,
        skipped: 0,
        error: 'Announcement saved, but email processing failed.',
      };
    }

    // SMS notifications remain optional.
    if (sendSms) {
      try {
        smsSummary = await sendAnnouncementSMS(announcement);
      } catch (smsError) {
        console.error(
          'Announcement SMS processing error:',
          smsError.message
        );

        smsSummary = {
          requested: true,
          eligible: 0,
          submitted: 0,
          failed: 0,
          skippedDuplicates: 0,
          error: 'Announcement saved, but SMS processing failed.',
        };
      }
    }

    return res.status(201).json({
      success: true,
      message: 'Announcement created successfully.',
      announcement,
      emailSummary,
      smsSummary,
    });

  } catch (error) {
    console.error('Create announcement error:', error);

    return res.status(500).json({
      message: 'Server error.',
    });
  }
};

// ============================================
// 9. UPDATE ANNOUNCEMENT
// ============================================

export const updateAnnouncement = async (req, res) => {
  const { id } = req.params;
  const { title, content, priority } = req.body;

  const attachmentUrl = req.file ? req.file.path : undefined;

  try {
    const result = await pool.query(
      `UPDATE announcements
       SET title = COALESCE($1, title),
           content = COALESCE($2, content),
           priority = COALESCE($3, priority),
           attachment_url = COALESCE($4, attachment_url)
       WHERE id = $5
       RETURNING *`,
      [
        title,
        content,
        priority,
        attachmentUrl,
        id,
      ]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        message: 'Announcement not found.',
      });
    }

    res.json({
      success: true,
      announcement: result.rows[0],
    });

  } catch (error) {
    console.error('Update announcement error:', error);

    res.status(500).json({
      message: 'Server error.',
    });
  }
};

// ============================================
// 10. DELETE ANNOUNCEMENT
// ============================================

export const deleteAnnouncement = async (req, res) => {
  const { id } = req.params;

  try {
    const result = await pool.query(
      'DELETE FROM announcements WHERE id = $1 RETURNING id',
      [id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        message: 'Announcement not found.',
      });
    }

    res.json({
      success: true,
      message: 'Announcement deleted.',
    });

  } catch (error) {
    console.error('Delete announcement error:', error);

    res.status(500).json({
      message: 'Server error.',
    });
  }
};
