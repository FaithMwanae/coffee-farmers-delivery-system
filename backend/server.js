import 'dotenv/config';

import express from 'express';
import cors from 'cors';
import morgan from 'morgan';
import path from 'path';
import { fileURLToPath } from 'url';

// ============================================
// ROUTE IMPORTS
// ============================================
import authRoutes from './routes/authRoutes.js';
import farmerRoutes from './routes/farmerRoutes.js';
import staffRoutes from './routes/staffRoutes.js';
import deliveryRoutes from './routes/deliveryRoutes.js';
import adminRoutes from './routes/adminRoutes.js';
import announcementRoutes from './routes/announcementRoutes.js';
import ceoRoutes from './routes/ceoRoutes.js';
import formsRoutes from './routes/formsRoutes.js';
import verifyRoutes from './routes/verifyRoutes.js';
import inputRoutes from './routes/inputRoutes.js';
import paymentRoutes from './routes/paymentRoutes.js';
import notificationRoutes from './routes/notificationRoutes.js';

// ============================================
// EMAIL SERVICE - BREVO
// ============================================
import {
  initEmailService,
  isEmailEnabled,
} from './config/email.js';

// ============================================
// ERROR HANDLING MIDDLEWARE
// ============================================
import {
  errorHandler,
  notFound,
} from './middleware/errorHandler.js';

// ⭐ RECONCILER
import { startReconciler } from './services/reconciler.js';

// ============================================
// APPLICATION CONFIGURATION
// ============================================
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 5000;

// ============================================
// CORS CONFIGURATION
// ============================================
const allowedOrigins = [
  'http://localhost:5173',
  'http://localhost:3000',
  'http://localhost:10000',
];

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) {
        return callback(null, true);
      }

      if (
        allowedOrigins.includes(origin) ||
        /\.vercel\.app$/.test(origin) ||
        /\.onrender\.com$/.test(origin)
      ) {
        return callback(null, true);
      }

      return callback(
        new Error(`CORS blocked: ${origin}`)
      );
    },
    credentials: true,
  })
);

// ============================================
// REQUEST PARSING AND LOGGING
// ============================================
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(morgan('dev'));

// ============================================
// STATIC FILES - UPLOADS
// ============================================
app.use(
  '/api/uploads',
  express.static(path.join(__dirname, 'uploads'))
);

// ============================================
// HEALTH CHECK
// ============================================
app.get('/', (req, res) => {
  res.status(200).json({
    success: true,
    message: 'Kaliluni Coffee Farmers Delivery System API',
    version: '1.0.0',

    services: {
      email: isEmailEnabled()
        ? 'Brevo HTTP API enabled'
        : 'Email disabled',
      sms: 'Configured separately',
      payments: 'M-Pesa handled through payment routes',
    },

    endpoints: {
      auth: '/api/auth',
      farmer: '/api/farmer',
      staff: '/api/staff',
      deliveries: '/api/staff/deliveries',
      admin: '/api/admin',
      ceo: '/api/ceo',
      announcements: '/api/announcements',
      forms: '/api/forms',
      verify: '/api/verify',
      payments: '/api/payments',
      notifications: '/api/notifications',
      smsTest: '/api/notifications/test-sms',
      uploads: '/api/uploads',
    },
  });
});

// ============================================
// APPLICATION ROUTES
// ============================================

// Authentication
app.use('/api/auth', authRoutes);
app.use('/api', authRoutes);

// Farmer
app.use('/api/farmer', farmerRoutes);

// Administration
app.use('/api/admin', adminRoutes);
app.use('/api/ceo', ceoRoutes);

// Announcements and forms
app.use('/api/announcements', announcementRoutes);
app.use('/api/forms', formsRoutes);

// Verification
app.use('/api/verify', verifyRoutes);

// Dedicated delivery routes
app.use('/api/staff/deliveries', deliveryRoutes);

// Staff input routes
app.use('/api/staff/inputs', inputRoutes);

// Remaining staff routes
app.use('/api/staff', staffRoutes);

// Payments and M-Pesa callbacks
app.use('/api/payments', paymentRoutes);

// SMS notifications
app.use('/api/notifications', notificationRoutes);

// ============================================
// ERROR HANDLING
// ============================================
app.use(notFound);
app.use(errorHandler);

// ============================================
// START SERVER
// ============================================
const startServer = async () => {
  try {
    await initEmailService();
  } catch (err) {
    console.error(
      'Brevo email initialization failed:',
      err.message
    );
  }

  // ⭐ Start the background STK reconciler
  startReconciler();

  // Production email configuration warning
  if (
    process.env.NODE_ENV === 'production' &&
    !isEmailEnabled()
  ) {
    console.error('');
    console.error('--------------------------------------------');
    console.error('PRODUCTION RUNNING WITHOUT EMAIL');
    console.error('Password reset emails may not work.');
    console.error(
      'Check BREVO_API_KEY, EMAIL_FROM and EMAIL_FROM_NAME.'
    );
    console.error('--------------------------------------------');
    console.error('');
  }

  // Start Express server
  app.listen(PORT, () => {
    console.log('');
    console.log('===========================================');
    console.log(' KALILUNI COFFEE API SERVER');
    console.log('===========================================');
    console.log(`Server running on port: ${PORT}`);
    console.log(
      `Environment: ${process.env.NODE_ENV || 'development'}`
    );
    console.log('Delivery routes: /api/staff/deliveries');
    console.log('Input routes: /api/staff/inputs');
    console.log('Payment routes: /api/payments');
    console.log('SMS routes: /api/notifications');
    console.log(
      `Email service: ${
        isEmailEnabled()
          ? 'enabled (Brevo HTTP API)'
          : 'disabled'
      }`
    );
    console.log('STK Reconciler: enabled (every 5 minutes)');
    console.log('===========================================');
    console.log('');
  });
};

// ============================================
// HANDLE SERVER STARTUP ERRORS
// ============================================
startServer().catch((err) => {
  console.error('Server startup failed:', err);
  process.exit(1);
});

export default app;