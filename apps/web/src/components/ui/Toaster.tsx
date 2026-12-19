import React from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import type { ToastMessage } from '../../store/erpStore.js';

export const Toaster: React.FC<{
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}> = ({ toasts, onDismiss }) => {
  if (toasts.length === 0) return null;

  return (
    <div
      data-testid="toast-stack"
      aria-live="polite"
      className="pointer-events-none fixed top-4 left-1/2 z-[90] flex w-[min(92vw,420px)] -translate-x-1/2 flex-col gap-2"
    >
      {toasts.map((t) => {
        const Icon = t.tone === 'error' ? AlertCircle : t.tone === 'info' ? Info : CheckCircle2;
        const accent =
          t.tone === 'error'
            ? 'text-[var(--red)]'
            : t.tone === 'info'
              ? 'text-[var(--blue)]'
              : 'text-[var(--lime)]';

        return (
          <div
            key={t.id}
            className="ui-toast liquid-glass-dark pointer-events-auto flex max-w-[380px] min-w-[270px] items-center gap-2.5 rounded-2xl px-4 py-3 text-[13px] font-medium text-white"
          >
            <Icon className={`h-4 w-4 shrink-0 ${accent}`} />
            <span className="flex-1">{t.text}</span>
            <button
              type="button"
              onClick={() => onDismiss(t.id)}
              aria-label="Dispensar"
              className="rounded-full p-1 text-white/60 hover:bg-white/10 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
};
