import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Check, Copy, Mic, MicOff, X } from 'lucide-react';
import {
  createInitialCalcState,
  formatCalcDisplay,
  parseVoiceMathExpression,
  pressCalcBackspace,
  pressCalcClear,
  pressCalcDecimal,
  pressCalcDigit,
  pressCalcEquals,
  pressCalcOperator,
  pressCalcPercent,
  pressCalcToggleSign,
  type QuickCalcOperator,
  type QuickCalcState,
} from '../../domain/quickCalc.js';

interface TactileCalculatorModalProps {
  open: boolean;
  onClose: () => void;
  placement?: 'top-right' | 'center';
  onApplyValue?: (formatted: string, numeric: number) => void;
  applyLabel?: string;
}

interface SpeechRecognitionResultLike {
  readonly 0?: { readonly transcript?: string };
}

interface SpeechRecognitionEventLike {
  readonly results?: { readonly 0?: SpeechRecognitionResultLike };
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechCtor = new () => SpeechRecognitionLike;

function getSpeechCtor(): SpeechCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechCtor;
    webkitSpeechRecognition?: SpeechCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export const TactileCalculatorModal: React.FC<TactileCalculatorModalProps> = ({
  open,
  onClose,
  placement = 'center',
  onApplyValue,
  applyLabel = 'Usar valor',
}) => {
  const shouldReduceMotion = useReducedMotion();
  const [state, setState] = useState<QuickCalcState>(() => createInitialCalcState());
  const [pressedKey, setPressedKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceNote, setVoiceNote] = useState<string | null>(null);
  const pressTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const recogRef = useRef<SpeechRecognitionLike | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  const flashKey = useCallback((id: string) => {
    setPressedKey(id);
    if (pressTimerRef.current !== null) window.clearTimeout(pressTimerRef.current);
    pressTimerRef.current = window.setTimeout(() => setPressedKey(null), 120);
  }, []);

  const stopListening = useCallback(() => {
    try {
      recogRef.current?.stop();
    } catch {
      // ignore recognition already stopped
    }
    recogRef.current = null;
    setListening(false);
  }, []);

  useEffect(() => {
    return () => {
      if (pressTimerRef.current !== null) window.clearTimeout(pressTimerRef.current);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      stopListening();
    };
  }, [stopListening]);

  useEffect(() => {
    if (!open) {
      stopListening();
      setVoiceNote(null);
      return;
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        e.stopPropagation();
        flashKey(e.key);
        setState((prev) => pressCalcDigit(prev, e.key));
        return;
      }
      if (e.key === '.' || e.key === ',') {
        e.preventDefault();
        e.stopPropagation();
        flashKey('dec');
        setState((prev) => pressCalcDecimal(prev));
        return;
      }
      if (e.key === '+' || e.key === '-' || e.key === '*' || e.key === '/') {
        e.preventDefault();
        e.stopPropagation();
        flashKey(e.key);
        setState((prev) => pressCalcOperator(prev, e.key as QuickCalcOperator));
        return;
      }
      if (e.key === '%') {
        e.preventDefault();
        e.stopPropagation();
        flashKey('%');
        setState((prev) => pressCalcPercent(prev));
        return;
      }
      if (e.key === 'Enter' || e.key === '=') {
        e.preventDefault();
        e.stopPropagation();
        flashKey('=');
        setState((prev) => pressCalcEquals(prev));
        return;
      }
      if (e.key === 'Backspace') {
        e.preventDefault();
        e.stopPropagation();
        setState((prev) => pressCalcBackspace(prev));
        return;
      }
      if (e.key === 'c' || e.key === 'C' || e.key === 'Delete') {
        e.preventDefault();
        e.stopPropagation();
        flashKey('C');
        setState(pressCalcClear());
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [flashKey, onClose, open, stopListening]);

  const handleCopy = () => {
    if (state.error) return;
    const text = formatCalcDisplay(state.display);
    if ('clipboard' in navigator) {
      void navigator.clipboard.writeText(text).catch(() => {});
    }
    setCopied(true);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopied(false), 1200);
  };

  const handleVoice = () => {
    if (listening) {
      stopListening();
      return;
    }
    const Ctor = getSpeechCtor();
    if (!Ctor) {
      setVoiceNote('Entrada por voz indisponível neste navegador.');
      return;
    }
    try {
      const recog = new Ctor();
      recog.lang = 'pt-BR';
      recog.interimResults = false;
      recog.maxAlternatives = 1;
      recog.onresult = (ev) => {
        const transcript = ev.results?.[0]?.[0]?.transcript ?? '';
        const parsed = parseVoiceMathExpression(transcript);
        if (parsed) {
          setState(parsed);
          setVoiceNote(null);
        } else {
          setVoiceNote(`Não entendi "${transcript}".`);
        }
      };
      recog.onerror = () => {
        setVoiceNote('Não foi possível ouvir. Tente novamente.');
        setListening(false);
      };
      recog.onend = () => {
        setListening(false);
        recogRef.current = null;
      };
      recogRef.current = recog;
      setVoiceNote('Ouvindo cálculo em PT-BR…');
      setListening(true);
      recog.start();
    } catch {
      setVoiceNote('Permissão de microfone indisponível.');
      setListening(false);
    }
  };

  const handleApply = () => {
    if (state.error || !onApplyValue) return;
    const num = Number(state.display);
    if (!Number.isFinite(num)) return;
    onApplyValue(formatCalcDisplay(state.display), num);
    onClose();
  };

  if (typeof document === 'undefined') return null;

  const isTopRight = placement === 'top-right';
  const displayLabel = state.error ?? formatCalcDisplay(state.display);

  return createPortal(
    <AnimatePresence>
      {open ? (
        <motion.div
          key="qcalc-backdrop"
          initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
          className={`fixed inset-0 z-[95] flex p-3 ${
            isTopRight
              ? 'items-center justify-center bg-black/25 md:items-start md:justify-end md:bg-black/10 md:pt-[62px] md:pr-5'
              : 'items-center justify-center bg-black/38'
          }`}
        >
          <motion.div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-label="Calculadora rápida"
            data-testid="tactile-calculator-modal"
            style={{ transformOrigin: isTopRight ? 'top right' : 'center' }}
            initial={
              shouldReduceMotion
                ? { opacity: 0 }
                : isTopRight
                  ? { opacity: 0, scale: 0.94, y: -6 }
                  : { opacity: 0, scale: 0.95, y: 8 }
            }
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={
              shouldReduceMotion
                ? { opacity: 0 }
                : { opacity: 0, scale: 0.95, y: isTopRight ? -4 : 6 }
            }
            transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}
            className="qcalc-chassis"
          >
            {/* Topo: botão de voz no canto esquerdo (ref. visual) + ações discretas à direita */}
            <div className="flex items-start justify-between pr-3.5 pt-3.5">
              <button
                type="button"
                data-testid="qcalc-mic-btn"
                data-listening={listening ? 'true' : 'false'}
                onClick={handleVoice}
                aria-label={listening ? 'Parar entrada por voz' : 'Falar cálculo'}
                title={listening ? 'Parar entrada por voz' : 'Falar cálculo (PT-BR)'}
                className="qcalc-mic-tab -mt-3.5 grid h-12 w-12 place-items-center rounded-br-[22px] rounded-tl-[30px]"
              >
                {listening ? <MicOff className="h-4.5 w-4.5" /> : <Mic className="h-4.5 w-4.5" />}
              </button>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  data-testid="qcalc-copy-btn"
                  onClick={handleCopy}
                  aria-label="Copiar resultado"
                  title="Copiar resultado"
                  className="pressable grid h-8 w-8 place-items-center rounded-full text-[var(--ink-2)] hover:bg-black/6 dark:hover:bg-white/10"
                >
                  {copied ? <Check className="h-3.5 w-3.5 text-[var(--accent-text)]" /> : <Copy className="h-3.5 w-3.5" />}
                </button>
                <button
                  type="button"
                  data-testid="qcalc-close-btn"
                  onClick={onClose}
                  aria-label="Fechar calculadora"
                  title="Fechar (Esc)"
                  className="pressable grid h-8 w-8 place-items-center rounded-full text-[var(--ink-2)] hover:bg-black/6 dark:hover:bg-white/10"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Visor duplo: expressão suave acima + resultado amplo em Poppins Light */}
            <div className="px-5 pt-4 pb-3 text-right">
              <div
                data-testid="qcalc-expression"
                className="num min-h-[20px] truncate text-[13.5px] font-normal opacity-55"
              >
                {voiceNote ?? (state.expression || '\u00A0')}
              </div>
              <motion.div
                key={state.evalCount}
                data-testid="qcalc-display"
                initial={shouldReduceMotion ? false : { opacity: 0.72, y: 3 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.14, ease: [0.23, 1, 0.32, 1] }}
                className={`num mt-1 truncate font-['Poppins',sans-serif] leading-tight tracking-[-0.02em] ${
                  state.error
                    ? 'text-[24px] font-medium text-[var(--red)]'
                    : displayLabel.length > 10
                      ? 'text-[30px] font-normal'
                      : 'text-[40px] font-normal'
                }`}
              >
                {displayLabel}
              </motion.div>

              {onApplyValue && !state.error ? (
                <button
                  type="button"
                  data-testid="qcalc-apply-btn"
                  onClick={handleApply}
                  className="pressable mt-2 inline-flex h-7 items-center gap-1 rounded-full bg-[var(--accent-soft)] px-3 text-[11px] font-semibold text-[var(--accent-text)] hover:brightness-95"
                >
                  {applyLabel}
                </button>
              ) : null}
            </div>

            {/* Teclado 4×5 neumórfico fiel à referência */}
            <div className="grid grid-cols-4 gap-2.5 px-4 pt-2 pb-5">
              <button
                type="button"
                data-pressed={pressedKey === 'C' ? 'true' : 'false'}
                onClick={() => {
                  flashKey('C');
                  setVoiceNote(null);
                  setState(pressCalcClear());
                }}
                aria-label="Limpar"
                className="qcalc-key qcalc-key--fn"
              >
                C
              </button>
              <button
                type="button"
                onClick={() => setState((p) => pressCalcToggleSign(p))}
                aria-label="Alternar sinal"
                className="qcalc-key qcalc-key--fn"
              >
                +/−
              </button>
              <button
                type="button"
                data-pressed={pressedKey === '%' ? 'true' : 'false'}
                onClick={() => {
                  flashKey('%');
                  setState((p) => pressCalcPercent(p));
                }}
                aria-label="Porcentagem"
                className="qcalc-key qcalc-key--fn"
              >
                %
              </button>
              <button
                type="button"
                data-pressed={pressedKey === '/' ? 'true' : 'false'}
                data-armed={state.operator === '/' && state.waitingForOperand ? 'true' : 'false'}
                onClick={() => {
                  flashKey('/');
                  setState((p) => pressCalcOperator(p, '/'));
                }}
                aria-label="Dividir"
                className="qcalc-key qcalc-key--op"
              >
                ÷
              </button>

              {(['7', '8', '9'] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  data-pressed={pressedKey === d ? 'true' : 'false'}
                  onClick={() => {
                    flashKey(d);
                    setState((p) => pressCalcDigit(p, d));
                  }}
                  className="qcalc-key num"
                >
                  {d}
                </button>
              ))}
              <button
                type="button"
                data-pressed={pressedKey === '*' ? 'true' : 'false'}
                data-armed={state.operator === '*' && state.waitingForOperand ? 'true' : 'false'}
                onClick={() => {
                  flashKey('*');
                  setState((p) => pressCalcOperator(p, '*'));
                }}
                aria-label="Multiplicar"
                className="qcalc-key qcalc-key--op"
              >
                ×
              </button>

              {(['4', '5', '6'] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  data-pressed={pressedKey === d ? 'true' : 'false'}
                  onClick={() => {
                    flashKey(d);
                    setState((p) => pressCalcDigit(p, d));
                  }}
                  className="qcalc-key num"
                >
                  {d}
                </button>
              ))}
              <button
                type="button"
                data-pressed={pressedKey === '-' ? 'true' : 'false'}
                data-armed={state.operator === '-' && state.waitingForOperand ? 'true' : 'false'}
                onClick={() => {
                  flashKey('-');
                  setState((p) => pressCalcOperator(p, '-'));
                }}
                aria-label="Subtrair"
                className="qcalc-key qcalc-key--op"
              >
                −
              </button>

              {(['1', '2', '3'] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  data-pressed={pressedKey === d ? 'true' : 'false'}
                  onClick={() => {
                    flashKey(d);
                    setState((p) => pressCalcDigit(p, d));
                  }}
                  className="qcalc-key num"
                >
                  {d}
                </button>
              ))}
              <button
                type="button"
                data-pressed={pressedKey === '+' ? 'true' : 'false'}
                data-armed={state.operator === '+' && state.waitingForOperand ? 'true' : 'false'}
                onClick={() => {
                  flashKey('+');
                  setState((p) => pressCalcOperator(p, '+'));
                }}
                aria-label="Somar"
                className="qcalc-key qcalc-key--op"
              >
                +
              </button>

              <button
                type="button"
                data-pressed={pressedKey === '0' ? 'true' : 'false'}
                onClick={() => {
                  flashKey('0');
                  setState((p) => pressCalcDigit(p, '0'));
                }}
                className="qcalc-key num col-span-2"
              >
                0
              </button>
              <button
                type="button"
                data-pressed={pressedKey === 'dec' ? 'true' : 'false'}
                onClick={() => {
                  flashKey('dec');
                  setState((p) => pressCalcDecimal(p));
                }}
                aria-label="Vírgula decimal"
                className="qcalc-key num"
              >
                ,
              </button>
              <button
                type="button"
                data-testid="qcalc-equals-btn"
                data-pressed={pressedKey === '=' ? 'true' : 'false'}
                onClick={() => {
                  flashKey('=');
                  setState((p) => pressCalcEquals(p));
                }}
                aria-label="Igual"
                className="qcalc-key qcalc-key--op"
              >
                =
              </button>
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
};
