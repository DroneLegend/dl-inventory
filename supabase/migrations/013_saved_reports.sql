-- =============================================================================
-- Migration 013: Saved reports
-- =============================================================================
-- Lets admins save the choices of a report under a name. This migration:
--
--   1. Creates saved_reports. It holds the choices of a report, never numbers.
--   2. Creates saved_report_defaults, with the report that opens first for an
--      admin
--   3. Sets the access rules for both tables
--
-- The live app keeps working before the new code is deployed, because it does
-- not use these tables yet. No existing table or rule is changed.
--
-- Run this in the Supabase SQL Editor after running 001-012.
-- Everything is in one transaction: if any step fails, nothing is changed.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- STEP 1: Saved reports
-- -----------------------------------------------------------------------------
-- ON DELETE RESTRICT: a user who still has saved reports cannot be deleted.

CREATE TABLE saved_reports (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name         TEXT NOT NULL CHECK (btrim(name) <> '' AND char_length(name) <= 100),
  query        TEXT NOT NULL CHECK (btrim(query) <> '' AND char_length(query) <= 8000),
  is_relative  BOOLEAN NOT NULL,
  saved_on     DATE NOT NULL,
  is_shared    BOOLEAN NOT NULL DEFAULT FALSE,
  created_by   UUID NOT NULL DEFAULT auth.uid() REFERENCES profiles(id) ON DELETE RESTRICT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE saved_reports IS 'Choices of a report, saved under a name. Admins only.';
COMMENT ON COLUMN saved_reports.query IS 'The choices as they are in the page address of /reports, without the question mark.';
COMMENT ON COLUMN saved_reports.is_relative IS 'TRUE: the periods move forward with the calendar. FALSE: they stay fixed.';
COMMENT ON COLUMN saved_reports.saved_on IS 'The Eastern date on which the periods in query were chosen.';
COMMENT ON COLUMN saved_reports.is_shared IS 'TRUE: all active admins can open it. Only its owner can change it.';

-- One person cannot use a name twice, ignoring capital letters and outer spaces.
-- Two people may use the same name.
CREATE UNIQUE INDEX idx_saved_reports_owner_name ON saved_reports (created_by, lower(btrim(name)));

CREATE TRIGGER set_updated_at BEFORE UPDATE ON saved_reports
  FOR EACH ROW EXECUTE FUNCTION handle_updated_at();

-- The owner never changes, whoever asks for it
CREATE FUNCTION keep_saved_report_owner()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'The owner of a saved report cannot be changed.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = '';

CREATE TRIGGER keep_owner BEFORE UPDATE ON saved_reports
  FOR EACH ROW EXECUTE FUNCTION keep_saved_report_owner();


-- -----------------------------------------------------------------------------
-- STEP 2: Default report of each admin
-- -----------------------------------------------------------------------------
-- user_id is the primary key, so nobody can have two defaults. When a report is
-- deleted, it also stops being the default of anyone.

CREATE TABLE saved_report_defaults (
  user_id     UUID PRIMARY KEY DEFAULT auth.uid() REFERENCES profiles(id) ON DELETE CASCADE,
  report_id   UUID NOT NULL REFERENCES saved_reports(id) ON DELETE CASCADE,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE saved_report_defaults IS 'The saved report that opens first for an admin. Without a row, the Reports page opens as usual.';

-- Speeds up finding the defaults of a report that is deleted
CREATE INDEX idx_saved_report_defaults_report_id ON saved_report_defaults(report_id);

CREATE TRIGGER set_updated_at BEFORE UPDATE ON saved_report_defaults
  FOR EACH ROW EXECUTE FUNCTION handle_updated_at();


-- -----------------------------------------------------------------------------
-- STEP 3: Access rules
-- -----------------------------------------------------------------------------
-- With row level security on, anything without a matching policy is denied.

ALTER TABLE saved_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE saved_report_defaults ENABLE ROW LEVEL SECURITY;

-- Table permissions: start from nothing, then grant only what is needed.
-- Visitors who are not signed in (anon) get nothing. The server key
-- (service_role) skips the policies below, so it may only read.
REVOKE ALL ON saved_reports, saved_report_defaults FROM anon, authenticated, service_role;
GRANT SELECT ON saved_reports, saved_report_defaults TO authenticated, service_role;

GRANT INSERT, DELETE ON saved_reports TO authenticated;
-- Only these columns can be changed. created_by is not one of them.
GRANT UPDATE (name, query, is_relative, saved_on, is_shared) ON saved_reports TO authenticated;
GRANT INSERT, UPDATE, DELETE ON saved_report_defaults TO authenticated;

-- ---- Saved reports ----

CREATE POLICY "Active admins can view their own and shared reports"
  ON saved_reports FOR SELECT
  USING (is_active_admin() AND (created_by = auth.uid() OR is_shared));

CREATE POLICY "Active admins can insert their own reports"
  ON saved_reports FOR INSERT
  WITH CHECK (is_active_admin() AND created_by = auth.uid());

CREATE POLICY "Active admins can update their own reports"
  ON saved_reports FOR UPDATE
  USING (is_active_admin() AND created_by = auth.uid())
  WITH CHECK (is_active_admin() AND created_by = auth.uid());

CREATE POLICY "Active admins can delete their own reports"
  ON saved_reports FOR DELETE
  USING (is_active_admin() AND created_by = auth.uid());

-- ---- Defaults ----
-- A shared report can be made private while it is the default of someone else.
-- That person can still see and remove the row with their own choice, so the app
-- can tell them and they can choose another one. It does not show the report.

CREATE POLICY "Active admins can view their own default"
  ON saved_report_defaults FOR SELECT
  USING (is_active_admin() AND user_id = auth.uid());

-- The policies of saved_reports also apply inside EXISTS, so it only finds a
-- report that this admin is allowed to view
CREATE POLICY "Active admins can insert their own default"
  ON saved_report_defaults FOR INSERT
  WITH CHECK (
    is_active_admin() AND user_id = auth.uid()
    AND EXISTS (SELECT 1 FROM saved_reports r WHERE r.id = report_id)
  );

CREATE POLICY "Active admins can update their own default"
  ON saved_report_defaults FOR UPDATE
  USING (is_active_admin() AND user_id = auth.uid())
  WITH CHECK (
    is_active_admin() AND user_id = auth.uid()
    AND EXISTS (SELECT 1 FROM saved_reports r WHERE r.id = report_id)
  );

CREATE POLICY "Active admins can delete their own default"
  ON saved_report_defaults FOR DELETE
  USING (is_active_admin() AND user_id = auth.uid());

COMMIT;


-- =============================================================================
-- VERIFY (optional -- run separately after the migration)
-- =============================================================================
-- Both tables exist, are empty and have row level security (expect 2 rows with
-- true and 0):
--
--   SELECT c.relname, c.relrowsecurity,
--          CASE c.relname
--            WHEN 'saved_reports' THEN (SELECT COUNT(*) FROM saved_reports)
--            ELSE (SELECT COUNT(*) FROM saved_report_defaults)
--          END AS number_of_rows
--   FROM pg_class c
--   WHERE c.oid IN ('saved_reports'::regclass, 'saved_report_defaults'::regclass)
--   ORDER BY c.relname;
--
-- The access rules (expect 8 rows: SELECT, INSERT, UPDATE and DELETE for each
-- table):
--
--   SELECT tablename, cmd, policyname
--   FROM pg_policies
--   WHERE tablename IN ('saved_reports', 'saved_report_defaults')
--   ORDER BY tablename, cmd;
--
-- Table permissions (expect no rows for anon, only SELECT for service_role, and
-- no UPDATE for authenticated on saved_reports, because that is set for each
-- column):
--
--   SELECT table_name, grantee, string_agg(privilege_type, ', ' ORDER BY privilege_type) AS permissions
--   FROM information_schema.role_table_grants
--   WHERE table_name IN ('saved_reports', 'saved_report_defaults')
--     AND grantee IN ('anon', 'authenticated', 'service_role')
--   GROUP BY table_name, grantee
--   ORDER BY table_name, grantee;
--
-- The columns of saved_reports that can be changed (expect is_relative,
-- is_shared, name, query and saved_on):
--
--   SELECT column_name
--   FROM information_schema.column_privileges
--   WHERE table_name = 'saved_reports' AND grantee = 'authenticated'
--     AND privilege_type = 'UPDATE'
--   ORDER BY column_name;
-- =============================================================================
