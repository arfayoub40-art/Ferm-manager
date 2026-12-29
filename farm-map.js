/* خريطة المزارع + متابعة الصحة النباتية ميدانياً. تعتمد على get/put/canSee/canDoAction/visitMatchesPlot من index.html. */
(function(){
  'use strict';
  const OVERDUE_DAYS=14, ALGERIA=[35.55,6.17];
  const COLORS={'سيء':'#d32f2f','متوسط':'#ef8c00','جيد':'#2e7d32',none:'#607d8b'};
  const $id=id=>document.getElementById(id);
  const hasGps=p=>p&&p.gps_lat!==null&&p.gps_lat!==undefined&&p.gps_lat!==''&&p.gps_lng!==null&&p.gps_lng!==undefined&&p.gps_lng!==''&&Number.isFinite(Number(p.gps_lat))&&Number.isFinite(Number(p.gps_lng));
  const pos=p=>[Number(p.gps_lat),Number(p.gps_lng)];
  const name=p=>p.plot_name||p.plot_code||'قطعة';

  const areaHa=p=>{
    const raw=p.area_ha??p.areaHa??p.area??p.plot_area??p.surface;
    if(raw===undefined||raw===null||raw==='')return NaN;
    const n=Number(String(raw).replace(',','.').replace(/[^\d.-]/g,''));
    return Number.isFinite(n)&&n>0?n:NaN;
  };
  const circleBoundary=(p)=>{
    if(!hasGps(p)||!Number.isFinite(areaHa(p)))return null;
    const radius=Math.sqrt(areaHa(p)*10000/Math.PI),lat=Number(p.gps_lat),lng=Number(p.gps_lng);
    return Array.from({length:72},(_,i)=>{
      const a=2*Math.PI*i/72;
      return {lat:lat+(radius*Math.sin(a))/111320,lng:lng+(radius*Math.cos(a))/(111320*Math.cos(lat*Math.PI/180))};
    });
  };
  const toGeoJSON=boundary=>{
    const ring=boundary.map(x=>[Number(x.lng),Number(x.lat)]);
    if(ring.length)ring.push([...ring[0]]);
    return {type:'Polygon',coordinates:[ring]};
  };
  const satelliteUrl='https://farm-manager-dz-diagnosis.farm-manager-dz.workers.dev/satellite/analyze';

  const style=document.createElement('style');
  style.textContent='.fm-map{position:fixed;inset:0;z-index:100000;display:flex;flex-direction:column;background:#fff;color:#1b2b20;direction:rtl;padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom)}'
   +'.fm-map .bar{display:flex;flex-wrap:wrap;gap:6px;padding:8px;align-items:center}.fm-map button,.fm-map select{padding:8px 10px;border:1px solid #b8c9bd;border-radius:8px;background:#fff;color:#1b2b20;font:inherit}'
   +'.fm-map button.on{background:#2e7d32;color:#fff}.fm-map .canvas{flex:1;min-height:0;direction:ltr}.fm-map .info{padding:8px;font-size:14px}.fm-map .leaflet-popup-content{direction:rtl;text-align:right}';
  document.head.appendChild(style);

  function health(plot){
    const visits=get('field_visits').filter(v=>visitMatchesPlot(v,plot)).sort((a,b)=>String(b.date||'').localeCompare(String(a.date||'')));
    const last=visits[0]||null;
    const status=(visits.find(v=>v.plant_status)||{}).plant_status||'';
    const age=last&&last.date?Math.floor((Date.now()-new Date(last.date).getTime())/86400000):null;
    return {last,status,age,overdue:age===null||age>OVERDUE_DAYS};
  }

  function popup(p){
    const h=health(p),v=h.last||{};
    const row=(label,value)=>value?`<br><b>${label}:</b> ${esc(value)}`:'';
    return `<b>${esc(name(p))}</b>${row('الفلاح',p.farmer)}${row('المساحة (هكتار)',p.area)}${row('حالة النبات',h.status||'غير محددة')}`
      +row('آخر معاينة',v.date?`${v.date} (منذ ${h.age} يوم)`:'لا توجد')+row('الآفات',v.pests)+row('المشاكل',v.problems)+row('التوصيات',v.recommendations)+row('الزيارة القادمة',v.next_date)
      +[['رمز القطعة',p.plot_code],['البلدية',p.commune],['تاريخ الزرع',p.sowing_date],['نوعية البذور',p.seed_quality],['الجيل',p.seed_generation],['كثافة البذور',p.seed_dose_per_ha],['طريقة الزراعة',p.sowing_method],['التربة',p.soil_type],['السقي',p.irrigation_source],['الاستغلال',p.ownership],['ملاحظات',p.notes]].map(([a,b])=>row(a,b)).join('')+`<br><button type="button" class="btn" data-plot-card="${esc(p.id)}">📚 البطاقة الكاملة</button>`
      +`<br><button type="button" class="btn" data-save-circle="${esc(p.id)}">⭕ اعتماد حدود المحور الدائرية</button>`
      +`<br><button type="button" class="btn" data-satellite-analyze="${esc(p.id)}">🛰️ تحليل حالة النبات بالأقمار الصناعية</button>`
      +`<br><b>إحداثيات GPS:</b> ${Number(p.gps_lat).toFixed(7)}, ${Number(p.gps_lng).toFixed(7)}`
      +`<br><a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(Number(p.gps_lat)+','+Number(p.gps_lng))}" target="_blank" rel="noopener">📍 عرض النقطة نفسها على Google Maps</a>`
      +`<br><a href="https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(Number(p.gps_lat)+','+Number(p.gps_lng))}" target="_blank" rel="noopener">الاتجاهات إلى إحداثيات القطعة</a>`;
  }

  /* options.pick(lat,lng) => وضع اختيار الموقع لنموذج قطعة جديدة */
  function openMap(options={}){
    if(!window.L){alert('تعذر تحميل مكتبة الخريطة.');return;}
    document.querySelector('.fm-map')?.remove();
    const picking=typeof options.pick==='function';
    const canPlace=!picking&&(currentRole==='admin'||canDoAction('land_plots','update'));
    const box=document.createElement('div');box.className='fm-map';
    box.innerHTML=`<div class="bar"><button type="button" data-a="close">✕ إغلاق</button><button type="button" data-a="me">📍 موقعي</button>
      ${picking?'<button type="button" data-a="ok">✔ تأكيد الموقع</button>':`<select data-a="filter"><option value="">كل القطع</option><option value="سيء">🔴 حالة سيئة</option><option value="متوسط">🟠 متوسطة</option><option value="جيد">🟢 جيدة</option><option value="overdue">⏰ بدون معاينة منذ ${OVERDUE_DAYS} يوماً</option></select>`}
      ${canPlace?'<select data-a="place"><option value="">تحديد/تغيير موقع قطعة…</option></select>':''}</div>
      <div class="canvas"></div><div class="info">${picking?'اضغط على الخريطة لوضع موقع القطعة.':'اضغط على قطعة لعرض حالتها، أو على أي مكان لمعرفة أقرب قطعة.'}</div>`;
    document.body.appendChild(box);
    const info=box.querySelector('.info'),q=a=>box.querySelector(`[data-a="${a}"]`);
    const map=L.map(box.querySelector('.canvas')).setView(ALGERIA,6);
    const satellite=L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',{maxZoom:19,attribution:'Tiles © Esri, Maxar, Earthstar Geographics'}).addTo(map);
    const streets=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© OpenStreetMap contributors'});
    L.control.layers({'قمر صناعي':satellite,'خريطة':streets}).addTo(map);
    const markers=L.layerGroup().addTo(map);
    let picked=null,pickMarker=null,accuracy='';
    const close=()=>{map.remove();box.remove();};
    const setPick=(lat,lng,acc)=>{picked=[lat,lng];accuracy=acc;if(pickMarker)pickMarker.setLatLng(picked);else pickMarker=L.circleMarker(picked,{radius:10,color:'#1565c0',fillOpacity:.8}).addTo(map);info.textContent=`الموقع المختار: ${lat.toFixed(6)}, ${lng.toFixed(6)}`;};

    const region=document.createElement('select');region.add(new Option('🗺️ كل المناطق',''));farmRegions().forEach(r=>region.add(new Option(r,r)));
    if(!picking){box.querySelector('.bar').append(region);region.onchange=()=>draw(true);farmMapTools(map,box,info);}
    function draw(fit){
      markers.clearLayers();
      const filter=q('filter')?.value||'',points=[];
      get('land_plots').filter(hasGps).filter(p=>plotInRegion(p,region.value)).forEach(p=>{
        const h=health(p);
        if(filter==='overdue'?!h.overdue:filter&&h.status!==filter)return;
        points.push(pos(p));
        const visibleBoundary=p.boundary?.length>2?p.boundary:circleBoundary(p);if(visibleBoundary?.length>2)L.polygon(visibleBoundary.map(x=>[x.lat,x.lng]),{color:COLORS[h.status]||COLORS.none,weight:p.boundary?.length>2?3:2,dashArray:p.boundary?.length>2?null:'6 6',fillOpacity:.06}).addTo(markers);
        L.circleMarker(pos(p),{radius:10,color:h.overdue?'#000':'#fff',weight:2,fillColor:COLORS[h.status]||COLORS.none,fillOpacity:.9,bubblingMouseEvents:false}).bindPopup(popup(p)).addTo(markers);
      });
      if(fit&&points.length)if(points.length===1)map.setView(points[0],18);else if(points.length>1)map.fitBounds(points,{padding:[30,30],maxZoom:18});
      if(!picking&&!points.length)info.textContent='لا توجد قطع بإحداثيات GPS ضمن هذا العرض. استعمل «تحديد/تغيير موقع قطعة».';
    }

    if(canPlace)get('land_plots').forEach(p=>{const o=document.createElement('option');o.value=p.id;o.textContent=`${hasGps(p)?'✔':'✖'} ${name(p)} — ${p.farmer||''}`;q('place').appendChild(o);});

    async function place(lat,lng){
      const id=q('place').value,plot=get('land_plots').find(p=>String(p.id)===id);
      if(!plot||!confirm(`حفظ هذا الموقع للقطعة «${name(plot)}»؟`))return;
      const next={...plot,gps_lat:lat,gps_lng:lng,gps_accuracy:null,gps_saved_at:new Date().toISOString(),updatedAt:new Date().toISOString()};
      try{
        const ok=await put('land_plots',get('land_plots').map(p=>String(p.id)===id?next:p));
        info.textContent=ok?'تم حفظ الموقع ومزامنته ✓':'حُفظ محلياً — تعذرت المزامنة الآن.';
        q('place').value='';draw(false);
      }catch(e){info.textContent='تعذر الحفظ: '+(e.message||e);}
    }

    map.on('popupopen',e=>{
      const root=e.popup.getElement();if(!root)return;
      const card=root.querySelector('[data-plot-card]');
      if(card)card.onclick=()=>{const p=get('land_plots').find(x=>String(x.id)===card.dataset.plotCard);if(p){close();showPlotCard(p.id);}};
      const saveCircle=root.querySelector('[data-save-circle]');
      if(saveCircle)saveCircle.onclick=async()=>{
        const id=saveCircle.dataset.saveCircle,plot=get('land_plots').find(x=>String(x.id)===id);
        const boundary=plot&&circleBoundary(plot);
        if(!plot||!boundary){alert('تحقق من إحداثيات مركز المحور ومساحة القطعة بالهكتار.');return;}
        saveCircle.disabled=true;saveCircle.textContent='⏳ جارٍ حفظ الحدود...';
        try{
          const updated={...plot,boundary,boundary_area:areaHa(plot),boundary_method:'center_area_circle',boundary_radius_m:Math.sqrt(areaHa(plot)*10000/Math.PI),boundary_updated_at:new Date().toISOString(),updatedAt:new Date().toISOString()};
          await put('land_plots',get('land_plots').map(x=>String(x.id)===id?updated:x));
          saveCircle.textContent='✓ تم اعتماد الحدود الدائرية';draw(false);
        }catch(err){alert('تعذر حفظ الحدود: '+(err?.message||err));saveCircle.textContent='⭕ اعتماد حدود المحور الدائرية';}
        finally{saveCircle.disabled=false;}
      };
      const analyze=root.querySelector('[data-satellite-analyze]');
      if(analyze)analyze.onclick=async()=>{
        const id=analyze.dataset.satelliteAnalyze,plot=get('land_plots').find(x=>String(x.id)===id);
        if(!plot)return;
        const boundary=plot.boundary?.length>2?plot.boundary:circleBoundary(plot);
        if(!boundary){alert('لا يمكن إنشاء الحدود تلقائياً: تحقق من إحداثيات مركز المحور ومساحة القطعة بالهكتار.');return;}
        const user=window.firebaseAuth?.currentUser;
        if(!user){alert('يجب تسجيل الدخول إلى التطبيق أولاً.');return;}
        const old=analyze.textContent;analyze.disabled=true;analyze.textContent='⏳ جارٍ طلب صورة Sentinel-2...';
        try{
          const visits=get('field_visits').filter(v=>visitMatchesPlot(v,plot)).sort((a,b)=>String(b.date||'').localeCompare(String(a.date||'')));
          const last=visits[0]||null;
          const token=await user.getIdToken();
          const response=await fetch(satelliteUrl,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({
            plot:{id:plot.id,name:name(plot),area_ha:areaHa(plot),latitude:Number(plot.gps_lat),longitude:Number(plot.gps_lng),crop:plot.crop||plot.seed_quality||'',stage:plot.stage||''},
            geometry:toGeoJSON(boundary),
            fieldObservation:last?[last.plant_status,last.problems,last.pests,last.recommendations].filter(Boolean).join('؛ '):''
          })});
          const result=await response.json().catch(()=>({}));
          if(!response.ok||!result.ok)throw new Error(result.error||`فشل التحليل (HTTP ${response.status}).`);
          const updated={...plot,boundary:plot.boundary?.length>2?plot.boundary:boundary,boundary_area:areaHa(plot),boundary_method:plot.boundary?.length>2?(plot.boundary_method||'manual'):'center_area_circle',boundary_radius_m:Math.sqrt(areaHa(plot)*10000/Math.PI),satellite_monitoring:result,satellite_history:[...(Array.isArray(plot.satellite_history)?plot.satellite_history:[]),result].slice(-24),updatedAt:new Date().toISOString()};
          const all=get('land_plots').map(x=>String(x.id)===id?updated:x);
          await put('land_plots',all);
          analyze.textContent='✓ اكتمل التحليل الفضائي';
          const indices=result.indices||{};
          const fmt=v=>Number.isFinite(Number(v))?Number(v).toFixed(3):'—';
          const summary=`تاريخ الصورة: ${result.acquisitionDate||'غير متاح'}\nNDVI: ${fmt(indices.ndvi)} | NDMI: ${fmt(indices.ndmi)} | NDRE: ${fmt(indices.ndre)}\n${result.interpretation||''}\n${result.fieldComparison||''}\n${result.heatContext||''}\n${result.thermalNote||''}`;
          alert(summary);
          draw(false);
        }catch(err){
          alert('تعذر تحليل القطعة: '+(err?.message||err));
          analyze.textContent=old;
        }finally{analyze.disabled=false;}
      };
    });
    const corners=[],outline=L.polygon([]).addTo(map);
    let circling=false,circleArea=null,center=null;
    const circlePoints=(c,r)=>Array.from({length:48},(_,i)=>{const t=i*Math.PI/24;return {lat:c.lat+r*Math.sin(t)/111320,lng:c.lng+r*Math.cos(t)/(111320*Math.cos(c.lat*Math.PI/180))};});
    const resetShape=()=>{corners.length=0;circleArea=null;center=null;outline.setLatLngs([]);};
    if(options.polygon&&q('ok')){
      const el=map.getContainer(),b=document.createElement('button');b.type='button';b.className='btn light';
      const mode=on=>{circling=on;resetShape();map.dragging[on?'disable':'enable']();map.touchZoom[on?'disable':'enable']();el.style.touchAction=on?'none':'';b.textContent=on?'📐 رسم بالأركان / تحريك الخريطة':'⭕ رسم دائرة';info.textContent=on?'اضغط على مركز القطعة واسحب حتى حدودها.':'اضغط على أركان القطعة بالترتيب.';};
      const stretch=e=>{if(!center)return;const end=map.mouseEventToLatLng(e).wrap(),r=map.distance(center,end);if(r<2)return;corners.splice(0,corners.length,...circlePoints(center,r));outline.setLatLngs(corners.map(x=>[x.lat,x.lng]));circleArea=Math.round(Math.PI*r*r/100)/100;info.textContent=`نصف القطر ${Math.round(r)} م — المساحة ${circleArea} هكتار. اضغط موافق للحفظ.`;};
      el.addEventListener('pointerdown',e=>{if(!circling||!e.isPrimary||e.target.closest('.leaflet-control'))return;resetShape();center=map.mouseEventToLatLng(e).wrap();el.setPointerCapture(e.pointerId);e.preventDefault();});
      el.addEventListener('pointermove',e=>{if(circling&&e.isPrimary)stretch(e);});
      for(const type of ['pointerup','pointercancel'])el.addEventListener(type,e=>{if(circling&&e.isPrimary){if(type==='pointerup')stretch(e);center=null;}});
      b.onclick=()=>mode(!circling);q('ok').before(b);mode(false);
    }
    map.on('click',e=>{
      if(map._fmMeasuring)return;
      if(options.polygon){if(circling)return;if(circleArea!==null)resetShape();const c=e.latlng.wrap();corners.push({lat:c.lat,lng:c.lng});outline.setLatLngs(corners.map(x=>[x.lat,x.lng]));info.textContent=corners.length<3?`أضف أركان القطعة بالترتيب (${corners.length}/3 على الأقل).`:`المساحة التقريبية: ${polygonHectares(corners)} هكتار. اضغط موافق للحفظ.`;return;}
      const {lat,lng}=e.latlng.wrap();
      if(picking)return setPick(lat,lng,'');
      if(q('place')?.value)return place(lat,lng);
      const near=get('land_plots').filter(hasGps).map(p=>({p,d:map.distance([lat,lng],pos(p))})).sort((a,b)=>a.d-b.d)[0];
      info.textContent=`${lat.toFixed(6)}, ${lng.toFixed(6)}`+(near?` — أقرب قطعة: ${name(near.p)} (${near.p.farmer||''}) على بعد ${near.d<1000?Math.round(near.d)+' م':(near.d/1000).toFixed(1)+' كم'}`:'');
    });
    q('close').onclick=close;
    q('me').onclick=()=>{
      if(!navigator.geolocation){info.textContent='GPS غير مدعوم في هذا الجهاز.';return;}
      info.textContent='جارٍ تحديد الموقع...';
      navigator.geolocation.getCurrentPosition(g=>{
        if(!box.isConnected)return;
        const {latitude:lat,longitude:lng}=g.coords,acc=Math.round(g.coords.accuracy||0);
        map.setView([lat,lng],17);
        if(picking)setPick(lat,lng,acc);
        else{L.circle([lat,lng],{radius:acc,color:'#1565c0'}).addTo(map);info.textContent=`موقعك الحالي (الدقة ${acc} م).`;}
      },()=>{info.textContent='تعذر تحديد الموقع. فعّل GPS واسمح للتطبيق بالوصول إلى الموقع.';},{enableHighAccuracy:true,timeout:20000,maximumAge:0});
    };
    if(q('filter'))q('filter').onchange=()=>draw(true);
    if(q('ok'))q('ok').onclick=()=>{if(options.polygon){if(corners.length<3){info.textContent='حدد ثلاثة أركان على الأقل.';return;}options.polygon(corners,circleArea??polygonHectares(corners));close();return;}if(!picked){info.textContent='اختر موقعاً أولاً.';return;}options.pick(picked[0],picked[1],accuracy);close();};
    draw(true);
    if(picking&&options.current){setPick(options.current[0],options.current[1],'');map.setView(options.current,16);}
  }
  window.openFarmMap=openMap;

  function button(id,text,onClick){const b=document.createElement('button');b.type='button';b.id=id;b.className='btn light';b.textContent=text;b.onclick=onClick;return b;}
  function inject(){
    const view=$id('view');if(!view)return;
    if((active==='land_plots'||active==='dashboard')&&canSee('land_plots')&&!$id('openFarmMapBtn')){
      const b=button('openFarmMapBtn','🗺️ خريطة المزارع والصحة النباتية',()=>openMap());b.style.margin='0 0 12px';view.prepend(b);
    }
    const capture=$id('capturePlotGps');
    if(capture&&!$id('pickPlotOnMap')){
      capture.after(button('pickPlotOnMap','🗺️ اختيار على الخريطة',()=>{
        const form=capture.closest('form'),el=form.elements;
        openMap({current:el.gps_lat.value&&el.gps_lng.value?[Number(el.gps_lat.value),Number(el.gps_lng.value)]:null,pick:(lat,lng,acc)=>{
          el.gps_lat.value=String(lat);el.gps_lng.value=String(lng);el.gps_accuracy.value=String(acc);
          if(el.location)el.location.value=`${lat.toFixed(6)}, ${lng.toFixed(6)}`;
          $id('plotGpsStatus').textContent='تم اختيار الموقع. اضغط «حفظ» لحفظه مع القطعة.';
        }});
      }));
    }
  }
  const view=$id('view');
  if(view){new MutationObserver(inject).observe(view,{childList:true,subtree:true});inject();}
})();
