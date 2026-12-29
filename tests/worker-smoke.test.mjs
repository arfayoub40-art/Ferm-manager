import fs from 'node:fs';
import assert from 'node:assert/strict';

const b64u = value => Buffer.from(typeof value === 'string' ? value : value).toString('base64url');
const diagnosisSource = fs.readFileSync(new URL('../diagnosis-worker/worker.js', import.meta.url), 'utf8');
const diagnosis = (await import('data:text/javascript;base64,' + Buffer.from(diagnosisSource).toString('base64'))).default;
const centralSource = fs.readFileSync(new URL('../central-admin-worker/worker.js', import.meta.url), 'utf8');
const central = (await import('data:text/javascript;base64,' + Buffer.from(centralSource).toString('base64'))).default;
const env = {
  FIREBASE_PROJECT_ID: 'ferm-manager-dz',
  GEMINI_API_KEY: 'test-key',
  ALLOWED_ORIGINS: 'https://ferm-manager-dz.web.app,https://ferm-manager-dz.firebaseapp.com,https://localhost,http://localhost,capacitor://localhost'
};

let response = await diagnosis.fetch(new Request('https://worker.test/diagnose', {
  method: 'OPTIONS', headers: { Origin: 'http://localhost:8000', 'Access-Control-Request-Method': 'POST' }
}), env);
assert.equal(response.status, 204);
assert.equal(response.headers.get('Access-Control-Allow-Origin'), 'http://localhost:8000');
response = await diagnosis.fetch(new Request('https://worker.test/diagnose', {
  method: 'OPTIONS', headers: { Origin: 'https://untrusted.example' }
}), env);
assert.equal(response.status, 403);
assert.equal(response.headers.get('Access-Control-Allow-Origin'), null);
response = await central.fetch(new Request('https://worker.test/central/status', {
  method: 'OPTIONS', headers: { Origin: 'http://127.0.0.1:8080' }
}), { ...env, ALLOW_LOCALHOST_DEV: 'true' });
assert.equal(response.status, 204);
assert.equal(response.headers.get('Access-Control-Allow-Origin'), 'http://127.0.0.1:8080');

const keys = await crypto.subtle.generateKey({
  name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048,
  publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256'
}, true, ['sign', 'verify']);
const jwk = await crypto.subtle.exportKey('jwk', keys.publicKey);
jwk.kid = 'farm-test-kid'; jwk.alg = 'RS256'; jwk.use = 'sig';
const now = Math.floor(Date.now() / 1000);
const header = b64u(JSON.stringify({ alg: 'RS256', kid: jwk.kid, typ: 'JWT' }));
const claims = b64u(JSON.stringify({
  aud: env.FIREBASE_PROJECT_ID,
  iss: `https://securetoken.google.com/${env.FIREBASE_PROJECT_ID}`,
  sub: 'test-worker-uid', email: 'custom.worker@example.com',
  iat: now, exp: now + 3600, auth_time: now
}));
const unsigned = `${header}.${claims}`;
const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', keys.privateKey, new TextEncoder().encode(unsigned));
const idToken = `${unsigned}.${b64u(signature)}`;
let membership = {
  uid: { stringValue: 'test-worker-uid' },
  ownerUid: { stringValue: 'company-owner-uid' },
  role: { stringValue: 'custom_sales_role' },
  permissions: { arrayValue: { values: [{ stringValue: 'field_visits' }] } },
  active: { booleanValue: true }
};
let geminiCalls = 0;
globalThis.fetch = async input => {
  const url = String(input);
  if (url.includes('securetoken@system.gserviceaccount.com')) {
    return new Response(JSON.stringify({ keys: [jwk] }), { status: 200, headers: { 'Cache-Control': 'max-age=300' } });
  }
  if (url.includes('/documents/team_directory/test-worker-uid')) {
    return new Response(JSON.stringify({ error: 'permission denied' }), { status: 403 });
  }
  if (url.includes('/documents/team_directory/custom.worker%2540example.com')) {
    return new Response(JSON.stringify({ fields: membership }), { status: 200 });
  }
  if (url.includes('/documents/team_directory/')) return new Response('', { status: 404 });
  if (url === 'https://generativelanguage.googleapis.com/v1beta/models') {
    return new Response(JSON.stringify({ models: [{ name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] }] }), { status: 200 });
  }
  if (url.includes('generativelanguage.googleapis.com')) {
    geminiCalls++;
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'نتيجة اختبار' }] } }] }), { status: 200 });
  }
  throw new Error(`Unexpected test fetch: ${url}`);
};
const request = () => new Request('https://worker.test/diagnose', {
  method: 'POST',
  headers: { Origin: 'http://localhost:8000', Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ images: [{ mimeType: 'image/jpeg', data: 'aGVsbG8=' }], context: { crop: 'قمح' } })
});
response = await diagnosis.fetch(new Request('https://worker.test/satellite/analyze', { method: 'POST', headers: { Origin: 'http://localhost:8000', 'Content-Type': 'application/json' }, body: JSON.stringify({}) }), env);
assert.equal(response.status, 503, 'satellite service must fail clearly until Copernicus OAuth secrets are configured');
assert.match((await response.json()).error, /CDSE_CLIENT_ID/);

response = await diagnosis.fetch(new Request('https://worker.test/health'), env);
const health = await response.json();
assert.equal(response.status, 200);
assert.equal(health.geminiKeyValid, true, 'health must validate the Gemini API key, not only secret presence');
assert.equal(health.modelAvailable, true, 'health must verify configured model availability');
response = await diagnosis.fetch(request(), env);
assert.equal(response.status, 200, 'dynamic custom roles with field_visits permission must be allowed');
assert.equal((await response.json()).analysis, 'نتيجة اختبار');
assert.equal(geminiCalls, 1);
membership = { ...membership, active: { booleanValue: false } };
response = await diagnosis.fetch(request(), env);
assert.equal(response.status, 403, 'suspended custom role must be denied');
assert.equal(geminiCalls, 1, 'denied memberships must not call Gemini');
membership = { ...membership, active: { booleanValue: true }, permissions: { arrayValue: { values: [{ stringValue: 'farmer_files' }] } } };
response = await diagnosis.fetch(request(), env);
assert.equal(response.status, 403, 'members without field visit or engineer permissions must be denied');
assert.equal(geminiCalls, 1);
console.log('Worker regression tests passed: CORS, origin rejection, UID-to-email membership fallback, custom roles, suspended roles, and permission denial.');
