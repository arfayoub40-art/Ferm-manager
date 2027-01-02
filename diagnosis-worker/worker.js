const FIREBASE_CERTS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
let cachedKeys = null;
let cachedKeysUntil = 0;

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers }
  });
}
function allowedOrigins(env) {
  return String(env.ALLOWED_ORIGINS || '')
    .split(',').map(x => x.trim()).filter(Boolean);
}
// Keep production origins explicit, while allowing local development ports consistently
// with the central worker. The opaque file:// origin ('null') is never trusted.
const LOCAL_DEV_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/;
function isAllowedOrigin(origin, env) {
  if (!origin || origin === 'null') return false;
  if (allowedOrigins(env).includes(origin)) return true;
  return String(env.ALLOW_LOCALHOST_DEV || 'true').toLowerCase() !== 'false' && LOCAL_DEV_ORIGIN.test(origin);
}
function corsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const headers = {
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  };
  if (isAllowedOrigin(origin, env)) headers['Access-Control-Allow-Origin'] = origin;
  return headers;
}
function b64urlToBytes(value) {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - normalized.length % 4) % 4);
  const raw = atob(padded);
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}
function decodeJwtPart(value) {
  return JSON.parse(new TextDecoder().decode(b64urlToBytes(value)));
}
async function firebasePublicKeys(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && cachedKeys && now < cachedKeysUntil) return cachedKeys;
  const response = await fetch(FIREBASE_CERTS_URL, { cf: { cacheTtl: 300, cacheEverything: true } });
  if (!response.ok) throw new Error('تعذر التحقق من جلسة Firebase حالياً.');
  const data = await response.json();
  const cacheControl = response.headers.get('Cache-Control') || '';
  const maxAge = Number((cacheControl.match(/max-age=(\d+)/) || [])[1] || 300);
  cachedKeys = data.keys || [];
  cachedKeysUntil = now + Math.max(60, maxAge) * 1000;
  return cachedKeys;
}
async function verifyFirebaseToken(request, env) {
  const header = request.headers.get('Authorization') || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) throw new Error('انتهت جلسة الدخول. سجّل الدخول مجدداً.');
  const token = match[1].trim();
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('رمز الدخول غير صالح.');
  const jwtHeader = decodeJwtPart(parts[0]);
  const claims = decodeJwtPart(parts[1]);
  if (jwtHeader.alg !== 'RS256' || !jwtHeader.kid) throw new Error('نوع رمز الدخول غير مدعوم.');
  const projectId = env.FIREBASE_PROJECT_ID;
  const now = Math.floor(Date.now() / 1000);
  if (!projectId || claims.aud !== projectId || claims.iss !== `https://securetoken.google.com/${projectId}` ||
      !claims.sub || claims.sub.length > 128 || !claims.exp || claims.exp <= now ||
      !claims.iat || claims.iat > now + 60 || !claims.auth_time || claims.auth_time > now + 60) {
    throw new Error('جلسة Firebase غير صالحة أو منتهية. سجّل الدخول مجدداً.');
  }
  let jwk = (await firebasePublicKeys()).find(key => key.kid === jwtHeader.kid);
  // Firebase may rotate signing keys before the cached key set expires. Refresh once on a miss.
  if (!jwk) jwk = (await firebasePublicKeys(true)).find(key => key.kid === jwtHeader.kid);
  if (!jwk) throw new Error('تعذر التحقق من هوية المستخدم. أعد تسجيل الدخول وحاول مجدداً.');
  const publicKey = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', publicKey, b64urlToBytes(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  if (!valid) throw new Error('تعذر التحقق من توقيع جلسة الدخول.');
  return { uid: claims.sub, email: claims.email || '' };
}
async function verifyCompanyDiagnosisAccess(request, env, identity, purpose = 'diagnosis') {
  const projectId = env.FIREBASE_PROJECT_ID;
  const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
  const emailId = String(identity.email || '').trim().toLowerCase();
  const candidates = [identity.uid, encodeURIComponent(emailId), emailId].filter(Boolean);
  for (const documentId of [...new Set(candidates)]) {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/team_directory/${encodeURIComponent(documentId)}`;
    const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    // A missing UID-keyed directory document is commonly denied by Firestore Rules.
    // Match the app's own lookup behavior: continue to the email-keyed membership document.
    if (response.status === 404 || response.status === 403) continue;
    if (!response.ok) throw new Error('تعذر التحقق من عضوية الشركة في Firestore.');
    const doc = await response.json();
    const fields = doc.fields || {};
    const value = key => fields[key]?.stringValue ?? '';
    const uid = value('uid'), ownerUid = value('ownerUid'), role = value('role');
    const permissions = fields.permissions?.arrayValue?.values || [];
    const permissionNames = permissions.map(x => x.stringValue || '').filter(Boolean);
    if (uid !== identity.uid || !ownerUid || !role) continue;
    // The app stores UI section permissions in team_directory for preset and custom roles.
    // Custom role IDs are dynamic, so authorization must be permission-based, not role-name-based.
    if (fields.active?.booleanValue === false) return { allowed: false, ownerUid, role };
    const isAdmin = ['admin','مسؤول','مدير','مدير الشركة'].includes(String(role).trim());
    const allowedPermissions = purpose === 'satellite' ? ['all','land_plots','field_visits','engineer_space'] : ['all','field_visits','engineer_space'];
    const allowed = isAdmin || permissionNames.some(x => allowedPermissions.includes(x));
    return { allowed, ownerUid, role };
  }
  // Legacy company owner: the app accepts an owner whose own users/{uid} profile has an admin role
  // when no team_directory document exists. Mirror that rule here so the owner is not rejected.
  try {
    const own = await fetch(`https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/users/${encodeURIComponent(identity.uid)}`, { headers: { Authorization: `Bearer ${token}` } });
    if (own.ok) {
      const f = (await own.json()).fields || {};
      const role = String(f.role?.stringValue || '').trim();
      if (['admin','مسؤول','مدير','مدير الشركة'].includes(role) && f.active?.booleanValue !== false) return { allowed: true, ownerUid: identity.uid, role };
    }
  } catch { /* fall through */ }
  return { allowed: false };
}
function cleanText(value, max = 500) {
  return String(value ?? '').replace(/[<>]/g, '').slice(0, max).trim();
}
function satelliteEvalscript() {
  return `//VERSION=3
function setup(){return {input:[{bands:["B04","B05","B08","B11","SCL","dataMask"]}],output:[{id:"indices",bands:3,sampleType:"FLOAT32"},{id:"dataMask",bands:1,sampleType:"UINT8"}]};}
function evaluatePixel(s){const safe=(a,b)=>((a+b)!==0?(a-b)/(a+b):0);return {indices:[safe(s.B08,s.B04),safe(s.B08,s.B11),safe(s.B08,s.B05)],dataMask:[[3,8,9,10,11].includes(s.SCL)?0:s.dataMask]};}`;
}
// صورة المؤشرات: R=NDVI و G=NDMI و B=NDRE (المجال -0.2..1 على 0..255)، والشفافية = خارج الحدود أو غيوم.
function satelliteImageEvalscript() {
  return `//VERSION=3
function setup(){return {input:[{bands:["B04","B05","B08","B11","SCL","dataMask"]}],output:{bands:4,sampleType:"UINT8"}};}
function evaluatePixel(s){const nd=(a,b)=>((a+b)!==0?(a-b)/(a+b):0);const e=v=>Math.round((Math.min(1,Math.max(-0.2,v))+0.2)/1.2*255);const ok=s.dataMask&&![3,8,9,10,11].includes(s.SCL);return [e(nd(s.B08,s.B04)),e(nd(s.B08,s.B11)),e(nd(s.B08,s.B05)),ok?255:0];}`;
}
function statMean(interval, output, band = 'B0') {
  const stats = interval?.outputs?.[output]?.bands?.[band]?.stats;
  return stats && Number.isFinite(Number(stats.mean)) ? Number(stats.mean) : null;
}
async function checkCopernicusCredentials(env) {
  if (!env.CDSE_CLIENT_ID || !env.CDSE_CLIENT_SECRET) {
    return { ok: false, configured: false, authenticated: false, message: 'أسرار Copernicus غير مكتملة في Cloudflare.' };
  }
  try {
    const response = await fetch('https://identity.dataspace.copernicus.eu/auth/realms/CDSE/protocol/openid-connect/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: env.CDSE_CLIENT_ID,
        client_secret: env.CDSE_CLIENT_SECRET
      }),
      signal: AbortSignal.timeout(12000)
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.access_token) {
      return {
        ok: false, configured: true, authenticated: false,
        providerStatus: response.status,
        message: response.status === 401 || response.status === 400
          ? 'رفض Copernicus بيانات OAuth. تحقق من Client ID وClient Secret.'
          : `تعذر التحقق من Copernicus (HTTP ${response.status}).`
      };
    }
    return { ok: true, configured: true, authenticated: true, provider: 'Copernicus Data Space Ecosystem' };
  } catch {
    return { ok: false, configured: true, authenticated: false, message: 'تعذر الاتصال بخادم تسجيل الدخول في Copernicus.' };
  }
}
async function runSatelliteAnalysis(request, env, cors) {
  if (!env.CDSE_CLIENT_ID || !env.CDSE_CLIENT_SECRET) {
    return json({ error: 'خدمة الأقمار الصناعية غير مكتملة الإعداد. يلزم إنشاء OAuth Client في Copernicus Data Space وإضافة CDSE_CLIENT_ID وCDSE_CLIENT_SECRET إلى Cloudflare Secrets.' }, 503, cors);
  }
  let identity;
  try { identity = await verifyFirebaseToken(request, env); }
  catch (e) { return json({ error: e?.message || 'تعذر التحقق من جلسة الدخول.' }, 401, cors); }
  try {
    const membership = await verifyCompanyDiagnosisAccess(request, env, identity, 'satellite');
    if (!membership.allowed) return json({ error: 'يلزم امتلاك صلاحية إدارة القطع أو المتابعة الميدانية لإجراء التحليل الفضائي.' }, 403, cors);
  } catch (e) { return json({ error: e?.message || 'تعذر التحقق من صلاحيات الحساب.' }, 503, cors); }
  let body;
  try { body = await request.json(); } catch { return json({ error: 'بيانات طلب التحليل غير صالحة.' }, 400, cors); }
  const coords = body?.geometry?.coordinates?.[0];
  if (!Array.isArray(coords) || coords.length < 4 || coords.length > 110 || coords.some(p => !Array.isArray(p) || p.length < 2 || !Number.isFinite(Number(p[0])) || !Number.isFinite(Number(p[1])) || Math.abs(Number(p[0])) > 180 || Math.abs(Number(p[1])) > 90)) {
    return json({ error: 'حدود القطعة غير صالحة. أعد تحديد مركز المحور والمساحة أو ارسم الحدود يدوياً.' }, 400, cors);
  }
  const lons = coords.map(p => Number(p[0])), lats = coords.map(p => Number(p[1]));
  const bbox = [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)];
  if (bbox[2] - bbox[0] > 0.2 || bbox[3] - bbox[1] > 0.2) return json({ error: 'مساحة الحدود أكبر من النطاق المسموح للتحليل. تحقق من المساحة والإحداثيات.' }, 400, cors);
  try {
    const tokenResponse = await fetch('https://identity.dataspace.copernicus.eu/auth/realms/CDSE/protocol/openid-connect/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: env.CDSE_CLIENT_ID, client_secret: env.CDSE_CLIENT_SECRET }),
      signal: AbortSignal.timeout(12000)
    });
    const tokenData = await tokenResponse.json().catch(() => ({}));
    if (!tokenResponse.ok || !tokenData.access_token) return json({ error: tokenResponse.status === 401 ? 'رفض Copernicus بيانات OAuth. راجع CDSE_CLIENT_ID وCDSE_CLIENT_SECRET.' : `تعذر تسجيل الدخول إلى Copernicus (HTTP ${tokenResponse.status}).` }, 502, cors);
    const mapMode = body.mode === 'map', seriesMode = body.mode === 'series';
    const mPerLat = 111320, mPerLon = 111320 * Math.cos(bbox[1] * Math.PI / 180);
    const before = mapMode && /^\d{4}-\d{2}-\d{2}$/.test(body.before || '') ? Date.parse(body.before + 'T00:00:00Z') : NaN;
    const to = new Date(Number.isFinite(before) ? Math.min(before, Date.now()) : Date.now()), from = new Date(to.getTime() - (mapMode ? 45 : seriesMode ? 92 : 75) * 86400000);
    from.setUTCHours(0, 0, 0, 0); // الفترات اليومية تبدأ من منتصف الليل، وإلا يُنسب التصوير إلى اليوم السابق
    const iso = d => d.toISOString().replace(/\.\d{3}Z$/, 'Z');
    const statsRequest = {
      input: { bounds: { bbox, geometry: body.geometry, properties: { crs: 'http://www.opengis.net/def/crs/OGC/1.3/CRS84' } }, data: [{ type: 'sentinel-2-l2a', dataFilter: { timeRange: { from: iso(from), to: iso(to) }, maxCloudCoverage: mapMode || seriesMode ? 100 : 55, mosaickingOrder: 'leastCC' } }] },
      aggregation: { timeRange: { from: iso(from), to: iso(to) }, aggregationInterval: { of: mapMode ? 'P1D' : 'P5D' }, lastIntervalBehavior: 'SHORTEN', resx: 10 / mPerLon, resy: 10 / mPerLat, evalscript: satelliteEvalscript() }
    };
    const statsResponse = await fetch('https://sh.dataspace.copernicus.eu/statistics/v1', {
      method: 'POST', headers: { Authorization: `Bearer ${tokenData.access_token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(statsRequest), signal: AbortSignal.timeout(45000)
    });
    const statsData = await statsResponse.json().catch(() => ({}));
    if (!statsResponse.ok) return json({ error: statsResponse.status === 401 ? 'انتهت صلاحية جلسة Copernicus أو OAuth غير مخوّل.' : statsResponse.status === 403 ? 'حساب Copernicus لا يملك صلاحية الوصول إلى Sentinel Hub Statistics API.' : `فشل تحليل Sentinel-2 (HTTP ${statsResponse.status}). ${cleanText(statsData.message || statsData.error || '', 180)}` }, 502, cors);
    const valid = (statsData.data || []).map(item => ({
      interval: item.interval,
      ndvi: statMean(item, 'indices', 'B0'), ndmi: statMean(item, 'indices', 'B1'), ndre: statMean(item, 'indices', 'B2'),
      validFraction: statMean(item, 'dataMask', 'B0'),
      samples: item.outputs?.indices?.bands?.B0?.stats?.sampleCount || 0,
      noData: item.outputs?.indices?.bands?.B0?.stats?.noDataCount || 0
    })).filter(x => x.ndvi !== null && x.ndmi !== null && x.ndre !== null && x.samples > 0 && (x.validFraction === null || x.validFraction > 0)).sort((a,b) => String(b.interval?.from||'').localeCompare(String(a.interval?.from||'')));
    if (!valid.length) return json({ error: 'لم نعثر على صورة Sentinel-2 صافية وصالحة داخل حدود القطعة خلال آخر 75 يوماً. جرّب لاحقاً أو وسّع الفترة.' }, 404, cors);
    if (seriesMode) {
      const clear = item => item.samples - (item.noData || 0), top = Math.max(...valid.map(clear));
      const series = valid.filter(item => clear(item) >= 0.5 * top).map(item => ({ date: item.interval.from.slice(0, 10), ndvi: item.ndvi, ndmi: item.ndmi, ndre: item.ndre })).reverse();
      return json({ ok: true, mode: 'series', series }, 200, cors);
    }
    if (mapMode) {
      // أحدث يوم تظهر فيه 70% على الأقل من أفضل تغطية صافية للقطعة
      const clear = item => item.samples - (item.noData || 0);
      const top = Math.max(...valid.map(clear));
      // أحدث يوم تظهر فيه نصف القطعة على الأقل
      const chosen = valid.find(item => clear(item) >= 0.5 * top);
      const day = chosen.interval.from.slice(0, 10), clearPercent = Math.round(100 * clear(chosen) / top);
      const size = m => Math.min(512, Math.max(8, Math.round(m / 10)));
      const width = size((bbox[2] - bbox[0]) * mPerLon), height = size((bbox[3] - bbox[1]) * mPerLat);
      const render = async evalscript => {
        const response = await fetch('https://sh.dataspace.copernicus.eu/api/v1/process', {
          method: 'POST', headers: { Authorization: `Bearer ${tokenData.access_token}`, 'Content-Type': 'application/json', Accept: 'image/png' },
          body: JSON.stringify({
            input: { bounds: statsRequest.input.bounds, data: [{ type: 'sentinel-2-l2a', dataFilter: { timeRange: { from: `${day}T00:00:00Z`, to: `${day}T23:59:59Z` } } }] },
            output: { width, height, responses: [{ identifier: 'default', format: { type: 'image/png' } }] }, evalscript
          }), signal: AbortSignal.timeout(45000)
        });
        if (!response.ok) return null;
        const bytes = new Uint8Array(await response.arrayBuffer());
        let binary = '';
        for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
        return btoa(binary);
      };
      const trueColor = `//VERSION=3
function setup(){return {input:[{bands:["B02","B03","B04","dataMask"]}],output:{bands:4,sampleType:"UINT8"}};}
function evaluatePixel(s){const e=v=>Math.round(Math.min(1,2.5*v)*255);return [e(s.B04),e(s.B03),e(s.B02),s.dataMask?255:0];}`;
      const [image, rgbImage] = await Promise.all([render(satelliteImageEvalscript()), render(trueColor)]);
      if (!image) return json({ error: 'تعذر إنشاء صورة المؤشرات.' }, 502, cors);
      return json({ ok: true, mode: 'map', acquisitionDate: day, clearPercent, bbox, width, height, image, rgb: rgbImage }, 200, cors);
    }
    const best = valid[0];
    const ndviClass = best.ndvi < 0.2 ? 'غطاء نباتي ضعيف أو تربة ظاهرة' : best.ndvi < 0.45 ? 'غطاء نباتي متوسط' : 'غطاء نباتي نشط';
    const moistureClass = best.ndmi < 0.05 ? 'مؤشر رطوبة نباتية منخفض؛ افحص احتمال الإجهاد المائي ميدانياً' : best.ndmi < 0.2 ? 'مؤشر رطوبة نباتية متوسط' : 'مؤشر رطوبة نباتية أعلى نسبياً';
    const lat = Number(body.plot?.latitude), lon = Number(body.plot?.longitude);
    let weather = null;
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      try {
        const w = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&daily=temperature_2m_max&past_days=7&forecast_days=1&timezone=UTC`, { signal: AbortSignal.timeout(8000) });
        const wd = await w.json(); const values = wd.daily?.temperature_2m_max || [];
        if (values.length) weather = { source: 'Open-Meteo air temperature (not satellite surface temperature)', maxTemperatureC: Math.max(...values.map(Number).filter(Number.isFinite)), dates: wd.daily.time };
      } catch { /* weather is supplementary */ }
    }
    const field = cleanText(body.fieldObservation || '', 120);
    const comparison = field ? `المعاينة الميدانية المسجلة: ${field}. المؤشرات الفضائية تصف متوسط الغطاء النباتي داخل المضلع ولا تثبت سبب العرض؛ قارنها بملاحظات الزيارة والصور.` : 'لا توجد معاينة ميدانية مسجلة للمقارنة. سجّل زيارة ميدانية حديثة لتقييم التطابق.';
    const heatContext = weather?.maxTemperatureC >= 38 ? 'تنبيه مناخي: حرارة الهواء القصوى مرتفعة جداً خلال الفترة؛ افحص أعراض الإجهاد الحراري ميدانياً.' : weather?.maxTemperatureC >= 35 ? 'تنبيه مناخي: حرارة الهواء مرتفعة وقد تزيد الطلب التبخري؛ راقب النبات والري.' : weather ? 'لم تظهر حرارة هواء قصوى مرتفعة وفق حد التنبيه العام المستخدم؛ لا ينفي ذلك وجود إجهاد موضعي.' : 'بيانات الطقس المساندة غير متاحة.';
    return json({ ok: true, provider: 'Copernicus Data Space Ecosystem — Sentinel-2 L2A', acquisitionDate: best.interval?.from?.slice(0,10) || null, intervalTo: best.interval?.to?.slice(0,10) || null, cloudFilterPercent: 55, resolutionMeters: 10, sampleCount: best.samples, indices: { ndvi: best.ndvi, ndmi: best.ndmi, ndre: best.ndre }, interpretation: `${ndviClass}. ${moistureClass}. مؤشر NDRE لمتابعة الكلوروفيل. هذه مؤشرات استرشادية وتتأثر بمرحلة المحصول والتربة والري.`, fieldComparison: comparison, heatContext, weather, thermalSatelliteData: false, thermalNote: 'Sentinel-2 لا يقيس حرارة سطح النبات مباشرة؛ درجة حرارة الهواء من Open-Meteo سياق مناخي مساعد وليست قياساً حرارياً فضائياً.', analyzedAt: new Date().toISOString() }, 200, cors);
  } catch (e) {
    return json({ error: 'تعذر إكمال الاتصال بخدمة Copernicus. تحقق من الإنترنت وإعداد OAuth ثم أعد المحاولة.' }, 502, cors);
  }
}

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env);
    const origin = request.headers.get('Origin') || '';
    if (request.method === 'OPTIONS') {
      if (origin && !isAllowedOrigin(origin, env)) return json({ error: 'مصدر الطلب غير مسموح.' }, 403, cors);
      return new Response(null, { status: 204, headers: cors });
    }
    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname === '/satellite/health') {
      const result = await checkCopernicusCredentials(env);
      return json(result, result.ok ? 200 : (result.configured ? 502 : 503), cors);
    }
    if (request.method === 'GET' && url.pathname === '/health') {
      const configured = !!(env.GEMINI_API_KEY && env.FIREBASE_PROJECT_ID);
      const satelliteConfigured = !!(env.CDSE_CLIENT_ID && env.CDSE_CLIENT_SECRET && env.FIREBASE_PROJECT_ID);
      const model = cleanText(env.GEMINI_MODEL || 'gemini-3.5-flash-lite', 80);
      if (!configured) {
        return json({ ok: false, configured: false, geminiKeyValid: false, model, service: 'farm-manager-diagnosis', satelliteConfigured, message: 'إعداد مفتاح Gemini أو مشروع Firebase ناقص.' }, 503, cors);
      }
      // Do not treat the mere presence of a secret as proof that Google accepts it.
      // A metadata-only model-list request validates the key without generating content or consuming model output.
      try {
        const check = await fetch('https://generativelanguage.googleapis.com/v1beta/models', {
          method: 'GET', headers: { 'x-goog-api-key': env.GEMINI_API_KEY },
          signal: AbortSignal.timeout(8000)
        });
        if (!check.ok) {
          const failure = check.status === 401 || check.status === 400 ? 'مفتاح Gemini غير صالح أو منسوخ بشكل ناقص. أنشئ مفتاحاً جديداً من Google AI Studio ثم حدّث Secret باسم GEMINI_API_KEY.' :
            check.status === 403 ? 'المفتاح معروف لكن الوصول إلى Gemini API مرفوض. راجع قيود المفتاح وتفعيل Gemini API في مشروع Google.' :
            `تعذر التحقق من مفتاح Gemini حالياً (HTTP ${check.status}).`;
          return json({ ok: false, configured: true, geminiKeyValid: false, providerStatus: check.status, model, service: 'farm-manager-diagnosis', message: failure }, 200, cors);
        }
        const catalog = await check.json();
        const models = Array.isArray(catalog.models) ? catalog.models : [];
        const selected = models.find(item => String(item.name || '') === `models/${model}` || String(item.name || '').endsWith(`/models/${model}`));
        const modelAvailable = !!selected && (selected.supportedGenerationMethods || []).includes('generateContent');
        return json({ ok: true, configured: true, satelliteConfigured, geminiKeyValid: true, model, modelAvailable, service: 'farm-manager-diagnosis', message: modelAvailable ? 'مفتاح Gemini صالح والنموذج متاح.' : 'المفتاح صالح، لكن النموذج المحدد غير ظاهر أو لا يدعم generateContent.' }, 200, cors);
      } catch (error) {
        return json({ ok: false, configured: true, geminiKeyValid: false, model, service: 'farm-manager-diagnosis', message: 'تعذر الاتصال بخوادم Google للتحقق من المفتاح. تحقق من اتصال الخدمة ثم أعد المحاولة.' }, 200, cors);
      }
    }
    if (request.method === 'POST' && url.pathname === '/satellite/analyze') {
      if (origin && !isAllowedOrigin(origin, env)) return json({ error: 'مصدر الطلب غير مسموح.' }, 403, cors);
      return runSatelliteAnalysis(request, env, cors);
    }
    if (request.method !== 'POST' || url.pathname !== '/diagnose') return json({ error: 'المسار غير موجود.' }, 404, cors);
    if (origin && !isAllowedOrigin(origin, env)) return json({ error: 'مصدر الطلب غير مسموح.' }, 403, cors);
    if (!env.GEMINI_API_KEY) return json({ error: 'لم يتم إعداد مفتاح Gemini في الخدمة الخلفية.' }, 503, cors);
    const contentLength = Number(request.headers.get('Content-Length') || 0);
    if (contentLength > 2400000) return json({ error: 'حجم الصور كبير. اختر حتى 3 صور مضغوطة.' }, 413, cors);
    try {
      let identity;
      try { identity = await verifyFirebaseToken(request, env); }
      catch (authError) { return json({ error: authError?.message || 'تعذر التحقق من جلسة الدخول.' }, 401, cors); }
      try {
        const membership = await verifyCompanyDiagnosisAccess(request, env, identity);
        if (!membership.allowed) return json({ error: 'حسابك غير مرتبط بعضوية تملك صلاحية المتابعة الميدانية أو التشخيص الزراعي.' }, 403, cors);
      } catch (membershipError) {
        return json({ error: membershipError?.message || 'تعذر التحقق من صلاحية التشخيص.' }, 503, cors);
      }
      const raw = await request.text();
      if (new TextEncoder().encode(raw).length > 2400000) return json({ error: 'حجم الطلب أكبر من المسموح.' }, 413, cors);
      let body;
      try { body = JSON.parse(raw); }
      catch { return json({ error: 'صيغة طلب التشخيص غير صالحة.' }, 400, cors); }
      const images = Array.isArray(body.images) ? body.images.slice(0, 3) : [];
      if (!images.length) return json({ error: 'أرسل صورة واحدة على الأقل للتحليل.' }, 400, cors);
      const validImages = [];
      for (const item of images) {
        const mimeType = String(item.mimeType || '');
        const data = String(item.data || '');
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(mimeType) || !/^[A-Za-z0-9+/]+={0,2}$/.test(data) || data.length > 650000) {
          return json({ error: 'إحدى الصور غير صالحة أو أكبر من الحد المسموح.' }, 400, cors);
        }
        validImages.push({ inlineData: { mimeType, data } });
      }
      const c = body.context || {};
      const context = {
        date: cleanText(c.date, 30), farmer: cleanText(c.farmer, 100), region: cleanText(c.region, 80),
        commune: cleanText(c.commune, 80), plot_code: cleanText(c.plot_code, 60), plot_name: cleanText(c.plot_name, 100),
        crop: cleanText(c.crop, 100), stage: cleanText(c.stage, 80), irrigation: cleanText(c.irrigation, 80),
        plant_status: cleanText(c.plant_status, 80), weather: cleanText(c.weather, 80),
        reported_pests: cleanText(c.reported_pests, 300), reported_problems: cleanText(c.reported_problems, 400),
        soil_type: cleanText(c.soil_type, 80), area: cleanText(c.area, 30)
      };
      const prompt = `أنت مساعد تشخيص زراعي متخصص في المحاصيل الحقلية والخضر والأشجار المثمرة في الظروف المتوسطية وشبه الجافة وشمال أفريقيا. حلّل الصور المرفقة مع بيانات الزيارة التالية، واكتب تقريراً عملياً باللغة العربية الواضحة المناسبة لمهندس فلاحي في الجزائر.\n\nبيانات الزيارة (قد تكون بعض الخانات فارغة):\n${JSON.stringify(context, null, 2)}\n\nالمطلوب: 1) وصف العلامات المرئية فقط. 2) اذكر التشخيصات المحتملة مرتبة مع مستوى ثقة وصفي (مرتفع/متوسط/ضعيف) وسبب الترجيح، ولا تخترع نسبة مئوية. 3) فرّق بين المرض الفطري/البكتيري/الفيروسي والآفة الحشرية ونقص العناصر والإجهاد المائي أو الملوحة أو الحرارة عندما تسمح الصورة. 4) اذكر ما لا يمكن الجزم به من الصورة وما يلزم فحصه ميدانياً أو مخبرياً للتأكيد. 5) قدم إجراءات فورية آمنة ومتكاملة، ثم خيارات المكافحة المناسبة؛ لا تذكر جرعة مبيد أو خلطات كيميائية محددة ما لم تتوفر هوية المنتج والمادة الفعالة والملصق المحلي، ونبّه إلى الالتزام بملصق المبيد وفترة الأمان ومعدات الوقاية. 6) اقترح ما ينبغي تصويره أو قياسه في الزيارة القادمة. إذا كانت الصور لا تُظهر نباتاً أو أعراضاً واضحة، صرّح بذلك ولا تتكهن. لا تعتبر هذا التشخيص قراراً نهائياً ولا تصف علاجاً مؤكداً.`;
      const model = cleanText(env.GEMINI_MODEL || 'gemini-3.5-flash-lite', 80);
      const callModel = name => fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(name)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }, ...validImages] }],
          // Gemini 3.5 Flash-Lite ignores custom temperature values; use the model default.
          generationConfig: { maxOutputTokens: 4096 }
        })
      });
      // If the configured model name is not found, retry with stable image-capable fallbacks.
      let response = await callModel(model);
      for (const fallback of ['gemini-2.5-flash', 'gemini-2.5-flash-lite']) {
        if (response.status !== 404 || fallback === model) continue;
        response = await callModel(fallback);
      }
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        const status = response.status === 429 ? 429 : response.status === 403 ? 403 : 502;
        const providerMessage = cleanText(result.error?.message || '', 260);
        const message = response.status === 429 ? 'تم بلوغ حد الاستخدام المؤقت لخدمة Gemini. انتظر قليلاً ثم أعد المحاولة.' :
          response.status === 403 ? 'حساب Gemini أو المشروع غير مخوّل حالياً بتنفيذ التحليل. تحقق من قيود المفتاح وتفعيل Gemini API في Google AI Studio.' :
          response.status === 400 || response.status === 401 ? 'رفضت Google مفتاح Gemini (HTTP ' + response.status + '). افتح فحص الخدمة /health؛ إذا ظهر أن المفتاح غير صالح فأنشئ مفتاحاً جديداً من Google AI Studio وحدّث Secret باسم GEMINI_API_KEY في Cloudflare.' :
          `رفضت خدمة Gemini الطلب (HTTP ${response.status}). ${providerMessage || 'تحقق من إعداد النموذج ومفتاح API ثم أعد المحاولة.'}`;
        return json({ error: message, providerStatus: response.status, model }, status, cors);
      }
      const analysis = (result.candidates?.[0]?.content?.parts || []).map(part => part.text || '').join('\n').trim();
      if (!analysis) return json({ error: 'لم تُرجع خدمة الذكاء الاصطناعي نتيجة نصية. أعد المحاولة بصورة أوضح.' }, 502, cors);
      return json({ ok: true, model: result.modelVersion || model, analysis }, 200, cors);
    } catch (error) {
      return json({ error: 'تعذر الاتصال بخدمة التشخيص أو إكمال الطلب. حاول مجدداً بعد قليل.' }, 502, cors);
    }
  }
};
