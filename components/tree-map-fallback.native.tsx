import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { WebView } from 'react-native-webview';
import type { TreeDetail } from '@/lib/tree-detail';

/**
 * Map that works without a Google Maps API key.
 *
 * Google Maps needs the key baked into the native manifest, so it is dead in
 * Expo Go and on any build whose key is not yet authorised for the app's
 * signing certificate. OpenStreetMap tiles need no key at all, so this view
 * renders everywhere: it keeps the map usable instead of showing a notice.
 */
export default function TreeMapFallback({ trees, onSelect, userLocation }: {
  trees: TreeDetail[];
  onSelect: (tree: TreeDetail) => void;
  userLocation?: { latitude: number; longitude: number } | null;
}) {
  const html = useMemo(() => {
    const points = trees.map(tree => ({ id: tree.id, name: tree.name, lat: tree.latitude, lng: tree.longitude }));
    const me = userLocation ?? null;
    // Values are injected as JSON, never concatenated raw, so a tree name
    // containing quotes or markup cannot break out of the script.
    return `<!DOCTYPE html>
<html><head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<style>
  html, body, #map { margin: 0; padding: 0; height: 100%; width: 100%; background: #EEF3EA; }
  .pin { background: #1B5E20; border: 3px solid #fff; border-radius: 50%; width: 18px; height: 18px; box-shadow: 0 1px 4px rgba(0,0,0,.4); }
  .me { background: #1565C0; border: 3px solid #fff; border-radius: 50%; width: 16px; height: 16px; }
  .leaflet-control-attribution { font-size: 9px; }
</style>
</head><body>
<div id="map"></div>
<script>
  var trees = ${JSON.stringify(points)};
  var me = ${JSON.stringify(me)};
  var map = L.map('map', { zoomControl: true, attributionControl: true });
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap'
  }).addTo(map);
  function pin(cls) {
    return L.divIcon({ className: '', html: '<div class="' + cls + '"></div>', iconSize: [18, 18], iconAnchor: [9, 9] });
  }
  var bounds = [];
  trees.forEach(function (t) {
    var marker = L.marker([t.lat, t.lng], { icon: pin('pin'), title: t.name }).addTo(map);
    marker.bindTooltip(t.name, { direction: 'top', offset: [0, -10] });
    marker.on('click', function () {
      window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'select', id: t.id }));
    });
    bounds.push([t.lat, t.lng]);
  });
  if (me) {
    L.marker([me.latitude, me.longitude], { icon: pin('me'), title: 'Lokasi Anda' }).addTo(map);
    bounds.push([me.latitude, me.longitude]);
  }
  if (bounds.length === 1) map.setView(bounds[0], 16);
  else if (bounds.length > 1) map.fitBounds(bounds, { padding: [24, 24] });
  else map.setView([-1.14, 116.86], 5);
  setTimeout(function () { map.invalidateSize(); }, 200);
</script>
</body></html>`;
  }, [trees, userLocation]);

  return (
    <View style={styles.wrap}>
      <WebView
        originWhitelist={['*']}
        source={{ html }}
        style={styles.map}
        javaScriptEnabled
        domStorageEnabled
        setSupportMultipleWindows={false}
        onMessage={event => {
          try {
            const message = JSON.parse(event.nativeEvent.data) as { type?: string; id?: string };
            if (message.type === 'select' && message.id) {
              const tree = trees.find(item => item.id === message.id);
              if (tree) onSelect(tree);
            }
          } catch {
            // Ignore anything the page sends that is not our own payload.
          }
        }}
      />
      <Text style={styles.caption}>Peta OpenStreetMap · ketuk penanda untuk memilih pohon</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { borderRadius: 12, overflow: 'hidden', backgroundColor: '#EEF3EA' },
  map: { width: '100%', height: 300, backgroundColor: '#EEF3EA' },
  caption: { paddingVertical: 6, paddingHorizontal: 10, fontSize: 11, color: '#5A5A5A', backgroundColor: '#F5F7F3' },
});
