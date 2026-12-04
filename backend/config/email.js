
let emailEnabled = false;

const BREVO_API_URL = 'https://api.brevo.com/v3/smtp/email';

// ============================================
// INITIALIZE BREVO EMAIL SERVICE
// ============================================
export const initEmailService = async () => {
  const requiredVariables = [
    'BREVO_API_KEY',
    'EMAIL_FROM',
    'EMAIL_FROM_NAME',
  ];

  const missing = requiredVariables.filter(
    (key) => !process.env[key]
  );

  if (missing.length > 0) {
    emailEnabled = false;
    console.error(
      `🚨 Brevo email configuration missing: ${missing.join(', ')}`
    );
    return;
  }

  emailEnabled = true;

  console.log('✅ Email service: Brevo HTTP API');
  console.log(`📧 Sender: ${process.env.EMAIL_FROM}`);
};

// ============================================
// SEND EMAIL THROUGH BREVO HTTP API
// ============================================
export const sendEmail = async ({ to, subject, html, text }) => {
  if (!emailEnabled) {
    console.error('📧 Email NOT SENT: Brevo is disabled');
    return { success: false, reason: 'Email service disabled' };
  }

  try {
    if (!to || !subject || (!html && !text)) {
      throw new Error('Recipient, subject and email content are required');
    }

    const recipients = (Array.isArray(to) ? to : [to]).map(
      (email) => ({
        email: String(email).trim(),
      })
    );

    const payload = {
      sender: {
        name: process.env.EMAIL_FROM_NAME,
        email: process.env.EMAIL_FROM,
      },
      to: recipients,
      subject,
      ...(html && { htmlContent: html }),
      textContent:
        text || (html ? html.replace(/<[^>]*>/g, '') : ''),
    };

    const response = await fetch(BREVO_API_URL, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'api-key': process.env.BREVO_API_KEY,
        'content-type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      const errorMessage =
        data.message || `Brevo API error: ${response.status}`;

      console.error('❌ Brevo email error:', errorMessage);

      return {
        success: false,
        reason: errorMessage,
      };
    }

    console.log(
      `📧 Email successfully submitted to Brevo: ${recipients.length} recipient(s)`
    );

    return {
      success: true,
      info: data,
    };

  } catch (err) {
    console.error('❌ Brevo email error:', err.message);

    return {
      success: false,
      reason: err.message,
    };
  }
};

// ============================================
// CHECK EMAIL SERVICE STATUS
// ============================================
export const isEmailEnabled = () => emailEnabled;

// ============================================
// GET EMAIL SERVICE MODE
// ============================================
export const getEmailMode = () =>
  emailEnabled ? 'brevo' : 'disabled';
