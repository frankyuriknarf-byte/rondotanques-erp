import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, ExternalLink, Globe, Loader2, MapPin, ShieldAlert } from 'lucide-react';
import {
  digitsOnly,
  formatCep,
  isValidCnpj,
  isValidCpf,
  lookupCep,
  lookupCnpj,
  lookupCpfProfile,
  type CepLookupResult,
  type CnpjLookupResult,
} from '../../domain/brLookup.js';
import { useErp } from '../../store/erpStore.js';

interface CnpjLookupInputProps {
  value: string;
  onChange: (nextDoc: string) => void;
  onResolved: (data: CnpjLookupResult) => void;
  onNotify?: (text: string, tone?: 'ok' | 'error' | 'info') => void;
  label?: string;
}

export const DocumentLookupInput: React.FC<CnpjLookupInputProps> = ({
  value,
  onChange,
  onResolved,
  onNotify,
  label = 'CNPJ / CPF',
}) => {
  const { db } = useErp();
  const [loading, setLoading] = useState(false);
  const [cpfRegionLabel, setCpfRegionLabel] = useState('');
  const mountedRef = useRef(true);
  const lastBlurDigitsRef = useRef(digitsOnly(value));
  const digits = digitsOnly(value);
  const isCpfLen = digits.length === 11;
  const isCnpjLen = digits.length === 14;
  const docValid = isCpfLen ? isValidCpf(digits) : isCnpjLen ? isValidCnpj(digits) : null;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!isCpfLen) setCpfRegionLabel('');
  }, [isCpfLen]);

  const handleLookup = async () => {
    if (isCpfLen) {
      lastBlurDigitsRef.current = digits;
      setLoading(true);
      const res = await lookupCpfProfile(digits, db);
      if (!mountedRef.current) return;
      setLoading(false);
      if (!res.ok) {
        setCpfRegionLabel('');
        onNotify?.(res.error, 'error');
        return;
      }
      setCpfRegionLabel(res.regiaoFiscal);
      if (res.localMatch) {
        onResolved({
          nome: res.localMatch.nome,
          fantasia: res.localMatch.nome,
          situacao: 'Localizado na base local',
          cep: '',
          logradouro: '',
          numero: '',
          complemento: '',
          bairro: '',
          cidade: res.localMatch.cidade || `/${res.ufSugerida}`,
          endereco: res.localMatch.endereco,
          fone: res.localMatch.fone,
          email: res.localMatch.email,
        });
        onNotify?.(`CPF validado (${res.regiaoFiscal}) · preenchido da base local`, 'ok');
      } else if (res.externalMatch?.nome) {
        onResolved({
          nome: res.externalMatch.nome,
          fantasia: res.externalMatch.nome,
          situacao: 'Validado via API configurada',
          cep: '',
          logradouro: '',
          numero: '',
          complemento: '',
          bairro: '',
          cidade: res.externalMatch.cidade || `/${res.ufSugerida}`,
          endereco: '',
          fone: res.externalMatch.fone ?? '',
          email: res.externalMatch.email ?? '',
        });
        onNotify?.(`CPF consultado: ${res.externalMatch.nome}`, 'ok');
      } else {
        onNotify?.(`CPF válido · ${res.regiaoFiscal} (complete nome e contato manualmente)`, 'info');
      }
      return;
    }

    if (!isCnpjLen) {
      onNotify?.('Informe 11 dígitos (CPF) ou 14 dígitos (CNPJ) para consultar.', 'info');
      return;
    }
    lastBlurDigitsRef.current = digits;
    setLoading(true);
    const res = await lookupCnpj(digits);
    if (!mountedRef.current) return;
    setLoading(false);
    if (!res.ok) {
      onNotify?.(res.error, 'error');
      return;
    }
    onResolved(res.data);
    onNotify?.(`Dados carregados online: ${res.data.nome}`, 'ok');
  };

  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-2">
        <span className="font-medium text-[var(--ink-2)]">{label}</span>
        {docValid !== null ? (
          <span
            className={`inline-flex items-center gap-1 text-[10px] font-semibold ${
              docValid ? 'text-[var(--green)]' : 'text-[var(--red)]'
            }`}
          >
            {docValid ? <CheckCircle2 className="h-3 w-3" /> : <ShieldAlert className="h-3 w-3" />}
            {docValid ? (isCnpjLen ? 'CNPJ válido' : 'CPF válido') : 'Dígito verificador inválido'}
          </span>
        ) : null}
      </div>
      <div className="flex items-center gap-1.5">
        <input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={() => {
            if (((isCnpjLen && isValidCnpj(digits)) || (isCpfLen && isValidCpf(digits))) && digits !== lastBlurDigitsRef.current) {
              void handleLookup();
            }
          }}
          placeholder="00.000.000/0000-00 ou CPF"
          className="mono h-9 min-w-0 flex-1 rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs"
        />
        <button
          type="button"
          disabled={loading || (!isCnpjLen && !isCpfLen)}
          onClick={() => {
            void handleLookup();
          }}
          title="Validar CPF (UF + base local) ou consultar CNPJ online"
          className="pressable liquid-glass inline-flex h-9 shrink-0 items-center gap-1 rounded-xl px-2.5 text-[11px] font-semibold text-[var(--ink)] disabled:opacity-45"
        >
          {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Globe className="h-3.5 w-3.5" />}
          {isCpfLen ? 'Consultar CPF' : 'Consultar CNPJ'}
        </button>
      </div>
      {cpfRegionLabel ? (
        <div className="mt-1 text-[10.5px] font-medium text-[var(--green-ink)]">
          Origem fiscal identificada: {cpfRegionLabel}
        </div>
      ) : null}
    </div>
  );
};

interface CepLookupInputProps {
  value: string;
  onChange: (nextCep: string) => void;
  onResolved: (data: CepLookupResult) => void;
  onNotify?: (text: string, tone?: 'ok' | 'error' | 'info') => void;
  mapsUrl?: string | null;
}

export const CepLookupInput: React.FC<CepLookupInputProps> = ({
  value,
  onChange,
  onResolved,
  onNotify,
  mapsUrl,
}) => {
  const [loading, setLoading] = useState(false);
  const mountedRef = useRef(true);
  const lastBlurCepRef = useRef(digitsOnly(value));
  const digits = digitsOnly(value);
  const safeMapsUrl = mapsUrl && mapsUrl.startsWith('https://') ? mapsUrl : null;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const handleLookup = async () => {
    if (digits.length !== 8) {
      onNotify?.('Informe um CEP com 8 dígitos para buscar o endereço.', 'info');
      return;
    }
    lastBlurCepRef.current = digits;
    setLoading(true);
    const res = await lookupCep(digits);
    if (!mountedRef.current) return;
    setLoading(false);
    if (!res.ok) {
      onNotify?.(res.error, 'error');
      return;
    }
    onResolved(res.data);
    onNotify?.(`Endereço localizado em ${res.data.cidade}`, 'ok');
  };

  return (
    <div>
      <span className="mb-1 block font-medium text-[var(--ink-2)]">CEP (busca automática)</span>
      <div className="flex items-center gap-1.5">
        <input
          value={value}
          inputMode="numeric"
          maxLength={9}
          onChange={(e) => onChange(formatCep(e.target.value))}
          onBlur={() => {
            const formatted = formatCep(value);
            if (formatted !== value) {
              onChange(formatted);
            }
            if (digits.length === 8 && digits !== lastBlurCepRef.current) {
              void handleLookup();
            }
          }}
          placeholder="76987-320"
          className="mono h-9 min-w-0 flex-1 rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs"
        />
        <button
          type="button"
          disabled={loading || digits.length !== 8}
          onClick={() => {
            void handleLookup();
          }}
          className="pressable liquid-glass inline-flex h-9 shrink-0 items-center gap-1 rounded-xl px-2.5 text-[11px] font-semibold text-[var(--ink)] disabled:opacity-45"
        >
          {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <MapPin className="h-3.5 w-3.5" />}
          Buscar CEP
        </button>
      </div>
      {safeMapsUrl ? (
        <a
          href={safeMapsUrl}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="cep-maps-link"
          className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--accent-text)] hover:underline"
        >
          <ExternalLink className="h-3 w-3" />
          Abrir no Google Maps
        </a>
      ) : null}
    </div>
  );
};
