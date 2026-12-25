import { AppColors } from '@/constants/theme';

/** Shared by charts and interactive answers. The server prompt names these variables, not their values. */
export const PALETTE = {
  bg: AppColors.surface,
  surface: AppColors.surfaceElevated,
  text: AppColors.text,
  text2: AppColors.textSecondary,
  text3: AppColors.textTertiary,
  border: AppColors.border,
  accent: AppColors.accent,
  positive: AppColors.positive,
  warning: AppColors.warning,
  danger: AppColors.danger,
  series: ['#E6E0D6', '#D2A56E', '#8FB69B', '#B7A2C8', '#E58A7A', '#7FA6C4'],
  font: '-apple-system, system-ui, sans-serif',
};

export const PAGE_STYLE = `:root {
  --bg: ${PALETTE.bg}; --surface: ${PALETTE.surface};
  --text: ${PALETTE.text}; --text-2: ${PALETTE.text2}; --text-3: ${PALETTE.text3};
  --border: ${PALETTE.border}; --accent: ${PALETTE.accent};
  --positive: ${PALETTE.positive}; --warning: ${PALETTE.warning}; --danger: ${PALETTE.danger};
  ${PALETTE.series.map((color, i) => `--c${i + 1}: ${color};`).join(' ')}
  --font: ${PALETTE.font};
}
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: var(--bg); color: var(--text); font: 14px/1.4 var(--font); font-feature-settings: "cv08"; -webkit-text-size-adjust: 100%; }
body { padding: 14px; }`;
