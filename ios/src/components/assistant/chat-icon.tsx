import { Host, Image as SystemImage } from '@expo/ui/swift-ui';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Platform } from 'react-native';

// Chat controls must be visible on iOS even before the app's icon font loads.
const symbols = {
  add: 'plus', 'arrow-up': 'arrow.up', close: 'xmark',
  'book-outline': 'book', 'alert-circle-outline': 'exclamationmark.circle', 'trash-outline': 'trash',
  'share-outline': 'square.and.arrow.up', 'document-text-outline': 'doc.text', 'image-outline': 'photo', 'document-outline': 'doc',
  'menu-outline': 'line.3.horizontal', 'create-outline': 'square.and.pencil', 'settings-outline': 'gearshape',
  'search-outline': 'magnifyingglass', checkmark: 'checkmark',
  'pie-chart-outline': 'chart.pie', 'bar-chart-outline': 'chart.bar', 'trending-up-outline': 'chart.line.uptrend.xyaxis',
  'sync-outline': 'arrow.triangle.2.circlepath',
} as const;

export function ChatIcon({ name, color, size }: { name: keyof typeof symbols; color: string; size: number }) {
  if (Platform.OS !== 'ios') return <Ionicons name={name} color={color} size={size} />;
  // React Native already moves the row. A second inset shifts the symbol inside its button.
  return (
    <Host ignoreSafeArea="keyboard" matchContents pointerEvents="none">
      <SystemImage systemName={symbols[name]} color={color} size={size} />
    </Host>
  );
}
