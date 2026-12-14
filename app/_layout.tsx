import { useFonts } from 'expo-font';
import { DarkTheme, DefaultTheme, Redirect, Stack, ThemeProvider, usePathname } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import 'react-native-reanimated';

import { useColorScheme } from '@/components/useColorScheme';
import { isEntryRoute, isPublicRoute } from '@/lib/public-routes';
import { OfflineBanner } from '@/components/offline-banner';
import { AuthProvider, useAuth } from '@/providers/auth-provider';

export {
  // Catch any errors thrown by the Layout component.
  ErrorBoundary,
} from 'expo-router';

export const unstable_settings = {
  // Ensure that reloading on `/modal` keeps a back button present.
  initialRouteName: 'login',
};

// Prevent the splash screen from auto-hiding before asset loading is complete.
SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const [loaded, error] = useFonts({
    SpaceMono: require('../assets/fonts/SpaceMono-Regular.ttf'),
  });

  // Expo Router uses Error Boundaries to catch errors in the navigation tree.
  useEffect(() => {
    if (error) throw error;
  }, [error]);

  useEffect(() => {
    if (loaded) {
      SplashScreen.hideAsync();
    }
  }, [loaded]);

  if (!loaded) {
    return null;
  }

  return (
    <AuthProvider>
      <RootLayoutNav />
    </AuthProvider>
  );
}

function RootLayoutNav() {
  const colorScheme = useColorScheme();

  return (
    <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
      <AuthGate>
        <View style={styles.app}>
        <OfflineBanner />
        <Stack>
          <Stack.Screen name="login" options={{ headerShown: false }} />
          <Stack.Screen name="register" options={{ headerShown: false }} />
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="result" options={{ title: 'Hasil Pemeriksaan' }} />
          <Stack.Screen name="help" options={{ title: 'Bantuan' }} />
          <Stack.Screen name="photo-settings" options={{ title: 'Penyimpanan Foto' }} />
          <Stack.Screen name="payments" options={{ title: 'Upgrade ke PRO' }} />
          {/* Without an entry the header falls back to the raw route name ("report"). */}
          <Stack.Screen name="report" options={{ title: 'Buat Laporan' }} />
          <Stack.Screen name="verify-email" options={{ title: 'Konfirmasi Email' }} />
          <Stack.Screen name="forgot-password" options={{ title: 'Lupa Password' }} />
          <Stack.Screen name="reset-password" options={{ title: 'Atur Ulang Password' }} />
        </Stack>
        </View>
      </AuthGate>
    </ThemeProvider>
  );
}

function AuthGate({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const pathname = usePathname();
  // Password recovery and email confirmation happen before anyone is signed in,
  // so they must not be gated on a session.
  const publicRoute = isPublicRoute(pathname);

  if (loading) {
    return (
      <View style={styles.loadingScreen}>
        <ActivityIndicator color="#1B5E20" size="large" />
        <Text style={styles.loadingText}>Memuat Sawit Care...</Text>
      </View>
    );
  }

  if (!user && !publicRoute) return <Redirect href="/login" />;
  // Only the two entry screens bounce a signed-in user away; a signed-in user may
  // still need to open the reset form from an email or see the confirmation page.
  if (user && isEntryRoute(pathname)) return <Redirect href="/(tabs)" />;
  return children;
}

const styles = StyleSheet.create({
  app: { flex: 1 },
  loadingScreen: { alignItems: 'center', backgroundColor: '#F5F5F5', flex: 1, justifyContent: 'center' },
  loadingText: { color: '#1B5E20', fontSize: 15, fontWeight: '700', marginTop: 12 },
});
