'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const { randomUUID } = require('node:crypto');
const { build } = require('./build-stable.cjs');

const script = build(__dirname);
const androidScript = build(__dirname, { android: true });
const withFixture = source => source.replace(/\}\)\(\);\s*$/,
  '\n  globalThis.testApi = { waitHelper, sendCommand, loadRun, saveRun, newRun, queueAccountTab, standalonePreflight, belongsToHandoff, TAB,\n' +
  "    navigateAndroidAccount: typeof navigateAndroidAccount === 'function' ? navigateAndroidAccount : null };\n})();\n");

function runPage(url, existing = [], options = {}) {
  const { deferClose = false, values, sessionValues, pageText = '', android = false,
    hidden = false, locks = true, view = null, confirm = () => false } = options;
  const nodes = new Map(existing.map(({ id, busy = false }) => [id, {
    id,
    shadowRoot: { getElementById: key => key === 'stop' ? { disabled: !busy } : null },
  }]));
  const listeners = new Map();
  const windowListeners = new Map();
  const scheduled = [];
  const metrics = new Map();
  const session = sessionValues || new Map();
  const db = values || new Map();
  const opened = [];
  const closed = [];
  const tabs = [];
  const events = [];
  const assignments = [];
  const valueListeners = new Map();
  const alerts = [];
  const errors = [];
  const ignored = () => {};
  const none = () => null;
  const empty = () => [];
  const root = { innerText: pageText, appendChild: element => nodes.set(element.id, element) };

  function createShadow() {
    const controls = new Map();
    return {
      innerHTML: '',
      querySelector: none,
      querySelectorAll: empty,
      getElementById(id) {
        if (!controls.has(id)) controls.set(id, { value: '', style: {}, addEventListener: ignored });
        return controls.get(id);
      },
    };
  }

  const context = vm.createContext({
    location: Object.assign(new URL(url), { assign: destination => assignments.push(destination) }),
    document: {
      hidden,
      body: root,
      documentElement: root,
      querySelector: none,
      querySelectorAll: empty,
      addEventListener: (name, listener) => listeners.set(name, listener),
      getElementById: id => nodes.get(id),
      createElement: () => ({
        style: { setProperty: (key, value) => metrics.set(key, value) },
        attachShadow() { return (this.shadowRoot = createShadow()); },
      }),
    },
    sessionStorage: {
      getItem: key => session.get(key) ?? null,
      setItem: (key, value) => session.set(key, String(value)),
      removeItem: key => session.delete(key),
    },
    window: {
      innerWidth: 980, innerHeight: 1600, visualViewport: view,
      addEventListener: (name, callback) => windowListeners.set(name, callback),
      requestAnimationFrame: callback => callback(),
    },
    navigator: { locks: locks ? { request: ignored } : undefined },
    addEventListener: ignored,
    setInterval: ignored,
    setTimeout: (_fn, ms) => scheduled.push(ms),
    crypto: { randomUUID },
    console: { error: (...args) => errors.push(args.map(String).join(' ')) },
    alert: message => alerts.push(message), confirm,
    GM_getValue: (key, fallback) => db.has(key) ? structuredClone(db.get(key)) : fallback,
    GM_setValue(key, value) {
      const previous = db.get(key);
      db.set(key, structuredClone(value));
      valueListeners.get(key)?.(key, previous, structuredClone(value));
    },
    GM_addValueChangeListener: (key, listener) => valueListeners.set(key, listener),
    GM_openInTab(url) {
      opened.push(url);
      events.push('open:' + url);
      const tab = {
        closed: false,
        close() {
          events.push('close-request:' + url);
          if (!deferClose) tab.completeClose();
        },
        completeClose() {
          tab.closed = true;
          closed.push(url);
          events.push('closed:' + url);
          tab.onclose?.();
        },
      };
      tabs.push(tab);
      return tab;
    },
    GM_setClipboard: ignored,
    URL,
    URLSearchParams,
  });
  context.window.top = context.window.self = context.window;
  vm.runInContext(withFixture(android ? androidScript : script), context);
  return { ...context.testApi, nodes, session, db, opened, closed, tabs, events, assignments, alerts, errors,
    listeners, windowListeners, scheduled, metrics, document: context.document };
}

test('the stable package matches its source build and contains a single userscript header', () => {
  const file = path.join(__dirname, 'qianchuan-orchestrator-stable-windows.user.js');
  assert.equal(fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n'), script);
  assert.equal((script.match(/^\/\/ ==UserScript==$/gm) || []).length, 1);
  assert.match(script, /^\/\/ @version\s+0\.2\.27$/m);
  assert.match(script, /LIVE_PLAN_ROI_DEFAULTS = Object\.freeze\(\{ '1837421927864619': 1, '1832698106712151': 2 \}\)/);
  assert.doesNotMatch(script, /tampermonkey:|data-qc-auto-cmd|unsafeWindow|channelReady/);
});

test('the Android installer has its own namespace and keeps the Windows build intact', () => {
  const file = path.join(__dirname, 'qianchuan-orchestrator-stable-android.user.js');
  assert.equal(fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n'), androidScript);
  assert.equal((androidScript.match(/^\/\/ ==UserScript==$/gm) || []).length, 1);
  assert.match(androidScript, /^\/\/ @version\s+0\.2\.24$/m);
  assert.match(androidScript, /^\/\/ @namespace\s+local\.qianchuan\.orchestrator\.android$/m);
  assert.match(androidScript, /^\/\/ @downloadURL\s+.*\/qianchuan-orchestrator-stable-android\.user\.js$/m);
  assert.doesNotMatch(androidScript, /qc-orch-stable-run-v1|qianchuan-orchestrator-stable-windows\.user\.js|tampermonkey:|unsafeWindow/);
});

function popupFixture(bundle) {
  const start = bundle.indexOf('  function isKnownPromotion(');
  const end = bundle.indexOf('  // ----------------------------- 安全点击', start);
  const popups = [], calls = [];
  const run = { id: 'run', idx: 1, steps: [{ status: 'done' }, { kind: 'enter', status: 'running', sub: '' }] };
  const createPopup = (words, controls = []) => {
    const popup = {
      words, controls: controls.map(([label, attributes, onClick]) => {
        const el = { words: label, getAttribute: name => attributes?.[name] ?? null, contains: () => false, matches: () => false,
          closest: selector => selector.includes('submit') && attributes?.type === 'submit' ? el : null,
          click: () => { calls.push(label || attributes?.class); onClick?.(); } };
        return el;
      }),
      querySelectorAll: () => popup.controls,
      closest: () => null, matches: () => false, contains: el => popup.controls.includes(el),
    };
    popups.push(popup);
    return popup;
  };
  const api = vm.runInNewContext(bundle.slice(start, end) + '\n({ clearPopups, checkNavigationPopups });', {
    document: {
      querySelector: () => null,
      querySelectorAll: selector => selector.startsWith('h1,') ? [] : popups,
    },
    visible: el => !!el,
    text: el => el?.words || '',
    currentExecution: { id: run.id, idx: run.idx },
    checkStop: () => run,
    log() {}, runLog() {}, sleep: async () => {},
    saveRun: saved => calls.push(['save', structuredClone(saved)]),
    location: { reload: () => calls.push('reload') },
  });
  return { ...api, createPopup, popups, calls, run };
}

for (const [platform, bundle] of [['Windows', script], ['Android', androidScript]]) {
  test(platform + ' saves the current step and refreshes once without clicking popup controls', async () => {
    const page = popupFixture(bundle);
    page.createPopup('全店托管重磅升级', [['立即开启全店托管'], ['关闭']]);
    page.createPopup('千川体验小调研 提交', [['提交', { type: 'submit' }]]);
    await assert.rejects(page.clearPopups(), /页面刷新未完成/);
    assert.equal(page.calls.length, 2);
    const [save, reload] = page.calls;
    assert.equal(save[0], 'save');
    assert.equal(save[1].idx, 1);
    assert.equal(save[1].steps[0].status, 'done');
    assert.equal(save[1].steps[1].status, 'running');
    assert.ok(save[1].steps[1].popupRefreshAt);
    assert.equal(reload, 'reload');
    await assert.rejects(page.clearPopups(), /刷新后仍有千川弹窗需要处理/);
    assert.equal(page.calls.length, 2);
    page.popups.length = 0;
    await page.clearPopups();
    assert.equal(page.run.idx, 1);
  });

  test(platform + ' refreshes the cleanup announcement without clicking its deletion button', async () => {
    const page = popupFixture(bundle);
    const step = page.run.steps[1];
    step.kind = 'chase';
    step.sub = 'started';
    const notice = '低效计划清理通知 平台将分批清理删除低效计划。可点击「去删除」';
    page.createPopup(notice, [['去删除'], ['×', {}, () => { page.popups.length = 0; }]]);
    await assert.rejects(page.checkNavigationPopups(true), /页面刷新未完成/);
    assert.equal(page.calls[0][1].steps[1].sub, 'started');
    assert.equal(page.calls[0][1].steps[1].reopenChaseAfterPopup, true);
    assert.equal(page.calls[1], 'reload');
    await page.checkNavigationPopups(true);
    assert.deepEqual(page.calls.slice(1), ['reload', '×']);
    page.createPopup('平台更新通知', [['了解更多']]);
    await assert.rejects(page.checkNavigationPopups(true), /页面刷新未完成/);
    assert.equal(step.popupRefreshCount, 2);
  });

  test(platform + ' preserves verification and in-progress submissions without refreshing or clicking', async () => {
    const page = popupFixture(bundle);
    page.createPopup('千川体验小调研', [['×']]);
    page.createPopup('安全验证 请完成滑块验证', [['关闭']]);
    await assert.rejects(page.clearPopups(), /千川弹窗需要处理/);
    assert.deepEqual(page.calls, []);
    page.popups.length = 0;
    page.createPopup('新建追投任务', [['提交'], ['关闭']]);
    await assert.rejects(page.clearPopups(), /千川弹窗需要处理/);
    assert.deepEqual(page.calls, []);
    page.popups.length = 0;
    page.createPopup('全店托管重磅升级', [['立即开启全店托管'], ['×']]);
    page.run.steps[1].sub = 'started';
    await assert.rejects(page.clearPopups(), /千川弹窗需要处理/);
    assert.deepEqual(page.calls, []);
    assert.equal(page.run.steps[1].sub, 'started');
  });
}

for (const [platform, bundle] of [['Windows', script], ['Android', androidScript]]) {
  test(platform + ' product deletion uses the approved task IDs despite refreshed ROI and skips a missing row', async () => {
    const section = (from, to) => {
      const start = bundle.indexOf(from);
      const end = bundle.indexOf(to, start);
      assert.ok(start >= 0 && end > start);
      return bundle.slice(start, end);
    };
    const events = [];
    const initial = [{ id: 'A', roi: 0.5 }, { id: 'B', roi: 0.6 }, { id: 'C', roi: 0.8 }];
    const plan = { orchestrationId: 'run:4', kind: 'product', params: { action: 'product-delete' }, targets: initial };
    const rows = new Map();
    const table = { d: { drawer: {} } };
    let record = { preview: plan, pending: null, remaining: initial };
    for (const id of ['A', 'B', 'new']) {
      rows.set(id, { id, roi: 2.5, row: { querySelectorAll: () => [{
        click() { events.push('open ' + id); if (id === 'B') rows.delete('B'); },
      }] } });
    }
    const yes = { click() { events.push('submit ' + record.pending.ids[0]); }, getAttribute: () => null };
    const modal = { querySelectorAll: () => [yes], querySelector: () => ({ click: () => events.push('cancel') }) };
    const read = expected => { assert.equal(expected.orchestrationId, plan.orchestrationId); return rows; };
    const api = vm.runInNewContext(
      section('function usesProductDeleteSnapshot(', 'function currentPreview(') +
      section('async function confirmDelete(', 'function continuationKey(') +
      section('function stageAction(', 'function actionConfirmed(') +
      section('async function deleteProduct(', 'function setInput(') +
      '({ deleteProduct, stageAction });', {
        state: { stop: false }, isProductDelete: action => action === plan.params.action,
        isLiveDelete: () => false, taskTable: () => table, checkpointRows: read, taskTotal: () => rows.size,
        checkpoint: () => record, saveCheckpoint: next => { record = next; },
        eligible: () => assert.fail('running product deletion must keep the approved list'),
        sameValues: () => assert.fail('live values may change after preview'),
        document: { querySelectorAll: () => [modal] }, visible: () => true,
        text: el => el === yes ? '确定' : '确定删除所选的任务吗？', one: items => items[0],
        wait: predicate => predicate(), visibleDeleteModal: () => modal, log() {},
        waitRemoved(_plan, [id]) { assert.equal(record.pending.ids[0], id); rows.delete(id); record.pending = null; },
      });
    assert.throws(() => api.stageAction(plan, ['new']), /不在原删除清单/);
    const result = await api.deleteProduct(plan);
    assert.deepEqual(Array.from(result.ids), ['A']);
    assert.deepEqual(Array.from(result.skippedIds), ['B', 'C']);
    assert.deepEqual(events, ['open A', 'submit A', 'open B', 'cancel']);
    assert.equal(rows.has('new'), true);
    assert.equal(record.pending, null);
  });
}

test('resuming product deletion uses the original remaining task IDs and guards the page scope', async () => {
  const from = script.indexOf('function usesProductDeleteSnapshot(');
  const to = script.indexOf('function currentPreview(', from);
  const start = script.indexOf('async function resumePreview(');
  const end = script.indexOf('async function deleteLive(', start);
  const params = { action: 'product-delete' };
  const remaining = [{ id: 'B', roi: 0.58 }];
  const record = { preview: { params, orchestrationId: 'run:4', kind: 'product', page: '1' }, remaining, pending: null };
  let page = '1';
  const resume = vm.runInNewContext(script.slice(from, to) + script.slice(start, end) + 'resumePreview;', {
    settings: () => params, checkpoint: () => record, isProductDelete: () => true,
    document: { querySelectorAll: () => [] }, assertLock: () => ({ drawer: {} }), taskTable: () => ({ page }),
    checkpointRows: (expected, actual) => {
      if (expected.page !== actual.page) throw new Error('wrong page');
      return new Map([['B', { roi: 2.0, row: { querySelector: () => null } }]]);
    },
    eligible: () => assert.fail('resume must keep the original list'),
  });
  assert.equal((await resume(record)).targets, remaining);
  page = '2';
  await assert.rejects(resume(record), /wrong page/);
});

test('Windows speed clears a retained task-name filter with the drawer’s own control', async () => {
  const start = script.indexOf('async function clearSpeedTaskSearch(');
  const end = script.indexOf('async function openTasks()', start);
  const calls = [];
  const document = { activeElement: null };
  const input = {
    value: 'QCS_yesterday',
    focus() { document.activeElement = input; calls.push('focus'); },
    blur() { document.activeElement = null; calls.push('blur'); },
    closest: selector => selector === '.main-vmok-plugin-oc-filter-input-filter' ? scope : null,
  };
  const control = {};
  const scope = { querySelectorAll: () => document.activeElement === input ? [control] : [] };
  const drawer = { querySelectorAll: selector => selector.startsWith('input[placeholder=') ? [input] : [] };
  const clear = vm.runInNewContext(script.slice(start, end) + '\nclearSpeedTaskSearch;', {
    document, visible: () => true,
    wait: async probe => { const result = probe(); assert.ok(result); return result; },
    click: find => { assert.equal(find(), control); calls.push('clear'); input.value = ''; },
    speedTaskListLoading: () => false,
    log: () => calls.push('log'),
  });
  await clear(drawer);
  assert.equal(input.value, '');
  assert.deepEqual(calls, ['focus', 'clear', 'log', 'blur']);
  await clear(drawer);
  assert.equal(calls.length, 4);
});

for (const [platform, bundle] of [['Windows', script], ['Android', androidScript]]) {
  test(platform + ' scrolls the exact budget cell into the nested viewport and uses the refreshed row', async () => {
    const start = bundle.indexOf('function budgetAnchorInView(');
    const end = bundle.indexOf('async function addBudget(', start);
    const events = [];
    const old = { id: 'task-2', budget: 20000 };
    const plan = { scope: 'original', params: {} };
    const scroller = { getBoundingClientRect: () => ({ left: 0, right: 600, top: 100, bottom: 300 }) };
    const makeCell = (name, afterScroll) => {
      let top = 450;
      const bounds = () => ({ left: 250, right: 350, top, bottom: top + 24 });
      const icon = { getBoundingClientRect: bounds, click: () => events.push('click ' + name) };
      const cell = {
        parentElement: scroller, getBoundingClientRect: bounds,
        contains: el => el === icon, querySelector: () => null, querySelectorAll: () => [icon],
        dispatchEvent: event => events.push(event.type + ' ' + name),
        scrollIntoView(options) {
          assert.equal(options.block, 'center');
          events.push('scroll ' + name);
          afterScroll(() => { top = 160; });
        },
      };
      icon.parentElement = cell;
      return cell;
    };
    const next = makeCell('refreshed', reveal => reveal());
    let cell = makeCell('initial', () => { cell = next; });
    let changed = false;
    const popover = { input: {} };
    const open = vm.runInNewContext(bundle.slice(start, end) + 'openBudgetEditor;', {
      phase() {}, state: { stop: false }, document: { body: {} },
      window: { visualViewport: { width: 800, height: 700 } },
      visible: el => !!el,
      getComputedStyle: el => el === scroller ? { overflowX: 'auto', overflowY: 'auto' } : {},
      taskTable: () => ({ column: { '调控预算(元)': 1 } }),
      checkpointRows: expected => {
        assert.equal(expected.scope, 'original');
        return new Map([[old.id, { ...old, row: { querySelectorAll: () => [null, cell] } }]]);
      },
      sameValues: () => !changed, eligible: () => true, budgetPopover: () => popover,
      MouseEvent: class { constructor(type) { this.type = type; } },
      async wait(predicate) {
        for (let attempts = 0; attempts < 4; attempts++) {
          const result = predicate();
          if (result) return result;
        }
        assert.fail('editor should be available in the simulated viewport');
      },
    });
    assert.equal(await open(plan, old), popover);
    assert.deepEqual(events, ['scroll initial', 'scroll refreshed', 'mouseover refreshed',
      'mouseenter refreshed', 'mousemove refreshed', 'click refreshed']);
    changed = true;
    await assert.rejects(open(plan, old), /已变化，未打开预算编辑框/);
    assert.equal(events.at(-1), 'click refreshed');
  });
}

test('Windows refreshes one unsubmitted budget editor timeout and keeps the same checkpoint', async () => {
  const from = script.indexOf('async function runWindowsGovernorWrite(');
  const to = script.indexOf('  const STEPS = {', from);
  const target = { accountId: 'account', planId: 'plan', orchestrationId: 'run:户1-2.2' };
  const step = { action: 'live-budget', sub: 'executing', ids: ['a', 'b'] };
  const run = { idx: 1, steps: [{ status: 'done' }, step] };
  const status = { busy: false, paused: true, checkpointRun: target.orchestrationId,
    checkpointAction: 'live-budget', lock: target, pendingIds: [], remaining: 1 };
  let error = '调控助手返回：预算编辑弹层等待超时';
  let calls = 0;
  const events = [];
  const write = vm.runInNewContext(script.slice(from, to) + '\nrunWindowsGovernorWrite;', {
    helperCall: async () => { calls++; throw new Error(error); },
    helperStatus: () => status,
    checkStop: () => run, GOV_MAX_RESUMES: 2, runLog() {},
    saveRun: saved => events.push(structuredClone(saved)),
    location: { reload: () => events.push('reload') }, sleep: async () => {},
  });
  status.pendingIds = ['a'];
  await assert.rejects(write('execute', target, {}, {}), /弹层等待超时/);
  assert.deepEqual(events, []);
  status.pendingIds = [];
  error = '调控助手返回：任务 b 新预算更新等待超时';
  await assert.rejects(write('execute', target, {}, {}), /新预算更新等待超时/);
  assert.deepEqual(events, []);
  error = '调控助手返回：预算编辑弹层等待超时';
  await assert.rejects(write('execute', target, {}, {}), /刷新未完成/);
  assert.equal(events.length, 2);
  assert.equal(events[0].idx, 1);
  assert.equal(events[0].steps[0].status, 'done');
  assert.equal(events[0].steps[1].sub, 'executing');
  assert.ok(events[0].steps[1].budgetEditorRefreshAt);
  assert.equal(events[1], 'reload');
  await assert.rejects(write('resume', target, {}, {}), /弹层等待超时/);
  assert.equal(events.length, 2);
  assert.equal(calls, 4);
});

test('Windows resumes the budget checkpoint without creating a fresh preview after reload', async () => {
  const from = script.indexOf('  const STEPS = {');
  const to = script.indexOf('  async function openChasePage(', from);
  const target = { accountId: 'account', planId: 'plan', orchestrationId: 'run:户1-2.2' };
  const step = { mode: 'live', action: 'live-budget', sub: 'executing', accountId: 'account', planId: 'plan',
    budgetEditorRefreshAt: 1, ids: ['a', 'b'] };
  const calls = [];
  const gov = vm.runInNewContext(script.slice(from, to) + '\nSTEPS.gov;', {
    operationContext: () => target, openLiveDetail: async () => {},
    clearPopups: async () => {}, detailTab: async () => {}, detailRadio: async () => {},
    helperCall: async (_name, cmd) => { calls.push(cmd); },
    helperStatus: () => ({ paused: true, checkpointRun: target.orchestrationId,
      checkpointAction: 'live-budget', pendingIds: [] }),
    GOV_MAX_RESUMES: 2,
    runWindowsGovernorWrite: async (cmd, received, args, checkpoint) => {
      calls.push(cmd);
      assert.equal(received, target);
      assert.equal(args.orchestrationId, target.orchestrationId);
      assert.equal(checkpoint.sub, 'executing');
      assert.equal(checkpoint.resumes, 1);
      return { result: { count: 1 } };
    },
    closeHelper: async () => { calls.push('close'); },
  });
  assert.match((await gov(step)).note, /剩余 1 条/);
  assert.deepEqual(calls, ['lock', 'setAction', 'resume', 'close']);
});

test('on Ark, the installed script can start a dry run with the stable GM APIs only', () => {
  const page = runPage('https://agent.oceanengine.com/agent/bidding/bidding-adv');
  const shadow = page.nodes.get('qc-orchestrator-root').shadowRoot;
  shadow.getElementById('launch').onclick();
  shadow.getElementById('start-ark').onclick();
  shadow.getElementById('confirm-start').onclick({ isTrusted: false });
  assert.equal(page.opened.length, 0);
  shadow.getElementById('confirm-start').onclick({ isTrusted: true });
  assert.equal(page.opened.length, 1);
  assert.equal(new URL(page.opened[0]).searchParams.get('accountId'), '1835686976036939');
  assert.equal(page.loadRun().dryRun, true);
  assert.equal(page.nodes.size, 1);
  assert.equal(page.alerts.length, 0);
  const run = page.loadRun();
  page.saveRun({ ...run, status: 'error' });
  page.saveRun({ ...run, status: 'stopped' });
  page.saveRun({ ...run, status: 'done', closeTabTicket: 'new-working-tab' });
  page.saveRun({ ...run, status: 'done', id: 'another-run' });
  assert.deepEqual(page.closed, []);
  const completed = { ...run, status: 'done', idx: run.steps.length };
  page.saveRun(completed);
  page.saveRun(completed);
  assert.deepEqual(page.closed, page.opened);
  assert.equal(page.loadRun().status, 'done');
});

test('a completed run started in a manually opened account tab leaves it open', () => {
  const page = runPage('https://qianchuan.jinritemai.com/overall-prom?aavid=1835686976036939');
  const run = page.newRun(1, page.TAB, true);
  page.saveRun({ ...run, status: 'done', idx: run.steps.length });
  assert.deepEqual(page.closed, []);
});

const firstAccount = '1835686976036939';
const secondAccount = '1784966466243595';
const additions = [
  ['1839689997046217', [['1840851764337800', '2', 2]]],
  ['1848833559624839', [
    ['1871602977211450', '1.5', 10],
    ['1867205504686219', '1.5', 10],
    ['1861549677969523', '2.2', 10],
  ]],
  ['1802095151281444', [['1832800495529143', '2.3', 3]]],
];
const accountsInOrder = [firstAccount, secondAccount, ...additions.map(([account]) => account)];
const arkUrl = 'https://agent.oceanengine.com/agent/bidding/bidding-adv';

test('every step is selectable from Ark and Qianchuan, including another account', () => {
  for (const url of [arkUrl, 'https://qianchuan.jinritemai.com/overall-prom?aavid=' + firstAccount]) {
    const page = runPage(url);
    const shadow = page.nodes.get('qc-orchestrator-root').shadowRoot;
    shadow.getElementById('launch').onclick();
    const steps = page.newRun(0, '', true).steps;
    assert.equal((shadow.innerHTML.match(/<optgroup /g) || []).length, accountsInOrder.length);
    assert.equal((shadow.innerHTML.match(/<option /g) || []).length, steps.length);
    const index = steps.findIndex(step => step.planId === '1867205504686219' && step.kind === 'chase');
    const selection = shadow.getElementById('start-from');
    selection.onchange({ isTrusted: true, target: { value: String(index) } });
    const start = url === arkUrl ? 'start-ark' : 'start-here';
    shadow.getElementById(start).onclick();
    assert.match(shadow.innerHTML, /1867205504686219：追投助手/);
    shadow.getElementById('confirm-start').onclick({ isTrusted: true });
    const run = page.loadRun();
    assert.equal(run.idx, index);
    assert.equal(run.dryRun, true);
    assert.equal(run.steps[index].kind, 'chase');
    assert.ok(run.steps.slice(0, index).every(step => step.status === 'skipped'));
    assert.ok(run.steps.slice(index).every(step => step.status === 'pending'));
    assert.equal(new URL(page.opened[0]).searchParams.get('accountId'), '1848833559624839');
    assert.equal(page.closed.length, 0);
  }
});

test('Android keeps thirty-eight steps and can open the selected late account', () => {
  const page = runPage(arkUrl, [], { android: true });
  const shadow = page.nodes.get('qc-orchestrator-root').shadowRoot;
  const steps = page.newRun(0, '', true).steps;
  assert.equal(steps.length, 38);
  assert.match(shadow.innerHTML, /安卓 v0\.2\.24/);
  assert.equal((shadow.innerHTML.match(/<option /g) || []).length, 38);
  const index = steps.findIndex(step => step.planId === '1832800495529143' && step.kind === 'chase');
  shadow.getElementById('start-from').onchange({ isTrusted: true, target: { value: String(index) } });
  shadow.getElementById('start-ark').onclick();
  shadow.getElementById('confirm-start').onclick({ isTrusted: true });
  const run = page.loadRun();
  assert.equal(run.idx, index);
  assert.equal(run.dryRun, true);
  assert.equal(new URL(page.opened[0]).searchParams.get('accountId'), '1802095151281444');
  assert.ok(page.db.has('qc-orch-android-run-v1'));
});

test('Android resumes the owned foreground tab and stops early when the browser lacks Web Locks', () => {
  const url = 'https://qianchuan.jinritemai.com/overall-prom?aavid=' + firstAccount;
  const launcher = runPage(url, [], { android: true });
  launcher.saveRun(launcher.newRun(1, launcher.TAB, true));
  const page = runPage(url, [], { android: true, hidden: true, values: launcher.db, sessionValues: launcher.session });
  assert.equal(page.scheduled.length, 0);
  page.document.hidden = false;
  page.listeners.get('visibilitychange')();
  assert.deepEqual(page.scheduled, [1500]);
  const unsupported = runPage(arkUrl, [], { android: true, locks: false });
  unsupported.nodes.get('qc-orchestrator-root').shadowRoot.getElementById('confirm-start').onclick({ isTrusted: true });
  assert.equal(unsupported.opened.length, 0);
  assert.equal(unsupported.loadRun(), null);
  assert.match(unsupported.alerts[0], /跨页运行锁/);
});

test('Android can finish switching an account queued by an older version from the launcher', () => {
  const page = runPage(arkUrl, [], { android: true, deferClose: true });
  const run = page.newRun(0, '', true);
  page.queueAccountTab(run, firstAccount);
  page.saveRun(run);
  const next = page.loadRun();
  next.idx = next.steps.findIndex(step => step.accountId === secondAccount);
  page.queueAccountTab(next, secondAccount);
  page.db.set('qc-orch-android-run-v1', next);
  const [firstUrl] = page.opened;
  assert.deepEqual(page.events, ['open:' + firstUrl]);
  page.windowListeners.get('focus')();
  assert.equal(page.events.at(-1), 'close-request:' + firstUrl);
  assert.equal(page.opened.length, 1);
  page.tabs[0].completeClose();
  assert.equal(new URL(page.opened[1]).searchParams.get('accountId'), secondAccount);
  assert.equal(page.events.at(-2), 'closed:' + firstUrl);
});

test('Android switches the account in its own working tab while the launcher is in the background', async () => {
  const launcher = runPage(arkUrl, [], { android: true, deferClose: true });
  const initial = launcher.newRun(0, '', true);
  launcher.queueAccountTab(initial, firstAccount);
  launcher.saveRun(initial);
  launcher.document.hidden = true;
  const qcUrl = account => 'https://qianchuan.jinritemai.com/overall-prom?aavid=' + account;
  const worker = runPage(qcUrl(firstAccount), [], { android: true, values: launcher.db });
  const run = worker.loadRun();
  const originalTicket = run.closeTabTicket;
  run.tab = worker.TAB;
  run.idx = run.steps.findIndex(step => step.accountId === firstAccount && step.kind === 'finish');
  worker.saveRun(run);
  const from = androidScript.indexOf('  let looping = false;');
  const to = androidScript.indexOf('  function claimRunIfMine()', from);
  const loop = vm.runInNewContext(androidScript.slice(from, to) + 'mainLoop;', {
    QC: 'fixture', location: { origin: 'fixture' }, TAB: worker.TAB, document: worker.document, currentExecution: null,
    loadRun: worker.loadRun, saveRun: worker.saveRun, checkStop: worker.loadRun,
    runLog() {}, render() {}, setInterval() {}, clearInterval() {},
    async waitPageSettled() {}, async standalonePreflight() { return true; },
    navigateAndroidAccount: worker.navigateAndroidAccount,
    STEPS: { finish: async () => ({ note: 'finished account' }) },
  });
  await loop(false, true);
  const pending = worker.loadRun();
  assert.equal(pending.steps[pending.idx - 1].status, 'done');
  assert.equal(pending.steps[pending.idx].kind, 'enter');
  assert.equal(pending.steps[pending.idx].accountId, secondAccount);
  assert.equal(pending.closeTabTicket, originalTicket);
  assert.equal(pending.tabTransfer, undefined);
  const destination = new URL(worker.assignments[0]);
  assert.equal(destination.origin, 'https://agent.oceanengine.com');
  assert.equal(destination.pathname, '/agent/redirect/eshop');
  assert.equal(destination.searchParams.get('accountId'), secondAccount);
  assert.equal(destination.searchParams.get('qcOrchTab'), pending.androidAccountNavigation.ticket);
  assert.equal(launcher.opened.length, 1);
  assert.equal(launcher.closed.length, 0);

  const unrelated = runPage(qcUrl(secondAccount), [], { android: true, values: launcher.db });
  assert.equal(unrelated.scheduled.length, 0);
  const arrived = runPage(qcUrl(secondAccount), [], { android: true, values: launcher.db, sessionValues: worker.session });
  assert.deepEqual(arrived.scheduled, [1500]);
  assert.equal(arrived.belongsToHandoff(arrived.loadRun()), true);
});

test('Android can fall back to opening the next account from the launcher if navigation times out', () => {
  const launcher = runPage(arkUrl, [], { android: true });
  const run = launcher.newRun(0, '', true);
  launcher.queueAccountTab(run, firstAccount);
  launcher.saveRun(run);
  const pending = launcher.loadRun();
  const originalTicket = pending.closeTabTicket;
  pending.idx = pending.steps.findIndex(step => step.accountId === secondAccount);
  pending.accountId = secondAccount;
  pending.androidAccountNavigation = { owner: 'former-worker-tab', ticket: 'navigation-ticket' };
  pending.claimUntil = Date.now() - 1;
  launcher.saveRun(pending);
  const paused = launcher.loadRun();
  assert.equal(paused.status, 'error');
  assert.equal(paused.androidAccountNavigation, undefined);
  assert.equal(paused.tabTransfer.accountId, secondAccount);
  assert.equal(paused.tabTransfer.previousTicket, originalTicket);
  assert.equal(launcher.opened.length, 1);
});

test('Android bundles the same three helpers and rejects their write commands in dry runs', async () => {
  const page = runPage('https://qianchuan.jinritemai.com/overall-prom?aavid=' + firstAccount, [], { android: true });
  page.saveRun(page.newRun(1, page.TAB, true));
  for (const [name, command] of [['speed', 'startFirst'], ['governor', 'execute'], ['chase', 'start']]) {
    assert.equal((await page.waitHelper(name)).busy, false);
    assert.throws(() => page.sendCommand(name, command, {}, {}), /当前运行模式或页面身份不允许提交/);
  }
  assert.equal(page.errors.length, 0);
});

test('Android layouts fit a desktop-mode phone, a tablet and a zoomed visual viewport', () => {
  const begin = androidScript.indexOf('function androidViewportGeometry(');
  const end = androidScript.indexOf('function placeAndroidPanels(', begin);
  const geometry = vm.runInNewContext(androidScript.slice(begin, end) + 'androidViewportGeometry;');
  for (const view of [
    { width: 980, height: 1480, scale: 0.367, offsetTop: 0, offsetLeft: 0 },
    { width: 900, height: 600, scale: 1, offsetTop: 0, offsetLeft: 0 },
    { width: 290, height: 530, scale: 1.35, offsetTop: 105, offsetLeft: 42 },
    { width: 320, height: 240, scale: 1, offsetTop: 300, offsetLeft: 50 },
  ]) {
    const panel = geometry(view, 980, 1600);
    assert.ok(panel.left >= view.offsetLeft);
    assert.ok(panel.left + panel.width * panel.scale <= view.offsetLeft + view.width);
    assert.ok(1600 - panel.bottom <= view.offsetTop + view.height);
    assert.ok(1600 - panel.bottom - panel.height * panel.scale >= view.offsetTop - 0.01);
    assert.ok(panel.width <= 456);
  }
  const page = runPage(arkUrl, [], { android: true });
  assert.equal(page.metrics.get('--qc-android-width'), '456px');
  assert.match(page.nodes.get('qc-orchestrator-root').shadowRoot.innerHTML, /transform-origin:bottom left/);
});

test('Android chase tolerates toolbar height changes and still detects rotation and zoom', () => {
  const begin = androidScript.indexOf('function viewportChanged()');
  const end = androidScript.indexOf('function assertViewport()', begin);
  const window = {
    visualViewport: { scale: 1, height: 730 }, innerWidth: 400, innerHeight: 780, devicePixelRatio: 2,
    screen: { width: 400, height: 800, availWidth: 400 },
  };
  const state = { viewportLock: { width: 400, height: 780, visualHeight: 730, zoom: 1, ratio: 2,
    screenWidth: 400, screenHeight: 800, availableWidth: 400 } };
  const changed = vm.runInNewContext(androidScript.slice(begin, end) + 'viewportChanged;', { state, window });
  window.visualViewport.height = 685;
  assert.equal(changed(), false);
  window.visualViewport.height = 480;
  assert.equal(changed(), true);
  window.visualViewport.height = 730;
  window.visualViewport.scale = 1.2;
  assert.equal(changed(), true);
  window.visualViewport.scale = 1;
  window.screen.width = 800;
  assert.equal(changed(), true);
});

test('Android chase pairs combined or split material tables and finds the responsive pager', async () => {
  const from = androidScript.indexOf('function tableLayoutVisible(');
  const to = androidScript.indexOf('function materialRowId(', from);
  const checkbox = { checked: false };
  const labels = ['', '视频', '操作', '素材类型', '素材状态', '创建时间', '1小时净成交综合营销ROI'];
  const nodes = (content = '', selectors = {}) => ({
    nodeType: 1, isConnected: true, content,
    getAttribute: () => null, querySelectorAll: selector => selectors[selector] || [],
  });
  const headers = labels.map((label, index) => nodes(label, index === 0 ? { 'input[type="checkbox"]': [checkbox] } : {}));
  const headRows = [nodes('', { ':scope > th': headers })];
  const items = ['111', '222'].map(id => nodes('素材ID：' + id, { ':scope > td': labels.map(() => nodes()) }));
  const pageSize = { ...nodes(), value: '10条/页' };
  const pager = nodes('共 2 条记录 1', { 'input[readonly]': [pageSize] });
  const outerPager = nodes(pager.content, { 'input[readonly]': [pageSize] });
  outerPager.contains = item => item === pager;
  pager.contains = () => false;
  let tables;
  const drawer = {
    contains: () => true,
    querySelectorAll: selector => selector === 'table' ? tables :
      selector.includes('pagination"]') ? [outerPager, pager] : [],
  };
  const container = { parentElement: drawer, querySelectorAll: () => tables };
  const separateHead = { ...nodes('', { 'thead tr': headRows }), parentElement: container };
  const separateBody = { ...nodes('', { 'tbody tr': items }), parentElement: container };
  const combined = { ...nodes('', { 'thead tr': headRows, 'tbody tr': items }), parentElement: container };
  const api = vm.runInNewContext(androidScript.slice(from, to) +
    '\n({ materialTable, materialHeaderCheckbox, materialPagination, materialPageSizeInput, ensurePageSize });', {
    getComputedStyle: () => ({}), visible: node => !!node, exactText: node => node?.content || '',
    state: { config: { planKind: 'product', mode: 'roi' } },
    materialRoiLabel: found => found.find(label => label === labels.at(-1)),
    context: () => ({ drawer }), pageNumber: () => 1, addLog() {},
    safeClick: () => assert.fail('The requested page size already matches'),
    waitFor: async check => { const result = check(); assert.ok(result); return result; },
    unique: (xs, label) => { assert.equal(xs.length, 1, label); return xs[0]; },
  });
  for (const [head, body] of [[separateHead, separateBody], [combined, combined]]) {
    tables = head === body ? [head] : [head, body];
    const table = api.materialTable(drawer);
    assert.equal(table.head, head);
    assert.equal(table.body, body);
    assert.equal(table.headers[4], '审核状态');
    assert.equal(api.materialHeaderCheckbox(table), checkbox);
    assert.equal(api.materialPagination(drawer), pager);
    assert.equal(api.materialPageSizeInput(pager), pageSize);
    await api.ensurePageSize(10);
  }
});

test('Android speed verification waits for synchronization and makes one read without reloading', async () => {
  const first = androidScript.indexOf('async function verifyFirstSpeedPending(');
  const end = androidScript.indexOf('async function verifyPending()', first);
  const pending = { name: 'QCS_android_fixture', budgetCents: 20000 };
  const run = { status: 'submitting', day: 'today', pending, hours: 2 };
  const timers = [];
  let reads = 0;
  const check = vm.runInNewContext(androidScript.slice(first, end) + '\nverifyFirstSpeedPending;', {
    assertLease() {}, phase() {}, localDay: () => 'today', yuan: cents => (cents / 100).toFixed(2),
    setTimeout: (callback, ms) => { timers.push(ms); callback(); },
    scanToday: async () => { reads++; return { items: [] }; },
    pendingHit: () => null, location: { reload: () => assert.fail('Android verification must not reload') },
  });
  await assert.rejects(check(run), /QCS_android_fixture.*保留待核对/);
  assert.deepEqual(timers, [12000]);
  assert.equal(reads, 1);
  assert.equal(run.pending, pending);
});

test('Android can retry a stale material-loading checkpoint from the original tab', () => {
  const page = runPage('https://qianchuan.jinritemai.com/overall-prom?aavid=' + firstAccount, [], { android: true });
  const run = page.newRun(6, page.TAB, false);
  const step = run.steps[run.idx];
  assert.equal(step.kind, 'chase');
  run.status = 'error';
  run.error = { reason: '追投结果需核对（needs_review）：等待超时：素材表格和分页栏加载' };
  Object.assign(step, { status: 'error', sub: 'started', resumes: 3, startedAt: 1 });
  page.saveRun(run);
  page.nodes.get('qc-orchestrator-root').shadowRoot.getElementById('retry').onclick({ isTrusted: true });
  const restored = page.loadRun();
  assert.equal(restored.status, 'running');
  assert.equal(restored.steps[run.idx].sub, 'started');
  assert.equal(restored.steps[run.idx].resumes, 0);
  assert.ok(restored.steps[run.idx].startedAt > 1);
});

test('the second account repeats live steps and includes just the two specified product plans in order', () => {
  const page = runPage(arkUrl);
  const run = page.newRun(0, '', true);
  const steps = run.steps.filter(step => step.accountId === secondAccount);
  assert.deepEqual(Array.from(steps, ({ kind, planId }) => kind + (planId ? ':' + planId : '')), [
    'enter', 'speed:1832698106712151', 'gov:1832698106712151', 'gov:1832698106712151', 'chase:1832698106712151',
    'gov:1832698672535955', 'chase:1832698672535955',
    'gov:1832698376359401', 'chase:1832698376359401', 'finish',
  ]);
  assert.equal(run.steps.find(step => step.kind === 'finish').accountId, firstAccount);
});

test('the three product-only accounts keep the configured order and the assistants’ plan defaults', () => {
  const run = runPage(arkUrl).newRun(0, '', true);
  assert.deepEqual(Array.from(run.steps.filter(step => step.kind === 'enter'), step => step.accountId), accountsInOrder);
  const governorStart = script.indexOf('const PLAN_ROI_DEFAULTS');
  const governorEnd = script.indexOf('function changeAction(', governorStart);
  const applyGovernor = vm.runInNewContext(script.slice(governorStart, governorEnd) +
    '\nlock => { applyPlanDefaults(lock); return cfg.productRoi; };',
    { cfg: {}, state: {}, GM_setValue() {}, CFG_KEY: '' });
  const chaseDefaults = [script, androidScript].map(bundle => {
    const start = bundle.indexOf('function chasePlanDefaults(');
    const end = bundle.indexOf('async function captureCurrent(', start);
    assert.match(bundle, /chasePlanDefaults\(current\.planId, current\.accountId\)/);
    return vm.runInNewContext(bundle.slice(start, end) + '\nchasePlanDefaults;');
  });
  for (const [accountId, plans] of additions) {
    const steps = run.steps.filter(step => step.accountId === accountId);
    assert.deepEqual(Array.from(steps, ({ kind, planId }) => kind + (planId ? ':' + planId : '')),
      ['enter', ...plans.flatMap(([id]) => ['gov:' + id, 'chase:' + id]), 'finish']);
    for (const [planId, roi, groupSize] of plans) {
      assert.equal(applyGovernor({ accountId, planId, kind: 'product' }), roi);
      for (const defaults of chaseDefaults) {
        const config = defaults(planId, accountId);
        assert.equal(config.roiGroupSize, groupSize);
        if (accountId === '1802095151281444') {
          assert.equal(config.dateGroupSize, 3);
          assert.equal(config.tailMin, 1);
          assert.equal(defaults(planId, firstAccount).roiGroupSize, 1);
          assert.equal(defaults('another-plan', accountId).roiGroupSize, 3);
          assert.equal(defaults('another-plan', accountId).tailMin, 3);
        }
      }
    }
  }
});

test('all five accounts wait for actual closure before opening the next account', async () => {
  const page = runPage(arkUrl, [], { deferClose: true });
  const run = page.newRun(0, '', true);
  page.queueAccountTab(run, firstAccount);
  page.saveRun(run);
  const from = script.indexOf('  let looping = false;');
  const to = script.indexOf('  function claimRunIfMine()', from);
  const loop = vm.runInNewContext(script.slice(from, to) + '\nmainLoop;', {
    QC: 'fixture', location: { origin: 'fixture' }, TAB: 'first-work-tab',
    currentExecution: null,
    loadRun: page.loadRun, saveRun: page.saveRun, checkStop: page.loadRun,
    runLog() {}, render() {}, setInterval() {}, clearInterval() {},
    async waitPageSettled() {}, async standalonePreflight() { return true; },
    accountTabs: { sync() {} },
    queueAccountTab: page.queueAccountTab,
    STEPS: { finish: async () => ({ note: 'finished account' }) },
  });
  for (const [i, accountId] of accountsInOrder.entries()) {
    const before = page.loadRun();
    assert.equal(before.id, run.id);
    assert.equal(before.dryRun, true);
    assert.equal(before.tabTransfer, undefined);
    const currentUrl = page.opened[i];
    assert.equal(new URL(currentUrl).searchParams.get('accountId'), accountId);
    before.tab = 'first-work-tab';
    before.idx = before.steps.findIndex(step => step.kind === 'finish' && step.accountId === accountId);
    page.saveRun(before);
    await loop(false, true);
    const pending = page.loadRun();
    assert.equal(pending.steps[pending.idx - 1].status, 'done');
    assert.equal(pending.steps[pending.idx - 1].note, 'finished account');
    assert.equal(page.events.at(-1), 'close-request:' + currentUrl);
    assert.equal(page.opened.length, i + 1);
    if (i < accountsInOrder.length - 1) {
      assert.equal(pending.steps[pending.idx].kind, 'enter');
      assert.equal(pending.steps[pending.idx].accountId, accountsInOrder[i + 1]);
      assert.equal(pending.tab, '');
      assert.equal(pending.claimUntil, 0);
      page.saveRun(pending);
      assert.equal(page.opened.length, i + 1);
    } else {
      assert.equal(pending.status, 'done');
    }
    page.tabs[i].completeClose();
    assert.equal(page.events[i * 3 + 2], 'closed:' + currentUrl);
  }
  assert.deepEqual(page.closed, page.opened);
});

test('a transfer interrupted by reloading the opener remains at the second account', () => {
  const page = runPage(arkUrl);
  const run = page.newRun(0, '', true);
  page.queueAccountTab(run, firstAccount);
  page.saveRun(run);
  const pending = page.loadRun();
  pending.idx = pending.steps.findIndex(step => step.accountId === secondAccount);
  pending.steps[pending.idx - 1].status = 'done';
  page.queueAccountTab(pending, secondAccount);
  const runKey = [...page.db.keys()].find(key => key.includes('stable-run'));
  page.db.set(runKey, pending);
  const reloaded = runPage(arkUrl, [], { values: page.db, sessionValues: page.session });
  const stopped = reloaded.loadRun();
  assert.equal(stopped.status, 'error');
  assert.match(stopped.error.reason, /无法从启动页确认/);
  assert.equal(stopped.steps[stopped.idx].accountId, secondAccount);
  assert.equal(stopped.steps[stopped.idx - 1].status, 'done');
  assert.deepEqual(reloaded.opened, []);
});

test('a denied Ark redirect preserves the finished first account and allows retry from Ark', () => {
  const page = runPage(arkUrl);
  const run = page.newRun(0, '', true);
  run.idx = run.steps.findIndex(step => step.accountId === secondAccount);
  run.steps[run.idx - 1].status = 'done';
  page.queueAccountTab(run, secondAccount);
  page.saveRun(run);
  const denied = '{"code":1,"msg":"您无权跳转该客户","data":""}';
  const unrelated = new URL(page.opened[0]);
  unrelated.searchParams.delete('qcOrchTab');
  runPage(unrelated.href, [], { values: page.db, pageText: denied });
  assert.equal(page.loadRun().status, 'running');
  const notice = runPage(page.opened[0], [], { values: page.db, pageText: denied });
  const stopped = notice.loadRun();
  assert.equal(stopped.status, 'error');
  assert.match(stopped.error.reason, /您无权跳转该客户/);
  assert.equal(stopped.steps[stopped.idx].accountId, secondAccount);
  assert.equal(stopped.steps[stopped.idx - 1].status, 'done');
  page.nodes.get('qc-orchestrator-root').shadowRoot.getElementById('retry-transfer').onclick({ isTrusted: true });
  assert.equal(page.closed.length, 1);
  assert.equal(page.opened.length, 2);
  assert.equal(new URL(page.opened[1]).searchParams.get('accountId'), secondAccount);
  assert.equal(page.loadRun().idx, stopped.idx);
});

test('on a Qianchuan fixture, all helpers load privately and dry runs reject write commands', async () => {
  const page = runPage('https://qianchuan.jinritemai.com/overall-prom?aavid=1835686976036939');
  const run = page.newRun(1, page.TAB, true);
  page.saveRun(run);
  for (const name of ['speed', 'governor', 'chase']) {
    const status = await page.waitHelper(name);
    assert.equal(status.busy, false, name);
  }
  assert.deepEqual(page.errors, []);
  assert.equal(page.nodes.size, 5);
  assert.ok([...page.session.keys()].some(key => key.startsWith('qc-stable-helper:speed:')));
  assert.ok([...page.session.keys()].some(key => key.startsWith('qc-stable-helper:governor:')));
  for (const [name, action] of [['speed', 'startFirst'], ['governor', 'execute'], ['chase', 'start'], ['chase', 'resume']]) {
    assert.throws(() => page.sendCommand(name, action, {}, {}), /当前运行模式/);
  }
  const id = page.sendCommand('chase', 'close', {});
  await new Promise(resolve => setImmediate(resolve));
  const status = await page.waitHelper('chase');
  assert.equal(status.lastCmd.id, id);
  assert.equal(status.lastCmd.state, 'done');
  assert.equal(status.open, false);
});

test('all three standalone assistants can coexist and manual actions resume after the total stops', async () => {
  const ids = ['qc-chase-helper-root', 'qc-task-governor-root', 'qc-live-speed-scheduler-root'];
  const page = runPage('https://qianchuan.jinritemai.com/overall-prom?aavid=1835686976036939',
    ids.map(id => ({ id })));
  const run = page.newRun(1, page.TAB, true);
  page.saveRun(run);
  assert.equal(await page.standalonePreflight(run.steps[1]), true);
  assert.ok(await page.waitHelper('speed'));
  for (const id of ids) {
    assert.ok(page.nodes.has(id));
    assert.ok(page.nodes.has(id + '-bundled'));
    assert.match(page.nodes.get('qc-bundled-visibility').textContent, new RegExp(id + '-bundled'));
  }
  function click(button) {
    let blocked = false;
    page.listeners.get('click')({
      composedPath: () => [{ id: button }, page.nodes.get('qc-chase-helper-root')],
      preventDefault: () => { blocked = true; },
      stopImmediatePropagation() {},
    });
    return blocked;
  }
  assert.equal(click('launch'), false);
  assert.equal(click('start'), true);
  assert.equal(click('stop'), false);
  page.saveRun({ ...run, status: 'error' });
  assert.equal(click('start'), false);
});

test('an already running manual assistant blocks overlap only while it is busy', async () => {
  const page = runPage('https://qianchuan.jinritemai.com/overall-prom?aavid=1835686976036939',
    [{ id: 'qc-chase-helper-root', busy: true }]);
  const run = page.newRun(1, page.TAB, true);
  page.saveRun(run);
  await assert.rejects(page.standalonePreflight(run.steps[1]), /独立追投助手正在执行/);
  assert.ok(page.nodes.has('qc-chase-helper-root'));
});

test('the visible speed table recognizes zero tasks only after its loading overlay clears', () => {
  const start = script.indexOf('function taskTable(drawer)');
  const end = script.indexOf('function taskRows(data)', start);
  assert.ok(start >= 0 && end > start);
  let loading = true;
  let headerText = '调控预算(元) 创建时间 共0条任务';
  let emptyMarker = { content: '哎呀, 暂无数据' };
  const unrelated = { content: '暂无数据' };
  const container = {
    contains: node => node === header,
    querySelector: selector => selector === '.main-vmok-plugin-table__empty-wrapper' ? emptyMarker : null,
  };
  const header = {
    get content() { return headerText; },
    closest: selector => selector === '.main-vmok-plugin-table__container' ? container : null,
    querySelector: () => null,
  };
  const checked = { content: '一键调速', className: '--checked' };
  const drawer = {
    contains: element => element === container,
    querySelector: selector => selector.includes('aria-selected') ? {} : null,
    querySelectorAll: selector => selector.includes('radio-group-item') ? [checked] :
      selector.includes('table.main-vmok-plugin-table') ? [header] :
      selector.includes('spin__block') && loading ? [{}] :
      selector.includes('empty-wrapper') ? [unrelated] : [],
  };
  const ready = vm.runInNewContext(script.slice(start, end) + '\ntaskListReady;', {
    visible: node => !!node,
    text: node => node?.content || '',
    taskRows: () => [],
    one: items => {
      assert.equal(items.length, 1);
      return items[0];
    },
  });
  assert.equal(ready(drawer), false);
  loading = false;
  assert.equal(ready(drawer), true);
  emptyMarker = null;
  assert.equal(ready(drawer), true);
  headerText = '调控预算(元) 创建时间';
  assert.equal(ready(drawer), false);
});

test('only a provable pre-submit failure is eligible for speed retry', () => {
  const start = script.indexOf('function canRetrySpeedPreflight(');
  const end = script.indexOf('function autoRunSummary(', start);
  assert.ok(start >= 0 && end > start);
  const canRetry = vm.runInNewContext(script.slice(start, end) + '\ncanRetrySpeedPreflight;');
  const failure = {
    firstOnly: true, status: 'stopped', pending: null, confirmed: [],
    reason: '今天的调控任务列表刷新等待超时',
  };
  assert.equal(canRetry(failure), true);
  assert.equal(canRetry({ ...failure, reason: '未定位到一键调速任务表', preflightFailed: true }), true);
  assert.equal(canRetry({ ...failure, reason: '已提交但平台响应超时' }), false);
  assert.equal(canRetry({ ...failure, status: 'needs_review', pending: { name: 'possibly-submitted' } }), false);
  assert.equal(canRetry({ ...failure, confirmed: [{ id: 'verified-task' }] }), false);
});

test('chase distinguishes filtered empty material, populated rows and uncertain loading', async () => {
  const shared = script.slice(script.indexOf('function listIsLoading('), script.indexOf('function ownedAccountTabs('));
  const start = script.indexOf('async function waitForChaseMaterials(');
  const source = script.slice(start, script.indexOf('async function start(manualResume', start));
  let loading = true;
  let filtered = true;
  let rows = [];
  let markers = [{
    content: '哎呀 暂无数据 智选主页素材投放探索中，产生消耗后可见',
    querySelectorAll: () => [{ content: '哎呀 暂无数据' }, { content: '智选主页素材投放探索中，产生消耗后可见' }],
  }];
  let footers = [];
  let now = 0;
  const radio = { content: '视频', className: '--checked' };
  const container = {
    querySelectorAll: selector => selector === 'thead th' ? [{ content: '视频' }, { content: '素材类型' }] :
      selector.includes('empty-wrapper') ? markers :
      selector.includes('pagination') ? footers : rows,
  };
  const drawer = {
    querySelectorAll: selector => selector.includes('radio-group-item') ? [radio] :
      selector.includes('table__container') ? [container] : loading ? [{}] : [],
  };
  const ready = vm.runInNewContext(shared + source + 'waitForChaseMaterials;', {
    state: { config: { planKind: 'product' } }, FILTER_LABEL: '自选投放',
    assertViewport() {}, context: () => ({ drawer }), filterChip: () => filtered,
    visible: node => !node.hidden, exactText: node => node.content,
    Date: { now: () => now },
    waitFor(check) {
      for (let attempt = 0; attempt < 6; attempt++) {
        now += 120;
        const result = check();
        if (result) return result;
      }
      return 'timeout';
    },
  });
  assert.equal(await ready(), 'timeout');
  loading = false;
  assert.equal(await ready(), 'empty');
  filtered = false;
  assert.equal(await ready(), 'timeout');
  filtered = true;
  rows = [{}];
  assert.equal(await ready(), 'rows');
  rows = [];
  markers = [{ content: '暂无数据', hidden: true }];
  assert.equal(await ready(), 'timeout');
  footers = [{ content: '共 0 条素材 1' }];
  assert.equal(await ready(), 'empty');
  radio.className = '';
  assert.equal(await ready(), 'timeout');
});

test('governor recognizes a scoped empty task table even with only the fixed columns rendered', () => {
  const shared = script.slice(script.indexOf('function listIsLoading('), script.indexOf('function ownedAccountTabs('));
  const scope = script.indexOf("mountWithPrivateStorage('governor'");
  const start = script.indexOf('function taskTable()', scope);
  const end = script.indexOf('function readRows(', start);
  let loading = true;
  let marker = { content: '哎呀, 暂无数据', querySelectorAll: () => [] };
  const container = {
    querySelectorAll: selector => selector.includes('empty-wrapper') && marker ? [marker] : [],
  };
  const header = {
    querySelectorAll: () => ['任务名称', '素材', '调控状态'].map(content => ({ content })),
    closest: () => container,
  };
  const radio = { content: '素材追投', classList: { contains: () => true } };
  const drawer = {
    contains: node => node === container,
    querySelectorAll: selector => selector.includes('radio-group-item') ? [radio] :
      selector.includes('table.main-') ? [header] : selector.includes('spin__block') && loading ? [{}] : [],
  };
  const taskTable = vm.runInNewContext(shared + script.slice(start, end) + 'taskTable;', {
    assertLock: () => ({ kind: 'product', drawer }),
    visible: () => true,
    text: node => node.content,
  });
  assert.throws(taskTable, /仍在加载/);
  loading = false;
  assert.equal(taskTable().empty, true);
  radio.content = '一键起量';
  assert.throws(taskTable, /当前不是/);
  radio.content = '素材追投';
  marker = null;
  assert.throws(taskTable, /仍在加载/);
});

for (const [platform, android, prefix] of [['Windows', false, 'qc-stable-helper:chase:'],
  ['Android', true, 'qc-android-helper:chase:']]) {
  test(platform + ' shows the uncertain task and exact material IDs from a saved pause', () => {
    const account = '1839689997046217', plan = '1840851764337800';
    const page = runPage('https://qianchuan.jinritemai.com/overall-prom?aavid=' + account, [], { android });
    const run = page.newRun(0, page.TAB, false);
    run.idx = run.steps.findIndex(step => step.planId === plan && step.kind === 'chase');
    run.steps[run.idx].sub = 'started';
    run.status = 'error';
    page.session.set(prefix + 'qc-chase-continue-v1-' + account + ':' + plan, JSON.stringify({ runId: 'old-run', page: 1 }));
    page.db.set(prefix + 'qc-chase-helper-journal-v1', { runs: [{
      id: 'old-run', accountId: account, planId: plan, orchestrationId: run.id + ':' + run.steps[run.idx].code,
      groups: [{ name: 'QC_TEST', status: 'uncertain', page: 1, ids: ['123', '456'] }],
    }] });
    page.saveRun(run);
    const html = page.nodes.get('qc-orchestrator-root').shadowRoot.innerHTML;
    assert.match(html, /QC_TEST/);
    assert.match(html, /<li>123<\/li><li>456<\/li>/);
    assert.match(html, /id="chase-confirm"/);
    assert.match(html, /id="chase-retry"/);
  });

  test(platform + ' lists the blocked product group and queues only the trusted manual confirmation', () => {
    const account = '1839689997046217', plan = '1840851764337800';
    const page = runPage('https://qianchuan.jinritemai.com/overall-prom?aavid=' + account, [], { android, confirm: () => true });
    const run = page.newRun(0, page.TAB, false);
    run.idx = run.steps.findIndex(step => step.planId === plan && step.kind === 'chase');
    const step = run.steps[run.idx];
    step.sub = 'started';
    run.status = 'error';
    page.session.set(prefix + 'qc-chase-continue-v1-' + account + ':' + plan, JSON.stringify({ runId: 'round', page: 2 }));
    page.db.set(prefix + 'qc-chase-helper-journal-v1', { runs: [{
      id: 'round', accountId: account, planId: plan, orchestrationId: run.id + ':' + step.code,
      planKind: 'product', status: 'needs_review', groups: [], executionError: true,
      productAttempt: { groupNo: 1, page: 2, ids: ['8791234567891234567', '8791234567891234568'],
        materials: [{ id: '8791234567891234567', name: '商品素材' }] },
    }] });
    page.saveRun(run);
    const shadow = page.nodes.get('qc-orchestrator-root').shadowRoot;
    assert.match(shadow.innerHTML, /原素材第 2 页/);
    assert.match(shadow.innerHTML, /8791234567891234567 · 商品素材/);
    assert.match(shadow.innerHTML, /<li>8791234567891234568<\/li>/);
    assert.doesNotMatch(shadow.innerHTML, /id="chase-retry"/);
    const button = shadow.getElementById('chase-confirm');
    button.onclick({ isTrusted: false });
    assert.equal(page.loadRun().status, 'error');
    button.onclick({ isTrusted: true });
    const saved = page.loadRun();
    assert.equal(saved.status, 'running');
    assert.equal(saved.idx, run.idx);
    assert.equal(saved.steps[saved.idx].chaseDecision.action, 'submitted');
    assert.deepEqual(saved.steps[saved.idx].chaseDecision.ids, ['8791234567891234567', '8791234567891234568']);
  });
}

test('product verification lists only unverified groups and records confirmation without a remaining checkpoint', () => {
  const from = script.indexOf('function productChaseReview(');
  const to = script.indexOf('async function retryOriginalChaseMaterials(', from);
  const target = { accountId: 'a', planId: 'p', orchestrationId: 'flow:5', runId: 'round' };
  const groups = [
    { name: 'completed', page: 1, status: 'verified', uiSuccess: true, ids: ['1'] },
    { name: 'zero-videos', page: 2, status: 'mismatch', uiSuccess: true, ids: ['2', '3'] },
    { name: 'missing-task', page: 3, status: 'not_found', uiSuccess: true, ids: ['4'] },
  ];
  const run = { ...target, id: 'round', planKind: 'product', status: 'needs_review', groups };
  let decision, saves = 0, checkpoint = null;
  const reviewApi = vm.runInNewContext(script.slice(from, to) + '({pendingChaseReview, resolveChaseReview});', {
    state: {}, journal: { runs: [run] }, loadRun: () => ({ status: 'running', idx: 0, steps: [{ chaseDecision: decision }] }),
    chaseReviewTarget: () => target, matchingTarget: record => record?.orchestrationId === target.orchestrationId,
    chaseCheckpoint: () => checkpoint, setChaseCheckpoint: () => { checkpoint = null; },
    sameIds: (a, b) => JSON.stringify(a) === JSON.stringify(b), saveJournal: () => { saves++; },
  });
  const review = reviewApi.pendingChaseReview(target);
  assert.deepEqual(Array.from(review.ids), ['2', '3', '4']);
  assert.deepEqual(Array.from(review.entries, group => group.name), ['zero-videos', 'missing-task']);
  decision = { ...target, ...review, id: 'operator-decision', action: 'submitted' };
  assert.throws(() => reviewApi.resolveChaseReview({ ...decision, ids: ['1'] }), /素材已变化/);
  assert.equal(reviewApi.resolveChaseReview(decision).action, 'submitted');
  assert.equal(reviewApi.resolveChaseReview(decision).action, 'submitted');
  assert.equal(saves, 1);
  assert.deepEqual(groups.map(group => group.status), ['verified', 'manual_confirmed', 'manual_confirmed']);
});

test('the trusted chase decision is bound to the original run and survives redispatch without resubmitting', () => {
  const from = script.indexOf('function pendingChaseReview(');
  const to = script.indexOf('async function retryOriginalChaseMaterials(', from);
  const target = { accountId: 'a', planId: 'p', orchestrationId: 'flow:4', runId: 'round' };
  const matchingTarget = (record, expected) => ['accountId', 'planId', 'orchestrationId'].every(key => record?.[key] === expected[key]);
  for (const action of ['submitted', 'retry']) {
    let point = { runId: 'round', page: 3 }, saves = 0;
    const group = { name: 'task', page: 3, status: 'uncertain', ids: ['123', '456'] };
    const record = { ...target, id: 'round', groups: [{ name: 'prior', uiSuccess: true, status: 'ui_success' }, group] };
    const decision = { ...target, id: 'decision', action, name: 'task', page: 3, ids: ['123', '456'] };
    const api = vm.runInNewContext(script.slice(from, to) + 'resolveChaseReview;', {
      state: {}, journal: { runs: [record] }, loadRun: () => ({ status: 'running', idx: 0, steps: [{ chaseDecision: decision }] }),
      chaseReviewTarget: () => target, matchingTarget, chaseCheckpoint: () => point,
      setChaseCheckpoint: (_target, newPoint) => { point = newPoint; },
      sameIds: (a, b) => JSON.stringify(a) === JSON.stringify(b), saveJournal: () => { saves++; },
    });
    assert.throws(() => api({ ...decision, ids: ['999'] }), /素材已变化/);
    assert.equal(api(decision).action, action);
    assert.equal(api(decision).action, action);
    assert.equal(saves, 1);
    assert.equal(record.groups[0].name, 'prior');
    if (action === 'submitted') {
      assert.equal(point, null);
      assert.equal(record.groups[1].status, 'manual_confirmed');
    } else {
      assert.equal(point.runId, 'round');
      assert.deepEqual(Array.from(record.manualRetry.ids), ['123', '456']);
      assert.equal(record.groups.length, 1);
    }
  }
});

test('manual chase retry selects only the original material IDs and never substitutes a missing item', async () => {
  const from = script.indexOf('async function retryOriginalChaseMaterials(');
  const to = script.indexOf('function autoRunSummary(', from);
  const record = { manualRetry: { name: 'task', page: 3, ids: ['123', '456'] } };
  const rows = [{ id: '999', roi: 3 }, { id: '456', roi: 2 }, { id: '123', roi: 2 }];
  const events = [];
  const retry = vm.runInNewContext(script.slice(from, to) + 'retryOriginalChaseMaterials;', {
    state: { config: { planKind: 'product', mode: 'roi', roiStrategy: 'strict', roiThreshold: 1 } },
    waitForProductRowsReady: () => ({ drawer: {}, rows }), pageNumber: () => 3,
    selectRows: (_bundle, items) => events.push(Array.from(items, item => item.id)),
    submitGroup: (_items, target) => { assert.equal(target, record.manualRetry); events.push('submit'); },
    clearSubmittedSelection: () => {},
  });
  await retry(record);
  assert.deepEqual(events, [['123', '456'], 'submit']);
  rows.pop();
  await assert.rejects(retry(record), /原素材已不在第 3 页：123/);
  assert.equal(events.length, 2);
});

test('chase skips a finished empty round and preserves an uncertain submission', async () => {
  const start = script.indexOf('async function monitorChase(');
  const end = script.indexOf('// ----------------------------- 主循环', start);
  const target = { planId: 'plan', accountId: 'account', orchestrationId: 'run:5' };
  const run = { idx: 0, steps: [{ startedAt: Date.now(), cmdId: 'command', cmdSentAt: Date.now() }] };
  const lastRun = { ...target, status: 'stopped_without_submit', groups: 0, stopReason: '当前筛选下没有可追投素材' };
  let closed = 0;
  const monitor = vm.runInNewContext(script.slice(start, end) + 'monitorChase;', {
    CHASE_MAX_MINUTES: 1, CHASE_MAX_RESUMES: 2,
    checkStop: () => run, setPhase() {}, dismissKnownPopups() {},
    helperStatus: () => ({ lastRun, lastCmd: { id: 'command', state: 'done' } }),
    matchingTarget: (record, expected) => record.orchestrationId === expected.orchestrationId,
    closeHelper: () => { closed++; },
  });
  const skipped = await monitor(target);
  assert.equal(skipped.skipped, true);
  assert.match(skipped.note, /没有可追投素材/);
  assert.equal(closed, 1);
  lastRun.pending = true;
  await assert.rejects(monitor(target), /结果需核对/);
  assert.equal(closed, 1);
});

test('Windows refreshes an exact product chase task showing zero videos only once', async () => {
  const detectFrom = script.indexOf('function productChaseZeroVideoTasks(');
  const detectTo = script.indexOf('function autoRunSummary(', detectFrom);
  const detect = vm.runInNewContext(script.slice(detectFrom, detectTo) + 'productChaseZeroVideoTasks;');
  const target = { planId: 'plan', accountId: 'account', orchestrationId: 'run:5' };
  const group = { status: 'mismatch', uiSuccess: true, taskId: 'task-1', count: 3, budget: 200, hours: 2,
    actual: { count: 0, budget: 200, hours: 2, state: '调控中' } };
  const journal = { planKind: 'product', status: 'needs_review', groups: [group] };
  assert.match(detect(journal)[0], /task-1.*0.*3/);
  assert.equal(detect({ ...journal, verifyIncomplete: true }).length, 0);
  assert.equal(detect({ ...journal, planKind: 'live' }).length, 0);
  for (const bad of [{ taskId: '' }, { uiSuccess: false }, { status: 'possible_duplicate' },
    { actual: { ...group.actual, count: 1 } }, { actual: { ...group.actual, budget: 100 } }]) {
    assert.equal(detect({ ...journal, groups: [group, { ...group, ...bad }] }).length, 0);
  }

  const start = script.indexOf('async function monitorChase(');
  const end = script.indexOf('// ----------------------------- 主循环', start);
  const step = { sub: 'started', startedAt: Date.now(), cmdId: 'command', cmdSentAt: Date.now() };
  const run = { idx: 0, steps: [step] };
  const lastRun = { ...target, id: 'original', status: journal.status, pending: true,
    recheckable: true, zeroVideoTasks: detect(journal) };
  const status = { lastRun, lastCmd: { id: 'command', state: 'done' } };
  let saved, reloads = 0;
  const monitor = vm.runInNewContext(script.slice(start, end) + 'monitorChase;', {
    CHASE_MAX_MINUTES: 1, checkStop: () => run, setPhase() {}, dismissKnownPopups() {}, sleep: async () => {},
    runLog() {}, saveRun: value => { saved = structuredClone(value); }, helperStatus: () => status,
    matchingTarget: (record, expected) => record.orchestrationId === expected.orchestrationId,
    sendCommand: () => assert.fail('must only check the original submission'),
    location: { reload() { assert.equal(saved.steps[0].chaseTaskRefreshRunId, lastRun.id); reloads++; } },
  });
  status.checkpoint = { runId: lastRun.id };
  await assert.rejects(monitor(target), /结果需核对/);
  assert.equal(reloads, 0);
  delete status.checkpoint;
  await assert.rejects(monitor(target), /刷新未完成/);
  await assert.rejects(monitor(target), /结果需核对/);
  lastRun.id = 'different-round';
  await assert.rejects(monitor(target), /无法定位原追投轮次/);
  assert.equal(reloads, 1);
});

test('Android finishes live and product chase batches using the submission receipts without opening the task table', async () => {
  const receiptsFrom = androidScript.indexOf('function androidChaseHasSubmissionReceipts(');
  const receiptsTo = androidScript.indexOf("helperRegistry.register('chase'", receiptsFrom);
  const finishFrom = androidScript.indexOf('if (androidChaseHasSubmissionReceipts(run))');
  const lastPhase = androidScript.indexOf("setPhase(run.verifyDeferred ?", finishFrom);
  const finishTo = androidScript.indexOf('} catch (error) {', lastPhase);
  const state = {};
  const events = [];
  const api = vm.runInNewContext(androidScript.slice(receiptsFrom, receiptsTo) +
    'async function finish(run, cfg) {' + androidScript.slice(finishFrom, finishTo) +
    '\n} ({ finish, autoRunSummary });', {
    state, saveJournal: () => events.push('save'),
    setChaseCheckpoint: (_cfg, checkpoint) => { assert.equal(checkpoint, null); events.push('clear'); },
    makeReport: () => 'report', setPhase() {}, addLog() {},
    verifyTasks: () => assert.fail('must not read the task table after a total-run submission'),
    productChaseZeroVideoTasks: () => [],
  });
  const group = { uiSuccess: true, status: 'ui_success' };
  for (const planKind of ['live', 'product']) {
    const run = { planKind, status: 'running', groups: [group], orchestrationId: 'old:3' };
    await api.finish(run, {});
    assert.equal(run.status, 'submitted');
    assert.equal(api.autoRunSummary(run).submissionFinished, true);
  }
  assert.deepEqual(events, ['save', 'clear', 'save', 'clear']);
  const incomplete = { status: 'running', orchestrationId: 'old:3', groups: [group], incomplete: true };
  await api.finish(incomplete, {});
  assert.equal(api.autoRunSummary(incomplete).submissionFinished, false);
  assert.equal(events.at(-1), 'save');
  const unknown = { status: 'running', orchestrationId: 'old:3', groups: [{ uiSuccess: false, status: 'uncertain' }] };
  await api.finish(unknown, {});
  assert.equal(api.autoRunSummary(unknown).submissionFinished, false);
});

test('Android continues a saved chase stopped only by task header verification without reading or replaying the submission', async () => {
  const receiptsFrom = androidScript.indexOf('function androidChaseHasSubmissionReceipts(');
  const receiptsTo = androidScript.indexOf("helperRegistry.register('chase'", receiptsFrom);
  const stepsFrom = androidScript.indexOf('  const STEPS = {');
  const stepsTo = androidScript.indexOf('  async function openChasePage(', stepsFrom);
  const start = androidScript.indexOf('async function finishAndroidChaseSubmission(');
  const end = androidScript.indexOf('// ----------------------------- 主循环', start);
  const target = { accountId: 'a', planId: 'p', orchestrationId: 'old:3' };
  const old = { ...target, status: 'needs_review', stopReason: '尾组2条未提交；任务核查失败：无法定位素材追投任务表头',
    groups: [{ uiSuccess: true, status: 'ui_success' }, { uiSuccess: true, status: 'ui_success' }] };
  let summary, closed = 0;
  const api = vm.runInNewContext(androidScript.slice(receiptsFrom, receiptsTo) +
    androidScript.slice(stepsFrom, stepsTo) + androidScript.slice(start, end) +
    '({ step: STEPS.chase, autoRunSummary });', {
    operationContext: () => target, waitHelper: async () => ({ lastRun: summary }),
    productChaseZeroVideoTasks: () => [],
    matchingTarget: (record, expected) => ['accountId', 'planId', 'orchestrationId'].every(key => record?.[key] === expected[key]),
    closeHelper: () => { closed++; },
    helperCall: () => assert.fail('must not recheck or resubmit'),
  });
  summary = api.autoRunSummary(old);
  assert.match((await api.step({ sub: 'started' })).note, /已提交 2 组/);
  assert.equal(closed, 1);
  assert.equal(api.autoRunSummary({ ...old, executionError: true }).submissionFinished, false);
  assert.equal(api.autoRunSummary({ ...old, groups: [{ uiSuccess: true, status: 'mismatch' }] }).submissionFinished, false);
});

test('a standalone speed scheduler keeps its original tab when the total continues', async () => {
  const page = runPage('https://qianchuan.jinritemai.com/overall-prom?aavid=1835686976036939',
    [{ id: 'qc-live-speed-scheduler-root', busy: true }]);
  const run = page.newRun(1, page.TAB, true);
  page.saveRun(run);
  assert.equal(await page.standalonePreflight(run.steps[1]), false);
  assert.equal(page.opened.length, 1);
  const handoff = page.loadRun();
  assert.equal(handoff.tab, '');
  assert.equal(handoff.idx, 1);
  assert.equal(handoff.handoff.from, page.TAB);
  assert.equal(handoff.closeTabTicket, handoff.handoff.token);
  assert.equal(page.belongsToHandoff(handoff), false);
  const next = runPage(page.opened[0]);
  assert.equal(next.belongsToHandoff(handoff), true);
  const unrelated = runPage('https://qianchuan.jinritemai.com/overall-prom?aavid=1835686976036939');
  assert.equal(unrelated.belongsToHandoff(handoff), false);
  page.saveRun({ ...handoff, status: 'done', idx: handoff.steps.length });
  assert.deepEqual(page.closed, page.opened);
});

test('a first round outside the Windows orchestrator retains the prior task list check', async () => {
  const start = script.indexOf('function isActiveSpeedTask(');
  const end = script.indexOf('async function refreshBeforeNextRound(', start);
  assert.ok(start >= 0 && end > start);
  const scans = [];
  const run = { status: 'scheduled', firstOnly: true, confirmed: [], day: '2026-11-30' };
  const context = {
    state: { run },
    Date: class extends Date { static now() { return new Date('2026-11-30T14:00:00Z').valueOf(); } },
    localDay: (date = new Date('2026-11-30T14:00:00Z')) => date.toISOString().slice(0, 10),
    assertIdentity() {},
    stopRun: (reason, status) => { run.reason = reason; run.status = status; },
    firstSubmitKey: () => assert.fail('must skip before preparing a new task'),
    scanToday: async (day, label) => {
      scans.push([day, label]);
      return { items: label === '今天' ? [{ state: '调控结束', mode: '一键起量', goal: '直播间购买' }] :
        [{ id: 'e1', state: '调控中', mode: '一键起量', goal: '直播间购买' }] };
    },
  };
  const submit = vm.runInNewContext(script.slice(start, end) + '\nsubmitOnce;', context);
  await submit(true);
  assert.deepEqual(scans, [['2026-11-30', '今天'], ['2026-11-29', '昨天']]);
  assert.equal(run.status, 'complete');
  assert.equal(run.confirmed[0].id, 'e1');
  assert.match(run.reason, /跳过调速首轮/);
});

test('Windows formal speed opens setup directly and skips a locally recorded submission', async () => {
  const start = script.indexOf('async function submitOnce(directFirst = false)');
  const end = script.indexOf('async function refreshBeforeNextRound(', start);
  const run = { status: 'scheduled', firstOnly: true, orchestrationId: 'run:1', day: 'today',
    confirmed: [], budgetCents: 20000, capCents: 160000 };
  const events = [];
  let priorSubmission = false;
  const submit = vm.runInNewContext(script.slice(start, end) + 'submitOnce;', {
    state: { run }, localDay: () => 'today', assertIdentity() {}, phase() {},
    findActiveSpeedTask: () => assert.fail('must skip active-list inspection'),
    scanToday: () => assert.fail('must skip budget-list inspection'),
    firstSubmitKey: () => 'first', GM_getValue: () => priorSubmission,
    taskName: () => 'original', openCreateModal: () => { events.push('opened'); throw new Error('modal fixture'); },
    stopRun: (reason, status) => Object.assign(run, { reason, status }),
  });
  await assert.rejects(submit(true), /modal fixture/);
  priorSubmission = true;
  await submit(true);
  assert.deepEqual(events, ['opened']);
  assert.equal(run.skippedPriorSubmission, true);
  assert.equal(run.status, 'complete');
});

for (const [platform, bundle] of [['Windows', script], ['Android', androidScript]]) {
  test(platform + ' speed completes after the submit dialog closes without opening the task list', async () => {
    const submitFrom = bundle.indexOf('async function submitOnce(directFirst = false)');
    const submitTo = bundle.indexOf('async function refreshBeforeNextRound(', submitFrom);
    const resultFrom = bundle.indexOf('async function speedResult(');
    const resultTo = bundle.indexOf('async function monitorChase(', resultFrom);
    const verifyFrom = bundle.indexOf('async function verifyFirstSpeedPending(');
    const verifyTo = bundle.indexOf('async function verifyPending(', verifyFrom);
    const target = { accountId: 'a', planId: 'p', orchestrationId: 'run:1' };
    const run = { ...target, status: 'scheduled', firstOnly: true, day: 'today', budgetCents: 20000, capCents: 160000 };
    const button = { disabled: false, closest: () => modal };
    const modal = { querySelectorAll: () => [button] };
    const events = [];
    let dialogCloses = false;
    let submitMarker = false;
    const api = vm.runInNewContext(bundle.slice(submitFrom, submitTo) + bundle.slice(resultFrom, resultTo) +
      bundle.slice(verifyFrom, verifyTo) + '({ submitOnce, speedResult, verifyFirstSpeedPending });', {
      state: { run }, document: { hidden: false }, localDay: () => 'today', assertIdentity() {}, assertLease() {}, phase() {},
      GM_getValue: () => submitMarker, GM_setValue: () => { submitMarker = true; },
      firstSubmitKey: () => 'first', taskName: () => 'original-name', yuan: cents => cents / 100,
      openCreateModal: () => modal, createModal: () => modal, prepareModal: async () => {},
      one: list => list[0], text: () => '提交', saveRun() {}, log() {},
      click: async (el, _label, beforeClick) => { assert.equal(el, button); beforeClick(el); events.push('submit'); },
      waitSubmittedModal: async () => { if (!dialogCloses) throw new Error('dialog still open'); },
      verifyPending: () => assert.fail('must not scan after submit'),
      scanToday: () => assert.fail('must not scan on interrupted recovery'),
      stopRun: (reason, status) => Object.assign(run, { reason, status, nextAt: 0 }),
      matchingTarget: (record, expected) => ['accountId', 'planId', 'orchestrationId'].every(key => record[key] === expected[key]),
      closeHelper: () => { events.push('close helper'); },
    });

    await assert.rejects(api.submitOnce(true), /dialog still open/);
    assert.equal(run.pending.skipListCheck, true);
    assert.equal(run.submittedWithoutReview, undefined);
    await assert.rejects(api.verifyFirstSpeedPending(run), /可跳过本步继续/);
    await assert.rejects(api.speedResult({ run }, target), /结果需核对/);

    Object.assign(run, { status: 'scheduled', pending: null });
    submitMarker = false;
    dialogCloses = true;
    await api.submitOnce(true);
    assert.equal(run.submittedWithoutReview.name, 'original-name');
    assert.equal(run.pending, null);
    assert.equal(run.status, 'complete');
    assert.match((await api.speedResult({ run }, target)).note, /继续下一步/);
    assert.deepEqual(events, ['submit', 'submit', 'close helper']);
  });
}

test('a matching active speed task in dry run is marked skipped and the next step runs', async () => {
  const from = script.indexOf('  const STEPS = {');
  const to = script.indexOf('  async function openChasePage(', from);
  const loopFrom = script.indexOf('  let looping = false;');
  const loopTo = script.indexOf('  function claimRunIfMine()', loopFrom);
  assert.ok(from >= 0 && to > from && loopFrom >= 0 && loopTo > loopFrom);
  const speed = { kind: 'speed', title: 'speed', status: 'pending', accountId: 'a', planId: 'p' };
  const next = { kind: 'gov', title: 'next', status: 'pending', accountId: 'a', planId: 'p' };
  const run = { id: 'r', tab: 'tab', idx: 0, status: 'running', steps: [speed, next] };
  const commands = [];
  const context = {
    QC: 'fixture', location: { origin: 'fixture' }, TAB: 'tab', currentExecution: null,
    loadRun: () => run, saveRun() {}, checkStop: () => run, operationContext: step => step,
    runLog() {}, render() {}, setInterval() {}, clearInterval() {},
    async waitPageSettled() {}, async standalonePreflight() { return true; },
    async ensureLiveList() {}, async clearPopups() {}, async closeHelper() {},
    waitHelper: async () => ({}), isDry: () => true,
    helperCall: async (_name, command) => {
      commands.push(command);
      if (command === 'inspectActive') return { result: { taskId: '123456789' } };
      assert.equal(command, 'lock');
      return {};
    },
  };
  const runFlow = vm.runInNewContext(script.slice(from, to) + script.slice(loopFrom, loopTo) + '\n' +
    "STEPS.gov = async () => ({ note: 'next step reached' });\nmainLoop;", context);
  await runFlow(false, true);
  assert.deepEqual(commands, ['lock', 'inspectActive']);
  assert.equal(speed.status, 'skipped');
  assert.match(speed.note, /123456789/);
  assert.equal(next.note, 'next step reached');
  assert.equal(run.status, 'done');
});

test('a saved preflight failure can continue from step one without retrying an ambiguous submit', async () => {
  const from = script.indexOf('  const STEPS = {');
  const to = script.indexOf('  async function openChasePage(', from);
  assert.ok(from >= 0 && to > from);
  const step = { sub: 'started' };
  const checkpoints = [], calls = [];
  const record = { orchestrationId: 'old', retryablePreflight: true };
  const state = { run: record };
  const context = {
    operationContext: () => ({ id: 'old' }),
    matchingTarget: (run, target) => run?.orchestrationId === target.id,
    waitHelper: async () => state,
    waitFor: async probe => probe(),
    helperStatus: () => state,
    log() {},
    patchStep: change => checkpoints.push(change.sub),
    ensureLiveList: async () => calls.push('plan-list'),
    clearPopups: async () => {},
    isDry: () => false,
    readPeerActivity: null,
    helperCall: async (_helper, cmd) => {
      calls.push(cmd);
      return { status: state };
    },
    speedResult: async () => ({ note: 'verified' }),
  };
  const speed = vm.runInNewContext(script.slice(from, to) + '\nSTEPS.speed;', context);
  assert.match((await speed(step)).note, /verified/);
  assert.deepEqual(checkpoints, ['']);
  assert.deepEqual(calls, ['plan-list', 'lock', 'startFirst']);
  record.retryablePreflight = false;
  calls.length = 0;
  checkpoints.length = 0;
  await speed(step);
  assert.deepEqual(calls, []);
  assert.deepEqual(checkpoints, []);
  record.status = 'needs_review';
  record.pending = 'original-pending-task';
  await speed(step);
  assert.deepEqual(calls, ['recheckFirst']);
  assert.deepEqual(checkpoints, []);
});

test('creation follows the independent helper path from the list plus for the locked plan', async () => {
  const start = script.indexOf('function openCreateModal()');
  const end = script.indexOf('function taskName(', start);
  assert.ok(start > 0 && end > start);
  const order = [];
  const plus = { action: 'speed-create' };
  const modal = { dialog: 'new speed task' };
  const surface = {
    querySelector: () => plus,
    querySelectorAll: () => [plus],
  };
  const row = {
    querySelectorAll: () => [
      { words: '一键调速', closest: () => surface },
      { words: '素材/人群追投', closest: () => assert.fail('wrong task surface') },
    ],
  };
  const open = vm.runInNewContext('async ' + script.slice(start, end) + '\nopenCreateModal;', {
    closeTasks: async () => { order.push('return-to-list'); },
    phase() {},
    assertIdentity: () => ({ row }),
    text: element => element.words,
    wait: async probe => probe(),
    click: async target => {
      assert.equal(target(), plus);
      order.push('click-locked-plan-plus');
    },
    createModal: () => modal,
  });
  assert.equal(await open(), modal);
  assert.deepEqual(order, ['return-to-list', 'click-locked-plan-plus']);
});

test('first-round verification refreshes the page once and preserves the exact pending task', async () => {
  const begin = script.indexOf('async function verifyFirstSpeedPending(');
  const end = script.indexOf('function scheduleFromActiveTask(', begin);
  assert.ok(begin >= 0 && end > begin);
  const pending = { name: 'QCS_test', budgetCents: 20000 };
  const run = { day: 'today', firstOnly: true, status: 'submitting', hours: 2, pending };
  let reads = 0, reloads = 0, saved = null;
  const verify = vm.runInNewContext(script.slice(begin, end) + '\nverifyPending;', {
    state: { run },
    localDay: () => 'today',
    assertLease() {},
    assertIdentity() {},
    phase() {},
    saveRun: () => { saved = structuredClone(run); },
    VERIFY_RETRY_MS: 5000,
    yuan: cents => (cents / 100).toFixed(2),
    scanToday: async () => { reads++; return { items: [] }; },
    pendingHit: () => null,
    location: { reload: () => { assert.equal(saved.pending.name, pending.name); reloads++; } },
    setTimeout: fn => fn(),
  });
  await assert.rejects(verify(), /刷新尚未完成/);
  assert.equal(reads, 1);
  assert.equal(reloads, 1);
  assert.ok(saved.verificationRefresh.requestedAt);
  assert.equal(run.pending, pending);

  await assert.rejects(verify(), /QCS_test.*200\.00 元.*2 小时.*保留待核对/);
  assert.equal(reads, 2);
  assert.equal(reloads, 1);
  assert.equal(run.pending, pending);
});

test('Windows skips a speed step with a confirmed active task while preserving an unmatched original submission', async () => {
  const predicateFrom = script.indexOf('function isActiveSpeedTask(');
  const predicateTo = script.indexOf('async function findActiveSpeedTask(', predicateFrom);
  const verifyFrom = script.indexOf('async function verifyFirstSpeedPending(');
  const verifyTo = script.indexOf('async function verifyPending(', verifyFrom);
  const resultFrom = script.indexOf('async function speedResult(');
  const resultTo = script.indexOf('async function monitorChase(', resultFrom);
  const target = { accountId: 'account', planId: 'plan', orchestrationId: 'run:1' };
  const pending = { name: 'original', budgetCents: 20000 };
  const run = { ...target, status: 'submitting', firstOnly: true, day: 'today', hours: 2, pending, confirmed: [] };
  let closed = 0;
  const row = { id: 'active', mode: '一键起量', goal: '直播间购买', state: '调控中' };
  const api = vm.runInNewContext(script.slice(predicateFrom, predicateTo) +
    script.slice(verifyFrom, verifyTo) + script.slice(resultFrom, resultTo) + '({ verifyFirstSpeedPending, speedResult });', {
    localDay: () => 'today', VERIFY_RETRY_MS: 1, setTimeout: fn => fn(),
    assertLease() {}, assertIdentity() {}, phase() {},
    scanToday: async () => ({ items: [row] }), pendingHit: () => null, yuan: cents => cents / 100,
    matchingTarget: (record, expected) => ['accountId', 'planId', 'orchestrationId'].every(key => record[key] === expected[key]),
    stopRun: (reason, status) => Object.assign(run, { reason, status }), closeHelper: () => { closed++; },
    location: { reload: () => assert.fail('active evidence should avoid refreshing') },
  });
  await api.verifyFirstSpeedPending(run);
  const result = await api.speedResult({ run }, target);
  assert.equal(result.skipped, true);
  assert.match(result.note, /active.*保留原提交待核对/);
  assert.equal(run.pending, pending);
  assert.equal(run.confirmed.length, 0);
  await assert.rejects(api.speedResult({ run }, { ...target, planId: 'different' }), /结果需核对/);
  row.state = '调控结束';
  await assert.rejects(api.verifyFirstSpeedPending(run), /未核对到原首轮任务/);
  assert.equal(run.activeDuringVerify, undefined);
  assert.equal(closed, 1);
});

test('manual continuation rechecks only the exact stored first-round task and keeps mismatches pending', async () => {
  const begin = script.indexOf('function pendingHit(run, scan)');
  const end = script.indexOf('function scheduleFromActiveTask(', begin);
  const recheckStart = script.indexOf('async function recheckFirstSpeedTask(');
  const recheckEnd = script.indexOf('function autoRunSummary(', recheckStart);
  assert.ok(begin >= 0 && end > begin && recheckStart >= 0 && recheckEnd > recheckStart);
  const task = {
    id: '1880000000000001', name: 'QCS_fixture_first_round',
    day: '2026-12-01', budgetCents: 20000, hours: 2, mode: '一键起量', goal: '直播间购买', state: '调控中',
    createdAt: Date.parse('2026-12-01T09:30:00+08:00'),
  };
  const target = { accountId: '1835686976036939', planId: '1837421927864619', orchestrationId: 'original-1' };
  const pending = { name: task.name, budgetCents: 20000 };
  const run = {
    ...target, status: 'needs_review', firstOnly: true, pending, confirmed: [], day: task.day, hours: 2,
    intervalMinutes: 120, verificationRefresh: { resume: false },
  };
  let showTask = false, budgetCents = 10000, reads = 0, reason = '';
  const NativeDate = Date;
  const predicateFrom = script.indexOf('function isActiveSpeedTask(');
  const predicateTo = script.indexOf('async function findActiveSpeedTask(', predicateFrom);
  const recheck = vm.runInNewContext(script.slice(predicateFrom, predicateTo) +
    script.slice(begin, end) + script.slice(recheckStart, recheckEnd) + '\nrecheckFirstSpeedTask;', {
    Date: class extends NativeDate { static now() { return task.createdAt + 60000; } },
    state: { busy: false, run },
    localDay: () => task.day,
    phase() {},
    render() {},
    assertLease() {},
    yuan: cents => (cents / 100).toFixed(2),
    autoRunSummary: record => record,
    stopRun: (message, status) => { reason = message; run.status = status; run.nextAt = 0; },
    scanToday: async () => {
      reads++;
      return { items: showTask ? [{ ...task, budgetCents }] : [], totalCents: budgetCents };
    },
  });
  await assert.rejects(recheck({ ...target, orchestrationId: 'different-run' }), /没有与本轮匹配/);
  assert.equal(reads, 0);
  await assert.rejects(recheck(target), /QCS_fixture_first_round.*保留待核对/);
  assert.equal(reads, 1);
  assert.equal(run.pending, pending);
  showTask = true;
  await assert.rejects(recheck(target), /参数不一致/);
  assert.equal(run.pending, pending);
  assert.equal(run.status, 'needs_review');
  budgetCents = 20000;
  await recheck(target);
  assert.equal(run.status, 'complete');
  assert.equal(run.pending, null);
  assert.equal(run.confirmed[0].id, task.id);
  assert.match(reason, /已按原任务名称、预算和时长核对/);
  assert.match(reason, /平台显示：调控中/);
  assert.equal(reads, 3);
});

test('a formal speed step skips known local rounds and same-plan conflicts without scanning the task list', async () => {
  const from = script.indexOf('  const STEPS = {');
  const to = script.indexOf('  async function openChasePage(', from);
  assert.ok(from >= 0 && to > from);
  const commands = [], checkpoints = [];
  let localRun;
  let submitError = '调速助手返回：启动失败：该计划今天已有其他标签页的运行或待核对轮次';
  const target = { accountId: 'fixture-account', planId: 'fixture-plan', orchestrationId: 'current' };
  const step = { ...target, sub: '' };
  const speed = vm.runInNewContext(script.slice(from, to) + '\nSTEPS.speed;', {
    operationContext: () => target,
    ensureLiveList: async () => {},
    clearPopups: async () => {},
    waitHelper: async () => ({ run: localRun }),
    closeHelper: async () => {},
    isDry: () => false,
    readPeerActivity: null,
    isOtherSpeedRound: message => message.startsWith('调速助手返回：启动失败：该计划今天已有其他标签页'),
    patchStep: change => { checkpoints.push(change.sub); },
    helperCall: async (_name, cmd) => {
      commands.push(cmd);
      if (cmd === 'inspectActive') assert.fail('formal start should not check the task list');
      if (cmd === 'startFirst') throw new Error(submitError);
      return {};
    },
  });
  localRun = { ...target, status: 'scheduled', orchestrationId: 'original' };
  assert.equal((await speed(step)).skipped, true);
  assert.deepEqual(commands, []);
  assert.deepEqual(checkpoints, []);

  localRun = null;
  assert.equal((await speed(step)).skipped, true);
  assert.deepEqual(commands, ['lock', 'startFirst']);
  assert.deepEqual(checkpoints, ['']);
  submitError = '调速首轮提交结果尚未核对';
  await assert.rejects(speed(step), /首轮提交结果尚未核对/);
});

test('speed lock checking reports a matching active lease before scanning the platform', async () => {
  const from = script.indexOf('async function inspectSpeedTask(');
  const to = script.indexOf('async function submitOnce(', from);
  let other = { owner: 'another-tab', status: 'needs_review', day: '2026-12-01', startedAt: 1 };
  let scans = 0;
  const target = { accountId: 'account', planId: 'plan' };
  const inspect = vm.runInNewContext(script.slice(from, to) + '\ninspectSpeedTask;', {
    state: { lock: target }, tabToken: 'this-tab', localDay: () => '2026-12-01',
    planRunKey: lock => lock.accountId + ':' + lock.planId,
    GM_getValue: key => { assert.equal(key, 'account:plan'); return other; },
    activeRun: run => run?.status === 'needs_review', runDay: run => run.day, timeText: () => '10:12:53',
    async findActiveSpeedTask() { scans++; return { id: 'shown-task' }; },
  });
  assert.match((await inspect(target)).conflict, /10:12:53/);
  assert.equal(scans, 0);
  await assert.rejects(inspect({ ...target, planId: 'other-plan' }), /不一致/);
  other = { ...other, day: '2026-11-30' };
  assert.equal((await inspect(target)).taskId, 'shown-task');
});

test('upgrading in the original tab advances the saved foreign speed conflict to the next step', () => {
  const url = 'https://qianchuan.jinritemai.com/overall-prom?aavid=' + firstAccount;
  const page = runPage(url);
  const run = page.newRun(1, page.TAB, false);
  run.version = '0.2.8';
  run.status = 'error';
  run.steps[run.idx].status = 'error';
  run.steps[run.idx].sub = 'started';
  run.error = { reason: '调速助手返回：启动失败：该计划今天已有其他标签页的运行或待核对轮次（开始于 10:12:53）' };
  page.saveRun(run);
  const otherTab = runPage(url, [], { values: page.db });
  assert.equal(otherTab.loadRun().status, 'error');
  const originalTab = runPage(url, [], { values: page.db, sessionValues: page.session });
  const continued = originalTab.loadRun();
  assert.equal(continued.status, 'running');
  assert.equal(continued.dryRun, false);
  assert.equal(continued.idx, run.idx + 1);
  assert.equal(continued.steps[run.idx].status, 'skipped');
  assert.equal(continued.steps[run.idx].sub, '');
  assert.equal(continued.steps[continued.idx].action, 'live-delete');
  page.saveRun({ ...run, error: { reason: '调速首轮提交结果尚未核对' } });
  const ownPending = runPage(url, [], { values: page.db, sessionValues: page.session }).loadRun();
  assert.equal(ownPending.status, 'error');
  assert.equal(ownPending.steps[run.idx].sub, 'started');
});

test('chase verification selects the platform task label for live and product plans', async () => {
  const from = script.indexOf('async function openTaskCenter()');
  const to = script.indexOf('function taskRows()', from);
  assert.ok(from >= 0 && to > from);
  for (const kind of ['live', 'product']) {
    const label = kind === 'live' ? '素材/人群追投' : '素材追投';
    const radio = { label, className: '' };
    const wrong = { label: kind === 'live' ? '素材追投' : '素材/人群追投', className: '--checked' };
    const tab = { id: 'rc-tabs-1-tab-uni_task_center', label: '调控', getAttribute: () => 'true' };
    const drawer = { querySelectorAll: selector => selector.includes('role=') ? [tab] : [wrong, radio] };
    const clicked = [];
    const open = vm.runInNewContext(script.slice(from, to) + '\nopenTaskCenter;', {
      context: () => ({ drawer }),
      state: { config: { planKind: kind } },
      unique: elements => { assert.equal(elements.length, 1); return elements[0]; },
      exactText: element => element.label,
      visible: () => true,
      waitFor: async probe => probe(),
      taskTable: () => ({}),
      safeClick: async element => { clicked.push(element.label); element.className = '--checked'; },
    });
    await open();
    assert.deepEqual(clicked, [label]);
  }
});

for (const [platform, bundle] of [['Windows', script], ['Android', androidScript]]) {
  test(platform + ' chase reads visible original tasks before clearing status to find ended originals', async () => {
    const from = bundle.indexOf('async function clearChaseStatusFilter()');
    const to = bundle.indexOf('function validateConfig(', from);
    const group = { name: 'original', taskId: 'original-id', count: 3, budget: 200, hours: 2, status: 'mismatch' };
    const state = { config: { planKind: 'product' }, currentRun: { orchestrationId: 'run:5', groups: [group] } };
    const row = { ...group, state: '调控中', taskId: 'different-id' };
    const input = { value: '调控中' };
    const clear = { label: '清除' };
    const filter = { label: '投放状态：', querySelector: () => input, querySelectorAll: () => [clear] };
    const clicks = [];
    const verify = vm.runInNewContext(bundle.slice(from, to) + 'verifyTasks;', {
      state, openTaskCenter: async () => {},
      taskRows: () => row.state === '调控中' || !input.value ? [row] : [{ ...row, name: 'different-task' }],
      waitFor: predicate => { const result = predicate(); assert.ok(result); return result; },
      context: () => ({ drawer: { querySelectorAll: selector => selector.endsWith('oc-filter-select-filter') ? [filter] : [] } }),
      visible: () => true, exactText: el => el.label, unique: list => list[0], listIsLoading: () => false,
      safeClick: async el => {
        assert.equal(el, clear);
        clicks.push(el);
        input.value = '';
      },
      saveJournal() {}, addLog() {},
    });
    const original = new Map([[group.name, group.taskId]]);
    const otherTaskID = row.taskId;
    row.taskId = group.taskId;
    assert.equal(await verify(false, original), true);
    assert.deepEqual(clicks, []);
    row.taskId = otherTaskID;
    assert.equal(await verify(false, original), false);
    assert.deepEqual(clicks, []);
    assert.equal(group.taskId, 'original-id');
    row.taskId = group.taskId;
    row.count = 0;
    assert.equal(await verify(false, original), false);
    row.state = '调控结束';
    assert.equal(await verify(false, original), false);
    assert.deepEqual(clicks, [clear]);
    group.uiSuccess = true;
    row.state = '调控结束 手动结束';
    assert.equal(await verify(false, original), false);
    row.state = '调控结束';
    assert.equal(await verify(false, original), true);
    assert.equal(group.status, 'verified');
  });
}

test('breakpoint recheck uses only the original chase run and leaves later attempts untouched', async () => {
  const from = script.indexOf('async function recheckPending(target = null)');
  const to = script.indexOf('function refreshUnreadyLivePage(', from);
  assert.ok(from >= 0 && to > from);
  const target = { accountId: 'a', planId: 'p', orchestrationId: 'original:3', runId: 'wanted' };
  const run = { ...target, id: 'wanted', status: 'needs_review', groups: [{ status: 'ui_success', uiSuccess: true }] };
  const later = { ...run, id: 'newer', orchestrationId: 'other:3', groups: [{ status: 'ui_success', uiSuccess: true }] };
  let checkpoint = null, audits = 0;
  const state = { config: {}, currentRun: null, busy: false };
  const recheck = vm.runInNewContext(script.slice(from, to) + '\nrecheckPending;', {
    state,
    context: () => ({ ...target, planKind: 'live' }),
    journal: { runs: [run, later] },
    chaseCheckpoint: () => checkpoint,
    dismissKnownPromo: async () => {},
    verifyTasks: async canWait => {
      assert.equal(canWait, false);
      assert.equal(state.currentRun, run);
      run.groups[0].status = 'verified';
      audits++;
      return true;
    },
    render() {}, setPhase() {}, saveJournal() {},
    makeReport: () => '',
    autoRunSummary: item => ({ id: item.id, status: item.status }),
  });
  await assert.rejects(recheck({ ...target, planId: 'other-plan' }), /不匹配/);
  checkpoint = { runId: 'wanted' };
  await assert.rejects(recheck(target), /续跑记录/);
  assert.equal(audits, 0);
  checkpoint = null;
  const result = await recheck(target);
  assert.equal(result.status, 'verified');
  assert.equal(audits, 1);
  assert.equal(later.status, 'needs_review');
});

test('the refresh checkpoint continues the original chase review without issuing start or resume', async () => {
  const from = script.indexOf('  const STEPS = {');
  const to = script.indexOf('  async function openChasePage(', from);
  const loopFrom = script.indexOf('  let looping = false;');
  const loopTo = script.indexOf('  function claimRunIfMine()', loopFrom);
  assert.ok(from >= 0 && to > from && loopFrom >= 0 && loopTo > loopFrom);
  const target = { accountId: 'a', planId: 'p', orchestrationId: 'r:3' };
  const chase = { ...target, kind: 'chase', sub: 'started', title: 'chase', status: 'pending', chaseTaskRefreshRunId: 'original' };
  const next = { kind: 'gov', title: 'next', status: 'pending', accountId: 'a' };
  const run = { id: 'r', tab: 'tab', idx: 0, status: 'running', steps: [chase, next] };
  const commands = [];
  const runLoop = vm.runInNewContext(script.slice(from, to) + script.slice(loopFrom, loopTo) + '\n' +
    "STEPS.gov = async () => ({ note: 'next step reached' });\nmainLoop;", {
    QC: 'fixture', location: { origin: 'fixture' }, TAB: 'tab', currentExecution: null,
    loadRun: () => run, saveRun() {}, checkStop: () => run, operationContext: () => target,
    runLog() {}, log() {}, render() {}, setInterval() {}, clearInterval() {},
    async waitPageSettled() {}, async standalonePreflight() { return true; },
    waitHelper: async () => ({ lastRun: { ...target, id: 'original', recheckable: true } }),
    matchingTarget: (record, expected) => record?.orchestrationId === expected.orchestrationId,
    helperCall: async (_name, command, args) => {
      commands.push(command);
      assert.equal(command, 'recheckRound');
      assert.equal(args.runId, 'original');
      assert.equal(args.verifyOriginalTaskIds, true);
      return { result: { ...target, status: 'verified', verified: 4, groups: 4 } };
    },
    closeHelper: async () => {},
  });
  await runLoop(false, true);
  assert.deepEqual(commands, ['recheckRound']);
  assert.match(chase.note, /4\/4/);
  assert.equal(next.note, 'next step reached');
  assert.equal(run.status, 'done');
});
