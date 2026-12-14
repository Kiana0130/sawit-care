import { Tabs } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useEffect, useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet } from 'react-native';
import type { ColorValue } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

const PRIMARY = '#1B5E20';
const MUTED = '#9E9E9E';

type SymbolName = { ios: string; android: string; web: string };

/**
 * Icon that springs into place when its tab becomes active. The scale starts
 * below 1 so the spring overshoots — that overshoot is what reads as a bounce.
 */
function AnimatedTabIcon({ name, color, size, focused }: { name: SymbolName; color: ColorValue; size: number; focused: boolean }) {
  // A state-held Animated.Value keeps the lint rule happy: reading ref.current
  // during render is disallowed, and the value never needs to be re-created.
  const [scale] = useState(() => new Animated.Value(1));
  // Tracking the previous focus avoids bouncing every icon on first paint. The
  // ref is only touched inside the effect, never during render.
  const wasFocused = useRef(focused);
  useEffect(() => {
    if (wasFocused.current === focused) return;
    wasFocused.current = focused;
    if (focused) {
      scale.setValue(0.86);
      Animated.spring(scale, { toValue: 1, friction: 4, tension: 140, useNativeDriver: true }).start();
    } else {
      Animated.spring(scale, { toValue: 1, friction: 7, tension: 120, useNativeDriver: true }).start();
    }
  }, [focused, scale]);
  return (
    <Animated.View style={{ transform: [{ scale }] }}>
      <SymbolView name={name as never} tintColor={color} size={size} />
    </Animated.View>
  );
}

/** Centre action: a filled circle that dips on press and springs back on release. */
function ScanTabButton({ children, onPress, accessibilityLabel, accessibilityState, testID }: {
  children?: React.ReactNode;
  // The navigator passes a synthetic press handler; its event type is internal.
  onPress?: (event: any) => void;
  accessibilityLabel?: string;
  accessibilityState?: { selected?: boolean };
  testID?: string;
}) {
  const [scale] = useState(() => new Animated.Value(1));
  const press = (to: number) =>
    Animated.spring(scale, { toValue: to, friction: 5, tension: 200, useNativeDriver: true }).start();
  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={accessibilityState}
      onPress={onPress}
      onPressIn={() => press(0.88)}
      onPressOut={() => press(1)}
      testID={testID}
      style={styles.scanSlot}
      hitSlop={6}
    >
      <Animated.View style={[styles.scanCircle, { transform: [{ scale }] }]}>{children}</Animated.View>
    </Pressable>
  );
}

export default function TabLayout() {
  // The bar has to clear the Android gesture/navigation bar, so its height is a
  // visual height plus the device's bottom inset instead of a fixed number.
  const insets = useSafeAreaInsets();
  const barHeight = 60 + insets.bottom;
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: PRIMARY,
        tabBarInactiveTintColor: MUTED,
        tabBarLabelStyle: styles.label,
        tabBarItemStyle: styles.item,
        tabBarStyle: [styles.tabBar, { height: barHeight, paddingBottom: insets.bottom + 6 }],
      }}>
      <Tabs.Screen
        name="index"
        options={{
          title: 'Home',
          tabBarIcon: ({ color, focused }) => (
            <AnimatedTabIcon name={{ ios: 'house.fill', android: 'home', web: 'home' }} color={color} size={22} focused={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="history"
        options={{
          title: 'Riwayat',
          tabBarIcon: ({ color, focused }) => (
            <AnimatedTabIcon name={{ ios: 'clock.arrow.circlepath', android: 'history', web: 'history' }} color={color} size={21} focused={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="scan"
        options={{
          title: 'Scan',
          // The centre action is an icon-only circle, so its text label is
          // dropped: React Navigation renders icon and label together, and the
          // label would be squeezed inside the circle.
          tabBarLabel: () => null,
          tabBarIcon: () => <SymbolView name={{ ios: 'viewfinder', android: 'center_focus_strong', web: 'center_focus_strong' } as never} tintColor="#FFFFFF" size={26} />,
          tabBarButton: props => <ScanTabButton {...props} />,
        }}
      />
      <Tabs.Screen
        name="map"
        options={{
          title: 'Peta',
          tabBarIcon: ({ color, focused }) => (
            <AnimatedTabIcon name={{ ios: 'mappin.and.ellipse', android: 'place', web: 'place' }} color={color} size={21} focused={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: 'Profil',
          tabBarIcon: ({ color, focused }) => (
            <AnimatedTabIcon name={{ ios: 'person.crop.circle.fill', android: 'account_circle', web: 'account_circle' }} color={color} size={21} focused={focused} />
          ),
        }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  tabBar: { paddingTop: 6, borderTopColor: '#E6E6E6' },
  item: { paddingVertical: 0 },
  label: { fontSize: 11, fontWeight: '600' },
  // The circle lives inside the bar so the bar's own background can never clip
  // it — the raised version was drawn cut in half on Android.
  scanSlot: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  scanCircle: {
    width: 48, height: 48, borderRadius: 24, backgroundColor: PRIMARY,
    alignItems: 'center', justifyContent: 'center',
    shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 6, shadowOffset: { width: 0, height: 3 },
    elevation: 5,
  },
});
