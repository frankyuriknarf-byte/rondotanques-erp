interface BrandWordmarkProps {
  companyName?: string;
  variant: 'desktop' | 'mobile' | 'vertical';
  includeSrLabel?: boolean;
  className?: string;
}

const DEFAULT_COMPANY_NAME = 'Rondotanques Adesivos';

function splitBrandName(name: string): { full: string; main: string; accent: string } {
  const full = name.trim() || DEFAULT_COMPANY_NAME;
  const words = full.split(/\s+/).filter(Boolean);
  if (words.length <= 1) {
    return { full, main: full, accent: '' };
  }
  return {
    full,
    main: words.slice(0, -1).join(' '),
    accent: words[words.length - 1] ?? '',
  };
}

export function BrandWordmark({
  companyName = DEFAULT_COMPANY_NAME,
  variant,
  includeSrLabel = false,
  className = '',
}: BrandWordmarkProps) {
  const { full, main, accent } = splitBrandName(companyName);

  return (
    <span
      className={`brand-wordmark brand-wordmark--${variant} ${className}`.trim()}
      data-testid={`brand-wordmark-${variant}`}
    >
      {includeSrLabel ? (
        <span className="sr-only">{variant === 'vertical' ? full.toUpperCase() : full}</span>
      ) : null}
      <span aria-hidden="true" className="brand-wordmark-row">
        <span className="brand-wordmark-main">{main}</span>
        {accent ? (
          <span className="brand-wordmark-accent-wrap">
            <span className="brand-wordmark-sub">{accent}</span>
            <span className="brand-wordmark-line" />
          </span>
        ) : null}
      </span>
    </span>
  );
}
