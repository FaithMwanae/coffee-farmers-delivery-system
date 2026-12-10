-- =============================================================================
-- KALILUNI COFFEE FARMERS DELIVERY SYSTEM
-- Idempotent Schema Extensions & Migrations
-- Safe to run on both newly initialized and existing databases.
-- =============================================================================

-- Allow 'ceo' role in users table
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users
  ADD CONSTRAINT users_role_check
  CHECK (role IN ('farmer', 'staff', 'admin', 'ceo'));

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS last_login TIMESTAMP WITH TIME ZONE;

-- Extended farmer columns
ALTER TABLE farmers
  ADD COLUMN IF NOT EXISTS coffee_trees INTEGER DEFAULT 0,
  ADD COLUMN IF NOT EXISTS mpesa_number VARCHAR(50),
  ADD COLUMN IF NOT EXISTS bank_name VARCHAR(150),
  ADD COLUMN IF NOT EXISTS bank_account_no VARCHAR(100),
  ADD COLUMN IF NOT EXISTS bank_branch VARCHAR(150),
  ADD COLUMN IF NOT EXISTS preferred_payment_method VARCHAR(50) DEFAULT 'M-Pesa',
  ADD COLUMN IF NOT EXISTS payment_details_verified BOOLEAN DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS sms_opt_in BOOLEAN DEFAULT FALSE;

-- Extended announcement columns
ALTER TABLE announcements
  ADD COLUMN IF NOT EXISTS attachment_url TEXT;

-- Extended settings columns
ALTER TABLE settings
  ADD COLUMN IF NOT EXISTS advance_rate_per_kg NUMERIC(10, 2) NOT NULL DEFAULT 30.00,
  ADD COLUMN IF NOT EXISTS input_upfront_percentage NUMERIC(5, 2) NOT NULL DEFAULT 25.00,
  ADD COLUMN IF NOT EXISTS default_input_price NUMERIC(10, 2) NOT NULL DEFAULT 1000.00,
  ADD COLUMN IF NOT EXISTS maintenance_message TEXT,
  ADD COLUMN IF NOT EXISTS maintenance_start TIMESTAMP WITH TIME ZONE,
  ADD COLUMN IF NOT EXISTS maintenance_end TIMESTAMP WITH TIME ZONE;

-- Farm inputs inventory catalog
CREATE TABLE IF NOT EXISTS farm_inputs_inventory (
  id SERIAL PRIMARY KEY,
  name VARCHAR(255) UNIQUE NOT NULL,
  unit VARCHAR(50) NOT NULL,
  price NUMERIC(10, 2) NOT NULL CHECK (price >= 0),
  description TEXT,
  is_active BOOLEAN DEFAULT TRUE,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- Farmer input requests and issuance records
CREATE TABLE IF NOT EXISTS inputs (
  id SERIAL PRIMARY KEY,
  farmer_id INTEGER NOT NULL REFERENCES farmers(id) ON DELETE CASCADE,
  input_type VARCHAR(255) NOT NULL,
  description TEXT,
  quantity NUMERIC(10, 2) NOT NULL CHECK (quantity > 0),
  unit VARCHAR(50) DEFAULT 'unit',
  unit_cost NUMERIC(10, 2) DEFAULT 0,
  total_cost NUMERIC(10, 2) DEFAULT 0,
  date DATE DEFAULT CURRENT_DATE,
  status VARCHAR(50) DEFAULT 'Requested',
  requested_by VARCHAR(50) DEFAULT 'farmer',
  upfront_percentage NUMERIC(5, 2) DEFAULT 0,
  upfront_amount NUMERIC(10, 2) DEFAULT 0,
  deducted_amount NUMERIC(10, 2) DEFAULT 0,
  upfront_payment_method VARCHAR(50),
  upfront_payment_reference VARCHAR(150),
  upfront_payment_status VARCHAR(50) DEFAULT 'Pending',
  mpesa_checkout_id VARCHAR(150),
  mpesa_receipt VARCHAR(100),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_inputs_farmer_id ON inputs(farmer_id);
CREATE INDEX IF NOT EXISTS idx_inputs_status ON inputs(status);

-- Extended transaction columns for inputs, approvals, and M-Pesa tracking
ALTER TABLE transactions
  ADD COLUMN IF NOT EXISTS input_id INTEGER REFERENCES inputs(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS requested_by VARCHAR(50),
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT,
  ADD COLUMN IF NOT EXISTS approved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMP WITH TIME ZONE,
  ADD COLUMN IF NOT EXISTS payment_method VARCHAR(50),
  ADD COLUMN IF NOT EXISTS reference VARCHAR(150),
  ADD COLUMN IF NOT EXISTS released_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS released_at TIMESTAMP WITH TIME ZONE,
  ADD COLUMN IF NOT EXISTS originator_conversation_id VARCHAR(150),
  ADD COLUMN IF NOT EXISTS conversation_id VARCHAR(150),
  ADD COLUMN IF NOT EXISTS checkout_request_id VARCHAR(150),
  ADD COLUMN IF NOT EXISTS mpesa_receipt VARCHAR(100),
  ADD COLUMN IF NOT EXISTS mpesa_result_code INTEGER,
  ADD COLUMN IF NOT EXISTS notes TEXT,
  ADD COLUMN IF NOT EXISTS callback_processed_at TIMESTAMP WITH TIME ZONE;

CREATE INDEX IF NOT EXISTS idx_transactions_checkout_id ON transactions(checkout_request_id);
CREATE INDEX IF NOT EXISTS idx_transactions_originator_id ON transactions(originator_conversation_id);

-- SMS notification logs (announcements)
CREATE TABLE IF NOT EXISTS sms_notification_logs (
  id SERIAL PRIMARY KEY,
  announcement_id INTEGER NOT NULL REFERENCES announcements(id) ON DELETE CASCADE,
  farmer_id INTEGER NOT NULL REFERENCES farmers(id) ON DELETE CASCADE,
  phone VARCHAR(50) NOT NULL,
  message TEXT NOT NULL,
  status VARCHAR(50) DEFAULT 'pending',
  provider_message_id VARCHAR(150),
  provider_status VARCHAR(150),
  error_message TEXT,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (announcement_id, farmer_id)
);

-- Delivery SMS logs
CREATE TABLE IF NOT EXISTS delivery_sms_logs (
  id SERIAL PRIMARY KEY,
  delivery_id INTEGER UNIQUE NOT NULL REFERENCES deliveries(id) ON DELETE CASCADE,
  farmer_id INTEGER NOT NULL REFERENCES farmers(id) ON DELETE CASCADE,
  phone VARCHAR(50) NOT NULL,
  message TEXT NOT NULL,
  status VARCHAR(50) DEFAULT 'pending',
  provider_message_id VARCHAR(150),
  provider_status VARCHAR(150),
  error_message TEXT,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);
