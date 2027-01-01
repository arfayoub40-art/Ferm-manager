import fs from 'node:fs';
import assert from 'node:assert/strict';

const source = fs.readFileSync(new URL('../www/index.html', import.meta.url), 'utf8');

// Regression: distribution create/edit/delete used a missing persistence function.
const persistStart = source.indexOf('async function persistDistributionChanges(');
const persistEnd = source.indexOf('\nfunction orderForNumber(', persistStart);
assert.ok(persistStart >= 0 && persistEnd > persistStart, 'persistDistributionChanges must exist before order helpers');
const persistSource = source.slice(persistStart, persistEnd);
let stored = [{ id: 'old-1', quantity: 4, product: 'MAP' }];
let putResult = true;
const persist = new Function('get', 'put', 'console', `${persistSource}; return persistDistributionChanges;`)(
  key => key === 'distributions' ? stored : [],
  async (key, rows) => { assert.equal(key, 'distributions'); stored = rows; return putResult; },
  { error() {} }
);
assert.deepEqual(await persist([{ id: 'new-1', quantity: 2, product: 'MAP' }], []), { ok: true, synced: true });
assert.deepEqual(stored.map(x => x.id).sort(), ['new-1', 'old-1']);
assert.deepEqual(await persist([{ id: 'old-1', quantity: 7, product: 'MAP' }], []), { ok: true, synced: true });
assert.equal(stored.find(x => x.id === 'old-1').quantity, 7);
assert.deepEqual(await persist([], ['new-1']), { ok: true, synced: true });
assert.deepEqual(stored.map(x => x.id), ['old-1']);
assert.equal(await persist([{ id: 'bad', quantity: 0 }], []), false, 'zero quantity must not be persisted');
putResult = false;
assert.deepEqual(await persist([{ id: 'cloud-fail', quantity: 1 }], []), { ok: true, synced: false }, 'locally queued write must be accepted without inviting a duplicate retry');

// Regression: a distribution without an explicit order number is allocated FIFO
// to matching outstanding order lines for the same farmer/product/unit.
const helperStart = source.indexOf('function unlinkedDistributionAllocatedForOrder(');
const helperEnd = source.indexOf('\nfunction distributedForOrder(', helperStart);
assert.ok(helperStart >= 0 && helperEnd > helperStart, 'FIFO allocation helper must exist');
const allocationSource = source.slice(helperStart, helperEnd);
const lines = [
  { order_number: 'A-1', farmer: 'Ahmed', product: 'MAP', product_code: 'P1', unit: 'Qx', quantity: 50, date: '2026-01-01' },
  { order_number: 'A-2', farmer: 'Ahmed', product: 'MAP', product_code: 'P1', unit: 'Qx', quantity: 50, date: '2026-02-01' }
];
let distributions = [{ id: 'd1', order_number: '', farmer: 'Ahmed', product: 'MAP', product_code: 'P1', unit: 'Qx', quantity: 30 }];
const ctx = {
  get: key => key === 'order_lines' ? lines : key === 'distributions' ? distributions : [],
  farmerKey: x => String(x || '').trim().toLowerCase(),
  sameProductAndUnit: (a, b) => String(a.product_code || a.product).toLowerCase() === String(b.product_code || b.product).toLowerCase() && String(a.unit || '').toLowerCase() === String(b.unit || '').toLowerCase(),
  orderForNumber: number => ({ date: lines.find(x => x.order_number === number)?.date || '' })
};
const allocate = new Function('get', 'farmerKey', 'sameProductAndUnit', 'orderForNumber', `${allocationSource}; return unlinkedDistributionAllocatedForOrder;`)(ctx.get, ctx.farmerKey, ctx.sameProductAndUnit, ctx.orderForNumber);
assert.equal(allocate('A-1', lines[0], 'Ahmed'), 30, 'oldest matching order gets the first distribution');
assert.equal(allocate('A-2', lines[1], 'Ahmed'), 0, 'later order remains untouched until oldest is filled');
distributions.push({ id: 'd2', order_number: '', farmer: 'Ahmed', product: 'MAP', product_code: 'P1', unit: 'Qx', quantity: 30 });
assert.equal(allocate('A-1', lines[0], 'Ahmed'), 50, 'oldest order is capped at requested quantity');
assert.equal(allocate('A-2', lines[1], 'Ahmed'), 10, 'excess rolls into the next matching order');


// New distribution rows are explicitly linked to matching outstanding order(s), FIFO.
const allocateStart = source.indexOf('function allocateDistributionAcrossOrders(');
const allocateEnd = source.indexOf('\nfunction refreshOrderStatus(', allocateStart);
assert.ok(allocateStart >= 0 && allocateEnd > allocateStart, 'new distribution-to-order linker must exist');
const allocateSource = source.slice(allocateStart, allocateEnd);
const existingDistributions = [{ id: 'old', order_number: 'A-1', farmer: 'Ahmed', product: 'MAP', product_code: 'P1', unit: 'Qx', quantity: 20 }];
const allocationContext = {
  get: key => key === 'order_lines' ? lines : key === 'distributions' ? existingDistributions : [],
  farmerKey: x => String(x || '').trim().toLowerCase(),
  sameProductAndUnit: (a, b) => String(a.product_code || a.product).toLowerCase() === String(b.product_code || b.product).toLowerCase() && String(a.unit || '').toLowerCase() === String(b.unit || '').toLowerCase(),
  productRecordKey: x => 'code:' + String(x.product_code || x.product).toLowerCase(),
  normalizedUnit: x => String(x.unit || '').toLowerCase(),
  requestedForOrder: (number, product, farmer) => lines.filter(x => x.order_number === number && x.farmer.toLowerCase() === farmer.toLowerCase() && x.product_code === product.product_code && x.unit === product.unit).reduce((n, x) => n + x.quantity, 0),
  distributedForOrder: (number, product, excludeId, farmer) => existingDistributions.filter(x => x.id !== excludeId && x.order_number === number && x.farmer.toLowerCase() === farmer.toLowerCase() && x.product_code === product.product_code && x.unit === product.unit).reduce((n, x) => n + x.quantity, 0),
  orderForNumber: number => ({ date: lines.find(x => x.order_number === number)?.date || '' })
};
const linkNewDistribution = new Function(...Object.keys(allocationContext), `${allocateSource}; return allocateDistributionAcrossOrders;`)(...Object.values(allocationContext));
const reservations = new Map();
assert.deepEqual(JSON.parse(JSON.stringify(linkNewDistribution('Ahmed', lines[0], 40, reservations))), [
  { order_number: 'A-1', quantity: 30 },
  { order_number: 'A-2', quantity: 10 }
], 'new distribution links remaining quantity to oldest order first, then next order');
assert.deepEqual(JSON.parse(JSON.stringify(linkNewDistribution('Ahmed', lines[0], 5, reservations))), [
  { order_number: 'A-2', quantity: 5 }
], 'batch reservations prevent duplicate allocation to an already filled order');



// When a distribution targets a selected order, automatically add a missing product
// or increase the requested quantity enough to cover the distribution.
const capacityStart = source.indexOf('function ensureOrderLineCapacity(');
const capacityEnd = source.indexOf('\nfunction refreshOrderStatus(', capacityStart);
assert.ok(capacityStart >= 0 && capacityEnd > capacityStart, 'order capacity helper must exist');
const capacitySource = source.slice(capacityStart, capacityEnd);
const capacityCtx = {
  farmerKey: x => String(x || '').trim().toLowerCase(),
  sameProductAndUnit: (a,b) => String(a.product_code || a.product).toLowerCase() === String(b.product_code || b.product).toLowerCase() && String(a.unit || '').toLowerCase() === String(b.unit || '').toLowerCase(),
  id: (()=>{let n=0;return ()=>`new-${++n}`})(),
  findFarmerByName: name => ({id:'farmer-1',name})
};
const ensureCapacity = new Function(...Object.keys(capacityCtx), `${capacitySource}; return ensureOrderLineCapacity;`)(...Object.values(capacityCtx));
const master = {name:'Urea',code:'P2',type:'Fertilizer',unit:'Qx',unit_price:120};
const missingProduct = ensureCapacity([], 'A-3', 'Ahmed', {product:'Urea',product_code:'P2',unit:'Qx'}, 12, 0, 0, master, '2026-12-19', {date:'2026-12-01'});
assert.equal(missingProduct.changed, true);
assert.equal(missingProduct.added, true);
assert.equal(missingProduct.lines[0].quantity, 12);
assert.equal(missingProduct.lines[0].order_number, 'A-3');
const existingLine = {id:'line-1',order_number:'A-3',farmer:'Ahmed',product:'Urea',product_code:'P2',unit:'Qx',quantity:10,unit_price:100,line_total:1000};
const excess = ensureCapacity([existingLine], 'A-3', 'Ahmed', {product:'Urea',product_code:'P2',unit:'Qx'}, 8, 4, 0, master, '2026-12-19', {date:'2026-12-01'});
assert.equal(excess.changed, true);
assert.equal(excess.added, false);
assert.equal(excess.lines[0].quantity, 12, 'requested quantity grows to already-distributed plus new distribution');
assert.equal(excess.lines[0].line_total, 1200, 'line total is recalculated using the existing order price');

console.log('Distribution flow tests passed: persistence, FIFO linking to existing orders, batch reservations, and direct remainder handling.');
