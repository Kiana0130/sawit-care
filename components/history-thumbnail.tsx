import { useEffect, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { SymbolView } from 'expo-symbols';

import { getScanPhoto, releaseScanPhoto, type ScanPhotoSource } from '@/lib/scan-api';

export function HistoryThumbnail({ id, offline }: { id: string; offline: boolean }) {
  const [photo, setPhoto] = useState<ScanPhotoSource | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    let acquired: ScanPhotoSource | null = null;
    if (!offline) {
      void getScanPhoto(id).then(value => {
        if (!active) { releaseScanPhoto(value); return; }
        acquired = value;
        setPhoto(value);
      }).catch(() => { if (active) setFailed(true); });
    }
    return () => { active = false; if (acquired) releaseScanPhoto(acquired); };
  }, [id, offline]);
  if (!offline && photo && !failed) return <Image source={photo} style={styles.thumbnail} accessibilityLabel="Foto scan" onError={() => setFailed(true)} />;
  return <View style={styles.placeholder}><SymbolView name={{ ios: 'photo', android: 'image', web: 'image' }} size={22} tintColor="#757575" /></View>;
}

const styles = StyleSheet.create({
  thumbnail: { width: 52, height: 52, borderRadius: 10 },
  placeholder: { width: 52, height: 52, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: '#EEEEEE' },
});
