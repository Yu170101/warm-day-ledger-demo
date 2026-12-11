'use strict';

function eligiblePoolAccounts(owner){
  return data.accounts.filter(row=>['me','partner'].includes(row.owner) && !row.archived && (!owner || row.owner===owner));
}
function poolAllocationForm(accountId='',release=false){
  const accounts=eligiblePoolAccounts();
  if(!accounts.length){modal('共同資金分配',p('先到個人視角新增一個實體帳戶。'));return;}
  const editor=form([
    selectField('accountId','實際存放帳戶',accounts.map(row=>[row.id,ownerName(row.owner)+' · '+row.name]),
      accounts.some(row=>row.id===accountId)?accountId:accounts[0].id),
    dateField(),selectField('purpose','共同資金用途',options(poolPurposes),poolPurposes[0]),
    transferMoneyField('amount',release?'退回金額（TWD）':'分配金額（TWD）',null),
    noteField()
  ],release?'確認退回私人資金':'確認分配',(values,fail)=>{
    if(!dialog.open) return;
    if(values.date>today()){fail('date','已確認的分配日期不可晚於今天。');return;}
    const account=accounts.find(row=>row.id===values.accountId);
    const limit=maxAmount(account.id,values.purpose,values.date);
    if(values.amount>limit){
      fail('amount',release?'超過可退回的共同資金。':'超過私人可分配的資金，請調整金額。');return;
    }
    change(next=>{
      next.poolAllocations.push({id:id(),poolId:familyPoolId,accountId:account.id,owner:account.owner,operator:'local',
        kind:release?'release':'allocate',date:values.date,purpose:values.purpose,amount:values.amount,
        note:values.note,createdAt:stamp(),confirmed:true});
    },release?'已退回私人可用資金':'已分配共同資金');
  });
  function maxAmount(account,purpose,date){
    if(release) return Math.max(0,poolBalance(data,account,date,purpose));
    return Math.max(0,Math.min(envelopeReport(data,account,date).available,envelopeReport(data,account).available));
  }
  const slider=el('input',{type:'range',min:0,step:1,'aria-label':'用滑桿調整共同資金金額'});
  const info=p('');
  const sliderRow=el('div',{className:'pool-slider'},info,slider);
  editor.controls.amount.closest('.field').after(sliderRow);
  function refresh(){
    const {accountId,purpose,date,amount}=editor.controls;
    const limit=isDate(date.value)?maxAmount(accountId.value,purpose.value,date.value):0;
    slider.max=limit;
    slider.disabled=limit===0;
    const parsed=parseBankBalance(amount.value.trim());
    slider.value=parsed.error?0:Math.max(0,Math.min(limit,parsed.value));
    info.textContent=(release?'可退回 ':'可分配 ')+money(limit);
    slider.setAttribute('aria-valuetext',money(Number(slider.value)));
  }
  slider.addEventListener('input',()=>{
    editor.controls.amount.value=slider.value;
    editor.controls.amount.dispatchEvent(new Event('input',{bubbles:true}));
  });
  editor.node.addEventListener('input',refresh);
  editor.node.addEventListener('change',refresh);
  formatBalanceInput(editor.controls.amount);
  refresh();
  modal(release?'退回私人可用資金':'分配共同資金',el('div',{className:'stack'},p('只調整資金用途，銀行帳面餘額維持原值。'),editor.node));
}

function applyPoolExpense(original,item,values,fail){
  const bank=data.accounts.find(row=>row.id===item.accountId);
  if(item.scope!=='joint' || !bank || bank.owner!==item.payer || !['me','partner'].includes(item.payer)){
    fail('accountId','請選擇付款人名下的私人銀行帳戶。');return false;
  }
  if(item.date>today()){
    fail('date','共同資金付款請填實際付款日期。');return false;
  }
  const available=poolBalance(data,bank.id,item.date,values.poolPurpose,original?.id);
  if(item.amount>available && values.poolShortfall!=='advance'){
    fail('poolShortfall','共同預留不足。請先分配共同資金、記錄實際轉帳，或選擇由付款人私人資金代墊。');
    return false;
  }
  item.poolPurpose=values.poolPurpose;
  item.poolPortion=Math.min(item.amount,available);
  return true;
}

function attachPoolExpenseControls(editor,row,shortcut){
  const {controls}=editor;
  const feedback=p('','pool-expense-feedback');
  const box=el('div',{className:'pool-expense-actions'},feedback,
    actionRow(button('增加共同預留',()=>poolAllocationForm(controls.accountId.value)),
      button('先記錄實際轉帳',()=>modal('記錄轉帳',transactionForm('transfer')))));
  controls.poolShortfall.closest('.field').after(box);
  let manuallyChosen=Boolean(row || shortcut?.poolPurpose);
  function refresh(){
    const bank=data.accounts.find(item=>item.id===controls.accountId.value);
    const joint=controls.scope.value==='joint' && bank && bank.owner!=='joint';
    const date=controls.date.value;
    const eligible=joint && (Boolean(shortcut?.poolPurpose) || Boolean(row?.poolPurpose) ||
      data.poolAllocations.some(item=>item.accountId===bank.id));
    if(eligible && !manuallyChosen){
      controls.poolPurpose.value=poolPurposes[0];
    }
    editor.show('poolPurpose',Boolean(eligible));
    const usingPool=eligible && controls.poolPurpose.value;
    const amount=Number(controls.amount.value);
    const available=usingPool?poolBalance(data,bank.id,date,controls.poolPurpose.value,row?.id):0;
    const short=usingPool && amount>available;
    editor.show('poolShortfall',Boolean(short));
    box.hidden=!short;
    feedback.textContent=short?'此付款帳戶共同款項尚缺 '+money(amount-available)+'。':'';
    if(usingPool) editor.show('envelopeId',false);
    else{
      const hasEnvelopes=controls.envelopeId.options.length>1;
      editor.show('envelopeId',hasEnvelopes);
    }
  }
  controls.poolPurpose.addEventListener('change',()=>{manuallyChosen=true;refresh();});
  controls.accountId.addEventListener('change',()=>{
    if(shortcut?.poolPurpose){
      const bank=data.accounts.find(item=>item.id===controls.accountId.value);
      if(bank && bank.owner!=='joint') controls.payer.value=bank.owner;
    }
    refresh();
  });
  for(const key of ['scope','date']) controls[key].addEventListener('change',refresh);
  controls.amount.addEventListener('input',refresh);
  refresh();
}

function newPoolExpense(){
  const accounts=eligiblePoolAccounts();
  if(!accounts.length){modal('記錄共同支出',p('請先建立付款人的實體帳戶。'));return;}
  const chosen=accounts.find(row=>poolBalance(data,row.id)>0)??accounts[0];
  modal('記錄共同支出',expenseForm(undefined,{scope:'joint',payer:chosen.owner,accountId:chosen.id,poolPurpose:poolPurposes[0]}));
}

function poolPlanEditor(){
  const month=today().slice(0,7);
  const last=poolMonthlyPlan(data,month);
  const editor=form([
    {name:'month',label:'生效月份',type:'month',value:month,required:true},
    selectField('method','出資方案',options(poolPlanMethods),last.method),
    numeric('budget','預計共同生活費（TWD）',last.budget,n=>integer(n,1)),
    numeric('share','我的金額或比例',last.method==='自訂金額'?last.me:last.budget?Math.round(last.me/last.budget*10000)/100:0,
      n=>Number.isFinite(n) && n>=0,{step:'any',inputmode:'decimal'})
  ],'儲存出資方案',(values,fail)=>{
    if(!dialog.open) return;
    if(!isMonth(values.month) || values.month<month){
      fail('month','請選擇本月或未來月份，以保留歷史方案。');return;
    }
    let me=0;
    if(values.method==='我 100%') me=values.budget;
    if(values.method==='50／50') me=Math.ceil(values.budget/2);
    if(values.method==='自訂金額'){
      if(!integer(values.share) || values.share>values.budget){fail('share','請輸入不超過預計生活費的整元金額。');return;}
      me=values.share;
    }
    if(['自訂比例','已確認收入比例'].includes(values.method)){
      if(values.share>100){fail('share','比例須為 0 至 100。');return;}
      me=makeSplit(values.budget,'ratio',values.share).me;
    }
    change(next=>next.poolPlans.push({id:id(),month:values.month,method:values.method,createdAt:stamp(),
      budget:values.budget,me,partner:values.budget-me}),'已儲存出資方案');
  });
  function refresh(){
    const method=editor.controls.method.value;
    const custom=['自訂金額','自訂比例','已確認收入比例'].includes(method);
    editor.show('share',custom);
    const label=editor.controls.share.labels[0];
    label.textContent=method==='自訂金額'?'我預計出資（TWD）':'我確認負擔的比例（%）';
  }
  editor.controls.method.addEventListener('change',refresh);
  refresh();
  modal('調整共同出資方案',el('div',{className:'stack'},p('可記錄確認的比例，無須填寫兩人的實際薪資。'),editor.node));
}

function poolActivityList(events){
  const text={allocate:'分配',release:'退回',spend:'使用'};
  return events.length?events.map(row=>el('article',{className:'record'},
    line(text[row.kind]+' · '+row.purpose,money(row.kind==='spend'?-row.delta:row.amount)),
    p(row.date+' · '+ownerName(row.owner)),
    row.kind==='spend' && row.amount>-row.delta?p('付款人私人代墊 '+money(row.amount+row.delta)):null,
    row.note?p(row.note):null)):p('目前沒有共同資金紀錄。');
}

function familyPoolPanel(){
  if(cloudEnabled) return section('夫妻共同資金池',p('共同資金池目前提供本機版。雲端帳本尚未開放這項功能。'));
  const date=today();
  const month=date.slice(0,7);
  const events=poolEvents(data).filter(row=>row.date<=date).sort((a,b)=>byTime(b,a));
  const amounts=Object.fromEntries(['me','partner'].map(owner=>[owner,events.filter(row=>row.owner===owner)
    .reduce((sum,row)=>sum+row.delta,0)]));
  const remaining=amounts.me+amounts.partner;
  const summary=summarize(data,'joint',date);
  const plan=poolMonthlyPlan(data,month);
  const budget=data.budgets.find(row=>row.scope==='joint' && row.month===month)?.amount??plan.budget;
  const thisMonth=events.filter(row=>row.date.slice(0,7)===month);
  const allocated=events.filter(row=>row.kind==='allocate').reduce((sum,row)=>sum+row.amount,0)-
    events.filter(row=>row.kind==='release').reduce((sum,row)=>sum+row.amount,0);
  const livingLeft=events.filter(row=>row.purpose===poolPurposes[0]).reduce((sum,row)=>sum+row.delta,0);
  const locations=data.accounts.map(account=>({account,amount:poolBalance(data,account.id,date)})).filter(row=>row.amount>0);
  const balances=derive(data,{asOf:date}).balances;
  const underfunded=locations.some(({account})=>envelopeReport(data,account.id,date,balances).available<0);
  return el('section',{className:'panel family-pool stack'},
    el('div',{className:'section-head'},el('div',{},el('h2',{},'夫妻共同資金池'),p('這些錢仍存放於原帳戶，已包含在銀行資產內。')),
      button('分配共同資金',()=>poolAllocationForm(),'primary')),
    el('div',{className:'safe-to-spend pool-hero'},el('span',{},'共同資金剩餘'),el('strong',{},money(remaining))),
    underfunded?p('有共同款項所在的帳戶不足以涵蓋全部預留與待扣，請由帳戶擁有人核對。','notice'):null,
    el('div',{className:'bank-actions'},button('記錄共同支出',newPoolExpense),
      button('查看資金明細',()=>modal('共同資金明細',el('div',{className:'stack'},poolActivityList(events)))),
      button('調整分配／退回',()=>poolAllocationForm('',true)),
      button('管理共同用途',()=>modal('管理共同用途',el('div',{className:'stack'},
        poolPurposes.map(purpose=>line(purpose,money(events.filter(row=>row.purpose===purpose).reduce((sum,row)=>sum+row.delta,0)))),
        actionRow(button('新增用途分配',()=>poolAllocationForm()),button('退回私人資金',()=>poolAllocationForm('',true))))))),
    el('div',{className:'cards'},
      section('雙方共同資金來源',...['me','partner'].map(owner=>{
        const moves=thisMonth.filter(row=>row.owner===owner);
        const assigned=moves.filter(row=>row.kind!=='spend').reduce((sum,row)=>sum+row.delta,0);
        return el('div',{className:'pool-member'},el('h3',{},ownerName(owner)),
          line('本月預計出資',money(plan[owner])),line('本月淨分配',money(assigned)),line('目前共同預留',money(amounts[owner])),
          line('本月實際付款',money(summary.rows.filter(row=>row.payer===owner && row.date.slice(0,7)===month && row.date<=date)
            .reduce((sum,row)=>sum+row.amount,0))),
          line('本月記錄的私人代墊',money(moves.filter(row=>row.kind==='spend').reduce((sum,row)=>sum+row.amount+row.delta,0))));
      })),
      section('共同資金存放位置',locations.length?locations.map(({account,amount})=>
        line(ownerName(account.owner)+'名下帳戶',money(amount))):p('尚未分配共同資金。'),
        p('此處只顯示擁有人與共同分配金額。'))),
    section('本月共同生活費',line('分配累計（扣除退回）',money(allocated)),
      line('家庭生活費預算',money(budget)),line('本月共同支出',money(summary.month)),
      line('尚未備足的生活費',money(Math.max(0,budget-summary.month-livingLeft))),
      p('出資方案 · '+plan.method),button('調整出資方案',poolPlanEditor),
      data.poolPlans.length?el('details',{},el('summary',{},'歷史出資方案'),[...data.poolPlans].sort((a,b)=>b.month.localeCompare(a.month)||b.createdAt-a.createdAt)
        .map(row=>line(row.month+' · '+row.method,money(row.me)+'／'+money(row.partner)))):null),
    section('最近共同資金分配與使用',poolActivityList(events.slice(0,5))));
}
