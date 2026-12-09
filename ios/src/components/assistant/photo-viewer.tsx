import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import {
  FlatList,
  Image,
  type ImageSourcePropType,
  Modal,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

export type ViewerPhoto = { key: string; name: string; source: ImageSourcePropType };

/** How far a photo at its normal size is pulled up or down before letting go closes the viewer. */
const PULL_TO_CLOSE = 90;

/**
 * The chat's photos full screen, on black: pinch to zoom (iOS's own zooming
 * scroll view), swipe sideways between a message's photos, pull down or ✕ to
 * close. Render it only while open, starting at `start`.
 */
export function PhotoViewer({ photos, start, onClose }: { photos: ViewerPhoto[]; start: number; onClose: () => void }) {
  const { width, height } = useWindowDimensions();
  const [index, setIndex] = useState(start);
  return (
    <Modal animationType="fade" onRequestClose={onClose} presentationStyle="overFullScreen" statusBarTranslucent transparent visible>
      <View style={styles.backdrop}>
        <FlatList
          data={photos}
          getItemLayout={(_, i) => ({ index: i, length: width, offset: width * i })}
          horizontal
          initialScrollIndex={start}
          keyExtractor={(photo) => photo.key}
          onMomentumScrollEnd={(event) => setIndex(Math.round(event.nativeEvent.contentOffset.x / width))}
          pagingEnabled
          renderItem={({ item }) => <ZoomablePhoto height={height} onClose={onClose} photo={item} width={width} />}
          showsHorizontalScrollIndicator={false}
        />
        <SafeAreaView edges={['top']} pointerEvents="box-none" style={styles.top}>
          <Text style={styles.count}>{photos.length > 1 ? `${index + 1} / ${photos.length}` : ''}</Text>
          <Pressable
            accessibilityLabel="Close photo"
            accessibilityRole="button"
            hitSlop={10}
            onPress={onClose}
            style={({ pressed }) => [styles.close, pressed && styles.pressed]}>
            <Ionicons color="#fff" name="close" size={22} />
          </Pressable>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

function ZoomablePhoto({ photo, width, height, onClose }: { photo: ViewerPhoto; width: number; height: number; onClose: () => void }) {
  const onScrollEndDrag = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, zoomScale } = event.nativeEvent;
    if ((zoomScale ?? 1) <= 1.01 && Math.abs(contentOffset.y) > PULL_TO_CLOSE) onClose();
  };
  return (
    <ScrollView
      alwaysBounceVertical
      bouncesZoom
      centerContent
      contentContainerStyle={{ height, width }}
      maximumZoomScale={4}
      minimumZoomScale={1}
      onScrollEndDrag={onScrollEndDrag}
      showsHorizontalScrollIndicator={false}
      showsVerticalScrollIndicator={false}
      style={{ height, width }}>
      <Image accessibilityLabel={`Photo ${photo.name}`} resizeMode="contain" source={photo.source} style={{ height, width }} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  backdrop: { backgroundColor: '#000', flex: 1 },
  top: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', left: 0, paddingHorizontal: 16, position: 'absolute', right: 0, top: 0 },
  count: { color: '#fff', fontSize: 15, fontWeight: '600', marginTop: 8 },
  close: { alignItems: 'center', backgroundColor: 'rgba(255,255,255,0.16)', borderRadius: 18, height: 36, justifyContent: 'center', marginTop: 8, width: 36 },
  pressed: { opacity: 0.6 },
});
