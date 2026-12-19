import { useCallback, useEffect, useRef, useState } from 'react';
import type { AutoBackupConfig, AutoBackupUnit } from '../domain/types.js';

export interface AutoBackupSnapshot {
  id: string;
  ts: number;
  sizeBytes: number;
  json: string;
}

const IDB_NAME = 'rondotanques_autobackups_v1';
const IDB_STORE = 'snapshots';
const MAX_SNAPSHOTS = 15;
const memorySnapshots: AutoBackupSnapshot[] = [];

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
    if (memorySnapshots.length > MAX_SNAPSHOTS) memorySnapshots.length = MAX_SNAPSHOTS;
    return snap;
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      const getAllReq = store.getAll();
      getAllReq.onsuccess = () => {
        const existing = (getAllReq.result as AutoBackupSnapshot[]).slice().sort((a, b) => b.ts - a.ts);
        store.put(snap);
        for (const old of existing.slice(MAX_SNAPSHOTS - 1)) {
          store.delete(old.id);
        }
      };
      tx.oncomplete = () => {
        db.close();
        resolve(snap);
      };
      tx.onerror = () => {
        db.close();
        resolve(null);
      };
      tx.onabort = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

/**
 * Agendador automático de backups em segundo plano enquanto o sistema estiver aberto.
 * Roda no intervalo configurado (horas, dias ou meses), grava snapshot rotativo em IndexedDB
 * e atualiza `config.autoBackup.lastRunAt`.
 */
export function useAutoBackupScheduler(
  enabled: boolean,
  config: AutoBackupConfig | undefined,
  buildJson: () => string,
  onBackupCompleted: (ts: number) => void,
): { snapshots: AutoBackupSnapshot[]; runNow: () => Promise<void> } {
  const [snapshots, setSnapshots] = useState<AutoBackupSnapshot[]>([]);
  const buildJsonRef = useRef(buildJson);
  const onCompletedRef = useRef(onBackupCompleted);
  const inFlightRef = useRef(false);
  buildJsonRef.current = buildJson;
  onCompletedRef.current = onBackupCompleted;

  const refreshSnapshots = useCallback(async () => {
    const list = await listAutoBackupSnapshots();
    setSnapshots(list);
  }, []);

  const runNow = useCallback(async () => {
    if (inFlightRef.current) return;
    const json = buildJsonRef.current();
    if (!json) return;
    inFlightRef.current = true;
    try {
      const ts = Date.now();
      const saved = await saveAutoBackupSnapshot(json, ts);
      if (saved) {
        onCompletedRef.current(ts);
        await refreshSnapshots();
      }
    } finally {
      inFlightRef.current = false;
    }
  }, [refreshSnapshots]);

  useEffect(() => {
    if (!enabled) {
      setSnapshots([]);
      return;
    }
    void refreshSnapshots();
  }, [enabled, refreshSnapshots]);

  const configEnabled = Boolean(config?.enabled);
  const configUnit = config?.unit;
  const configEvery = config?.every;
  const configLastRunAt = config?.lastRunAt ?? null;

  useEffect(() => {
    if (!enabled || !configEnabled || !configUnit || !configEvery) return;
    const cfg: AutoBackupConfig = {
      enabled: configEnabled,
      unit: configUnit,
      every: configEvery,
      lastRunAt: configLastRunAt,
    };
    const check = () => {
      if (isAutoBackupDue(cfg, Date.now())) {
        void runNow();
      }
    };
    check();
    const timer = window.setInterval(check, 60_000);
    return () => window.clearInterval(timer);
  }, [enabled, configEnabled, configUnit, configEvery, configLastRunAt, runNow]);

  return { snapshots, runNow };
}
