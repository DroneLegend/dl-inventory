-- =============================================================================
-- Migration 010: Movement controls
-- =============================================================================
-- Lets every unit that leaves inventory be assigned to a report line, and
-- protects the history that reports are built from. This migration:
--
--   1. Creates transaction_reasons, and adds kit_type_id and reason_id to
--      inventory_transactions and report_line to kit_types
--   2. Fills kit_type_id for past kit shipments from their note text
--   3. Limits and records corrections and deletions of transactions
--   4. Creates period_lock: nothing dated on or before the lock can change
--   5. Creates saved receiving sets (boxes that hold several items)
--
-- The live app keeps working before the new code is deployed: both new columns
-- on inventory_transactions may be empty, and report_line has a default.
--
-- No existing transaction's quantity, date or note is changed.
--
-- Run this in the Supabase SQL Editor after running 001-009.
-- Everything is in one transaction: if any step fails, nothing is changed.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- STEP 1: Helper function: is the current user active?
-- -----------------------------------------------------------------------------
-- Like is_active_admin() in migration 007, but for any role. Used by the
-- delete rule in STEP 5.

CREATE FUNCTION is_active_user()
RETURNS BOOLEAN AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = auth.uid()
      AND is_active
  );
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '';


-- -----------------------------------------------------------------------------
-- STEP 2: Reasons for shipments and adjustments
-- -----------------------------------------------------------------------------
-- Reasons are never deleted, because old transactions point to them. To stop
-- using one, set is_active to FALSE.

CREATE TABLE transaction_reasons (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  applies_to      TEXT NOT NULL CHECK (applies_to IN ('shipment', 'adjustment')),
  name            TEXT NOT NULL,
  name_es         TEXT NOT NULL,
  report_line     TEXT NOT NULL,
  needs_kit_type  BOOLEAN NOT NULL DEFAULT FALSE,
  sort_order      INTEGER NOT NULL DEFAULT 0,
  is_active       BOOLEAN NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  UNIQUE (applies_to, name)
);

COMMENT ON TABLE transaction_reasons IS 'Why stock was shipped individually or adjusted. Retired with is_active, never deleted.';
COMMENT ON COLUMN transaction_reasons.name_es IS 'Spanish name, shown on the warehouse forms.';
COMMENT ON COLUMN transaction_reasons.report_line IS 'Name of the report line this reason is counted under.';
COMMENT ON COLUMN transaction_reasons.needs_kit_type IS 'TRUE = the form must also ask for the kit type.';

CREATE TRIGGER set_updated_at BEFORE UPDATE ON transaction_reasons
  FOR EACH ROW EXECUTE FUNCTION handle_updated_at();

INSERT INTO transaction_reasons
  (applies_to, name, name_es, report_line, needs_kit_type, sort_order)
VALUES
  ('shipment',   'Part of a kit order', 'Parte de un pedido de kit', 'Part of a kit order', TRUE,  1),
  ('shipment',   'Sold separately',     'Vendido por separado',      'Sold separately',     FALSE, 2),
  ('shipment',   'Free replacement',    'Reemplazo gratuito',        'Free replacement',    FALSE, 3),
  ('shipment',   'Donation',            'Donación',                  'Donation',            FALSE, 4),
  ('shipment',   'Marketing or sample', 'Marketing o muestra',       'Marketing or sample', FALSE, 5),
  ('shipment',   'Internal use',        'Uso interno',               'Internal use',        FALSE, 6),
  ('adjustment', 'Count difference',    'Diferencia de conteo',      'Count difference',    FALSE, 1),
  ('adjustment', 'Damaged or lost',     'Dañado o perdido',          'Damaged or lost',     FALSE, 2),
  ('adjustment', 'Entry correction',    'Corrección de registro',    'Entry correction',    FALSE, 3);


-- -----------------------------------------------------------------------------
-- STEP 3: Kit type and reason on transactions, report line on kit types
-- -----------------------------------------------------------------------------
-- Both transaction columns may be empty. Old records without a reason are
-- shown as "Unclassified". The app requires a reason; the database does not.

ALTER TABLE inventory_transactions
  ADD COLUMN kit_type_id UUID REFERENCES kit_types(id) ON DELETE RESTRICT,
  ADD COLUMN reason_id   UUID REFERENCES transaction_reasons(id) ON DELETE RESTRICT;

COMMENT ON COLUMN inventory_transactions.kit_type_id IS 'Kit type this stock was shipped for. Empty if not part of a kit.';
COMMENT ON COLUMN inventory_transactions.reason_id IS 'Reason for an individual shipment or adjustment. Empty on old records.';

-- Speeds up reports by kit type and by reason
CREATE INDEX idx_inventory_transactions_kit_type_id ON inventory_transactions(kit_type_id);
CREATE INDEX idx_inventory_transactions_reason_id   ON inventory_transactions(reason_id);

-- The default lets the live app keep adding kit types without this column
ALTER TABLE kit_types
  ADD COLUMN report_line TEXT NOT NULL DEFAULT 'Unclassified';

COMMENT ON COLUMN kit_types.report_line IS 'Name of the report line this kit type is counted under.';

UPDATE kit_types
SET report_line = 'Little Legends'
WHERE name = 'Little Legends Complete Set';

UPDATE kit_types
SET report_line = 'STEM Fundamentals'
WHERE name IN (
  'STEM Fundamentals - Essentials',
  'STEM Fundamentals - Essentials Small Class',
  'STEM Fundamentals - Essentials Large Class',
  'STEM Fundamentals - Core Small Class (no drones)'
);

-- Stop if a kit type was renamed or added since this was written
DO $$
DECLARE
  v_names TEXT;
BEGIN
  SELECT string_agg(name, '; ' ORDER BY name) INTO v_names
  FROM kit_types
  WHERE report_line = 'Unclassified';

  IF v_names IS NOT NULL THEN
    RAISE EXCEPTION 'These kit types have no report line: %. Nothing was changed.', v_names;
  END IF;
END $$;


-- -----------------------------------------------------------------------------
-- STEP 4: Fill kit_type_id for past kit shipments
-- -----------------------------------------------------------------------------
-- Notes look like "Kit shipment: 4× Kit Name | reference". The kit name is the
-- text between "× " and the first " | " (or the end), without a trailing
-- " (Alpha)". It must equal a kit type's name exactly. A "starts with" match
-- would confuse "Essentials" with "Essentials Large Class".
--
-- This runs before the triggers below exist, so it is not logged as a
-- correction.

-- Temporary list of kit shipments and the name found in each note
CREATE TEMPORARY TABLE kit_shipment_names ON COMMIT DROP AS
SELECT
  id AS transaction_id,
  notes,
  regexp_replace(
    split_part(substring(notes FROM '× (.*)$'), ' | ', 1),
    ' \(Alpha\)$', ''
  ) AS kit_name
FROM inventory_transactions
WHERE notes LIKE 'Kit shipment:%';

-- Every row must match exactly one kit type. If not, list the names and stop.
DO $$
DECLARE
  v_names TEXT;
BEGIN
  SELECT string_agg(DISTINCT COALESCE(NULLIF(k.kit_name, ''), k.notes), '; ') INTO v_names
  FROM kit_shipment_names k
  WHERE (SELECT COUNT(*) FROM kit_types kt WHERE kt.name = k.kit_name) <> 1;

  IF v_names IS NOT NULL THEN
    RAISE EXCEPTION 'These kit shipment names do not match exactly one kit type: %. Nothing was changed.', v_names;
  END IF;
END $$;

UPDATE inventory_transactions t
SET kit_type_id = kt.id
FROM kit_shipment_names k
JOIN kit_types kt ON kt.name = k.kit_name
WHERE t.id = k.transaction_id;


-- -----------------------------------------------------------------------------
-- STEP 5: Corrections and deletions of transactions
-- -----------------------------------------------------------------------------

-- Filled in automatically by the triggers below. The app never writes to it.
CREATE TABLE transaction_change_log (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id  UUID NOT NULL,
  item_id         UUID NOT NULL REFERENCES items(id) ON DELETE RESTRICT,
  action          TEXT NOT NULL CHECK (action IN ('corrected', 'removed')),
  old_values      JSONB NOT NULL,
  new_values      JSONB, -- empty when the transaction was removed
  changed_by      UUID REFERENCES profiles(id) ON DELETE RESTRICT,
  changed_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE transaction_change_log IS 'Automatic record of corrected or removed transactions. Read-only, admins only.';
COMMENT ON COLUMN transaction_change_log.transaction_id IS 'Not a foreign key, because the transaction may no longer exist.';
COMMENT ON COLUMN transaction_change_log.changed_by IS 'Signed-in user who made the change. Empty if made from the SQL Editor or by the server key.';

-- Speeds up showing the changes to one transaction, or to one item
CREATE INDEX idx_transaction_change_log_transaction
  ON transaction_change_log(transaction_id, changed_at DESC);
CREATE INDEX idx_transaction_change_log_item
  ON transaction_change_log(item_id, changed_at DESC);

-- Refuses a change to anything except the four fields that may be corrected.
-- Comparing whole rows means any column added later is protected as well.
CREATE FUNCTION protect_transaction_fields()
RETURNS TRIGGER AS $$
DECLARE
  v_allowed TEXT[] := ARRAY['transaction_date', 'notes', 'kit_type_id', 'reason_id'];
BEGIN
  IF (to_jsonb(NEW) - v_allowed) IS DISTINCT FROM (to_jsonb(OLD) - v_allowed) THEN
    RAISE EXCEPTION 'Only the date, note, kit type and reason of a transaction can be corrected. To change a quantity, add an adjustment.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

CREATE TRIGGER protect_transaction_fields BEFORE UPDATE ON inventory_transactions
  FOR EACH ROW EXECUTE FUNCTION protect_transaction_fields();

-- Writes one log row for each corrected or removed transaction.
-- SECURITY DEFINER lets it write to the log even though users cannot.
CREATE FUNCTION log_transaction_change()
RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO public.transaction_change_log
    (transaction_id, item_id, action, old_values, new_values, changed_by)
  VALUES (
    OLD.id,
    OLD.item_id,
    CASE WHEN TG_OP = 'DELETE' THEN 'removed' ELSE 'corrected' END,
    to_jsonb(OLD),
    CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE to_jsonb(NEW) END,
    auth.uid()
  );
  RETURN NULL; -- ignored for AFTER triggers
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- Corrections: only logged when something actually changed
CREATE TRIGGER log_transaction_correction AFTER UPDATE ON inventory_transactions
  FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*)
  EXECUTE FUNCTION log_transaction_change();

CREATE TRIGGER log_transaction_removal AFTER DELETE ON inventory_transactions
  FOR EACH ROW EXECUTE FUNCTION log_transaction_change();

-- Replace the update and delete policies from migration 001
DROP POLICY "Admins can update transactions" ON inventory_transactions;
DROP POLICY "Admins can delete transactions" ON inventory_transactions;

CREATE POLICY "Active admins can update transactions"
  ON inventory_transactions FOR UPDATE
  USING (is_active_admin());

-- Used by the Undo button, and by the receive form when prices fail to save.
-- Applies to admins too. Older mistakes are fixed with an adjustment.
CREATE POLICY "Active users can delete own recent transactions"
  ON inventory_transactions FOR DELETE
  USING (
    is_active_user()
    AND created_by = auth.uid()
    AND created_at BETWEEN NOW() - INTERVAL '5 minutes' AND NOW()
  );


-- -----------------------------------------------------------------------------
-- STEP 6: Locked period
-- -----------------------------------------------------------------------------

-- Always exactly one row: the key can only be TRUE, and nobody can insert or
-- delete. An empty locked_through means nothing is locked.
CREATE TABLE period_lock (
  id              BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  locked_through  DATE,
  updated_by      UUID REFERENCES profiles(id) ON DELETE RESTRICT,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE period_lock IS 'One row. Nothing dated on or before locked_through can be added, changed or removed.';

INSERT INTO period_lock (locked_through) VALUES (NULL);

CREATE TABLE period_lock_log (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  old_date    DATE, -- empty = nothing was locked before
  new_date    DATE, -- empty = the lock was cleared
  changed_by  UUID REFERENCES profiles(id) ON DELETE RESTRICT,
  changed_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE period_lock_log IS 'Automatic record of every change of the lock date. Read-only, admins only.';

-- Fills in who changed the lock and when, so the app cannot get it wrong
CREATE FUNCTION stamp_period_lock()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_by = auth.uid();
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

CREATE TRIGGER stamp_period_lock BEFORE UPDATE ON period_lock
  FOR EACH ROW EXECUTE FUNCTION stamp_period_lock();

CREATE FUNCTION log_period_lock_change()
RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO public.period_lock_log (old_date, new_date, changed_by)
  VALUES (OLD.locked_through, NEW.locked_through, auth.uid());
  RETURN NULL; -- ignored for AFTER triggers
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

CREATE TRIGGER log_period_lock_change AFTER UPDATE ON period_lock
  FOR EACH ROW WHEN (OLD.locked_through IS DISTINCT FROM NEW.locked_through)
  EXECUTE FUNCTION log_period_lock_change();

-- Refuses anything dated in the locked period. Triggers run for every role,
-- including the server key, which skips row level security.
CREATE FUNCTION enforce_period_lock()
RETURNS TRIGGER AS $$
DECLARE
  v_old_date DATE; -- stays empty for an insert
  v_new_date DATE; -- stays empty for a delete
  v_locked   DATE;
BEGIN
  -- Find the date of the row before and after the change
  IF TG_TABLE_NAME = 'inventory_transactions' THEN
    IF TG_OP <> 'INSERT' THEN v_old_date := OLD.transaction_date; END IF;
    IF TG_OP <> 'DELETE' THEN v_new_date := NEW.transaction_date; END IF;

  ELSIF TG_TABLE_NAME = 'item_cost_changes' THEN
    IF TG_OP <> 'INSERT' THEN v_old_date := OLD.effective_date; END IF;
    IF TG_OP <> 'DELETE' THEN v_new_date := NEW.effective_date; END IF;

  ELSE
    -- receipt_costs has no date of its own, so use its transaction's date.
    -- If the transaction was just deleted, no date is found and the price may
    -- go too: the transaction's own trigger has already checked the date.
    IF TG_OP <> 'INSERT' THEN
      SELECT transaction_date INTO v_old_date
      FROM public.inventory_transactions WHERE id = OLD.transaction_id;
    END IF;
    IF TG_OP <> 'DELETE' THEN
      SELECT transaction_date INTO v_new_date
      FROM public.inventory_transactions WHERE id = NEW.transaction_id;
    END IF;
  END IF;

  -- FOR SHARE makes a change of the lock date wait for saves already under
  -- way, so nothing can slip into a period while it is being locked.
  SELECT locked_through INTO v_locked FROM public.period_lock FOR SHARE;

  IF v_old_date <= v_locked OR v_new_date <= v_locked THEN
    RAISE EXCEPTION 'This period is locked through %. Nothing dated on or before that day can be added, changed or removed.',
      to_char(v_locked, 'FMMonth FMDD, YYYY');
  END IF;

  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

CREATE TRIGGER enforce_period_lock BEFORE INSERT OR UPDATE OR DELETE ON inventory_transactions
  FOR EACH ROW EXECUTE FUNCTION enforce_period_lock();

CREATE TRIGGER enforce_period_lock BEFORE INSERT OR UPDATE OR DELETE ON item_cost_changes
  FOR EACH ROW EXECUTE FUNCTION enforce_period_lock();

CREATE TRIGGER enforce_period_lock BEFORE INSERT OR UPDATE OR DELETE ON receipt_costs
  FOR EACH ROW EXECUTE FUNCTION enforce_period_lock();


-- -----------------------------------------------------------------------------
-- STEP 7: Saved receiving sets
-- -----------------------------------------------------------------------------
-- A set is a box bought at one price that holds several inventory items. The
-- split method says how the set price is divided into a cost for each item:
--
--   equal      set price / number of different items / quantity_per_set
--   remainder  every other item uses its fixed_unit_cost, or its current cost
--              if that is empty. The remainder item takes what is left of the
--              set price / its quantity_per_set.

CREATE TABLE receiving_sets (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name           TEXT NOT NULL UNIQUE,
  split_method   TEXT NOT NULL CHECK (split_method IN ('equal', 'remainder')),
  default_price  NUMERIC(14, 6) CHECK (default_price >= 0), -- price of one set
  note           TEXT,
  sort_order     INTEGER NOT NULL DEFAULT 0,
  is_active      BOOLEAN NOT NULL DEFAULT TRUE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE receiving_sets IS 'Boxes bought at one price that hold several items. Admins only. Retired with is_active.';

CREATE TRIGGER set_updated_at BEFORE UPDATE ON receiving_sets
  FOR EACH ROW EXECUTE FUNCTION handle_updated_at();

CREATE TABLE receiving_set_items (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  set_id            UUID NOT NULL REFERENCES receiving_sets(id) ON DELETE RESTRICT,
  item_id           UUID NOT NULL REFERENCES items(id) ON DELETE RESTRICT,
  quantity_per_set  INTEGER NOT NULL CHECK (quantity_per_set > 0),
  is_remainder      BOOLEAN NOT NULL DEFAULT FALSE,
  fixed_unit_cost   NUMERIC(14, 6) CHECK (fixed_unit_cost >= 0),
  sort_order        INTEGER NOT NULL DEFAULT 0,

  UNIQUE (set_id, item_id) -- an item appears once per set
);

COMMENT ON TABLE receiving_set_items IS 'Items inside each receiving set. Admins only.';
COMMENT ON COLUMN receiving_set_items.is_remainder IS 'TRUE = this item takes what is left of the set price.';
COMMENT ON COLUMN receiving_set_items.fixed_unit_cost IS 'Cost to use for this item. Empty = use its current cost.';

-- At most one remainder item per set
CREATE UNIQUE INDEX idx_receiving_set_items_one_remainder
  ON receiving_set_items(set_id) WHERE is_remainder;

-- Speeds up finding the sets that contain an item
CREATE INDEX idx_receiving_set_items_item_id ON receiving_set_items(item_id);

INSERT INTO receiving_sets (name, split_method, default_price, sort_order)
VALUES
  ('iCode Tello box',           'remainder', 125.00, 1),
  ('Camrise Tello Boost Combo', 'remainder', 249.00, 2),
  ('IPAK Little Legends set',   'equal',     528.03, 3);

-- Temporary list of what goes in each set, by SKU
CREATE TEMPORARY TABLE set_contents (
  set_name TEXT, sku TEXT, quantity INTEGER, is_remainder BOOLEAN, sort_order INTEGER
) ON COMMIT DROP;

INSERT INTO set_contents VALUES
  ('iCode Tello box',           'STM-005', 1, TRUE,  1),
  ('iCode Tello box',           'STM-002', 1, FALSE, 2),
  ('iCode Tello box',           'STM-003', 1, FALSE, 3),
  ('iCode Tello box',           'STM-012', 1, FALSE, 4),
  ('Camrise Tello Boost Combo', 'STM-005', 1, TRUE,  1),
  ('Camrise Tello Boost Combo', 'STM-002', 3, FALSE, 2),
  ('Camrise Tello Boost Combo', 'STM-003', 1, FALSE, 3),
  ('Camrise Tello Boost Combo', 'STM-011', 1, FALSE, 4),
  ('Camrise Tello Boost Combo', 'STM-012', 1, FALSE, 5),
  ('IPAK Little Legends set',   'LLG-001', 1, FALSE, 1),
  ('IPAK Little Legends set',   'LLG-002', 4, FALSE, 2),
  ('IPAK Little Legends set',   'LLG-004', 1, FALSE, 3),
  ('IPAK Little Legends set',   'LLG-005', 2, FALSE, 4),
  ('IPAK Little Legends set',   'LLG-101', 1, FALSE, 5);

-- Every SKU must exist. If not, list the missing ones and stop.
DO $$
DECLARE
  v_skus TEXT;
BEGIN
  SELECT string_agg(DISTINCT c.sku, ', ') INTO v_skus
  FROM set_contents c
  WHERE NOT EXISTS (SELECT 1 FROM items i WHERE i.sku = c.sku);

  IF v_skus IS NOT NULL THEN
    RAISE EXCEPTION 'These SKUs do not exist: %. Nothing was changed.', v_skus;
  END IF;
END $$;

INSERT INTO receiving_set_items (set_id, item_id, quantity_per_set, is_remainder, sort_order)
SELECT s.id, i.id, c.quantity, c.is_remainder, c.sort_order
FROM set_contents c
JOIN receiving_sets s ON s.name = c.set_name
JOIN items i ON i.sku = c.sku;


-- -----------------------------------------------------------------------------
-- STEP 8: Access rules for the new tables
-- -----------------------------------------------------------------------------
-- With row level security on, anything without a matching policy is denied.

ALTER TABLE transaction_reasons    ENABLE ROW LEVEL SECURITY;
ALTER TABLE transaction_change_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE period_lock            ENABLE ROW LEVEL SECURITY;
ALTER TABLE period_lock_log        ENABLE ROW LEVEL SECURITY;
ALTER TABLE receiving_sets         ENABLE ROW LEVEL SECURITY;
ALTER TABLE receiving_set_items    ENABLE ROW LEVEL SECURITY;

-- Table permissions: start from nothing, then grant only what is needed.
-- Visitors who are not signed in (anon) get nothing. The server key
-- (service_role) skips the policies below, so it may only read.
REVOKE ALL ON transaction_reasons, transaction_change_log, period_lock,
              period_lock_log, receiving_sets, receiving_set_items
  FROM anon, authenticated, service_role;
GRANT SELECT ON transaction_reasons, transaction_change_log, period_lock,
                period_lock_log, receiving_sets, receiving_set_items
  TO authenticated, service_role;

-- No DELETE on reasons or sets: they are retired with is_active
GRANT INSERT, UPDATE         ON transaction_reasons TO authenticated;
GRANT UPDATE                 ON period_lock         TO authenticated;
GRANT INSERT, UPDATE         ON receiving_sets      TO authenticated;
GRANT INSERT, UPDATE, DELETE ON receiving_set_items TO authenticated;

-- TRANSACTION_REASONS policies
CREATE POLICY "Authenticated users can view reasons"
  ON transaction_reasons FOR SELECT
  USING (auth.uid() IS NOT NULL);

CREATE POLICY "Active admins can insert reasons"
  ON transaction_reasons FOR INSERT
  WITH CHECK (is_active_admin());

CREATE POLICY "Active admins can update reasons"
  ON transaction_reasons FOR UPDATE
  USING (is_active_admin());

-- TRANSACTION_CHANGE_LOG policies (read only)
CREATE POLICY "Active admins can view transaction change log"
  ON transaction_change_log FOR SELECT
  USING (is_active_admin());

-- PERIOD_LOCK policies
CREATE POLICY "Authenticated users can view period lock"
  ON period_lock FOR SELECT
  USING (auth.uid() IS NOT NULL);

CREATE POLICY "Active admins can update period lock"
  ON period_lock FOR UPDATE
  USING (is_active_admin());

-- PERIOD_LOCK_LOG policies (read only)
CREATE POLICY "Active admins can view period lock log"
  ON period_lock_log FOR SELECT
  USING (is_active_admin());

-- RECEIVING_SETS policies
CREATE POLICY "Active admins can view receiving sets"
  ON receiving_sets FOR SELECT
  USING (is_active_admin());

CREATE POLICY "Active admins can insert receiving sets"
  ON receiving_sets FOR INSERT
  WITH CHECK (is_active_admin());

CREATE POLICY "Active admins can update receiving sets"
  ON receiving_sets FOR UPDATE
  USING (is_active_admin());

-- RECEIVING_SET_ITEMS policies
CREATE POLICY "Active admins can view receiving set items"
  ON receiving_set_items FOR SELECT
  USING (is_active_admin());

CREATE POLICY "Active admins can insert receiving set items"
  ON receiving_set_items FOR INSERT
  WITH CHECK (is_active_admin());

CREATE POLICY "Active admins can update receiving set items"
  ON receiving_set_items FOR UPDATE
  USING (is_active_admin());

-- Needed to take an item out of a set
CREATE POLICY "Active admins can delete receiving set items"
  ON receiving_set_items FOR DELETE
  USING (is_active_admin());

COMMIT;


-- =============================================================================
-- VERIFY (optional -- run separately after the migration)
-- =============================================================================
-- Kit shipment rows per kit type:
--
--   SELECT k.name, k.report_line, COUNT(t.id) AS shipment_rows
--   FROM kit_types k
--   LEFT JOIN inventory_transactions t ON t.kit_type_id = k.id
--   GROUP BY k.id, k.name, k.report_line
--   ORDER BY k.name;
--
-- Kit shipments without a kit type (expect 0):
--
--   SELECT COUNT(*)
--   FROM inventory_transactions
--   WHERE notes LIKE 'Kit shipment:%' AND kit_type_id IS NULL;
--
-- Each reason:
--
--   SELECT applies_to, sort_order, name, name_es, report_line, needs_kit_type
--   FROM transaction_reasons
--   ORDER BY applies_to DESC, sort_order;
--
-- Each set with its items:
--
--   SELECT s.name AS set_name, s.split_method, s.default_price,
--          i.sku, i.name AS item_name, si.quantity_per_set, si.is_remainder
--   FROM receiving_sets s
--   JOIN receiving_set_items si ON si.set_id = s.id
--   JOIN items i ON i.id = si.item_id
--   ORDER BY s.sort_order, si.sort_order;
-- =============================================================================
