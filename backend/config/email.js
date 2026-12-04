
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
      `Brevo configuration missing: ${missing.join(', ')}`
    );
    return;
  }

  emailEnabled = true;

  console.log('Email service: Brevo HTTP API');
  console.log(`Sender: ${process.env.EMAIL_FROM}`);
  console.log(`Sender name: ${process.env.EMAIL_FROM_NAME}`);
};

// ============================================
// SEND EMAIL THROUGH BREVO
// ============================================
export const sendEmail = async ({ to, subject, html, text }) => {
  if (!emailEnabled) {
    console.error('Brevo is disabled. Email not sent.');

    return {
      success: false,
      reason: 'Email service disabled',
    };
  }

  try {
    if (!to || !subject || (!html && !text)) {
      throw new Error(
        'Recipient, subject and email content are required'
      );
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
      ...(html
        ? { htmlContent: html }
        : { textContent: text }),
    };

    console.log('Sending email request to Brevo...');

    const response = await fetch(BREVO_API_URL, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'api-key': process.env.BREVO_API_KEY,
        'content-type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    const responseText = await response.text();

    let data = {};

    try {
      data = responseText ? JSON.parse(responseText) : {};
    } catch {
      data = { response: responseText };
    }

    console.log('Brevo HTTP status:', response.status);

    if (!response.ok) {
      console.error('Brevo rejected email:', data);

      return {
        success: false,
        reason: data.message || `Brevo API error: ${response.status}`,
      };
    }

    console.log('Email accepted by Brevo.');
    console.log('Brevo message ID:', data.messageId || 'Not returned');

    return {
      success: true,
      info: data,
    };

  } catch (err) {
    console.error('Brevo request failed:', err.message);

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
