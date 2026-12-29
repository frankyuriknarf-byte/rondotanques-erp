import React from 'react';
import { Check } from 'lucide-react';

interface AuthLockStage3DProps {
  verified: boolean;
  isDark: boolean;
  companyName: string;
  progress?: number;
  busy?: boolean;
  hasError?: boolean;
}

const RING_RADIUS = 54;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

/**
 * Palco Tátil 3D Monocromático (ref. SaveInta...AQORgvq — zero verde/roxo).
 * Anel circular preenche suavemente conforme a senha mascarada é digitada,
 * gira durante a validação PBKDF2, pulsa em vermelho com shake no erro
 * e transforma o cadeado em selo circular monocromático com check ao validar.
 */
export const AuthLockStage3D: React.FC<AuthLockStage3DProps> = ({
  verified,
  isDark,
  companyName,
  progress = 0,
  busy = false,
  hasError = false,
}) => {
  const clampedProgress = Math.max(0, Math.min(1, verified || hasError ? 1 : progress));
  const dashOffset = busy
    ? RING_CIRCUMFERENCE * 0.66
    : RING_CIRCUMFERENCE * (1 - clampedProgress);

  return (
    <div
      data-testid="auth-3d-stage"
      data-verified={verified ? 'true' : 'false'}
      data-progress={clampedProgress.toFixed(2)}
      data-error={hasError ? 'true' : 'false'}
      data-busy={busy ? 'true' : 'false'}
      className="auth-stage-recessed relative flex min-h-[156px] flex-col justify-between overflow-hidden p-4 sm:min-h-[220px] sm:p-6 md:min-h-[440px] md:p-7"
    >
      {/* Anéis concêntricos suaves irradiando do centro */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 flex items-center justify-center"
      >
        <div
          className="h-[156px] w-[156px] rounded-full"
          style={{ border: '1px solid var(--auth-ring-color)' }}
        />
        <div
          className="absolute h-[236px] w-[236px] rounded-full"
          style={{ border: '1px solid var(--auth-ring-color)' }}
        />
        <div
          className="absolute h-[324px] w-[324px] rounded-full"
          style={{ border: '1px solid var(--auth-ring-color)' }}
        />
        <div
          className="absolute h-[420px] w-[420px] rounded-full opacity-70"
          style={{ border: '1px solid var(--auth-ring-color)' }}
        />
      </div>

      {/* Topo discreto com marca */}
      <div className="relative z-10 flex items-center gap-2">
        <span className="h-2 w-2 rounded-full bg-[var(--accent)]" />
        <span className="mono text-[10px] font-semibold tracking-[0.12em] text-[var(--ink-3)] uppercase">
          {companyName}
        </span>
      </div>

      {/* Palco central: Anel circular de verificação + Cadeado 3D fosco <-> Selo monocromático verificado */}
      <div className="relative z-10 my-2 flex items-center justify-center md:my-6">
        <div
          className={`relative flex h-[112px] w-[112px] items-center justify-center rounded-full md:h-[172px] md:w-[172px] ${
            hasError ? 'auth-shake' : ''
          }`}
        >
          {/* Halo expansivo de reconhecimento ou negação */}
          {verified ? (
            <span
              aria-hidden="true"
              className="auth-ring-pulse-ok pointer-events-none absolute inset-0 rounded-full border-2 border-[var(--accent)]"
            />
          ) : hasError ? (
            <span
              aria-hidden="true"
              className="auth-ring-pulse-err pointer-events-none absolute inset-0 rounded-full border-2 border-[var(--red)]"
            />
          ) : null}

          {/* Anel circular de progresso/verificação (Video 3 — transform rotate GPU) */}
          <svg
            viewBox="0 0 120 120"
            aria-hidden="true"
            className={`pointer-events-none absolute inset-0 h-full w-full ${busy ? 'auth-ring-busy' : ''}`}
          >
            <defs>
              <linearGradient id="rtq-ring-grad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="var(--accent-strong)" />
                <stop offset="55%" stopColor="var(--accent)" />
                <stop offset="100%" stopColor="var(--accent-end)" />
              </linearGradient>
            </defs>
            <circle
              cx="60"
              cy="60"
              r="54"
              fill="none"
              stroke={isDark ? 'rgba(255,255,255,0.1)' : 'rgba(17,24,39,0.1)'}
              strokeWidth="2.5"
            />
            <circle
              cx="60"
              cy="60"
              r={RING_RADIUS}
              fill="none"
              stroke={hasError ? 'var(--red)' : 'url(#rtq-ring-grad)'}
              strokeWidth="2.75"
              strokeLinecap="round"
              strokeDasharray={RING_CIRCUMFERENCE}
              strokeDashoffset={dashOffset}
              transform={busy ? undefined : 'rotate(-90 60 60)'}
              style={{
                transition:
                  'stroke-dashoffset 220ms var(--ease-out), stroke 180ms ease, opacity 180ms ease',
              }}
              opacity={verified || busy || hasError || clampedProgress > 0 ? 0.94 : 0.16}
            />
          </svg>

          {/* Estado 1: Cadeado 3D fosco */}
          <div
            className="absolute inset-0 flex items-center justify-center transition-[opacity,transform,filter] duration-300 ease-[var(--ease-out)] motion-reduce:transition-opacity"
            style={{
              opacity: verified ? 0 : 1,
              transform: verified ? 'scale(0.88)' : 'scale(1)',
              filter: verified ? 'blur(2px)' : 'blur(0px)',
              pointerEvents: verified ? 'none' : 'auto',
            }}
          >
            <svg
              viewBox="0 0 180 190"
              className="h-[90px] w-[90px] drop-shadow-[0_22px_28px_rgba(17,24,39,0.22)] md:h-[148px] md:w-[148px]"
              aria-hidden="true"
            >
              <defs>
                <linearGradient id="rtq-shackle-grad" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor={isDark ? '#3B4252' : '#FFFFFF'} />
                  <stop offset="55%" stopColor={isDark ? '#232832' : '#E2E7EF'} />
                  <stop offset="100%" stopColor={isDark ? '#14171D' : '#C5CEDC'} />
                </linearGradient>
                <linearGradient id="rtq-body-grad" x1="15%" y1="5%" x2="85%" y2="95%">
                  <stop offset="0%" stopColor={isDark ? '#2B303B' : '#FFFFFF'} />
                  <stop offset="50%" stopColor={isDark ? '#1E222B' : '#F3F5F9'} />
                  <stop offset="100%" stopColor={isDark ? '#14171E' : '#DCE2EC'} />
                </linearGradient>
                <radialGradient id="rtq-keyhole-well" cx="50%" cy="40%" r="60%">
                  <stop offset="0%" stopColor={isDark ? '#0A0C10' : '#1E293B'} />
                  <stop offset="100%" stopColor={isDark ? '#050608' : '#0F172A'} />
                </radialGradient>
              </defs>

              {/* Haste 3D (Shackle) */}
              <path
                d="M58 84 V56 C58 34 72 22 90 22 C108 22 122 34 122 56 V84"
                fill="none"
                stroke="url(#rtq-shackle-grad)"
                strokeWidth="16"
                strokeLinecap="round"
              />
              <path
                d="M58 84 V56 C58 34 72 22 90 22 C108 22 122 34 122 56 V84"
                fill="none"
                stroke={isDark ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.85)'}
                strokeWidth="3"
                strokeLinecap="round"
                transform="translate(-2,-1.5)"
              />

              {/* Corpo 3D fosco */}
              <rect
                x="34"
                y="74"
                width="112"
                height="94"
                rx="26"
                fill="url(#rtq-body-grad)"
                stroke={isDark ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.95)'}
                strokeWidth="2"
              />
              {/* Reflexo superior sutil */}
              <rect
                x="42"
                y="80"
                width="96"
                height="14"
                rx="7"
                fill={isDark ? 'rgba(255,255,255,0.05)' : 'rgba(255,255,255,0.75)'}
              />

              {/* Miolo da fechadura */}
              <circle cx="90" cy="114" r="10.5" fill="url(#rtq-keyhole-well)" />
              <path d="M85.5 119 L94.5 119 L92.5 137 C92.2 139 87.8 139 87.5 137 Z" fill="url(#rtq-keyhole-well)" />
              {/* Micro brilho de accent no miolo */}
              <circle cx="90" cy="113" r="3" fill="var(--accent)" opacity="0.88" />
            </svg>
          </div>

          {/* Estado 2: Selo circular monocromático com check (zero verde) */}
          <div
            className="absolute inset-0 flex items-center justify-center transition-[opacity,transform,filter] duration-300 ease-[var(--ease-out)] motion-reduce:transition-opacity"
            style={{
              opacity: verified ? 1 : 0,
              transform: verified ? 'scale(1)' : 'scale(0.9)',
              filter: verified ? 'blur(0px)' : 'blur(2px)',
              pointerEvents: verified ? 'auto' : 'none',
            }}
          >
            <div
              className="grid h-[86px] w-[86px] place-items-center rounded-full shadow-[0_20px_44px_-10px_var(--accent-glow),inset_0_1.5px_0_rgba(255,255,255,0.34)] md:h-[116px] md:w-[116px]"
              style={{ backgroundImage: 'var(--accent-grad)', color: 'var(--accent-ink)' }}
            >
              <Check className="h-10 w-10 md:h-12 md:w-12" strokeWidth={2.5} />
            </div>
          </div>
        </div>
      </div>

      {/* Rodapé micro-eyebrow (Spec §3) */}
      <div className="relative z-10 flex items-center justify-between gap-2 text-[10.5px] font-semibold tracking-[0.08em] text-[var(--ink-3)] uppercase">
        <span>ACESSO SEGURO</span>
        <span
          className={`inline-flex items-center gap-1.5 ${
            verified ? 'text-[var(--accent-text)]' : hasError ? 'text-[var(--red)]' : 'text-[var(--ink-2)]'
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              verified ? 'bg-[var(--accent)]' : hasError ? 'bg-[var(--red)]' : 'bg-[var(--ink)]'
            }`}
          />
          {verified
            ? 'Identidade reconhecida'
            : hasError
              ? 'Acesso negado'
              : busy
                ? 'Validando…'
                : 'Protegido por Token'}
        </span>
      </div>
    </div>
  );
};
