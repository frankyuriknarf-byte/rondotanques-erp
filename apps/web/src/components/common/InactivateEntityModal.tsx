import React, { useState } from 'react';
import { AlertTriangle, Ban, Info, Trash2 } from 'lucide-react';
import { formatDateTimeBr } from '../../domain/dates.js';
import { hasEntityHistory, type ManagedEntityType } from '../../domain/inactivation.js';
import { useErp } from '../../store/erpStore.js';
import { useSecurityConfirm } from '../auth/SecurityConfirmModal.js';
import { Modal } from '../ui/Overlays.js';

export interface InactivateTarget {
  entityType: ManagedEntityType;
  id: string;
  label: string;
  codigo?: string;
}

export interface InactivatedInfoTarget {
  entityLabel: string;
  nome: string;
  codigo?: string;
  inativadoEm?: number | null;
  inativadoPor?: string;
  motivoInativacao?: string;
}

export function useEntityInactivation() {
  const { db, inactivateOrDelete } = useErp();
  const { confirmWithPassword, securityModal } = useSecurityConfirm();

  const [target, setTarget] = useState<InactivateTarget | null>(null);
  const [motivo, setMotivo] = useState('');
  const [mode, setMode] = useState<'inactivate' | 'hard_delete'>('inactivate');
  const [infoTarget, setInfoTarget] = useState<InactivatedInfoTarget | null>(null);

  const requestInactivateOrDelete = (t: InactivateTarget) => {
    setTarget(t);
    setMotivo('');
    setMode('inactivate');
  };

  const linked = target ? hasEntityHistory(db, target.entityType, target.id) : false;

  const handleSubmit = (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (!target || motivo.trim().length < 3) return;
    const chosenMode = linked ? 'inactivate' : mode;
    const snapTarget = target;
    const snapMotivo = motivo.trim();

    if (chosenMode === 'hard_delete') {
      confirmWithPassword({
        title: `Excluir definitivamente · ${snapTarget.label}`,
        description: `Este registro não possui movimentações vinculadas e será removido permanentemente com log completo em Auditoria. Motivo: "${snapMotivo}".`,
        actionLabel: `Excluir definitivamente ${snapTarget.entityType} ${snapTarget.codigo ?? snapTarget.label}`,
        confirmLabel: 'Confirmar exclusão definitiva',
        requiredRoles: ['admin'],
        allowMasterKey: true,
        onAuthorized: () => {
          const res = inactivateOrDelete({
            entityType: snapTarget.entityType,
            id: snapTarget.id,
            motivo: snapMotivo,
            mode: 'hard_delete',
          });
          if (res.ok) setTarget(null);
        },
      });
      return;
    }

    const res = inactivateOrDelete({
      entityType: snapTarget.entityType,
      id: snapTarget.id,
      motivo: snapMotivo,
      mode: 'inactivate',
    });
    if (res.ok) setTarget(null);
  };

  const inactivationModal = (
    <>
      <Modal
        open={Boolean(target)}
        onClose={() => setTarget(null)}
        size="sm"
        title={
          <span className="flex items-center gap-2">
            <Ban className="h-4 w-4 text-[var(--red)]" />
            <span>Excluir / Inativar · {target?.label ?? ''}</span>
          </span>
        }
        subtitle="Toda exclusão ou inativação fica registrada permanentemente em Auditoria."
        footer={
          <div className="flex w-full justify-end gap-2">
            <button
              type="button"
              onClick={() => setTarget(null)}
              className="pressable rounded-full border border-[var(--line)] px-4 py-2 text-xs font-medium"
            >
              Cancelar
            </button>
            <button
              type="submit"
              form="inactivate-entity-form"
              disabled={motivo.trim().length < 3}
              className="pressable inline-flex items-center gap-1.5 rounded-full bg-[var(--red)] px-4 py-2 text-xs font-semibold text-white disabled:opacity-40"
            >
              <Trash2 className="h-3.5 w-3.5" />
              {!linked && mode === 'hard_delete' ? 'Excluir definitivamente' : 'Inativar e preservar histórico'}
            </button>
          </div>
        }
      >
        <form id="inactivate-entity-form" onSubmit={handleSubmit} className="space-y-3 text-xs">
          <div className="flex items-start gap-2 rounded-xl border border-[var(--amber)]/40 bg-[var(--amber-soft)]/60 p-3 text-[var(--ink)]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--amber)]" />
            <span>
              {linked
                ? 'Este cadastro possui vendas, ordens ou movimentações históricas. Ele será inativado com exibição opaca (zerando apenas eventual saldo restante estragado/inutilizado), mantendo 100% do histórico contábil intacto.'
                : 'Este cadastro ainda não possui movimentações vinculadas. Você pode inativá-lo (opaco) ou excluí-lo definitivamente mediante senha administrativa.'}
            </span>
          </div>

          {!linked ? (
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setMode('inactivate')}
                className={`pressable flex-1 rounded-xl border px-3 py-2 text-xs font-semibold ${
                  mode === 'inactivate'
                    ? 'border-[var(--ink)] bg-[var(--ink)] text-white'
                    : 'border-[var(--line)] bg-[var(--surface-muted)] text-[var(--ink-2)]'
                }`}
              >
                Inativar (opaco)
              </button>
              <button
                type="button"
                onClick={() => setMode('hard_delete')}
                className={`pressable flex-1 rounded-xl border px-3 py-2 text-xs font-semibold ${
                  mode === 'hard_delete'
                    ? 'border-[var(--red)] bg-[var(--red)] text-white'
                    : 'border-[var(--line)] bg-[var(--surface-muted)] text-[var(--ink-2)]'
                }`}
              >
                Excluir definitivamente
              </button>
            </div>
          ) : null}

          <label className="block">
            <span className="mb-1 block font-medium text-[var(--ink-2)]">
              Motivo / observação detalhada *
            </span>
            <textarea
              rows={3}
              required
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              placeholder="Ex.: Restante de 18m molhou na chuva e perdeu aderência / Cadastro duplicado..."
              className="w-full rounded-xl border border-[var(--line-strong)] p-2.5 text-xs outline-none focus:border-[var(--ink)]"
            />
          </label>
        </form>
      </Modal>

      <Modal
        open={Boolean(infoTarget)}
        onClose={() => setInfoTarget(null)}
        size="sm"
        title={
          <span className="flex items-center gap-2">
            <Info className="h-4 w-4 text-[var(--ink-2)]" />
            <span>{infoTarget?.entityLabel ?? 'Registro'} inativado</span>
          </span>
        }
        subtitle="Histórico financeiro e ordens anteriores permanecem preservados na contabilidade."
        footer={
          <button
            type="button"
            onClick={() => setInfoTarget(null)}
            className="pressable ml-auto rounded-full bg-[var(--ink)] px-4 py-2 text-xs font-semibold text-white"
          >
            Fechar
          </button>
        }
      >
        {infoTarget ? (
          <div data-testid="inactivated-info-body" className="space-y-3 text-xs">
            <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-muted)] p-3">
              <div className="font-semibold text-[var(--ink)]">
                {infoTarget.codigo ? `${infoTarget.codigo} · ` : ''}
                {infoTarget.nome}
              </div>
              <div className="mt-1 text-[11px] text-[var(--ink-3)]">
                Inativado por <b>{infoTarget.inativadoPor || 'Administrador'}</b>
                {infoTarget.inativadoEm ? ` em ${formatDateTimeBr(infoTarget.inativadoEm)}` : ''}
              </div>
            </div>
            <div className="rounded-xl border border-[var(--amber)]/40 bg-[var(--amber-soft)]/45 p-3">
              <div className="text-[10.5px] font-bold tracking-wide text-[var(--ink-2)] uppercase">
                Motivo registrado
              </div>
              <p className="mt-1 text-xs font-medium text-[var(--ink)]">
                {infoTarget.motivoInativacao || 'Motivo não informado.'}
              </p>
            </div>
          </div>
        ) : null}
      </Modal>

      {securityModal}
    </>
  );

  return {
    requestInactivateOrDelete,
    openInactivatedInfo: setInfoTarget,
    inactivationModal,
  };
}
