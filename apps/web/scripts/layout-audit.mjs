import { createReadStream, existsSync, mkdirSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { chromium } from 'playwright-core';

const DIST_DIR = resolve('dist');
const SCREENSHOT_DIR = resolve(process.env.AUDIT_SCREENSHOT_DIR || 'coverage/layout-audit');
mkdirSync(SCREENSHOT_DIR, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
};

function startStaticServer() {
  return new Promise((resolvePromise, reject) => {
    const server = createServer((req, res) => {
      const cleanPath = (req.url || '/').split('?')[0];
      let filePath = join(DIST_DIR, cleanPath === '/' ? 'index.html' : cleanPath);
      if (!existsSync(filePath) || statSync(filePath).isDirectory()) {
        filePath = join(DIST_DIR, 'index.html');
      }
      const type = MIME[extname(filePath).toLowerCase()] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': type });
      createReadStream(filePath).pipe(res);
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolvePromise({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

const VIEWPORTS = [
  { name: 'android-360', width: 360, height: 800, hasTouch: true },
  { name: 'iphone-390', width: 390, height: 844, hasTouch: true },
  { name: 'iphone-promax-440', width: 440, height: 956, hasTouch: true },
  { name: 'ipad-portrait-810', width: 810, height: 1080, hasTouch: true },
  { name: 'ipad-landscape-1080', width: 1080, height: 810, hasTouch: true },
  { name: 'windows-1280', width: 1280, height: 800, hasTouch: false },
];

const AUTH_SEED = {
  v: 3,
  currentUserId: 'usr-admin-yuriknarf',
  users: [
    {
      id: 'usr-admin-yuriknarf',
      codigo: 'USR-0001',
      login: 'yuriknarf',
      nome: 'YURIKNARF',
      perfil: 'admin',
      ativo: true,
      passSalt: 'rtq:adm:yuriknarf:v1',
      passHash: 'pbkdf2_10000$0cd2c0f62e5387ad57f14e584f7878a4fd12c7f2b679d2f9533400670e64470e',
      criadoEm: 1733500000000,
      senhaAtualizadaEm: 1733500000000,
      ultimoAcesso: null,
    },
  ],
  failedAttempts: {},
};

async function launchBrowser() {
  for (const channel of ['msedge', 'chrome']) {
    try {
      return await chromium.launch({ channel, headless: true });
    } catch {
      // try next channel
    }
  }
  return await chromium.launch({ headless: true });
}

async function collectGeometryViolations(page, viewport, screenName) {
  return await page.evaluate(
    ({ vpWidth, screen }) => {
      const violations = [];
      const docOverflow = document.documentElement.scrollWidth - window.innerWidth;
      if (docOverflow > 1) {
        violations.push({
          screen,
          type: 'PAGE_OVERFLOW_X',
          detail: `document.scrollWidth=${document.documentElement.scrollWidth} > innerWidth=${window.innerWidth} (+${docOverflow}px)`,
        });
      }

      const buttons = Array.from(document.querySelectorAll('button, [role="button"]'));
      for (const el of buttons) {
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') continue;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;

        const label = (el.getAttribute('aria-label') || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 48);
        const insideScrollX = Boolean(el.closest('[data-scroll-x="true"]'));

        if (!insideScrollX && rect.right > vpWidth + 2) {
          violations.push({
            screen,
            type: 'BUTTON_OFFSCREEN_RIGHT',
            detail: `"${label}" right=${Math.round(rect.right)} > viewport=${vpWidth}`,
          });
        }
        if (!insideScrollX && rect.left < -2) {
          violations.push({
            screen,
            type: 'BUTTON_OFFSCREEN_LEFT',
            detail: `"${label}" left=${Math.round(rect.left)} < 0`,
          });
        }

        // Check text/character overflow inside button
        const overflowX = el.scrollWidth - el.clientWidth;
        if (overflowX > 2 && style.overflowX !== 'auto' && style.overflowX !== 'scroll') {
          violations.push({
            screen,
            type: 'BUTTON_TEXT_OVERFLOW',
            detail: `"${label}" scrollWidth=${el.scrollWidth} > clientWidth=${el.clientWidth} (+${overflowX}px)`,
          });
        }

        // Check distorted micro-buttons (e.g. 14x44px stretched dot)
        if (rect.width < 28 && rect.height > rect.width * 2.2) {
          violations.push({
            screen,
            type: 'BUTTON_DISTORTED_RATIO',
            detail: `"${label}" ${Math.round(rect.width)}x${Math.round(rect.height)}px`,
          });
        }
      }

      return violations;
    },
    { vpWidth: viewport.width, screen: screenName },
  );
}

async function run() {
  const { server, baseUrl } = await startStaticServer();

  let browser;
  try {
    browser = await launchBrowser();

    const allViolations = [];

    for (const vp of VIEWPORTS) {
      const context = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
        hasTouch: vp.hasTouch,
        isMobile: vp.width < 768,
        deviceScaleFactor: vp.hasTouch ? 2 : 1,
      });
      const page = await context.newPage();

      // 1. Audit AuthGate (unauthenticated)
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.waitForTimeout(250);
      allViolations.push(...(await collectGeometryViolations(page, vp, `${vp.name}:AuthGate`)));
      if (vp.name === 'android-360' || vp.name === 'iphone-390') {
        await page.screenshot({ path: resolve(SCREENSHOT_DIR, `${vp.name}-auth.png`) });
      }

      // 2. Seed authenticated admin session and reload
      await page.evaluate((seed) => {
        localStorage.setItem('rondotanques_auth_v3', JSON.stringify(seed));
        localStorage.removeItem('rondotanques_sidebar_expanded');
      }, AUTH_SEED);
      await page.reload({ waitUntil: 'networkidle' });
      await page.waitForTimeout(300);

      const tabs = [
        { id: 'overview', label: 'Visão Geral' },
        { id: 'kanban', label: 'Fluxo' },
        { id: 'financeiro', label: 'Financeiro' },
        { id: 'clientes', label: 'Clientes' },
        { id: 'almox', label: 'Almoxarifado' },
        { id: 'relatorios', label: 'Relatórios' },
        { id: 'auditoria', label: 'Auditoria' },
        { id: 'ajustes', label: 'Ajustes' },
      ];

      for (const tab of tabs) {
        if (tab.id !== 'overview') {
          if (vp.width < 768) {
            const directBtn = page.locator(`nav[aria-label="Navegação móvel"] button[aria-label="Móvel: ${tab.label}"]`);
            if (await directBtn.count()) {
              await directBtn.click();
            } else {
              const moreBtn = page.locator('button[aria-label="Móvel: Mais módulos"]');
              if (await moreBtn.count()) {
                await moreBtn.click();
                await page.waitForTimeout(150);
                await page.locator(`div[role="dialog"][aria-label="Mais módulos"] button:has-text("${tab.label}")`).click();
              }
            }
          } else {
            const navBtn = page.locator(`nav[aria-label="Navegação principal"] button[aria-label="${tab.label}"]`).first();
            if (await navBtn.count()) {
              await navBtn.click();
            }
          }
          await page.waitForTimeout(250);
        }

        allViolations.push(...(await collectGeometryViolations(page, vp, `${vp.name}:${tab.id}`)));
        if (tab.id === 'overview' || tab.id === 'kanban' || tab.id === 'almox') {
          await page.screenshot({ path: resolve(SCREENSHOT_DIR, `${vp.name}-${tab.id}.png`) });
        }
      }

      // 3. Audit Novo Orçamento modal
      const newQuoteBtn = page.locator('button[aria-label="Novo orçamento"]').first();
      if (await newQuoteBtn.count()) {
        await newQuoteBtn.click();
        await page.waitForTimeout(250);
        allViolations.push(...(await collectGeometryViolations(page, vp, `${vp.name}:QuoteModal`)));
        await page.screenshot({ path: resolve(SCREENSHOT_DIR, `${vp.name}-quote-modal.png`) });
        await page.keyboard.press('Escape');
      }

      await context.close();
    }

    if (allViolations.length === 0) {
      console.log(`LAYOUT_AUDIT_PASS: 0 violations across ${VIEWPORTS.length} viewports (360, 390, 440, 810, 1080, 1280).`);
      process.exitCode = 0;
    } else {
      console.log(`LAYOUT_AUDIT_FAIL: ${allViolations.length} violation(s) found:`);
      for (const v of allViolations) {
        console.log(`  [${v.type}] ${v.screen} -> ${v.detail}`);
      }
      process.exitCode = 1;
    }
  } finally {
    if (browser) await browser.close();
    server.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
