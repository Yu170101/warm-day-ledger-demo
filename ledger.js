'use strict';

/* 使用整數元記帳，股價保留至小數點後兩位。 */
const members = [{id:'joint',name:'夫妻共同'}, {id:'me',name:'我的'}, {id:'partner',name:'先生的'}];
const buckets = ['餐飲','交通','娛樂','購物','生活','醫療','學習','其他'];
const accountTypes = ['活存','定存','證券交割戶','現金','投資帳戶'];
const transferStatuses=['待轉出','待入帳','待確認','已核對','金額不符','取消'];
const fundingGroups=['transferAudit','envelopes','envelopeLinks','bankReconciliations','commitments','externalSources','poolAllocations','poolPlans'];
const familyPoolId='household-pool';
const poolPurposes=['家庭生活費','家庭保險','家庭緊急預備金','其他共同用途'];
const poolPlanMethods=['先生 100%','我 100%','50／50','自訂比例','自訂金額','已確認收入比例'];
const envelopeStatuses=['預留中','部分付款','已付款','取消'];
const envelopeCategories=['家庭共同生活費','保險費','稅金','醫療費','汽機車維修','旅遊基金','緊急預備金','投資準備金','其他自訂項目'];
const envelopeColors=['sage','peach','blue'];
const commitmentStates=['預計','已確認','已扣帳','取消'];
const transferStatus=row=>row.status??'已核對';
const isReconciled=row=>transferStatus(row)==='已核對';
const transferDifference=row=>row.received==null?null:row.received-row.amount;
const tradeTypes = ['buy','sell'];
const kinds = ['expense','income','transfer','adjustment'];
const shortcutIcons = {parking:'🅿️',fuel:'⛽',health:'🩺',meal:'🍚',coffee:'☕',shopping:'🛍️',other:'✿'};
const projectCollections=['projects','projectExpenseLinks','claims','claimPayments','projectDocuments','projectTasks','projectActivities'];
const projectStatuses=['進行中','已完成','已封存'];
const projectCategories=['醫療費用','機車維修','交通費用','文件及行政費用','其他費用'];
const claimStatuses=['尚未申請','文件準備中','已送件','審核中','要求補件','已核定','部分入帳','已入帳','未通過'];
const projectDocumentTypes=['醫療收據','診斷證明','維修估價單','理賠申請文件','其他附件'];
const storageKey = 'warm-day-ledger-public-demo-v2';
const blank = () => ({version:2,members,accounts:[],transactions:[],expenseSplits:[],securities:[],investmentTrades:[],dividends:[],priceRecords:[],investmentJournal:[],budgets:[],shortcuts:[],householdSettlements:[],...Object.fromEntries([...projectCollections,...fundingGroups].map(name=>[name,[]])),settings:{scope:'joint'}});
const today = () => {
  const now = new Date();
  return [now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
};
const byTime = (a,b) => a.date.localeCompare(b.date) || a.createdAt-b.createdAt;
const isDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && value.slice(0,4)!=='0000' &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10)===value;
const integer = (value,min=0) => Number.isSafeInteger(value) && value>=min;
const isMonth = value => typeof value==='string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) && !value.startsWith('0000');
const price = value => typeof value==='number' && value>0 && Number.isSafeInteger(Math.round(value*100)) && Math.abs(value*100-Math.round(value*100))<0.000001;
const str = (value,max,required=true) => typeof value==='string' && value.length<=max && (!required || value.trim().length>0);
const assert = (condition,message) => {if (!condition) throw new Error(message);};
const mapById = rows => new Map(rows.map(row=>[row.id,row]));
const holdingKey = (accountId,securityId) => JSON.stringify([accountId,securityId]);
const money = value => 'NT$ '+new Intl.NumberFormat('zh-TW').format(value);
const decimal = value => new Intl.NumberFormat('zh-TW',{maximumFractionDigits:2}).format(value);
const roundFraction = (numerator,denominator) => Number((numerator+denominator/2n)/denominator);
const grossAmount = (shares,unitPrice) => roundFraction(BigInt(shares)*BigInt(Math.round(unitPrice*100)),100n);
const shortcutAudience = row => row.audience??row.scope;
const normalizedTitle = title => title.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\s]/gu,'');

function similarTitle(left,right){
  if(left===right) return true;
  if(Math.min(left.length,right.length)<5 || Math.abs(left.length-right.length)>1) return false;
  if(left.length>right.length) [left,right]=[right,left];
  let index=0;
  while(index<left.length && left[index]===right[index]) index++;
  return left.slice(index+(left.length===right.length?1:0))===right.slice(index+1);
}

function matchingShortcuts(rows,expense,audience){
  return rows.filter(row=>row.category===expense.category && shortcutAudience(row)===audience &&
    similarTitle(normalizedTitle(row.title),normalizedTitle(expense.title)));
}

/* 舊版只有一個共同預算。首次讀取時將正數設定帶入當下月份。 */
function loadLedger(data,date=today(),timestamp=Date.now()){
  if(data?.version===2) data={householdSettlements:[],...Object.fromEntries([...projectCollections,...fundingGroups].map(name=>[name,[]])),...data};
  if(data?.version===2 && data.investmentJournal===undefined) data={...data,investmentJournal:[]};
  if(data?.version===2 && data.shortcuts===undefined) data={...data,shortcuts:[]};
  if(data?.version!==2 || data.budgets!==undefined || !integer(data.settings?.budget)) return validate(data);
  const {budget,...settings}=data.settings;
  const month=date.slice(0,7);
  return validate({...data,settings,budgets:budget===0?[]:[
    {id:'legacy-monthly-budget:'+month,month,scope:'joint',amount:budget,createdAt:timestamp,updatedAt:timestamp}
  ]});
}

/* 驗證所有關聯後才允許寫入，避免匯入或編輯留下孤立紀錄。 */
function validate(data){
  assert(data && data.version===2,'此檔案不是支援的 2.0 備份。');
  const collections = ['members','accounts','transactions','expenseSplits','securities','investmentTrades','dividends','priceRecords','investmentJournal','budgets','shortcuts','householdSettlements',...projectCollections,...fundingGroups];
  const ids = new Set();
  for (const name of collections){
    assert(Array.isArray(data[name]),'缺少資料集合 '+name+'。');
    for (const row of data[name]){
      assert(row && str(row.id,100) && !ids.has(row.id),'資料識別碼無效或重複。');
      ids.add(row.id);
    }
  }
  const account = mapById(data.accounts);
  const transaction = mapById(data.transactions);
  const shortcuts = mapById(data.shortcuts);
  const security = mapById(data.securities);
  const owner = value => members.some(member=>member.id===value);
  assert(data.members.length===members.length && members.every(member=>data.members.some(row=>row.id===member.id && row.name===member.name)),'家庭成員格式不正確。');
  assert(data.settings && owner(data.settings.scope),'設定格式不正確。');
  for(const row of data.householdSettlements){
    assert(['me','partner'].includes(row.from) && row.to===(row.from==='me'?'partner':'me') &&
      isDate(row.date) && integer(row.amount,1) && str(row.note,300,false),'共同結算資料格式不正確。');
  }
  for(const row of data.investmentJournal){
    assert(typeof row.code==='string' && /^[A-Z0-9]{2,12}$/.test(row.code) && owner(row.scope) &&
      integer(row.createdAt) && row.createdAt<=8640000000000000 && str(row.note,300) &&
      (row.observedPrice===null || price(row.observedPrice)) && (row.shares===null || integer(row.shares,1)) &&
      (row.quote===null || (price(row.observedPrice) && isDate(row.quote.date) && integer(row.quote.fetchedAt) &&
        row.quote.fetchedAt<=8640000000000000 && row.quote.source==='TWSE')),'投資心情小語格式不正確。');
  }
  for(const row of data.shortcuts){
    assert(str(row.title,80) && buckets.includes(row.category) && Object.hasOwn(shortcutIcons,row.icon) &&
      (row.amount===null || integer(row.amount,1)) && owner(row.payer) && owner(row.scope) && owner(shortcutAudience(row)) &&
      (row.accountId==='' || account.has(row.accountId)) && integer(row.order) && typeof row.active==='boolean' &&
      integer(row.createdAt) && integer(row.updatedAt,row.createdAt),'常用支出項目格式不正確。');
    assert(['none','daily','weekly','monthly'].includes(row.frequency) &&
      (row.frequency==='weekly'?integer(row.when) && row.when<=6:row.frequency==='monthly'?integer(row.when,1) && row.when<=31:row.when===null) &&
      (row.handledDate===null || isDate(row.handledDate)),'常用支出提醒設定不正確。');
  }
  const budgetKeys=new Set();
  for(const row of data.budgets){
    assert(isMonth(row.month) && owner(row.scope) && integer(row.amount) &&
      integer(row.createdAt) && integer(row.updatedAt,row.createdAt),'月份預算格式不正確。');
    const key=row.month+':'+row.scope;
    assert(!budgetKeys.has(key),'同一月份與視角只能設定一筆預算。');
    budgetKeys.add(key);
  }
  if (data.settings.lastPayment!==undefined){
    assert(data.settings.lastPayment && typeof data.settings.lastPayment==='object' && !Array.isArray(data.settings.lastPayment),'付款偏好格式不正確。');
    for (const [scope,record] of Object.entries(data.settings.lastPayment)){
      assert(owner(scope) && record && owner(record.payer) && (account.has(record.accountId) || record.accountId===''),'付款偏好格式不正確。');
    }
  }
  for (const row of data.accounts){
    assert(str(row.bank,50) && str(row.name,50) && owner(row.owner) && accountTypes.includes(row.type) &&
      row.currency==='TWD' && integer(row.opening,Number.MIN_SAFE_INTEGER) && typeof row.archived==='boolean' && isDate(row.date) &&
      (row.balanceDate===undefined || row.balanceDate==='' || isDate(row.balanceDate)),'帳戶格式不正確。');
  }
  const dated = row => isDate(row.date) && integer(row.createdAt) && str(row.note,300,false);
  for (const row of data.transactions){
    assert(row.shortcutId===undefined || (row.kind==='expense' && shortcuts.has(row.shortcutId)),'支出收藏關聯不正確。');
    assert(dated(row) && kinds.includes(row.kind) && str(row.title,80) && integer(row.amount,row.kind==='adjustment'?Number.MIN_SAFE_INTEGER:1) && row.amount!==0,'交易日期、項目或金額不正確。');
    assert(account.has(row.accountId) || (row.kind==='expense' && row.accountId===''),'付款或入帳帳戶不存在。');
    if (row.kind==='expense') assert(buckets.includes(row.category) && owner(row.scope) && owner(row.payer),'支出分類、付款人或歸屬不正確。');
    if(row.externalSource!==undefined){
      assert(row.kind==='income' && str(row.externalSource,80) && row.toId===undefined &&
        row.settlement===undefined,'外部轉入只能記錄至入帳帳戶。');
      validateTransferFields(row);
    }
    if (row.kind==='transfer'){
      const outbound=row.externalDestination!==undefined;
      assert((outbound?str(row.externalDestination,80) && row.toId===undefined && !row.settlement:
        account.has(row.toId) && row.accountId!==row.toId) && typeof row.settlement==='boolean','請選擇有效的轉出與轉入帳戶。');
      const owners=[account.get(row.accountId).owner,account.get(row.toId)?.owner];
      assert(!row.settlement || (owners.includes('me') && owners.includes('partner')),'結算紀錄須連結兩人的個人帳戶。');
      if(row.status!==undefined) validateTransferFields(row);
      else assert(row.fee===undefined && row.received===undefined,'舊轉帳不得含未核對金額或費用。');
    }
    assert((row.transferPurpose===undefined || str(row.transferPurpose,80)) &&
      (row.externalDestination===undefined || row.kind==='transfer'),'轉帳用途或外部帳戶不正確。');
  }
  const splitIds = new Set();
  for (const split of data.expenseSplits){
    const row = transaction.get(split.transactionId);
    assert(row?.kind==='expense' && row.scope==='joint' && !splitIds.has(row.id) && integer(split.me) && integer(split.partner) &&
      split.me+split.partner===row.amount,'分攤金額必須等於共同支出。');
    if (split.method!==undefined){
      const expected=makeSplit(row.amount,split.method,split.method==='ratio'?split.ratio:split.me);
      assert(expected.me===split.me,'分攤方式與金額不一致。');
    }
    splitIds.add(row.id);
  }
  assert(data.transactions.every(row=>row.kind!=='expense' || row.scope!=='joint' || splitIds.has(row.id)),'共同支出缺少分攤資料。');
  const codes = new Set();
  for (const row of data.securities){
    assert(typeof row.code==='string' && /^[A-Z0-9]{2,12}$/.test(row.code) && str(row.name,60) && !codes.has(row.code),'股票代號無效或重複。');
    codes.add(row.code);
  }
  for (const row of [...data.investmentTrades,...data.dividends]){
    assert(dated(row) && account.has(row.accountId) && security.has(row.securityId),'投資紀錄的日期、帳戶或股票不正確。');
  }
  for (const row of data.investmentTrades){
    assert(tradeTypes.includes(row.kind) && integer(row.shares,1) && price(row.price) && integer(row.fee) && integer(grossAmount(row.shares,row.price),1),'股數、單價或手續費不正確。');
    assert(row.kind!=='sell' || row.fee<=grossAmount(row.shares,row.price),'賣出費用不可超過成交金額。');
  }
  for (const row of data.dividends) assert(integer(row.amount,1),'股利須為正整數。');
  for (const row of data.priceRecords) assert(security.has(row.securityId) && dated(row) && price(row.price),'參考股價格式不正確。');
  validateProjects(data,transaction,owner);
  validateFunding(data,account);
  validateFamilyPool(data,account);
  derive(data);
  return data;
}

function validateFamilyPool(data,accounts){
  for(const row of data.poolAllocations){
    assert(row.poolId===familyPoolId && ['me','partner'].includes(row.owner) &&
      accounts.get(row.accountId)?.owner===row.owner && ['allocate','release'].includes(row.kind) &&
      (row.operator==='local' || row.operator===row.owner) && row.confirmed===true && poolPurposes.includes(row.purpose) &&
      integer(row.amount,1) && isDate(row.date) && integer(row.createdAt) && str(row.note,300,false),
    '共同資金分配資料不正確。');
  }
  for(const row of data.poolPlans){
    assert(isMonth(row.month) && poolPlanMethods.includes(row.method) && integer(row.createdAt) &&
      integer(row.budget) && integer(row.me) && integer(row.partner) && row.me+row.partner===row.budget,
    '共同出資方案格式不正確。');
  }
  const envelopePayments=new Set(data.envelopeLinks.map(row=>row.transactionId));
  for(const row of data.transactions){
    if(row.poolPurpose===undefined){
      assert(row.poolPortion===undefined,'缺少共同資金的用途。');
      continue;
    }
    assert(row.kind==='expense' && row.scope==='joint' && row.payer===accounts.get(row.accountId)?.owner &&
      ['me','partner'].includes(row.payer) && poolPurposes.includes(row.poolPurpose) &&
      integer(row.poolPortion) && row.poolPortion<=row.amount && !envelopePayments.has(row.id),
    '共同支出必須由同一付款人的私人帳戶扣除，且不可同時扣私人預留。');
  }
  const accountsByPurpose=new Map();
  for(const event of poolEvents(data).sort(byTime)){
    const key=JSON.stringify([event.accountId,event.purpose]);
    const balance=(accountsByPurpose.get(key)??0)+event.delta;
    assert(integer(balance),'這次操作會使共同款項不足，請檢查日期與後續付款。');
    accountsByPurpose.set(key,balance);
  }
}

function poolEvents(data){
  return [
    ...data.poolAllocations.map(row=>({...row,delta:row.kind==='allocate'?row.amount:-row.amount})),
    ...data.transactions.filter(row=>row.poolPurpose!==undefined).map(row=>({
      id:row.id,accountId:row.accountId,owner:row.payer,purpose:row.poolPurpose,date:row.date,createdAt:row.createdAt,
      kind:'spend',delta:-row.poolPortion,amount:row.amount,note:row.title
    }))
  ];
}
function poolBalance(data,accountId,date=today(),purpose,ignoreTransactionId){
  return poolEvents(data).filter(row=>row.accountId===accountId && row.date<=date && row.id!==ignoreTransactionId &&
    (!purpose || row.purpose===purpose)).reduce((sum,row)=>sum+row.delta,0);
}
function poolMonthlyPlan(data,month){
  return [...data.poolPlans].filter(row=>row.month<=month).sort((a,b)=>b.month.localeCompare(a.month)||b.createdAt-a.createdAt)[0]
    ??{method:'未設定',budget:0,me:0,partner:0};
}

function validateTransferFields(row){
  assert(transferStatuses.includes(row.status) && integer(row.amount,1) && integer(row.fee) &&
    Number.isSafeInteger(row.amount+row.fee) && (row.received===null || integer(row.received)) &&
    str(row.reference,100,false) && str(row.reconcileNote,300,false),'轉帳核對資料不正確。');
  assert(row.status!=='已核對' || row.received===row.amount,'已核對轉帳的轉入金額必須相符。');
  assert(row.status!=='金額不符' || (row.received!==null && row.received!==row.amount),'請填入不相符的實際轉入金額。');
}

function validateFunding(data,accounts){
  for(const row of data.externalSources) assert(str(row.name,80),'外部付款來源格式不正確。');
  for(const row of data.envelopes){
    const account=accounts.get(row.accountId);
    assert(account && account.owner===row.owner && str(row.name,80) && str(row.category,50) &&
      row.currency==='TWD' && integer(row.target) && integer(row.reserved) && row.reserved<=row.target &&
      isDate(row.start) && (row.end==='' || (isDate(row.end) && row.end>=row.start)) && isDate(row.due) &&
      (row.reminder==='' || isDate(row.reminder)) && ['不重複','每月','每年'].includes(row.repeat) &&
      envelopeStatuses.includes(row.status) && envelopeColors.includes(row.color) && Object.hasOwn(shortcutIcons,row.icon) &&
      str(row.note,300,false) && integer(row.createdAt) && integer(row.updatedAt,row.createdAt) &&
      (row.includeInEstimate===undefined || typeof row.includeInEstimate==='boolean'),'資金信封格式不正確。');
  }
  const envelopes=mapById(data.envelopes);
  const transactions=mapById(data.transactions);
  const linked=new Set();
  for(const row of data.envelopeLinks){
    const envelope=envelopes.get(row.envelopeId);
    const expense=transactions.get(row.transactionId);
    assert(envelope && isDate(row.date) && integer(row.amount,1) && !linked.has(row.transactionId) &&
      expense?.kind==='expense' && expense.accountId===envelope.accountId && expense.amount===row.amount && expense.date===row.date,
    '實際付款必須連結同帳戶的資金信封。');
    linked.add(row.transactionId);
  }
  for(const row of data.bankReconciliations){
    const item=transactions.get(row.transactionId);
    assert(accounts.has(row.accountId) && (row.transactionId?item?.kind==='adjustment' && item.accountId===row.accountId &&
      item.amount===row.difference && item.date===row.date:row.difference===0) &&
      isDate(row.date) && integer(row.actual,Number.MIN_SAFE_INTEGER) && integer(row.difference,Number.MIN_SAFE_INTEGER) &&
      str(row.note,300,false) && (row.createdAt===undefined || integer(row.createdAt) && row.createdAt<=8640000000000000),
    '銀行對帳紀錄不正確。');
  }
  const posted=new Set();
  for(const row of data.commitments){
    const expense=transactions.get(row.transactionId);
    assert(accounts.has(row.accountId) && isDate(row.date) && str(row.name,80) && integer(row.amount,1) &&
      commitmentStates.includes(row.status) && str(row.note,300,false) &&
      (row.envelopeId==='' || envelopes.get(row.envelopeId)?.accountId===row.accountId) &&
      (row.status==='已扣帳'?expense?.kind==='expense' && expense.accountId===row.accountId && expense.amount===row.amount &&
        !posted.has(row.transactionId):row.transactionId===''),'待扣款資料或支出關聯不正確。');
    if(row.transactionId) posted.add(row.transactionId);
  }
  for(const row of data.transferAudit){
    const transaction=transactions.get(row.transferId);
    assert((transaction?.kind==='transfer' || transaction?.externalSource) && isDate(row.date) && transferStatuses.includes(row.status) &&
      (row.createdAt===undefined || integer(row.createdAt)) &&
      integer(row.amount,1) && integer(row.fee) && (row.received===null || integer(row.received)),'轉帳變更紀錄不正確。');
  }
}

function validateProjects(data,transactions,owner){
  const projects=mapById(data.projects);
  const claims=mapById(data.claims);
  const membership=row=>projects.has(row.projectId);
  const note=row=>str(row.note,300,false);
  for(const row of projects.values()){
    assert(str(row.name,80) && str(row.type,50) && str(row.description,300,false) && isDate(row.eventDate) &&
      isDate(row.createdDate) && projectStatuses.includes(row.status) && owner(row.owner) && note(row),'專案基本資料格式不正確。');
  }
  for(const row of transactions.values()){
    assert(row.projectId===undefined || (row.kind==='income' && projects.has(row.projectId)),'收入關聯的專案不存在。');
  }
  const expenseIds=new Set();
  for(const row of data.projectExpenseLinks){
    assert(membership(row) && transactions.get(row.transactionId)?.kind==='expense' &&
      !expenseIds.has(row.transactionId) && projectCategories.includes(row.category),'專案費用關聯不正確。');
    expenseIds.add(row.transactionId);
  }
  for(const row of claims.values()){
    assert(membership(row) && str(row.source,80) && (row.appliedDate==='' || isDate(row.appliedDate)) &&
      integer(row.requested) && integer(row.approved) && claimStatuses.includes(row.status) && note(row),'理賠資料格式不正確。');
  }
  const paymentIds=new Set();
  for(const row of data.claimPayments){
    const income=transactions.get(row.transactionId);
    assert(claims.has(row.claimId) && income?.kind==='income' && isReconciled(income) && income.projectId===claims.get(row.claimId).projectId &&
      !paymentIds.has(row.transactionId),'理賠入帳必須關聯尚未使用、屬於同一專案的收入。');
    paymentIds.add(row.transactionId);
  }
  for(const row of data.projectDocuments){
    const expense=data.projectExpenseLinks.find(link=>link.transactionId===row.transactionId);
    assert(membership(row) && str(row.name,80) && projectDocumentTypes.includes(row.type) &&
      ['尚待整理','紙本留存','另行保存'].includes(row.attachment) && isDate(row.date) && note(row) &&
      (row.transactionId==='' || expense?.projectId===row.projectId || transactions.get(row.transactionId)?.projectId===row.projectId),'專案文件資料格式不正確。');
  }
  for(const row of data.projectTasks){
    assert(membership(row) && str(row.name,80) && isDate(row.due) && owner(row.owner) &&
      (row.completedDate==='' || isDate(row.completedDate)) && (row.completedAt===undefined || integer(row.completedAt)) &&
      note(row),'專案待辦格式不正確。');
  }
  for(const row of data.projectActivities){
    assert(membership(row) && str(row.title,160) && isDate(row.date) && integer(row.createdAt),'專案時間軸格式不正確。');
  }
}

function projectSummary(data,projectId,date=today()){
  const transactions=mapById(data.transactions);
  const expenses=data.projectExpenseLinks.filter(row=>row.projectId===projectId)
    .map(link=>({link,transaction:transactions.get(link.transactionId)}));
  const claims=data.claims.filter(row=>row.projectId===projectId).map(claim=>{
    const payments=data.claimPayments.filter(row=>row.claimId===claim.id)
      .map(link=>({link,transaction:transactions.get(link.transactionId)}));
    const received=payments.filter(row=>row.transaction.date<=date).reduce((sum,row)=>sum+row.transaction.amount,0);
    const target=claim.status==='已核定'?claim.approved:claim.approved || claim.requested;
    const pending=['已送件','審核中','要求補件','已核定','部分入帳'].includes(claim.status)?Math.max(0,target-received):0;
    return {...claim,payments,received,pending};
  });
  const actual=expenses.filter(row=>row.transaction.date<=date);
  const spent=actual.reduce((sum,row)=>sum+row.transaction.amount,0);
  const received=claims.reduce((sum,row)=>sum+row.received,0);
  const pending=claims.reduce((sum,row)=>sum+row.pending,0);
  return {expenses,actual,claims,spent,received,pending,net:spent-received};
}

/* 從原始流水重算餘額與持股。部分賣出時將分配成本取至整元，清倉時沖銷剩餘成本。 */
function derive(data,{asOf='9999-12-31'}={}){
  const balances = new Map(data.accounts.map(row=>[row.id,row.opening]));
  const owners = mapById(data.accounts);
  function move(id,amount,date){
    if (!id || date>asOf) return;
    const baseline=owners.get(id)?.balanceDate;
    if(baseline && date<baseline) return;
    const balance = balances.get(id)+amount;
    assert(Number.isSafeInteger(balance),'帳戶餘額超出安全計算範圍。');
    balances.set(id,balance);
  }
  for (const row of data.transactions){
    if(row.externalSource && !isReconciled(row)) continue;
    if(row.kind==='transfer'){
      if(!isReconciled(row)) continue;
      move(row.accountId,-row.amount-(row.fee??0),row.date);
      move(row.toId,row.received??row.amount,row.date);
    }else move(row.accountId,row.kind==='expense'?-row.amount:row.amount-(row.externalSource?row.fee:0),row.date);
  }
  const prices = new Map();
  for (const row of [...data.priceRecords].sort(byTime)) prices.set(row.securityId,row);
  const holdings = new Map();
  function position(row){
    const key = holdingKey(row.accountId,row.securityId);
    if (!holdings.has(key)) holdings.set(key,{accountId:row.accountId,securityId:row.securityId,shares:0,cost:0,realized:0,dividends:0});
    return holdings.get(key);
  }
  for (const row of [...data.investmentTrades].sort(byTime)){
    const holding = position(row);
    const gross = grossAmount(row.shares,row.price);
    if (row.kind==='buy'){
      holding.shares+=row.shares;
      holding.cost+=gross+row.fee;
      move(row.accountId,-gross-row.fee,row.date);
    } else {
      assert(row.shares<=holding.shares,'賣出當日的持股不足，請檢查股數及交易順序。');
      const cost = roundFraction(BigInt(holding.cost)*BigInt(row.shares),BigInt(holding.shares));
      holding.shares-=row.shares;
      holding.cost-=cost;
      holding.realized+=gross-row.fee-cost;
      move(row.accountId,gross-row.fee,row.date);
    }
    assert([holding.shares,holding.cost,holding.realized].every(Number.isSafeInteger),'投資金額超出安全計算範圍。');
  }
  for (const row of data.dividends){
    const holding = position(row);
    holding.dividends+=row.amount;
    move(row.accountId,row.amount,row.date);
  }
  const assets = Object.fromEntries(members.map(row=>[row.id,{cash:0,market:0,unpriced:0}]));
  for (const [id,balance] of balances) assets[owners.get(id).owner].cash+=balance;
  for (const holding of holdings.values()){
    holding.quote=prices.get(holding.securityId);
    holding.market=holding.shares===0?0:holding.quote?grossAmount(holding.shares,holding.quote.price):null;
    holding.unrealized=holding.market===null?null:holding.market-holding.cost;
    const item=assets[owners.get(holding.accountId).owner];
    item.market+=holding.market??0;
    item.unpriced+=Number(holding.market===null);
    assert([holding.market??0,holding.dividends].every(Number.isSafeInteger),'投資金額超出安全計算範圍。');
  }
  let total=0;
  for (const item of Object.values(assets)){
    assert([item.cash,item.market,item.cash+item.market].every(Number.isSafeInteger),'資產金額超出安全計算範圍。');
    total+=item.cash+item.market;
  }
  assert(Number.isSafeInteger(total),'家庭資產金額超出安全計算範圍。');
  let expenseTotal=0;
  for (const row of data.transactions) if (row.kind==='expense') expenseTotal+=row.amount;
  assert(Number.isSafeInteger(expenseTotal),'支出合計超出安全計算範圍。');
  return {balances,holdings,assets,total};
}

function summarize(data,scope,date=today()){
  const rows = data.transactions.filter(row=>row.kind==='expense' && row.scope===scope).sort((a,b)=>byTime(b,a));
  const month = rows.filter(row=>row.date.slice(0,7)===date.slice(0,7) && row.date<=date);
  const total = rows.reduce((sum,row)=>sum+row.amount,0);
  const categories=buckets.map(name=>({name,amount:rows.filter(row=>row.category===name).reduce((sum,row)=>sum+row.amount,0)}));
  return {rows,total,today:rows.filter(row=>row.date===date).reduce((sum,row)=>sum+row.amount,0),month:month.reduce((sum,row)=>sum+row.amount,0),count:month.length,categories};
}

/* 日期沿用帳本的本機日曆。只有日期已到的生活支出列入實際花費。 */
function budgetReport(data,scope,month,date=today()){
  assert(isMonth(month) && isDate(date),'請選擇有效月份。');
  const currentMonth=date.slice(0,7);
  const period=month===currentMonth?'current':month<currentMonth?'past':'future';
  const days=new Date(month+'-01T00:00:00Z');
  days.setUTCMonth(days.getUTCMonth()+1,0);
  const totalDays=days.getUTCDate();
  const day=Number(date.slice(8));
  const rows=data.transactions.filter(row=>row.kind==='expense' && row.scope===scope && row.date.startsWith(month+'-') && row.date<=date);
  const spent=rows.reduce((total,row)=>total+row.amount,0);
  const budget=data.budgets.find(row=>row.month===month && row.scope===scope);
  const remaining=budget?budget.amount-spent:null;
  if(period!=='current') return {period,budget,spent,remaining};
  const spentToday=rows.filter(row=>row.date===date).reduce((total,row)=>total+row.amount,0);
  const daysLeft=totalDays-day+1;
  const dailyOriginal=budget?budget.amount/totalDays:null;
  const averageSpent=spent/day;
  const projected=spent*totalDays/day;
  return {period,budget,spent,remaining,spentToday,daysLeft,totalDays,dailyOriginal,
    dailyOriginalRemaining:budget?dailyOriginal-spentToday:null,
    dailyAvailable:budget?Math.max(0,remaining)/daysLeft:null,
    averageSpent,projected,projectedGap:budget?budget.amount-projected:null};
}

function makeSplit(amount,method,share){
  let mine;
  if (method==='half') mine=Math.ceil(amount/2);
  else if (method==='ratio'){
    assert(typeof share==='number' && Number.isFinite(share) && share>=0 && share<=100,'我的比例須介於 0 至 100。');
    mine=Math.round(amount*(share/100));
  } else {
    assert(method==='amount' && integer(share) && share<=amount,'我的分攤金額須介於 0 與支出金額之間。');
    mine=share;
  }
  return {me:mine,partner:amount-mine};
}

/* 個人代墊以共同支出的應負擔金額核算，結算走帳戶轉帳。 */
function settlementBalance(data,{sharedFunding=false}={}){
  const splits=mapById(data.expenseSplits.map(row=>({...row,id:row.transactionId})));
  const accounts=mapById(data.accounts);
  const confirmations=sharedFunding?data.householdSettlements.reduce((sum,row)=>
    row.date<=today()?sum+(row.from==='me'?row.amount:-row.amount):sum,0):0;
  return data.transactions.reduce((total,row)=>{
    if (row.kind==='expense' && row.scope==='joint' && (!sharedFunding || row.privatePayment)){
      const split=splits.get(row.id);
      const advance=row.amount-(row.poolPortion??0);
      if (row.payer==='me') return total+roundFraction(BigInt(split.partner)*BigInt(advance),BigInt(row.amount));
      if (row.payer==='partner') return total-roundFraction(BigInt(split.me)*BigInt(advance),BigInt(row.amount));
    }
    if (row.kind==='transfer' && row.settlement && isReconciled(row)){
      const from=accounts.get(row.accountId).owner;
      const to=accounts.get(row.toId).owner;
      if (from==='partner' && to==='me') return total-row.amount;
      if (from==='me' && to==='partner') return total+row.amount;
    }
    return total;
  },confirmations);
}

function envelopeReport(data,accountId,date=today(),balances=derive(data,{asOf:date}).balances){
  const rows=data.envelopes.filter(row=>row.accountId===accountId).map(row=>{
    const paid=data.envelopeLinks.filter(link=>link.envelopeId===row.id && link.date<=date).reduce((sum,link)=>sum+link.amount,0);
    const active=row.status!=='取消' && row.status!=='已付款' && row.start<=date && (!row.end || row.end>=date);
    return {...row,paid,active,available:active?Math.max(0,row.reserved-paid):0,
      shortfall:active?Math.max(0,row.target-Math.max(row.reserved,paid)):0};
  });
  const balance=balances.get(accountId);
  const privateReserved=rows.reduce((sum,row)=>sum+row.available,0);
  const poolReserved=poolBalance(data,accountId,date);
  const reserved=privateReserved+poolReserved;
  const confirmed=data.commitments.filter(row=>row.accountId===accountId && row.status==='已確認');
  const byEnvelope=new Map();
  let pending=0;
  for(const row of confirmed){
    if(row.envelopeId) byEnvelope.set(row.envelopeId,(byEnvelope.get(row.envelopeId)??0)+row.amount);
    else pending+=row.amount;
  }
  const unassignedPending=pending;
  const remainingTargets=new Map(rows.map(row=>[row.id,
    row.includeInEstimate===false?row.available:
      ['取消','已付款'].includes(row.status) || (row.end && row.end<date)?0:Math.max(0,row.target-row.paid)]));
  const planned=[...remainingTargets.values()].reduce((sum,amount)=>sum+amount,0);
  let plannedPending=unassignedPending;
  for(const [key,amount] of byEnvelope){
    pending+=Math.max(0,amount-(rows.find(row=>row.id===key)?.available??0));
    plannedPending+=Math.max(0,amount-(remainingTargets.get(key)??0));
  }
  const projectedRemaining=balance-poolReserved-planned-plannedPending;
  assert([reserved,pending,balance-reserved-pending,planned,plannedPending,projectedRemaining,...byEnvelope.values()]
    .every(Number.isSafeInteger),'預留與待扣款超出安全計算範圍。');
  return {rows,balance,reserved,privateReserved,poolReserved,pending,available:balance-reserved-pending,projectedRemaining};

}

/* 月提醒遇到較短月份，改在該月最後一天顯示。 */
function reminderDue(row,date=today()){
  if(!row.active || row.handledDate===date) return false;
  if(row.frequency==='daily') return true;
  const day=new Date(date+'T00:00:00Z');
  if(row.frequency==='weekly') return day.getUTCDay()===row.when;
  const dayOfMonth=day.getUTCDate();
  day.setUTCMonth(day.getUTCMonth()+1,0);
  return row.frequency==='monthly' && dayOfMonth===Math.min(row.when,day.getUTCDate());
}

if (typeof module!=='undefined') module.exports={blank,validate,loadLedger,budgetReport,derive,summarize,makeSplit,settlementBalance,isDate,reminderDue,projectSummary,assert,shortcutAudience,envelopeReport,poolBalance,poolMonthlyPlan};
