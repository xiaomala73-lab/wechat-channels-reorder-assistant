const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const {test}=require('node:test');
const sources=['qianchuan-live-speed-windows.user.js','qianchuan-live-speed-android.user.js','qianchuan-orchestrator-stable-windows.user.js','qianchuan-orchestrator-stable-android.user.js'];
function env(source){
 const from=source.indexOf('function speedPromotionPopup('),to=source.indexOf('async function refreshBeforeNextRound(',from);
 assert.ok(from>=0&&to>from);
 const now=1800000000000,roots=[],headings=[],events=[];
 const run={owner:'tab',accountId:'1784966466243595',planId:'1832698106712151',planName:'原计划',status:'scheduled',day:'2026-12-12',nextAt:now-1000,startedAt:now-7000000,budgetCents:20000,capCents:160000,hours:2,confirmed:[{id:'previous'}],pending:null,refreshRequestedFor:now-1000,refreshCompletedFor:0};
 class Clock extends Date{static now(){return now;}}
 const node=(words,more={})=>({words,shown:true,parentElement:null,getAttribute:()=>null,querySelectorAll:()=>[],closest:()=>null,...more});
 const popup=(words,more={})=>{const p=node(words,more);roots.push(p);return p;};
 const c={state:{run,reloading:false,stopRequested:false,busy:false},tabToken:'tab',Date:Clock,LATE_MS:300000,TICK_MS:5000,
  localDay:()=> '2026-12-12',text:e=>e?.words||'',visible:e=>!!e?.shown,
  document:{body:{},querySelectorAll:s=>s.startsWith('h1,')?headings:roots},
  getComputedStyle:e=>({position:e.position||'static'}),
  assertLease:()=>events.push('lease'),urlContext:()=>({accountId:run.accountId}),
  phase:m=>events.push(['phase',m]),log:m=>events.push(['log',m]),saveRun:()=>events.push(['save',structuredClone(run)]),
  location:{reload:()=>events.push('reload')},render(){},stopRun:(m,status='stopped')=>{run.status=status;events.push(['stop',m]);}
 };
 vm.createContext(c);vm.runInContext(source.slice(from,to)+'\nglobalThis.api={speedPromotionPopup,refreshSpeedPromotion};',c);
 return{c,api:c.api,roots,headings,events,run,node,popup,now};
}

const windowsSource = fs.readFileSync(sources[0], 'utf8');
test('Windows saves the first round when a popup appears during setup or just before the actual click', async () => {
  const e = env(windowsSource);
  const modal = { querySelectorAll: () => [button] };
  const button = { words: '提交', isConnected: true, disabled: false, closest: () => modal,
    click: () => e.events.push('submit') };
  let marker = false;
  let interrupt = 'prepare';
  const section = (from, to) => {
    const start = windowsSource.indexOf(from);
    return windowsSource.slice(start, windowsSource.indexOf(to, start + from.length));
  };
  Object.assign(e.c, {
    document: { ...e.c.document, hidden: false },
    firstSubmitKey: () => 'first', GM_getValue: () => marker, GM_setValue: () => { marker = true; },
    setTimeout: resolve => resolve(), yuan: cents => cents / 100,
    openCreateModal: () => modal, createModal: () => modal, taskName: () => 'original-round', one: candidates => candidates[0],
    prepareModal: () => {
      if (interrupt === 'prepare') e.popup('低效计划清理通知');
      e.c.blockCheck();
    },
    phase: message => {
      if (interrupt === 'click' && message === '即将操作：提交一键起量任务') e.popup('新功能提示');
    },
    waitSubmittedModal: async () => {}, verifyPending: async () => e.events.push('verify'),
  });
  vm.runInContext(section('function blockCheck(', 'function assertLease(') +
    section('async function wait(', 'function chooseLock(') +
    section('async function submitOnce(', 'function speedPromotionPopup(') +
    section('async function cycle(', 'async function start(') +
    '\nfunction assertIdentity() { blockCheck(); return {}; }\nglobalThis.runCycle = cycle;', e.c);
  await e.c.runCycle(true, true);
  assert.equal(e.run.status, 'scheduled');
  assert.equal(e.run.pending, null);
  assert.equal(marker, false);
  assert.equal(e.events.at(-1), 'reload');

  e.c.state.reloading = false;
  e.roots.length = 0;
  interrupt = 'click';
  e.c.Date.now = () => e.now + 400000;
  await e.c.runCycle(true, true);
  assert.equal(e.run.status, 'scheduled');
  assert.equal(e.run.pending, null);
  assert.equal(marker, false);
  assert.equal(e.run.promotionRefresh.attempts, 2);
  assert.equal(e.events.at(-1), 'reload');

  e.c.state.reloading = false;
  e.roots.length = 0;
  interrupt = null;
  await e.c.runCycle(true, true);
  assert.deepEqual(e.events.filter(event => event === 'submit' || event === 'verify'), ['submit', 'verify']);
  assert.equal(e.run.pending.name, 'original-round');
  assert.equal(e.run.pending.budgetCents, 20000);
});

test('Windows resumes read-only verification after a popup interrupts an already clicked submission', async () => {
  const e = env(windowsSource);
  e.run.status = 'submitting';
  e.run.pending = { name: 'original-round', budgetCents: 20000 };
  e.c.state.stopAfterSubmit = true;
  const from = windowsSource.indexOf('async function recoverSubmitting(');
  const to = windowsSource.indexOf('function timerTick(', from);
  const popupError = Object.assign(new Error('公告遮挡确认'), { code: 'SPEED_POPUP' });
  let verifyCount = 0;
  e.c.verifyPending = async () => {
    if (++verifyCount === 1) throw popupError;
    assert.equal(e.run.pending.name, 'original-round');
    assert.equal(e.c.state.stopAfterSubmit, true);
  };
  e.c.wait = async check => check();
  e.c.assertIdentity = () => ({});
  vm.runInContext(windowsSource.slice(from, to) + '\nglobalThis.recover = recoverSubmitting;', e.c);
  await e.c.recover();
  assert.equal(e.events.at(-1), 'reload');
  assert.equal(e.run.status, 'submitting');
  assert.equal(e.run.pending.name, 'original-round');
  e.c.state.reloading = false;
  e.c.state.stopAfterSubmit = false;
  e.c.Date.now = () => e.now + 6000;
  await e.c.recover();
  assert.equal(verifyCount, 2);
  assert.equal(e.events.filter(event => event === 'reload').length, 1);
});
for(const file of sources){
 const source=fs.readFileSync(file,'utf8'),label=file.includes('orchestrator')?(file.includes('android')?'安卓总控':'Windows总控'):(file.includes('android')?'安卓独立':'Windows独立');
 if(file==='qianchuan-live-speed-windows.user.js'||file==='qianchuan-orchestrator-stable-windows.user.js') test(label+'：接受平台省略默认直播页参数的当前地址，拒绝明确的错误参数',()=>{
  const from=source.indexOf('function urlContext()'),to=source.indexOf('function overviewRows()',from);
  assert.ok(from>=0&&to>from);
  const context={URL,location:{href:''}};
  vm.createContext(context);
  vm.runInContext(source.slice(from,to)+'\nglobalThis.readUrlContext=urlContext;',context);
  const base='https://qianchuan.jinritemai.com/overall-prom?aavid=1784966466243595';
  context.location.href=base+'#?marGoal=2&uniVideoTab=2';
  assert.deepEqual({...context.readUrlContext()},{accountId:'1784966466243595',detail:false,planId:''});
  context.location.href=base+'&campaignType=1&uniTab=ad#?marGoal=2';
  assert.equal(context.readUrlContext().accountId,'1784966466243595');
  for(const params of ['campaignType=2','uniTab=product']){
   context.location.href=base+'&'+params+'#?marGoal=2';
   assert.throws(()=>context.readUrlContext(),/请进入千川乘方的直播计划页面/);
  }
 });
 const repeatedRecovery = file !== 'qianchuan-live-speed-android.user.js';
 test(label+'：推广弹窗先保存原轮次再刷新，参数及历史任务保持',()=>{
  const e=env(source);e.popup('单号单账户升级多号多账户投放，成交金额预计提升6%');
  const original=JSON.stringify([e.run.planId,e.run.nextAt,e.run.budgetCents,e.run.confirmed]);
  assert.equal(e.api.refreshSpeedPromotion(e.run),true);
  assert.equal(e.events.at(-1),'reload');assert.equal(e.events.at(-2)[0],'save');
  assert.equal(JSON.stringify([e.run.planId,e.run.nextAt,e.run.budgetCents,e.run.confirmed]),original);
  assert.equal(e.run.promotionRefresh.attempts,1);assert.equal(e.run.refreshCompletedFor,0);
  assert.equal(e.c.state.reloading,true);
 });
 test(label+'：刷新恢复后弹窗消失，可继续同一轮',()=>{
  const e=env(source);e.popup('全店托管重磅升级 立即开启全店托管');
  e.api.refreshSpeedPromotion(e.run);e.c.state.reloading=false;e.roots.length=0;
  assert.equal(e.api.refreshSpeedPromotion(e.run),false);
  e.popup('全店托管重磅升级');e.api.refreshSpeedPromotion(e.run);e.c.state.reloading=false;
  if (repeatedRecovery) {
   e.roots.length=0;e.popup('低效计划清理通知 平台将清理低效计划 去删除');
   assert.equal(e.api.refreshSpeedPromotion(e.run),true);assert.equal(e.run.promotionRefresh.attempts,3);
   e.c.state.reloading=false;e.roots.length=0;e.popup('系统通知 请了解新版功能');
   assert.equal(e.api.refreshSpeedPromotion(e.run),true);assert.equal(e.run.promotionRefresh.attempts,4);
   e.c.state.reloading=false;
  } else assert.throws(()=>e.api.refreshSpeedPromotion(e.run),/刷新两次/);
  e.run.nextAt-=1000;assert.equal(e.api.refreshSpeedPromotion(e.run),true);assert.equal(e.run.promotionRefresh.attempts,1);
 });
 test(label+'：已提交、待核对、pending、停止、未到点及跨日均不刷新',()=>{
  for(const change of [{status:'submitting'},{status:'needs_review'},{pending:{name:'submitted'}},{status:'stopped'},{owner:'other'},{day:'2026-12-11'},{nextAt:1800000010000}]){
   const e=env(source);e.popup('全店托管重磅升级');Object.assign(e.run,change);
   assert.equal(e.api.refreshSpeedPromotion(e.run),false);assert.equal(e.events.length,0);
  }
 });
 test(label+'：验证码和业务提交弹窗保护，不点击控件或刷新',()=>{
  for(const words of ['验证码','新建调控任务','确认支付']){
   const e=env(source);e.popup('全店托管重磅升级');e.popup(words);
   assert.equal(e.api.refreshSpeedPromotion(e.run),false);assert.equal(e.events.length,0);
  }
 });
 test(label+'：调控创建弹窗的嵌套 dialog 不会被误判为待人工处理',()=>{
  const e=env(source);
  const form=e.popup('新建调控任务 调控总预算 调控时长 调控方式 起量探索目标 任务名称');
  const inner=e.popup('新建调控任务 提交');
  form.contains=element=>element===inner;
  inner.contains=()=>false;
  assert.equal(e.api.speedPromotionPopup(),null);
 });
 test(label+'：普通横幅不算弹窗，无 role 的 fixed 推广标题可识别',()=>{
  const e=env(source),heading=e.node('单号单账户升级多号多账户投放');
  e.headings.push(heading);assert.equal(e.api.speedPromotionPopup(),null);
  const fixed=e.node('全店托管重磅升级',{position:'fixed'});heading.parentElement=fixed;
  if (repeatedRecovery) assert.equal(e.api.speedPromotionPopup()?.protected,false);
  else assert.equal(e.api.speedPromotionPopup(),fixed);
  fixed.shown=false;assert.equal(e.api.speedPromotionPopup(),null);
 });
 test(label+'：图片标题及隐藏弹窗识别，避免遗漏纯图片宣传',()=>{
  const e=env(source);e.popup('',{querySelectorAll:()=>[{getAttribute:()=> '单号单账户升级多号多账户投放'}]});
  assert.ok(e.api.speedPromotionPopup());e.roots[0].shown=false;assert.equal(e.api.speedPromotionPopup(),null);
 });
 if(source.includes('const createForms =')) test(label+'：新建调控表单外层容器不作为人工处理弹窗',()=>{
  const e=env(source);
  const form=e.popup('新建调控任务 调控总预算 调控时长');
  e.popup('新建调控任务',{contains:child=>child===form});
  assert.equal(e.api.speedPromotionPopup(),null);
 });
 if(source.includes('const createForms =')) test(label+'：千川创建表单刚打开时字段未渲染完整也不会误拦截',()=>{
  const e=env(source);
  const form=e.popup('新建调控任务',{
   className:'aurora-qc-modal css-test',
   getAttribute:name=>name==='role'?'dialog':null,
  });
  assert.equal(e.api.speedPromotionPopup(),null);
  const verification=e.popup('验证码',{
   getAttribute:name=>name==='role'?'dialog':null,
  });
  form.contains=child=>child===verification;
  verification.contains=()=>false;
  assert.equal(e.api.speedPromotionPopup()?.protected,true);
 });
 test(label+'：账户变化、租约被接管、超时窗口都不能自动续投',()=>{
  for(const kind of ['account','lease','late']){
   const e=env(source);e.popup('全店托管重磅升级');
   if(kind==='account')e.c.urlContext=()=>({accountId:'other'});
   if(kind==='lease')e.c.assertLease=()=>{throw Error('其他标签页');};
   if(kind==='late')e.run.nextAt=e.now-300001;
   assert.throws(()=>e.api.refreshSpeedPromotion(e.run));assert.ok(!e.events.includes('reload'));
  }
 });
 test(label+'：倒计时到点检测推广时仅刷新，不调用提交',async()=>{
  const e=env(source);e.popup('全店托管重磅升级');
  const a=source.indexOf('async function cycle('),b=source.indexOf('async function start(',a);
  e.c.submitOnce=()=>assert.fail('不能提交');e.c.refreshBeforeNextRound=()=>assert.fail('不应先读取被遮挡计划');
  vm.runInContext(source.slice(a,b)+'\nglobalThis.cycle=cycle;',e.c);
  await e.c.cycle(false);assert.equal(e.events.at(-1),'reload');assert.equal(e.c.state.busy,false);
 });
 test(label+'：等待计划加载时才出现弹窗，保存后再次刷新，不能继续提交',async()=>{
  const e=env(source);e.run.refreshCompletedFor=0;
  const a=source.indexOf('async function resumeAfterRefresh('),b=source.indexOf('async function cycle(',a);
  e.c.assertIdentity=()=>{throw Error('还在加载');};
  e.c.wait=async check=>{assert.equal(check(),null);e.popup('全店托管重磅升级');return check();};
  vm.runInContext(source.slice(a,b)+'\nglobalThis.resume=resumeAfterRefresh;',e.c);
  assert.equal(await e.c.resume(e.run),false);assert.equal(e.events.at(-1),'reload');
 });
 test(label+'：刷新后无弹窗且身份入口就绪，继续一次正常提交',async()=>{
  const e=env(source);const plus={};const group={querySelector:()=>plus};
  e.c.assertIdentity=()=>({row:{querySelectorAll:()=>[{words:'一键调速',closest:()=>group}]}});
  e.c.wait=async check=>check();
  const a=source.indexOf('async function resumeAfterRefresh('),b=source.indexOf('async function start(',a);
  let submits=0;e.c.submitOnce=async()=>submits++;
  vm.runInContext(source.slice(a,b)+'\nglobalThis.cycle=cycle;',e.c);
  await e.c.cycle(false);assert.equal(submits,1);assert.equal(e.run.refreshCompletedFor,e.run.nextAt);
 });
}
