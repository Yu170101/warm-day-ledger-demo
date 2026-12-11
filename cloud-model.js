'use strict';

const cloudGroups=['accounts','transactions','expenseSplits','securities','investmentTrades','dividends','priceRecords',
  'investmentJournal','budgets','shortcuts','projects','projectExpenseLinks','claims','claimPayments','projectDocuments','projectTasks','projectActivities',
  'householdSettlements','transferAudit','envelopes','envelopeLinks','bankReconciliations','commitments','externalSources'];
const cloudStateId='__state__';
const cloudId=value=>typeof value==='string' && /^[A-Za-z0-9_:-]{1,100}$/.test(value) && value!==cloudStateId;
function cloudEqual(a,b){
  if(a===b) return true;
  if(!a || !b || typeof a!=='object' || typeof b!=='object' || Array.isArray(a)!==Array.isArray(b)) return false;
  const keys=Object.keys(a);
  return keys.length===Object.keys(b).length && keys.every(key=>Object.hasOwn(b,key) && cloudEqual(a[key],b[key]));
}

function cloudBlank(kind){
  const result=blank();
  result.settings.scope=kind==='household'?'joint':'me';
  return result;
}

/* 雲端帳本每次只載入一個授權範圍，共同帳戶不引用私人帳戶。 */
function checkCloudBook(book,kind){
  validate(book);
  assert(!book.poolAllocations.length && !book.poolPlans.length && !book.transactions.some(row=>row.poolPurpose!==undefined),
    '共同資金池尚未開放雲端遷移。請保留本機備份。');
  const scope=kind==='household'?'joint':'me';
  const own=row=>row===scope;
  assert(book.accounts.every(row=>own(row.owner)) && book.projects.every(row=>own(row.owner)) &&
    book.budgets.every(row=>own(row.scope)) && book.investmentJournal.every(row=>own(row.scope)) &&
    book.shortcuts.every(row=>own(shortcutAudience(row)) && own(row.scope)) &&
    book.transactions.every(row=>row.kind!=='expense' || (own(row.scope) && (scope==='joint' || row.payer==='me'))),
    '紀錄與目前雲端帳本範圍不符。');
  if(scope==='me'){
    assert(book.shortcuts.every(row=>row.payer==='me') && book.projectTasks.every(row=>row.owner==='me') && !book.householdSettlements.length,
      '個人帳本的付款人與待辦負責人須為本人。');
  }
  assert(book.envelopes.every(row=>row.owner==='me') &&
    (scope==='me' || (!book.envelopes.length && !book.envelopeLinks.length && !book.commitments.length)),
    '私人信封與待扣款只能存入個人帳本。');
  for(const group of cloudGroups){
    assert(book[group].every(row=>cloudId(row.id)),'含無法同步的資料識別碼。');
  }
  return book;
}

function cloudRecords(book){
  const records=new Map();
  for(const group of cloudGroups){
    for(const row of book[group]) records.set(row.id,{group,row});
  }
  return records;
}
function cloudChanges(before,after){
  const old=cloudRecords(before);
  const current=cloudRecords(after);
  const updates=[];
  for(const [key,value] of current) if(!cloudEqual(old.get(key),value)) updates.push({id:key,value});
  for(const key of old.keys()) if(!current.has(key)) updates.push({id:key,value:null});
  return updates;
}
function cloudSnapshot(documents,kind){
  const book=cloudBlank(kind);
  let revision=0;
  let mutation='';
  for(const [key,value] of documents){
    if(key===cloudStateId){revision=value.revision;mutation=value.mutation;continue;}
    assert(cloudGroups.includes(value.group) && value.row?.id===key,'雲端紀錄格式無效。');
    book[value.group].push(value.row);
  }
  return {book:checkCloudBook(book,kind),revision,mutation};
}

/* 只匯入使用者逐筆選擇且符合來源分類的紀錄。缺少關聯時由整本驗證攔下。 */
function migrationBook(source,baseline,kind,legacyRole,selected,detachPrivate=false){
  const next=structuredClone(baseline);
  const scope=kind==='household'?'joint':legacyRole;
  const copy=row=>structuredClone(row);
  for(const group of cloudGroups){
    for(const original of source[group].filter(row=>selected.has(row.id))){
      const row=copy(original);
      const owner=group==='projects' || group==='accounts'?row.owner:undefined;
      const rowScope=row.scope??owner;
      assert(rowScope===undefined || rowScope===scope,'「'+(row.title??row.name??row.id)+'」的舊分類與選定帳本不符。');
      if(group==='shortcuts') assert(shortcutAudience(row)===scope,'捷徑的適用範圍與選定帳本不符。');
      if(kind==='household' && (group==='shortcuts' || (group==='transactions' && row.kind==='expense'))){
        const privateAccount=source.accounts.some(account=>account.id===row.accountId && account.owner!=='joint');
        if(privateAccount && detachPrivate) row.accountId='';
        if(group==='transactions' && !row.accountId && row.payer!=='joint') row.privatePayment=true;
      }
      if(kind==='personal'){
        if(row.scope) row.scope='me';
        if(row.owner){
          assert(row.owner===legacyRole,'個人待辦的負責人與確認的舊擁有者不符。');
          row.owner='me';
        }
        if(row.payer){
          assert(row.payer===legacyRole,'個人紀錄由其他人付款，需先在舊帳本確認歸屬。');
          row.payer='me';
        }
        if(row.audience) row.audience='me';
      }
      const existing=next[group].find(item=>item.id===row.id);
      assert(!existing || cloudEqual(existing,row),'雲端已有相同 ID 且內容不同，請先核對：'+row.id);
      if(!existing) next[group].push(row);
    }
  }
  return checkCloudBook(next,kind);
}

if(typeof module!=='undefined'){
  const ledger=require('./ledger.js');
  Object.assign(globalThis,{blank:ledger.blank,validate:ledger.validate,assert:ledger.assert,shortcutAudience:ledger.shortcutAudience});
  module.exports={cloudBlank,checkCloudBook,cloudChanges,cloudSnapshot,migrationBook,cloudGroups,cloudEqual};
}
