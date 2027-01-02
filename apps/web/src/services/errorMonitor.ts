export interface ParsedSentryDsn {
  storeUrl: string;
  publicKey: string;
  projectId: string;
}

export interface ErrorMonitorConfig {
  dsn?: string | undefined;
  environment?: string | undefined;
  fetchImpl?: typeof fetch | undefined;
}

function readDsn(cfg?: ErrorMonitorConfig): string {
  if (cfg?.dsn !== undefined) return cfg.dsn.trim();
  const envObj = import.meta.env as Record<string, unknown>;
  const raw = envObj.VITE_SENTRY_DSN;
  return typeof raw === 'string' ? raw.trim() : '';
}

export function parseSentryDsn(rawDsn: string): ParsedSentryDsn | null {
  try {
    const url = new URL(rawDsn.trim());
    if (url.protocol !== 'https:' || !url.username || !url.hostname) return null;
    const segments = url.pathname.split('/').filter(Boolean);
    const projectId = segments.pop();
    if (!projectId || !/^\d+$/.test(projectId)) return null;
    const prefix = segments.length > 0 ? `/${segments.join('/')}` : '';
    return {
      publicKey: url.username,
      projectId,
      storeUrl: `https://${url.host}${prefix}/api/${projectId}/envelope/`,
    };
  } catch {
    return null;
  }
}

/** Remove CPF/CNPJ, e-mails e tokens Bearer de mensagens antes do envio de telemetria de erro. */
export function scrubPii(input: string): string {
  return input
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[EMAIL]')
    .replace(/\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g, '[CNPJ]')
    .replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, '[CPF]');
}

export async function reportRuntimeError(
  error: unknown,
  context: { source: string; extra?: Record<string, string | number | boolean> },
  cfg?: ErrorMonitorConfig,
): Promise<boolean> {
  const dsn = readDsn(cfg);
  if (!dsn) return false;
  const parsed = parseSentryDsn(dsn);
  if (!parsed) return false;

  const message = scrubPii(error instanceof Error ? error.message : String(error));
  const stack = error instanceof Error && error.stack ? scrubPii(error.stack).slice(0, 2000) : undefined;
  const eventId = crypto.randomUUID().replaceAll('-', '');
  const header = JSON.stringify({ event_id: eventId, dsn });
  const itemHeader = JSON.stringify({ type: 'event' });
  const payload = JSON.stringify({
    event_id: eventId,
    timestamp: Date.now() / 1000,
    level: 'error',
    platform: 'javascript',
    environment: cfg?.environment ?? (import.meta.env.MODE || 'production'),
    logger: context.source,
    message,
    ...(stack ? { extra: { ...(context.extra ?? {}), stack } } : context.extra ? { extra: context.extra } : {}),
  });

  const fetchImpl = cfg?.fetchImpl ?? fetch;
  try {
    const res = await fetchImpl(parsed.storeUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-sentry-envelope',
        'X-Sentry-Auth': `Sentry sentry_version=7, sentry_key=${parsed.publicKey}`,
      },
      body: `${header}\n${itemHeader}\n${payload}\n`,
    });
    return res.ok;
  } catch {
    return false;
  }
}
