import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import type { AppConfig } from './config.js';
import { registerHealthRoutes } from './routes/health.js';

const HTTP_BAD_REQUEST = 400;
const HTTP_INTERNAL_ERROR = 500;
const REQUEST_TIMEOUT_MS = 30_000;
const CONNECTION_TIMEOUT_MS = 10_000;

interface ErrorEnvelope {
  readonly success: false;
  readonly data: null;
  readonly error: string;
}

const failure = (error: string): ErrorEnvelope => ({ success: false, data: null, error });

/** Extrai o status HTTP de um erro desconhecido; qualquer outra coisa vira 500. */
function statusCodeOf(error: unknown): number {
  if (typeof error === 'object' && error !== null && 'statusCode' in error) {
    const { statusCode } = error;
    if (typeof statusCode === 'number') return statusCode;
  }
  return HTTP_INTERNAL_ERROR;
}

function handleAppError(error: unknown, request: FastifyRequest, reply: FastifyReply): void {
  const statusCode = statusCodeOf(error);
  const isClientError = statusCode >= HTTP_BAD_REQUEST && statusCode < HTTP_INTERNAL_ERROR;

  if (isClientError) {
    request.log.warn({ err: error, statusCode }, 'requisição inválida do cliente');
    void reply.status(statusCode).send(failure('Requisição inválida'));
    return;
  }

  // Detalhes completos só no log do servidor, nunca na resposta ao cliente.
  request.log.error({ err: error }, 'erro ao processar requisição');
  void reply.status(HTTP_INTERNAL_ERROR).send(failure('Erro interno do servidor'));
}

export function buildApp(config: AppConfig): FastifyInstance {
  const app = Fastify({
    logger: { level: config.logLevel },
    // Limita o corpo das requisições (1 MiB) e impõe timeouts para não prender sockets no shutdown.
    bodyLimit: 1_048_576,
    requestTimeout: REQUEST_TIMEOUT_MS,
    connectionTimeout: CONNECTION_TIMEOUT_MS,
    frameworkErrors: handleAppError,
  });

  app.addHook('onSend', async (_request, reply) => {
    void reply.header('X-Content-Type-Options', 'nosniff');
    void reply.header('X-Frame-Options', 'DENY');
    void reply.header('Referrer-Policy', 'no-referrer');
    void reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  });

  app.setNotFoundHandler((_request, reply) => {
    void reply.status(404).send(failure('Recurso não encontrado'));
  });

  app.setErrorHandler(handleAppError);

  registerHealthRoutes(app);

  return app;
}
