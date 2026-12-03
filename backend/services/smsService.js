
import axios from 'axios';

const normalizePhone = (phone) => {
  let number = String(phone || '').replace(/\D/g, '');

  if (number.startsWith('0')) number = '254' + number.slice(1);
  if (number.startsWith('7') || number.startsWith('1')) {
    number = '254' + number;
  }

  if (!/^254[17]\d{8}$/.test(number)) {
    throw new Error('Invalid Kenyan phone number');
  }

  return `+${number}`;
};

export const sendSMS = async ({ to, message }) => {
  const username = process.env.AT_USERNAME;
  const apiKey = process.env.AT_API_KEY;

  if (!username || !apiKey) {
    throw new Error('Africa\'s Talking credentials are missing');
  }

  const response = await axios.post(
    'https://api.africastalking.com/version1/messaging',
    new URLSearchParams({
      username,
      to: normalizePhone(to),
      message,
      ...(process.env.AT_SENDER_ID
        ? { from: process.env.AT_SENDER_ID }
        : {}),
    }).toString(),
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
