import React from 'react';

export type ExpoGlassStyle = 'regular' | 'clear' | 'dark' | 'lime' | 'none';

const GLASS_CLASS: Record<ExpoGlassStyle, string> = {
  regular: 'expo-glass',
  clear: 'expo-glass-clear',
  dark: 'expo-glass-dark',
  lime: 'expo-glass-lime',
  none: '',
};

interface GlassContainerProps extends React.HTMLAttributes<HTMLDivElement> {
  spacing?: 'tight' | 'normal' | 'loose';
  tint?: 'light' | 'dark';
  unstyled?: boolean;
  nowrap?: boolean;
  children: React.ReactNode;
}

/**
 * Agrupa pequenos botões/controles sob uma cápsula óptica translúcida inspirada no
 * `GlassContainer` do `expo-glass-effect`, harmonizando superfícies adjacentes.
 */
export const GlassContainer: React.FC<GlassContainerProps> = ({
  spacing = 'tight',
  tint = 'light',
  unstyled = false,
  nowrap = false,
  className = '',
  children,
  ...rest
}) => {
  const gapClass = unstyled
    ? 'gap-2'
    : spacing === 'loose'
      ? 'gap-2 p-1.5'
      : spacing === 'normal'
        ? 'gap-1.5 p-1'
        : 'gap-1 p-1';
  const shellClass = unstyled
    ? ''
    : tint === 'dark'
      ? 'expo-glass-container-dark rounded-2xl sm:rounded-full'
      : 'expo-glass-container rounded-2xl sm:rounded-full';

  return (
    <div
      className={`inline-flex max-w-full ${nowrap ? 'flex-nowrap' : 'flex-wrap'} items-center ${shellClass} ${gapClass} ${className}`}
      {...rest}
    >
      {children}
    </div>
  );
};

interface GlassViewProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  glassEffectStyle?: ExpoGlassStyle;
  isInteractive?: boolean;
  tintColor?: string;
  children: React.ReactNode;
}

/**
 * Superfície óptica web inspirada no `GlassView` do `expo-glass-effect` (regular/clear/dark/lime),
 * reservada exclusivamente para botões compactos e pontos focais com resposta tátil `scale(0.97)`.
 */
export const GlassView: React.FC<GlassViewProps> = ({
  glassEffectStyle = 'regular',
  isInteractive = true,
  tintColor,
  className = '',
  style,
  type = 'button',
  children,
  ...rest
}) => {
  const baseClass = GLASS_CLASS[glassEffectStyle];
  const interactiveClass = isInteractive ? 'pressable expo-glass-interactive' : '';
  const mergedStyle = tintColor ? { ...style, backgroundColor: tintColor } : style;

  return (
    <button
      type={type}
      style={mergedStyle}
      className={`${baseClass} ${interactiveClass} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
};
