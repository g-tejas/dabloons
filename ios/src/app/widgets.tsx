import { router, useLocalSearchParams } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppColors } from '@/constants/theme';
import { useDabloons } from '@/state/dabloons';
import { WidgetPreview } from '../../modules/widget-preview';

type Family = 'systemSmall' | 'systemMedium';

const WIDGETS: { name: string; title: string; families: Family[] }[] = [
  { name: 'DabloonsExpenses', title: 'Spending pace', families: ['systemSmall', 'systemMedium'] },
  { name: 'DabloonsCategories', title: 'Spending by category', families: ['systemSmall', 'systemMedium'] },
  { name: 'DabloonsDailySpend', title: 'Daily spending', families: ['systemSmall', 'systemMedium'] },
  { name: 'DabloonsBudget', title: 'Budget', families: ['systemSmall', 'systemMedium'] },
  { name: 'DabloonsNetWorth', title: 'Net worth', families: ['systemSmall', 'systemMedium'] },
  { name: 'DabloonsPendingReview', title: 'Pending review', families: ['systemSmall'] },
];

/**
 * Every home screen widget as WidgetKit would draw it, with the data last sent
 * to it, small and medium. `dabloons://widgets?only=A,B&mode=accented`
 * narrows it to some widgets and shows the tinted rendering.
 */
export default function WidgetsScreen() {
  const { only, mode } = useLocalSearchParams<{ only?: string; mode?: string }>();
  const { lastUpdated } = useDabloons();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  // iOS's widget sizes: 170/364 pt on the wider phones, 158/338 on the others.
  const small = width >= 420 ? 170 : 158;
  const medium = width >= 420 ? 364 : 338;
  const names = only ? only.split(',') : null;
  const widgets = WIDGETS.filter((widget) => !names || names.includes(widget.name));
  const renderingMode = mode === 'accented' ? 'accented' : 'fullColor';

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <Text style={styles.title}>Widgets</Text>
        <Pressable accessibilityRole="button" hitSlop={10} onPress={() => router.back()} testID="widgets-done">
          <Text style={styles.done}>Done</Text>
        </Pressable>
      </View>
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}>
        {widgets.map((widget) => (
          <View key={widget.name} style={styles.group}>
            <Text style={styles.label}>{widget.title}</Text>
            <View style={styles.row}>
              {widget.families.map((family) => {
                const size = family === 'systemSmall' ? { width: small, height: small } : { width: medium, height: small };
                return (
                  <View key={family} style={[styles.frame, size]}>
                    <WidgetPreview
                      family={family}
                      name={widget.name}
                      renderingMode={renderingMode}
                      revision={lastUpdated?.getTime() ?? 0}
                      style={size}
                    />
                  </View>
                );
              })}
            </View>
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: '#3B4A5C', flex: 1 },
  header: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 20, paddingVertical: 12 },
  title: { color: AppColors.text, fontSize: 28, fontWeight: '700', letterSpacing: -0.6 },
  done: { color: AppColors.text, fontSize: 17, fontWeight: '600' },
  content: { gap: 18, paddingHorizontal: 20 },
  group: { gap: 8 },
  label: { color: '#FFFFFFCC', fontSize: 13, fontWeight: '600' },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 18 },
  frame: { backgroundColor: '#1B1A18', borderCurve: 'continuous', borderRadius: 22, overflow: 'hidden' },
});
