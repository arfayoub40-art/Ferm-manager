/* Farm Manager DZ — Spark-compatible central administration gateway.
 * All privileged Firestore access is server-side. Never expose the service-account key.
 */
const FIREBASE_CERTS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
let firebaseKeysCache = null, firebaseKeysExpiry = 0;
let googleAccessToken = null, googleAccessExpiry = 0, googleAccessEmail = '';
const encoder = new TextEncoder();

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers } });
}
function origins(env) { return String(env.ALLOWED_ORIGINS || '').split(',').map(x => x.trim()).filter(Boolean); }
// أصول التطوير المحلية: localhost / 127.0.0.1 على أي منفذ (http أو https). لا يُسمح بالأصل "null" إطلاقاً.
const LOCAL_DEV_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/;
function isAllowedOrigin(origin, env) {
  if (!origin || origin === 'null') return false;
  if (origins(env).includes(origin)) return true;
  return String(env.ALLOW_LOCALHOST_DEV || 'true').toLowerCase() !== 'false' && LOCAL_DEV_ORIGIN.test(origin);
}
// ترويسات CORS تُضاف إلى كل استجابة (نجاح، خطأ، preflight). Allow-Origin لا يُضاف إلا لأصل موثوق، ولا يُستعمل "*" أبداً.
function cors(request, env) {
  const origin = request.headers.get('Origin') || '';
  const headers = {
    'Vary': 'Origin',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400'
  };
  if (isAllowedOrigin(origin, env)) headers['Access-Control-Allow-Origin'] = origin;
  return headers;
}
// خطأ إعداد/تحقق آمن: الرسالة ثابتة ولا تتضمن أبداً أي جزء من المفتاح أو الرمز.
function safeError(message, status, code) { const e = new Error(message); e.status = status; e.code = code; return e; }
// Base64 العادي (A-Z a-z 0-9 + /) مع حشو "=" اختياري. يُستعمل لمفتاح PEM (Google Service Account) فقط.
function base64Bytes(value) {
  let s = String(value || '').replace(/=+$/, '');
  if (!s || !/^[A-Za-z0-9+/]+$/.test(s) || s.length % 4 === 1) throw new Error('INVALID_BASE64');
  s += '='.repeat((4 - s.length % 4) % 4);
  const raw = atob(s);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}
// Base64URL (A-Z a-z 0-9 - _ بلا حشو). يُستعمل لأجزاء Firebase JWT فقط، ولا يقبل + أو /.
function b64urlBytes(value) {
  const s = String(value || '').replace(/=+$/, '');
  if (!s || !/^[A-Za-z0-9_-]+$/.test(s) || s.length % 4 === 1) throw new Error('INVALID_BASE64URL');
  return base64Bytes(s.replace(/-/g, '+').replace(/_/g, '/'));
}
function b64url(value) {
  const bytes = typeof value === 'string' ? encoder.encode(value) : new Uint8Array(value);
  let raw = ''; for (const b of bytes) raw += String.fromCharCode(b);
  return btoa(raw).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}
function decodePart(value) {
  try { const v = JSON.parse(new TextDecoder().decode(b64urlBytes(value))); if (v && typeof v === 'object' && !Array.isArray(v)) return v; }
  catch (_) {}
  throw safeError('رمز Firebase غير صالح.', 401, 'INVALID_ID_TOKEN');
}
async function firebaseKeys(forceRefresh = false) {
  if (!forceRefresh && firebaseKeysCache && Date.now() < firebaseKeysExpiry) return firebaseKeysCache;
  const r = await fetch(FIREBASE_CERTS_URL);
  if (!r.ok) throw new Error('تعذر تحميل مفاتيح التحقق من Firebase.');
  const body = await r.json();
  firebaseKeysCache = body.keys || [];
  const maxAge = Number((r.headers.get('Cache-Control') || '').match(/max-age=(\d+)/)?.[1] || 300);
  firebaseKeysExpiry = Date.now() + Math.max(60, maxAge) * 1000;
  return firebaseKeysCache;
}
async function verifyFirebaseToken(request, env) {
  const match = (request.headers.get('Authorization') || '').match(/^Bearer\s+(.+)$/i);
  if (!match) throw safeError('انتهت جلسة الدخول. سجّل الدخول مجدداً.', 401, 'MISSING_ID_TOKEN');
  const token = match[1].trim(), parts = token.split('.');
  if (parts.length !== 3 || parts.some(p => !p)) throw safeError('رمز Firebase غير صالح.', 401, 'INVALID_ID_TOKEN');
  const header = decodePart(parts[0]), claims = decodePart(parts[1]);
  const now = Math.floor(Date.now() / 1000), project = env.FIREBASE_PROJECT_ID;
  if (!project) throw safeError('معرّف مشروع Firebase غير مضبوط في Worker.', 500, 'MISSING_PROJECT_ID');
  if (header.alg !== 'RS256' || !header.kid || typeof claims.sub !== 'string' || claims.aud !== project || claims.iss !== `https://securetoken.google.com/${project}` || !claims.sub || claims.sub.length > 128 || !claims.exp || claims.exp <= now || !claims.iat || claims.iat > now + 60 || !claims.auth_time || claims.auth_time > now + 60) throw safeError('جلسة Firebase غير صالحة أو منتهية.', 401, 'INVALID_ID_TOKEN');
  let jwk = (await firebaseKeys()).find(k => k.kid === header.kid);
  if (!jwk) jwk = (await firebaseKeys(true)).find(k => k.kid === header.kid);
  if (!jwk) throw safeError('تعذر التحقق من هوية الحساب.', 401, 'UNKNOWN_SIGNING_KEY');
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  let valid = false;
  try { valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlBytes(parts[2]), encoder.encode(`${parts[0]}.${parts[1]}`)); } catch (_) { valid = false; }
  if (!valid) throw safeError('توقيع جلسة Firebase غير صحيح.', 401, 'INVALID_ID_TOKEN_SIGNATURE');
  return { uid: claims.sub, email: claims.email || '' };
}
// يحوّل سر GCP_SERVICE_ACCOUNT_PRIVATE_KEY إلى بايتات PKCS#8 (DER). يقبل:
//  - أسطراً فعلية، أو "\n" نصية (حتى المضاعفة "\\n")، أو CRLF، أو مفتاحاً في سطر واحد؛
//  - علامات اقتباس محيطة، أو لصق ملف JSON الخاص بحساب الخدمة كاملاً (يُستخرج منه private_key).
// الأخطاء ثابتة الرسالة ولا تتضمن أي جزء من المفتاح.
function pemBytes(pem, meta) {
  const bad = (msg, code) => safeError(msg, 500, code);
  let s = String(pem == null ? '' : pem).replace(/^\uFEFF/, '').trim();
  if (!s) throw bad('سر GCP_SERVICE_ACCOUNT_PRIVATE_KEY فارغ.', 'EMPTY_PRIVATE_KEY');
  if (s[0] === '{') {
    let parsed = null;
    try { parsed = JSON.parse(s); } catch (_) {}
    if (!parsed || typeof parsed.private_key !== 'string') throw bad('سر GCP_SERVICE_ACCOUNT_PRIVATE_KEY يبدو JSON لكنه لا يحتوي الحقل private_key.', 'INVALID_PRIVATE_KEY_FORMAT');
    s = parsed.private_key.trim();
    if (meta && typeof parsed.client_email === 'string') meta.clientEmail = parsed.client_email;
  } else if (s.length > 1 && (s[0] === '"' || s[0] === "'") && s[s.length - 1] === s[0]) {
    let inner = s.slice(1, -1);
    if (s[0] === '"') { try { const p = JSON.parse(s); if (typeof p === 'string') inner = p; } catch (_) {} }
    s = inner.trim();
  }
  // أي شرطة مائلة عكسية لا يمكن أن تكون جزءاً من Base64؛ فهي بقايا "\n" أو "\r" نصية (بأي عدد من الشرطات).
  s = s.replace(/\\+[rn]/g, '\n');
  const m = s.match(/-----BEGIN ([A-Z ]+)-----([\s\S]*?)-----END \1-----/);
  let body = s;
  if (m) {
    if (m[1] === 'RSA PRIVATE KEY') throw bad('المفتاح بصيغة PKCS#1 (RSA PRIVATE KEY). المطلوب مفتاح حساب الخدمة بصيغة PKCS#8 (BEGIN PRIVATE KEY) كما في ملف JSON من Google.', 'UNSUPPORTED_PRIVATE_KEY_FORMAT');
    if (m[1] !== 'PRIVATE KEY') throw bad('صيغة المفتاح الخاص غير مدعومة. المطلوب BEGIN PRIVATE KEY (PKCS#8).', 'UNSUPPORTED_PRIVATE_KEY_FORMAT');
    body = m[2];
  } else if (/-----/.test(s)) {
    throw bad('ترويسة المفتاح الخاص غير مكتملة. الصق المفتاح كاملاً من BEGIN PRIVATE KEY إلى END PRIVATE KEY.', 'INVALID_PRIVATE_KEY_FORMAT');
  }
  body = body.replace(/\s+/g, '');
  try { return base64Bytes(body); }
  catch (_) { throw bad('تعذر قراءة المفتاح الخاص: يحتوي محارف غير صالحة لـ Base64 أو مقطوع. أعد لصق قيمة private_key كاملة في سر GCP_SERVICE_ACCOUNT_PRIVATE_KEY.', 'INVALID_PRIVATE_KEY_BASE64'); }
}
// إرشاد عملي حسب سبب الرفض (نصوص ثابتة فقط).
function oauthHint(error, description) {
  const d = String(description || '').toLowerCase();
  if (error === 'invalid_grant' && /signature/.test(d)) return 'التوقيع لا يطابق البريد: المفتاح الخاص ليس لحساب الخدمة المذكور في GCP_SERVICE_ACCOUNT_EMAIL، أو تم حذف/تعطيل هذا المفتاح. أنشئ مفتاحاً جديداً للحساب نفسه وحدّث السرّين معاً.';
  if (error === 'invalid_grant' && /not found|account/.test(d)) return 'حساب الخدمة غير موجود أو محذوف أو معطّل في مشروع Google Cloud.';
  if (error === 'invalid_grant') return 'تحقق من أن البريد والمفتاح من ملف JSON نفسه ومن أن المفتاح غير محذوف.';
  if (error === 'invalid_scope') return 'نطاق الصلاحية مرفوض لهذا الحساب.';
  if (error === 'unauthorized_client' || error === 'access_denied') return 'الحساب غير مخوّل؛ راجع حالة حساب الخدمة وصلاحياته في IAM.';
  if (error === 'invalid_client') return 'بريد حساب الخدمة غير صحيح.';
  return 'راجع حالة حساب الخدمة والمفتاح في Google Cloud.';
}
// ينظّف بريد حساب الخدمة من علامات الاقتباس والمسافات و"\n" النصية التي تُلصق أحياناً مع السر.
function cleanServiceEmail(value) {
  let e = String(value == null ? '' : value).trim();
  for (let i = 0; i < 2 && e.length > 1 && (e[0] === '"' || e[0] === "'") && e[e.length - 1] === e[0]; i++) e = e.slice(1, -1).trim();
  e = e.replace(/(\\+[rn])+$/g, '').trim();
  if (!/^[^\s@\\"']+@[^\s@\\"']+\.[^\s@\\"']+$/.test(e)) throw safeError('سر GCP_SERVICE_ACCOUNT_EMAIL ليس بريداً صالحاً. يجب أن يكون client_email من ملف JSON (مثل name@project.iam.gserviceaccount.com).', 500, 'INVALID_SERVICE_ACCOUNT_EMAIL');
  return e;
}
async function googleToken(env) {
  if (googleAccessToken && Date.now() < googleAccessExpiry - 60000) return googleAccessToken;
  if (!env.GCP_SERVICE_ACCOUNT_EMAIL || !env.GCP_SERVICE_ACCOUNT_PRIVATE_KEY) throw safeError('لم يتم إعداد أسرار حساب الخدمة في Cloudflare.', 500, 'MISSING_SERVICE_ACCOUNT_SECRETS');
  const now = Math.floor(Date.now() / 1000);
  const meta = {};
  const keyBytes = pemBytes(env.GCP_SERVICE_ACCOUNT_PRIVATE_KEY, meta);
  // إذا لُصق ملف JSON كاملاً فبريده (client_email) هو الأصح لهذا المفتاح دائماً؛ وإلا يُستعمل سر البريد بعد تنظيفه.
  const saEmail = meta.clientEmail ? cleanServiceEmail(meta.clientEmail) : cleanServiceEmail(env.GCP_SERVICE_ACCOUNT_EMAIL);
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64url(JSON.stringify({ iss: saEmail, scope: 'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/monitoring.read', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }));
  const unsigned = `${head}.${claim}`;
  let signature;
  try {
    const key = await crypto.subtle.importKey('pkcs8', keyBytes, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
    signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, encoder.encode(unsigned));
  } catch (_) { throw safeError('تعذر استعمال المفتاح الخاص لحساب الخدمة (ليس مفتاح RSA PKCS#8 صالحاً). أعد لصق private_key من ملف JSON الأصلي.', 500, 'PRIVATE_KEY_IMPORT_FAILED'); }
  const assertion = `${unsigned}.${b64url(signature)}`;
  let response;
  try { response = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }) }); }
  catch (_) { throw safeError('تعذر الاتصال بخدمة Google OAuth.', 500, 'OAUTH_UNREACHABLE'); }
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.access_token) {
    // سبب الرفض من Google (error / error_description) ليس سراً؛ نعرضه منقّحاً. لا نسجل assertion أو المفتاح أو أي توكن.
    const googleError = String(data.error || 'unknown').replace(/[^a-zA-Z0-9_]/g, '').slice(0, 64) || 'unknown';
    const googleDescription = String(data.error_description || '').replace(/[\r\n\t]+/g, ' ').replace(/[A-Za-z0-9+/_=-]{40,}/g, '[…]').slice(0, 240);
    const e = safeError('رفضت Google طلب صلاحية حساب الخدمة (' + googleError + '). ' + oauthHint(googleError, googleDescription), 500, 'OAUTH_REJECTED');
    e.googleStatus = response.status; e.googleError = googleError; e.googleDescription = googleDescription;
    throw e;
  }
  googleAccessEmail = saEmail; googleAccessToken = data.access_token; googleAccessExpiry = Date.now() + Number(data.expires_in || 3600) * 1000;
  return googleAccessToken;
}
function fsDocName(env) { return `projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents`; }
function fsBase(env) { return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(env.FIREBASE_PROJECT_ID)}/databases/(default)/documents`; }
async function fsRequest(env, path, options = {}) {
  const token = await googleToken(env);
  const r = await fetch(`${fsBase(env)}${path}`, { ...options, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(options.headers || {}) } });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    // 401/403 من Google تعني مشكلة في صلاحيات حساب الخدمة (وليست رفضاً للمستخدم)، فلا تُمرَّر كما هي.
    if (r.status === 401 || r.status === 403) { const e = new Error('رفض Firestore صلاحيات حساب الخدمة. راجع أدوار حساب الخدمة في Google Cloud. حساب الخدمة المستعمل فعلاً: ' + (googleAccessEmail || 'غير معروف')); e.status = 502; e.code = 'FIRESTORE_SERVICE_ACCOUNT_DENIED'; e.serviceAccount = googleAccessEmail; throw e; }
    const e = new Error(data.error?.message || `Firestore request failed (${r.status})`); e.status = r.status; throw e;
  }
  return data;
}
function fsString(value) { return { stringValue: String(value) }; }
function fsTimestamp(date = new Date()) { return { timestampValue: date.toISOString() }; }
function fieldString(fields, name) { return fields?.[name]?.stringValue || ''; }
async function requireCentral(identity, env) {
  // 403 هنا قرار تفويض حقيقي (وليس خطأ Google): نضيف code وuid ليعرف المالك أي وثيقة ينقصها.
  const deny = (message, code) => { const e = new Error(message); e.status = 403; e.code = code; e.uid = identity.uid; return e; };
  let doc;
  try { doc = await fsRequest(env, `/central_admins/${encodeURIComponent(identity.uid)}`); }
  catch (err) { if (err.status === 404) throw deny('هذا الحساب غير مخوّل للإدارة المركزية (لا توجد وثيقة central_admins لهذا UID).', 'NOT_CENTRAL_ADMIN'); throw err; }
  if (doc.fields?.active?.booleanValue !== true) throw deny('هذا الحساب غير مخوّل للإدارة المركزية (الحقل active في وثيقة central_admins يجب أن يكون من نوع boolean وقيمته true).', 'CENTRAL_ADMIN_INACTIVE');
}
function badRequest(message) { const e = new Error(message); e.status = 400; return e; }
function clean(value, label, max = 120) {
  if (typeof value !== 'string') { const e = new Error(`قيمة ${label} غير صالحة.`); e.status = 400; throw e; }
  const s = value.trim(); if (!s || s.length > max) { const e = new Error(`تحقق من ${label}.`); e.status = 400; throw e; } return s;
}
async function createAuthUser(env, { email, password, displayName }) {
  if (!env.FIREBASE_WEB_API_KEY) throw new Error('مفتاح Firebase Web API غير مضبوط في Worker.');
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${encodeURIComponent(env.FIREBASE_WEB_API_KEY)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, displayName, returnSecureToken: true }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.localId || !d.idToken) {
    const code = d.error?.message || '';
    const e = new Error(code.includes('EMAIL_EXISTS') ? 'هذا البريد مرتبط بحساب Firebase موجود.' : code.includes('WEAK_PASSWORD') ? 'كلمة المرور ضعيفة؛ استخدم 10 أحرف على الأقل.' : 'تعذر إنشاء حساب المدير في Firebase Authentication.');
    e.status = code.includes('EMAIL_EXISTS') ? 409 : 400; throw e;
  }
  return { uid: d.localId, idToken: d.idToken };
}
async function deleteAuthUser(idToken, env) {
  try { await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:delete?key=${encodeURIComponent(env.FIREBASE_WEB_API_KEY)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken }) }); } catch (_) {}
}
async function createBranch(body, identity, env) {
  const branchId = clean(body.branchId, 'معرّف الفرع', 48).toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]*$/.test(branchId)) throw badRequest('معرّف الفرع يجب أن يحتوي أحرفاً إنجليزية وأرقاماً وشرطة فقط.');
  const branchName = clean(body.branchName, 'اسم الفرع', 100);
  const managerName = clean(body.managerName, 'اسم المدير', 100);
  const email = clean(body.email, 'البريد الإلكتروني', 254).toLowerCase();
  const password = clean(body.temporaryPassword, 'كلمة المرور', 128);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 10) throw badRequest('أدخل بريداً صحيحاً وكلمة مرور لا تقل عن 10 أحرف.');
  try { await fsRequest(env, `/branches/${encodeURIComponent(branchId)}`); const e = new Error('معرّف الفرع مستخدم مسبقاً.'); e.status = 409; throw e; }
  catch (e) { if (e.status !== 404) throw e; }
  const auth = await createAuthUser(env, { email, password, displayName: managerName });
  const now = fsTimestamp();
  const writes = [
    { update: { name: `${fsDocName(env)}/branches/${branchId}`, fields: { branchId: fsString(branchId), name: fsString(branchName), managerUid: fsString(auth.uid), status: fsString('active'), createdBy: fsString(identity.uid), createdAt: now } }, currentDocument: { exists: false } },
    { update: { name: `${fsDocName(env)}/users/${auth.uid}`, fields: { role: fsString('admin'), name: fsString(managerName), email: fsString(email), branchId: fsString(branchId), branchName: fsString(branchName), createdAt: now } }, currentDocument: { exists: false } },
    { update: { name: `${fsDocName(env)}/team_directory/${auth.uid}`, fields: { uid: fsString(auth.uid), ownerUid: fsString(auth.uid), role: fsString('admin'), permissions: { arrayValue: { values: [fsString('all')] } }, email: fsString(email), name: fsString(managerName), branchId: fsString(branchId) } }, currentDocument: { exists: false } }
  ];
  try {
    const token = await googleToken(env);
    const r = await fetch(`https://firestore.googleapis.com/v1/projects/${encodeURIComponent(env.FIREBASE_PROJECT_ID)}/databases/(default)/documents:commit`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ writes }) });
    const d = await r.json().catch(() => ({}));
    const gDetail = String((d.error && (d.error.status + ': ' + d.error.message)) || '').replace(/[\r\n\t]+/g, ' ').replace(/[A-Za-z0-9+/_=-]{40,}/g, '[…]').slice(0, 300);
    if (r.status === 401 || r.status === 403) { const e = new Error('رفض Firestore الكتابة: حساب الخدمة يقرأ لكنه لا يملك صلاحيتي الإنشاء والتعديل (datastore.entities.create / datastore.entities.update). أضفهما في IAM دون أي صلاحية حذف، ثم أعد المحاولة. لم يُنشأ أي فرع. حساب الخدمة المستعمل فعلاً: ' + (googleAccessEmail || 'غير معروف') + ' — [سبب Google: ' + (gDetail || 'غير متوفر') + '] [نسخة Worker 9.2.11]'); e.status = 500; e.code = 'SERVICE_ACCOUNT_WRITE_DENIED'; e.serviceAccount = googleAccessEmail; throw e; }
    if (!r.ok) { const e = new Error(d.error?.message || 'تعذر إنشاء سجلات الفرع في Firestore.'); e.status = r.status === 409 ? 409 : 500; throw e; }
  } catch (e) { await deleteAuthUser(auth.idToken, env); throw e; }
  return { success: true, branchId, managerUid: auth.uid, email };
}
async function listBranches(env) {
  const d = await fsRequest(env, '/branches?pageSize=500');
  return (d.documents || []).map(doc => ({ id: doc.name.split('/').pop(), name: fieldString(doc.fields, 'name'), managerUid: fieldString(doc.fields, 'managerUid'), status: fieldString(doc.fields, 'status'), createdAt: doc.fields?.createdAt?.timestampValue || null })).sort((a,b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}
async function setBranchStatus(body, identity, env) {
  const id = clean(body.branchId, 'معرّف الفرع', 48).toLowerCase(), status = body.status;
  if (!['active', 'suspended'].includes(status)) throw badRequest('حالة الفرع غير صالحة.');
  try {
  await fsRequest(env, `/branches/${encodeURIComponent(id)}?currentDocument.exists=true&updateMask.fieldPaths=status&updateMask.fieldPaths=updatedAt&updateMask.fieldPaths=updatedBy`, { method: 'PATCH', body: JSON.stringify({ fields: { status: fsString(status), updatedAt: fsTimestamp(), updatedBy: fsString(identity.uid) } }) });
  } catch (err) { if (err.status === 404 || err.status === 400 && /not.?found|NOT_FOUND|precondition/i.test(String(err.message))) { const e = new Error('الفرع غير موجود.'); e.status = 404; throw e; } throw err; }
  return { success: true, branchId: id, status };
}
function pacificParts(date) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const get = k => Number(parts.find(p => p.type === k)?.value);
  return { year: get('year'), month: get('month'), day: get('day') };
}
function pacificOffsetHours(date) {
  const local = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', timeZoneName: 'shortOffset', hour: '2-digit' }).formatToParts(date).find(p => p.type === 'timeZoneName')?.value || 'GMT-8';
  const match = local.match(/GMT([+-])(\d{1,2})(?::(\d{2}))?/);
  if (!match) return -8;
  const hours = Number(match[2]) + Number(match[3] || 0) / 60;
  return match[1] === '+' ? hours : -hours;
}
function pacificMidnightUtcForDate(year, month, day) {
  // 08:00 UTC maps to 00:00–01:00 in Los Angeles, before its 02:00 DST transition.
  // This selects the correct offset for midnight on both spring-forward and fall-back days.
  const approxNoon = new Date(Date.UTC(year, month - 1, day, 8));
  return new Date(Date.UTC(year, month - 1, day) - pacificOffsetHours(approxNoon) * 3600000);
}
function pacificDayBounds(now = new Date()) {
  const today = pacificParts(now);
  const nextDate = new Date(Date.UTC(today.year, today.month - 1, today.day + 1));
  const next = { year: nextDate.getUTCFullYear(), month: nextDate.getUTCMonth() + 1, day: nextDate.getUTCDate() };
  return {
    start: pacificMidnightUtcForDate(today.year, today.month, today.day),
    end: pacificMidnightUtcForDate(next.year, next.month, next.day)
  };
}
async function metricCount(env, metricType, start, end) {
  const token = await googleToken(env);
  const filter = `metric.type = "${metricType}" AND resource.type = "firestore_instance"`;
  const params = new URLSearchParams({ filter, 'interval.startTime': start.toISOString(), 'interval.endTime': end.toISOString(), 'view': 'FULL', 'pageSize': '10000' });
  let total = 0, pageToken = '';
  do {
    if (pageToken) params.set('pageToken', pageToken); else params.delete('pageToken');
    const r = await fetch(`https://monitoring.googleapis.com/v3/projects/${encodeURIComponent(env.FIREBASE_PROJECT_ID)}/timeSeries?${params}`, { headers: { Authorization: `Bearer ${token}` } });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(d.error?.message || 'Cloud Monitoring metrics are unavailable.'); e.status = r.status; throw e; }
    for (const series of d.timeSeries || []) for (const point of series.points || []) total += Number(point.value?.int64Value || point.value?.doubleValue || 0);
    pageToken = d.nextPageToken || '';
  } while (pageToken);
  return total;
}
async function usageSnapshot(env) {
  const now = new Date(), bounds = pacificDayBounds(now), start = bounds.start;
  const [reads, writes, deletes] = await Promise.all([
    metricCount(env, 'firestore.googleapis.com/document/read_ops_count', start, now),
    metricCount(env, 'firestore.googleapis.com/document/write_ops_count', start, now),
    metricCount(env, 'firestore.googleapis.com/document/delete_ops_count', start, now)
  ]);
  const item = (used, limit) => ({ used, limit, percent: Math.min(100, Math.round(used / limit * 1000) / 10), level: used >= limit ? 'limit' : used >= limit * .95 ? 'critical' : used >= limit * .8 ? 'warning' : 'normal' });
  return { source: 'Cloud Monitoring (estimated, delayed)', sampledAt: now.toISOString(), resetAt: bounds.end.toISOString(), reads: item(reads, 50000), writes: item(writes, 20000), deletes: item(deletes, 20000), note: 'المؤشرات تقديرية وقد تتأخر عدة دقائق ولا تمثل كل العمليات المفوترة.' };
}

export default {
  async fetch(request, env) {
    const headers = cors(request, env);
    const origin = request.headers.get('Origin') || '';
    try {
      // Preflight أولاً، قبل أي مسار أو تحقق من التوكن (المتصفح لا يرسل Authorization في OPTIONS).
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
      // طلب من متصفح بأصل غير موثوق (ومنه null من file://) يُرفض؛ الاستجابة تحمل Vary/Methods/Headers فقط بلا Allow-Origin.
      if (origin && !isAllowedOrigin(origin, env)) return json({ error: 'مصدر الطلب غير مسموح. افتح التطبيق عبر http://localhost أو من الرابط المنشور.' }, 403, headers);
      const url = new URL(request.url);
      if (request.method === 'GET' && url.pathname === '/health') return json({ ok: true, configured: !!(env.FIREBASE_PROJECT_ID && env.FIREBASE_WEB_API_KEY && env.GCP_SERVICE_ACCOUNT_EMAIL && env.GCP_SERVICE_ACCOUNT_PRIVATE_KEY), service: 'farm-manager-central-admin' }, 200, headers);
      if (request.method !== 'POST') return json({ error: 'الطريقة غير مدعومة.' }, 405, { ...headers, Allow: 'GET, POST, OPTIONS' });
      // التحقق من Firebase ID Token وصلاحية المدير المركزي كما كان، دون أي تعطيل.
      const identity = await verifyFirebaseToken(request, env);
      await requireCentral(identity, env);
      const body = await request.json().catch(() => ({}));
      if (url.pathname === '/central/status') return json({ isCentralAdmin: true }, 200, headers);
      if (url.pathname === '/branches/list') return json({ branches: await listBranches(env) }, 200, headers);
      if (url.pathname === '/branches/create') return json(await createBranch(body, identity, env), 200, headers);
      if (url.pathname === '/branches/status') return json(await setBranchStatus(body, identity, env), 200, headers);
      if (url.pathname === '/usage/firestore') return json(await usageSnapshot(env), 200, headers);
      return json({ error: 'المسار غير موجود.' }, 404, headers);
    } catch (e) {
      const status = e.status || (String(e.message).includes('جلسة') || String(e.message).includes('رمز') ? 401 : 500);
      // رسالة آمنة فقط (لا مفاتيح ولا رموز). code حقل إضافي للتشخيص ولا يغيّر شكل الاستجابة الحالي.
      try { console.error('[central-admin]', e && e.code ? e.code : (e && e.name) || 'ERROR', status, e && e.googleError ? `google=${e.googleError} http=${e.googleStatus} ${e.googleDescription || ''}` : ''); } catch (_) {}
      const payload = { error: (e && e.message) || 'حدث خطأ غير متوقع.' };
      if (e && e.code) payload.code = e.code;
      if (e && e.uid && status === 403) payload.uid = e.uid;
      if (e && e.serviceAccount) payload.serviceAccount = e.serviceAccount; // بريد حساب الخدمة المستعمل (ليس سراً) لمطابقته مع IAM
      if (e && e.googleError) { payload.googleStatus = e.googleStatus; payload.googleError = e.googleError; if (e.googleDescription) payload.googleDescription = e.googleDescription; }
      return json(payload, status, headers);
    }
  }
};
