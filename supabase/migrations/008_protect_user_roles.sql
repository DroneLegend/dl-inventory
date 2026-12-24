-- =============================================================================
-- Migration 008: Protect user roles
-- =============================================================================
-- Migration 001 lets every signed-in user update their own profile row. That
-- was meant for changing a name, but it also allowed a user to change their own
-- role to 'admin'.
--
-- This migration blocks changes to role, is_active and archived unless they are
-- made by an active admin, or by the server (which has no signed-in user).
-- Users can still change their own name.
--
-- Requires is_active_admin() from migration 007.
-- =============================================================================

BEGIN;

CREATE FUNCTION protect_profile_access_fields()
RETURNS TRIGGER AS $$
BEGIN
  IF (NEW.role      IS DISTINCT FROM OLD.role
      OR NEW.is_active IS DISTINCT FROM OLD.is_active
      OR NEW.archived  IS DISTINCT FROM OLD.archived)
     AND auth.uid() IS NOT NULL
     AND NOT public.is_active_admin()
  THEN
    RAISE EXCEPTION 'Only an active admin can change a user''s role or status.'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = '';

CREATE TRIGGER protect_access_fields BEFORE UPDATE ON profiles
  FOR EACH ROW EXECUTE FUNCTION protect_profile_access_fields();

COMMIT;
