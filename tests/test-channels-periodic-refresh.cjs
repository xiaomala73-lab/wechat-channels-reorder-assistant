const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('视频号标准订单逐单加热助手.user.js','utf8');
const functions = source.slice(source.indexOf('  function clean('), source.indexOf('  // 关闭标签页期间'));
const listUrl = 'https://channels.weixin.qq.com/promote/pages/platform/order-list?tab=standard';

function environment(stored, options = {}) {
  let persisted = structuredClone(stored);
  let reloads = 0, waits = 0;
  const opened = [];
  const location = {href:listUrl,reload:() => {
    reloads++;
    assert.equal(persisted.stage,'refreshing','save the checkpoint before reloading');
    assert.equal(persisted.index, persisted.refreshCheckpoint.index);
  }};
  const context = {
    seed:structuredClone(stored), URL, Date, location, Number, console,
    GM_setValue:(_key,value) => {persisted=structuredClone(value);},
    GM_getValue:(_key,fallback) => fallback,
    controls:{list:true,account:options.account || 'account',ready:true},
    opened, waiting:() => {waits++; return options.onWait?.(context.controls,waits);},
    setTimeout:callback => callback()
  };
  vm.createContext(context);
  vm.runInContext([
    "const state = seed;",
    "const REFRESH_EVERY = 10, tabId='original-tab', STORE_KEY='state';",
    "let busy=false, reloadRequested=false;",
    functions,
    "render=()=>{};",
    "onList=()=>controls.list;",
    "accountName=()=>controls.account;",
    "hasStandardOrderTable=()=>controls.ready;",
    "hasStandardOrderRows=()=>controls.ready;",
    "pageNumber=()=>controls.ready ? 2 : 0;",
    "waitUntil=async(check,label)=>{",
    "  for(let attempt=0;attempt<4;attempt++){waiting();if(check())return true;}",
    "  throw Error(label+'等待超时');",
    "};",
    "paidDetail=()=>false; paymentPrompt=()=>false;",
    "locateAndOpen=async()=>{opened.push(currentItem().id);currentItem().submittedAt=Date.now();state.stage='await_result';save();};",
    "globalThis.api={state,finishCurrent,tick,pause,reset,queueApprovalKey,approve(){state.approvedQueueKey=queueApprovalKey();save();}};"
  ].join('\n'),context);
  return {api:context.api,opened,controls:context.controls,
    stored:()=>structuredClone(persisted),reloads:()=>reloads,waits:()=>waits};
}

function queueState(count) {
  return {queue:Array.from({length:count},(_,i)=>({
    id:'source-'+i,name:'name-'+i,budget:100,page:2,promoteType:'feed',result:'pending'
  })),matches:[],index:0,stage:'locating',account:'account',logs:[],
    approvedQueueKey:'',completedSinceRefresh:0,refreshCheckpoint:null};
}

test('25 paid orders reload twice and automatically continue with the next exact source', async () => {
  let e=environment(queueState(25));
  e.api.approve();
  let reloads=0;
  for(let completed=1;completed<=25;completed++){
    e.api.finishCurrent('paid','https://example.test/new-'+completed);
    if(completed%10){
      assert.notEqual(e.api.state.stage,'refreshing');
      continue;
    }
    assert.equal(e.reloads(),1);
    assert.equal(e.api.state.stage,'refreshing');
    const persisted=e.stored();
    const before=JSON.stringify(persisted.queue);
    const openedBeforeReload=e.opened.length;
    await e.api.tick();
    assert.equal(e.opened.length,openedBeforeReload,'the old page must not process another order during reload');
    e=environment(persisted);
    await e.api.tick();
    reloads++;
    assert.equal(e.api.state.index,completed);
    assert.equal(e.opened.join(','),'source-'+completed);
    assert.equal(e.api.state.completedSinceRefresh,0);
    assert.equal(e.api.state.refreshCheckpoint,null);
    assert.equal(e.api.state.approvedQueueKey,e.api.queueApprovalKey());
    const currentBefore=JSON.parse(before);
    assert.equal(JSON.stringify(e.api.state.queue.slice(0,completed)),JSON.stringify(currentBefore.slice(0,completed)));
  }
  assert.equal(reloads,2);
  assert.equal(e.api.state.stage,'complete');
  assert.equal(e.api.state.queue.filter(x=>x.result==='paid').length,25);
});

test('the tenth final order refreshes once and restores a completed queue', async () => {
  const initial=queueState(10);
  initial.index=9; initial.completedSinceRefresh=9;
  initial.queue.slice(0,9).forEach(x=>{x.result='paid';});
  const e=environment(initial); e.api.approve();
  e.api.finishCurrent('paid_manual','', 'new-paid-id');
  assert.equal(e.reloads(),1);
  const restored=environment(e.stored());
  await restored.api.tick();
  assert.equal(restored.api.state.stage,'complete');
  assert.equal(restored.opened.length,0);
  assert.equal(restored.api.state.queue[9].newOrderId,'new-paid-id');
  await restored.api.tick();
  assert.equal(restored.reloads(),0);
});

test('payment waiting and incomplete results do not count towards ten completed orders', async () => {
  const initial=queueState(12);
  initial.index=8; initial.completedSinceRefresh=8; initial.stage='await_payment';
  initial.queue[8].submittedAt=Date.now();
  const e=environment(initial); e.api.approve();
  await e.api.tick();
  assert.equal(e.api.state.completedSinceRefresh,8);
  assert.equal(e.reloads(),0);
  e.api.finishCurrent('paid_manual','', 'new-manual');
  assert.equal(e.api.state.completedSinceRefresh,9);
  assert.equal(e.reloads(),0);
});

test('refresh waits for the account and list to load before automatically locating another order', async () => {
  const initial=queueState(12);initial.index=9;initial.completedSinceRefresh=9;
  const e=environment(initial);e.api.approve();e.api.finishCurrent('paid');
  const next=environment(e.stored(),{onWait:(controls,attempt)=>{
    controls.ready=attempt>=3;controls.account=attempt>=2?'account':'';
  }});
  await next.api.tick();
  assert.equal(next.waits(),3);
  assert.equal(next.opened.join(','),'source-10');
});

test('changed authorization, queue, account, or an already submitted next order pauses refresh recovery', async () => {
  const initial=queueState(12);initial.index=9;initial.completedSinceRefresh=9;
  const e=environment(initial);e.api.approve();e.api.finishCurrent('paid');
  const checkpoint=e.stored();
  for(const mutate of [
    s=>s.approvedQueueKey='',
    s=>s.queue[10].targetBudget=200,
    s=>s.index=9,
    s=>s.queue[10].submittedAt=Date.now()
  ]){
    const broken=structuredClone(checkpoint);mutate(broken);
    const next=environment(broken);await next.api.tick();
    assert.equal(next.api.state.stage,'needs_review');
    assert.equal(next.opened.length,0);
    assert.equal(next.reloads(),0);
  }
  const otherAccount=environment(checkpoint,{account:'other-account'});
  await otherAccount.api.tick();
  assert.equal(otherAccount.api.state.stage,'needs_review');
  assert.equal(otherAccount.opened.length,0);
});

test('pre-update queues without the new counter can complete an order normally', () => {
  const initial=queueState(12); delete initial.completedSinceRefresh;delete initial.refreshCheckpoint;
  const e=environment(initial);e.api.approve();e.api.finishCurrent('paid');
  assert.equal(e.api.state.completedSinceRefresh,1);
  assert.equal(e.reloads(),0);
});
