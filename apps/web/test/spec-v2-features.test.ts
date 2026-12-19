import { describe, expect, it } from 'vitest';
import { computeAlerts, evaluateClientInactivityAlert } from '../src/domain/alerts.js';
import {
  calculateMaterialSubtotalCents,
  calculateServicePricing,
  inferMaterialCategoryType,
} from '../src/domain/pricing.js';
import { createBlankDb } from '../src/domain/seed.js';
import { computePurchaseBiMetrics } from '../src/components/charts/PurchaseBiCharts.js';

describe('Especificação v2 — Precificação, Inatividade Recorrente e Compras BI (sem dados fictícios)', () => {
  it('calcula composição de custos, lucro bruto, margem percentual e markup conforme fórmulas oficiais', () => {
    expect(calculateMaterialSubtotalCents(2.5, 4_000)).toBe(10_000);

    const res = calculateServicePricing({
      materiais: [
        { quantidadeUtilizada: 2, custoUnitarioCents: 5_000 }, // R$ 100,00
        { quantidadeUtilizada: 1, custoUnitarioCents: 2_500 }, // R$ 25,00
      ],
      custoMaoDeObraCents: 7_500, // R$ 75,00 -> total R$ 200,00
      valorVendaTotalCents: 40_000, // R$ 400,00 -> lucro R$ 200,00
    });

    expect(res.custoTotalMateriaisCents).toBe(12_500);
    expect(res.custoTotalServicoCents).toBe(20_000);
    expect(res.lucroBrutoCents).toBe(20_000);
    expect(res.margemLucroPercentual).toBe(50);
    expect(res.markupPercentual).toBe(100);
  });

  it('dispara alerta recorrente de inatividade aos 30 dias, exibe por 3 dias, oculta e reinicia aos 60 dias', () => {
    expect(evaluateClientInactivityAlert(29).active).toBe(false);
    expect(evaluateClientInactivityAlert(30)).toEqual({ active: true, cycleNumber: 1, daysRemainingInWindow: 3 });
    expect(evaluateClientInactivityAlert(31)).toEqual({ active: true, cycleNumber: 1, daysRemainingInWindow: 2 });
    expect(evaluateClientInactivityAlert(32)).toEqual({ active: true, cycleNumber: 1, daysRemainingInWindow: 1 });
    expect(evaluateClientInactivityAlert(33).active).toBe(false);
    expect(evaluateClientInactivityAlert(59).active).toBe(false);
    expect(evaluateClientInactivityAlert(60)).toEqual({ active: true, cycleNumber: 2, daysRemainingInWindow: 3 });
    expect(evaluateClientInactivityAlert(62)).toEqual({ active: true, cycleNumber: 2, daysRemainingInWindow: 1 });
    expect(evaluateClientInactivityAlert(63).active).toBe(false);
  });

  it('não gera alertas de inatividade em base vazia (zero dados fictícios) e gera apenas para cliente real inativo', () => {
    const db = createBlankDb();
    expect(computeAlerts(db).some((a) => a.key.includes('inativo:'))).toBe(false);

    const ts31DaysAgo = Date.now() - 31 * 86_400_000;
    db.clientes.push({
      id: 'cli-real-1',
      codigo: 'CLI-0001',
      nome: 'Transportadora Real',
      tipo: 'PJ',
      doc: '',
      fone: '',
      email: '',
      cidade: 'Vilhena/RO',
      endereco: '',
      criado: ts31DaysAgo,
    });
    db.pedidos.push({
      id: 'ord-real-1',
      codigo: 'ORC-00001',
      ov: 'OV-00001',
      rastreio: 'RF-2612-0001',
      clienteId: 'cli-real-1',
      veiculoIds: [],
      itens: [],
      desconto: 0,
      freteCents: 0,
      condicao: 'avista',
      prazoDias: 2,
      prazo: '2026-11-15',
      validade: '2026-11-20',
      entregaTipo: 'retirada',
      prioridade: 'normal',
      obs: '',
      fase: 'concluido',
      prodEtapa: 2,
      enviado: true,
      retrabalhos: 0,
      inspecoes: [],
      vendedor: 'Admin',
      criado: ts31DaysAgo,
      concluidoEm: ts31DaysAgo,
      consumos: [],
      historico: [],
    });

    const alerts = computeAlerts(db);
    expect(alerts.some((a) => a.key === 'pendencia:inativo:cli-real-1:c1')).toBe(true);
  });

  it('classifica materiais em insumo, consumivel e ferramenta e calcula BI de compras sem seeds', () => {
    expect(inferMaterialCategoryType('Adesivos')).toBe('insumo');
    expect(inferMaterialCategoryType('Uso diário / Consumível')).toBe('consumivel');
    expect(inferMaterialCategoryType('Equipamento / Ferramenta')).toBe('ferramenta');

    const db = createBlankDb();
    const emptyBi = computePurchaseBiMetrics(db, () => true);
    expect(emptyBi.totalSpendCents).toBe(0);
    expect(emptyBi.abcMaterials).toHaveLength(0);
  });
});
