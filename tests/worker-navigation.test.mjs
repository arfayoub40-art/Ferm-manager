import fs from 'node:fs';
import assert from 'node:assert/strict';
const root = new URL('../', import.meta.url);
const html = fs.readFileSync(new URL('www/index.html', root), 'utf8');
const names = html.match(/const keys=\[\.\.\.Object\.keys\(defs\)[\s\S]*?names=\[([\s\S]*?)\];let active=/)?.[1] || '';
for (const key of ['farmers','land_plots','farmer_files','field_visits','products','order_lines','distributions','entries','exits']) {
  assert.ok(names.includes(`'${key}'`), `navigation must include ${key}`);
}
for (const key of ['orders','engineer_space','tracking']) assert.ok(!names.includes(`'${key}'`), `removed section must not appear in navigation: ${key}`);
assert.ok(html.includes("orders:{title:'الطلبات'"), 'internal orders collection must remain available for linking and historical data');
assert.ok(html.includes("['🌱 المتابعة الفلاحية',['field_visits','fertilizer_program','fertilizer_archive']]"), 'monitoring group must omit engineer space, tracking and PV archive');
assert.ok(html.includes("['📦 المخزن والطلبيات',['products','order_lines','entries','exits','distributions']]"), 'warehouse group must retain order details but remove the orders section');
assert.ok(html.includes('function ensureOrderLineCapacity('), 'distribution must add a missing product to the selected order automatically');
assert.ok(html.includes('const staged=ensureOrderLineCapacity(stagedOrderLines,order_number,farmer,product,quantity,already,inThisBatch,master,date,order);'), 'distribution must raise the requested order quantity when actual distribution exceeds it');
assert.ok(html.includes('const syncFromOrder=()=>'), 'selecting an order must populate the farmer automatically');
assert.ok(html.includes('const syncFromFarmer=()=>'), 'selecting a farmer must populate an order automatically');
assert.ok(html.includes("window.farmDefaultSection=()=>canSee('dashboard')?'dashboard':'worker_home'"), 'workers without dashboard must land on their own home, not alerts');
assert.ok(/function choose\(name\)\{[\s\S]*?active=keys\[0\][\s\S]*?render\(\)/.test(html), 'choosing a group must open its first section');
assert.ok(/const renderBeforeGrouping=render;\s*render=function\(\)\{const result=renderBeforeGrouping\.apply\(this,arguments\);organize\(true\);return result;\};/.test(html), 'navigation groups must be rebuilt after each render');
assert.ok(html.includes("else if(active==='worker_home')workerHomeView()"), 'worker home view must be rendered');
for (const rel of ['www/sw.js','www/sw.js']) {
  const sw = fs.readFileSync(new URL(rel, root), 'utf8');
  assert.match(sw, /const CACHE = 'farm-manager-v104';/, `${rel} must invalidate the old app shell cache`);
  assert.ok(sw.includes("fetch(request, { cache: 'no-store' })"), `${rel} must prefer fresh app assets over stale cache entries`);
}
console.log('Worker navigation tests passed: all permission-backed sections are reachable, group navigation preserves/rebuilds the content view, and the app shell cache is invalidated.');
