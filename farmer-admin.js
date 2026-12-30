'use strict';
/* فضاء الفلاحين - جهة الإدارة.
   ينشر لكل فلاح نسخة من معلوماته هو فقط في farmer_portal/{uid}.
   القاعدة: قائمة بيضاء من الحقول. لا أسعار، ولا مخزون، ولا ملاحظات داخلية، ولا تشخيص آلي. */
(function () {
  const DOMAIN = '@farmer.ferm-manager-dz.web.app';
  const text = v => String(v == null ? '' : v).slice(0, 500);
  const num = v => Number(v) || 0;
  const rows = k => get(k).filter(x => x && !x._deleted);
  const company = () => window.firebaseDb.collection('users').doc(companyUid);
  const registry = () => company().collection('farmer_accounts');
  const allowed = () => !!window.firebaseDb && !!activeUser && currentRole === 'admin' && !viewingBranch && !!activeSeasonId;
  const link = () => 'https://ferm-manager-dz.web.app/farmer';

  function randomCode(length) {
    const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    return Array.from(crypto.getRandomValues(new Uint8Array(length)), n => abc[n % abc.length]).join('');
  }

  // اسمان متطابقان يعنيان خطر عرض معلومات فلاح لآخر: نرفض النشر.
  function isAmbiguous(farmer) {
    const key = farmerKey(farmer.name);
    return !key || rows('farmers').filter(f => farmerKey(f.name) === key).length > 1;
  }

  const photos = new Map();
  async function smallPhoto(visit) {
    const first = (Array.isArray(visit.photos) ? visit.photos : []).find(p => /^data:image\//.test(p?.dataUrl || ''));
    if (!first) return '';
    if (photos.has(first.dataUrl)) return photos.get(first.dataUrl);
    try {
      const small = await farmShrinkImage(await (await fetch(first.dataUrl)).blob(), 720, 60000);
      photos.set(first.dataUrl, small);
      return small;
    } catch (e) { return ''; }
  }

  async function snapshot(farmer, settings) {
    const key = farmerKey(farmer.name), mine = x => farmerKey(x.farmer) === key;
    const plots = rows('land_plots').filter(mine).map(p => ({
      code: text(p.plot_code), name: text(p.plot_name), area: num(p.area), seed: text(p.seed_quality),
      sown: text(p.sowing_date), lat: num(p.gps_lat), lng: num(p.gps_lng),
      boundary: Array.isArray(p.boundary) ? p.boundary.map(b => ({ lat: num(b.lat), lng: num(b.lng) })) : []
    }));
    const products = new Map();
    const bucket = x => {
      const k = productRecordKey(x) + '|' + normalizedUnit(x);
      if (!products.has(k)) products.set(k, { product: text(x.product), unit: text(x.unit), requested: 0, received: 0 });
      return products.get(k);
    };
    rows('order_lines').filter(mine).forEach(x => { bucket(x).requested += num(x.quantity); });
    rows('distributions').filter(mine).forEach(x => { bucket(x).received += num(x.quantity); });
    const program = rows('fertilizer_programs').filter(x => x.farmer && mine(x))
      .flatMap(p => (p.rows || []).filter(r => r.fertilizer).map(r => ({
        date: text(r.date), name: text(r.fertilizer), quantity: text(r.quantity), unit: text(r.unit), note: text(r.notes)
      }))).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 60);
    const visits = [];
    const recent = rows('field_visits').filter(mine).sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 10);
    for (const [i, v] of recent.entries()) {
      visits.push({
        date: text(v.date), plot: text(v.plot_code), stage: text(v.stage), status: text(v.plant_status),
        germination: text(v.germination_percent), advice: text(v.recommendations || v.sowing_recommendations),
        next: text(v.next_date), photo: i < 3 ? await smallPhoto(v) : ''
      });
    }
    return {
      companyUid, farmerId: String(farmer.id), name: text(farmer.name), season: text(activeSeasonName),
      phone: text(settings.phone), plots, orders: [...products.values()], program, visits
    };
  }

  async function digest(value) {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value)));
    return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
  }

  async function loadAccounts() {
    const snap = await registry().get();
    const accounts = new Map();
    let settings = {};
    snap.docs.forEach(d => { if (d.id === '_settings') settings = d.data() || {}; else accounts.set(d.id, d.data() || {}); });
    return { accounts, settings };
  }

  async function publish(farmer, account, settings, force) {
    if (window.farmServerCollectionsReady !== true) throw new Error('انتظر حتى تكتمل مزامنة جميع الأقسام.');
    if (isAmbiguous(farmer)) throw new Error('يوجد فلاحان بنفس الاسم. صحح الأسماء أولاً.');
    const data = await snapshot(farmer, settings), hash = await digest(data);
    if (!force && hash === account.hash && account.seasonId === activeSeasonId) return false;
    const body = { ...data, updatedAt: new Date().toISOString() };
    if (new TextEncoder().encode(JSON.stringify(body)).length > 900000) body.visits = body.visits.map(v => ({ ...v, photo: '' }));
    await window.firebaseDb.collection('farmer_portal').doc(account.uid).set(body);
    await registry().doc(String(farmer.id)).set({ ...account, hash, seasonId: activeSeasonId, publishedAt: body.updatedAt });
    return true;
  }

  async function createAccount(farmer) {
    if (isAmbiguous(farmer)) throw new Error('يوجد فلاحان بنفس الاسم. صحح الأسماء أولاً.');
    const login = 'F' + randomCode(5), password = randomCode(8);
    const secondary = firebase.initializeApp(firebaseConfig, 'farmerCreator_' + Date.now());
    let uid;
    try {
      uid = (await secondary.auth().createUserWithEmailAndPassword(login.toLowerCase() + DOMAIN, password)).user.uid;
      await secondary.auth().signOut();
    } finally { await secondary.delete(); }
    const account = { uid, login, farmerName: text(farmer.name), seasonId: activeSeasonId, createdAt: new Date().toISOString() };
    await registry().doc(String(farmer.id)).set(account);
    return { account, password };
  }

  async function revoke(farmerId, account) {
    // الرفض هنا يعني أن الوثيقة لم تُنشر أصلاً (صفة المدير مؤكدة بقراءة السجل).
    await window.firebaseDb.collection('farmer_portal').doc(account.uid).delete().catch(e => { if (e.code !== 'permission-denied') throw e; });
    await registry().doc(String(farmerId)).delete();
  }

  // تحديث تلقائي: فقط للموسم الذي نُشر آخر مرة، وبعد تأكيد البيانات من الخادم.
  let busy = false;
  async function autoSync() {
    if (busy || !allowed() || !navigator.onLine || document.hidden || window.farmServerCollectionsReady !== true || getPendingOperationCount()) return;
    busy = true;
    try {
      const { accounts, settings } = await loadAccounts();
      for (const farmer of rows('farmers')) {
        const account = accounts.get(String(farmer.id));
        if (account && account.seasonId === activeSeasonId) await publish(farmer, account, settings, false).catch(e => console.warn('farmer publish', e));
      }
    } catch (e) { console.warn('farmer auto sync', e); }
    finally { busy = false; }
  }

  async function openPanel() {
    if (!navigator.onLine) { alert('إدارة فضاء الفلاحين تحتاج إلى الإنترنت.'); return; }
    const dialog = document.createElement('dialog');
    dialog.dir = 'rtl';
    dialog.style.cssText = 'width:min(720px,96vw);max-height:90vh;overflow:auto;border:1px solid #9bb;border-radius:14px;padding:16px';
    dialog.innerHTML = '<h2>👨‍🌾 فضاء الفلاحين</h2><p class="hint">كل فلاح يرى قطعه وطلبياته وبرنامجه وزيارات المهندس فقط. الرابط: <b dir="ltr">' + esc(link()) + '</b></p>'
      + '<div class="field"><label>هاتف المهندس (يظهر للفلاح)</label><input id="fpPhone" type="tel"></div>'
      + '<p><button type="button" class="btn" id="fpAll">تحديث كل الفلاحين الآن</button> <button type="button" class="btn light" id="fpClose">إغلاق</button></p>'
      + '<div id="fpNew" role="status"></div><p id="fpMsg" class="hint" role="status">جارٍ التحميل…</p>'
      + '<input id="fpSearch" placeholder="ابحث باسم الفلاح" style="width:100%"><div id="fpList"></div>';
    document.body.appendChild(dialog);
    dialog.addEventListener('close', () => dialog.remove());
    dialog.showModal();
    const q = s => dialog.querySelector(s), say = m => { q('#fpMsg').textContent = m; };
    q('#fpClose').onclick = () => dialog.close();
    let state;
    const run = async (button, job) => {
      button.disabled = true;
      try { await job(); } catch (e) { say('تعذر: ' + (e.code === 'permission-denied' ? 'انشر قواعد Firestore الجديدة أولاً.' : e.message || e.code)); }
      button.disabled = false;
    };
    const draw = () => {
      const word = q('#fpSearch').value.trim();
      q('#fpList').innerHTML = rows('farmers').filter(f => !word || String(f.name).includes(word)).map(f => {
        const a = state.accounts.get(String(f.id));
        return '<div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;border-top:1px solid #dde5df;padding:8px 0"><span><b>' + esc(f.name) + '</b>'
          + (a ? '<br><small>رمز الدخول: <span dir="ltr">' + esc(a.login) + '</span></small>' : '') + '</span><span>'
          + (a ? '<button type="button" class="btn light" data-pub="' + esc(f.id) + '">تحديث</button> <button type="button" class="btn light" data-reset="' + esc(f.id) + '">كلمة سر جديدة</button> <button type="button" class="btn red" data-stop="' + esc(f.id) + '">إيقاف</button>'
            : '<button type="button" class="btn" data-new="' + esc(f.id) + '">إنشاء حساب</button>') + '</span></div>';
      }).join('') || '<p class="hint">لا يوجد فلاحون.</p>';
      // حسابات لفلاحين حُذفوا من السجل: يجب إيقافها.
      q('#fpList').insertAdjacentHTML('beforeend', [...state.accounts].filter(([i]) => !farmerById(i)).map(([i, a]) =>
        '<p><b>' + esc(a.farmerName) + '</b> (غير موجود في هذا السجل) <button type="button" class="btn red" data-stop="' + esc(i) + '">إيقاف</button></p>').join(''));
    };
    const reload = async () => { state = await loadAccounts(); q('#fpPhone').value = state.settings.phone || ''; draw(); };
    const farmerById = i => rows('farmers').find(f => String(f.id) === i);
    const give = async farmer => {
      const { account, password } = await createAccount(farmer);
      state.accounts.set(String(farmer.id), account);
      draw();
      const message = 'تطبيق الفلاح: ' + link() + '\nرمز الدخول: ' + account.login + '\nكلمة السر: ' + password;
      q('#fpNew').innerHTML = '<div style="background:#fdecc8;border-radius:10px;padding:10px"><b>سجّل هذه المعلومات الآن، كلمة السر لا تظهر مرة أخرى:</b><pre style="white-space:pre-wrap">' + esc(message) + '</pre>'
        + '<a class="btn" target="_blank" rel="noopener" href="https://wa.me/?text=' + encodeURIComponent(message) + '">إرسال عبر واتساب</a></div>';
      await publish(farmer, account, state.settings, true);
      say('تم إنشاء الحساب ونشر المعلومات.');
    };
    q('#fpSearch').oninput = draw;
    q('#fpPhone').onchange = e => run(e.target, async () => {
      state.settings = { phone: e.target.value.trim() };
      await registry().doc('_settings').set(state.settings);
      say('حُفظ الرقم. اضغط "تحديث كل الفلاحين".');
    });
    q('#fpAll').onclick = e => run(e.target, async () => {
      let done = 0, failed = 0;
      for (const farmer of rows('farmers')) {
        const a = state.accounts.get(String(farmer.id));
        if (a) await publish(farmer, a, state.settings, true).then(() => done++, () => failed++);
      }
      await reload();
      say('تم تحديث ' + done + ' فلاح' + (failed ? '، وتعذر ' + failed : '') + '.');
    });
    q('#fpList').onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      const i = b.dataset.new || b.dataset.pub || b.dataset.reset || b.dataset.stop;
      run(b, async () => {
        const farmer = farmerById(i), account = state.accounts.get(i);
        if (b.dataset.pub) { await publish(farmer, account, state.settings, true); say('تم التحديث.'); }
        else if (b.dataset.stop) { if (!confirm('إيقاف دخول هذا الفلاح؟')) return; await revoke(i, account); say('تم الإيقاف.'); }
        else if (b.dataset.reset) { if (!confirm('سيتوقف الرمز القديم. متابعة؟')) return; await revoke(i, account); await give(farmer); }
        else await give(farmer);
        await reload();
      });
    };
    run(q('#fpAll'), async () => { await reload(); say(''); });
  }

  setInterval(() => {
    const bar = document.querySelector('.syncbar'), button = document.getElementById('farmerPortalBtn');
    if (!allowed()) { button?.remove(); return; }
    if (bar && !button) {
      const b = document.createElement('button');
      b.id = 'farmerPortalBtn'; b.type = 'button'; b.textContent = '👨‍🌾 فضاء الفلاحين'; b.onclick = openPanel;
      bar.insertBefore(b, bar.firstChild);
    }
  }, 2000);
  setInterval(autoSync, 60000);
  window.farmFarmerPortal = { openPanel, autoSync, snapshot };
})();
