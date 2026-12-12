/**
 * Circlo design tokens (docs/PLAN.md section 2A): the single source for colours.
 * tailwind.config.js builds the NativeWind palette from this; navigation options that need raw values import it.
 * Primary is Tailwind sky, per the wordmark brand pack (brand/colors.json):
 * - light: sky-700 for buttons, links and accent text (white text on it is 5.9:1; owner 2026-12-11, after an
 *   impeccable audit: sky-600's 4.1:1 missed WCAG AA's 4.5:1)
 * - dark: sky-400 (8.5:1 on ink), with dark sky-950 text on it, since white on sky-400 is only 2.1:1
 */
const colors = {
  primary: {
    DEFAULT: '#0369A1', // sky-700
    dark: '#38BDF8', // sky-400
    pressed: '#075985', // sky-800
    'pressed-dark': '#7DD3FC', // sky-300
    soft: '#E0F2FE', // sky-100
    'soft-dark': '#082F49', // sky-950
  },
  // Text and icons drawn on a primary background.
  'on-primary': { DEFAULT: '#FFFFFF', dark: '#082F49' },
  surface: { DEFAULT: '#FFFFFF', dark: '#0B0F14', raised: '#F7F9F9', 'raised-dark': '#151B22' },
  ink: { DEFAULT: '#0F1419', dark: '#E7E9EA' },
  muted: { DEFAULT: '#536471', dark: '#8B98A5' },
  border: { DEFAULT: '#E1E8ED', dark: '#2F3336' },
  // Red text and lines (light: deeper red; dark: softer coral, readable on the dark surfaces). Filled destructive
  // buttons (Delete, Remove) use `fill`, Tailwind red-500 in both themes, with white text (owner 2026-11-21).
  danger: { DEFAULT: '#D92D20', dark: '#F97066', fill: '#EF4444' },
  // Answering a call.
  success: { DEFAULT: '#16A34A', dark: '#22C55E' },
  // Logo colours (brand pack): gray-900 letters and ring with a sky-500 dot on light; white with a sky-400 dot on
  // dark. Icons and splash sit on white, or gray-950 in dark mode; sky is never a background.
  brand: { ink: '#101828', accent: '#0EA5E9', 'accent-dark': '#38BDF8', background: '#FFFFFF', 'background-dark': '#030712' },
  // Lines in a chart (the Growth page), in this fixed order: blue, orange, aqua, yellow, magenta, with their own steps
  // for the dark surfaces. Checked for colour-blind separation in both themes (Dark and Dim too); the light steps are
  // under 3:1 on white, so every chart also has a legend and its numbers in a table.
  chart: {
    '1': '#257DE0', '1-dark': '#338CED',
    '2': '#F47230', '2-dark': '#E76624',
    '3': '#00B894', '3-dark': '#00A888',
    '4': '#F2A600', '4-dark': '#D28E05',
    '5': '#EE7FAC', '5-dark': '#E24D8B',
  },
  // Letter avatars (components/avatar.tsx): one pair per person, picked from their user id. Light: Tailwind 100
  // background with a 700/800 letter; dark: 950 background with a 300 letter. Every pair is at least 4.5:1.
  avatar: {
    '1': '#FFE4E6', '1-ink': '#BE123C', '1-dark': '#4C0519', '1-ink-dark': '#FDA4AF', // rose-100/700, rose-950/300
    '2': '#FFEDD5', '2-ink': '#9A3412', '2-dark': '#431407', '2-ink-dark': '#FDBA74', // orange-100/800, orange-950/300
    '3': '#FEF3C7', '3-ink': '#92400E', '3-dark': '#451A03', '3-ink-dark': '#FCD34D', // amber-100/800, amber-950/300
    '4': '#ECFCCB', '4-ink': '#3F6212', '4-dark': '#1A2E05', '4-ink-dark': '#BEF264', // lime-100/800, lime-950/300
    '5': '#D1FAE5', '5-ink': '#047857', '5-dark': '#022C22', '5-ink-dark': '#6EE7B7', // emerald-100/700, emerald-950/300
    '6': '#CCFBF1', '6-ink': '#0F766E', '6-dark': '#042F2E', '6-ink-dark': '#5EEAD4', // teal-100/700, teal-950/300
    '7': '#CFFAFE', '7-ink': '#0E7490', '7-dark': '#083344', '7-ink-dark': '#67E8F9', // cyan-100/700, cyan-950/300
    '8': '#DBEAFE', '8-ink': '#1D4ED8', '8-dark': '#172554', '8-ink-dark': '#93C5FD', // blue-100/700, blue-950/300
    '9': '#EDE9FE', '9-ink': '#6D28D9', '9-dark': '#2E1065', '9-ink-dark': '#C4B5FD', // violet-100/700, violet-950/300
    '10': '#FAE8FF', '10-ink': '#A21CAF', '10-dark': '#4A044E', '10-ink-dark': '#F0ABFC', // fuchsia-100/700, fuchsia-950/300
  },
};

/**
 * The two dark themes (Settings → Display, owner 2026-11-19) differ only in these neutrals; accents stay the same.
 * - dark: near-black with a slight blue tint (the default).
 * - dim: classic Twitter's Dim, a soft navy, for the retro feel: its background #15202B, border #38444D and grey-blue
 *   secondary text #8899A6 (5.4:1 on the background), with Circlo's sky accent.
 */
const darkNeutrals = {
  dark: { surface: '#0B0F14', 'surface-raised': '#151B22', ink: '#E7E9EA', muted: '#8B98A5', border: '#2F3336' },
  dim: { surface: '#15202B', 'surface-raised': '#1E2732', ink: '#F7F9F9', muted: '#8899A6', border: '#38444D' },
};

/** CSS variable names for the neutrals, set per dark theme (tailwind.config.js for the web, the app's root on phones). */
const neutralVar = (name) => `--circlo-${name}-dark`;

/**
 * The palette Tailwind builds classes from: like `colors`, but the neutrals' dark values are variables, so
 * `dark:bg-surface-dark` shows Dark or Dim without any component knowing which.
 */
const tailwindColors = {
  ...colors,
  surface: { ...colors.surface, dark: `var(${neutralVar('surface')})`, 'raised-dark': `var(${neutralVar('surface-raised')})` },
  ink: { ...colors.ink, dark: `var(${neutralVar('ink')})` },
  muted: { ...colors.muted, dark: `var(${neutralVar('muted')})` },
  border: { ...colors.border, dark: `var(${neutralVar('border')})` },
};

/** `{ '--circlo-surface-dark': '#…', … }` for one dark theme. */
function neutralVars(theme) {
  return Object.fromEntries(Object.entries(darkNeutrals[theme]).map(([name, value]) => [neutralVar(name), value]));
}

module.exports = { colors, darkNeutrals, tailwindColors, neutralVars };
