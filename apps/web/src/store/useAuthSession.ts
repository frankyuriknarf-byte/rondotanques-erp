import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AuthState, AuthUserRecord, ErpDatabase, ErpUser, UserRole } from '../domain/types.js';
import { appendAudit } from '../domain/workflow.js';
import { clearCloudSession, cloudLogin, cloudSyncUsers, getCloudToken } from './cloudSync.js';
import {
  authenticateUser,
  changeUserPassword,
  createManagedUser,
  loadAuthState,
  logoutAuth,
  recoverUserWithPdfKey,
  regenerateUserRecoveryKey,
  registerFirstAdmin,
  saveAuthState,
  toggleUserActive,
  validatePasswordComplexity,
  verifyCriticalActionCredentials,
} from './authService.js';
import type { ToastMessage } from './storeTypes.js';

const UNAUTHENTICATED_USER: ErpUser = {
  id: 'usr-unauthenticated',
  codigo: 'ANON',
  login: '',
  nome: 'Sessão bloqueada',
  perfil: 'operador',
  ativo: false,
};

function toPublicUser(u: ErpUser): ErpUser {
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

function resolveCurrentActor(state: AuthState): ErpUser | null {
  if (state.currentUserId === 'usr-master-recovery') {
    return {
      id: 'usr-master-recovery',
      codigo: 'USR-0000',
      login: 'mestra',
      nome: 'Administrador (Chave Mestra)',
      perfil: 'admin',
      ativo: true,
    };
  }
  return state.users.find((u) => u.id === state.currentUserId && u.ativo) ?? null;
}

function mergeCloudUsers(localUsers: readonly AuthUserRecord[], remoteUsers: readonly ErpUser[]): AuthUserRecord[] {
  const localById = new Map(localUsers.map((u) => [u.id, u]));
  return remoteUsers.map((ru) => {
    const prev = localById.get(ru.id);
    return {
      ...ru,
      criadoEm: ru.criadoEm ?? prev?.criadoEm ?? Date.now(),
      passSalt: prev?.passSalt ?? '',
      passHash: prev?.passHash ?? '',
      ...(prev?.recoveryKeyHash ? { recoveryKeyHash: prev.recoveryKeyHash } : {}),
      ...(prev?.recoveryKeySalt ? { recoveryKeySalt: prev.recoveryKeySalt } : {}),
    };
  });
}

export interface AuthCloudHooks {
  getDb: () => ErpDatabase;
  onCloudHydrate: (remoteDb: unknown, rev: number, updatedAt: number) => void;
  onCloudRevUpdate: (rev: number, updatedAt: number) => void;
}

export function useAuthSession(
  mutate: <T>(fn: (draft: ErpDatabase) => T) => T,
  notify: (text: string, tone?: ToastMessage['tone']) => void,
  cloudHooks?: AuthCloudHooks,
) {
  const [authState, setAuthState] = useState<AuthState>(() => loadAuthState());
  const authRef = useRef<AuthState>(authState);
  const authQueueRef = useRef<Promise<unknown>>(Promise.resolve());

  const runSerializedAuth = useCallback(<T,>(task: () => Promise<T>): Promise<T> => {
    const next = authQueueRef.current.then(task, task);
    authQueueRef.current = next.catch(() => undefined);
    return next;
  }, []);

  useEffect(() => {
    authRef.current = authState;
    saveAuthState(authState);
  }, [authState]);

  const currentAuthUser = useMemo(() => resolveCurrentActor(authState), [authState]);

  const isAuthenticated = Boolean(currentAuthUser);
  const needsFirstSetup = authState.users.length === 0;
  const user: ErpUser = currentAuthUser ? toPublicUser(currentAuthUser) : UNAUTHENTICATED_USER;
  const users: readonly ErpUser[] = useMemo(
    () => authState.users.map(toPublicUser),
    [authState.users],
  );

  const switchUser = useCallback(() => {
    notify('Por segurança, bloqueie a sessão e autentique a outra conta com senha.', 'info');
  }, [notify]);

  const registerFirstUser = useCallback(
    (input: { nome: string; login: string; senha: string }) =>
      runSerializedAuth(async () => {
        const res = await registerFirstAdmin(authRef.current, input);
        if (!res.ok) return res;
        authRef.current = res.state;
        setAuthState(res.state);
        mutate((draft) => {
          appendAudit(draft, 'AUTH', 'usuario', res.user.codigo, `Primeiro administrador: ${res.user.nome}`, res.user.nome);
        });
        notify(`Administrador ${res.user.nome} configurado com sucesso`);
        return { ok: true as const, user: toPublicUser(res.user), recoveryKey: res.recoveryKey };
      }),
    [mutate, notify, runSerializedAuth],
  );

  const login = useCallback(
    (loginInput: string, senha: string) =>
      runSerializedAuth(async () => {
        if (cloudHooks) {
          const cloudRes = await cloudLogin(loginInput, senha, cloudHooks.getDb(), authRef.current.users);
          if (cloudRes.ok) {
            const mergedUsers =
              cloudRes.users.length > 0
                ? mergeCloudUsers(authRef.current.users, cloudRes.users)
                : authRef.current.users;
            const nextState: AuthState = {
              ...authRef.current,
              users: mergedUsers,
              currentUserId: cloudRes.actor.id,
            };
            authRef.current = nextState;
            setAuthState(nextState);
            cloudHooks.onCloudHydrate(cloudRes.db, cloudRes.rev, cloudRes.updatedAt);
            notify(`Bem-vindo(a), ${cloudRes.actor.nome}`);
            return { ok: true as const, usedMaster: cloudRes.usedMaster };
          }
          if (!cloudRes.unavailable) {
            return { ok: false as const, error: cloudRes.error };
          }
        }

        const res = await authenticateUser(authRef.current, loginInput, senha);
        authRef.current = res.state;
        setAuthState(res.state);
        if (!res.ok) {
          return { ok: false as const, error: res.error, failedCount: res.failedCount };
        }
        mutate((draft) => {
          appendAudit(
            draft,
            'LOGIN',
            'usuario',
            res.user.codigo,
            res.usedMaster ? 'Acesso autorizado via chave mestra' : 'Login padrão',
            res.user.nome,
          );
        });
        notify(`Bem-vindo(a), ${res.user.nome}`);
        return { ok: true as const, usedMaster: res.usedMaster };
      }),
    [cloudHooks, mutate, notify, runSerializedAuth],
  );

  const recoverWithPdfKey = useCallback(
    (input: { login: string; recoveryKey: string; novaSenha: string }) =>
      runSerializedAuth(async () => {
        const res = await recoverUserWithPdfKey(authRef.current, input);
        if (!res.ok) {
          if (res.state) {
            authRef.current = res.state;
            setAuthState(res.state);
          }
          mutate((draft) => {
            appendAudit(
              draft,
              'RECUPERACAO_NEGADA',
              'seguranca',
              input.login || 'anon',
              res.error,
              'sistema',
            );
          });
          return res;
        }
        authRef.current = res.state;
        setAuthState(res.state);
        void cloudSyncUsers(res.state.users).then((syncRes) => {
          if (syncRes.ok) {
            cloudHooks?.onCloudRevUpdate(syncRes.rev, syncRes.updatedAt);
          } else if (!syncRes.unavailable) {
            notify(`Falha ao sincronizar recuperação na nuvem: ${syncRes.error}`, 'error');
          }
        });
        mutate((draft) => {
          appendAudit(
            draft,
            'RECUPERACAO_CHAVE_PDF',
            'usuario',
            res.user.codigo,
            `Acesso recuperado com chave PDF e senha rotacionada para @${res.user.login}`,
            res.user.nome,
          );
        });
        notify(`Acesso recuperado para ${res.user.nome}. Salve o novo PDF da chave de recuperação.`);
        return { ok: true as const, user: toPublicUser(res.user), nextRecoveryKey: res.nextRecoveryKey };
      }),
    [cloudHooks, mutate, notify, runSerializedAuth],
  );

  const logout = useCallback(() => {
    const actor = resolveCurrentActor(authRef.current);
    clearCloudSession(true);
    const next = logoutAuth(authRef.current);
    authRef.current = next;
    setAuthState(next);
    if (actor) {
      mutate((draft) => {
        appendAudit(draft, 'LOGOUT', 'usuario', actor.codigo, 'Sessão encerrada pelo usuário', actor.nome);
      });
    }
    notify('Sessão bloqueada com segurança', 'info');
  }, [mutate, notify]);

  const applyCloudUsers = useCallback((remoteUsers: readonly ErpUser[]) => {
    if (remoteUsers.length === 0) return;
    setAuthState((prev) => {
      const merged = mergeCloudUsers(prev.users, remoteUsers);
      const next: AuthState = { ...prev, users: merged };
      authRef.current = next;
      return next;
    });
  }, []);

  const forceLogoutRevoked = useCallback((customMessage?: string) => {
    clearCloudSession();
    const next = logoutAuth(authRef.current);
    authRef.current = next;
    setAuthState(next);
    notify(customMessage ?? 'Sessão encerrada: credencial revogada ou expirada na nuvem.', 'error');
  }, [notify]);

  const addUser = useCallback(
    (input: { nome: string; login: string; perfil: UserRole; senha: string }) =>
      runSerializedAuth(async () => {
        const actor = resolveCurrentActor(authRef.current);
        if (!actor || actor.perfil !== 'admin') {
          const error = 'Apenas administradores podem cadastrar novos usuários.';
          notify(error, 'error');
          return { ok: false as const, error };
        }
        const res = await createManagedUser(authRef.current, input);
        if (!res.ok) return res;
        authRef.current = res.state;
        setAuthState(res.state);
        void cloudSyncUsers(res.state.users).then((syncRes) => {
          if (syncRes.ok) {
            cloudHooks?.onCloudRevUpdate(syncRes.rev, syncRes.updatedAt);
          } else if (getCloudToken()) {
            notify(`Usuário salvo localmente, mas falha ao sincronizar na nuvem: ${syncRes.error}`, 'error');
          }
        });
        mutate((draft) => {
          appendAudit(draft, 'CRIAR', 'usuario', res.user.codigo, `${res.user.nome} (${res.user.perfil}) · Chave PDF emitida`, actor.nome);
        });
        notify(`Usuário ${res.user.nome} cadastrado · Chave de recuperação PDF gerada`);
        return { ok: true as const, user: toPublicUser(res.user), recoveryKey: res.recoveryKey };
      }),
    [cloudHooks, mutate, notify, runSerializedAuth],
  );

  const regenerateRecoveryKey = useCallback(
    (userId: string) =>
      runSerializedAuth(async () => {
        const actor = resolveCurrentActor(authRef.current);
        if (!actor || actor.perfil !== 'admin') {
          const error = 'Apenas administradores podem emitir nova chave de recuperação PDF.';
          notify(error, 'error');
          return { ok: false as const, error };
        }
        const res = await regenerateUserRecoveryKey(authRef.current, userId);
        if (!res.ok) return res;
        authRef.current = res.state;
        setAuthState(res.state);
        void cloudSyncUsers(res.state.users).then((syncRes) => {
          if (syncRes.ok) {
            cloudHooks?.onCloudRevUpdate(syncRes.rev, syncRes.updatedAt);
          } else if (getCloudToken()) {
            notify(`Chave salva localmente, mas falha ao sincronizar na nuvem: ${syncRes.error}`, 'error');
          }
        });
        mutate((draft) => {
          appendAudit(
            draft,
            'CHAVE_RECUPERACAO_PDF',
            'usuario',
            res.user.codigo,
            `Nova chave de recuperação PDF emitida para ${res.user.nome} (@${res.user.login})`,
            actor.nome,
          );
        });
        notify(`Chave de recuperação PDF gerada para ${res.user.nome}`);
        return { ok: true as const, user: toPublicUser(res.user), recoveryKey: res.recoveryKey };
      }),
    [cloudHooks, mutate, notify, runSerializedAuth],
  );

  const updateUserPassword = useCallback(
    (userId: string, novaSenha: string) =>
      runSerializedAuth(async () => {
        const actor = resolveCurrentActor(authRef.current);
        if (!actor || (actor.perfil !== 'admin' && actor.id !== userId)) {
          const error = 'Sem permissão para alterar a senha de outro usuário.';
          notify(error, 'error');
          return { ok: false as const, error };
        }
        const complexity = validatePasswordComplexity(novaSenha);
        if (!complexity.ok) {
          notify(complexity.error, 'error');
          return complexity;
        }
        const targetUser = authRef.current.users.find((u) => u.id === userId);
        const res = await changeUserPassword(authRef.current, userId, novaSenha);
        if (!res.ok) return res;
        authRef.current = res.state;
        setAuthState(res.state);
        void cloudSyncUsers(res.state.users).then((syncRes) => {
          if (syncRes.ok) {
            cloudHooks?.onCloudRevUpdate(syncRes.rev, syncRes.updatedAt);
          } else if (getCloudToken()) {
            notify(`Senha salva localmente, mas falha ao sincronizar na nuvem: ${syncRes.error}`, 'error');
          }
        });
        mutate((draft) => {
          appendAudit(
            draft,
            'SENHA',
            'usuario',
            targetUser?.codigo ?? actor.codigo,
            `Senha atualizada para ${targetUser?.nome ?? actor.nome} (@${targetUser?.login ?? actor.login})`,
            actor.nome,
          );
        });
        notify('Senha atualizada com segurança');
        return { ok: true as const };
      }),
    [cloudHooks, mutate, notify, runSerializedAuth],
  );

  const authorizeAction = useCallback(
    (
      loginInput: string,
      senha: string,
      actionLabel: string,
      requiredRoles: UserRole[] = ['admin', 'gestor'],
      opts?: { allowMasterKey?: boolean },
    ) =>
      runSerializedAuth(async () => {
        const actor = resolveCurrentActor(authRef.current);
        const localTarget = authRef.current.users.find(
          (u) => u.login.toLowerCase() === loginInput.trim().toLowerCase() && u.ativo,
        );
        // Usuários sincronizados da nuvem chegam com passHash vazio; valida na nuvem para evitar lockout no IdleLockOverlay
        if (localTarget && !localTarget.passHash && cloudHooks && getCloudToken()) {
          const cloudCheck = await cloudLogin(loginInput, senha, cloudHooks.getDb(), authRef.current.users);
          if (cloudCheck.ok) {
            if (!requiredRoles.includes(cloudCheck.actor.perfil)) {
              return { ok: false as const, error: 'Perfil sem permissão para esta ação.' };
            }
            mutate((draft) => {
              appendAudit(
                draft,
                'AUTORIZACAO_SEGURA',
                'seguranca',
                cloudCheck.actor.codigo,
                `Ação "${actionLabel}" autorizada na nuvem por ${cloudCheck.actor.nome}`,
                cloudCheck.actor.nome,
              );
            });
            return { ok: true as const, actorName: cloudCheck.actor.nome, usedMaster: cloudCheck.usedMaster };
          }
          if (!cloudCheck.unavailable) {
            mutate((draft) => {
              appendAudit(
                draft,
                'AUTORIZACAO_NEGADA',
                'seguranca',
                loginInput || 'anon',
                `${actionLabel} · ${cloudCheck.error}`,
                actor?.nome ?? 'anon',
              );
            });
            return { ok: false as const, error: cloudCheck.error };
          }
        }
        const res = await verifyCriticalActionCredentials(authRef.current, loginInput, senha, requiredRoles, Date.now(), opts);
        authRef.current = res.state;
        setAuthState(res.state);
        if (!res.ok) {
          mutate((draft) => {
            appendAudit(
              draft,
              'AUTORIZACAO_NEGADA',
              'seguranca',
              loginInput || 'anon',
              `${actionLabel} · ${res.error}`,
              actor?.nome ?? 'anon',
            );
          });
          return { ok: false as const, error: res.error };
        }
        mutate((draft) => {
          appendAudit(
            draft,
            'AUTORIZACAO_SEGURA',
            'seguranca',
            res.user.codigo,
            `Ação "${actionLabel}" autorizada${res.usedMaster ? ' via Chave Mestra' : ' criptograficamente'} por ${res.user.nome}`,
            res.user.nome,
          );
        });
        return { ok: true as const, actorName: res.user.nome, usedMaster: Boolean(res.usedMaster) };
      }),
    [cloudHooks, mutate, runSerializedAuth],
  );

  const toggleUserStatus = useCallback(
    (userId: string, ativo: boolean) => {
      const actor = resolveCurrentActor(authRef.current);
      if (!actor || actor.perfil !== 'admin') {
        notify('Apenas administradores podem ativar ou desativar usuários.', 'error');
        return;
      }
      const target = authRef.current.users.find((u) => u.id === userId);
      const next = toggleUserActive(authRef.current, userId, ativo);
      if (next === authRef.current) {
        notify('Mantenha pelo menos um administrador ativo no sistema.', 'error');
        return;
      }
      authRef.current = next;
      setAuthState(next);
      void cloudSyncUsers(next.users).then((syncRes) => {
        if (syncRes.ok) {
          cloudHooks?.onCloudRevUpdate(syncRes.rev, syncRes.updatedAt);
        } else if (getCloudToken()) {
          notify(`Status salvo localmente, mas falha ao sincronizar na nuvem: ${syncRes.error}`, 'error');
        }
      });
      mutate((draft) => {
        appendAudit(
          draft,
          ativo ? 'ATIVAR' : 'DESATIVAR',
          'usuario',
          target?.codigo ?? 'USR',
          `Usuário ${target?.nome ?? userId} (@${target?.login ?? ''}) ${ativo ? 'reativado' : 'desativado'}`,
          actor.nome,
        );
      });
      notify(ativo ? 'Usuário reativado' : 'Usuário desativado', 'info');
    },
    [cloudHooks, mutate, notify],
  );

  return {
    user,
    users,
    authUsers: users,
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
  };
}
