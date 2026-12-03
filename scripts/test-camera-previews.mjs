import assert from 'node:assert/strict';
import test from 'node:test';

const view = { zoom: 13, width: 1350, height: 850, mobile: false };
const sample = { id: 'fl511-602', lat: 25.89, lng: -80.2, name: 'I-95', feed_url: 'https://fl511.com/map/Cctv/602' };

test('only secure still images refresh; the request respects the provider cadence', async () => {
  const { snapshotSource, snapshotRevision } = await import('../src/lib/cameras/previews.ts');
  assert.equal(snapshotSource(sample), sample.feed_url);
  assert.equal(snapshotSource({ ...sample, feed_url: 'https://fl511.com/video/index.m3u8' }), null);
  assert.equal(snapshotSource({ ...sample, feed_url: 'http://example.com/camera.jpg' }), null);
  assert.equal(snapshotSource({ ...sample, feed_url: 'https://user:pass@example.com/camera.jpg' }), null);
  const url = new URL('https://example.com/camera.jpg?fixed=1');
  assert.equal(snapshotRevision(url.href, 60_000, 121_008), 'https://example.com/camera.jpg?fixed=1&_t=120000');
});

test('tiles show only at street zoom and keep spacing, unique cameras and viewport caps', async () => {
  const { placeCameras } = await import('../src/lib/cameras/previews.ts');
  const candidates = Array.from({ length: 28 }, (_, i) => ({
    camera: { ...sample, id: String(i), feed_url: `https://example.com/${i}.jpg` },
    x: 190 + (i % 7) * 156, y: 200 + Math.floor(i / 7) * 156,
  }));
  candidates.push({ ...candidates[12] });
  assert.deepEqual(placeCameras(candidates, { ...view, zoom: 12.99 }), []);
  const desktop = placeCameras(candidates, view);
  assert.equal(desktop.length, 8);
  assert.equal(new Set(desktop.map(p => p.camera.id)).size, 8);
  assert.ok(desktop.every(p => p.rect.x >= 0 && p.rect.y >= 0));
  const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  assert.ok(desktop.every(({ rect }, i) => desktop.slice(i + 1).every(p => !overlaps(p.rect, rect))));
  const phone = placeCameras(candidates.slice(0, 4).map((v, i) => ({ ...v, x: 50 + i * 90, y: 250 + (i % 2) * 180 })), {
    ...view, mobile: true, width: 390,
  });
  assert.ok(phone.length > 0 && phone.length <= 3);
  assert.ok(phone.every(p => p.rect.x + p.rect.w <= 390));
  assert.equal(placeCameras([{ camera: sample, x: 20, y: -1 }], view).length, 0);
});

test('Madrid KML picks municipal traffic locations and does not trust description URLs', async () => {
  const { parseMadridCameras } = await import('../src/app/api/cctv/madrid.ts');
  const kml = `<kml><Document><Placemark>
  <description><![CDATA[<img src="https://not-the-provider.example/still.jpg">]]></description>
  <ExtendedData><Data name="Numero"><Value>06303</Value></Data>
  <Data name="Nombre"><Value>Plaza &amp; Calle</Value></Data></ExtendedData>
  <Point><coordinates>-3.688942,40.466064,10</coordinates></Point>
  </Placemark><Placemark><Point><coordinates>-74,40,10</coordinates></Point></Placemark></Document></kml>`;
  const cameras = parseMadridCameras(kml);
  assert.equal(cameras.length, 1);
  assert.deepEqual({ id: cameras[0].id, name: cameras[0].name, lat: cameras[0].lat, feed_url: cameras[0].feed_url }, {
    id: 'madrid-06303', name: 'Plaza & Calle', lat: 40.466064, feed_url: 'https://informo.madrid.es/cameras/Camara06303.jpg',
  });
  assert.throws(() => parseMadridCameras('<!DOCTYPE kml SYSTEM "https://example.com/test"><kml/>'), /DOCTYPE/);
});

test('browsing stays in the selected preview group and wraps in both directions', async () => {
  const { stepPreview } = await import('../src/lib/cameras/previews.ts');
  const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  assert.equal(stepPreview(items, 'a', -1).id, 'c');
  assert.equal(stepPreview(items, 'c', 1).id, 'a');
  assert.equal(stepPreview(items, 'outside', 1), undefined);
  assert.equal(stepPreview(items.slice(0, 1), 'a', 1), undefined);
});
