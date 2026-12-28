-- Migration: 202612270001_enable_rls_all_tables.sql
-- Phase P0: Enforce Row Level Security (RLS) on every public table.
-- Access is restricted exclusively to service_role (Edge Functions / backend API).
-- Anonymous and unprivileged roles have zero direct table access.

DO $$
DECLARE
  tbl TEXT;
  tables TEXT[] := ARRAY[
    'cheques',
    'credenciaismaster',
    'erp_sync_state',
    'intencoespagamento',
    'lancamentosledger',
    'logsauditoria',
    'pedidos',
    'regrassplit',
    'sessoescaixa',
    'tokenshardware',
    'transacoespagamento'
  ];
BEGIN
  FOREACH tbl IN ARRAY tables LOOP
    IF EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = tbl
    ) THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);
      EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY;', tbl);
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated;', tbl);
    END IF;
  END LOOP;
END $$;

-- Track applied schema migrations in Postgres
CREATE TABLE IF NOT EXISTS public.schema_migrations (
  version TEXT PRIMARY KEY,
  description TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.schema_migrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.schema_migrations FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.schema_migrations FROM anon, authenticated;

INSERT INTO public.schema_migrations (version, description)
VALUES ('202612270001', 'Enable RLS and revoke anon/authenticated direct access on all public tables')
ON CONFLICT (version) DO NOTHING;
