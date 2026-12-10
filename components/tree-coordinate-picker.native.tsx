import MapView, { Marker } from 'react-native-maps';
import { StyleSheet } from 'react-native';

type Coordinate = { latitude: number; longitude: number };
type Props = { coordinate: Coordinate; userLocation: Coordinate | null; onChange: (coordinate: Coordinate) => void };

export default function TreeCoordinatePicker({ coordinate, userLocation, onChange }: Props) {
  return <MapView style={styles.map} initialRegion={{ ...coordinate, latitudeDelta: 0.02, longitudeDelta: 0.02 }} onPress={event => onChange(event.nativeEvent.coordinate)}>
    <Marker coordinate={coordinate} title="Lokasi pohon" draggable onDragEnd={event => onChange(event.nativeEvent.coordinate)} />
    {userLocation && <Marker coordinate={userLocation} title="Lokasi Anda (perkiraan)" pinColor="blue" />}
  </MapView>;
}

const styles = StyleSheet.create({ map: { width: '100%', height: 280, marginTop: 12 } });
