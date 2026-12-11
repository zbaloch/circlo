import { colors, darkNeutrals } from '@/theme/tokens';

// Owner 2026-12-11 (impeccable audit): white on the light primary was 4.1:1. Buttons, links and accent text must meet
// WCAG AA for body text, 4.5:1, in light mode and in both dark themes.

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe('accent colours are readable', () => {
  it('light: white on primary buttons, and primary links on white, are at least 4.5:1', () => {
    expect(contrast(colors['on-primary'].DEFAULT, colors.primary.DEFAULT)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(colors['on-primary'].DEFAULT, colors.primary.pressed)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(colors.primary.DEFAULT, colors.surface.DEFAULT)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(colors.primary.DEFAULT, colors.surface.raised)).toBeGreaterThanOrEqual(4.5);
  });

  it('dark and dim: dark text on primary buttons, and primary links on the background, are at least 4.5:1', () => {
    expect(contrast(colors['on-primary'].dark, colors.primary.dark)).toBeGreaterThanOrEqual(4.5);
    for (const theme of ['dark', 'dim'] as const) {
      expect(contrast(colors.primary.dark, darkNeutrals[theme].surface)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
