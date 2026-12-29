import { isOrderActive } from './calc.js';
import type { ErpDatabase } from './types.js';

export interface RadialSubAction {
  id: string;
  label: string;
  action: 'navigate' | 'search' | 'new-quote' | 'calendar';
  tab?: string;
}

export interface RadialHubItem {
  id: string;
  label: string;
  metricValue: string;
  metricUnit: string;
  subActions: readonly RadialSubAction[];
}

export function polarToCartesian(
  cx: number,
  cy: number,
  radius: number,
  angleDeg: number,
): { x: number; y: number } {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + radius * Math.cos(rad),
    y: cy + radius * Math.sin(rad),
  };
}

export interface RadialWedgeArc {
  start: number;
  end: number;
  mid: number;
  span: number;
}

/**
 * Calcula arcos angulares dinâmicos onde a pétala ativa/focada se expande
 * (ref. vídeo SaveInta...AQNUsyN — Calendar/Search expandidos) e as demais
 * pétalas encolhem suavemente para completar 360° sem sobreposição.
 */
export function computeDynamicWedgeAngles(
  count: number,
  activeIdx: number | null,
  gapDeg = 4.2,
): RadialWedgeArc[] {
  if (count <= 0) return [];
  if (count === 1) {
    return [{ start: 0, end: 360, mid: 180, span: 360 }];
  }

  const baseSpan = 360 / count;
  if (activeIdx === null || activeIdx < 0 || activeIdx >= count) {
    return Array.from({ length: count }, (_, idx) => {
      const start = idx * baseSpan + gapDeg / 2;
      const end = (idx + 1) * baseSpan - gapDeg / 2;
      return { start, end, mid: (start + end) / 2, span: end - start };
    });
  }

  const activeSpan = Math.min(108, Math.max(baseSpan + 28, 72));
  const restSpan = (360 - activeSpan) / (count - 1);
  const nominalCenter = activeIdx * baseSpan + baseSpan / 2;
  const activeStartFull = nominalCenter - activeSpan / 2;

  const result: RadialWedgeArc[] = new Array<RadialWedgeArc>(count);
  let cursor = activeStartFull + activeSpan;

  result[activeIdx] = {
    start: activeStartFull + gapDeg / 2,
    end: activeStartFull + activeSpan - gapDeg / 2,
    mid: nominalCenter,
    span: activeSpan - gapDeg,
  };

  for (let offset = 1; offset < count; offset += 1) {
    const idx = (activeIdx + offset) % count;
    const start = cursor + gapDeg / 2;
    const end = cursor + restSpan - gapDeg / 2;
    result[idx] = { start, end, mid: (start + end) / 2, span: end - start };
    cursor += restSpan;
  }

  return result;
}

/**
 * Gera o path SVG de uma pétala anular (wedge arredondado) idêntico ao dial do vídeo
 * SaveInta...AQNUsyN..., usado tanto no anel interno (módulos) quanto no anel externo (sub-ações).
 */
export function computeAnnularWedgePath(
  cx: number,
  cy: number,
  innerRadius: number,
  outerRadius: number,
  startAngleDeg: number,
  endAngleDeg: number,
): string {
  const largeArc = endAngleDeg - startAngleDeg > 180 ? 1 : 0;
  const p1 = polarToCartesian(cx, cy, outerRadius, startAngleDeg);
  const p2 = polarToCartesian(cx, cy, outerRadius, endAngleDeg);
  const p3 = polarToCartesian(cx, cy, innerRadius, endAngleDeg);
  const p4 = polarToCartesian(cx, cy, innerRadius, startAngleDeg);
  return [
    `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`,
    `A ${outerRadius} ${outerRadius} 0 ${largeArc} 1 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`,
    `L ${p3.x.toFixed(2)} ${p3.y.toFixed(2)}`,
    `A ${innerRadius} ${innerRadius} 0 ${largeArc} 0 ${p4.x.toFixed(2)} ${p4.y.toFixed(2)}`,
    'Z',
  ].join(' ');
}

/**
 * Constrói os 8 setores do Dial Radial Central (Shift+Tab) com métricas ao vivo do ERP
 * e respeitando o RBAC de cada perfil.
 */
export function buildRadialHubItems(
  db: ErpDatabase,
  allowedMods: '*' | readonly string[],
  alertCount: number,
): RadialHubItem[] {
  const activeOrders = db.pedidos.filter(isOrderActive).length;
  const openQuotes = db.pedidos.filter((p) => p.fase === 'orcamento').length;
  const openReceivables = db.financeiro.filter((f) => f.tipo === 'receber' && !f.pago && !f.cancelado).length;
  const activeClients = db.clientes.filter((c) => !c.inativo).length;
  const activeMaterials = db.materiais.filter((m) => !m.inativo).length;

  const catalog: RadialHubItem[] = [
    {
      id: 'overview',
      label: 'Visão Geral',
      metricValue: String(activeOrders),
      metricUnit: activeOrders === 1 ? 'pedido ativo' : 'pedidos ativos',
      subActions: [
        { id: 'overview-cal', label: 'Calendário', action: 'calendar' },
        { id: 'overview-search', label: 'Buscar', action: 'search' },
        { id: 'overview-new', label: 'Novo', action: 'new-quote' },
      ],
    },
    {
      id: 'kanban',
      label: 'Kanban',
      metricValue: String(openQuotes),
      metricUnit: openQuotes === 1 ? 'orçamento' : 'orçamentos',
      subActions: [
        { id: 'kanban-new', label: 'Novo', action: 'new-quote' },
        { id: 'kanban-board', label: 'Quadro', action: 'navigate', tab: 'kanban' },
        { id: 'kanban-search', label: 'Rastrear', action: 'search' },
      ],
    },
    {
      id: 'clientes',
      label: 'Clientes',
      metricValue: String(activeClients),
      metricUnit: activeClients === 1 ? 'cliente ativo' : 'clientes ativos',
      subActions: [
        { id: 'clientes-list', label: 'Lista', action: 'navigate', tab: 'clientes' },
        { id: 'clientes-search', label: 'Buscar', action: 'search' },
      ],
    },
    {
      id: 'almox',
      label: 'Estoque',
      metricValue: String(activeMaterials),
      metricUnit: activeMaterials === 1 ? 'material' : 'materiais',
      subActions: [
        { id: 'almox-go', label: 'Lotes', action: 'navigate', tab: 'almox' },
        { id: 'almox-new', label: 'Orçar', action: 'new-quote' },
      ],
    },
    {
      id: 'financeiro',
      label: 'Financeiro',
      metricValue: String(openReceivables),
      metricUnit: openReceivables === 1 ? 'a receber' : 'títulos abertos',
      subActions: [
        { id: 'fin-go', label: 'Caixa', action: 'navigate', tab: 'financeiro' },
        { id: 'fin-rep', label: 'MEI', action: 'navigate', tab: 'relatorios' },
      ],
    },
    {
      id: 'relatorios',
      label: 'Relatórios',
      metricValue: String(db.pedidos.length),
      metricUnit: 'registros',
      subActions: [
        { id: 'rep-go', label: 'Abrir', action: 'navigate', tab: 'relatorios' },
        { id: 'rep-docs', label: 'Docs', action: 'navigate', tab: 'documentos' },
        { id: 'rep-aud', label: 'Auditoria', action: 'navigate', tab: 'auditoria' },
      ],
    },
    {
      id: 'alertas',
      label: 'Alertas',
      metricValue: String(alertCount),
      metricUnit: alertCount === 1 ? 'pendência' : 'pendências',
      subActions: [
        { id: 'alt-go', label: 'Ver fila', action: 'navigate', tab: 'alertas' },
        { id: 'alt-kan', label: 'Kanban', action: 'navigate', tab: 'kanban' },
      ],
    },
    {
      id: 'ajustes',
      label: 'Ajustes',
      metricValue: String(db.audit.length),
      metricUnit: 'eventos log',
      subActions: [
        { id: 'aju-go', label: 'Sistema', action: 'navigate', tab: 'ajustes' },
        { id: 'aju-aud', label: 'Auditoria', action: 'navigate', tab: 'auditoria' },
      ],
    },
  ];

  if (allowedMods === '*') return catalog;
  return catalog.filter((item) => allowedMods.includes(item.id));
}
