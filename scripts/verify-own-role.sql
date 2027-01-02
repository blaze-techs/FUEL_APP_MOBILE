\set ON_ERROR_STOP on
-- Nobody raises their own role. Run after the canonical migrations.
\set owner_a '''a0000000-0000-0000-0000-000000000001'''
\set owner_b '''b0000000-0000-0000-0000-000000000001'''
\set member '''c0000000-0000-0000-0000-000000000001'''
\set boss '''d0000000-0000-0000-0000-000000000001'''
\set st_a '''a0000000-0000-0000-0000-0000000000aa'''
\set st_b '''b0000000-0000-0000-0000-0000000000bb'''

CREATE TABLE IF NOT EXISTS public.profiles (id uuid PRIMARY KEY, email text, name text, role text DEFAULT 'user');
CREATE TABLE IF NOT EXISTS public.founder_audit_log (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), actor_id uuid, action text, entity_type text, entity_id text, metadata jsonb, created_at timestamptz DEFAULT now());
CREATE TABLE IF NOT EXISTS public.station_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), station_id uuid NOT NULL, user_id uuid,
  invited_email text, name text, role text NOT NULL DEFAULT 'staff', status text NOT NULL DEFAULT 'pending',
  invite_token text, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());
ALTER TABLE public.station_members
  ADD COLUMN IF NOT EXISTS expires_at timestamptz, ADD COLUMN IF NOT EXISTS max_uses int NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS uses int NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS tab_grants jsonb,
  ADD COLUMN IF NOT EXISTS member_email text, ADD COLUMN IF NOT EXISTS last_accessed_at timestamptz;
CREATE OR REPLACE FUNCTION public.is_founder(uid uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
CREATE OR REPLACE FUNCTION public.get_founder_session() RETURNS int LANGUAGE sql AS $$ SELECT 1 $$;

INSERT INTO auth.users(id,email) VALUES (:owner_a,'a@x.test'),(:owner_b,'b@x.test'),(:member,'m@x.test'),(:boss,'f@x.test') ON CONFLICT DO NOTHING;
INSERT INTO public.users(id,email,role) VALUES (:boss,'f@x.test','founder') ON CONFLICT (id) DO UPDATE SET role='founder';
INSERT INTO public.stations(id,name,owner_id) VALUES (:st_a,'A',:owner_a),(:st_b,'B',:owner_b) ON CONFLICT DO NOTHING;
INSERT INTO public.profiles(id,email) VALUES (:member,'m@x.test') ON CONFLICT DO NOTHING;

\i supabase/migrations/20270102090000_nobody_raises_their_own_role.sql
-- Once more: a copy of production may already have it.
\i supabase/migrations/20270102090000_nobody_raises_their_own_role.sql

ALTER TABLE public.station_members ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS t_all ON public.station_members;
CREATE POLICY t_all ON public.station_members FOR ALL TO authenticated USING (true) WITH CHECK (true);
GRANT ALL ON public.station_members, public.profiles TO authenticated;
GRANT SELECT ON public.stations TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.station_role_assignments TO authenticated;

CREATE OR REPLACE FUNCTION pg_temp.ok(what text, yes boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF yes IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %', what; END IF; RAISE NOTICE 'ok: %', what; END $$;
CREATE OR REPLACE FUNCTION pg_temp.refused(what text, q text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE q; EXCEPTION WHEN insufficient_privilege OR raise_exception THEN RAISE NOTICE 'ok: %', what; RETURN; END;
  RAISE EXCEPTION 'FAILED, was allowed: %', what;
END $$;

SELECT pg_temp.ok('a founder is one', public.is_founder(:boss));
SELECT pg_temp.ok('a signed-in user is not', NOT public.is_founder(:member));

INSERT INTO public.station_members(id,station_id,user_id,invited_email,role,status,tab_grants) VALUES
 ('e0000000-0000-0000-0000-000000000001',:st_a,NULL,'m@x.test','staff','pending','["sales"]'),
 ('e0000000-0000-0000-0000-000000000002',:st_b,:member,'m@x.test','staff','revoked',NULL),
 ('e0000000-0000-0000-0000-000000000003',:st_a,:owner_a,NULL,'manager','accepted',NULL);

SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', :member, false);
UPDATE public.station_members SET status='accepted', user_id=:member, role='owner', tab_grants='["all"]', uses=1, member_email='m@x.test', last_accessed_at=now() WHERE id='e0000000-0000-0000-0000-000000000001';
SELECT pg_temp.ok('the invitation is accepted', status='accepted' AND user_id=:member AND uses=1) FROM public.station_members WHERE id='e0000000-0000-0000-0000-000000000001';
SELECT pg_temp.ok('without another role or tabs', role='staff' AND tab_grants='["sales"]'::jsonb) FROM public.station_members WHERE id='e0000000-0000-0000-0000-000000000001';
UPDATE public.station_members SET status='accepted' WHERE id='e0000000-0000-0000-0000-000000000002';
SELECT pg_temp.ok('a revoked member stays out', status='revoked') FROM public.station_members WHERE id='e0000000-0000-0000-0000-000000000002';
UPDATE public.profiles SET role='founder', name='M' WHERE id=:member;
SELECT pg_temp.ok('the profile keeps its role, the name changes', role='user' AND name='M') FROM public.profiles WHERE id=:member;
SELECT pg_temp.refused('no founder row from the app', format('UPDATE public.users SET role=''founder'' WHERE id=%L', :member));
SELECT pg_temp.refused('no new founder row', format('INSERT INTO public.users(id,role) VALUES (%L,''founder'')', :member));
SELECT pg_temp.refused('no founder session', 'SELECT public.get_founder_session()');
SELECT pg_temp.refused('no own assignment', format('INSERT INTO public.station_role_assignments(station_id,user_id,role) VALUES (%L,%L,''manager'')', :st_a, :member));

SELECT set_config('request.jwt.claim.sub', :owner_a, false);
SELECT pg_temp.refused('no membership moves to another station', format('UPDATE public.station_members SET station_id=%L WHERE id=''e0000000-0000-0000-0000-000000000003''', :st_b));
UPDATE public.station_members SET role='manager' WHERE id='e0000000-0000-0000-0000-000000000001';
SELECT pg_temp.ok('the owner changes a role', role='manager') FROM public.station_members WHERE id='e0000000-0000-0000-0000-000000000001';
INSERT INTO public.station_role_assignments(station_id,user_id,role) VALUES (:st_a,:member,'cashier');
SELECT pg_temp.ok('the owner assigns a role', count(*)=1) FROM public.station_role_assignments WHERE station_id=:st_a AND user_id=:member;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '', false);
UPDATE public.station_members SET role='staff' WHERE id='e0000000-0000-0000-0000-000000000001';
SELECT pg_temp.ok('the server still can', role='staff') FROM public.station_members WHERE id='e0000000-0000-0000-0000-000000000001';
CREATE OR REPLACE TRIGGER stamp_founder_audit_actor BEFORE INSERT ON public.founder_audit_log FOR EACH ROW EXECUTE FUNCTION public.stamp_founder_audit_actor();
INSERT INTO public.founder_audit_log(actor_id,action,entity_type) VALUES (:boss,'x','y');
SELECT pg_temp.ok('the server writes who acted', actor_id=:boss) FROM public.founder_audit_log;
SELECT set_config('request.jwt.claim.sub', :member, false);
SELECT pg_temp.refused('nobody else writes the audit list', 'INSERT INTO public.founder_audit_log(action,entity_type) VALUES (''x'',''y'')');
SELECT set_config('request.jwt.claim.sub', '', false);
\i supabase/migrations/20270102093000_platform_records.sql
\i supabase/migrations/20270102093000_platform_records.sql
SET ROLE authenticated;
SELECT pg_temp.refused('plans and payments are closed to the app', 'SELECT * FROM public.platform_records');
RESET ROLE;
