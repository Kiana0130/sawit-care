import { Pressable, StyleSheet, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useAuth } from '@/providers/auth-provider';

export function OfflineBanner() {
  const { user, offline, reconnect } = useAuth();
  if (!user || !offline) return null;
  return (
    <SafeAreaView edges={['top']} style={styles.banner}>
      <Pressable accessibilityRole="button" onPress={() => { void reconnect(); }} style={styles.button}>
        <Text style={styles.text}>Mode offline · Hanya baca · Coba sambungkan kembali</Text>
      </Pressable>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  banner: { backgroundColor: '#FFF3CD' },
  button: { paddingHorizontal: 16, paddingVertical: 10 },
  text: { color: '#604500', fontSize: 13, fontWeight: '700', textAlign: 'center' },
});
