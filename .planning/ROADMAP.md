# Roadmap de Execução — Phased Action Plan

- [x] **Fase 1 — Segurança, CI/CD e Backup** (concluída no código; pendente apenas novo token Supabase para republicar `erp-sync` e rotação de senha ADM antes de remover hashes padrão)
- [x] **Fase 2 — Sync 3-Usuários, Merge `409`, Auditoria Append-Only e Backup Duplo** (concluída com testes de regressão)
- [x] **Fase 3 — Bugs de Domínio, Fórmulas, Busca Financeira, OCR e Anexos** (concluída com testes de regressão)
- [x] **Fase 4 — UX, Acessibilidade e Mobile** (layout atual preservado conforme decisão; teclado `ArrowLeft`/`ArrowRight`/`Home`/`End` no `tablist` do Kanban, alvos táteis `>=44px` em botões críticos, `color-scheme: dark` em Graphite, `syncNow()` e rótulos claros aplicados; `apps/api`, `render.yaml`, `DocumentsView.tsx`, `calcDb.ts` e `Shift+Tab` preservados)
- [x] **Fase 5 — Contratos e Adaptadores Externos Reais** (`lat`/`lng` BrasilAPI v2, `whatsappAdapter.ts`, `errorMonitor.ts` Sentry com scrub de PII, `cloudAttachments.ts` + migration privada `erp-attachments`, `paymentGateway.ts` + `nfse.ts` e `.env.example` completo; falta apenas plugar URLs/chaves reais em produção)
- [x] **Fase 6 — Governança, `CLAUDE.md` Real e `.planning/`** (concluída)
