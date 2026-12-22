import assert from 'node:assert/strict';
import fs from 'node:fs';
const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const html = read('www/index.html');
const wf = read('.github/workflows/build.yml');

// Durable saving: every online write is journaled first and removed only after the server confirms it.
assert.ok(html.includes('const mark=options.skipQueue?0:savePendingSync(k,next,previous)'), 'online writes must be journaled before sending');
assert.ok(html.includes('ackPending(k,mark)'), 'journal entries must be cleared only after confirmation');
assert.ok(html.includes('function sameRecord('), 'flush must treat an already-applied write as done');
assert.ok(html.includes('window.__farmRetry=setInterval(retry,15000)'), 'pending writes must be retried automatically');

// Farmer codes: oldest registration = 1, next code = max + 1, newest shown first, linkage audited.
assert.ok(html.includes("obj.code=farmerCodeNext();if(!obj.createdAt)obj.createdAt=new Date().toISOString()"), 'new farmers get a code and a registration time');
assert.ok(html.includes('id="fmRenumberJs"') && html.includes('window.fmRenumber='), 'renumber tool present');
assert.ok(html.includes("farmerCodeNext(){const nums=get('farmers')"), 'next code derives from the largest existing code');

// Desktop (Windows) app and release workflow.
for (const f of ['desktop/main.js', 'desktop/preload.js', 'desktop/server.js', 'desktop/package.json', 'desktop/build/icon.ico']) assert.ok(fs.existsSync(new URL('../' + f, import.meta.url)), f + ' missing');
assert.ok(wf.includes('windows-latest') && wf.includes('electron-builder --win nsis'), 'Windows installer job missing');
assert.ok(wf.includes('Farm-Manager-DZ-Setup-1.0.${{ github.run_number }}.exe') && wf.includes('Farm-Manager-DZ-1.0.${{ github.run_number }}.apk'), 'release must carry both files');
assert.ok(wf.includes('needs: [android, windows]'), 'one release publishes both installers');
assert.ok(html.includes('checkFarmDesktopUpdate') && html.includes("location.protocol==='file:'"), 'desktop/local update checks must not loop');
console.log('Data safety, farmer renumbering and Windows desktop tests passed.');
