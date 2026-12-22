/**
 * Warning words (--ws-warning-text) stay readable: at least 4.5:1 (WCAG AA,
 * normal text) on the surface, raised and sunken backgrounds of the themes
 * whose own text is too faint for the shared mix: Latte (3.92:1 on
 * --color-surface), Solarized Dark (4.01:1 on
 * --color-bg-raised) and Solarized Light (3.87:1 on --color-surface). Computed from the theme tokens in src/App.css
 * and the mix in tokens.css, as the browser's `color-mix(in srgb, …)` does.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const app = readFileSync(join(here, '../../App.css'), 'utf8');
const tokens = readFileSync(join(here, '../styles/tokens.css'), 'utf8');

const block = (css: string, selector: string): string => {
  const at = css.indexOf(`${selector} {`);
  if (at < 0) return '';
  return css.slice(at, css.indexOf('}', at));
};
const hex = (body: string, name: string): number[] => {
  const m = new RegExp(`--${name}:\\s*#([0-9a-fA-F]{6})`).exec(body);
  if (!m) throw new Error(`no --${name}`);
  return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
};
/** The theme's --ws-warning-text mix, computed: warning share over a token or a literal. */
const warningText = (theme: string, body: string): number[] => {
  const m = /--ws-warning-text:\s*color-mix\(in srgb, var\(--color-warning\) (\d+)%, (?:var\(--([\w-]+)\)|#([0-9a-fA-F]{6}))\)/.exec(body);
  if (!m) throw new Error('no --ws-warning-text mix');
  const share = Number(m[1]) / 100;
  const base = m[2] ? hex(theme, m[2]) : [0, 2, 4].map((i) => parseInt(m[3].slice(i, i + 2), 16));
  return hex(theme, 'color-warning').map((w, i) => Math.round(w * share + base[i] * (1 - share)));
};
const lum = (c: number[]) => {
  const [r, g, b] = c.map((v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: number[], b: number[]) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe('warning text contrast', () => {
  it.each(['latte', 'solarized-dark', 'solarized-light'])('%s: 4.5:1 or better on surface, bg-raised and bg-sunken', (name) => {
    const selector = `:root[data-theme='${name}']`;
    const theme = block(app, selector);
    const words = warningText(theme, block(tokens, selector) || block(tokens, ':root'));
    for (const bg of ['color-surface', 'color-bg-raised', 'color-bg-sunken']) {
      expect(ratio(words, hex(theme, bg)), bg).toBeGreaterThanOrEqual(4.5);
    }
  });
});
