import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { SidebarNav } from '../src/components/layout/SidebarNav.js';
import { LayoutDashboard } from 'lucide-react';
import { ErpProvider } from '../src/store/erpStore.js';
import { isSupportedAttachmentName } from '../src/store/attachmentsStore.js';
import { DocumentsView } from '../src/views/DocumentsView.js';

describe('Central Documental Universal & Legendas da Barra Lateral (TDD)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('aceita documentos empresariais amplos e bloqueia executáveis/scripts perigosos', () => {
    for (const name of ['contrato.pdf', 'planilha.xlsx', 'proposta.docx', 'dados.csv', 'notas.txt', 'arte.ai', 'pack.zip', 'nf.xml']) {
      expect(isSupportedAttachmentName(name)).toBe(true);
    }
    for (const bad of ['virus.exe', 'script.js', 'pagina.html', 'shell.sh', 'macro.bat', 'svg-xss.svg']) {
      expect(isSupportedAttachmentName(bad)).toBe(false);
    }
  });

  it('DocumentsView anexa arquivo PDF, filtra por categoria e lista o anexo salvo', async () => {
    render(
      <ErpProvider>
        <DocumentsView onOpenOrder={() => undefined} />
      </ErpProvider>,
    );

    const file = new File(['%PDF-1.4 contrato'], 'contrato-teste.pdf', { type: 'application/pdf' });
    const input = screen.getByTestId('vault-file-input');
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getAllByTestId('vault-doc-row')).toHaveLength(1);
    });
    expect(screen.getByText('contrato-teste.pdf')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Notas Fiscais' }));
    expect(screen.queryByText('contrato-teste.pdf')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Contratos' }));
    expect(screen.getByText('contrato-teste.pdf')).toBeInTheDocument();
  });

  it('SidebarNav renderiza legenda flutuante fora do container com scroll no hover/foco', () => {
    const ref = { current: null };
    render(
      <SidebarNav
        activeTab="overview"
        onSelectTab={() => undefined}
        visibleNav={[{ id: 'overview', label: 'Visão Geral', group: 'workspace', icon: LayoutDashboard }]}
        counts={{
          activeOrders: 0,
          quotes: 0,
          inProd: 0,
          lowStock: 0,
          alertCount: 0,
          criticalCount: 0,
          clients: 0,
          materials: 0,
          receivableOpen: 0,
          auditCount: 0,
        }}
        companyName="Rondotanques"
        user={{
          id: 'u1',
          codigo: 'USR-1',
          nome: 'Yuri',
          login: 'yuri',
          perfil: 'admin',
          ativo: true,
        }}
        onLogout={() => undefined}
        userMenuOpen={false}
        setUserMenuOpen={() => undefined}
        menuRef={ref}
      />,
    );

    const navBtn = screen.getByRole('button', { name: 'Visão Geral' });
    fireEvent.focus(navBtn);
    const tip = screen.getByTestId('rail-hover-tooltip');
    expect(tip).toHaveTextContent('Visão Geral');
    expect(navBtn.closest('nav')?.contains(tip)).toBe(false);
  });
});
