
import { sendSMS } from '../services/smsService.js';

export const testSMS = async (req, res) => {
  try {
    const { phone } = req.body;

    if (!phone) {
      return res.status(400).json({
        success: false,
        message: 'Phone number is required',
      });
    }

    const response = await sendSMS({
      to: phone,
      message:
        'Hello! This is a test SMS from Kaliluni Coffee Cooperative. SMS notifications are being configured successfully.',
    });

    return res.status(200).json({
      success: true,
      message: 'SMS request submitted to Africa\'s Talking',
      data: response,
    });
  } catch (error) {
    console.error(
      'SMS test error:',
      error.response?.data || error.message
    );

    return res.status(500).json({
      success: false,
      message: 'SMS sending failed',
      error: error.response?.data || error.message,
    });
  }
};
