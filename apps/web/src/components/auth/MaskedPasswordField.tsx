import React, { useState } from 'react';
import { Check, Delete, RotateCcw, Shield, ShieldX } from 'lucide-react';

export function computeSecurityRingProgress(
  length: number,
  verified: boolean,
  hasError: boolean,
  targetLength = 6,
): number {
  if (verified || hasError) return 1;
  if (length <= 0) return 0;
  return Math.min(1, length / Math.max(1, targetLength));
}

/**
 * Ordem de preenchimento simétrica do meio para os lados:
 * - 6 slots: [2, 3, 1, 4, 0, 5]
 * - 8 slots: [3, 4, 2, 5, 1, 6, 0, 7]
 */
export function getCenterOutSlotOrder(slotCount: number): number[] {
  const order: number[] = [];
  if (slotCount <= 0) return order;
  if (slotCount % 2 === 1) {
    const mid = Math.floor(slotCount / 2);
    order.push(mid);
    for (let offset = 1; mid - offset >= 0 || mid + offset < slotCount; offset++) {
      if (mid - offset >= 0) order.push(mid - offset);
      if (mid + offset < slotCount) order.push(mid + offset);
    }
    return order;
  }
  const rightMid = slotCount / 2;
  const leftMid = rightMid - 1;
  for (let offset = 0; leftMid - offset >= 0 || rightMid + offset < slotCount; offset++) {
    if (leftMid - offset >= 0) order.push(leftMid - offset);
    if (rightMid + offset < slotCount) order.push(rightMid + offset);
  }
  return order;
}

interface MaskedPasswordFieldProps {
  id: string;
  name: string;
  label: string;
  value: string;
  onChange: (next: string) => void;
  hasError?: boolean;
  verified?: boolean;
  required?: boolean;
  maxSlots?: 6 | 8;
  allowLengthToggle?: boolean;
  autoFocus?: boolean;
  inputRef?: React.RefObject<HTMLInputElement | null>;
}

function blockClipboard(e: React.SyntheticEvent): void {
  e.preventDefault();
}

/**
 * Campo de senha com preenchimento simétrico do meio para os lados (6 ou 8 slots).
 * Ref. SaveInta...AQORgvq: estritamente mascarado, sem botão de revelar,
 * com animações de reconhecimento (Laranja/Limão) e negação (vermelho + shake).
 */
export const MaskedPasswordField: React.FC<MaskedPasswordFieldProps> = ({
  id,
  name,
  label,
  value,
  onChange,
  hasError = false,
  verified = false,
  required = true,
  maxSlots = 6,
  allowLengthToggle = true,
  autoFocus = false,
  inputRef,
}) => {
  const [focused, setFocused] = useState(false);
  const [preferredSlots, setPreferredSlots] = useState<6 | 8>(maxSlots);

  // Expande automaticamente para 8 slots ao digitar 7–8 caracteres (ex.: chave de 7 dígitos)
  const effectiveSlots: 6 | 8 = value.length > 6 ? 8 : preferredSlots;
  const order = getCenterOutSlotOrder(effectiveSlots);
  const filledCount = Math.min(value.length, effectiveSlots);
  const overflowCount = Math.max(0, value.length - effectiveSlots);
  const activeVisualIndex = value.length < effectiveSlots ? (order[value.length] ?? -1) : -1;
  const slotStatus = verified ? 'verified' : hasError ? 'denied' : 'idle';
  const centerIndex = (effectiveSlots - 1) / 2;

  return (
    <div className="block">
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
        <label htmlFor={id} className="font-medium text-[var(--ink-2)]">
          {label}
        </label>
        <div className="flex items-center gap-2">
          {allowLengthToggle ? (
            <div
              role="group"
              aria-label="Quantidade de caracteres visíveis"
              className="inline-flex rounded-full border border-[var(--line)] bg-[var(--surface-recessed)] p-0.5 text-[9.5px] font-bold"
            >
              {([6, 8] as const).map((len) => {
                const active = effectiveSlots === len;
                return (
                  <button
                    key={len}
                    type="button"
                    data-testid={`slot-count-${String(len)}`}
                    aria-pressed={active}
                    onClick={() => setPreferredSlots(len)}
                    className={`rounded-full px-2 py-0.5 transition-colors ${
                      active
                        ? 'bg-[var(--ink)] text-[var(--accent-ink)]'
                        : 'text-[var(--ink-3)] hover:text-[var(--ink)]'
                    }`}
                  >
                    {len}
                  </button>
                );
              })}
            </div>
          ) : null}

          <span
            data-testid="masked-status-label"
            className={`inline-flex items-center gap-1 text-[10px] font-semibold tracking-[0.06em] uppercase ${
              verified
                ? 'text-[var(--accent-text)]'
                : hasError
                  ? 'text-[var(--red)]'
                  : 'text-[var(--ink-3)]'
            }`}
          >
            {verified ? (
              <>
                <Check className="h-3 w-3" strokeWidth={2.4} />
                Reconhecido
              </>
            ) : hasError ? (
              <>
                <ShieldX className="h-3 w-3" strokeWidth={2} />
                Negado
              </>
            ) : (
              <>
                <Shield className="h-3 w-3" strokeWidth={1.8} />
                Mascarado
              </>
            )}
          </span>
        </div>
      </div>

      <div
        className={`relative rounded-[16px] p-1 ${hasError ? 'auth-shake' : ''}`}
        data-testid="masked-password-field"
        data-focused={focused ? 'true' : 'false'}
        data-status={slotStatus}
        data-slots={effectiveSlots}
        data-fill-origin="center"
      >
        {/* Slots visuais rebaixados — preenchem simetricamente do meio para os lados */}
        <div
          aria-hidden="true"
          className={`grid gap-1 sm:gap-1.5 ${effectiveSlots === 8 ? 'grid-cols-8' : 'grid-cols-6'}`}
        >
          {Array.from({ length: effectiveSlots }).map((_, idx) => {
            const fillStep = order.indexOf(idx);
            const isFilled = fillStep >= 0 && fillStep < filledCount;
            const isActive = focused && !verified && idx === activeVisualIndex;
            const distFromCenter = Math.abs(idx - centerIndex);
            const rippleDelayMs = Math.round(distFromCenter * 42);

            return (
              <div
                key={idx}
                data-testid={isFilled ? 'masked-slot-filled' : 'masked-slot-empty'}
                data-slot-index={idx}
                data-fill-step={isFilled ? fillStep : -1}
                data-active={isActive ? 'true' : 'false'}
                data-error={hasError ? 'true' : 'false'}
                data-status={slotStatus}
                style={verified || hasError ? { transitionDelay: `${String(rippleDelayMs)}ms` } : undefined}
                className="auth-otp-slot flex h-11 items-center justify-center rounded-[12px] sm:h-12"
              >
                {isFilled ? (
                  <span
                    className={`auth-dot-pop h-2.5 w-2.5 rounded-full shadow-[0_1px_2px_rgba(0,0,0,0.28)] ${
                      verified
                        ? 'bg-[var(--accent)] shadow-[0_0_8px_var(--accent-glow)]'
                        : hasError
                          ? 'bg-[var(--red)]'
                          : 'bg-[var(--ink)]'
                    }`}
                  />
                ) : isActive ? (
                  <span className="auth-caret-blink h-5 w-[2px] rounded-full bg-[var(--accent)]" />
                ) : null}
              </div>
            );
          })}
        </div>

        {/* Input real de senha, 100% acessível e estritamente mascarado */}
        <input
          ref={inputRef}
          id={id}
          name={name}
          type="password"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onCopy={blockClipboard}
          onCut={blockClipboard}
          onDragStart={blockClipboard}
          autoComplete="new-password"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          data-lpignore="true"
          data-1p-ignore="true"
          autoFocus={autoFocus}
          required={required}
          aria-describedby={overflowCount > 0 ? `${id}-overflow` : undefined}
          placeholder="••••••••"
          className="auth-masked-input absolute inset-0 h-full w-full cursor-text rounded-[16px] bg-transparent text-transparent caret-transparent opacity-0 outline-none"
        />

        {overflowCount > 0 ? (
          <span
            id={`${id}-overflow`}
            data-testid="masked-slot-overflow"
            className="num pointer-events-none absolute -top-2 right-1 rounded-full border border-[var(--line-strong)] bg-[var(--ink)] px-1.5 py-0.5 text-[9.5px] leading-none font-bold text-[var(--accent-ink)] shadow-sm"
          >
            +{overflowCount}
          </span>
        ) : null}
      </div>
    </div>
  );
};

interface TactileNumericKeypadProps {
  onKeyPress: (key: string) => void;
  onBackspace: () => void;
  onClear: () => void;
  disabled?: boolean;
}

const KEYPAD_KEYS: ReadonlyArray<{ digit: string; letters?: string }> = [
  { digit: '1' },
  { digit: '2', letters: 'ABC' },
  { digit: '3', letters: 'DEF' },
  { digit: '4', letters: 'GHI' },
  { digit: '5', letters: 'JKL' },
  { digit: '6', letters: 'MNO' },
  { digit: '7', letters: 'PQRS' },
  { digit: '8', letters: 'TUV' },
  { digit: '9', letters: 'WXYZ' },
];

/**
 * Teclado numérico tátil 3×4 esculpido (ref. SaveInta...AQORgvq).
 * Permite entrada rápida por toque (incluindo '*' para chaves mestras) mantendo máscara total.
 */
export const TactileNumericKeypad: React.FC<TactileNumericKeypadProps> = ({
  onKeyPress,
  onBackspace,
  onClear,
  disabled = false,
}) => {
  return (
    <div
      data-testid="tactile-keypad"
      aria-label="Teclado numérico tátil"
      className="grid grid-cols-3 gap-2 pt-1"
    >
      {KEYPAD_KEYS.map((k) => (
        <button
          key={k.digit}
          type="button"
          disabled={disabled}
          aria-label={`Tecla ${k.digit}`}
          onClick={() => onKeyPress(k.digit)}
          className="auth-keypad-btn flex h-12 flex-col items-center justify-center rounded-[14px] disabled:opacity-45"
        >
          <span className="num text-[17px] leading-none font-semibold text-[var(--ink)]">{k.digit}</span>
          {k.letters ? (
            <span className="mt-0.5 text-[8.5px] font-semibold tracking-[0.12em] text-[var(--ink-3)]">
              {k.letters}
            </span>
          ) : null}
        </button>
      ))}

      <button
        type="button"
        disabled={disabled}
        aria-label="Tecla *"
        onClick={() => onKeyPress('*')}
        className="auth-keypad-btn flex h-12 flex-col items-center justify-center rounded-[14px] disabled:opacity-45"
      >
        <span className="num text-[20px] leading-none font-semibold text-[var(--ink)]">*</span>
        <span className="text-[8.5px] font-semibold tracking-[0.08em] text-[var(--ink-3)]">CHAVE</span>
      </button>

      <button
        type="button"
        disabled={disabled}
        aria-label="Tecla 0"
        onClick={() => onKeyPress('0')}
        className="auth-keypad-btn flex h-12 items-center justify-center rounded-[14px] disabled:opacity-45"
      >
        <span className="num text-[17px] leading-none font-semibold text-[var(--ink)]">0</span>
      </button>

      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          disabled={disabled}
          aria-label="Limpar senha"
          title="Limpar"
          onClick={onClear}
          className="auth-keypad-btn flex h-12 items-center justify-center rounded-[14px] text-[var(--ink-2)] disabled:opacity-45"
        >
          <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.8} />
        </button>
        <button
          type="button"
          disabled={disabled}
          aria-label="Apagar último caractere"
          title="Apagar"
          onClick={onBackspace}
          className="auth-keypad-btn flex h-12 items-center justify-center rounded-[14px] text-[var(--ink-2)] disabled:opacity-45"
        >
          <Delete className="h-4 w-4" strokeWidth={1.8} />
        </button>
      </div>
    </div>
  );
};
