# Rondotanques ERP v2 — Plano Técnico de Prevenção de Falhas, Custos, Triagem e Documentos A4

* **Author:** Frank (Rondotanques Adesivos)
* **Status:** Approved for Implementation (Goldfish Round 2 Resolved)
* **Date:** 2026-12-06

--------------------------------------------------------------------------------

## Overview

Este documento especifica a reestruturação do Rondotanques ERP para a operação da empresa **Rondotanques Adesivos** (`54.539.323 FRANCIELE JACQUELINE MACHADO FERNANDES FEITOSA`, CNPJ `54.539.323/0001-87`, CEP `76987-320`, enquadramento exclusivo **MEI**). O projeto corrige distorções de custo por metro linear versus metro quadrado, substitui bloqueios rígidos de falta de estoque por baixa flexível com livro-razão de déficits reconciliado em FIFO sobre piso mínimo de `5,00 m`, impõe captura de Autorizador em todas as aprovações para Execução, concentra cobranças sobre `db.financeiro` como fonte única (`À vista` ou `1 de N`) com trava definitiva pós-Execução, adota a escala visual de **Manchester em 4 cores** com saída automática exclusiva para pedidos pagos e concluídos, enxuga relatórios de 8 para 4 visões sem dupla contagem, trava dados oficiais MEI/Sicoob contra sobrescrita, padroniza 100% da interface em português com leitura ampliada, aplica dupla identidade visual A4 (`logo_1.pdf` + `logo_2.pdf`) e protege a migração `v5 -> v6` validada por testes automatizados sem dados fictícios de produção.

## The Problem

1. **Distorção de unidade e consumo:** `seed.ts` cadastra películas em `m²` enquanto `StockColorModals` e `PresetServiceModal` operam bobinas em metro linear (`m`). Em `calc.ts` e `stockService.ts`, receitas de catálogo multiplicam sempre por `item.base` e divergem no uso de `lossRate` (`perda`), enquanto `buildWorkOrderHtml` e `consumeOrderLot` ignoram `product.composicao` e `minRetroOfOrder` / `concludeOrder` ignoram itens avulsos (`custom: true`). Além disso, `approveOrder`, `PresetServicesShelf` e `JobMaterialsSection` bloqueiam o avanço quando o saldo é menor que o necessário, e lançamentos avulsos saem sem custo e sem baixa em estoque.
2. **Lacuna de autorização e risco de duplicidade/edição pós-execução:** 6 pontos de interface invocam `approve()` sem capturar quem autorizou a execução (`OrderAuthorizer`). O financeiro mistura condições rígidas em `CONDICOES`, envia strings sintéticas (`PIX-FIN-00001`, `BAIXA-FIN-00001`) sem validação e permite reabrir (`JobDrawer`, `reopenOrder`, `reviveOrder`, `saveOrder`) ou alterar pagamento após saída da etapa de Execução.
3. **Cards que somem ou sinalizam errado no quadro:** `KanbanView` colore cards pela recência de criação (`rank`) e oculta pedidos `concluido` assim que resolvida a NF mesmo com parcelas em aberto (`colOfOrder` retorna `null`).
4. **Dupla contagem contábil e excesso de relatórios:** `ReportsView` exibe 8 abas onde `gastos` soma compras da bobina com consumo aplicado em OS, enquanto `almox`, `compras` e `fornecedores` duplicam `InventoryView`, onde `"Receber tudo"` usa `Math.random()` para NF.
5. **Falhas visuais em gráficos, idiomas e documentos A4:** `OverviewChart` em pontos omite `h-full` e centraliza `-top-8` cortando nas bordas; `chartData.ts` colapsa `30d` em 6 blocos, soma orçamentos abertos e alterna metricamente compras/consumo; `OverviewView.metrics` diverge do gráfico; `PrintPreviewModal` (`handleDownloadHtml`) não inclui `index.css` e bloqueia atributos SVG da marca d'água; termos em inglês (`Live`, `Workspace`, `Ops workspace`, `TXID`, `BR Code`, `SKU`, `Checklist`, slugs crus de fase) e textos `< 12px` prejudicam a leitura.
6. **Dados MEI/Pix editáveis e risco de descarte na migração `v5 -> v6`:** `constants.ts` e `SettingsView` exibem `"Simples Nacional"` e titular `"Franciele"`, deixando `"Sincronizar CNPJ online"` e `updateConfig` mutarem campos oficiais. Em `persistence.ts`, subir `SCHEMA_VERSION` rejeita backups/estados `v5`, e gravar backup `pre_v6` dentro do `try` de boot arrisca apagar dados por `QuotaExceededError`.

## Goals

* Unificar cálculo e resolução de composição em `resolveOrderItemMaterials` (leitura direta em `db`, sem dependência circular `calc.ts <-> stockService.ts`, unificando tratamento de `perda`), com custo `metragem × R$/m` e preenchimento obrigatório de cor em serviços avulsos registrado como `Avulso / Personalizado`.
* Adotar piso `5,00 m` via helper compartilhado `effectiveMaterialMinStock(m)` em materiais lineares/películas (`alerts.ts`, `InventoryView.tsx`, `AppShell.tsx`), alertas diários recorrentes ignorando `ack`/`snooze` de dias anteriores e livro-razão `MaterialDeficit` reconciliado FIFO em `registerCoilLotInDb` sem negativar `StockLot.qtd`.
* Exigir `OrderAuthorizer` completo nos 6 caminhos de aprovação, travar permanentemente edições/reaberturas/suplementos via `order.postExecutionLockedAt` após sair de `producao`, e manter `db.financeiro` como fonte única sob validação anti-sintética/anti-replay (`validateSettlementProof`).
* Classificar pedidos pela **Escala de Manchester em 4 cores** mantendo pedidos `concluido` em aberto na 3ª coluna até se tornarem **Verde** (pagamento verificado + concluído), quando seguem para **Serviços já executados**.
* Enxugar `ReportsView` para **4 abas** (`Resultado & Caixa`, `Clientes & A Receber`, `Consumo, Déficits & Garantias`, `Fiscal MEI & Notas` com teto `R$ 81.000,00`), migrar impressões/CSV de Estoque/Compras/Fornecedores para `InventoryView` (NF real sem `Math.random()`), alinhar `OverviewChart` / `chartData.ts` / `OverviewView`, travar dados MEI/Sicoob em `SettingsView` + `updateConfig`, traduzir 100% PT-BR (`>= 12px` / `>= 14px`) e renderizar dupla marca A4 (`logo_1.pdf` + `logo_2.pdf` 2+2) em preview, impressão e download HTML.
* Migrar snapshots `v5 -> v6` preservando integridade `hashFnv`, isolar carga demo fora de produção e validar com suíte Vitest (`>= 80%` global).

## Non-Goals

* Conexão mTLS OAuth2 em tempo real com API privada do Sicoob nesta aplicação local.
* Transmissão direta de NFS-e / NF-e para prefeituras/SEFAZ e massa fictícia em produção.

## Risks & Mitigations

* **Cota de `localStorage` (~5 MB) no backup `pre_v6`:** Gravar cópia dentro do `try` principal de `loadInitialDb` causaria perda em `QuotaExceededError`. **Mitigação:** Isolar gravação best-effort `rondotanques_erp_backup_pre_v6` em `try/catch` próprio; validar `Array.isArray(raw.audit)` antes de `verifyAuditChain` (`hashFnv`).
* **Auditoria de quitação em terminal local sem webhook bancário:** **Mitigação:** Bloquear referências sintéticas (`PIX-*`, `CARTAO-*`, `BAIXA-*`), exigir códigos E2E/NSU ou comprovação vinculada únicos entre ordens distintas, e registrar usuário/timestamp em `db.audit`.
* **Alteração retroativa de custo após fechamento:** **Mitigação:** `MaterialDeficit` reconcilia rastreabilidade de lotes e atualiza consumo em aberto sem alterar `order.totalCents` já faturado.

## Critical User Journeys (CUJs)

### CUJ 1: Consumo abaixo de 5,00 m / Déficit e Compra Fracionada
* **Given**: Material linear com `0,80 m` e serviço *Painel Refletivo 26m* (`fixo_servico`: `1,20 m` Laranja + `1,00 m` Preto + `1,33 m` Branco).
* **When**: Usuário aprova com Autorizador válido confirmando déficit (`-0,40 m`); posteriormente compra `5,00 m` em pequeno fornecedor com NF real.
* **Then**: `0,80 m` zera o lote ativo (`esgotado`), `db.deficits` registra `0,40 m` em aberto com alerta diário recorrente, e na entrada dos `5,00 m` em `registerCoilLotInDb` abate-se `0,40 m` em FIFO deixando `4,60 m` livres e mantendo o alerta diário de `< 5,00 m`.

### CUJ 2: Serviço Avulso / Personalizado
* **Given**: Item fora do catálogo (`custom: true`) no orçamento ou lançamento rápido.
* **When**: Usuário define serviço em `m × R$/m` com composição rápida de cores.
* **Then**: O custo direto entra na OS, é copiado se promovido ao catálogo e registrado no almoxarifado com origem `avulso_personalizado`.

### CUJ 3: Autorização, Pagamento Antecipado, Suplemento até Execução e Manchester
* **Given**: Orçamento **Azul** com pagamento bloqueado.
* **When**: Aprovado via `useApprovalAuthorizer`, quitado antecipadamente com E2E válido, acrescido via `OrderSupplementModal` em `producao`, enviado à Qualidade (`postExecutionLockedAt` gravado) e concluído na Entrega.
* **Then**: Fica **Amarelo** enquanto no pátio mesmo pago antecipado; suplemento positivo em `producao` gera no máximo 1 título em aberto `suplemento_execucao`; após `qualidade` bloqueia suplemento/reabertura/troca de pagamento mesmo após reprovação na inspeção; concluído e verificado vira **Verde** e move-se para **Serviços já executados**.

## Technical Plan (Architecture)

```text
  [resolveOrderItemMaterials (pure em calc.ts)] ──▶ [ApprovalAuthorizerModal (6 chamadores)]
                                                                │
        ┌───────────────────────────────────────────────────────┘
        ▼
  [StockLot >= 0 + MaterialDeficit] ◄── registerCoilLotInDb (única entrada + FIFO)
        │
        ├─▶ [Execução (!postExecutionLockedAt)] ─ Suplemento & Pagamento liberados
        └─▶ [Qualidade/Entrega (postExecutionLockedAt != null)] ─ Edição/Reabertura/Troca BLOQUEADAS
        │
        ▼
  [classifyOrderManchester + deriveOrderPaymentState (db.financeiro = única verdade)]
   • Vermelho -> Cancelado/Recusado/Pausado/Parado/Atraso/Parcela vencida/Ativo sem Autorizador
   • Verde -> Concluído && Pagamento Integral Verificado ──▶ Serviços já executados
   • Amarelo -> Ativo em fluxo OU Concluído aguardando quitação
   • Azul -> Orçamento aberto
```

### Contratos Exatos de Domínio e Segurança

1. **`MaterialDeficit` & `OrderAuthorizer` (`types.ts`):**
   * `MaterialDeficit`: `{ id: string; ts: number; user: string; orderId: string; orderCode: string; materialId: string; qtdOriginal: number; qtdAberta: number; qtdReconciliada: number; custoEstimadoUnitCents: number; status: 'aberto' | 'reconciliado' | 'cancelado'; reconciliacoes: Array<{ lotId: string; lotCode: string; qtd: number; unitCostCents: number; ts: number }>; reconciliadoEm?: number; canceladoEm?: number; motivoCancel?: string }` (sem `codigo` e sem adicionar `'deficits'` a `SeriesKey`).
   * `OrderAuthorizer`: `{ tipo: 'cliente' | 'empresa'; nome: string; cargo: string; documento: string; contato: string; autorizadoEm: number; registradoPor: string; legado?: boolean }`. Validação estrita na criação: `nome.trim().length >= 2`, `cargo.trim().length >= 2`, `documento` (`isValidCpf` / `isValidCnpj` se 11/14 dígitos ou `>= 5` chars alfanuméricos), `contato.trim().length >= 6`.

2. **Regras de `approveOrder`, `supplementOrderInExecution`, `reopenOrder`, `reviveOrder`, `saveOrder`:**
   * `approveOrder(db, orderId, opts, user, ts)`: aceita `opts?: { autorizador?: OrderAuthorizer; modalidade?: PaymentModality; parcelasTotal?: number; intervalDays?: number; condicao?: PaymentConditionKey; formaPagamento?: string; prazoDias?: number; prazoData?: string; prazo?: string; expectativaEntrega?: string | null; entregaTipo?: DeliveryType; descontarEstoque?: boolean; allowDeficit?: boolean }`. Exige `autorizador` válido; unifica `prazoData ?? prazo`; gera títulos via `splitInstallments(totalCents, opts.modalidade ? { modalidade: opts.modalidade, parcelasTotal: opts.parcelasTotal ?? 1, intervalDays: opts.intervalDays ?? 30 } : opts.condicao)` sendo parcela #1 no dia `0` (à vista) ou `intervalDays` (`parcelado` a prazo — ou conforme escolha do usuário `30` em `30` dias); chama `deductOrderMaterialsFromStock(db, orderId, user, ts, { allowDeficit: opts.allowDeficit ?? false })`.
   * `postExecutionLockedAt`: gravado com `ts` ao sair de `producao` em `sendOrderToQuality` e `scheduleOrderDelivery`. Bloqueia `supplementOrderInExecution`, `changeOrderPaymentMethod`, `reopenOrder`, `reviveOrder` (em edição de orçamento) e `saveOrder` quando `order.fase !== 'orcamento' || Boolean(order.postExecutionLockedAt)`.
   * `supplementOrderInExecution(db, orderId, action: { nextItems: OrderItem[]; motivo: string; allowDeficit?: boolean; descontarDeltaEstoque?: boolean }, autorizador, user, ts)`: se `fase === 'orcamento'`, atualiza itens direto sem títulos; se `fase === 'producao' && !postExecutionLockedAt`, exige `autorizador`, calcula delta sobre `itens` e recalcula total:
     * `deltaCents < 0`: falha se `newTotalCents < paidCents`; caso contrário abate dos títulos não pagos em ordem decrescente marcando `cancelado = true` nos zerados (sem incrementar `suplementosCount`).
     * `deltaCents > 0`: incrementa `suplementosCount`, consolida valor no único título em aberto não pago `origem === 'suplemento_execucao'` se existir, ou cria 1 novo título `suplemento_execucao` (`modalidade: 'avista'`, `parcelasTotal: 1`, `parcelaIndice: 1`).
     * Delta de estoque (`order.estoqueDescontadoEm || action.descontarDeltaEstoque`): usa `aggregateOrderRequirements(order, db, { subtractPriorConsumptions: true })` que subtrai consumos físicos **e** déficits em aberto (`origem === 'deficit_provisorio'`), usando `allowSupplement: true`. Quando `itemFilter` for fornecido, `subtractPriorConsumptions` fica `false`. Reduções de material cancelam/reduzem déficits ainda `'aberto'` daquela OS/material.
   * **Fonte única financeira (`deriveOrderPaymentState`):** retorna `{ totalCents, paidCents, openCents, allVerifiedPaid, hasOverdueReceivable, hasAnyReceivable, modalidadeLabel }`. Considera verificado quando `hasAnyReceivable && openCents === 0 && activeReceivables.every(r => r.pago)` (ou `totalCents === 0`). `reverseFinancialEntry` limpa `f.pago = false`, `f.pagoEm = null`, `delete f.verificadoEm`, `delete f.verificacaoRef`.

3. **Validação Anti-Sintética (`validateSettlementProof` em `pix.ts`):**
   * `validateSettlementProof(forma, proofRef, db, opts?: { entryId?: string; orderId?: string; isReceivable?: boolean })`:
     * Bloqueia qualquer token matching `/^(PIX|CARTAO|BAIXA)-/i` em recebimentos.
     * `PIX` (recebimento): exige `proofRef` normalizado `>= 6` chars `[A-Za-z0-9._-]` (suportando `'E2E-PIX-001'`) e proíbe replay de `f.verificacaoRef` em outro pedido (`f.ref !== opts.orderId`).
     * `Cartão de crédito` / `Cartão de débito` (recebimento): exige `>= 4` chars contendo ao menos `2` dígitos (`'NSU-55'`, `'NSU-99'` válidos; vazio ou sem dígito rejeitado).
     * `Dinheiro`, `Transferência`, `Boleto`, `Cheque` ou despesas `tipo === 'pagar'`: aceita referência documental ou confirmação explícita preenchida no modal de liquidação.
     * `settleFinancialEntry` passa a aceitar `proofRef?: string` e retornar `{ ok: true } | { ok: false; error: string }`, e `PixPaymentCard` envia `(selectedPreset, proofRef)` em `onConfirmPaidPix`.

4. **Classificador de Manchester (`classifyOrderManchester` em `calc.ts`):**
   * Ordem estrita:
     1. `vermelho`: `fase === 'cancelado' || fase === 'perdido' || Boolean(p.pausado) || Boolean(p.parado) || isOrderLate(p) || paymentState.hasOverdueReceivable || (isOrderActive(p) && !p.autorizador)`
     2. `verde`: `fase === 'concluido' && paymentState.allVerifiedPaid` (`isExecutedArchive: true`)
     3. `amarelo`: `isOrderActive(p) || (fase === 'concluido' && !paymentState.allVerifiedPaid)`
     4. `azul`: `fase === 'orcamento'` restante.
   * Em `KanbanView`, coluna 3 exibe `expedicao || (concluido && !isExecutedArchive)`, filtro `nf` mostra NF pendente ou concluído aguardando quitação, e seção **"Serviços já executados"** lista pedidos `verde` acima de *"Não avançados / Recusados"*.

5. **Relatórios Enxutos (`ReportsView.tsx` — 4 abas exatas):**
   * `'resultado'` (*Resultado & Caixa*): colunas `['Competência', 'OS Aprovadas', 'Recebido (Caixa)', 'Custo Adesivos Aplicado', 'Despesas Oper. Pagas', 'Saldo de Caixa']`; KPIs: `Recebido (Caixa)`, `Saídas Pagas`, `Margem OS Real` (`Receita Aprovada − Custo Consumo Aplicado − Despesas Pagas exceto categoria 'Matéria-prima / Insumos'`).
   * `'clientes'` (*Clientes & A Receber*): `['Código', 'Cliente', 'Cidade/UF', 'Pedidos', 'Em aberto', 'Recebido', 'Total aprovado']`. Filtro: `clientFilter`.
   * `'consumo_garantias'` (*Consumo, Déficits & Garantias*): `['Data', 'OS / Rastreio', 'Cliente', 'Cor / Material', 'Origem', 'Qtd × Valor/m', 'Custo Total', 'Garantia até']`. Filtro: `clientFilter`, origem.
   * `'fiscal_mei'` (*Fiscal MEI & Notas*): `['Pedido / OV', 'Cliente', 'Valor pedido', 'Situação fiscal', 'Documento NF', 'Emissão', 'Chave / Protocolo']`; KPI 3 mede receita bruta aprovada do ano civil corrente (`todayIso().slice(0, 4)`) vs `R$ 81.000,00` (`MEI_ANUAL_LIMITE_CENTS`).

6. **Migração Segura `v5 -> v6` (`persistence.ts`) & Visual A4 (`brandLogo.ts`, `documents.ts`, `PrintPreviewModal.tsx`):**
   * Pipeline em `loadInitialDb` / `parseBackupEnvelope`: `JSON.parse` -> verificar `isRecord` & arrays básicos -> se `Array.isArray(raw.audit)` chamar `verifyAuditChain(raw)` (hash `hashFnv`: falha aborta `parseBackupEnvelope` com erro; no boot anota ou repara) -> best-effort `try { localStorage.setItem('rondotanques_erp_backup_pre_v6', rawStr) } catch {}` -> `migrateDbSnapshot(raw)`:
     * `config`: força `regime`, `pixTitular`, dados `EMPRESA_FIXA` / Sicoob.
     * `materiais` / `lotes` / `produtos`: se `isAdhesiveMaterialClass(m.classe) && m.unidade === 'm²'`, converte para `'m'` usando largura (`lot.qtd / w`, `custo * w`); se `isAdhesiveMaterialClass(m.classe) || m.unidade === 'm'`, impõe `estoqueMin >= 5`.
     * `pedidos`: preenche `autorizador` legado (`legado: true`, `autorizadoEm`, etc.) quando `fase !== 'orcamento'`, preenche `postExecutionLockedAt` em `qualidade`/`expedicao`/`concluido`/retrabalho, preenche `modalidade` / `parcelasTotal`.
     * `financeiro`: preenche `modalidade`, `parcelasTotal`, `parcelaIndice`, `verificadoEm` / `verificacaoRef = 'LEGADO-V5-' + f.codigo` nos `pago: true`.
     * `deficits`: `[]`, `v: 6`, `appendAudit(..., 'MIGRACAO_V6', ...)`.
   * SVG Marca A4: `brandLogo.ts` exporta `ORBITAL_EMBLEM_PATHS` (`viewBox="0 0 56.65 49.13"`) + `buildOrbitalEmblemSvg({ fill, className })` para `SidebarNav.tsx` + `buildOrbitalEmblemWatermarkSvgHtml` (`opacity` permitida `0.02..1`) + `MONOCHROME_LOGO_PATHS` `2+2` polígonos conforme `logo_2.pdf`. `documents.ts` envolve em `.a4-doc-shell` + `.a4-watermark` usando estilos inline compatíveis + `PrintPreviewModal.tsx` inclui CSS completo em `index.css` e `handleDownloadHtml` (`ALLOWED_ATTRS` adiciona `fill-rule`, `clip-rule`, `preserveaspectratio`, `stroke-miterlimit`, `id`).

--------------------------------------------------------------------------------

## Detailed Implementation Plan

### Fase 1: Fundação Completa de Domínio, Persistência e Testes Unitários de Base
*(Checkpoint 1 obrigatório: `npm.cmd run typecheck && npm.cmd run test` verdes ao concluir esta fase).*

1. `apps/web/src/domain/types.ts` (Modify): `ErpDatabase.v = 6`, `MaterialDeficit`, `OrderAuthorizer`, `ManchesterColor`, `ProductConsumptionMode`, `PaymentModality`, `AlertClass` (+ `'aprovacao'`), `StockMovement.tipo` / `origem`, `Order` / `FinancialEntry` / `OrderItem` / `OrderConsumption` extensions.
2. `apps/web/src/domain/constants.ts` (Modify): Dados MEI/Sicoob/titular completos, `'DAS MEI'`, `'Lista de verificação...'`, `'aprovacao'` em `ALERT_CLASSES`, `PHASE_LABELS` & `formatOrderPhase`, `MEI_ANUAL_LIMITE_CENTS`, `MIN_MATERIAL_STOCK_METERS`, `AVISTA_FORMAS`, `MANCHESTER_META`.
3. `apps/web/src/domain/dates.ts` (Modify): Adicionar helper `formatCep(cep)`.
4. `apps/web/src/domain/brandLogo.ts` (Modify): `ORBITAL_EMBLEM_PATHS`, `buildOrbitalEmblemWatermarkSvgHtml` (`>= 0.02`), corrigir `MONOCHROME_LOGO_PATHS` (`2+2`).
5. `apps/web/src/domain/money.ts` (Modify): `splitInstallments` dinâmico (`À vista` vs `1 de N`, dia `0` vs `intervalDays = 30`) + `formatInstallmentLabel`.
6. `apps/web/src/domain/pix.ts` (Modify): `validateSettlementProof` anti-sintético & anti-replay.
7. `apps/web/src/domain/calc.ts` (Modify): `resolveOrderItemMaterials` puro (catálogo + avulso + legado + `perda` unificada + custo unitário FIFO direto sem importar `stockService`), `effectiveMaterialMinStock`, `deriveOrderPaymentState`, `classifyOrderManchester`.
8. `apps/web/src/domain/stockService.ts` (Modify): `aggregateOrderRequirements` (`subtractPriorConsumptions`, `itemFilter`), `previewOrderMaterialRequirements` (`deficitMeters`, `belowMin5m`, `saldoApos >= 0`), `deductOrderMaterialsFromStock` (`allowDeficit`, `allowSupplement`, `origem: 'avulso_personalizado'`), `reconcileMaterialDeficitsFIFO` dentro de `registerCoilLotInDb`.
9. `apps/web/src/domain/alerts.ts` (Modify): Recorrência diária para `estoque:min:*` e `estoque:deficit:*` (ignorando `ack` e `snooze` de dias anteriores), uso de `effectiveMaterialMinStock`, alerta `aprovacao:sem_autorizador:*`.
10. `apps/web/src/domain/workflow.ts` (Modify): `approveOrder` (com `autorizador` obrigatório quando UI completa ou opcional durante compatibilidade transitória apenas via flag explícita — aqui já atualizado junto aos 7 chamadores de `seed.ts` e testes), `postExecutionLockedAt` em `sendOrderToQuality`/`scheduleOrderDelivery`, `supplementOrderInExecution`, trava em `reopenOrder`/`reviveOrder`/`changeOrderPaymentMethod`, `cancelOrder`/`reopenOrder` cancelando déficits, `receivePurchaseOrder` chamando `registerCoilLotInDb`, `validateSettlementProof` em `autoSettleOrderPayment`/`settleFinancialEntry`, `reverseFinancialEntry` limpando verificação, `minRetroOfOrder`/`concludeOrder`/`consumeOrderLot` via `resolveOrderItemMaterials`.
11. `apps/web/src/domain/chartData.ts` (Modify): Excluir `orcamento` de receita, manter aliases + campos explícitos (`comprasAdesivosCents` separado), `30d` em `10 × 3d`, `today` com `openQuotesCount`, categorias proporcionais por item, `fromIso <= toIso`.
12. `apps/web/src/domain/documents.ts` (Modify): Envelopamento dupla marca inline (`.a4-doc-shell` / `.a4-watermark`), `resolveOrderItemMaterials`, `deriveOrderPaymentState` + `splitInstallments` dinâmico, `OrderAuthorizer`, `formatOrderPhase`, remoção de `Checklist`/`TXID`.
13. `apps/web/src/domain/seed.ts` (Modify): `v: 6`, `deficits: []`, rolos refletivos em `'m'`, `estoqueMin = 5`, `'DAS MEI'`, 7 `approveOrder` com `OrderAuthorizer` e `verificadoEm`/`verificacaoRef` em `p1`/`p3`.
14. `apps/web/src/store/persistence.ts` (Modify): `SCHEMA_VERSION = 6`, `'deficits'` em `ARRAY_COLLECTIONS`, boot/import seguro (`hashFnv`, `try/catch pre_v6`, `migrateDbSnapshot` antes de `isValidDbSnapshot`).
15. `apps/web/test/req-fixes-12.test.tsx`, `apps/web/test/workflow.test.ts`, `apps/web/test/stock-colors.test.ts` (Modify): Atualizar asserções legadas para `logo_2.pdf` 2+2 (`>= 5` polígonos), `reopenOrder` pós-qualidade bloqueado (`postExecutionLockedAt`), `autorizador` em chamadas diretas e `v6` migration/alerts.

### Fase 2: Store + Fluxo Operacional, Autorização e Suplemento
*(Checkpoint 2 obrigatório: `npm.cmd run typecheck && npm.cmd run lint && npm.cmd run test` verdes ao concluir esta fase).*

1. `apps/web/src/store/storeTypes.ts` & `apps/web/src/store/erpStore.tsx` (Modify): `supplementOrder`, assinatura atualizada de `approve`/`settleFin`/`autoSettleOrder`/`changeOrderPayment`, `saveLotDirect` roteado para `registerCoilLotInDb`, guarda `saveOrder` contra edição pós-aprovação, lista imutável em `updateConfig` (retornando aviso caso tente alterar MEI/Sicoob), `import()` dinâmico condicional em `DEV` para `resetDemo(true)`.
2. `apps/web/src/components/orders/ApprovalAuthorizerModal.tsx` (Create): Exporta hook `useApprovalAuthorizer()` + modal com preenchimento rápido (`Cliente`/`Empresa`), validação estrita `OrderAuthorizer`, seleção `À vista` vs `Parcelado 2..12x` + forma de pagamento e alerta de déficit não bloqueante.
3. `apps/web/src/components/orders/OrderSupplementModal.tsx` (Create): Modal de acréscimo/alteração permitido até `producao && !postExecutionLockedAt`.
4. `apps/web/src/views/KanbanView.tsx`, `apps/web/src/views/OverviewView.tsx`, `apps/web/src/components/kanban/PresetServicesShelf.tsx`, `apps/web/src/components/kanban/PresetServiceModal.tsx`, `apps/web/src/components/orders/QuoteModal.tsx`, `apps/web/src/components/orders/QuoteSummarySidebar.tsx`, `apps/web/src/components/orders/JobDrawer.tsx`, `apps/web/src/components/orders/JobDocumentsAndFiles.tsx`, `apps/web/src/components/orders/JobMaterialsSection.tsx`, `apps/web/src/views/ClientsView.tsx`, `apps/web/src/components/ui/CommandPalette.tsx` (Modify): Conectar `useApprovalAuthorizer` nos 6 pontos sem salvar rascunho órfão ao cancelar; `OrderSupplementModal` e ocultar reabertura quando `postExecutionLockedAt` no `JobDrawer`; estabilizar `useEffect` (`orderId`) e remover `'Franciele'`; liberar baixa flexível com déficit em `PresetServicesShelf` e `JobMaterialsSection`; exigir cor/metragem rápida em avulsos e copiar `composicaoAvulsa` em `promoteCustomToCatalog`; implementar cores Manchester 4 níveis + seção *"Serviços já executados"* + conclusão em aberto visível na coluna 3 em `KanbanView`; substituir `Total` de `OverviewView.metrics` para excluir orçamentos; traduzir fases em `ClientsView`/`CommandPalette`.

### Fase 3: Painéis Gerenciais, Relatórios Enxutos, MEI Protegido, PT-BR e Impressão A4
*(Checkpoint 3 obrigatório: `npm.cmd run typecheck && npm.cmd run lint && npm.cmd run test` verdes ao concluir esta fase).*

1. `apps/web/src/components/charts/OverviewChart.tsx` (Modify): `h-full justify-end`, clamp horizontal de callouts sem colisão/corte, rótulos `30d` limpos (`10 × 3d`), abertura determinística de Contabilidade.
2. `apps/web/src/views/ReportsView.tsx` (Modify): Enxugar para as 4 abas especificadas com teto anual MEI (`R$ 81.000,00`) e normalização automática `dateFrom > dateTo`.
3. `apps/web/src/views/InventoryView.tsx` & `apps/web/src/components/inventory/StockColorModals.tsx` (Modify): Modal de confirmação real de NF em `"Receber tudo"` (removendo `Math.random()`), botões de impressão A4/CSV (Estoque, Compras, Fornecedores), suporte a `'reconciliacao_deficit'` e tag `Avulso / Personalizado` em `StockMovementsTab`, padrão mínimo `'5'` e helper `effectiveMaterialMinStock`.
4. `apps/web/src/views/FinanceView.tsx` & `apps/web/src/components/finance/PixPaymentCard.tsx` (Modify): Captura obrigatória de prova real E2E/TXID ou NSU/comprovante (substituindo `PIX-`/`CARTAO-`/`BAIXA-`), estabilizar `useEffect` (`presets` memoizado), separar `À vista` vs `Parcelado (1 de N)`, traduzir `TXID` e `BR Code`.
5. `apps/web/src/views/SettingsView.tsx` (Modify): Dados MEI + Sicoob estritamente somente leitura (`"Sincronizar CNPJ online"` somente consulta informativa sem mutar cadastro oficial), ocultar `"Carregar demonstração"` em produção, remover `'compatível v5'`.
6. `apps/web/src/components/layout/SidebarNav.tsx`, `apps/web/src/components/layout/AppShell.tsx`, `apps/web/src/views/AuditAndAlertsViews.tsx`, `apps/web/src/components/print/PrintPreviewModal.tsx`, `apps/web/src/components/ui/Overlays.tsx`, `apps/web/src/components/clients/ClientModals.tsx`, `apps/web/src/components/clients/DocumentLookupBar.tsx`, `apps/web/src/App.tsx`, `apps/web/src/index.css` (Modify): Reutilizar `ORBITAL_EMBLEM_PATHS` na barra lateral, traduzir `Workspace`/`Ops workspace`/`Live`/textos demo, elevar textos (`>= 12px`) e ícones (`>= 14px`) incluindo modais/controles auxiliares, atualizar `ALLOWED_ATTRS` + CSS `.a4-watermark` em `@media print` e `handleDownloadHtml`.

### Fase 4: Suíte Persistente de Auditoria e Verificação Visual E2E

1. `apps/web/test/erp-v2-audit.test.ts` (Create) + revisão final em `apps/web/test/calc.test.ts`, `alerts.test.ts`, `security-audit-clean.test.ts`, `store-ui.test.tsx`: Cobrir déficits FIFO multi-lote, cancelamento anulando déficit, avulso obrigatório, trava de autorizador e `postExecutionLockedAt` pós-QC, pagamento único + suplemento delta, Manchester 4 cores e saída `Verde`, 4 relatórios e limite MEI, proteção MEI/Pix em `updateConfig`, busca PT-BR sem termos ingleses e migração `v5 -> v6` mantendo `verifyAuditChain` `hashFnv`.

### Verification Plan

* **Compilation/Build**: `npm.cmd run typecheck` e `npm.cmd run build` em `apps/web`.
* **Unit & Integration Tests**: `npm.cmd run test` (Vitest).
* **Static Analysis & Linting**: `npm.cmd run lint`.
* **Test Coverage Requirement**: `npm.cmd run coverage` atingindo `>= 80%` em `src/domain/**/*.ts` e `src/store/**/*.{ts,tsx}` conforme `apps/web/vitest.config.ts`.
* **E2E/Visual Browser Verification**: Inspeção em `http://127.0.0.1:5173` pelo subagente `browser` cobrindo gráfico `30 dias` sem colisão, escala de Manchester 4 cores, Autorizador + Suplemento, Almoxarifado 5m, Configurações MEI protegidas e A4 (`Preview` + `Baixar HTML` conceitual) com emblema e logotipo.

--------------------------------------------------------------------------------

*Drafted with EGM*
