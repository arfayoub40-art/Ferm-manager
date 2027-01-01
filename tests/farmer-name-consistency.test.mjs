import fs from 'node:fs';
import assert from 'node:assert/strict';
const html = fs.readFileSync(new URL('../www/index.html', import.meta.url), 'utf8');
const start = html.indexOf('function farmerLooseText'), end = html.indexOf('function findFarmerByName');
assert.ok(start > 0 && end > start, 'unified farmerKey implementation must exist');
const farmers = [{ id: '1', name: 'بلعراقب عبد الناصر' }, { id: '2', name: 'محمد علي' }, { id: '3', name: 'علي محمد' }];
const api = new Function('get', `${html.slice(start, end)}; return {farmerKey};`)(k => (k === 'farmers' ? farmers : []));
const same = (a, b) => api.farmerKey(a) === api.farmerKey(b);
assert.ok(same('بلعراقب عبد الناصر', 'بلعراقب عبدالناصر'), 'compound names with/without space must match');
assert.ok(same('بلعراقب عبد الناصر', 'عبد الناصر بلعراقب'), 'surname/given order must match a unique registered farmer');
assert.ok(same('بلعراقب عبد الناصر', 'بلعراقب  عبد\u200fالناصر '), 'invisible characters and extra spaces must be ignored');
assert.ok(!same('محمد علي', 'علي محمد'), 'ambiguous reversed names must not be merged');
assert.ok(html.includes('id="reconcileOrders"') && html.includes('async function reconcileFarmerNames'), 'reconcile tool must be available in orders and distributions');
for (const rel of ['../www/index.html', '../android/app/src/main/assets/public/index.html']) assert.equal(fs.readFileSync(new URL(rel, import.meta.url), 'utf8'), html);
console.log('Farmer name consistency tests passed.');

{
 const fs=await import('node:fs'),assert=(await import('node:assert')).default;
 const h=fs.readFileSync(new URL('../www/index.html',import.meta.url),'utf8');
 assert(h.includes('id="farm-health-tool"')&&h.includes('id="dataHealth"'),'health tool missing');
 assert(h.includes('stock=availableStock(p);'),'product card must use availableStock');
 assert(h.includes('__fkCache'),'farmerKey cache missing');
 console.log('Health tool / unified stock tests passed');
}
