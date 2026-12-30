'use strict';
/* تطبيق الفلاح: قراءة فقط لوثيقته farmer_portal/{uid}. */
(function () {
  // تطبيق Firebase مستقل الاسم حتى لا يخرج حساب الإدارة على نفس الجهاز.
  const app = firebase.initializeApp({
    apiKey: 'AIzaSyBrznylqMUa88VhSZuosPsmKb6f8ahMlOk', authDomain: 'ferm-manager-dz.firebaseapp.com',
    projectId: 'ferm-manager-dz', appId: '1:247788813445:web:3b8ea1d728fce54cbf7dec'
  }, 'farmer');
  const auth = app.auth(), db = app.firestore();
  const ready = db.enablePersistence({ synchronizeTabs: true }).catch(() => {});
  const root = document.getElementById('app');
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const day = v => v ? new Date(v.length === 10 ? v + 'T12:00:00' : v).toLocaleDateString('ar-DZ', { day: 'numeric', month: 'long' }) : '—';
  const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
  const round = n => Math.round(n * 100) / 100;
  let data = null, tab = 'home', stop = null, map = null, weather = null, weatherAsked = false;

  function login(message) {
    root.innerHTML = '<header><h1>فضاء الفلاح</h1><small>ادخل بالرمز الذي أعطاه لك المهندس</small></header><main><form class="card" id="f">'
      + '<label>رمز الدخول<input id="code" dir="ltr" autocomplete="username" required></label>'
      + '<label>كلمة السر<input id="pass" dir="ltr" type="password" autocomplete="current-password" required></label>'
      + '<button class="btn">دخول</button><p class="muted" role="status">' + esc(message || '') + '</p></form></main>';
    root.querySelector('#f').onsubmit = async e => {
      e.preventDefault();
      const status = root.querySelector('[role=status]');
      if (!navigator.onLine) { status.textContent = 'أول دخول يحتاج إلى الإنترنت.'; return; }
      status.textContent = 'جارٍ الدخول…';
      const code = root.querySelector('#code').value.trim().toLowerCase();
      try { await auth.signInWithEmailAndPassword(code + '@farmer.ferm-manager-dz.web.app', root.querySelector('#pass').value.trim().toUpperCase()); }
      catch (err) { status.textContent = err.code === 'auth/network-request-failed' ? 'تحقق من الأنترنت.' : 'الرمز أو كلمة السر غير صحيحة.'; }
    };
  }

  const card = (body, cls) => '<section class="card ' + (cls || '') + '">' + body + '</section>';
  const call = () => data.phone ? '<a class="btn" href="tel:' + esc(data.phone.replace(/[^\d+]/g, '')) + '">📞 اتصل بالمهندس</a>' : '';
  const nextTask = () => data.program.find(r => r.date >= today());
  const task = (r, cls, label) => card('<p class="muted">' + esc(label) + ' · ' + esc(day(r.date)) + '</p><h2>' + esc(r.name) + '</h2><p>'
    + esc(r.quantity) + ' ' + esc(r.unit) + (r.note ? ' · ' + esc(r.note) : '') + '</p>', cls);

  const views = {
    home() {
      const next = nextTask(), area = round(data.plots.reduce((n, p) => n + p.area, 0));
      const left = data.orders.filter(o => o.requested > o.received).length;
      let w = '';
      if (weather) {
        const wind = weather.wind_speed_10m_max[1], rain = weather.precipitation_sum[1];
        w = card('<p class="muted">طقس الغد في قطعتك</p><h2>' + Math.round(weather.temperature_2m_max[1]) + '° / ' + Math.round(weather.temperature_2m_min[1]) + '° · رياح ' + Math.round(wind) + ' كم/سا · أمطار ' + round(rain) + ' مم</h2>');
        if (wind >= 30) w += card('<h2>تنبيه: رياح قوية غداً</h2><p>تجنب رش المبيدات.</p>', 'warn');
        else if (rain >= 10) w += card('<h2>تنبيه: أمطار منتظرة غداً</h2><p>راجع مواعيد السقي والرش.</p>', 'warn');
      }
      return w + (next ? task(next, 'next', 'المهمة القادمة') : card('<p class="muted">لا توجد مهمة مبرمجة حالياً.</p>'))
        + card('<h2>قطعي</h2><p>' + data.plots.length + ' قطعة · ' + area + ' هكتار</p>')
        + card('<h2>طلبياتي</h2><p>' + (left ? 'مازال ' + left + ' منتوج لم تستلمه كاملاً' : data.orders.length ? 'استلمت كل طلبياتك' : 'لا توجد طلبيات') + '</p>') + call();
    },
    plots() {
      if (!data.plots.length) return card('<p>لم تُسجل قطعة باسمك بعد.</p>') + call();
      return '<div class="chips">' + data.plots.map((p, i) => '<button type="button" data-plot="' + i + '" aria-pressed="false">' + esc(p.name || p.code || 'قطعة ' + (i + 1)) + '</button>').join('')
        + '</div><div id="map"></div><div id="plotInfo"></div>';
    },
    program() {
      if (!data.program.length) return card('<p>لم يُسجل برنامج تسميد بعد.</p>') + call();
      const next = nextTask();
      return data.program.map(r => task(r, r === next ? 'next' : '', r === next ? 'القادم' : r.date && r.date < today() ? 'تاريخ سابق' : 'لاحقاً')).join('');
    },
    orders() {
      if (!data.orders.length) return card('<p>لا توجد طلبيات.</p>') + call();
      return data.orders.map(o => {
        const left = round(Math.max(0, o.requested - o.received));
        const pct = o.requested ? Math.min(100, 100 * o.received / o.requested) : 100;
        return card('<h2>' + esc(o.product) + '</h2><div class="bar"><i style="width:' + pct + '%"></i></div><p>طلبت ' + round(o.requested) + ' · استلمت ' + round(o.received)
          + (left ? ' · <b>باقي ' + left + '</b>' : '') + ' ' + esc(o.unit) + '</p>');
      }).join('');
    },
    visits() {
      return (data.visits.map(v => card('<p class="muted">' + esc(day(v.date)) + (v.stage ? ' · ' + esc(v.stage) : '') + (v.plot ? ' · ' + esc(v.plot) : '') + '</p>'
        + (/^data:image\/[a-z]+;base64,[A-Za-z0-9+/=]+$/.test(v.photo) ? '<img class="photo" alt="صورة القطعة" src="' + v.photo + '">' : '')
        + (v.germination ? '<h2>الإنبات: ' + esc(v.germination) + '%</h2>' : v.status ? '<h2>حالة النبات: ' + esc(v.status) + '</h2>' : '')
        + (v.advice ? '<p><b>التوصية:</b> ' + esc(v.advice) + '</p>' : '') + (v.next ? '<p class="muted">الزيارة القادمة: ' + esc(day(v.next)) + '</p>' : ''))).join('')
        || card('<p>لا توجد زيارات مسجلة بعد.</p>')) + call();
    }
  };

  function drawMap() {
    const host = root.querySelector('#map');
    if (!host || !window.L) return;
    map = L.map(host, { attributionControl: true });
    const satellite = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, crossOrigin: true, attribution: 'Tiles © Esri' }).addTo(map);
    const streets = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, crossOrigin: true, attribution: '© OpenStreetMap' });
    L.control.layers({ 'قمر صناعي': satellite, 'خريطة': streets }).addTo(map);
    // يجب تحديد العرض قبل إضافة الدوائر، وإلا لا يمكن حساب حدودها.
    map.setView([34.5, 3], 6);
    const shapes = data.plots.map(p => {
      const style = { color: '#ffffff', weight: 3, fillColor: '#e9c24a', fillOpacity: .45 };
      if (p.boundary.length > 2) return L.polygon(p.boundary.map(b => [b.lat, b.lng]), style).addTo(map);
      if (p.lat && p.lng) return L.circle([p.lat, p.lng], { ...style, radius: Math.max(20, Math.sqrt(p.area * 10000 / Math.PI)) }).addTo(map);
      return null;
    });
    const drawn = shapes.filter(Boolean);
    if (drawn.length) map.fitBounds(L.featureGroup(drawn).getBounds().pad(.2));
    const choose = i => {
      const p = data.plots[i], s = shapes[i];
      root.querySelectorAll('[data-plot]').forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.plot) === i)));
      if (s) map.fitBounds(s.getBounds().pad(.4));
      const visit = data.visits.find(v => v.plot && (v.plot === p.code || v.plot === p.name));
      root.querySelector('#plotInfo').innerHTML = card('<h2>' + esc(p.name || p.code || 'قطعة ' + (i + 1)) + '</h2><p>المساحة: ' + round(p.area) + ' هكتار'
        + (p.seed ? ' · البذور: ' + esc(p.seed) : '') + '</p><p>تاريخ الزرع: ' + esc(day(p.sown)) + (visit ? ' · آخر زيارة: ' + esc(day(visit.date)) : '') + '</p>'
        + (p.lat && p.lng ? '<a class="btn light" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=' + p.lat + ',' + p.lng + '">الاتجاهات إلى القطعة</a>'
          : s ? '' : '<p class="muted">لم تُحدد هذه القطعة على الخريطة بعد.</p>'));
    };
    root.querySelectorAll('[data-plot]').forEach(b => { b.onclick = () => choose(Number(b.dataset.plot)); });
    choose(0);
  }

  function render() {
    if (map) { map.remove(); map = null; }
    const tabs = [['home', '🏠', 'الرئيسية'], ['plots', '🗺️', 'قطعي'], ['program', '🌱', 'التسميد'], ['orders', '📦', 'طلبياتي'], ['visits', '📷', 'الزيارات']];
    const age = new Date(data.updatedAt).toLocaleString('ar-DZ', { dateStyle: 'medium', timeStyle: 'short' });
    root.innerHTML = '<header><h1>' + esc(data.name) + '</h1><small>' + esc(data.season) + ' · آخر تحديث: ' + esc(age) + (navigator.onLine ? '' : ' · دون اتصال') + '</small></header><main>'
      + views[tab]() + (tab === 'home' ? '<button type="button" class="btn light" id="out">خروج</button>' : '') + '</main><nav>'
      + tabs.map(t => '<button type="button" data-tab="' + t[0] + '"' + (t[0] === tab ? ' aria-current="page"' : '') + '><span aria-hidden="true">' + t[1] + '</span>' + t[2] + '</button>').join('') + '</nav>';
    root.querySelectorAll('[data-tab]').forEach(b => { b.onclick = () => { tab = b.dataset.tab; render(); window.scrollTo(0, 0); }; });
    const out = root.querySelector('#out');
    if (out) out.onclick = async () => {
      if (!confirm(navigator.onLine ? 'تسجيل الخروج؟' : 'أنت دون أنترنت ولن تستطيع الدخول مجدداً. متابعة؟')) return;
      // نمسح المعلومات المحفوظة حتى لا تبقى على هاتف مشترك.
      stop?.(); await auth.signOut(); await db.terminate(); await db.clearPersistence().catch(() => {}); location.reload();
    };
    if (tab === 'plots') drawMap();
  }

  async function loadWeather() {
    const p = data.plots.find(x => x.lat && x.lng);
    if (!p || weatherAsked) return;
    weatherAsked = true;
    let saved = null;
    try {
      const res = await fetch('https://api.open-meteo.com/v1/forecast?latitude=' + p.lat + '&longitude=' + p.lng + '&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,wind_speed_10m_max&timezone=auto&forecast_days=2');
      if (!res.ok) return;
      saved = { day: today(), daily: (await res.json()).daily };
      try { localStorage.setItem('farmer_weather', JSON.stringify(saved)); } catch (e) {}
    } catch (e) {
      try { saved = JSON.parse(localStorage.getItem('farmer_weather')); } catch (x) {}
    }
    if (saved && saved.day === today()) { weather = saved.daily; if (tab === 'home') render(); }
  }

  auth.onAuthStateChanged(async user => {
    stop?.(); stop = null;
    if (!user) { data = null; login(); return; }
    await ready;
    stop = db.collection('farmer_portal').doc(user.uid).onSnapshot({ includeMetadataChanges: true }, snap => {
      if (!snap.exists) {
        // من الذاكرة المحلية فقط: ننتظر رد الخادم.
        root.innerHTML = '<main>' + card('<p>' + (snap.metadata.fromCache ? (navigator.onLine ? 'جارٍ التحميل…' : 'لا توجد معلومات محفوظة. اتصل بالأنترنت مرة واحدة.') : 'حسابك غير مفعّل. اتصل بالمهندس.') + '</p>') + '<button type="button" class="btn light" id="out">خروج</button></main>';
        root.querySelector('#out').onclick = () => auth.signOut();
        return;
      }
      const next = snap.data();
      if (data && next.updatedAt === data.updatedAt) return;
      data = { phone: '', season: '', plots: [], orders: [], program: [], visits: [], ...next };
      render();
      loadWeather();
    }, () => login('تعذر فتح معلوماتك. اتصل بالمهندس.'));
  });

  window.addEventListener('online', () => data && render());
  window.addEventListener('offline', () => data && render());
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', async () => {
      try {
        await navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' });
      } catch (e) { console.warn(e); }
    });
  }
})();
