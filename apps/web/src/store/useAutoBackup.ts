import { useCallback, useEffect, useRef, useState } from 'react';
import type { AutoBackupConfig, AutoBackupUnit } from '../domain/types.js';

export interface AutoBackupSnapshot {
  id: string;
  ts: number;
  sizeBytes: number;
  json: string;
}

export type AutoBackupStatus = 'idle' | 'cloud' | 'offline_local' | 'error';

export const DEFAULT_AUTO_BACKUP_CONFIG: Readonly<AutoBackupConfig> = {
  enabled: true,
  every: 24,
  unit: 'hours',
  lastRunAt: null,
};

const IDB_NAME = 'rondotanques_autobackups_v1';
const IDB_STORE = 'snapshots';
const LOCAL_BACKUP_TS_KEY = 'rondotanques_auto_backup_local_ts_v1';
const MAX_SNAPSHOTS = 15;
const memorySnapshots: AutoBackupSnapshot[] = [];

function readLocalBackupTs(): number | null {
  try {
    const raw = localStorage.getItem(LOCAL_BACKUP_TS_KEY);
    const parsed = raw ? Number(raw) : NaN;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

function writeLocalBackupTs(ts: number): void {
  try {
    localStorage.setItem(LOCAL_BACKUP_TS_KEY, String(Math.floor(ts)));
  } catch {
    // Sem acesso a localStorage
  }
}

function isBrowserOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine;
}

export function computeAutoBackupIntervalMs(unit: AutoBackupUnit, every: number): number {
  const n = Math.max(1, Math.round(every || 1));
  if (unit === 'hours') return n * 3_600_000;
  if (unit === 'days') return n * 86_400_000;
  return n * 30 * 86_400_000;
}

export function isAutoBackupDue(config: AutoBackupConfig | undefined, now = Date.now()): boolean {
  if (!config?.enabled) return false;
  const intervalMs = computeAutoBackupIntervalMs(config.unit, config.every);
  if (!config.lastRunAt) return true;
  if (config.lastRunAt > now) return true; // relógio local atrasado / skew entre dispositivos
  return now - config.lastRunAt >= intervalMs;
}

function openBackupIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function listAutoBackupSnapshots(): Promise<AutoBackupSnapshot[]> {
  const db = await openBackupIdb();
  if (!db) return [...memorySnapshots].sort((a, b) => b.ts - a.ts);
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).getAll();
      req.onsuccess = () => {
        const items = (req.result as AutoBackupSnapshot[]).slice().sort((a, b) => b.ts - a.ts);
        db.close();
        resolve(items);
      };
      req.onerror = () => {
        db.close();
        resolve([]);
      };
    } catch {
      db.close();
      resolve([]);
    }
  });
}

export async function saveAutoBackupSnapshot(
  json: string,
  ts = Date.now(),
  keepCount = MAX_SNAPSHOTS,
): Promise<AutoBackupSnapshot | null> {
  const snap: AutoBackupSnapshot = {
    id: `bk-${ts}-${Math.random().toString(36).slice(2, 6)}`,
    ts,
    sizeBytes: new Blob([json]).size,
    json,
  };
  const db = await openBackupIdb();
  if (!db) {
    memorySnapshots.unshift(snap);
    if (memorySnapshots.length > keepCount) memorySnapshots.length = keepCount;
    return snap;
  }
  const writeOnce = (maxKeep: number): Promise<'ok' | 'quota' | 'fail'> =>
    new Promise((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        const store = tx.objectStore(IDB_STORE);
        const getAllReq = store.getAll();
        getAllReq.onsuccess = () => {
          const existing = (getAllReq.result as AutoBackupSnapshot[]).slice().sort((a, b) => b.ts - a.ts);
          store.put(snap);
          for (const old of existing.slice(Math.max(0, maxKeep - 1))) {
            store.delete(old.id);
          }
        };
        tx.oncomplete = () => resolve('ok');
        tx.onerror = () => {
          const isQuota = tx.error?.name === 'QuotaExceededError';
          resolve(isQuota ? 'quota' : 'fail');
        };
        tx.onabort = () => {
          const isQuota = tx.error?.name === 'QuotaExceededError';
          resolve(isQuota ? 'quota' : 'fail');
        };
      } catch {
        resolve('fail');
      }
    });

  let outcome = await writeOnce(keepCount);
  if (outcome === 'quota' && keepCount > 3) {
    outcome = await writeOnce(Math.max(1, Math.floor(keepCount / 3)));
  }
  db.close();
  return outcome === 'ok' ? snap : null;
}

/**
 * Agendador automático diário de backups em segundo plano (Nuvem + cópia local em IndexedDB).
 * Funciona offline em Windows, iOS Safari e Android Chrome e reenvia à nuvem ao reconectar.
 */
export function useAutoBackupScheduler(
  enabled: boolean,
  config: AutoBackupConfig | undefined,
  buildJson: () => string,
  onBackupCompleted: (ts: number) => void,
  onCloudBackup?: () => Promise<boolean>,
): {
  snapshots: AutoBackupSnapshot[];
  runNow: () => Promise<void>;
  lastStatus: AutoBackupStatus;
  lastError: string | null;
} {
  const [snapshots, setSnapshots] = useState<AutoBackupSnapshot[]>([]);
  const [lastStatus, setLastStatus] = useState<AutoBackupStatus>(config?.lastBackupStatus ?? 'idle');
  const [lastError, setLastError] = useState<string | null>(null);
  const buildJsonRef = useRef(buildJson);
  const onCompletedRef = useRef(onBackupCompleted);
  const onCloudBackupRef = useRef(onCloudBackup);
  const inFlightRef = useRef(false);
  const pendingCloudRetryRef = useRef(false);
  const mountedRef = useRef(true);
  buildJsonRef.current = buildJson;
  onCompletedRef.current = onBackupCompleted;
  onCloudBackupRef.current = onCloudBackup;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refreshSnapshots = useCallback(async () => {
    const list = await listAutoBackupSnapshots();
    if (mountedRef.current) {
      setSnapshots(list);
    }
  }, []);

  const attemptCloudBackup = useCallback(async (cloudCb: () => Promise<boolean>) => {
    if (!isBrowserOnline()) {
      pendingCloudRetryRef.current = true;
      if (mountedRef.current) {
        setLastStatus('offline_local');
        setLastError('Sem conexão — cópia local protegida neste dispositivo.');
      }
      return;
    }
    try {
      const ok = await cloudCb();
      if (!mountedRef.current) return;
      if (ok) {
        pendingCloudRetryRef.current = false;
        setLastStatus('cloud');
        setLastError(null);
      } else {
        pendingCloudRetryRef.current = true;
        setLastStatus('offline_local');
        setLastError('Envio à nuvem não concluído — cópia local protegida neste dispositivo.');
      }
    } catch (err) {
      pendingCloudRetryRef.current = true;
      if (!mountedRef.current) return;
      setLastStatus('offline_local');
      setLastError(
        err instanceof Error && err.message
          ? err.message
          : 'Falha no envio à nuvem — cópia local protegida neste dispositivo.',
      );
    }
  }, []);

  const runNow = useCallback(async () => {
    if (inFlightRef.current) return;
    const json = buildJsonRef.current();
    if (!json) return;
    inFlightRef.current = true;
    try {
      const ts = Date.now();
      const saved = await saveAutoBackupSnapshot(json, ts);
      if (!saved) {
        pendingCloudRetryRef.current = false;
        if (mountedRef.current) {
          setLastStatus('error');
          setLastError('Falha ao gravar snapshot local neste dispositivo.');
        }
        return;
      }
      writeLocalBackupTs(ts);
      if (mountedRef.current) {
        onCompletedRef.current(ts);
      }
      await refreshSnapshots();
      const cloudCb = onCloudBackupRef.current;
      if (!cloudCb) {
        pendingCloudRetryRef.current = false;
        if (mountedRef.current) {
          setLastStatus('offline_local');
          setLastError(null);
        }
        return;
      }
      await attemptCloudBackup(cloudCb);
    } finally {
      inFlightRef.current = false;
    }
  }, [attemptCloudBackup, refreshSnapshots]);

  useEffect(() => {
    if (!enabled) {
      setSnapshots([]);
      return;
    }
    void refreshSnapshots();
  }, [enabled, refreshSnapshots]);

  const effectiveConfig: AutoBackupConfig = config ?? DEFAULT_AUTO_BACKUP_CONFIG;
  const configEnabled = effectiveConfig.enabled;
  const configUnit = effectiveConfig.unit;
  const configEvery = effectiveConfig.every;
  const configLastRunAt = effectiveConfig.lastRunAt ?? null;

  useEffect(() => {
    if (!enabled || !configEnabled || !configEvery) return;
    const check = () => {
      const cfg: AutoBackupConfig = {
        enabled: configEnabled,
        unit: configUnit,
        every: configEvery,
        lastRunAt: readLocalBackupTs() ?? configLastRunAt,
      };
      if (isAutoBackupDue(cfg, Date.now())) {
        void runNow();
      }
    };
    const handleOnline = () => {
      if (pendingCloudRetryRef.current && onCloudBackupRef.current && !inFlightRef.current) {
        inFlightRef.current = true;
        void attemptCloudBackup(onCloudBackupRef.current).finally(() => {
          inFlightRef.current = false;
        });
        return;
      }
      check();
    };
    check();
    const timer = window.setInterval(check, 60_000);
    window.addEventListener('online', handleOnline);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', handleOnline);
    };
  }, [enabled, configEnabled, configUnit, configEvery, configLastRunAt, runNow, attemptCloudBackup]);

  return { snapshots, runNow, lastStatus, lastError };
}
