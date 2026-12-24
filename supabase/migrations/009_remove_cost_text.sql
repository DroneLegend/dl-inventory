-- =============================================================================
-- Migration 009: Remove old cost text from item descriptions
-- =============================================================================
-- Cost now lives in item_cost_changes. The old "Unit cost: $Y" text is still in
-- items.description, which warehouse accounts can read, so it is removed here.
-- Source and notes are kept.
--
-- Safety check: if any item has cost text but no saved cost, nothing is changed.
-- Requires migration 007 and the Stage 1 app code to be live.
-- =============================================================================

BEGIN;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM items i
    WHERE i.description ~* 'Unit cost:\s*\$?\s*[\d.]'
      AND NOT EXISTS (SELECT 1 FROM item_cost_changes c WHERE c.item_id = i.id)
  ) THEN
    RAISE EXCEPTION 'An item has cost text but no saved cost. Nothing was changed.';
  END IF;
END $$;

UPDATE items
SET description = (
  SELECT string_agg(btrim(part), ' | ' ORDER BY position)
  FROM unnest(string_to_array(
    regexp_replace(description, 'Unit cost:\s*\$?\s*[\d,.]*', '', 'gi'), '|'
  )) WITH ORDINALITY AS parts(part, position)
  WHERE btrim(part) <> ''
)
WHERE description ~* 'Unit cost:';

COMMIT;
