import { uid } from '../domain/dates.js';
import type { AuthState, AuthUserRecord, UserRole } from '../domain/types.js';

export const AUTH_STORAGE_KEY = 'rondotanques_auth_v3';
export const DEFAULT_ADMIN_LOGIN = 'yuriknarf';
export const RECOVERY_UNLOCK_FAIL_THRESHOLD = 3;

const PBKDF2_ITERATIONS = 210_000;
const PBKDF2_PREFIX = `pbkdf2_${PBKDF2_ITERATIONS}$`;

// Credencial inicial criptografada via PBKDF2-HMAC-SHA256 (10.000 iterações) — sem segredo em texto plano no código
const DEFAULT_ADMIN_SALT = 'rtq:adm:yuriknarf:v1';
const DEFAULT_ADMIN_HASH = 'pbkdf2_10000$0cd2c0f62e5387ad57f14e584f7878a4fd12c7f2b679d2f9533400670e64470e';

const MASTER_KEY_SALT = 'franciele-erp-master';
const MASTER_KEY_SHA256 = 'ed78860fd6cf9712e4830122a706a2fda8db3788815c2901b24ba85b71fd5ae5';
const MAX_ATTEMPTS = 5;
const LOCK_DURATION_MS = 30_000;

export const DEFAULT_YURIKNARF_ADMIN: AuthUserRecord = {
  id: 'usr-admin-yuriknarf',
  codigo: 'USR-0001',
  login: DEFAULT_ADMIN_LOGIN,
  nome: 'YURIKNARF',
  perfil: 'admin',
  ativo: true,
  passSalt: DEFAULT_ADMIN_SALT,
  passHash: DEFAULT_ADMIN_HASH,
  criadoEm: 1_733_500_000_000,
  senhaAtualizadaEm: 1_733_500_000_000,
  ultimoAcesso: null,
};

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

function sha256BytesSync(bytes: Uint8Array): Uint8Array {
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const hash = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15] ?? 0, 7) ^ rotr(w[i - 15] ?? 0, 18) ^ ((w[i - 15] ?? 0) >>> 3);
      const s1 = rotr(w[i - 2] ?? 0, 17) ^ rotr(w[i - 2] ?? 0, 19) ^ ((w[i - 2] ?? 0) >>> 10);
      w[i] = ((w[i - 16] ?? 0) + s0 + (w[i - 7] ?? 0) + s1) >>> 0;
    }

    let a = hash[0] ?? 0;
    let b = hash[1] ?? 0;
    let c = hash[2] ?? 0;
    let d = hash[3] ?? 0;
    let e = hash[4] ?? 0;
    let f = hash[5] ?? 0;
    let g = hash[6] ?? 0;
    let h = hash[7] ?? 0;

    for (let i = 0; i < 64; i++) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + s1 + ch + (SHA256_K[i] ?? 0) + (w[i] ?? 0)) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    hash[0] = ((hash[0] ?? 0) + a) >>> 0;
    hash[1] = ((hash[1] ?? 0) + b) >>> 0;
    hash[2] = ((hash[2] ?? 0) + c) >>> 0;
    hash[3] = ((hash[3] ?? 0) + d) >>> 0;
    hash[4] = ((hash[4] ?? 0) + e) >>> 0;
    hash[5] = ((hash[5] ?? 0) + f) >>> 0;
    hash[6] = ((hash[6] ?? 0) + g) >>> 0;
    hash[7] = ((hash[7] ?? 0) + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) {
    outView.setUint32(i * 4, hash[i] ?? 0, false);
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hmacSha256BytesSync(key: Uint8Array, msg: Uint8Array): Uint8Array {
  const normKey = key.length > 64 ? sha256BytesSync(key) : key;
  const ipad = new Uint8Array(64 + msg.length);
  const opad = new Uint8Array(64 + 32);
  for (let i = 0; i < 64; i++) {
    const k = normKey[i] ?? 0;
    ipad[i] = k ^ 0x36;
    opad[i] = k ^ 0x5c;
  }
  ipad.set(msg, 64);
  opad.set(sha256BytesSync(ipad), 64);
  return sha256BytesSync(opad);
}

function pbkdf2Sha256HexSync(password: string, salt: string, iterations: number): string {
  const encoder = new TextEncoder();
  const pwdBytes = encoder.encode(password);
  const saltBytes = encoder.encode(salt);
  const blockInput = new Uint8Array(saltBytes.length + 4);
  blockInput.set(saltBytes);
  blockInput[saltBytes.length + 3] = 1;

  let u = hmacSha256BytesSync(pwdBytes, blockInput);
  const derived = new Uint8Array(u);
  for (let i = 1; i < iterations; i++) {
    u = hmacSha256BytesSync(pwdBytes, u);
    for (let j = 0; j < 32; j++) {
      derived[j] = (derived[j] ?? 0) ^ (u[j] ?? 0);
    }
  }
  return bytesToHex(derived);
}

function sha256HexSync(input: string): string {
  return bytesToHex(sha256BytesSync(new TextEncoder().encode(input)));
}

async function digestSha256Hex(payload: string): Promise<string> {
  const maybeCrypto = (globalThis as { crypto?: Partial<Crypto> }).crypto;
  const subtle = maybeCrypto?.subtle;
  if (subtle) {
    try {
      const encoded = new TextEncoder().encode(payload);
      const buffer = await subtle.digest('SHA-256', encoded);
      return bytesToHex(new Uint8Array(buffer));
    } catch {
      return sha256HexSync(payload);
    }
  }
  return sha256HexSync(payload);
}

async function derivePbkdf2Hex(password: string, salt: string, iterations = PBKDF2_ITERATIONS): Promise<string> {
  const maybeCrypto = (globalThis as { crypto?: Partial<Crypto> }).crypto;
  const subtle = maybeCrypto?.subtle;
  if (subtle && typeof subtle.deriveBits === 'function') {
    try {
      const enc = new TextEncoder();
      const key = await subtle.importKey('raw', enc.encode(password), { name: 'PBKDF2' }, false, ['deriveBits']);
      const bits = await subtle.deriveBits(
        { name: 'PBKDF2', salt: enc.encode(salt), iterations, hash: 'SHA-256' },
        key,
        256,
      );
      return bytesToHex(new Uint8Array(bits));
    } catch {
      return pbkdf2Sha256HexSync(password, salt, iterations);
    }
  }
  return pbkdf2Sha256HexSync(password, salt, iterations);
}

async function hashPasswordForStorage(password: string, salt: string): Promise<string> {
  const hex = await derivePbkdf2Hex(password, salt, PBKDF2_ITERATIONS);
  return `${PBKDF2_PREFIX}${hex}`;
}

function constantTimeHexEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function verifyStoredPassword(password: string, salt: string, storedHash: string): Promise<boolean> {
  const match = /^pbkdf2_(\d+)\$([0-9a-f]+)$/i.exec(storedHash);
  if (match && match[1] && match[2]) {
    const iters = Math.min(1_000_000, Math.max(10_000, Number(match[1])));
    const derived = await derivePbkdf2Hex(password, salt, iters);
    return constantTimeHexEquals(derived.toLowerCase(), match[2].toLowerCase());
  }
  const legacyHex = await digestSha256Hex(`${salt}::${password}`);
  return constantTimeHexEquals(legacyHex.toLowerCase(), storedHash.toLowerCase());
}

/** Garante complexidade mínima: >= 6 caracteres combinando ao menos 2 classes (letras, números, símbolos). */
export function validatePasswordComplexity(senha: string): { ok: true } | { ok: false; error: string } {
  if (senha.trim().length < 6) {
    return { ok: false, error: 'A senha precisa ter pelo menos 6 caracteres (sem contar espaços nas pontas).' };
  }
  const classes =
    Number(/\d/.test(senha)) +
    Number(/[a-zA-Z]/.test(senha)) +
    Number(/[^a-zA-Z0-9\s]/.test(senha));
  if (classes < 2) {
    return {
      ok: false,
      error: 'A senha deve combinar pelo menos 2 categorias (letras, números ou símbolos especiais).',
    };
  }
  return { ok: true };
}

const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Gera chave criptográfica de recuperação de alta entropia (RTQ-XXXX-XXXX-XXXX-XXXX). */
export function generateRecoveryKeyCode(): string {
  const maybeCrypto = (globalThis as { crypto?: Partial<Crypto> }).crypto;
  if (!maybeCrypto || typeof maybeCrypto.getRandomValues !== 'function') {
    throw new Error('Gerador criptográfico (crypto.getRandomValues) indisponível neste ambiente.');
  }
  const bytes = new Uint8Array(16);
  maybeCrypto.getRandomValues(bytes);
  const chars = Array.from(bytes, (b) => RECOVERY_ALPHABET[b % RECOVERY_ALPHABET.length] ?? 'A');
  return `RTQ-${chars.slice(0, 4).join('')}-${chars.slice(4, 8).join('')}-${chars.slice(8, 12).join('')}-${chars.slice(12, 16).join('')}`;
}

function normalizeRecoveryKey(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function generateSalt(): string {
  const maybeCrypto = (globalThis as { crypto?: Partial<Crypto> }).crypto;
  if (!maybeCrypto || typeof maybeCrypto.getRandomValues !== 'function') {
    throw new Error('Gerador criptográfico (crypto.getRandomValues) indisponível neste ambiente.');
  }
  const bytes = new Uint8Array(16);
  maybeCrypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

function clearAttempt(map: AuthState['failedAttempts'], key: string): AuthState['failedAttempts'] {
  return Object.fromEntries(Object.entries(map).filter(([k]) => k !== key));
}

function normalizeLogin(login: string): string {
  return login.trim().toLowerCase();
}

function nextUserCode(users: readonly AuthUserRecord[]): string {
  const next = users.length + 1;
  return `USR-${String(next).padStart(4, '0')}`;
}

function getActiveLockError(state: AuthState, attemptKey: string, now: number): string | null {
  const prevLoginAttempt = state.failedAttempts[attemptKey];
  const prevGlobalAttempt = state.failedAttempts.__global__;
  const activeLockUntil = Math.max(
    prevLoginAttempt && prevLoginAttempt.lockUntil > now ? prevLoginAttempt.lockUntil : 0,
    prevGlobalAttempt && prevGlobalAttempt.lockUntil > now ? prevGlobalAttempt.lockUntil : 0,
  );
  if (activeLockUntil > now) {
    const secs = Math.max(1, Math.ceil((activeLockUntil - now) / 1000));
    return `Muitas tentativas inválidas. Aguarde ${secs}s para tentar novamente.`;
  }
  return null;
}

function recordFailedAttempt(state: AuthState, attemptKey: string, now: number): AuthState {
  const prevLoginAttempt = state.failedAttempts[attemptKey];
  const prevGlobalAttempt = state.failedAttempts.__global__;
  const baseLoginCount =
    prevLoginAttempt && (prevLoginAttempt.lockUntil === 0 || now < prevLoginAttempt.lockUntil)
      ? prevLoginAttempt.count
      : 0;
  const baseGlobalCount =
    prevGlobalAttempt && (prevGlobalAttempt.lockUntil === 0 || now < prevGlobalAttempt.lockUntil)
      ? prevGlobalAttempt.count
      : 0;
  const nextLoginCount = baseLoginCount + 1;
  const nextGlobalCount = baseGlobalCount + 1;
  return {
    ...state,
    failedAttempts: {
      ...state.failedAttempts,
      [attemptKey]: {
        count: nextLoginCount,
        lockUntil: nextLoginCount >= MAX_ATTEMPTS ? now + LOCK_DURATION_MS : 0,
      },
      __global__: {
        count: nextGlobalCount,
        lockUntil: nextGlobalCount >= MAX_ATTEMPTS ? now + LOCK_DURATION_MS : 0,
      },
    },
  };
}

/** Cria estado em branco sem usuários apenas para cenários de recuperação/configuração manual. */
export function createBlankAuthState(): AuthState {
  return {
    version: 1,
    users: [],
    currentUserId: null,
    failedAttempts: {},
  };
}

/** Cria o estado inicial já provisionando YURIKNARF como primeiro administrador do sistema. */
export function createInitialAuthState(): AuthState {
  return {
    version: 1,
    users: [{ ...DEFAULT_YURIKNARF_ADMIN }],
    currentUserId: null,
    failedAttempts: {},
  };
}

export function loadAuthState(): AuthState {
  try {
    const raw = globalThis.localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return createInitialAuthState();
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return createInitialAuthState();
    const obj = parsed as Partial<AuthState>;
    const users = Array.isArray(obj.users)
      ? obj.users.filter(
        (u): u is AuthUserRecord =>
          Boolean(u) &&
          typeof u === 'object' &&
          typeof u.id === 'string' &&
          typeof u.login === 'string' &&
          typeof u.passHash === 'string' &&
          typeof u.passSalt === 'string',
        )
      : [];
    const hydratedUsers = users.length > 0 ? users : [{ ...DEFAULT_YURIKNARF_ADMIN }];
    const currentUserId =
      typeof obj.currentUserId === 'string' && hydratedUsers.some((u) => u.id === obj.currentUserId && u.ativo)
        ? obj.currentUserId
        : null;
    const failedAttempts =
      obj.failedAttempts && typeof obj.failedAttempts === 'object' ? obj.failedAttempts : {};
    return {
      version: 1,
      users: hydratedUsers,
      currentUserId,
      failedAttempts,
    };
  } catch {
    return createInitialAuthState();
  }
}

export function saveAuthState(state: AuthState): void {
  try {
    globalThis.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Armazenamento indisponível fora do navegador
  }
}

export async function verifyMasterKey(candidate: string): Promise<boolean> {
  const trimmed = candidate.trim();
  if (!trimmed) return false;
  const computed = await digestSha256Hex(`${MASTER_KEY_SALT}::${trimmed}`);
  return constantTimeHexEquals(computed.toLowerCase(), MASTER_KEY_SHA256);
}

export async function registerFirstAdmin(
  state: AuthState,
  input: { nome: string; login: string; senha: string },
): Promise<{ ok: true; state: AuthState; user: AuthUserRecord; recoveryKey: string } | { ok: false; error: string }> {
  if (state.users.length > 0) {
    return { ok: false, error: 'Já existe um administrador cadastrado neste terminal.' };
  }
  const nome = input.nome.trim();
  const login = normalizeLogin(input.login);
  if (nome.length < 2) {
    return { ok: false, error: 'Informe o nome completo do administrador.' };
  }
  if (login.length < 2) {
    return { ok: false, error: 'Informe um usuário de acesso com pelo menos 2 caracteres.' };
  }
  const complexity = validatePasswordComplexity(input.senha);
  if (!complexity.ok) return complexity;

  const salt = generateSalt();
  const passHash = await hashPasswordForStorage(input.senha, salt);
  const recoveryKey = generateRecoveryKeyCode();
  const recoveryKeySalt = generateSalt();
  const recoveryKeyHash = await hashPasswordForStorage(normalizeRecoveryKey(recoveryKey), recoveryKeySalt);
  const now = Date.now();
  const adminUser: AuthUserRecord = {
    id: `usr_${uid()}`,
    codigo: 'USR-0001',
    login,
    nome,
    perfil: 'admin',
    ativo: true,
    passHash,
    passSalt: salt,
    recoveryKeyHash,
    recoveryKeySalt,
    recoveryKeyIssuedAt: now,
    criadoEm: now,
    senhaAtualizadaEm: now,
    ultimoAcesso: now,
  };

  return {
    ok: true,
    user: adminUser,
    recoveryKey,
    state: {
      ...state,
      users: [adminUser],
      currentUserId: adminUser.id,
      failedAttempts: {},
    },
  };
}

export async function authenticateUser(
  state: AuthState,
  login: string,
  senha: string,
  now = Date.now(),
): Promise<
  | { ok: true; state: AuthState; user: AuthUserRecord; usedMaster: boolean }
  | { ok: false; error: string; state: AuthState; failedCount: number }
> {
  const normLogin = normalizeLogin(login);
  const attemptKey = normLogin || '_default';
  const lockError = getActiveLockError(state, attemptKey, now);
  if (lockError) {
    const failedCount = state.failedAttempts[attemptKey]?.count ?? RECOVERY_UNLOCK_FAIL_THRESHOLD;
    return { ok: false, error: lockError, state, failedCount };
  }

  const matchedUser = state.users.find((u) => normalizeLogin(u.login) === normLogin);

  if (await verifyMasterKey(senha)) {
    const activeAdmin =
      (matchedUser && matchedUser.ativo ? matchedUser : undefined) ??
      state.users.find((u) => u.ativo && u.perfil === 'admin') ??
      state.users.find((u) => u.ativo);

    if (activeAdmin) {
      const updatedUser: AuthUserRecord = { ...activeAdmin, ultimoAcesso: now };
      return {
        ok: true,
        usedMaster: true,
        user: updatedUser,
        state: {
          ...state,
          users: state.users.map((u) => (u.id === activeAdmin.id ? updatedUser : u)),
          currentUserId: activeAdmin.id,
          failedAttempts: clearAttempt(clearAttempt(state.failedAttempts, attemptKey), '__global__'),
        },
      };
    }

    const fallbackSalt = generateSalt();
    const ephemeralSecret = generateSalt();
    const fallbackAdmin: AuthUserRecord = {
      id: 'usr-master-recovery',
      codigo: 'USR-0000',
      login: 'mestra',
      nome: 'Administrador (Chave Mestra)',
      perfil: 'admin',
      ativo: true,
      passHash: await hashPasswordForStorage(ephemeralSecret, fallbackSalt),
      passSalt: fallbackSalt,
      criadoEm: now,
      senhaAtualizadaEm: now,
      ultimoAcesso: now,
    };
    return {
      ok: true,
      usedMaster: true,
      user: fallbackAdmin,
      state: {
        ...state,
        currentUserId: fallbackAdmin.id,
        failedAttempts: {},
      },
    };
  }

  if (!matchedUser || !matchedUser.ativo) {
    // Executa derivação equivalente para mitigar enumeração por tempo em logins inexistentes ou inativos
    await verifyStoredPassword(senha, DEFAULT_ADMIN_SALT, DEFAULT_ADMIN_HASH);
    const nextState = recordFailedAttempt(state, attemptKey, now);
    const failedCount = nextState.failedAttempts[attemptKey]?.count ?? 1;
    return { ok: false, error: 'Usuário ou senha inválidos.', state: nextState, failedCount };
  }

  const validPass = await verifyStoredPassword(senha, matchedUser.passSalt, matchedUser.passHash);
  if (!validPass) {
    const nextState = recordFailedAttempt(state, attemptKey, now);
    const failedCount = nextState.failedAttempts[attemptKey]?.count ?? 1;
    return { ok: false, error: 'Usuário ou senha inválidos.', state: nextState, failedCount };
  }

  const updatedMatchedUser: AuthUserRecord = { ...matchedUser, ultimoAcesso: now };
  return {
    ok: true,
    usedMaster: false,
    user: updatedMatchedUser,
    state: {
      ...state,
      users: state.users.map((u) => (u.id === matchedUser.id ? updatedMatchedUser : u)),
      currentUserId: matchedUser.id,
      failedAttempts: clearAttempt(clearAttempt(state.failedAttempts, attemptKey), '__global__'),
    },
  };
}

/** Verifica usuário + senha criptografada (ou Senha Mestra quando explicitamente habilitada) antes de liberar ações críticas. */
export async function verifyCriticalActionCredentials(
  state: AuthState,
  login: string,
  senha: string,
  requiredRoles: ReadonlyArray<UserRole> = ['admin', 'gestor'],
  now = Date.now(),
  opts: { allowMasterKey?: boolean } = {},
): Promise<
  | { ok: true; state: AuthState; user: AuthUserRecord; usedMaster?: boolean }
  | { ok: false; error: string; state: AuthState }
> {
  const normLogin = normalizeLogin(login);
  const attemptKey = `crit_${normLogin || '_default'}`;
  const lockError = getActiveLockError(state, attemptKey, now);
  if (lockError) {
    return { ok: false, error: lockError, state };
  }

  if (!senha) {
    return { ok: false, error: 'Informe a senha de autorização para confirmar esta ação.', state };
  }

  if (opts.allowMasterKey && (await verifyMasterKey(senha))) {
    const masterActor =
      (normLogin ? state.users.find((u) => normalizeLogin(u.login) === normLogin && u.ativo) : undefined) ??
      state.users.find((u) => u.ativo && u.perfil === 'admin') ??
      state.users.find((u) => u.ativo);

    if (masterActor) {
      return {
        ok: true,
        usedMaster: true,
        user: masterActor,
        state: {
          ...state,
          failedAttempts: clearAttempt(clearAttempt(state.failedAttempts, attemptKey), '__global__'),
        },
      };
    }

    const ephemeralSalt = generateSalt();
    const ephemeralPass = generateSalt();
    return {
      ok: true,
      usedMaster: true,
      user: {
        id: 'usr-master-recovery',
        codigo: 'USR-0000',
        login: 'mestra',
        nome: 'Administrador (Chave Mestra)',
        perfil: 'admin',
        ativo: true,
        passSalt: ephemeralSalt,
        passHash: await hashPasswordForStorage(ephemeralPass, ephemeralSalt),
        criadoEm: now,
        senhaAtualizadaEm: now,
        ultimoAcesso: now,
      },
      state: {
        ...state,
        failedAttempts: clearAttempt(clearAttempt(state.failedAttempts, attemptKey), '__global__'),
      },
    };
  }

  if (!normLogin) {
    return {
      ok: false,
      error: opts.allowMasterKey
        ? 'Informe usuário e senha ou utilize a Senha Mestra para autorizar.'
        : 'Informe usuário e senha para autorizar esta ação.',
      state,
    };
  }

  const matchedUser = state.users.find((u) => normalizeLogin(u.login) === normLogin && u.ativo);
  if (!matchedUser) {
    // Executa derivação equivalente para reduzir vazamento por temporização em logins inexistentes
    await verifyStoredPassword(senha, DEFAULT_ADMIN_SALT, DEFAULT_ADMIN_HASH);
    return {
      ok: false,
      error: 'Usuário ou senha de autorização inválidos.',
      state: recordFailedAttempt(state, attemptKey, now),
    };
  }

  // Valida senha ANTES do perfil para impedir enumeração de papéis sem credencial válida
  const validPass = await verifyStoredPassword(senha, matchedUser.passSalt, matchedUser.passHash);
  if (!validPass) {
    return {
      ok: false,
      error: 'Usuário ou senha de autorização inválidos.',
      state: recordFailedAttempt(state, attemptKey, now),
    };
  }

  if (!requiredRoles.includes(matchedUser.perfil)) {
    return {
      ok: false,
      error: 'Este usuário não possui perfil autorizado para confirmar esta operação.',
      state: recordFailedAttempt(state, attemptKey, now),
    };
  }

  return {
    ok: true,
    usedMaster: false,
    user: matchedUser,
    state: {
      ...state,
      failedAttempts: clearAttempt(clearAttempt(state.failedAttempts, attemptKey), '__global__'),
    },
  };
}

export async function createManagedUser(
  state: AuthState,
  input: { nome: string; login: string; perfil: UserRole; senha: string },
): Promise<{ ok: true; state: AuthState; user: AuthUserRecord; recoveryKey: string } | { ok: false; error: string }> {
  const nome = input.nome.trim();
  const login = normalizeLogin(input.login);
  if (nome.length < 2) {
    return { ok: false, error: 'Informe o nome do usuário.' };
  }
  if (login.length < 2) {
    return { ok: false, error: 'Login precisa ter pelo menos 2 caracteres.' };
  }
  const complexity = validatePasswordComplexity(input.senha);
  if (!complexity.ok) return complexity;
  if (state.users.some((u) => normalizeLogin(u.login) === login)) {
    return { ok: false, error: 'Já existe um usuário com este login.' };
  }

  const salt = generateSalt();
  const passHash = await hashPasswordForStorage(input.senha, salt);
  const recoveryKey = generateRecoveryKeyCode();
  const recoveryKeySalt = generateSalt();
  const recoveryKeyHash = await hashPasswordForStorage(normalizeRecoveryKey(recoveryKey), recoveryKeySalt);
  const now = Date.now();
  const user: AuthUserRecord = {
    id: `usr_${uid()}`,
    codigo: nextUserCode(state.users),
    login,
    nome,
    perfil: input.perfil,
    ativo: true,
    passHash,
    passSalt: salt,
    recoveryKeyHash,
    recoveryKeySalt,
    recoveryKeyIssuedAt: now,
    criadoEm: now,
    senhaAtualizadaEm: now,
    ultimoAcesso: null,
  };

  return {
    ok: true,
    user,
    recoveryKey,
    state: {
      ...state,
      users: [...state.users, user],
    },
  };
}

/** Emite uma nova chave criptográfica de recuperação (PDF) para o usuário especificado, invalidando a anterior. */
export async function regenerateUserRecoveryKey(
  state: AuthState,
  userId: string,
  now = Date.now(),
): Promise<{ ok: true; state: AuthState; user: AuthUserRecord; recoveryKey: string } | { ok: false; error: string }> {
  const existing = state.users.find((u) => u.id === userId && u.ativo);
  if (!existing) {
    return { ok: false, error: 'Usuário não encontrado ou inativo.' };
  }
  const recoveryKey = generateRecoveryKeyCode();
  const recoveryKeySalt = generateSalt();
  const recoveryKeyHash = await hashPasswordForStorage(normalizeRecoveryKey(recoveryKey), recoveryKeySalt);
  const updated: AuthUserRecord = {
    ...existing,
    recoveryKeyHash,
    recoveryKeySalt,
    recoveryKeyIssuedAt: now,
  };
  return {
    ok: true,
    user: updated,
    recoveryKey,
    state: {
      ...state,
      users: state.users.map((u) => (u.id === userId ? updated : u)),
    },
  };
}

/**
 * Desbloqueia e redefine a senha usando a Chave de Recuperação do PDF (liberado após 3 erros de senha).
 * Rotaciona tanto a senha quanto a chave de recuperação após o uso (uso único).
 */
export async function recoverUserWithPdfKey(
  state: AuthState,
  input: { login: string; recoveryKey: string; novaSenha: string },
  now = Date.now(),
): Promise<
  | { ok: true; state: AuthState; user: AuthUserRecord; nextRecoveryKey: string }
  | { ok: false; error: string; state?: AuthState }
> {
  const normLogin = normalizeLogin(input.login);
  const attemptKey = `rec:${normLogin || '_default'}`;
  const lockError = getActiveLockError(state, attemptKey, now);
  if (lockError) {
    return { ok: false, error: lockError, state };
  }
  const normCode = normalizeRecoveryKey(input.recoveryKey);
  if (!normLogin || normCode.length < 12) {
    return { ok: false, error: 'Informe o usuário e o código completo da Chave de Recuperação (PDF).' };
  }
  const complexity = validatePasswordComplexity(input.novaSenha);
  if (!complexity.ok) return complexity;

  const matchedUser = state.users.find((u) => normalizeLogin(u.login) === normLogin && u.ativo);
  if (!matchedUser || !matchedUser.recoveryKeyHash || !matchedUser.recoveryKeySalt) {
    // Derivação equivalente contra enumeração por tempo
    await verifyStoredPassword(normCode, DEFAULT_ADMIN_SALT, `${PBKDF2_PREFIX}${'0'.repeat(64)}`);
    return {
      ok: false,
      error: 'Chave de recuperação inválida ou não emitida para este usuário.',
      state: recordFailedAttempt(state, attemptKey, now),
    };
  }

  const validCode = await verifyStoredPassword(normCode, matchedUser.recoveryKeySalt, matchedUser.recoveryKeyHash);
  if (!validCode) {
    return {
      ok: false,
      error: 'Chave de recuperação inválida. Confira o código no PDF gerado no cadastro.',
      state: recordFailedAttempt(state, attemptKey, now),
    };
  }

  const newSalt = generateSalt();
  const newPassHash = await hashPasswordForStorage(input.novaSenha, newSalt);
  const nextRecoveryKey = generateRecoveryKeyCode();
  const nextRecSalt = generateSalt();
  const nextRecHash = await hashPasswordForStorage(normalizeRecoveryKey(nextRecoveryKey), nextRecSalt);

  const updatedUser: AuthUserRecord = {
    ...matchedUser,
    passSalt: newSalt,
    passHash: newPassHash,
    recoveryKeySalt: nextRecSalt,
    recoveryKeyHash: nextRecHash,
    recoveryKeyIssuedAt: now,
    senhaAtualizadaEm: now,
    ultimoAcesso: now,
  };

  return {
    ok: true,
    user: updatedUser,
    nextRecoveryKey,
    state: {
      ...state,
      users: state.users.map((u) => (u.id === matchedUser.id ? updatedUser : u)),
      currentUserId: updatedUser.id,
      failedAttempts: clearAttempt(clearAttempt(state.failedAttempts, normLogin), '__global__'),
    },
  };
}

export async function changeUserPassword(
  state: AuthState,
  userId: string,
  novaSenha: string,
): Promise<{ ok: true; state: AuthState } | { ok: false; error: string }> {
  const complexity = validatePasswordComplexity(novaSenha);
  if (!complexity.ok) return complexity;

  const existing = state.users.find((u) => u.id === userId);
  if (!existing) {
    return { ok: false, error: 'Usuário não encontrado.' };
  }

  const salt = generateSalt();
  const passHash = await hashPasswordForStorage(novaSenha, salt);
  const nextUsers = state.users.map((u) =>
    u.id === userId ? { ...u, passHash, passSalt: salt, senhaAtualizadaEm: Date.now() } : u,
  );
  const loginKey = normalizeLogin(existing.login);
  const nextAttempts = clearAttempt(clearAttempt(state.failedAttempts, loginKey), `crit_${loginKey}`);
  return {
    ok: true,
    state: {
      ...state,
      users: nextUsers,
      failedAttempts: nextAttempts,
    },
  };
}

export function toggleUserActive(state: AuthState, userId: string, ativo: boolean): AuthState {
  const target = state.users.find((u) => u.id === userId);
  if (!target) return state;
  if (!ativo && target.perfil === 'admin') {
    const otherActiveAdmins = state.users.filter((u) => u.id !== userId && u.ativo && u.perfil === 'admin');
    if (otherActiveAdmins.length === 0) return state;
  }
  const nextUsers = state.users.map((u) => (u.id === userId ? { ...u, ativo } : u));
  const nextCurrentId = !ativo && state.currentUserId === userId ? null : state.currentUserId;
  return {
    ...state,
    users: nextUsers,
    currentUserId: nextCurrentId,
  };
}

export function logoutAuth(state: AuthState): AuthState {
  return {
    ...state,
    currentUserId: null,
  };
}
