# Kaliluni Coffee Farmers Delivery System

![React](https://img.shields.io/badge/React-19-blue)
![Vite](https://img.shields.io/badge/Vite-8-purple)
![Node.js](https://img.shields.io/badge/Node.js-ES%20Modules-green)
![Express](https://img.shields.io/badge/Express-5-lightgrey)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Database-blue)
![Bootstrap](https://img.shields.io/badge/Bootstrap-5-7952B3)
![M-Pesa](https://img.shields.io/badge/M--Pesa-Daraja%20B2C%20%26%20STK-brightgreen)
![License](https://img.shields.io/badge/License-ISC-green)

Kaliluni Coffee Farmers Delivery System is an end-to-end digital cooperative platform designed for coffee farmers cooperative societies. The system streamlines cherry delivery logging, QR-verified receipts, farm input requests and issuance, M-Pesa Daraja payouts and STK Push collections, financial accounting (harvest payouts, advances, input deductions), automated SMS/email notifications, membership administration, and cooperative governance.

---

## Table of Contents

- [System Overview](#system-overview)
- [Key Features by Role](#key-features-by-role)
- [Integrations and Core Workflows](#integrations-and-core-workflows)
- [Technology Stack](#technology-stack)
- [Architecture and Workflow](#architecture-and-workflow)
- [Directory Structure](#directory-structure)
- [Database Schema](#database-schema)
- [Getting Started](#getting-started)
- [Environment Variables](#environment-variables)
- [Pre-Seeded Demo Accounts](#pre-seeded-demo-accounts)
- [API Documentation](#api-documentation)
- [Development Scripts](#development-scripts)
- [Author and License](#author-and-license)

---

## System Overview

The Kaliluni Coffee Farmers Delivery System replaces manual paperwork and ledger books in coffee cooperative societies with an automated, transparent, and role-based web platform.

- **Farmers:** Real-time visibility into cherry deliveries, QR-verified weight receipts, advance requests, farm input requests, deductions, payment method details (M-Pesa/Bank), pending balances, downloadable forms, and cooperative notices.
- **Factory and Field Staff:** Rapid digital recording of incoming coffee cherry batches with quality screening, automatic sequential receipt generation (`KAL-YYYY-XXXX`), member registration, farm input approval and issuance (with upfront cash/M-Pesa STK/bank collection), transaction logging, single and bulk M-Pesa B2C/Cash/Bank payout release, printable payment vouchers, and operational reports.
- **Cooperative Administrators:** Centralized control over member and staff user accounts (`farmer`, `staff`, `admin`, `ceo`), cooperative cherry and advance rates per kilogram, annual levies, loan interest rates, farm input inventory and upfront percentage rules, season calendars, manual/scheduled maintenance mode, analytics, and audit logs.
- **Chief Executive Officer (CEO):** Executive oversight of cooperative performance, delivery/payment analytics, approval or rejection of farmer advance requests with audit tracking, and full audit log visibility.

---

## Key Features by Role

### 1. Farmer Portal

- **Farmer Dashboard:** Real-time overview of seasonal metrics (total kilograms delivered, gross earnings, advances taken, paid amounts, net pending balance) and monthly delivery charts.
- **Delivery History & QR Verification:** Searchable record of cherry deliveries with date, weight, receipt numbers, quality grades, and printable/QR-coded `ReceiptCard` linked to `/verify/:receipt`.
- **Self-Service Advance Requests:** Live eligibility calculation (`total_delivered * advance_rate_per_kg` minus active advances) and online advance request submission (`RequestAdvanceModal`).
- **Farm Input Requests:** Browse active cooperative farm inputs inventory and submit quantity requests (`RequestInputModal`) with upfront vs. harvest-deduction breakdown.
- **Transaction History:** Breakdown of advances, farm input deductions, and harvest payout disbursements.
- **Announcements & Forms:** Cooperative news updates with optional attachments and priority badges, plus downloadable PDF forms (Loan Application, Membership Application, Input Request, Payment Query).
- **Profile & Payment Preferences:** Update phone number, location, coffee tree count, SMS opt-in consent, and payout details (preferred method, M-Pesa number, bank name/account/branch).

### 2. Staff Portal

- **Staff Operations Dashboard:** Daily cherry intake summary, active delivering farmers count, and seasonal intake statistics.
- **Record Cherry Delivery:** Record delivery weight per member, grade cherry quality (`Unripe`, `Overripe`, `Fermented`, and `Poor` are logged as `Rejected` and excluded from payable `total_delivered`), add batch remarks, and issue sequential receipt numbers (`KAL-YYYY-XXXX`) with advisory-lock concurrency safety.
- **Farmer Registry:** Searchable member directory (`KFCS-XXXXX`), advance eligibility inspection, and new farmer registration.
- **Farm Input Management:** View pending input requests badge count, approve/reject requests, and issue approved inputs with configurable upfront percentage collected via `Cash`, `M-Pesa STK` (with live status polling and **Retry STK** / **Send STK** from Issued History), `M-Pesa Code`, or `Bank Transfer`, automatically recording the remaining balance as a `Deduction` transaction.
- **Transaction & Payment Processing:** Record advances/deductions, view payable schedules and grouped payout batches (by bank or preferred method), release single or bulk payouts via `M-Pesa` (Daraja B2C), `Cash`, or `Bank Transfer`, and print `PaymentVoucherModal` receipts.
- **Reports, Exports & Announcements:** Operational summaries and farmer delivery reports exportable to CSV, PDF (`jsPDF` / `jspdf-autotable`), and Excel (`xlsx`), plus announcement publishing with Cloudinary attachments and optional SMS/Email broadcasts.

### 3. Cooperative Administrator Portal

- **Admin Dashboard & Analytics:** High-level KPIs, monthly deliveries/payments charts, role distribution, top farmers, and quality distribution analytics.
- **User Management:** Create, update, and activate/deactivate accounts across `farmer`, `staff`, `admin`, and `ceo` roles, with online/last-login tracking.
- **System Settings & Input Inventory:**
  - Cherry rate per kilogram and advance rate per kilogram (KES)
  - Annual cooperative society fee (KES) and loan interest rate (%)
  - Input upfront payment percentage (%) and default input price (KES)
  - Farm inputs inventory catalog (`farm_inputs_inventory` add/update/deactivate)
  - Harvest season dates (`season_start`, `season_end`, `current_season`)
  - SMS and Email notification toggles
  - Manual and scheduled System Maintenance Mode (`maintenance_mode`, `maintenance_message`, `maintenance_start`, `maintenance_end`)
- **Security Audit Logs:** Tracks critical actions (`REGISTER_FARMER`, `RECORD_TRANSACTION`, `CREATE_USER`, `UPDATE_USER`, `TOGGLE_USER_STATUS`, `UPDATE_SETTINGS`, `CREATE_INPUT`, `DELETE_INPUT`, plus authentication/delivery/advance events) with user, role, IP address, and timestamp.

### 4. CEO Portal

- **Executive Dashboard & Analytics:** Charts for monthly deliveries, payment trends, user role distribution, and top-performing farmers.
- **Advance Approvals:** Review, approve, or reject pending farmer advance requests with rejection reasons and audit trail logging.
- **Audit Trail & Oversight:** Access to cooperative analytics, audit logs, and shared staff/admin operational views.

### 5. Authentication, Security & Multi-Role Access

- **Farmer Self-Registration:** New farmers register with name, email, phone, location, coffee tree count, and password; a unique membership number (`KFCS-00XXX`) is generated automatically.
- **Dual-Profile Support (`/become-farmer`):** Authenticated `staff`, `admin`, or `ceo` users who also farm coffee can enable a linked farmer profile and switch between their primary role portal and the Farmer Portal inside `DashboardLayout`.
- **JWT-Based Authentication:** Stateless Bearer tokens (`jsonwebtoken`) verified by `authenticate` and `allowRoles` middleware (plus `?token=` support for authenticated PDF form downloads).
- **Password Reset via 6-Digit Code:** Time-limited (10-minute) 6-digit OTP verification codes and reset links dispatched through the Brevo HTTP API.
- **Strong Password Policy & Hashing:** Enforced on registration, password reset, and password changes (minimum 8 characters, uppercase, lowercase, number, and special character) with `bcryptjs` hashing.
- **Maintenance Mode Guard:** Blocks non-admin/non-CEO logins and registrations with HTTP `503` during manual or scheduled maintenance windows and displays `/maintenance`.

---

## Integrations and Core Workflows

- **M-Pesa Daraja API (`backend/services/mpesaService.js`, `backend/controllers/paymentController.js`, `backend/services/reconciler.js`, `backend/routes/paymentRoutes.js`):**
  - **OAuth Caching & Callback Hardening:** Caches Safaricom OAuth tokens in memory until near expiry and supports optional callback verification via `MPESA_CALLBACK_SECRET` (`?token=` or `x-mpesa-callback-secret` header) and `MPESA_ALLOWED_IPS`.
  - **B2C Harvest Payouts:** Single (`POST /api/payments/release/:farmerId`) and batched concurrent (`POST /api/payments/bulk`, 5 per batch) payouts with PostgreSQL `FOR UPDATE` row locking to prevent double payouts, Safaricom B2C callback (`/api/payments/mpesa/b2c-callback`) with `TransactionAmount` verification, and queue timeout (`/api/payments/mpesa/timeout`) handlers that unblock timed-out payouts.
  - **STK Push Input Collection:** Prompts farmer's phone for whole-shilling rounded upfront farm input payments (`POST /api/payments/collect/stk`) with retry support for failed attempts, live status polling (`POST /api/payments/query/stk`) that immediately syncs confirmed/failed outcomes to PostgreSQL, and idempotent callback handling (`/api/payments/mpesa/stk-callback`) with `Amount` verification and receipt backfill.
  - **Automated Background STK Reconciler:** Starts automatically on server boot (`startReconciler`) and checks pending `M-Pesa STK` input transactions from the past 2 days every 5 minutes against Safaricom's STK Query API using shared outcome reconciliation logic.
- **Brevo Transactional Email (`backend/config/email.js`):**
  - Sends password reset OTP codes and automatically emails farmers with registered email addresses whenever a new announcement is published.
- **Africa's Talking SMS (`backend/services/smsService.js`):**
  - Dispatches delivery intake/rejection SMS alerts (when cooperative `sms_notifications` and farmer `sms_opt_in` are enabled) and optional announcement broadcast SMS messages, storing delivery outcomes in `delivery_sms_logs` and `sms_notification_logs`.
- **Cloudinary & Local PDF Storage:**
  - **Announcements:** Images and documents (`jpg`, `jpeg`, `png`, `pdf`, `doc`, `docx`, up to 5 MB) are uploaded to Cloudinary (`kaliluni_announcements`) via `multer-storage-cloudinary`.
  - **Official Forms:** PDF documents (up to 5 MB) are stored on local disk in `backend/uploads/forms/` via `multer.diskStorage` and served securely through `/api/forms/:id/download`.
- **Public QR Receipt Verification (`/verify/:receipt`):**
  - Delivery receipts include a QR code (`qrcode.react`) pointing to `/verify/:receipt`, backed by the public `GET /api/verify/:receipt` endpoint.

---

## Technology Stack

| Layer | Technology | Description |
|-------|-----------|-------------|
| Frontend Framework | React 19 | Component-based UI library |
| Frontend Tooling | Vite 8 | Fast development server and bundler |
| Routing | React Router v7 | Client-side routing and `ProtectedRoute` RBAC |
| UI & Icons | React-Bootstrap / Bootstrap 5 / Bootstrap Icons | Responsive components, modals, badges, and icons |
| HTTP Client | Axios | REST API client with JWT auth and maintenance interceptors |
| Notifications | React-Toastify | Toast notifications for user feedback |
| Charts | Chart.js / `react-chartjs-2` | Interactive delivery, payment, and role charts |
| QR Codes | `qrcode.react` | SVG QR code generation on delivery receipts |
| Exports | `jspdf` / `jspdf-autotable` / `xlsx` | Client-side PDF, Excel, and CSV report generation |
| Linting | Oxlint | Fast frontend linting (`npm run lint`) |
| Backend Runtime | Node.js (ES Modules) | Server-side JavaScript runtime |
| Backend Framework | Express 5 | RESTful API server and middleware pipeline |
| Database | PostgreSQL (`pg` pool) | Relational database with transactional locking |
| Validation & Security | `bcryptjs`, `jsonwebtoken`, `express-validator` | Password hashing, JWT auth, and input validation |
| Payments & Messaging | Safaricom M-Pesa Daraja API, Brevo HTTP API, Africa's Talking | B2C payouts, STK Push collections, transactional emails, and SMS |
| File Uploads | `multer`, `cloudinary`, `multer-storage-cloudinary` | Cloudinary storage for announcements and disk storage for PDF forms |
| Logging & Utilities | `morgan`, `dotenv`, `cors` | Request logging, environment config, and CORS handling |

---

## Architecture and Workflow

```
React + Vite Frontend (Vercel / Vite Dev Server)
   │  HTTPS + JWT Bearer Token (Axios client)
   ▼
Express 5 REST API (backend/server.js)
   ├── Auth & RBAC Middleware (authenticate, allowRoles, auditLogger, errorHandler)
   ├── Controllers & Routes (/api/auth, /api/farmer, /api/staff, /api/admin, /api/ceo, /api/payments, ...)
   ├── Background STK Reconciler (every 5 minutes via reconciler.js)
   ├── External Services
   │     ├── Safaricom Daraja API (B2C Payouts, STK Push, STK Query + Public Callbacks)
   │     ├── Brevo HTTP API (Password Reset OTPs & Announcement Emails)
   │     ├── Africa's Talking API (Delivery & Announcement SMS)
   │     └── Cloudinary (Announcement Attachments) + Local Disk (backend/uploads/forms)
   ▼
PostgreSQL Database (pg connection pool)
```

### Core Operational Flow

1. **Delivery & Receipting:** Staff weigh incoming cherries at the factory and submit `POST /api/staff/deliveries`. Accepted batches update `farmers.total_delivered`, generate a `KAL-YYYY-XXXX` receipt with a QR code, and trigger an SMS via Africa's Talking if enabled.
2. **Farm Inputs & Advances:** Farmers request inputs or cash advances from their portal. Staff review and issue inputs (collecting any required upfront percentage via Cash, M-Pesa STK Push, M-Pesa Code, or Bank Transfer and recording the balance as a `Deduction`). The CEO or Admin approves or rejects pending advance requests.
3. **Harvest Payouts:** Staff review net payable balances (`total_delivered * rate_per_kg - completed advances - completed deductions - prior coffee payments`) and release single or bulk payouts via M-Pesa B2C, Cash, or Bank Transfer. Safaricom B2C callbacks (and the 5-minute STK reconciler for input collections) finalize transaction statuses.

---

## Directory Structure

```text
coffee-farmers-delivery-system/
├── README.md
├── backend/
│   ├── .env.example
│   ├── package.json
│   ├── server.js                  # Express app entry point, routes & STK/B2C reconciler startup
│   ├── config/
│   │   ├── email.js               # Brevo HTTP API email service
│   │   ├── initDb.js              # PostgreSQL schema, migrations & seed runner
│   │   ├── migrations.sql         # Idempotent extended tables & column migrations
│   │   ├── pool.js                # pg Pool configuration
│   │   ├── schema.sql             # Core tables and initial seed data
│   │   └── upload.js              # Multer disk storage for PDF forms (backend/uploads/forms)
│   ├── controllers/
│   │   ├── adminController.js
│   │   ├── announcementController.js
│   │   ├── authController.js
│   │   ├── ceoController.js
│   │   ├── deliveryController.js
│   │   ├── farmerController.js
│   │   ├── formsController.js
│   │   ├── inputsController.js
│   │   ├── notificationController.js
│   │   ├── paymentController.js
│   │   ├── staffController.js
│   │   └── verifyController.js
│   ├── middleware/
│   │   ├── auditLogger.js
│   │   ├── auth.js
│   │   ├── errorHandler.js
│   │   └── roleCheck.js
│   ├── routes/
│   │   ├── adminRoutes.js
│   │   ├── announcementRoutes.js
│   │   ├── authRoutes.js
│   │   ├── ceoRoutes.js
│   │   ├── deliveryRoutes.js
│   │   ├── farmerRoutes.js
│   │   ├── formsRoutes.js
│   │   ├── inputRoutes.js
│   │   ├── notificationRoutes.js
│   │   ├── paymentRoutes.js
│   │   ├── staffRoutes.js
│   │   └── verifyRoutes.js
│   ├── services/
│   │   ├── mpesaService.js        # Safaricom Daraja OAuth, B2C, STK Push & STK Query
│   │   ├── reconciler.js          # 5-minute background STK Push status reconciler
│   │   └── smsService.js          # Africa's Talking SMS dispatcher
│   └── utils/
│       ├── passwordValidator.js
│       ├── paymentCalculations.js # Shared gross, cooperative fee, loan interest & net pay logic
│       └── tokenUtils.js
└── frontend/
    ├── .env.example
    ├── index.html
    ├── package.json
    ├── vercel.json                # SPA fallback rewrite for Vercel
    ├── vite.config.js
    └── src/
        ├── App.jsx                # Route definitions & role guards
        ├── main.jsx
        ├── index.css
        ├── api/                   # Axios client & domain API modules
        ├── components/            # Charts, common UI, forms, farmer & staff modals
        ├── contexts/              # AuthContext
        ├── layouts/               # AuthLayout & DashboardLayout
        ├── pages/                 # account, admin, auth, ceo, farmer, maintenance, public, staff
        └── utils/                 # Formatters, CSV/PDF/Excel exporters, password validator
```

---

## Database Schema

### Core Tables (`backend/config/schema.sql`)

| Table | Purpose |
|-------|---------|
| `users` | User credentials, roles (`farmer`, `staff`, `admin`, and `ceo` in live controllers), status (`Active`/`Inactive`), `last_login` |
| `farmers` | Member profiles (`member_no`, `user_id`, `phone`, `location`, `total_delivered`, `coffee_trees`, payout bank/M-Pesa fields, `sms_opt_in`) |
| `deliveries` | Cherry delivery logs (`farmer_id`, `date`, `weight`, `receipt_no`, `quality`, `notes`, `status`) |
| `transactions` | Financial ledger (`Advance`, `Deduction`, `Payment`), approval metadata, payment method/reference, and M-Pesa Daraja IDs/receipts |
| `announcements` | Cooperative notices (`title`, `content`, `date`, `author`, `priority`, `attachment_url`) |
| `forms` | Downloadable official PDF form metadata and file URLs |
| `settings` | Cooperative pricing (`rate_per_kg`, `advance_rate_per_kg`, `cooperative_fee`, `loan_interest_rate`, `input_upfront_percentage`, `default_input_price`), season dates, notification toggles, and maintenance settings |
| `audit_logs` | Tamper-evident activity log (`timestamp`, `user_name`, `role`, `action`, `details`, `ip`) |
| `password_resets` | Time-limited 6-digit OTP codes and reset tokens (`expires_at`, `used`) |

### Extended Operational Tables (Used by Live Controllers)

In addition to the 9 tables initialized by `backend/config/schema.sql`, live controllers read and write to the following tables and extended columns (ensure migrations/ALTER statements are applied in PostgreSQL if starting from a fresh `schema.sql` import):

- `inputs`: Farmer input requests and issuance details (`farmer_id`, `input_type`, `quantity`, `unit`, `unit_cost`, `total_cost`, `status`, `upfront_percentage`, `upfront_amount`, `deducted_amount`, `upfront_payment_method`, `upfront_payment_status`, `mpesa_checkout_id`, `mpesa_receipt`).
- `farm_inputs_inventory`: Admin-managed active farm input catalog (`name`, `unit`, `price`, `description`, `is_active`).
- `sms_notification_logs`: Tracks announcement SMS dispatch per `(announcement_id, farmer_id)` with provider status.
- `delivery_sms_logs`: Tracks delivery confirmation/rejection SMS dispatch per `delivery_id`.
- Extended columns used by live controllers: `users.last_login` and role `'ceo'`; `farmers.coffee_trees`, `mpesa_number`, `bank_name`, `bank_account_no`, `bank_branch`, `preferred_payment_method`, `payment_details_verified`, `sms_opt_in`; `announcements.attachment_url`; `settings.advance_rate_per_kg`, `input_upfront_percentage`, `default_input_price`, `maintenance_message`, `maintenance_start`, `maintenance_end`; and `transactions` approval/M-Pesa tracking columns (`input_id`, `requested_by`, `rejection_reason`, `approved_by`, `approved_at`, `payment_method`, `reference`, `released_by`, `released_at`, `originator_conversation_id`, `conversation_id`, `checkout_request_id`, `mpesa_receipt`, `mpesa_result_code`, `notes`, `callback_processed_at`).

---

## Getting Started

### Prerequisites

- **Node.js** (v18+ recommended for native `fetch` support and ES Modules)
- **PostgreSQL** (v14+ recommended)
- Optional external service accounts for full integration features:
  - **Safaricom Daraja** (M-Pesa B2C & STK Push)
  - **Brevo** (Transactional Email API)
  - **Africa's Talking** (SMS Gateway)
  - **Cloudinary** (Announcement file attachments)

### 1. Clone and Install Dependencies

```bash
git clone <your-repository-url>
cd coffee-farmers-delivery-system

# Install backend dependencies
cd backend
npm install

# Install frontend dependencies
cd ../frontend
npm install
```

### 2. Configure Environment Variables

Copy the example environment files and populate your credentials (see [Environment Variables](#environment-variables) below):

```bash
# Backend
cp backend/.env.example backend/.env

# Frontend
cp frontend/.env.example frontend/.env
```

### 3. Create and Initialize the PostgreSQL Database

Create the database in PostgreSQL (matching `DATABASE_URL` in `backend/.env`):

```sql
CREATE DATABASE kaliluni_coffee;
```

Then run the database initializer from `backend/`:

```bash
cd backend
npm run init-db
```

### 4. Run the Application in Development

Open two terminal sessions:

```bash
# Terminal 1 — Backend API (http://localhost:5000)
cd backend
npm run dev
```

```bash
# Terminal 2 — Frontend Vite Dev Server (http://localhost:5173)
cd frontend
npm run dev
```

---

## Environment Variables

### Backend (`backend/.env`)

| Variable | Required | Description |
|----------|----------|-------------|
| `PORT` | No | Express server port (defaults to `5000`) |
| `NODE_ENV` | No | `development` or `production` |
| `DATABASE_URL` | **Yes** | PostgreSQL connection string (e.g. `postgresql://postgres:password@localhost:5432/kaliluni_coffee`) |
| `JWT_SECRET` | **Yes** | Secret key used to sign JWT tokens |
| `JWT_EXPIRES_IN` | No | JWT expiration duration (defaults to `7d`) |
| `FRONTEND_URL` | No | Frontend base URL used in password reset links (defaults to `http://localhost:5173`) |
| `BREVO_API_KEY` | For Email | Brevo HTTP API key for password resets and announcement emails |
| `EMAIL_FROM` | For Email | Verified sender email address in Brevo |
| `EMAIL_FROM_NAME` | For Email | Sender display name (e.g. `Kaliluni Coffee Cooperative`) |
| `MPESA_ENV` | For M-Pesa | `sandbox` (default) or `production` |
| `MPESA_CONSUMER_KEY` | For M-Pesa | Safaricom Daraja consumer key |
| `MPESA_CONSUMER_SECRET` | For M-Pesa | Safaricom Daraja consumer secret |
| `MPESA_B2C_SHORTCODE` | For B2C | M-Pesa B2C Paybill/Shortcode |
| `MPESA_INITIATOR_NAME` | For B2C | Daraja B2C initiator username |
| `MPESA_SECURITY_CREDENTIAL` | For B2C | Encrypted Daraja B2C security credential |
| `MPESA_B2C_TIMEOUT_URL` | For B2C | Public callback URL for `/api/payments/mpesa/timeout` |
| `MPESA_B2C_RESULT_URL` | For B2C | Public callback URL for `/api/payments/mpesa/b2c-callback` |
| `MPESA_STK_SHORTCODE` | For STK | Lipa na M-Pesa Online shortcode (defaults to `174379` in sandbox) |
| `MPESA_PASSKEY` | For STK | Lipa na M-Pesa Online passkey |
| `MPESA_CALLBACK_URL` | For STK | Public callback URL for `/api/payments/mpesa/stk-callback` |
| `MPESA_CALLBACK_SECRET` | Optional M-Pesa | Shared secret verified via `?token=` query param or `x-mpesa-callback-secret` header on Safaricom callbacks |
| `MPESA_ALLOWED_IPS` | Optional M-Pesa | Comma-separated allowlist of client IPs permitted to call Safaricom callback endpoints |
| `AT_ENV` | For SMS | `sandbox` (default) or `production` for Africa's Talking |
| `AT_USERNAME` | For SMS | Africa's Talking username (uses `sandbox` automatically when `AT_ENV !== 'production'`) |
| `AT_API_KEY` | For SMS | Africa's Talking API key |
| `AT_SENDER_ID` | Optional SMS | Registered Africa's Talking alphanumeric sender ID (production only) |
| `CLOUDINARY_CLOUD_NAME` | For Uploads | Cloudinary cloud name for announcement attachments |
| `CLOUDINARY_API_KEY` | For Uploads | Cloudinary API key |
| `CLOUDINARY_API_SECRET` | For Uploads | Cloudinary API secret |

> **Note:** `backend/.env.example` contains legacy `SMTP_*` placeholders from an earlier setup; the active email module (`backend/config/email.js`) uses `BREVO_API_KEY`, `EMAIL_FROM`, and `EMAIL_FROM_NAME`.

### Frontend (`frontend/.env`)

| Variable | Required | Description |
|----------|----------|-------------|
| `VITE_API_URL` | **Yes** | Backend API base URL (e.g. `http://localhost:5000/api`) |

---

## Pre-Seeded Demo Accounts

Running `npm run init-db` seeds the following accounts (default password for all three: `password`):

| Role | Email | Name | Member No | Password |
|------|-------|------|-----------|----------|
| Farmer | `farmer@kaliluni.com` | John Mwangi | `KFCS-00123` | `password` |
| Staff | `staff@kaliluni.com` | Jane Wanjiru | — | `password` |
| Admin | `admin@kaliluni.com` | Admin Kaliluni | — | `password` |

> `schema.sql` also seeds sample farmer records for Mary Wanjiku (`KFCS-00124`) and Peter Kamau (`KFCS-00125`). To test the CEO portal, create a user with role `ceo` from the Admin User Management page.

---

## API Documentation

Base URL (local): `http://localhost:5000`

### Health & Static Assets

| Method | Endpoint | Access | Description |
|--------|----------|--------|-------------|
| `GET` | `/` | Public | API status, active integrations, and route map |
| `GET` | `/api/uploads/*` | Public | Static access to uploaded files |

### Authentication (`/api/auth` & `/api`)

| Method | Endpoint | Access | Description |
|--------|----------|--------|-------------|
| `POST` | `/api/auth/login` | Public | Authenticate user and return JWT |
| `POST` | `/api/auth/register` | Public | Self-register a new farmer account (`KFCS-00XXX`) |
| `POST` | `/api/auth/forgot-password` | Public | Request 6-digit password reset code via Brevo |
| `POST` | `/api/auth/verify-reset-code` | Public | Verify 6-digit reset OTP |
| `POST` | `/api/auth/reset-password` | Public | Reset password using verified code/token |
| `POST` | `/api/auth/resend-reset-code` | Public | Resend 6-digit reset code |
| `GET` | `/api/auth/reset-link/:token` | Public | Validate password reset link token |
| `GET` | `/api/auth/maintenance-status` | Public | Check current or scheduled maintenance mode |
| `GET` | `/api/auth/me` | Authenticated | Fetch current user and linked farmer profile |
| `POST` | `/api/auth/change-password` | Authenticated | Change password for signed-in user |

### Public Receipt Verification (`/api/verify`)

| Method | Endpoint | Access | Description |
|--------|----------|--------|-------------|
| `GET` | `/api/verify/:receipt` | Public | Verify cherry delivery receipt details by receipt number |

### Farmer Portal (`/api/farmer`)

| Method | Endpoint | Access | Description |
|--------|----------|--------|-------------|
| `POST` | `/api/farmer/enable` | Authenticated | Enable a farmer profile for a `staff`/`admin`/`ceo` user |
| `GET` | `/api/farmer/dashboard` | Farmer, Staff, Admin | Farmer KPI summary and monthly deliveries |
| `GET` | `/api/farmer/deliveries` | Farmer, Staff, Admin | Personal delivery history |
| `GET` | `/api/farmer/transactions` | Farmer, Staff, Admin | Personal transaction ledger |
| `GET` | `/api/farmer/announcements` | Farmer, Staff, Admin | Cooperative announcements |
| `GET` | `/api/farmer/forms` | Farmer, Staff, Admin | Available downloadable forms |
| `GET` / `PUT` | `/api/farmer/profile` | Farmer, Staff, Admin | View or update farmer profile |
| `PUT` | `/api/farmer/sms-consent` | Farmer, Staff, Admin | Update SMS notification opt-in |
| `GET` / `PUT` | `/api/farmer/payment-details` | Farmer, Staff, Admin | View or update M-Pesa/bank payout preferences |
| `GET` | `/api/farmer/advances/eligibility` | Farmer, Staff, Admin | Check available advance limit |
| `GET` | `/api/farmer/advances` | Farmer, Staff, Admin | List farmer advance requests |
| `POST` | `/api/farmer/advances/request` | Farmer, Staff, Admin | Submit an advance request |
| `GET` | `/api/farmer/inputs` | Farmer, Staff, Admin | List farmer input requests |
| `GET` | `/api/farmer/inputs/inventory` | Farmer, Staff, Admin | List active farm inputs inventory |
| `POST` | `/api/farmer/inputs/request` | Farmer, Staff, Admin | Request farm inputs |

### Staff Operations (`/api/staff`)

| Method | Endpoint | Access | Description |
|--------|----------|--------|-------------|
| `GET` | `/api/staff/dashboard` | Staff, Admin, CEO | Daily intake and seasonal stats |
| `GET` / `POST` | `/api/staff/deliveries` | Staff, Admin, CEO | List deliveries or record a new cherry delivery |
| `GET` / `POST` | `/api/staff/farmers` | Staff, Admin, CEO | List farmers or register a new farmer |
| `GET` | `/api/staff/farmers/:id/advance-info` | Staff, Admin, CEO | Inspect farmer's advance eligibility |
| `GET` | `/api/staff/inputs/count` | Staff, Admin, CEO | Count pending (`Requested`) farm input requests |
| `GET` / `POST` | `/api/staff/inputs` | Staff, Admin, CEO | List all input requests or record an input |
| `GET` | `/api/staff/inputs/filtered` | Staff, Admin, CEO | Filter farm input requests |
| `PUT` | `/api/staff/inputs/:id/status` | Staff, Admin, CEO | Approve or reject an input request |
| `POST` | `/api/staff/inputs/:id/issue` | Staff, Admin, CEO | Issue an approved input and record upfront/deduction |
| `GET` / `POST` | `/api/staff/transactions` | Staff, Admin, CEO | List transactions or record an advance/deduction |
| `GET` | `/api/staff/payments` | Staff, Admin, CEO | View payable farmer balances |
| `GET` | `/api/staff/payments/grouped` | Staff, Admin, CEO | View payouts grouped by payment method/bank |
| `GET` | `/api/staff/payments/released` | Staff, Admin, CEO | View released payment history |
| `GET` | `/api/staff/reports/summary` | Staff, Admin, CEO | Operational summary report |
| `GET` | `/api/staff/reports/delivery-by-farmer` | Staff, Admin, CEO | Aggregated deliveries per farmer |
| `GET` | `/api/staff/charts` | Staff, Admin, CEO | Staff chart datasets |
| `GET` | `/api/staff/settings/input-rules` | Staff, Admin, CEO | Fetch input upfront percentage and default price |

### Payments & M-Pesa (`/api/payments`)

| Method | Endpoint | Access | Description |
|--------|----------|--------|-------------|
| `POST` | `/api/payments/mpesa/b2c-callback` | Public (Safaricom) | Handle M-Pesa B2C payout result callback |
| `POST` | `/api/payments/mpesa/timeout` | Public (Safaricom) | Handle M-Pesa B2C timeout callback |
| `POST` | `/api/payments/mpesa/stk-callback` | Public (Safaricom) | Handle M-Pesa STK Push payment callback |
| `GET` | `/api/payments/schedule` | Staff, Admin | View farmer payment schedule |
| `GET` | `/api/payments/released` | Staff, Admin | View released payouts |
| `POST` | `/api/payments/release/:farmerId` | Staff, Admin | Release single farmer payout (M-Pesa B2C, Cash, or Bank Transfer) |
| `POST` | `/api/payments/bulk` | Staff, Admin | Release bulk farmer payouts |
| `POST` | `/api/payments/collect/stk` | Staff, Admin | Initiate M-Pesa STK Push for upfront farm input payment |
| `POST` | `/api/payments/query/stk` | Staff, Admin | Query Safaricom STK Push transaction status |
| `GET` | `/api/payments/pending-approvals` | Staff, Admin | List pending payment transactions |
| `POST` | `/api/payments/:id/approve` | Staff, Admin | Reserved payment approval endpoint (currently returns `501`) |

### Admin, CEO, Announcements, Forms & Notifications

| Method | Endpoint | Access | Description |
|--------|----------|--------|-------------|
| `GET` | `/api/admin/dashboard` | Admin, CEO | Executive cooperative KPIs |
| `GET` | `/api/admin/charts`, `/analytics`, `/activity`, `/roles` | Admin, CEO | Analytics, recent activity, and role distribution |
| `GET` | `/api/admin/audit-logs` | Admin, CEO | Latest 100 security audit log entries |
| `GET` / `POST` / `PUT` / `PATCH` | `/api/admin/users`, `/:id`, `/:id/toggle-status` | Admin, CEO | Manage cooperative users |
| `GET` / `PUT` | `/api/admin/settings` | Admin, CEO | Read or update cooperative settings |
| `GET` / `POST` / `DELETE` | `/api/admin/farm-inputs`, `/:id` | Admin, CEO | Manage active farm inputs catalog |
| `GET` | `/api/ceo/dashboard`, `/pending-advances`, `/charts` | CEO, Admin | CEO dashboard, charts, and pending advances |
| `POST` | `/api/ceo/advances/:id/approve`, `/:id/reject` | CEO, Admin | Approve or reject farmer advance requests |
| `GET` | `/api/announcements` | Authenticated | List cooperative announcements |
| `POST` / `PUT` / `DELETE` | `/api/announcements`, `/:id` | Staff, Admin | Create/update (with Cloudinary upload & SMS/Email) or delete announcements |
| `GET` | `/api/forms`, `/:id/download` | Authenticated | List or download cooperative PDF forms |
| `POST` / `DELETE` | `/api/forms`, `/:id` | Staff/Admin/CEO (POST), Admin/CEO (DELETE) | Upload or delete official PDF forms |
| `POST` | `/api/notifications/test-sms` | Staff, Admin, CEO | Send a test SMS via Africa's Talking |

---

## Development Scripts

### Backend (`backend/package.json`)

| Script | Command | Description |
|--------|---------|-------------|
| `npm start` | `node server.js` | Start production Express server and STK reconciler |
| `npm run dev` | `nodemon server.js` | Start backend with hot reload via `nodemon` |
| `npm run init-db` | `node config/initDb.js` | Initialize PostgreSQL schema and seed demo data |

### Frontend (`frontend/package.json`)

| Script | Command | Description |
|--------|---------|-------------|
| `npm run dev` | `vite` | Start Vite development server (`http://localhost:5173`) |
| `npm run build` | `vite build` | Build production static bundle into `frontend/dist` |
| `npm run lint` | `oxlint` | Run Oxlint across the frontend codebase |
| `npm run preview` | `vite preview` | Preview the production Vite build locally |

---

## Author and License

- **Author:** Mwanae Faith Mumo
- **License:** ISC
