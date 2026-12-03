
import pool from '../config/pool.js';
import multer from 'multer';
import { v2 as cloudinary } from 'cloudinary';
import { CloudinaryStorage } from 'multer-storage-cloudinary';
import { sendSMS } from '../services/smsService.js';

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
// 3. HELPER: CHECK SMS REQUEST
// ============================================

const shouldSendSMS = (value) => {
  return value === true ||
    String(value).toLowerCase() === 'true' ||
    value === '1' ||
    value === 'on';
};

// ============================================
// 4. HELPER: SEND ANNOUNCEMENT SMS
// ============================================

const sendAnnouncementSMS = async (announcement) => {
  const summary = {
    requested: true,
    eligible: 0,
    submitted: 0,
    failed: 0,
    skippedDuplicates: 0,
  };

  // Only farmers who have opted in are eligible.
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

  // No eligible farmers: do not send anything.
  if (farmers.length === 0) {
    return summary;
  }

  // Prepare the announcement message.
  const title = String(announcement.title || '').trim();
  const content = String(announcement.content || '').trim();

  // Send sequentially to avoid overwhelming the SMS provider.
  for (const farmer of farmers) {
    let logId = null;

    const message =
      `Hello ${farmer.name}, Kaliluni FCS: ${title}. ${content}`;

    try {
      // Create a log before sending.
      // The unique constraint prevents duplicate submissions.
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

      // Already processed or attempted for this farmer.
      if (logResult.rows.length === 0) {
        summary.skippedDuplicates++;
        continue;
      }

      logId = logResult.rows[0].id;

      // Submit SMS to Africa's Talking.
      const smsResponse = await sendSMS({
        to: farmer.phone,
        message,
      });

      const recipient =
        smsResponse?.SMSMessageData?.Recipients?.[0] || {};

      // Successful API submission is not the same as
      // confirmed delivery to the farmer's handset.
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

      // Record the failure without affecting the announcement.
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
// 5. GET ALL ANNOUNCEMENTS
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
// 6. CREATE ANNOUNCEMENT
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
    // First save the announcement.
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

    let smsSummary = null;

    // SMS is optional.
    // Failure to send SMS must not undo the announcement.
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
// 7. UPDATE ANNOUNCEMENT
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
// 8. DELETE ANNOUNCEMENT
// ============================================

export const deleteAnnouncement = async (req, res) => {
  const { id } = req.params;

  try {
    await pool.query(
      'DELETE FROM announcements WHERE id = $1',
      [id]
    );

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
