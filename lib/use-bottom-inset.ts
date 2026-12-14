import { useSafeAreaInsets } from 'react-native-safe-area-context';

/**
 * Bottom padding for scrollable content.
 *
 * The app is edge-to-edge on Android, so a ScrollView that ends at the screen
 * edge puts its last control underneath the system navigation bar — the
 * "Tandai lokasi pohon" button was unreachable for exactly this reason. Screens
 * inside the tab navigator also need it, because the tab bar's height already
 * includes the inset and content is laid out above it.
 */
export function useBottomInset(extra = 24): number {
  const insets = useSafeAreaInsets();
  return insets.bottom + extra;
}
