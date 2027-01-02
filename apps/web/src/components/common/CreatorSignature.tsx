interface CreatorSignatureProps {
  prefix?: string;
  className?: string;
  testId?: string;
}

/**
 * Assinatura discreta e monocromática do fabricante do sistema:
 * "Frank" em Poppins SemiBold (600) e "Yuri" em Poppins Thin (100).
 */
export function CreatorSignature({ prefix, className = '', testId }: CreatorSignatureProps) {
  return (
    <span
      data-testid={testId}
      className={`inline-flex items-baseline gap-1 font-['Poppins',sans-serif] leading-none whitespace-nowrap text-[var(--ink-3)] select-none ${className}`.trim()}
    >
      {prefix ? <span className="font-normal tracking-[0.01em] opacity-80">{prefix}</span> : null}
      <span className="inline-flex items-baseline gap-[0.22em] tracking-[-0.01em]">
        <span className="font-semibold">Frank</span>
        <span className="font-thin">Yuri</span>
      </span>
    </span>
  );
}
