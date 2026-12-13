import { getLoadedFonts } from 'expo-font';
import type { TextStyle } from 'react-native';

/**
 * Pearl is dabloons' dark visual system: warm charcoal surfaces, ivory controls,
 * and restrained semantic colors. The app intentionally stays in dark mode.
 */

export const Colors = {
  light: {
    text: '#000000',
    textSecondary: '#636366',
    textTertiary: '#8E8E93',
    background: '#F2F2F7',
    backgroundElement: '#E5E5EA',
    backgroundSelected: '#D1D1D6',
    surface: '#FFFFFF',
    surfaceMuted: '#F2F2F7',
    glass: 'rgba(248,248,248,0.78)',
    glassBorder: 'rgba(255,255,255,0.68)',
    tabIconSelected: '#3A3A3C',
    tabIconUnselected: '#8E8E93',
    border: '#C6C6C8',
    accent: '#007AFF',
    accentStrong: '#0056B3',
    accentSoft: '#E5F1FF',
    positive: '#34C759',
    positiveSoft: '#E9F8ED',
    warning: '#FF9500',
    warningSoft: '#FFF4E5',
    danger: '#FF3B30',
    dangerSoft: '#FFE9E7',
    lavender: '#AF52DE',
    lavenderSoft: '#F6EAFB',
  },
  dark: {
    text: '#F5F1EA',
    textSecondary: '#B1AAA0',
    textTertiary: '#787168',
    background: '#100F0E',
    backgroundElement: '#272521',
    backgroundSelected: '#34312C',
    surface: '#1B1A18',
    surfaceMuted: '#272521',
    glass: 'rgba(28,27,24,0.90)',
    glassBorder: 'rgba(230,224,214,0.18)',
    tabIconSelected: '#C7C2BB',
    tabIconUnselected: '#77736D',
    border: '#38342F',
    accent: '#E6E0D6',
    accentStrong: '#F3EDE4',
    accentSoft: '#34312C',
    accentText: '#171512',
    drawerTint: 'rgba(22,21,19,0.97)',
    glassTint: 'rgba(28,27,24,0.92)',
    surfaceElevated: '#272521',
    surfaceSelected: '#34312C',
    positive: '#8FB69B',
    positiveSoft: '#1D2A22',
    warning: '#D2A56E',
    warningSoft: '#302419',
    danger: '#FF827A',
    dangerSoft: '#351A18',
    dangerSurface: '#351A18',
    lavender: '#B7A2C8',
    lavenderSoft: '#2A2230',
  },
} as const;

export const AppColors = Colors.dark;

/**
 * How numbers look. With TX-02 (Berkeley Graphics' monospace, a paid font kept
 * out of git: its .otf files go in assets/fonts/private/, embedded at prebuild
 * by plugins/with-private-fonts.js) they are set in it, its ss01 slashing the
 * zero. Without it they stay SF Pro, with tabular digits and the
 * high-legibility set (ss06), which slashes the zero but also tails `l` and
 * serifs `I`, so this goes on number styles, not prose.
 */
export const Numerals: TextStyle = getLoadedFonts().includes('TX-02-Regular')
  ? { fontFamily: 'TX-02', fontVariant: ['stylistic-one'] }
  : { fontVariant: ['tabular-nums', 'stylistic-six'] };
