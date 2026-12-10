import axios from 'axios';
import crypto from 'crypto';

// ============================================
// MPESA CONFIGURATION
// ============================================

// Keep MPESA_ENV=sandbox while testing.
// Production requires separate approval
// and production credentials.

const BASE_URL =
  process.env.MPESA_ENV === 'production'
    ? 'https://api.safaricom.co.ke'
    : 'https://sandbox.safaricom.co.ke';

const http = axios.create({
  baseURL: BASE_URL,
  timeout: 30000,
  headers: {
    'Content-Type': 'application/json',
  },
});

// ============================================
// ENVIRONMENT VALIDATION
// ============================================

const createPreRequestError = (message) => {
  const err = new Error(message);
  err.isPreRequestError = true;
  return err;
};

const requireEnv = (variables) => {
  const missing = variables.filter(
    (variable) => !process.env[variable]
  );

  if (missing.length > 0) {
    throw createPreRequestError(
      `Missing M-Pesa environment variables: ${missing.join(', ')}`
    );
  }
};

// ============================================
// SAFARICOM ERROR HANDLING
// ============================================

const handleDarajaError = (error, defaultMessage) => {
  const apiResponse = error.response?.data;

  console.error(
    'Safaricom API Error:',
    JSON.stringify(apiResponse || error.message, null, 2)
  );

  const message =
    apiResponse?.errorMessage ||
    apiResponse?.ResponseDescription ||
    apiResponse?.CustomerMessage ||
    error.message ||
    defaultMessage;

  const enhancedError = new Error(message);

  enhancedError.response = error.response;
  enhancedError.code = error.code;
  enhancedError.status = error.response?.status;
  enhancedError.data = apiResponse || error.data;
  enhancedError.isDarajaRejection = Boolean(error.isDarajaRejection);
  enhancedError.isPreRequestError = Boolean(error.isPreRequestError);

  return enhancedError;
};

// ============================================
// PHONE NUMBER VALIDATION
// ============================================

export const cleanPhoneNumber = (phone) => {
  let cleanPhone = String(phone || '').replace(/\D/g, '');

  if (cleanPhone.startsWith('0')) {
    cleanPhone = '254' + cleanPhone.slice(1);
  }

  if (
    cleanPhone.startsWith('7') ||
    cleanPhone.startsWith('1')
  ) {
    cleanPhone = '254' + cleanPhone;
  }

  if (!/^254[17]\d{8}$/.test(cleanPhone)) {
    throw createPreRequestError(
      'Invalid Kenyan M-Pesa phone number. Use 07XXXXXXXX or 2547XXXXXXXX.'
    );
  }

  return cleanPhone;
};

// ============================================
// AMOUNT VALIDATION
// ============================================

export const validateAmount = (amount) => {
  const value = Number(amount);

  if (
    !Number.isFinite(value) ||
    !Number.isInteger(value) ||
    value <= 0
  ) {
    throw createPreRequestError(
      'Payment amount must be a positive whole number.'
    );
  }

  return value;
};

// ============================================
// GENERATE OAUTH ACCESS TOKEN (WITH CACHE)
// ============================================

let cachedToken = null;
let tokenExpiresAt = 0;
let tokenRefreshPromise = null;

export const getAccessToken = async () => {
  requireEnv([
    'MPESA_CONSUMER_KEY',
    'MPESA_CONSUMER_SECRET',
  ]);

  if (cachedToken && Date.now() < tokenExpiresAt) {
    return cachedToken;
  }

  if (tokenRefreshPromise) {
    return tokenRefreshPromise;
  }

  const consumerKey = process.env.MPESA_CONSUMER_KEY;
  const consumerSecret = process.env.MPESA_CONSUMER_SECRET;

  const auth = Buffer.from(
    `${consumerKey}:${consumerSecret}`
  ).toString('base64');

  tokenRefreshPromise = (async () => {
    try {
      const response = await http.get(
        '/oauth/v1/generate?grant_type=client_credentials',
        {
          headers: {
            Authorization: `Basic ${auth}`,
          },
        }
      );

      if (!response.data?.access_token) {
        throw new Error(
          'Safaricom did not return an access token.'
        );
      }

      const expiresInSec = Number(response.data.expires_in) || 3599;
      cachedToken = response.data.access_token;
      tokenExpiresAt =
        Date.now() + Math.max(expiresInSec - 60, 30) * 1000;

      return cachedToken;

    } catch (error) {
      cachedToken = null;
      tokenExpiresAt = 0;
      throw handleDarajaError(
        error,
        'Failed to authenticate with Safaricom.'
      );
    } finally {
      tokenRefreshPromise = null;
    }
  })();

  return tokenRefreshPromise;
};

// ============================================
// GENERATE STK TIMESTAMP (EAT)
// ============================================

export const generateTimestamp = () => {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Nairobi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date());

  const values = {};

  for (const part of parts) {
    values[part.type] = part.value;
  }

  return (
    values.year +
    values.month +
    values.day +
    values.hour +
    values.minute +
    values.second
  );
};

// ============================================
// 1. B2C - PAY FARMERS
// ============================================

const getAccessTokenBeforeRequest = async () => {
  try {
    return await getAccessToken();
  } catch (error) {
    error.isPreRequestError = true;
    throw error;
  }
};

export const initiateB2C = async ({
  phone,
  amount,
  remarks,
  occasion,
  conversationId, // ⭐ NEW: Unique reference per payout
}) => {
  requireEnv([
    'MPESA_B2C_SHORTCODE',
    'MPESA_INITIATOR_NAME',
    'MPESA_SECURITY_CREDENTIAL',
    'MPESA_B2C_TIMEOUT_URL',
  ]);

  const b2cResultUrl =
    process.env.MPESA_B2C_RESULT_URL ||
    process.env.MPESA_B2C_CALLBACK_URL;

  if (!b2cResultUrl) {
    throw createPreRequestError(
      'Missing M-Pesa environment variables: MPESA_B2C_RESULT_URL'
    );
  }

  const cleanPhone = cleanPhoneNumber(phone);
  const paymentAmount = validateAmount(amount);

  const accessToken = await getAccessTokenBeforeRequest();

  // ⭐ Generate a unique OriginatorConversationID if not provided
  const originatorId =
    conversationId ||
    `B2C-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;

  const payload = {
    OriginatorConversationID: originatorId, // ⭐ NEW: Prevents duplicate rejection

    InitiatorName: process.env.MPESA_INITIATOR_NAME,

    SecurityCredential:
      process.env.MPESA_SECURITY_CREDENTIAL,

    CommandID: 'BusinessPayment',

    Amount: paymentAmount,

    PartyA: process.env.MPESA_B2C_SHORTCODE,

    PartyB: cleanPhone,

    Remarks: String(remarks || 'Kaliluni Farmer Payment').slice(0, 100),

    QueueTimeOutURL:
      process.env.MPESA_B2C_TIMEOUT_URL,

    ResultURL: b2cResultUrl,

    Occasion: String(occasion || 'Coffee Payment').slice(0, 100),
  };

  try {
    const response = await http.post(
      '/mpesa/b2c/v1/paymentrequest',
      payload,
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      }
    );

    console.log('B2C request submitted:', {
      responseCode: response.data?.ResponseCode,
      conversationID: response.data?.ConversationID,
      originatorConversationID:
        response.data?.OriginatorConversationID,
      responseDescription:
        response.data?.ResponseDescription,
    });

    if (
      response.data?.ResponseCode !== undefined &&
      String(response.data.ResponseCode) !== '0'
    ) {
      const rejectionError = new Error(
        response.data.ResponseDescription ||
        'Safaricom rejected the B2C request.'
      );
      rejectionError.isDarajaRejection = true;
      rejectionError.data = response.data;
      throw rejectionError;
    }

    return response.data;

  } catch (error) {
    throw handleDarajaError(
      error,
      'Unable to initiate farmer M-Pesa payment.'
    );
  }
};

// ============================================
// 2. STK PUSH - FARM INPUT PAYMENTS
// ============================================

export const initiateStkPush = async ({
  phone,
  amount,
  accountReference,
  description,
}) => {
  requireEnv([
    'MPESA_PASSKEY',
    'MPESA_CALLBACK_URL',
  ]);

  const shortcode =
    process.env.MPESA_STK_SHORTCODE || '174379';

  const cleanPhone = cleanPhoneNumber(phone);
  const paymentAmount = validateAmount(amount);

  const timestamp = generateTimestamp();

  const accessToken = await getAccessTokenBeforeRequest();

  const password = Buffer.from(
    `${shortcode}${process.env.MPESA_PASSKEY}${timestamp}`
  ).toString('base64');

  const payload = {
    BusinessShortCode: shortcode,
    Password: password,
    Timestamp: timestamp,
    TransactionType: 'CustomerPayBillOnline',
    Amount: paymentAmount,
    PartyA: cleanPhone,
    PartyB: shortcode,
    PhoneNumber: cleanPhone,
    CallBackURL: process.env.MPESA_CALLBACK_URL,
    AccountReference:
      String(accountReference || 'KFCS INPUT').slice(0, 12),
    TransactionDesc:
      String(
        description || 'Kaliluni Farm Inputs Payment'
      ).slice(0, 13),
  };

  try {
    console.log('STK CALLBACK URL:', payload.CallBackURL);

    const response = await http.post(
      '/mpesa/stkpush/v1/processrequest',
      payload,
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      }
    );

    console.log('STK Push response:', {
      responseCode: response.data?.ResponseCode,
      checkoutRequestID:
        response.data?.CheckoutRequestID,
      merchantRequestID:
        response.data?.MerchantRequestID,
      customerMessage:
        response.data?.CustomerMessage,
    });

    if (
      response.data?.ResponseCode !== undefined &&
      String(response.data.ResponseCode) !== '0'
    ) {
      const rejectionError = new Error(
        response.data.ResponseDescription ||
        'Safaricom rejected the STK request.'
      );
      rejectionError.isDarajaRejection = true;
      rejectionError.data = response.data;
      throw rejectionError;
    }

    if (!response.data?.CheckoutRequestID) {
      throw new Error(
        'Safaricom did not return a CheckoutRequestID.'
      );
    }

    return response.data;

  } catch (error) {
    throw handleDarajaError(
      error,
      'Unable to initiate farm input payment.'
    );
  }
};

// ============================================
// 3. STK QUERY - CHECK EXISTING PAYMENT STATUS
// ============================================

export const queryStkPush = async (checkoutRequestId) => {
  if (
    !checkoutRequestId ||
    typeof checkoutRequestId !== 'string' ||
    !checkoutRequestId.trim()
  ) {
    throw new Error(
      'A valid CheckoutRequestID is required.'
    );
  }

  requireEnv(['MPESA_PASSKEY']);

  const shortcode =
    process.env.MPESA_STK_SHORTCODE || '174379';

  const passkey = process.env.MPESA_PASSKEY;

  const timestamp = generateTimestamp();

  const password = Buffer.from(
    `${shortcode}${passkey}${timestamp}`
  ).toString('base64');

  const accessToken = await getAccessToken();

  const payload = {
    BusinessShortCode: shortcode,
    Password: password,
    Timestamp: timestamp,
    CheckoutRequestID: checkoutRequestId.trim(),
  };

  try {
    console.log('Initiating STK Query:', {
      checkoutRequestId: checkoutRequestId.trim(),
      shortcode,
      environment:
        process.env.MPESA_ENV || 'sandbox',
    });

    const response = await http.post(
      '/mpesa/stkpushquery/v1/query',
      payload,
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
      }
    );

    console.log('STK QUERY RESPONSE:', response.data);

    return response.data;

  } catch (error) {
    throw handleDarajaError(
      error,
      'Unable to query M-Pesa STK transaction.'
    );
  }
};

// ============================================
// 4. GENERATE INTERNAL PAYMENT REFERENCE
// ============================================

export const generatePaymentReference = (prefix = 'PAY') => {
  return `${prefix}-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
};

// ============================================
// 5. CHECK MPESA CONFIGURATION
// ============================================

export const getMpesaEnvironment = () => ({
  environment:
    process.env.MPESA_ENV === 'production'
      ? 'production'
      : 'sandbox',

  baseUrl: BASE_URL,

  stkShortcode:
    process.env.MPESA_STK_SHORTCODE || '174379',

  b2cConfigured:
    [
      'MPESA_B2C_SHORTCODE',
      'MPESA_INITIATOR_NAME',
      'MPESA_SECURITY_CREDENTIAL',
      'MPESA_B2C_TIMEOUT_URL',
    ].every((variable) => Boolean(process.env[variable])) &&
    Boolean(
      process.env.MPESA_B2C_RESULT_URL ||
      process.env.MPESA_B2C_CALLBACK_URL
    ),

  stkConfigured: [
    'MPESA_PASSKEY',
    'MPESA_CALLBACK_URL',
  ].every((variable) => Boolean(process.env[variable])),

  credentialsConfigured: [
    'MPESA_CONSUMER_KEY',
    'MPESA_CONSUMER_SECRET',
  ].every((variable) => Boolean(process.env[variable])),
});