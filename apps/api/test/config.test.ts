import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../src/config.js';

describe('loadConfig', () => {
  it('usa padrões seguros quando nada é informado', () => {
    const config = loadConfig({});

    expect(config.nodeEnv).toBe('development');
    expect(config.host).toBe('127.0.0.1');
    expect(config.port).toBe(3333);
    expect(config.logLevel).toBe('info');
    expect(config.dataDir).toBe('./data');
  });

  it('lê os valores informados no ambiente', () => {
    const config = loadConfig({
      NODE_ENV: 'production',
      HOST: '192.168.0.10',
      PORT: '8443',
      LOG_LEVEL: 'warn',
      DATA_DIR: 'D:/dados',
    });

    expect(config).toEqual({
      nodeEnv: 'production',
      host: '192.168.0.10',
      port: 8443,
      logLevel: 'warn',
      dataDir: 'D:/dados',
    });
  });

  it.each(['0', '65536', '-1', 'abc', '80.5', ''])('rejeita porta inválida: %s', (port) => {
    expect(() => loadConfig({ PORT: port })).toThrow(ConfigError);
  });

  it('rejeita ambiente desconhecido', () => {
    expect(() => loadConfig({ NODE_ENV: 'staging' })).toThrow(ConfigError);
  });

  it('rejeita nível de log desconhecido', () => {
    expect(() => loadConfig({ LOG_LEVEL: 'tudo' })).toThrow(ConfigError);
  });

  it.each(['', '   '])('rejeita host vazio ou só espaços: %j', (host) => {
    expect(() => loadConfig({ HOST: host })).toThrow(ConfigError);
  });

  it.each(['', '   '])('rejeita pasta de dados vazia ou só espaços: %j', (dataDir) => {
    expect(() => loadConfig({ DATA_DIR: dataDir })).toThrow(ConfigError);
  });

  it('lista todos os campos inválidos sem expor os valores informados', () => {
    const segredo = 'valor-que-nao-pode-vazar';

    try {
      loadConfig({ PORT: segredo, LOG_LEVEL: segredo });
      expect.unreachable('deveria ter lançado ConfigError');
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      const message = (error as ConfigError).message;
      expect(message).toContain('PORT');
      expect(message).toContain('LOG_LEVEL');
      expect(message).not.toContain(segredo);
    }
  });
});
