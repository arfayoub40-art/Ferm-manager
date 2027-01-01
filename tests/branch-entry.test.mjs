import fs from 'node:fs';
import assert from 'node:assert/strict';
const root = new URL('../', import.meta.url);
const html = fs.readFileSync(new URL('www/index.html', root), 'utf8');
const rules = fs.readFileSync(new URL('firestore.rules', root), 'utf8');
assert.ok(html.includes('data-enter-branch='), 'branch name must be a clickable entry point');
assert.ok(html.includes('function enterBranchView(') && html.includes('function exitBranchView('), 'enter/exit branch helpers missing');
assert.ok(html.includes("centralAdminApi('/central/status')") && html.includes('allowedBranchView'), 'central admin must be verified before opening a branch');
assert.ok(html.includes('id="branchViewExit"') || html.includes("id=\"branchViewExit\""), 'return-to-central button missing');
assert.ok(!/const needs=\{[^}]*protectedCollection[\s\S]{0,40}\n  const denied[\s\S]{0,400}\n \}\n\n  const ops=new Map/.test(html), 'savePendingSync must not reference put() locals');
assert.ok(rules.includes('function isCentralAdmin()') && rules.includes('request.auth.uid == ownerId || isCentralAdmin()'), 'rules must allow active central admins');
assert.ok(rules.includes("match /central_admins/{adminUid} {\n      allow read, write: if false;"), 'central_admins must stay server-only');
for (const rel of ['www/index.html', 'android/app/src/main/assets/public/index.html']) {
  assert.equal(fs.readFileSync(new URL(rel, root), 'utf8'), html, `${rel} must match index.html`);
}
console.log('Branch entry tests passed.');
