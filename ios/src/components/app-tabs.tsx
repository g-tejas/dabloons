import { NativeTabs } from 'expo-router/unstable-native-tabs';
import { router, useSegments } from 'expo-router';
import { createContext, useMemo, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { tabBarController } from '@/components/compact-tab-controller';
import {
  NativeCompactTabBar,
  type NativeCompactTabBarItem,
} from '@/components/native-compact-tab-bar';
import { Colors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useDabloons } from '@/state/dabloons';

const TAB_ROUTES = [
  '/(tabs)/(home)',
  '/(tabs)/(activity)',
  '/(tabs)/(review)',
  '/(tabs)/(assistant)',
  '/(tabs)/(accounts)',
] as const;

const TAB_ITEMS: NativeCompactTabBarItem[] = [
  {
    accessibilityLabel: 'Home tab',
    icon: require('../../assets/images/tabIcons/home.png'),
    key: 'home',
    label: 'Home',
  },
  {
    accessibilityLabel: 'Transactions tab',
    icon: require('../../assets/images/tabIcons/activity.png'),
    key: 'transactions',
    label: 'Transactions',
  },
  {
    accessibilityLabel: 'Review tab',
    icon: require('../../assets/images/tabIcons/review.png'),
    key: 'review',
    label: 'Review',
  },
  {
    accessibilityLabel: 'AI chat tab',
    icon: require('../../assets/images/tabIcons/assistant.png'),
    key: 'assistant',
    label: 'AI',
  },
  {
    accessibilityLabel: 'Accounts tab',
    icon: require('../../assets/images/tabIcons/accounts.png'),
    key: 'accounts',
    label: 'Accounts',
  },
];

/** The history drawer covers the whole AI tab, including the floating native bar. */
export const ChatDrawerVisibility = createContext<(visible: boolean) => void>(() => {});

export default function AppTabs() {
  const [historyVisible, setHistoryVisible] = useState(false);
  const segments = useSegments();
  const scheme = useColorScheme();
  const colors = Colors[scheme];
  const compact = tabBarController.useCompact();
  const { staged, unreadChats } = useDabloons();
  const waiting = staged.length;
  const unread = Object.keys(unreadChats).length;
  const items = useMemo(() => TAB_ITEMS.map((item) => {
    if (item.key === 'review' && waiting) return { ...item, accessibilityLabel: `Review tab, ${waiting} to review`, badge: true };
    if (item.key === 'assistant' && unread) return { ...item, accessibilityLabel: `AI chat tab, ${unread} unread`, badge: true };
    return item;
  }), [waiting, unread]);
  const selectedIndex = segmentIndex(segments);
  const routeSegments = segments.map(String);
  const hidesCompactTabBar =
    (historyVisible && routeSegments.includes('(assistant)')) ||
    routeSegments.includes('queue') ||
    routeSegments.includes('transaction') ||
    routeSegments.includes('chat') ||
    routeSegments.includes('[id]');

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ChatDrawerVisibility.Provider value={setHistoryVisible}>
        <NativeTabs hidden minimizeBehavior="never">
          <NativeTabs.Trigger name="(home)" />
          <NativeTabs.Trigger name="(activity)" />
          <NativeTabs.Trigger name="(review)" />
          <NativeTabs.Trigger name="(assistant)" />
          <NativeTabs.Trigger name="(accounts)" />
        </NativeTabs>
      </ChatDrawerVisibility.Provider>

      {!hidesCompactTabBar ? (
        <NativeCompactTabBar
          compact={compact}
          inactiveTintColor={colors.tabIconUnselected}
          items={items}
          onTabSelected={({ nativeEvent }) => {
            const nextIndex = nativeEvent.index;
            const key = TAB_ITEMS[nextIndex]?.key;
            const isReselection = nextIndex === selectedIndex;

            tabBarController.expand();

            if (Platform.OS === 'android' && key) {
              tabBarController.scrollToTop(key, isReselection);
            }

            const route = TAB_ROUTES[nextIndex];
            if (route && !isReselection) router.navigate(route);
          }}
          selectedIndex={selectedIndex}
          style={styles.tabBar}
          tintColor={colors.tabIconSelected}
        />
      ) : null}
    </View>
  );
}

function segmentIndex(segments: string[]) {
  if (segments.includes('(activity)')) return 1;
  if (segments.includes('(review)')) return 2;
  if (segments.includes('(assistant)')) return 3;
  if (segments.includes('(accounts)')) return 4;
  return 0;
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  tabBar: {
    bottom: 0,
    height: 78,
    left: 0,
    position: 'absolute',
    right: 0,
  },
});
