import { getLoadedFonts } from 'expo-font';
import type { TextStyle } from 'react-native';

/**
 * Penny: plum charcoal, cream figures and a gold coin for focus. Keep the
 * neutral accent separate: chat bubbles and Explore's selected month stay ivory.
 */

const coin = '#FFDA68';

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
    text: '#F6F1EA',
    textSecondary: '#BFB6C0',
    textTertiary: '#BFB6C0',
    background: '#19161B',
    backgroundElement: '#342F37',
    backgroundSelected: '#403942',
    surface: '#252127',
    surfaceMuted: '#342F37',
    glass: 'rgba(37,33,39,0.90)',
    glassBorder: 'rgba(246,241,234,0.18)',
    tabIconSelected: coin,
    tabIconUnselected: '#77736D',
    border: '#48414A',
    coin,
    paper: '#FFF3DB',
    paperInk: '#211B20',
    paperMuted: '#665B51',
    petrol: '#183D40',
    petrolMuted: '#BAD8D4',
    petrolLine: '#739896',
    accent: '#E6E0D6',
    accentStrong: '#F3EDE4',
    accentSoft: '#403942',
    accentText: '#171512',
    drawerTint: 'rgba(20,17,22,0.52)',
    glassTint: 'rgba(37,33,39,0.92)',
    surfaceElevated: '#342F37',
    surfaceSelected: '#403942',
    positive: '#9CD9B6',
    positiveSoft: '#20342C',
    warning: '#FF8843',
    warningSoft: '#473026',
    danger: '#FF9589',
    dangerSoft: '#442427',
    dangerSurface: '#442427',
    lavender: '#CBB8E5',
    lavenderSoft: '#352A40',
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
