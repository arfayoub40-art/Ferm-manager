import fs from 'node:fs';
import assert from 'node:assert/strict';
const html = fs.readFileSync(new URL('../www/index.html', import.meta.url), 'utf8');
// get() returns the cached array itself: mutating it before put() hides the new record from the diff.
assert.ok(!/(\w+)=get\(k\);\1\.(unshift|push|splice)\(/.test(html), 'put() must receive a new array');
assert.ok(html.includes('await put(k,[obj,...get(k)])'));
console.log('save-reaches-server: ok');
