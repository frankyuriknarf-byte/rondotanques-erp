#!/usr/bin/env node
/**
 * Valida a integridade estrutural e a trilha de auditoria encadeada de um snapshot
 * de backup JSON do Rondotanques ERP antes do upload ou restauração.
 *
 * Uso:
 *   node scripts/verify-backup-restore.mjs <caminho-do-backup.json>
 *   node scripts/verify-backup-restore.mjs --self-test
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const EXPECTED_APP = 'rondotanques-adesivos-erp';
const EXPECTED_SCHEMA_VERSION = 6;
const GENESIS_PREV = 'GENESIS';
const REQUIRED_COLLECTIONS = [
  'clientes',
  'pedidos',
  'materiais',
  'lotes',
  'financeiro',
  'audit',
];

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Mesmo hash FNV duplo determinístico usado em apps/web/src/domain/dates.ts. */
function hashFnv(str) {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < str.length; i += 1) {
    const c = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619);
    h2 = Math.imul(h2 ^ c, 2246822507);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

function buildAuditSerialization(entry) {
  return JSON.stringify([
    entry.n,
    entry.id,
    entry.prev,
    entry.ts,
    entry.user,
    entry.acao,
    entry.entidade,
    entry.ref,
    entry.detalhe,
    entry.extra ?? null,
  ]);
}

function validateAuditChain(entries) {
  // Aceita cadeia linear estrita E forks legítimos de sync multi-dispositivo (hashes individuais íntegros
  // e prev existente em GENESIS ou em hash já visto); continua rejeitando qualquer adulteração ou órfão.
  const seenHashes = new Set([GENESIS_PREV]);
  const seenSeqs = new Set();
  let expectedPrev = GENESIS_PREV;
  let hasSyncBranch = false;

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    const position = i + 1;
    if (!isPlainObject(entry)) {
      return { ok: false, error: `Audit entry #${position} must be an object.` };
    }
    if (!Number.isInteger(entry.n) || entry.n <= 0) {
      return {
        ok: false,
        error: `Audit sequence invalid at index ${i}: expected positive integer n, got ${String(entry.n)}.`,
      };
    }
    if (typeof entry.id !== 'string' || entry.id.length === 0) {
      return { ok: false, error: `Audit entry #${position} is missing a valid string id.` };
    }
    if (typeof entry.prev !== 'string' || !seenHashes.has(entry.prev)) {
      return {
        ok: false,
        error: `Audit link broken at index ${i} (n=${entry.n}): prev="${String(entry.prev)}" not found in prior chain.`,
      };
    }
    if (typeof entry.hash !== 'string' || entry.hash.length === 0) {
      return { ok: false, error: `Audit entry #${position} is missing a valid hash.` };
    }
    const computedHash = hashFnv(buildAuditSerialization(entry));
    if (entry.hash !== computedHash) {
      return {
        ok: false,
        error: `Audit hash mismatch at n=${entry.n}: expected "${computedHash}", got "${entry.hash}".`,
      };
    }
    if (entry.n !== position || entry.prev !== expectedPrev || seenSeqs.has(entry.n)) {
      hasSyncBranch = true;
    }
    seenSeqs.add(entry.n);
    seenHashes.add(entry.hash);
    expectedPrev = entry.hash;
  }
  return { ok: true, count: entries.length, hasSyncBranch };
}

function validateCollections(state) {
  const counts = {};
  for (const name of REQUIRED_COLLECTIONS) {
    const value = state[name];
    if (!Array.isArray(value)) {
      return { ok: false, error: `Collection "state.${name}" must be an array.` };
    }
    for (let i = 0; i < value.length; i += 1) {
      const item = value[i];
      if (!isPlainObject(item) || typeof item.id !== 'string' || item.id.length === 0) {
        return {
          ok: false,
          error: `Collection "state.${name}[${i}]" must be an object with a non-empty string id.`,
        };
      }
    }
    counts[name] = value.length;
  }
  return { ok: true, counts };
}

export function validateBackupEnvelope(envelope) {
  if (!isPlainObject(envelope)) {
    return { ok: false, error: 'Backup root must be a JSON object.' };
  }
  if (envelope.app !== EXPECTED_APP) {
    return {
      ok: false,
      error: `Unexpected "app" value: expected "${EXPECTED_APP}", got "${String(envelope.app)}".`,
    };
  }
  if (envelope.v !== EXPECTED_SCHEMA_VERSION) {
    return {
      ok: false,
      error: `Unsupported envelope schema version: expected ${EXPECTED_SCHEMA_VERSION}, got ${String(envelope.v)}.`,
    };
  }
  if (!isPlainObject(envelope.state)) {
    return { ok: false, error: 'Envelope "state" field must be a non-null object.' };
  }
  if (envelope.state.v !== EXPECTED_SCHEMA_VERSION) {
    return {
      ok: false,
      error: `Unsupported state schema version: expected ${EXPECTED_SCHEMA_VERSION}, got ${String(envelope.state.v)}.`,
    };
  }
  if (!isPlainObject(envelope.state.config)) {
    return { ok: false, error: 'Backup "state.config" must be a non-null object.' };
  }

  const collectionsResult = validateCollections(envelope.state);
  if (!collectionsResult.ok) {
    return collectionsResult;
  }

  const auditResult = validateAuditChain(envelope.state.audit);
  if (!auditResult.ok) {
    return auditResult;
  }

  return {
    ok: true,
    rev: envelope.rev ?? null,
    exportado: typeof envelope.exportado === 'string' ? envelope.exportado : null,
    counts: collectionsResult.counts,
    auditCount: auditResult.count,
  };
}

export function validateBackupJsonText(jsonText) {
  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, error: `Invalid JSON: ${message}` };
  }
  return validateBackupEnvelope(parsed);
}

function makeSyntheticAuditEntry(n, prev, id, ts, acao, detalhe) {
  const base = {
    id,
    n,
    ts,
    user: 'Sistema',
    acao,
    entidade: 'sistema',
    ref: `REF-${n}`,
    detalhe,
    prev,
    extra: null,
  };
  return { ...base, hash: hashFnv(buildAuditSerialization(base)) };
}

function buildValidSyntheticEnvelope() {
  const entry1 = makeSyntheticAuditEntry(1, GENESIS_PREV, 'aud-1', 1_735_000_000_000, 'SISTEMA', 'Init');
  const entry2 = makeSyntheticAuditEntry(2, entry1.hash, 'aud-2', 1_735_000_060_000, 'PEDIDO', 'Created');
  return {
    app: EXPECTED_APP,
    v: EXPECTED_SCHEMA_VERSION,
    rev: 42,
    exportado: '2026-12-30T00:00:00.000Z',
    state: {
      v: EXPECTED_SCHEMA_VERSION,
      config: { empresa: 'Rondotanques Adesivos' },
      clientes: [{ id: 'cli-1' }],
      pedidos: [{ id: 'ped-1' }],
      materiais: [{ id: 'mat-1' }],
      lotes: [{ id: 'lot-1' }],
      financeiro: [{ id: 'fin-1' }],
      audit: [entry1, entry2],
    },
  };
}

function runSelfTest() {
  const validEnvelope = buildValidSyntheticEnvelope();
  const emptyAuditEnvelope = {
    ...validEnvelope,
    state: { ...validEnvelope.state, audit: [] },
  };
  const wrongApp = { ...validEnvelope, app: 'other-app' };
  const wrongVersion = { ...validEnvelope, v: 5 };
  const missingState = { app: EXPECTED_APP, v: EXPECTED_SCHEMA_VERSION };
  const badCollection = {
    ...validEnvelope,
    state: { ...validEnvelope.state, pedidos: 'not-an-array' },
  };
  const badAuditSeq = {
    ...validEnvelope,
    state: {
      ...validEnvelope.state,
      audit: [
        validEnvelope.state.audit[0],
        { ...validEnvelope.state.audit[1], n: 9 },
      ],
    },
  };
  const brokenAuditPrev = {
    ...validEnvelope,
    state: {
      ...validEnvelope.state,
      audit: [
        validEnvelope.state.audit[0],
        { ...validEnvelope.state.audit[1], prev: 'deadbeef00000000' },
      ],
    },
  };
  const tamperedAuditPayload = {
    ...validEnvelope,
    state: {
      ...validEnvelope.state,
      audit: [
        validEnvelope.state.audit[0],
        { ...validEnvelope.state.audit[1], detalhe: 'Tampered' },
      ],
    },
  };

  const validSyncBranchEnvelope = {
    ...validEnvelope,
    state: {
      ...validEnvelope.state,
      audit: [
        validEnvelope.state.audit[0],
        validEnvelope.state.audit[1],
        makeSyntheticAuditEntry(2, validEnvelope.state.audit[0].hash, 'aud-2-branch', 1_735_000_061_000, 'PEDIDO', 'Forked on iPhone'),
      ],
    },
  };
  const cases = [
    { name: 'valid v6 envelope with linked audit chain', input: JSON.stringify(validEnvelope), expectOk: true },
    { name: 'valid v6 envelope with multi-device sync_branch fork', input: JSON.stringify(validSyncBranchEnvelope), expectOk: true },
    { name: 'valid v6 envelope with empty audit array', input: JSON.stringify(emptyAuditEnvelope), expectOk: true },
    { name: 'rejects wrong app identifier', input: JSON.stringify(wrongApp), expectOk: false },
    { name: 'rejects unsupported schema version', input: JSON.stringify(wrongVersion), expectOk: false },
    { name: 'rejects missing state object', input: JSON.stringify(missingState), expectOk: false },
    { name: 'rejects non-array required collection', input: JSON.stringify(badCollection), expectOk: false },
    { name: 'rejects non-sequential audit n', input: JSON.stringify(badAuditSeq), expectOk: false },
    { name: 'rejects broken audit prev link', input: JSON.stringify(brokenAuditPrev), expectOk: false },
    { name: 'rejects tampered audit payload hash', input: JSON.stringify(tamperedAuditPayload), expectOk: false },
    { name: 'rejects malformed JSON', input: '{invalid json', expectOk: false },
  ];

  let failures = 0;
  for (const tc of cases) {
    const result = validateBackupJsonText(tc.input);
    const passed = result.ok === tc.expectOk;
    if (!passed) {
      failures += 1;
      console.error(`FAIL [self-test]: ${tc.name} (got ok=${String(result.ok)}, error=${result.error ?? 'none'})`);
    } else {
      console.log(`PASS [self-test]: ${tc.name}`);
    }
  }

  if (failures > 0) {
    console.error(`Self-test failed: ${failures}/${cases.length} case(s) did not match expectations.`);
    return 1;
  }
  console.log(`Self-test OK: ${cases.length}/${cases.length} cases passed.`);
  return 0;
}

function formatSummaryLine(result) {
  const parts = REQUIRED_COLLECTIONS.map((name) => `${name}=${result.counts[name]}`);
  const meta = result.rev !== null ? `rev=${String(result.rev)}, ` : '';
  return `Backup verification OK: ${meta}${parts.join(', ')}, auditChain=valid(${result.auditCount})`;
}

function main(argv) {
  const target = argv[2];
  if (!target) {
    console.error('Usage: node scripts/verify-backup-restore.mjs <backup.json | --self-test>');
    return 1;
  }
  if (target === '--self-test') {
    return runSelfTest();
  }

  const resolvedPath = resolve(target);
  let jsonText;
  try {
    jsonText = readFileSync(resolvedPath, 'utf8');
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`Backup verification FAILED: unable to read "${resolvedPath}": ${message}`);
    return 1;
  }

  const result = validateBackupJsonText(jsonText);
  if (!result.ok) {
    console.error(`Backup verification FAILED: ${result.error}`);
    return 1;
  }

  console.log(formatSummaryLine(result));
  return 0;
}

const isDirectExecution =
  typeof process.argv[1] === 'string' && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  process.exit(main(process.argv));
}
