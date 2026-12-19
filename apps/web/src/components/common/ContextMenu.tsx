import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

export interface ContextMenuItem {
  id: string;
  label: string;
  hint?: string;
  danger?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}

interface OpenState {
  x: number;
  y: number;
  items: readonly ContextMenuItem[];
  title?: string;
}

interface ContextMenuApi {
  /** Handler para onContextMenu: abre o menu no ponteiro e bloqueia o menu nativo. */
  open: (event: React.MouseEvent, items: readonly ContextMenuItem[], title?: string) => void;
  close: () => void;
}

const ContextMenuContext = createContext<ContextMenuApi | null>(null);

const VIEWPORT_MARGIN = 8;

export const ContextMenuProvider: React.FC<{ children: React.ReactNode; disabled?: boolean }> = ({
  children,
  disabled = false,
}) => {
  const [state, setState] = useState<OpenState | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const [activeIdx, setActiveIdx] = useState(0);
  const activeIdxRef = useRef(0);
  activeIdxRef.current = activeIdx;
  const menuRef = useRef<HTMLDivElement>(null);

  const close = useCallback(() => {
    setState(null);
    setPos(null);
  }, []);

  useEffect(() => {
    if (disabled) close();
  }, [disabled, close]);

  const open = useCallback(
    (event: React.MouseEvent, items: readonly ContextMenuItem[], title?: string) => {
      if (disabled || document.querySelector('[data-idle-lock]') !== null) return;
      event.preventDefault();
      event.stopPropagation();
      setActiveIdx(0);
      setPos(null);
      setState({ x: event.clientX, y: event.clientY, items, ...(title ? { title } : {}) });
    },
    [disabled],
  );

  // Mede o menu e mantém dentro da janela (clamp nas bordas).
  useLayoutEffect(() => {
    if (!state || !menuRef.current) return;
    const rect = menuRef.current.getBoundingClientRect();
    const left = Math.max(VIEWPORT_MARGIN, Math.min(state.x, window.innerWidth - rect.width - VIEWPORT_MARGIN));
    const top = Math.max(VIEWPORT_MARGIN, Math.min(state.y, window.innerHeight - rect.height - VIEWPORT_MARGIN));
    setPos({ left, top });
  }, [state]);

  useEffect(() => {
    if (!state || disabled) return;
    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[data-idle-lock]') !== null) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
        return;
      }
      const enabled = state.items.map((it, i) => (it.disabled ? -1 : i)).filter((i) => i >= 0);
      if (enabled.length === 0) return;
      const cur = enabled.indexOf(activeIdxRef.current);
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIdx(enabled[(cur + 1) % enabled.length] ?? 0);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIdx(enabled[(cur - 1 + enabled.length) % enabled.length] ?? 0);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const item = state.items[activeIdxRef.current];
        if (item && !item.disabled) {
          close();
          item.onSelect();
        }
      }
    };
    const onScroll = () => close();
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onScroll);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onScroll);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [state, disabled, close]);

  const api = useMemo<ContextMenuApi>(() => ({ open, close }), [open, close]);

  return (
    <ContextMenuContext.Provider value={api}>
      {children}
      {state ? (
        <div
          ref={menuRef}
          role="menu"
          aria-label={state.title ?? 'Menu de contexto'}
          data-testid="context-menu"
          style={{ left: pos?.left ?? state.x, top: pos?.top ?? state.y, visibility: pos ? 'visible' : 'hidden' }}
          className="ui-glass-popover expo-glass context-menu-pop fixed z-[95] min-w-[210px] rounded-2xl p-1.5 text-[var(--ink)]"
          onContextMenu={(e) => e.preventDefault()}
        >
          {state.title ? (
            <div className="px-2.5 pt-1 pb-1.5 text-[10.5px] font-semibold tracking-wider text-[var(--ink-3)] uppercase">
              {state.title}
            </div>
          ) : null}
          {state.items.map((item, idx) => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onMouseEnter={() => setActiveIdx(idx)}
              onClick={() => {
                close();
                item.onSelect();
              }}
              className={`flex w-full items-center justify-between gap-6 rounded-xl px-2.5 py-1.5 text-left text-xs font-medium disabled:opacity-40 ${
                item.danger ? 'text-[var(--red-ink)]' : 'text-[var(--ink)]'
              } ${idx === activeIdx ? (item.danger ? 'bg-[var(--red-soft)]' : 'bg-[var(--ink)]/7') : ''}`}
            >
              <span>{item.label}</span>
              {item.hint ? <span className="text-[10px] text-[var(--ink-3)]">{item.hint}</span> : null}
            </button>
          ))}
        </div>
      ) : null}
    </ContextMenuContext.Provider>
  );
};

export function useContextMenu(): ContextMenuApi {
  const ctx = useContext(ContextMenuContext);
  if (!ctx) {
    return { open: (e) => e.preventDefault(), close: () => undefined };
  }
  return ctx;
}
