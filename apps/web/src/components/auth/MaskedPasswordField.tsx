import React, { useState } from 'react';
import { Delete, Shield, RotateCcw } from 'lucide-react';

export function computeSecurityRingProgress(
  length: number,
  verified: boolean,
  hasError: boolean,
): number {
  if (verified || hasError) return 1;
  if (length <= 0) return 0;
  return Math.min(1, length / 6);
}

interface MaskedPasswordFieldProps {
  id: string;
  name: string;
  label: string;
  value: string;
  onChange: (next: string) => void;
  hasError?: boolean;
  required?: boolean;
  maxSlots?: number;
  autoFocus?: boolean;
  inputRef?: React.RefObject<HTMLInputElement | null>;
}

function blockClipboard(e: React.SyntheticEvent): void {
  e.preventDefault();
}

/**
 * Campo de senha com slots táteis rebaixados (ref. SaveInta...AQORgvq).
 * Estritamente mascarado: exibe somente pontos sólidos (•), sem botão de revelar,
 * com bloqueio de cópia/recorte/arraste e -webkit-text-security: disc.
 */
export const MaskedPasswordField: React.FC<MaskedPasswordFieldProps> = ({
  id,
  name,
  label,
  value,
  onChange,
  hasError = false,
  required = true,
  maxSlots = 6,
  autoFocus = false,
  inputRef,
}) => {
  const [focused, setFocused] = useState(false);
  const filledCount = Math.min(value.length, maxSlots);
  const overflowCount = Math.max(0, value.length - maxSlots);
  const activeIndex = value.length < maxSlots ? value.length : -1;

  return (
    <div className="block">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <label htmlFor={id} className="font-medium text-[var(--ink-2)]">
          {label}
        </label>
        <span className="inline-flex items-center gap-1 text-[10px] font-semibold tracking-[0.06em] text-[var(--ink-3)] uppercase">
          <Shield className="h-3 w-3" strokeWidth={1.8} />
          Mascarado
        </span>
      </div>

      <div
        className={`relative rounded-[16px] p-1 ${hasError ? 'auth-shake' : ''}`}
        data-testid="masked-password-field"
        data-focused={focused ? 'true' : 'false'}
      >
        {/* Slots visuais rebaixados — nunca exibem caracteres em texto claro */}
        <div
          aria-hidden="true"
          className="grid grid-cols-6 gap-1.5 sm:gap-2"
        >
          {Array.from({ length: maxSlots }).map((_, idx) => {
            const isFilled = idx < filledCount;
            const isActive = focused && idx === activeIndex;
            return (
              <div
                key={idx}
                data-testid={isFilled ? 'masked-slot-filled' : 'masked-slot-empty'}
                data-active={isActive ? 'true' : 'false'}
                data-error={hasError ? 'true' : 'false'}
                className="auth-otp-slot flex h-12 items-center justify-center rounded-[13px] sm:h-13"
              >
                {isFilled ? (
                  <span className="h-2.5 w-2.5 rounded-full bg-[var(--ink)] shadow-[0_1px_2px_rgba(0,0,0,0.28)]" />
                ) : isActive ? (
                  <span className="auth-caret-blink h-5 w-[2px] rounded-full bg-[var(--ink)]" />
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
