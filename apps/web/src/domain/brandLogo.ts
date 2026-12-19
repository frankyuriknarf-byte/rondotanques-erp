/** Símbolo orbital isolado (logo_1.pdf) e logomarca horizontal monocromática (logo_2.pdf). */
export const ORBITAL_EMBLEM_VIEWBOX = '0 0 56.65 49.13';

export const ORBITAL_EMBLEM_PATH_DS = [
  'M48.75 19.01l-8.16 3.87c-1.92 6.75-4.77 9.73-10.98 11.09 11.99-1.28 16.8-7.16 19.14-14.96z',
  'M7.45 31.33l7.93-4.32c1.54-6.85 4.21-9.98 10.34-11.69-11.9 1.95-16.37 8.09-18.27 16.01z',
  'M40.54 21.35c-3.6-9.15-22.61-14.34-32.51 3.59 5.1-21.35 29.95-19.07 46.49-11.81l-13.98 8.22z',
  'M16 27.89c3.71 9.1 22.79 14.05 32.46-4-4.83 21.42-29.71 19.45-46.34 12.4l13.88-8.4z',
] as const;

export const ORBITAL_EMBLEM_PATHS = ORBITAL_EMBLEM_PATH_DS.map(
  (d) => `<path d="${d}" fill="currentColor" />`,
).join('\n    ');

export const MONOCHROME_LOGO_VIEWBOX = '0 0 820 116';
export const MONOCHROME_LOGO_ARIA = 'Rondotanques — Do lado de quem transporta o Brasil.';

/** Logomarca horizontal fiel ao PDF oficial (logo_2.pdf): 2 barras à esquerda + faixa central + 2 barras à direita. */
export const MONOCHROME_LOGO_PATHS = `<rect x="4" y="6" width="102" height="102" rx="16" fill="#424448" />
    <g transform="translate(16 20) scale(1.38)" style="color:#ffffff">
      ${ORBITAL_EMBLEM_PATHS.replace(/fill="currentColor"/g, 'fill="#ffffff"')}
    </g>
    <text x="126" y="70" font-family="'Arial Black', 'Segoe UI Black', 'Helvetica Neue', Arial, sans-serif" font-size="60" font-weight="900" letter-spacing="1.8" fill="#424448">RONDOTANQUES</text>
    <polygon points="124,108 150,108 166,81 140,81" fill="#424448" />
    <polygon points="159,108 185,108 201,81 175,81" fill="#424448" />
    <polygon points="194,108 721,108 737,81 210,81" fill="#424448" />
    <text x="466" y="99.5" text-anchor="middle" font-family="'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Helvetica, Arial, sans-serif" font-size="16" font-weight="600" letter-spacing="1.7" fill="#ffffff">DO LADO DE QUEM TRANSPORTA O BRASIL.</text>
    <polygon points="731,108 757,108 773,81 747,81" fill="#424448" />
    <polygon points="766,108 792,108 808,81 782,81" fill="#424448" />`;

/** Logotipo tipográfico horizontal puro (sem quadrado do símbolo quando o emblema está em marca d'água central). */
export const WORDMARK_ONLY_VIEWBOX = '0 0 700 112';
export const WORDMARK_ONLY_PATHS = `<text x="6" y="66" font-family="'Arial Black', 'Segoe UI Black', 'Helvetica Neue', Arial, sans-serif" font-size="60" font-weight="900" letter-spacing="1.8" fill="#424448">RONDOTANQUES</text>
    <polygon points="4,104 30,104 46,77 20,77" fill="#424448" />
    <polygon points="39,104 65,104 81,77 55,77" fill="#424448" />
    <polygon points="74,104 601,104 617,77 90,77" fill="#424448" />
    <text x="346" y="95.5" text-anchor="middle" font-family="'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Helvetica, Arial, sans-serif" font-size="16" font-weight="600" letter-spacing="1.7" fill="#ffffff">DO LADO DE QUEM TRANSPORTA O BRASIL.</text>
    <polygon points="611,104 637,104 653,77 627,77" fill="#424448" />
    <polygon points="646,104 672,104 688,77 662,77" fill="#424448" />`;

export function buildMonochromeLogoSvgHtml(opts?: { maxWidthPx?: number; opacity?: number; wordmarkOnly?: boolean }): string {
  const rawW = opts?.maxWidthPx ?? 310;
  const maxWidthPx = Number.isFinite(rawW) ? Math.min(800, Math.max(80, Math.round(rawW))) : 310;
  const rawOpacity = opts?.opacity ?? 0.92;
  const opacity = Number.isFinite(rawOpacity) ? Math.min(1, Math.max(0.02, rawOpacity)) : 0.92;
  const vb = opts?.wordmarkOnly ? WORDMARK_ONLY_VIEWBOX : MONOCHROME_LOGO_VIEWBOX;
  const paths = opts?.wordmarkOnly ? WORDMARK_ONLY_PATHS : MONOCHROME_LOGO_PATHS;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" role="img" aria-label="${MONOCHROME_LOGO_ARIA}" style="display:block;width:100%;max-width:${maxWidthPx}px;height:auto;margin:0 auto;opacity:${opacity}">
    ${paths}
  </svg>`;
}

/** Símbolo orbital isolado fiel a logo_1.pdf para marca d'água central em documentos A4. */
export function buildOrbitalEmblemWatermarkSvgHtml(opts?: { sizePx?: number; opacity?: number }): string {
  const rawSize = opts?.sizePx ?? 280;
  const sizePx = Number.isFinite(rawSize) ? Math.min(480, Math.max(120, Math.round(rawSize))) : 280;
  const rawOpacity = opts?.opacity ?? 0.055;
  const opacity = Number.isFinite(rawOpacity) ? Math.min(0.25, Math.max(0.02, rawOpacity)) : 0.055;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 110 110" width="${sizePx}" height="${sizePx}" role="img" aria-label="Marca d'água Rondotanques" style="display:block;width:${sizePx}px;height:${sizePx}px;opacity:${opacity}">
    <rect x="4" y="4" width="102" height="102" rx="18" fill="#424448" />
    <g transform="translate(16 19) scale(1.38)">
      ${ORBITAL_EMBLEM_PATHS.replace(/fill="currentColor"/g, 'fill="#ffffff"')}
    </g>
  </svg>`;
}
