import axios from 'axios';

// Automatically switch between Sandbox and Production based on your Render env
const BASE_URL = process.env.MPESA_ENV === 'production' 
  ? 'https://api.safaricom.co.ke' 
  : 'https://sandbox.safaricom.co.ke';

// Helper: Generate OAuth Token
const getAccessToken = async () => {
  const consumerKey = process.env.MPESA_CONSUMER_KEY;
  const consumerSecret = process.env.MPESA_CONSUMER_SECRET;
  const auth = Buffer.from(`${consumerKey}:${consumerSecret}`).toString('base64');
  
  const res = await axios.get(`${BASE_URL}/oauth/v1/generate?grant_type=client_credentials`, {
    headers: { Authorization: `Basic ${auth}` },
  });
  return res.data.access_token;
};

// ============================================
// 1. B2C (SENDING MONEY TO FARMERS)
// ============================================
export const initiateB2C = async ({ phone, amount, remarks, occasion }) => {
  try {
    const accessToken = await getAccessToken();
    const shortcode = process.env.MPESA_B2C_SHORTCODE;
    const initiatorName = process.env.MPESA_INITIATOR_NAME;
    const securityCredential = process.env.MPESA_SECURITY_CREDENTIAL;

    // Clean phone (must be 2547XXXXXXXX or 2541XXXXXXXX)
    let cleanPhone = String(phone).replace(/\D/g, '');
    if (cleanPhone.startsWith('0')) cleanPhone = '254' + cleanPhone.slice(1);

    const payload = {
      OriginatorConversationID: `B2C-${Date.now()}`,
      InitiatorName: initiatorName,
      SecurityCredential: securityCredential,
      CommandID: 'BusinessPayment',
      Amount: Math.round(Number(amount)),
      PartyA: shortcode,
      PartyB: cleanPhone,
      Remarks: remarks || 'Payout',
      QueueTimeOutURL: process.env.MPESA_B2C_TIMEOUT_URL, // Make sure this is in Render
      ResultURL: process.env.MPESA_B2C_RESULT_URL,       // Make sure this is in Render
      Occasion: occasion || 'Payout',
    };

    const response = await axios.post(
      `${BASE_URL}/mpesa/b2c/v1/paymentrequest`,
      payload,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );

    return response.data;
  } catch (error) {
    console.error('B2C Error:', error.response?.data || error.message);
    throw error;
  }
};

// ============================================
// 2. STK PUSH (COLLECTING MONEY FOR INPUTS)
// ============================================
export const initiateStkPush = async ({ phone, amount, accountReference, description }) => {
  try {
    const accessToken = await getAccessToken();
    const shortcode = process.env.MPESA_STK_SHORTCODE || '174379';
    const passkey = process.env.MPESA_PASSKEY; // Using your exact Render variable
    const callbackURL = process.env.MPESA_CALLBACK_URL; // Using your exact Render variable

    // Generate EAT Timestamp (UTC+3)
    const now = new Date();
    const eatDate = new Date(now.getTime() + (3 * 60 * 60 * 1000));
    const timestamp = eatDate.toISOString().replace(/[-T:.Z]/g, '').slice(0, 14);
    
    // Generate Password
    const password = Buffer.from(`${shortcode}${passkey}${timestamp}`).toString('base64');

    // Clean phone
    let cleanPhone = String(phone).replace(/\D/g, '');
    if (cleanPhone.startsWith('0')) cleanPhone = '254' + cleanPhone.slice(1);

    const payload = {
      BusinessShortCode: shortcode,
      Password: password,
      Timestamp: timestamp,
      TransactionType: 'CustomerPayBillOnline',
      Amount: Math.round(Number(amount)),
      PartyA: cleanPhone,
      PartyB: shortcode,
      PhoneNumber: cleanPhone,
      CallBackURL: callbackURL,
      AccountReference: accountReference || 'KFCS Input',
      TransactionDesc: description || 'Payment for farm inputs',
    };

    console.log('Sending STK Push Payload:', payload);

    const response = await axios.post(
      `${BASE_URL}/mpesa/stkpush/v1/processrequest`,
      payload,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );

    return response.data;
  } catch (error) {
    console.error('STK Push Error Details:', error.response?.data || error.message);
    throw error;
  }
};