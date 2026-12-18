import fs from 'node:fs';
import assert from 'node:assert/strict';
const root = new URL('../', import.meta.url);
const html = fs.readFileSync(new URL('index.html', root), 'utf8');
const names = html.match(/const keys=\[\.\.\.Object\.keys\(defs\)[\s\S]*?names=\[([\s\S]*?)\];let active=/)?.[1] || '';
for (const key of ['farmers','land_plots','farmer_files','field_visits','products','orders','order_lines','distributions','entries','exits']) {
  assert.ok(names.includes(`'${key}'`), `navigation must include ${key}`);
}
assert.ok(html.includes("window.farmDefaultSection=()=>canSee('dashboard')?'dashboard':'worker_home'"), 'workers without dashboard must land on their own home, not alerts');
assert.ok(/function choose\(name\)\{[\s\S]*?active=keys\[0\][\s\S]*?render\(\)/.test(html), 'choosing a group must open its first section');
assert.ok(/const renderBeforeGrouping=render;\s*render=function\(\)\{const result=renderBeforeGrouping\.apply\(this,arguments\);organize\(true\);return result;\};/.test(html), 'navigation groups must be rebuilt after each render');
assert.ok(html.includes("else if(active==='worker_home')workerHomeView()"), 'worker home view must be rendered');
for (const rel of ['sw.js','www/sw.js']) {
  assert.match(fs.readFileSync(new URL(rel, root), 'utf8'), /const CACHE='farm-manager-v28';/, `${rel} must invalidate the old app shell cache`);
}
console.log('Worker navigation tests passed: all permission-backed sections are reachable, group navigation preserves/rebuilds the content view, and the app shell cache is invalidated.');
