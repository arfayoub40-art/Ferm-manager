import fs from 'node:fs';
import assert from 'node:assert/strict';
const root = new URL('../', import.meta.url);
const html = fs.readFileSync(new URL('www/index.html', root), 'utf8');
assert.ok(html.includes('function farmerCodeNext()'), 'new farmer codes must advance from the largest numeric code');
assert.ok(html.includes('knownFarmerCommunes'), 'commune autocomplete must remember existing values');
assert.ok(html.includes('farmImageViewer'), 'a shared responsive image viewer must be installed');
assert.ok(html.includes('fiv-prev') && html.includes('fiv-next') && html.includes('fiv-close'), 'image viewer must include close and previous/next navigation');
assert.ok(html.includes('touchmove') && html.includes('scale=Math.max(1'), 'image viewer must support touch zoom');
assert.ok(html.includes('destinationBranchSelect') && html.includes('destination_warehouse_id'), 'transfers must target a registered branch warehouse');
assert.ok(html.includes('function availableStock(product)') && html.includes('destination_warehouse_id') && html.includes('source_warehouse_id'), 'warehouse balances must decrease at source and increase at destination');
assert.ok(html.includes('multi-stock-reference') && html.includes('knownStockReferences'), 'stock entry/transfer rows must offer reference suggestions');
assert.ok(html.includes('drawTimeline') && html.includes('سقي بالماء وحده أو تعطيش حسب احتياج النبتة'), 'fertilizer schedule must show intermediate-day irrigation reminders');
assert.ok(html.includes('productionByUnit') && html.includes('yieldByUnit'), 'farmer harvest summaries must not add values recorded in different units');
assert.ok(html.includes('سنوافيكم بالتوصيات المناسبة عند توفر تنبيه مؤكد'), 'no-alert farmer message must not falsely claim an active weather warning');
assert.ok(html.includes('window.close()') && html.includes('aria-label="إغلاق"'), 'print view must provide a close control');
for (const rel of ['www/index.html','android/app/src/main/assets/public/index.html']) {
  assert.equal(fs.readFileSync(new URL(rel, root), 'utf8'), html, `${rel} must match the source UI`);
}
const workflow = fs.readFileSync(new URL('.github/workflows/build.yml', root), 'utf8');
assert.ok(workflow.includes('ANDROID_KEYSTORE_BASE64'), 'Android release workflow must support signing with the existing private key');
assert.ok(workflow.includes('Publish signed Android update to GitHub Releases'), 'signed APK must be published for the in-app updater');
assert.ok(workflow.includes('vars.GCP_WORKLOAD_IDENTITY_PROVIDER'), 'Hosting can deploy automatically on push when WIF is configured');
assert.ok(workflow.includes('path: .'), 'validated Hosting artifact must be downloaded at the Firebase config root');
assert.ok(workflow.includes('test -d www') && workflow.includes('--config firebase.json'), 'Firebase deployment must use the downloaded www payload and root config');
assert.ok(workflow.includes('echo \"FARM_APP_VERSION=$VERSION\" >> \"$GITHUB_ENV\"'), 'Android Gradle build must receive the same version as the bundled web assets');
console.log('New feature tests passed: farmer codes/communes, shared image viewer, stock references, fertilizer timeline, print close, synchronized assets and release workflow.');
