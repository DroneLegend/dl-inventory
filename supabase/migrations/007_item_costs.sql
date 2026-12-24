-- =============================================================================
-- Migration 007: Item costs
-- =============================================================================
-- Moves cost out of free text and into proper tables, so a cost can change over
-- time without altering past periods. This migration:
--
--   1. Creates item_cost_changes (an item's cost from a given date onward)
--   2. Creates receipt_costs (the price paid per unit on a stock receipt)
--   3. Creates cost_change_log (who corrected or removed a cost entry, and when)
--   4. Adds items.exclude_from_value
--   5. Allows only ACTIVE ADMINS to reach the cost tables
--   6. Copies each existing "Unit cost: $Y" from items.description
--
-- items.description is NOT modified. The live app still reads cost from that
-- text. Removing it is a separate migration, to be run after the new app code
-- is deployed.
--
-- Run this in the Supabase SQL Editor after running 001-006.
-- Everything is in one transaction: if any step fails, nothing is changed.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- STEP 1: Item cost history
-- -----------------------------------------------------------------------------
-- One row per cost change. An item with no rows here has "No cost", which is
-- not the same as a cost of $0.
--
-- unit_cost allows 6 decimals because some real costs are fractions of a cent
-- (e.g. $1.607 each when bought in bulk). Rounding to cents happens later, on
-- the total value of each movement.

CREATE TABLE item_cost_changes (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id         UUID NOT NULL REFERENCES items(id) ON DELETE RESTRICT,
  effective_date  DATE NOT NULL, -- no default: the app supplies the Eastern date
  unit_cost       NUMERIC(14, 6) NOT NULL CHECK (unit_cost >= 0),
  note            TEXT,
  -- Empty only for rows not entered by a signed-in user (see STEP 7)
  created_by      UUID DEFAULT auth.uid() REFERENCES profiles(id) ON DELETE RESTRICT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE item_cost_changes IS 'Unit cost of each item over time. Admins only.';
COMMENT ON COLUMN item_cost_changes.effective_date IS 'First day this cost applies (Eastern calendar date).';
COMMENT ON COLUMN item_cost_changes.created_by IS 'Who entered the cost. Empty for costs copied from items.description by migration 007.';

-- Speeds up looking up an item's cost history in date order
CREATE INDEX idx_item_cost_changes_item_date
  ON item_cost_changes(item_id, effective_date, created_at);


-- -----------------------------------------------------------------------------
-- STEP 2: Price paid on a receipt
-- -----------------------------------------------------------------------------
-- At most one price per transaction, so the transaction's id is the key.
-- Kept apart from inventory_transactions because warehouse users can read that
-- table. If a receipt is deleted (the Undo button), its price is deleted too.

CREATE TABLE receipt_costs (
  transaction_id  UUID PRIMARY KEY REFERENCES inventory_transactions(id) ON DELETE CASCADE,
  unit_cost       NUMERIC(14, 6) NOT NULL CHECK (unit_cost >= 0),
  created_by      UUID DEFAULT auth.uid() REFERENCES profiles(id) ON DELETE RESTRICT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE receipt_costs IS 'Price paid per unit on a stock receipt. Optional. Admins only.';


-- -----------------------------------------------------------------------------
-- STEP 3: Record of corrected and removed cost entries
-- -----------------------------------------------------------------------------
-- Filled in automatically by the triggers below. The app never writes to it.
-- old_values and new_values hold a full copy of the row before and after.

CREATE TABLE cost_change_log (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  table_name  TEXT NOT NULL CHECK (table_name IN ('item_cost_changes', 'receipt_costs')),
  record_id   UUID NOT NULL, -- item_cost_changes.id or receipt_costs.transaction_id
  item_id     UUID REFERENCES items(id) ON DELETE RESTRICT,
  action      TEXT NOT NULL CHECK (action IN ('corrected', 'removed')),
  old_values  JSONB NOT NULL,
  new_values  JSONB, -- empty when the entry was removed
  changed_by  UUID REFERENCES profiles(id) ON DELETE RESTRICT,
  changed_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE cost_change_log IS 'Automatic record of corrected or removed cost entries. Read-only, admins only.';
COMMENT ON COLUMN cost_change_log.record_id IS 'The entry that changed. Not a foreign key, because the entry may no longer exist.';
COMMENT ON COLUMN cost_change_log.item_id IS 'Empty when a price was removed because its whole transaction was deleted.';
COMMENT ON COLUMN cost_change_log.changed_by IS 'Signed-in user who made the change. Empty if made from the SQL Editor or by the server key.';

-- Speeds up showing the corrections for one item, newest first
CREATE INDEX idx_cost_change_log_item
  ON cost_change_log(item_id, changed_at DESC);

-- Writes one log row for each corrected or removed cost entry.
-- SECURITY DEFINER lets it write to the log even though users cannot.
CREATE FUNCTION log_cost_change()
RETURNS TRIGGER AS $$
DECLARE
  v_record_id UUID;
  v_item_id   UUID;
BEGIN
  IF TG_TABLE_NAME = 'item_cost_changes' THEN
    v_record_id := OLD.id;
    v_item_id   := OLD.item_id;
  ELSE
    -- receipt_costs has no item of its own, so look it up on the transaction
    v_record_id := OLD.transaction_id;
    SELECT t.item_id INTO v_item_id
    FROM public.inventory_transactions t
    WHERE t.id = OLD.transaction_id;
  END IF;

  INSERT INTO public.cost_change_log
    (table_name, record_id, item_id, action, old_values, new_values, changed_by)
  VALUES (
    TG_TABLE_NAME,
    v_record_id,
    v_item_id,
    CASE WHEN TG_OP = 'DELETE' THEN 'removed' ELSE 'corrected' END,
    to_jsonb(OLD),
    CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE to_jsonb(NEW) END,
    auth.uid()
  );

  RETURN NULL; -- ignored for AFTER triggers
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- Corrections: only logged when something actually changed
CREATE TRIGGER log_cost_correction AFTER UPDATE ON item_cost_changes
  FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*)
  EXECUTE FUNCTION log_cost_change();

CREATE TRIGGER log_cost_correction AFTER UPDATE ON receipt_costs
  FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*)
  EXECUTE FUNCTION log_cost_change();

-- Removals
CREATE TRIGGER log_cost_removal AFTER DELETE ON item_cost_changes
  FOR EACH ROW EXECUTE FUNCTION log_cost_change();

CREATE TRIGGER log_cost_removal AFTER DELETE ON receipt_costs
  FOR EACH ROW EXECUTE FUNCTION log_cost_change();


-- -----------------------------------------------------------------------------
-- STEP 4: "Exclude from inventory value" setting on items
-- -----------------------------------------------------------------------------

ALTER TABLE items
  ADD COLUMN exclude_from_value BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN items.exclude_from_value IS 'TRUE = leave this item out of inventory value (e.g. promotional items).';


-- -----------------------------------------------------------------------------
-- STEP 5: Helper function: is the current user an active admin?
-- -----------------------------------------------------------------------------
-- Same idea as get_my_role() in migration 001, but it also checks is_active.
-- get_my_role() ignores is_active, so a deactivated admin would still pass it.

CREATE FUNCTION is_active_admin()
RETURNS BOOLEAN AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = auth.uid()
      AND role = 'admin'
      AND is_active
  );
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '';


-- -----------------------------------------------------------------------------
-- STEP 6: Access rules
-- -----------------------------------------------------------------------------
-- With row level security on, anything without a matching policy is denied.

ALTER TABLE item_cost_changes ENABLE ROW LEVEL SECURITY;
ALTER TABLE receipt_costs     ENABLE ROW LEVEL SECURITY;
ALTER TABLE cost_change_log   ENABLE ROW LEVEL SECURITY;

-- Table permissions: start from nothing, then grant only what is needed.
-- Visitors who are not signed in (anon) get nothing. "authenticated" means any
-- signed-in user; the policies below then narrow that to active admins.
REVOKE ALL ON item_cost_changes, receipt_costs, cost_change_log
  FROM anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON item_cost_changes, receipt_costs
  TO authenticated, service_role;
GRANT SELECT ON cost_change_log TO authenticated, service_role;

-- ITEM_COST_CHANGES policies
CREATE POLICY "Active admins can view item costs"
  ON item_cost_changes FOR SELECT
  USING (is_active_admin());

CREATE POLICY "Active admins can insert item costs"
  ON item_cost_changes FOR INSERT
  WITH CHECK (
    is_active_admin()
    AND created_by = auth.uid() -- can only enter costs as themselves
  );

CREATE POLICY "Active admins can update item costs"
  ON item_cost_changes FOR UPDATE
  USING (is_active_admin());

CREATE POLICY "Active admins can delete item costs"
  ON item_cost_changes FOR DELETE
  USING (is_active_admin());

-- RECEIPT_COSTS policies
CREATE POLICY "Active admins can view receipt costs"
  ON receipt_costs FOR SELECT
  USING (is_active_admin());

CREATE POLICY "Active admins can insert receipt costs"
  ON receipt_costs FOR INSERT
  WITH CHECK (
    is_active_admin()
    AND created_by = auth.uid() -- can only enter prices as themselves
  );

CREATE POLICY "Active admins can update receipt costs"
  ON receipt_costs FOR UPDATE
  USING (is_active_admin());

CREATE POLICY "Active admins can delete receipt costs"
  ON receipt_costs FOR DELETE
  USING (is_active_admin());

-- COST_CHANGE_LOG policies
-- Read only. There are deliberately no insert, update or delete policies, so
-- not even an admin can edit the record through the app.
CREATE POLICY "Active admins can view cost change log"
  ON cost_change_log FOR SELECT
  USING (is_active_admin());


-- -----------------------------------------------------------------------------
-- STEP 7: Copy existing costs out of items.description
-- -----------------------------------------------------------------------------
-- Finds the number after "Unit cost:" and removes any commas from it.
-- Handles $125, $12.50, $1.607, $.50 and $1,234.56. Items without a cost
-- produce no match and are skipped. Inactive items are included.

INSERT INTO item_cost_changes (item_id, effective_date, unit_cost, note, created_by)
SELECT
  parsed.item_id,
  DATE '2026-01-01',
  REPLACE(parsed.cost_text, ',', '')::NUMERIC,
  'Copied from item description',
  NULL -- entered by this migration, not by a person
FROM (
  SELECT
    id AS item_id,
    SUBSTRING(description FROM '(?i)Unit cost:\s*\$?\s*(\d[\d,]*(?:\.\d+)?|\.\d+)') AS cost_text
  FROM items
) AS parsed
WHERE parsed.cost_text IS NOT NULL;

COMMIT;


-- =============================================================================
-- VERIFY (optional -- run separately after the migration)
-- =============================================================================
-- Lists every item with its description and the cost that was copied, so the
-- two can be compared. Items without a cost show an empty unit_cost.
--
--   SELECT i.sku, i.description, c.unit_cost, c.effective_date
--   FROM items i
--   LEFT JOIN item_cost_changes c ON c.item_id = i.id
--   ORDER BY i.sku;
-- =============================================================================
