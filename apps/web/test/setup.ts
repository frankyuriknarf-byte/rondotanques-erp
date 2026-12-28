import '@testing-library/jest-dom/vitest';

if (typeof window !== 'undefined' && typeof window.matchMedia !== 'function') {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string): MediaQueryList =>
      ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        dispatchEvent: () => false,
      }) as unknown as MediaQueryList,
  });
}

// Impede que testes unitários façam requisições reais de rede para o Supabase em produção (CI/GitHub Actions).
// Testes que validam fluxos de nuvem substituem globalThis.fetch explicitamente com mocks.
globalThis.fetch = () => Promise.reject(new Error('Network disabled in unit tests'));
