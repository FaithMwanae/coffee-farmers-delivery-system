import axios from 'axios';
import crypto from 'crypto';

const BASE_URL =
  process.env.MPESA_ENV === 'production'
    ? 'https://api.safaricom.co.ke'
    : 'https://sandbox.safaricom.co.ke';

const API_BASE_URL =
  process.env.API_BASE_URL || 'https://kaliluni-backend.onrender.com';

// OAuth token cache
let cachedToken = null;
let tokenExpiry = 0;

export const getAccessToken = async () => {
  if (cachedToken && Date.now() < tokenExpiry) {
    return cachedToken;
  }

  const key = process.env.MPESA_CONSUMER_KEY;
  const secret = process.env.MPESA_CONSUMER_SECRET;

  if (!key || !secret) {
    throw new Error('M-Pesa consumer credentials (KEY/SECRET) are missing from environment variables.');
  }

  const auth = Buffer.from(`${key}:${secret}`).toString('base64');

  try {
    const response = await axios.get(
      `${BASE_URL}/oauth/v1/generate?grant_type=client_credentials`,
      {
        headers: {
          Authorization: `Basic ${auth}`,
        },
      }
    );

    cachedToken = response.data.access_token;
    tokenExpiry = Date.now() + (Number(response.data.expires_in || 3599) - 60) * 1000;
    return cachedToken;
  } catch (error) {
    console.error('M-Pesa Auth Error:', error.response?.data || error.message);
    throw new Error('Failed to authenticate with M-Pesa. Check your Consumer Key and Secret.');
  }
};

// B2C security credential
export const generateSecurityCredential = () => {
  const credential = process.env.MPESA_SECURITY_CREDENTIAL;

  if (!credential) {
    throw new Error('MPESA_SECURITY_CREDENTIAL is missing.');
  }

  return credential;
};

// Normalize Kenyan phone numbers
const formatPhoneNumber = (phone) => {
  let number = String(phone).replace(/\D/g, '');

  // Handle 07XXXXXXXX or 01XXXXXXXX
  if (number.startsWith('0')) {
    number = '254' + number.slice(1);
  }
  // Handle 7XXXXXXXX or 1XXXXXXXX
  else if (number.length === 9 && (number.startsWith('7') || number.startsWith('1'))) {
    number = '254' + number;
  }

  if (!number.startsWith('254') || number.length !== 12) {
    throw new Error(`Invalid phone number format: ${number}. Must be 12 digits starting with 254.`);
  }

  return number;
};

// ============================================
// B2C - PAY FARMERS
// ============================================
export const sendB2CPayment = async ({
  phone,
  amount,
  remarks,
  occasion,
  callbackRef,
}) => {
  const token = await getAccessToken();
  const securityCredential = generateSecurityCredential();
  const msisdn = formatPhoneNumber(phone);
  const shortcode = process.env.MPESA_B2C_SHORTCODE;

  if (!shortcode) throw new Error('MPESA_B2C_SHORTCODE is missing.');
  if (!process.env.MPESA_INITIATOR_NAME) throw new Error('MPESA_INITIATOR_NAME is missing.');

  const conversationId = callbackRef || `B2C-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;

  const payload = {
    OriginatorConversationID: conversationId,
    InitiatorName: process.env.MPESA_INITIATOR_NAME,
    SecurityCredential: securityCredential,
    CommandID: 'BusinessPayment',
    Amount: Math.floor(Number(amount)),
    PartyA: shortcode,
    PartyB: msisdn,
    Remarks: String(remarks || 'Cooperative Payment').slice(0, 100),
    QueueTimeOutURL: `${API_BASE_URL}/api/payments/mpesa/timeout`,
    ResultURL: `${API_BASE_URL}/api/payments/mpesa/b2c-callback`,
    Occasion: String(occasion || 'Farmer Payout').slice(0, 100),
  };

  try {
    const response = await axios.post(
      `${BASE_URL}/mpesa/b2c/v3/paymentrequest`,
      payload,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
      }
    );

    return {
      ...response.data,
      reference: conversationId,
    };
  } catch (error) {
    const mpesaError = error.response?.data?.errorMessage || error.response?.data?.errorCode || error.message;
    console.error('M-Pesa B2C Error:', mpesaError);
    throw new Error(`B2C Failed: ${mpesaError}`);
  }
};

// ============================================
// STK PUSH - COLLECT PAYMENTS FROM FARMERS
// ============================================
export const initiateStkPush = async ({
  phone,
  amount,
  accountRef,
  description,
}) => {
  const token = await getAccessToken();
  const msisdn = formatPhoneNumber(phone);

  // Sandbox shortcode fallback; production uses Render setting
  const shortcode = process.env.MPESA_ENV === 'production'
    ? process.env.MPESA_STK_SHORTCODE
    : process.env.MPESA_STK_SHORTCODE || '174379';

  const passkey = process.env.MPESA_PASSKEY;

  if (!shortcode) throw new Error('MPESA_STK_SHORTCODE is missing.');
  if (!passkey) throw new Error('MPESA_PASSKEY is missing.');

  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');

  const timestamp = d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());

  const password = Buffer.from(`${shortcode}${passkey}${timestamp}`).toString('base64');

  const payload = {
    BusinessShortCode: shortcode,
    Password: password,
    Timestamp: timestamp,
    TransactionType: 'CustomerPayBillOnline',
    Amount: Math.floor(Number(amount)),
    PartyA: msisdn,
    PartyB: shortcode,
    PhoneNumber: msisdn,
    CallBackURL: `${API_BASE_URL}/api/payments/mpesa/stk-callback`,
    AccountReference: String(accountRef || 'KFCS-Input').slice(0, 12),
    TransactionDesc: String(description || 'Farm input').slice(0, 13),
  };

  try {
    const response = await axios.post(
      `${BASE_URL}/mpesa/stkpush/v1/processrequest`,
      payload,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
      }
    );

    return response.data;
  } catch (error) {
    // Extract the exact reason Safaricom rejected the request
    const mpesaError = error.response?.data?.errorMessage || error.response?.data?.errorCode || error.message;
    console.error('M-Pesa STK Push Error:', mpesaError);
    throw new Error(`M-Pesa Error: ${mpesaError}`);
  }
};