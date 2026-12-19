import { ENTREGA_TIPOS, FASES, FASE_IDX, LEGAL } from './constants.js';
import { daysSinceTs, daysToIso, formatDateBr, isoOfTs, todayIso } from './dates.js';
import { formatBrl, formatNum } from './money.js';
import {
  calcOrderTotals,
  effectiveMaterialMinStock,
  isNfPending,
  isOrderActive,
  isOrderParked,
  lastOrderMove,
  materialSaldo,
  orderCode,
} from './calc.js';
import type { AlertItem, ErpDatabase } from './types.js';

/**
 * Avalia se um cliente sem novos serviços está dentro da janela ativa de alerta recorrente.
 * Padrão: dispara aos 30 dias, exibe por 3 dias (dias 30, 31, 32), oculta automaticamente e
 * reinicia o ciclo a cada 30 dias (dias 60..62, 90..92, etc.).
 */
export function evaluateClientInactivityAlert(
  daysSinceLastService: number,
  config?: { periodoDias?: number; janelaDias?: number; cicloDias?: number },
): { active: boolean; cycleNumber: number; daysRemainingInWindow: number } {
  const periodo = Math.max(1, Math.round(config?.periodoDias ?? 30));
  const janela = Math.max(1, Math.round(config?.janelaDias ?? 3));
  const ciclo = Math.max(janela, Math.round(config?.cicloDias ?? 30));

  if (!Number.isFinite(daysSinceLastService) || daysSinceLastService < periodo) {
    return { active: false, cycleNumber: 0, daysRemainingInWindow: 0 };
  }
  const elapsed = daysSinceLastService - periodo;
  const offset = elapsed % ciclo;
  const cycleNumber = Math.floor(elapsed / ciclo) + 1;
  const active = offset < janela;
  return {
    active,
    cycleNumber,
    daysRemainingInWindow: active ? janela - offset : 0,
  };
}

export function computeAlerts(db: ErpDatabase): AlertItem[] {
  const cfg = db.config;
  const out: AlertItem[] = [];
  const push = (item: AlertItem): void => {
    out.push({ ...item, key: `${item.classe}:${item.key}` });
  };

  const cliName = (id: string) => db.clientes.find((c) => c.id === id)?.nome ?? '—';
  const fornName = (id?: string) => db.fornecedores.find((f) => f.id === id)?.nome ?? '—';

  for (const p of db.pedidos) {
    if (isOrderActive(p)) {
      const d = daysToIso(p.prazo);
      const faseNome = FASES[FASE_IDX[p.fase] ?? 0]?.nome ?? p.fase;
      if (d !== null && d < 0) {
        push({
          classe: 'prazo',
          key: `late:${p.id}`,
          sev: 'critico',
          titulo: `${orderCode(p)} atrasado ${-d} dia(s)`,
          detalhe: `${cliName(p.clienteId)} · ${faseNome} · prazo combinado ${formatDateBr(p.prazo)}`,
          ref: orderCode(p),
          actionType: 'order',
          targetId: p.id,
        });
      } else if (d !== null && d <= 1) {
        push({
          classe: 'prazo',
          key: `soon:${p.id}`,
          sev: 'atencao',
          titulo: `Prazo combinado ${orderCode(p)}: vence ${d === 0 ? 'hoje' : 'amanhã'}`,
          detalhe: `${cliName(p.clienteId)} · ${faseNome} · entrega ${formatDateBr(p.prazo)}`,
          ref: orderCode(p),
          actionType: 'order',
          targetId: p.id,
        });
      }

      if (p.expectativaEntrega) {
        const expD = daysToIso(p.expectativaEntrega);
        if (expD !== null && expD <= 0) {
          push({
            classe: 'prazo',
            key: `exp:${p.id}`,
            sev: expD < 0 ? 'critico' : 'atencao',
            titulo: `Expectativa de entrega ${expD === 0 ? 'hoje' : `excedida há ${-expD}d`}: ${orderCode(p)}`,
            detalhe: `${cliName(p.clienteId)} · expectativa ${formatDateBr(p.expectativaEntrega)}`,
            ref: orderCode(p),
            actionType: 'order',
            targetId: p.id,
          });
        }
      }

      if (p.fase === 'expedicao' && p.entrega?.status === 'agendado') {
        const de = daysToIso(p.entrega.data);
        if (de !== null && de < 0) {
          push({
            classe: 'prazo',
            key: `agpass:${p.id}`,
            sev: 'critico',
            titulo: `Entrega de ${orderCode(p)} não concluída`,
            detalhe: `Agendada para ${formatDateBr(p.entrega.data)} ${p.entrega.hora ?? ''}`,
            ref: orderCode(p),
            actionType: 'order',
            targetId: p.id,
          });
        } else if (de === 0) {
          push({
            classe: 'prazo',
            key: `aghoje:${p.id}`,
            sev: 'atencao',
            titulo: `Hoje ${p.entrega.hora ?? ''}: ${ENTREGA_TIPOS[p.entrega.tipo]}`,
            detalhe: `${orderCode(p)} · ${cliName(p.clienteId)}`,
            ref: orderCode(p),
            actionType: 'order',
            targetId: p.id,
          });
        }
      }
    }

    if (p.fase === 'orcamento') {
      const valD = daysToIso(p.validade);
      if (valD !== null && valD < 0) {
        push({
          classe: 'vencimento',
          key: `val:${p.id}`,
          sev: 'atencao',
          titulo: `Validade do orçamento ${orderCode(p)} expirada`,
          detalhe: `${cliName(p.clienteId)} · venceu em ${formatDateBr(p.validade)}`,
          ref: orderCode(p),
          actionType: 'order',
          targetId: p.id,
        });
      }
      if (p.itens.length > 0 && calcOrderTotals(p, db).totalCents <= 0) {
        push({
          classe: 'anomalia',
          key: `zero:${p.id}`,
          sev: 'critico',
          titulo: `Orçamento ${orderCode(p)} sem valor`,
          detalhe: `${cliName(p.clienteId)} · revise os preços dos itens`,
          ref: orderCode(p),
          actionType: 'order',
          targetId: p.id,
        });
      }
      if (!isOrderParked(p, db) && p.enviado && daysSinceTs(p.enviadoEm ?? p.criado) >= cfg.diasSemRetorno) {
        push({
          classe: 'pendencia',
          key: `ret:${p.id}`,
          sev: 'atencao',
          titulo: `Sem retorno do cliente: ${orderCode(p)}`,
          detalhe: `${cliName(p.clienteId)} · enviado há ${daysSinceTs(p.enviadoEm ?? p.criado)} dias`,
          ref: orderCode(p),
          actionType: 'order',
          targetId: p.id,
        });
      }
    }

    if (p.pausado && isOrderActive(p)) {
      const dias = daysSinceTs(p.pausado.ts);
      push({
        classe: 'pendencia',
        key: `pausa:${p.id}`,
        sev: dias >= cfg.diasParado ? 'critico' : 'atencao',
        titulo: `${orderCode(p)} pausado há ${dias} dia(s)`,
        detalhe: `${cliName(p.clienteId)} · ${p.pausado.motivo}`,
        ref: orderCode(p),
        actionType: 'order',
        targetId: p.id,
      });
    } else if (isOrderActive(p) && daysSinceTs(lastOrderMove(p)) >= cfg.diasParado) {
      push({
        classe: 'pendencia',
        key: `parado:${p.id}`,
        sev: 'atencao',
        titulo: `${orderCode(p)} sem movimentação há ${daysSinceTs(lastOrderMove(p))} dias`,
        detalhe: cliName(p.clienteId),
        ref: orderCode(p),
        actionType: 'order',
        targetId: p.id,
      });
    }

    if (p.fase === 'qualidade') {
      push({
        classe: 'pendencia',
        key: `qual:${p.id}`,
        sev: 'atencao',
        titulo: `${orderCode(p)} aguarda conferência de qualidade`,
        detalhe: cliName(p.clienteId),
        ref: orderCode(p),
        actionType: 'order',
        targetId: p.id,
      });
    }

    if (p.fase === 'expedicao' && p.entrega?.status !== 'agendado') {
      push({
        classe: 'pendencia',
        key: `agendar:${p.id}`,
        sev: 'atencao',
        titulo: `${orderCode(p)} pronto — agendar ${ENTREGA_TIPOS[p.entregaTipo].toLowerCase()}`,
        detalhe: cliName(p.clienteId),
        ref: orderCode(p),
        actionType: 'order',
        targetId: p.id,
      });
    }

    if (isNfPending(p) && p.concluidoEm) {
      const d = daysSinceTs(p.concluidoEm);
      push({
        classe: 'fiscal',
        key: `nf:${p.id}`,
        sev: d >= 3 ? 'critico' : 'atencao',
        titulo: `${orderCode(p)} entregue sem nota fiscal`,
        detalhe: `${cliName(p.clienteId)} · ${formatBrl(p.totalCents ?? 0)} · concluído há ${d} dia(s)`,
        ref: orderCode(p),
        actionType: 'fiscal',
        targetId: p.id,
      });
    }
  }

  for (const f of db.financeiro) {
    if (f.pago || f.cancelado) continue;
    const d = daysToIso(f.vencimento);
    if (d === null) continue;
    const who = f.tipo === 'receber' ? cliName(f.clienteId ?? '') : f.fornecedorId ? fornName(f.fornecedorId) : f.categoria;
    if (d < 0) {
      push({
        classe: 'vencimento',
        key: `fin:${f.id}`,
        sev: 'critico',
        titulo: `${f.tipo === 'receber' ? 'A receber' : 'A pagar'} vencido há ${-d}d · ${formatBrl(f.valorCents)}`,
        detalhe: `${f.descricao} · ${who}`,
        ref: f.codigo,
        actionType: 'finance',
        targetId: f.id,
      });
    } else if (d <= 3) {
      push({
        classe: 'vencimento',
        key: `fin:${f.id}`,
        sev: 'atencao',
        titulo: `${f.tipo === 'receber' ? 'Receber' : 'Pagar'} ${d === 0 ? 'hoje' : `em ${d}d`} · ${formatBrl(f.valorCents)}`,
        detalhe: `${f.descricao} · ${who}`,
        ref: f.codigo,
        actionType: 'finance',
        targetId: f.id,
      });
    }
  }

  for (const m of db.materiais) {
    if (m.inativo) continue;
    const minReq = effectiveMaterialMinStock(m);
    if (minReq <= 0) continue;
    const saldo = materialSaldo(db, m.id);
    if (saldo < minReq) {
      push({
        classe: 'estoque',
        key: `min:${m.id}`,
        sev: saldo <= 0 ? 'critico' : 'atencao',
        titulo: `${saldo <= 0 ? 'Sem estoque' : 'Estoque baixo (< mínimo)'}: ${m.nome}`,
        detalhe: `${formatNum(saldo)} ${m.unidade} · mínimo ${formatNum(minReq)} ${m.unidade} · repor via fornecedor`,
        ref: m.codigo,
        actionType: 'lot',
        targetId: m.id,
      });
    }
  }

  const openDeficitsByMat = new Map<string, number>();
  for (const def of db.deficits) {
    if (def.status === 'aberto' && def.qtdAberta > 0) {
      openDeficitsByMat.set(def.materialId, (openDeficitsByMat.get(def.materialId) ?? 0) + def.qtdAberta);
    }
  }
  for (const [matId, qtdDeficit] of openDeficitsByMat.entries()) {
    const mat = db.materiais.find((m) => m.id === matId);
    if (!mat) continue;
    push({
      classe: 'estoque',
      key: `deficit:${matId}`,
      sev: 'critico',
      titulo: `Déficit pendente em OS: ${mat.cor?.trim() || mat.nome}`,
      detalhe: `Falta de ${formatNum(qtdDeficit)} ${mat.unidade} aguardando entrada de material/fornecedor`,
      ref: mat.codigo,
      actionType: 'lot',
      targetId: mat.id,
    });
  }

  for (const p of db.pedidos) {
    if (isOrderActive(p) && !p.autorizador) {
      push({
        classe: 'aprovacao',
        key: `sem_autorizador:${p.id}`,
        sev: 'critico',
        titulo: `${orderCode(p)} em execução sem Autorizador`,
        detalhe: `${cliName(p.clienteId)} · registre nome, cargo, documento e contato do solicitante`,
        ref: orderCode(p),
        actionType: 'order',
        targetId: p.id,
      });
    }
  }

  for (const a of db.ativos) {
    if (a.estado === 'baixado') continue;
    if (a.proxManutencao) {
      const d = daysToIso(a.proxManutencao);
      if (d !== null && d <= 15) {
        push({
          classe: 'vencimento',
          key: `man:${a.id}`,
          sev: d < 0 ? 'critico' : 'atencao',
          titulo: `${d < 0 ? 'Calibração/manutenção vencida' : `Manutenção em ${d}d`}: ${a.nome}`,
          detalhe: `${a.codigo} · ${formatDateBr(a.proxManutencao)}`,
          ref: a.codigo,
          actionType: 'asset',
          targetId: a.id,
        });
      }
    }
    if (a.estado === 'em uso' && a.retiradoEm && daysSinceTs(a.retiradoEm) >= cfg.diasFerramenta) {
      push({
        classe: 'pendencia',
        key: `ferr:${a.id}`,
        sev: 'atencao',
        titulo: `${a.nome} não devolvido há ${daysSinceTs(a.retiradoEm)} dias`,
        detalhe: `${a.codigo} · com ${a.responsavel}`,
        ref: a.codigo,
        actionType: 'asset',
        targetId: a.id,
      });
    }
  }

  for (const c of db.compras) {
    if (c.status === 'aberto' && c.previsao) {
      const d = daysToIso(c.previsao);
      if (d !== null && d < 0) {
        push({
          classe: 'pendencia',
          key: `cmp:${c.id}`,
          sev: 'atencao',
          titulo: `Compra ${c.codigo} atrasada`,
          detalhe: `${fornName(c.fornecedorId)} · previsão ${formatDateBr(c.previsao)}`,
          ref: c.codigo,
          actionType: 'purchase',
          targetId: c.id,
        });
      }
    }
  }

  const hasOperationalActivity =
    db.pedidos.length > 0 ||
    db.clientes.length > 0 ||
    db.materiais.length > 0 ||
    db.ativos.length > 0 ||
    db.financeiro.length > 0 ||
    db.compras.length > 0 ||
    Object.keys(db.legal).length > 0;

  for (const rule of LEGAL) {
    const v = db.legal[rule.id];
    const dias = v?.verificadoEm ? daysSinceTs(v.verificadoEm) : null;
    if (hasOperationalActivity && (dias === null || dias >= cfg.diasRevisaoLegal)) {
      push({
        classe: 'legislacao',
        key: `rev:${rule.id}`,
        sev: 'atencao',
        titulo: `Revisar: ${rule.norma}`,
        detalhe: `${rule.tema} · ${dias === null ? 'nunca verificada' : `verificada há ${dias} dias`}`,
        ref: rule.norma,
        actionType: 'legal',
        targetId: rule.id,
      });
    }
    if (rule.param === 'coberturaLateral' && rule.min && cfg.coberturaLateral < rule.min) {
      push({
        classe: 'legislacao',
        key: `param:${rule.id}`,
        sev: 'critico',
        titulo: 'Parâmetro abaixo do mínimo legal',
        detalhe: `Cobertura lateral ${formatNum(cfg.coberturaLateral * 100, 1)}% < ${formatNum(rule.min * 100, 2)}%`,
        ref: rule.norma,
        actionType: 'settings',
      });
    }
    if (rule.param === 'limiteVeiculoLongo' && rule.max && cfg.limiteVeiculoLongo > rule.max) {
      push({
        classe: 'legislacao',
        key: `param:${rule.id}`,
        sev: 'atencao',
        titulo: `Limite “Veículo Longo” acima de ${rule.max} m`,
        detalhe: rule.norma,
        ref: rule.norma,
        actionType: 'settings',
      });
    }
  }

  // Alertas recorrentes de inatividade de clientes (30d sem serviço -> exibe 3d -> oculta -> reinicia ciclo 30d)
  const inactivityCfg = {
    periodoDias: cfg.inatividadeClienteDias ?? 30,
    janelaDias: cfg.inatividadeJanelaDias ?? 3,
    cicloDias: cfg.inatividadeCicloDias ?? 30,
  };
  for (const cli of db.clientes) {
    if (cli.inativo) continue;
    const clientServices = db.pedidos.filter(
      (p) => p.clienteId === cli.id && p.fase !== 'cancelado' && p.fase !== 'perdido',
    );
    if (clientServices.length === 0) continue;
    const lastTs = Math.max(...clientServices.map((p) => p.concluidoEm ?? p.aprovadoEm ?? p.criado));
    const daysInactive = daysSinceTs(lastTs);
    const evalRes = evaluateClientInactivityAlert(daysInactive, inactivityCfg);
    if (evalRes.active) {
      push({
        classe: 'pendencia',
        key: `inativo:${cli.id}:c${evalRes.cycleNumber}`,
        sev: 'atencao',
        titulo: `Cliente sem novos serviços há ${daysInactive} dias: ${cli.nome}`,
        detalhe: `Ciclo #${evalRes.cycleNumber} · alerta visível por mais ${evalRes.daysRemainingInWindow} dia(s) · último serviço em ${formatDateBr(isoOfTs(lastTs))}`,
        ref: cli.codigo,
        actionType: 'client',
        targetId: cli.id,
      });
    }
  }

  for (const an of db.anomalias) {
    if (an.status === 'aberta') {
      push({
        classe: 'anomalia',
        key: an.id,
        sev: an.sev === 'critico' ? 'critico' : 'atencao',
        titulo: an.titulo,
        detalhe: `${an.detalhe} · por ${an.user}`,
        ref: an.ref,
        actionType: an.refId ? 'order' : 'audit',
        ...(an.refId ? { targetId: an.refId } : {}),
      });
    }
  }

  const today = todayIso();
  const sevRank: Record<AlertItem['sev'], number> = { critico: 0, atencao: 1, info: 2 };
  return out
    .filter((item) => {
      const st = db.alertas.estado[item.key];
      if (!st) return true;
      const isDailyStockAlert = item.key.startsWith('estoque:min:') || item.key.startsWith('estoque:deficit:');
      if (isDailyStockAlert) {
        if (st.ack && isoOfTs(st.ack) === today) return false;
        if (st.snooze && st.snooze > Date.now() && isoOfTs(st.snooze - 1) === today) return false;
        return true;
      }
      if (st.ack) return false;
      if (st.snooze && st.snooze > Date.now()) return false;
      return true;
    })
    .sort((a, b) => sevRank[a.sev] - sevRank[b.sev]);
}

export function ackAlert(db: ErpDatabase, key: string, nota = ''): void {
  const existing = db.alertas.estado[key] ?? { first: Date.now(), sev: 'atencao' as const };
  existing.ack = Date.now();
  existing.nota = nota;
  db.alertas.estado[key] = existing;
  if (key.startsWith('anomalia:')) {
    const id = key.slice('anomalia:'.length);
    const an = db.anomalias.find((a) => a.id === id);
    if (an) {
      an.status = 'resolvida';
      an.resolvidaEm = Date.now();
      an.nota = nota;
    }
  }
}

export function snoozeAlert(db: ErpDatabase, key: string, days = 1): void {
  const existing = db.alertas.estado[key] ?? { first: Date.now(), sev: 'atencao' as const };
  if (key.startsWith('estoque:min:') || key.startsWith('estoque:deficit:')) {
    const endOfToday = new Date();
    endOfToday.setHours(23, 59, 59, 999);
    existing.snooze = endOfToday.getTime();
  } else {
    existing.snooze = Date.now() + days * 86_400_000;
  }
  db.alertas.estado[key] = existing;
}
