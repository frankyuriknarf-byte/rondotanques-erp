import React from 'react';
import type { Vehicle } from '../../domain/types.js';

interface VehiclePlatesBadgeProps {
  vehicle: Pick<Vehicle, 'placa' | 'placasAdicionais'>;
  /** Tamanho compacto para cartões densos (Kanban/Fluxo). */
  compact?: boolean;
  className?: string;
}

/**
 * Exibe a 1ª placa (cavalo / veículo principal) em destaque e as placas de
 * reboque/semirreboque (2ª e 3ª) menores, lado a lado.
 */
export const VehiclePlatesBadge: React.FC<VehiclePlatesBadgeProps> = ({ vehicle, compact = false, className = '' }) => {
  const extras = (vehicle.placasAdicionais ?? []).filter((p) => p.trim().length > 0).slice(0, 2);
  return (
    <span className={`inline-flex items-center gap-1 align-middle ${className}`}>
      <span
        data-testid="vehicle-plate-primary"
        className={`mono rounded bg-[var(--ink)] font-bold tracking-wide text-white ${
          compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-xs'
        }`}
      >
        {vehicle.placa}
      </span>
      {extras.map((plate, idx) => (
        <span
          key={`${plate}-${idx}`}
          data-testid="vehicle-plate-secondary"
          title={idx === 0 ? 'Semirreboque / 1º reboque' : '2º reboque'}
          className="mono rounded border border-[var(--line-strong)] bg-[var(--surface-subtle)] px-1 py-px text-[9px] font-semibold tracking-wide text-[var(--ink-2)]"
        >
          {plate}
        </span>
      ))}
    </span>
  );
};
