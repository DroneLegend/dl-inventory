-- =============================================================================
-- Migration 011: Save a receiving set
-- =============================================================================
-- Adds one function that saves a receiving set and replaces its items. Both
-- happen in a single transaction, so a set can never be saved without its items.
--
-- The function runs with the caller's own access rights (SECURITY INVOKER), so
-- the admin-only rules from migration 010 still apply. It changes no data now.
--
-- Run this in the Supabase SQL Editor after running 001-010.
-- =============================================================================

BEGIN;

-- p_set_id: the set to change, or NULL to add a new one.
-- p_items:  a list in display order. Each entry has item_id, quantity_per_set,
--           is_remainder and fixed_unit_cost (null = use the current cost).
-- Returns the id of the saved set.
--
-- The checks repeat the ones in lib/settings.ts, because this function can be
-- called without the app.
CREATE FUNCTION save_receiving_set(
  p_set_id        UUID,
  p_name          TEXT,
  p_split_method  TEXT,
  p_default_price NUMERIC,
  p_note          TEXT,
  p_items         JSONB
)
RETURNS UUID AS $$
DECLARE
  v_set_id       UUID;
  v_name         TEXT := btrim(COALESCE(p_name, ''));
  v_is_remainder BOOLEAN := COALESCE(p_split_method = 'remainder', FALSE);
BEGIN
  -- The access rules check this too. Checking first gives a clear message.
  IF NOT public.is_active_admin() THEN
    RAISE EXCEPTION 'Only an active admin can save a receiving set.'
      USING ERRCODE = '42501';
  END IF;

  -- Name: not empty, and not used by another set (capital letters are ignored)
  IF v_name = '' THEN
    RAISE EXCEPTION 'Type a name for the set.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.receiving_sets s
    WHERE lower(btrim(s.name)) = lower(v_name)
      AND s.id IS DISTINCT FROM p_set_id
  ) THEN
    RAISE EXCEPTION 'Another set already has that name.';
  END IF;

  IF p_split_method IS NULL OR p_split_method NOT IN ('equal', 'remainder') THEN
    RAISE EXCEPTION 'Pick how the price is split.';
  END IF;

  -- Items: at least one
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR p_items = '[]'::jsonb THEN
    RAISE EXCEPTION 'Add at least one item to the set.';
  END IF;

  -- Every quantity is a whole number above 0
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_items) AS e(item)
    WHERE CASE
      WHEN jsonb_typeof(e.item -> 'quantity_per_set') = 'number' THEN
        (e.item ->> 'quantity_per_set')::NUMERIC < 1
        OR (e.item ->> 'quantity_per_set')::NUMERIC % 1 <> 0
      ELSE TRUE -- missing, or not a number
    END
  ) THEN
    RAISE EXCEPTION 'Every quantity must be a whole number, 1 or more.';
  END IF;

  -- No item twice
  IF (SELECT COUNT(*) <> COUNT(DISTINCT (e.item ->> 'item_id')::UUID)
      FROM jsonb_array_elements(p_items) AS e(item)) THEN
    RAISE EXCEPTION 'The same item is in the set twice.';
  END IF;

  -- A remainder set has exactly one remainder item
  IF v_is_remainder AND (
    SELECT COUNT(*) FROM jsonb_array_elements(p_items) AS e(item)
    WHERE (e.item ->> 'is_remainder')::BOOLEAN
  ) <> 1 THEN
    RAISE EXCEPTION 'Pick exactly one item to take the remainder.';
  END IF;

  -- Save the set. A new one goes at the end of the list.
  IF p_set_id IS NULL THEN
    INSERT INTO public.receiving_sets (name, split_method, default_price, note, sort_order)
    VALUES (
      v_name, p_split_method, p_default_price, NULLIF(btrim(p_note), ''),
      (SELECT COALESCE(MAX(s.sort_order), 0) + 1 FROM public.receiving_sets s)
    )
    RETURNING id INTO v_set_id;
  ELSE
    UPDATE public.receiving_sets
    SET name = v_name,
        split_method = p_split_method,
        default_price = p_default_price,
        note = NULLIF(btrim(p_note), '')
    WHERE id = p_set_id
    RETURNING id INTO v_set_id;

    IF v_set_id IS NULL THEN
      RAISE EXCEPTION 'That set no longer exists.';
    END IF;
  END IF;

  -- Replace the items. An equal set has no remainder item and no fixed costs,
  -- and the remainder item never has a fixed cost.
  DELETE FROM public.receiving_set_items WHERE set_id = v_set_id;

  INSERT INTO public.receiving_set_items
    (set_id, item_id, quantity_per_set, is_remainder, fixed_unit_cost, sort_order)
  SELECT
    v_set_id,
    (e.item ->> 'item_id')::UUID,
    (e.item ->> 'quantity_per_set')::NUMERIC::INTEGER,
    v_is_remainder AND COALESCE((e.item ->> 'is_remainder')::BOOLEAN, FALSE),
    CASE
      WHEN v_is_remainder AND NOT COALESCE((e.item ->> 'is_remainder')::BOOLEAN, FALSE)
      THEN (e.item ->> 'fixed_unit_cost')::NUMERIC
    END,
    e.position
  FROM jsonb_array_elements(p_items) WITH ORDINALITY AS e(item, position);

  RETURN v_set_id;
END;
$$ LANGUAGE plpgsql SECURITY INVOKER SET search_path = '';

COMMENT ON FUNCTION save_receiving_set IS 'Saves a receiving set and replaces its items, together or not at all. Admins only.';

-- Only signed-in users can call it. Supabase gives new functions to everyone by
-- default, so take that away first.
REVOKE ALL ON FUNCTION save_receiving_set(UUID, TEXT, TEXT, NUMERIC, TEXT, JSONB)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION save_receiving_set(UUID, TEXT, TEXT, NUMERIC, TEXT, JSONB)
  TO authenticated;

COMMIT;
