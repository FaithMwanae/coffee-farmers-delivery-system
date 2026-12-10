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

/**
 * Derive when the current STK attempt was initiated so transient
 * "does not exist yet" responses can be distinguished from expired requests.
 */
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

  // FIXED: Removed tx.created_at. Using only tx.date since that is what exists in the DB.
  const fallback = tx.date;
  const parsedFallback = fallback ? Date.parse(fallback) : NaN;
  return Number.isFinite(parsedFallback) ? parsedFallback : null;
};

/**
 * Find all STK transactions stuck in Pending and query Safaricom.
 */
export const reconcilePendingStkTransactions = async () => {
  console.log('[Reconciler] Checking pending STK transactions...');

  try {
    // Find all pending STK transactions with a checkout ID
    // FIXED: Removed 'created_at' from the SELECT statement
    const result = await pool.query(
      `SELECT id, input_id, checkout_request_id, amount, date
       FROM transactions
       WHERE status = 'Pending'
         AND payment_method = 'M-Pesa STK'
         AND input_id IS NOT NULL
         AND checkout_request_id IS NOT NULL
         AND date >= NOW() - INTERVAL '2 days'
       ORDER BY id ASC
       LIMIT 20`
    );

    if (result.rows.length === 0) {
      console.log('[Reconciler] No pending STK transactions found.');
      return;
    }

    console.log(`[Reconciler] Found ${result.rows.length} pending STK transactions.`);

    for (const tx of result.rows) {
      try {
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

        // Still processing (e.g., 500.001.1001, 500.002.1001, or no ResultCode yet).
        // Leave it alone; the next run will try again.
        console.log(`[Reconciler] ⏳ Tx ${tx.id} still pending (${resultCode || errorCode || 'no code'})`);

      } catch (err) {
        const darajaError = err.response?.data || err.data || {};
        const errCode = String(darajaError.errorCode || '');
        const errMessage = String(darajaError.errorMessage || err.message || '');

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

        // Other 500 errors from Safaricom mean "busy" — do not mark as failed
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

/**
 * Start the background reconciliation loop.
 * Call this once when the server boots.
 */
export const startReconciler = () => {
  console.log(`[Reconciler] ✅ Started (interval: ${RECONCILE_INTERVAL_MS / 1000}s)`);

  // Run once at startup (after 30s to let DB warm up)
  setTimeout(() => {
    reconcilePendingStkTransactions().catch((err) =>
      console.error('[Reconciler] Startup run failed:', err.message)
    );
  }, 30 * 1000);

  // Then run every 5 minutes
  setInterval(() => {
    reconcilePendingStkTransactions().catch((err) =>
      console.error('[Reconciler] Scheduled run failed:', err.message)
    );
  }, RECONCILE_INTERVAL_MS);
};