import type { FastifyInstance } from 'fastify';

export function registerHealthRoutes(app: FastifyInstance): void {
  // Deliberadamente mínimo: sem versão, caminhos ou estado interno.
  app.get('/health', () => ({ status: 'ok' }));
}
