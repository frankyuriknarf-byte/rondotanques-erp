# Estado Atual

- **Decisões aplicadas**: layout atual preservado com ajustes finos de toque/teclado; `apps/api` e `render.yaml` mantidos isolados; fallback de login preservado até rotação da senha ADM; todos os adaptadores da Fase 5 preparados atrás de variáveis de ambiente.
- **Ações externas pendentes (fora do repositório)**:
  1. Gerar novo Supabase Personal Access Token (`sbp_...`) para republicar `supabase/functions/erp-sync/index.ts` e aplicar `supabase/migrations/202701020001_private_attachments_bucket.sql`.
  2. Configurar secrets `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` no GitHub Actions (backup diário).
  3. Quando contratar/subir os provedores, definir `VITE_NFSE_API_URL` (`corvo-nfse` ou comercial), `VITE_PAYMENT_WEBHOOK_URL`, `VITE_WHATSAPP_API_URL`, `VITE_SUPABASE_URL`/`VITE_SUPABASE_ANON_KEY` e `VITE_SENTRY_DSN`.
