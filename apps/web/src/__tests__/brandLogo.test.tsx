import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { ThemeProvider } from '@mui/material/styles';
import { render, screen } from '@testing-library/react';

import { BRAND_LABEL, BrandLogo, MARK_GEOMETRY, WORDMARK } from '../brand/BrandLogo';
import { createLudexaTheme, SHELL_TOKENS } from '../theme';

const BRAND_DIR = join(process.cwd(), '..', '..', 'docs', 'brand');
const master = (name: string) => readFileSync(join(BRAND_DIR, name), 'utf8');

describe('BrandLogo', () => {
  it('is named "Ludexa" for assistive technology in every variant', () => {
    render(
      <>
        <BrandLogo variant="mark" />
        <BrandLogo variant="lockup" />
        <BrandLogo variant="mono" />
      </>,
    );
    expect(screen.getAllByRole('img', { name: BRAND_LABEL })).toHaveLength(3);
  });

  it('can be decorative next to a visible name', () => {
    const { container } = render(<BrandLogo decorative />);
    expect(screen.queryByRole('img')).toBeNull();
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  it('uses Emerald and the amber Token on light, Mint on dark', () => {
    const { container, rerender } = render(
      <ThemeProvider theme={createLudexaTheme('light')}>
        <BrandLogo />
      </ThemeProvider>,
    );
    expect(container.querySelector('path')).toHaveAttribute('stroke', SHELL_TOKENS.light.primary);
    expect(container.querySelector('circle')).toHaveAttribute('fill', SHELL_TOKENS.light.token);
    rerender(
      <ThemeProvider theme={createLudexaTheme('dark')}>
        <BrandLogo />
      </ThemeProvider>,
    );
    expect(container.querySelector('path')).toHaveAttribute('stroke', SHELL_TOKENS.dark.primary);
    expect(container.querySelector('circle')).toHaveAttribute('fill', SHELL_TOKENS.dark.token);
  });

  it('draws the mono mark in currentColor and the lockup with the lowercase wordmark', () => {
    const { container } = render(
      <>
        <BrandLogo variant="mono" />
        <BrandLogo variant="lockup" size={60} />
      </>,
    );
    const [mono, lockup] = container.querySelectorAll('svg');
    expect(mono!.querySelector('path')).toHaveAttribute('stroke', 'currentColor');
    expect(mono!.querySelector('circle')).toHaveAttribute('fill', 'currentColor');
    expect(lockup!.querySelector('text')).toHaveTextContent(WORDMARK);
    expect(lockup).toHaveAttribute('width', '200');
  });

  it('has the geometry of the SVG masters in docs/brand (one source for the logo and the icons)', () => {
    const { lPath, strokeWidth, token } = MARK_GEOMETRY;
    for (const name of ['ludexa-mark.svg', 'ludexa-mark-dark.svg', 'ludexa-mark-mono.svg', 'ludexa-lockup.svg']) {
      const svg = master(name);
      expect(svg).toContain(`d="${lPath}"`);
      expect(svg).toContain(`stroke-width="${strokeWidth}"`);
      expect(svg).toContain(`<circle cx="${token.cx}" cy="${token.cy}" r="${token.r}"`);
    }
    expect(master('ludexa-mark.svg').toLowerCase()).toContain(SHELL_TOKENS.light.primary.toLowerCase());
    expect(master('ludexa-mark-dark.svg').toLowerCase()).toContain(SHELL_TOKENS.dark.primary.toLowerCase());
  });
});
