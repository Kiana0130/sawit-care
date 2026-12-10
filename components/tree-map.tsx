import { Text } from 'react-native';
import type { TreeDetail } from '@/lib/tree-detail';

export default function TreeMap(_props: { trees: TreeDetail[]; onSelect: (tree: TreeDetail) => void; userLocation?: { latitude: number; longitude: number } | null }) {
  return <Text>Peta tersedia di aplikasi Android dan iOS. Daftar pohon tetap tersedia di bawah.</Text>;
}
