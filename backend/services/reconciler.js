import pool from '../config/pool.js';
import { queryStkPush } from './mpesaService.js';
import {
  applyStkDarajaOutcome,
  markStkTransactionFailed,
} from '../controllers/paymentController.js';

// ============================================
// AUTOMATED STK RECONCILIATION
// Runs every 5 minutes in the background
// ============================================

const RECONCILE_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes
const STK_NOT_FOUND_EXPIRY_MS = 15 * 60 * 1000; // 15 minutes

// Helper to pause execution (prevents Safaricom Spike Arrest 429 errors)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const getStkRequestTimestamp = (tx) => {
  const match = String(tx.checkout_request_id || '').match(
    /^ws_CO_(\d{2})(\d{2})(\d{4})(\d{2})(\d{2})(\d{2})/
  );

  if (match) {
    const [, day, month, year, hour, minute, second] = match;
    const parsed = Date.parse(
      `${year}-${month}-${day}T${hour}:${minute}:${second}+03:00`
    );
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }

  const fallback = tx.date;
  const parsedFallback = fallback ? Date.parse(fallback) : NaN;
  return Number.isFinite(parsedFallback) ? parsedFallback : null;
};

/**
 * Fail B2C payouts that never received an OriginatorConversationID from
 * Safaricom within 5 minutes so farmers are not locked in Pending forever.
 */
export const reconcileStaleB2CPayouts = async () => {
  try {
    const result = await pool.query(
      `UPDATE transactions
       SET status = 'Failed',
           notes = COALESCE(NULLIF(notes, ''), 'B2C request was not acknowledged by Safaricom. Please retry payout.'),
           callback_processed_at = NOW()
       WHERE type = 'Payment'
         AND input_id IS NULL
         AND payment_method = 'M-Pesa'
         AND status = 'Pending'
         AND originator_conversation_id IS NULL
         AND COALESCE(released_at, date::timestamp) <= NOW() - INTERVAL '5 minutes'
       RETURNING id`
    );

    if (result.rows.length > 0) {
      console.log(
        `[Reconciler] ❌ Marked ${result.rows.length} unsubmitted B2C payout(s) as Failed: ${result.rows
          .map((r) => r.id)
          .join(', ')}`
      );
    }
  } catch (error) {
    console.error('[Reconciler] B2C cleanup error:', error.message);
  }
};

export const reconcilePendingStkTransactions = async () => {
  await reconcileStaleB2CPayouts();
  console.log('[Reconciler] Checking pending STK transactions...');

  try {
    const result = await pool.query(
      `SELECT id, input_id, checkout_request_id, amount, date
       FROM transactions
       WHERE status = 'Pending'
         AND payment_method = 'M-Pesa STK'
         AND input_id IS NOT NULL
         AND checkout_request_id IS NOT NULL
         AND date >= NOW() - INTERVAL '2 days'
       ORDER BY id ASC
       LIMIT 10` // Reduced limit to be safer
    );

    if (result.rows.length === 0) {
      console.log('[Reconciler] No pending STK transactions found.');
      return;
    }

    console.log(`[Reconciler] Found ${result.rows.length} pending STK transactions.`);

    for (const tx of result.rows) {
      try {
        // Pause for 2 seconds before each Safaricom request to avoid 429 Rate Limiting
        await sleep(2000); 

        const daraja = await queryStkPush(tx.checkout_request_id);
        const resultCode = String(daraja.ResultCode ?? '');
        const resultDesc = daraja.ResultDesc || '';
        const errorCode = String(daraja.errorCode || '');

        const outcome = await applyStkDarajaOutcome(
          tx.id,
          daraja,
          'Safaricom Query'
        );

        if (outcome === 'Completed') {
          console.log(`[Reconciler] ✅ Tx ${tx.id} marked PAID`);
          continue;
        }

        if (outcome === 'Failed') {
          console.log(`[Reconciler] ❌ Tx ${tx.id} marked FAILED (${resultDesc})`);
          continue;
        }

        console.log(`[Reconciler] ⏳ Tx ${tx.id} still pending (${resultCode || errorCode || 'no code'})`);

      } catch (err) {
        const statusCode = err.response?.status;
        const darajaError = err.response?.data || err.data || {};
        const errCode = String(darajaError.errorCode || '');
        const errMessage = String(darajaError.errorMessage || err.message || '');

        // Handle Safaricom Rate Limiting (HTTP 429)
        if (statusCode === 429) {
          console.log(`[Reconciler] ⚠️ Safaricom Rate Limit hit (429). Delaying next request.`);
          await sleep(10000); // Wait 10 seconds before trying the next transaction
          continue;
        }

        if (errCode === '500.001.1001') {
          const requestTimeMs = getStkRequestTimestamp(tx);
          const ageMs = requestTimeMs ? Date.now() - requestTimeMs : 0;

          if (ageMs >= STK_NOT_FOUND_EXPIRY_MS) {
            const outcome = await markStkTransactionFailed(
              tx.id,
              `Safaricom Query: ${errMessage || 'The transaction does not Exist'} (${errCode})`
            );
            console.log(
              `[Reconciler] ❌ Tx ${tx.id} marked ${outcome || 'Failed'} (expired STK request: ${errCode})`
            );
            continue;
          }

          console.log(
            `[Reconciler] ⏳ Safaricom still indexing/busy for Tx ${tx.id}, will retry next run.`
          );
          continue;
        }

        if (errCode.startsWith('500.') || err.code === 'ECONNRESET') {
          console.log(`[Reconciler] ⏳ Safaricom busy for Tx ${tx.id}, will retry next run.`);
        } else {
          console.error(`[Reconciler] Error for Tx ${tx.id}:`, err.message);
        }
      }
    }
  } catch (error) {
    console.error('[Reconciler] Fatal error:', error.message);
  }
};

export const startReconciler = () => {
  console.log(`[Reconciler] ✅ Started (interval: ${RECONCILE_INTERVAL_MS / 1000}s)`);

  setTimeout(() => {
    reconcilePendingStkTransactions().catch((err) =>
      console.error('[Reconciler] Startup run failed:', err.message)
    );
  }, 30 * 1000);

  setInterval(() => {
    reconcilePendingStkTransactions().catch((err) =>
      console.error('[Reconciler] Scheduled run failed:', err.message)
    );
  }, RECONCILE_INTERVAL_MS);
};