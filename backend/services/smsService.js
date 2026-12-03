
import axios from 'axios';

const normalizePhone = (phone) => {
  let number = String(phone || '').replace(/\D/g, '');

  if (number.startsWith('0')) {
    number = '254' + number.slice(1);
  } else if (number.startsWith('7') || number.startsWith('1')) {
    number = '254' + number;
  }

  if (!/^254[17]\d{8}$/.test(number)) {
    throw new Error('Invalid Kenyan phone number');
  }

  return `+${number}`;
};

export const sendSMS = async ({ to, message }) => {
  const isSandbox = process.env.AT_ENV !== 'production';

  const username = isSandbox ? 'sandbox' : process.env.AT_USERNAME;
  const apiKey = process.env.AT_API_KEY;

  if (!apiKey || !username) {
    throw new Error("Africa's Talking credentials missing");
  }

  const endpoint = isSandbox
    ? 'https://api.sandbox.africastalking.com/version1/messaging'
    : 'https://api.africastalking.com/version1/messaging';

  const payload = new URLSearchParams({
    username,
    to: normalizePhone(to),
    message,
  });

  if (!isSandbox && process.env.AT_SENDER_ID) {
    payload.append('from', process.env.AT_SENDER_ID);
  }

  const response = await axios.post(
    endpoint,
    payload.toString(),
    {
      headers: {
        apiKey,
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      timeout: 15000,
    }
  );

  return response.data;
};
