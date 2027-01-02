-- What the founder sets for the whole app, the plans of the stations and their
-- payments. Only the server reads and writes it, so that nobody can mark their
-- own plan as paid: until now those rows were the station owner's own.
CREATE TABLE IF NOT EXISTS public.platform_records (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  station_id UUID,
  status TEXT,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by UUID
);
CREATE INDEX IF NOT EXISTS platform_records_kind_idx
  ON public.platform_records (kind, updated_at DESC);
CREATE INDEX IF NOT EXISTS platform_records_station_idx
  ON public.platform_records (station_id) WHERE station_id IS NOT NULL;

ALTER TABLE public.platform_records ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.platform_records FROM anon, authenticated;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.platform_records TO service_role;
  END IF;
END $$;
