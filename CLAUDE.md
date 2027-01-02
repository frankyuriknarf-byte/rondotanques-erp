# Rondotanques Adesivos ERP — Guia do Repositório

## Arquitetura real

Monorepo npm workspaces (`apps/*`, Node >= 22):

- `apps/web/` — SPA principal em **React 19 + Vite 8 + Tailwind v4 + TypeScript** (publicada no GitHub Pages em `/rondotanques-erp/`).
  - `src/domain/` — regras puras de negócio (cálculos em centavos inteiros, custeio RKW, alertas, auditoria encadeada, workflows, Pix BR Code, parser NF-e/OCR, busca financeira). **Sem** DOM, `window`, `fetch` ou `IndexedDB`.
  - `src/store/` — estado global (`erpStore.tsx`), persistência `localStorage` com quarentena de corrupção (`persistence.ts`), anexos `IndexedDB` (`attachmentsStore.ts`), autenticação PBKDF2 (`authService.ts`, `useAuthSession.ts`), sincronização multi-dispositivo (`cloudSync.ts`, `cloudMerge.ts`) e backup automático local/nuvem (`useAutoBackup.ts`).
  - `src/modules/calculadora-dinamica/` — módulo de metragem multi-material (até 15 linhas), precificação e preview.
  - `src/views/` & `src/components/` — telas responsivas (360–1280px) nos temas `data-theme="frost"` (claro/laranja) e `data-theme="graphite"` (escuro/verde limão).
- `supabase/functions/erp-sync/index.ts` — **fonte oficial da verdade em produção** (Edge Function Deno com controle otimista por `rev`, conflito `409` mesclável, RBAC server-side, auditoria append-only e sanitização de `cpfApiToken` para não-admins).
- `apps/api/` — backend Fastify local/opcional (`payments/` com motor de pagamentos, split comercial/tributário, webhook HMAC anti-replay e testes próprios). Ainda não conectado ao frontend publicado.
- `scripts/verify-backup-restore.mjs` — validador estrutural e da cadeia de auditoria (aceita forks legítimos `sync_branch`, rejeita `hash_mismatch`/órfãos).
- `.github/workflows/ci-security-deploy.yml` — pipeline único com gates por job: `gitleaks`, `semgrep` (`1.106.0`, varrendo `apps/web/src`, `apps/api/src`, `supabase/functions`), `quality-and-build` (`npm ci`, `npm audit --audit-level=high`, backup self-test, `typecheck`, `lint`, `coverage >= 80%`, `build`), `pages-build` e `pages-deploy` (somente em `push` para `main`).

## Comandos

```bash
# Raiz
npm run typecheck
npm run lint
npm run coverage
npm run build
node scripts/verify-backup-restore.mjs --self-test

# Web específico
npm run dev:web
npm run audit:layout -w apps/web   # AUDIT_SCREENSHOT_DIR fora de coverage/

# API específico
npm run test -w apps/api
npm run coverage -w apps/api
```

## Regras e invariantes

1. **Zero dados fictícios em produção**: `seedDemoDb` só pode rodar em `import.meta.env.DEV`.
2. **Centavos inteiros**: todo cálculo monetário usa inteiros em centavos (`money.ts`, `rkwCosting.ts`, `splitCalculator.ts`).
3. **Auditoria append-only**: nunca apagar, truncar ou reescrever entradas existentes (`hasValidAppendOnlyAuditPrefix` no cliente e preservação no servidor `erp-sync`).
4. **Sync seguro 3 dispositivos**: `mergeErpDatabases` resolve conflitos `409` preservando edições locais mais recentes (`updatedAt`), `config`, `legal` e forks `sync_branch`. `cloudRevRef` só avança após `persistDb` bem-sucedido.
5. **Segurança e segredos**: nunca commitar tokens/PATs/senhas; `cpfApiToken` fica restrito a `admin` e é redigido em backups; `InnerHTML` somente sanitizado.
6. **Commits**: Conventional Commits sem trailer `Co-Authored-By`.
