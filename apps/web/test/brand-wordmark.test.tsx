import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { BrandWordmark } from '../src/components/common/BrandWordmark.js';

afterEach(cleanup);

describe('BrandWordmark', () => {
  it('separa RONDOTANQUES (main) e ADESIVOS (sub inclinado) com rótulo sr-only opcional', () => {
    const { container } = render(
      <BrandWordmark companyName="Rondotanques Adesivos" variant="mobile" includeSrLabel />,
    );

    expect(within(container).getByText('Rondotanques Adesivos')).toHaveClass('sr-only');
    expect(container.querySelector('.brand-wordmark-main')?.textContent).toBe('Rondotanques');
    expect(container.querySelector('.brand-wordmark-sub')?.textContent).toBe('Adesivos');
    expect(container.querySelector('.brand-wordmark-line')).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: /Rondotanques/i })).not.toBeInTheDocument();
  });

  it('omite sr-only no modo desktop para evitar texto duplicado na árvore acessível', () => {
    const { container } = render(
      <BrandWordmark companyName="Rondotanques Adesivos" variant="desktop" />,
    );

    expect(within(container).queryByText('Rondotanques Adesivos')).not.toBeInTheDocument();
    expect(container.querySelector('[data-testid="brand-wordmark-desktop"]')).toHaveClass(
      'brand-wordmark--desktop',
    );
  });

  it('renderiza marca de palavra única sem quebrar quando não há sobrenome', () => {
    const { container } = render(<BrandWordmark companyName="Rondotanques" variant="desktop" />);

    expect(container.querySelector('.brand-wordmark-main')?.textContent).toBe('Rondotanques');
    expect(container.querySelector('.brand-wordmark-sub')).not.toBeInTheDocument();
    expect(container.querySelector('.brand-wordmark-line')).not.toBeInTheDocument();
  });
});
