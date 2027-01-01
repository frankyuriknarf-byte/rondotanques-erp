import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React, { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { CepLookupInput } from '../src/components/clients/DocumentLookupBar.js';
import { DocumentPreviewFrame } from '../src/components/common/DocumentPreviewFrame.js';
import { buildGoogleMapsUrl, formatCep, lookupCep } from '../src/domain/brLookup.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('lookupCep com fallback de 3 provedores e mensagens PT-BR', () => {
  it('usa BrasilAPI v2 como primário e extrai coordenadas opcionais', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          cep: '76987318',
          street: 'Rua 624',
          neighborhood: 'São Paulo',
          city: 'Vilhena',
          state: 'RO',
          location: {
            type: 'Point',
            coordinates: {
              latitude: '-12.7405',
              longitude: '-60.1458',
            },
          },
        }),
        { status: 200 },
      ),
    );

    const res = await lookupCep('76987318', fetchMock);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://brasilapi.com.br/api/cep/v2/76987318',
      expect.any(Object),
    );
    expect(res).toEqual({
      ok: true,
      data: {
        cep: '76987-318',
        logradouro: 'Rua 624',
        bairro: 'São Paulo',
        cidade: 'Vilhena/RO',
        complemento: '',
        lat: -12.7405,
        lng: -60.1458,
      },
    });
  });

  it('recorre ao ViaCEP quando BrasilAPI v2 falha', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            cep: '76987-318',
            logradouro: 'Rua Seiscentos e Vinte e Quatro',
            bairro: 'São Paulo',
            localidade: 'Vilhena',
            uf: 'RO',
            complemento: 'Lote 10',
          }),
          { status: 200 },
        ),
      );

    const res = await lookupCep('76987-318', fetchMock);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1]?.[0]).toBe('https://viacep.com.br/ws/76987318/json/');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.cidade).toBe('Vilhena/RO');
      expect(res.data.complemento).toBe('Lote 10');
    }
  });

  it('recorre ao OpenCEP quando BrasilAPI v2 e ViaCEP falham', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(new Response(null, { status: 502 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            cep: '76987-318',
            logradouro: 'Rua 624',
            bairro: 'São Paulo',
            localidade: 'Vilhena',
            uf: 'RO',
          }),
          { status: 200 },
        ),
      );

    const res = await lookupCep('76987318', fetchMock);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[2]?.[0]).toBe('https://opencep.com/v1/76987318.json');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.logradouro).toBe('Rua 624');
      expect(res.data.cidade).toBe('Vilhena/RO');
    }
  });

  it('retorna mensagem amigável em PT-BR quando todos os provedores falham (sem "Failed to fetch")', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'));

    const res = await lookupCep('76987318', fetchMock);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).not.toContain('Failed to fetch');
      expect(res.error).toMatch(/Não foi possível consultar o CEP online/i);
    }
  });

  it('retorna CEP não encontrado em caso de 404 em todos os provedores', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ erro: true }), { status: 200 }))
      .mockResolvedValueOnce(new Response(null, { status: 404 }));

    const res = await lookupCep('99999999', fetchMock);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toMatch(/não encontrado/i);
    }
  });

  it('valida quantidade de dígitos do CEP e ignora coordenadas vazias ou 0,0', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          street: 'Av. Brasil',
          neighborhood: 'Centro',
          city: 'Vilhena',
          state: 'RO',
          location: { coordinates: { latitude: '', longitude: '0' } },
        }),
        { status: 200 },
      ),
    );

    const shortRes = await lookupCep('7698', fetchMock);
    expect(shortRes.ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();

    const okRes = await lookupCep('76980000', fetchMock);
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.data.lat).toBeUndefined();
      expect(okRes.data.lng).toBeUndefined();
    }
  });
});

describe('buildGoogleMapsUrl e CepLookupInput', () => {
  it('monta URL com coordenadas verificadas, ignora centroide não verificado e normaliza endereço', () => {
    expect(
      buildGoogleMapsUrl({
        endereco: 'Rua 624',
        cidade: 'Vilhena/RO',
        cep: '76987-318',
        lat: -12.7405,
        lng: -60.1458,
        verifiedCoords: true,
      }),
    ).toBe('https://www.google.com/maps/search/?api=1&query=-12.7405,-60.1458');

    expect(
      buildGoogleMapsUrl({
        endereco: 'Rua 624 · São Paulo',
        cidade: 'Vilhena/RO',
        cep: '76987-318',
        lat: -12.7405,
        lng: -60.1458,
      }),
    ).toBe(
      `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('Rua 624, São Paulo, Vilhena - RO, 76987-318, Brasil')}`,
    );

    expect(
      buildGoogleMapsUrl({
        endereco: 'Rua 624 · São Paulo',
        cidade: 'Vilhena/RO',
        cep: '76987-318',
        lat: 0,
        lng: 0,
      }),
    ).toBe(
      `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('Rua 624, São Paulo, Vilhena - RO, 76987-318, Brasil')}`,
    );

    expect(buildGoogleMapsUrl({ endereco: '   ', cidade: '', cep: '' })).toBeNull();
    expect(formatCep('76987318')).toBe('76987-318');
  });

  it('formata CEP automaticamente e exibe link seguro do Google Maps quando fornecido', () => {
    const Harness: React.FC = () => {
      const [cep, setCep] = useState('');
      return (
        <CepLookupInput
          value={cep}
          onChange={setCep}
          onResolved={() => undefined}
          mapsUrl="https://www.google.com/maps/search/?api=1&query=-12.7405,-60.1458"
        />
      );
    };

    render(<Harness />);
    const input = screen.getByPlaceholderText<HTMLInputElement>('76987-320');
    fireEvent.change(input, { target: { value: '76987318' } });
    expect(input.value).toBe('76987-318');

    const link = screen.getByTestId('cep-maps-link');
    expect(link).toHaveAttribute('href', 'https://www.google.com/maps/search/?api=1&query=-12.7405,-60.1458');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });
});

describe('DocumentPreviewFrame', () => {
  it('converte PDF data URL em Blob URL, revoga no unmount e expõe ações de nova aba e download', () => {
    const createSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-pdf-url');
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);

    const pdfDataUrl = `data:application/pdf;base64,${btoa('%PDF-1.4 test')}`;
    const { unmount } = render(
      <DocumentPreviewFrame name="proposta.pdf" ext="pdf" dataUrl={pdfDataUrl} />,
    );

    expect(createSpy).toHaveBeenCalledTimes(1);
    const createdBlob = createSpy.mock.calls[0]?.[0];
    expect(createdBlob).toBeInstanceOf(Blob);
    expect((createdBlob as Blob).type).toBe('application/pdf');

    const objEl = document.querySelector('object[type="application/pdf"]');
    expect(objEl).toHaveAttribute('data', 'blob:mock-pdf-url');
    expect(document.querySelector('iframe')).toHaveAttribute('src', 'blob:mock-pdf-url');

    fireEvent.click(screen.getByRole('button', { name: /Abrir em nova aba/i }));
    expect(openSpy).toHaveBeenCalledWith('blob:mock-pdf-url', '_blank', 'noopener,noreferrer');
    expect(screen.getByRole('button', { name: /Baixar PDF/i })).toBeInTheDocument();

    unmount();
    expect(revokeSpy).toHaveBeenCalledWith('blob:mock-pdf-url');
  });

  it('renderiza imagem e fallback seguro para XML sem injeção HTML', () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-asset-url');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);

    const pngUrl = `data:image/png;base64,${btoa('fake-png')}`;
    const { rerender } = render(
      <DocumentPreviewFrame name="foto.png" ext="png" dataUrl={pngUrl} />,
    );
    const img = screen.getByRole('img', { name: 'foto.png' });
    expect(img).toHaveAttribute('src', 'blob:mock-asset-url');

    const xmlUrl = `data:application/xml;charset=utf-8,${encodeURIComponent('<nfe><script>alert(1)</script></nfe>')}`;
    rerender(<DocumentPreviewFrame name="nota.xml" ext="xml" dataUrl={xmlUrl} />);
    expect(screen.getByText(/Pré-visualização direta indisponível/i)).toBeInTheDocument();
    expect(document.querySelector('script')).toBeNull();
    expect(screen.getByRole('button', { name: /Baixar/i })).toBeInTheDocument();
  });
});

describe('index.html CSP e título UTF-8', () => {
  it('permite ViaCEP, OpenCEP e Blob PDFs no CSP e mantém título sem mojibake', () => {
    const htmlPath = resolve(process.cwd(), 'index.html');
    const html = readFileSync(htmlPath, 'utf8');

    expect(html).toContain('https://viacep.com.br');
    expect(html).toContain('https://opencep.com');
    expect(html).toContain("frame-src 'self' blob:");
    expect(html).toContain("object-src 'self' blob:");
    expect(html).not.toContain("object-src 'none'");
    expect(html).toContain('<title>Rondotanques Adesivos · Gestão Empresarial</title>');
    expect(html).not.toContain('Â·');
    expect(html).not.toContain('Ã£');
  });
});
