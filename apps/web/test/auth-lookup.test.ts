import { describe, expect, it, vi } from 'vitest';
import { isValidCnpj, isValidCpf, lookupCep, lookupCnpj } from '../src/domain/brLookup.js';
import {
  AUTH_STORAGE_KEY,
  authenticateUser,
  changeUserPassword,
  createBlankAuthState,
  createManagedUser,
  loadAuthState,
  logoutAuth,
  registerFirstAdmin,
  saveAuthState,
  toggleUserActive,
  verifyMasterKey,
} from '../src/store/authService.js';

describe('consulta online CPF/CNPJ/CEP e validadores', () => {
  it('valida dígitos verificadores de CPF e CNPJ corretamente', () => {
    expect(isValidCnpj('54.539.323/0001-87')).toBe(true);
    expect(isValidCnpj('54.539.323/0001-00')).toBe(false);
    expect(isValidCpf('52998224725')).toBe(true);
    expect(isValidCpf('11111111111')).toBe(false);
  });

  it('consulta CNPJ na BrasilAPI e recorre ao fallback CNPJ.ws se a primária falhar', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            razao_social: '54.539.323 FRANCIELE JACQUELINE MACHADO FERNANDES FEITOSA',
            nome_fantasia: 'FRANCIELE ADESIVOS',
            descricao_situacao_cadastral: 'ATIVA',
            cep: '76987320',
            descricao_tipo_de_logradouro: 'RUA',
            logradouro: 'SEISCENTOS E VINTE E QUATRO',
            numero: '8131',
            bairro: 'SAO PAULO',
            municipio: 'VILHENA',
            uf: 'RO',
            ddd_telefone_1: '69984827767',
            email: 'FRANMACHADOFERNANDES@HOTMAIL.COM',
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            razao_social: 'EMPRESA FALLBACK LTDA',
            estabelecimento: {
              nome_fantasia: 'FALLBACK',
              situacao_cadastral: 'Ativa',
              cep: '76980002',
              tipo_logradouro: 'RUA',
              logradouro: '604',
              numero: '100',
              bairro: 'CENTRO',
              cidade: { nome: 'Vilhena' },
              estado: { sigla: 'RO' },
              ddd1: '69',
              telefone1: '33221100',
              email: 'contato@fallback.demo',
            },
          }),
          { status: 200 },
        ),
      );

    const primary = await lookupCnpj('54539323000187', fetchMock);
    expect(primary.ok).toBe(true);
    if (primary.ok) {
      expect(primary.data.nome).toContain('Franciele');
      expect(primary.data.cidade).toBe('Vilhena/RO');
      expect(primary.data.cep).toBe('76987-320');
      expect(primary.data.email).toBe('franmachadofernandes@hotmail.com');
    }

    const fallback = await lookupCnpj('03955746000147', fetchMock);
    expect(fallback.ok).toBe(true);
    if (fallback.ok) {
      expect(fallback.data.nome).toContain('Fallback');
      expect(fallback.data.cidade).toBe('Vilhena/RO');
    }
  });

  it('consulta endereço pelo CEP com fallback entre BrasilAPI v2, ViaCEP e OpenCEP', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          cep: '76987320',
          street: 'Rua Seiscentos e Vinte e Quatro',
          neighborhood: 'São Paulo',
          city: 'Vilhena',
          state: 'RO',
        }),
        { status: 200 },
      ),
    );
    const res = await lookupCep('76987320', fetchMock);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.cidade).toBe('Vilhena/RO');
      expect(res.data.logradouro).toContain('Seiscentos');
    }

    // Valida falhas de rede, CEP inválido e CNPJ sem resposta
    expect(isValidCnpj('00000000000000')).toBe(false);
    expect(isValidCpf('123')).toBe(false);
    expect((await lookupCnpj('123', fetchMock)).ok).toBe(false);
    expect((await lookupCep('123', fetchMock)).ok).toBe(false);

    const cepNotFoundFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ erro: true }), { status: 200 }))
      .mockResolvedValueOnce(new Response(null, { status: 404 }));
    expect((await lookupCep('76980000', cepNotFoundFetch)).ok).toBe(false);

    const cepErrFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const cepErrRes = await lookupCep('76980000', cepErrFetch);
    expect(cepErrRes.ok).toBe(false);
    if (!cepErrRes.ok) {
      expect(cepErrRes.error).not.toContain('Failed to fetch');
    }

    const cnpjErrFetch = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce('raw error')
      .mockRejectedValueOnce('raw timeout')
      .mockResolvedValueOnce(new Response(JSON.stringify({}), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({}), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            razao_social: 'EMPRESA MINIMA ME',
            nome_fantasia: '',
            cep: '123',
            logradouro: '',
            numero: '',
            complemento: 'SALA 2',
            bairro: '',
            municipio: '',
            uf: '',
            ddd_telefone_1: '',
            ddd_telefone_2: '6933224455',
            email: null,
          }),
          { status: 200 },
        ),
      );
    expect((await lookupCnpj('54539323000187', cnpjErrFetch)).ok).toBe(false);
    expect((await lookupCnpj('54539323000187', cnpjErrFetch)).ok).toBe(false);
    const minCnpj = await lookupCnpj('54539323000187', cnpjErrFetch);
    expect(minCnpj.ok).toBe(true);
  });
});

describe('autenticação local, primeiro administrador e senha mestra', () => {
  it('cadastra o primeiro usuário automaticamente como administrador com senha em hash', async () => {
    const empty = createBlankAuthState();
    const res = await registerFirstAdmin(empty, {
      nome: 'Franciele Feitosa',
      login: 'franciele',
      senha: 'MinhaSenha123',
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.state.users).toHaveLength(1);
    expect(res.user.perfil).toBe('admin');
    expect(res.state.users[0]?.passHash).not.toContain('MinhaSenha123');
    expect(res.state.users[0]?.passSalt.length).toBeGreaterThan(8);
  });

  it('autentica por senha cadastrada ou pela senha mestra 159753 e troca senha', async () => {
    const empty = createBlankAuthState();
    const setup = await registerFirstAdmin(empty, {
      nome: 'Franciele Feitosa',
      login: 'franciele',
      senha: 'SenhaForte99',
    });
    expect(setup.ok).toBe(true);
    if (!setup.ok) return;

    const wrong = await authenticateUser(setup.state, 'franciele', 'errada');
    expect(wrong.ok).toBe(false);

    const byPassword = await authenticateUser(setup.state, 'franciele', 'SenhaForte99');
    expect(byPassword.ok).toBe(true);
    if (byPassword.ok) {
      expect(byPassword.usedMaster).toBe(false);
    }

    expect(await verifyMasterKey('159753')).toBe(true);
    expect(await verifyMasterKey('000000')).toBe(false);

    const byMaster = await authenticateUser(setup.state, '', '159753');
    expect(byMaster.ok).toBe(true);
    if (byMaster.ok) {
      expect(byMaster.usedMaster).toBe(true);
      expect(byMaster.user.perfil).toBe('admin');
    }

    const withNewUser = await createManagedUser(setup.state, {
      nome: 'Operador Pátio',
      login: 'operador',
      perfil: 'operador',
      senha: 'Operador123',
    });
    expect(withNewUser.ok).toBe(true);
    if (!withNewUser.ok) return;

    const changed = await changeUserPassword(withNewUser.state, setup.user.id, 'NovaSenha2026');
    expect(changed.ok).toBe(true);
    if (changed.ok) {
      const reLogin = await authenticateUser(changed.state, 'franciele', 'NovaSenha2026');
      expect(reLogin.ok).toBe(true);
    }

    // Valida bloqueios, alternância de status e persistência
    const dupAdmin = await registerFirstAdmin(setup.state, { nome: 'Outro', login: 'outro', senha: '1234' });
    expect(dupAdmin.ok).toBe(false);
    expect((await registerFirstAdmin(empty, { nome: 'A', login: 'a', senha: '12' })).ok).toBe(false);
    expect((await createManagedUser(setup.state, { nome: 'Op', login: 'franciele', perfil: 'operador', senha: '1234' })).ok).toBe(false);
    expect((await createManagedUser(setup.state, { nome: 'A', login: 'x', perfil: 'operador', senha: '12' })).ok).toBe(false);

    let failedState = withNewUser.state;
    for (let i = 0; i < 5; i++) {
      const errRes = await authenticateUser(failedState, 'operador', 'wrong-pass', 10_000 + i);
      expect(errRes.ok).toBe(false);
      if (!errRes.ok) failedState = errRes.state;
    }
    const lockedRes = await authenticateUser(failedState, 'operador', 'Operador123', 10_500);
    expect(lockedRes.ok).toBe(false);

    // Chave mestra também respeita o cooldown enquanto bloqueado e funciona após expirar
    const lockedMaster = await authenticateUser(failedState, '', '159753', 10_600);
    expect(lockedMaster.ok).toBe(false);

    // Master key funciona em recuperação após fim do bloqueio
    const recovery = await authenticateUser(empty, '', '159753', 50_000);
    expect(recovery.ok).toBe(true);
    expect((await authenticateUser(empty, 'x', 'errada', 50_000)).ok).toBe(false);
    expect((await changeUserPassword(setup.state, setup.user.id, '12')).ok).toBe(false);
    expect((await changeUserPassword(setup.state, 'missing-id', '12345')).ok).toBe(false);
    expect((await createManagedUser(setup.state, { nome: 'Op Valid', login: 'a', perfil: 'operador', senha: '1234' })).ok).toBe(false);
    expect(await verifyMasterKey('')).toBe(false);

    // Último admin não pode ser desativado, mas operador pode
    const unchanged = toggleUserActive(withNewUser.state, setup.user.id, false);
    expect(unchanged.users.find((u) => u.id === setup.user.id)?.ativo).toBe(true);
    expect(toggleUserActive(withNewUser.state, 'missing-user', false)).toBe(withNewUser.state);
    const deactivated = toggleUserActive(withNewUser.state, withNewUser.user.id, false);
    expect(deactivated.users.find((u) => u.id === withNewUser.user.id)?.ativo).toBe(false);

    const loggedOut = logoutAuth(withNewUser.state);
    expect(loggedOut.currentUserId).toBeNull();
    saveAuthState(withNewUser.state);
    expect(loadAuthState().users.length).toBe(2);
    localStorage.setItem(AUTH_STORAGE_KEY, 'null');
    expect(loadAuthState().users[0]?.login).toBe('yuriknarf');
    localStorage.setItem(AUTH_STORAGE_KEY, '{invalid-json');
    expect(loadAuthState().users[0]?.login).toBe('yuriknarf');

    // Fallback SHA-256 em JS puro sem crypto.subtle
    const origCrypto = globalThis.crypto;
    vi.stubGlobal('crypto', undefined);
    expect(await verifyMasterKey('159753')).toBe(true);
    expect(await verifyMasterKey('999999')).toBe(false);
    vi.stubGlobal('crypto', origCrypto);
  });
});
