import type { LightingScene, MetragemResult } from '../domain/types.js';

export function hasWebGLSupport(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    return Boolean(gl);
  } catch {
    return false;
  }
}

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

const SCENE_COLORS: Record<LightingScene, { bg: string; plate: string; stroke: string; text: string; accent: string }> = {
  studio: { bg: '#f4f6f9', plate: '#ffffff', stroke: '#1f2329', text: '#0f1114', accent: '#ff6210' },
  daylight: { bg: '#e8eff7', plate: '#fafcff', stroke: '#1e293b', text: '#0f172a', accent: '#ea580c' },
  night_led: { bg: '#0c0f14', plate: '#1d222b', stroke: '#b8f514', text: '#f5f7fa', accent: '#b8f514' },
};

/**
 * Fallback 2D cotado obrigatório em SVG (offline-first, sem dependência WebGL).
 * Mostra dimensões L×A, área útil, encaixe na bobina/chapa, sobras e ilhós no perímetro.
 */
export function buildDimensionedSvgPreview(
  result: MetragemResult,
  scene: LightingScene = 'studio',
): string {
  const palette = SCENE_COLORS[scene];
  const widthM = (result.dimensions.widthMm / 1000).toFixed(2);
  const heightM = (result.dimensions.heightMm / 1000).toFixed(2);

  const canvasW = 420;
  const canvasH = 240;
  const maxDrawW = 260;
  const maxDrawH = 140;
  const ratio = result.dimensions.widthMm / Math.max(1, result.dimensions.heightMm);
  const drawW = ratio >= maxDrawW / maxDrawH ? maxDrawW : Math.max(54, maxDrawH * ratio);
  const drawH = ratio >= maxDrawW / maxDrawH ? Math.max(40, maxDrawW / ratio) : maxDrawH;
  const x = (canvasW - drawW) / 2;
  const y = (canvasH - drawH) / 2 - 4;

  const hasEyelets = result.finishes.some((f) => f.id === 'ilhos');
  const eyeletDots: string[] = [];
  if (hasEyelets) {
    const countX = Math.max(2, Math.min(8, Math.round(drawW / 38)));
    const countY = Math.max(2, Math.min(6, Math.round(drawH / 38)));
    for (let i = 0; i <= countX; i++) {
      const px = x + (drawW * i) / countX;
      eyeletDots.push(`<circle cx="${px.toFixed(1)}" cy="${(y + 5).toFixed(1)}" r="2.2" fill="${palette.accent}" />`);
      eyeletDots.push(`<circle cx="${px.toFixed(1)}" cy="${(y + drawH - 5).toFixed(1)}" r="2.2" fill="${palette.accent}" />`);
    }
    for (let j = 1; j < countY; j++) {
      const py = y + (drawH * j) / countY;
      eyeletDots.push(`<circle cx="${(x + 5).toFixed(1)}" cy="${py.toFixed(1)}" r="2.2" fill="${palette.accent}" />`);
      eyeletDots.push(`<circle cx="${(x + drawW - 5).toFixed(1)}" cy="${py.toFixed(1)}" r="2.2" fill="${palette.accent}" />`);
    }
  }

  const label = escapeXml(result.materialName);
  const dimsText = escapeXml(`${widthM} m × ${heightM} m · ${result.dimensions.quantity} un`);
  const areaText = escapeXml(`Área útil: ${result.areaNetM2.toFixed(2)} m² · Plano: ${result.sheetOrRollPlan.unitsUsed}x`);

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${canvasW} ${canvasH}" width="${canvasW}" height="${canvasH}">
  <rect width="${canvasW}" height="${canvasH}" rx="16" fill="${palette.bg}" />
  <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${drawW.toFixed(1)}" height="${drawH.toFixed(1)}" rx="6" fill="${palette.plate}" stroke="${palette.stroke}" stroke-width="2" />
  ${eyeletDots.join('')}
  <line x1="${x.toFixed(1)}" y1="${(y - 14).toFixed(1)}" x2="${(x + drawW).toFixed(1)}" y2="${(y - 14).toFixed(1)}" stroke="${palette.accent}" stroke-width="1.5" />
  <text x="${(canvasW / 2).toFixed(1)}" y="${(y - 20).toFixed(1)}" text-anchor="middle" font-family="ui-monospace, monospace" font-size="11" font-weight="700" fill="${palette.text}">${widthM} m</text>
  <line x1="${(x - 14).toFixed(1)}" y1="${y.toFixed(1)}" x2="${(x - 14).toFixed(1)}" y2="${(y + drawH).toFixed(1)}" stroke="${palette.accent}" stroke-width="1.5" />
  <text x="${(x - 22).toFixed(1)}" y="${(y + drawH / 2 + 4).toFixed(1)}" text-anchor="end" font-family="ui-monospace, monospace" font-size="11" font-weight="700" fill="${palette.text}">${heightM} m</text>
  <text x="${(canvasW / 2).toFixed(1)}" y="${(y + drawH / 2 - 2).toFixed(1)}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11.5" font-weight="700" fill="${palette.text}">${label}</text>
  <text x="${(canvasW / 2).toFixed(1)}" y="${(y + drawH / 2 + 14).toFixed(1)}" text-anchor="middle" font-family="ui-monospace, monospace" font-size="9.5" fill="${palette.text}" opacity="0.72">${dimsText}</text>
  <text x="${(canvasW / 2).toFixed(1)}" y="${(canvasH - 12).toFixed(1)}" text-anchor="middle" font-family="ui-monospace, monospace" font-size="9.5" fill="${palette.text}" opacity="0.7">${areaText}</text>
</svg>`;
}
