import fs from 'node:fs';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import path from 'node:path';

const read = p => fs.readFileSync(new URL(`../${p}`, import.meta.url));
const text = p => read(p).toString('utf8');
const hash = p => crypto.createHash('sha256').update(read(p)).digest('hex');

// Web, www and Android copies must remain identical until a single-source build is introduced.
for (const group of [
  ['index.html', 'www/index.html', 'android/app/src/main/assets/public/index.html'],
  ['sw.js', 'www/sw.js', 'android/app/src/main/assets/public/sw.js'],
  ['auth-rbac.js', 'www/auth-rbac.js', 'android/app/src/main/assets/public/auth-rbac.js'],
  ['app-version.js', 'www/app-version.js', 'android/app/src/main/assets/public/app-version.js']
]) {
  assert.equal(new Set(group.map(hash)).size, 1, `File copies differ: ${group.join(', ')}`);
}

const firebase = JSON.parse(text('firebase.json'));
const capacitor = JSON.parse(text('capacitor.config.json'));
const pkg = JSON.parse(text('package.json'));
assert.equal(firebase.hosting.public, 'www', 'Firebase Hosting source must remain www');
assert.equal(capacitor.webDir, 'www', 'Capacitor webDir must remain www');
assert.equal(capacitor.appId, 'com.fermmanager.dz', 'Android application ID changed');
assert.ok(pkg.dependencies['@capacitor/core'], 'Capacitor core dependency missing');

const appHtml = text('index.html');
assert.match(appHtml, /function nav\(\)[\s\S]*?navEl\.style\.display='';/, 'Navigation groups and sections must remain visible on every section');
assert.match(appHtml, /const GROUPS=\[\['👨‍🌾 الفلاحون والأراضي'/, 'Main navigation groups must remain defined');
assert.ok(appHtml.includes("(active==='dashboard'||active==='worker_home')?'الرئيسية'"), 'Dashboard label must be renamed to الرئيسية');
assert.ok(!appHtml.includes("['🗃️ أخرى',other]"), 'The extra navigation group must be removed');

const rules = text('firestore.rules');
for (const collection of ['land_plots','farmers','farmer_files','products','orders','order_lines','distributions','entries','exits','field_visits','fertilizer_programs','pv_records','admin_forms']) {
  assert.ok(rules.includes(`'${collection}'`), `Firestore collection missing from rules: ${collection}`);
}
for (const pathFragment of ['/team_users/{workerUid}', '/roles/{roleId}', '/audit_logs/{logId}', '/team_directory/{emailId}', '/branches/{branchId}', '/central_admins/{adminUid}']) {
  assert.ok(rules.includes(pathFragment), `Firestore security path missing: ${pathFragment}`);
}

const rbac = text('auth-rbac.js');
assert.match(rbac, /field: \{ label: 'المتابعة الميدانية', permissions: \['dashboard','farmers','land_plots','field_visits','farmer_search','fertilizer_program','fertilizer_archive'\] \}/, 'field role preset must use the streamlined monitoring group');
assert.match(rbac, /warehouse: \{ label: 'مسؤول المخزن', permissions: \['products','order_lines','entries','exits','distributions'\] \}/, 'warehouse role preset must remove the orders page');

const workflow = text('.github/workflows/build.yml');
assert.ok(workflow.includes('google-github-actions/auth@v2'), 'Firebase Hosting deployment must use keyless Workload Identity Federation');
assert.ok(workflow.includes('GCP_WORKLOAD_IDENTITY_PROVIDER'), 'Firebase Hosting deployment must require the configured WIF provider');
assert.ok(workflow.includes("inputs.deploy_firebase == true"), 'Live Hosting deployment must require explicit workflow approval');
assert.ok(!workflow.includes('FIREBASE_SERVICE_ACCOUNT_FERM_MANAGER_DZ'), 'Workflow must not require a service-account JSON secret');
assert.ok(workflow.indexOf('needs: validate') < workflow.indexOf('Deploy Hosting only'), 'Hosting deployment must depend on successful validation');
assert.ok(workflow.includes('npm test'), 'Workflow must run project regression tests');

const central = text('central-admin-worker/worker.js');
const diagnosis = text('diagnosis-worker/worker.js');
for (const route of ['/health','/central/status','/branches/list','/branches/create','/branches/status','/usage/firestore']) {
  assert.ok(central.includes(route), `Central Worker route missing: ${route}`);
}
for (const route of ['/health','/diagnose']) assert.ok(diagnosis.includes(route), `Diagnosis Worker route missing: ${route}`);

console.log('Architecture baseline tests passed: duplicate assets, Hosting/Capacitor paths, app ID, Firestore collections/security paths, and Worker routes.');
