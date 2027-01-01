import fs from 'node:fs';
import assert from 'node:assert/strict';
const map = fs.readFileSync(new URL('../www/farm-map.js', import.meta.url), 'utf8');
const androidMap = fs.readFileSync(new URL('../android/app/src/main/assets/public/farm-map.js', import.meta.url), 'utf8');
const worker = fs.readFileSync(new URL('../diagnosis-worker/worker.js', import.meta.url), 'utf8');
assert.equal(map, androidMap, 'Android and web satellite map scripts must stay identical');
assert.match(map, /Math\.sqrt\(areaHa\(p\)\*10000\/Math\.PI\)/, 'circle radius must be calculated from hectares');
assert.match(map, /length:72/, 'derived circular boundaries should be smooth');
assert.match(map, /data-save-circle/, 'popup must allow saving automatically generated pivot boundaries');
assert.match(map, /data-satellite/, 'map popup must provide satellite analysis action');
assert.match(map, /satellite_history/, 'satellite results must be stored with the plot');
assert.match(worker, /\/satellite\/analyze/, 'worker must expose protected satellite analysis endpoint');
assert.match(worker, /CDSE_CLIENT_ID/);
assert.match(worker, /CDSE_CLIENT_SECRET/);
assert.match(worker, /sentinel-2-l2a/);
assert.match(worker, /indices:\s*\{\s*ndvi:/);
assert.match(worker, /thermalSatelliteData:\s*false/, 'do not claim Sentinel-2 measures thermal surface temperature');
console.log('Satellite map tests passed: area-derived pivot circles, protected Sentinel-2 API, saved results and honest thermal-data disclosure.');

// حماية من حذف دوال الخريطة بالخطأ
{
  const source = (await import('node:fs')).readFileSync(new URL('../www/farm-map.js', import.meta.url), 'utf8');
  for (const fn of ['recordVisit', 'comparePlot', 'showWeather', 'showTrend', 'toggleTour', 'showDate', 'findPlot', 'showCases', 'bindCases', 'refresh', 'paintIndices', 'autoRefresh']) {
    if (!source.includes(`function ${fn}(`)) throw new Error(`farm-map.js: missing ${fn}`);
  }
}
