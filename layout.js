'use strict';

/* 固定 ID 與財務紀錄無關，新增卡片會補回預設區域。 */
const widgetZones={overview:['quick','budget','summary'],main:['expense','recent'],side:['statistics','assets','settlement']};
const widgetZoneNames={overview:'首頁摘要區',main:'記帳區',side:'分析區'};
const widgetNames={quick:'快速記一筆',budget:'本月預算小管家',summary:'財務摘要',expense:'新增支出',
  recent:'近期支出',statistics:'支出統計',assets:'資產概覽',settlement:'共同支出代墊'};
const widgetIds=Object.keys(widgetNames);
const layoutKey='warm-day-dashboard-layout';
let widgetLayout=normalizeLayout();
let confirmedLayout=widgetLayout;
let layoutEditing=false;
let layoutStop;
let layoutTicket=0;
let layoutSession=0;
let layoutSaving=Promise.resolve();

function normalizeLayout(source){
  const known=new Set();
  const zones={};
  for(const key of Object.keys(widgetZones)){
    const rows=source?.zones?.[key];
    zones[key]=(Array.isArray(rows)?rows:[]).filter(id=>{
      if(!widgetIds.includes(id) || known.has(id)) return false;
      known.add(id);
      return true;
    });
  }
  for(const [key,rows] of Object.entries(widgetZones)) zones[key].push(...rows.filter(id=>!known.has(id)));
  const hidden=Array.isArray(source?.hidden)?[...new Set(source.hidden.filter(id=>widgetIds.includes(id)))]:[];
  return {zones,hidden};
}

function resetLayoutSession(user){
  layoutStop?.();
  layoutStop=null;
  layoutTicket++;
  layoutSession++;
  widgetLayout=normalizeLayout();
  confirmedLayout=widgetLayout;
  layoutSaving=Promise.resolve();
  layoutEditing=false;
  if(!user) return;
  const uid=user.uid;
  layoutStop=sdk.onSnapshot(sdk.doc(db,'users',uid,'preferences','dashboard'),{includeMetadataChanges:true},snapshot=>{
    if(cloudUser?.uid!==uid || snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites || layoutEditing) return;
    const next=normalizeLayout(snapshot.data());
    confirmedLayout=next;
    if(cloudEqual(widgetLayout,next)) return;
    widgetLayout=next;
    if(page==='home' && cloudReady && !dialog.open) render();
  },()=>{if(cloudUser?.uid===uid) toast('無法讀取帳號的版面設定。');});
}

function initLocalLayout(){
  if(cloudEnabled) return;
  try{widgetLayout=normalizeLayout(JSON.parse(localStorage.getItem(layoutKey)));}
  catch{widgetLayout=normalizeLayout();}
  confirmedLayout=widgetLayout;
}
async function saveWidgetLayout(next,status){
  widgetLayout=normalizeLayout(next);
  const snapshot=widgetLayout;
  const session=layoutSession;
  const ticket=++layoutTicket;
  status.textContent='正在儲存版面…';
  try{
    if(cloudEnabled){
      if(!navigator.onLine || !cloudUser) throw Error('請先連線並登入');
      const uid=cloudUser.uid;
      const ref=sdk.doc(db,'users',uid,'preferences','dashboard');
      const write=layoutSaving.then(()=>sdk.runTransaction(db,async transaction=>{
        if(layoutSession!==session || auth.currentUser?.uid!==uid) throw Error('帳號已切換');
        await transaction.get(ref);
        if(layoutSession!==session || auth.currentUser?.uid!==uid) throw Error('帳號已切換');
        transaction.set(ref,snapshot);
      }));
      layoutSaving=write.catch(()=>{});
      await write;
    }else localStorage.setItem(layoutKey,JSON.stringify(snapshot));
    if(session===layoutSession) confirmedLayout=snapshot;
    if(ticket===layoutTicket) status.textContent='版面已儲存';
  }catch{
    if(ticket!==layoutTicket) return;
    widgetLayout=confirmedLayout;
    status.textContent='版面未儲存，已恢復上次配置。';
    if(!status.isConnected) toast(status.textContent);
    return false;
  }
  return true;
}

function editableDashboard(widgets){
  const editor=el('div',{className:'widget-editor'});
  const status=el('span',{role:'status',className:'muted'});
  const mode=button(layoutEditing?'完成':'自訂版面',()=>{
    finishDrag(false);
    layoutEditing=!layoutEditing;
    draw();
    mode.focus();
  },'ghost',{'aria-expanded':layoutEditing});
  const reset=button('恢復預設版面',()=>confirmAction('恢復預設版面？','將恢復首頁的預設順序與顯示狀態。',()=>{
    dialog.close();
    apply(normalizeLayout());
  },'恢復預設','primary'));
  const hint=p('用滑鼠拖曳標題列。手機或平板請長按標題列，從卡片內容可正常捲動。');
  const toolbar=el('div',{className:'widget-toolbar'},mode,reset,status,hint);
  const zones={};
  const shells={};
  let drag;
  let scrollFrame=0;
  for(const [key,name] of Object.entries(widgetZoneNames)){
    zones[key]=el('div',{className:'widget-zone stack','data-zone':key,'aria-label':name,role:'group'});
  }
  for(const [key,widget] of Object.entries(widgets)){
    if(!widget) continue;
    const title=el('span',{},widgetNames[key]);
    const handle=el('div',{className:'widget-grip'},el('span',{'aria-hidden':'true'},'⠿'),title);
    handle.addEventListener('pointerdown',event=>startDrag(event,key,handle));
    handle.addEventListener('pointermove',moveDrag);
    handle.addEventListener('pointerup',()=>finishDrag(true));
    handle.addEventListener('pointercancel',()=>finishDrag(false));
    handle.addEventListener('lostpointercapture',()=>finishDrag(false));
    handle.addEventListener('contextmenu',event=>event.preventDefault());
    const position=el('select',{'aria-label':'設定「'+widgetNames[key]+'」的位置'});
    position.addEventListener('change',()=>{
      if(!position.value) return;
      const [zone,before]=position.value.split(':');
      reorder(key,zone,before);
      position.focus();
    });
    const visible=el('input',{type:'checkbox'});
    visible.addEventListener('change',()=>{
      const next=normalizeLayout(widgetLayout);
      next.hidden=visible.checked?next.hidden.filter(id=>id!==key):[...next.hidden,key];
      apply(next);
      visible.focus();
    });
    const tools=el('div',{className:'widget-tools'},handle,
      el('label',{className:'widget-visible'},visible,'顯示'),
      el('label',{className:'widget-position'},el('span',{className:'widget-sr-only'},'移動位置'),position));
    const box=el('div',{className:'widget-shell','data-widget-id':key},tools,widget);
    shells[key]={box,tools,position,visible,widget};
  }
  const columns=el('div',{className:'dashboard widget-columns'},zones.main,zones.side);
  editor.append(toolbar,zones.overview,columns);
  editor.addEventListener('keydown',event=>{if(event.key==='Escape' && drag){event.preventDefault();finishDrag(false);}});
  draw();
  return editor;

  function draw(){
    editor.classList.toggle('is-editing',layoutEditing);
    mode.textContent=layoutEditing?'完成':'自訂版面';
    mode.setAttribute('aria-expanded',String(layoutEditing));
    reset.hidden=!layoutEditing;
    hint.hidden=!layoutEditing;
    for(const [key,zone] of Object.entries(zones)){
      const wanted=widgetLayout.zones[key].filter(id=>shells[id]);
      for(const id of wanted) zone.append(shells[id].box);
      zone.hidden=!layoutEditing && !wanted.some(id=>!widgetLayout.hidden.includes(id));
    }
    for(const [id,shell] of Object.entries(shells)){
      const showing=!widgetLayout.hidden.includes(id);
      shell.box.hidden=!showing && !layoutEditing;
      shell.tools.hidden=!layoutEditing;
      shell.widget.hidden=!showing;
      shell.visible.checked=showing;
      shell.position.replaceChildren(el('option',{value:''},'選擇放置位置'),
        ...Object.entries(widgetZoneNames).map(([zone,name])=>el('optgroup',{label:name},
          widgetLayout.zones[zone].filter(key=>key!==id && shells[key]).map(key=>el('option',{value:zone+':'+key},'放在「'+widgetNames[key]+'」之前')),
          el('option',{value:zone+':'},'放在區域末尾'))));
    }
  }
  function apply(next){
    const previousRects=new Map(Object.values(shells).map(({box})=>[box,box.getBoundingClientRect()]));
    const saved=saveWidgetLayout(next,status);
    draw();
    if(!matchMedia('(prefers-reduced-motion: reduce)').matches){
      for(const [box,old] of previousRects){
        const current=box.getBoundingClientRect();
        const dx=old.left-current.left,dy=old.top-current.top;
        if((dx||dy) && old.width && current.width) box.animate([{transform:'translate('+dx+'px,'+dy+'px)'},{transform:'none'}],
          {duration:180,easing:'ease-out'});
      }
    }
    saved.then(ok=>{if(!ok && editor.isConnected) draw();});
  }
  function reorder(id,zone,before){
    const next=normalizeLayout(widgetLayout);
    for(const key of Object.keys(next.zones)) next.zones[key]=next.zones[key].filter(row=>row!==id);
    const rows=next.zones[zone];
    const index=rows.indexOf(before);
    rows.splice(index<0?rows.length:index,0,id);
    if(!cloudEqual(next,widgetLayout)) apply(next);
  }
  function startDrag(event,id,handle){
    if(!layoutEditing || drag || !event.isPrimary || event.button!==0) return;
    const pointer=event.pointerType;
    drag={id,handle,pointerId:event.pointerId,x:event.clientX,y:event.clientY,startX:event.clientX,startY:event.clientY,active:false};
    handle.setPointerCapture(event.pointerId);
    if(pointer!=='mouse') drag.timer=setTimeout(activate,330);
    else drag.mouse=true;
  }
  function activate(){
    if(!drag || !editor.isConnected) return;
    const rect=shells[drag.id].box.getBoundingClientRect();
    drag.active=true;
    drag.offset=Math.min(34,Math.max(12,drag.x-rect.left));
    drag.ghost=el('div',{className:'widget-ghost','aria-hidden':'true'},'⠿ '+widgetNames[drag.id]);
    drag.ghost.style.width=Math.min(rect.width,360)+'px';
    document.body.append(drag.ghost);
    shells[drag.id].box.classList.add('widget-lifted');
    target();
    scrollFrame=requestAnimationFrame(autoScroll);
  }
  function moveDrag(event){
    if(drag?.pointerId!==event.pointerId) return;
    drag.x=event.clientX;
    drag.y=event.clientY;
    if(!drag.active && Math.hypot(drag.x-drag.startX,drag.y-drag.startY)>8){
      if(drag.mouse) activate();
      else finishDrag(false);
    }
    if(drag?.active) target();
  }
  function target(){
    drag.ghost.style.transform='translate3d('+Math.max(0,drag.x-drag.offset)+'px,'+(drag.y-20)+'px,0)';
    for(const zone of Object.values(zones)) zone.classList.remove('widget-drop-zone');
    for(const {box} of Object.values(shells)) box.classList.remove('widget-drop-before');
    const hit=document.elementFromPoint(drag.x,drag.y)?.closest('.widget-zone');
    drag.zone=hit?.dataset.zone;
    drag.before='';
    if(!hit) return;
    hit.classList.add('widget-drop-zone');
    for(const box of hit.children){
      if(box.dataset.widgetId===drag.id) continue;
      const rect=box.getBoundingClientRect();
      if(drag.y<rect.top+rect.height/2){
        drag.before=box.dataset.widgetId;
        box.classList.add('widget-drop-before');
        break;
      }
    }
  }
  function autoScroll(){
    if(!drag?.active || !editor.isConnected){finishDrag(false);return;}
    const edge=72;
    const velocity=drag.y<edge?-Math.ceil((edge-drag.y)/6):
      drag.y>innerHeight-edge?Math.ceil((drag.y-innerHeight+edge)/6):0;
    if(velocity){window.scrollBy(0,velocity);target();}
    scrollFrame=requestAnimationFrame(autoScroll);
  }
  function finishDrag(commit){
    if(!drag) return;
    const ended=drag;
    drag=null;
    clearTimeout(ended.timer);
    cancelAnimationFrame(scrollFrame);
    ended.ghost?.remove();
    if(ended.handle.hasPointerCapture(ended.pointerId)) ended.handle.releasePointerCapture(ended.pointerId);
    shells[ended.id].box.classList.remove('widget-lifted');
    for(const zone of Object.values(zones)) zone.classList.remove('widget-drop-zone');
    for(const {box} of Object.values(shells)) box.classList.remove('widget-drop-before');
    if(commit && ended.active && ended.zone) reorder(ended.id,ended.zone,ended.before);
  }
}

const navigationKey='warm-day-navigation-order';
let navigationWatch;
let navigationSession=0;
let navigationOrder=[];
let navigationConfirmed=[];
let navigationWriting=false;
let navigationEditing=false;
let navigationDrag;
let navigationRows;
let navigationMode;
let navigationStatus;

function normalizeNavigation(order){
  const defaults=[...navigationRows.keys()];
  const known=Array.isArray(order)?[...new Set(order.filter(key=>navigationRows.has(key)))]:[];
  return [...known,...defaults.filter(key=>!known.includes(key))];
}

function initNavigation(){
  const nav=document.querySelector('#navigation');
  navigationRows=new Map([...nav.querySelectorAll('a')].map(anchor=>{
    const key=anchor.hash.slice(1);
    const grip=el('button',{type:'button',className:'nav-grip',
      'aria-label':'拖曳「'+anchor.textContent.trim()+'」或用方向鍵排序',
      'aria-keyshortcuts':'ArrowUp ArrowDown Home End'},'⠿');
    const row=el('div',{className:'nav-item','data-nav-id':key},anchor,grip);
    anchor.addEventListener('click',event=>{if(navigationEditing) event.preventDefault();});
    grip.addEventListener('pointerdown',event=>startNavigationDrag(event,key,grip));
    grip.addEventListener('pointermove',moveNavigationDrag);
    grip.addEventListener('pointerup',()=>finishNavigationDrag(true));
    grip.addEventListener('pointercancel',()=>finishNavigationDrag(false));
    grip.addEventListener('lostpointercapture',()=>finishNavigationDrag(false));
    grip.addEventListener('contextmenu',event=>event.preventDefault());
    grip.addEventListener('keydown',event=>{
      if(!navigationEditing || !['ArrowUp','ArrowDown','Home','End'].includes(event.key)) return;
      event.preventDefault();
      const current=navigationOrder.indexOf(key);
      const index={ArrowUp:current-1,ArrowDown:current+1,Home:0,End:navigationOrder.length-1}[event.key];
      if(index>=0 && index<navigationOrder.length) placeNavigationItem(key,index);
      grip.focus();
    });
    return [key,{row,anchor,grip}];
  }));
  navigationMode=button('調整導覽',()=>{
    finishNavigationDrag(false);
    navigationEditing=!navigationEditing;
    renderNavigation();
  },'ghost',{'aria-expanded':'false','aria-controls':'navigation'});
  navigationStatus=el('p',{role:'status',className:'nav-order-status muted'});
  nav.after(el('div',{className:'nav-order-tools'},navigationMode,navigationStatus));
  document.querySelector('.sidebar').addEventListener('keydown',event=>{
    if(event.key==='Escape' && navigationEditing){
      event.preventDefault();
      finishNavigationDrag(false);
      navigationEditing=false;
      renderNavigation();
      navigationMode.focus();
    }
  });
  try{navigationOrder=normalizeNavigation(cloudEnabled?null:JSON.parse(localStorage.getItem(navigationKey)));}
  catch{navigationOrder=normalizeNavigation();}
  navigationConfirmed=navigationOrder;
  renderNavigation();
}

function renderNavigation(){
  if(!navigationRows) return;
  const nav=document.querySelector('#navigation');
  nav.classList.toggle('nav-is-editing',navigationEditing);
  navigationMode.textContent=navigationEditing?'完成導覽排序':'調整導覽';
  navigationMode.setAttribute('aria-expanded',String(navigationEditing));
  for(const id of navigationOrder){
    const {row,anchor,grip}=navigationRows.get(id);
    nav.append(row);
    grip.hidden=!navigationEditing;
    anchor.tabIndex=navigationEditing?-1:0;
  }
}
function placeNavigationItem(id,index){
  if(navigationWriting || navigationOrder.indexOf(id)===index) return;
  const next=navigationOrder.filter(key=>key!==id);
  next.splice(index,0,id);
  navigationOrder=next;
  renderNavigation();
  persistNavigation(next);
}
async function persistNavigation(order){
  const session=navigationSession;
  navigationWriting=true;
  navigationStatus.textContent='正在儲存導覽順序…';
  try{
    if(cloudEnabled){
      const uid=cloudUser?.uid;
      assert(uid && navigator.onLine,'目前離線或未登入。');
      const ref=sdk.doc(db,'users',uid,'preferences','navigation');
      await sdk.runTransaction(db,async transaction=>{
        await transaction.get(ref);
        assert(session===navigationSession && auth.currentUser?.uid===uid,'帳號已切換。');
        transaction.set(ref,{order});
      });
    }else localStorage.setItem(navigationKey,JSON.stringify(order));
    if(session===navigationSession){
      navigationConfirmed=order;
      navigationStatus.textContent='導覽順序已儲存';
    }
  }catch{
    if(session!==navigationSession) return;
    navigationOrder=navigationConfirmed;
    renderNavigation();
    navigationStatus.textContent='導覽順序未儲存，已恢復上次排列。';
  }finally{if(session===navigationSession) navigationWriting=false;}
}
function resetNavigationSession(user){
  navigationWatch?.();
  navigationSession++;
  navigationWriting=false;
  navigationEditing=false;
  finishNavigationDrag(false);
  navigationOrder=navigationConfirmed=normalizeNavigation();
  navigationStatus.textContent='';
  renderNavigation();
  if(!user) return;
  navigationWatch=sdk.onSnapshot(sdk.doc(db,'users',user.uid,'preferences','navigation'),{includeMetadataChanges:true},snapshot=>{
    if(cloudUser?.uid!==user.uid || snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites || navigationWriting) return;
    navigationConfirmed=normalizeNavigation(snapshot.data()?.order);
    if(navigationDrag) return;
    navigationOrder=navigationConfirmed;
    renderNavigation();
  },()=>{if(cloudUser?.uid===user.uid) navigationStatus.textContent='無法載入導覽順序。';});
}
function startNavigationDrag(event,id,grip){
  if(!navigationEditing || navigationWriting || !event.isPrimary || event.button!==0) return;
  navigationDrag={id,grip,pointerId:event.pointerId,x:event.clientX,y:event.clientY,mouse:event.pointerType==='mouse'};
  grip.setPointerCapture(event.pointerId);
  if(!navigationDrag.mouse) navigationDrag.timer=setTimeout(activateNavigationDrag,330);
}
function activateNavigationDrag(){
  if(!navigationDrag) return;
  navigationDrag.active=true;
  navigationRows.get(navigationDrag.id).row.classList.add('nav-lifted');
}
function moveNavigationDrag(event){
  const drag=navigationDrag;
  if(drag?.pointerId!==event.pointerId) return;
  if(!drag.active && Math.hypot(event.clientX-drag.x,event.clientY-drag.y)>7){
    if(drag.mouse) activateNavigationDrag();
    else{finishNavigationDrag(false);return;}
  }
  if(!drag.active) return;
  drag.target=document.elementFromPoint(event.clientX,event.clientY)?.closest('[data-nav-id]')?.dataset.navId;
  for(const [id,{row}] of navigationRows) row.classList.toggle('nav-drop-target',drag.target===id && id!==drag.id);
}
function finishNavigationDrag(commit){
  const drag=navigationDrag;
  if(!drag) return;
  navigationDrag=null;
  clearTimeout(drag.timer);
  if(drag.grip.hasPointerCapture(drag.pointerId)) drag.grip.releasePointerCapture(drag.pointerId);
  for(const {row} of navigationRows.values()) row.classList.remove('nav-drop-target','nav-lifted');
  if(commit && drag.active && drag.target) placeNavigationItem(drag.id,navigationOrder.indexOf(drag.target));
}
