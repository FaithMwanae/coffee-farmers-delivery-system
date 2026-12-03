
import { sendEmail } from './emailService.js';
import { sendSMS } from './smsService.js';

export const notifyFarmer = async ({
  farmer,
  subject,
  message,
  html,
}) => {
  const results = await Promise.allSettled([
    farmer.email
      ? sendEmail({
          to: farmer.email,
          subject,
          html,
        })
      : Promise.resolve({ skipped: true }),

    farmer.phone
      ? sendSMS({
          to: farmer.phone,
          message,
        })
      : Promise.resolve({ skipped: true }),
  ]);

  results.forEach((result, index) => {
    const channel = index === 0 ? 'EMAIL' : 'SMS';

    if (result.status === 'rejected') {
      console.error(
        `${channel} notification failed:`,
        result.reason.message
      );
    } else {
      console.log(`${channel} notification result:`, result.value);
    }
  });

  return results;
};
