import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TactileToggle } from '../src/components/common/TactileToggle.js';

describe('TactileToggle — interruptor metálico recartilhado', () => {
  it('alterna estado acessível role=switch e respeita disabled', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <TactileToggle
        checked={false}
        onChange={onChange}
        size="md"
        aria-label="Backup automático ativo"
        data-testid="sw-test"
      />,
    );

    const sw = screen.getByTestId('sw-test');
    expect(sw).toHaveAttribute('role', 'switch');
    expect(sw).toHaveAttribute('aria-checked', 'false');
    expect(sw).toHaveAttribute('data-checked', 'false');
    expect(sw).toHaveAttribute('data-size', 'md');

    fireEvent.click(sw);
    expect(onChange).toHaveBeenCalledWith(true);

    rerender(
      <TactileToggle
        checked={true}
        disabled
        onChange={onChange}
        aria-label="Backup automático ativo"
        data-testid="sw-test"
      />,
    );
    expect(screen.getByTestId('sw-test')).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(screen.getByTestId('sw-test'));
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('usa CSS puro recartilhado, tokens de tema e respeita prefers-reduced-motion sem transition: all', () => {
    const css = readFileSync(resolve('src/styles/tactile.css'), 'utf8');
    const switchSection = css.slice(css.indexOf('TACTILE KNURLED TOGGLE'));
    expect(switchSection).toContain('.tactile-switch-knurl');
    expect(switchSection).toContain('var(--accent-grad)');
    expect(switchSection).toContain(":root[data-theme='graphite'] .tactile-switch");
    expect(switchSection).toContain('@media (prefers-reduced-motion: reduce)');
    expect(switchSection).not.toContain('transition: all');
    expect(switchSection).not.toContain('transition-property: all');
  });
});
