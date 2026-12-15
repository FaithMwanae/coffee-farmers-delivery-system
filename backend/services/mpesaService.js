import axios from 'axios';
import crypto from 'crypto';

// ============================================
// MPESA CONFIGURATION
// ============================================

const MPESA_ENV =
  String(process.env.MPESA_ENV || 'sandbox')
    .trim()
    .toLowerCase();

const BASE_URL =
  MPESA_ENV === 'production'
    ? 'https://api.safaricom.co.ke'
    : 'https://sandbox.safaricom.co.ke';

const SANDBOX_B2C_TEST_MSISDN =
  String(
    process.env.MPESA_B2C_TEST_RECIPIENT || '254708374149'
  ).trim();

const B2C_ENDPOINT = '/mpesa/b2c/v3/paymentrequest';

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
    (variable) =>
      !String(process.env[variable] || '').trim()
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
  enhancedError.isDarajaRejection =
    Boolean(error.isDarajaRejection);
  enhancedError.isPreRequestError =
    Boolean(error.isPreRequestError);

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
// RESOLVE B2C RECIPIENT
// ============================================

const resolveB2CRecipient = (phone) => {
  if (MPESA_ENV === 'sandbox') {
    if (!/^\d{5,15}$/.test(SANDBOX_B2C_TEST_MSISDN)) {
      throw createPreRequestError(
        'MPESA_B2C_TEST_RECIPIENT must contain 5 to 15 digits.'
      );
    }

    return SANDBOX_B2C_TEST_MSISDN;
  }

  return cleanPhoneNumber(phone);
};

// ============================================
// MASK PHONE NUMBER FOR LOGGING
// ============================================

const maskPhoneNumber = (phone) => {
  const value = String(phone || '');

  if (value.length < 7) {
    return '********';
  }

  return `${value.slice(0, 6)}****${value.slice(-2)}`;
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
// SHORT ORIGINATOR CONVERSATION ID
// ============================================

/**
 * Daraja requires OriginatorConversationID to stay under 20 chars.
 * Example output: B2C123456789123 (15 chars)
 */
const makeShortOriginatorId = (prefix = 'B2C') => {
  const cleanPrefix =
    String(prefix || 'B2C')
      .replace(/[^A-Za-z0-9]/g, '')
      .slice(0, 4) || 'B2C';

  const timePart = Date.now().toString().slice(-8);
  const randomPart = Math.floor(Math.random() * 900 + 100);

  return `${cleanPrefix}${timePart}${randomPart}`.slice(0, 20);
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

      const expiresInSec =
        Number(response.data.expires_in) || 3599;

      cachedToken = response.data.access_token;

      tokenExpiresAt =
        Date.now() +
        Math.max(expiresInSec - 60, 30) * 1000;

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
// ACCESS TOKEN BEFORE REQUEST
// ============================================

const getAccessTokenBeforeRequest = async () => {
  try {
    return await getAccessToken();
  } catch (error) {
    error.isPreRequestError = true;
    throw error;
  }
};

// ============================================
// SHARED B2C REQUEST
// ============================================

const sendB2CRequest = async ({
  recipient,
  amount,
  remarks,
  occasion,
  conversationId,
  testMode = false,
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
      'Missing MPESA_B2C_RESULT_URL.'
    );
  }

  const partyA = String(
    process.env.MPESA_B2C_SHORTCODE
  ).trim();

  const initiatorName = String(
    process.env.MPESA_INITIATOR_NAME || ''
  ).trim();

  // Strip any accidental spaces/newlines from Base64 credential.
  const securityCredential = String(
    process.env.MPESA_SECURITY_CREDENTIAL || ''
  ).replace(/\s+/g, '');

  if (!securityCredential) {
    throw createPreRequestError(
      'MPESA_SECURITY_CREDENTIAL is empty after sanitization.'
    );
  }

  const paymentAmount = validateAmount(amount);

  if (!/^\d+$/.test(partyA)) {
    throw createPreRequestError(
      'MPESA_B2C_SHORTCODE must contain only digits.'
    );
  }

  const resolvedRecipient =
    MPESA_ENV === 'sandbox'
      ? resolveB2CRecipient(recipient)
      : cleanPhoneNumber(recipient);

  if (!/^\d{5,15}$/.test(resolvedRecipient)) {
    throw createPreRequestError(
      'The B2C recipient must contain 5 to 15 digits.'
    );
  }

  const accessToken = await getAccessTokenBeforeRequest();

  const originatorId = String(
    conversationId ||
      makeShortOriginatorId(testMode ? 'TST' : 'B2C')
  )
    .replace(/[^A-Za-z0-9]/g, '')
    .slice(0, 20);

  const payload = {
    OriginatorConversationID: originatorId,
    InitiatorName: initiatorName,
    SecurityCredential: securityCredential,
    CommandID: 'BusinessPayment',
    Amount: paymentAmount,
    PartyA: partyA,
    PartyB: resolvedRecipient,
    Remarks: String(
      remarks || 'Kaliluni Farmer Payment'
    ).slice(0, 100),
    QueueTimeOutURL:
      process.env.MPESA_B2C_TIMEOUT_URL,
    ResultURL: b2cResultUrl,
    // Safaricom documentation uses "Occassion" (double s).
    Occassion: String(
      occasion || 'Coffee Payment'
    ).slice(0, 100),
  };

  try {
    console.log('[B2C REQUEST DIAGNOSTICS]', {
      environment: MPESA_ENV,
      testMode,
      baseURL: BASE_URL,
      endpoint: B2C_ENDPOINT,
      partyA: payload.PartyA,
      partyALength: payload.PartyA.length,
      partyB:
        MPESA_ENV === 'sandbox'
          ? payload.PartyB
          : maskPhoneNumber(payload.PartyB),
      initiatorName: payload.InitiatorName,
      amount: payload.Amount,
      commandID: payload.CommandID,
      originatorConversationID:
        payload.OriginatorConversationID,
      originatorLength:
        payload.OriginatorConversationID.length,
      resultURLConfigured: Boolean(payload.ResultURL),
      timeoutURLConfigured: Boolean(
        payload.QueueTimeOutURL
      ),
      securityCredentialConfigured:
        Boolean(payload.SecurityCredential),
      securityCredentialLength:
        payload.SecurityCredential.length,
    });

    const response = await http.post(
      B2C_ENDPOINT,
      payload,
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      }
    );

    console.log('[B2C RESPONSE]', {
      testMode,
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
      'Unable to initiate B2C payment.'
    );
  }
};

// ============================================
// 1. NORMAL B2C - PAY ACTUAL FARMERS
// ============================================

export const initiateB2C = async ({
  phone,
  amount,
  remarks,
  occasion,
  conversationId,
}) => {
  const recipient = resolveB2CRecipient(phone);

  return sendB2CRequest({
    recipient,
    amount,
    remarks,
    occasion,
    conversationId,
    testMode: false,
  });
};

// ============================================
// 2. B2C SANDBOX TEST
// ============================================

export const initiateB2CTest = async ({
  amount,
  remarks,
  occasion,
  conversationId,
}) => {
  if (MPESA_ENV !== 'sandbox') {
    throw createPreRequestError(
      'B2C test payments are only allowed in the sandbox environment.'
    );
  }

  if (
    String(process.env.MPESA_B2C_TEST_MODE || '')
      .trim()
      .toLowerCase() !== 'true'
  ) {
    throw createPreRequestError(
      'B2C test mode is disabled.'
    );
  }

  if (!/^\d{5,15}$/.test(SANDBOX_B2C_TEST_MSISDN)) {
    throw createPreRequestError(
      'MPESA_B2C_TEST_RECIPIENT must contain 5 to 15 digits.'
    );
  }

  return sendB2CRequest({
    recipient: SANDBOX_B2C_TEST_MSISDN,
    amount,
    remarks: remarks || 'Kaliluni B2C Sandbox Test',
    occasion: occasion || 'Sandbox Integration Test',
    conversationId:
      conversationId || makeShortOriginatorId('TST'),
    testMode: true,
  });
};

// ============================================
// 3. STK PUSH - FARM INPUT PAYMENTS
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
    AccountReference: String(
      accountReference || 'KFCS INPUT'
    ).slice(0, 12),
    TransactionDesc: String(
      description || 'Kaliluni Farm Inputs Payment'
    ).slice(0, 13),
  };

  try {
    console.log('[STK REQUEST]', {
      environment: MPESA_ENV,
      shortcode,
      phone: maskPhoneNumber(cleanPhone),
      amount: paymentAmount,
      callbackConfigured: Boolean(payload.CallBackURL),
    });

    const response = await http.post(
      '/mpesa/stkpush/v1/processrequest',
      payload,
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      }
    );

    console.log('[STK PUSH RESPONSE]', {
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
// 4. STK QUERY - CHECK EXISTING PAYMENT STATUS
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

  const accessToken = await getAccessTokenBeforeRequest();

  const payload = {
    BusinessShortCode: shortcode,
    Password: password,
    Timestamp: timestamp,
    CheckoutRequestID: checkoutRequestId.trim(),
  };

  try {
    console.log('[STK QUERY REQUEST]', {
      checkoutRequestId: checkoutRequestId.trim(),
      shortcode,
      environment: MPESA_ENV,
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

    console.log('[STK QUERY RESPONSE]', response.data);

    return response.data;

  } catch (error) {
    throw handleDarajaError(
      error,
      'Unable to query M-Pesa STK transaction.'
    );
  }
};

// ============================================
// 5. GENERATE INTERNAL PAYMENT REFERENCE
// ============================================

export const generatePaymentReference = (prefix = 'PAY') => {
  return makeShortOriginatorId(prefix);
};

// ============================================
// 6. CHECK MPESA CONFIGURATION
// ============================================

export const getMpesaEnvironment = () => ({
  environment: MPESA_ENV,
  baseUrl: BASE_URL,
  b2cEndpoint: B2C_ENDPOINT,
  sandboxB2CTestRecipient: SANDBOX_B2C_TEST_MSISDN,
  stkShortcode:
    process.env.MPESA_STK_SHORTCODE || '174379',
  b2cShortcodeConfigured: Boolean(
    process.env.MPESA_B2C_SHORTCODE
  ),
  b2cConfigured:
    [
      'MPESA_B2C_SHORTCODE',
      'MPESA_INITIATOR_NAME',
      'MPESA_SECURITY_CREDENTIAL',
      'MPESA_B2C_TIMEOUT_URL',
    ].every((variable) =>
      Boolean(String(process.env[variable] || '').trim())
    ) &&
    Boolean(
      process.env.MPESA_B2C_RESULT_URL ||
        process.env.MPESA_B2C_CALLBACK_URL
    ),
  b2cTestModeEnabled:
    MPESA_ENV === 'sandbox' &&
    String(process.env.MPESA_B2C_TEST_MODE || '')
      .trim()
      .toLowerCase() === 'true',
  b2cTestRecipientConfigured: Boolean(
    process.env.MPESA_B2C_TEST_RECIPIENT
  ),
  stkConfigured: [
    'MPESA_PASSKEY',
    'MPESA_CALLBACK_URL',
  ].every((variable) =>
    Boolean(String(process.env[variable] || '').trim())
  ),
  credentialsConfigured: [
    'MPESA_CONSUMER_KEY',
    'MPESA_CONSUMER_SECRET',
  ].every((variable) =>
    Boolean(String(process.env[variable] || '').trim())
  ),
});