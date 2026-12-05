import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { Tabs } from 'expo-router';

import { Colors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useDabloons } from '@/state/dabloons';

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
          tabBarIcon: ({ color, size }) => <MaterialIcons color={color} name="home" size={size} />,
          title: 'Home',
        }}
      />
      <Tabs.Screen
        name="(review)"
        options={{
          tabBarBadge: staged.length || undefined,
          tabBarBadgeStyle: { backgroundColor: theme.danger, color: '#FFFFFF', fontSize: 10 },
          tabBarIcon: ({ color, size }) => (
            <MaterialIcons color={color} name="fact-check" size={size} />
          ),
          title: 'Review',
        }}
      />
      <Tabs.Screen
        name="(activity)"
        options={{
          tabBarIcon: ({ color, size }) => (
            <MaterialIcons color={color} name="history" size={size} />
          ),
          title: 'Transactions',
        }}
      />
      <Tabs.Screen
        name="(assistant)"
        options={{
          tabBarIcon: ({ color, size }) => (
            <MaterialIcons color={color} name="auto-awesome" size={size} />
          ),
          title: 'AI',
        }}
      />
      <Tabs.Screen
        name="(accounts)"
        options={{
          tabBarIcon: ({ color, size }) => (
            <MaterialIcons color={color} name="account-balance" size={size} />
          ),
          title: 'Accounts',
        }}
      />
    </Tabs>
  );
}
