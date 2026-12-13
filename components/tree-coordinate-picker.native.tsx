import MapView, { Marker } from 'react-native-maps';
import { StyleSheet, Text, View } from 'react-native';
import { mapsAvailable, mapsSetupHint } from '@/lib/maps-config';

type Coordinate = { latitude: number; longitude: number };
type Props = { coordinate: Coordinate; userLocation: Coordinate | null; onChange: (coordinate: Coordinate) => void };

export default function TreeCoordinatePicker({ coordinate, userLocation, onChange }: Props) {
  // Without a native Google Maps key, mounting MapView crashes the screen.
  // The parent screen already offers latitude/longitude inputs.
  if (!mapsAvailable()) {
    return <View style={styles.fallback}>
      <Text style={styles.fallbackTitle}>Pemilih peta belum tersedia</Text>
      <Text style={styles.fallbackText}>{mapsSetupHint()}</Text>
      <Text style={styles.fallbackMeta}>{`Isi koordinat secara manual: lintang ${coordinate.latitude}, bujur ${coordinate.longitude}.`}</Text>
    </View>;
  }
  return <MapView style={styles.map} initialRegion={{ ...coordinate, latitudeDelta: 0.02, longitudeDelta: 0.02 }} onPress={event => onChange(event.nativeEvent.coordinate)}>
    <Marker coordinate={coordinate} title="Lokasi pohon" draggable onDragEnd={event => onChange(event.nativeEvent.coordinate)} />
    {userLocation && <Marker coordinate={userLocation} title="Lokasi Anda (perkiraan)" pinColor="blue" />}
  </MapView>;
}

const styles = StyleSheet.create({
  map: { width: '100%', height: 280, marginTop: 12 },
  fallback: { backgroundColor: '#FFF8E8', borderColor: '#B86E00', borderWidth: 1, borderRadius: 12, padding: 14, gap: 6, marginTop: 12 },
  fallbackTitle: { color: '#593500', fontSize: 14, fontWeight: '800' },
  fallbackText: { color: '#593500', fontSize: 12, lineHeight: 18 },
  fallbackMeta: { color: '#7A5A16', fontSize: 12, lineHeight: 18 },
});
