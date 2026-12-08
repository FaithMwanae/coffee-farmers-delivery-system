import pool from '../config/pool.js';
import { queryStkPush } from './mpesaService.js';

// ============================================
// AUTOMATED STK RECONCILIATION
// Runs every 5 minutes in the background
// ============================================

const RECONCILE_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes

/**
 * Find all STK transactions stuck in Pending and query Safaricom.
 */
export const reconcilePendingStkTransactions = async () => {
  console.log('[Reconciler] Checking pending STK transactions...');

  try {
    // Find all pending STK transactions with a checkout ID
    const result = await pool.query(
      `SELECT id, input_id, checkout_request_id, amount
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
        const resultCode = String(daraja.ResultCode || '');
        const resultDesc = daraja.ResultDesc || '';
        const errorCode = String(daraja.errorCode || '');

        // If Safaricom says "Paid" -> update both transactions and inputs
        if (resultCode === '0') {
          const receiptMatch = resultDesc.match(/TransactionReceipt:\s*([A-Z0-9]+)/i);
          const receipt = receiptMatch ? receiptMatch[1] : 'STK-RECONCILED';

          await pool.query(
            `UPDATE transactions
             SET status = 'Completed',
                 mpesa_receipt = $1,
                 notes = 'Reconciled automatically via Safaricom Query',
                 callback_processed_at = NOW()
             WHERE id = $2`,
            [receipt, tx.id]
          );

          if (tx.input_id) {
            await pool.query(
              `UPDATE inputs
               SET upfront_payment_status = 'Paid'
               WHERE id = $1`,
              [tx.input_id]
            );
          }

          console.log(`[Reconciler] ✅ Tx ${tx.id} marked PAID (${receipt})`);
          continue;
        }

        // If Safaricom says "Failed" -> mark failed
        if (['1037', '1032', '1', '2001'].includes(resultCode)) {
          await pool.query(
            `UPDATE transactions
             SET status = 'Failed',
                 notes = $1,
                 callback_processed_at = NOW()
             WHERE id = $2`,
            [`Reconciled as Failed: ${resultDesc}`, tx.id]
          );

          if (tx.input_id) {
            await pool.query(
              `UPDATE inputs
               SET upfront_payment_status = 'Failed'
               WHERE id = $1`,
              [tx.input_id]
            );
          }

          console.log(`[Reconciler] ❌ Tx ${tx.id} marked FAILED (${resultDesc})`);
          continue;
        }

        // Otherwise: Still processing (1037, 500.001.1001, 500.002.1001, etc.)
        // Leave it alone, the next cron run will try again.
        console.log(`[Reconciler] ⏳ Tx ${tx.id} still pending (${resultCode || errorCode || 'no code'})`);

      } catch (err) {
        const errCode = err.response?.data?.errorCode || '';
        // 500 errors from Safaricom mean "busy" — do not mark as failed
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