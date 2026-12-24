-- =============================================================================
-- Migration 006: Add transaction_date to inventory_transactions
-- =============================================================================
-- Adds a plain DATE column recording the day a stock movement actually
-- happened, separate from created_at (the timestamp the row was entered).
-- This lets someone log yesterday's receiving paperwork today without the
-- report dates being wrong.
--
-- Run this in the Supabase SQL Editor after running 001-005.
--
-- ORDER MATTERS. The column is added with NO default so that every existing
-- row stays NULL and the backfill can find it. Adding the column WITH
-- "DEFAULT CURRENT_DATE" would immediately fill all existing rows with today's
-- date -- the backfill would then match zero rows and silently do nothing,
-- dating the entire transaction history to whenever this migration ran.
-- The default is attached afterward, once real dates are in place.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- STEP 1: Add the column with no default, so existing rows stay NULL
-- -----------------------------------------------------------------------------

ALTER TABLE inventory_transactions
  ADD COLUMN transaction_date DATE;


-- -----------------------------------------------------------------------------
-- STEP 2: Backfill existing rows from created_at
-- -----------------------------------------------------------------------------
-- created_at is a TIMESTAMPTZ, so we convert it to the calendar date in
-- America/New_York rather than UTC. Without the AT TIME ZONE, a transaction
-- logged at 8pm Eastern would be stored as the *next* day (it's already past
-- midnight UTC by then).

UPDATE inventory_transactions
SET transaction_date = (created_at AT TIME ZONE 'America/New_York')::DATE
WHERE transaction_date IS NULL;


-- -----------------------------------------------------------------------------
-- STEP 3: Now attach the default, for rows inserted from here on
-- -----------------------------------------------------------------------------
-- SET DEFAULT only affects future INSERTs. It does not touch existing rows,
-- which is exactly why it comes after the backfill.

ALTER TABLE inventory_transactions
  ALTER COLUMN transaction_date SET DEFAULT CURRENT_DATE;


-- -----------------------------------------------------------------------------
-- STEP 4: Every row has a value now, so require one going forward
-- -----------------------------------------------------------------------------

ALTER TABLE inventory_transactions
  ALTER COLUMN transaction_date SET NOT NULL;


COMMENT ON COLUMN inventory_transactions.transaction_date IS
  'Calendar date the stock movement occurred. Defaults to today; may differ from created_at when a movement is logged after the fact.';


-- -----------------------------------------------------------------------------
-- STEP 5: Index for date-range filtering
-- -----------------------------------------------------------------------------
-- Matches the existing idx_inventory_transactions_created_at index. Reports
-- that filter "transactions between X and Y" will now use this instead.

CREATE INDEX idx_inventory_transactions_transaction_date
  ON inventory_transactions(transaction_date);

COMMIT;


-- =============================================================================
-- VERIFY (optional -- run separately after the migration)
-- =============================================================================
-- Confirms the backfill actually landed. If STEP 1 had carried the default,
-- this would report every historical row sharing one date.
--
--   SELECT transaction_date, COUNT(*)
--   FROM inventory_transactions
--   GROUP BY transaction_date
--   ORDER BY transaction_date;
-- =============================================================================
