'use strict';

let projectFilter='';
const projectLink=row=>'#projects/'+encodeURIComponent(row.id);
const projectNote=(value='')=>({name:'note',label:'備註（選填）',type:'textarea',value,full:true,attrs:{maxlength:300}});
const projectField=(selected='')=>selectField('projectId','關聯專案（選填）',[
  ['','不關聯專案'],...data.projects.filter(row=>row.status!=='已封存' || row.id===selected).map(row=>[row.id,row.name])
],selected,false);

function setProjectExpense(next,transactionId,projectId,category){
  const existing=next.projectExpenseLinks.find(row=>row.transactionId===transactionId);
  if(existing?.projectId!==projectId){
    for(const document of next.projectDocuments) if(document.transactionId===transactionId) document.transactionId='';
  }
  if(projectId) upsert(next.projectExpenseLinks,{id:existing?.id??id(),projectId,transactionId,category});
  else if(existing) next.projectExpenseLinks=next.projectExpenseLinks.filter(row=>row.id!==existing.id);
}

function logProject(next,projectId,title,date=today()){
  next.projectActivities.push({id:id(),projectId,title,date,createdAt:Date.now()});
}

function editProject(row,preset){
  const editor=form([
    textField('name','專案名稱',row?.name??preset?.name,80),
    textField('type','專案類型',row?.type??preset?.type,50),
    {...dateField(row?.eventDate),name:'eventDate',label:'事件日期'},
    selectField('owner','負責成員',cloudOptions('scope'),row?.owner??data.settings.scope),
    selectField('status','專案狀態',options(projectStatuses),row?.status??'進行中'),
    {...projectNote(row?.description),name:'description',label:'專案描述（選填）'},
    projectNote(row?.note)
  ],row?'儲存專案':'建立專案',values=>{
    const project={id:row?.id??id(),createdDate:row?.createdDate??today(),...values};
    change(next=>upsert(next.projects,project),row?'已更新專案':'已建立專案');
    if(!row) location.hash=projectLink(project);
  });
  modal(row?'編輯專案':'新增專案',el('div',{className:'stack'},
    p('專案存於此瀏覽器。請避免填寫證號、保單號碼或完整病歷。'),editor.node));
}

function removeProject(project){
  confirmAction('刪除專案？','將移除這個專案的費用連結、理賠追蹤、文件清單、待辦與時間軸。原始支出、收入與銀行餘額都會保留。',()=>{
    change(next=>{
      const claims=new Set(next.claims.filter(row=>row.projectId===project.id).map(row=>row.id));
      next.claimPayments=next.claimPayments.filter(row=>!claims.has(row.claimId));
      for(const key of ['projectExpenseLinks','claims','projectDocuments','projectTasks','projectActivities']){
        next[key]=next[key].filter(row=>row.projectId!==project.id);
      }
      for(const row of next.transactions) if(row.projectId===project.id) delete row.projectId;
      next.projects=next.projects.filter(row=>row.id!==project.id);
    },'已刪除專案，保留原始收支');
    location.hash='#projects';
  },'刪除專案並解除關聯');
}

function projectList(){
  const filter=el('select',{id:'project-filter'},el('option',{value:''},'全部狀態'),
    projectStatuses.map(value=>el('option',{value},value)));
  filter.value=projectFilter;
  filter.addEventListener('change',()=>{projectFilter=filter.value;render();$('#project-filter').focus();});
  const rows=data.projects.filter(row=>!projectFilter || row.status===projectFilter);
  return el('div',{className:'stack'},intro('專案管理','把同一事件的收支、理賠與待辦集中查看。'),
    el('div',{className:'project-toolbar'},actionRow(button('新增專案',()=>editProject(),'primary'),
      button('使用車禍追蹤範例',()=>editProject(undefined,{name:'車禍費用與理賠追蹤',type:'事故與理賠'}))),
      el('div',{className:'field'},el('label',{for:'project-filter'},'專案狀態'),filter)),
    rows.length?el('div',{className:'cards'},rows.map(row=>{
      const summary=projectSummary(data,row.id);
      return section(row.name,p(row.type+' · '+row.status+' · '+ownerName(row.owner)),
        row.description?p(row.description):null,line('目前淨負擔',money(summary.net)),link('查看專案',projectLink(row)));
    })):section('專案清單',empty(projectFilter?'此狀態沒有專案。':'建立專案後，便可整理既有或新增的收支。')));
}

function assignProjectExpense(project){
  const linked=new Set(data.projectExpenseLinks.map(row=>row.transactionId));
  const rows=sortNewest(data.transactions.filter(row=>row.kind==='expense' && !linked.has(row.id)));
  if(!rows.length){
    modal('關聯既有支出',p('目前沒有可關聯的支出。已屬於其他專案的支出，可先在日常記帳編輯。'));
    return;
  }
  modal('關聯既有支出',form([
    selectField('transactionId','既有支出',rows.map(row=>[row.id,row.date+' · '+row.title+' · '+money(row.amount)]),rows[0].id),
    selectField('category','專案費用分類',options(projectCategories),'其他費用')
  ],'關聯支出',values=>{
    change(next=>setProjectExpense(next,values.transactionId,project.id,values.category),'已關聯既有支出');
  }).node);
}

function expenseSection(project,summary,editable){
  const categories=projectCategories.map(category=>({category,amount:summary.actual.filter(row=>row.link.category===category)
    .reduce((sum,row)=>sum+row.transaction.amount,0)}));
  const rows=[...summary.expenses].sort((a,b)=>byTime(b.transaction,a.transaction));
  return section('費用與收支',
    editable?actionRow(button('新增專案費用',()=>modal('新增專案費用',expenseForm(undefined,{
      projectId:project.id,scope:project.owner
    })),'primary'),button('關聯既有支出',()=>assignProjectExpense(project)),
      button('新增專案收入',()=>modal('新增專案收入',transactionForm('income',undefined,undefined,project.id)))):null,
    categories.map(({category,amount})=>el('div',{className:'category'},line(category,money(amount)),
      el('progress',{max:summary.spent||1,value:amount,'aria-label':category+'支出比例'}))),
    el('details',{className:'project-expense-list',open:''},el('summary',{},'費用明細（'+rows.length+' 筆）'),
      rows.length?rows.map(({link:expenseLink,transaction})=>el('article',{className:'record'},
        line(transaction.title,money(transaction.amount)),
        p([transaction.date,expenseLink.category,ownerName(transaction.payer),accountName(transaction.accountId)].join(' · ')),
        transaction.note?p(transaction.note):null,
        actionRow(button('編輯支出',()=>modal('編輯支出',expenseForm(transaction))),
          editable?button('解除關聯',()=>confirmAction('解除專案費用關聯？','原始支出與銀行扣款會保留。',()=>{
            change(next=>setProjectExpense(next,transaction.id,'',''),'已解除費用關聯');
          },'解除關聯')):null))):p('目前沒有專案費用。')),
    el('details',{className:'project-expense-list'},el('summary',{},'已關聯收入'),
      sortNewest(data.transactions.filter(row=>row.projectId===project.id)).map(row=>transactionCard(row))));
}

function claimEditor(project,row){
  const editor=form([
    textField('source','理賠或補助來源',row?.source,80),
    {...dateField(row?.appliedDate??''),name:'appliedDate',label:'申請日期（選填）',required:false},
    numeric('requested','申請金額（TWD）',row?.requested??0,n=>integer(n)),
    numeric('approved','核定金額（TWD）',row?.approved??0,n=>integer(n)),
    selectField('status','處理狀態',options(claimStatuses),row?.status??'尚未申請'),
    projectNote(row?.note)
  ],row?'儲存理賠':'新增理賠',values=>{
    if(values.status==='已送件' && !values.appliedDate){
      editor.controls.appliedDate.focus();
      throw new Error('選擇已送件時，請填寫申請日期。');
    }
    change(next=>{
      upsert(next.claims,{id:row?.id??id(),projectId:project.id,...values});
      const submitted=claimStatuses.slice(2);
      if(values.appliedDate && submitted.includes(values.status) &&
        (values.appliedDate!==row?.appliedDate || !submitted.includes(row?.status))){
        logProject(next,project.id,'理賠送件 · '+values.source,values.appliedDate);
      }
    },'已儲存理賠');
  });
  modal(row?'編輯理賠':'新增理賠',editor.node);
}

function claimPaymentEditor(project,claim){
  const used=new Set(data.claimPayments.map(row=>row.transactionId));
  const rows=sortNewest(data.transactions.filter(row=>row.kind==='income' && isReconciled(row) && row.date<=today() && !used.has(row.id) &&
    (!row.projectId || row.projectId===project.id)));
  if(!rows.length){
    modal('關聯理賠入帳',el('div',{className:'stack'},p('目前沒有可關聯的收入。請先確認銀行已實際入帳，再新增收入。'),
      button('前往新增收入',()=>modal('新增專案收入',transactionForm('income',undefined,undefined,project.id)),'primary')));
    return;
  }
  modal('關聯理賠入帳',form([
    selectField('transactionId','已確認的收入',rows.map(row=>[row.id,[row.date,row.title,money(row.amount),accountName(row.accountId)].join(' · ')]),rows[0].id)
  ],'確認關聯入帳',values=>{
    change(next=>{
      const row=next.transactions.find(item=>item.id===values.transactionId);
      row.projectId=project.id;
      next.claimPayments.push({id:id(),claimId:claim.id,transactionId:row.id});
    },'已關聯入帳，銀行餘額維持原值');
  }).node);
}

function claimSection(project,summary,editable){
  return section('理賠與補助追蹤',editable?button('新增理賠',()=>claimEditor(project),'primary'):null,
    summary.claims.length?el('div',{className:'stack project-items'},summary.claims.map(claim=>el('article',{className:'record'},
      el('div',{className:'row-top'},el('h3',{},claim.source),el('span',{className:'tag'},claim.status)),
      claim.appliedDate?p('申請日期 '+claim.appliedDate):null,
      line('申請金額',money(claim.requested)),line('核定金額',money(claim.approved)),line('實際入帳合計',money(claim.received)),
      claim.note?p(claim.note):null,
      claim.payments.map(({link:payment,transaction})=>el('div',{className:'project-payment'},
        line(transaction.date+' · '+accountName(transaction.accountId),money(transaction.amount)),
        editable?button('解除入帳關聯',()=>confirmAction('解除這筆理賠入帳？','原始收入與銀行餘額會保留。',()=>{
          change(next=>{next.claimPayments=next.claimPayments.filter(row=>row.id!==payment.id);},'已解除入帳關聯');
        },'解除入帳關聯')):null)),
      editable?actionRow(button('編輯理賠',()=>claimEditor(project,claim)),button('關聯理賠入帳',()=>claimPaymentEditor(project,claim)),
        button('刪除理賠',()=>confirmAction('刪除理賠紀錄？','將解除所有理賠入帳關聯。原始收入與銀行餘額會保留。',()=>{
          change(next=>{
            next.claimPayments=next.claimPayments.filter(row=>row.claimId!==claim.id);
            next.claims=next.claims.filter(row=>row.id!==claim.id);
          },'已刪除理賠紀錄');
        }))):null
    ))):p('目前沒有理賠或補助紀錄。'));
}

function removeProjectItem(collection,row,label){
  confirmAction('刪除'+label+'？','將移除此專案的'+label+'資料。',()=>{
    change(next=>{next[collection]=next[collection].filter(item=>item.id!==row.id);},'已刪除'+label);
  });
}

function projectDocumentEditor(project,row){
  const expenseIds=new Set(data.projectExpenseLinks.filter(link=>link.projectId===project.id).map(link=>link.transactionId));
  const transactions=sortNewest(data.transactions.filter(item=>expenseIds.has(item.id) || item.projectId===project.id));
  modal(row?'編輯文件':'新增文件',form([
    textField('name','文件名稱',row?.name,80),
    selectField('type','文件類型',options(projectDocumentTypes),row?.type??'其他附件'),
    dateField(row?.date),
    selectField('attachment','附件狀態',options(['尚待整理','紙本留存','另行保存']),row?.attachment??'尚待整理'),
    selectField('transactionId','關聯收支（選填）',[['','無'],...transactions.map(item=>[item.id,item.date+' · '+item.title])],row?.transactionId??'',false),
    projectNote(row?.note)
  ],'儲存文件清單',values=>{
    change(next=>{
      upsert(next.projectDocuments,{id:row?.id??id(),projectId:project.id,...values});
      logProject(next,project.id,(row?'更新文件 · ':'新增文件 · ')+values.name);
    },'已儲存文件清單');
  }).node);
}

function projectDocumentSection(project,editable){
  const rows=data.projectDocuments.filter(row=>row.projectId===project.id).sort((a,b)=>b.date.localeCompare(a.date));
  return section('文件管理',p('這裡記錄文件清單與附件狀態。請避免輸入病歷、證號或保單號碼等敏感資訊。','text-space'),
    editable?button('新增文件',()=>projectDocumentEditor(project),'primary'):null,
    rows.length?el('div',{className:'project-items'},rows.map(row=>el('article',{className:'record'},
      el('div',{className:'row-top'},el('h3',{},row.name),el('span',{className:'tag'},row.attachment)),
      p(row.type+' · '+row.date),row.note?p(row.note):null,
      row.transactionId?p('關聯收支 '+data.transactions.find(item=>item.id===row.transactionId)?.title):null,
      editable?actionRow(button('編輯文件',()=>projectDocumentEditor(project,row)),
        button('刪除文件',()=>removeProjectItem('projectDocuments',row,'文件'))):null))):p('目前沒有文件清單。'));
}

function projectTaskEditor(project,row){
  modal(row?'編輯待辦':'新增待辦',form([
    textField('name','待辦名稱',row?.name,80),
    {...dateField(row?.due),name:'due',label:'截止日期'},
    selectField('owner','負責成員',cloudOptions('task'),row?.owner??project.owner),
    selectField('status','待辦狀態',[['open','待完成'],['done','已完成']],row?.completedDate?'done':'open'),
    projectNote(row?.note)
  ],'儲存待辦',values=>{
    const {status,...fields}=values;
    const completedDate=status==='done'?(row?.completedDate||today()):'';
    const completedAt=completedDate?(row?.completedAt||Date.now()):0;
    change(next=>upsert(next.projectTasks,{id:row?.id??id(),projectId:project.id,...fields,completedDate,completedAt}),'已儲存待辦');
  }).node);
}

function projectTaskSection(project,editable){
  const rows=data.projectTasks.filter(row=>row.projectId===project.id).sort((a,b)=>
    Number(Boolean(a.completedDate))-Number(Boolean(b.completedDate)) || a.due.localeCompare(b.due));
  return section('待辦事項',editable?button('新增待辦',()=>projectTaskEditor(project),'primary'):null,
    rows.length?el('div',{className:'project-items'},rows.map(row=>el('article',{className:'record'},
      el('div',{className:'row-top'},el('h3',{},row.name),el('span',{className:'tag'},row.completedDate?'已完成':'待完成')),
      p('截止 '+row.due+' · '+ownerName(row.owner)),row.note?p(row.note):null,
      editable?actionRow(button(row.completedDate?'重新開啟':'標記完成',()=>{
        change(next=>upsert(next.projectTasks,{...row,completedDate:row.completedDate?'':today(),
          completedAt:row.completedDate?0:Date.now()}),'已更新待辦狀態');
      }),button('編輯待辦',()=>projectTaskEditor(project,row)),button('刪除待辦',()=>removeProjectItem('projectTasks',row,'待辦'))):null))):
      p('目前沒有待辦。'));
}

function projectTimeline(project,summary){
  const events=[
    ...data.projectActivities.filter(row=>row.projectId===project.id),
    ...summary.actual.map(({transaction})=>({date:transaction.date,title:'費用 · '+transaction.title,createdAt:transaction.createdAt})),
    ...summary.claims.flatMap(claim=>claim.payments.filter(({transaction})=>transaction.date<=today())
      .map(({transaction})=>({date:transaction.date,title:'理賠入帳 · '+claim.source,createdAt:transaction.createdAt}))),
    ...data.projectTasks.filter(row=>row.projectId===project.id && row.completedDate)
      .map(row=>({date:row.completedDate,title:'完成待辦 · '+row.name,createdAt:row.completedAt??0}))
  ].sort((a,b)=>byTime(b,a));
  const timeline=rows=>el('ol',{className:'project-timeline'},rows.map(row=>el('li',{},
    el('time',{datetime:row.date},row.date),el('span',{},row.title))));
  return section('進度與備忘',project.note?p(project.note,'journal-note'):null,
    el('h3',{},'最近紀錄'),events.length?timeline(events.slice(0,5)):p('目前沒有進度紀錄。'),
    events.length>5?el('details',{},el('summary',{},'較早紀錄'),timeline(events.slice(5))):null);
}

function projectDetails(project){
  const summary=projectSummary(data,project.id);
  const editable=project.status!=='已封存';
  return el('div',{className:'stack'},
    el('div',{className:'project-header'},link('返回專案清單','#projects'),
      intro(project.name,project.type+' · '+project.status+' · '+ownerName(project.owner)),
      p('事件日期 '+project.eventDate+' · 建立日期 '+project.createdDate),
      project.description?p(project.description,'journal-note'):null,
      actionRow(button('編輯專案',()=>editProject(project)),
        button(editable?'封存專案':'解除封存',()=>{
          const update=()=>change(next=>upsert(next.projects,{...project,status:editable?'已封存':'進行中'}),editable?'已封存專案':'已解除封存');
          confirmAction(editable?'封存專案？':'解除封存？',
            editable?'現有收支與專案資料仍可查看。':'專案會恢復為進行中。',update,editable?'確認封存':'確認解除封存');
        }),button('刪除專案',()=>removeProject(project)))),
    el('div',{className:'metrics project-metrics'},metric('累計實際支出',money(summary.spent)),metric('已收到理賠或補助',money(summary.received)),
      metric('申請中金額',money(summary.pending)),metric('目前淨負擔',money(summary.net))),
    expenseSection(project,summary,editable),claimSection(project,summary,editable),
    el('div',{className:'cards'},projectDocumentSection(project,editable),projectTaskSection(project,editable)),
    projectTimeline(project,summary));
}

function projectsPage(){
  const tail=location.hash.slice('#projects/'.length);
  if(!location.hash.startsWith('#projects/') || !tail) return projectList();
  let selected;
  try {selected=decodeURIComponent(tail);}
  catch {return projectList();}
  const project=data.projects.find(row=>row.id===selected);
  return project?projectDetails(project):el('div',{className:'stack'},intro('找不到專案','此專案可能已刪除。'),link('返回專案清單','#projects'));
}
