import React, { useEffect } from 'react';
import { X } from 'lucide-react';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  subtitle?: string;
  size?: 'sm' | 'md' | 'wide';
  children: React.ReactNode;
  footer?: React.ReactNode;
}

/** Enquanto a sessão está bloqueada por inatividade, Esc não pode fechar modais (preserva rascunhos). */
function isIdleLocked(): boolean {
  return typeof document !== 'undefined' && document.querySelector('[data-idle-lock]') !== null;
}

export const Modal: React.FC<ModalProps> = ({
  open,
  onClose,
  title,
  subtitle,
  size = 'md',
  children,
  footer,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isIdleLocked()) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const widthClass =
    size === 'sm'
      ? 'max-w-[440px]'
      : size === 'wide'
        ? 'max-w-[1120px] h-[min(90dvh,780px)]'
        : 'max-w-[680px]';

  return (
    <div
      className="ui-overlay fixed inset-0 z-50 flex items-end justify-center bg-black/30 p-2 backdrop-blur-[4px] sm:items-center sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className={`ui-modal flex w-full ${widthClass} max-h-[92dvh] flex-col overflow-hidden rounded-[22px] border border-[var(--line)] bg-[var(--surface)] shadow-[0_32px_80px_-24px_rgba(17,18,20,0.28)] sm:rounded-[24px]`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-[var(--line)] px-4 py-3.5 sm:px-6 sm:py-4">
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-[16px] font-semibold tracking-[-0.015em] text-[var(--ink)] sm:text-[17px]">{title}</h2>
            {subtitle ? <p className="mt-0.5 text-xs text-[var(--ink-3)]">{subtitle}</p> : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="pressable liquid-glass grid h-9 w-9 place-items-center rounded-full text-[var(--ink-2)] hover:text-[var(--ink)] sm:h-8 sm:w-8"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="ios-scroll flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 sm:py-5">{children}</div>
        {footer ? (
          <div className="mobile-bottom-dock flex flex-wrap items-center gap-2 border-t border-[var(--line)] bg-[var(--surface-muted)] px-4 py-3 sm:px-6 sm:py-3.5">
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
};

interface DrawerProps {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  subtitle?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

export const Drawer: React.FC<DrawerProps> = ({ open, onClose, title, subtitle, children, footer }) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isIdleLocked()) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="ui-overlay fixed inset-0 z-50 flex justify-end bg-black/25 p-2 backdrop-blur-[3px] sm:p-3"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <aside
        className="ui-drawer flex h-full max-h-[calc(100dvh-1rem)] w-full max-w-[680px] flex-col overflow-hidden rounded-[22px] border border-[var(--line)] bg-[var(--surface)] shadow-[0_32px_80px_-24px_rgba(17,18,20,0.32)] sm:max-h-[calc(100dvh-1.5rem)] sm:rounded-[24px]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-[var(--line)] px-4 py-3.5 sm:px-6 sm:py-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-[16px] font-semibold tracking-[-0.015em] text-[var(--ink)] sm:text-[17px]">
              {title}
            </div>
            {subtitle ? <p className="mt-0.5 text-xs text-[var(--ink-3)]">{subtitle}</p> : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar painel"
            className="pressable liquid-glass grid h-9 w-9 shrink-0 place-items-center rounded-full text-[var(--ink-2)] hover:text-[var(--ink)] sm:h-8 sm:w-8"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="ios-scroll flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 sm:py-5">{children}</div>
        {footer ? (
          <div className="mobile-bottom-dock flex flex-wrap items-center gap-2 border-t border-[var(--line)] bg-[var(--surface-muted)] px-4 py-3 sm:px-6 sm:py-3.5">
            {footer}
          </div>
        ) : null}
      </aside>
    </div>
  );
};
