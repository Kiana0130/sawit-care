import { Text } from 'react-native';

type Coordinate = { latitude: number; longitude: number };
export default function TreeCoordinatePicker(_props: { coordinate: Coordinate; userLocation: Coordinate | null; onChange: (coordinate: Coordinate) => void }) {
  return <Text>Pemilihan pada peta tersedia di Android dan iOS. Ubah Latitude dan Longitude secara manual.</Text>;
}
