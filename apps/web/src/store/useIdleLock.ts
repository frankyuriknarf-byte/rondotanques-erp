import { useEffect, useRef } from 'react';

const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
const MOUSEMOVE_THROTTLE_MS = 5_000;
const WALL_CLOCK_CHECK_MS = 15_000;

export const IDLE_LOCK_STORAGE_KEY = 'rondotanques_idle_locked_v1';

export function readPersistedIdleLock(): boolean {
  try {
    return localStorage.getItem(IDLE_LOCK_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function persistIdleLock(locked: boolean): void {
  try {
    if (locked) localStorage.setItem(IDLE_LOCK_STORAGE_KEY, '1');
    else localStorage.removeItem(IDLE_LOCK_STORAGE_KEY);
  } catch {
    // storage indisponivel
  }
}

/**
 * Dispara `onIdle` quando nao ha interacao (ponteiro, teclado, rolagem, toque)
 * por `timeoutMs`, incluindo recuperacao apos suspensao do SO/aba (wall-clock).
 */
export function useIdleLock(timeoutMs: number, enabled: boolean, onIdle: () => void): void {
  const onIdleRef = useRef(onIdle);
  onIdleRef.current = onIdle;

  useEffect(() => {
    if (!enabled) return;
    let timer: number | null = null;
    let lastMove = 0;
    let lastActivityAt = Date.now();
    let fired = false;

    const triggerIdle = () => {
      if (fired) return;
      fired = true;
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
      onIdleRef.current();
    };

    const arm = () => {
      lastActivityAt = Date.now();
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(triggerIdle, timeoutMs);
    };

    const checkWallClock = () => {
      if (Date.now() - lastActivityAt >= timeoutMs) {
        triggerIdle();
      }
    };

    const onActivity = () => arm();
    const onMouseMove = () => {
      const now = Date.now();
      if (now - lastMove < MOUSEMOVE_THROTTLE_MS) return;
      lastMove = now;
      arm();
    };

    ACTIVITY_EVENTS.forEach((ev) => window.addEventListener(ev, onActivity, { passive: true, capture: true }));
    window.addEventListener('mousemove', onMouseMove, { passive: true, capture: true });
    document.addEventListener('visibilitychange', checkWallClock);
    window.addEventListener('focus', checkWallClock);
    const wallInterval = window.setInterval(checkWallClock, WALL_CLOCK_CHECK_MS);
    arm();

    return () => {
      if (timer !== null) window.clearTimeout(timer);
      window.clearInterval(wallInterval);
      ACTIVITY_EVENTS.forEach((ev) => window.removeEventListener(ev, onActivity, { capture: true }));
      window.removeEventListener('mousemove', onMouseMove, { capture: true });
      document.removeEventListener('visibilitychange', checkWallClock);
      window.removeEventListener('focus', checkWallClock);
    };
  }, [timeoutMs, enabled]);
}
