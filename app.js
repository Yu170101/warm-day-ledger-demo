'use strict';

const labels={expense:'支出',income:'收入',transfer:'轉帳',adjustment:'餘額調整',buy:'買入',sell:'賣出',dividend:'股利',quote:'更新股價'};
const ownerName=cloudLabel;
const options=values=>values.map(value=>[value,value]);
const $=selector=>document.querySelector(selector);
const view=$('#view');
const dialog=$('#dialog');
let data=blank();
let loadError='';
let toastTimer;
let fieldSequence=0;
let page='home';
let lastTime=Date.now();

/* 讀取失敗時保留原有內容，提供明確的恢復途徑。 */
try {
  const saved=cloudEnabled?null:localStorage.getItem(storageKey);
  if(saved!==null){
    const parsed=JSON.parse(saved);
    data=loadLedger(parsed);
    if(parsed.budgets===undefined || parsed.shortcuts===undefined) localStorage.setItem(storageKey,JSON.stringify(data));
  }
} catch {
  loadError='無法讀取本機資料。可在設定下載原始資料，或還原有效備份。';
}

function el(tag,attrs={},...children){
  const node=document.createElement(tag);
  for(const [key,value] of Object.entries(attrs)){
    if(value===undefined) continue;
    if(key==='onClick') node.addEventListener('click',value);
    else if(key==='className') node.className=value;
    else node.setAttribute(key,String(value));
  }
  node.append(...children.flat().filter(child=>child!=null));
  return node;
}
const p=(text,className='muted')=>el('p',{className},text);
const button=(text,action,className='ghost',attrs={})=>el('button',{type:'button',className,onClick:action,...attrs},text);
const link=(text,href)=>el('a',{className:'ghost',href},text);
const section=(title,...children)=>el('section',{className:'panel'},el('h2',{},title),...children);
const intro=(title,description)=>el('div',{className:'intro'},el('h1',{tabindex:'-1'},title),p(description));
const line=(label,value)=>el('div',{className:'stat-line'},el('span',{},label),el('strong',{className:'amount'},value));
const empty=(text,action)=>el('div',{className:'empty'},el('span',{className:'empty-icon','aria-hidden':'true'},'▤'),p(text),action);
const actionRow=(...items)=>el('div',{className:'actions'},...items);
const accountName=id=>data.accounts.find(row=>row.id===id)?.name??'未指定帳戶';
const securityName=id=>{const row=data.securities.find(item=>item.id===id);return row?row.code+' '+row.name:'';};
const sortNewest=rows=>[...rows].sort((a,b)=>byTime(b,a));
const id=()=>globalThis.crypto?.randomUUID?.()??'row-'+Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
function stamp(){
  const largest=[...data.transactions,...data.investmentTrades,...data.dividends,...data.priceRecords,...data.poolAllocations,...data.poolPlans]
    .reduce((max,row)=>Math.max(max,row.createdAt),0);
  lastTime=Math.max(Date.now(),lastTime+1,largest+1);
  return lastTime;
}

function toast(text){
  $('#toast').textContent=text;
  clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>{$('#toast').textContent='';},3400);
}

function save(next,message,{restore=false,renderAfter=true}={}){
  if(cloudEnabled){
    assert(!restore,'請使用雲端遷移預覽匯入資料。');
    enqueueCloud(next,message,renderAfter);
    return;
  }
  assert(restore || !loadError,'請先從設定還原有效備份。');
  validate(next);
  try {localStorage.setItem(storageKey,JSON.stringify(next));}
  catch {throw new Error('無法儲存資料。請檢查瀏覽器是否允許本機儲存，以及儲存空間是否足夠。');}
  data=next;
  loadError='';
  if(renderAfter){
    if(dialog.open) dialog.close();
    render();
  }
  if(message) toast(message);
}
function change(update,message){
  const next=structuredClone(data);
  update(next);
  save(next,message);
}
function upsert(rows,item){
  const index=rows.findIndex(row=>row.id===item.id);
  if(index<0) rows.push(item);
  else rows[index]=item;
}
function modal(title,content){
  $('#dialog-title').textContent=title;
  $('#dialog-body').replaceChildren(content);
  if(!dialog.open) dialog.showModal();
  (content.querySelector('[autofocus]')??content.querySelector('input, select, button'))?.focus();
}
dialog.querySelector('.close').addEventListener('click',()=>dialog.close());
function confirmAction(title,description,action,caption='確認刪除',style='danger'){
  const error=p('','error');
  error.setAttribute('role','alert');
  modal(title,el('div',{},p(description,'text-space'),error,actionRow(
    button('取消',()=>dialog.close(),'ghost',{autofocus:''}),
    button(caption,()=>{try{action();}catch(err){error.textContent=err.message;}},style)
  )));
}

/* 欄位以 DOM API 建立。使用者輸入一律作為文字呈現。 */
function form(fields,caption,submit){
  const node=el('form',{className:'form-grid',novalidate:''});
  const controls={};
  const errors={};
  for(const field of fields){
    const key='field-'+(++fieldSequence);
    const attrs={name:field.name,id:key,required:field.required?'':undefined,'aria-describedby':key+'-error',...field.attrs};
    const control=field.options?el('select',attrs,field.options.map(([value,label])=>el('option',{value},label))):
      field.type==='textarea'?el('textarea',attrs):el('input',{type:field.type??'text',...attrs});
    control.value=field.value??'';
    const error=el('span',{className:'error',id:key+'-error'});
    const wrapper=el('div',{className:'field'+(field.full?' full':'')},el('label',{for:key},field.label),control,error);
    controls[field.name]=control;
    errors[field.name]={error,wrapper};
    node.append(wrapper);
  }
  const general=el('p',{className:'form-error error',role:'alert'});
  const submitButton=el('button',{className:'primary',type:'submit'},caption);
  node.append(general,el('div',{className:'form-actions'},submitButton));
  function clear(key){
    errors[key].error.textContent='';
    controls[key].removeAttribute('aria-invalid');
  }
  node.addEventListener('input',event=>{
    if(errors[event.target.name]) clear(event.target.name);
    general.textContent='';
  });
  node.addEventListener('submit',event=>{
    event.preventDefault();
    general.textContent='';
    for(const key of Object.keys(errors)) clear(key);
    const values={};
    const invalid=[];
    const fail=(key,reason)=>{
      errors[key].error.textContent=reason;
      controls[key].setAttribute('aria-invalid','true');
      const details=controls[key].closest('details');
      if(details) details.open=true;
      invalid.push(controls[key]);
    };
    for(const field of fields){
      const control=controls[field.name];
      if(control.disabled) continue;
      const value=control.value.trim();
      if(field.parse){
        const parsed=field.parse(value);
        if(parsed.error) fail(field.name,parsed.error);
        else values[field.name]=parsed.value;
        continue;
      }
      if(control.validity.badInput) fail(field.name,'請輸入有效的數字或日期。');
      else if(!value && field.required) fail(field.name,'請填寫或選擇'+field.label+'。');
      else if(value && field.type==='date' && !isDate(value)) fail(field.name,'請輸入有效日期。');
      else if(value && field.check && !field.check(Number(value))) fail(field.name,field.message??'請輸入有效的金額或數量。');
      values[field.name]=field.check && value!==''?Number(value):value;
    }
    if(!invalid.length){
      try{submit(values,fail);}
      catch(err){general.textContent=err.message;}
    }
    if(invalid.length) invalid[0].focus();
  });
  return {node,controls,show(key,visible){
    errors[key].wrapper.hidden=!visible;
    controls[key].disabled=!visible;
    clear(key);
  }};
}
const textField=(name,label,value,max=80,required=true)=>({name,label,value,required,attrs:{maxlength:max}});
const selectField=(name,label,values,value,required=true)=>({name,label,options:values,value,required});
const dateField=(value=today())=>({name:'date',label:'日期',type:'date',value,required:true});
const noteField=(value='')=>({name:'note',label:'備註（選填）',type:'textarea',value,full:true,attrs:{maxlength:300}});
const positiveInteger=number=>integer(number,1);
const numeric=(name,label,value,check=positiveInteger,attrs={})=>({
  name,label,value,check,attrs:{inputmode:'numeric',step:'1',...attrs},type:'number',required:true,
  message:check===positiveInteger?'請輸入大於 0 的整數。':undefined
});
const accountOptions=(selected,allowEmpty=false)=>[
  ['',allowEmpty?'未指定帳戶':'請選擇帳戶'],
  ...[...data.accounts].filter(row=>!row.archived || row.id===selected).sort((a,b)=>Number(b.owner===data.settings.scope)-Number(a.owner===data.settings.scope))
    .map(row=>[row.id,row.name+' · '+ownerName(row.owner)+(row.archived?'（已封存）':'')])
];
const accountField=(name,label,value,optional=false)=>selectField(name,label,accountOptions(value,optional),value,!optional);

function expenseForm(row,shortcut){
  const favorite=el('input',{type:'checkbox'});
  const scope=row?.scope??shortcut?.scope??data.settings.scope;
  const originalSplit=data.expenseSplits.find(item=>item.transactionId===(row?.id??shortcut?.sourceId));
  const remembered=data.settings.lastPayment?.[scope];
  const suggested=data.accounts.find(account=>account.id===remembered?.accountId && !account.archived)?.id??'';
  const shortcutAccount=data.accounts.find(account=>account.id===shortcut?.accountId && !account.archived);
  const privateFunding=cloudEnabled && cloudKind==='household';
  const needsAccount=!privateFunding && data.accounts.some(account=>!account.archived);
  const selectedAccount=row?.accountId??(shortcut?shortcutAccount?.id??'':suggested);
  const projectLink=data.projectExpenseLinks.find(link=>link.transactionId===row?.id);
  const projectId=projectLink?.projectId??shortcut?.projectId??'';
  const originalEnvelope=data.envelopeLinks.find(link=>link.transactionId===row?.id);
  const entry=form([
    dateField(row?.date),numeric('amount',shortcut?'本次金額（TWD）':'金額（TWD）',row?.amount??shortcut?.amount),
    textField('title','支出項目',row?.title??shortcut?.title),selectField('category','支出分類',[['','請選擇分類'],...options(buckets)],row?.category??shortcut?.category??''),
    selectField('payer','付款人',cloudOptions('payer'),row?.payer??shortcut?.payer??remembered?.payer??(scope==='joint'?(cloudEnabled&&cloudHouse?.guestUid===cloudUser?.uid?'partner':'me'):scope)),
    privateFunding?selectField('accountId','付款帳戶',[['','私人付款（不連結私人帳戶）'],...accountOptions(selectedAccount).slice(1)],selectedAccount,false):
      accountField('accountId','付款帳戶',selectedAccount,!(row?.accountId || (!row && needsAccount))),
    selectField('scope','支出歸屬',cloudOptions('scope'),scope),
    projectField(projectId),
    selectField('projectCategory','專案費用分類',options(projectCategories),projectLink?.category??'其他費用'),
    selectField('envelopeId','關聯預留款項（選填）',[['','不關聯預留']], '',false),
    ...(!cloudEnabled?[selectField('poolPurpose','共同資金用途',[['','不使用共同資金'],...options(poolPurposes)],row?.poolPurpose??shortcut?.poolPurpose??''),
      selectField('poolShortfall','共同款項不足時',[['stop','先暫停記帳'],['advance','由付款人私人資金代墊差額']],
        row?.poolPurpose && row.poolPortion<row.amount?'advance':'stop')]:[]),
    selectField('method','分攤方式',[['half','平均分攤 50%／50%'],['ratio','自訂比例'],['amount','自訂金額'],
      ...(!cloudEnabled?[['plan','依該月共同出資方案']]:[])],originalSplit?.method??(originalSplit?'amount':shortcut?.poolPurpose?'plan':'half')),
    numeric('ratio',cloudEnabled?'成員一的比例（%）':'我的比例（%）',originalSplit?.ratio??50,n=>n>=0 && n<=100 && Number.isFinite(n),{step:'any',inputmode:'decimal'}),
    numeric('share',cloudEnabled?'成員一的分攤金額（TWD）':'我的分攤金額（TWD）',originalSplit?.me,n=>integer(n)),
    noteField(row?.note??shortcut?.note)
  ],shortcut?'確認記帳':row?'儲存修改':'新增紀錄',(values,fail)=>{
    if(!entry.node.isConnected || (dialog.contains(entry.node) && !dialog.open)) return;
    const pending=shortcut?.commitmentId && data.commitments.find(item=>item.id===shortcut.commitmentId);
    if(pending && values.amount!==pending.amount){
      fail('amount','這筆待扣款須全額核銷。若實際金額不同，請先調整待扣款。');
      return;
    }
    if(privateFunding && !values.accountId && values.payer==='joint'){
      fail('accountId','共同付款請選擇共同帳戶；私人付款請選擇付款成員。');
      return;
    }
    if(values.scope==='joint' && values.method==='amount' && values.share>values.amount){
      fail('share','我的分攤金額不可超過支出金額。');
      return;
    }
    const item={id:row?.id??id(),createdAt:row?.createdAt??stamp(),kind:'expense',date:values.date,title:values.title,amount:values.amount,
      category:values.category,payer:values.payer,accountId:values.accountId,scope:values.scope,note:values.note};
    const linkedId=row?.shortcutId??shortcut?.id;
    if(linkedId) item.shortcutId=linkedId;
    if(privateFunding && !item.accountId) item.privatePayment=true;
    if(values.poolPurpose && !applyPoolExpense(row,item,values,fail)) return;
    change(next=>{
      upsert(next.transactions,item);
      setProjectExpense(next,item.id,values.projectId,values.projectCategory);
      setExpenseEnvelope(next,item,item.poolPurpose?undefined:values.envelopeId,shortcut?.commitmentId);
      next.expenseSplits=next.expenseSplits.filter(part=>part.transactionId!==item.id);
      if(item.scope==='joint'){
        const plan=values.method==='plan'?poolMonthlyPlan(data,item.date.slice(0,7)):null;
        const method=plan?'ratio':values.method;
        const share=plan?(plan.budget?plan.me/plan.budget*100:0):method==='ratio'?values.ratio:values.share;
        next.expenseSplits.push({
          id:(row?originalSplit?.id:null)??id(),transactionId:item.id,method,
          ...(method==='ratio'?{ratio:share}:{}),
          ...makeSplit(item.amount,method,share)
        });
      }
      next.settings.lastPayment??={};
      next.settings.lastPayment[item.scope]={payer:item.payer,accountId:item.accountId};
      const currentShortcut=next.shortcuts.find(part=>part.id===shortcut?.id);
      if(currentShortcut && item.date===today() && reminderDue(currentShortcut,item.date)) currentShortcut.handledDate=item.date;
    },shortcut?.sourceId?'已新增一筆支出 · '+item.title:shortcut?'已快速記帳 · '+item.title:row?'已更新支出紀錄':'已新增支出紀錄');
    if(!row && !shortcut && favorite.checked){
      try{
        if(matchingShortcuts(data.shortcuts,item,item.scope).length) favoriteDialog(item);
        else saveFavorite(item,item.scope);
      }catch(error){
        favoriteDialog(item,'支出已儲存，收藏未完成。'+error.message);
      }
      return;
    }
    if(!row && !shortcut) view.querySelector('input[name=amount]')?.focus();
  });
  const preview=p('','muted split-preview');
  entry.node.querySelector('.form-error').before(preview);
  const refresh=()=>{
    const joint=entry.controls.scope.value==='joint';
    entry.show('method',joint);
    entry.show('ratio',joint && entry.controls.method.value==='ratio');
    entry.show('share',joint && entry.controls.method.value==='amount');
    entry.show('projectCategory',Boolean(entry.controls.projectId.value));
    preview.hidden=!joint;
    const amount=Number(entry.controls.amount.value);
    const method=entry.controls.method.value;
    const share=entry.controls[method==='ratio'?'ratio':'share'].value;
    preview.textContent=method==='ratio' && share!=='' && Number(share)>=0 && Number(share)<=100?
      (cloudEnabled?'成員一 ':'我 ')+decimal(Number(share))+'% ／ '+(cloudEnabled?'成員二 ':'先生 ')+decimal(100-Number(share))+'%':'';
    if(integer(amount,1) && (method==='half' || share!=='')){
      try {
        const part=makeSplit(amount,method,Number(share));
        preview.textContent+=(preview.textContent?' · ':'')+ownerName('me')+' '+money(part.me)+' ／ '+ownerName('partner')+' '+money(part.partner);
      } catch {
        /* 欄位未填完時等使用者繼續輸入。 */
      }
    }
    preview.hidden=!joint || !preview.textContent;
  };
  entry.controls.scope.addEventListener('change',refresh);
  entry.controls.projectId.addEventListener('change',refresh);
  function refreshEnvelopes(selected){
    const control=entry.controls.envelopeId;
    const rows=data.envelopes.filter(item=>item.accountId===entry.controls.accountId.value &&
      (item.id===selected || !['已付款','取消'].includes(item.status)));
    control.replaceChildren(el('option',{value:''},'不關聯預留'),...rows.map(item=>el('option',{value:item.id},item.name)));
    control.value=rows.some(row=>row.id===selected)?selected:'';
    entry.show('envelopeId',rows.length>0);
  }
  entry.controls.accountId.addEventListener('change',()=>refreshEnvelopes(''));
  refreshEnvelopes(originalEnvelope?.envelopeId??shortcut?.envelopeId);
  if(!cloudEnabled) attachPoolExpenseControls(entry,row,shortcut);
  entry.controls.method.addEventListener('change',refresh);
  for(const key of ['amount','ratio','share']) entry.controls[key].addEventListener('input',refresh);
  refresh();
  if(!row && !shortcut) entry.node.querySelector('.form-actions').before(
    el('label',{className:'favorite-check'},favorite,'☆ 加入常用支出，下次快速記帳'));
  if(shortcut){
    const amount=entry.controls.amount;
    amount.setAttribute('autofocus','');
    amount.closest('.field').classList.add('full','quick-amount');
    const accountLabel=shortcutAccount?.name??(needsAccount?'請選擇付款帳戶':'未指定帳戶');
    const summary=p(shortcut.category+' · '+ownerName(shortcut.payer)+'付款 · '+accountLabel+' · '+ownerName(scope),'muted quick-summary');
    const details=el('details',{className:'quick-details'},el('summary',{},'更多設定'));
    const fields=el('div',{className:'form-grid'});
    for(const field of entry.node.querySelectorAll('.field:not(.quick-amount), .split-preview')) fields.append(field);
    details.append(fields);
    details.open=needsAccount && !shortcutAccount;
    entry.node.querySelector('.form-error').before(summary,details);
    entry.node.querySelector('.form-actions').append(button('取消',()=>dialog.close()));
  }
  return entry.node;
}


/* 「稍後再說」只在這次開啟的頁面暫時收起提醒。 */
const snoozedReminders=new Map();
const orderedShortcuts=()=>[...data.shortcuts].sort((a,b)=>a.order-b.order || a.createdAt-b.createdAt || a.id.localeCompare(b.id));
const weekdays=['星期日','星期一','星期二','星期三','星期四','星期五','星期六'];
const iconLabels={parking:'停車',fuel:'加油',health:'醫療',meal:'餐費',coffee:'飲料',shopping:'購物',other:'其他'};
const reminderLabels={none:'不提醒',daily:'每天',weekly:'每週',monthly:'每月'};
const parkingExample={title:'機車停車費',category:'交通',icon:'parking',amount:20,payer:'me',scope:'me'};
const audienceLabels={me:'我的常用項目',partner:'先生的常用項目',joint:'夫妻共用項目'};
const nextShortcutOrder=()=>data.shortcuts.reduce((max,row)=>Math.max(max,row.order),-1)+1;

function shortcutEditor(row,example){
  const preset=row??example;
  const entry=form([
    textField('title','項目名稱',preset?.title),
    selectField('category','分類',[['','請選擇分類'],...options(buckets)],preset?.category??''),
    selectField('icon','圖示',Object.entries(shortcutIcons).map(([key,icon])=>[key,icon+' '+iconLabels[key]]),preset?.icon??'other'),
    {...numeric('amount','預設金額（選填）',preset?.amount),required:false},
    selectField('payer','預設付款人',cloudOptions('payer'),preset?.payer??(data.settings.scope==='joint'?(cloudEnabled&&cloudHouse?.guestUid===cloudUser?.uid?'partner':'me'):data.settings.scope)),
    accountField('accountId','預設付款帳戶',preset?.accountId??'',true),
    selectField('scope','預設支出歸屬',cloudOptions('scope'),preset?.scope??data.settings.scope),
    selectField('audience','捷徑適用範圍',[['','沿用預設支出歸屬'],...Object.entries(audienceLabels).filter(([key])=>!cloudEnabled || key===data.settings.scope)],preset?.audience??'',false),
    selectField('frequency','提醒週期',Object.entries(reminderLabels),row?.frequency??'none'),
    selectField('weekday','提醒星期',weekdays.map((name,index)=>[String(index),name]),row?.frequency==='weekly'?String(row.when):'6'),
    numeric('monthDay','每月提醒日期',row?.frequency==='monthly'?row.when:1,n=>integer(n,1)&&n<=31,{min:1,max:31})
  ],row?'儲存修改':'新增捷徑',values=>{
    const {title,category,icon,amount,payer,accountId,scope,frequency}=values;
    const now=Math.max(Date.now(),row?.updatedAt??0);
    const when=frequency==='weekly'?Number(values.weekday):frequency==='monthly'?values.monthDay:null;
    const record={id:row?.id??id(),title,category,icon,amount:amount===''?null:amount,payer,accountId,scope,frequency,when,
      audience:values.audience||scope,order:row?.order??nextShortcutOrder(),active:row?.active??true,createdAt:row?.createdAt??now,updatedAt:now,handledDate:row?.handledDate??null};
    change(next=>upsert(next.shortcuts,record),row?'已更新常用項目':'已新增常用項目');
    manageShortcuts();
  });
  function toggleReminder(){
    entry.show('weekday',entry.controls.frequency.value==='weekly');
    entry.show('monthDay',entry.controls.frequency.value==='monthly');
  }
  entry.controls.frequency.addEventListener('change',toggleReminder);
  toggleReminder();
  entry.node.querySelector('.form-actions').append(button('返回管理',manageShortcuts));
  modal(row?'編輯常用項目':'新增常用項目',entry.node);
}
function reorderShortcut(index,offset){
  const rows=orderedShortcuts();
  const other=index+offset;
  [rows[index],rows[other]]=[rows[other],rows[index]];
  change(next=>{
    next.shortcuts=rows.map((row,order)=>row.order===order?row:{...row,order,updatedAt:Math.max(Date.now(),row.updatedAt)});
  },'已調整顯示順序');
  manageShortcuts();
}
function shortcutReminderText(row){
  if(row.frequency==='weekly') return '每'+weekdays[row.when];
  if(row.frequency==='monthly') return '每月 '+row.when+' 日';
  return reminderLabels[row.frequency];
}
function manageShortcuts(){
  const rows=orderedShortcuts();
  const cards=rows.map((row,index)=>el('article',{className:'record'},
    el('h3',{},shortcutIcons[row.icon]+' '+row.title),
    p([row.category,audienceLabels[shortcutAudience(row)],row.amount===null?'金額每次輸入':money(row.amount),shortcutReminderText(row),row.active?'已啟用':'已停用'].join(' · ')),
    actionRow(button('編輯',()=>shortcutEditor(row), 'ghost',{'aria-label':'編輯捷徑 '+row.title}),
      button('上移',()=>reorderShortcut(index,-1),'ghost',{disabled:index===0?'':undefined,'aria-label':'上移 '+row.title}),
      button('下移',()=>reorderShortcut(index,1),'ghost',{disabled:index===rows.length-1?'':undefined,'aria-label':'下移 '+row.title}),
      button(row.active?'停用':'啟用',()=>{
        change(next=>upsert(next.shortcuts,{...row,active:!row.active,updatedAt:Math.max(Date.now(),row.updatedAt)}),row.active?'已停用捷徑':'已啟用捷徑');
        manageShortcuts();
      }),
      button('刪除',()=>confirmAction('刪除常用項目？','刪除「'+row.title+'」會移除捷徑及提醒，已記帳的支出會保留。',()=>{
        change(next=>{
          next.shortcuts=next.shortcuts.filter(item=>item.id!==row.id).sort((a,b)=>a.order-b.order).map((item,order)=>({...item,order}));
          for(const item of next.transactions) if(item.shortcutId===row.id) delete item.shortcutId;
        },'已刪除捷徑');
        manageShortcuts();
      }), 'ghost',{'aria-label':'刪除捷徑 '+row.title}))));
  modal('管理常用項目',el('div',{className:'stack'},
    actionRow(button('新增常用項目',()=>shortcutEditor(),'primary'),
      rows.some(row=>row.title===parkingExample.title)?null:button('使用機車停車費範例',()=>shortcutEditor(undefined,
        cloudEnabled?{...parkingExample,scope:data.settings.scope,payer:cloudHouse?.guestUid===cloudUser?.uid?'partner':'me'}:parkingExample))),
    cards.length?cards:empty('建立自己的捷徑，下次只要輸入金額。')));
}
function quickExpense(row){
  modal(row.title,expenseForm(undefined,row));
  dialog.querySelector('input[name=amount]').select();
}
function quickPanel(){
  const date=today();
  const rows=orderedShortcuts().filter(row=>row.active && ['joint',data.settings.scope].includes(shortcutAudience(row)));
  const due=rows.filter(row=>reminderDue(row,date) && snoozedReminders.get(row.id)!==date);
  return el('section',{className:'panel quick-panel'},
    el('div',{className:'section-head'},el('h2',{},'快速記一筆'),button('管理常用項目',manageShortcuts)),
    due.length?el('div',{className:'quick-reminders'},due.map(row=>el('article',{className:'quick-reminder'},
      el('h3',{},'今天有一筆常用支出待記錄：'+row.title),
      actionRow(button('記帳',()=>quickExpense(row),'primary'),
        button('稍後再說',()=>{
          snoozedReminders.set(row.id,date);
          render();
          view.querySelector('.quick-panel button')?.focus();
        }),
        button('略過本次',()=>{
          change(next=>{next.shortcuts.find(item=>item.id===row.id).handledDate=date;},'已略過本次提醒');
          view.querySelector('.quick-panel button')?.focus();
        }))))):null,
    rows.length?el('div',{className:'quick-grid'},rows.map(row=>
      button([el('span',{className:'quick-icon','aria-hidden':'true'},shortcutIcons[row.icon]),
        el('span',{className:'quick-label'},el('strong',{},row.title),
          el('small',{},audienceLabels[shortcutAudience(row)]+(row.amount===null?'':' · '+money(row.amount))))],()=>quickExpense(row),'quick-card'))):
      p('把常記的支出設成捷徑，下次只要輸入金額。'));
}

function removeTransaction(row){
  const claimed=data.claimPayments.some(payment=>payment.transactionId===row.id);
  confirmAction('刪除紀錄？','「'+row.title+'」將從清單與統計移除。'+(claimed?'關聯的理賠入帳也會解除。':''),()=>{
    change(next=>{
      next.transactions=next.transactions.filter(item=>item.id!==row.id);
      next.expenseSplits=next.expenseSplits.filter(item=>item.transactionId!==row.id);
      next.projectExpenseLinks=next.projectExpenseLinks.filter(item=>item.transactionId!==row.id);
      next.claimPayments=next.claimPayments.filter(item=>item.transactionId!==row.id);
      next.envelopeLinks=next.envelopeLinks.filter(item=>item.transactionId!==row.id);
      for(const item of next.commitments) if(item.transactionId===row.id){
        item.transactionId='';
        item.status='已確認';
      }
      for(const document of next.projectDocuments) if(document.transactionId===row.id) document.transactionId='';
    },'已刪除紀錄');
  });
}

function saveFavorite(expense,audience,existingId){
  change(next=>{
    const source=next.transactions.find(row=>row.id===expense.id);
    assert(source?.kind==='expense','找不到已儲存的支出。');
    if(existingId){
      assert(next.shortcuts.some(row=>row.id===existingId && shortcutAudience(row)===audience),'找不到這個適用範圍的捷徑。');
      source.shortcutId=existingId;
      return;
    }
    const now=Date.now();
    const icon=({餐飲:'meal',交通:'parking',醫療:'health',購物:'shopping',生活:'shopping'})[source.category]??'other';
    const shortcut={id:id(),title:source.title,category:source.category,icon,amount:source.amount,payer:source.payer,
      accountId:source.accountId,scope:source.scope,audience,frequency:'none',when:null,
      order:nextShortcutOrder(),active:true,createdAt:now,updatedAt:now,handledDate:null};
    next.shortcuts.push(shortcut);
    source.shortcutId=shortcut.id;
  },existingId?'已連結既有常用項目':'已加入常用支出');
}

function favoriteDialog(expense,message=''){
  const hint=p(message,message?'notice':'muted');
  const editor=form([
    selectField('audience','捷徑適用範圍',Object.entries(audienceLabels).filter(([key])=>!cloudEnabled || key===data.settings.scope),expense.scope),
    selectField('choice','選擇捷徑',[['','請選擇']], '')
  ],'確認收藏',values=>saveFavorite(expense,values.audience,values.choice==='new'?undefined:values.choice));
  function refresh(){
    const {audience,choice}=editor.controls;
    const matches=matchingShortcuts(data.shortcuts,expense,audience.value);
    choice.replaceChildren(el('option',{value:''},'請選擇使用方式'),...matches.map(row=>
      el('option',{value:row.id},'使用 '+row.title+' · '+ownerName(row.payer)+'付款 · '+accountName(row.accountId)+
        ' · '+ownerName(row.scope)+(row.active?'':'（已停用）'))),el('option',{value:'new'},'另建新項目'));
    editor.show('choice',matches.length>0);
    if(!matches.length) choice.value='new';
    if(!message) hint.textContent=matches.length?'找到相似捷徑。可使用既有捷徑，也可保留不同付款設定另建一筆。':'';
  }
  editor.controls.audience.addEventListener('change',refresh);
  refresh();
  editor.node.querySelector('.form-actions').append(button('取消',()=>dialog.close()));
  modal('加入常用支出',el('div',{className:'stack'},
    line('項目名稱',expense.title),line('分類',expense.category),line('預設金額',money(expense.amount)),hint,editor.node));
}

function toggleFavorite(row){
  if(!row.shortcutId){
    favoriteDialog(row);
    return;
  }
  confirmAction('移除這筆支出的收藏？','這筆歷史支出與常用捷徑都會保留，只會解除兩者的連結。',()=>{
    change(next=>{delete next.transactions.find(item=>item.id===row.id).shortcutId;},'已移除這筆支出的收藏');
  },'移除收藏');
}

function repeatExpense(row){
  const {title,amount,category,payer,accountId,scope,note}=row;
  modal('再記一次 · '+title,expenseForm(undefined,{sourceId:row.id,title,amount,category,payer,accountId,scope,note}));
  dialog.querySelector('input[name=amount]').select();
}

function transactionCard(row,showShortcuts=false){
  const audited=data.bankReconciliations.some(item=>item.transactionId===row.id);
  const transferRecord=row.kind==='transfer' || Boolean(row.externalSource);
  const split=data.expenseSplits.find(item=>item.transactionId===row.id);
  const detail=row.kind==='expense'?ownerName(row.payer)+'付款 · '+(row.privatePayment || row.poolPurpose?'私人付款':accountName(row.accountId)):
    row.kind==='transfer'?accountName(row.accountId)+' → '+(row.externalDestination??accountName(row.toId))+(row.settlement?' · 代墊結算':''):
      row.externalSource?row.externalSource+' → '+accountName(row.accountId):accountName(row.accountId);
  return el('article',{className:'record'},
    el('div',{className:'row-top'},el('h3',{},row.title),el('strong',{className:'amount'},money(row.amount))),
    p(row.date+' · '+(row.category??row.transferPurpose??labels[row.kind])+' · '+detail),
    transferRecord?transferDetails(row):null,
    row.poolPurpose?line(row.poolPurpose+' · 使用共同資金',money(row.poolPortion)):null,
    split?p('分攤：'+ownerName('me')+' '+money(split.me)+' ／ '+ownerName('partner')+' '+money(split.partner)):null,
    row.note?p(row.note):null,
    el('div',{className:'record-actions'},
      showShortcuts?button(row.shortcutId?'★':'☆',()=>toggleFavorite(row),'ghost favorite-star',{
        'aria-pressed':Boolean(row.shortcutId),'aria-label':(row.shortcutId?'移除收藏 ':'加入常用支出 ')+row.title,
        title:row.shortcutId?'移除收藏':'加入常用支出'
      }):null,
      showShortcuts?button('再記一次',()=>repeatExpense(row),'ghost',{'aria-label':'再記一次 '+row.title}):null,
      !audited?button('編輯',()=>modal('編輯'+labels[row.kind],row.kind==='expense'?expenseForm(row):transactionForm(transferRecord?'transfer':row.kind,row)),'ghost',{'aria-label':'編輯 '+row.title}):null,
      transferRecord?(transferStatus(row)==='取消'?null:button('取消轉帳',()=>cancelTransfer(row))):
        audited?p('銀行對帳校正'):button('刪除',()=>removeTransaction(row),'ghost',{'aria-label':'刪除 '+row.title})));
}
function transactionForm(kind,row,accountId,projectId=''){
  if(kind==='transfer') return transferEditor(row,accountId);
  const label=labels[kind];
  return form([
    dateField(row?.date),numeric('amount','金額（TWD）',row?.amount,kind==='adjustment'?n=>Number.isSafeInteger(n)&&n!==0:undefined),
    textField('title','項目',row?.title??label),
    accountField('accountId','入帳帳戶',row?.accountId??accountId??''),
    ...(kind==='income'?[projectField(row?.projectId??projectId)]:[]),
    noteField(row?.note)
  ],row?'儲存修改':'儲存'+label,values=>{
    if(!dialog.open) return;
    const item={id:row?.id??id(),createdAt:row?.createdAt??stamp(),kind,...values};
    if(!item.projectId) delete item.projectId;
    change(next=>{
      upsert(next.transactions,item);
      if(row?.projectId!==item.projectId){
        for(const document of next.projectDocuments) if(document.transactionId===item.id) document.transactionId='';
      }
    },'已儲存'+label);
  }).node;
}

function metric(label,value){
  return el('article',{className:'metric'},el('span',{className:'metric-label'},label),el('strong',{className:'metric-value'},value));
}
function statistics(summary){
  return section('支出統計',line('此視角累計支出',money(summary.total)),line('本月支出',money(summary.month)),
    summary.categories.map(item=>{
      const ratio=summary.total?item.amount/summary.total*100:0;
      return el('div',{className:'category'},
        el('div',{className:'row-top'},el('span',{},item.name),el('strong',{},money(item.amount)+' · '+decimal(ratio)+'%')),
        el('progress',{max:100,value:ratio,'aria-label':item.name+'支出比例'}));
    }));
}
function scopeAssets(item){
  return section('此視角資產',line('現金資產',money(item.cash)),line('已估價投資資產',money(item.market)),
    line('資產小計',money(item.cash+item.market)),item.unpriced?p('另有 '+item.unpriced+' 筆持股待估價。'):null,link('查看家庭總覽','#family'));
}
function settlementPanel(showBudget=false){
  const settlement=settlementBalance(data,{sharedFunding:cloudEnabled && cloudKind==='household'});
  const summaryText=settlement>0?ownerName('partner')+'尚需結算給'+ownerName('me')+' '+money(settlement):
    settlement<0?ownerName('me')+'尚需結算給'+ownerName('partner')+' '+money(-settlement):'目前沒有待結算金額。';
  const date=today();
  const report=showBudget?budgetReport(data,'joint',date.slice(0,7),date):null;
  const cloudSettle=cloudEnabled && cloudKind==='household';
  return section(showBudget?'共同預算與代墊':'共同支出代墊',
    report?.budget?line('本月共同預算',money(report.budget.amount)):null,
    report?.budget?line('剩餘預算',money(report.remaining)):null,
    report?line('本月共同支出',money(report.spent)):null,p(summaryText),
    cloudSettle?el('div',{className:'stack'},
      button('登記已完成的私人結算',()=>modal('登記已完成的私人結算',form([
        selectField('from','付款成員',cloudOptions('payer').filter(([key])=>key!=='joint'),settlement>0?'partner':'me'),
        dateField(),numeric('amount','已結算金額（TWD）',Math.abs(settlement)||null),noteField()
      ],'確認登記',(values,fail)=>{
        if(values.date>today()){fail('date','請填寫已完成結算的日期。');return;}
        change(next=>next.householdSettlements.push({id:id(),...values,to:values.from==='me'?'partner':'me'}),'已登記私人結算');
      }).node)),
      p('結算只更新共同代墊。私人帳戶的餘額可在自己的帳本調整。'),
      data.householdSettlements.map(row=>el('div',{className:'record'},
        line(row.date+' · '+ownerName(row.from)+'付給'+ownerName(row.to),money(row.amount)),
        row.note?p(row.note):null,
        button('撤銷結算登記',()=>confirmAction('撤銷結算登記？','只取消共同帳本的結算註記。',()=>{
          change(next=>{next.householdSettlements=next.householdSettlements.filter(item=>item.id!==row.id);},'已撤銷結算登記');
        }))))):null);
}

const budgetMoney=value=>'NT$ '+decimal(value);
const scopeBudgetName=scope=>({joint:'夫妻共同預算',me:'我的個人預算',partner:'先生個人預算'})[scope];

function budgetEditor(initialScope,initialMonth){
  const result=el('div',{className:'budget-review','aria-live':'polite'});
  const editor=form([
    {name:'month',label:'預算月份',type:'month',value:initialMonth,required:true,attrs:{placeholder:'YYYY-MM'}},
    selectField('scope','預算範圍',cloudOptions('scope').map(([key])=>[key,scopeBudgetName(key)]),initialScope),
    numeric('amount','每月預算（TWD）',null,n=>integer(n),{min:0})
  ],'儲存預算',(values,fail)=>{
    if(!isMonth(values.month)){
      fail('month','請以 YYYY-MM 選擇有效月份。');
      return;
    }
    const next=structuredClone(data);
    const existing=next.budgets.find(row=>row.month===values.month && row.scope===values.scope);
    const now=Math.max(Date.now(),existing?.updatedAt??0);
    upsert(next.budgets,{id:existing?.id??id(),month:values.month,scope:values.scope,
      amount:values.amount,createdAt:existing?.createdAt??now,updatedAt:now});
    save(next,'已儲存'+scopeBudgetName(values.scope),{renderAfter:dialog.contains(editor.node)});
    if(editor.node.isConnected) refresh();
  });
  function refresh(){
    const {month,scope,amount}=editor.controls;
    if(!isMonth(month.value)){
      amount.value='';
      result.replaceChildren();
      return;
    }
    const report=budgetReport(data,scope.value,month.value);
    amount.value=report.budget?.amount??'';
    result.replaceChildren(el('h3',{},month.value+' · '+scopeBudgetName(scope.value)),
      line('每月預算',report.budget?money(report.budget.amount):'未設定'),
      ...(report.period==='future'?[p('這個月份尚未開始。')]:[
        line('實際支出',money(report.spent)),
        line(report.period==='past'?'結算差額':'剩餘預算',report.remaining===null?'—':money(report.remaining))
      ]));
  }
  for(const name of ['month','scope']) editor.controls[name].addEventListener('change',refresh);
  refresh();
  return el('div',{className:'stack'},editor.node,result);
}

function budgetPanel(scope){
  const date=today();
  const month=date.slice(0,7);
  const report=budgetReport(data,scope,month,date);
  const {budget,spent,remaining,daysLeft,dailyAvailable,dailyOriginal,dailyOriginalRemaining,spentToday,averageSpent,projected,projectedGap}=report;
  const edit=button(budget?'調整預算':'設定本月預算',()=>modal('每月預算管理',budgetEditor(scope,month)),budget?'ghost':'primary');
  const header=el('div',{className:'section-head'},el('div',{},el('h2',{},'本月預算小管家'),p(scopeBudgetName(scope)+' · '+month)),edit);
  if(!budget) return el('section',{className:'panel budget-panel'},header,
    p('設定這個月的預算，就能查看每天可用金額與月底預測。'),line('本月已支出',money(spent)));
  const ratio=budget.amount>0?spent/budget.amount*100:null;
  const level=remaining<0?'over':remaining===0 || ratio>=80?'near':'normal';
  const status=remaining<0?'已超出預算':remaining===0?'已無剩餘預算':level==='near'?'接近預算上限':'仍在預算範圍內';
  return el('section',{className:'panel budget-panel'},header,
    el('div',{className:'budget-grid'},
      el('div',{className:'budget-main'},p('接下來每日平均可用'),el('strong',{className:'budget-amount'},budgetMoney(dailyAvailable)),
        p('本月剩餘 '+daysLeft+' 天（含今天）'),
        line('今日原始額度剩餘',budgetMoney(dailyOriginalRemaining)),
        line('今日原始平均預算',budgetMoney(dailyOriginal)),line('今日已支出',money(spentToday))),
      el('div',{className:'budget-detail'},
        el('div',{className:'metrics budget-metrics'},metric('本月預算',money(budget.amount)),metric('本月已支出',money(spent)),metric('本月剩餘預算',money(remaining))),
        el('div',{className:'budget-progress '+level},
          el('div',{className:'row-top'},el('strong',{},status),p(ratio===null?'本月預算為零':'已使用 '+decimal(ratio)+'%')),
          el('progress',{max:100,value:Math.min(100,ratio??(spent>0?100:0)),'aria-label':'本月預算使用進度'})),
        el('div',{className:'budget-forecast'},el('h3',{},'月底支出預測'),
          line('目前平均每日支出',budgetMoney(averageSpent)),line('預估月底總支出',budgetMoney(projected)),
          line('預估月底預算差額',budgetMoney(projectedGap)),
          p(projectedGap<0?'依照目前的花費速度，本月可能超出預算 '+budgetMoney(-projectedGap)+'。':'目前的花費節奏還在預算範圍內。'),
          el('small',{},'依截至今天的平均支出推估，實際金額會隨記帳變動。')))));
}
function daily(home){
  const scope=data.settings.scope;
  const summary=summarize(data,scope);
  const assets=derive(data).assets[scope];
  const formPanel=section('新增支出',expenseForm());
  const recentRows=home?summary.rows.slice(0,5):summary.rows;
  const recordPanel=section(home?'近期支出':'支出紀錄',
    recentRows.length?recentRows.map(row=>transactionCard(row,true)):empty('還沒有支出紀錄，從今天開始記下第一筆吧！',
      button('記下第一筆',()=>formPanel.querySelector('input[name=amount]').focus())),
    home && summary.rows.length>5?link('查看全部支出','#daily'):null);
  const hero=el('section',{className:'hero'},
    el('div',{},p('暖日記帳','eyebrow'),el('h1',{tabindex:'-1'},'今天也一起，好好記錄生活吧。'),
      p('每一筆日常花費，都是了解生活的小線索。')),
    el('div',{className:'illustration','aria-hidden':'true'},el('span',{className:'notebook'}),el('span',{className:'cup'})));
  const totals=el('section',{className:'metrics','aria-label':'財務摘要'},
    metric('本月總支出',money(summary.month)),metric('今日支出',money(summary.today)),metric('本月記帳筆數',String(summary.count)+' 筆'));
  if(home) return el('div',{},hero,editableDashboard({
    quick:quickPanel(),budget:budgetPanel(scope),summary:totals,expense:formPanel,recent:recordPanel,
    statistics:statistics(summary),assets:scopeAssets(assets),settlement:scope==='joint'?settlementPanel():null
  }));
  const other=sortNewest(data.transactions.filter(row=>row.kind!=='expense' && [row.accountId,row.toId].some(id=>data.accounts.some(account=>account.id===id && account.owner===scope))));
  return el('div',{},intro('日常記帳','查看各筆支出，或記錄收入、轉帳及餘額調整。'),totals,
    el('div',{className:'dashboard'},
      el('div',{className:'stack'},formPanel,recordPanel,
        section('其他帳戶交易',actionRow(...['income','transfer','adjustment'].map(kind=>button('新增'+labels[kind],()=>modal('新增'+labels[kind],transactionForm(kind))))),
          other.length?other.map(row=>transactionCard(row)):empty('此視角目前沒有其他帳戶交易。'))),
      el('div',{className:'stack'},statistics(summary),scopeAssets(assets),scope==='joint'?settlementPanel():null)));
}

function accountForm(row){
  const fixedOpening=row && (data.transactions.some(item=>item.accountId===row.id || item.toId===row.id) ||
    [...data.investmentTrades,...data.dividends,...data.bankReconciliations].some(item=>item.accountId===row.id));
  const canCorrect=row && !row.archived;
  const editor=form([
    textField('bank','銀行名稱',row?.bank,50),textField('name','帳戶暱稱',row?.name,50),
    selectField('owner','帳戶所有人',cloudOptions('scope'),row?.owner??(!cloudEnabled && data.settings.scope==='joint'?'me':data.settings.scope)),
    selectField('type','帳戶類型',options(accountTypes),row?.type??'活存'),
    numeric('opening','期初餘額（TWD）',row?.opening??0,Number.isSafeInteger),
    {...dateField(row?.date),label:'建立日期'},
    {...dateField(row?.balanceDate??''),name:'balanceDate',label:'期初餘額基準日（選填）',required:false},
    ...(canCorrect?[balanceField(false),{...projectNote(),name:'correctionNote',label:'餘額修改備註（選填）'}]:[])
  ],row?'儲存帳戶':'新增帳戶',(values,fail)=>{
    if(!dialog.open) return;
    const {actual,correctionNote,...fields}=values;
    if(fixedOpening) Object.assign(fields,{opening:row.opening,balanceDate:row.balanceDate??''});
    const account={id:row?.id??id(),...fields,currency:'TWD',archived:row?.archived??false};
    const correcting=canCorrect && actual!==null;
    if(correcting && account.balanceDate>today()){
      fail('actual','期初餘額基準日尚未到，請先核對基準日。');
      return;
    }
    change(next=>{
      upsert(next.accounts,account);
      if(correcting) recordBankCorrection(next,account,{actual,date:today(),note:correctionNote||'手動修改銀行餘額'});
    },correcting?'已儲存帳戶與餘額校正':'已儲存帳戶');
  });
  if(fixedOpening){
    editor.controls.opening.disabled=true;
    editor.controls.balanceDate.disabled=true;
  }
  if(canCorrect){
    formatBalanceInput(editor.controls.actual);
    const balance=derive(data,{asOf:today()}).balances.get(row.id);
    editor.controls.actual.closest('.field').before(p('目前網站帳面餘額 '+money(balance)+'。填寫校正金額會留下日期、時間與備註。','muted form-error'));
  }
  return editor.node;
}

function investmentRecord(row,collection){
  const kind=collection==='investmentTrades'?row.kind:collection==='dividends'?'dividend':'quote';
  const details=collection==='investmentTrades'?decimal(row.shares)+' 股 × '+money(row.price)+' · 手續費 '+money(row.fee):money(row.amount??row.price);
  return el('article',{className:'record'},
    el('div',{className:'row-top'},el('h3',{},labels[kind]+' · '+securityName(row.securityId)),el('strong',{},details)),
    p(row.date+(row.accountId?' · '+accountName(row.accountId):'')),row.note?p(row.note):null,
    actionRow(button('編輯',()=>modal('編輯'+labels[kind],investmentForm(kind,row))),
      button('刪除',()=>confirmAction('刪除投資紀錄？','現金餘額及投資報表將重新計算。',()=>{
        change(next=>{next[collection]=next[collection].filter(item=>item.id!==row.id);},'已刪除投資紀錄');
      }))));
}
function accountHistory(account){
  const rows=[
    ...data.transactions.filter(row=>row.accountId===account.id || row.toId===account.id).map(row=>({row,collection:'transactions'})),
    ...['investmentTrades','dividends'].flatMap(collection=>data[collection].filter(row=>row.accountId===account.id).map(row=>({row,collection})))
  ].sort((a,b)=>byTime(b.row,a.row));
  const checks=data.bankReconciliations.filter(row=>row.accountId===account.id).reverse().sort((a,b)=>b.date.localeCompare(a.date));
  const history=el('div',{className:'stack'},
    checks.length?el('details',{},el('summary',{},'對帳紀錄（'+checks.length+' 筆）'),
      checks.map(row=>el('article',{className:'record'},line(row.date+' · 銀行實際餘額',money(row.actual)),
        line('校正差額',money(row.difference)),bankCorrectionLog(row)))):null,
    rows.length?rows.map(({row,collection})=>collection==='transactions'?transactionCard(row):investmentRecord(row,collection)):empty('此帳戶目前沒有交易。'));
  if(!account.archived) history.prepend(actionRow(button('核對銀行餘額',()=>bankCorrection(account))));
  modal('交易與核對 · '+account.name,history);
}
function accounts(){
  const {balances}=derive(data,{asOf:today()});
  const rows=data.accounts.filter(row=>row.owner===data.settings.scope).sort((a,b)=>Number(a.archived)-Number(b.archived));
  const addAccount=()=>modal('新增帳戶',accountForm());
  const joint=data.settings.scope==='joint';
  return el('div',{className:'stack bank-page'},
    el('div',{className:'bank-page-header'},
      intro('銀行帳戶',joint?'共同資金與實體帳戶':ownerName(data.settings.scope)+'私人帳戶'),
      el('div',{className:'bank-toolbar'},button('新增帳戶',addAccount,'primary'),
        button('記錄轉帳',()=>modal('記錄轉帳',transactionForm('transfer'))))),
    joint?familyPoolPanel():null,
    joint && rows.length?el('h2',{},'既有實體共同帳戶'):null,
    rows.length?el('div',{className:'cards bank-grid'},rows.map(row=>accountCard(row,balances))):joint?null:
      section('帳戶清單',empty('此視角尚未建立帳戶。',button('新增第一個帳戶',addAccount,'primary'))));
}

function investmentForm(kind,row){
  const market=kind==='quote';
  const trade=kind==='buy' || kind==='sell';
  const decimalInput={step:'0.01',inputmode:'decimal'};
  const existing=data.securities.find(item=>item.id===row?.securityId);
  return form([
    textField('code','股票代號',existing?.code,12),textField('name','股票名稱（新標的必填）',existing?.name,60,false),
    dateField(row?.date),
    ...(!market?[accountField('accountId','交割帳戶',row?.accountId??'')]:[]),
    ...(trade?[numeric('shares','股數（1 股為單位）',row?.shares),numeric('fee','手續費及交易稅（TWD）',row?.fee??0,n=>integer(n))]:[]),
    ...(trade || market?[numeric('price',market?'參考股價（TWD／股）':'成交單價（TWD／股）',row?.price,price,decimalInput)]:
      [numeric('amount','入帳金額（TWD）',row?.amount)]),
    noteField(row?.note)
  ],row?'儲存修改':'儲存'+labels[kind],(values,fail)=>{
    const code=values.code.toUpperCase();
    if(!/^[A-Z0-9]{2,12}$/.test(code)){
      fail('code','請輸入 2 至 12 位英數股票代號。');
      return;
    }
    const security=data.securities.find(item=>item.code===code);
    if(!security && !values.name){
      fail('name','請填寫新標的的股票名稱。');
      return;
    }
    const securityId=security?.id??id();
    const item={id:row?.id??id(),createdAt:row?.createdAt??stamp(),securityId,date:values.date,note:values.note};
    const collection=trade?'investmentTrades':market?'priceRecords':'dividends';
    if(!market) item.accountId=values.accountId;
    if(trade) Object.assign(item,{kind,shares:values.shares,fee:values.fee,price:values.price});
    else if(market) item.price=values.price;
    else item.amount=values.amount;
    change(next=>{
      if(!security) next.securities.push({id:securityId,code,name:values.name});
      else if(values.name && values.name!==security.name) upsert(next.securities,{...security,name:values.name});
      upsert(next[collection],item);
    },'已儲存'+labels[kind]);
  }).node;
}
function investments(){
  const {holdings}=derive(data);
  const ids=new Set(data.accounts.filter(row=>row.owner===data.settings.scope).map(row=>row.id));
  const positions=[...holdings.values()].filter(row=>ids.has(row.accountId));
  const history=[
    ...data.investmentTrades.filter(row=>ids.has(row.accountId)).map(row=>({row,collection:'investmentTrades'})),
    ...data.dividends.filter(row=>ids.has(row.accountId)).map(row=>({row,collection:'dividends'}))
  ].sort((a,b)=>byTime(b.row,a.row));
  return el('div',{className:'stack'},intro('股票投資','以股為單位記錄台股與 ETF。交割現金隨成交及股利自動更新。'),
    marketPanel(),
    actionRow(...['buy','sell','dividend','quote'].map(kind=>button(labels[kind],()=>modal(labels[kind],investmentForm(kind)),kind==='buy'?'primary':'ghost'))),
    p('成本按交割帳戶與股票分開，以移動平均法計算。買入費用計入成本，賣出費用及交易稅從成交所得扣除。'),
    positions.length?el('div',{className:'cards'},positions.map(row=>section(securityName(row.securityId),
      p(accountName(row.accountId)+' · '+ownerName(data.settings.scope)),
      line('持有股數',decimal(row.shares)+' 股'),line('持有成本',money(row.cost)),
      line('每股平均成本',row.shares?'NT$ '+decimal(row.cost/row.shares):'—'),
      line('最新參考股價',row.quote?money(row.quote.price)+' · '+row.quote.date:'尚未估價'),
      line('估算市值',row.market===null?'待估價':money(row.market)),
      line('未實現損益',row.unrealized===null?'待估價':money(row.unrealized)),
      line('已實現損益',money(row.realized)),line('股利收入',money(row.dividends))))):
      section('持股與損益',empty('此視角尚無投資紀錄。請先建立交割帳戶，再新增買入紀錄。',link('前往銀行帳戶','#accounts'))),
    section('投資交易紀錄',history.length?history.map(({row,collection})=>investmentRecord(row,collection)):empty('此視角尚無投資交易。')),
    section('全家共用參考股價',data.priceRecords.length?sortNewest(data.priceRecords).map(row=>investmentRecord(row,'priceRecords')):empty('目前沒有參考股價。')));
}

function family(){
  if(cloudEnabled){
    if(cloudKind!=='household') return section('家庭總覽',p('只顯示共同帳本的資產與收支。'),
      button('開啟家庭共同帳本',()=>houseChoices.length?openCloudBook('household',houseChoices[0]):location.hash='#settings','primary'));
    const {assets}=derive(data);
    return el('div',{className:'stack'},intro('家庭總覽','顯示你有權查看的共同資產與收支。'),
      familyPoolPanel(),scopeAssets(assets.joint),budgetPanel('joint'),settlementPanel(true));
  }
  const {total,assets}=derive(data);
  const cash=Object.values(assets).reduce((sum,row)=>sum+row.cash,0);
  const market=Object.values(assets).reduce((sum,row)=>sum+row.market,0);
  const unpriced=Object.values(assets).reduce((sum,row)=>sum+row.unpriced,0);
  const accountsMissing=data.transactions.filter(row=>row.kind==='expense' && !row.accountId).length;
  return el('div',{},intro('家庭報表','合併兩人的個人資產與共同資產，依帳戶所有權各計一次。'),
    el('section',{className:'metrics','aria-label':'家庭資產摘要'},metric('家庭總資產',money(total)),metric('現金資產',money(cash)),metric('已估價投資資產',money(market))),
    familyPoolPanel(),
    unpriced?p('有 '+unpriced+' 筆持股尚未填寫參考股價，家庭總資產目前僅包含已估價持股。','notice'):null,
    accountsMissing?p('有 '+accountsMissing+' 筆支出未指定付款帳戶，這些支出已列入支出報表，尚未反映於現金餘額。','notice'):null,
    el('div',{className:'cards'},members.map(member=>{
      const item=assets[member.id];
      const spending=summarize(data,member.id);
      return section(member.name,line('銀行與現金餘額',money(item.cash)),line('股票估算市值',money(item.market)),line('資產小計',money(item.cash+item.market)),
        line('本月支出',money(spending.month)),line('累計支出',money(spending.total)));
    }),settlementPanel(true)),
    p('總資產依帳戶和持股市值計算。此版本未追蹤負債，因此尚無淨資產報表。'));
}
function download(name,content,type){
  const url=URL.createObjectURL(new Blob([content],{type}));
  const anchor=el('a',{href:url,download:name});
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

/* 試算表可能解譯以特殊字元開頭的文字；匯出時將可能的公式轉成純文字。 */
function csvCell(value){
  const text=String(value??'');
  const safe=typeof value==='string' && /^[\s=+@-]/.test(text)?"'"+text:text;
  return '"'+safe.replaceAll('"','""')+'"';
}
function exportCsv(kind){
  const {balances}=derive(data);
  const formats={
    transactions:[['日期','類型','項目','分類','金額 TWD','帳戶','轉入帳戶','付款人','歸屬','我的分攤','先生分攤','代墊結算','備註'],
      data.transactions.map(row=>{
        const split=data.expenseSplits.find(part=>part.transactionId===row.id);
        return [row.date,labels[row.kind],row.title,row.category,row.amount,accountName(row.accountId),row.toId?accountName(row.toId):'',
          ownerName(row.payer),ownerName(row.scope),split?.me,split?.partner,row.settlement?'是':'',row.note];
      })],
    accounts:[['銀行','暱稱','所有人','類型','幣別','期初餘額','目前餘額','建立日期','已封存'],
      data.accounts.map(row=>[row.bank,row.name,ownerName(row.owner),row.type,row.currency,row.opening,balances.get(row.id),row.date,row.archived?'是':'否'])],
    investments:[['日期','類型','股票','交割帳戶','股數','單價','費用','股利','備註'],
      [...data.investmentTrades,...data.dividends,...data.priceRecords].sort(byTime).map(row=>[row.date,labels[row.kind??(row.amount?'dividend':'quote')],securityName(row.securityId),
        row.accountId?accountName(row.accountId):'',row.shares,row.price,row.fee,row.amount,row.note])]
  };
  const [header,rows]=formats[kind];
  download('暖日記帳-'+kind+'-'+today()+'.csv','\ufeff'+[header,...rows].map(row=>row.map(csvCell).join(',')).join('\r\n'),'text/csv;charset=utf-8');
}
const themeLabels={
  warm:'暖日經典',dark:'深色主題',honey:'維尼風・蜜糖森林',neon:'酷炫夜光',black:'純黑主題',
  'starry-night':'梵谷夜空','summer-picnic':'夏日野餐','winter-snow':'暖冬雪景',candy:'繽紛糖果'
};
const illustratedThemes=['honey','starry-night','summer-picnic','winter-snow','candy'];
const themeGroups=[
  ['經典主題',['warm']],
  ['深色主題',['dark','neon','black']],
  ['插畫主題',illustratedThemes]
];
const themeKey='warm-day-ledger-theme';
let currentTheme='warm';
try {
  const saved=localStorage.getItem(themeKey);
  if(Object.hasOwn(themeLabels,saved)) currentTheme=saved;
} catch {
  /* 無法讀取偏好時沿用暖日經典。 */
}
function applyTheme(){
  const root=document.documentElement;
  root.dataset.theme=currentTheme;
  root.toggleAttribute('data-theme-art',illustratedThemes.includes(currentTheme));
  $('meta[name=theme-color]').content=getComputedStyle(root).getPropertyValue('--paper').trim();
}
applyTheme();

function themeSettings(){
  const groups=el('div',{className:'theme-groups'});
  for(const [title,values] of themeGroups){
    const choices=el('div',{className:'theme-options',role:'group','aria-label':title});
    for(const value of values) choices.append(button([el('span',{className:'theme-swatch','data-palette':value,'aria-hidden':'true'}),themeLabels[value]],()=>{
      currentTheme=value;
      applyTheme();
      for(const choice of groups.querySelectorAll('[data-theme-choice]')) choice.setAttribute('aria-pressed',String(choice.dataset.themeChoice===value));
      try {localStorage.setItem(themeKey,value);}
      catch {toast('主題已切換，目前無法保存偏好。');}
    },'ghost theme-option',{'data-theme-choice':value,'aria-pressed':value===currentTheme}));
    groups.append(el('div',{className:'theme-group'},el('h3',{},title),choices));
  }
  return section('外觀主題',groups);
}

function settings(){
  const file=el('input',{type:'file',id:'backup-file',className:'file-input',accept:'.json,application/json'});
  const feedback=el('p',{role:'alert',className:'error'});
  file.addEventListener('change',async()=>{
    feedback.textContent='';
    const selected=file.files[0];
    if(!selected) return;
    try{
      assert(selected.size<=10*1024*1024,'備份檔案大小不可超過 10 MB。');
      const next=backupData(JSON.parse(await selected.text()));
      confirmAction('還原這份備份？','已檢查 '+backupCountText(next)+'及資料關聯。這份備份會取代此瀏覽器的帳本。',()=>save(next,'已還原備份',{restore:true}),'確認還原');
    }catch(err){
      feedback.textContent=err instanceof SyntaxError?'備份內容不是有效的 JSON。':err.message;
    }finally{file.value='';}
  });
  return el('div',{className:'stack'},intro('設定','管理共同預算，以及此瀏覽器中的備份。'),
    themeSettings(),
    section('每月預算管理',budgetEditor(data.settings.scope,today().slice(0,7))),
    cloudEnabled?cloudSettings():section('備份與匯出',p('資料保存在目前瀏覽器的 localStorage。三種視角共用資料，且沒有登入權限隔離或跨裝置同步。','text-space'),
      actionRow(button('下載 JSON 備份',()=>{
        try{
          const source=loadError?localStorage.getItem(storageKey):JSON.stringify(backupEnvelope(data),null,2);
          assert(source!==null,'目前沒有可下載的原始資料。');
          const exportBackup=()=>download('暖日記帳-'+today()+'.json',source,'application/json');
          confirmAction(data.projects.length?'下載含專案資料的備份？':'下載帳本備份？',
            'JSON 可能包含敏感財務內容，請存放在自己可控制的位置。',()=>{
              exportBackup();
              dialog.close();
            },'確認下載','primary');
        }catch(err){feedback.textContent=err.message;}
      },'primary'),...(!loadError?[
        button('交易 CSV',()=>exportCsv('transactions')),button('帳戶 CSV',()=>exportCsv('accounts')),button('投資 CSV',()=>exportCsv('investments'))
      ]:[])),
      el('div',{className:'field'},el('label',{for:'backup-file'},'選擇 JSON 備份以還原'),file),feedback));
}

const pages={home:()=>daily(true),daily:()=>daily(false),accounts,invest:investments,family,settings,projects:projectsPage};
function render(){
  syncCloudBar();
  if(cloudEnabled){
    $('.sidebar').hidden=!cloudUser || !cloudReady;
    $('#perspective').hidden=true;
    if(!cloudUser || !cloudReady){
      view.replaceChildren(cloudUser?section('雲端帳本',p(cloudPhase),button('重新連線',()=>openCloudBook(cloudKind,cloudHouse))):cloudAuthPanel());
      if(!cloudUser) bindCloudAuth();
      return;
    }
  }
  const date=today();
  const displayed=$('#today');
  displayed.dateTime=date;
  displayed.textContent=new Intl.DateTimeFormat('zh-TW',{month:'long',day:'numeric',weekday:'short'}).format(new Date(date+'T12:00:00'));
  for(const anchor of $('#navigation').querySelectorAll('a')){
    if(anchor.hash==='#'+page) anchor.setAttribute('aria-current','page');
    else anchor.removeAttribute('aria-current');
  }
  $('#perspective').hidden=cloudEnabled || ['family','settings','projects'].includes(page);
  $('#scopes').replaceChildren(...members.map(row=>button(row.name,()=>{
    if(data.settings.scope===row.id) return;
    const next=structuredClone(data);
    next.settings.scope=row.id;
    try{
      if(loadError) data=next;
      else save(next,'',{renderAfter:false});
      render();
      $('#scopes').querySelector('[aria-pressed=true]')?.focus();
    }catch(err){toast(err.message);}
  },'',{'aria-pressed':row.id===data.settings.scope})));
  view.replaceChildren(...(loadError?[p(loadError,'notice')]:[]),pages[page]());
}
function route(focus=false){
  const hash=location.hash.slice(1);
  if(hash==='main') return;
  page=hash.startsWith('projects/')?'projects':Object.hasOwn(pages,hash)?hash:'home';
  if(dialog.open) dialog.close();
  render();
  if(focus){
    window.scrollTo(0,0);
    view.querySelector('h1')?.focus({preventScroll:true});
  }
}
window.addEventListener('hashchange',()=>{
  if(location.hash && location.hash!=='#home') layoutEditing=false;
  route(true);
});
$('.skip').addEventListener('click',event=>{
  event.preventDefault();
  $('#main').focus();
});
initLocalLayout();
initNavigation();
if(location.hash==='#main') render();
else route();
if(cloudEnabled) initCloud();
