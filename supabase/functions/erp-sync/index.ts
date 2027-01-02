import { Buffer } from 'node:buffer';
import { createHash, createHmac, pbkdf2Sync, timingSafeEqual } from 'node:crypto';

const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_ADMIN_SALT = 'rtq:adm:yuriknarf:v1';
const DEFAULT_ADMIN_HASH = 'pbkdf2_10000$0cd2c0f62e5387ad57f14e584f7878a4fd12c7f2b679d2f9533400670e64470e';
// Chave de recuperação emergencial só existe se configurada explicitamente no cofre do servidor (nunca hardcoded).
const RECOVERY_KEY_SALT = 'rtq-emergency-recovery-v2';

const ALLOWED_ORIGINS = new Set([
  'https://rondotanques.com.br',
  'https://www.rondotanques.com.br',
  'https://erp.rondotanques.com.br',
  'https://frankyuriknarf-byte.github.io',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4173',
  'http://127.0.0.1:4173',
]);

type UserRole = 'admin' | 'gestor' | 'operador';

interface SyncUserRecord {
  id: string;
  codigo: string;
  login: string;
  nome: string;
  perfil: UserRole;
  ativo: boolean;
  passSalt: string;
  passHash: string;
  criadoEm?: number;
  ultimoAcesso?: number | null;
  senhaAtualizadaEm?: number | null;
  recoveryKeyHash?: string | null;
  recoveryKeySalt?: string | null;
  recoveryKeyIssuedAt?: number | null;
  totpEnabled?: boolean;
  totpSecret?: string | null;
  sessionRevokedBefore?: number | null;
}

interface PublicSyncUser {
  id: string;
  codigo: string;
  login: string;
  nome: string;
  perfil: UserRole;
  ativo: boolean;
  criadoEm?: number;
  ultimoAcesso: number | null;
  senhaAtualizadaEm: number | null;
  recoveryKeyIssuedAt: number | null;
  totpEnabled?: boolean;
}

interface CloudEnvelope {
  version: 1;
  rev: number;
  updatedAt: number;
  updatedBy: string;
  db: Record<string, unknown> | null;
  users: SyncUserRecord[];
}

interface SessionPayload {
  sub: string;
  login: string;
  perfil: UserRole;
  iat: number;
  exp: number;
}

const DEFAULT_ADMIN_RECORD: SyncUserRecord = {
  id: 'usr-admin-yuriknarf',
  codigo: 'USR-0001',
  login: 'yuriknarf',
  nome: 'YURIKNARF',
  perfil: 'admin',
  ativo: true,
  passSalt: DEFAULT_ADMIN_SALT,
  passHash: DEFAULT_ADMIN_HASH,
  criadoEm: 1_733_500_000_000,
  senhaAtualizadaEm: 1_733_500_000_000,
  ultimoAcesso: null,
};

function getCorsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get('origin') ?? '';
  const extra = Deno.env.get('ALLOWED_ORIGIN') ?? '';
  const allowedOrigin =
    ALLOWED_ORIGINS.has(origin) || (extra && origin === extra)
      ? origin
      : 'https://frankyuriknarf-byte.github.io';
  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, apikey, x-client-info',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function jsonResponse(request: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...getCorsHeaders(request),
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, no-cache, must-revalidate',
    },
  });
}

function getSupabaseConfig(): { url: string; serviceKey: string } | null {
  const url = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!url || !serviceKey) return null;
  return { url, serviceKey };
}

function getSigningKey(): Buffer | null {
  const raw = Deno.env.get('SYNC_SECRET') || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!raw) return null;
  return createHash('sha256').update(`rtq-sync-session-v1:${raw}`).digest();
}

function signSession(payload: SessionPayload, key: Buffer): string {
  const data = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = createHmac('sha256', key).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function verifySession(authHeader: string | null, key: Buffer): SessionPayload | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  const data = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = createHmac('sha256', key).update(data).digest();
  let actual: Buffer;
  try {
    actual = Buffer.from(sig, 'base64url');
  } catch {
    return null;
  }
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as SessionPayload;
    if (!parsed || typeof parsed.sub !== 'string' || typeof parsed.exp !== 'number') return null;
    if (Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

function safeHexEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a.toLowerCase(), 'utf8');
  const bufB = Buffer.from(b.toLowerCase(), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function verifyPassword(password: string, salt: string, storedHash: string): boolean {
  const match = /^pbkdf2_(\d+)\$([0-9a-f]+)$/i.exec(storedHash);
  if (match && match[1] && match[2]) {
    const iters = Math.min(1_000_000, Math.max(10_000, Number(match[1])));
    const derived = pbkdf2Sync(password, salt, iters, 32, 'sha256').toString('hex');
    return safeHexEquals(derived, match[2]);
  }
  const legacy = createHash('sha256').update(`${salt}::${password}`).digest('hex');
  return safeHexEquals(legacy, storedHash);
}

function isEmergencyRecoveryKey(password: string): boolean {
  const configuredHash = (Deno.env.get('EMERGENCY_RECOVERY_HASH') ?? '').trim();
  if (!configuredHash) return false;
  const digest = createHash('sha256').update(`${RECOVERY_KEY_SALT}::${password.trim()}`).digest('hex');
  return safeHexEquals(digest, configuredHash);
}

function decodeBase32(input: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = input.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = alphabet.indexOf(ch);
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function verifyTotpCode(secretBase32: string, code: string, nowMs = Date.now()): boolean {
  const normalized = code.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(normalized)) return false;
  const key = decodeBase32(secretBase32);
  if (key.length < 10) return false;
  const step = Math.floor(nowMs / 30_000);
  for (const offset of [-1, 0, 1]) {
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(Math.max(0, step + offset)));
    const hmac = createHmac('sha1', key).update(counter).digest();
    const pos = (hmac[hmac.length - 1] ?? 0) & 0x0f;
    const bin =
      (((hmac[pos] ?? 0) & 0x7f) << 24) |
      (((hmac[pos + 1] ?? 0) & 0xff) << 16) |
      (((hmac[pos + 2] ?? 0) & 0xff) << 8) |
      ((hmac[pos + 3] ?? 0) & 0xff);
    const otp = String(bin % 1_000_000).padStart(6, '0');
    if (safeHexEquals(otp, normalized)) return true;
  }
  return false;
}

function toPublicUser(u: SyncUserRecord): PublicSyncUser {
  return {
    id: u.id,
    codigo: u.codigo,
    login: u.login,
    nome: u.nome,
    perfil: u.perfil,
    ativo: u.ativo,
    ...(u.criadoEm !== undefined ? { criadoEm: u.criadoEm } : {}),
    ultimoAcesso: u.ultimoAcesso ?? null,
    senhaAtualizadaEm: u.senhaAtualizadaEm ?? u.criadoEm ?? null,
    recoveryKeyIssuedAt: u.recoveryKeyIssuedAt ?? null,
    ...(u.totpEnabled ? { totpEnabled: true } : {}),
  };
}

function sanitizeDbForRole(db: Record<string, unknown> | null, role: UserRole): Record<string, unknown> | null {
  if (!db || typeof db !== 'object') return null;
  const cfg = db.config as Record<string, unknown> | undefined;
  if (role === 'admin' || !cfg) return db;
  return {
    ...db,
    config: {
      ...cfg,
      cpfApiToken: '',
    },
  };
}

function isValidDbShape(candidate: unknown): candidate is Record<string, unknown> {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return false;
  const obj = candidate as Record<string, unknown>;
  return (
    obj.v === 6 &&
    Array.isArray(obj.clientes) &&
    Array.isArray(obj.pedidos) &&
    Array.isArray(obj.materiais) &&
    Array.isArray(obj.financeiro) &&
    Array.isArray(obj.audit) &&
    typeof obj.config === 'object' &&
    obj.config !== null
  );
}

function mapRowToEnvelope(row: {
  version: number;
  rev: number;
  updated_at: number;
  updated_by: string;
  db: Record<string, unknown> | null;
  users: SyncUserRecord[];
}): CloudEnvelope | null {
  if (!row || row.version !== 1 || !Array.isArray(row.users)) return null;
  return {
    version: 1,
    rev: Number(row.rev ?? 0),
    updatedAt: Number(row.updated_at ?? Date.now()),
    updatedBy: String(row.updated_by ?? 'bootstrap'),
    db: row.db ?? null,
    users: row.users,
  };
}

async function readEnvelope(): Promise<CloudEnvelope | null> {
  const cfg = getSupabaseConfig();
  if (!cfg) throw new Error('Supabase não configurado.');
  const res = await fetch(
    `${cfg.url}/rest/v1/erp_sync_state?id=eq.singleton&select=version,rev,updated_at,updated_by,db,users`,
    {
      method: 'GET',
      headers: {
        apikey: cfg.serviceKey,
        Authorization: `Bearer ${cfg.serviceKey}`,
        Accept: 'application/json',
      },
    },
  );
  if (!res.ok) {
    throw new Error(`Falha ao ler estado no Supabase (${res.status}).`);
  }
  const rows = (await res.json()) as Array<{
    version: number;
    rev: number;
    updated_at: number;
    updated_by: string;
    db: Record<string, unknown> | null;
    users: SyncUserRecord[];
  }>;
  return rows[0] ? mapRowToEnvelope(rows[0]) : null;
}

async function insertEnvelopeIfAbsent(envelope: CloudEnvelope): Promise<CloudEnvelope | null> {
  const cfg = getSupabaseConfig();
  if (!cfg) throw new Error('Supabase não configurado.');
  const res = await fetch(`${cfg.url}/rest/v1/erp_sync_state?on_conflict=id`, {
    method: 'POST',
    headers: {
      apikey: cfg.serviceKey,
      Authorization: `Bearer ${cfg.serviceKey}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=ignore-duplicates,return=representation',
    },
    body: JSON.stringify({
      id: 'singleton',
      version: 1,
      rev: envelope.rev,
      updated_at: envelope.updatedAt,
      updated_by: envelope.updatedBy,
      db: envelope.db,
      users: envelope.users,
    }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`Falha ao inicializar estado no Supabase (${res.status}): ${detail}`);
  }
  const rows = (await res.json()) as Array<{
    version: number;
    rev: number;
    updated_at: number;
    updated_by: string;
    db: Record<string, unknown> | null;
    users: SyncUserRecord[];
  }>;
  return rows[0] ? mapRowToEnvelope(rows[0]) : null;
}

async function patchEnvelopeIfRev(expectedRev: number, envelope: CloudEnvelope): Promise<CloudEnvelope | null> {
  const cfg = getSupabaseConfig();
  if (!cfg) throw new Error('Supabase não configurado.');
  const res = await fetch(
    `${cfg.url}/rest/v1/erp_sync_state?id=eq.singleton&rev=eq.${encodeURIComponent(String(expectedRev))}`,
    {
      method: 'PATCH',
      headers: {
        apikey: cfg.serviceKey,
        Authorization: `Bearer ${cfg.serviceKey}`,
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
      },
      body: JSON.stringify({
        version: 1,
        rev: envelope.rev,
        updated_at: envelope.updatedAt,
        updated_by: envelope.updatedBy,
        db: envelope.db,
        users: envelope.users,
      }),
    },
  );
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`Falha ao atualizar estado no Supabase (${res.status}): ${detail}`);
  }
  const rows = (await res.json()) as Array<{
    version: number;
    rev: number;
    updated_at: number;
    updated_by: string;
    db: Record<string, unknown> | null;
    users: SyncUserRecord[];
  }>;
  return rows[0] ? mapRowToEnvelope(rows[0]) : null;
}

async function patchUsersIfRev(expectedRev: number, users: SyncUserRecord[]): Promise<void> {
  const cfg = getSupabaseConfig();
  if (!cfg) throw new Error('Supabase não configurado.');
  const res = await fetch(
    `${cfg.url}/rest/v1/erp_sync_state?id=eq.singleton&rev=eq.${encodeURIComponent(String(expectedRev))}`,
    {
      method: 'PATCH',
      headers: {
        apikey: cfg.serviceKey,
        Authorization: `Bearer ${cfg.serviceKey}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify({ users }),
    },
  );
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`Falha ao atualizar acesso do usuário (${res.status}): ${detail}`);
  }
}

function resolveActorFromCloud(session: SessionPayload, users: SyncUserRecord[]): SyncUserRecord | null {
  if (session.sub === 'usr-master-recovery') {
    return {
      ...DEFAULT_ADMIN_RECORD,
      id: 'usr-master-recovery',
      codigo: 'USR-0000',
      login: 'mestra',
      nome: 'Administrador (Chave Mestra)',
      perfil: 'admin',
      ativo: true,
    };
  }
  const found = users.find((u) => u.id === session.sub && u.ativo) ?? null;
  if (!found) return null;
  if (found.sessionRevokedBefore && (session.iat ?? 0) < found.sessionRevokedBefore) {
    return null;
  }
  return found;
}

async function handleGet(request: Request, key: Buffer): Promise<Response> {
  const session = verifySession(request.headers.get('authorization'), key);
  if (!session) {
    return jsonResponse(request, { ok: false, code: 'UNAUTHORIZED', error: 'Sessão inválida ou expirada.' }, 401);
  }

  try {
    const envelope = await readEnvelope();
    if (!envelope) {
      return jsonResponse(request, { ok: true, changed: false, rev: 0, activeRev: 0, updatedAt: 0, db: null, users: [] });
    }

    const actor = resolveActorFromCloud(session, envelope.users);
    if (!actor) {
      return jsonResponse(request, { ok: false, code: 'SESSION_REVOKED', error: 'Usuário desativado ou removido.' }, 401);
    }

    const url = new URL(request.url);
    const sinceRev = Number(url.searchParams.get('sinceRev') ?? '-1');
    if (Number.isFinite(sinceRev) && sinceRev >= envelope.rev) {
      return jsonResponse(request, {
        ok: true,
        changed: false,
        rev: envelope.rev,
        activeRev: envelope.rev,
        updatedAt: envelope.updatedAt,
        actor: toPublicUser(actor),
      });
    }

    return jsonResponse(request, {
      ok: true,
      changed: true,
      rev: envelope.rev,
      activeRev: envelope.rev,
      updatedAt: envelope.updatedAt,
      updatedBy: envelope.updatedBy,
      actor: toPublicUser(actor),
      users: envelope.users.map(toPublicUser),
      db: sanitizeDbForRole(envelope.db, actor.perfil),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erro interno ao consultar nuvem.';
    return jsonResponse(request, { ok: false, error: message }, 500);
  }
}

async function handlePost(request: Request, key: Buffer): Promise<Response> {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonResponse(request, { ok: false, error: 'Payload JSON inválido.' }, 400);
  }

  const action = typeof body.action === 'string' ? body.action : '';

  try {
    if (action === 'login') {
      const loginRaw = typeof body.login === 'string' ? body.login.trim().toLowerCase() : '';
      const password = typeof body.password === 'string' ? body.password : '';
      if (!password) {
        return jsonResponse(request, { ok: false, error: 'Informe a senha de acesso.' }, 400);
      }

      let envelope = await readEnvelope();
      let initialized = false;
      if (!envelope) {
        // Nunca aceitar seedDb/seedUsers arbitrários de chamada login não autenticada
        envelope = {
          version: 1,
          rev: 0,
          updatedAt: Date.now(),
          updatedBy: 'bootstrap',
          db: null,
          users: [DEFAULT_ADMIN_RECORD],
        };
        initialized = true;
      }

      const usedMaster = isEmergencyRecoveryKey(password);
      const totpCode = typeof body.totpCode === 'string' ? body.totpCode : '';
      let actor: SyncUserRecord | null = null;

      if (usedMaster) {
        actor = {
          ...DEFAULT_ADMIN_RECORD,
          id: 'usr-master-recovery',
          codigo: 'USR-0000',
          login: 'recuperacao',
          nome: 'Administrador (Recuperação)',
          perfil: 'admin',
          ativo: true,
        };
      } else {
        const found = envelope.users.find((u) => u.login.toLowerCase() === loginRaw);
        if (!found || !found.ativo) {
          return jsonResponse(request, { ok: false, error: 'Usuário ou senha inválidos.' }, 401);
        }
        if (!verifyPassword(password, found.passSalt, found.passHash)) {
          return jsonResponse(request, { ok: false, error: 'Usuário ou senha inválidos.' }, 401);
        }
        if (found.totpEnabled && found.totpSecret) {
          if (!totpCode) {
            return jsonResponse(
              request,
              { ok: false, code: 'TOTP_REQUIRED', error: 'Informe o código 2FA do aplicativo autenticador.' },
              401,
            );
          }
          if (!verifyTotpCode(found.totpSecret, totpCode)) {
            return jsonResponse(request, { ok: false, code: 'TOTP_INVALID', error: 'Código 2FA inválido ou expirado.' }, 401);
          }
        }
        found.ultimoAcesso = Date.now();
        actor = found;
      }

      if (initialized) {
        const inserted = await insertEnvelopeIfAbsent(envelope);
        if (!inserted) {
          const existing = await readEnvelope();
          if (existing) envelope = existing;
        } else {
          envelope = inserted;
        }
      } else if (!usedMaster) {
        await patchUsersIfRev(envelope.rev, envelope.users);
      }

      const now = Date.now();
      const token = signSession(
        { sub: actor.id, login: actor.login, perfil: actor.perfil, iat: now, exp: now + SESSION_TTL_MS },
        key,
      );

      return jsonResponse(request, {
        ok: true,
        token,
        usedMaster,
        rev: envelope.rev,
        activeRev: envelope.rev,
        updatedAt: envelope.updatedAt,
        actor: toPublicUser(actor),
        users: envelope.users.map(toPublicUser),
        db: sanitizeDbForRole(envelope.db, actor.perfil),
      });
    }

    const session = verifySession(request.headers.get('authorization'), key);
    if (!session) {
      return jsonResponse(request, { ok: false, code: 'UNAUTHORIZED', error: 'Sessão inválida ou expirada.' }, 401);
    }

    const envelope = await readEnvelope();
    if (!envelope) {
      return jsonResponse(request, { ok: false, error: 'Base em nuvem ainda não inicializada.' }, 409);
    }

    const actor = resolveActorFromCloud(session, envelope.users);
    if (!actor) {
      return jsonResponse(request, { ok: false, code: 'SESSION_REVOKED', error: 'Usuário desativado ou removido.' }, 401);
    }

    if (action === 'revoke_sessions') {
      const targetUserId = typeof body.userId === 'string' ? body.userId : actor.id;
      if (targetUserId !== actor.id && actor.perfil !== 'admin') {
        return jsonResponse(request, { ok: false, error: 'Sem permissão para revogar sessões de outro usuário.' }, 403);
      }
      const revokedAt = Date.now();
      let current: CloudEnvelope | null = envelope;
      for (let attempt = 0; attempt < 3 && current; attempt += 1) {
        const nextUsers = current.users.map((u) =>
          u.id === targetUserId ? { ...u, sessionRevokedBefore: revokedAt } : u,
        );
        const patched = await patchEnvelopeIfRev(current.rev, {
          ...current,
          rev: current.rev + 1,
          updatedAt: revokedAt,
          updatedBy: actor.login,
          users: nextUsers,
        });
        if (patched) {
          return jsonResponse(request, { ok: true, revokedAt, rev: patched.rev, activeRev: patched.rev });
        }
        current = await readEnvelope();
      }
      return jsonResponse(request, { ok: false, code: 'CONFLICT', error: 'Conflito concorrente ao revogar sessões.' }, 409);
    }

    if (action === 'push') {
      if (!isValidDbShape(body.db)) {
        return jsonResponse(request, { ok: false, error: 'Snapshot ERP inválido.' }, 400);
      }

      const baseRev =
        typeof body.baseRev === 'number' && Number.isFinite(body.baseRev)
          ? Math.max(0, Math.floor(body.baseRev))
          : 0;
      if (envelope.rev > baseRev && envelope.db !== null) {
        return jsonResponse(
          request,
          {
            ok: false,
            code: 'CONFLICT',
            rev: envelope.rev,
            activeRev: envelope.rev,
            updatedAt: envelope.updatedAt,
            users: envelope.users.map(toPublicUser),
            db: sanitizeDbForRole(envelope.db, actor.perfil),
          },
          409,
        );
      }

      const expectedRev = envelope.db === null ? envelope.rev : baseRev;
      const incomingDb = { ...body.db };
      if (envelope.db && actor.perfil !== 'admin') {
        const prevAudit = Array.isArray(envelope.db.audit)
          ? (envelope.db.audit as Array<Record<string, unknown>>)
          : [];
        const nextAudit = Array.isArray(incomingDb.audit)
          ? (incomingDb.audit as Array<Record<string, unknown>>)
          : [];
        const nextAuditById = new Map<string, Record<string, unknown>>();
        for (const item of nextAudit) {
          if (item && typeof item.id === 'string') nextAuditById.set(item.id, item);
        }
        // Garante auditoria append-only no servidor: impede exclusão ou adulteração de eventos existentes
        const preservedAudit: Array<Record<string, unknown>> = [];
        for (const prevItem of prevAudit) {
          const prevId = typeof prevItem.id === 'string' ? prevItem.id : '';
          preservedAudit.push(prevItem);
          if (prevId) nextAuditById.delete(prevId);
        }
        for (const newItem of nextAuditById.values()) {
          preservedAudit.push(newItem);
        }
        incomingDb.audit = preservedAudit;
      }
      if (actor.perfil === 'operador' && envelope.db) {
        incomingDb.config = envelope.db.config;
        incomingDb.compras = envelope.db.compras;
        incomingDb.legal = envelope.db.legal;
        for (const protectedCol of ['financeiro', 'materiais', 'fornecedores'] as const) {
          const prevRows = Array.isArray(envelope.db[protectedCol])
            ? (envelope.db[protectedCol] as Array<Record<string, unknown>>)
            : [];
          const nextRows = Array.isArray(incomingDb[protectedCol])
            ? (incomingDb[protectedCol] as Array<Record<string, unknown>>)
            : [];
          const nextIds = new Set(
            nextRows.map((row) => (row && typeof row.id === 'string' ? row.id : '')).filter(Boolean),
          );
          const kept = prevRows.filter(
            (row) => row && typeof row.id === 'string' && !nextIds.has(row.id),
          );
          if (kept.length > 0) {
            incomingDb[protectedCol] = [...nextRows, ...kept];
          }
        }
      } else if (actor.perfil === 'gestor' && envelope.db) {
        const prevCfg = envelope.db.config as Record<string, unknown> | undefined;
        const nextCfg = incomingDb.config as Record<string, unknown> | undefined;
        if (prevCfg && nextCfg) {
          incomingDb.config = { ...nextCfg, cpfApiToken: prevCfg.cpfApiToken ?? '' };
        }
      }

      const nextEnvelope: CloudEnvelope = {
        version: 1,
        rev: expectedRev + 1,
        updatedAt: Date.now(),
        updatedBy: actor.login,
        db: incomingDb,
        users: envelope.users,
      };
      const patched = await patchEnvelopeIfRev(expectedRev, nextEnvelope);
      if (!patched) {
        const latest = await readEnvelope();
        const latestRev = latest?.rev ?? envelope.rev;
        return jsonResponse(
          request,
          {
            ok: false,
            code: 'CONFLICT',
            rev: latestRev,
            activeRev: latestRev,
            updatedAt: latest?.updatedAt ?? Date.now(),
            users: (latest?.users ?? envelope.users).map(toPublicUser),
            db: sanitizeDbForRole(latest?.db ?? envelope.db, actor.perfil),
          },
          409,
        );
      }

      return jsonResponse(request, {
        ok: true,
        rev: patched.rev,
        activeRev: patched.rev,
        updatedAt: patched.updatedAt,
      });
    }

    if (action === 'sync_users') {
      const incomingUsers = Array.isArray(body.users) ? (body.users as SyncUserRecord[]) : null;
      if (!incomingUsers || incomingUsers.length === 0) {
        return jsonResponse(request, { ok: false, error: 'Lista de usuários inválida.' }, 400);
      }

      let current: CloudEnvelope | null = envelope;
      for (let attempt = 0; attempt < 3 && current; attempt += 1) {
        let nextUsers: SyncUserRecord[];
        if (actor.perfil === 'admin') {
          const existingById = new Map(current.users.map((u) => [u.id, u]));
          nextUsers = incomingUsers
            .filter((u) => typeof u.id === 'string' && typeof u.login === 'string')
            .map((u) => {
              const prev = existingById.get(u.id);
              return {
                ...prev,
                ...u,
                passSalt: u.passSalt || prev?.passSalt || '',
                passHash: u.passHash || prev?.passHash || '',
                recoveryKeyHash: u.recoveryKeyHash !== undefined ? u.recoveryKeyHash : (prev?.recoveryKeyHash ?? null),
                recoveryKeySalt: u.recoveryKeySalt !== undefined ? u.recoveryKeySalt : (prev?.recoveryKeySalt ?? null),
              };
            })
            .filter((u) => u.passHash.length > 0 && u.passSalt.length > 0);
          if (!nextUsers.some((u) => u.perfil === 'admin' && u.ativo)) {
            return jsonResponse(request, { ok: false, error: 'É obrigatório manter ao menos um administrador ativo.' }, 400);
          }
        } else {
          const selfUpdate = incomingUsers.find((u) => u.id === actor.id);
          if (!selfUpdate || typeof selfUpdate.passHash !== 'string' || typeof selfUpdate.passSalt !== 'string') {
            return jsonResponse(request, { ok: false, error: 'Sem permissão para gerenciar outros usuários.' }, 403);
          }
          nextUsers = current.users.map((u) =>
            u.id === actor.id
              ? {
                  ...u,
                  passSalt: selfUpdate.passSalt,
                  passHash: selfUpdate.passHash,
                  senhaAtualizadaEm: selfUpdate.senhaAtualizadaEm ?? Date.now(),
                }
              : u,
          );
        }

        const patched = await patchEnvelopeIfRev(current.rev, {
          ...current,
          rev: current.rev + 1,
          updatedAt: Date.now(),
          updatedBy: actor.login,
          users: nextUsers,
        });
        if (patched) {
          return jsonResponse(request, {
            ok: true,
            rev: patched.rev,
            activeRev: patched.rev,
            updatedAt: patched.updatedAt,
            users: patched.users.map(toPublicUser),
          });
        }
        current = await readEnvelope();
      }
      return jsonResponse(request, { ok: false, code: 'CONFLICT', error: 'Conflito concorrente ao sincronizar usuários.' }, 409);
    }

    return jsonResponse(request, { ok: false, error: 'Ação desconhecida.' }, 400);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erro interno de sincronização.';
    return jsonResponse(request, { ok: false, error: message }, 500);
  }
}

Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: getCorsHeaders(request) });
  }

  const key = getSigningKey();
  if (!key || !getSupabaseConfig()) {
    return jsonResponse(request, { ok: false, error: 'Sincronização em nuvem não configurada.' }, 503);
  }

  if (request.method === 'GET') {
    return handleGet(request, key);
  }
  if (request.method === 'POST') {
    return handlePost(request, key);
  }
  return jsonResponse(request, { ok: false, error: 'Método não permitido.' }, 405);
});
