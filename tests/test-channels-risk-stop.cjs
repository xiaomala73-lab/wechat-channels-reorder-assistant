const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const source = fs.readFileSync('视频号订单成本保障风险预警.user.js', 'utf8');
const functions = source.slice(source.indexOf('  // 只读取可见弹窗'), source.indexOf('  function render()'));
const assessment = source.slice(source.indexOf('  function assess('), source.indexOf('  function allActiveRows('));
const id = '1796572800_2557014';
function environment(options = {}) {
  let account = 'account', expanded = false, submitted = 0, returned = 0, opened = 0;
  let showing = null, restores = 0;
  const saved = {};
  const item = { id, name: '增香液-38', budget: 100, spent: 90.61, roi: 0.9115, count: 4, bid: 10.2,
    bidIsCost: true, status: '加热中', page: 1 };
  const fresh = { ...item, spent: 90.63, roi: 0.9113, ...options.fresh };
  const state = { account, rows: [item], complete: true, scanning: false, stopping: false };
  const location = { pathname: '/promote/pages/platform/order-list', href: 'https://channels.weixin.qq.com/promote/pages/platform/order-list' };
  const clean = value => String(value ?? '').trim().replace(/\s+/g, ' ');
  const element = (text, extra = {}) => ({ innerText: text, shown: true, ...extra });
  const title = element('订单加热中');
  const successClose = element('', { click() { showing = null; } });
  const confirmButton = element('停止加热', { disabled: false, className: '', getAttribute: () => null,
    click() {
      submitted++;
      if (options.noSuccess) return;
      showing = successModal;
    } });
  const confirmModal = element('', {
    querySelector: selector => selector.includes('__title') ? element('确定停止加热') : null,
    querySelectorAll: () => [confirmButton]
  });
  const successModal = element('', {
    querySelector: selector => selector.includes('__title') ? element('已停止加热') : successClose,
    querySelectorAll: () => []
  });
  const unrelatedModal = element('', { querySelector: () => element('意见反馈') });
  const stopLink = element('停止加热', { click() {
    opened++;
    showing = confirmModal;
    if (options.afterOpen) options.afterOpen({ setAccount: value => account = value, confirmButton, title });
  } });
  const detailLink = element('查看详情', { click() {
    location.pathname = '/promote/pages/platform/short-video/detail';
    location.href = 'https://channels.weixin.qq.com' + location.pathname + '?promotionId=' + (options.wrongId || id);
    if (options.unrelatedModal) showing = unrelatedModal;
  } });
  fresh.row = { querySelectorAll: () => [detailLink] };
  const document = {
    documentElement: {},
    querySelectorAll(selector) {
      if (selector === '.finder-ui-desktop-dialog') return [confirmModal, successModal, unrelatedModal].map(el =>
        Object.assign(el, { shown: el === showing }));
      if (selector === '.finder-card-title__title') return [title];
      if (selector === 'span') return expanded ? [element(options.wrongName || item.name), element(id)] : [];
      if (selector === 'span.text-link') return [element('展开详情', { click() { expanded = true; } })];
      if (selector === 'a') return [stopLink];
      return [];
    }
  };
  let page = 1;
  const jumps = [];
  const context = {
    ROOT: 'risk', state, location, URL, console, document, history: { back() {
      returned++; location.pathname = '/promote/pages/platform/order-list';
      location.href = 'https://channels.weixin.qq.com' + location.pathname;
    } },
    defaults: { roiMinimum: '', roiMaximum: '1' }, clean, visible: el => !!el?.shown,
    GM_getValue: (key, fallback) => saved[key] || fallback, GM_setValue: (key, value) => saved[key] = value,
    accountName: () => account, isList: () => location.pathname.endsWith('/order-list'),
    MutationObserver: class { observe() {} disconnect() {} },
    setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms, 65)), clearTimeout,
    setInterval: fn => setInterval(fn, 1), clearInterval, render() {},
    pageNumber: () => page, maxPage: () => options.pages || 1,
    gotoPage: async target => { jumps.push(target); page = target; return target === (options.foundPage || 1) ? [fresh] : []; },
    checkedStatuses: () => [], setStatusFilters: async () => restores++, applyStatusFilter: async () => {},
    confirm: () => true, candidates: () => [{ ...item, estimate: {}, risk: true }], groupedCandidates: () => ({ above: [item], below: [] })
  };
  vm.createContext(context);
  vm.runInContext(assessment + functions + '\nglobalThis.api={processStop,validateStopCandidate,locateStopOrder,startPauseFlow,stopRecord};', context);
  return { api: context.api, item, fresh, state, saved, jumps, confirmButton,
    stats: () => ({ expanded, submitted, returned, opened, restores }), context };
}
test('实时消耗与 ROI 正常变化，展开详情、确认、成功回执后继续；无需等待列表生效', async () => {
  const e = environment();
  await e.api.processStop(e.item, 'above');
  assert.deepEqual(e.stats(), { expanded: true, submitted: 1, returned: 1, opened: 1, restores: 0 });
  assert.equal(e.api.stopRecord(id).status, 'submitted');
  assert.equal(e.state.rows.length, 0);
  assert.equal(e.fresh.status, '加热中', '平台列表延迟不能被当作提交失败');
});
test('最新 ROI 超出用户区间时，不打开停止确认', async () => {
  const e = environment({ fresh: { roi: 1.3 } });
  await assert.rejects(e.api.processStop(e.item, 'above'), /实时 ROI 或风险分组已变化/);
  assert.equal(e.stats().submitted, 0); assert.equal(e.stats().opened, 0);
});
test('指标虽仍在 ROI 区间但风险分组改变，保留订单', async () => {
  const e = environment({ fresh: { count: 20 } });
  await assert.rejects(e.api.processStop(e.item, 'above'), /风险分组已变化/);
  assert.equal(e.stats().submitted, 0);
});
test('预算或名称变化以及同名不同编号，均不得停止', async () => {
  for (const change of [{ budget: 200 }, { name: 'another' }, { id: 'other' }]) {
    const e = environment();
    assert.throws(() => e.api.validateStopCandidate(e.item, { ...e.fresh, ...change }, 'above'), /编号、名称、预算/);
    assert.equal(e.stats().submitted, 0);
  }
});
test('筛选恢复后旧页码失效，按完整订单号找到新页', async () => {
  const e = environment({ pages: 3, foundPage: 3 });
  await e.api.processStop(e.item, 'above');
  assert.deepEqual(e.jumps, [1, 2, 3]); assert.equal(e.stats().submitted, 1);
});
test('详情页跳到了其他订单，不点击停止', async () => {
  const e = environment({ wrongId: '1796572800_9999999' });
  await assert.rejects(e.api.processStop(e.item, 'above'), /订单编号已变化/);
  assert.equal(e.stats().opened, 0);
});
test('详情展开后名称不符，停止在身份核验', async () => {
  const e = environment({ wrongName: 'other' });
  await assert.rejects(e.api.processStop(e.item, 'above'), /名称核验等待超时/);
  assert.equal(e.stats().opened, 0);
});
test('已有未知弹窗，不点击停止入口', async () => {
  const e = environment({ unrelatedModal: true });
  await assert.rejects(e.api.processStop(e.item, 'above'), /已有平台弹窗/);
  assert.equal(e.stats().submitted, 0);
});
test('按钮 loading 结束后才可确认，禁用按钮不能强行提交', async () => {
  const e = environment({ afterOpen({ confirmButton }) {
    confirmButton.className = 'finder-ui-desktop-btn_loading';
    setTimeout(() => confirmButton.className = '', 5);
  } });
  await e.api.processStop(e.item, 'above'); assert.equal(e.stats().submitted, 1);
  const blocked = environment({ afterOpen({ confirmButton }) { confirmButton.disabled = true; } });
  await assert.rejects(blocked.api.processStop(blocked.item, 'above'), /按钮可用等待超时/);
  assert.equal(blocked.stats().submitted, 0);
});
test('确认前账户切换，立即停止', async () => {
  const e = environment({ afterOpen({ setAccount }) { setAccount('other-account'); } });
  await assert.rejects(e.api.processStop(e.item, 'above'), /账户已变化/);
  assert.equal(e.stats().submitted, 0);
});
test('提交后无成功反馈保留 pending，重复操作及重载均不再次提交', async () => {
  const e = environment({ noSuccess: true });
  await assert.rejects(e.api.processStop(e.item, 'above'), /成功反馈等待超时/);
  assert.equal(e.api.stopRecord(id).status, 'pending');
  await assert.rejects(e.api.processStop(e.item, 'above'), /结果待核对/);
  const reloaded = environment();
  Object.assign(reloaded.saved, e.saved);
  await assert.rejects(reloaded.api.processStop(reloaded.item, 'above'), /结果待核对/);
  assert.equal(e.stats().submitted, 1); assert.equal(reloaded.stats().submitted, 0);
});
test('单笔执行过程中立即上锁，重复点开始仅发送一次', async () => {
  const e = environment();
  const first = e.api.startPauseFlow(id);
  const second = e.api.startPauseFlow(id);
  await Promise.all([first, second]);
  assert.equal(e.stats().submitted, 1);
  assert.equal(e.state.stopping, false);
  assert.equal(e.stats().restores, 2);
});

test("确认前订单自然结束，不发送停止请求", async () => {
 const e=environment({afterOpen({title}){title.innerText="订单已结束";}});
 await assert.rejects(e.api.processStop(e.item,"above"), /已不在加热中/);
 assert.equal(e.stats().submitted,0);
});
