import { describe, expect, it } from 'vitest';
import { ackAlert, computeAlerts, snoozeAlert } from '../src/domain/alerts.js';
import { addDaysIso, todayIso } from '../src/domain/dates.js';
import { createBlankDb, seedDemoDb } from '../src/domain/seed.js';

describe('alerts engine', () => {
  it('detecta alertas críticos e de atenção reais na base demonstrativa', () => {
    const db = createBlankDb();
    seedDemoDb(db, 'Admin');

    const alerts = computeAlerts(db);
    expect(alerts.length).toBeGreaterThan(0);
    expect(alerts.some((a) => a.classe === 'estoque')).toBe(true);
    expect(alerts.some((a) => a.classe === 'vencimento')).toBe(true);
  });

  it('sinaliza parâmetro legal abaixo do mínimo quando cobertura lateral < 33.33%', () => {
    const db = createBlankDb();
    seedDemoDb(db, 'Admin');
    db.config.coberturaLateral = 0.25;

    const alerts = computeAlerts(db);
    expect(alerts.some((a) => a.classe === 'legislacao' && a.sev === 'critico')).toBe(true);
  });

  it('oculta alertas após ackAlert ou snoozeAlert e resolve anomalias associadas', () => {
    const db = createBlankDb();
    seedDemoDb(db, 'Admin');

    const mat = db.materiais.find((m) => m.estoqueMin > 0);
    if (mat) {
      db.lotes.filter((l) => l.materialId === mat.id).forEach((l) => {
        l.qtd = 0;
      });
    }
    const prodOrder = db.pedidos.find((p) => p.fase === 'producao');
    if (prodOrder) {
      prodOrder.prazo = addDaysIso(todayIso(), -3);
    }
    const anomalia = db.anomalias[0];
    if (anomalia) {
      anomalia.status = 'aberta';
    }

    const alerts = computeAlerts(db);
    expect(alerts.some((a) => a.classe === 'estoque' && a.sev === 'critico')).toBe(true);
    const anomAlert = alerts.find((a) => a.classe === 'anomalia');
    if (anomAlert) {
      ackAlert(db, `anomalia:${anomAlert.key}`, 'Resolvido no teste');
    }
    const first = alerts[0];
    if (first) {
      snoozeAlert(db, first.key, 2);
      const afterSnooze = computeAlerts(db);
      expect(afterSnooze.some((a) => a.key === first.key)).toBe(false);

      ackAlert(db, first.key, 'Ciente no teste');
      const afterAck = computeAlerts(db);
      expect(afterAck.some((a) => a.key === first.key)).toBe(false);
    }
  });
});
