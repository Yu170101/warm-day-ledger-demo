'use strict';

const cloudConfig=null;
const cloudEnabled=Boolean(cloudConfig);
let sdk,auth,db;
let cloudUser=null;
let authReady=false;
let cloudHouse=null;
let cloudKind='personal';
let cloudPhase='正在連接 Firebase…';
let cloudReady=false;
let cloudRevision=0;
let cloudConfirmed;
let cloudPending=0;
let cloudImporting=false;
let cloudQueue=Promise.resolve();
let cloudGeneration=0;
let cloudSession=0;
let cloudLatest;
let cloudWatch;
let houseWatches=[];
let houseChoices=[];
let authScreen='login';

const sdkRoot='https://www.gstatic.com/firebasejs/11.10.0/firebase-';
const cloudMessage=error=>{
  const code=String(error?.code??'');
  if(code.endsWith('permission-denied')) return '權限不足，請確認登入身分或家庭成員資格。';
  if(code.endsWith('resource-exhausted') || code.endsWith('too-many-requests')) return '已達服務免費用量或請求上限；資料未確認儲存，請稍後再試。';
  if(/unavailable|network-request-failed|deadline-exceeded/.test(code) || !navigator.onLine) return '網路離線或無法連接 Firebase。';
  if(/invalid-credential|wrong-password|user-not-found/.test(code)) return 'Email 或密碼有誤。';
  if(code.endsWith('weak-password')) return '請使用至少六個字元的密碼。';
  if(code.endsWith('email-already-in-use')) return '此 Email 已註冊。';
  return error?.message??'Firebase 操作未完成。';
};

function cloudStatus(text){
  cloudPhase=text;
  const status=document.querySelector('#cloud-status');
  if(status) status.textContent=text;
}
function cloudBase(){
  return cloudKind==='household'?['households',cloudHouse.id]:['users',cloudUser.uid];
}
function cloudClear(){
  cloudGeneration++;
  cloudWatch?.();
  cloudWatch=null;
  cloudReady=false;
  cloudRevision=0;
  cloudPending=0;
  cloudImporting=false;
  cloudLatest=null;
  cloudConfirmed=cloudBlank(cloudKind);
  data=cloudConfirmed;
  cloudQueue=Promise.resolve();
  if(dialog.open) dialog.close();
}

async function initCloud(){
  if(!cloudEnabled) return;
  try {
    if(location.protocol!=='https:' && !['localhost','127.0.0.1'].includes(location.hostname)){
      throw Error('雲端帳本請使用 HTTPS 或本機伺服器開啟。');
    }
    const [base,authentication,firestore]=await Promise.all(['app','auth','firestore'].map(name=>import(sdkRoot+name+'.js')));
    sdk={...authentication,...firestore};
    const firebase=base.initializeApp({apiKey:cloudConfig.apiKey,projectId:cloudConfig.projectId,
      appId:cloudConfig.appId,authDomain:cloudConfig.authDomain});
    auth=sdk.getAuth(firebase);
    db=sdk.initializeFirestore(firebase,{localCache:sdk.memoryLocalCache()});
    if(cloudConfig.emulator){
      if(!['localhost','127.0.0.1'].includes(location.hostname) || !cloudConfig.projectId.startsWith('demo-')){
        throw Error('模擬器只接受本機網址與 demo- 專案 ID。');
      }
      sdk.connectAuthEmulator(auth,'http://127.0.0.1:9099');
      sdk.connectFirestoreEmulator(db,'127.0.0.1',8080);
    }
    await sdk.setPersistence(auth,sdk.browserLocalPersistence);
    sdk.onAuthStateChanged(auth,user=>{
      cloudSession++;
      for(const stop of houseWatches) stop();
      houseWatches=[];
      houseChoices=[];
      cloudUser=user;
      authReady=true;
      cloudHouse=null;
      cloudKind='personal';
      resetLayoutSession(user);
      resetNavigationSession(user);
      if(user){openCloudBook('personal'); watchCloudHouses();}
      else{
        cloudClear();
        cloudStatus('請登入以開啟帳本');
        render();
      }
    });
  }catch(error){
    authReady=true;
    cloudStatus('無法啟動雲端帳本：'+cloudMessage(error));
    render();
  }
}
function watchCloudHouses(){
  for(const stop of houseWatches) stop();
  houseWatches=[];
  houseChoices=[];
  if(!cloudUser?.emailVerified) return;
  const uid=cloudUser.uid;
  const found=new Map();
  for(const field of ['ownerUid','guestUid']){
    const query=sdk.query(sdk.collection(db,'households'),sdk.where(field,'==',uid));
    houseWatches.push(sdk.onSnapshot(query,{includeMetadataChanges:true},snapshot=>{
      if(snapshot.metadata.fromCache || cloudUser?.uid!==uid) return;
      found.set(field,snapshot.docs.map(doc=>({id:doc.id,...doc.data()})));
      if(found.size<2) return;
      houseChoices=[...found.values()].flat();
      if(cloudHouse && !houseChoices.some(row=>row.id===cloudHouse.id)){
        openCloudBook('personal');
        toast('此家庭的存取權已變更。');
      }else if(page==='settings') render();
      else syncCloudBar();
    },error=>cloudStatus(cloudMessage(error))));
  }
}

function openCloudBook(kind,house=null){
  if(!cloudUser || (kind==='household' && (!cloudUser.emailVerified || !house))) return;
  if(cloudPending || cloudImporting){toast('目前正在同步，請稍候再切換。');return;}
  cloudKind=kind;
  cloudHouse=house;
  cloudClear();
  cloudStatus('正在載入帳本…');
  render();
  const generation=cloudGeneration;
  const records=sdk.collection(db,...cloudBase(),'records');
  cloudWatch=sdk.onSnapshot(records,{includeMetadataChanges:true},snapshot=>{
    if(generation!==cloudGeneration) return;
    if(snapshot.metadata.fromCache){
      cloudStatus('離線或連線中，僅顯示本次已載入的內容。');
      return;
    }
    if(snapshot.metadata.hasPendingWrites) return;
    try{
      const remote=cloudSnapshot(snapshot.docs.map(doc=>[doc.id,doc.data()]),kind);
      if(remote.revision>=cloudRevision) cloudLatest=remote;
      if(!cloudPending && !cloudImporting) showCloudSnapshot();
    }catch(error){
      cloudReady=false;
      data=cloudBlank(kind);
      cloudStatus('雲端帳本未通過驗證：'+cloudMessage(error));
      render();
    }
  },error=>{
    if(generation!==cloudGeneration) return;
    cloudReady=false;
    cloudLatest=null;
    data=cloudBlank(kind);
    if(dialog.open) dialog.close();
    cloudStatus(cloudMessage(error));
    render();
  });
}
function showCloudSnapshot(){
  if(!cloudLatest || cloudLatest.revision<cloudRevision) return;
  const first=!cloudReady;
  const changed=first || cloudLatest.revision!==cloudRevision;
  cloudConfirmed=cloudLatest.book;
  cloudRevision=cloudLatest.revision;
  if(changed){
    data=cloudConfirmed;
    cloudReady=true;
    if(!first && dialog.open){
      dialog.close();
      toast('另一個裝置已更新帳本，請以最新內容重新開啟表單。');
    }
    render();
  }
  cloudStatus('已同步');
}

async function commitCloud(base,expected,updates,mutation,receipt){
  if(updates.length>400) throw Error('單次最多更新 400 筆紀錄，請分批處理。');
  const state=sdk.doc(db,...base,'records',cloudStateId);
  const uid=cloudUser?.uid;
  const session=cloudSession;
  return sdk.runTransaction(db,async transaction=>{
    const meta=await transaction.get(state);
    const marker=receipt?sdk.doc(db,...base,'migrations',receipt.id):null;
    const done=marker?await transaction.get(marker):null;
    assert(uid && cloudSession===session && auth.currentUser?.uid===uid,'帳號已切換，這次操作未送出。');
    const current=meta.data()?.revision??0;
    if(done?.exists()) return {revision:current,already:true};
    if(meta.data()?.mutation===mutation) return {revision:current};
    if(current!==expected) throw Error('其他裝置已更新帳本。這次操作未送出，請核對最新資料後再試。');
    const revision=current+1;
    for(const update of updates){
      const ref=sdk.doc(db,...base,'records',update.id);
      if(update.value) transaction.set(ref,update.value);
      else transaction.delete(ref);
    }
    transaction.set(state,{revision,mutation,actorUid:uid,updatedAt:sdk.serverTimestamp()});
    if(marker) transaction.set(marker,{migrationVersion:1,migrationStatus:'uploaded',recordCount:receipt.count,createdAt:sdk.serverTimestamp()});
    return {revision};
  });
}

/* 相容原有同步表單。畫面先預覽變更，僅在 Firestore 確認後顯示成功。 */
function enqueueCloud(next,message,renderAfter){
  assert(cloudReady && cloudUser?.uid===auth?.currentUser?.uid,'請先載入目前帳本。');
  assert(navigator.onLine,'目前離線，未儲存這次變更。');
  assert(!cloudImporting,'正在核對遷移資料，請稍候。');
  checkCloudBook(next,cloudKind);
  const updates=cloudChanges(data,next);
  if(!updates.length) return;
  assert(updates.length<=400,'單次最多更新 400 筆紀錄。');
  const generation=cloudGeneration;
  const base=cloudBase();
  const expected=cloudRevision+cloudPending;
  const mutation=id();
  cloudPending++;
  data=next;
  if(renderAfter){
    if(dialog.open) dialog.close();
    render();
  }
  cloudStatus('正在同步，等待雲端確認…');
  cloudQueue=cloudQueue.then(async()=>{
    if(generation!==cloudGeneration) return;
    const result=await commitCloud(base,expected,updates,mutation);
    if(generation!==cloudGeneration) return;
    cloudPending--;
    cloudConfirmed=next;
    cloudRevision=result.revision;
    if(message) toast(message);
    if(!cloudPending){
      cloudStatus('已同步');
      if(cloudLatest?.revision>cloudRevision) showCloudSnapshot();
    }
  }).catch(error=>{
    if(generation!==cloudGeneration) return;
    const status=cloudMessage(error);
    cloudPending=0;
    openCloudBook(cloudKind,cloudHouse);
    toast('這次同步未確認：'+status);
  });
}

function cloudLabel(member){
  if(!cloudEnabled || cloudKind==='personal') return members.find(row=>row.id===member)?.name;
  if(member==='joint') return '夫妻共同';
  const mine=cloudHouse?.ownerUid===cloudUser?.uid?'me':'partner';
  return member===mine?'我（'+(member==='me'?'成員一':'成員二')+'）':'另一位成員';
}
function cloudOptions(purpose){
  if(!cloudEnabled) return members.map(row=>[row.id,row.name]);
  const scope=cloudKind==='household'?'joint':'me';
  return cloudKind==='household' && ['payer','task'].includes(purpose)?
    members.map(row=>[row.id,cloudLabel(row.id)]):[[scope,cloudLabel(scope)]];
}

function cloudAuthPanel(){
  const status=el('p',{role:'status'},cloudPhase);
  if(!authReady || !auth) return section('暖日記帳・雲端帳本',status);
  const mode=authScreen;
  const title={login:'登入',register:'註冊',reset:'寄送重設密碼郵件'}[mode];
  return section('暖日記帳・雲端帳本',status,el('form',{className:'stack cloud-auth-form',onSubmit:undefined},
    authField('email','Email','email','email'),
    ...(mode==='reset'?[]:[authField('password','密碼','password',mode==='register'?'new-password':'current-password')]),
    el('button',{type:'submit',className:'primary',onClick:undefined},title)),
    actionRow(...Object.entries({login:'返回登入',register:'註冊新帳號',reset:'忘記密碼'}).filter(([key])=>key!==mode)
      .map(([key,label])=>button(label,()=>{authScreen=key;render();}))));
}
function authField(name,label,type,autocomplete){
  return el('label',{className:'field'},label,el('input',{name,type,required:'',autocomplete}));
}
function bindCloudAuth(){
  const formNode=document.querySelector('.cloud-auth-form');
  formNode?.addEventListener('submit',async event=>{
    event.preventDefault();
    const submit=formNode.querySelector('button');
    const fields=new FormData(formNode);
    submit.disabled=true;
    try{
      const email=String(fields.get('email')).trim();
      const password=String(fields.get('password')??'');
      if(authScreen==='register'){
        const {user}=await sdk.createUserWithEmailAndPassword(auth,email,password);
        await sdk.sendEmailVerification(user);
        toast('已寄出 Email 驗證信。');
      }else if(authScreen==='reset'){
        await sdk.sendPasswordResetEmail(auth,email);
        toast('若此 Email 可用，稍後可查收重設密碼郵件。');
      }else await sdk.signInWithEmailAndPassword(auth,email,password);
    }catch(error){toast(cloudMessage(error));}
    finally{submit.disabled=false;}
  });
}

async function cloudSignOut(){
  cloudSession++;
  cloudClear();
  cloudUser=null;
  cloudHouse=null;
  resetLayoutSession(null);
  resetNavigationSession(null);
  cloudStatus('正在登出…');
  render();
  try{await sdk.signOut(auth);}
  catch(error){cloudStatus('登出未完成，請重試。');toast(cloudMessage(error));}
}

function syncCloudBar(){
  const bar=document.querySelector('#cloud-bar');
  if(!bar) return;
  bar.hidden=!cloudEnabled;
  if(!cloudEnabled) return;
  const status=el('span',{id:'cloud-status',role:'status'},cloudPhase);
  if(!cloudUser){bar.replaceChildren(status);return;}
  const family=cloudHouse??houseChoices[0];
  bar.replaceChildren(status,el('div',{className:'cloud-actions'},
    button('我的帳本',()=>openCloudBook('personal'),'ghost',{'aria-pressed':cloudKind==='personal'}),
    button('家庭共同帳本',()=>family?openCloudBook('household',family):location.hash='#settings',
      'ghost',{'aria-pressed':cloudKind==='household'}),
    button('另一半的帳本',()=>modal('私人帳本保護',p('此帳號只能查看自己的私人帳本與已獲授權的共同帳本。'))),
    button('登出',cloudSignOut)));
}

function cloudAsync(label,task){
  const session=cloudSession;
  return button(label,async event=>{
    const control=event.currentTarget;
    control.disabled=true;
    try{await task();}
    catch(error){if(session===cloudSession) toast(cloudMessage(error));}
    finally{control.disabled=false;}
  });
}
async function createHouse(){
  const ref=sdk.doc(sdk.collection(db,'households'));
  await sdk.setDoc(ref,{ownerUid:cloudUser.uid,guestUid:null,pending:null,createdAt:sdk.serverTimestamp()});
  toast('已建立家庭，請從設定邀請另一位成員。');
}
function issueInvite(house){
  const editor=cloudAsyncForm('受邀人的 Firebase 帳號 UID','產生 24 小時邀請',async value=>{
    assert(/^[A-Za-z0-9_-]{1,100}$/.test(value) && value!==cloudUser.uid,'請輸入另一個帳號的 UID。');
    const token=crypto.randomUUID();
    const batch=sdk.writeBatch(db);
    const ref=sdk.doc(db,'households',house.id);
    if(house.pending) batch.delete(sdk.doc(db,'households',house.id,'invites',house.pending));
    batch.set(sdk.doc(db,'households',house.id,'invites',token),
      {targetUid:value,expiresAt:sdk.Timestamp.fromMillis(Date.now()+86400000)});
    batch.update(ref,{pending:token});
    await batch.commit();
    if(!editor.isConnected) return;
    const code=house.id+'.'+token;
    modal('一次性家庭邀請',el('div',{className:'stack'},p('請把邀請碼交給指定帳號。有效期限為 24 小時。'),
      el('label',{className:'field'},'邀請碼',Object.assign(el('input',{readonly:''}),{value:code})),
      cloudAsync('複製邀請碼',async()=>{await navigator.clipboard.writeText(code);toast('已複製邀請碼');})));
  });
  modal('邀請家庭成員',editor);
}
function cloudAsyncForm(label,caption,task){
  const field=authField('value',label,'text','off');
  const submit=el('button',{className:'primary',type:'submit'},caption);
  const error=el('p',{className:'error',role:'alert'});
  const node=el('form',{className:'stack'},field,error,submit);
  node.addEventListener('submit',async event=>{
    event.preventDefault();
    if(submit.disabled) return;
    submit.disabled=true;
    try{await task(field.querySelector('input').value.trim());}
    catch(err){error.textContent=cloudMessage(err);}
    finally{submit.disabled=false;}
  });
  return node;
}
function acceptInvite(){
  modal('接受家庭邀請',cloudAsyncForm('一次性邀請碼','確認加入家庭',async value=>{
    const user=cloudUser;
    const [house,token,...extra]=value.split('.');
    assert(cloudId(house)&&cloudId(token)&&!extra.length,'邀請碼格式不正確。');
    const ref=sdk.doc(db,'households',house,'invites',token);
    const invite=await sdk.getDocFromServer(ref);
    assert(user===cloudUser && invite.exists() && invite.data().targetUid===user.uid,'找不到此帳號可用的邀請。');
    const batch=sdk.writeBatch(db);
    batch.update(sdk.doc(db,'households',house),{guestUid:user.uid,pending:null});
    batch.delete(ref);
    await batch.commit();
    if(dialog.open) dialog.close();
    toast('已加入家庭，可切換至共同帳本。');
  }));
}

function cloudSettings(){
  const user=cloudUser;
  const profile=el('label',{className:'field'},'我的帳號 UID',
    Object.assign(el('input',{readonly:''}),{value:user.uid}));
  const identity=section('登入帳號',p(user.email+' · '+(user.emailVerified?'Email 已驗證':'Email 尚未驗證')),profile,
    !user.emailVerified?actionRow(cloudAsync('寄送驗證信',async()=>{await sdk.sendEmailVerification(user);toast('已寄出驗證信');}),
      cloudAsync('重新檢查驗證狀態',async()=>{
        await sdk.reload(user);
        await sdk.getIdToken(user,true);
        watchCloudHouses();
        render();
      })):null);
  const houses=section('家庭共同帳本',user.emailVerified?
    el('div',{className:'stack'},actionRow(cloudAsync('建立家庭',createHouse),button('接受邀請',acceptInvite)),
      houseChoices.map(house=>el('article',{className:'record'},
        line('家庭 ID',house.id),p(house.guestUid?'兩位成員':'一位成員'),
        actionRow(button('開啟共同帳本',()=>openCloudBook('household',house)),
          house.ownerUid===user.uid && !house.guestUid?button('邀請成員',()=>issueInvite(house)):null,
          house.ownerUid===user.uid && house.guestUid?button('移除共同成員',()=>confirmAction('移除共同成員？','對方將失去共同帳本的存取權。原有共同交易仍會保留。',async()=>{
            try{await sdk.updateDoc(sdk.doc(db,'households',house.id),{guestUid:null,pending:null});dialog.close();}
            catch(error){toast(cloudMessage(error));}
          },'確認移除')):null))))
    :p('完成 Email 驗證後，即可建立或加入家庭。'));
  const usage='https://console.firebase.google.com/project/'+encodeURIComponent(cloudConfig.projectId)+'/firestore/usage';
  return el('div',{className:'stack'},identity,houses,
    section('Spark 使用量',el('a',{href:usage,target:'_blank',rel:'noopener noreferrer'},'查看 Firebase Firestore 用量'),
      p('Hosting 用量可在同一專案的 Hosting 控制台查看。超額時同步會顯示錯誤。')),
    section('本機資料備份與遷移',button('檢查備份或遷移資料',migrationPanel),
      p('遷移只上傳逐筆勾選並確認的資料。本機帳本會保留。')));
}

const backupFormat='warm-day-ledger-backup';
const backupGroups=[...cloudGroups,'poolAllocations','poolPlans'];
const backupCounts=book=>Object.fromEntries(backupGroups.map(group=>[group,book[group].length]));
function backupEnvelope(book){
  return {format:backupFormat,version:1,exportedAt:new Date().toISOString(),counts:backupCounts(book),ledger:book};
}
function backupData(raw){
  if(raw?.format!==backupFormat) return loadLedger(raw);
  assert(raw.version===1 && typeof raw.exportedAt==='string' && Number.isFinite(Date.parse(raw.exportedAt)),'備份版本或匯出時間不正確。');
  const book=loadLedger(raw.ledger);
  assert(raw.counts && backupGroups.every(group=>(raw.counts[group]??0)===book[group].length),'備份筆數與內容不符。');
  return book;
}
const backupCountText=book=>Object.values(backupCounts(book)).reduce((sum,n)=>sum+n,0)+' 筆紀錄';
function downloadBook(book,label){
  download('暖日記帳-'+label+'-'+today()+'.json',JSON.stringify(backupEnvelope(book),null,2),'application/json');
}
const migrationNames={accounts:'銀行帳戶',transactions:'收支與轉帳',expenseSplits:'共同分攤',securities:'股票標的',
  investmentTrades:'股票交易',dividends:'股利',priceRecords:'參考股價',investmentJournal:'投資小語',budgets:'預算',
  shortcuts:'常用支出',projects:'專案',projectExpenseLinks:'專案費用關聯',claims:'理賠',claimPayments:'理賠入帳關聯',
  projectDocuments:'文件清單',projectTasks:'待辦',projectActivities:'專案時間軸',householdSettlements:'共同代墊結算',
  transferAudit:'轉帳變更紀錄',envelopes:'私人資金信封',envelopeLinks:'信封付款關聯',bankReconciliations:'銀行對帳',
  commitments:'待扣款',externalSources:'常用外部付款來源'};

function migrationPanel(){
  const session=cloudSession;
  const feedback=el('p',{className:'error',role:'alert'});
  const file=el('input',{type:'file',accept:'application/json,.json',className:'file-input'});
  const read=cloudAsync('讀取此瀏覽器的舊帳本',async()=>{
    try{
      const raw=localStorage.getItem(storageKey);
      assert(raw!==null,'此網站網址沒有可讀取的舊帳本。若在新網址，請先從原網址匯出 JSON。');
      migrationSelect(backupData(JSON.parse(raw)));
    }catch(error){feedback.textContent=cloudMessage(error);}
  });
  file.addEventListener('change',async()=>{
    try{
      const selected=file.files[0];
      if(!selected) return;
      assert(selected.size<=10*1024*1024,'備份檔案不得超過 10 MB。');
      const book=backupData(JSON.parse(await selected.text()));
      if(session===cloudSession && dialog.open && file.isConnected) migrationSelect(book);
    }catch(error){feedback.textContent=cloudMessage(error);}
  });
  modal('備份與遷移預覽',el('div',{className:'stack'},
    p('舊帳本可能同時含兩人的本機資料。請先備份，再逐筆確認應上傳的紀錄。'),
    read,el('label',{className:'field'},'從 JSON 備份預覽',file),feedback,
    button('匯出目前雲端帳本',()=>confirmAction('下載目前帳本？','JSON 可能包含敏感財務內容，請妥善保管。',()=>{
      downloadBook(data,cloudKind==='household'?'共同':'個人');
      dialog.close();
    },'確認下載','primary'))));
}
function migrationSelect(source){
  const kind=cloudKind;
  const session=cloudSession;
  const generation=cloudGeneration;
  const base=cloudBase();
  const legacy=el('select',{},el('option',{value:''},'請確認舊帳本身分'),
    el('option',{value:'me'},'舊帳本的「我的」是我'),el('option',{value:'partner'},'舊帳本的「先生的」是我'));
  const scopeLabel=kind==='household'?'家庭共同帳本':'我的帳本';
  const checks=new Map();
  const allRows=cloudGroups.filter(group=>source[group].length).map(group=>el('details',{open:group==='transactions'?'':undefined},
    el('summary',{},migrationNames[group]+'（'+source[group].length+'）'),source[group].map(row=>{
      const checkbox=el('input',{type:'checkbox'});
      checks.set(row.id,checkbox);
      const name=row.title??row.name??row.source??row.code??row.month??row.transactionId??row.id;
      return el('label',{},checkbox, name+' · '+(row.scope??row.owner??'關聯資料')+
        (row.date?' · '+row.date:'')+(typeof row.amount==='number'?' · '+money(row.amount):''));
    })));
  const backup=el('input',{type:'checkbox'});
  const confirmed=el('input',{type:'checkbox'});
  const detach=el('input',{type:'checkbox'});
  const feedback=el('p',{className:'error',role:'alert'});
  const stage=el('div',{className:'stack'});
  const review=button('預覽勾選項目',()=>{
    feedback.textContent='';
    stage.replaceChildren();
    try{
      assert(backup.checked,'請先下載並保存備份。');
      assert(confirmed.checked && (kind==='household' || legacy.value),'請確認目的帳本與舊資料的擁有者。');
      const selected=new Set([...checks].filter(([,control])=>control.checked).map(([key])=>key));
      assert(selected.size>0 && selected.size<=400,'請逐筆選擇 1 至 400 筆資料。');
      const next=migrationBook(source,data,kind,legacy.value,selected,detach.checked);
      const updates=cloudChanges(data,next);
      const counts=cloudGroups.filter(group=>source[group].some(row=>selected.has(row.id)))
        .map(group=>migrationNames[group]+' '+source[group].filter(row=>selected.has(row.id)).length+' 筆');
      const planned=cloudRecords(next);
      const expected=cloudRevision;
      stage.replaceChildren(p('目的帳本：'+scopeLabel+'。'+counts.join('、')+'。新增 '+updates.length+' 筆。'),
        cloudAsync('確認上傳並驗證',async()=>{
          assert(session===cloudSession && generation===cloudGeneration && !cloudPending && !cloudImporting,'請重新開啟遷移預覽。');
          assert(navigator.onLine,'目前離線，尚未上傳。');
          cloudImporting=true;
          cloudStatus('正在上傳並核對遷移資料…');
          try{
            const signature=JSON.stringify([...selected].sort().map(key=>[key,planned.get(key)]));
            const digest=[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(signature)))]
              .map(value=>value.toString(16).padStart(2,'0')).join('');
            assert(session===cloudSession && generation===cloudGeneration,'帳本已切換，尚未上傳。');
            const result=await commitCloud(base,expected,updates,id(),{id:digest,count:selected.size});
            const remote=await sdk.getDocsFromServer(sdk.collection(db,...base,'records'));
            const hydrated=cloudSnapshot(remote.docs.map(doc=>[doc.id,doc.data()]),kind);
            const received=cloudRecords(hydrated.book);
            assert(hydrated.revision>=result.revision && [...selected].every(key=>cloudEqual(received.get(key),planned.get(key))),
              '已上傳，但內容核對未通過，請保留備份並檢查雲端紀錄。');
            assert(session===cloudSession && generation===cloudGeneration,'帳本已切換，請重新開啟以核對遷移。');
            const receipt=sdk.doc(db,...base,'migrations',digest);
            const marker=await sdk.getDocFromServer(receipt);
            assert(session===cloudSession && generation===cloudGeneration,'帳本已切換，請重新開啟以核對遷移。');
            if(marker.data()?.migrationStatus==='uploaded') await sdk.updateDoc(receipt,{migrationStatus:'verified'});
            if(session===cloudSession && generation===cloudGeneration){
              if(!cloudLatest || hydrated.revision>=cloudLatest.revision) cloudLatest=hydrated;
              if(dialog.open) dialog.close();
              toast('遷移驗證完成。已核對 '+selected.size+' 筆的 ID、內容與帳本關聯。');
            }
          }finally{
            if(session===cloudSession && generation===cloudGeneration){
              cloudImporting=false;
              showCloudSnapshot();
            }
          }
        }));
    }catch(error){feedback.textContent='預覽未通過：'+error.message;}
  });
  for(const control of [...checks.values(),backup,confirmed,detach,legacy]) control.addEventListener('change',()=>stage.replaceChildren());
  modal('逐筆選擇要遷移的資料',el('div',{className:'stack'},
    p('來源 '+backupCountText(source)+'。目的帳本：'+scopeLabel+'。選取交易時也請選取同一帳本的相關帳戶、分攤及連結紀錄。'),
    source.poolAllocations.length || source.poolPlans.length?
      p('共同資金池的分配及方案保留在本機，請先下載完整備份。','notice'):null,
    button('匯出目前資料（JSON）',()=>downloadBook(source,'遷移前')),
    el('label',{className:'favorite-check'},backup,'我已備份並妥善保存 JSON'),
    kind==='personal'?el('label',{className:'field'},'確認舊帳本擁有者',legacy):
      el('label',{className:'favorite-check'},detach,'將已勾選的共同支出及捷徑移除私人帳戶連結'),
    el('label',{className:'favorite-check'},confirmed,
      kind==='household'?'我確認選取資料可分享，且舊帳本的「我的／先生的」對應成員一／成員二。':'我確認勾選的是自己的資料。'),
    el('div',{className:'migration-rows'},allRows),feedback,review,stage));
}

window.addEventListener('offline',()=>{
  if(cloudEnabled && cloudUser) cloudStatus(cloudPending?'已離線，等候確認寫入。':'已離線，只顯示本次已載入的資料。');
});
