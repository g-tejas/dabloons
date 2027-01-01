import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { Tabs } from 'expo-router';
import type { ColorValue } from 'react-native';

import { Colors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useDabloons } from '@/state/dabloons';

function icon(name: keyof typeof MaterialIcons.glyphMap) {
  return function TabIcon({ color, size }: { color: ColorValue; size: number }) {
    return <MaterialIcons color={typeof color === 'string' ? color : undefined} name={name} size={size} />;
  };
}

export default function AppTabs() {
  const scheme = useColorScheme();
  const theme = Colors[scheme];
  const { staged } = useDabloons();

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: theme.background },
        tabBarActiveTintColor: theme.accent,
        tabBarInactiveTintColor: theme.textSecondary,
        tabBarLabelStyle: { fontSize: 11, fontWeight: '600' },
        tabBarStyle: {
          backgroundColor: theme.glass,
          borderTopColor: theme.border,
          height: 66,
          paddingBottom: 8,
          paddingTop: 7,
        },
      }}>
      <Tabs.Screen
        name="(home)"
        options={{
          tabBarIcon: icon('home'),
          title: 'Home',
        }}
      />
      <Tabs.Screen
        name="(activity)"
        options={{
          tabBarIcon: icon('history'),
          title: 'Transactions',
        }}
      />
      <Tabs.Screen
        name="(review)"
        options={{
          tabBarBadge: staged.length || undefined,
          tabBarBadgeStyle: { backgroundColor: theme.danger, color: '#FFFFFF', fontSize: 10 },
          tabBarIcon: icon('fact-check'),
          title: 'Review',
        }}
      />
      <Tabs.Screen
        name="(assistant)"
        options={{
          tabBarIcon: icon('auto-awesome'),
          title: 'AI',
        }}
      />
      <Tabs.Screen
        name="(accounts)"
        options={{
          tabBarIcon: icon('account-balance'),
          title: 'Accounts',
        }}
      />
    </Tabs>
  );
}
