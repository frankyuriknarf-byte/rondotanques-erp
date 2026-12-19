import { createHash, createHmac, pbkdf2Sync, timingSafeEqual } from 'node:crypto';
import { get, put } from '@vercel/blob';

export const config = {
  runtime: 'nodejs',
};

const BLOB_PATH = 'erp/state.json';
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_ADMIN_SALT = 'rtq:adm:yuriknarf:v1';
const DEFAULT_ADMIN_HASH = 'pbkdf2_10000$0cd2c0f62e5387ad57f14e584f7878a4fd12c7f2b679d2f9533400670e64470e';
const MASTER_KEY_SALT = 'franciele-erp-master';
const MASTER_KEY_SHA256 = 'ed78860fd6cf9712e4830122a706a2fda8db3788815c2901b24ba85b71fd5ae5';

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

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, no-cache, must-revalidate',
    },
  });
}

function getSigningKey(): Buffer | null {
  const raw = process.env.SYNC_SECRET || process.env.BLOB_READ_WRITE_TOKEN;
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

function isMasterKey(password: string): boolean {
  const digest = createHash('sha256').update(`${MASTER_KEY_SALT}::${password.trim()}`).digest('hex');
  return safeHexEquals(digest, MASTER_KEY_SHA256);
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

async function readEnvelope(): Promise<CloudEnvelope | null> {
  try {
    const token = process.env.BLOB_READ_WRITE_TOKEN;
    const res = await get(BLOB_PATH, {
      access: 'private',
      useCache: false,
      ...(token ? { token } : {}),
    });
    if (!res || !res.stream) return null;
    const text = await new Response(res.stream).text();
    const parsed = JSON.parse(text) as CloudEnvelope;
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.users)) return null;
    return parsed;
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    if (name === 'BlobNotFoundError') return null;
    throw err;
  }
}

async function writeEnvelope(envelope: CloudEnvelope): Promise<void> {
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  await put(BLOB_PATH, JSON.stringify(envelope), {
    access: 'private',
    allowOverwrite: true,
    addRandomSuffix: false,
    contentType: 'application/json',
    ...(token ? { token } : {}),
  });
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
  return users.find((u) => u.id === session.sub && u.ativo) ?? null;
}

export async function GET(request: Request): Promise<Response> {
  const key = getSigningKey();
  if (!key) {
    return jsonResponse({ ok: false, error: 'Sincronização em nuvem não configurada.' }, 503);
  }

  const session = verifySession(request.headers.get('authorization'), key);
  if (!session) {
    return jsonResponse({ ok: false, code: 'UNAUTHORIZED', error: 'Sessão inválida ou expirada.' }, 401);
  }

  try {
    const envelope = await readEnvelope();
    if (!envelope) {
      return jsonResponse({ ok: true, changed: false, rev: 0, updatedAt: 0, db: null, users: [] });
    }

    const actor = resolveActorFromCloud(session, envelope.users);
    if (!actor) {
      return jsonResponse({ ok: false, code: 'SESSION_REVOKED', error: 'Usuário desativado ou removido.' }, 401);
    }

    const url = new URL(request.url);
    const sinceRev = Number(url.searchParams.get('sinceRev') ?? '-1');
    if (Number.isFinite(sinceRev) && sinceRev >= envelope.rev) {
      return jsonResponse({
        ok: true,
        changed: false,
        rev: envelope.rev,
        updatedAt: envelope.updatedAt,
        actor: toPublicUser(actor),
      });
    }

    return jsonResponse({
      ok: true,
      changed: true,
      rev: envelope.rev,
      updatedAt: envelope.updatedAt,
      updatedBy: envelope.updatedBy,
      actor: toPublicUser(actor),
      users: envelope.users.map(toPublicUser),
      db: sanitizeDbForRole(envelope.db, actor.perfil),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erro interno ao consultar nuvem.';
    return jsonResponse({ ok: false, error: message }, 500);
  }
}

export async function POST(request: Request): Promise<Response> {
  const key = getSigningKey();
  if (!key) {
    return jsonResponse({ ok: false, error: 'Sincronização em nuvem não configurada.' }, 503);
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonResponse({ ok: false, error: 'Payload JSON inválido.' }, 400);
  }

  const action = typeof body.action === 'string' ? body.action : '';

  try {
    // 1. Login multi-dispositivo validado no servidor
    if (action === 'login') {
      const loginRaw = typeof body.login === 'string' ? body.login.trim().toLowerCase() : '';
      const password = typeof body.password === 'string' ? body.password : '';
      if (!password) {
        return jsonResponse({ ok: false, error: 'Informe a senha de acesso.' }, 400);
      }

      let envelope = await readEnvelope();
      let initialized = false;
      if (!envelope) {
        const seedDb = isValidDbShape(body.seedDb) ? body.seedDb : null;
        const seedUsers = Array.isArray(body.seedUsers) && body.seedUsers.length > 0
          ? (body.seedUsers as SyncUserRecord[])
          : [DEFAULT_ADMIN_RECORD];
        envelope = {
          version: 1,
          rev: seedDb ? 1 : 0,
          updatedAt: Date.now(),
          updatedBy: 'bootstrap',
          db: seedDb,
          users: seedUsers,
        };
        initialized = true;
      }

      const usedMaster = isMasterKey(password);
      let actor: SyncUserRecord | null = null;

      if (usedMaster) {
        actor = {
          ...DEFAULT_ADMIN_RECORD,
          id: 'usr-master-recovery',
          codigo: 'USR-0000',
          login: 'mestra',
          nome: 'Administrador (Chave Mestra)',
          perfil: 'admin',
          ativo: true,
        };
      } else {
        const found = envelope.users.find((u) => u.login.toLowerCase() === loginRaw);
        if (!found || !found.ativo) {
          return jsonResponse({ ok: false, error: 'Usuário ou senha inválidos.' }, 401);
        }
        if (!verifyPassword(password, found.passSalt, found.passHash)) {
          return jsonResponse({ ok: false, error: 'Usuário ou senha inválidos.' }, 401);
        }
        found.ultimoAcesso = Date.now();
        actor = found;
      }

      if (initialized || !usedMaster) {
        await writeEnvelope(envelope);
      }

      const token = signSession(
        { sub: actor.id, login: actor.login, perfil: actor.perfil, exp: Date.now() + SESSION_TTL_MS },
        key,
      );

      return jsonResponse({
        ok: true,
        token,
        usedMaster,
        rev: envelope.rev,
        updatedAt: envelope.updatedAt,
        actor: toPublicUser(actor),
        users: envelope.users.map(toPublicUser),
        db: sanitizeDbForRole(envelope.db, actor.perfil),
      });
    }

    // Demais ações exigem sessão autenticada válida
    const session = verifySession(request.headers.get('authorization'), key);
    if (!session) {
      return jsonResponse({ ok: false, code: 'UNAUTHORIZED', error: 'Sessão inválida ou expirada.' }, 401);
    }

    const envelope = await readEnvelope();
    if (!envelope) {
      return jsonResponse({ ok: false, error: 'Base em nuvem ainda não inicializada.' }, 409);
    }

    const actor = resolveActorFromCloud(session, envelope.users);
    if (!actor) {
      return jsonResponse({ ok: false, code: 'SESSION_REVOKED', error: 'Usuário desativado ou removido.' }, 401);
    }

    // 2. Push de alterações do banco ERP (com RBAC no servidor e controle de revisão)
    if (action === 'push') {
      if (!isValidDbShape(body.db)) {
        return jsonResponse({ ok: false, error: 'Snapshot ERP inválido.' }, 400);
      }

      const baseRev = typeof body.baseRev === 'number' ? body.baseRev : 0;
      if (envelope.rev > baseRev && envelope.db !== null) {
        return jsonResponse(
          {
            ok: false,
            code: 'CONFLICT',
            rev: envelope.rev,
            updatedAt: envelope.updatedAt,
            users: envelope.users.map(toPublicUser),
            db: sanitizeDbForRole(envelope.db, actor.perfil),
          },
          409,
        );
      }

      const incomingDb = { ...body.db };
      // RBAC no servidor: preserva seções fora do escopo do perfil
      if (actor.perfil === 'operador' && envelope.db) {
        incomingDb.config = envelope.db.config;
        incomingDb.compras = envelope.db.compras;
      } else if (actor.perfil === 'gestor' && envelope.db) {
        // Gestor não altera chave de API nem configurações sensíveis de segurança
        const prevCfg = envelope.db.config as Record<string, unknown> | undefined;
        const nextCfg = incomingDb.config as Record<string, unknown> | undefined;
        if (prevCfg && nextCfg) {
          incomingDb.config = { ...nextCfg, cpfApiToken: prevCfg.cpfApiToken ?? '' };
        }
      }

      const nextEnvelope: CloudEnvelope = {
        version: 1,
        rev: envelope.rev + 1,
        updatedAt: Date.now(),
        updatedBy: actor.login,
        db: incomingDb,
        users: envelope.users,
      };
      await writeEnvelope(nextEnvelope);

      return jsonResponse({
        ok: true,
        rev: nextEnvelope.rev,
        updatedAt: nextEnvelope.updatedAt,
      });
    }

    // 3. Sincronização do diretório de usuários (Admin: gestão completa; demais: apenas própria senha)
    if (action === 'sync_users') {
      const incomingUsers = Array.isArray(body.users) ? (body.users as SyncUserRecord[]) : null;
      if (!incomingUsers || incomingUsers.length === 0) {
        return jsonResponse({ ok: false, error: 'Lista de usuários inválida.' }, 400);
      }

      let nextUsers: SyncUserRecord[];
      if (actor.perfil === 'admin') {
        const existingById = new Map(envelope.users.map((u) => [u.id, u]));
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
          return jsonResponse({ ok: false, error: 'É obrigatório manter ao menos um administrador ativo.' }, 400);
        }
      } else {
        // Não-admin só pode atualizar a própria senha
        const selfUpdate = incomingUsers.find((u) => u.id === actor.id);
        if (!selfUpdate || typeof selfUpdate.passHash !== 'string' || typeof selfUpdate.passSalt !== 'string') {
          return jsonResponse({ ok: false, error: 'Sem permissão para gerenciar outros usuários.' }, 403);
        }
        nextUsers = envelope.users.map((u) =>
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

      const nextEnvelope: CloudEnvelope = {
        ...envelope,
        rev: envelope.rev + 1,
        updatedAt: Date.now(),
        updatedBy: actor.login,
        users: nextUsers,
      };
      await writeEnvelope(nextEnvelope);

      return jsonResponse({
        ok: true,
        rev: nextEnvelope.rev,
        updatedAt: nextEnvelope.updatedAt,
        users: nextUsers.map(toPublicUser),
      });
    }

    return jsonResponse({ ok: false, error: 'Ação desconhecida.' }, 400);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erro interno de sincronização.';
    return jsonResponse({ ok: false, error: message }, 500);
  }
}
