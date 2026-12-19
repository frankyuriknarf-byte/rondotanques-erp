# Arquitetura Técnica Global — Token Físico USB, Chave Master e Motor de Pagamentos Resiliente

## 1. Isolamento em 4 Camadas

1. **Camada de Interface (`apps/web`)**: Aplicativo desktop/híbrido com comunicação local segura via IPC ou WebSocket (`ws://127.0.0.1`). Nunca lê arquivos USB diretamente e nunca acessa chaves privadas.
2. **Camada de Agente Local USB (`apps/api/src/usb-agent`)**: Serviço em segundo plano que monitora eventos nativos de inserção/remoção USB (`Vendor ID`, `Product ID`, `Serial Físico`), lê `.rtq-token` estritamente em modo somente leitura (`<= 4 KB`), executa `Argon2id` + `AES-256-GCM` + assinatura `Ed25519` em memória volátil e limpa imediatamente os buffers (`Buffer.fill(0)`).
3. **Camada de Serviços Core (`apps/api/src/payments` e `apps/api/src/usb-agent`)**: Motor financeiro com valores 100% em inteiros (centavos), máquina de estados de pagamento, idempotência, Split Comercial e Tributário (IBS/CBS), controle RBAC de gerente/master e validador de desafio-resposta.
4. **Camada de Persistência e Auditoria (`apps/api/db/schema.sql`)**: Banco relacional com `LancamentosLedger` e `LogsAuditoria` estritamente *append-only* protegidos por triggers de imutabilidade (`BEFORE UPDATE OR DELETE`).

---

## 2. Diagrama de Fluxo Unificado (Entregável 4.1)

```mermaid
flowchart TD
    subgraph L1["1. Camada de Interface (Desktop / Hibrido)"]
        UI_LOGIN["Tela Login / PIN + Desafio USB"]
        UI_MASTER["Modal Provisionamento Master (3 min)"]
        UI_LOCK["Bloqueio de Tela (<= 3s, preserva rascunhos)"]
        UI_PAY["Checkout OS (Sinal, Saldo e Pagamento Misto)"]
    end

    subgraph L2["2. Agente Local USB (Servico em Segundo Plano)"]
        USB_MON["Monitor Nativo USB (VID / PID / Serial Fisico)"]
        USB_HYG["Leitura O_RDONLY <= 4 KB (Ignora pendrive comum)"]
        USB_KDF["SHA-256(VID+PID+Serial) + PIN -> Argon2id"]
        USB_DEC["Decifra AES-256-GCM -> Chave Privada Ed25519"]
        USB_SIGN["Assina Nonce 32B (TTL 30s) + Limpa RAM (fill 0)"]
        USB_PROV["Gravacao de Novo Token Vinculado ao Serial"]
    end

    subgraph L3["3. Servicos Core (Auth + Motor Financeiro)"]
        CORE_CHAL["Valida Assinatura Ed25519 + Nonce 32B"]
        CORE_MASTER["Valida Master Argon2id (3 falhas = bloqueio 15 min)"]
        CORE_IDEMP["Controle de Idempotencia (Chave Unica)"]
        CORE_FSM["Maquina de Estados (10 estados estritos)"]
        CORE_SPLIT["Split Comercial (<=100%) + Tributario (IBS/CBS + NF-e)"]
        CORE_ADAPT["Adapters: Pix (HMAC+Poll) | Cartao (PCI) | Dinheiro | Cheque"]
        CORE_OS["Confirmacao de Sinal -> Libera OS para Producao"]
    end

    subgraph L4["4. Persistencia e Auditoria Imutavel (SQL)"]
        DB_AUTH[("CredenciaisMaster & TokensHardware")]
        DB_PAY[("Pedidos, IntencoesPagamento, TransacoesPagamento, Cheques, SessoesCaixa, RegrasSplit")]
        DB_LEDGER[("LancamentosLedger (Append-Only / Imutavel)")]
        DB_AUDIT[("LogsAuditoria (Append-Only / Imutavel)")]
    end

    %% Fluxo 1: Login por USB
    USB_MON -->|"Insercao detectada"| USB_HYG
    USB_HYG -->|"Arquivo token valido <= 4KB"| USB_KDF
    UI_LOGIN -->|"PIN + Nonce 32B"| USB_KDF
    USB_KDF --> USB_DEC --> USB_SIGN --> CORE_CHAL
    CORE_CHAL --> DB_AUTH
    CORE_CHAL -->|"Sessao autorizada"| UI_LOGIN

    %% Fluxo 2: Bloqueio por Remocao
    USB_MON -->|"Remocao fisica (<= 3s)"| UI_LOCK
    USB_MON -->|"Evento remocao"| DB_AUDIT

    %% Fluxo 3: Provisionamento Master
    UI_MASTER -->|"Usuario + Senha Master"| CORE_MASTER
    CORE_MASTER --> DB_AUTH
    CORE_MASTER -->|"3 falhas -> Bloqueio 15 min + Alerta Critico"| DB_AUDIT
    CORE_MASTER -->|"Sessao 3 min liberada"| USB_PROV
    USB_PROV -->|"Manter reserva ou Revogar anterior"| DB_AUTH
    USB_PROV --> DB_AUDIT

    %% Fluxo 4: Ciclo de Pagamento da OS
    UI_PAY -->|"Chave Idempotencia + Meios"| CORE_IDEMP
    CORE_IDEMP --> CORE_FSM --> CORE_ADAPT
    CORE_ADAPT -->|"Liquidacao / Webhook HMAC / Consulta Ativa"| CORE_SPLIT
    CORE_SPLIT --> DB_PAY
    CORE_SPLIT -->|"Lancamento positivo ou compensacao"| DB_LEDGER
    CORE_FSM -->|"Sinal confirmado"| CORE_OS --> DB_PAY
    CORE_OS --> DB_AUDIT
```
