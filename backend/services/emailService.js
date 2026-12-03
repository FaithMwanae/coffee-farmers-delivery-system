
import nodemailer from 'nodemailer';

const transporter = nodemailer.createTransport({
  host: 'smtp.gmail.com',
  port: 465,
  secure: true,
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASS,
  },
});

export const sendEmail = async ({ to, subject, html }) => {
  if (!to) return { skipped: true, reason: 'No email address' };

  const result = await transporter.sendMail({
    from: `"Kaliluni Coffee Cooperative" <${process.env.EMAIL_USER}>`,
    to,
    subject,
    html,
  });

  return { success: true, messageId: result.messageId };
};
