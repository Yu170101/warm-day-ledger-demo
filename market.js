'use strict';

const marketPresets={TAIEX:'台灣加權股價指數',2330:'台積電','0050':'元大台灣50'};
const marketRanges=[['1d','1 日',0],['1w','1 週',0],['1m','1 個月',1],['3m','3 個月',3],['6m','6 個月',6],['1y','1 年',12]];
const marketCache=new Map();
const marketState={code:'TAIEX',range:'1m'};
const marketFormatter=new Intl.DateTimeFormat('zh-TW',{timeZone:'Asia/Taipei',dateStyle:'medium',timeStyle:'medium'});
const marketTimestamp=value=>marketFormatter.format(value)+'（台北時間）';
const marketDay=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Taipei'}).format(new Date());
const codeValid=code=>/^(TAIEX|[0-9]{4,6}[A-Z]?)$/.test(code);
const marketUnit=(value,code)=>code==='TAIEX'?decimal(value)+' 點':budgetMoney(value);
const quoteNumber=value=>{
  const cleaned=String(value??'').replaceAll(',','').trim();
  return /^[+-]?\d+(\.\d+)?$/.test(cleaned) && Number.isFinite(Number(cleaned))?Number(cleaned):null;
};
function quoteDate(value){
  const digits=String(value??'').replaceAll('/','').replaceAll('-','');
  if(!/^\d{7,8}$/.test(digits)) return '';
  const year=digits.slice(0,-4);
  const result=(year.length===3?Number(year)+1911:year)+'-'+digits.slice(-4,-2)+'-'+digits.slice(-2);
  return isDate(result)?result:'';
}

function parseMonthly(payload,code){
  if(payload.stat!=='OK'){
    if(/沒有符合|查無|無資料/.test(String(payload.stat))) return [];
    throw new Error('來源未提供有效結果');
  }
  if(!Array.isArray(payload.data)) throw new Error('行情格式不符');
  const index=code==='TAIEX';
  const name=index?marketPresets.TAIEX:String(payload.title??'').match(new RegExp('\\b'+code+'\\s+(.+?)\\s+各日成交資訊'))?.[1];
  return payload.data.filter(Array.isArray).map(row=>({
    name,date:quoteDate(row[0]),value:quoteNumber(row[index?4:6]),change:quoteNumber(row[index?5:7]),volume:quoteNumber(row[1])
  })).filter(row=>row.date && row.value>0);
}

/* 只向證交所傳送公開代號與月份。快取僅保留在目前分頁。 */
async function marketFetch(url){
  const cached=marketCache.get(url);
  if(cached && Date.now()-cached.time<600000) return cached.result;
  const request=fetch(url,{credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(6500)})
    .then(async response=>{
      if(!response.ok) throw new Error('行情來源回應 '+response.status);
      return {payload:await response.json(),fetchedAt:Date.now()};
    }).catch(error=>{marketCache.delete(url);throw error;});
  marketCache.set(url,{time:Date.now(),result:request});
  return request;
}
async function monthlyMarket(code,month){
  const index=code==='TAIEX';
  const query=new URLSearchParams({date:month.replace('-','')+'01',response:'json'});
  if(!index) query.set('stockNo',code);
  const {payload,fetchedAt}=await marketFetch('https://www.twse.com.tw/rwd/zh/afterTrading/'+(index?'FMTQIK':'STOCK_DAY')+'?'+query);
  return parseMonthly(payload,code).map(row=>({...row,fetchedAt}));
}
async function openMarket(code){
  const index=code==='TAIEX';
  const {payload,fetchedAt}=await marketFetch('https://openapi.twse.com.tw/v1/exchangeReport/'+(index?'FMTQIK':'STOCK_DAY_ALL'));
  if(!Array.isArray(payload)) throw new Error('行情格式不符');
  return payload.filter(row=>index || row.Code===code).map(row=>({
    name:index?marketPresets.TAIEX:row.Name,date:quoteDate(row.Date),
    value:quoteNumber(index?row.TAIEX:row.ClosingPrice),change:quoteNumber(row.Change),
    volume:quoteNumber(row.TradeVolume),fetchedAt
  })).filter(row=>row.date && row.value>0);
}
function monthsBetween(start,end){
  const months=[];
  const cursor=new Date(end.slice(0,7)+'-01T00:00:00Z');
  while(cursor.toISOString().slice(0,7)>=start.slice(0,7)){
    months.push(cursor.toISOString().slice(0,7));
    cursor.setUTCMonth(cursor.getUTCMonth()-1);
  }
  return months;
}
async function getMarket(code,range,current){
  const end=marketDay();
  const cutoff=new Date(end+'T00:00:00Z');
  const count=marketRanges.find(row=>row[0]===range)[2];
  if(count){
    const day=cutoff.getUTCDate();
    cutoff.setUTCDate(1);
    cutoff.setUTCMonth(cutoff.getUTCMonth()-count+1,0);
    cutoff.setUTCDate(Math.min(day,cutoff.getUTCDate()));
  }else if(range==='1w') cutoff.setUTCDate(cutoff.getUTCDate()-6);
  const weekAgo=new Date(end+'T00:00:00Z');
  weekAgo.setUTCDate(weekAgo.getUTCDate()-7);
  const months=monthsBetween((cutoff<weekAgo?cutoff:weekAgo).toISOString().slice(0,10),end);
  const points=[];
  let partial=false;
  let unavailable=false;
  for(const month of months){
    if(!current()) return null;
    try{
      points.push(...await monthlyMarket(code,month));
    }catch{
      partial=true;
      if(!points.length){
        try{points.push(...await openMarket(code));}
        catch{unavailable=true;}
      }
      break;
    }
  }
  const dates=[...new Map(points.filter(row=>row.date<=end).map(row=>[row.date,row])).values()].sort((a,b)=>a.date.localeCompare(b.date));
  const latest=dates.at(-1);
  return {latest,series:range==='1d'?dates.slice(-1):dates.filter(row=>row.date>=cutoff.toISOString().slice(0,10)),partial,unavailable};
}
function officialMarketLink(code){
  const index=code==='TAIEX';
  const url=index?'https://www.twse.com.tw/zh/trading/historical/fmtqik.html':
    'https://www.twse.com.tw/zh/trading/historical/stock-day.html?stockNo='+encodeURIComponent(code);
  return el('a',{className:'ghost',href:url,target:'_blank',rel:'noopener noreferrer'},index?'證交所｜每日市場成交資訊':'證交所｜個股日成交資訊');
}

function marketChart(series,code){
  const canvas=el('canvas',{'aria-hidden':'true'});
  const slider=el('input',{type:'range',min:0,max:series.length-1,value:series.length-1,'aria-label':'查閱走勢日期'});
  slider.value=series.length-1;
  slider.disabled=series.length===1;
  const caption=el('output',{className:'market-chart-caption'});
  const panel=el('div',{className:'market-chart'},caption,canvas,
    ...(series.length>1?[slider]:[]));
  const ctx=canvas.getContext('2d');
  const values=series.map(row=>row.value);
  const low=Math.min(...values),high=Math.max(...values);
  const pad=(high-low)*.08 || high*.015;
  const start=34,end=18;
  const extent=()=>Math.max(0,canvas.clientWidth-start-end);
  function show(index){
    slider.value=index;
    const row=series[index];
    caption.textContent=row.date+' · '+marketUnit(row.value,code);
    slider.setAttribute('aria-valuetext',caption.textContent);
    const width=canvas.clientWidth;
    if(!ctx || width<80) return;
    const height=210;
    const ratio=window.devicePixelRatio||1;
    canvas.width=Math.round(width*ratio);
    canvas.height=Math.round(height*ratio);
    ctx.scale(ratio,ratio);
    const palette=getComputedStyle(canvas);
    const color=key=>palette.getPropertyValue('--'+key).trim();
    const x=i=>series.length===1?width/2:start+i/(series.length-1)*extent();
    const y=value=>12+(high+pad-value)/(high-low+2*pad)*152;
    ctx.font='12px system-ui';
    ctx.textAlign='left';
    ctx.fillStyle=color('muted');
    ctx.strokeStyle=color('line');
    for(const value of new Set([high,(high+low)/2,low])){
      const tick=y(value);
      ctx.beginPath();ctx.moveTo(start,tick);ctx.lineTo(width-end,tick);ctx.stroke();
      ctx.fillText(decimal(value),start+4,tick-3);
    }
    ctx.fillText(series[0].date,4,201);
    if(series.length>1 && width>200){
      ctx.textAlign='right';
      ctx.fillText(series.at(-1).date,width-4,201);
    }
    const trend=values.at(-1)-values[0];
    const ink=color(trend>0?'error':trend<0?'green':'muted');
    ctx.strokeStyle=ink;
    ctx.lineWidth=2;
    ctx.beginPath();
    series.forEach((point,i)=>i?ctx.lineTo(x(i),y(point.value)):ctx.moveTo(x(i),y(point.value)));
    ctx.stroke();
    ctx.fillStyle=ink;
    ctx.beginPath();ctx.arc(x(index),y(row.value),5,0,2*Math.PI);ctx.fill();
  }
  const observer=new ResizeObserver(()=>{
    if(panel.isConnected) show(Number(slider.value));
    else observer.disconnect();
  });
  observer.observe(canvas);
  function point(event){
    if(series.length===1 || extent()===0) return;
    const progress=(event.clientX-canvas.getBoundingClientRect().left-start)/extent();
    show(Math.max(0,Math.min(series.length-1,Math.round(progress*(series.length-1)))));
  }
  canvas.addEventListener('pointermove',point);
  canvas.addEventListener('pointerdown',point);
  slider.addEventListener('input',()=>show(Number(slider.value)));
  show(series.length-1);
  return panel;
}

function marketHoldings(code,quote){
  if(code==='TAIEX') return null;
  const scope=data.settings.scope;
  const security=data.securities.find(row=>row.code===code);
  const own=new Set(data.accounts.filter(row=>row.owner===scope).map(row=>row.id));
  const holdings=[...derive(data).holdings.values()].filter(row=>own.has(row.accountId) && row.securityId===security?.id && row.shares>0);
  const shares=holdings.reduce((sum,row)=>sum+row.shares,0);
  const cost=holdings.reduce((sum,row)=>sum+row.cost,0);
  const estimate=quote?grossAmount(shares,quote.value):null;
  return section(ownerName(scope)+'持股與損益',
    line('實際持有',decimal(shares)+' 股'),line('持有成本',money(cost)),
    line('依市場收盤價估算市值',estimate===null?'待取得市場行情':money(estimate)),
    line('估算未實現損益',estimate===null?'待取得市場行情':money(estimate-cost)),
    p('此處使用市場收盤價估算。家庭報表仍沿用手動參考股價。'));
}

function journalEditor(selected,quote){
  const initial=selected==='TAIEX'?'2330':selected;
  let imported=null;
  const editor=form([
    textField('code','股票代號',initial,12),
    {...numeric('observedPrice','觀察股價（TWD／股，選填）',null,price,{step:'0.01',inputmode:'decimal'}),required:false},
    {...numeric('shares','預計買入股數（選填）'),required:false},
    {...noteField(),label:'觀察心得／尚未執行的投資計畫',required:true}
  ],'儲存觀察紀錄',(values,fail)=>{
    const code=values.code.toUpperCase();
    if(code==='TAIEX' || !codeValid(code)){
      fail('code','請輸入有效上市股票或 ETF 代號。');
      return;
    }
    const observedPrice=values.observedPrice===''?null:values.observedPrice;
    change(next=>next.investmentJournal.push({
      id:id(),scope:data.settings.scope,code,observedPrice,shares:values.shares===''?null:values.shares,
      note:values.note,createdAt:Date.now(),quote:imported
    }),'已儲存觀察紀錄');
  });
  const state=el('p',{className:'market-form-hint muted',role:'status'});
  const fill=button('帶入目前顯示股價',()=>{
    if(selected!==editor.controls.code.value.trim().toUpperCase() || !quote) return;
    editor.controls.observedPrice.value=quote.value;
    editor.controls.observedPrice.dispatchEvent(new Event('input',{bubbles:true}));
    imported={date:quote.date,fetchedAt:quote.fetchedAt,source:'TWSE'};
    state.textContent='已帶入證交所 '+quote.date+' 收盤價；取得於 '+marketTimestamp(quote.fetchedAt)+'。';
  },'ghost',{disabled:quote && selected!=='TAIEX'?undefined:''});
  function clearQuote(){
    imported=null;
    state.textContent='手動輸入的股價不附行情日期。';
    fill.disabled=!quote || selected==='TAIEX' || editor.controls.code.value.trim().toUpperCase()!==selected;
  }
  editor.controls.code.addEventListener('input',clearQuote);
  editor.controls.observedPrice.addEventListener('input',clearQuote);
  editor.controls.observedPrice.closest('.field').after(el('div',{className:'market-form-hint'},fill,state));
  if(!quote || selected==='TAIEX') state.textContent='取得個股收盤價後可一鍵帶入。';
  editor.node.querySelector('.form-actions').append(button('取消',()=>dialog.close()));
  modal('新增投資觀察',editor.node);
}
function journalPanel(code,quote){
  const rows=data.investmentJournal.filter(row=>row.scope===data.settings.scope && (code==='TAIEX' || row.code===code))
    .sort((a,b)=>b.createdAt-a.createdAt);
  return section('投資心情小語',
    el('div',{className:'section-head'},p(code==='TAIEX'?'此視角的所有個股觀察':code+' 的觀察紀錄'),
      button('新增觀察心得',()=>journalEditor(code,quote),'primary')),
    el('div',{className:'market-journal',tabindex:0,role:'region','aria-label':'投資日誌列表'},
      rows.length?rows.map(row=>el('article',{className:'record'},el('h3',{},row.code+' '+(marketPresets[row.code]??'')),p('撰寫時間 '+marketTimestamp(row.createdAt)),
        p(row.note,'journal-note'),
        row.observedPrice!==null?line('觀察股價',budgetMoney(row.observedPrice)):null,
        row.shares!==null?line('預計買入（未執行）',decimal(row.shares)+' 股'):null,
        row.quote?p('行情日期 '+row.quote.date+'（證交所收盤） · 取得於 '+marketTimestamp(row.quote.fetchedAt)):null)):
        empty('目前沒有符合的觀察紀錄。')));
}

function marketPanel(){
  const shortcuts=el('div',{className:'market-buttons',role:'group','aria-label':'市場標的'});
  const ranges=el('div',{className:'market-buttons',role:'group','aria-label':'走勢期間'});
  const quoteView=el('div',{className:'market-results','aria-live':'polite'});
  const personal=el('div',{className:'stack'});
  const sources=el('div',{className:'market-buttons'});
  let request=0;
  const presets=['TAIEX','2330','0050'];
  for(const code of presets){
    shortcuts.append(button(marketPresets[code]+' '+code,()=>{marketState.code=code;refresh();},'ghost',{'data-code':code}));
  }
  for(const [value,label] of marketRanges){
    ranges.append(button(label,()=>{marketState.range=value;refresh();},'ghost',{'data-range':value}));
  }
  const search=form([textField('query','查詢上市股票或 ETF 代號',undefined,12)],'查詢行情',(values,fail)=>{
    const code=values.query.toUpperCase();
    if(!codeValid(code)){
      fail('query','請輸入上市代號，例如 2330、0050 或 TAIEX。');
      return;
    }
    marketState.code=code;
    refresh();
  });
  const card=section('市場行情',shortcuts,search.node,ranges,quoteView,sources);
  card.classList.add('market-panel');
  const panel=el('div',{className:'stack'},card,personal);
  function updatePersonal(code,quote){
    const holdings=marketHoldings(code,quote);
    personal.replaceChildren(...(holdings?[holdings]:[]),journalPanel(code,quote));
  }
  async function refresh(){
    const step=++request;
    const {code,range}=marketState;
    const current=()=>step===request && panel.isConnected;
    const name=marketPresets[code]??'上市證券';
    for(const choice of shortcuts.children) choice.setAttribute('aria-pressed',String(choice.dataset.code===code));
    for(const choice of ranges.children) choice.setAttribute('aria-pressed',String(choice.dataset.range===range));
    quoteView.replaceChildren(el('h3',{},name+' · '+code),p('正在載入證交所收盤資料…'));
    sources.replaceChildren(officialMarketLink(code),button('重新查詢',refresh));
    updatePersonal(code,null);
    const result=await getMarket(code,range,current);
    if(!current() || !result) return;
    const {latest,series,partial,unavailable}=result;
    if(!latest){
      quoteView.replaceChildren(el('h3',{},name+' · '+code),p(unavailable?'目前無法取得行情。可重新查詢，或開啟證交所頁面。':
        partial?'目前無法取得行情。備援來源未回傳有效資料。':'查無行情，請確認上市代號或查詢日期。','notice'));
      return;
    }
    const base=latest.change===null?0:latest.value-latest.change;
    const percent=base>0?latest.change/base*100:null;
    const signed=value=>(value>0?'+':'')+decimal(value);
    const direction=latest.change>0?'上漲':latest.change<0?'下跌':'持平';
    const metadata='資料日期 '+latest.date+' · 最後取得 '+marketTimestamp(latest.fetchedAt)+' · 臺灣證券交易所';
    quoteView.replaceChildren(el('div',{className:'row-top'},el('h3',{},(latest.name||name)+' · '+code),el('span',{className:'tag'},'收盤資料')),
      el('strong',{className:'budget-amount'},marketUnit(latest.value,code)),
      latest.change===null?p('漲跌資料未提供'):p(direction+' '+signed(latest.change)+(code==='TAIEX'?' 點':' 元')+
        (percent===null?'':'（'+signed(percent)+'%）'),latest.change>0?'market-up':latest.change<0?'market-down':'muted'),
      latest.volume===null?null:line(code==='TAIEX'?'市場成交量':'成交量',decimal(latest.volume)+' 股'),
      p(metadata),
      partial?p('歷史行情僅部分可取得，圖表只顯示來源有回傳的日期。','notice'):null,
      range==='1d'?p('最近交易日收盤點'):null,
      series.length?marketChart(series,code):p('此期間沒有可繪製的收盤資料。'));
    updatePersonal(code,latest);
  }
  queueMicrotask(()=>{if(panel.isConnected) refresh();});
  return panel;
}
