-- =============================================================================
-- Migration 015: Accounting role
-- =============================================================================
-- Adds a third user role, "accounting", for our CPA firm. An accounting user may
-- read everything the Reports page needs and may save their own reports. They
-- may never add, change or delete inventory, costs, prices, items, kits,
-- reasons, product lines, settings, the period lock or users. This migration:
--
--   1. Adds the role 'accounting'
--   2. Creates two helper functions: can_view_reports() and can_log_movements()
--   3. Lets accounting users read costs, prices, product lines and report settings
--   4. Lets accounting users save their own reports
--   5. Stops accounting users and deactivated users from adding or undoing
--      transactions
--   6. Makes the current_inventory view follow the access rules of its tables.
--      Until now it could be read without signing in.
--
-- No existing user gets the new role, and no data is changed. For active admins
-- and warehouse users nothing changes.
--
-- Items, kit types, kit contents, reasons and transactions can already be read
-- by every signed-in user, so they need no new rule for reading.
--
-- Run this in the Supabase SQL Editor after running 001-014.
-- Everything is in one transaction: if any step fails, nothing is changed.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- STEP 1: The new role
-- -----------------------------------------------------------------------------
-- A new value cannot be used in the transaction that adds it. That is why the
-- functions below compare the role as text.

ALTER TYPE user_role ADD VALUE 'accounting';


-- -----------------------------------------------------------------------------
-- STEP 2: Helper functions: what may the current user do?
-- -----------------------------------------------------------------------------
-- Like is_active_admin() in migration 007. Both are false for a deactivated
-- user and for a visitor who is not signed in.

-- May read the reports, with costs: admins and accounting users
CREATE FUNCTION can_view_reports()
RETURNS BOOLEAN AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = auth.uid()
      AND role::text IN ('admin', 'accounting')
      AND is_active
  );
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '';

-- May record stock movements: admins and warehouse users
CREATE FUNCTION can_log_movements()
RETURNS BOOLEAN AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = auth.uid()
      AND role::text IN ('admin', 'warehouse')
      AND is_active
  );
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '';


-- -----------------------------------------------------------------------------
-- STEP 3: Reading costs, prices, product lines and report settings
-- -----------------------------------------------------------------------------
-- Only the rules for reading are replaced. Adding, changing and deleting stay
-- for active admins only.

DROP POLICY "Active admins can view item costs" ON item_cost_changes;
CREATE POLICY "Admins and accounting can view item costs"
  ON item_cost_changes FOR SELECT
  USING (can_view_reports());

DROP POLICY "Active admins can view receipt costs" ON receipt_costs;
CREATE POLICY "Admins and accounting can view receipt costs"
  ON receipt_costs FOR SELECT
  USING (can_view_reports());

DROP POLICY "Active admins can view product lines" ON product_lines;
CREATE POLICY "Admins and accounting can view product lines"
  ON product_lines FOR SELECT
  USING (can_view_reports());

DROP POLICY "Active admins can view report settings" ON report_settings;
CREATE POLICY "Admins and accounting can view report settings"
  ON report_settings FOR SELECT
  USING (can_view_reports());

COMMENT ON TABLE item_cost_changes IS 'Unit cost of each item over time. Changed by admins only. Accounting users can read it.';
COMMENT ON TABLE receipt_costs IS 'Price paid per unit on a stock receipt. Optional. Changed by admins only. Accounting users can read it.';
COMMENT ON TABLE product_lines IS 'Groups of items, used to filter and group the reports. Changed by admins only. Accounting users can read it. Retired with is_active, never deleted.';


-- -----------------------------------------------------------------------------
-- STEP 4: Saved reports
-- -----------------------------------------------------------------------------
-- The rules of migration 013, now for accounting users as well. Everyone still
-- changes only their own reports. A shared report can be opened by all active
-- admins and accounting users.

DROP POLICY "Active admins can view their own and shared reports" ON saved_reports;
DROP POLICY "Active admins can insert their own reports"          ON saved_reports;
DROP POLICY "Active admins can update their own reports"          ON saved_reports;
DROP POLICY "Active admins can delete their own reports"          ON saved_reports;

CREATE POLICY "Admins and accounting can view their own and shared reports"
  ON saved_reports FOR SELECT
  USING (can_view_reports() AND (created_by = auth.uid() OR is_shared));

CREATE POLICY "Admins and accounting can insert their own reports"
  ON saved_reports FOR INSERT
  WITH CHECK (can_view_reports() AND created_by = auth.uid());

CREATE POLICY "Admins and accounting can update their own reports"
  ON saved_reports FOR UPDATE
  USING (can_view_reports() AND created_by = auth.uid())
  WITH CHECK (can_view_reports() AND created_by = auth.uid());

CREATE POLICY "Admins and accounting can delete their own reports"
  ON saved_reports FOR DELETE
  USING (can_view_reports() AND created_by = auth.uid());

COMMENT ON TABLE saved_reports IS 'Choices of a report, saved under a name. Admins and accounting users only.';

-- ---- Defaults ----

DROP POLICY "Active admins can view their own default"   ON saved_report_defaults;
DROP POLICY "Active admins can insert their own default" ON saved_report_defaults;
DROP POLICY "Active admins can update their own default" ON saved_report_defaults;
DROP POLICY "Active admins can delete their own default" ON saved_report_defaults;

CREATE POLICY "Admins and accounting can view their own default"
  ON saved_report_defaults FOR SELECT
  USING (can_view_reports() AND user_id = auth.uid());

-- The policies of saved_reports also apply inside EXISTS, so it only finds a
-- report that this user is allowed to view
CREATE POLICY "Admins and accounting can insert their own default"
  ON saved_report_defaults FOR INSERT
  WITH CHECK (
    can_view_reports() AND user_id = auth.uid()
    AND EXISTS (SELECT 1 FROM saved_reports r WHERE r.id = report_id)
  );

CREATE POLICY "Admins and accounting can update their own default"
  ON saved_report_defaults FOR UPDATE
  USING (can_view_reports() AND user_id = auth.uid())
  WITH CHECK (
    can_view_reports() AND user_id = auth.uid()
    AND EXISTS (SELECT 1 FROM saved_reports r WHERE r.id = report_id)
  );

CREATE POLICY "Admins and accounting can delete their own default"
  ON saved_report_defaults FOR DELETE
  USING (can_view_reports() AND user_id = auth.uid());


-- -----------------------------------------------------------------------------
-- STEP 5: Adding and undoing transactions
-- -----------------------------------------------------------------------------
-- The old rule for adding let in every signed-in user, also a deactivated one.
-- The rules for reading and correcting transactions stay as they are.

DROP POLICY "Authenticated users can insert transactions" ON inventory_transactions;
CREATE POLICY "Admins and warehouse can insert transactions"
  ON inventory_transactions FOR INSERT
  WITH CHECK (
    can_log_movements()
    AND created_by = auth.uid() -- can only log transactions as themselves
  );

-- Used by the Undo button, and by the receive form when prices fail to save
DROP POLICY "Active users can delete own recent transactions" ON inventory_transactions;
CREATE POLICY "Admins and warehouse can delete own recent transactions"
  ON inventory_transactions FOR DELETE
  USING (
    can_log_movements()
    AND created_by = auth.uid()
    AND created_at BETWEEN NOW() - INTERVAL '5 minutes' AND NOW()
  );


-- -----------------------------------------------------------------------------
-- STEP 6: The current_inventory view
-- -----------------------------------------------------------------------------
-- A view normally reads its tables with the rights of its owner, which skips
-- their access rules. Now it uses the rights of the person who asks, so a
-- visitor who is not signed in gets no rows.

ALTER VIEW current_inventory SET (security_invoker = true);

COMMIT;


-- =============================================================================
-- VERIFY (optional -- run separately after the migration)
-- =============================================================================
-- The roles (expect admin, warehouse and accounting):
--
--   SELECT enumlabel
--   FROM pg_enum
--   WHERE enumtypid = 'user_role'::regtype
--   ORDER BY enumsortorder;
--
-- The access rules of the 7 tables (expect 25 rows). can_view_reports() should
-- stand in every SELECT rule except that of inventory_transactions, and in all
-- rules of the two saved_report tables. can_log_movements() should stand in the
-- INSERT and DELETE rules of inventory_transactions. All others should have
-- is_active_admin(), except SELECT on inventory_transactions, which is for
-- every signed-in user:
--
--   SELECT tablename, cmd, policyname, qual AS using_rule, with_check
--   FROM pg_policies
--   WHERE tablename IN (
--     'item_cost_changes', 'receipt_costs', 'product_lines', 'report_settings',
--     'saved_reports', 'saved_report_defaults', 'inventory_transactions'
--   )
--   ORDER BY tablename, cmd;
--
-- The view follows the access rules of its tables (expect
-- {security_invoker=true}):
--
--   SELECT relname, reloptions
--   FROM pg_class
--   WHERE oid = 'current_inventory'::regclass;
-- =============================================================================
