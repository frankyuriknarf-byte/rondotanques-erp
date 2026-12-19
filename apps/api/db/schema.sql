-- =============================================================================
-- Rondotanques ERP — Esquema Relacional de Seguranca USB, Pagamentos & Auditoria
-- Entregavel 4.2 (PostgreSQL 16+ / ANSI SQL)
-- Regras:
--   * Todos os valores monetarios sao inteiros BIGINT em centavos (zero float).
--   * LancamentosLedger e LogsAuditoria sao estritamente imutaveis (append-only).
--   * Nenhum numero de cartao (PAN) ou CVV e armazenado (conformidade PCI-DSS).
-- =============================================================================

CREATE TABLE IF NOT EXISTS CredenciaisMaster (
    id                      UUID PRIMARY KEY,
    usuario                 VARCHAR(64) NOT NULL UNIQUE,
    argon2id_hash           TEXT NOT NULL,
    salt_hex                VARCHAR(128) NOT NULL,
    falhas_consecutivas     INTEGER NOT NULL DEFAULT 0 CHECK (falhas_consecutivas >= 0),
    bloqueado_ate           TIMESTAMPTZ,
    ultimo_acesso_em        TIMESTAMPTZ,
    criado_em               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    atualizado_em           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS TokensHardware (
    id                      UUID PRIMARY KEY,
    operador_id             VARCHAR(64) NOT NULL,
    operador_nome           VARCHAR(120) NOT NULL,
    perfil                  VARCHAR(24) NOT NULL CHECK (perfil IN ('admin', 'gerente', 'operador')),
    vendor_id               VARCHAR(16) NOT NULL,
    product_id              VARCHAR(16) NOT NULL,
    serial_fisico           VARCHAR(128) NOT NULL,
    hardware_fingerprint    CHAR(64) NOT NULL,
    ed25519_public_key_pem  TEXT NOT NULL,
    status                  VARCHAR(24) NOT NULL CHECK (status IN ('ativo', 'reserva', 'revogado')),
    provisionado_por_master UUID NOT NULL REFERENCES CredenciaisMaster(id),
    revogado_em             TIMESTAMPTZ,
    motivo_revogacao        TEXT,
    ultimo_uso_em           TIMESTAMPTZ,
    criado_em               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (vendor_id, product_id, serial_fisico)
);

CREATE INDEX IF NOT EXISTS idx_tokens_operador_status ON TokensHardware (operador_id, status);

CREATE TABLE IF NOT EXISTS Pedidos (
    id                      UUID PRIMARY KEY,
    codigo_os               VARCHAR(32) NOT NULL UNIQUE,
    cliente_id              VARCHAR(64) NOT NULL,
    status_producao         VARCHAR(32) NOT NULL CHECK (
                                status_producao IN ('orcamento', 'aguardando_sinal', 'liberado_producao', 'em_producao', 'concluido', 'cancelado')
                            ),
    valor_total_cents       BIGINT NOT NULL CHECK (valor_total_cents >= 0),
    valor_sinal_min_cents   BIGINT NOT NULL DEFAULT 0 CHECK (valor_sinal_min_cents >= 0),
    valor_pago_cents        BIGINT NOT NULL DEFAULT 0 CHECK (valor_pago_cents >= 0),
    chave_nfe               CHAR(44),
    liberado_producao_em    TIMESTAMPTZ,
    criado_em               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    atualizado_em           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS SessoesCaixa (
    id                      UUID PRIMARY KEY,
    operador_id             VARCHAR(64) NOT NULL,
    operador_nome           VARCHAR(120) NOT NULL,
    status                  VARCHAR(16) NOT NULL CHECK (status IN ('aberta', 'fechada')),
    saldo_inicial_cents     BIGINT NOT NULL CHECK (saldo_inicial_cents >= 0),
    total_entradas_cents    BIGINT NOT NULL DEFAULT 0 CHECK (total_entradas_cents >= 0),
    total_suprimentos_cents BIGINT NOT NULL DEFAULT 0 CHECK (total_suprimentos_cents >= 0),
    total_sangrias_cents    BIGINT NOT NULL DEFAULT 0 CHECK (total_sangrias_cents >= 0),
    saldo_esperado_cents    BIGINT NOT NULL DEFAULT 0,
    saldo_contado_cents     BIGINT,
    diferenca_cents         BIGINT,
    aberto_em               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    fechado_em              TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_sessoes_caixa_operador_status ON SessoesCaixa (operador_id, status);

CREATE TABLE IF NOT EXISTS IntencoesPagamento (
    id                      UUID PRIMARY KEY,
    pedido_id               UUID NOT NULL REFERENCES Pedidos(id),
    tipo_cobranca           VARCHAR(24) NOT NULL CHECK (tipo_cobranca IN ('sinal', 'saldo', 'integral', 'misto')),
    chave_idempotencia      VARCHAR(128) NOT NULL UNIQUE,
    valor_esperado_cents    BIGINT NOT NULL CHECK (valor_esperado_cents > 0),
    valor_liquidado_cents   BIGINT NOT NULL DEFAULT 0 CHECK (valor_liquidado_cents >= 0),
    desconto_cents          BIGINT NOT NULL DEFAULT 0 CHECK (desconto_cents >= 0),
    aprovado_por_gerente_id VARCHAR(64),
    estado                  VARCHAR(24) NOT NULL CHECK (
                                estado IN ('Pendente', 'Processando', 'Autorizado', 'Pago', 'Parcial', 'Expirado', 'Falhou', 'Estornado', 'Devolvido', 'EmDisputa')
                            ),
    expira_em               TIMESTAMPTZ,
    criado_em               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    atualizado_em           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_intencoes_pedido ON IntencoesPagamento (pedido_id);

CREATE TABLE IF NOT EXISTS TransacoesPagamento (
    id                      UUID PRIMARY KEY,
    intencao_id             UUID NOT NULL REFERENCES IntencoesPagamento(id),
    pedido_id               UUID NOT NULL REFERENCES Pedidos(id),
    meio_pagamento          VARCHAR(24) NOT NULL CHECK (meio_pagamento IN ('pix', 'credito', 'debito', 'dinheiro', 'cheque')),
    chave_idempotencia      VARCHAR(128) NOT NULL UNIQUE,
    estado                  VARCHAR(24) NOT NULL CHECK (
                                estado IN ('Pendente', 'Processando', 'Autorizado', 'Pago', 'Parcial', 'Expirado', 'Falhou', 'Estornado', 'Devolvido', 'EmDisputa')
                            ),
    valor_bruto_cents       BIGINT NOT NULL CHECK (valor_bruto_cents > 0),
    taxa_mdr_bps            INTEGER NOT NULL DEFAULT 0 CHECK (taxa_mdr_bps >= 0 AND taxa_mdr_bps <= 10000),
    taxa_valor_cents        BIGINT NOT NULL DEFAULT 0 CHECK (taxa_valor_cents >= 0),
    -- Campos Pix
    pix_txid                VARCHAR(64),
    pix_end_to_end_id       VARCHAR(64) UNIQUE,
    pix_qr_payload          TEXT,
    pix_expira_em           TIMESTAMPTZ,
    webhook_hmac_validado   BOOLEAN NOT NULL DEFAULT FALSE,
    conciliado_via_polling  BOOLEAN NOT NULL DEFAULT FALSE,
    -- Campos Cartao (PCI-DSS: sem PAN/CVV)
    gateway_nome            VARCHAR(64),
    cartao_nsu              VARCHAR(64),
    cartao_cod_autorizacao  VARCHAR(64),
    cartao_bandeira         VARCHAR(32),
    cartao_parcelas         INTEGER CHECK (cartao_parcelas IS NULL OR (cartao_parcelas >= 1 AND cartao_parcelas <= 24)),
    cartao_data_liquidacao  DATE,
    -- Campos Dinheiro
    sessao_caixa_id         UUID REFERENCES SessoesCaixa(id),
    dinheiro_recebido_cents BIGINT CHECK (dinheiro_recebido_cents IS NULL OR dinheiro_recebido_cents >= 0),
    dinheiro_troco_cents    BIGINT CHECK (dinheiro_troco_cents IS NULL OR dinheiro_troco_cents >= 0),
    -- Split Tributario (IBS / CBS)
    chave_nfe               CHAR(44),
    ibs_cents               BIGINT NOT NULL DEFAULT 0 CHECK (ibs_cents >= 0),
    cbs_cents               BIGINT NOT NULL DEFAULT 0 CHECK (cbs_cents >= 0),
    tributos_retidos_cents  BIGINT NOT NULL DEFAULT 0 CHECK (tributos_retidos_cents >= 0),
    liquido_grafica_cents   BIGINT NOT NULL DEFAULT 0,
    criado_em               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    atualizado_em           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_transacoes_pedido_estado ON TransacoesPagamento (pedido_id, estado);
CREATE INDEX IF NOT EXISTS idx_transacoes_pix_txid ON TransacoesPagamento (pix_txid);

CREATE TABLE IF NOT EXISTS RegrasSplit (
    id                      UUID PRIMARY KEY,
    pedido_id               UUID NOT NULL REFERENCES Pedidos(id),
    transacao_id            UUID REFERENCES TransacoesPagamento(id),
    natureza                VARCHAR(16) NOT NULL CHECK (natureza IN ('comercial', 'tributario')),
    destinatario_id         VARCHAR(64) NOT NULL,
    destinatario_nome       VARCHAR(120) NOT NULL,
    modo_calculo            VARCHAR(16) NOT NULL CHECK (modo_calculo IN ('percentual', 'fixo')),
    percentual_bps          INTEGER CHECK (percentual_bps IS NULL OR (percentual_bps >= 0 AND percentual_bps <= 10000)),
    valor_fixo_cents        BIGINT CHECK (valor_fixo_cents IS NULL OR valor_fixo_cents >= 0),
    valor_calculado_cents   BIGINT NOT NULL CHECK (valor_calculado_cents >= 0),
    responsavel_taxas       VARCHAR(24) NOT NULL CHECK (responsavel_taxas IN ('grafica', 'parceiro', 'proporcional')),
    responsavel_estorno     VARCHAR(24) NOT NULL CHECK (responsavel_estorno IN ('grafica', 'parceiro', 'proporcional')),
    chave_nfe               CHAR(44),
    criado_em               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_regras_split_pedido ON RegrasSplit (pedido_id);

CREATE TABLE IF NOT EXISTS Cheques (
    id                      UUID PRIMARY KEY,
    transacao_id            UUID NOT NULL UNIQUE REFERENCES TransacoesPagamento(id),
    pedido_id               UUID NOT NULL REFERENCES Pedidos(id),
    banco                   VARCHAR(16) NOT NULL,
    agencia                 VARCHAR(16) NOT NULL,
    conta                   VARCHAR(32) NOT NULL,
    numero                  VARCHAR(32) NOT NULL,
    documento_emitente      VARCHAR(20) NOT NULL,
    valor_cents             BIGINT NOT NULL CHECK (valor_cents > 0),
    data_emissao            DATE NOT NULL,
    data_compensacao        DATE NOT NULL,
    estado                  VARCHAR(24) NOT NULL CHECK (
                                estado IN ('em_carteira', 'depositado', 'compensado', 'devolvido', 'reapresentado', 'quitado')
                            ),
    motivo_devolucao        TEXT,
    criado_em               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    atualizado_em           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (banco, agencia, conta, numero)
);

CREATE TABLE IF NOT EXISTS LancamentosLedger (
    id                      UUID PRIMARY KEY,
    sequencia               BIGSERIAL NOT NULL UNIQUE,
    pedido_id               UUID NOT NULL REFERENCES Pedidos(id),
    transacao_id            UUID REFERENCES TransacoesPagamento(id),
    lancamento_origem_id    UUID REFERENCES LancamentosLedger(id),
    tipo_lancamento         VARCHAR(32) NOT NULL CHECK (
                                tipo_lancamento IN (
                                    'credito_pagamento',
                                    'compensacao_estorno',
                                    'compensacao_devolucao_pix',
                                    'compensacao_cheque_devolvido',
                                    'split_comercial',
                                    'retencao_ibs',
                                    'retencao_cbs',
                                    'taxa_gateway',
                                    'caixa_abertura',
                                    'caixa_suprimento',
                                    'caixa_sangria',
                                    'caixa_fechamento'
                                )
                            ),
    conta_contabil          VARCHAR(64) NOT NULL,
    valor_cents             BIGINT NOT NULL CHECK (valor_cents <> 0),
    chave_idempotencia      VARCHAR(128) NOT NULL UNIQUE,
    hash_anterior           CHAR(64) NOT NULL,
    hash_atual              CHAR(64) NOT NULL,
    operador_id             VARCHAR(64) NOT NULL,
    descricao               TEXT NOT NULL,
    criado_em               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ledger_pedido ON LancamentosLedger (pedido_id);

CREATE TABLE IF NOT EXISTS LogsAuditoria (
    id                      UUID PRIMARY KEY,
    sequencia               BIGSERIAL NOT NULL UNIQUE,
    severidade              VARCHAR(16) NOT NULL CHECK (severidade IN ('info', 'alerta', 'critico')),
    categoria               VARCHAR(32) NOT NULL,
    acao                    VARCHAR(64) NOT NULL,
    ator_id                 VARCHAR(64) NOT NULL,
    ator_perfil             VARCHAR(24) NOT NULL,
    entidade_tipo           VARCHAR(48) NOT NULL,
    entidade_id             VARCHAR(64) NOT NULL,
    detalhes_json           JSONB NOT NULL DEFAULT '{}'::jsonb,
    hash_anterior           CHAR(64) NOT NULL,
    hash_atual              CHAR(64) NOT NULL,
    criado_em               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_auditoria_categoria_data ON LogsAuditoria (categoria, criado_em DESC);

-- =============================================================================
-- TRIGGERS DE IMUTABILIDADE (Livro Razao e Auditoria — Append-Only)
-- =============================================================================
CREATE OR REPLACE FUNCTION impedir_alteracao_registro_imutavel()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'Operacao % bloqueada na tabela imutavel %: gere um lancamento de compensacao vinculado.', TG_OP, TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_ledger_imutavel ON LancamentosLedger;
CREATE TRIGGER trg_ledger_imutavel
    BEFORE UPDATE OR DELETE ON LancamentosLedger
    FOR EACH ROW EXECUTE FUNCTION impedir_alteracao_registro_imutavel();

DROP TRIGGER IF EXISTS trg_auditoria_imutavel ON LogsAuditoria;
CREATE TRIGGER trg_auditoria_imutavel
    BEFORE UPDATE OR DELETE ON LogsAuditoria
    FOR EACH ROW EXECUTE FUNCTION impedir_alteracao_registro_imutavel();

-- ============================================================================
-- 8. SINCRONIZAÇÃO MULTI-DISPOSITIVO DO ERP (EDGE FUNCTION erp-sync)
-- Acesso exclusivo via service_role (RLS ativado sem políticas públicas).
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.erp_sync_state (
    id TEXT PRIMARY KEY DEFAULT 'singleton',
    version INTEGER NOT NULL DEFAULT 1,
    rev INTEGER NOT NULL DEFAULT 0,
    updated_at BIGINT NOT NULL,
    updated_by TEXT NOT NULL DEFAULT 'bootstrap',
    db JSONB,
    users JSONB NOT NULL DEFAULT '[]'::jsonb
);

ALTER TABLE public.erp_sync_state ENABLE ROW LEVEL SECURITY;
