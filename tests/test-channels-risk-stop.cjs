const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const {test}=require('node:test');
const source=fs.readFileSync('视频号订单成本保障风险预警.user.js','utf8');
const functions=source.slice(source.indexOf('  // 只读取可见弹窗'),source.indexOf('  function render()'));
const assessment=source.slice(source.indexOf('  function assess('),source.indexOf('  function allActiveRows('));
const id='1796572800_2557014';
function environment(options={}){
 const item={id,name:'增香液-38',budget:100,spent:90.61,roi:0.9115,count:4,bid:10.2,bidIsCost:true,status:'加热中',page:1};
 const items=options.multiple?[item,{...item,id:'1796572800_727598',name:'增香液-35',page:2},{...item,id:'1796572800_687849',name:'增香液-19',page:2}]:[item];
 const rows=items.map(row=>({...row,...(row.id===id?options.fresh:{})}));
 let account='account',page=1,filtered=!options.resetFilter,proposed=[],notice='',details=0,opened=0,renderCount=0,storedBeforeSubmit=false;
 const submissions=[],applications=[],saved={};
 const state={account,rows:items.slice(),complete:true,scanning:false,stopping:false,stopConfirmation:null};
 const location={pathname:'/promote/pages/platform/order-list',href:'https://channels.weixin.qq.com/promote/pages/platform/order-list'};
 const element=(text,extra={})=>({innerText:text,shown:true,isConnected:true,...extra});
 const menus=[];
 for(const row of rows){
   const end=element('结束订单',{click(){
     submissions.push(row.id);
     storedBeforeSubmit=saved['risk:stop-requests:v1']?.['account:'+row.id]?.status==='pending';
     if(options.noSuccess)return;
     if(options.failure){notice='结束订单失败';return;}
     if(options.successToast){notice='结束订单成功';row.removed=true;setTimeout(()=>notice='',5);}
     else {row.status=options.endStatus||'结算中';if(!options.noNotice){notice='结束订单成功';setTimeout(()=>notice='',5);}}
     if(options.resetFilter)filtered=false;
   }});
   const menu=element('',{shown:false,querySelectorAll:()=>options.ambiguous?[end,end]:[end]});
   const wrapper={querySelector:()=>options.lazy?null:menu};
   const more=element('更多',{closest:()=>options.noPopover?null:wrapper,click(){
     opened++;menu.shown=!menu.shown;
     if(options.beforeMenu)options.beforeMenu({row,end,setAccount:v=>account=v});
   }});
   row.row=element('',{querySelectorAll:()=>[element('查看详情',{click(){details++;throw Error('不得进入详情');}}),more]});
   row.menu=menu;row.more=more;menus.push(menu);
 }
 const read=()=>rows.filter(row=>!row.removed && (!filtered || row.status==='加热中' || options.keepSettlingRow));
 const document={documentElement:{},querySelector:()=>element('状态'),
   querySelectorAll(selector){
     if(selector==='.finder-ui-desktop-dialog')return options.modal?[element('未知弹窗')]:[];
     if(selector==='.finder-card button')return[element('筛选')];
     if(selector==='div,span,p')return notice?[element(notice)]:[];
     if(selector==='.finder-ui-desktop-popover')return menus;
     return [];
   }};
 const c={ROOT:'risk',state,document,location,URL,Date,console,Number,
   defaults:{roiMinimum:'',roiMaximum:'1'},
   clean:v=>String(v??'').trim().replace(/\s+/g,' '),
   esc:v=>String(v??'').replace(/[&<>"]/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[x])),
   visible:e=>!!e?.shown,
   GM_getValue:(key,fallback)=>saved[key]||fallback,GM_setValue:(key,value)=>saved[key]=value,
   accountName:()=>account,isList:()=>location.pathname.endsWith('/order-list'),
   MutationObserver:class{observe(){}disconnect(){}},
   setTimeout:(fn,ms)=>setTimeout(fn,Math.min(ms,65)),clearTimeout,setInterval:fn=>setInterval(fn,1),clearInterval,
   readRows:read,pageNumber:()=>page,maxPage:()=>!filtered?197:options.multiple?2:1,
   gotoPage:async target=>{page=target;const found=read().filter(row=>target===(options.shift&&submissions.length?1:row.page));return found.length?found:[{...item,id:'other',name:'其他在投订单'}];},
   checkedStatuses:()=>filtered?['加热中']:[],selectedStatuses:()=>filtered?['加热中']:[],
   setStatusFilters:async values=>proposed=values,
   applyStatusFilter:async()=>{filtered=proposed.includes('加热中');page=1;applications.push(filtered);},
   render:()=>renderCount++,shadow:{querySelector:()=>({focus(){}})},open:false,
   confirm:()=>{throw Error('不能调用浏览器原生确认');}
 };
 vm.createContext(c);
 vm.runInContext(assessment+functions+'\nglobalThis.api={processStop,validateStopCandidate,runStopItems,startPauseFlow,bulkStop,confirmStopSelection,cancelStopConfirmation,renderStopConfirmation,stopRecord,prepareStopList};',c);
 c.candidates=()=>state.rows.filter(row=>!c.api.stopRecord(row.id)).map(row=>c.assess(row)).filter(Boolean);
 c.groupedCandidates=()=>({above:c.candidates().filter(row=>row.risk),below:c.candidates().filter(row=>!row.risk)});
 return{api:c.api,c,state,item,items,rows,saved,submissions,applications,menus,setAccount:v=>account=v,stats:()=>({details,opened,storedBeforeSubmit,renderCount})};
}
test('列表结束：精确行菜单、落盘后点击、结算中回执，全程不进入详情',async()=>{
 const e=environment();await e.api.processStop(e.item,'above');
 assert.deepEqual(e.submissions,[id]);assert.equal(e.stats().details,0);assert.equal(e.stats().storedBeforeSubmit,true);
 assert.equal(e.api.stopRecord(id).status,'submitted');assert.equal(e.state.rows.length,0);
});
test('单笔点击只打开面板确认，取消不打开菜单也不提交',async()=>{
 const e=environment();e.api.startPauseFlow(id);
 assert.equal(e.state.stopConfirmation.items[0].id,id);assert.equal(e.submissions.length,0);assert.equal(e.stats().opened,0);
 const markup=e.api.renderStopConfirmation();assert.match(markup,/role="dialog"/);assert.match(markup,/确认停止 1 笔/);assert.match(markup,new RegExp(id));
 e.api.cancelStopConfirmation();assert.equal(e.state.stopConfirmation,null);assert.equal(e.submissions.length,0);
});
test('确认一次才执行；双击确认不会启动第二批',async()=>{
 const e=environment();e.api.startPauseFlow(id);
 await Promise.all([e.api.confirmStopSelection(),e.api.confirmStopSelection()]);
 assert.deepEqual(e.submissions,[id]);assert.equal(e.state.stopping,false);
});
test('批量面板确认固定三笔，取消与重新确认均不使用原生 confirm',async()=>{
 const e=environment({multiple:true,resetFilter:true,shift:true});
 e.api.bulkStop('above');assert.equal(e.state.stopConfirmation.items.length,3);assert.equal(e.submissions.length,0);
 await e.api.confirmStopSelection();assert.deepEqual(e.submissions,e.items.map(r=>r.id));
 assert.equal(e.stats().details,0);assert.match(e.state.error,/提交停止 3 笔/);
 assert.equal(e.applications.filter(Boolean).length,3);
});
test('面板内容转义订单名，不插入脚本标签',()=>{
 const e=environment();e.item.name='<script>alert(1)</script>';e.api.startPauseFlow(id);
 assert.match(e.api.renderStopConfirmation(),/&lt;script&gt;/);assert.doesNotMatch(e.api.renderStopConfirmation(),/<script>/);
});
test('确认期间切换账户，不提交清单',async()=>{
 const e=environment();e.api.startPauseFlow(id);e.setAccount('other');
 await e.api.confirmStopSelection();assert.equal(e.submissions.length,0);assert.match(e.state.error,/账户或页面已变化/);
});
test('ROI 与消耗正常变化仍在原分组，允许停止',async()=>{
 const e=environment({fresh:{spent:90.65,roi:0.911}});await e.api.processStop(e.item,'above');assert.deepEqual(e.submissions,[id]);
});
test('实时 ROI 超出区间或分组变化，不结束订单',async()=>{
 for(const change of [{roi:1.5},{count:20}]){const e=environment({fresh:change});await assert.rejects(e.api.processStop(e.item,'above'),/风险分组已变化/);assert.equal(e.submissions.length,0);}
});
test('同名不同编号、预算或出价变化，停止在校验阶段',()=>{
 const e=environment();
 for(const change of [{id:'other'},{name:'other'},{budget:200},{bid:20}])assert.throws(()=>e.api.validateStopCandidate(e.item,{...e.rows[0],...change},'above'),/编号、名称、预算/);
 assert.equal(e.submissions.length,0);
});
test('菜单打开后行指标变化，在最后一次校验时拦截',async()=>{
 const e=environment({beforeMenu({row}){row.roi=2;}});await assert.rejects(e.api.processStop(e.item,'above'),/风险分组已变化/);assert.equal(e.submissions.length,0);
});
test('菜单浮到 body 仍使用原节点，其他全局同名菜单不能被点击',async()=>{
 const e=environment();e.c.document.querySelectorAll=(original=>selector=>selector==='div'?[{innerText:'结束订单',click(){throw Error('错误菜单');}}]:original(selector))(e.c.document.querySelectorAll);
 await e.api.processStop(e.item,'above');assert.deepEqual(e.submissions,[id]);
});
test('菜单缺失、入口重复、已有平台弹窗时不提交',async()=>{
 for(const option of [{noPopover:true},{ambiguous:true},{modal:true}]){
   const e=environment(option);await assert.rejects(e.api.processStop(e.item,'above'),/菜单|不唯一|弹窗/);assert.equal(e.submissions.length,0);
 }
});
test('菜单打开后账户变化，不提交',async()=>{
 const e=environment({beforeMenu({setAccount}){setAccount('other');}});
 await assert.rejects(e.api.processStop(e.item,'above'),/账户已变化/);assert.equal(e.submissions.length,0);
});
test('结算中与已结束均作为同一订单成功状态',async()=>{
 for(const endStatus of ['结算中','已结束 - 提前结束']){const e=environment({endStatus,noNotice:true,keepSettlingRow:true});await e.api.processStop(e.item,'above');assert.equal(e.api.stopRecord(id).status,'submitted');}
});
test('在投筛选移除了订单，可使用此次操作后新出现的成功提示',async()=>{
 const e=environment({multiple:true,successToast:true,resetFilter:true,shift:true});
 await e.api.runStopItems(e.items,'above','超过赔付线');
 assert.deepEqual(e.submissions,e.items.map(r=>r.id));assert.equal(e.stats().details,0);
});
test('平台失败提示立即暂停，保留 pending 且不自动重试',async()=>{
 const e=environment({failure:true});await assert.rejects(e.api.processStop(e.item,'above'),/结束订单失败/);
 assert.equal(e.api.stopRecord(id).status,'pending');await assert.rejects(e.api.processStop(e.item,'above'),/结果待核对/);assert.equal(e.submissions.length,1);
});
test('无回执超时及刷新后，仍不重复提交',async()=>{
 const e=environment({noSuccess:true});await assert.rejects(e.api.processStop(e.item,'above'),/反馈等待超时/);
 const reloaded=environment();Object.assign(reloaded.saved,e.saved);await assert.rejects(reloaded.api.processStop(reloaded.item,'above'),/结果待核对/);
 assert.equal(reloaded.submissions.length,0);assert.equal(e.submissions.length,1);
});
test('其他订单结算中，不能冒充本次订单成功',async()=>{
 const e=environment({noSuccess:true});const read=e.c.readRows;e.c.readRows=()=>[...read(),{id:'other',status:'结算中'}];
 await assert.rejects(e.api.processStop(e.item,'above'),/反馈等待超时/);assert.equal(e.api.stopRecord(id).status,'pending');
});
test('脚本没有浏览器 confirm 或详情导航调用',()=>{
 assert.doesNotMatch(source,/\bconfirm\s*\(/);
 assert.doesNotMatch(source,/\bhistory\.back\s*\(/);
 assert.doesNotMatch(source,/detailLink[s]?\[0\]\.click/);
});
test('筛选复选框取消后 checked 样式类残留，必须按原生 checked 重新勾选',async()=>{
 const fragment=source.slice(source.indexOf('  function statusFilter()'),source.indexOf('  async function applyStatusFilter('));
 let checked=false,open=true,clicks=0;
 const input={get checked(){return checked;}};
 const title={getAttribute:()=> '加热中'};
 const contain={click(){checked=!checked;clicks++;}};
 const li={classList:{contains:()=>true},querySelector:s=>s==='input[type="checkbox"]'?input:s==='[title]'?title:contain,innerText:'加热中'};
 const menu={};
 const dt={get innerText(){return checked?'加热中':'选择订单状态';},click(){open=!open;}};
 const field={querySelector:s=>s==='dt'?dt:menu,querySelectorAll:()=>[li]};
 const c={document:{querySelector:()=>field},getComputedStyle:()=>({display:open?'block':'none'}),clean:v=>v.trim(),setTimeout,Date};
 vm.createContext(c);vm.runInContext(fragment+'\nglobalThis.api={setStatusFilters,checkedStatuses};',c);
 assert.deepEqual(Array.from(c.api.checkedStatuses()),[]);
 await c.api.setStatusFilters(['加热中']);
 assert.equal(checked,true);assert.equal(clicks,1);assert.equal(open,false);
 await c.api.setStatusFilters([]);
 assert.equal(checked,false);assert.equal(clicks,2);assert.equal(open,false);
 assert.deepEqual(Array.from(c.api.checkedStatuses()),[]);
});
test('提交筛选时表头重建和总数暂为0，等待总数与订单一致后才继续',async()=>{
 const fragment=source.slice(source.indexOf('  async function applyStatusFilter('),source.indexOf('  function assess('));
 let now=1000,tick=-1,reads=0,preWait=0;
 class Clock extends Date { static now(){return now;} }
 const button={innerText:'筛选',click(){tick=0;}};
 const c={Date:Clock,location:{pathname:'/promote/pages/platform/order-list'},clean:v=>v.trim(),
  document:{querySelectorAll:()=>[button]},selectedStatuses:()=>['加热中'],
  waitStopState:async check=>{preWait++;assert.equal(check(),true);},
  isList:()=>tick<0||tick>=2,
  orderTotal:()=>tick<0?3929:tick<4?0:1,
  readRows:()=>{assert.equal(c.isList(),true,'表头未就绪时不能读取行');reads++;return[{id,status:'加热中'}];},
  rowsSignature:()=>{assert.equal(c.isList(),true);return id;},
  setTimeout:fn=>{tick++;now+=150;fn();}
 };
 vm.createContext(c);vm.runInContext(fragment+'\nglobalThis.apply=applyStatusFilter;',c);
 await c.apply(['加热中']);
 assert.equal(preWait,1);assert.ok(reads>0);assert.ok(tick>=7,'总数恢复为1并稳定后才允许下一步');
});

test("首次延迟创建或 body 中复用隐藏菜单，均仅跟踪本次新显示的菜单",async()=>{
 const e=environment({lazy:true});await e.api.processStop(e.item,"above");assert.deepEqual(e.submissions,[id]);
});
