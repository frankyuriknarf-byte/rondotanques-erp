import type { AuthUserRecord, ErpDatabase, ErpUser } from '../domain/types.js';

export type CloudSyncStatus = 'idle' | 'syncing' | 'synced' | 'offline' | 'error';

const CLOUD_TOKEN_KEY = 'rondotanques_cloud_token_v1';
const CLOUD_REV_KEY = 'rondotanques_cloud_rev_v1';
const CLOUD_DIRTY_STORAGE = 'rondotanques_cloud_dirty_v1';
const CLOUD_FETCH_TIMEOUT_MS = 12_000;
export const MAX_CLOUD_PUSH_RETRIES = 4;
const DEFAULT_SYNC_ENDPOINT = 'https://ewijijflfqbcfctmrlvh.supabase.co/functions/v1/erp-sync';
export const SYNC_ENDPOINT =
  (import.meta.env.VITE_SYNC_API_URL as string | undefined)?.trim() || DEFAULT_SYNC_ENDPOINT;

export function getCloudToken(): string | null {
  try {
    return localStorage.getItem(CLOUD_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setCloudToken(token: string | null): void {
  try {
    if (token) {
      localStorage.setItem(CLOUD_TOKEN_KEY, token);
    } else {
      localStorage.removeItem(CLOUD_TOKEN_KEY);
    }
  } catch {
    // Ignora caso localStorage esteja bloqueado
  }
}

export function getStoredCloudRev(): number {
  try {
    const raw = localStorage.getItem(CLOUD_REV_KEY);
    const parsed = raw ? Number(raw) : 0;
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

export function setStoredCloudRev(rev: number): void {
  try {
    localStorage.setItem(CLOUD_REV_KEY, String(Math.max(0, Math.floor(rev))));
  } catch {
    // Ignora
  }
}

export function getCloudDirty(): boolean {
  try {
    return localStorage.getItem(CLOUD_DIRTY_STORAGE) === '1';
  } catch {
    return false;
  }
}

export function setCloudDirty(dirty: boolean): void {
  try {
    if (dirty) {
      localStorage.setItem(CLOUD_DIRTY_STORAGE, '1');
    } else {
      localStorage.removeItem(CLOUD_DIRTY_STORAGE);
    }
  } catch {
    // Ignora caso localStorage esteja bloqueado
  }
}

async function fetchWithTimeout(
  input: string,
  init: RequestInit,
  timeoutMs = CLOUD_FETCH_TIMEOUT_MS,
): Promise<Response> {
  if (typeof AbortController !== 'function') {
    return fetch(input, init);
  }
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    globalThis.clearTimeout(timer);
  }
}

export function clearCloudSession(clearSyncMeta = false): void {
  setCloudToken(null);
  if (clearSyncMeta) {
    setCloudDirty(false);
    setStoredCloudRev(0);
  }
}

function canUseCloudSync(): boolean {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return false;
  const proto = window.location.protocol;
  return proto === 'http:' || proto === 'https:';
}

export interface CloudLoginResult {
  ok: true;
  token: string;
  usedMaster: boolean;
  rev: number;
  updatedAt: number;
  actor: ErpUser;
  users: ErpUser[];
  db: unknown;
}

export interface CloudFailureResult {
  ok: false;
  unavailable?: boolean;
  revoked?: boolean;
  conflict?: boolean;
  error: string;
  rev?: number;
  updatedAt?: number;
  users?: ErpUser[];
  db?: unknown;
}

export async function cloudLogin(
  login: string,
  password: string,
  seedDb: ErpDatabase,
  seedUsers: readonly AuthUserRecord[],
): Promise<CloudLoginResult | CloudFailureResult> {
  if (!canUseCloudSync()) {
    return { ok: false, unavailable: true, error: 'Ambiente offline.' };
  }
  try {
    const res = await fetchWithTimeout(SYNC_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'login',
        login,
        password,
        seedDb,
        seedUsers,
      }),
    });
    if (res.status === 404 || res.status === 503 || res.status >= 500) {
      return { ok: false, unavailable: true, error: 'Sincronização em nuvem indisponível no momento.' };
    }
    const data = (await res.json()) as Record<string, unknown>;
    if (!res.ok || data.ok !== true) {
      return {
        ok: false,
        error: typeof data.error === 'string' ? data.error : 'Usuário ou senha inválidos.',
      };
    }
    const token = typeof data.token === 'string' ? data.token : '';
    const rev = Number(data.activeRev ?? data.rev ?? 0);
    setCloudToken(token);
    setStoredCloudRev(rev);
    return {
      ok: true,
      token,
      usedMaster: Boolean(data.usedMaster),
      rev,
      updatedAt: Number(data.updatedAt ?? Date.now()),
      actor: data.actor as ErpUser,
      users: Array.isArray(data.users) ? (data.users as ErpUser[]) : [],
      db: data.db ?? null,
    };
  } catch {
    return { ok: false, unavailable: true, error: 'Sem conexão com a nuvem.' };
  }
}

export interface CloudPullResult {
  ok: true;
  changed: boolean;
  rev: number;
  updatedAt: number;
  updatedBy?: string;
  actor?: ErpUser;
  users?: ErpUser[];
  db?: unknown;
}

export async function cloudPull(sinceRev: number): Promise<CloudPullResult | CloudFailureResult> {
  const token = getCloudToken();
  if (!token || !canUseCloudSync()) {
    return { ok: false, unavailable: true, error: 'Sem sessão em nuvem.' };
  }
  try {
    const res = await fetchWithTimeout(`${SYNC_ENDPOINT}?sinceRev=${encodeURIComponent(String(sinceRev))}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
    });
    if (res.status === 401) {
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      clearCloudSession();
      return {
        ok: false,
        revoked: data.code === 'SESSION_REVOKED',
        error: typeof data.error === 'string' ? data.error : 'Sessão expirada.',
      };
    }
    if (res.status === 404 || res.status === 503 || res.status >= 500) {
      return { ok: false, unavailable: true, error: 'Nuvem temporariamente indisponível.' };
    }
    const data = (await res.json()) as Record<string, unknown>;
    if (!res.ok || data.ok !== true) {
      return { ok: false, error: typeof data.error === 'string' ? data.error : 'Falha ao sincronizar.' };
    }
    const rev = Number(data.activeRev ?? data.rev ?? sinceRev);
    setStoredCloudRev(rev);
    return {
      ok: true,
      changed: Boolean(data.changed),
      rev,
      updatedAt: Number(data.updatedAt ?? Date.now()),
      ...(typeof data.updatedBy === 'string' ? { updatedBy: data.updatedBy } : {}),
      ...(data.actor ? { actor: data.actor as ErpUser } : {}),
      ...(Array.isArray(data.users) ? { users: data.users as ErpUser[] } : {}),
      ...(data.db !== undefined ? { db: data.db } : {}),
    };
  } catch {
    return { ok: false, unavailable: true, error: 'Sem conexão com a nuvem.' };
  }
}

export async function cloudPushDb(
  baseRev: number,
  db: ErpDatabase,
): Promise<{ ok: true; rev: number; updatedAt: number } | CloudFailureResult> {
  const token = getCloudToken();
  if (!token || !canUseCloudSync()) {
    return { ok: false, unavailable: true, error: 'Sem sessão em nuvem.' };
  }
  try {
    const res = await fetchWithTimeout(SYNC_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        action: 'push',
        baseRev,
        db,
      }),
    });
    if (res.status === 401) {
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      clearCloudSession();
      return {
        ok: false,
        revoked: data.code === 'SESSION_REVOKED',
        error: typeof data.error === 'string' ? data.error : 'Sessão expirada.',
      };
    }
    if (res.status === 409) {
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      const rev = Number(data.activeRev ?? data.rev ?? baseRev);
      setStoredCloudRev(rev);
      return {
        ok: false,
        conflict: true,
        error: 'Outro dispositivo atualizou a base simultaneamente.',
        rev,
        updatedAt: Number(data.updatedAt ?? Date.now()),
        users: Array.isArray(data.users) ? (data.users as ErpUser[]) : [],
        db: data.db ?? null,
      };
    }
    if (res.status === 404 || res.status === 503 || res.status >= 500) {
      return { ok: false, unavailable: true, error: 'Nuvem indisponível.' };
    }
    const data = (await res.json()) as Record<string, unknown>;
    if (!res.ok || data.ok !== true) {
      return { ok: false, error: typeof data.error === 'string' ? data.error : 'Falha ao enviar alterações.' };
    }
    const rev = Number(data.activeRev ?? data.rev ?? baseRev + 1);
    setStoredCloudRev(rev);
    return { ok: true, rev, updatedAt: Number(data.updatedAt ?? Date.now()) };
  } catch {
    return { ok: false, unavailable: true, error: 'Sem conexão com a nuvem.' };
  }
}

export async function cloudSyncUsers(
  users: readonly AuthUserRecord[],
): Promise<{ ok: true; rev: number; updatedAt: number; users: ErpUser[] } | CloudFailureResult> {
  const token = getCloudToken();
  if (!token || !canUseCloudSync()) {
    return { ok: false, unavailable: true, error: 'Sem sessão em nuvem.' };
  }
  try {
    const res = await fetchWithTimeout(SYNC_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        action: 'sync_users',
        users,
      }),
    });
    if (res.status === 401) {
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      clearCloudSession();
      return {
        ok: false,
        revoked: data.code === 'SESSION_REVOKED',
        error: typeof data.error === 'string' ? data.error : 'Sessão expirada.',
      };
    }
    if (res.status === 404 || res.status === 503 || res.status >= 500) {
      return { ok: false, unavailable: true, error: 'Nuvem indisponível.' };
    }
    const data = (await res.json()) as Record<string, unknown>;
    if (!res.ok || data.ok !== true) {
      return { ok: false, error: typeof data.error === 'string' ? data.error : 'Falha ao sincronizar usuários.' };
    }
    const rev = Number(data.activeRev ?? data.rev ?? getStoredCloudRev());
    setStoredCloudRev(rev);
    return {
      ok: true,
      rev,
      updatedAt: Number(data.updatedAt ?? Date.now()),
      users: Array.isArray(data.users) ? (data.users as ErpUser[]) : [],
    };
  } catch {
    return { ok: false, unavailable: true, error: 'Sem conexão com a nuvem.' };
  }
}
