import { useEffect, useRef, useState } from 'react';
import { StyleSheet } from 'react-native';
import MapView, { Marker } from 'react-native-maps';
import type { TreeDetail } from '@/lib/tree-detail';
import { mapsAvailable } from '@/lib/maps-config';
import TreeMapFallback from '@/components/tree-map-fallback.native';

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
  // takes the whole screen down. When the key is unusable (Expo Go, or a build
  // whose certificate is not yet authorised) fall back to an OpenStreetMap view
  // so the map still works instead of showing a dead notice.
  if (!mapsAvailable()) {
    return <TreeMapFallback trees={trees} onSelect={onSelect} userLocation={userLocation} />;
  }
  return <MapView ref={map} style={styles.map} onMapReady={() => setReady(true)} initialRegion={{ latitude: first.latitude, longitude: first.longitude, latitudeDelta: 0.02, longitudeDelta: 0.02 }}>
    {trees.map(tree => <Marker key={tree.id} coordinate={{ latitude: tree.latitude, longitude: tree.longitude }} title={tree.name} onPress={() => onSelect(tree)} />)}
    {userLocation && <Marker coordinate={userLocation} title="Lokasi Anda (perkiraan)" pinColor="blue" />}
  </MapView>;
}

const styles = StyleSheet.create({
  map: { width: '100%', height: 300, borderRadius: 12 },
});
