import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildApp } from './app.js';
import { ConfigError, loadConfig } from './config.js';

const SHUTDOWN_TIMEOUT_MS = 10_000;

function loadLocalEnv(): void {
  // Tanto src/server.ts quanto dist/server.js ficam um nível abaixo de apps/api/.
  const envPath = resolve(import.meta.dirname, '..', '.env');
  if (existsSync(envPath)) {
    process.loadEnvFile(envPath);
  }
}

async function main(): Promise<void> {
  loadLocalEnv();
  const config = loadConfig(process.env);
  const app = buildApp(config);

  let closing = false;
  const shutdown = (signal: string): void => {
    if (closing) return;
    closing = true;
    app.log.info({ signal }, 'encerrando servidor');

    // Garante encerramento se algum socket teimar em ficar aberto após o tempo limite.
    const forceExit = setTimeout(() => {
      app.log.error('tempo limite de encerramento atingido; forçando saída');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    forceExit.unref();

    app.close().then(
      () => {
        clearTimeout(forceExit);
        process.exit(0);
      },
      (error: unknown) => {
        clearTimeout(forceExit);
        app.log.error({ err: error }, 'falha ao encerrar');
        process.exit(1);
      },
    );
  };
  process.once('SIGINT', () => {
    shutdown('SIGINT');
  });
  process.once('SIGTERM', () => {
    shutdown('SIGTERM');
  });

  try {
    await app.listen({ host: config.host, port: config.port });
  } catch (error: unknown) {
    app.log.fatal({ err: error }, 'falha ao iniciar servidor na porta configurada');
    throw error;
  }
}

main().catch((error: unknown) => {
  const message = error instanceof ConfigError ? error.message : 'Falha ao iniciar o servidor';
  process.stderr.write(`${message}\n`);
  process.exit(1);
});
