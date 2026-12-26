-- =============================================================================
-- Migration 012: Product lines
-- =============================================================================
-- Gives every item a product line, so the reports can later be filtered and
-- grouped by it. This migration:
--
--   1. Creates product_lines with the four product lines in use today
--   2. Adds product_line_id to items
--   3. Fills it from the start of each SKU, and stops if an active item has none
--   4. Sets the access rules for product_lines
--
-- The live app keeps working before the new code is deployed: product_line_id
-- may be empty.
--
-- No other column of items is changed. No transaction, cost, kit type or reason
-- is changed, and the access rules of items stay as they are.
--
-- Run this in the Supabase SQL Editor after running 001-011.
-- Everything is in one transaction: if any step fails, nothing is changed.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- STEP 1: Product lines
-- -----------------------------------------------------------------------------
-- Product lines are never deleted, because items point to them. To stop using
-- one, set is_active to FALSE.

CREATE TABLE product_lines (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        TEXT NOT NULL CHECK (btrim(name) <> ''),
  sort_order  INTEGER NOT NULL DEFAULT 0,
  is_active   BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE product_lines IS 'Groups of items, used to filter and group the reports. Admins only. Retired with is_active, never deleted.';

-- No two names may be the same, ignoring capital letters and outer spaces.
-- This includes retired product lines.
CREATE UNIQUE INDEX idx_product_lines_name ON product_lines (lower(btrim(name)));

CREATE TRIGGER set_updated_at BEFORE UPDATE ON product_lines
  FOR EACH ROW EXECUTE FUNCTION handle_updated_at();

INSERT INTO product_lines (name, sort_order)
VALUES
  ('STEM Fundamentals', 1),
  ('Little Legends',    2),
  ('Retail',            3),
  ('Marketing',         4);


-- -----------------------------------------------------------------------------
-- STEP 2: Product line on items
-- -----------------------------------------------------------------------------
-- May be empty. The app requires one for active items; the database does not.

ALTER TABLE items
  ADD COLUMN product_line_id UUID REFERENCES product_lines(id) ON DELETE RESTRICT;

COMMENT ON COLUMN items.product_line_id IS 'Product line of this item, used for all periods in the reports. May be empty on inactive items.';

-- Speeds up finding the items of a product line
CREATE INDEX idx_items_product_line_id ON items(product_line_id);


-- -----------------------------------------------------------------------------
-- STEP 3: Fill it from the start of the SKU
-- -----------------------------------------------------------------------------
-- The dash is part of the match, so LL-001 is not mistaken for "LLG-". LL-001
-- and SYSTEM are inactive and stay empty.

-- Without this, every filled item would also get a new "updated at" time.
-- It is switched on again below, and also if this migration fails.
ALTER TABLE items DISABLE TRIGGER set_updated_at;

UPDATE items i
SET product_line_id = p.id
FROM (VALUES
  ('STM-', 'STEM Fundamentals'),
  ('LLG-', 'Little Legends'),
  ('RTL-', 'Retail'),
  ('MKT-', 'Marketing')
) AS prefixes(sku_start, line_name)
JOIN product_lines p ON p.name = prefixes.line_name
WHERE left(i.sku, 4) = prefixes.sku_start;

ALTER TABLE items ENABLE TRIGGER set_updated_at;

-- Every active item must have a product line now. If not, list them and stop.
DO $$
DECLARE
  v_skus TEXT;
BEGIN
  SELECT string_agg(sku, ', ' ORDER BY sku) INTO v_skus
  FROM items
  WHERE is_active AND product_line_id IS NULL;

  IF v_skus IS NOT NULL THEN
    RAISE EXCEPTION 'These active items have no product line: %. Nothing was changed.', v_skus;
  END IF;
END $$;


-- -----------------------------------------------------------------------------
-- STEP 4: Access rules for product_lines
-- -----------------------------------------------------------------------------
-- With row level security on, anything without a matching policy is denied.

ALTER TABLE product_lines ENABLE ROW LEVEL SECURITY;

-- Table permissions: start from nothing, then grant only what is needed.
-- Visitors who are not signed in (anon) get nothing. The server key
-- (service_role) skips the policies below, so it may only read.
REVOKE ALL ON product_lines FROM anon, authenticated, service_role;
GRANT SELECT ON product_lines TO authenticated, service_role;

-- No DELETE for anyone: product lines are retired with is_active
GRANT INSERT, UPDATE ON product_lines TO authenticated;

CREATE POLICY "Active admins can view product lines"
  ON product_lines FOR SELECT
  USING (is_active_admin());

CREATE POLICY "Active admins can insert product lines"
  ON product_lines FOR INSERT
  WITH CHECK (is_active_admin());

CREATE POLICY "Active admins can update product lines"
  ON product_lines FOR UPDATE
  USING (is_active_admin());

COMMIT;


-- =============================================================================
-- VERIFY (optional -- run separately after the migration)
-- =============================================================================
-- Number of items for each product line:
--
--   SELECT p.sort_order, p.name,
--          COUNT(i.id) FILTER (WHERE i.is_active)     AS active_items,
--          COUNT(i.id) FILTER (WHERE NOT i.is_active) AS inactive_items
--   FROM product_lines p
--   LEFT JOIN items i ON i.product_line_id = p.id
--   GROUP BY p.id, p.sort_order, p.name
--   ORDER BY p.sort_order;
--
-- Items without a product line (expect only inactive ones, such as LL-001 and
-- SYSTEM):
--
--   SELECT sku, name, is_active
--   FROM items
--   WHERE product_line_id IS NULL
--   ORDER BY sku;
-- =============================================================================
