const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('视频号标准订单逐单加热助手.user.js', 'utf8');
const hourlyConstants = source.match(/^  const HOURLY_.*$/gm).join('\n');
const functions = source.slice(source.indexOf('  function clean('), source.indexOf('  // 关闭标签页期间'));
const hour = 3600000;
const day = '2026-12-12';
const listUrl = 'https://channels.weixin.qq.com/promote/pages/platform/order-list?tab=standard';
const rows = [
  {id:'source-feed', name:'短视频', promoteType:'feed', budget:100, spent:100, roi:0.5, hasRoiColumn:true},
  {id:'source-live', name:'直播', promoteType:'live', budget:200, spent:200, roi:1, hasRoiColumn:true}
];

function environment(disk = new Map(), now = 1000, tab = 'tab') {
  const controls = {now, account:'账户甲', list:true, rows, scans:0, clicks:0, day, label:'免验证提交'};
  const clock = {textContent:'', parentElement:{hidden:false}};
  const timingStatus = {textContent:''};
  const locks = new Set();
  class Clock extends Date { static now() { return controls.now; } }
  const context = {
    controls, tab, URL, Date:Clock, location:{href:listUrl},
    document:{querySelector:() => controls.statusFilter ? {innerText:controls.statusFilter} : null},
    shadow:{getElementById:id => ({hourlyCountdown:clock, hourlyCountdownStatus:timingStatus})[id]},
    crypto:{randomUUID:() => 'run-' + controls.now},
    GM_getValue:(key, fallback) => disk.has(key) ? structuredClone(disk.get(key)) : fallback,
    GM_setValue:(key, value) => disk.set(key, structuredClone(value)),
    navigator:{locks:{async request(name, _options, callback) {
      if (locks.has(name)) return callback(null);
      locks.add(name);
      try { return await callback({name}); }
      finally { locks.delete(name); }
    }}}
  };
  vm.createContext(context);
  vm.runInContext(`
    const ROOT = 'test', STORE_KEY = tab, tabId = tab, REFRESH_EVERY = 10;
    ${hourlyConstants}
    const state = GM_getValue(STORE_KEY, {
      names:'短视频\\n直播', roiMinimum:'', stage:'idle', matches:[], queue:[], index:0,
      account:'', approvedQueueKey:'', logs:[], hourlySettings:{}, completedSinceRefresh:0
    });
    let open = true, namesDraft = state.names, busy = false, reloadRequested = false, scanCancel = false,
      nameLibraryOpen = false, appliedOrderDate = null;
    ${functions}
    render = () => {};
    onList = () => controls.list;
    accountName = () => controls.account;
    todayInShanghai = () => controls.day;
    applyTodayOrderFilter = async () => { controls.scans++; return controls.rows.length; };
    readRows = () => controls.rows;
    stableOrderPage = async () => readRows();
    maxPage = () => 1;
    gotoPage = async () => {};
    waitUntil = async check => check() || Promise.reject(Error('未加载'));
    prepareNewForm = async () => { await controls.beforeSubmit?.(); };
    agreementBox = () => ({checkbox:{checked:true, isConnected:true}});
    verifyReview = () => { ensureAccount(); state.stage = 'review'; };
    orderSubmitControl = () => ({label:controls.label, button:{click:() => {
      const saved = GM_getValue(STORE_KEY, null);
      if (!saved.queue[saved.index].submittedAt) throw Error('提交标记未落盘');
      controls.clicks++;
    }}});
    submitControlReady = () => true;
    paidDetail = () => false;
    paymentPrompt = () => controls.label === '提交';
    globalThis.api = {
      state, enableHourly, stopHourly, tick, hourlySchedule, submitReviewedOrder,
      finishCurrent, clickReviewedOrder, hourlySourceIds, updateHourlyTiming
    };
  `, context);
  return {api:context.api, controls, disk, clock, timingStatus};
}

test('starts immediately with the requested defaults and restores the hourly deadline after refresh', async () => {
  let e = environment();
  await e.api.enableHourly();
  assert.equal(e.controls.scans, 1);
  assert.equal(e.api.state.roiMinimum, '0.5');
  assert.equal(e.api.state.stage, 'locating');
  assert.deepEqual(Array.from(e.api.state.queue, item => [item.id, item.targetBudget, item.targetBidMode, item.targetBid]), [
    ['source-feed', 300, 'cost', 9.9], ['source-live', 300, 'cost', 9.9]
  ]);
  assert.equal(e.api.hourlySchedule().nextAt, 1000 + hour);

  e.api.finishCurrent('paid');
  e.api.finishCurrent('paid');
  e = environment(e.disk, 999 + hour);
  await e.api.tick();
  assert.equal(e.controls.scans, 0);
  e.controls.now++;
  e.controls.account = '账户乙';
  await e.api.tick();
  assert.equal(e.controls.scans, 0);
  e.controls.account = '账户甲';
  await Promise.all([e.api.tick(), e.api.tick()]);
  assert.equal(e.controls.scans, 1);
  assert.equal(e.api.hourlySchedule().nextAt, 1000 + 2 * hour);
});

test('empty scan does not enqueue, and a stopped schedule stays off after refresh', async () => {
  let e = environment();
  e.controls.rows = [];
  await e.api.enableHourly();
  assert.equal(e.controls.scans, 1);
  assert.equal(e.api.state.queue.length, 0);
  assert.match(e.api.state.lastHourlyScan.summary, /筛选结果为 0 笔，无分页可扫描/);
  e.api.stopHourly();
  e = environment(e.disk, 1000 + hour);
  await e.api.tick();
  assert.equal(e.controls.scans, 0);
  assert.equal(e.api.hourlySchedule(), null);
});

test('an empty hourly run records the first-page evidence and why each name did not qualify', async () => {
  const e = environment();
  e.controls.statusFilter = '已结束';
  e.controls.rows = [
    {...rows[0], roi:0.4},
    {...rows[0], id:'older-feed', roi:2},
    {...rows[1], spent:199}
  ];
  await e.api.enableHourly();
  assert.equal(e.api.state.queue.length, 0);
  const {summary, details} = e.api.state.lastHourlyScan;
  assert.match(summary, /第 1 页开始，扫描 1 页、读取 3 笔/);
  assert.match(summary, /已结束.*可自动追投 0 个/);
  assert.match(details[0], /低于 0.5.*source-feed.*直接成交 ROI 0.4/);
  assert.doesNotMatch(details[0], /older-feed/);
  assert.match(details[1], /消耗尚未达到预算.*¥199 \/ ¥200/);
  assert.ok(e.api.state.logs.some(line => line.includes(details[0])));
});

test('countdown updates from the saved deadline, resumes after refresh, and resets with the next scan', async () => {
  let e = environment();
  e.controls.rows = [];
  await e.api.enableHourly();
  e.api.updateHourlyTiming();
  assert.equal(e.clock.textContent, '01:00:00');
  assert.match(e.timingStatus.textContent, /^计划扫描时间/);
  e.controls.now += 1000;
  e.api.updateHourlyTiming();
  assert.equal(e.clock.textContent, '00:59:59');

  e = environment(e.disk, 1000 + hour - 350);
  e.controls.rows = [];
  e.api.updateHourlyTiming();
  assert.equal(e.clock.textContent, '00:00:01');
  e.controls.now += 350;
  e.api.updateHourlyTiming();
  assert.equal(e.clock.textContent, '00:00:00');
  await e.api.tick();
  e.api.updateHourlyTiming();
  assert.equal(e.clock.textContent, '01:00:00');
  e.api.stopHourly();
  e.api.updateHourlyTiming();
  assert.equal(e.clock.parentElement.hidden, true);
});

test('an overdue countdown shows the current reason the scan is waiting', async () => {
  const e = environment();
  await e.api.enableHourly();
  e.controls.now += hour + 5000;
  e.api.state.stage = 'await_payment';
  e.controls.list = false;
  e.controls.account = '';
  e.api.updateHourlyTiming();
  assert.equal(e.clock.textContent, '00:00:00');
  assert.match(e.timingStatus.textContent, /已到扫描时间.*等待本轮扫码支付/);
  e.api.state.stage = 'complete';
  e.controls.account = '账户甲';
  e.api.updateHourlyTiming();
  assert.match(e.timingStatus.textContent, /已到扫描时间.*等待返回标准订单列表/);
  e.controls.account = '账户乙';
  e.api.updateHourlyTiming();
  assert.match(e.timingStatus.textContent, /已到扫描时间.*等待切回授权账户/);
});

test('stopping before the platform click cancels a submission already preparing the form', async () => {
  const e = environment();
  await e.api.enableHourly();
  e.api.state.stage = 'review';
  e.controls.list = false;
  e.controls.beforeSubmit = () => e.api.stopHourly();
  await e.api.tick();
  assert.equal(e.api.state.stage, 'paused');
  assert.equal(e.controls.clicks, 0);
  assert.equal(e.api.state.queue[0].submittedAt, undefined);
});

test('waits for QR payment, retains the pending result after stop and skips the same source in a new schedule', async () => {
  const e = environment();
  await e.api.enableHourly();
  e.api.state.stage = 'review';
  e.controls.list = false;
  e.controls.label = '提交';
  await e.api.tick();
  assert.equal(e.controls.clicks, 1);
  assert.equal(e.api.state.stage, 'await_payment');
  assert.deepEqual(e.api.hourlySourceIds(e.api.state.queue[0]), ['source-feed']);
  e.controls.now += hour;
  await e.api.tick();
  assert.equal(e.controls.scans, 1, '等待扫码期间不能开始下一轮');
  e.api.stopHourly();
  await e.api.tick();
  assert.equal(e.api.state.stage, 'await_payment');
  assert.equal(e.controls.clicks, 1);
  e.controls.list = true;
  e.api.finishCurrent('paid');
  await e.api.tick();
  assert.equal(e.api.state.stage, 'paused');

  const other = environment(e.disk, 1000 + hour, 'other-tab');
  await other.api.enableHourly();
  assert.deepEqual(Array.from(other.api.state.queue, item => item.id), ['source-live']);
  assert.match(other.api.state.lastHourlyScan.details[0], /已自动发起过提交/);
});

test('blocks cross-day and already recorded source submissions at the final click', async () => {
  const e = environment();
  await e.api.enableHourly();
  e.api.state.stage = 'review';
  e.controls.day = '2026-12-13';
  assert.throws(() => e.api.clickReviewedOrder(false), /跨天/);
  e.controls.day = day;
  e.disk.set('test:hourly-sources:' + day + ':账户甲', ['source-feed']);
  assert.throws(() => e.api.clickReviewedOrder(false), /该来源已自动发起过提交/);
  assert.equal(e.controls.clicks, 0);
});
