import React from 'react';

export type TactileToggleSize = 'sm' | 'md';
export type TactileToggleVariant = 'binary' | 'theme';

export interface TactileToggleProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  size?: TactileToggleSize;
  variant?: TactileToggleVariant;
  disabled?: boolean;
  id?: string;
  name?: string;
  'aria-label'?: string;
  title?: string;
  'data-testid'?: string;
  className?: string;
}

/**
 * Interruptor tátil inspirado em usinagem metálica (polegar recartilhado em diamante,
 * trilha côncava com gravação | / ○ e animação sutil via transform).
 * Respeita os tokens do tema: Laranja no Claro (Frost) e Verde Limão no Escuro (Graphite).
 */
export const TactileToggle: React.FC<TactileToggleProps> = ({
  checked,
  onChange,
  size = 'sm',
  variant = 'binary',
  disabled = false,
  id,
  name,
  'aria-label': ariaLabel,
  title,
  'data-testid': testId,
  className = '',
}) => {
  const handleClick = () => {
    if (disabled) return;
    onChange(!checked);
  };

  return (
    <button
      id={id}
      name={name}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      title={title}
      data-testid={testId}
      data-size={size}
      data-variant={variant}
      data-checked={checked ? 'true' : 'false'}
      disabled={disabled}
      onClick={handleClick}
      className={`tactile-switch ${className}`.trim()}
    >
      <span className="tactile-switch-bezel" aria-hidden="true">
        <span className="tactile-switch-track">
          <span className="tactile-switch-glyph tactile-switch-glyph-on" />
          <span className="tactile-switch-glyph tactile-switch-glyph-off" />
          <span className="tactile-switch-thumb">
            <span className="tactile-switch-knurl" />
          </span>
        </span>
      </span>
    </button>
  );
};
