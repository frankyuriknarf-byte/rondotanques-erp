export interface CloudAttachmentsConfig {
  supabaseUrl?: string | undefined;
  anonKey?: string | undefined;
  bucket?: string | undefined;
  authToken?: string | undefined;
  fetchImpl?: typeof fetch | undefined;
}

function readEnv(key: string): string {
  const envObj = import.meta.env as Record<string, unknown>;
  const val = envObj[key];
  return typeof val === 'string' ? val.trim() : '';
}

function resolveStorageConfig(cfg?: CloudAttachmentsConfig): {
  baseUrl: string;
  anonKey: string;
  bucket: string;
  token: string;
} | null {
  const rawUrl = (cfg?.supabaseUrl ?? readEnv('VITE_SUPABASE_URL')).replace(/\/+$/, '');
  const anonKey = cfg?.anonKey ?? readEnv('VITE_SUPABASE_ANON_KEY');
  const bucket = (cfg?.bucket ?? readEnv('VITE_ATTACHMENTS_BUCKET')) || 'erp-attachments';
  const token = cfg?.authToken?.trim() || anonKey;
  if (!rawUrl || !anonKey || !rawUrl.startsWith('https://')) return null;
  return { baseUrl: rawUrl, anonKey, bucket, token };
}

export function isCloudAttachmentsConfigured(cfg?: CloudAttachmentsConfig): boolean {
  return resolveStorageConfig(cfg) !== null;
}

function sanitizeObjectPath(attachmentId: string, ext: string): string {
  const safeId = attachmentId.replace(/[^a-zA-Z0-9_-]/g, '');
  const safeExt = ext.replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'bin';
  return `orders/${safeId}.${safeExt}`;
}

export async function uploadAttachmentToCloud(
  attachmentId: string,
  ext: string,
  mime: string,
  blob: Blob,
  cfg?: CloudAttachmentsConfig,
): Promise<{ ok: true; path: string } | { ok: false; configured: boolean; error: string }> {
  const storage = resolveStorageConfig(cfg);
  if (!storage) {
    return {
      ok: false,
      configured: false,
      error: 'Storage em nuvem não configurado — anexo mantido localmente no navegador.',
    };
  }
  const objectPath = sanitizeObjectPath(attachmentId, ext);
  const fetchImpl = cfg?.fetchImpl ?? fetch;
  try {
    const res = await fetchImpl(`${storage.baseUrl}/storage/v1/object/${storage.bucket}/${objectPath}`, {
      method: 'POST',
      headers: {
        apikey: storage.anonKey,
        Authorization: `Bearer ${storage.token}`,
        'Content-Type': mime || 'application/octet-stream',
        'x-upsert': 'true',
      },
      body: blob,
    });
    if (!res.ok) {
      return {
        ok: false,
        configured: true,
        error: `Falha ao enviar anexo para nuvem (HTTP ${String(res.status)}).`,
      };
    }
    return { ok: true, path: objectPath };
  } catch {
    return { ok: false, configured: true, error: 'Sem conexão com Supabase Storage.' };
  }
}

export async function deleteAttachmentFromCloud(
  objectPath: string,
  cfg?: CloudAttachmentsConfig,
): Promise<boolean> {
  const storage = resolveStorageConfig(cfg);
  if (!storage || !objectPath.trim()) return false;
  const fetchImpl = cfg?.fetchImpl ?? fetch;
  try {
    const res = await fetchImpl(`${storage.baseUrl}/storage/v1/object/${storage.bucket}`, {
      method: 'DELETE',
      headers: {
        apikey: storage.anonKey,
        Authorization: `Bearer ${storage.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ prefixes: [objectPath.trim()] }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
