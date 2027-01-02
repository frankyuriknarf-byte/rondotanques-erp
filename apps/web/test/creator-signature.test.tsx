import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CreatorSignature } from '../src/components/common/CreatorSignature.js';

afterEach(cleanup);

describe('CreatorSignature', () => {
  it('renderiza Frank em SemiBold (600) e Yuri em Thin (100) com estilo sutil monocromático', () => {
    render(<CreatorSignature prefix="Sistema por" testId="sig-test" />);

    const root = screen.getByTestId('sig-test');
    expect(root).toHaveClass('text-[var(--ink-3)]');
    expect(root).toHaveTextContent('Sistema por');

    const frank = screen.getByText('Frank');
    const yuri = screen.getByText('Yuri');
    expect(frank).toHaveClass('font-semibold');
    expect(yuri).toHaveClass('font-thin');
  });
});
