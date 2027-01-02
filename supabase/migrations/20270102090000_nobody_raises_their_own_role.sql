-- Nobody can give themselves a role.
--
-- What was open:
--   * is_founder() answered yes for every signed-in user, so each of them could
--     read and change the founder sign-in names and the founder session row.
--   * A member could change the role, the tabs and the station of their own
--     membership, and bring back a revoked one.
--   * The owner of any station could move a membership of their own to another
--     owner's station.
--   * Anyone could write "founder" into the role of their own profile.
--   * Managers could write role assignments, also their own.

BEGIN;

-- ── Founders: only what the server wrote in public.users ───────────────────
CREATE OR REPLACE FUNCTION public.is_founder(uid UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = uid AND u.role IN ('founder', 'admin')
  );
$$;

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS users_self_read ON public.users;
CREATE POLICY users_self_read ON public.users
  FOR SELECT TO authenticated USING (id = auth.uid());
GRANT SELECT ON public.users TO authenticated;
-- The app never writes this table; the server does, with its own key.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.users FROM anon, authenticated;

-- ── The founder session and the audit list ─────────────────────────────────
DO $$
BEGIN
  IF to_regclass('public.founder_audit_log') IS NULL THEN RETURN; END IF;

  EXECUTE $f$
    CREATE OR REPLACE FUNCTION public.stamp_founder_audit_actor()
    RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
    AS $b$
    BEGIN
      -- The server writes with its own key and says who acted. Nobody else gets
      -- here without a user: the policies let only signed-in people insert.
      IF auth.uid() IS NULL THEN
        NEW.created_at := now();
        RETURN NEW;
      END IF;
      IF NOT public.is_founder(auth.uid()) THEN
        RAISE EXCEPTION 'Founder privileges required';
      END IF;
      NEW.actor_id := auth.uid();
      NEW.created_at := now();
      RETURN NEW;
    END;
    $b$
  $f$;
  EXECUTE 'REVOKE ALL ON FUNCTION public.stamp_founder_audit_actor() FROM PUBLIC, anon, authenticated';
END $$;

-- These two handed the one founder row, with its second-step secret, to any
-- signed-in user. Nothing in the app calls them any more.
DO $$
DECLARE f text;
BEGIN
  FOR f IN
    SELECT format('%I.%I(%s)', n.nspname, p.proname, pg_get_function_identity_arguments(p.oid))
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN ('get_founder_session', 'update_founder_session')
  LOOP
    EXECUTE 'REVOKE ALL ON FUNCTION ' || f || ' FROM PUBLIC, anon, authenticated';
  END LOOP;
END $$;

-- ── Profiles: the role is not the person's to change ───────────────────────
CREATE OR REPLACE FUNCTION public.guard_profile_role()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR public.is_founder(auth.uid()) THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.role := 'user';
  ELSE
    NEW.role := OLD.role;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_profile_role() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS guard_profile_role ON public.profiles;
CREATE TRIGGER guard_profile_role
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_profile_role();

-- ── Memberships ────────────────────────────────────────────────────────────
-- The owner decides what a member may do. The member only answers the
-- invitation and leaves a trace of visiting.
CREATE OR REPLACE FUNCTION public.guard_station_member()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  me uuid := auth.uid();
  asked public.station_members := NEW;
BEGIN
  IF me IS NULL THEN RETURN NEW; END IF; -- the server

  IF NEW.station_id IS DISTINCT FROM OLD.station_id THEN
    RAISE EXCEPTION 'A membership cannot be moved to another station'
      USING ERRCODE = '42501';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.stations s WHERE s.id = OLD.station_id AND s.owner_id = me
  ) THEN
    RETURN NEW;
  END IF;

  NEW := OLD; -- the role, the tabs, the mode and everything else stay
  NEW.last_accessed_at := asked.last_accessed_at;

  IF OLD.status = 'pending' AND asked.status IN ('accepted', 'active', 'rejected', 'expired') THEN
    IF asked.status IN ('accepted', 'active') AND (
      (OLD.expires_at IS NOT NULL AND OLD.expires_at < now())
      OR (COALESCE(OLD.max_uses, 0) > 0 AND COALESCE(OLD.uses, 0) >= OLD.max_uses)
    ) THEN
      RAISE EXCEPTION 'This invitation can no longer be used' USING ERRCODE = '42501';
    END IF;
    NEW.status := asked.status;
    IF asked.status <> 'expired' THEN
      NEW.user_id := me;
      NEW.member_email := asked.member_email;
      NEW.uses := COALESCE(OLD.uses, 0) + 1;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_station_member() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS guard_station_member ON public.station_members;
CREATE TRIGGER guard_station_member
  BEFORE UPDATE ON public.station_members
  FOR EACH ROW EXECUTE FUNCTION public.guard_station_member();

-- ── Role assignments: the owner (or the server) ────────────────────────────
DROP POLICY IF EXISTS station_roles_insert ON public.station_role_assignments;
DROP POLICY IF EXISTS station_roles_update ON public.station_role_assignments;
DROP POLICY IF EXISTS station_roles_delete ON public.station_role_assignments;
CREATE POLICY station_roles_insert ON public.station_role_assignments
  FOR INSERT TO authenticated
  WITH CHECK (EXISTS (SELECT 1 FROM public.stations s WHERE s.id = station_id AND s.owner_id = auth.uid()));
CREATE POLICY station_roles_update ON public.station_role_assignments
  FOR UPDATE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.stations s WHERE s.id = station_id AND s.owner_id = auth.uid()))
  WITH CHECK (EXISTS (SELECT 1 FROM public.stations s WHERE s.id = station_id AND s.owner_id = auth.uid()));
CREATE POLICY station_roles_delete ON public.station_role_assignments
  FOR DELETE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.stations s WHERE s.id = station_id AND s.owner_id = auth.uid()));

COMMIT;
