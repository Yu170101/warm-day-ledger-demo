'use strict';

const transferPurposeOptions=['自己的帳戶互轉','家庭生活費','夫妻之間轉帳','共同投資出資','個人投資資金',
  '儲蓄／資金調度','代墊款歸還','借款／還款','其他'];
const externalAccountKey='external/source';

function transferMoneyField(name,label,value,allowZero=false,required=true){
  return {name,label,value,type:'text',required,attrs:{inputmode:'numeric',autocomplete:'off',placeholder:allowZero?'0':'例如 5,000'},
    parse:raw=>{
      if(!raw && !required) return {value:0};
      const result=parseBankBalance(raw);
      if(result.error) return raw?result:{error:'請輸入'+label+'。'};
      if(result.value<0 || (!allowZero && result.value===0)) return {error:allowZero?'請輸入 0 或正整數。':'請輸入大於 0 的整數。'};
      return result;
    }};
}

function transferEditor(row,accountId){
  const available=data.accounts.filter(item=>!item.archived);
  if(!row && !available.length){
    return el('div',{className:'stack'},p('請先新增至少一個要記帳的銀行或現金帳戶。'),
      button('新增帳戶',()=>modal('新增帳戶',accountForm()),'primary'));
  }
  const transferAccounts=selected=>[
    ...accountOptions(selected),[externalAccountKey,'外部帳戶／未納入管理']
  ];
  const inbound=Boolean(row?.externalSource),outbound=Boolean(row?.externalDestination);
  const source=inbound?externalAccountKey:row?.accountId??accountId??'';
  const destination=outbound?externalAccountKey:inbound?row.accountId:row?.toId??'';
  const purposes=[...new Set([...transferPurposeOptions,...data.transactions.map(item=>item.transferPurpose).filter(Boolean)])];
  const legacy=Boolean(row && !isReconciled(row));
  const editor=form([
    {...dateField(row?.date),label:'轉帳日期'},
    transferMoneyField('amount','轉帳金額',row?.amount),
    selectField('accountId','轉出帳戶',transferAccounts(source),source),
    selectField('toId','轉入帳戶',transferAccounts(destination),destination),
    textField('externalSource','外部轉出帳戶暱稱',row?.externalSource,80),
    textField('externalDestination','外部轉入帳戶暱稱',row?.externalDestination,80),
    selectField('purpose','轉帳用途',[...options(purposes),['custom-purpose','新增自訂用途']],row?.transferPurpose??'自己的帳戶互轉'),
    textField('customPurpose','自訂用途',undefined,80),
    noteField([row?.note,row?.reconcileNote].filter(Boolean).join('\n')),
    transferMoneyField('fee','手續費（選填）',row?.fee??0,true,false),
    textField('reference','銀行交易參考（選填）',row?.reference,100,false),
    ...(!cloudEnabled || row?.settlement?[selectField('settlement','共同代墊結算（選填）',[['no','不另外登記'],['yes','登記已完成的代墊結算']],row?.settlement?'yes':'no')]:[]),
    ...(legacy?[selectField('status','舊紀錄核對狀態',options(transferStatuses),transferStatus(row)),
      {...transferMoneyField('received','實際轉入（選填）',row?.received,true,false),
        parse:raw=>raw?transferMoneyField('received','實際轉入',null,true).parse(raw):{value:null}}]:[])
  ],row?'儲存修改':'記錄已完成轉帳',(values,fail)=>{
    if(!dialog.open) return;
    const fromExternal=values.accountId===externalAccountKey;
    const toExternal=values.toId===externalAccountKey;
    if(values.accountId===values.toId){
      fail('toId',fromExternal?'至少一端須為已管理帳戶。':'轉入帳戶須與轉出帳戶不同。');return;
    }
    const settlement=values.settlement==='yes';
    if(settlement){
      const owners=[values.accountId,values.toId].map(key=>data.accounts.find(item=>item.id===key)?.owner);
      if(!owners.includes('me') || !owners.includes('partner')){
        fail('toId','代墊結算須連結兩人的個人帳戶。');return;
      }
    }
    const status=legacy?values.status:'已核對';
    if(status==='已核對' && values.date>today()){
      fail('date','已完成的轉帳日期不可晚於今天。');return;
    }
    const received=status==='已核對' && (!legacy || values.received===null)?values.amount:values.received??null;
    if(status==='已核對' && received!==values.amount || status==='金額不符' && (received===null || received===values.amount)){
      fail('received','實收金額與核對狀態不一致。');return;
    }
    const transferPurpose=values.purpose==='custom-purpose'?values.customPurpose:values.purpose;
    const title=row?.title??transferPurpose;
    const item={id:row?.id??id(),createdAt:row?.createdAt??stamp(),kind:fromExternal?'income':'transfer',
      date:values.date,title,amount:values.amount,accountId:fromExternal?values.toId:values.accountId,note:values.note,
      status,received,fee:values.fee,reference:values.reference,reconcileNote:'',transferPurpose};
    if(fromExternal){
      item.externalSource=values.externalSource;
      if(row?.projectId) item.projectId=row.projectId;
    }else {
      item.settlement=settlement;
      if(toExternal) item.externalDestination=values.externalDestination;
      else item.toId=values.toId;
    }
    change(next=>{
      upsert(next.transactions,item);
      appendTransferAudit(next,item);
      if(row?.projectId!==item.projectId){
        for(const document of next.projectDocuments) if(document.transactionId===item.id) document.transactionId='';
      }
    },'已儲存轉帳紀錄');
  });
  const {controls}=editor;
  const folder=el('details',{className:'transfer-advanced'},el('summary',{},'更多選項'));
  const advanced=el('div',{className:'form-grid'});
  for(const key of ['fee','reference','settlement','status','received']){
    if(controls[key]) advanced.append(controls[key].closest('.field'));
  }
  folder.append(advanced);
  editor.node.querySelector('.form-error').before(folder);
  controls.amount.closest('.field').classList.add('transfer-amount');
  for(const key of ['amount','fee','received']) if(controls[key]) formatBalanceInput(controls[key]);
  const flow=el('div',{className:'transfer-flow',role:'group','aria-label':'轉帳資金流向'});
  const sourceColumn=el('div',{className:'transfer-endpoint'},controls.accountId.closest('.field'),controls.externalSource.closest('.field'));
  const destinationColumn=el('div',{className:'transfer-endpoint'},controls.toId.closest('.field'),controls.externalDestination.closest('.field'));
  controls.purpose.closest('.field').before(flow);
  flow.append(sourceColumn,el('span',{className:'transfer-direction','aria-hidden':'true'},'→'),destinationColumn);
  const names=el('datalist',{id:controls.externalSource.id+'-suggestions'});
  function refreshSources(){
    const candidates=new Set([...data.externalSources.map(item=>item.name),
      ...data.transactions.flatMap(item=>[item.externalSource,item.externalDestination]).filter(Boolean)]);
    names.replaceChildren(...[...candidates].sort((a,b)=>a.localeCompare(b,'zh-TW')).map(value=>el('option',{value})));
  }
  const savedSource=button('儲存為常用來源',()=>{
    const field=controls.accountId.value===externalAccountKey?controls.externalSource:controls.externalDestination;
    const name=field.value.trim();
    if(!name){toast('請先輸入外部帳戶暱稱。');field.focus();return;}
    if(data.externalSources.some(item=>item.name===name)){toast('這個來源已儲存。');return;}
    try{
      const next=structuredClone(data);
      next.externalSources.push({id:id(),name});
      save(next,'已儲存常用來源',{renderAfter:false});
      refreshSources();
    }catch(error){toast(error.message);}
  });
  const suggestions=el('div',{className:'field full'},names,savedSource);
  flow.after(suggestions);
  controls.externalSource.setAttribute('list',names.id);
  controls.externalDestination.setAttribute('list',names.id);
  function refresh(){
    const fromExternal=controls.accountId.value===externalAccountKey;
    const toExternal=controls.toId.value===externalAccountKey;
    editor.show('externalSource',fromExternal);
    editor.show('externalDestination',toExternal);
    editor.show('customPurpose',controls.purpose.value==='custom-purpose');
    if(controls.settlement) editor.show('settlement',!fromExternal&&!toExternal);
    suggestions.hidden=!fromExternal&&!toExternal;
  }
  for(const key of ['accountId','toId','purpose']) controls[key].addEventListener('change',refresh);
  refreshSources();
  refresh();
  return editor.node;
}

function appendTransferAudit(next,row){
  next.transferAudit.push({id:id(),transferId:row.id,date:today(),createdAt:stamp(),status:transferStatus(row),amount:row.amount,
    received:row.received??null,fee:row.fee??0});
}
function transferDetails(row){
  const difference=transferDifference(row);
  const history=data.transferAudit.filter(item=>item.transferId===row.id).sort((a,b)=>(a.createdAt??0)-(b.createdAt??0));
  return el('div',{className:'transfer-details'},
    el('span',{className:'tag'},isReconciled(row) && row.transferPurpose?'已完成':transferStatus(row)),
    row.received!=null?line('實際轉入',money(row.received)):null,
    difference?line('轉入差額（實收－預計）',money(difference)):null,
    el('p',{},'手續費 '+money(row.fee??0)+(row.reference?' · 銀行參考 '+row.reference:'')),
    row.reconcileNote?p(row.reconcileNote):null,
    history.length?el('details',{},el('summary',{},'變更紀錄（'+history.length+'）'),
      history.map(item=>p(item.date+' · '+item.status+' · '+money(item.amount)+(item.received===null?'':' · 實收 '+money(item.received))))):null);
}
function cancelTransfer(row){
  confirmAction('取消轉帳？','取消後，這筆轉帳的雙邊金額及手續費將從帳面移除。轉帳與變更紀錄仍會保留。',()=>{
    change(next=>{
      const cancelled={...row,status:'取消',received:row.received??row.amount,fee:row.fee??0,
        reference:row.reference??'',reconcileNote:row.reconcileNote??''};
      upsert(next.transactions,cancelled);
      appendTransferAudit(next,cancelled);
    },'已取消轉帳');
  },'確認取消轉帳');
}
function accountEnvelopeSettings(account,row){
  const include=el('input',{type:'checkbox',name:'includeInEstimate'});
  include.checked=row?.includeInEstimate!==false;
  const editor=form([
    textField('name','預留名稱',row?.name),
    selectField('category','用途',options(envelopeCategories),row?.category??'其他自訂項目'),
    selectField('icon','圖示',Object.entries(shortcutIcons).map(([key,value])=>[key,value]),row?.icon??'other'),
    selectField('color','預留顏色',[['sage','鼠尾草綠'],['peach','蜜桃粉'],['blue','霧藍']],row?.color??'sage'),
    numeric('target','目標金額（TWD）',row?.target??0,n=>integer(n)),
    numeric('reserved','已預留金額（TWD）',row?.reserved??0,n=>integer(n)),
    {...dateField(row?.start),name:'start',label:'開始日期'},
    {...dateField(row?.end??''),name:'end',label:'結束日期（選填）',required:false},
    {...dateField(row?.due),name:'due',label:'預計付款日期'},
    {...dateField(row?.reminder??''),name:'reminder',label:'提醒日期（選填）',required:false},
    selectField('repeat','重複週期',options(['不重複','每月','每年']),row?.repeat??'不重複'),
    selectField('status','預留狀態',options(envelopeStatuses),row?.status??'預留中'),
    projectNote(row?.note)
  ],'儲存預留',(values,fail)=>{
    if(!dialog.open) return;
    if(values.reserved>values.target){fail('reserved','預留金額不可高於目標。');return;}
    if(values.end && values.end<values.start){fail('end','結束日期須晚於或等於開始日期。');return;}
    change(next=>{
      const before=envelopeReport(next,account.id).available;
      upsert(next.envelopes,{id:row?.id??id(),accountId:account.id,owner:account.owner,currency:'TWD',
        createdAt:row?.createdAt??stamp(),updatedAt:stamp(),...values,includeInEstimate:include.checked});
      const after=envelopeReport(next,account.id).available;
      assert(after>=0 || after>=before,'可用資金不足，請降低預留金額。');
    },'已儲存預留款項');
  });
  editor.controls.category.addEventListener('change',()=>{
    if(!row?.id && editor.controls.category.value==='家庭共同生活費' && Number(editor.controls.target.value)===0){
      editor.controls.target.value=0;
    }
  });
  const preview=el('div',{className:'envelope-estimate',role:'status'});
  editor.node.querySelector('.form-actions').before(el('label',{className:'favorite-check'},include,'納入預估'),preview);
  function showEstimate(){
    const {target,reserved,start,end,status}=editor.controls;
    if(!target.value || !reserved.value || !integer(Number(target.value)) || !integer(Number(reserved.value)) ||
      Number(reserved.value)>Number(target.value) || !isDate(start.value) || (end.value && end.value<start.value)){
      preview.replaceChildren(p('輸入有效的預留金額與日期後，即可預覽剩餘金額。'));
      return;
    }
    const draft={id:row?.id,accountId:account.id,target:Number(target.value),reserved:Number(reserved.value),
      start:start.value,end:end.value,status:status.value,includeInEstimate:include.checked};
    const candidate={...data,envelopes:[...data.envelopes.filter(item=>item.id!==row?.id),draft]};
    try{
      const report=envelopeReport(candidate,account.id);
      preview.replaceChildren(line('依目前填寫金額預留後',money(report.available)),envelopeEstimate(report));
    }catch(error){preview.replaceChildren(p(error.message,'error'));}
  }
  editor.node.addEventListener('input',showEstimate);
  editor.node.addEventListener('change',showEstimate);
  showEstimate();
  modal((row?.id?'編輯預留':'新增預留')+' · '+account.name,editor.node);
}
function nextEnvelopeCycle(account,row){
  const months=row.repeat==='每月'?1:12;
  const shift=value=>{
    if(!value) return '';
    const date=new Date(value+'T00:00:00Z');
    const day=date.getUTCDate();
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth()+months+1,0);
    date.setUTCDate(Math.min(day,date.getUTCDate()));
    return date.toISOString().slice(0,10);
  };
  accountEnvelopeSettings(account,{...row,id:undefined,createdAt:undefined,reserved:0,status:'預留中',
    start:shift(row.start),end:shift(row.end),due:shift(row.due),reminder:shift(row.reminder)});
}
function envelopeMove(account,report){
  const active=report.rows.filter(row=>row.active);
  if(active.length<2){modal('重新分配預留',p('請先建立兩個有效的私人預留。'));return;}
  modal('重新分配預留',form([
    selectField('from','轉出項目',active.map(row=>[row.id,row.name]),active[0].id),
    selectField('to','轉入項目',active.map(row=>[row.id,row.name]),active[1].id),
    numeric('amount','重新分配金額（TWD）',null)
  ],'確認分配',(values,fail)=>{
    const from=active.find(row=>row.id===values.from),to=active.find(row=>row.id===values.to);
    if(from.id===to.id){fail('to','請選擇另一筆預留。');return;}
    if(values.amount>from.available || to.reserved+values.amount>to.target){
      fail('amount','轉出預留不足，或轉入後超過目標。');return;
    }
    change(next=>{
      upsert(next.envelopes,{...next.envelopes.find(row=>row.id===from.id),reserved:from.reserved-values.amount,updatedAt:stamp()});
      upsert(next.envelopes,{...next.envelopes.find(row=>row.id===to.id),reserved:to.reserved+values.amount,updatedAt:stamp()});
    },'已重新分配，銀行餘額維持原值');
    accountEnvelopes(account);
  }).node);
}
function accountEnvelopes(account){
  const report=envelopeReport(data,account.id);
  modal('預留管理 · '+account.name,el('div',{className:'stack'},
    line('銀行帳面餘額',money(report.balance)),line('有效預留',money(report.reserved)),line('可自由使用',money(report.available)),
    report.available<0?p('預留超過帳面餘額，請調整配置。','notice'):null,
    actionRow(button('新增預留',()=>accountEnvelopeSettings(account),'primary'),button('重新分配',()=>envelopeMove(account,report))),
    report.rows.length?report.rows.map(row=>el('article',{className:'record'},
      el('h3',{},shortcutIcons[row.icon]+' '+row.name),
      p(row.category+' · '+(row.status==='取消'?'取消':row.paid>=row.target&&row.target>0?'已付款':row.paid>0?'部分付款':row.status)),
      p('預計付款 '+row.due+' · '+dueLabel(row.due)+' · '+row.repeat),
      row.reminder && row.reminder<=today() && row.status==='預留中' && row.paid<row.target?p('已到提醒日期','notice'):null,
      line('目標／已付款',money(row.target)+'／'+money(row.paid)),line('剩餘預留',money(row.available)),
      row.target?el('div',{className:'envelope-progress','data-color':row.color},
        p('已準備 '+decimal(Math.min(100,Math.max(row.reserved,row.paid)/row.target*100))+'%'),
        el('progress',{max:row.target,value:Math.min(row.target,Math.max(row.reserved,row.paid)),'aria-label':'預留完成比例'})):null,
      row.shortfall?line('尚缺預留',money(row.shortfall)):null,
      estimateToggle(account,row),
      actionRow(button('編輯預留',()=>accountEnvelopeSettings(account,row)),
        !account.archived && !['已付款','取消'].includes(row.status)?button('記錄預留付款',()=>openEnvelopeExpense(account,row)):null,
        row.repeat!=='不重複' && (row.paid>=row.target || row.status==='已付款')?button('建立下一期',()=>nextEnvelopeCycle(account,row)):null)))
      :p('尚未建立預留款項。'),envelopeEstimate(report)));
}
function estimateToggle(account,row){
  const check=el('input',{type:'checkbox','aria-label':'納入預估 · '+row.name,'data-estimate-id':row.id});
  check.checked=row.includeInEstimate!==false;
  check.addEventListener('change',()=>{
    try{
      change(next=>{
        const envelope=next.envelopes.find(item=>item.id===row.id);
        envelope.includeInEstimate=check.checked;
        envelope.updatedAt=Math.max(stamp(),envelope.updatedAt);
      },'已更新預估設定');
      accountEnvelopes(account);
      dialog.querySelector('[data-estimate-id="'+CSS.escape(row.id)+'"]')?.focus();
    }catch(error){
      check.checked=!check.checked;
      toast(error.message);
    }
  });
  return el('label',{className:'favorite-check'},check,'納入預估');
}
function envelopeEstimate(report){
  return el('div',{className:'envelope-estimate'},
    line('預估剩餘金額',money(report.projectedRemaining)),
    p('依勾選項目的未完成目標估算。未勾選的項目仍保留已預留金額。'),
    report.projectedRemaining<0?p('預估資金缺口 '+money(-report.projectedRemaining),'error'):null);
}

function dueLabel(date){
  const days=Math.round((Date.parse(date)-Date.parse(today()))/86400000);
  return days>0?'剩 '+days+' 天':days===0?'今天到期':'已逾期 '+(-days)+' 天';
}
function openEnvelopeExpense(account,envelope,commitment){
  modal('記錄實際付款',expenseForm(undefined,{
    title:commitment?.name??envelope?.name,amount:commitment?.amount??null,
    category:envelope?.category==='醫療費'?'醫療':'生活',
    scope:account.owner,accountId:account.id,envelopeId:envelope?.id,commitmentId:commitment?.id
  }));
}

function parseBankBalance(raw){
  const text=raw.normalize('NFKC').replace(/^−/,'-');
  if(!text) return {error:'請輸入銀行實際餘額，可填 0 元。'};
  if(!/^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(text)){
    return {error:'請輸入新台幣整數，例如 30,000、0 或 -500。'};
  }
  const value=Number(text.replaceAll(',',''));
  return Number.isSafeInteger(value)?{value}:{error:'金額超出可處理範圍，請輸入 ±9,007,199,254,740,991 元以內。'};
}

function balanceField(required=true){
  return {name:'actual',label:required?'銀行實際餘額（TWD）':'手動校正目前銀行餘額（TWD，選填）',
    type:'text',required,parse:value=>!required && !value?{value:null}:parseBankBalance(value),
    attrs:{inputmode:'numeric',autocomplete:'off',autofocus:required?'':undefined,placeholder:'例如 30,000'}};
}

function formatBalanceInput(amount){
  const grouped=new Intl.NumberFormat('zh-TW');
  amount.addEventListener('focus',()=>{
    const result=parseBankBalance(amount.value.trim());
    if(!result.error) amount.value=String(result.value);
  });
  amount.addEventListener('blur',()=>{
    const result=parseBankBalance(amount.value.trim());
    if(!result.error) amount.value=grouped.format(result.value);
  });
}

function recordBankCorrection(next,account,values){
  const balance=derive(next,{asOf:values.date}).balances.get(account.id);
  const difference=values.actual-balance;
  assert(Number.isSafeInteger(difference),'校正差額超出可處理範圍，請核對輸入金額與帳面餘額。');
  const transactionId=difference?id():'';
  if(difference) next.transactions.push({id:transactionId,createdAt:stamp(),kind:'adjustment',accountId:account.id,
    title:'銀行對帳校正',date:values.date,amount:difference,note:values.note});
  next.bankReconciliations.push({id:id(),accountId:account.id,transactionId,date:values.date,
    actual:values.actual,difference,note:values.note,createdAt:Date.now()});
}

function bankCorrectionLog(row){
  const when=row.createdAt===undefined?row.date:new Intl.DateTimeFormat('zh-TW',{
    year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'
  }).format(row.createdAt);
  return el('small',{className:'bank-checked'},'記錄時間 '+when+' · '+(row.note||'未填備註'));
}

function bankCorrection(account){
  const editor=form([
    dateField(),balanceField(),
    {...projectNote(),label:'校正備註（選填）'}
  ],'確認對帳',(values,fail)=>{
    if(!dialog.open) return;
    if(values.date>today() || (account.balanceDate && values.date<account.balanceDate)){
      fail('date','請選擇基準日之後且不晚於今天的日期。');return;
    }
    try{change(next=>recordBankCorrection(next,account,values),'已完成銀行對帳');}
    catch(error){fail('actual',error.message);}
  });
  formatBalanceInput(editor.controls.actual);
  modal('銀行對帳 · '+account.name,editor.node);
}

function setExpenseEnvelope(next,item,envelopeId,commitmentId){
  const existing=next.envelopeLinks.find(row=>row.transactionId===item.id);
  if(envelopeId) upsert(next.envelopeLinks,{id:existing?.id??id(),transactionId:item.id,envelopeId,date:item.date,amount:item.amount});
  else if(existing) next.envelopeLinks=next.envelopeLinks.filter(row=>row.id!==existing.id);
  const commitment=next.commitments.find(row=>row.transactionId===item.id || row.id===commitmentId);
  if(commitment){
    assert(commitment.accountId===item.accountId,'此支出已連結待扣款，請先解除待扣款關聯。');
    commitment.amount=item.amount;
    commitment.status='已扣帳';
    commitment.transactionId=item.id;
  }
}

function commitmentEditor(account,row){
  const expenses=sortNewest(data.transactions.filter(item=>item.kind==='expense' && item.accountId===account.id && item.date<=today() &&
    !data.commitments.some(other=>other.id!==row?.id && other.transactionId===item.id)));
  const editor=form([
    textField('name','待扣款名稱',row?.name),dateField(row?.date),
    numeric('amount','金額（TWD）',row?.amount),
    selectField('status','扣帳狀態',options(commitmentStates),row?.status??'已確認'),
    selectField('envelopeId','已包含於下列預留（選填）',[['','未包含'],...data.envelopes.filter(item=>item.accountId===account.id)
      .map(item=>[item.id,item.name])],row?.envelopeId??'',false),
    selectField('transactionId','連結既有支出',[['','請選擇'],...expenses.map(item=>[item.id,item.date+' · '+item.title+' · '+money(item.amount)])],row?.transactionId??''),
    projectNote(row?.note)
  ],'儲存待扣款',(values,fail)=>{
    if(!dialog.open) return;
    const transactionId=values.status==='已扣帳'?values.transactionId:'';
    const posted=expenses.find(item=>item.id===transactionId);
    if(posted && posted.amount!==values.amount){fail('transactionId','實際支出與待扣款金額須相符。');return;}
    change(next=>{
      upsert(next.commitments,{id:row?.id??id(),accountId:account.id,...values,transactionId});
      if(posted && values.envelopeId){
        const existing=next.envelopeLinks.find(item=>item.transactionId===posted.id);
        assert(!existing || existing.envelopeId===values.envelopeId,'此支出已關聯另一筆預留。');
        setExpenseEnvelope(next,posted,values.envelopeId);
      }
    },'已儲存待扣款');
    accountForecast(account);
  });
  function refresh(){editor.show('transactionId',editor.controls.status.value==='已扣帳');}
  editor.controls.status.addEventListener('change',refresh);
  refresh();
  modal('待扣款設定',editor.node);
}

function accountForecast(account){
  const pending=data.commitments.filter(row=>row.accountId===account.id);
  const future=sortNewest(data.transactions.filter(row=>{
    if(row.kind==='transfer') return [row.accountId,row.toId].includes(account.id) && transferStatus(row)!=='取消' &&
      (!isReconciled(row) || row.date>today());
    return row.accountId===account.id && (row.externalSource?transferStatus(row)!=='取消' && (!isReconciled(row) || row.date>today()):row.date>today());
  }));
  modal('未來資金預測 · '+account.name,el('div',{className:'stack'},
    p('預計收入、未確定支出與未核對轉帳在此顯示。只有確認待扣款會預留其未被預留涵蓋的部分。'),
    button('新增待扣款',()=>commitmentEditor(account),'primary'),
    pending.map(row=>el('article',{className:'record'},line(row.name,money(row.amount)),p(row.date+' · '+row.status),
      row.note?p(row.note):null,actionRow(row.status!=='已扣帳'?button('編輯待扣款',()=>commitmentEditor(account,row)):null,
        !account.archived && ['預計','已確認'].includes(row.status)?button('記錄已扣帳',()=>openEnvelopeExpense(account,
          data.envelopes.find(item=>item.id===row.envelopeId),row)):null))),
    future.map(row=>el('article',{className:'record'},line(row.title,money(row.amount)),
      p(row.date+' · '+labels[row.kind]+' · '+(row.kind==='transfer' || row.externalSource?transferStatus(row):'未到日期')))),
    !pending.length && !future.length?p('目前沒有預計資金異動。'):null));
}

function accountCard(account,balances){
  const report=envelopeReport(data,account.id,today(),balances);
  const latest=data.bankReconciliations.filter(row=>row.accountId===account.id).reverse().sort((a,b)=>b.date.localeCompare(a.date))[0];
  const canManage=!cloudEnabled || cloudKind==='personal';
  const canChange=!account.archived;
  const history=()=>accountHistory(account);
  const reconcile=()=>bankCorrection(account);
  const addReserve=()=>accountEnvelopeSettings(account);
  const archive=()=>{
    const toggle=()=>change(next=>upsert(next.accounts,{...account,archived:!account.archived}),account.archived?'已解除封存':'已封存帳戶');
    if(account.archived) toggle();
    else confirmAction('封存帳戶？','既有紀錄與餘額會保留於報表。封存後無法將新交易指定至此帳戶。',toggle,'確認封存');
  };
  const more=el('details',{className:'bank-more'});
  const trigger=el('summary',{'aria-label':'更多帳戶操作 · '+account.name},'更多');
  const moreButton=(label,action)=>button(label,()=>{more.open=false;action();});
  more.append(trigger,el('div',{className:'bank-menu'},
    canManage?moreButton('管理預留款項',()=>accountEnvelopes(account)):null,
    canChange?moreButton('記錄支出',()=>modal('新增支出',expenseForm(undefined,{scope:account.owner,accountId:account.id}))):null,
    moreButton('編輯帳戶',()=>modal('編輯帳戶',accountForm(account))),
    moreButton(canChange?'封存帳戶':'解除封存',archive)));
  more.addEventListener('keydown',event=>{
    if(event.key==='Escape' && more.open){
      event.stopPropagation();
      more.open=false;
      trigger.focus();
    }
  });
  const heading=el('header',{className:'bank-card-header'},
    el('div',{className:'bank-card-title'},el('h2',{},account.name),p(account.bank+' · '+account.type),
      el('div',{className:'bank-tags'},el('span',{className:'tag'},account.owner==='joint'?'家庭共享':'私人帳戶'),
        account.archived?el('span',{className:'tag'},'已封存'):null),
      p(latest?'最近核對 '+latest.date+' · 銀行實際餘額 '+money(latest.actual):'網站帳面餘額，尚未核對銀行實際餘額','bank-checked muted'),
      latest?bankCorrectionLog(latest):null),
    more);
  const safe=el('div',{className:'safe-to-spend'},
    el('span',{},'安心可花'),el('strong',{},money(report.available)),
    report.available<0?el('div',{className:'bank-shortfall'},
      el('p',{},'資金不足，缺口 '+money(-report.available)),
      el('div',{className:'bank-actions'},button('查看交易明細',history),canChange?button('核對銀行餘額',reconcile):null)):null);
  const details=el('section',{className:'bank-breakdown','aria-label':'金額明細'},
    line('網站帳面餘額',money(report.balance)),line('已預留資金',money(report.privateReserved)),
    !cloudEnabled && account.owner!=='joint'?line('夫妻共同預留',money(report.poolReserved)):null,
    line('其他已確認待扣款項',money(report.pending)),line('安心可花金額',money(report.available)),
    el('details',{className:'bank-opening'},el('summary',{},'期初餘額與起算資料'),
      line('期初餘額',money(account.opening)),
      p('建立日期 '+account.date+' · '+(account.balanceDate?'基準日 '+account.balanceDate:'沿用既有流水起算'))));
  const envelopes=canManage?bankEnvelopePreview(account,report,addReserve):null;
  const actions=el('footer',{className:'bank-actions bank-card-actions'},
    canManage && canChange?button('新增資金預留',addReserve,'primary'):null,
    button('交易與核對',history),canManage?button('未來資金預測',()=>accountForecast(account)):null,
    !cloudEnabled && canChange && account.owner!=='joint'?button('分配共同資金',()=>poolAllocationForm(account.id)):null);
  return el('article',{className:'panel bank-card'},heading,safe,details,envelopes,actions);
}

function bankEnvelopePreview(account,report,addReserve){
  const items=[...report.rows].sort((a,b)=>Number(b.active)-Number(a.active)||a.due.localeCompare(b.due));
  const rows=items.slice(0,3).map(row=>{
    const covered=Math.min(row.target,row.paid+row.available);
    const percent=row.target?covered/row.target*100:0;
    const outstanding=Math.max(0,row.target-covered);
    const lead=Math.round((Date.parse(row.due)-Date.parse(today()))/86400000);
    const soon=row.active && outstanding>0 && lead<=7;
    return el('article',{className:'bank-envelope'+(soon?' is-due':''),'data-color':row.color},
      el('div',{className:'row-top'},el('h4',{},shortcutIcons[row.icon]+' '+row.name),
        soon?el('span',{className:'tag'},lead<0?'已逾期':'即將到期'):null),
      p('預計付款 '+row.due+' · '+dueLabel(row.due)),
      line('目標金額',money(row.target)),line('目前已預留',money(row.available)),
      line('尚缺金額',['取消','已付款'].includes(row.status)?'—':money(outstanding)),
      el('div',{className:'row-top bank-progress-label'},p('準備進度'),el('strong',{},decimal(percent)+'%')),
      el('progress',{max:row.target||1,value:covered,'aria-label':row.name+'準備進度'}));
  });
  return el('section',{className:'bank-envelopes'},
    el('div',{className:'row-top'},el('h3',{},'預留款項'),
      items.length>3?button('查看全部',()=>accountEnvelopes(account)):null),
    items.length?rows:el('div',{className:'bank-envelope bank-envelope-empty'},
      p('還沒有預留款項。可先為下一筆生活費或帳單預留。'),
      !account.archived?button('新增第一筆預留',addReserve):null),
    items.length?envelopeEstimate(report):null);
}

