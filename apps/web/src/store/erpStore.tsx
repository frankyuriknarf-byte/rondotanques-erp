import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ackAlert, computeAlerts, snoozeAlert } from '../domain/alerts.js';
import { hasValidAppendOnlyAuditPrefix, isOrderApprovedForPayment } from '../domain/audit.js';
import { calcItem } from '../domain/calc.js';
import { addDaysIso, todayIso, uid } from '../domain/dates.js';
import { findDuplicateNf } from '../domain/duplicateCheck.js';
import { inactivateOrDeleteEntity, type InactivateOrDeleteInput } from '../domain/inactivation.js';
import { formatBrl, parseDecimal } from '../domain/money.js';
import { validateSettlementProof } from '../domain/pix.js';
import { createBlankDb } from '../domain/seed.js';
import {
  deductOrderMaterialsFromStock,
  registerCoilLotInDb,
  type RegisterCoilLotInput,
} from '../domain/stockService.js';
import type {
  Asset,
  Client,
  CompanyConfig,
  DeliveryType,
  ErpDatabase,
  FinancialEntry,
  InvoiceAttachmentMeta,
  Material,
  Order,
  OrderAttachment,
  OrderAuthorizer,
  PaymentModality,
  Product,
  PurchaseOrder,
  ServiceMaterialSpec,
  StockLot,
  Supplier,
  TeamMember,
  Vehicle,
} from '../domain/types.js';
import {
  appendAudit,
  approveOrder,
  autoSettleOrderPayment,
  backOrderPhase,
  cancelFinancialEntry,
  cancelOrder,
  cancelOrderWithReversal,
  changeOrderPaymentMethod,
  concludeOrder,
  consumeOrderLot,
  deleteVehicleInDb,
  inspectOrder,
  loseOrder,
  parkOrder,
  pauseOrder,
  reassignOrderItemVehicle,
  receivePurchaseOrder,
  reopenOrder,
  resumeOrder,
  reverseFinancialEntry,
  reviveOrder,
  scheduleOrderDelivery,
  sendOrderToQuality,
  setOrderProdStage,
  settleFinancialEntry,
  supplementOrderInExecution,
  takeSeriesNumber,
  transferVehicleOwner,
  updateOrderDates,
  type CancelFinancialEntryOptions,
  type OrderSupplementPayload,
} from '../domain/workflow.js';
import {
  deleteAttachmentPayload,
  loadAttachmentPayload,
  prepareOrderAttachment,
  saveAttachmentPayload,
  triggerAttachmentDownload,
} from './attachmentsStore.js';
import { useAuthSession } from './useAuthSession.js';
import {
  SCHEMA_VERSION,
  cloneDb,
  isValidDbSnapshot,
  loadInitialDb,
  migrateDbSnapshot,
  normalizeLegacyCompany,
  parseBackupEnvelope,
  persistDb,
} from './persistence.js';
import {
  cloudPull,
  cloudPushDb,
  getCloudDirty,
  getCloudToken,
  getStoredCloudRev,
  MAX_CLOUD_PUSH_RETRIES,
  setCloudDirty,
  SYNC_ENDPOINT,
  type CloudSyncStatus,
} from './cloudSync.js';
import { mergeErpDatabases } from './cloudMerge.js';
import type { ErpContextValue, SaveOrderInput, ToastMessage } from './storeTypes.js';

export type { ErpContextValue, SaveOrderInput, ToastMessage } from './storeTypes.js';

const ErpContext = createContext<ErpContextValue | null>(null);

export const ErpProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [db, setDb] = useState<ErpDatabase>(() => loadInitialDb());
  const dbRef = useRef<ErpDatabase>(db);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [syncStatus, setSyncStatus] = useState<CloudSyncStatus>(() => (getCloudToken() ? 'synced' : 'idle'));
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const timersRef = useRef<Map<string, number>>(new Map());
  const storageErrorShownRef = useRef(false);
  const cloudRevRef = useRef<number>(getStoredCloudRev());
  const pushTimerRef = useRef<number | null>(null);
  const pushInFlightRef = useRef<boolean>(false);
  const pendingPushRef = useRef<boolean>(false);
  const applyCloudUsersRef = useRef<(users: readonly import('../domain/types.js').ErpUser[]) => void>(() => undefined);
  const forceLogoutRevokedRef = useRef<(customMessage?: string) => void>(() => undefined);

  const dismissToast = useCallback((id: string) => {
    const t = timersRef.current.get(id);
    if (t) {
      window.clearTimeout(t);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((x) => x.id !== id));
  }, []);

  const notify = useCallback(
    (text: string, tone: ToastMessage['tone'] = 'ok') => {
      const id = uid();
      setToasts((prev) => [...prev.slice(-3), { id, text, tone }]);
      const timer = window.setTimeout(() => dismissToast(id), 3800);
      timersRef.current.set(id, timer);
    },
    [dismissToast],
  );

  useEffect(() => {
    dbRef.current = db;
    const saved = persistDb(db);
    if (!saved.ok && !storageErrorShownRef.current) {
      storageErrorShownRef.current = true;
      notify(`Erro ao salvar localmente: ${saved.error}`, 'error');
    } else if (saved.ok) {
      storageErrorShownRef.current = false;
    }
  }, [db, notify]);

  const applyRemoteSnapshot = useCallback((remoteDb: unknown, rev: number, updatedAt: number) => {
    setLastSyncedAt(updatedAt);
    if (!remoteDb) {
      cloudRevRef.current = rev;
      return;
    }
    const migrated = migrateDbSnapshot(remoteDb);
    if (isValidDbSnapshot(migrated)) {
      const normalized = normalizeLegacyCompany(migrated);
      const saved = persistDb(normalized);
      if (saved.ok) {
        cloudRevRef.current = rev;
        dbRef.current = normalized;
        setDb(normalized);
      } else if (!storageErrorShownRef.current) {
        storageErrorShownRef.current = true;
        notify(`Falha ao persistir base da nuvem: ${saved.error}`, 'error');
      }
    }
  }, [notify]);

  const waitConflictBackoff = (): Promise<void> => {
    const delayMs = 150 + Math.floor(Math.random() * 301);
    return new Promise((resolve) => {
      window.setTimeout(resolve, delayMs);
    });
  };

  const flushCloudPush = useCallback(async () => {
    if (!getCloudToken()) return;
    if (pushInFlightRef.current) {
      pendingPushRef.current = true;
      return;
    }
    pushInFlightRef.current = true;
    setSyncStatus('syncing');
    try {
      let attempt = 0;
      let mergedWithRemote = false;

      while (attempt < MAX_CLOUD_PUSH_RETRIES) {
        const snapshotToPush = dbRef.current;
        const res = await cloudPushDb(cloudRevRef.current, snapshotToPush);
        if (res.ok) {
          cloudRevRef.current = res.rev;
          setLastSyncedAt(res.updatedAt);
          if (dbRef.current !== snapshotToPush) {
            pendingPushRef.current = true;
          } else if (!pendingPushRef.current && pushTimerRef.current === null) {
            setCloudDirty(false);
            setSyncStatus('synced');
          }
          if (mergedWithRemote) {
            notify('Base mesclada com alterações de outro dispositivo.', 'info');
          }
          return;
        }
        if (res.revoked) {
          setSyncStatus('offline');
          forceLogoutRevokedRef.current();
          return;
        }
        if (res.conflict) {
          if (res.users && res.users.length > 0) {
            applyCloudUsersRef.current(res.users);
          }
          const conflictRev = res.rev ?? cloudRevRef.current;
          cloudRevRef.current = conflictRev;
          if (res.updatedAt) {
            setLastSyncedAt(res.updatedAt);
          }
          const migratedRemote = res.db ? migrateDbSnapshot(res.db) : null;
          if (migratedRemote && isValidDbSnapshot(migratedRemote)) {
            const merged = normalizeLegacyCompany(mergeErpDatabases(migratedRemote, dbRef.current));
            dbRef.current = merged;
            setDb(merged);
            mergedWithRemote = true;
          }
          attempt += 1;
          if (attempt < MAX_CLOUD_PUSH_RETRIES) {
            await waitConflictBackoff();
            continue;
          }
          // Mantém alterações locais pendentes para retry no próximo ciclo em vez de sobrescrever
          setCloudDirty(true);
          setSyncStatus('offline');
          return;
        }
        if (res.unavailable) {
          setCloudDirty(true);
          setSyncStatus('offline');
          return;
        }
        setCloudDirty(true);
        setSyncStatus('error');
        return;
      }
    } finally {
      pushInFlightRef.current = false;
      if (pendingPushRef.current) {
        pendingPushRef.current = false;
        void flushCloudPush();
      }
    }
  }, [notify]);

  const scheduleCloudPush = useCallback(() => {
    if (!getCloudToken()) return;
    setCloudDirty(true);
    if (pushTimerRef.current !== null) {
      window.clearTimeout(pushTimerRef.current);
    }
    pushTimerRef.current = window.setTimeout(() => {
      pushTimerRef.current = null;
      void flushCloudPush();
    }, 300);
  }, [flushCloudPush]);

  const syncNow = useCallback(async () => {
    if (pushInFlightRef.current) return;
    if (!getCloudToken()) {
      if (typeof window !== 'undefined' && typeof fetch === 'function') {
        try {
          const probe = await fetch(SYNC_ENDPOINT, { method: 'GET', cache: 'no-store' });
          if (probe.status === 401) {
            forceLogoutRevokedRef.current(
              'Sincronização em nuvem ativa: entre novamente neste dispositivo para conectar com os demais.',
            );
          }
        } catch {
          setSyncStatus('offline');
        }
      }
      return;
    }
    setSyncStatus((prev) => (prev === 'offline' ? 'syncing' : prev));
    const res = await cloudPull(cloudRevRef.current);
    if (res.ok) {
      setLastSyncedAt(res.updatedAt);
      const hasLocalPending = pushTimerRef.current !== null || getCloudDirty();
      if (res.changed) {
        if (res.users && res.users.length > 0) {
          applyCloudUsersRef.current(res.users);
        }
        if (hasLocalPending) {
          cloudRevRef.current = res.rev;
          const migratedRemote = res.db ? migrateDbSnapshot(res.db) : null;
          if (migratedRemote && isValidDbSnapshot(migratedRemote)) {
            const merged = normalizeLegacyCompany(mergeErpDatabases(migratedRemote, dbRef.current));
            dbRef.current = merged;
            setDb(merged);
          }
          if (pushTimerRef.current !== null) {
            window.clearTimeout(pushTimerRef.current);
            pushTimerRef.current = null;
          }
          await flushCloudPush();
          return;
        }
        applyRemoteSnapshot(res.db, res.rev, res.updatedAt);
        setSyncStatus('synced');
        return;
      }
      if (hasLocalPending) {
        if (pushTimerRef.current !== null) {
          window.clearTimeout(pushTimerRef.current);
          pushTimerRef.current = null;
        }
        await flushCloudPush();
        return;
      }
      cloudRevRef.current = Math.max(cloudRevRef.current, res.rev);
      setSyncStatus('synced');
    } else if (res.revoked) {
      setSyncStatus('offline');
      forceLogoutRevokedRef.current();
    } else if (res.unavailable) {
      setSyncStatus('offline');
    } else {
      setSyncStatus('error');
    }
  }, [applyRemoteSnapshot, flushCloudPush]);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach((t) => window.clearTimeout(t));
      timers.clear();
      if (pushTimerRef.current !== null) {
        window.clearTimeout(pushTimerRef.current);
      }
    };
  }, []);

  const mutate = useCallback(<T,>(fn: (draft: ErpDatabase) => T): T => {
    const prevAudit = dbRef.current.audit;
    const next = cloneDb(dbRef.current);
    const result = fn(next);
    if (!hasValidAppendOnlyAuditPrefix(prevAudit, next.audit)) {
      const safe = cloneDb(dbRef.current);
      appendAudit(
        safe,
        'AUDITORIA_PROTEGIDA',
        'auditoria',
        `LEN:${prevAudit.length}`,
        'Tentativa bloqueada de apagar, reordenar ou adulterar registros de auditoria.',
        'Sistema',
      );
      dbRef.current = safe;
      setDb(safe);
      if (getCloudToken()) setCloudDirty(true);
      scheduleCloudPush();
      return { ok: false as const, error: 'Auditoria é inapagável e protegida contra adulteração.' } as T;
    }
    if (typeof result === 'object' && result !== null && 'ok' in result && (result as { ok: unknown }).ok === false) {
      return result;
    }
    dbRef.current = next;
    setDb(next);
    if (getCloudToken()) setCloudDirty(true);
    scheduleCloudPush();
    return result;
  }, [scheduleCloudPush]);

  const authCloudHooks = useMemo(
    () => ({
      getDb: () => dbRef.current,
      onCloudHydrate: (remoteDb: unknown, rev: number, updatedAt: number) => {
        applyRemoteSnapshot(remoteDb, rev, updatedAt);
        setSyncStatus('synced');
      },
      onCloudRevUpdate: (rev: number, updatedAt: number) => {
        cloudRevRef.current = rev;
        setLastSyncedAt(updatedAt);
        setSyncStatus('synced');
      },
    }),
    [applyRemoteSnapshot],
  );

  const alerts = useMemo(() => computeAlerts(db), [db]);
  const {
    user,
    users,
    authUsers,
    isAuthenticated,
    needsFirstSetup,
    switchUser,
    registerFirstUser,
    login,
    recoverWithPdfKey,
    logout,
    addUser,
    regenerateRecoveryKey,
    updateUserPassword,
    toggleUserStatus,
    authorizeAction,
    applyCloudUsers,
    forceLogoutRevoked,
  } = useAuthSession(mutate, notify, authCloudHooks);

  useEffect(() => {
    applyCloudUsersRef.current = applyCloudUsers;
    forceLogoutRevokedRef.current = forceLogoutRevoked;
  }, [applyCloudUsers, forceLogoutRevoked]);

  // Garante que dispositivos com sessão local antiga se conectem à nuvem em vez de ficarem isolados
  useEffect(() => {
    if (!isAuthenticated || getCloudToken()) return;
    if (typeof window === 'undefined' || typeof fetch !== 'function') return;
    const proto = window.location.protocol;
    if (proto !== 'http:' && proto !== 'https:') return;
    let cancelled = false;
    void fetch(SYNC_ENDPOINT, { method: 'GET', cache: 'no-store' })
      .then((res) => {
        if (!cancelled && res.status === 401) {
          forceLogoutRevokedRef.current(
            'Sincronização em nuvem ativa: entre novamente neste dispositivo para conectar com os demais.',
          );
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated]);

  useEffect(() => {
    if (!isAuthenticated || !getCloudToken()) return;
    void syncNow();
    const interval = window.setInterval(() => {
      if (typeof document === 'undefined' || !document.hidden) {
        void syncNow();
      }
    }, 2500);
    const onWake = () => {
      if (typeof document === 'undefined' || !document.hidden) {
        void syncNow();
      }
    };
    window.addEventListener('focus', onWake);
    window.addEventListener('online', onWake);
    document.addEventListener('visibilitychange', onWake);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', onWake);
      window.removeEventListener('online', onWake);
      document.removeEventListener('visibilitychange', onWake);
    };
  }, [isAuthenticated, syncNow]);

  const saveOrder = useCallback(
    (input: SaveOrderInput): Order => {
      let blockedError = '';
      const saved = mutate((draft) => {
        const cleanItems = input.itens.map((it) => calcItem(it, draft));
        if (input.id) {
          const existing = draft.pedidos.find((p) => p.id === input.id);
          if (existing) {
            if (existing.fase !== 'orcamento' || existing.postExecutionLockedAt) {
              blockedError = 'Orçamento aprovado ou bloqueado pós-execução não pode ser editado diretamente.';
              return existing;
            }
            Object.assign(existing, {
              clienteId: input.clienteId,
              veiculoIds: input.veiculoIds,
              itens: cleanItems,
              desconto: parseDecimal(input.desconto),
              freteCents: input.freteCents,
              condicao: input.condicao,
              ...(input.modalidade ? { modalidade: input.modalidade } : {}),
              ...(input.parcelasTotal ? { parcelasTotal: input.parcelasTotal } : {}),
              ...(input.formaPagamento !== undefined ? { formaPagamento: input.formaPagamento } : {}),
              prazoDias: input.prazoDias,
              ...(input.expectativaEntrega !== undefined ? { expectativaEntrega: input.expectativaEntrega } : {}),
              validade: input.validade,
              entregaTipo: input.entregaTipo,
              prioridade: input.prioridade,
              obs: input.obs,
            });
            existing.historico.push({ ts: Date.now(), fase: existing.fase, acao: 'Orçamento atualizado', user: user.nome, tipo: '' });
            appendAudit(draft, 'EDITAR', 'pedido', existing.codigo, 'Itens/condições atualizados', user.nome, Date.now(), { refId: existing.id });
            return existing;
          }
        }
        const order: Order = {
          id: uid(),
          codigo: '',
          clienteId: input.clienteId,
          veiculoIds: input.veiculoIds,
          itens: cleanItems,
          desconto: parseDecimal(input.desconto),
          freteCents: input.freteCents,
          condicao: input.condicao,
          ...(input.modalidade ? { modalidade: input.modalidade } : {}),
          ...(input.parcelasTotal ? { parcelasTotal: input.parcelasTotal } : {}),
          formaPagamento: input.formaPagamento ?? '',
          prazoDias: input.prazoDias,
          expectativaEntrega: input.expectativaEntrega ?? null,
          validade: input.validade || addDaysIso(todayIso(), draft.config.validadeOrc),
          entregaTipo: input.entregaTipo,
          prioridade: input.prioridade,
          obs: input.obs,
          fase: 'orcamento',
          prodEtapa: 0,
          enviado: false,
          criado: Date.now(),
          vendedor: user.nome,
          retrabalhos: 0,
          historico: [{ ts: Date.now(), fase: 'orcamento', acao: 'Orçamento criado', user: user.nome, tipo: '' }],
          consumos: [],
          inspecoes: [],
        };
        takeSeriesNumber(draft, 'orc', order, user.nome);
        draft.pedidos.push(order);
        appendAudit(draft, 'CRIAR', 'pedido', order.codigo, 'Novo orçamento', user.nome, Date.now(), { refId: order.id });
        return order;
      });
      if (blockedError) {
        notify(blockedError, 'error');
      } else {
        notify(`Orçamento ${saved.codigo} salvo`);
      }
      return saved;
    },
    [mutate, notify, user.nome],
  );

  const approve = useCallback(
    (
      orderId: string,
      opts: {
        condicao?: Order['condicao'];
        modalidade?: PaymentModality;
        parcelasTotal?: number;
        formaPagamento?: string;
        prazoDias?: number;
        prazo?: string;
        expectativaEntrega?: string | null;
        entregaTipo?: DeliveryType;
        descontarEstoque?: boolean;
        allowDeficit?: boolean;
        autorizador?: OrderAuthorizer;
        avulsoSpecsByItemId?: Record<string, ServiceMaterialSpec[]>;
        semConsumoMaterial?: boolean;
      } = {},
    ) => {
      const { prazo, expectativaEntrega, ...restOpts } = opts;
      const workflowOpts = {
        ...restOpts,
        ...(prazo ? { prazoData: prazo } : {}),
        ...(expectativaEntrega !== undefined ? { expectativaEntrega: expectativaEntrega ?? '' } : {}),
      };
      const result = mutate((draft) => approveOrder(draft, orderId, workflowOpts, user.nome));
      if (!result.ok) {
        notify(result.error, 'error');
        return false;
      }
      notify('Orçamento aprovado e enviado para execução');
      return true;
    },
    [mutate, notify, user.nome],
  );

  const supplementOrder = useCallback(
    (orderId: string, payload: OrderSupplementPayload) => {
      if (!isAuthenticated || user.perfil === 'operador') {
        const msg = 'Perfil operador não possui permissão para aplicar suplemento em execução.';
        notify(msg, 'error');
        return { ok: false as const, error: msg };
      }
      const res = mutate((draft) => supplementOrderInExecution(draft, orderId, payload, user.nome));
      if (!res.ok) {
        notify(res.error, 'error');
        return res;
      }
      notify(`Suplemento aplicado em execução · Total ${formatBrl(res.newTotalCents)}`);
      return res;
    },
    [isAuthenticated, mutate, notify, user.nome, user.perfil],
  );

  const setStage = useCallback((orderId: string, etapa: number) => {
    mutate((draft) => setOrderProdStage(draft, orderId, etapa, user.nome));
  }, [mutate, user.nome]);

  const toQuality = useCallback((orderId: string) => {
    const res = mutate((draft) => {
      const p = draft.pedidos.find((x) => x.id === orderId);
      if (!p) return { ok: false as const, error: 'Pedido não encontrado.' };
      const qRes = sendOrderToQuality(draft, orderId, user.nome);
      if (qRes.ok) p.prodEtapa = 2;
      return qRes;
    });
    if (!res.ok) {
      notify(res.error, 'error');
      return;
    }
    notify('Pedido enviado para qualidade');
  }, [mutate, notify, user.nome]);

  const inspect = useCallback(
    (orderId: string, data: { leitura?: number | string; checklist: boolean[]; obs?: string; aprovado: boolean }) => {
      const ok = mutate((draft) => inspectOrder(draft, orderId, data, user.nome));
      notify(ok ? 'Qualidade aprovada — pronto para entrega' : 'Qualidade reprovada — retornou para execução', ok ? 'ok' : 'error');
      return ok;
    },
    [mutate, notify, user.nome],
  );

  const scheduleDelivery = useCallback(
    (orderId: string, data: { tipo: DeliveryType; data: string; hora?: string; responsavel?: string; endereco?: string }) => {
      mutate((draft) => scheduleOrderDelivery(draft, orderId, data, user.nome));
      notify('Entrega agendada');
    },
    [mutate, notify, user.nome],
  );

  const conclude = useCallback(
    (orderId: string, data: { recebedor: string; recebedorDoc?: string; checklist: boolean[]; obs?: string }) => {
      const res = mutate((draft) => concludeOrder(draft, orderId, data, user.nome));
      if (!res.ok) {
        notify(res.error, 'error');
        return;
      }
      notify('Entrega concluída e garantia emitida');
    },
    [mutate, notify, user.nome],
  );

  const pause = useCallback((orderId: string, motivo: string) => {
    mutate((draft) => pauseOrder(draft, orderId, motivo, user.nome));
    notify('Pedido pausado', 'info');
  }, [mutate, notify, user.nome]);

  const resume = useCallback((orderId: string) => {
    mutate((draft) => resumeOrder(draft, orderId, user.nome));
    notify('Pedido retomado');
  }, [mutate, notify, user.nome]);

  const park = useCallback((orderId: string, motivo: string) => {
    mutate((draft) => parkOrder(draft, orderId, motivo, user.nome));
    notify('Movido para não avançados', 'info');
  }, [mutate, notify, user.nome]);

  const revive = useCallback((orderId: string) => {
    if (user.perfil === 'operador') {
      notify('Apenas gestores ou administradores podem reativar pedidos.', 'error');
      return;
    }
    const res = mutate((draft) => reviveOrder(draft, orderId, user.nome));
    if (!res.ok) {
      notify(res.error, 'error');
      return;
    }
    notify('Orçamento reativado');
  }, [mutate, notify, user.nome, user.perfil]);

  const lose = useCallback((orderId: string, motivo: string) => {
    mutate((draft) => loseOrder(draft, orderId, motivo, user.nome));
    notify('Orçamento marcado como recusado', 'info');
  }, [mutate, notify, user.nome]);

  const cancel = useCallback((orderId: string, motivo: string) => {
    if (user.perfil === 'operador') {
      notify('Apenas gestores ou administradores podem cancelar pedidos.', 'error');
      return false;
    }
    const res = mutate((draft) => cancelOrder(draft, orderId, motivo, user.nome));
    if (!res.ok) {
      notify(res.error, 'error');
      return false;
    }
    notify('Pedido cancelado', 'info');
    return true;
  }, [mutate, notify, user.nome, user.perfil]);

  const reopen = useCallback((orderId: string, motivo: string) => {
    if (user.perfil === 'operador') {
      notify('Apenas gestores ou administradores podem reabrir pedidos.', 'error');
      return false;
    }
    const res = mutate((draft) => reopenOrder(draft, orderId, motivo, user.nome));
    if (!res.ok) {
      notify(res.error, 'error');
      return false;
    }
    notify('Pedido reaberto como orçamento', 'info');
    return true;
  }, [mutate, notify, user.nome, user.perfil]);

  const changeOrderPayment = useCallback(
    (
      orderId: string,
      condicao: Order['condicao'],
      formaPagamento: string,
      masterAuthorized = false,
      opts?: { modalidade?: PaymentModality; parcelasTotal?: number },
    ) => {
      if (!isAuthenticated || user.perfil === 'operador') {
        notify('Apenas gestores ou administradores autenticados podem alterar pagamentos.', 'error');
        return false;
      }
      const res = mutate((draft) =>
        changeOrderPaymentMethod(draft, orderId, condicao, formaPagamento, masterAuthorized, user.nome, Date.now(), opts),
      );
      if (!res.ok) {
        notify(res.error, 'error');
        return false;
      }
      notify('Forma de pagamento atualizada com autorização');
      return true;
    },
    [isAuthenticated, mutate, notify, user.nome, user.perfil],
  );

  const autoSettleOrder = useCallback(
    (orderId: string, forma: string, proofRef = '', entryId?: string) => {
      if (!isAuthenticated || user.perfil === 'operador') {
        notify('Perfil operador não possui permissão para confirmar liquidação financeira.', 'error');
        return false;
      }
      const res = mutate((draft) => autoSettleOrderPayment(draft, orderId, forma, proofRef, user.nome, Date.now(), entryId));
      if (!res.ok) {
        notify(res.error, 'error');
        return false;
      }
      notify(`Baixa automática realizada (${formatBrl(res.settledCents)}) — Pagamento já executado`);
      return true;
    },
    [isAuthenticated, mutate, notify, user.nome, user.perfil],
  );

  const updateOrderDeadline = useCallback(
    (orderId: string, prazo: string, expectativaEntrega: string | null, motivo = '') => {
      const res = mutate((draft) => updateOrderDates(draft, orderId, prazo, expectativaEntrega, motivo, user.nome));
      if (!res.ok) {
        notify(res.error, 'error');
        return false;
      }
      notify('Prazo combinado atualizado');
      return true;
    },
    [mutate, notify, user.nome],
  );

  const cancelWithReversal = useCallback(
    (orderId: string, motivo: string) => {
      if (user.perfil === 'operador') {
        notify('Apenas gestores ou administradores podem cancelar pedidos.', 'error');
        return false;
      }
      const res = mutate((draft) => cancelOrderWithReversal(draft, orderId, motivo, user.nome));
      if (!res.ok) {
        notify(res.error, 'error');
        return false;
      }
      notify(
        res.reversedCents > 0
          ? `Recebimentos (${formatBrl(res.reversedCents)}) estornados e pedido cancelado`
          : 'Pedido cancelado',
        'info',
      );
      return true;
    },
    [mutate, notify, user.nome, user.perfil],
  );

  const backPhase = useCallback((orderId: string, fase: Order['fase'], motivo: string) => {
    if (!isAuthenticated || user.perfil === 'operador') {
      notify('Apenas gestores ou administradores podem retornar ordens de fase.', 'error');
      return;
    }
    const res = mutate((draft) => backOrderPhase(draft, orderId, fase, motivo, user.nome));
    if (!res.ok) {
      notify(res.error, 'error');
      return;
    }
    notify('Pedido retornado', 'info');
  }, [isAuthenticated, mutate, notify, user.nome, user.perfil]);

  const consumeLot = useCallback((orderId: string, loteId: string, qtd: number | string, obs = '') => {
    const res = mutate((draft) => consumeOrderLot(draft, orderId, loteId, qtd, obs, user.nome));
    if (!res.ok) {
      notify(res.error, 'error');
      return false;
    }
    notify('Material registrado no pedido');
    return true;
  }, [mutate, notify, user.nome]);

  const deductOrderMaterials = useCallback((orderId: string) => {
    const res = mutate((draft) =>
      deductOrderMaterialsFromStock(draft, orderId, user.nome, Date.now(), { allowDeficit: true }),
    );
    if (!res.ok) {
      notify(res.error, 'error');
      return false;
    }
    notify(
      res.deficitCount > 0
        ? `${res.consumedCount} baixa(s) + ${res.deficitCount} déficit(s) registrado(s) p/ compra`
        : `Cores descontadas do estoque (${res.consumedCount} baixa(s) · ${formatBrl(res.totalDeductedCostCents)})`,
    );
    return true;
  }, [mutate, notify, user.nome]);

  const registerCoilLot = useCallback((input: RegisterCoilLotInput) => {
    const res = mutate((draft) =>
      registerCoilLotInDb(
        draft,
        input.allowDuplicateNfAuthorized ? { ...input, duplicateAuthorizedBy: input.duplicateAuthorizedBy ?? user.nome } : input,
        user.nome,
      ),
    );
    if (!res.ok) {
      notify(res.error, 'error');
      return false;
    }
    notify(`Bobina ${res.lot.lote} registrada no estoque (${formatBrl(res.lot.valorPagoCents ?? 0)})`);
    return true;
  }, [mutate, notify, user.nome]);

  const attachNf = useCallback((orderId: string, nf: NonNullable<Order['nf']>, dupAuth?: { authorizedBy: string }): boolean => {
    const dup = findDuplicateNf(dbRef.current, nf.numero, {
      scope: 'saida',
      excludeOrderId: orderId,
      ...(nf.chave ? { chaveNfe: nf.chave } : {}),
    });
    if (dup && !dupAuth) {
      notify(`Nota fiscal duplicada: ${dup.detalhe}. Autorização administrativa necessária.`, 'error');
      return false;
    }
    mutate((draft) => {
      const p = draft.pedidos.find((x) => x.id === orderId);
      if (!p) return;
      p.nf = nf;
      p.historico.push({ ts: Date.now(), fase: p.fase, acao: `Nota fiscal anexada (${nf.modelo} ${nf.numero})`, user: user.nome, tipo: 'ok' });
      appendAudit(draft, 'NOTA_FISCAL', 'pedido', p.codigo, `${nf.modelo} ${nf.numero}`, user.nome, Date.now(), { refId: p.id });
      if (dup && dupAuth) {
        appendAudit(
          draft,
          'DUPLICIDADE_AUTORIZADA',
          'pedido',
          p.codigo,
          `NF duplicada ${nf.numero} autorizada por ${dupAuth.authorizedBy} · ${dup.detalhe}`,
          dupAuth.authorizedBy,
          Date.now(),
          { refId: p.id, anteriorRef: dup.refCodigo },
        );
      }
    });
    notify(`Nota fiscal ${nf.numero} vinculada`);
    return true;
  }, [mutate, notify, user.nome]);

  const addOrderAttachments = useCallback(
    async (
      orderId: string,
      files: File[],
      categoria?: import('../domain/types.js').AttachmentCategory,
    ): Promise<number> => {
      if (!dbRef.current.pedidos.some((x) => x.id === orderId)) {
        notify('Pedido não encontrado para anexar arquivos.', 'error');
        return 0;
      }
      let addedCount = 0;
      const prepared: OrderAttachment[] = [];
      for (const file of files) {
        const res = await prepareOrderAttachment(file, user.nome);
        if (!res.ok) {
          notify(res.error, 'error');
          continue;
        }
        const savedOk = await saveAttachmentPayload(res.meta.id, res.dataUrl);
        if (!savedOk) {
          notify(`Espaço local insuficiente para gravar "${file.name}".`, 'error');
          continue;
        }
        prepared.push(categoria ? { ...res.meta, categoria } : res.meta);
        addedCount++;
      }
      if (prepared.length > 0) {
        const attached = mutate((draft) => {
          const p = draft.pedidos.find((x) => x.id === orderId);
          if (!p) return false;
          p.arquivos = [...(p.arquivos ?? []), ...prepared];
          p.historico.push({
            ts: Date.now(),
            fase: p.fase,
            acao: `${prepared.length} arquivo(s) anexado(s)`,
            user: user.nome,
            tipo: '',
          });
          appendAudit(
            draft,
            'ANEXO',
            'pedido',
            p.codigo,
            prepared.map((a) => a.nome).join(', '),
            user.nome,
            Date.now(),
            { refId: p.id },
          );
          return true;
        });
        if (attached) {
          notify(`${addedCount} arquivo(s) anexado(s) ao pedido`);
          return addedCount;
        }
        for (const meta of prepared) {
          void deleteAttachmentPayload(meta.id);
        }
        notify('Pedido removido antes da gravação dos anexos.', 'error');
        return 0;
      }
      return addedCount;
    },
    [mutate, notify, user.nome],
  );

  const removeOrderAttachment = useCallback(
    async (orderId: string, attachmentId: string): Promise<void> => {
      if (!isAuthenticated || user.perfil === 'operador') {
        notify('Apenas gestores ou administradores podem remover anexos.', 'error');
        return;
      }
      const removed = mutate((draft) => {
        const p = draft.pedidos.find((x) => x.id === orderId);
        if (!p || !p.arquivos) return false;
        const target = p.arquivos.find((a) => a.id === attachmentId);
        if (!target) return false;
        p.arquivos = p.arquivos.filter((a) => a.id !== attachmentId);
        appendAudit(draft, 'REMOVER_ANEXO', 'pedido', p.codigo, target.nome, user.nome, Date.now(), { refId: p.id });
        return true;
      });
      if (removed) {
        await deleteAttachmentPayload(attachmentId);
      }
      notify('Anexo removido', 'info');
    },
    [isAuthenticated, mutate, notify, user.nome, user.perfil],
  );

  const openOrderAttachment = useCallback(
    async (attachment: OrderAttachment): Promise<string | null> => {
      const payload = await loadAttachmentPayload(attachment.id);
      if (!payload) {
        notify(`Conteúdo binário de "${attachment.nome}" não encontrado neste navegador.`, 'error');
        return null;
      }
      const isImage = attachment.tipo.startsWith('image/');
      if (!isImage) {
        triggerAttachmentDownload(attachment.nome, payload);
      }
      return payload;
    },
    [notify],
  );

  const moveOrderItemVehicle = useCallback(
    (orderId: string, itemId: string, targetVehicleId: string | null, conjuntoParte?: string) => {
      const res = mutate((draft) => {
        const idx = draft.pedidos.findIndex((p) => p.id === orderId);
        const order = idx >= 0 ? draft.pedidos[idx] : undefined;
        if (!order) return { ok: false as const, error: 'Ordem não encontrada.' };
        if (order.postExecutionLockedAt || order.fase === 'concluido') {
          return { ok: false as const, error: 'Itens bloqueados para movimentação após saída da Execução.' };
        }
        const targetVehicle = targetVehicleId ? draft.veiculos.find((v) => v.id === targetVehicleId) ?? null : null;
        const updated = reassignOrderItemVehicle(order, itemId, targetVehicle, conjuntoParte);
        if (targetVehicle && !updated.veiculoIds.includes(targetVehicle.id)) {
          updated.veiculoIds = [...updated.veiculoIds, targetVehicle.id];
        }
        draft.pedidos[idx] = updated;
        appendAudit(
          draft,
          'CONJUNTO',
          'pedido',
          order.codigo,
          `Item movido para ${targetVehicle ? targetVehicle.placa : 'avulso'} (${conjuntoParte ?? targetVehicle?.tipo ?? 'parte'})`,
          user.nome,
          Date.now(),
          { refId: order.id },
        );
        return { ok: true as const };
      });
      if (!res.ok) {
        notify(res.error, 'error');
        return;
      }
      notify('Peça/serviço reatribuído no conjunto');
    },
    [mutate, notify, user.nome],
  );

  const settleFin = useCallback((entryId: string, data: string, forma: string, proofRef = '') => {
    if (user.perfil === 'operador') {
      notify('Perfil operador não possui permissão financeira.', 'error');
      return false;
    }
    const res = mutate((draft) => settleFinancialEntry(draft, entryId, data, forma, user.nome, Date.now(), proofRef));
    if (!res.ok) {
      notify(res.error, 'error');
      return false;
    }
    notify('Baixa registrada e recibo emitido');
    return true;
  }, [mutate, notify, user.nome, user.perfil]);

  const reverseFin = useCallback((entryId: string) => {
    if (user.perfil === 'operador') {
      notify('Apenas gestores ou administradores podem estornar títulos.', 'error');
      return;
    }
    mutate((draft) => reverseFinancialEntry(draft, entryId, user.nome));
    notify('Baixa estornada', 'info');
  }, [mutate, notify, user.nome, user.perfil]);

  const cancelFin = useCallback((entryId: string, motivo: string, opts?: CancelFinancialEntryOptions) => {
    if (user.perfil === 'operador') {
      notify('Apenas gestores ou administradores podem cancelar títulos.', 'error');
      return false;
    }
    if (opts?.adminOverride && user.perfil !== 'admin') {
      notify('Apenas administradores podem usar override em título já pago.', 'error');
      return false;
    }
    const res = mutate((draft) => cancelFinancialEntry(draft, entryId, motivo, user.nome, Date.now(), opts));
    if (!res.ok) {
      notify(res.error, 'error');
      return false;
    }
    notify('Lançamento cancelado', 'info');
    return true;
  }, [mutate, notify, user.nome, user.perfil]);

  const createFinEntry = useCallback((entry: Omit<FinancialEntry, 'id' | 'codigo' | 'criado'>) => {
    if (!isAuthenticated || user.perfil === 'operador') {
      notify('Perfil operador não possui permissão para criar lançamentos financeiros.', 'error');
      return;
    }
    if (!Number.isFinite(entry.valorCents) || entry.valorCents <= 0) {
      notify('Informe um valor financeiro maior que zero.', 'error');
      return;
    }
    const res = mutate((draft): { ok: true } | { ok: false; error: string; fraudRef?: string } => {
      if (entry.tipo === 'receber') {
        if (!isOrderApprovedForPayment(draft, entry.ref)) {
          return {
            ok: false,
            fraudRef: entry.ref ?? 'SEM-OS',
            error: 'Recebimento bloqueado: selecione um orçamento aprovado ou OS estabelecida.',
          };
        }
        const validClient = Boolean(entry.clienteId && draft.clientes.some((c) => c.id === entry.clienteId));
        if (!validClient) {
          return {
            ok: false,
            error: 'Selecione um cliente válido para registrar qualquer entrada financeira.',
          };
        }
      }
      const rec: FinancialEntry = { ...entry, id: uid(), codigo: '', criado: Date.now() };
      if (rec.pago) {
        const check = validateSettlementProof(rec.forma ?? 'Dinheiro', rec.verificacaoRef ?? rec.documento, draft, {
          isReceivable: rec.tipo === 'receber',
        });
        if (!check.ok) {
          return { ok: false as const, error: check.error };
        }
        rec.verificadoEm = Date.now();
        if (check.normalizedRef) {
          rec.verificacaoRef = check.normalizedRef;
          rec.documento = check.normalizedRef;
        }
      }
      takeSeriesNumber(draft, 'fin', rec, user.nome);
      if (rec.pago) takeSeriesNumber(draft, 'rec', rec, user.nome);
      draft.financeiro.push(rec);
      appendAudit(
        draft,
        'CRIAR',
        'financeiro',
        rec.codigo,
        `${rec.tipo} · ${rec.descricao}`,
        user.nome,
        Date.now(),
        {
          usuarioId: user.id,
          clienteId: rec.clienteId ?? null,
          estadoAnterior: null,
          estadoNovo: {
            codigo: rec.codigo,
            tipo: rec.tipo,
            valorCents: rec.valorCents,
            clienteId: rec.clienteId ?? null,
            pago: rec.pago,
          },
          metadadosContexto: { categoria: rec.categoria, forma: rec.forma ?? null },
        },
      );
      return { ok: true as const };
    });
    if (!res.ok) {
      if (res.fraudRef) {
        const refToLog = res.fraudRef;
        mutate((draft) => {
          appendAudit(
            draft,
            'FRAUDE_BLOQUEIO',
            'financeiro',
            refToLog,
            `Tentativa bloqueada de gerar recebimento sem orçamento aprovado ou OS (${entry.descricao}).`,
            user.nome,
          );
        });
      }
      notify(res.error, 'error');
      return;
    }
    notify('Lançamento criado');
  }, [isAuthenticated, mutate, notify, user.nome, user.perfil]);

  const receivePurchase = useCallback(
    (
      purchaseId: string,
      payload: {
        nf?: string;
        anexoNf?: InvoiceAttachmentMeta;
        itens: Array<{ qtd: number; conforme: boolean; obs?: string; lote?: string; validade?: string }>;
      },
      dupAuth?: { authorizedBy: string },
    ): boolean => {
      const purchase = dbRef.current.compras.find((c) => c.id === purchaseId);
      const effectiveChaveNfe = payload.anexoNf?.chaveAcesso ?? purchase?.anexoNf?.chaveAcesso;
      const dup = findDuplicateNf(dbRef.current, payload.nf ?? purchase?.nf, {
        scope: 'entrada',
        excludePurchaseId: purchaseId,
        ...(purchase ? { fornecedorId: purchase.fornecedorId } : {}),
        ...(effectiveChaveNfe ? { chaveNfe: effectiveChaveNfe } : {}),
      });
      if (dup && !dupAuth) {
        notify(`Nota fiscal duplicada: ${dup.detalhe}. Autorização administrativa necessária.`, 'error');
        return false;
      }
      const res = mutate((draft) => {
        const recRes = receivePurchaseOrder(draft, purchaseId, payload, user.nome);
        if (!recRes.ok) return recRes;
        if (dup && dupAuth) {
          appendAudit(
            draft,
            'DUPLICIDADE_AUTORIZADA',
            'compra',
            purchase?.codigo ?? purchaseId,
            `NF duplicada ${payload.nf ?? ''} autorizada por ${dupAuth.authorizedBy} · ${dup.detalhe}`,
            dupAuth.authorizedBy,
            Date.now(),
            { refId: purchaseId, anteriorRef: dup.refCodigo },
          );
        }
        return recRes;
      });
      if (!res.ok) {
        notify(res.error, 'error');
        return false;
      }
      notify('Compra recebida no almoxarifado');
      return true;
    },
    [mutate, notify, user.nome],
  );

  const createPurchase = useCallback(
    (fornecedorId: string, previsao: string, prazoPgto: number, itens: PurchaseOrder['itens']) => {
      mutate((draft) => {
        const po: PurchaseOrder = {
          id: uid(),
          codigo: '',
          fornecedorId,
          status: 'aberto',
          criado: Date.now(),
          previsao,
          prazoPgto,
          nf: '',
          itens,
        };
        takeSeriesNumber(draft, 'oc', po, user.nome);
        draft.compras.push(po);
        appendAudit(draft, 'CRIAR', 'compra', po.codigo, `${itens.length} item(ns)`, user.nome, Date.now(), { refId: po.id });
      });
      notify('Ordem de compra emitida');
    },
    [mutate, notify, user.nome],
  );

  const saveClient = useCallback((data: Omit<Client, 'id' | 'codigo' | 'criado'> & { id?: string }): Client => {
    const saved = mutate((draft) => {
      if (data.id) {
        const ex = draft.clientes.find((c) => c.id === data.id);
        if (ex) {
          const nowTs = Date.now();
          Object.assign(ex, data, { updatedAt: nowTs });
          appendAudit(draft, 'EDITAR', 'cliente', ex.codigo, ex.nome, user.nome, nowTs, { refId: ex.id });
          return ex;
        }
      }
      const nowTs = Date.now();
      const cli: Client = { ...data, id: uid(), codigo: '', criado: nowTs, updatedAt: nowTs };
      takeSeriesNumber(draft, 'cli', cli, user.nome);
      draft.clientes.push(cli);
      appendAudit(draft, 'CRIAR', 'cliente', cli.codigo, cli.nome, user.nome, Date.now(), { refId: cli.id });
      return cli;
    });
    notify(`Cliente ${saved.nome} salvo`);
    return saved;
  }, [mutate, notify, user.nome]);

  const saveVehicle = useCallback((data: Omit<Vehicle, 'id' | 'codigo' | 'criado'> & { id?: string }): Vehicle => {
    const nowTs = Date.now();
    const saved = mutate((draft) => {
      if (data.id) {
        const ex = draft.veiculos.find((v) => v.id === data.id);
        if (ex) {
          Object.assign(ex, data, { updatedAt: nowTs });
          appendAudit(draft, 'EDITAR', 'veiculo', ex.codigo, ex.placa, user.nome, nowTs, { refId: ex.id });
          return ex;
        }
      }
      const v: Vehicle = { ...data, id: uid(), codigo: '', criado: nowTs, updatedAt: nowTs };
      takeSeriesNumber(draft, 'vei', v, user.nome, nowTs);
      draft.veiculos.push(v);
      appendAudit(draft, 'CRIAR', 'veiculo', v.codigo, v.placa, user.nome, nowTs, { refId: v.id });
      return v;
    });
    notify(`Veículo ${saved.placa} salvo`);
    return saved;
  }, [mutate, notify, user.nome]);

  const deleteVehicle = useCallback(
    (vehicleId: string) => {
      if (user.perfil === 'operador') {
        const error = 'Apenas gestores ou administradores podem excluir veículos.';
        notify(error, 'error');
        return { ok: false as const, error };
      }
      const res = mutate((draft) => deleteVehicleInDb(draft, vehicleId, user.nome));
      if (!res.ok) {
        notify(res.error, 'error');
        return res;
      }
      notify(
        res.mode === 'inactivated'
          ? 'Veículo possui histórico em pedidos e foi marcado como inativo.'
          : 'Veículo excluído permanentemente.',
        'info',
      );
      return res;
    },
    [mutate, notify, user.nome, user.perfil],
  );

  const transferVehicle = useCallback(
    (vehicleId: string, newClientId: string) => {
      if (user.perfil === 'operador') {
        notify('Apenas gestores ou administradores podem transferir veículos.', 'error');
        return false;
      }
      const ok = mutate((draft) => transferVehicleOwner(draft, vehicleId, newClientId, user.nome));
      if (ok) {
        notify('Veículo transferido para o novo cliente');
      } else {
        notify('Não foi possível transferir o veículo', 'error');
      }
      return ok;
    },
    [mutate, notify, user.nome, user.perfil],
  );

  const saveMaterial = useCallback((data: Omit<Material, 'id' | 'codigo' | 'inativo'> & { id?: string }): Material => {
    const nowTs = Date.now();
    const saved = mutate((draft) => {
      if (data.id) {
        const ex = draft.materiais.find((m) => m.id === data.id);
        if (ex) {
          Object.assign(ex, data, { updatedAt: nowTs });
          appendAudit(draft, 'EDITAR', 'material', ex.codigo, ex.nome, user.nome, nowTs, { refId: ex.id });
          return ex;
        }
      }
      const mat: Material = {
        ...data,
        id: uid(),
        codigo: '',
        inativo: false,
        criadoEm: nowTs,
        updatedAt: nowTs,
        garantiaMeses: Math.min(3, Math.max(1, Math.round(data.garantiaMeses ?? 3))),
      };
      takeSeriesNumber(draft, 'mat', mat, user.nome, nowTs);
      draft.materiais.push(mat);
      appendAudit(draft, 'CRIAR', 'material', mat.codigo, mat.nome, user.nome, nowTs, { refId: mat.id });
      return mat;
    });
    notify(`Insumo ${saved.nome} salvo`);
    return saved;
  }, [mutate, notify, user.nome]);

  const saveProduct = useCallback((data: Omit<Product, 'id' | 'codigo' | 'inativo'> & { id?: string }): Product => {
    const nowTs = Date.now();
    const saved = mutate((draft) => {
      if (data.id) {
        const ex = draft.produtos.find((p) => p.id === data.id);
        if (ex) {
          Object.assign(ex, data, { updatedAt: nowTs });
          appendAudit(draft, 'EDITAR', 'produto', ex.codigo, ex.nome, user.nome, nowTs, { refId: ex.id });
          return ex;
        }
      }
      const pr: Product = { ...data, id: uid(), codigo: '', inativo: false, updatedAt: nowTs };
      takeSeriesNumber(draft, 'prd', pr, user.nome, nowTs);
      draft.produtos.push(pr);
      appendAudit(draft, 'CRIAR', 'produto', pr.codigo, pr.nome, user.nome, nowTs, { refId: pr.id });
      return pr;
    });
    notify(`Produto ${saved.nome} salvo`);
    return saved;
  }, [mutate, notify, user.nome]);

  const saveSupplier = useCallback((data: Omit<Supplier, 'id' | 'codigo'> & { id?: string }): Supplier => {
    const nowTs = Date.now();
    const saved = mutate((draft) => {
      if (data.id) {
        const ex = draft.fornecedores.find((f) => f.id === data.id);
        if (ex) {
          Object.assign(ex, data, { updatedAt: nowTs });
          appendAudit(draft, 'EDITAR', 'fornecedor', ex.codigo, ex.nome, user.nome, nowTs, { refId: ex.id });
          return ex;
        }
      }
      const s: Supplier = { ...data, id: uid(), codigo: '', updatedAt: nowTs };
      takeSeriesNumber(draft, 'forn', s, user.nome, nowTs);
      draft.fornecedores.push(s);
      appendAudit(draft, 'CRIAR', 'fornecedor', s.codigo, s.nome, user.nome, nowTs, { refId: s.id });
      return s;
    });
    notify(`Fornecedor ${saved.nome} salvo`);
    return saved;
  }, [mutate, notify, user.nome]);

  const saveLotDirect = useCallback((data: Omit<StockLot, 'id' | 'lote' | 'recebido' | 'status'>) => {
    const res = mutate((draft) =>
      registerCoilLotInDb(
        draft,
        {
          materialId: data.materialId,
          qtdIni: data.qtdIni > 0 ? data.qtdIni : data.qtd,
          largura: data.largura,
          custoCents: data.custoCents,
          ...(data.valorPagoCents !== undefined ? { valorPagoCents: data.valorPagoCents } : {}),
          loteFab: data.loteFab,
          nf: data.nf,
          ...(data.chaveNfe ? { chaveNfe: data.chaveNfe } : {}),
          validade: data.validade,
          fornecedorId: data.fornecedorId,
          updateMaterialCost: true,
        },
        user.nome,
      ),
    );
    if (!res.ok) {
      notify(res.error, 'error');
      return;
    }
    notify(
      res.reconciledMeters > 0
        ? `Novo lote registrado e ${res.reconciledMeters.toFixed(2).replace('.', ',')} m reconciliado(s) em déficit`
        : 'Novo lote registrado no estoque',
    );
  }, [mutate, notify, user.nome]);

  const inactivateOrDelete = useCallback(
    (input: Omit<InactivateOrDeleteInput, 'user' | 'ts'>) => {
      if (user.perfil === 'operador') {
        const error = 'Apenas gestores ou administradores podem excluir ou inativar cadastros.';
        notify(error, 'error');
        return { ok: false as const, error };
      }
      if (input.mode === 'hard_delete' && user.perfil !== 'admin') {
        const error = 'Apenas administradores podem excluir registros definitivamente.';
        notify(error, 'error');
        return { ok: false as const, error };
      }
      const res = mutate((draft) => inactivateOrDeleteEntity(draft, { ...input, user: user.nome }));
      if (!res.ok) {
        notify(res.error, 'error');
        return res;
      }
      notify(
        res.appliedMode === 'inactivate'
          ? `${res.label} inativado — histórico preservado e motivo registrado na Auditoria.`
          : `${res.label} excluído definitivamente e registrado na Auditoria.`,
        'info',
      );
      return res;
    },
    [mutate, notify, user.nome, user.perfil],
  );

  const toggleAssetUsage = useCallback((assetId: string, action: 'retirar' | 'devolver', pessoa = '') => {
    mutate((draft) => {
      const a = draft.ativos.find((x) => x.id === assetId);
      if (!a) return;
      if (action === 'retirar') {
        a.estado = 'em uso';
        a.responsavel = pessoa;
        a.retiradoEm = Date.now();
        draft.movAtivos.push({ id: uid(), ativoId: a.id, tipo: 'retirada', ts: Date.now(), user: user.nome, pessoa });
        appendAudit(draft, 'RETIRADA', 'ativo', a.codigo, `${a.nome} → ${pessoa}`, user.nome);
      } else {
        a.estado = 'disponivel';
        a.responsavel = '';
        delete a.retiradoEm;
        draft.movAtivos.push({ id: uid(), ativoId: a.id, tipo: 'devolucao', ts: Date.now(), user: user.nome });
        appendAudit(draft, 'DEVOLUCAO', 'ativo', a.codigo, a.nome, user.nome);
      }
    });
    notify(action === 'retirar' ? 'Retirada registrada' : 'Devolução registrada');
  }, [mutate, notify, user.nome]);

  const saveAsset = useCallback((data: Omit<Asset, 'id' | 'codigo' | 'estado' | 'responsavel'> & { id?: string }) => {
    mutate((draft) => {
      if (data.id) {
        const ex = draft.ativos.find((item) => item.id === data.id);
        if (ex) {
          Object.assign(ex, data);
          appendAudit(draft, 'EDITAR', 'ativo', ex.codigo, ex.nome, user.nome, Date.now(), { refId: ex.id });
          return;
        }
      }
      const a: Asset = { ...data, id: uid(), codigo: '', estado: 'disponivel', responsavel: '' };
      takeSeriesNumber(draft, 'pat', a, user.nome);
      draft.ativos.push(a);
      draft.movAtivos.push({ id: uid(), ativoId: a.id, tipo: 'entrada', ts: Date.now(), user: user.nome, obs: 'Cadastro' });
      appendAudit(draft, 'CRIAR', 'ativo', a.codigo, a.nome, user.nome);
    });
    notify('Item salvo no patrimônio');
  }, [mutate, notify, user.nome]);

  const saveTeamMember = useCallback((data: Omit<TeamMember, 'id' | 'codigo'> & { id?: string }) => {
    mutate((draft) => {
      if (data.id) {
        const ex = draft.equipe.find((c) => c.id === data.id);
        if (ex) {
          Object.assign(ex, data);
          appendAudit(draft, 'EDITAR', 'equipe', ex.codigo, ex.nome, user.nome, Date.now(), { refId: ex.id });
          return;
        }
      }
      const m: TeamMember = { ...data, id: uid(), codigo: '' };
      takeSeriesNumber(draft, 'colab', m, user.nome);
      draft.equipe.push(m);
      appendAudit(draft, 'CRIAR', 'equipe', m.codigo, m.nome, user.nome);
    });
    notify('Colaborador salvo');
  }, [mutate, notify, user.nome]);

  const updateConfig = useCallback((patch: Partial<CompanyConfig>) => {
    if (user.perfil === 'operador') {
      notify('Operadores não podem alterar configurações da empresa.', 'error');
      return;
    }
    const LOCKED_CONFIG_KEYS = new Set<keyof CompanyConfig>([
      'empresa',
      'razao',
      'cnpj',
      'logradouro',
      'numero',
      'complemento',
      'bairro',
      'cidade',
      'cep',
      'endereco',
      'abertura',
      'porte',
      'natureza',
      'regime',
      'cnae',
      'situacao',
      'banco',
      'agencia',
      'conta',
      'pixChave',
      'pixTitular',
    ]);
    const sanitizedEntries = Object.entries(patch).filter(([k]) => {
      if (LOCKED_CONFIG_KEYS.has(k as keyof CompanyConfig)) return false;
      if ((k === 'cpfApiUrl' || k === 'cpfApiToken') && user.perfil !== 'admin') return false;
      return true;
    });
    if (sanitizedEntries.length === 0) {
      notify('Identidade fiscal MEI, dados bancários Sicoob e integrações restritas são protegidos.', 'info');
      return;
    }
    const safePatch = Object.fromEntries(sanitizedEntries) as Partial<CompanyConfig>;
    if (typeof safePatch.garantiaPadrao === 'number') {
      safePatch.garantiaPadrao = Math.min(3, Math.max(1, Math.round(safePatch.garantiaPadrao)));
    }
    const nowTs = Date.now();
    mutate((draft) => {
      Object.assign(draft.config, safePatch, { updatedAt: nowTs });
      appendAudit(draft, 'CONFIG', 'config', 'PARAMETROS', Object.keys(safePatch).join(', '), user.nome, nowTs);
    });
    notify('Parâmetros salvos');
  }, [mutate, notify, user.nome, user.perfil]);

  const markLegalVerified = useCallback((id: string, nota: string) => {
    const nowTs = Date.now();
    mutate((draft) => {
      draft.legal[id] = { ...(draft.legal[id] ?? {}), verificadoEm: nowTs, updatedAt: nowTs, por: user.nome, nota };
      appendAudit(draft, 'LEGISLACAO', 'legislacao', id, nota, user.nome, nowTs);
    });
    notify('Verificação legal registrada');
  }, [mutate, notify, user.nome]);

  const acknowledgeAlert = useCallback((key: string, nota = '') => {
    mutate((draft) => {
      ackAlert(draft, key, nota);
      appendAudit(draft, 'ALERTA', 'alerta', key, nota || 'Ciente', user.nome);
    });
  }, [mutate, user.nome]);

  const snoozeAlertItem = useCallback((key: string, days = 1) => {
    mutate((draft) => {
      snoozeAlert(draft, key, days);
    });
    notify(`Alerta adiado por ${days} dia(s)`, 'info');
  }, [mutate, notify]);

  const exportBackupJson = useCallback((): string => {
    if (!isAuthenticated || user.perfil !== 'admin') {
      notify('Apenas administradores podem exportar backups completos da base.', 'error');
      return '';
    }
    const snapshot = mutate((draft) => {
      draft.config.ultimoBackup = Date.now();
      appendAudit(draft, 'BACKUP', 'config', 'EXPORT', 'Backup JSON exportado', user.nome);
      const copy = cloneDb(draft);
      copy.config.cpfApiToken = '';
      return copy;
    });
    return JSON.stringify(
      { app: 'rondotanques-adesivos-erp', v: SCHEMA_VERSION, exportado: new Date().toISOString(), state: snapshot },
      null,
      2,
    );
  }, [isAuthenticated, mutate, notify, user.nome, user.perfil]);

  const importBackupJson = useCallback(
    (jsonText: string): boolean => {
      if (user.perfil !== 'admin') {
        notify('Apenas administradores podem restaurar backups do sistema.', 'error');
        return false;
      }
      const parsed = parseBackupEnvelope(jsonText, { existingAudit: dbRef.current.audit });
      if (!parsed.ok) {
        notify(parsed.error, 'error');
        return false;
      }
      appendAudit(parsed.db, 'BACKUP', 'config', 'RESTAURAR', 'Backup JSON restaurado', user.nome);
      dbRef.current = parsed.db;
      setDb(parsed.db);
      scheduleCloudPush();
      notify('Backup restaurado com sucesso e sincronizado com a nuvem');
      return true;
    },
    [notify, scheduleCloudPush, user.nome, user.perfil],
  );

  const resetDemo = useCallback(async (withDemoData: boolean) => {
    if (user.perfil !== 'admin') {
      notify('Apenas administradores podem redefinir a base do sistema.', 'error');
      return;
    }
    if (withDemoData && !import.meta.env.DEV) {
      notify('Carga de dados demonstrativos desabilitada em produção.', 'error');
      return;
    }
    const next = createBlankDb();
    if (withDemoData && import.meta.env.DEV) {
      const seedMod = await import('../domain/seed.js');
      seedMod.seedDemoDb(next, user.nome);
    } else {
      appendAudit(next, 'SISTEMA', 'config', 'RESET', 'Base zerada integralmente', user.nome);
    }
    dbRef.current = next;
    setDb(next);
    if (getCloudToken()) {
      scheduleCloudPush();
    }
    notify(withDemoData ? 'Base demonstrativa carregada' : 'Sistema zerado com segurança');
  }, [notify, scheduleCloudPush, user.nome, user.perfil]);

  const value = useMemo<ErpContextValue>(
    () => ({
      db,
      user,
      users,
      authUsers,
      isAuthenticated,
      needsFirstSetup,
      alerts,
      toasts,
      syncStatus,
      lastSyncedAt,
      syncNow,
      switchUser,
      registerFirstUser,
      login,
      recoverWithPdfKey,
      logout,
      addUser,
      regenerateRecoveryKey,
      updateUserPassword,
      toggleUserStatus,
      authorizeAction,
      notify,
      dismissToast,
      mutate,
      saveOrder,
      approve,
      supplementOrder,
      changeOrderPayment,
      autoSettleOrder,
      updateOrderDeadline,
      cancelWithReversal,
      setStage,
      toQuality,
      inspect,
      scheduleDelivery,
      conclude,
      pause,
      resume,
      park,
      revive,
      lose,
      cancel,
      reopen,
      backPhase,
      consumeLot,
      deductOrderMaterials,
      attachNf,
      addOrderAttachments,
      removeOrderAttachment,
      openOrderAttachment,
      moveOrderItemVehicle,
      settleFin,
      reverseFin,
      cancelFin,
      createFinEntry,
      receivePurchase,
      createPurchase,
      saveClient,
      saveVehicle,
      deleteVehicle,
      transferVehicle,
      saveMaterial,
      saveProduct,
      saveSupplier,
      saveLotDirect,
      registerCoilLot,
      inactivateOrDelete,
      toggleAssetUsage,
      saveAsset,
      saveTeamMember,
      updateConfig,
      markLegalVerified,
      acknowledgeAlert,
      snoozeAlertItem,
      exportBackupJson,
      importBackupJson,
      resetDemo,
    }),
    [
      db,
      user,
      users,
      authUsers,
      isAuthenticated,
      needsFirstSetup,
      alerts,
      toasts,
      syncStatus,
      lastSyncedAt,
      syncNow,
      switchUser,
      registerFirstUser,
      login,
      recoverWithPdfKey,
      logout,
      addUser,
      regenerateRecoveryKey,
      updateUserPassword,
      toggleUserStatus,
      authorizeAction,
      notify,
      dismissToast,
      mutate,
      saveOrder,
      approve,
      supplementOrder,
      changeOrderPayment,
      autoSettleOrder,
      updateOrderDeadline,
      cancelWithReversal,
      setStage,
      toQuality,
      inspect,
      scheduleDelivery,
      conclude,
      pause,
      resume,
      park,
      revive,
      lose,
      cancel,
      reopen,
      backPhase,
      consumeLot,
      deductOrderMaterials,
      attachNf,
      addOrderAttachments,
      removeOrderAttachment,
      openOrderAttachment,
      moveOrderItemVehicle,
      settleFin,
      reverseFin,
      cancelFin,
      createFinEntry,
      receivePurchase,
      createPurchase,
      saveClient,
      saveVehicle,
      deleteVehicle,
      transferVehicle,
      saveMaterial,
      saveProduct,
      saveSupplier,
      saveLotDirect,
      registerCoilLot,
      inactivateOrDelete,
      toggleAssetUsage,
      saveAsset,
      saveTeamMember,
      updateConfig,
      markLegalVerified,
      acknowledgeAlert,
      snoozeAlertItem,
      exportBackupJson,
      importBackupJson,
      resetDemo,
    ],
  );

  return <ErpContext.Provider value={value}>{children}</ErpContext.Provider>;
};

export function useErp(): ErpContextValue {
  const ctx = useContext(ErpContext);
  if (!ctx) throw new Error('useErp deve ser usado dentro de ErpProvider');
  return ctx;
}
