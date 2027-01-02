// إذا فشل GPS الدقيق (داخل مبنى مثلاً) نحاول مرة ثانية بموقع تقريبي، وتظهر دقته للمستخدم
(()=>{const g=typeof navigator!=='undefined'&&navigator.geolocation;if(!g||g.__farmFallback)return;const base=g.getCurrentPosition.bind(g);
  try{g.getCurrentPosition=(ok,fail,opts)=>base(ok,err=>{if(err&&err.code!==1&&opts?.enableHighAccuracy)base(ok,fail,{enableHighAccuracy:false,timeout:15000,maximumAge:120000});else fail?.(err);},opts);g.__farmFallback=true;}catch(e){console.warn(e);}})();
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

  /* ===== ألوان المؤشرات ومناطق المشاكل ===== */
  const RAMP=['#c62828','#ef6c00','#fdd835','#7cb342','#1b5e20'];
  const INDICES={ndvi:{label:'NDVI — قوة النبات',ch:0,breaks:[.2,.35,.5,.65],floor:.2,delta:.15},
    ndmi:{label:'NDMI — رطوبة النبات',ch:1,breaks:[-.05,.05,.15,.3],floor:-.05,delta:.12},
    ndre:{label:'NDRE — الكلوروفيل',ch:2,breaks:[.15,.25,.35,.45],floor:.15,delta:.1}};
  const rgb=RAMP.map(h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16)));
  const AUTO_KEY='farm_map_autoopen';
  const read=k=>{try{return localStorage.getItem(k);}catch(e){return null;}};
  const write=(k,v)=>{try{localStorage.setItem(k,v);return true;}catch(e){return false;}};
  const idxKey=p=>`fm_idx_${companyUid||''}_${p.id}`;
  const boundaryOf=p=>p.boundary?.length>2?p.boundary:circleBoundary(p);
  const shapeOf=b=>b.map(x=>`${Number(x.lat).toFixed(5)},${Number(x.lng).toFixed(5)}`).join(';');
  const memory=new Map(),viewed=new Map();
  function history(p){
    const k=idxKey(p),b=boundaryOf(p);let list=memory.get(k);
    if(!list){try{list=JSON.parse(read(k))||[];}catch(e){list=[];}if(!Array.isArray(list))list=[list];}
    memory.set(k,list);
    return b?list.filter(d=>d.shape===shapeOf(b)).sort((x,y)=>x.date.localeCompare(y.date)):[];
  }
  const saved=p=>history(p).pop()||null;
  function keep(p,d){
    const list=[...history(p).filter(x=>x.date!==d.date),d].sort((x,y)=>x.date.localeCompare(y.date)).slice(-12);
    memory.set(idxKey(p),list);
    const pack=l=>JSON.stringify(l.map(({date,bbox,image,rgb,clear,shape})=>({date,bbox,image,rgb,clear,shape})));
    if(!write(idxKey(p),pack(list)))write(idxKey(p),pack(list.slice(-2)));
  }
  /* حدود استرشادية لكل مرحلة؛ off = لا معنى لكشف الضعف (أرض عارية أو نضج طبيعي) */
  const STAGES={'تحضير الأرض':{off:true},'الزرع':{off:true},'الإنبات':{floor:.12,delta:.08},'النمو':{floor:.25},'التفريع':{floor:.35},'الإزهار':{floor:.45},'الإثمار':{floor:.4},'النضج':{off:true},'الحصاد':{off:true}};
  function stageOf(p,date){
    const v=get('field_visits').filter(v=>v.stage&&visitMatchesPlot(v,p)&&(!date||String(v.date||'')<=date)).sort((a,b)=>String(b.date||'').localeCompare(String(a.date||'')))[0];
    return v?v.stage:'';
  }
  const alertsKey=()=>`fm_idx_alerts_${companyUid||''}`;
  const readAlerts=()=>{try{return JSON.parse(read(alertsKey()))||{};}catch(e){return {};}};
  window.farmIndexAlerts=()=>Object.entries(readAlerts()).filter(([id])=>get('land_plots').some(p=>String(p.id)===id)).map(([,a])=>a);
  /* الفرق بين صورتين على البكسلات الصافية في الاثنتين */
  function compareGrids(oldD,newD,key){
    if(oldD.width!==newD.width||oldD.height!==newD.height)return null;
    const a=analyzeGrid(oldD,key),b=analyzeGrid(newD,key);if(!a||!b)return null;
    const diff=b.values.map((v,i)=>v===null||a.values[i]===null?null:v-a.values[i]),common=diff.filter(v=>v!==null).sort((x,y)=>x-y);
    if(!common.length)return null;
    return {diff,median:common[Math.floor(common.length/2)],down:Math.round(100*common.filter(v=>v<-.1).length/common.length),up:Math.round(100*common.filter(v=>v>.1).length/common.length)};
  }
  window.farmCompareGrids=compareGrids;
  async function checkDecline(p){
    const list=history(p);if(list.length<2)return;
    const [oldD,newD]=list.slice(-2);await decode(oldD);await decode(newD);
    const c=compareGrids(oldD,newD,'ndvi'),stage=stageOf(p,newD.date),all=readAlerts();
    delete all[String(p.id)];
    if(c&&!['النضج','الحصاد'].includes(stage)&&(c.median<=-.1||c.down>=15))all[String(p.id)]={name:name(p),farmer:p.farmer||'',from:oldD.date,to:newD.date,median:c.median,down:c.down};
    const a=all[String(p.id)];
    if(a)window.farmNotify(`تراجع مؤشر النبات: ${a.name}`,`تراجع ${a.down}% من المساحة بين ${a.from} و ${a.to}. تحتاج معاينة.`,`ndvi-${p.id}-${a.to}`);
    write(alertsKey(),JSON.stringify(all));
  }
  function decode(d){
    if(d.pixels)return Promise.resolve(d);
    return new Promise((resolve,reject)=>{const img=new Image();img.onload=()=>{
      const c=document.createElement('canvas');c.width=img.width;c.height=img.height;const g=c.getContext('2d');g.drawImage(img,0,0);
      d.width=img.width;d.height=img.height;d.pixels=g.getImageData(0,0,img.width,img.height).data;resolve(d);
    };img.onerror=()=>reject(new Error('صورة المؤشرات تالفة.'));img.src='data:image/png;base64,'+d.image;});
  }
  /* منطقة المشكل: 4 بكسلات متجاورة على الأقل (≈0.04 هكتار) أضعف من وسيط القطعة أو تحت الحد الأدنى */
  function analyzeGrid(d,key,stage){
    const rule=STAGES[stage]||{},base=INDICES[key],cfg={...base,delta:rule.delta&&key==='ndvi'?rule.delta:base.delta,floor:rule.floor!==undefined&&key==='ndvi'?rule.floor:base.floor},{width:w,height:h,pixels,bbox}=d,values=new Array(w*h).fill(null);
    for(let i=0;i<w*h;i++)if(pixels[i*4+3]>127)values[i]=pixels[i*4+cfg.ch]/255*1.2-.2;
    const sorted=values.filter(v=>v!==null).sort((a,b)=>a-b);
    if(!sorted.length)return null;
    const median=sorted[Math.floor(sorted.length/2)],limit=median<cfg.floor?median-cfg.delta:Math.max(cfg.floor,median-cfg.delta); // أرض عارية: تُظهر الفروق فقط، لا القطعة كلها
    const bad=values.map(v=>!rule.off&&v!==null&&v<limit),seen=new Array(w*h).fill(false),zones=[];
    const pixelHa=((bbox[2]-bbox[0])*111320*Math.cos(bbox[1]*Math.PI/180)/w)*((bbox[3]-bbox[1])*111320/h)/10000;
    for(let start=0;start<w*h;start++){
      if(!bad[start]||seen[start])continue;
      const stack=[start],cells=[];seen[start]=true;
      while(stack.length){const i=stack.pop();cells.push(i);const x=i%w,y=Math.floor(i/w);
        for(const [nx,ny] of [[x-1,y],[x+1,y],[x,y-1],[x,y+1]]){const n=ny*w+nx;if(nx>=0&&ny>=0&&nx<w&&ny<h&&bad[n]&&!seen[n]){seen[n]=true;stack.push(n);}}}
      if(cells.length<4)continue;
      const cx=cells.reduce((s,i)=>s+i%w+.5,0)/cells.length/w,cy=cells.reduce((s,i)=>s+Math.floor(i/w)+.5,0)/cells.length/h;
      const side=(cy<.4?'شمال':cy>.6?'جنوب':'')+(cx>.6?' شرق':cx<.4?' غرب':'');
      zones.push({lat:bbox[3]-cy*(bbox[3]-bbox[1]),lng:bbox[0]+cx*(bbox[2]-bbox[0]),areaHa:cells.length*pixelHa,side:side.trim()||'الوسط',mean:cells.reduce((s,i)=>s+values[i],0)/cells.length,cells:cells.length,idx:cells});
    }
    zones.sort((a,b)=>b.cells-a.cells);
    return {limit:rule.off?-Infinity:limit,values,median,zones,badPercent:Math.round(100*bad.filter(Boolean).length/sorted.length),coverage:sorted.length};
  }
  window.farmAnalyzeGrid=analyzeGrid;
  /* حدود المنطقة = أضلاع البكسلات التي لا يجاورها بكسل من نفس المنطقة */
  function zoneOutline(d,cells){
    const {width:w,height:h,bbox}=d,set=new Set(cells),out=[];
    const pt=(x,y)=>[bbox[3]-y/h*(bbox[3]-bbox[1]),bbox[0]+x/w*(bbox[2]-bbox[0])];
    for(const i of cells){const x=i%w,y=Math.floor(i/w);
      if(x===0||!set.has(i-1))out.push([pt(x,y),pt(x,y+1)]);
      if(x===w-1||!set.has(i+1))out.push([pt(x+1,y),pt(x+1,y+1)]);
      if(!set.has(i-w))out.push([pt(x,y),pt(x+1,y)]);
      if(!set.has(i+w))out.push([pt(x,y+1),pt(x+1,y+1)]);
    }
    return out;
  }
  window.farmZoneOutline=zoneOutline;
  function surface(d,boundary){
    const scale=Math.max(8,Math.floor(640/Math.max(d.width,d.height))),c=document.createElement('canvas');
    c.width=d.width*scale;c.height=d.height*scale;const g=c.getContext('2d'),[w,s,e,n]=d.bbox;
    const points=boundary.map(p=>[(p.lng-w)/(e-w)*c.width,(n-p.lat)/(n-s)*c.height]);
    g.beginPath();points.forEach(([x,y],i)=>i?g.lineTo(x,y):g.moveTo(x,y));g.closePath();g.clip();
    return {c,g,scale,points};
  }
  const inside=(x,y,pts)=>pts.reduce((r,[xi,yi],i)=>{const [xj,yj]=pts[(i+pts.length-1)%pts.length];return (yi>y)!==(yj>y)&&x<(xj-xi)*(y-yi)/(yj-yi)+xi?!r:r;},false);
  function colorImage(d,key,values,boundary,limit){
    const {width:w,height:h}=d,{c,g,scale,points}=surface(d,boundary),breaks=INDICES[key].breaks;
    const stops=[breaks[0]-.1,(breaks[0]+breaks[1])/2,(breaks[1]+breaks[2])/2,(breaks[2]+breaks[3])/2,breaks[3]+.1];
    // مد القيم إلى البكسلات خارج الحدود فقط حتى يصل اللون إلى حافة القطعة (الغيوم داخلها تبقى شفافة)
    const full=values.map((v,i)=>{if(v!==null||inside((i%w+.5)*scale,(Math.floor(i/w)+.5)*scale,points))return v;
      const near=[];for(const dy of [-1,0,1])for(const dx of [-1,0,1]){const x=i%w+dx,y=Math.floor(i/w)+dy;if(x>=0&&y>=0&&x<w&&y<h&&values[y*w+x]!==null)near.push(values[y*w+x]);}
      return near.length?near.reduce((a,b)=>a+b,0)/near.length:null;});
    const out=g.createImageData(c.width,c.height);
    for(let y=0;y<c.height;y++)for(let x=0;x<c.width;x++){
      if(full[Math.floor(y/scale)*w+Math.floor(x/scale)]===null)continue;
      const fx=(x+.5)/scale-.5,fy=(y+.5)/scale-.5,x0=Math.floor(fx),y0=Math.floor(fy);let sum=0,weight=0;
      for(const [cx,cy] of [[x0,y0],[x0+1,y0],[x0,y0+1],[x0+1,y0+1]]){
        if(cx<0||cy<0||cx>=w||cy>=h)continue;const v=full[cy*w+cx];if(v===null)continue;
        const k=(1-Math.abs(fx-cx))*(1-Math.abs(fy-cy));sum+=v*k;weight+=k;}
      if(!weight)continue;const v=sum/weight;
      if(limit!==undefined){if(v>=limit)continue;const gap=limit-v,color=gap<.05?[255,214,0]:gap<.12?[255,128,0]:[214,0,0];out.data.set([...color,255],(y*c.width+x)*4);continue;}let j=0;while(j<3&&v>stops[j+1])j++;
      const t=Math.min(1,Math.max(0,(v-stops[j])/(stops[j+1]-stops[j]))),o=(y*c.width+x)*4;
      for(let k=0;k<3;k++)out.data[o+k]=rgb[j][k]+(rgb[j+1][k]-rgb[j][k])*t;out.data[o+3]=255;
    }
    const layer=document.createElement('canvas');layer.width=c.width;layer.height=c.height;layer.getContext('2d').putImageData(out,0,0);g.drawImage(layer,0,0);
    return c.toDataURL();
  }
  function trueColorImage(d,boundary){
    return new Promise((resolve,reject)=>{const img=new Image();img.onload=()=>{const {c,g}=surface(d,boundary);g.imageSmoothingQuality='high';g.drawImage(img,0,0,c.width,c.height);resolve(c.toDataURL());};img.onerror=()=>reject(new Error('صورة تالفة'));img.src='data:image/png;base64,'+d.rgb;});
  }
  const ageText=date=>{const n=Math.round((Date.parse(localToday())-Date.parse(date))/86400000);return n<=0?'اليوم':n===1?'أمس':`قبل ${n} يوم`;};
  async function fetchIndices(p,before,viewOnly){
    const boundary=boundaryOf(p);
    if(!boundary)throw new Error('لا توجد حدود: أدخل المساحة بالهكتار أو ارسم الحدود.');
    const user=window.firebaseAuth?.currentUser;
    if(!user)throw new Error('يجب تسجيل الدخول أولاً.');
    const response=await fetch(satelliteUrl,{method:'POST',headers:{Authorization:'Bearer '+await user.getIdToken(),'Content-Type':'application/json'},body:JSON.stringify({mode:'map',before,plot:{id:p.id},geometry:toGeoJSON(boundary)})});
    const r=await response.json().catch(()=>({}));
    if(!response.ok||!r.ok)throw new Error(r.error||`فشل التحليل (HTTP ${response.status}).`);
    if(!r.image)throw new Error('خدمة التحليل لم تُحدّث بعد: أعد نشر diagnosis-worker.');
    const d={date:r.acquisitionDate,bbox:r.bbox,image:r.image,rgb:r.rgb,clear:r.clearPercent,shape:shapeOf(boundary)};
    if(before&&d.date>=before)throw new Error('خدمة التحليل لم تُحدّث بعد: أعد نشر diagnosis-worker.');
    keep(p,d);if(!viewOnly)await checkDecline(p);
    return d;
  }

  /* إشعارات الهاتف: إضافة Capacitor داخل APK، وإشعارات المتصفح خارجه */
  const nativeNotes=()=>window.Capacitor?.isNativePlatform?.()?window.Capacitor.Plugins?.LocalNotifications:null;
  window.farmNotify=async(title,body,key)=>{
    try{
      const native=nativeNotes();
      if(native){
        if((await native.checkPermissions()).display!=='granted')return false;
        const id=[...String(key||title+body)].reduce((h,c)=>(h*31+c.charCodeAt(0))|0,7)&0x7fffffff;
        await native.schedule({notifications:[{id,title,body}]});return true;
      }
      if(!('Notification'in window)||Notification.permission!=='granted')return false;
      const reg=await navigator.serviceWorker?.getRegistration?.();
      reg?await reg.showNotification(title,{body,tag:key}):new Notification(title,{body,tag:key});return true;
    }catch(e){console.warn('Notification failed',e);return false;}
  };
  window.farmEnablePermissions=async()=>{
    let notes=false;
    try{
      const native=nativeNotes();
      if(native)notes=(await native.requestPermissions()).display==='granted';
      else if('Notification'in window)notes=(await Notification.requestPermission())==='granted';
    }catch(e){console.warn(e);}
    const gps=await new Promise(done=>navigator.geolocation?navigator.geolocation.getCurrentPosition(()=>done(true),()=>done(false),{timeout:15000}):done(false));
    if(notes)await window.farmNotify('التسيير الفلاحي','تم تفعيل التنبيهات على هذا الهاتف ✅','farm-test');
    alert(`التنبيهات: ${notes?'مفعلة ✅':'غير مفعلة ❌'}\nالموقع GPS: ${gps?'مفعل ✅':'غير مفعل ❌'}${notes&&gps?'':'\nإن رفضت سابقاً: إعدادات الهاتف ← التطبيقات ← التسيير الفلاحي ← الأذونات.'}`);
  };

  /* متابعة المناطق: القمر يفتح الحالة، والزيارة الميدانية (المتزامنة بين الأجهزة) تثبتها */
  const CAUSES=['نقص السقي','نقص التغذية','مرض أو حشرات','ملوحة التربة','أعشاب ضارة','سبب آخر'];
  const metres=(a,b)=>Math.hypot((a.lat-b.lat)*111320,(a.lng-b.lng)*111320*Math.cos(a.lat*Math.PI/180));
  function fieldReports(p){
    const out=[];
    for(const v of get('field_visits').filter(v=>visitMatchesPlot(v,p)))
      for(const m of String(v.problems||'').matchAll(/#SAT (\d{4}-\d\d-\d\d) @(-?[\d.]+),(-?[\d.]+) \| النتيجة: (مؤكد|إنذار خاطئ)(?: \| السبب: ([^\n|]+))?/g))
        out.push({image:m[1],lat:Number(m[2]),lng:Number(m[3]),real:m[4]==='مؤكد',cause:(m[5]||'').trim(),date:String(v.date||'')});
    return out.sort((a,b)=>b.date.localeCompare(a.date));
  }
  function valueAt(d,r,point){
    const x=Math.floor((point.lng-d.bbox[0])/(d.bbox[2]-d.bbox[0])*d.width),y=Math.floor((d.bbox[3]-point.lat)/(d.bbox[3]-d.bbox[1])*d.height);
    return x>=0&&y>=0&&x<d.width&&y<d.height?r.values[y*d.width+x]:null;
  }
  /* الحالة: جديدة، مؤكدة (مع تطورها في الصور اللاحقة)، أو إنذار خاطئ */
  function matchCases(zones,reports,latest){
    const used=new Set();
    const cases=zones.map(z=>{const i=reports.findIndex((r,i)=>!used.has(i)&&metres(z,r)<=40);if(i<0)return {...z,report:null};
      reports.forEach((r,j)=>{if(metres(z,r)<=40)used.add(j);});return {...z,report:reports[i]};});
    reports.forEach((r,i)=>{if(!used.has(i)&&r.real&&latest&&!cases.some(c=>c.report&&metres(c,r)<=40))cases.push({lat:r.lat,lng:r.lng,report:r,gone:true});});
    return cases.filter(c=>!(c.report&&!c.report.real&&latest&&Date.parse(latest)-Date.parse(c.report.date)>30*86400000));
  }
  window.farmMatchCases=matchCases;window.farmFieldReports=fieldReports;
  async function plotCases(p){
    const d=saved(p);if(!d)return [];
    await decode(d);const r=analyzeGrid(d,'ndvi',stageOf(p,d.date));if(!r)return [];
    const out=[];
    for(const c of matchCases(r.zones.slice(0,5),fieldReports(p),d.date)){
      let trend='';
      if(c.report?.real){
        const old=history(p).find(x=>x.date===c.report.image);
        if(d.date<=c.report.image)trend='بانتظار صورة أحدث';
        else if(old){await decode(old);const o=analyzeGrid(old,'ndvi'),a=o&&valueAt(old,o,c),b=valueAt(d,r,c);
          if(a!==null&&b!==null)trend=b-a>.05?'📈 تحسنت':b-a<-.05?'📉 ساءت':'➖ لم تتغير';}
        else trend=c.gone?'📈 لم تعد ضعيفة':'➖ ما زالت ضعيفة';
      }
      out.push({...c,plot:p,date:d.date,trend});
    }
    return out;
  }
  async function notifyCases(p){
    const open=(await plotCases(p)).filter(c=>!c.report),d=saved(p),key='fm_case_n_'+p.id;
    if(!open.length||!d||read(key)===d.date)return;
    if(await window.farmNotify(`🚨 قطعة تحتاج معاينة: ${p.plot_code||name(p)}`,`${p.farmer||''}: ${open.length} منطقة ضعيفة في صورة ${d.date}`,`case-${p.id}-${d.date}`))write(key,d.date);
  }
  const caseControls=c=>{
    const tag=`#SAT ${c.date} @${c.lat.toFixed(6)},${c.lng.toFixed(6)}`;
    return `<span class="case"><select>${CAUSES.map(x=>`<option>${x}</option>`).join('')}</select> <button type="button" data-case="${esc(c.plot.id)}" data-tag="${esc(tag)}" data-real="1">✅ المشكل موجود</button> <button type="button" data-case="${esc(c.plot.id)}" data-tag="${esc(tag)}">❌ إنذار خاطئ</button></span>`;
  };

  const style=document.createElement('style');
  style.textContent='.fm-map{position:fixed;inset:0;z-index:100000;display:flex;flex-direction:column;background:#fff;color:#1b2b20;direction:rtl;padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom)}'
   +'.fm-map .bar{display:flex;flex-wrap:wrap;gap:6px;padding:8px;align-items:center}.fm-map button,.fm-map select{padding:8px 10px;border:1px solid #b8c9bd;border-radius:8px;background:#fff;color:#1b2b20;font:inherit}'
   +'.fm-map button.on{background:#2e7d32;color:#fff}.fm-map .canvas{flex:1;min-height:0;direction:ltr}.fm-map .info{padding:8px;font-size:14px}.fm-map .leaflet-popup-content{direction:rtl;text-align:right}'
   +'.fm-map .legend{display:flex;flex-wrap:wrap;gap:10px;padding:4px 8px;font-size:12px}.fm-map .legend i{display:inline-block;width:14px;height:14px;border-radius:3px;margin-inline-end:4px;vertical-align:middle}'
   +'.fm-map .list:has(.chart){max-height:52vh!important}.fm-map .list{max-height:24vh;overflow:auto;padding:0 8px}.fm-map .list button{display:flex;justify-content:space-between;gap:8px;width:100%;margin-bottom:4px;text-align:right}.fm-map .list b{color:#c62828}'
   +'.fm-map .fm-label{direction:rtl;text-align:center;line-height:1.2;padding:2px 6px;font-size:12px;border:0;background:rgba(255,255,255,.92);transform-origin:center}.fm-label b{display:block;font-size:13px}.fm-label::before{display:none}.fm-map.far .fm-label span{display:none}'
   +'.fm-map input[type=search],.fm-map input[type=date]{padding:6px 8px;border:1px solid #b8c9bd;border-radius:8px;font:inherit;font-size:13px;max-width:11em}.fm-map [hidden]{display:none!important}'
   +'.fm-map .item{border:1px solid #ddd;border-inline-start:5px solid #c62828;border-radius:8px;padding:6px;margin-bottom:6px;font-size:13px}.fm-map .item.r1{border-inline-start-color:#2e7d32}.fm-map .item.r2{border-inline-start-color:#90a4ae}.fm-map .case{display:flex;flex-wrap:wrap;gap:4px;margin-top:4px}.fm-map .case button,.fm-map .case select{width:auto;font-size:12px;padding:4px 6px}'
   +'.fm-map .m{display:none}'
   +'@media(max-width:700px){.fm-map .m{display:inline-block}.fm-map .bar{gap:4px;padding:4px;flex:none}.fm-map button,.fm-map select{padding:6px 8px;font-size:13px}'
   +'.fm-map .bar:first-child select,.fm-map .bar+.bar,.fm-map .legend,.fm-map .list{display:none}'
   +'.fm-map.tools .bar:first-child select{display:block}.fm-map.tools .bar+.bar,.fm-map.tools .legend{display:flex}.fm-map.tools .legend{font-size:11px;gap:6px}'
   +'.fm-map.sheet .list,.fm-map .list:has(.back){display:block;max-height:40vh}.fm-map .list button{flex-wrap:wrap;font-size:12px}'
   +'.fm-map .info{padding:3px 8px;font-size:12px}.fm-map .info:empty{display:none}.fm-date{font-size:10px;padding:2px 4px}'
   +'.fm-map .leaflet-popup-content{max-height:38vh;overflow:auto;font-size:12px;margin:8px 10px;width:220px!important}}'
   +'@media(max-width:700px){.fm-map .bar:first-child{flex-wrap:nowrap;padding:6px}.fm-map .bar:first-child>button{min-width:42px;height:42px;padding:0;flex:none;font-size:0}.fm-map .bar:first-child>button::before{font-size:20px}.fm-map [data-a="close"]::before{content:"✕"}.fm-map [data-a="me"]::before{content:"📍"}.fm-map [data-a="cases"]::before{content:"🚨"}.fm-map [data-a="tools"]::before{content:"☰"}.fm-map [data-a="sheet"]::before{content:"📋"}.fm-map [data-a="perm"]::before{content:"🔔"}.fm-map [data-a="latest"]::before{content:"↩"}.fm-map [data-a="ok"]::before{content:"✔"}.fm-map .bar:first-child input[type=search]{flex:1;min-width:0;height:42px;max-width:none}.fm-map .when,.fm-map [data-a="sheet"],.fm-map [data-a="perm"],.fm-map [data-a="latest"]{display:none}.fm-map.tools .bar:first-child{flex-wrap:wrap}.fm-map.tools .when,.fm-map.tools [data-a="sheet"],.fm-map.tools [data-a="perm"],.fm-map.tools [data-a="latest"]{display:inline-block}}'
   +'.fm-zone{background:#c62828;color:#fff;border:2px solid #fff;border-radius:50%;text-align:center;line-height:18px;font-weight:700}.fm-map table{width:100%;font-size:12px;border-collapse:collapse}.fm-map td,.fm-map th{padding:2px 4px;border-bottom:1px solid #ddd}.fm-date{direction:rtl;text-align:center;font-size:12px;font-weight:700}';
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
      +(saved(p)?`<br>📅 أحدث صورة: ${esc(saved(p).date)}`:'')
      +`<br><button type="button" class="btn" data-indices="${esc(p.id)}">🎨 إظهار ألوان المؤشرات ومناطق المشاكل</button>`
      +`<br><button type="button" class="btn" data-weather="${esc(p.id)}">💧 السقي والطقس</button>`
      +`<br><button type="button" class="btn" data-trend="${esc(p.id)}">📈 المنحنيات البيانية</button>`
      +`<br><button type="button" class="btn" data-compare="${esc(p.id)}">📅 مقارنة بين تاريخين</button>`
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
    box.innerHTML=`<div class="bar"><button type="button" data-a="close">✕ إغلاق</button><button type="button" data-a="me">📍 موقعي</button>${picking?'':'<input type="search" data-a="search" list="fm-plots" placeholder="🔎 رقم القطعة أو الفلاح"><datalist id="fm-plots"></datalist><label class="when">📅 <input type="date" data-a="date"></label><button type="button" data-a="latest" hidden>↩ الأحدث</button><button type="button" data-a="cases">🚨 المتابعة</button><button type="button" class="m" data-a="tools">☰ الأدوات</button><button type="button" class="m" data-a="sheet">📋 القطع</button><button type="button" data-a="perm">🔔 الأذونات</button>'}
      ${picking?'<button type="button" data-a="ok">✔ تأكيد الموقع</button>':`<select data-a="filter"><option value="">كل القطع</option><option value="سيء">🔴 حالة سيئة</option><option value="متوسط">🟠 متوسطة</option><option value="جيد">🟢 جيدة</option><option value="overdue">⏰ بدون معاينة منذ ${OVERDUE_DAYS} يوماً</option></select>`}
      ${canPlace?'<select data-a="place"><option value="">تحديد/تغيير موقع قطعة…</option></select>':''}</div>
      ${picking?'':`<div class="bar"><select data-a="layer"><option value="">ألوان المعاينة الميدانية</option><option value="rgb">الصورة الحقيقية (Sentinel-2)</option>${Object.entries(INDICES).map(([k,v])=>`<option value="${k}">${v.label}</option>`).join('')}</select><button type="button" data-a="refresh">🛰️ تحديث المؤشرات</button><button type="button" data-a="tour">🚶 جولة المعاينة</button><label>الشفافية <input type="range" data-a="opacity" min="30" max="100" value="90"></label><label><input type="checkbox" data-a="auto"> فتح الخريطة عند التشغيل</label></div><div class="legend"></div>`}
      <div class="canvas"></div>${picking?'':'<div class="list"></div>'}<div class="info">${picking?'اضغط على الخريطة لوضع موقع القطعة.':'اضغط على قطعة لعرض حالتها، أو على أي مكان لمعرفة أقرب قطعة.'}</div>`;
    document.body.appendChild(box);
    const info=box.querySelector('.info'),q=a=>box.querySelector(`[data-a="${a}"]`);
    const map=L.map(box.querySelector('.canvas')).setView(ALGERIA,6);
    const satellite=L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',{maxZoom:19,crossOrigin:true,attribution:'Tiles © Esri, Maxar, Earthstar Geographics'}).addTo(map);
    const streets=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,crossOrigin:true,attribution:'© OpenStreetMap contributors'});
    L.control.layers({'قمر صناعي':satellite,'خريطة':streets}).addTo(map);
    map.on('zoomend',()=>box.classList.toggle('far',map.getZoom()<15));
    map.createPane('fmIndex').style.zIndex=350;
    const markers=L.layerGroup().addTo(map);
    let drawId=0,viewDate='',fitted=false,tourZones=[],watch=null,busy=false;
    /* تجديد تلقائي ما دامت الخريطة مفتوحة */
    function autoRefresh(event,maxAge=6*3600000){
      if(!box.isConnected){clearInterval(timer);document.removeEventListener('visibilitychange',autoRefresh);window.removeEventListener?.('online',autoRefresh);return;}
      if(picking||busy||document.hidden||navigator.onLine===false||!window.firebaseAuth?.currentUser||viewDate||box.querySelector('.list .back'))return;
      const checked=p=>Number(read('fm_idx_checked_'+p.id)||0);
      const stale=visiblePlots().filter(boundaryOf).filter(p=>Date.now()-checked(p)>maxAge).sort((a,b)=>checked(a)-checked(b)).slice(0,10);
      if(stale.length)refresh(stale,true);
    }
    const timer=picking?0:setInterval(autoRefresh,15*60000);
    if(!picking){document.addEventListener('visibilitychange',autoRefresh);window.addEventListener?.('online',autoRefresh);}
    const panel=(title,html)=>{const el=box.querySelector('.list');el.innerHTML=`<p><b>${esc(title)}</b> <button type="button" class="back">✕ رجوع</button></p>${html}`;el.querySelector('.back').onclick=()=>draw(false);drawId++;map.invalidateSize();return el;};
    /* احتياج السقي = التبخر المرجعي × معامل المرحلة − المطر (تقدير) */
    async function showWeather(p){
      drawId++;info.textContent='⏳ جارٍ جلب توقعات 7 أيام...';
      try{
        const res=await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${Number(p.gps_lat)}&longitude=${Number(p.gps_lng)}&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,wind_speed_10m_max,et0_fao_evapotranspiration&forecast_days=7&timezone=auto`);
        const d=(await res.json()).daily;if(!res.ok||!d)throw new Error();
        const stage=stageOf(p),kc={'الزرع':.4,'الإنبات':.4,'النمو':.75,'التفريع':.9,'الإزهار':1.15,'الإثمار':1.05,'النضج':.6}[stage]||1;
        let total=0;
        const rows=d.time.map((day,i)=>{
          const need=Math.max(0,d.et0_fao_evapotranspiration[i]*kc-d.precipitation_sum[i]);total+=need;
          const warn=[d.temperature_2m_min[i]<=2?'❄️ خطر صقيع':'',d.temperature_2m_max[i]>=40?'🔥 حرارة شديدة':'',d.wind_speed_10m_max[i]>=40?'🌪️ رياح قوية: أجّل الرش':''].filter(Boolean).join(' ');
          return `<tr><td>${day.slice(5)}</td><td>${Math.round(d.temperature_2m_min[i])}° / ${Math.round(d.temperature_2m_max[i])}°</td><td>${d.precipitation_sum[i]} مم</td><td>${need.toFixed(1)} مم</td><td>${warn}</td></tr>`;
        }).join('');
        const ha=areaHa(p),volume=Number.isFinite(ha)?` ≈ <b>${Math.round(total*ha*10)} م³</b> لـ ${ha} هكتار`:'';
        panel(`${name(p)} — السقي والطقس`,`<p>احتياج 7 أيام: <b>${total.toFixed(0)} مم</b>${volume} (معامل ${kc}، ${esc(stage||'مرحلة غير محددة')})</p><table><tr><th>اليوم</th><th>الحرارة</th><th>المطر</th><th>الاحتياج</th><th>تنبيه</th></tr>${rows}</table><small>تقدير لا يحسب رطوبة التربة ولا ضياع نظام السقي. المصدر: Open-Meteo</small>`);
        info.textContent='';
      }catch(e){info.textContent='تعذر جلب الطقس. تحقق من الاتصال.';}
    }
    async function satelliteSeries(p){
      try{
        const user=window.firebaseAuth?.currentUser,boundary=boundaryOf(p);
        if(user&&boundary){
          const res=await fetch(satelliteUrl,{method:'POST',headers:{Authorization:'Bearer '+await user.getIdToken(),'Content-Type':'application/json'},body:JSON.stringify({mode:'series',plot:{id:p.id},geometry:toGeoJSON(boundary)})});
          const r=await res.json();if(res.ok&&r.series)return {rows:r.series,note:''};
        }
      }catch(e){}
      const rows=[];
      for(const d of history(p)){try{await decode(d);const row={date:d.date};for(const k of Object.keys(INDICES)){const r=analyzeGrid(d,k);if(r)row[k]=r.median;}rows.push(row);}catch(e){}}
      return {rows,note:'تعذر جلب السلسلة الكاملة، فالمعروض من الصور المحفوظة على الجهاز فقط (تأكد من نشر diagnosis-worker).'};
    }
    async function weatherSeries(p){
      const res=await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${Number(p.gps_lat)}&longitude=${Number(p.gps_lng)}&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,et0_fao_evapotranspiration&past_days=92&forecast_days=1&timezone=auto`);
      const d=(await res.json()).daily;if(!res.ok||!d)throw new Error('weather');
      return d.time.map((date,i)=>({date,tmax:d.temperature_2m_max[i],tmin:d.temperature_2m_min[i],rain:d.precipitation_sum[i],et0:d.et0_fao_evapotranspiration[i]}));
    }
    const METRICS={veg:{label:'🌿 الغطاء النباتي والكلوروفيل والرطوبة',lines:[['ndvi','الغطاء NDVI','#2e7d32'],['ndre','الكلوروفيل NDRE','#8e24aa'],['ndmi','الرطوبة NDMI','#1565c0']]},
      temp:{label:'🌡️ درجات الحرارة (°م)',weather:true,lines:[['tmax','العظمى','#c62828'],['tmin','الصغرى','#1565c0']]},
      rain:{label:'🌧️ الأمطار (مم)',weather:true,lines:[['rain','المطر','#1565c0']]},
      et0:{label:'💧 التبخر المرجعي ET0 (مم)',weather:true,lines:[['et0','ET0','#ef6c00']]}};
    function lineChart(rows,lines){
      const values=rows.flatMap(r=>lines.map(l=>r[l[0]])).filter(Number.isFinite);
      if(!values.length)return '<p>لا توجد بيانات كافية.</p>';
      const lo=Math.min(0,...values),hi=Math.max(...values,lo+.1),t0=Date.parse(rows[0].date),span=Date.parse(rows[rows.length-1].date)-t0||1;
      const x=r=>36+(Date.parse(r.date)-t0)/span*310,y=v=>150-(v-lo)/(hi-lo)*135,fmt=v=>hi>2?Math.round(v):v.toFixed(2);
      const grid=[0,.5,1].map(f=>{const v=lo+(hi-lo)*f;return `<line x1="36" x2="346" y1="${y(v)}" y2="${y(v)}" stroke="#ddd"/><text x="32" y="${y(v)+3}" font-size="10" text-anchor="end">${fmt(v)}</text>`;}).join('');
      const dates=[rows[0],rows[Math.floor(rows.length/2)],rows[rows.length-1]].map(r=>`<text x="${x(r)}" y="166" font-size="10" text-anchor="middle">${r.date.slice(5)}</text>`).join('');
      const paths=lines.map(([k,,color])=>{const pts=rows.filter(r=>Number.isFinite(r[k]));return `<polyline fill="none" stroke="${color}" stroke-width="2" points="${pts.map(r=>x(r)+','+y(r[k])).join(' ')}"/>`+(pts.length<30?pts.map(r=>`<circle cx="${x(r)}" cy="${y(r[k])}" r="3" fill="${color}"><title>${r.date}: ${r[k].toFixed(2)}</title></circle>`).join(''):'');}).join('');
      const last=lines.map(([k,label,color])=>{const r=[...rows].reverse().find(r=>Number.isFinite(r[k]));return r?`<span style="color:${color}">● ${label}: <b style="color:${color}">${r[k].toFixed(2)}</b></span>`:'';}).join(' &nbsp; ');
      return `<svg viewBox="0 0 360 172" style="width:100%;max-width:640px;direction:ltr">${grid}${paths}${dates}</svg><p>${last}</p>`;
    }
    async function showTrend(p){
      const el=panel(`${name(p)} — المنحنيات (3 أشهر)`,`<select class="metric">${Object.entries(METRICS).map(([k,m])=>`<option value="${k}">${m.label}</option>`).join('')}</select><div class="chart">⏳</div>`);
      const select=el.querySelector('.metric'),chart=el.querySelector('.chart'),cache={};
      const show=async()=>{
        const metric=METRICS[select.value],kind=metric.weather?'weather':'veg';chart.textContent='⏳ جارٍ الجلب...';
        try{
          cache[kind]=cache[kind]||(metric.weather?{rows:await weatherSeries(p),note:''}:await satelliteSeries(p));
          if(METRICS[select.value]!==metric||!chart.isConnected)return;
          chart.innerHTML=lineChart(cache[kind].rows,metric.lines)+(cache[kind].note?`<small>${cache[kind].note}</small>`:'');
        }catch(e){chart.textContent='تعذر جلب البيانات. تحقق من الاتصال.';}
      };
      select.onchange=show;await show();
    }
    /* جولة المعاينة: المسافة والاتجاه إلى أقرب منطقة ضعيفة */
    function toggleTour(){
      const button=q('tour');
      if(watch!==null){navigator.geolocation.clearWatch(watch);watch=null;button.textContent='🚶 جولة المعاينة';info.textContent='';return;}
      if(!navigator.geolocation||!tourZones.length){info.textContent='لا توجد مناطق ضعيفة محددة للجولة.';return;}
      button.textContent='⏹ إنهاء الجولة';let me=null;
      watch=navigator.geolocation.watchPosition(pos=>{
        if(!box.isConnected){navigator.geolocation.clearWatch(watch);return;}
        const at=[pos.coords.latitude,pos.coords.longitude];
        me?me.setLatLng(at):me=L.circleMarker(at,{radius:8,color:'#fff',weight:3,fillColor:'#1565c0',fillOpacity:1}).addTo(map);
        const z=tourZones.map(z=>({...z,m:map.distance(at,[z.lat,z.lng])})).sort((a,b)=>a.m-b.m)[0];if(!z)return;
        const dy=z.lat-at[0],dx=(z.lng-at[1])*Math.cos(at[0]*Math.PI/180),dirs=['شرق','شمال شرق','شمال','شمال غرب','غرب','جنوب غرب','جنوب','جنوب شرق'];
        const dir=dirs[(Math.round(Math.atan2(dy,dx)/(Math.PI/4))+8)%8];
        info.textContent=z.m<15?`✅ وصلت: ${z.plot} — منطقة ${z.n}`:`🎯 ${z.plot} — منطقة ${z.n}: ${Math.round(z.m)} م نحو ${dir} (دقة GPS ±${Math.round(pos.coords.accuracy)} م)`;
      },()=>{info.textContent='تعذر تحديد موقعك. فعّل GPS.';},{enableHighAccuracy:true});
    }
    if(!picking){
      q('layer').value=[...Object.keys(INDICES),'rgb'].find(k=>k===read('farm_map_layer_v3'))??'rgb';
      q('auto').checked=read(AUTO_KEY)!=='0';q('auto').onchange=()=>write(AUTO_KEY,q('auto').checked?'1':'0');
    }
    const visiblePlots=()=>get('land_plots').filter(hasGps).filter(p=>plotInRegion(p,region.value)).filter(p=>{const f=q('filter')?.value||'',h=health(p);return f==='overdue'?h.overdue:!f||h.status===f;});
    function legend(key){
      const el=box.querySelector('.legend');if(!el)return;
      const chip=(color,text)=>`<span><i style="background:${color}"></i>${text}</span>`;
      if(key==='rgb'){el.innerHTML='<span>الألوان الطبيعية. الحدود الحمراء = مناطق ضعيفة حسب NDVI.</span>';return;}
      if(!key){el.innerHTML=Object.entries(COLORS).map(([k,c])=>chip(c,k==='none'?'غير محددة':k)).join('');return;}
      const b=INDICES[key].breaks;
      el.innerHTML=RAMP.map((c,i)=>chip(c,i===0?`أقل من ${b[0]}`:i===4?`${b[3]} فأكثر`:`${b[i-1]} – ${b[i]}`)).join('')+'<span>الأرقام الحمراء = مناطق تحتاج معاينة (القيم المنخفضة طبيعية عند الزرع والإنبات)</span>';
    }
    async function paintIndices(plots,key,id){
      const list=box.querySelector('.list');list.innerHTML='';
      if(!key)return;
      const rows=[];tourZones=[];
      for(const p of plots){
        const d=viewDate?viewed.get(p.id+'|'+viewDate):saved(p);if(!d)continue;
        const index=key==='rgb'?'ndvi':key;
        let r,url;try{await decode(d);r=analyzeGrid(d,index,stageOf(p,d.date));if(!r)continue;url=key==='rgb'?(d.rgb?await trueColorImage(d,boundaryOf(p)):null):colorImage(d,key,r.values,boundaryOf(p),r.limit);}catch(e){continue;}
        if(id!==drawId||!box.isConnected)return;
        if(!r)continue;
        const bounds=[[d.bbox[1],d.bbox[0]],[d.bbox[3],d.bbox[2]]];
        if(url)L.imageOverlay(url,bounds,{pane:'fmIndex',opacity:Number(q('opacity').value)/100}).addTo(markers);
        r.zones.slice(0,5).forEach((z,i)=>tourZones.push({lat:z.lat,lng:z.lng,n:i+1,plot:name(p)}));
        r.zones.slice(0,5).forEach(z=>{const lines=zoneOutline(d,z.idx);L.polyline(lines,{color:'#fff',weight:6,interactive:false}).addTo(markers);L.polyline(lines,{color:'#7f0000',weight:3,interactive:false}).addTo(markers);});
        r.zones.slice(0,5).forEach((z,i)=>L.marker([z.lat,z.lng],{icon:L.divIcon({className:'fm-zone',html:String(i+1),iconSize:[22,22]})})
          .bindPopup(`<b>${esc(name(p))} — منطقة ${i+1}</b><br>الجهة: ${z.side}<br>المساحة التقريبية: ${z.areaHa.toFixed(2)} هكتار<br>متوسط ${key.toUpperCase()}: ${z.mean.toFixed(2)} (وسيط القطعة ${r.median.toFixed(2)})<br>تاريخ الصورة: ${d.date}<br>${caseControls({plot:p,date:d.date,lat:z.lat,lng:z.lng})}<br><a href="https://www.google.com/maps/dir/?api=1&destination=${z.lat},${z.lng}" target="_blank" rel="noopener">🧭 الطريق إلى المنطقة</a>`).addTo(markers));
        rows.push({p,r,d,bounds});
      }
      rows.sort((a,b)=>b.r.badPercent-a.r.badPercent).forEach(x=>{
        const b=document.createElement('button');b.type='button';
        b.innerHTML=`<span>${esc(name(x.p))} — صورة ${esc(x.d.date)}</span><span>وسيط ${x.r.median.toFixed(2)} | ${esc(stageOf(x.p,x.d.date)||'مرحلة غير محددة')} | <b>${x.r.badPercent}% ضعيف</b> | ${x.r.zones.length} منطقة</span>`;
        b.onclick=()=>map.fitBounds(x.bounds,{maxZoom:18});list.appendChild(b);
      });
      if(rows.length&&!fitted){fitted=true;map.invalidateSize();map.fitBounds(rows.flatMap(x=>x.bounds),{padding:[48,48],maxZoom:18});}
      const dates=rows.map(x=>x.d.date).sort(),missing=plots.length-rows.length;
      q('date').value=viewDate||dates[dates.length-1]||'';q('latest').hidden=!viewDate;
      const span=dates.length?(dates[0]===dates[dates.length-1]?dates[0]:`${dates[0]} إلى ${dates[dates.length-1]}`):'';
      info.textContent=(viewDate?`عرض تاريخ ${viewDate}. `:'')+(span?`صورة القمر: ${span}${viewDate?'':` (${ageText(dates[dates.length-1])})`}. `:'')+(missing?`${missing} قطعة بدون صورة.`:'');
    }
    /* تاريخ الرؤية: أحدث صورة صافية في ذلك اليوم أو قبله */
    async function showDate(date){
      if(!date||date>=localToday()){viewDate='';draw(false);return;}
      viewDate=date;drawId++;
      const before=new Date(Date.parse(date)+86400000).toISOString().slice(0,10),center=map.getCenter();
      const plots=visiblePlots().filter(boundaryOf).sort((a,b)=>map.distance(center,pos(a))-map.distance(center,pos(b))).slice(0,10);
      let error='';
      for(const p of plots){
        const key=p.id+'|'+date;if(viewed.has(key))continue;
        info.textContent=`⏳ جلب صورة ${date}: ${name(p)}`;
        try{viewed.set(key,history(p).find(d=>d.date===date)||await fetchIndices(p,before,true));}catch(e){error=e.message||String(e);}
        if(!box.isConnected||viewDate!==date)return;
      }
      draw(false);if(error)alert(error);
    }
    function findPlot(text){
      const t=String(text).trim().toLowerCase();if(!t)return;
      const list=get('land_plots').filter(hasGps),label=p=>`${p.plot_code||p.plot_name||''} — ${p.farmer||''}`.toLowerCase();
      const p=list.find(p=>label(p)===t)||list.find(p=>String(p.plot_code||'').toLowerCase()===t)||list.find(p=>label(p).includes(t));
      if(p)map.setView(pos(p),17);else info.textContent='لم أجد قطعة بهذا الرقم أو الاسم.';
    }
    function recordVisit(id,note){
      const p=get('land_plots').find(x=>String(x.id)===id);if(!p)return;
      if(!(currentRole==='admin'||canDoAction('field_visits','create'))){alert('لا تملك صلاحية إضافة زيارة.');return;}
      close();window.farmOpenSection?window.farmOpenSection('field_visits'):(active='field_visits',render());
      setTimeout(()=>{
        const form=[...document.querySelectorAll('#view form')].find(f=>f.elements.farmer&&f.elements.plot_code&&f.elements.stage);
        if(!form){alert(note);return;}
        const set=(field,value)=>{const el=form.elements[field];if(!el)return;el.value=value;el.dispatchEvent(new Event('change'));};
        set('farmer',p.farmer||'');set('plot_code',String(p.id));set('date',localToday());set('problems',note);
        if(!form.elements.farmer.value)alert('فلاح هذه القطعة غير موجود في قائمة الفلاحين: اختره يدوياً.');
        form.scrollIntoView({block:'start'});
      },60);
    }
    function bindCases(root){
      root.querySelectorAll('[data-case]').forEach(button=>button.onclick=()=>{
        const real=!!button.dataset.real,cause=button.closest('.case').querySelector('select').value;
        recordVisit(button.dataset.case,`${button.dataset.tag} | النتيجة: ${real?'مؤكد | السبب: '+cause:'إنذار خاطئ'}\nملاحظات: `);
      });
    }
    async function showCases(){
      drawId++;info.textContent='⏳ جارٍ فحص القطع...';const all=[];
      for(const p of get('land_plots').filter(hasGps).filter(p=>plotInRegion(p,region.value))){try{all.push(...await plotCases(p));}catch(e){}}
      if(!box.isConnected)return;
      const rank=c=>!c.report?0:c.report.real?1:2;all.sort((a,b)=>rank(a)-rank(b)||(b.areaHa||0)-(a.areaHa||0));
      const count=n=>all.filter(c=>rank(c)===n).length;
      const el=panel(`متابعة المناطق — 🚨 ${count(0)} تنتظر المعاينة • ✅ ${count(1)} مؤكدة • ❌ ${count(2)} إنذار خاطئ`,all.map((c,i)=>`<div class="item r${rank(c)}"><button type="button" data-go="${i}">${esc(c.plot.plot_code||name(c.plot))} — ${esc(c.plot.farmer||'')}${c.areaHa?` • ${c.areaHa.toFixed(2)} هكتار`:''}</button>${!c.report?caseControls(c):c.report.real?`<span>✅ ${esc(c.report.cause)} (${esc(c.report.date)}) • ${c.trend}</span>`:`<span>❌ إنذار خاطئ (${esc(c.report.date)})</span>`}</div>`).join('')||'<p>لا توجد حالات. حدّث المؤشرات أولاً.</p>');
      el.querySelectorAll('[data-go]').forEach(b=>b.onclick=()=>{const c=all[b.dataset.go];map.setView([c.lat,c.lng],18);});
      bindCases(el);info.textContent='';
    }
    async function comparePlot(p,from,to){
      const list=history(p),el=box.querySelector('.list'),key=INDICES[q('layer').value]?q('layer').value:'ndvi';
      if(!list.length){await refresh([p]);if(saved(p))comparePlot(p);return;}
      const old=list.find(d=>d.date===from)||list[list.length-2]||list[0],now=list.find(d=>d.date===to)||list[list.length-1];
      drawId++;markers.clearLayers();q('layer').value=key;
      const options=sel=>list.map(d=>`<option ${d===sel?'selected':''}>${d.date}</option>`).join('');
      el.innerHTML=`<p><b></b> — من <select class="from">${options(old)}</select> إلى <select class="to">${options(now)}</select> <button type="button" class="older">⬇ جلب صورة أقدم</button> <button type="button" class="back">✕ إنهاء المقارنة</button></p>`;
      el.querySelector('b').textContent=name(p);
      el.querySelectorAll('select').forEach(x=>x.onchange=()=>comparePlot(p,el.querySelector('.from').value,el.querySelector('.to').value));
      el.querySelector('.back').onclick=()=>draw(true);
      el.querySelector('.older').onclick=async e=>{e.target.disabled=true;info.textContent='⏳ جارٍ جلب صورة أقدم...';
        try{const before=new Date(Date.parse(list[0].date)-9*86400000).toISOString().slice(0,10);const d=await fetchIndices(p,before);if(box.isConnected)comparePlot(p,d.date,now.date);}
        catch(err){info.textContent=err.message||String(err);e.target.disabled=false;}};
      const legendEl=box.querySelector('.legend');
      legendEl.innerHTML=[['#c62828','تراجع قوي'],['#ef6c00','تراجع خفيف'],['#cfd8dc','مستقر'],['#7cb342','تحسن خفيف'],['#1b5e20','تحسن واضح']].map(([c,t])=>`<span><i style="background:${c}"></i>${t}</span>`).join('');
      const bounds=[[now.bbox[1],now.bbox[0]],[now.bbox[3],now.bbox[2]]];map.fitBounds(bounds,{maxZoom:18});
      if(old===now){info.textContent='توجد صورة واحدة فقط. اضغط «جلب صورة أقدم».';return;}
      const id=drawId;await decode(old);await decode(now);if(id!==drawId||!box.isConnected)return;
      const c=compareGrids(old,now,key);if(!c){info.textContent='لا توجد مساحة صافية مشتركة بين الصورتين.';return;}
      const colors=['#c62828','#ef6c00','#cfd8dc','#7cb342','#1b5e20'].map(h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16)));
      const canvas=document.createElement('canvas');canvas.width=now.width;canvas.height=now.height;const g=canvas.getContext('2d'),out=g.createImageData(now.width,now.height);
      c.diff.forEach((v,i)=>{if(v===null)return;out.data.set([...colors[v<-.1?0:v<-.05?1:v<=.05?2:v<=.1?3:4],255],i*4);});g.putImageData(out,0,0);
      const big=document.createElement('canvas');big.width=now.width*8;big.height=now.height*8;const bg=big.getContext('2d');bg.imageSmoothingEnabled=false;bg.drawImage(canvas,0,0,big.width,big.height);
      L.imageOverlay(big.toDataURL(),bounds,{pane:'fmIndex',opacity:.82}).addTo(markers);
      info.textContent=`${key.toUpperCase()}: تغير الوسيط ${c.median>0?'+':''}${c.median.toFixed(2)} | تراجع ${c.down}% من المساحة | تحسن ${c.up}%`;
    }
    async function refresh(plots,silent){
      const button=q('refresh');button.disabled=true;busy=true;let done=0;const errors=[];
      for(const p of plots){
        info.textContent=`⏳ ${done+errors.length+1}/${plots.length}: ${name(p)}`;
        try{await fetchIndices(p);await notifyCases(p);done++;write('fm_idx_checked_'+p.id,String(Date.now()));}catch(e){errors.push(`${name(p)}: ${e.message||e}`);if(/diagnosis-worker|تسجيل الدخول|OAuth/.test(e.message))break;}
        if(!box.isConnected)return;
      }
      if(!q('layer').value)q('layer').value='ndvi';
      button.disabled=false;busy=false;draw(false);
      if(errors.length&&silent)info.textContent='تعذر التحديث التلقائي: '+errors[0];
      else if(errors.length)alert(`تم تحديث ${done} قطعة.\n${errors.slice(0,5).join('\n')}`);
    }
    let picked=null,pickMarker=null,accuracy='';
    const close=()=>{map.remove();box.remove();};
    const setPick=(lat,lng,acc)=>{picked=[lat,lng];accuracy=acc;if(pickMarker)pickMarker.setLatLng(picked);else pickMarker=L.circleMarker(picked,{radius:10,color:'#1565c0',fillOpacity:.8}).addTo(map);info.textContent=`الموقع المختار: ${lat.toFixed(6)}, ${lng.toFixed(6)}`;};

    const region=document.createElement('select');region.add(new Option('🗺️ كل المناطق',''));farmRegions().forEach(r=>region.add(new Option(r,r)));
    if(!picking){box.querySelector('.bar').append(region);region.onchange=()=>draw(true);farmMapTools(map,box,info);}
    function draw(fit){
      markers.clearLayers();
      const key=q('layer')?.value||'',shown=visiblePlots(),id=++drawId;
      legend(key);
      const filter=q('filter')?.value||'',points=[];
      get('land_plots').filter(hasGps).filter(p=>plotInRegion(p,region.value)).forEach(p=>{
        const h=health(p);
        if(filter==='overdue'?!h.overdue:filter&&h.status!==filter)return;
        points.push(pos(p));
        const visibleBoundary=p.boundary?.length>2?p.boundary:circleBoundary(p);if(visibleBoundary?.length>2)L.polygon(visibleBoundary.map(x=>[x.lat,x.lng]),{color:COLORS[h.status]||COLORS.none,weight:p.boundary?.length>2?3:2,dashArray:p.boundary?.length>2?null:'6 6',fillOpacity:0,bubblingMouseEvents:true}).bindPopup(popup(p)).on('contextmenu',e=>editShape(e,p)).addTo(markers);
        L.tooltip({permanent:true,direction:'top',className:'fm-label',interactive:false}).setLatLng(boundaryOf(p)?[Math.max(...boundaryOf(p).map(b=>Number(b.lat))),Number(p.gps_lng)]:pos(p)).setContent(`<b>${esc(p.plot_code||p.plot_name||'—')}</b><span>${esc(p.farmer||'')}</span>`).addTo(markers);
        L.circleMarker(pos(p),{radius:10,color:h.overdue?'#000':'#fff',weight:2,fillColor:COLORS[h.status]||COLORS.none,fillOpacity:.9,bubblingMouseEvents:false}).bindPopup(popup(p)).on('contextmenu',e=>editShape(e,p)).addTo(markers);
      });
      if(fit&&points.length)if(points.length===1)map.setView(points[0],18);else if(points.length>1)map.fitBounds(points,{padding:[30,30],maxZoom:18});
      if(!picking&&!points.length)info.textContent='لا توجد قطع بإحداثيات GPS ضمن هذا العرض. استعمل «تحديد/تغيير موقع قطعة».';
      if(!picking)paintIndices(shown,key,id);
    }

    // تعديل الحدود: زر يمين أو ضغط مطول على القطعة، ثم سحب الأركان أو القطعة كاملة
    let editing=null;
    function editShape(e,p){
      L.DomEvent.stop(e);if(!canPlace||picking||editing)return;
      let pts=(p.boundary?.length>2?p.boundary:circleBoundary(p))?.map(x=>({lat:Number(x.lat),lng:Number(x.lng)}));
      if(!pts){alert('أدخل مساحة القطعة أو ارسم حدودها أولاً.');return;}
      if(pts.length>24){const all=pts;pts=Array.from({length:24},(_,i)=>all[Math.floor(i*all.length/24)]);}
      map.closePopup();editing=L.layerGroup().addTo(map);
      const shape=L.polygon(pts.map(x=>[x.lat,x.lng]),{color:'#00b7ff',weight:4,fillOpacity:0}).addTo(editing),bar=document.createElement('div');
      bar.dir='rtl';bar.style.cssText='position:absolute;z-index:1200;bottom:12px;left:8px;right:8px;display:flex;gap:8px;align-items:center;flex-wrap:wrap;background:#fff;color:#17251d;padding:10px;border-radius:12px;box-shadow:0 4px 18px #0006';
      const label=document.createElement('b');label.style.flex='1';
      const center=()=>({lat:pts.reduce((n,x)=>n+x.lat,0)/pts.length,lng:pts.reduce((n,x)=>n+x.lng,0)/pts.length});
      const update=()=>{shape.setLatLngs(pts.map(x=>[x.lat,x.lng]));label.textContent='✥ اسحب المربع الأوسط لنقل القطعة، أو النقاط لتصحيح الأركان — '+polygonHectares(pts)+' هكتار';};
      const handle=(at,big)=>L.marker([at.lat,at.lng],{draggable:true,icon:L.divIcon({className:'',iconSize:[big?34:22,big?34:22],html:`<div style="width:100%;height:100%;box-sizing:border-box;border:3px solid #00b7ff;background:#fff;border-radius:${big?'6px':'50%'}"></div>`})}).addTo(editing);
      const corners=pts.map((pt,i)=>{const m=handle(pt);m.on('drag',()=>{const c=m.getLatLng().wrap();pts[i]={lat:c.lat,lng:c.lng};update();middle.setLatLng(center());});return m;});
      const middle=handle(center(),true);let last=center();
      middle.on('dragstart',()=>last=center());
      middle.on('drag',()=>{const c=middle.getLatLng(),dy=c.lat-last.lat,dx=c.lng-last.lng;pts=pts.map(x=>({lat:x.lat+dy,lng:x.lng+dx}));last={lat:c.lat,lng:c.lng};corners.forEach((m,i)=>m.setLatLng(pts[i]));update();});
      const end=()=>{editing.remove();editing=null;bar.remove();};
      const button=(text,run)=>{const b=document.createElement('button');b.type='button';b.textContent=text;b.style.cssText='padding:9px 16px;border-radius:9px;border:1px solid #0f4a31;cursor:pointer';b.onclick=run;bar.append(b);return b;};
      bar.append(label);
      const ok=button('💾 حفظ',async()=>{ok.disabled=true;const c=center(),now=new Date().toISOString();
        try{const done=await put('land_plots',get('land_plots').map(x=>String(x.id)===String(p.id)?{...x,boundary:pts,boundary_area:polygonHectares(pts),boundary_method:'manual_drag',gps_lat:c.lat.toFixed(6),gps_lng:c.lng.toFixed(6),boundary_updated_at:now,updatedAt:now}:x));
          if(done===false)alert('حُفظ التعديل على الجهاز ولم تتم مزامنته بعد.');end();draw(false);}
        catch(err){ok.disabled=false;alert('تعذر الحفظ: '+(err?.message||err));}});
      button('✖ إلغاء',end);
      map.getContainer().append(bar);L.DomEvent.disableClickPropagation(bar);update();map.fitBounds(shape.getBounds(),{padding:[60,90],maxZoom:18,animate:false});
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
      if(map._fmMeasuring||picking||q('place')?.value){map.closePopup();return;}
      const root=e.popup.getElement();if(!root)return;
      for(const [attr,run] of [['data-weather',showWeather],['data-trend',showTrend]]){
        const b=root.querySelector(`[${attr}]`);
        if(b)b.onclick=()=>{const p=get('land_plots').find(x=>String(x.id)===b.getAttribute(attr));if(p){map.closePopup();run(p);}};
      }
      bindCases(root);
      const compare=root.querySelector('[data-compare]');
      if(compare)compare.onclick=()=>{const p=get('land_plots').find(x=>String(x.id)===compare.dataset.compare);if(p){map.closePopup();comparePlot(p);}};
      const indices=root.querySelector('[data-indices]');
      if(indices)indices.onclick=()=>{const p=get('land_plots').find(x=>String(x.id)===indices.dataset.indices);if(p){map.closePopup();refresh([p]);}};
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
      },err=>{info.textContent=err?.code===1?'التطبيق ممنوع من الموقع: اسمح له من إعدادات الهاتف ← التطبيقات ← الأذونات ← الموقع.'
        :/Electron/.test(navigator.userAgent)?'تطبيق Windows لا يوفر تحديد الموقع. استعمل الهاتف، أو ابحث عن المكان في الخريطة.'
        :'تعذر تحديد الموقع: شغّل GPS واخرج إلى مكان مفتوح ثم أعد المحاولة.';},{enableHighAccuracy:true,timeout:20000,maximumAge:0});
    };
    if(q('filter'))q('filter').onchange=()=>draw(true);
    if(!picking){
      box.querySelector('#fm-plots').innerHTML=get('land_plots').filter(hasGps).map(p=>`<option value="${esc(`${p.plot_code||p.plot_name||''} — ${p.farmer||''}`)}">`).join('');
      q('search').onchange=()=>findPlot(q('search').value);
      q('date').max=localToday();q('date').onchange=()=>showDate(q('date').value);
      q('latest').onclick=()=>{viewDate='';draw(false);autoRefresh();};
      q('cases').onclick=showCases;
      q('perm').onclick=window.farmEnablePermissions;
      for(const [button,cls] of [['tools','tools'],['sheet','sheet']])q(button).onclick=()=>{const on=box.classList.toggle(cls);if(cls==='tools')box.classList.remove('sheet');q(button).classList.toggle('on',on);if(button==='tools')q('sheet').classList.remove('on');map.invalidateSize();};
      q('tour').onclick=toggleTour;
      q('opacity').oninput=()=>draw(false);
      setTimeout(()=>autoRefresh(null,3600000),800);
      q('layer').onchange=()=>{write('farm_map_layer_v3',q('layer').value);draw(false);};
      // فتح نفس المكان في متصفح Copernicus لرؤية آخر مرور للقمر حتى لو كان غائماً
      if(q('refresh')&&!q('cdse')){const b=document.createElement('button');b.type='button';b.textContent='🛰️ Copernicus';b.title='أحدث صور Sentinel-2';
        b.onclick=()=>{const c=map.getCenter().wrap(),from=new Date(Date.now()-10*864e5).toISOString().slice(0,10),to=new Date().toISOString().slice(0,10);
          window.open(`https://browser.dataspace.copernicus.eu/?zoom=${Math.round(map.getZoom())}&lat=${c.lat.toFixed(5)}&lng=${c.lng.toFixed(5)}&datasetId=S2_L2A_CDAS&layerId=1_TRUE_COLOR&fromTime=${from}T00%3A00%3A00.000Z&toTime=${to}T23%3A59%3A59.999Z`,'_blank','noopener');};
        b.dataset.a='cdse';q('refresh').after(b);}
      q('refresh').onclick=()=>{
        const plots=visiblePlots().filter(boundaryOf).sort((a,b)=>String(saved(a)?.date||'').localeCompare(String(saved(b)?.date||''))).slice(0,20);
        if(!plots.length){info.textContent='لا توجد قطع لها حدود في هذا العرض.';return;}
        if(confirm(`جلب صور الأقمار الصناعية لـ ${plots.length} قطعة؟`))refresh(plots);
      };
    }
    // رسم الحدود بالمشي حول القطعة
    if(options.polygon&&q('ok')){
      let walk=null,lock=null;const b=document.createElement('button');b.type='button';b.textContent='🚶 ارسم بالمشي';
      const stop=()=>{if(walk!==null)navigator.geolocation.clearWatch(walk);walk=null;lock?.release?.();lock=null;b.textContent='🚶 ارسم بالمشي';};
      b.onclick=async()=>{if(walk!==null){stop();return;}if(!navigator.geolocation){info.textContent='تحديد الموقع غير متاح على هذا الجهاز.';return;}
        if(corners.length&&!confirm('مسح النقاط الحالية والبدء بالمشي؟'))return;corners.length=0;outline.setLatLngs([]);b.textContent='⏹ إنهاء المشي';
        try{lock=await navigator.wakeLock?.request('screen');}catch(e){}
        walk=navigator.geolocation.watchPosition(pos=>{if(!map.getContainer().isConnected){stop();return;}
          const c={lat:pos.coords.latitude,lng:pos.coords.longitude},acc=Math.round(pos.coords.accuracy),last=corners[corners.length-1];
          if(acc<=15&&(!last||map.distance(last,c)>=5)){corners.push(c);outline.setLatLngs(corners.map(x=>[x.lat,x.lng]));map.panTo(c);}
          info.textContent=`🚶 ${corners.length} نقطة — دقة GPS ±${acc} م${acc>15?' (ضعيفة، انتظر)':''}${corners.length>2?' — '+polygonHectares(corners)+' هكتار':''}`;
        },()=>{info.textContent='تعذر تحديد الموقع، تحقق من إذن GPS.';stop();},{enableHighAccuracy:true,maximumAge:0});};
      q('ok').addEventListener('click',stop);q('close')?.addEventListener('click',stop);q('ok').parentElement.append(b);
    }
    if(q('ok'))q('ok').onclick=()=>{if(options.polygon){if(corners.length<3){info.textContent='حدد ثلاثة أركان على الأقل.';return;}options.polygon(corners,circleArea??polygonHectares(corners));close();return;}if(!picked){info.textContent='اختر موقعاً أولاً.';return;}options.pick(picked[0],picked[1],accuracy);close();};
    draw(true);
    if(picking&&options.current){setPick(options.current[0],options.current[1],'');map.setView(options.current,16);}
  }
  window.openFarmMap=openMap;

  function button(id,text,onClick){const b=document.createElement('button');b.type='button';b.id=id;b.className='btn light';b.textContent=text;b.onclick=onClick;return b;}
  let autoDone=false;
  function autoOpen(){
    if(autoDone||currentRole==='blocked'||!companyUid)return;
    if(active!=='dashboard'&&active!=='worker_home'){autoDone=true;return;}
    if(read(AUTO_KEY)==='0'||!window.L||!canSee('land_plots')||document.querySelector('.fm-map')||!get('land_plots').length)return;
    autoDone=true;openMap();
  }
  const autoTimer=typeof setInterval==='function'?setInterval(()=>{if(autoDone)clearInterval(autoTimer);else if($id('view'))autoOpen();},1000):0;
  function inject(){
    const view=$id('view');if(!view)return;
    autoOpen();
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
