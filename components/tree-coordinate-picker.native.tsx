import { useMemo } from 'react';
import MapView, { Marker } from 'react-native-maps';
import { StyleSheet, Text, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { mapsAvailable } from '@/lib/maps-config';

type Coordinate = { latitude: number; longitude: number };
type Props = { coordinate: Coordinate; userLocation: Coordinate | null; onChange: (coordinate: Coordinate) => void };

/**
 * Coordinate picker.
 *
 * The form used to show "Pemilih peta belum tersedia" while the main tree map
 * worked, because only the main map had a keyless fallback. Google Maps needs
 * its API key baked into the native manifest — absent in Expo Go and in any
 * build whose key is not authorised for the signing certificate — so this
 * picker gets the same OpenStreetMap fallback: a map the user can tap.
 */
export default function TreeCoordinatePicker({ coordinate, userLocation, onChange }: Props) {
  if (mapsAvailable()) {
    return <MapView style={styles.map} initialRegion={{ ...coordinate, latitudeDelta: 0.02, longitudeDelta: 0.02 }} onPress={event => onChange(event.nativeEvent.coordinate)}>
      <Marker coordinate={coordinate} title="Lokasi pohon" draggable onDragEnd={event => onChange(event.nativeEvent.coordinate)} />
      {userLocation && <Marker coordinate={userLocation} title="Lokasi Anda (perkiraan)" pinColor="blue" />}
    </MapView>;
  }
  return <LeafletPicker coordinate={coordinate} userLocation={userLocation} onChange={onChange} />;
}

function LeafletPicker({ coordinate, userLocation, onChange }: Props) {
  const html = useMemo(() => `<!DOCTYPE html>
<html><head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<style>
  html, body, #map { margin: 0; padding: 0; height: 100%; width: 100%; background: #EEF3EA; touch-action: none; }
  .pin { background: #1B5E20; border: 3px solid #fff; border-radius: 50%; width: 20px; height: 20px; box-shadow: 0 1px 4px rgba(0,0,0,.4); }
  .me { background: #1565C0; border: 3px solid #fff; border-radius: 50%; width: 16px; height: 16px; }
  .leaflet-control-attribution { font-size: 9px; }
</style>
</head><body>
<div id="map"></div>
<script>
  var start = ${JSON.stringify(coordinate)};
  var me = ${JSON.stringify(userLocation)};
  var map = L.map('map', {
    zoomControl: true, attributionControl: true,
    touchZoom: true, doubleClickZoom: true, scrollWheelZoom: true, boxZoom: true, keyboard: true,
    zoomSnap: 0.5, zoomDelta: 0.5, maxZoom: 19, minZoom: 3
  });
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, maxNativeZoom: 19, detectRetina: false, attribution: '&copy; OpenStreetMap'
  }).addTo(map);

  function pin(cls, size) {
    return L.divIcon({ className: '', html: '<div class="' + cls + '"></div>', iconSize: [size, size], iconAnchor: [size / 2, size / 2] });
  }
  function send(lat, lng) {
    if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'pick', latitude: lat, longitude: lng }));
  }

  var marker = L.marker([start.latitude, start.longitude], { icon: pin('pin', 20), title: 'Lokasi pohon' }).addTo(map);
  map.setView([start.latitude, start.longitude], 18);
  if (me) L.marker([me.latitude, me.longitude], { icon: pin('me', 16), title: 'Lokasi Anda' }).addTo(map);

  // Tapping the map moves the tree pin; dragging it does the same. Both paths
  // report back, so the form's latitude/longitude fields stay in sync.
  map.on('click', function (event) {
    marker.setLatLng(event.latlng);
    send(event.latlng.lat, event.latlng.lng);
  });
  marker.on('dragend', function () {
    var position = marker.getLatLng();
    send(position.lat, position.lng);
  });

  setTimeout(function () { map.invalidateSize(); }, 200);
  window.addEventListener('resize', function () { map.invalidateSize(); });
</script>
</body></html>`, [coordinate, userLocation]);

  return (
    <View style={styles.wrap}>
      <WebView
        originWhitelist={['*']}
        source={{ html }}
        style={styles.map}
        javaScriptEnabled
        domStorageEnabled
        setSupportMultipleWindows={false}
        // Without these the WebView swallows the pinch gesture before Leaflet sees it.
        scalesPageToFit={false}
        bounces={false}
        overScrollMode="never"
        nestedScrollEnabled
        onMessage={event => {
          try {
            const message = JSON.parse(event.nativeEvent.data) as { type?: string; latitude?: number; longitude?: number };
            if (message.type === 'pick' && typeof message.latitude === 'number' && typeof message.longitude === 'number') {
              onChange({ latitude: message.latitude, longitude: message.longitude });
            }
          } catch {
            // Ignore anything the page sends that is not our own payload.
          }
        }}
      />
      <Text style={styles.caption}>Peta OpenStreetMap · ketuk atau geser penanda untuk memilih koordinat</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  map: { width: '100%', height: 280, marginTop: 12 },
  wrap: { marginTop: 12, borderRadius: 12, overflow: 'hidden', backgroundColor: '#EEF3EA' },
  caption: { paddingVertical: 6, paddingHorizontal: 10, fontSize: 11, color: '#5A5A5A', backgroundColor: '#F5F7F3' },
});
