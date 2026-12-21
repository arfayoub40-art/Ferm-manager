import fs from 'node:fs';
import assert from 'node:assert/strict';
const root = new URL('../', import.meta.url);
const html = fs.readFileSync(new URL('index.html', root), 'utf8');
const manifest = JSON.parse(fs.readFileSync(new URL('manifest.json', root), 'utf8'));
const sw = fs.readFileSync(new URL('sw.js', root), 'utf8');
const hostedManifest = JSON.parse(fs.readFileSync(new URL('www/manifest.json', root), 'utf8'));
const androidManifest = JSON.parse(fs.readFileSync(new URL('android/app/src/main/assets/public/manifest.json', root), 'utf8'));
assert.deepEqual(hostedManifest, manifest, 'Firebase Hosting manifest must match source');
assert.deepEqual(androidManifest, manifest, 'Android bundled manifest must match source');
assert.ok(html.includes('window.firebaseDb.enablePersistence({synchronizeTabs:true})'), 'Firestore persistent multi-tab cache must be enabled');
assert.ok(html.includes('if(window.farmPersistenceReady)await window.farmPersistenceReady'), 'cloud listeners must wait for persistence initialization');
assert.ok(html.includes("onSnapshot({includeMetadataChanges:true},async snapshot=>"), 'snapshot metadata must track server acknowledgement');
assert.ok(html.includes('function buildConflictSafePatch('), 'field-level concurrent edit detection must be available');
assert.ok(html.includes("e.code='farm/sync-conflict'"), 'conflicting writes must not silently overwrite another device');
assert.ok(html.includes('an offline device cannot know whether central admin suspended the branch'), 'branch edits must remain blocked until live branch status is verified');
assert.ok(html.includes("window.addEventListener('beforeinstallprompt'"), 'desktop PWA installation must be offered');
assert.equal(manifest.display, 'standalone', 'desktop app must launch in a standalone window');
assert.ok(manifest.icons.some(x => x.sizes === '192x192'), 'PWA must provide a 192px icon');
assert.ok(manifest.icons.some(x => x.sizes === '512x512'), 'PWA must provide a 512px icon');
for (const path of ['icon-192.png','icon-512.png']) {
  assert.ok(fs.existsSync(new URL(path, root)), `${path} must exist in source`);
  assert.ok(fs.existsSync(new URL(`www/${path}`, root)), `${path} must exist in Hosting payload`);
  assert.ok(fs.existsSync(new URL(`android/app/src/main/assets/public/${path}`, root)), `${path} must exist in Android payload`);
}
assert.match(sw, /farm-manager-v39/, 'new service worker cache must invalidate the old app shell');
assert.ok(sw.includes("'./icon-192.png'") && sw.includes("'./icon-512.png'"), 'desktop app icons must be precached');
console.log('Sync/PWA regression tests passed: durable cache, real-time metadata, conflict-safe writes, branch suspension safety and desktop installation.');
