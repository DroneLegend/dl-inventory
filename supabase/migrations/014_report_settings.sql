-- =============================================================================
-- Migration 014: Report settings
-- =============================================================================
-- Settings that all admins share for the Reports page. This migration:
--
--   1. Creates report_settings with its one row
--   2. Lets the database record who changed it and when
--   3. Sets the access rules
--
-- The first values keep the reports as they are today. The only visible change
-- is a note on periods that start before January 1, 2027.
--
-- The live app keeps working before the new code is deployed, because it does
-- not use this table yet. No existing table or rule is changed.
--
-- Run this in the Supabase SQL Editor after running 001-013.
-- Everything is in one transaction: if any step fails, nothing is changed.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- STEP 1: The settings
-- -----------------------------------------------------------------------------
-- Always exactly one row: the key can only be TRUE, so a second row is refused,
-- and nobody may insert or delete (see step 3).

CREATE TABLE report_settings (
  id                       BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  fiscal_year_start_month  INTEGER NOT NULL DEFAULT 1 CHECK (fiscal_year_start_month BETWEEN 1 AND 12),
  reporting_start_date     DATE DEFAULT '2027-01-01',
  default_period_type      TEXT NOT NULL DEFAULT 'month'
                             CHECK (default_period_type IN ('day', 'week', 'month', 'quarter', 'year')),
  default_compare          TEXT NOT NULL DEFAULT 'previous' CHECK (default_compare IN ('previous', 'earlier')),
  default_count            INTEGER NOT NULL DEFAULT 2 CHECK (default_count BETWEEN 1 AND 12),
  dollar_decimals          INTEGER NOT NULL DEFAULT 2 CHECK (dollar_decimals IN (0, 2)),
  updated_by               UUID REFERENCES profiles(id) ON DELETE RESTRICT,
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE report_settings IS 'One row. Settings of the Reports page, shared by all admins. They never change a transaction or a cost.';
COMMENT ON COLUMN report_settings.fiscal_year_start_month IS '1 = January. A fiscal year has the number of the calendar year in which it ends.';
COMMENT ON COLUMN report_settings.reporting_start_date IS 'Reports with earlier periods show a note. Empty = no note.';
COMMENT ON COLUMN report_settings.default_compare IS 'previous = the periods directly before, earlier = the same period in earlier years.';
COMMENT ON COLUMN report_settings.dollar_decimals IS 'For amounts on the page and in print. Unit costs and exported files do not use it.';
COMMENT ON COLUMN report_settings.updated_by IS 'Empty if it was never changed, or changed from the SQL Editor.';

INSERT INTO report_settings DEFAULT VALUES;


-- -----------------------------------------------------------------------------
-- STEP 2: Who changed it, and when
-- -----------------------------------------------------------------------------
-- Filled in by the database, so the app cannot get it wrong

CREATE FUNCTION stamp_report_settings()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_by = auth.uid();
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = '';

CREATE TRIGGER stamp_report_settings BEFORE UPDATE ON report_settings
  FOR EACH ROW EXECUTE FUNCTION stamp_report_settings();


-- -----------------------------------------------------------------------------
-- STEP 3: Access rules
-- -----------------------------------------------------------------------------
-- With row level security on, anything without a matching policy is denied.

ALTER TABLE report_settings ENABLE ROW LEVEL SECURITY;

-- Table permissions: start from nothing, then grant only what is needed.
-- Visitors who are not signed in (anon) get nothing. The server key
-- (service_role) skips the policies below, so it may only read.
REVOKE ALL ON report_settings FROM anon, authenticated, service_role;
GRANT SELECT ON report_settings TO authenticated, service_role;

-- Only the settings themselves can be updated. No INSERT or DELETE for anyone.
GRANT UPDATE (
  fiscal_year_start_month, reporting_start_date, default_period_type, default_compare, default_count, dollar_decimals
) ON report_settings TO authenticated;

CREATE POLICY "Active admins can view report settings"
  ON report_settings FOR SELECT
  USING (is_active_admin());

CREATE POLICY "Active admins can update report settings"
  ON report_settings FOR UPDATE
  USING (is_active_admin())
  WITH CHECK (is_active_admin());

COMMIT;


-- =============================================================================
-- VERIFY (optional -- run separately after the migration)
-- =============================================================================
-- The settings (expect 1 row: 1, 2027-01-01, month, previous, 2, 2):
--
--   SELECT fiscal_year_start_month, reporting_start_date, default_period_type,
--          default_compare, default_count, dollar_decimals, updated_by
--   FROM report_settings;
--
-- The access rules (expect 2 rows: SELECT and UPDATE):
--
--   SELECT cmd, policyname
--   FROM pg_policies
--   WHERE tablename = 'report_settings'
--   ORDER BY cmd;
--
-- Table permissions (expect only SELECT, for authenticated and service_role):
--
--   SELECT grantee, string_agg(privilege_type, ', ' ORDER BY privilege_type) AS permissions
--   FROM information_schema.role_table_grants
--   WHERE table_name = 'report_settings'
--     AND grantee IN ('anon', 'authenticated', 'service_role')
--   GROUP BY grantee
--   ORDER BY grantee;
--
-- The columns that can be changed (expect the 6 settings, without id,
-- updated_by and updated_at):
--
--   SELECT column_name
--   FROM information_schema.column_privileges
--   WHERE table_name = 'report_settings' AND grantee = 'authenticated'
--     AND privilege_type = 'UPDATE'
--   ORDER BY column_name;
-- =============================================================================
