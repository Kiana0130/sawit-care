import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import MapView, { Marker } from 'react-native-maps';
import type { TreeDetail } from '@/lib/tree-detail';
import { mapsAvailable, mapsSetupHint } from '@/lib/maps-config';

export default function TreeMap({ trees, onSelect, userLocation }: { trees: TreeDetail[]; onSelect: (tree: TreeDetail) => void; userLocation?: { latitude: number; longitude: number } | null }) {
  const map = useRef<MapView>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (ready && userLocation) map.current?.fitToCoordinates([...trees.map(tree => ({ latitude: tree.latitude, longitude: tree.longitude })), userLocation], { edgePadding: { top: 40, right: 40, bottom: 40, left: 40 }, animated: false });
    else if (ready && trees.length > 1) map.current?.fitToCoordinates(trees.map(tree => ({ latitude: tree.latitude, longitude: tree.longitude })), { edgePadding: { top: 40, right: 40, bottom: 40, left: 40 }, animated: false });
  }, [ready, trees, userLocation]);
  const first = trees[0];
  if (!first) return null;
  // Mounting MapView without a native key throws inside the view manager and
  // takes the whole screen down, so check first and show a readable notice.
  if (!mapsAvailable()) {
    return <View style={styles.fallback}>
      <Text style={styles.fallbackTitle}>Peta belum tersedia</Text>
      <Text style={styles.fallbackText}>{mapsSetupHint()}</Text>
      <Text style={styles.fallbackMeta}>{`${trees.length} pohon tersimpan. Pilih pohon dari daftar di bawah untuk melihat detail dan koordinatnya.`}</Text>
    </View>;
  }
  return <MapView ref={map} style={styles.map} onMapReady={() => setReady(true)} initialRegion={{ latitude: first.latitude, longitude: first.longitude, latitudeDelta: 0.02, longitudeDelta: 0.02 }}>
    {trees.map(tree => <Marker key={tree.id} coordinate={{ latitude: tree.latitude, longitude: tree.longitude }} title={tree.name} onPress={() => onSelect(tree)} />)}
    {userLocation && <Marker coordinate={userLocation} title="Lokasi Anda (perkiraan)" pinColor="blue" />}
  </MapView>;
}

const styles = StyleSheet.create({
  map: { width: '100%', height: 300, borderRadius: 12 },
  fallback: { backgroundColor: '#FFF8E8', borderColor: '#B86E00', borderWidth: 1, borderRadius: 12, padding: 14, gap: 6 },
  fallbackTitle: { color: '#593500', fontSize: 15, fontWeight: '800' },
  fallbackText: { color: '#593500', fontSize: 13, lineHeight: 19 },
  fallbackMeta: { color: '#7A5A16', fontSize: 12, lineHeight: 18 },
});
