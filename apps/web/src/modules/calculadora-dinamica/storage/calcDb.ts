import type { MeasurementDraft } from '../domain/types.js';

const DB_NAME = 'rta_calculadora_dinamica_db';
const DB_VERSION = 1;

const memoryDrafts = new Map<string, MeasurementDraft>();

function openCalcDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('materialTemplates')) {
        const s = db.createObjectStore('materialTemplates', { keyPath: 'id' });
        s.createIndex('category', 'category', { unique: false });
        s.createIndex('supplyMode', 'supplyMode', { unique: false });
        s.createIndex('active', 'active', { unique: false });
      }
      if (!db.objectStoreNames.contains('finishesCatalog')) {
        const s = db.createObjectStore('finishesCatalog', { keyPath: 'id' });
        s.createIndex('billingUnit', 'billingUnit', { unique: false });
      }
      if (!db.objectStoreNames.contains('machineProfiles')) {
        const s = db.createObjectStore('machineProfiles', { keyPath: 'id' });
        s.createIndex('processLabel', 'processLabel', { unique: false });
      }
      if (!db.objectStoreNames.contains('measurementDrafts')) {
        const s = db.createObjectStore('measurementDrafts', { keyPath: 'id' });
        s.createIndex('timestamp', 'timestamp', { unique: false });
        s.createIndex('category', 'category', { unique: false });
        s.createIndex('status', 'status', { unique: false });
        s.createIndex('quoteId', 'quoteId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
}

export async function saveMeasurementDraft(draft: MeasurementDraft): Promise<void> {
  const db = await openCalcDb();
  if (!db) {
    memoryDrafts.set(draft.id, draft);
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('measurementDrafts', 'readwrite');
    tx.objectStore('measurementDrafts').put(draft);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Erro ao salvar rascunho'));
  });
}

export async function listMeasurementDrafts(): Promise<MeasurementDraft[]> {
  const db = await openCalcDb();
  if (!db) {
    return Array.from(memoryDrafts.values()).sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  }
  return new Promise((resolve) => {
    const tx = db.transaction('measurementDrafts', 'readonly');
    const req = tx.objectStore('measurementDrafts').getAll();
    req.onsuccess = () => {
      const items = req.result as MeasurementDraft[];
      resolve(items.sort((a, b) => b.timestamp.localeCompare(a.timestamp)));
    };
    req.onerror = () => resolve([]);
  });
}
