import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Download, Landmark, QrCode, Wallet } from 'lucide-react';
import { formatBrl, parseMoneyToCents } from '../../domain/money.js';
import { buildCompanyServicePix, getPixQrVector, renderPixQrSvg } from '../../domain/pix.js';
import { useErp } from '../../store/erpStore.js';
import { Modal } from '../ui/Overlays.js';

export interface PixAmountOption {
  id: string;
  label: string;
  cents: number;
  entryId?: string;
}

export interface PixChargeDescriptor {
  title: string;
  subtitle?: string;
  amountCents: number;
  txid: string;
  description: string;
  serviceLabel?: string;
  clienteId?: string;
  orderId?: string;
  presets?: PixAmountOption[];
  allowCustomAmount?: boolean;
  requireApprovedOrder?: boolean;
  onConfirmPaidPix?: (selectedPreset?: PixAmountOption, proofRef?: string) => unknown;
}

interface PixPaymentCardProps {
  amountCents: number;
  txid?: string;
  description?: string;
  serviceLabel?: string;
  clienteId?: string;
  orderId?: string;
  presets?: PixAmountOption[];
  allowCustomAmount?: boolean;
  requireApprovedOrder?: boolean;
  compact?: boolean;
  onConfirmPaidPix?: (selectedPreset?: PixAmountOption, proofRef?: string) => unknown;
}

const PIX_BLOCKED_MSG =
  'Pix bloqueado: vincule obrigatoriamente a um cliente e a uma OS/orçamento aprovado.';

export const PixPaymentCard: React.FC<PixPaymentCardProps> = ({
  amountCents,
  txid = '***',
  description = '',
  serviceLabel,
  clienteId,
  orderId,
  presets,
  allowCustomAmount = false,
  requireApprovedOrder = true,
  compact = false,
  onConfirmPaidPix,
}) => {
  const { db, notify } = useErp();
  const [selectedPresetId, setSelectedPresetId] = useState<string>(presets?.[0]?.id ?? 'custom');
  const [customValor, setCustomValor] = useState<string>(
    amountCents > 0 ? (amountCents / 100).toFixed(2).replace('.', ',') : '',
  );
  const [e2eRef, setE2eRef] = useState('');
  const [copied, setCopied] = useState<'brcode' | 'key' | null>(null);

  const presetsKey = presets?.map((p) => `${p.id}:${p.cents}`).join('|') ?? '';
  const presetsRef = useRef(presets);
  presetsRef.current = presets;
  useEffect(() => {
    const first = presetsRef.current?.[0];
    setSelectedPresetId(first ? first.id : 'custom');
    const cents = first ? first.cents : amountCents;
    setCustomValor(cents > 0 ? (cents / 100).toFixed(2).replace('.', ',') : '');
    setE2eRef('');
  }, [amountCents, presetsKey, txid]);

  const effectiveCents = useMemo(() => {
    if (!allowCustomAmount) {
      const selected = presets?.find((p) => p.id === selectedPresetId);
      return Math.max(0, Math.round(selected ? selected.cents : amountCents));
    }
    return Math.max(0, parseMoneyToCents(customValor));
  }, [allowCustomAmount, amountCents, customValor, presets, selectedPresetId]);

  const isPixBlocked = useMemo(() => {
    if (!requireApprovedOrder) return false;
    if (effectiveCents <= 0) return true;
    const normalizedTxid = txid.trim().toUpperCase();
    if (!normalizedTxid || normalizedTxid === '***' || normalizedTxid === 'RONDOTANQUES') {
      return true;
    }
    if (clienteId !== undefined && clienteId.trim() === '') return true;
    if (orderId !== undefined && orderId.trim() === '') return true;
    if (orderId !== undefined) {
      const ord = db.pedidos.find((p) => p.id === orderId);
      if (!ord || ord.fase === 'orcamento' || ord.fase === 'cancelado' || ord.fase === 'perdido') {
        return true;
      }
      if (!ord.clienteId || !db.clientes.some((c) => c.id === ord.clienteId)) {
        return true;
      }
      if (clienteId !== undefined && clienteId.trim() !== ord.clienteId) {
        return true;
      }
    } else if (clienteId !== undefined && !db.clientes.some((c) => c.id === clienteId.trim())) {
      return true;
    }
    return false;
  }, [clienteId, db.clientes, db.pedidos, effectiveCents, orderId, requireApprovedOrder, txid]);

  const { profile, payload } = useMemo(
    () =>
      buildCompanyServicePix(db.config, {
        amountCents: effectiveCents,
        txid,
        description,
      }),
    [db.config, description, effectiveCents, txid],
  );

  const qrVector = useMemo(
    () => (!isPixBlocked && payload.ok ? getPixQrVector(payload.brCode, 2) : null),
    [isPixBlocked, payload],
  );

  const copyText = async (text: string, kind: 'brcode' | 'key', msg: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(kind);
      notify(msg);
      window.setTimeout(() => setCopied((cur) => (cur === kind ? null : cur)), 2000);
    } catch {
      notify(
        kind === 'key'
          ? 'Copie a chave Pix exibida no cartão bancário acima.'
          : 'Selecione e copie o código manualmente no campo abaixo.',
        'info',
      );
    }
  };

  const downloadQrSvg = () => {
    if (isPixBlocked || !payload.ok) return;
    const svg = renderPixQrSvg(payload.brCode, {
      sizePx: 320,
      margin: 3,
      label: `QR Code Pix ${profile.merchantName}`,
    });
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const safeName = (payload.txid === '***' ? 'pix-empresa' : `pix-${payload.txid.toLowerCase()}`).replace(
      /[^a-zA-Z0-9._-]/g,
      '-',
    );
    link.download = `${safeName}.svg`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify('QR Code SVG baixado');
  };

  const qrSize = compact ? 132 : 188;

  return (
    <div
      className={`grid gap-4 rounded-2xl border border-[var(--line)] bg-[var(--surface-muted)]/60 p-4 text-xs ${
        compact ? 'sm:grid-cols-[150px_1fr]' : 'md:grid-cols-[216px_1fr]'
      }`}
    >
      {/* QR Code vetorial com zona de silêncio branca */}
      <div className="flex flex-col items-center justify-center rounded-2xl border border-[var(--line)] bg-white p-3 shadow-xs">
        {isPixBlocked ? (
          <div
            data-testid="pix-blocked-unapproved"
            className="flex h-36 w-36 flex-col items-center justify-center rounded-xl border border-dashed border-[var(--line-strong)] bg-[var(--surface-muted)] p-3 text-center text-[11px] font-medium text-[var(--ink-2)]"
          >
            {PIX_BLOCKED_MSG}
          </div>
        ) : payload.ok && qrVector ? (
          <>
            <svg
              viewBox={`0 0 ${qrVector.totalView} ${qrVector.totalView}`}
              width={qrSize}
              height={qrSize}
              role="img"
              aria-label={`QR Code Pix ${profile.merchantName}`}
              shapeRendering="crispEdges"
            >
              <rect width={qrVector.totalView} height={qrVector.totalView} fill="#FFFFFF" rx="3" />
              <path d={qrVector.pathData} fill="#111214" />
            </svg>
            <div className="num mt-2 text-center text-sm font-bold text-[var(--ink)]">
              {formatBrl(effectiveCents)}
            </div>
            <div className="mono mt-0.5 text-xs text-[var(--ink-3)]">Cód. Transação: {payload.txid}</div>
          </>
        ) : (
          <div className="flex h-36 w-36 flex-col items-center justify-center rounded-xl border border-dashed border-[var(--red)]/40 bg-[var(--red-soft)]/50 p-3 text-center text-[11px] font-medium text-[var(--red)]">
            {!payload.ok ? payload.error : 'QR indisponível'}
          </div>
        )}
      </div>

      {/* Dados bancários + valor carregado do serviço + Copia e Cola */}
      <div className="min-w-0 space-y-3">
        <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--ink)]">
              <Landmark className="h-3.5 w-3.5 text-[var(--green)]" />
              {profile.banco}
            </span>
            <span className="mono rounded-full bg-[var(--lime)]/35 px-2 py-0.5 text-[10px] font-bold text-[var(--lime-ink)]">
              Ag {profile.agencia} · C/c {profile.conta}
            </span>
          </div>
          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--ink-2)]">
            <span>
              Chave Pix: <b className="mono text-[var(--ink)]">{profile.pixChave}</b> · Favorecido:{' '}
              <b className="text-[var(--ink)]">{profile.pixTitular}</b>
            </span>
            <button
              type="button"
              onClick={() => void copyText(payload.ok ? payload.normalizedKey : profile.pixChave, 'key', 'Chave Pix copiada')}
              className="pressable inline-flex items-center gap-1 rounded-full border border-[var(--line)] px-2 py-0.5 text-[10px] font-semibold text-[var(--ink)] hover:bg-[var(--surface-muted)]"
            >
              {copied === 'key' ? <Check className="h-3 w-3 text-[var(--green)]" /> : <Copy className="h-3 w-3" />}
              Copiar chave
            </button>
          </div>
          {serviceLabel ? (
            <div className="mt-1.5 truncate border-t border-[var(--line)] pt-1.5 text-[11px] text-[var(--ink-3)]">
              Serviço / ref.: <strong className="text-[var(--ink)]">{serviceLabel}</strong>
            </div>
          ) : null}
        </div>

        {presets && presets.length > 1 ? (
          <div className="flex flex-wrap gap-1.5">
            {presets.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setSelectedPresetId(p.id);
                  setCustomValor((p.cents / 100).toFixed(2).replace('.', ','));
                }}
                className={`pressable rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                  selectedPresetId === p.id
                    ? 'bg-[var(--ink)] text-white'
                    : 'border border-[var(--line)] bg-[var(--surface)] text-[var(--ink-2)]'
                }`}
              >
                {p.label}: <span className="num">{formatBrl(p.cents)}</span>
              </button>
            ))}
          </div>
        ) : null}

        {allowCustomAmount ? (
          <div className="grid gap-2 sm:grid-cols-[170px_1fr] sm:items-end">
            <label className="block">
              <span className="mb-1 block text-[11px] font-medium text-[var(--ink-2)]">
                Valor da cobrança (R$)
              </span>
              <input
                value={customValor}
                onChange={(e) => {
                  setSelectedPresetId('custom');
                  setCustomValor(e.target.value);
                }}
                placeholder="0,00 (ou livre)"
                className="num h-8 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-2.5 text-xs font-semibold"
              />
            </label>
            <div className="text-[11px] text-[var(--ink-3)]">
              {effectiveCents > 0
                ? 'QR carregado com valor exato — ao ler no banco o cliente já vê o total preenchido.'
                : 'Deixe em 0,00 para QR estático de valor aberto.'}
            </div>
          </div>
        ) : (
          <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-2 text-[11px] text-[var(--ink-2)]">
            Valor fixado conforme orçamento aprovado (<strong className="num text-[var(--ink)]">{formatBrl(effectiveCents)}</strong>). Para alterar, retorne o pedido para <b>Orçamento</b>.
          </div>
        )}

        <div>
          <span className="mb-1 block text-xs font-medium text-[var(--ink-2)]">
            Pix Copia e Cola (Padrão Banco Central)
          </span>
          {isPixBlocked ? (
            <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-2 text-[11px] text-[var(--ink-2)]">
              {PIX_BLOCKED_MSG}
            </div>
          ) : payload.ok ? (
            <div className="flex items-center gap-1.5">
              <input
                readOnly
                aria-label="Código Pix Copia e Cola"
                value={payload.brCode}
                onFocus={(e) => e.currentTarget.select()}
                className="mono h-8 min-w-0 flex-1 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-2.5 text-[10.5px] text-[var(--ink-2)]"
              />
              <button
                type="button"
                onClick={() => void copyText(payload.brCode, 'brcode', 'Pix Copia e Cola copiado')}
                className="pressable inline-flex h-8 shrink-0 items-center gap-1 rounded-full bg-[var(--ink)] px-3 text-[11px] font-semibold text-white"
              >
                {copied === 'brcode' ? <Check className="h-3 w-3 text-[var(--accent-ink)]" /> : <Copy className="h-3 w-3 text-[var(--accent-ink)]" />}
                {copied === 'brcode' ? 'Copiado' : 'Copiar Pix'}
              </button>
            </div>
          ) : (
            <div className="rounded-xl border border-[var(--red)]/30 bg-[var(--red-soft)] px-3 py-2 text-[11px] text-[var(--red)]">
              {payload.error} Ajuste o valor acima ou verifique a chave Pix em Ajustes.
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <button
            type="button"
            disabled={isPixBlocked || !payload.ok}
            onClick={downloadQrSvg}
            className="pressable inline-flex items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 text-[11px] font-medium text-[var(--ink-2)] hover:text-[var(--ink)] disabled:opacity-45"
          >
            <Download className="h-3 w-3" /> Baixar QR (.svg)
          </button>

          {onConfirmPaidPix ? (
            <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
              <input
                aria-label="Código E2E do comprovante Pix"
                value={e2eRef}
                onChange={(e) => setE2eRef(e.target.value)}
                placeholder="ID / E2E do comprovante Pix *"
                className="mono h-8 min-w-[190px] flex-1 rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-2.5 text-xs"
              />
              <button
                type="button"
                disabled={isPixBlocked || e2eRef.trim().length < 6}
                onClick={() => onConfirmPaidPix(presets?.find((p) => p.id === selectedPresetId), e2eRef.trim())}
                className="pressable inline-flex items-center gap-1.5 rounded-full bg-[var(--lime)] px-3.5 py-1.5 text-xs font-bold text-[var(--lime-ink)] disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Wallet className="h-3.5 w-3.5" /> Confirmar pagamento via Pix
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
};

interface PixQrModalProps {
  charge: PixChargeDescriptor | null;
  onClose: () => void;
}

export const PixQrModal: React.FC<PixQrModalProps> = ({ charge, onClose }) => (
  <Modal
    open={Boolean(charge)}
    onClose={onClose}
    size="md"
    title={
      <span className="inline-flex items-center gap-2">
        <QrCode className="h-4 w-4 text-[var(--green)]" />
        <span>{charge?.title ?? 'QR Code Pix'}</span>
      </span>
    }
    {...(charge?.subtitle ? { subtitle: charge.subtitle } : {})}
    footer={
      <div className="flex w-full items-center justify-end gap-2">
        <button
          type="button"
          onClick={onClose}
          className="pressable rounded-full border border-[var(--line)] px-4 py-2 text-xs font-medium text-[var(--ink-2)]"
        >
          Fechar
        </button>
      </div>
    }
  >
    {charge ? (
      <PixPaymentCard
        amountCents={charge.amountCents}
        txid={charge.txid}
        description={charge.description}
        {...(charge.serviceLabel ? { serviceLabel: charge.serviceLabel } : {})}
        {...(charge.clienteId !== undefined ? { clienteId: charge.clienteId } : {})}
        {...(charge.orderId !== undefined ? { orderId: charge.orderId } : {})}
        {...(charge.presets ? { presets: charge.presets } : {})}
        {...(charge.allowCustomAmount !== undefined ? { allowCustomAmount: charge.allowCustomAmount } : {})}
        {...(charge.requireApprovedOrder !== undefined ? { requireApprovedOrder: charge.requireApprovedOrder } : {})}
        {...(charge.onConfirmPaidPix
          ? {
              onConfirmPaidPix: (selectedPreset, proofRef) => {
                const res = charge.onConfirmPaidPix?.(selectedPreset, proofRef);
                if (res !== false) onClose();
                return res;
              },
            }
          : {})}
      />
    ) : null}
  </Modal>
);
