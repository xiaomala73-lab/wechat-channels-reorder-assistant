'use strict';

const fs = require('node:fs');
const path = require('node:path');

const windowsVersion = '0.2.27';
const androidVersion = '0.2.24';
const additionalAccounts = [
  {
    accountId: '1784966466243595',
    livePlanId: '1832698106712151',
    productPlanIds: ['1832698672535955', '1832698376359401'],
  },
  {
    accountId: '1839689997046217',
    productPlanIds: ['1840851764337800'],
  },
  {
    accountId: '1848833559624839',
    productPlanIds: ['1871602977211450', '1867205504686219', '1861549677969523'],
  },
  {
    accountId: '1802095151281444',
    productPlanIds: ['1832800495529143'],
  },
];
const scripts = [
  ['speed', 'qianchuan-live-speed-windows', '1.3.4', 'autoRunSummary', 'qc-live-speed-scheduler-root'],
  ['governor', 'qianchuan-task-governor-windows', '0.2.1', 'autoPreview', 'qc-task-governor-root'],
  ['chase', 'qianchuan-chase-windows', '0.5.3', 'autoRunSummary', 'qc-chase-helper-root'],
];

const androidPanelCss = `
  .panel{left:var(--qc-android-left,12px);right:auto;top:auto;bottom:var(--qc-android-bottom,12px);
    width:var(--qc-android-width,calc(100vw - 24px));height:auto;
    max-height:var(--qc-android-height,calc(100dvh - 24px));transform:scale(var(--qc-android-scale,1));transform-origin:bottom left}
  .body{min-height:0;overscroll-behavior:contain}
  .steps li>span:last-child,.status,.log,.err{min-width:0;overflow-wrap:anywhere}
  .steps .code{flex-basis:48px;overflow-wrap:anywhere}
  .btn,.head button,select,.launcher{min-height:44px}
  .head button{min-width:44px;flex-shrink:0}
  select{font-size:16px}.eyebrow[for]{display:block}.launcher{font-size:14px;touch-action:manipulation}
  .launcher.android{left:var(--qc-android-left,12px);bottom:var(--qc-android-bottom,12px);
    transform:scale(var(--qc-android-scale,1));transform-origin:bottom left}
`;

const androidHelperCss = '.panel{right:var(--qc-android-right,12px);top:var(--qc-android-top,12px);' +
  'width:var(--qc-android-width,calc(100vw - 24px));height:var(--qc-android-height,calc(100dvh - 24px));' +
  'max-height:var(--qc-android-height,calc(100dvh - 24px));transform:scale(var(--qc-android-scale,1));' +
  'transform-origin:top right}.body{min-height:0;overscroll-behavior:contain}';

function androidViewportGeometry(view, layoutWidth, layoutHeight) {
  const scale = Number(view?.scale) > 0 ? Number(view.scale) : 1;
  const width = (view?.width || layoutWidth) * scale;
  const height = (view?.height || layoutHeight) * scale;
  const margin = Math.min(12, width / 12, height / 12);
  const left = view?.offsetLeft || 0;
  const top = view?.offsetTop || 0;
  return {
    left: left + margin / scale,
    right: Math.max(0, layoutWidth - left - width / scale) + margin / scale,
    top: top + margin / scale,
    bottom: Math.max(0, layoutHeight - top - height / scale) + margin / scale,
    width: Math.min(456, width - 2 * margin),
    height: height - 2 * margin,
    scale: 1 / scale,
  };
}

function placeAndroidPanels() {
  const geometry = androidViewportGeometry(window.visualViewport, window.innerWidth, window.innerHeight);
  const panels = [host, ...Object.values(HELPERS).map(({ root }) => document.getElementById(root + '-bundled'))];
  for (const panel of panels) {
    if (!panel) continue;
    for (const [name, value] of Object.entries(geometry)) {
      panel.style.setProperty('--qc-android-' + name, name === 'scale' ? String(value) : value + 'px');
    }
  }
}

function androidChaseViewportChanged() {
  const locked = state.viewportLock;
  if (!locked) return false;
  const zoom = Number(window.visualViewport?.scale) || 1;
  // 浏览器工具栏会改变可见高度。缩放、旋转或显著改变工作区域仍需要暂停。
  const heightDelta = Math.abs((locked.visualHeight ?? locked.height) -
    (window.visualViewport?.height || window.innerHeight)) * zoom;
  return locked.width !== window.innerWidth || locked.ratio !== window.devicePixelRatio ||
    locked.screenWidth !== window.screen.width || locked.screenHeight !== window.screen.height ||
    locked.availableWidth !== window.screen.availWidth || Math.abs((locked.zoom ?? zoom) - zoom) > 0.02 ||
    heightDelta > 105;
}

function watchAndroidForeground() {
  let scheduled = false;
  const place = () => {
    if (scheduled) return;
    scheduled = true;
    window.requestAnimationFrame(() => {
      scheduled = false;
      placeAndroidPanels();
    });
  };
  const resume = () => {
    if (document.hidden) return;
    accountTabs.sync();
    if (!looping) claimRunIfMine();
  };
  window.addEventListener('resize', place);
  window.addEventListener('pageshow', place);
  window.visualViewport?.addEventListener('resize', place);
  window.visualViewport?.addEventListener('scroll', place);
  document.addEventListener('visibilitychange', resume);
  window.addEventListener('focus', resume);
  placeAndroidPanels();
}

function androidMayStart() {
  if (TAB && typeof GM_openInTab === 'function' && typeof navigator.locks?.request === 'function') return true;
  alert('当前安卓浏览器缺少油猴标签页接口或跨页运行锁。请在支持 Tampermonkey 的安卓浏览器中打开。');
  return false;
}

function navigateAndroidAccount(run, accountId) {
  const navigation = { owner: TAB, ticket: crypto.randomUUID() };
  const url = new URL('/agent/redirect/eshop', 'https://agent.oceanengine.com');
  url.searchParams.set('accountId', accountId);
  url.searchParams.set('qcOrchTab', navigation.ticket);
  run.androidAccountNavigation = navigation;
  run.accountId = accountId;
  run.tab = '';
  run.claimUntil = Date.now() + 3 * 60000;
  run.phase = '在当前工作标签页切换到千川户 ' + accountId;
  runLog(run, run.phase);
  saveRun(run);
  try {
    location.assign(url.href);
  } catch (error) {
    delete run.androidAccountNavigation;
    queueAccountTab(run, accountId);
    const step = run.steps[run.idx];
    run.status = 'error';
    run.phase = '账户切换暂停：无法在当前工作标签页打开下一户';
    run.error = { code: step.code, title: step.title, reason: error.message, at: Date.now(), url: location.href };
    runLog(run, run.phase);
    saveRun(run);
  }
}

function source(directory, stem, currentVersion) {
  const candidates = [stem + '.user.js', stem.replace(/-windows$/, '') + '-v' + currentVersion + '.user.js',
    stem + '-v' + currentVersion + '.user.js'];
  const file = candidates.map(name => path.join(directory, name)).find(name => fs.existsSync(name));
  if (!file) throw new Error('Missing userscript: ' + stem);
  return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
}

function replaceOnce(contents, before, after) {
  const index = contents.indexOf(before);
  if (index < 0 || contents.indexOf(before, index + before.length) >= 0) {
    throw new Error('Expected one source marker: ' + before);
  }
  return contents.slice(0, index) + after + contents.slice(index + before.length);
}

function replaceRange(contents, startMarker, endMarker, replacement) {
  const start = contents.indexOf(startMarker);
  const end = contents.indexOf(endMarker, start + startMarker.length);
  if (start < 0 || end < 0) throw new Error('Missing source section: ' + startMarker);
  return contents.slice(0, start) + replacement + contents.slice(end);
}

function createHelperRegistry() {
  const entries = new Map();

  function register(name, status, commands) {
    if (entries.has(name)) throw new Error('助手重复初始化：' + name);
    entries.set(name, { status, commands, lastCmd: null });
  }

  function read(name) {
    const entry = entries.get(name);
    return entry ? { ...entry.status(), lastCmd: entry.lastCmd } : null;
  }

  function dispatch(name, id, cmd, args) {
    const entry = entries.get(name);
    if (entry.lastCmd?.state === 'running') throw new Error('助手正在执行');
    if (!Object.hasOwn(entry.commands, cmd)) throw new Error('未知助手指令：' + cmd);
    entry.lastCmd = { id, cmd, state: 'running' };
    void (async () => {
      try {
        const result = await entry.commands[cmd](args);
        entry.lastCmd = { id, cmd, state: 'done', result: result ?? null };
      } catch (error) {
        entry.lastCmd = { id, cmd, state: 'error', error: error?.message || String(error) };
      }
    })();
  }

  return { register, read, dispatch, size: () => entries.size };
}

function mountWithPrivateStorage(name, init) {
  const prefix = 'qc-stable-helper:' + name + ':';
  const get = (key, fallback) => GM_getValue(prefix + key, fallback);
  const set = (key, value) => GM_setValue(prefix + key, value);
  const session = {
    getItem: key => sessionStorage.getItem(prefix + key),
    setItem: (key, value) => sessionStorage.setItem(prefix + key, value),
    removeItem: key => sessionStorage.removeItem(prefix + key),
  };
  init(get, set, session);
}

function listIsLoading(scope, isVisible) {
  return Array.from(scope.querySelectorAll(
    '.main-vmok-plugin-spin__block, .main-vmok-plugin-spin__block-mask'
  )).some(isVisible);
}

function tableIsExplicitlyEmpty(container, rows, isVisible, readText) {
  if (rows.length) return false;
  const markers = Array.from(container.querySelectorAll('.main-vmok-plugin-table__empty-wrapper')).filter(isVisible);
  if (markers.length === 1) {
    const marker = markers[0];
    const messages = Array.from(marker.querySelectorAll('.main-vmok-plugin-oc-msg')).filter(isVisible);
    const emptyText = /^(?:哎呀[,，]?\s*)?暂无(?:数据|素材|任务)[。！!]?$/u;
    if ([marker, ...messages].some(element => emptyText.test(readText(element)))) return true;
  }
  const footers = Array.from(container.querySelectorAll('.main-vmok-plugin-oc-pagination-wrapper')).filter(isVisible);
  return footers.length === 1 && /(?:^|\s)共\s*0\s*条(?:任务|记录|素材)?(?:\s|$)/u.test(readText(footers[0]));
}

function ownedAccountTabs() {
  let owned = null;
  let processing = false;

  function open(run, url, options) {
    const tab = GM_openInTab(url, options);
    if (typeof tab?.close !== 'function') throw new Error('油猴未返回可管理的工作标签页');
    owned = { id: run.id, ticket: run.closeTabTicket, tab, closed: false, closingUntil: 0 };
  }

  function owns(run, ticket) {
    return owned?.id === run.id && owned.ticket === ticket;
  }

  function canClose(run, ticket) {
    return owns(run, ticket) &&
      (!owned.closingUntil || owned.closed || owned.tab.closed || Date.now() < owned.closingUntil);
  }

  function requestClose(run, ticket) {
    if (!owns(run, ticket)) {
      throw new Error('无法从启动页确认上一账户的工作标签页已关闭');
    }
    const work = owned;
    if (!work.closed && !work.tab.closed && !work.closingUntil) {
      work.closingUntil = Date.now() + 10000;
      work.tab.onclose = () => { work.closed = true; sync(); };
      work.tab.close();
    }
    if (work.closed || work.tab.closed) return true;
    if (Date.now() >= work.closingUntil) throw new Error('等待千川工作标签页关闭超时');
    return false;
  }

  function pause(run, reason) {
    const step = run.steps[run.idx];
    run.status = 'error';
    run.phase = '账户切换暂停：' + reason;
    run.error = { code: step.code, title: step.title, reason, at: Date.now(), url: location.href };
    runLog(run, run.phase);
    saveRun(run);
  }

  function checkArkRedirect(run) {
    const url = new URL(location.href);
    if (url.origin !== 'https://agent.oceanengine.com' || url.pathname !== '/agent/redirect/eshop' ||
        !run.closeTabTicket || url.searchParams.get('qcOrchTab') !== run.closeTabTicket ||
        url.searchParams.get('accountId') !== run.accountId) return false;
    let message = '';
    try {
      const payload = JSON.parse(document.querySelector('pre')?.innerText || document.body.innerText);
      if (payload?.code && typeof payload.msg === 'string') message = payload.msg;
    } catch (_) { return false; }
    if (!/无权跳转该客户|权限不足|登录失效|请先登录/.test(message)) return false;
    run.tabTransfer = { accountId: run.accountId, ticket: crypto.randomUUID(), handoff: false, previousTicket: run.closeTabTicket };
    run.claimUntil = 0;
    pause(run, '方舟无法打开千川户 ' + run.accountId + '（' + message + '）。请在方舟确认访问权限后继续打开账户');
    return true;
  }

  function sync() {
    if (processing) return;
    const run = loadRun();
    if (!run) return;
    if (run.status === 'done' && owned?.id === run.id && owned.ticket === run.closeTabTicket) {
      processing = true;
      try { if (requestClose(run, owned.ticket)) owned = null; }
      catch (error) { owned = null; console.warn('无法自动关闭千川工作标签页', error); }
      finally { processing = false; }
      return;
    }
    if (run.status !== 'running' || run.tab || checkArkRedirect(run) || run.tabLauncher !== TAB) return;
    const transfer = run.tabTransfer;
    processing = true;
    try {
      if (!transfer) {
        if (run.claimUntil && Date.now() >= run.claimUntil) {
          pause(run, '未进入千川户 ' + run.accountId + '，请在打开的标签页检查登录或账户权限，然后从断点继续');
        }
        return;
      }
      if (transfer.previousTicket) {
        if (!requestClose(run, transfer.previousTicket)) return;
        transfer.previousTicket = '';
        runLog(run, '已关闭原千川工作标签页');
      }
      const url = transfer.handoff ? new URL(qcPlanUrl(transfer.accountId, 2)) :
        new URL('/agent/redirect/eshop', 'https://agent.oceanengine.com');
      url.searchParams.set('qcOrchTab', transfer.ticket);
      if (!transfer.handoff) url.searchParams.set('accountId', transfer.accountId);
      run.closeTabTicket = transfer.ticket;
      run.claimUntil = Date.now() + 3 * 60000;
      run.phase = '已打开千川户 ' + transfer.accountId + '，等待接管';
      delete run.tabTransfer;
      runLog(run, run.phase);
      saveRun(run);
      open(run, url.href, { active: true, insert: true, setParent: !transfer.handoff });
    } catch (error) {
      run.tabTransfer = transfer;
      pause(run, error.message);
    } finally { processing = false; }
  }

  return { sync, canClose };
}

function queueAccountTab(run, accountId, handoff = false) {
  const ticket = crypto.randomUUID();
  run.tabLauncher ||= TAB;
  if (handoff) run.handoff = { token: ticket, from: TAB };
  run.tabTransfer = { accountId, ticket, handoff, previousTicket: handoff ? '' : run.closeTabTicket || '' };
  run.tab = '';
  run.claimUntil = 0;
  run.accountId = accountId;
  run.phase = handoff ? '保留独立调速助手所在页，在新标签页继续' : '准备打开千川户 ' + accountId;
  runLog(run, run.phase);
}

function standaloneBusy(name) {
  const root = document.getElementById(HELPERS[name].root);
  const stop = root?.shadowRoot?.getElementById('stop');
  return !!stop && !stop.disabled;
}

function standaloneSpeedSubmitting() {
  const root = document.getElementById(HELPERS.speed.root);
  const takeover = root?.shadowRoot?.getElementById('takeover');
  return standaloneBusy('speed') && !!takeover?.disabled;
}

function installStandaloneGuard() {
  if (location.origin !== QC) return null;
  const roots = Object.values(HELPERS).map(helper => helper.root);
  const controls = new Set(['start', 'batch-start', 'execute', 'preview', 'resume', 'recheck', 'takeover', 'reconcile']);
  document.addEventListener('click', event => {
    const path = event.composedPath();
    if (!path.some(node => roots.includes(node.id) || roots.some(id => node.id === id + '-bundled')) ||
        !path.some(node => controls.has(node.id))) return;
    const run = loadRun();
    if (run?.status !== 'running' || (run.steps[run.idx]?.accountId || run.accountId) !== urlAccount()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    alert('总控正在处理当前账户。总控完成或暂停后，可以单独执行助手。');
  }, true);
  if (typeof BroadcastChannel !== 'function') return null;
  const channel = new BroadcastChannel('qc-orchestrator-standalone-status');
  const reports = new Map();
  channel.addEventListener('message', ({ data }) => {
    if (!data || data.accountId !== urlAccount() || typeof data.id !== 'string') return;
    if (data.request === true) {
      const busy = ['governor', 'chase'].filter(standaloneBusy);
      if (standaloneSpeedSubmitting()) busy.push('speed');
      if (busy.length) channel.postMessage({ id: data.id, accountId: data.accountId, busy });
    } else if (Array.isArray(data.busy) && reports.has(data.id)) {
      for (const name of data.busy) {
        if (Object.hasOwn(HELPERS, name)) reports.get(data.id).add(name);
      }
    }
  });
  return async accountId => {
    const id = crypto.randomUUID(), busy = new Set();
    reports.set(id, busy);
    try {
      channel.postMessage({ id, accountId, request: true });
      await sleep(400);
      return [...busy];
    } finally { reports.delete(id); }
  };
}

async function standalonePreflight(step) {
  const run = checkStop();
  const accountId = step.accountId || run.accountId;
  if (urlAccount() !== accountId) return true;
  const active = ['governor', 'chase'].filter(standaloneBusy);
  const peerActive = readPeerActivity ? await readPeerActivity(accountId) : [];
  active.push(...peerActive.filter(name => name !== 'speed'));
  checkStop();
  if (active.length) {
    throw new Error('当前账户的独立' + [...new Set(active)].map(name => HELPERS[name].label).join('、') +
      '正在执行。等本轮结束后，点击「从断点继续」。');
  }
  if (!standaloneBusy('speed')) return true;
  if (step.sub || run.handoff) {
    throw new Error('当前标签页的独立调速助手正在执行。处理完当前轮次后，点击「从断点继续」。');
  }
  queueAccountTab(run, accountId, true);
  saveRun(run);
  accountTabs.sync();
  return false;
}

function belongsToHandoff(run) {
  return !run.tabTransfer && (!run.handoff || (run.handoff.from !== TAB &&
    new URL(location.href).searchParams.get('qcOrchTab') === run.handoff.token));
}

function isOtherSpeedRound(message) {
  return typeof message === 'string' &&
    message.includes('启动失败：该计划今天已有其他标签页的运行或待核对轮次');
}

function recoverOtherSpeedRound(run) {
  const step = run?.steps[run.idx];
  if (run?.status !== 'error' || !/^0\.2\.[678]$/.test(run.version) || run.tab !== TAB ||
      step?.kind !== 'speed' || urlAccount() !== step.accountId || !isOtherSpeedRound(run.error?.reason)) return;
  step.status = 'skipped';
  step.sub = '';
  step.endedAt = Date.now();
  step.note = '该计划已有其他标签页的调速轮次，跳过首轮，保留原轮次';
  runLog(run, step.note);
  run.idx++;
  run.status = 'running';
  run.error = null;
  run.phase = step.note;
  saveRun(run);
}

async function findActiveSpeedTask() {
  for (const [day, label] of [[localDay(), '今天'], [localDay(new Date(Date.now() - 86400000)), '昨天']]) {
    const scan = await scanToday(day, label);
    const active = scan.items.find(item => /^调控中(?:\s|$)/.test(item.state) &&
      item.mode === '一键起量' && item.goal === '直播间购买');
    if (active) return active;
  }
  return null;
}

async function inspectSpeedTask({ accountId, planId }) {
  if (state.lock?.accountId !== accountId || state.lock?.planId !== planId) {
    throw new Error('调速核对的账户或计划与当前锁定不一致');
  }
  const other = GM_getValue(planRunKey(state.lock), null);
  if (activeRun(other) && other.owner !== tabToken && runDay(other) === localDay()) {
    return { conflict: '其他标签页已有该计划的调速轮次（开始于 ' + timeText(other.startedAt) + '）' };
  }
  return { taskId: (await findActiveSpeedTask())?.id || '' };
}

function canRetrySpeedPreflight(run) {
  return !!run && run.firstOnly && run.status === 'stopped' && !run.pending &&
    !run.confirmed?.length && (run.preflightFailed === true ||
      /^(?:今天|昨天)的调控任务(?:列表刷新|数据加载)等待超时$/.test(run.reason || ''));
}

function speedTaskListLoading(drawer) {
  return Array.from(drawer.querySelectorAll('.main-vmok-plugin-spin__block, .main-vmok-plugin-spin__block-mask'))
    .some(visible);
}

function speedTaskListIsEmpty(drawer, table) {
  if (speedTaskListLoading(drawer) || (table.data && taskRows(table.data).length)) return false;
  const marker = table.container.querySelector('.main-vmok-plugin-table__empty-wrapper');
  return (visible(marker) && isEmptyTaskText(text(marker))) ||
    (visible(table.header) && /共\s*0\s*条(?:任务|记录)?/.test(text(table.header)));
}

async function verifyFirstSpeedPending(run) {
  assertLease();
  if (localDay() !== run.day) throw new Error('核对期间已跨日，保留原首轮待核对记录');
  phase('按原任务名称只读核对调速首轮，不重复提交');
  const canRefresh = run.status === 'submitting' && !run.verificationRefresh;
  if (canRefresh) await new Promise(resolve => setTimeout(resolve, VERIFY_RETRY_MS));
  let scan, loadingIssue = '';
  try {
    scan = await scanToday();
  } catch (error) {
    if (!/等待超时|列表尚未稳定/.test(error.message)) throw error;
    loadingIssue = error.message;
  }
  assertLease();
  const hit = scan ? pendingHit(run, scan) : null;
  if (!hit && canRefresh) {
    assertIdentity();
    run.verificationRefresh = { requestedAt: Date.now() };
    saveRun();
    phase('刷新一次千川页面，再只读核对原首轮任务');
    location.reload();
    await new Promise(resolve => setTimeout(resolve, 12000));
    throw new Error('刷新尚未完成，保留原首轮任务待核对');
  }
  if (!hit) {
    throw new Error('未核对到原首轮任务「' + run.pending.name + '」（预算 ' + yuan(run.pending.budgetCents) +
      ' 元，时长 ' + run.hours + ' 小时）' + (loadingIssue ? '，' + loadingIssue : '') + '，保留待核对记录');
  }
  run.confirmed.push({ name: hit.name, id: hit.id, budgetCents: hit.budgetCents, createdAt: hit.createdAt });
  run.pending = null;
  run.lastTodayCents = scan.totalCents;
  stopRun('首轮任务 ' + hit.id + ' 已按原任务名称、预算和时长核对', 'complete');
}

async function recheckFirstSpeedTask({ accountId, planId, orchestrationId }) {
  const run = state.run;
  if (state.busy || !run?.firstOnly || run.status !== 'needs_review' || !run.pending ||
      run.accountId !== accountId || run.planId !== planId || !orchestrationId || run.orchestrationId !== orchestrationId) {
    throw new Error('当前没有与本轮匹配的调速待核对任务');
  }
  state.busy = true;
  state.stopRequested = false;
  try {
    await verifyPending();
    return autoRunSummary(run);
  } catch (error) {
    stopRun(error.message, 'needs_review');
    throw error;
  } finally {
    state.busy = false;
    render();
  }
}

function adaptSpeedHelper(text) {
  text = replaceOnce(text, "    const data = tables.find(t => t.querySelector('tbody tr.main-vmok-plugin-tr'));",
    "    const container = header.closest('.main-vmok-plugin-table__container');\n" +
    "    if (!container || !drawer.contains(container)) throw new Error('未定位到一键调速任务表');\n" +
    "    const data = tables.find(t => container.contains(t) && t.querySelector('tbody tr.main-vmok-plugin-tr'));" );
  text = replaceOnce(text, '    return { data, footer };', '    return { data, footer, header, container };');
  const helperSource = fn => fn.toString().split('\n').map(line => '  ' + line).join('\n');
  text = replaceRange(text, '  function emptyTaskList(drawer, table) {', '  function taskListReady(drawer) {',
    helperSource(speedTaskListLoading) + '\n' + helperSource(speedTaskListIsEmpty).replace('speedTaskListIsEmpty(', 'emptyTaskList(') + '\n');
  text = replaceOnce(text, '  function taskListReady(drawer) {\n    const table = taskTable(drawer);',
    '  function taskListReady(drawer) {\n    if (speedTaskListLoading(drawer)) return false;\n    const table = taskTable(drawer);');
  text = replaceOnce(text, 'async function applyTodayFilter(drawer) {\n    const today = localDay(), selected = taskDateRange(drawer);',
    "async function applyTodayFilter(drawer, today = localDay(), shortcutLabel = '今天') {\n    const selected = taskDateRange(drawer);");
  text = replaceOnce(text, ".filter(x => text(x) === '今天'), '日期选择器“今天”快捷项');",
    ".filter(x => text(x) === shortcutLabel), '日期选择器“' + shortcutLabel + '”快捷项');");
  for (const label of ['今天快捷项', '选择今天的任务开始时间', '任务开始时间设为今天',
    '应用今天的任务日期筛选', '今天的调控任务数据加载', '今天的调控任务列表刷新']) {
    const [before, after] = label.split('今天');
    const parts = [before && "'" + before + "'", 'shortcutLabel', after && "'" + after + "'"].filter(Boolean);
    text = replaceOnce(text, "'" + label + "'", parts.join(' + '));
  }
  text = replaceOnce(text, 'async function scanToday() {\n    const drawer = await openTasks();\n    await applyTodayFilter(drawer);',
    "async function scanToday(day = localDay(), shortcutLabel = '今天') {\n    const drawer = await openTasks();\n    await applyTodayFilter(drawer, day, shortcutLabel);");
  text = replaceOnce(text, 'const today = localDay(), items = [], ids = new Set();',
    'const today = day, items = [], ids = new Set();');
  for (const budget of ['0', 'totalCents']) {
    text = replaceOnce(text, 'if (state.run) { state.run.lastTodayCents = ' + budget + ';',
      "if (state.run && shortcutLabel === '今天') { state.run.lastTodayCents = " + budget + ';');
  }
  const scanStart = text.indexOf('  async function scanToday(');
  const scanEnd = text.indexOf('  function setInput(', scanStart);
  const scanBody = text.slice(scanStart, scanEnd);
  if (scanStart < 0 || scanEnd <= scanStart || scanBody.split('await closeTasks();').length !== 3) {
    throw new Error('Unexpected speed scan cleanup');
  }
  text = text.slice(0, scanStart) + scanBody.replace(/^([ \t]*)await closeTasks\(\);/gm,
    "$1if (shortcutLabel !== '今天') await applyTodayFilter(drawer);\n$1await closeTasks();") + text.slice(scanEnd);
  text = replaceOnce(text, "'按今天筛选后仍出现其他创建日期的任务，无法确认当日预算'",
    "'按' + shortcutLabel + '筛选后仍出现其他创建日期的任务，无法核对任务列表'");
  text = replaceOnce(text, '  async function submitOnce(directFirst = false) {',
    helperSource(findActiveSpeedTask) + '\n\n' + helperSource(inspectSpeedTask) + '\n\n  async function submitOnce(directFirst = false) {');
  text = replaceOnce(text, '    const firstKey = firstSubmitKey(run);',
    "    if (run.firstOnly) {\n" +
    "      let existing;\n" +
    "      try { existing = await findActiveSpeedTask(); }\n" +
    "      catch (error) { run.preflightFailed = true; throw error; }\n" +
    "      if (existing) {\n" +
    "        run.confirmed.push({ id: existing.id, source: 'existing' });\n" +
    "        stopRun('已有在投一键调速任务 ' + existing.id + '，跳过调速首轮', 'complete');\n" +
    "        return;\n" +
    "      }\n" +
    "    }\n" +
    '    const firstKey = firstSubmitKey(run);');
  text = replaceOnce(text, '  function autoRunSummary(r) {',
    helperSource(canRetrySpeedPreflight) + '\n\n' + helperSource(recheckFirstSpeedTask) + '\n\n  function autoRunSummary(r) {');
  text = replaceOnce(text, '  async function verifyPending() {',
    helperSource(verifyFirstSpeedPending) + '\n\n  async function verifyPending() {');
  text = replaceOnce(text, "    phase('提交后只在“调控”页核对结果，不在此页创建任务');",
    "    if (run.firstOnly) return await verifyFirstSpeedPending(run);\n" +
    "    phase('提交后只在“调控”页核对结果，不在此页创建任务');");
  text = replaceOnce(text, "    if (run.firstOnly) {\n      stopRun('首轮任务 ' + hit.id + ' 已核对，后续由人工操作', 'complete');\n    } else if (state.stopAfterSubmit) {",
    '    if (state.stopAfterSubmit) {');
  text = replaceOnce(text, 'confirmed: (r.confirmed || []).length, orchestrationId:',
    "confirmed: (r.confirmed || []).length, existingTaskId: r.confirmed?.find(item => item.source === 'existing')?.id || '',\n" +
    '      retryablePreflight: canRetrySpeedPreflight(r), orchestrationId:');
  text = replaceOnce(text, '    inspect: () => readCfg(),',
    "    recheckFirst: recheckFirstSpeedTask,\n" +
    "    inspectActive: inspectSpeedTask,\n" +
    '    inspect: () => readCfg(),');
  return text;
}

function adaptGovernorHelper(text) {
  text = replaceOnce(text, "      const labels = Array.from(header.querySelectorAll('thead tr:first-child th')).map(text);",
    "      if (listIsLoading(d.drawer, visible)) throw new Error('任务数据仍在加载');\n" +
    "      const container = header.closest('.main-vmok-plugin-table__container');\n" +
    "      if (!container || !d.drawer.contains(container)) throw new Error('未定位到当前任务表容器');\n" +
    "      const rows = Array.from(container.querySelectorAll('tbody tr.main-vmok-plugin-tr')).filter(visible);\n" +
    "      const empty = normalView && tableIsExplicitlyEmpty(container, rows, visible, text);\n" +
    "      if (!rows.length && !empty) throw new Error('任务数据仍在加载');\n" +
    "      if (empty) return { d, rows, column: {}, roiLabels: [], page: '1', size: '', empty };\n" +
    "      const labels = Array.from(header.querySelectorAll('thead tr:first-child th')).map(text);");
  text = replaceRange(text, '      const body = tables.find(', '      const footer = d.drawer.querySelector', '');
  text = replaceOnce(text, 'return { d, rows, column, roiLabels, page, size };',
    'return { d, rows, column, roiLabels, page, size, empty };');
  text = replaceOnce(text, 'function taskTotal(table) {',
    'function taskTotal(table) {\n      if (table.empty) return 0;');
  return adaptBudgetGovernor(adaptProductGovernor(text));
}

function budgetAnchorInView(element) {
  if (!visible(element)) return null;
  const rect = element.getBoundingClientRect();
  const x = (rect.left + rect.right) / 2, y = (rect.top + rect.bottom) / 2;
  const viewport = window.visualViewport;
  const left = viewport?.offsetLeft || 0, top = viewport?.offsetTop || 0;
  if (x < left || y < top || x >= left + (viewport?.width || window.innerWidth) ||
      y >= top + (viewport?.height || window.innerHeight)) return null;
  const clips = /^(?:auto|scroll|hidden|clip|overlay)$/;
  for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(parent);
    if (!clips.test(overflowX) && !clips.test(overflowY)) continue;
    const bounds = parent.getBoundingClientRect();
    if ((clips.test(overflowX) && (x < bounds.left || x >= bounds.right)) ||
        (clips.test(overflowY) && (y < bounds.top || y >= bounds.bottom))) return null;
  }
  return { clientX: x, clientY: y };
}

function budgetCellForTask(p, old) {
  const table = taskTable();
  const fresh = checkpointRows(p, table).get(old.id);
  if (!fresh || !sameValues(old, fresh) || !eligible(fresh, p.params)) {
    throw new Error('任务 ' + old.id + ' 已变化，未打开预算编辑框');
  }
  const cell = fresh.row.querySelectorAll(':scope > td')[table.column['调控预算(元)']];
  if (!cell) throw new Error('未找到任务 ' + old.id + ' 的预算单元格');
  return cell;
}

async function openBudgetEditor(p, old) {
  const iconSelector = 'iconpark-icon[name="oc-icon-light-edit"]';
  const scrollOptions = { behavior: 'instant', block: 'center', inline: 'center' };
  let positioned = null, hovered = null;
  phase('滚动定位任务 ' + old.id + ' 的预算');
  const icon = await wait(() => {
    let cell;
    try { cell = budgetCellForTask(p, old); }
    catch (error) {
      if (error.message === '任务数据仍在加载') return null;
      throw error;
    }
    if (positioned !== cell) {
      positioned = cell;
      cell.scrollIntoView(scrollOptions);
    }
    const point = budgetAnchorInView(cell);
    if (!point) return null;
    if (hovered !== cell) {
      hovered = cell;
      const targets = [cell, cell.querySelector('.main-vmok-plugin-oc-promotion-data-card'),
        cell.querySelector('.main-vmok-plugin-oc-promotion-data-group-title')].filter(Boolean);
      for (const target of targets) {
        target.dispatchEvent(new MouseEvent('mouseover', { ...point, bubbles: true }));
        target.dispatchEvent(new MouseEvent('mouseenter', { ...point, bubbles: false }));
        target.dispatchEvent(new MouseEvent('mousemove', { ...point, bubbles: true }));
      }
    }
    const buttons = Array.from(cell.querySelectorAll(iconSelector)).filter(budgetAnchorInView);
    if (buttons.length > 1) throw new Error('任务 ' + old.id + ' 的预算编辑按钮出现多个');
    return buttons[0] || null;
  }, '任务 ' + old.id + ' 的预算位置及编辑按钮', 8000);
  if (state.stop) throw new Error('用户已停止；未打开任务 ' + old.id + ' 的预算编辑框');
  const cell = budgetCellForTask(p, old);
  if (cell !== positioned || !cell.contains(icon) || !budgetAnchorInView(icon)) {
    throw new Error('任务 ' + old.id + ' 的预算编辑按钮已变化，未打开编辑框');
  }
  icon.click();
  return await wait(() => { try { return budgetPopover(); } catch (_) { return null; } },
    '预算编辑弹层', 8000);
}

function adaptBudgetGovernor(text) {
  const helpers = [budgetAnchorInView, budgetCellForTask, openBudgetEditor]
    .map(fn => fn.toString().split('\n').map(line => line ? '    ' + line : '').join('\n')).join('\n\n');
  text = replaceOnce(text, '    async function addBudget(p) {', helpers + '\n\n    async function addBudget(p) {');
  return replaceRange(text, "        const fresh = taskById(old.id);\n        if (!fresh || !sameValues(old, fresh) || !eligible(fresh, p.params)) throw new Error('任务 '",
    '        let submitted = false;\n        try {\n          const current = parseMoney(pop.input.value);',
    '        const pop = await openBudgetEditor(p, old);\n');
}

function adaptProductGovernor(text) {
  text = replaceOnce(text, '    function currentPreview() {',
    "    function usesProductDeleteSnapshot(p) {\n" +
    "      return !!p.orchestrationId && p.kind === 'product' && isProductDelete(p.params.action);\n" +
    '    }\n\n    function currentPreview(orchestrationId) {');
  text = replaceOnce(text, '          roiLabels: table.roiLabels,\n          accountId:',
    '          roiLabels: table.roiLabels, scope: taskScope(table),\n          accountId:');
  text = replaceOnce(text, '      const map = rowsById(t);\n      for (const old of p.targets) {',
    '      if (usesProductDeleteSnapshot({ ...p, orchestrationId })) {\n' +
    "        if (taskScope(t) !== p.scope) throw new Error('调控筛选已变化，请重新检查');\n" +
    '        return { p, t };\n' +
    '      }\n' +
    '      const map = rowsById(t);\n      for (const old of p.targets) {');
  text = replaceOnce(text, '        const preflight = resume ? null : currentPreview();',
    '        const preflight = resume ? null : currentPreview(orchestrationId);');
  text = replaceOnce(text, '{...preflight.p, scope: taskScope(preflight.t)};',
    '{...preflight.p, orchestrationId, scope: taskScope(preflight.t)};');
  text = replaceOnce(text, '      beforeSubmit();\n      yes.click();',
    '      if (beforeSubmit() === false) return null;\n      yes.click();');
  text = replaceOnce(text, '        if (!expected || !fresh || !sameValues(expected, fresh) || !eligible(fresh, p.params)) {',
    '        if (usesProductDeleteSnapshot(p)) {\n' +
    "          if (!expected || !record.remaining.some(task => task.id === id)) throw new Error('任务不在原删除清单中');\n" +
    '          if (!fresh) return false;\n' +
    '        } else if (!expected || !fresh || !sameValues(expected, fresh) || !eligible(fresh, p.params)) {');
  text = replaceOnce(text, "      const targets = [];\n      for (const old of remaining) {",
    '      if (usesProductDeleteSnapshot(p)) return {...p, targets: remaining};\n' +
    '      const targets = [];\n      for (const old of remaining) {');
  text = replaceOnce(text, "        if (p.targets.length) {\n          if (isLiveDelete(action)) await deleteLive(p);\n          else if (isProductDelete(action)) await deleteProduct(p);",
    "        let ids = p.targets.map(target => target.id);\n" +
    "        let skippedIds = [];\n" +
    "        if (p.targets.length) {\n" +
    "          if (isLiveDelete(action)) await deleteLive(p);\n" +
    "          else if (isProductDelete(action)) ({ ids, skippedIds } = await deleteProduct(p));");
  text = replaceOnce(text, "        const completedRun = p.orchestrationId || orchestrationId;",
    "        const result = { count: ids.length, ids, skippedIds };\n" +
    "        const completedRun = p.orchestrationId || orchestrationId;");
  text = replaceOnce(text, "{ orchestrationId: completedRun, action, count: p.targets.length });",
    "{ orchestrationId: completedRun, action, ...result });");
  text = replaceOnce(text, "        report('本页 ' + p.targets.length + ' 条任务已完成；可继续检查当前页或下一页');\n        state.lastExec = { ok: true, action, count: p.targets.length, ids: p.targets.map(x => x.id), at: Date.now() };",
    "        report('本页 ' + result.count + ' 条任务已完成' + (skippedIds.length ? '，跳过 ' + skippedIds.length + ' 条' : '') +\n" +
    "          '；可继续检查当前页或下一页');\n" +
    "        state.lastExec = { ok: true, action, ...result, at: Date.now() };");
  const start = '    async function deleteProduct(p) {';
  const end = '    function setInput(input, value) {';
  const from = text.indexOf(start), to = text.indexOf(end, from);
  let deletion = text.slice(from, to);
  deletion = replaceOnce(deletion, '      let count = 0;', '      const ids = [], skippedIds = [];\n' +
    '      const frozen = usesProductDeleteSnapshot(p);\n' +
    '      const skipMissingTask = id => {\n' +
    '        const record = checkpoint();\n' +
    "        if (!record || record.pending) throw new Error('上次提交未核实，保留原清单');\n" +
    '        finishAction([id]);\n' +
    '        skippedIds.push(id);\n' +
    "        log('原任务 ' + id + ' 已离开当前任务页，已跳过');\n" +
    '      };');
  deletion = replaceOnce(deletion, '        const fresh = taskById(old.id);\n        if (!fresh || !sameValues(old, fresh) || !eligible(fresh, p.params)) {',
    '        const fresh = frozen ? checkpointRows(p).get(old.id) : taskById(old.id);\n' +
    '        if (frozen && !fresh) { skipMissingTask(old.id); continue; }\n' +
    '        if (!frozen && (!fresh || !sameValues(old, fresh) || !eligible(fresh, p.params))) {');
  deletion = replaceOnce(deletion, '          await confirmDelete(expected, () => stageAction(p, [old.id]));',
    '          if (!await confirmDelete(expected, () => stageAction(p, [old.id]))) {\n' +
    '            skipMissingTask(old.id);\n' +
    '            continue;\n' +
    '          }');
  deletion = replaceOnce(deletion, '        count++;\n        log(', '        ids.push(old.id);\n        log(');
  deletion = deletion.replaceAll(' + count + ', ' + ids.length + ');
  deletion = replaceOnce(deletion, '      }\n    }\n', '      }\n      return { ids, skippedIds };\n    }\n');
  return replaceRange(text, start, end, deletion);
}

async function waitForChaseMaterials() {
  let emptySince = null;
  return waitFor(() => {
    assertViewport();
    if (state.stopRequested) throw new Error(state.stopMessage);
    const { drawer } = context('creative');
    const live = state.config.planKind === 'live';
    const sourceReady = live || filterChip(drawer, '素材类型：' + FILTER_LABEL);
    const video = Array.from(drawer.querySelectorAll('.main-vmok-plugin-oc-radio-group-item'))
      .some(item => visible(item) && item.className.includes('--checked') && exactText(item) === '视频');
    if (sourceReady && video && !listIsLoading(drawer, visible)) {
      const tables = Array.from(drawer.querySelectorAll('.main-vmok-plugin-table__container')).filter(table => {
        if (!visible(table)) return false;
        const labels = Array.from(table.querySelectorAll('thead th')).map(exactText);
        return labels.includes('视频') && labels.includes(live ? '视频类型' : '素材类型');
      });
      if (tables.length === 1) {
        const [container] = tables;
        const rows = Array.from(container.querySelectorAll('tbody tr.main-vmok-plugin-tr')).filter(visible);
        if (rows.length) return 'rows';
        if (tableIsExplicitlyEmpty(container, rows, visible, exactText)) {
          emptySince ??= Date.now();
          return Date.now() - emptySince >= 500 ? 'empty' : false;
        }
      }
    }
    emptySince = null;
    return false;
  }, '确认当前计划的素材列表有数据或明确为空', 15000);
}

function chaseReviewTarget(active) {
  const step = active?.steps[active.idx];
  if (active?.tab !== TAB || active.dryRun !== false || step?.kind !== 'chase' ||
      step.sub !== 'started' || urlAccount() !== step.accountId) return null;
  return { accountId: step.accountId, planId: step.planId, orchestrationId: active.id + ':' + step.code };
}

function productChaseReview(run, point) {
  if (run.planKind !== 'product' || run.status !== 'needs_review') return null;
  const groups = [];
  if (point?.runId === run.id && run.productAttempt && run.productAttempt.page === point.page &&
      run.groups.every(group => group.uiSuccess && !['possible_duplicate', 'mismatch'].includes(group.status))) {
    const attempt = run.productAttempt;
    const submitted = run.groups[attempt.groupNo - 1];
    groups.push(submitted ? { ...submitted, groupNo: attempt.groupNo } : attempt);
  } else if (!point && !run.executionError && !run.verifyDeferred) {
    run.groups.forEach((group, index) => {
      if (group.status !== 'verified') groups.push({ ...group, groupNo: index + 1 });
    });
  }
  if (!groups.length || groups.some(group => !Number.isInteger(group.page) || !group.ids?.length ||
      !group.ids.every(id => /^\d+$/.test(id)) || new Set(group.ids).size !== group.ids.length)) return null;
  const entries = groups.map(({ groupNo, name = '', page, ids, materials = [] }) => ({ groupNo, name, page, ids, materials }));
  return { runId: run.id, product: true, entries, ids: [...new Set(entries.flatMap(group => group.ids))] };
}

function pendingChaseReview(target) {
  if (!target || state.busy || state.refreshing) return null;
  const point = chaseCheckpoint(target);
  const run = journal.runs.findLast(r => matchingTarget(r, target) && (!point || r.id === point.runId));
  if (!run || run.manuallyClosed || run.manualRetry) return null;
  const group = run.groups[run.groups.length - 1];
  if (point && group && !group.uiSuccess && (group.status === 'uncertain' || (group.status === 'submitting' && group.submitAttempts > 0)) &&
      group.name && Number.isInteger(group.page) && group.page === point.page && group.ids?.length &&
      group.ids.every(id => /^\d+$/.test(id)) && new Set(group.ids).size === group.ids.length &&
      run.groups.slice(0, -1).every(item => item.uiSuccess && !['possible_duplicate', 'mismatch'].includes(item.status))) {
    return { runId: run.id, groupNo: run.groups.length, name: group.name, page: group.page,
      ids: [...group.ids], materials: group.materials || [] };
  }
  return productChaseReview(run, point);
}

function resolveChaseReview(target) {
  if (!['submitted', 'retry'].includes(target.action)) throw new Error('未识别的人工确认操作');
  const active = loadRun();
  const step = active?.steps[active.idx];
  const decision = step?.chaseDecision;
  if (active?.status !== 'running' || !matchingTarget(chaseReviewTarget(active), target) ||
      decision?.id !== target.id || decision.action !== target.action) throw new Error('人工确认已失效，请重新核对');
  const run = journal.runs.find(r => r.id === target.runId && matchingTarget(r, target));
  if (run?.manualReviews?.some(item => item.id === target.id && item.action === target.action)) {
    if (target.action === 'submitted' && chaseCheckpoint(target)?.runId === run.id) setChaseCheckpoint(target, null);
    return { action: target.action };
  }
  const review = pendingChaseReview(target);
  if (!review || review.runId !== target.runId || review.name !== target.name ||
      review.page !== target.page || !sameIds(review.ids, target.ids) ||
      JSON.stringify(review.entries) !== JSON.stringify(target.entries) || (review.product && target.action !== 'submitted')) {
    throw new Error('待核对素材已变化，请重新核对');
  }
  const group = run.groups[run.groups.length - 1];
  const audit = review.product ? { entries: review.entries } : { group: {...group} };
  (run.manualReviews ||= []).push({ id: target.id, action: target.action, ...audit, at: new Date().toISOString() });
  if (target.action === 'submitted') {
    for (const entry of review.entries || [review]) {
      const record = run.groups[entry.groupNo - 1];
      if (record) {
        record.uiSuccess = true;
        record.status = 'manual_confirmed';
      }
    }
    delete run.productAttempt;
    run.status = 'manual_completed';
    run.stopReason = '人工确认素材已追投，继续下一步，素材 ID：' + review.ids.join('、');
  } else {
    run.manualRetry = { name: group.name, page: group.page, ids: [...group.ids] };
    run.groups.pop();
    run.status = 'needs_review';
    run.stopReason = '人工确认第 ' + review.groupNo + ' 组未追投，准备从原素材续跑';
  }
  saveJournal();
  if (target.action === 'submitted') setChaseCheckpoint(target, null);
  return { action: target.action };
}

async function retryOriginalChaseMaterials(run) {
  const retry = run.manualRetry;
  if (!retry) return;
  const cfg = state.config;
  const bundle = cfg.planKind === 'live' ? await waitForLiveStatusPage() : await waitForProductRowsReady();
  if (pageNumber(bundle.drawer) !== retry.page) throw new Error('请回原素材第 ' + retry.page + ' 页后继续');
  const items = retry.ids.map(id => bundle.rows.find(item => item.id === id));
  if (items.some(item => !item)) {
    throw new Error('原素材已不在第 ' + retry.page + ' 页：' + retry.ids.filter((_, i) => !items[i]).join('、'));
  }
  if (cfg.mode === 'roi' && cfg.roiStrategy === 'strict' &&
      items.some(item => item.roi === null || item.roi < cfg.roiThreshold)) {
    throw new Error('原素材的 ROI 已变化，无法按原规则重投：' +
      items.filter(item => item.roi === null || item.roi < cfg.roiThreshold).map(item => item.id).join('、'));
  }
  if (cfg.mode === 'date' && items.some(item => item.date < cfg.startDate || item.date > cfg.endDate)) {
    throw new Error('原素材已不符合本轮日期范围');
  }
  await selectRows(bundle, items, 0);
  await submitGroup(items, retry);
  await clearSubmittedSelection(items, retry.page, []);
}

function rememberProductChaseAttempt(items, drawer) {
  const run = state.currentRun;
  if (!run.orchestrationId) return;
  run.productAttempt = { groupNo: run.groups.length + 1, page: pageNumber(drawer),
    ids: items.map(item => item.id), materials: items.map(({ id, name }) => ({ id, name: name || '' })) };
  saveJournal();
}

function adaptChaseManualReview(text) {
  const helpers = [productChaseReview, pendingChaseReview, resolveChaseReview, retryOriginalChaseMaterials, rememberProductChaseAttempt]
    .map(fn => fn.toString().split('\n').map(line => line ? '  ' + line : '').join('\n')).join('\n\n');
  text = replaceOnce(text, '  function autoRunSummary(r) {', helpers + '\n\n  function autoRunSummary(r) {');
  text = replaceOnce(text, '      currentRun: autoRunSummary(state.currentRun), lastRun:',
    '      review: pendingChaseReview(chaseReviewTarget(loadRun())),\n' +
    '      currentRun: autoRunSummary(state.currentRun), lastRun:');
  text = replaceOnce(text, '    recheckRound: target => recheckPending(target),',
    '    resolveReview: resolveChaseReview,\n    recheckRound: target => recheckPending(target),');
  text = replaceOnce(text, '  async function submitGroup(items) {', '  async function submitGroup(items, manualRetry = null) {');
  text = replaceOnce(text, '    var acceptedIds = modalAudit.acceptedIds;\n    var skippedIds = modalAudit.skippedIds;',
    '    var acceptedIds = modalAudit.acceptedIds;\n    var skippedIds = modalAudit.skippedIds;\n' +
    "    if (manualRetry && !sameIds(acceptedIds, manualRetry.ids)) throw new Error('千川未接收完整原素材清单，未重投');");
  text = replaceOnce(text, '    var name = taskName(state.currentRun.groups.length + 1);',
    '    var name = manualRetry?.name || taskName(state.currentRun.groups.length + 1);');
  text = replaceOnce(text, '        id: id,\n        row: tr,',
    "        id: id,\n        name: exactText(cells[1]).replace(/\\s*素材ID[：:]\\s*\\d+[\\s\\S]*$/, '').trim(),\n        row: tr,");
  text = replaceOnce(text, '      ids: acceptedIds,\n      count: acceptedIds.length,',
    '      ids: acceptedIds,\n' +
    "      materials: acceptedIds.map(id => ({ id, name: items.find(item => item.id === id)?.name || '' })),\n" +
    '      count: acceptedIds.length,');
  const attemptMarker = /(^[ \t]*)record\.submitAttempts = 1;\n/gm;
  if ([...text.matchAll(attemptMarker)].length !== 2) throw new Error('Unexpected initial chase submission sites');
  text = text.replace(attemptMarker, '$1record.submitAttempts = 1;\n$1if (manualRetry) delete state.currentRun.manualRetry;\n');
  text = replaceOnce(text, '      if (!clicked) {\n        if (state.currentRun.groups',
    '      if (!clicked) {\n        if (manualRetry) state.currentRun.manualRetry = manualRetry;\n        if (state.currentRun.groups');
  const selectProduct = '        await selectRows(bundle, chosen, selected.length);';
  if (text.split(selectProduct).length !== 4) throw new Error('Unexpected product chase selection sites');
  text = text.replaceAll(selectProduct, '        rememberProductChaseAttempt(selected.concat(chosen), bundle.drawer);\n' + selectProduct);
  text = replaceOnce(text, '    await clearSubmittedSelection(items, page, group.platformSkippedIds);\n  }',
    '    await clearSubmittedSelection(items, page, group.platformSkippedIds);\n' +
    '    if (state.currentRun.productAttempt) {\n      delete state.currentRun.productAttempt;\n      saveJournal();\n    }\n  }');
  text = replaceOnce(text, '      rowsNow();\n      setPhase(\'逐页追投\');',
    "      rowsNow();\n      delete run.productAttempt;\n      setPhase('逐页追投');");
  return replaceOnce(text, "      setPhase('逐页追投');\n      try {",
    "      setPhase('逐页追投');\n      try {\n        await retryOriginalChaseMaterials(run);");
}

function adaptChaseHelper(text) {
  text = replaceRange(text, '  async function dismissKnownPromo() {', '  async function safeClick(',
    "  async function dismissKnownPromo() {\n" +
    '    const popup = popupCandidates().find(isUnrelatedPopup);\n' +
    "    if (popup) throw new Error('遇到无关千川弹窗：' + text(popup).slice(0, 160));\n" +
    "  }\n\n");
  const ready = waitForChaseMaterials.toString().split('\n').map(line => '  ' + line).join('\n');
  text = replaceOnce(text, "  async function start(manualResume = false, orchestrationId = '') {",
    ready + "\n\n  async function start(manualResume = false, orchestrationId = '') {");
  text = replaceOnce(text, "      await ensureSourceFilter();\n      await ensurePageSize(cfg.mode",
    "      await ensureSourceFilter();\n" +
    "      if (orchestrationId && !point && !run.groups.length && await waitForChaseMaterials() === 'empty') {\n" +
    "        run.status = 'stopped_without_submit';\n" +
    "        run.stopReason = '当前筛选下没有可追投素材';\n" +
    "        saveJournal();\n" +
    "        setChaseCheckpoint(cfg, null);\n" +
    "        state.report = makeReport(run);\n" +
    "        setPhase(run.stopReason);\n" +
    "        return;\n" +
    "      }\n" +
    "      await ensurePageSize(cfg.mode");
  text = replaceRange(text, "    var radio = unique(Array.from(drawer.querySelectorAll('.main-vmok-plugin-oc-radio-group-item'))",
    "    await waitFor(function () { return taskTable(context('uni_task_center').drawer); }",
    "    const taskLabel = state.config.planKind === 'live' ? '素材/人群追投' : '素材追投';\n" +
    "    const findTaskRadio = () => {\n" +
    "      const page = context('uni_task_center').drawer;\n" +
    "      const radios = Array.from(page.querySelectorAll('.main-vmok-plugin-oc-radio-group-item'))\n" +
    "        .filter(el => visible(el) && exactText(el) === taskLabel);\n" +
    "      if (radios.length > 1) throw new Error(taskLabel + '任务标签出现多个');\n" +
    "      return radios[0] || null;\n" +
    "    };\n" +
    "    const radio = await waitFor(findTaskRadio, taskLabel + '任务标签', 15000);\n" +
    "    if (!radio.className.includes('--checked')) await safeClick(radio, taskLabel + '任务标签', true);\n" +
    "    await waitFor(() => findTaskRadio()?.className.includes('--checked'), '确认进入' + taskLabel + '任务列表', 10000);\n");
  text = replaceOnce(text, 'g.status = row.count === g.count && row.budget === g.budget &&',
    'g.status = !!row.taskId && row.count === g.count && row.budget === g.budget &&');
  text = replaceOnce(text, '  async function recheckPending() {', '  async function recheckPending(target = null) {');
  const start = text.indexOf('  async function recheckPending(target = null)');
  const end = text.indexOf('  function refreshUnreadyLivePage(', start);
  if (start < 0 || end <= start) throw new Error('Missing chase recheck');
  let recheck = text.slice(start, end);
  recheck = replaceOnce(recheck, "      var current = context(null, true);",
    "      var current = context(null, true);\n" +
    "      if (target && (target.accountId !== current.accountId || target.planId !== current.planId ||\n" +
    "          !target.orchestrationId || !target.runId)) throw new Error('断点追投的账户、计划或轮次不匹配');");
  recheck = replaceOnce(recheck, "          run.groups.some(function (g) { return g.status !== 'verified'; });",
    "          (target ? run.id === target.runId && run.orchestrationId === target.orchestrationId &&\n" +
    "            run.status === 'needs_review' && !run.manuallyClosed && !run.executionError && !run.incomplete && run.groups.length > 0\n" +
    "            : run.groups.some(g => g.status !== 'verified'));");
  recheck = replaceOnce(recheck, "      const run = pending.find(item => item.id === point?.runId) || pending[pending.length - 1];",
    "      if (target && (point || pending.length !== 1)) throw new Error('当前还有续跑记录，无法直接结束这轮追投');\n" +
    "      const run = target ? pending[0] : pending.find(item => item.id === point?.runId) || pending[pending.length - 1];");
  recheck = replaceOnce(recheck, "      setPhase(allGood ? '核查完成；未新增追投任务' : '核查未通过；未新增追投任务');",
    "      setPhase(allGood ? '核查完成；未新增追投任务' : '核查未通过；未新增追投任务');\n" +
    "      if (target && !allGood) throw new Error('原追投任务的名称、素材数、预算或状态仍未全部匹配');\n" +
    "      return autoRunSummary(run);");
  recheck = replaceOnce(recheck, "      setPhase('重新核查停止：' + error.message);",
    "      setPhase('重新核查停止：' + error.message);\n      if (target) throw error;");
  text = text.slice(0, start) + recheck + text.slice(end);
  text = replaceOnce(text, "    shadow.getElementById('recheck').onclick = recheckPending;",
    "    shadow.getElementById('recheck').onclick = () => recheckPending();");
  text = replaceOnce(text, "      groups: (r.groups || []).length,",
    "      recheckable: r.status === 'needs_review' && !r.manuallyClosed && !r.executionError && !r.incomplete && !!r.groups?.length,\n" +
    "      groups: (r.groups || []).length,");
  text = replaceOnce(text, '    inspect: function () {', '    recheckRound: target => recheckPending(target),\n    inspect: function () {');
  return adaptChaseManualReview(text);
}

function productChaseZeroVideoTasks(run) {
  if (run.planKind !== 'product' || run.status !== 'needs_review' || run.manuallyClosed ||
      run.executionError || run.incomplete || run.verifyIncomplete || run.verifyDeferred) return [];
  const groups = run.groups || [];
  if (!groups.every(group => group.uiSuccess && group.taskId)) return [];
  const mismatches = groups.filter(group => group.status !== 'verified');
  if (!mismatches.every(group => group.status === 'mismatch' && Number.isInteger(group.count) && group.count > 0 &&
      group.actual?.count === 0 && group.actual.budget === group.budget && group.actual.hours === group.hours &&
      group.actual.state?.startsWith('调控中'))) return [];
  return mismatches.map(group => `任务 ${group.taskId} 显示 0 条视频，原提交 ${group.count} 条`);
}

async function clearChaseStatusFilter() {
  const drawer = context('uni_task_center').drawer;
  const filters = Array.from(drawer.querySelectorAll('.main-vmok-plugin-oc-filter-select-filter'))
    .filter(el => visible(el) && /^(?:投放状态|调控状态)\s*[：:]/.test(exactText(el)));
  if (!filters.length) return false;
  const filter = unique(filters, '追投任务状态筛选');
  const input = filter.querySelector('input[readonly]');
  const status = () => (input?.value || exactText(filter).split(/[：:]/)[1] || '').trim();
  const all = /^(?:全部(?:状态)?|所有状态|不限)$/;
  if (all.test(status()) || !status()) return false;
  const clear = [...filter.querySelectorAll('.main-vmok-plugin-input__clear,.main-vmok-plugin-input__clear--show')]
    .filter(visible);
  if (!clear.length) {
    addLog('当前任务列表缺少原任务，未找到投放状态筛选的清除按钮');
    return false;
  }
  await safeClick(unique(clear, '追投任务状态清除按钮'), '清除追投任务投放状态筛选', true);
  await waitFor(() => (all.test(status()) || !status()) && !listIsLoading(drawer, visible), '追投任务历史列表加载', 10000);
  return true;
}

function chaseTaskMatches(group, row, planKind) {
  if (!row.taskId || row.budget !== group.budget || (planKind !== 'live' && row.hours !== group.hours)) return false;
  if (row.state.startsWith('调控中')) return row.count === group.count;
  if (!/^(?:调控结束|追投结束|已结束|已完成)(?:\s|$)/.test(row.state) ||
      /失败|拒绝|取消|终止|手动|人工|余额不足/.test(row.state)) return false;
  return row.count === group.count || (group.uiSuccess === true && group.count > 0 && row.count === 0);
}

function adaptChaseVerification(text) {
  const helperSource = fn => fn.toString().split('\n').map(line => '  ' + line).join('\n');
  text = replaceOnce(text, '  function autoRunSummary(r) {', helperSource(productChaseZeroVideoTasks) + '\n\n  function autoRunSummary(r) {');
  text = replaceOnce(text, "  async function verifyTasks(waitForRecent) {\n    await openTaskCenter();\n" +
    "    await waitFor(function () { return taskRows().length > 0; }, '素材追投任务数据', 10000);",
    [clearChaseStatusFilter, chaseTaskMatches].map(helperSource).join('\n\n') +
    '\n\n  async function scanChaseTasks(expected, waitForRecent) {\n' +
    '    const hits = Object.create(null);\n' +
    '    for (const group of expected) hits[group.name] = [];\n' +
    '    try {\n' +
    '      await waitFor(() => {\n' +
    "        const { drawer } = context('uni_task_center');\n" +
    "        return !listIsLoading(drawer, visible) && taskRows().some(row => row.taskId);\n" +
    "      }, '素材追投任务数据', 10000);\n" +
    '    } catch (error) {\n' +
    "      if (error.message !== '等待超时：素材追投任务数据') throw error;\n" +
    '      return { hits, incompleteScan: false };\n' +
    '    }');
  text = replaceRange(text, '    var expected = state.currentRun.groups;\n    if (waitForRecent) {',
    '    var page = 0;\n    var canContinue = true;',
    '    if (waitForRecent) {\n' +
    '      try {\n' +
    '        await waitFor(() => taskRows().some(row => row.taskId && Object.hasOwn(hits, row.name)),\n' +
    "          '新追投任务进入调控列表', 20000);\n" +
    '      } catch (error) {\n' +
    "        if (error.message !== '等待超时：新追投任务进入调控列表') throw error;\n" +
    '      }\n' +
    '    }\n');
  text = replaceOnce(text, '    var incompleteScan = !canContinue;\n    expected.forEach(function (g) {',
    '    return { hits, incompleteScan: !canContinue };\n' +
    '  }\n\n' +
    '  async function verifyTasks(waitForRecent, taskIds) {\n' +
    '    await openTaskCenter();\n' +
    '    const expected = state.currentRun.groups;\n' +
    '    let scan = await scanChaseTasks(expected, waitForRecent);\n' +
    '    if (state.currentRun.orchestrationId && !scan.incompleteScan &&\n' +
    '        expected.some(g => !scan.hits[g.name].length) && await clearChaseStatusFilter()) {\n' +
    '      scan = await scanChaseTasks(expected, false);\n' +
    '    }\n' +
    '    const { hits, incompleteScan } = scan;\n' +
    '    expected.forEach(function (g) {');
  text = replaceOnce(text, '      groups: (r.groups || []).length,',
    '      zeroVideoTasks: productChaseZeroVideoTasks(r),\n      groups: (r.groups || []).length,');
  text = replaceOnce(text, "        g.status = !!row.taskId && row.count === g.count && row.budget === g.budget &&\n" +
    "          (state.config.planKind === 'live' || row.hours === g.hours) &&\n" +
    "          row.state.startsWith('调控中') ?\n          'verified' : 'mismatch';",
    "        g.status = chaseTaskMatches(g, row, state.config.planKind) ? 'verified' : 'mismatch';");
  text = replaceOnce(text, '      if (found.length !== 1) {',
    "      if (taskIds?.has(g.name) && (found.length !== 1 || found[0].taskId !== taskIds.get(g.name))) {\n" +
    "        g.status = 'original_task_not_matched';\n" +
    '        g.actual = null;\n' +
    '        return;\n' +
    '      }\n' +
    '      if (found.length !== 1) {');
  text = replaceOnce(text, '      var allGood = await verifyTasks(false);',
    '      const taskIds = target ? new Map(run.groups.filter(g => target.verifyOriginalTaskIds ||\n' +
    "        (g.taskId && ['mismatch', 'verified', 'original_task_not_matched'].includes(g.status)))\n" +
    '        .map(g => [g.name, g.taskId])) : undefined;\n' +
    '      var allGood = await verifyTasks(false, taskIds);');
  return replaceOnce(text, "      if (target && !allGood) throw new Error('原追投任务的名称、素材数、预算或状态仍未全部匹配');",
    '      if (target && !allGood) {\n' +
    '        const zero = productChaseZeroVideoTasks(run);\n' +
    "        throw new Error(zero.length ? zero.join('，') + '，仍待平台同步，请从断点继续核查' :\n" +
    "          '原追投任务的 ID、名称、素材数、预算、时长或状态仍未全部匹配');\n" +
    '      }');
}

function androidChaseHasSubmissionReceipts(run) {
  return !!run.orchestrationId && !run.executionError && !run.incomplete && !run.manuallyClosed &&
    !!run.groups?.length && run.groups.every(group => group.uiSuccess === true &&
      ['ui_success', 'verified'].includes(group.status));
}

function adaptAndroidChaseSubmission(text) {
  const receipts = androidChaseHasSubmissionReceipts.toString().split('\n').map(line => '  ' + line).join('\n');
  text = replaceOnce(text, '  function autoRunSummary(r) {', receipts + '\n\n  function autoRunSummary(r) {');
  text = replaceOnce(text, '      groups: (r.groups || []).length,',
    "      submissionFinished: androidChaseHasSubmissionReceipts(r) && (r.status === 'submitted' ||\n" +
    "        (r.status === 'needs_review' && (r.stopReason || '').includes('；任务核查失败：'))),\n" +
    '      groups: (r.groups || []).length,');
  text = replaceOnce(text, "      if (!run.executionError && !run.incomplete) setChaseCheckpoint(cfg, null);",
    "      if (androidChaseHasSubmissionReceipts(run)) {\n" +
    "        run.status = 'submitted';\n" +
    '        saveJournal();\n' +
    '        setChaseCheckpoint(cfg, null);\n' +
    '        state.report = makeReport(run);\n' +
    "        setPhase('已提交 ' + run.groups.length + ' 组，继续下一步');\n" +
    '        return;\n' +
    '      }\n' +
    '      if (!run.executionError && !run.incomplete) setChaseCheckpoint(cfg, null);');
  text = replaceOnce(text, "      } else if (run.groups.length) {\n        setPhase('统一核查调控→素材追投');",
    "      } else if (run.orchestrationId && run.groups.length) {\n" +
    "        run.status = 'needs_review';\n" +
    "        run.stopReason += '；有提交未收到成功提示，保留原记录';\n" +
    "      } else if (run.groups.length) {\n        setPhase('统一核查调控→素材追投');");
  text = replaceOnce(text, "      '任务核查状态：' + (run.verifyDeferred ?",
    "      '任务核查状态：' + (run.status === 'submitted' ? '已提交，跳过任务列表核查' : run.verifyDeferred ?");
  text = replaceOnce(text, "        (run.verifyIncomplete ? '任务列表未扫描完，重复情况未能排除' : '本轮已扫描任务中未发现；未检测到平台风控'))",
    "        (run.status === 'submitted' ? '提交阶段未记录异常，已跳过任务列表核查' :\n" +
    "          run.verifyIncomplete ? '任务列表未扫描完，重复情况未能排除' : '本轮已扫描任务中未发现；未检测到平台风控'))");
  return replaceOnce(text, "    var abnormal = groups.filter(function (g) { return g.status !== 'verified'; });",
    "    var abnormal = groups.filter(function (g) {\n" +
    "      return g.status !== 'verified' && !(run.status === 'submitted' && g.status === 'ui_success');\n" +
    '    });');
}

async function finishAndroidChaseSubmission(status, target) {
  const last = status?.lastRun;
  if (status?.busy || status?.refreshing || status?.refreshPending || status?.checkpoint ||
      !matchingTarget(last, target) || !last.submissionFinished || last.pending || last.manuallyClosed) return null;
  await closeHelper('chase');
  return { note: '已提交 ' + last.groups + ' 组，继续下一步' };
}

function adaptAndroidChaseFlow(text) {
  const finish = finishAndroidChaseSubmission.toString().split('\n').map(line => '  ' + line).join('\n');
  text = replaceOnce(text, '  async function monitorChase(target) {',
    finish + '\n\n  async function monitorChase(target) {');
  text = replaceRange(text, '        const last = restored?.lastRun;\n', '        return await monitorChase(target);',
    '        const submitted = await finishAndroidChaseSubmission(restored, target);\n' +
    '        if (submitted) return submitted;\n');
  return replaceOnce(text, '      const last = st.lastRun;\n      if (!matchingTarget(last, target)',
    '      const submitted = await finishAndroidChaseSubmission(st, target);\n' +
    '      if (submitted) return submitted;\n' +
    '      const last = st.lastRun;\n      if (!matchingTarget(last, target)');
}

function adaptAndroidChase(text, directory) {
  const sourceText = source(directory, 'qianchuan-chase-android', '0.4.46');
  const section = (from, to) => {
    const start = sourceText.indexOf(from);
    const end = sourceText.indexOf(to, start + from.length);
    if (start < 0 || end < 0) throw new Error('Missing Android chase source section: ' + from);
    return sourceText.slice(start, end);
  };
  const tableStart = '  function materialTable(drawer) {';
  const tableEnd = '  function materialRowId(cell) {';
  text = replaceRange(text, tableStart, tableEnd,
    section('  function tableLayoutVisible(el) {', '  // Match whole column names:') + section(tableStart, tableEnd));
  const headerToggle = "unique(bundle.table.head.querySelectorAll('input[type=\"checkbox\"]'), '素材表头全选')";
  if (text.split(headerToggle).length !== 3) throw new Error('Unexpected chase material header checkbox references');
  text = text.replaceAll(headerToggle, 'materialHeaderCheckbox(bundle.table)');
  const materialPager = "unique(drawer.querySelectorAll('.main-vmok-plugin-oc-pagination-wrapper'), '素材分页栏')";
  if (text.split(materialPager).length !== 5) throw new Error('Unexpected chase material pagination references');
  text = text.replaceAll(materialPager, 'materialPagination(drawer)');
  text = replaceOnce(text, "unique(context('creative').drawer.querySelectorAll('.main-vmok-plugin-oc-pagination-wrapper'), '素材分页栏')",
    "materialPagination(context('creative').drawer)");
  text = replaceOnce(text, "    if (sourceReady && video && !listIsLoading(drawer, visible)) {",
    "    if (sourceReady && video && !listIsLoading(drawer, visible)) {\n" +
    "      try { materialTable(drawer); return 'rows'; } catch (_) { /* 等待完整表格，或确认当前表为空 */ }");
  text = replaceOnce(text, "        const rows = Array.from(container.querySelectorAll('tbody tr.main-vmok-plugin-tr')).filter(visible);",
    "        const rows = Array.from(container.querySelectorAll('tbody tr')).filter(visible);");
  text = replaceOnce(text, "if (orchestrationId && !point && !run.groups.length && await waitForChaseMaterials() === 'empty')",
    "if (run.orchestrationId && !run.groups.length && (!point || (!point.page && !point.selected?.length)) &&\n" +
    "          await waitForChaseMaterials() === 'empty')");
  text = replaceOnce(text, "var count = materialTable(drawer).body.querySelectorAll('tbody tr').length;",
    "var count = Array.from(materialTable(drawer).body.querySelectorAll('tbody tr')).filter(visible).length;");
  text = text.replaceAll("input.value !== size + '\\u6761/\\u9875'", "Number(input.value.match(/^\\d+/)?.[0]) !== size")
    .replaceAll("i.value !== size + '\\u6761/\\u9875'", "Number(i.value.match(/^\\d+/)?.[0]) !== size");
  return replaceOnce(text, "    inspect: function () {\n      readFormSnapshot();\n      validateConfig();\n      return { ...state.config };",
    "    inspect: async function () {\n" +
    "      readFormSnapshot();\n      validateConfig();\n      await ensureSourceFilter();\n" +
    "      const materialStatus = await waitForChaseMaterials();\n" +
    "      if (materialStatus === 'rows') {\n" +
    "        const { drawer } = context('creative');\n" +
    "        materialTable(drawer);\n" +
    "        materialPageSizeInput(materialPagination(drawer));\n" +
    "      }\n" +
    "      return { ...state.config, materialStatus };");
}

function adaptAndroidSpeed(text) {
  const begin = '    const canRefresh = run.status';
  text = replaceRange(text, begin, "    let scan, loadingIssue = '';",
    "    if (run.status === 'submitting' && !run.verificationRefresh) {\n" +
    "      phase('等待千川同步首轮任务，稍后只读核对一次');\n" +
    "      await new Promise(resolve => setTimeout(resolve, 12000));\n" +
    "    }\n");
  text = replaceRange(text, '    if (!hit && canRefresh) {', '    if (!hit) {', '');
  return replaceOnce(text, "stopRun('首轮任务 ' + hit.id + ' 已按原任务名称、预算和时长核对', 'complete');",
    "stopRun('首轮任务 ' + hit.id + ' 已核对' + (hit.state ? '，平台显示：' + hit.state : ''), 'complete');");
}

async function clearSpeedTaskSearch(drawer) {
  const searchInput = () => {
    const inputs = Array.from(drawer.querySelectorAll('input[placeholder="输入任务名称或ID搜索"]')).filter(visible);
    if (inputs.length > 1) throw new Error('调速任务名称搜索框出现多个');
    return inputs[0] || null;
  };
  const input = await wait(searchInput, '调速任务名称搜索框', 10000);
  if (!input.value.trim()) return;
  const scope = input.closest('.main-vmok-plugin-oc-filter-input-filter');
  if (!scope) throw new Error('无法定位调速任务名称筛选的清除按钮');
  const findClear = () => {
    const controls = Array.from(scope.querySelectorAll('.main-vmok-plugin-input__clear--show')).filter(visible);
    if (controls.length > 1) throw new Error('调速任务名称筛选的清除按钮出现多个');
    return controls[0] || null;
  };
  input.focus();
  try {
    await wait(findClear, '调速任务名称筛选的清除按钮', 5000);
    await click(findClear, '清空已保留的调速任务名筛选');
    await wait(() => {
      const current = searchInput();
      return current && !current.value.trim() && !speedTaskListLoading(drawer);
    }, '清空调速任务名称筛选并刷新列表', 15000);
    log('已清空旧任务名筛选，按目标日期核对调速列表');
  } finally {
    if (document.activeElement === input) input.blur();
  }
}

function adaptOrchestratedSpeed(text, android) {
  if (!android) {
    const clear = clearSpeedTaskSearch.toString().split('\n').map(line => '  ' + line).join('\n');
    text = replaceOnce(text, '  async function openTasks() {', clear + '\n\n  async function openTasks() {');
    text = replaceOnce(text, "    await wait(() => { try { taskTable(drawer); return true; } catch (_) { return false; } }, '一键调速任务表', 20000);",
      "    await clearSpeedTaskSearch(drawer);\n" +
      "    await wait(() => { try { taskTable(drawer); return true; } catch (_) { return false; } }, '一键调速任务表', 20000);");
  }
  text = replaceOnce(text, '    if (run.firstOnly) {\n      let existing;',
    '    const orchestratedFirst = run.firstOnly && !!run.orchestrationId;\n' +
    '    if (run.firstOnly && !orchestratedFirst) {\n      let existing;');
  text = replaceOnce(text, '    const firstKey = firstSubmitKey(run);\n    if (directFirst && !GM_getValue(firstKey, false)) {',
    '    const firstKey = firstSubmitKey(run);\n' +
    '    if (orchestratedFirst && (!directFirst || GM_getValue(firstKey, false))) {\n' +
    '      run.skippedPriorSubmission = true;\n' +
    "      stopRun('本助手今天已有该计划的提交记录，跳过调速首轮', 'complete');\n" +
    '      return;\n' +
    '    }\n' +
    '    if (directFirst && !GM_getValue(firstKey, false)) {');
  text = replaceOnce(text, "'今日已有本助手提交记录，先核对再启动');",
    "(firstOnly && orchestrationId ? '今日已有本助手提交记录，检查本地记录后跳过首轮' : '今日已有本助手提交记录，先核对再启动'));");
  const pendingIndent = '      ';
  const pendingMarker = pendingIndent + "run.status = 'submitting';\n" + pendingIndent + "saveRun();\n" + pendingIndent + "log('提交前锁定任务";
  text = replaceOnce(text, pendingMarker,
    pendingIndent + 'if (orchestratedFirst) run.pending.skipListCheck = true;\n' + pendingMarker);
  text = replaceOnce(text, '  function timerTick() {',
      '  function totalOwnsSpeedRound(run) {\n' +
      '    const total = loadRun();\n' +
      '    const step = total?.steps[total.idx];\n' +
      "    return total?.status === 'running' && total.tab === TAB && step?.kind === 'speed' && step.sub === 'started' &&\n" +
      "      run.orchestrationId === total.id + ':' + step.code && run.accountId === step.accountId && run.planId === step.planId;\n" +
      '  }\n  function timerTick() {');
  text = replaceOnce(text, '    if (recovering && Date.now() - run.promotionRefresh.requestedAt < TICK_MS) return;',
      '    if (recovering && run.firstOnly && !totalOwnsSpeedRound(run)) return;\n' +
      '    if (recovering && Date.now() - run.promotionRefresh.requestedAt < TICK_MS) return;');
  text = replaceOnce(text, "    await click(submit, '提交一键起量任务', target => {",
      "    await click(submit, '提交一键起量任务', target => {\n" +
      '      if (orchestratedFirst && run.promotionRefresh?.continuing && run.promotionRefresh.nextAt === run.nextAt && !totalOwnsSpeedRound(run)) {\n' +
      "        throw new Error('总控步骤已停止或切换，未提交调控任务');\n" +
      '      }');
  text = replaceOnce(text, '    await waitSubmittedModal(modal);\n    await verifyPending();',
    '    await waitSubmittedModal(modal);\n' +
    '    if (orchestratedFirst) {\n' +
    '      assertLease();\n' +
    '      run.submittedWithoutReview = { name: run.pending.name, dialogClosedAt: Date.now() };\n' +
    '      run.pending = null;\n' +
    "      stopRun('一键调速已提交，弹窗已关闭，继续下一步', 'complete');\n" +
    '      return;\n' +
    '    }\n' +
    '    await verifyPending();');
  text = replaceOnce(text, "    if (localDay() !== run.day) throw new Error('核对期间已跨日，保留原首轮待核对记录');",
    "    if (run.pending?.skipListCheck) throw new Error('提交时未能确认弹窗关闭，保留原提交记录，可跳过本步继续');\n" +
    "    if (localDay() !== run.day) throw new Error('核对期间已跨日，保留原首轮待核对记录');");
  text = replaceOnce(text, '    const hit = scan ? pendingHit(run, scan) : null;\n    if (!hit && canRefresh) {',
    '    const hit = scan ? pendingHit(run, scan) : null;\n' +
    '    delete run.activeDuringVerify;\n' +
    '    if (!hit && scan && run.orchestrationId) {\n' +
    '      const active = scan.items.filter(isActiveSpeedTask);\n' +
    '      if (active.length) {\n' +
    '        assertIdentity();\n' +
    '        run.activeDuringVerify = active.map(item => item.id);\n' +
    "        stopRun('同计划已有在投一键调速任务 ' + run.activeDuringVerify.join('、') +\n" +
    "          '，跳过调速首轮，保留原提交待核对记录', 'needs_review');\n" +
    '        return;\n' +
    '      }\n' +
    '    }\n' +
    '    if (!hit && canRefresh) {');
  text = replaceOnce(text, "const active = scan.items.find(item => /^调控中(?:\\s|$)/.test(item.state) &&\n" +
    "        item.mode === '一键起量' && item.goal === '直播间购买');", 'const active = scan.items.find(isActiveSpeedTask);');
  text = replaceOnce(text, '  async function findActiveSpeedTask() {',
    '  function isActiveSpeedTask(item) {\n' +
    "    return !!item.id && /^调控中(?:\\s|$)/.test(item.state) && item.mode === '一键起量' && item.goal === '直播间购买';\n" +
    '  }\n\n  async function findActiveSpeedTask() {');
  text = replaceOnce(text, '      retryablePreflight: canRetrySpeedPreflight(r),',
    '      activeDuringVerify: r.activeDuringVerify, skippedPriorSubmission: !!r.skippedPriorSubmission,\n' +
    '      submittedWithoutReview: !!r.submittedWithoutReview,\n' +
    '      retryablePreflight: canRetrySpeedPreflight(r),');
  text = replaceOnce(text, '      activeDuringVerify: r.activeDuringVerify,',
    '      popupRecovery: r.status === \'scheduled\' && r.promotionRefresh?.nextAt === r.nextAt && !!r.promotionRefresh?.continuing,\n' +
    '      activeDuringVerify: r.activeDuringVerify,');
  if (android) return adaptAndroidSpeed(text);
  return replaceOnce(text, "stopRun('首轮任务 ' + hit.id + ' 已按原任务名称、预算和时长核对', 'complete');",
    "stopRun('首轮任务 ' + hit.id + ' 已按原任务名称、预算和时长核对' +\n" +
    "      (hit.state ? '，平台显示：' + hit.state : ''), 'complete');");
}

function adaptSpeedRecovery(text) {
  text = replaceOnce(text, "      const existing = await checkExisting();\n      if (existing) return existing;\n      if (isDry()) {",
    "      if (isDry()) {\n        const existing = await checkExisting();\n        if (existing) return existing;");
  text = replaceOnce(text, "        const appeared = await checkExisting();\n        if (appeared) return appeared;\n" +
    "        throw new Error('独立调速助手正在提交或核对，暂未查到在投任务，保留本步');",
    "        throw new Error('当前账户的独立调速助手正在提交或核对，保留本步');");
  text = replaceOnce(text, "        if (matchingTarget(recovered.run, target) && recovered.run.status === 'needs_review' && recovered.run.pending) {",
    '        if (recovered.run?.activeDuringVerify?.length) return await speedResult(recovered, target);\n' +
    "        if (matchingTarget(recovered.run, target) && recovered.run.status === 'needs_review' && recovered.run.pending) {");
  return replaceOnce(text, '    const r = st?.run;\n    if (matchingTarget(r, target) && r.firstOnly',
    '    const r = st?.run;\n' +
    "    if (matchingTarget(r, target) && r.firstOnly && r.status === 'complete' && r.submittedWithoutReview && !r.pending && !r.nextAt) {\n" +
    "      await closeHelper('speed');\n      return { note: r.reason };\n" +
    '    }\n' +
    "    if (matchingTarget(r, target) && r.firstOnly && ((r.status === 'needs_review' && r.pending && r.activeDuringVerify?.length) ||\n" +
    "        (r.status === 'complete' && !r.pending && r.skippedPriorSubmission))) {\n" +
    "      await closeHelper('speed');\n      return { skipped: true, note: r.reason };\n" +
    '    }\n' +
    '    if (matchingTarget(r, target) && r.firstOnly');
}

async function runWindowsGovernorWrite(command, target, args, checkpoint) {
  try {
    return await helperCall('governor', command, args, 15 * 60000, checkpoint);
  } catch (error) {
    if (error.message !== '调控助手返回：预算编辑弹层等待超时') throw error;
    const run = checkStop();
    const step = run.steps[run.idx];
    if (step.action !== 'live-budget' || step.sub !== 'executing' || step.budgetEditorRefreshAt ||
        (step.resumes || 0) >= GOV_MAX_RESUMES) throw error;
    const status = helperStatus('governor');
    if (status?.busy || !status?.paused || status.checkpointRun !== target.orchestrationId ||
        status.checkpointAction !== step.action || status.lock?.accountId !== target.accountId ||
        status.lock?.planId !== target.planId || !Array.isArray(status.pendingIds) ||
        status.pendingIds.length || !(status.remaining > 0)) throw error;
    step.budgetEditorRefreshAt = Date.now();
    run.phase = '预算编辑弹层未打开，刷新一次后继续原调控轮次';
    runLog(run, run.phase);
    saveRun(run);
    location.reload();
    await sleep(12000);
    throw new Error('预算弹层超时后的页面刷新未完成，请在原千川标签页从断点继续');
  }
}

function adaptWindowsGovernor(text) {
  const wrapped = runWindowsGovernorWrite.toString().split('\n').map(line => line ? '  ' + line : '').join('\n');
  text = replaceOnce(text, '  const STEPS = {', wrapped + '\n\n  const STEPS = {');
  text = replaceOnce(text, "await helperCall('governor', 'resume', { ...target, action: step.action },\n          15 * 60000,",
    "await runWindowsGovernorWrite('resume', target, { ...target, action: step.action },");
  return replaceOnce(text, "await helperCall('governor', 'execute', { expected: pv, orchestrationId: target.orchestrationId },\n        15 * 60000,",
    "await runWindowsGovernorWrite('execute', target, { expected: pv, orchestrationId: target.orchestrationId },");
}

function adaptWindowsChaseRecovery(text) {
  text = replaceOnce(text, "      const last = st.lastRun;\n      if (!matchingTarget(last, target)",
    '      const last = st.lastRun;\n' +
    '      if (step.chaseTaskRefreshRunId && last?.id !== step.chaseTaskRefreshRunId) {\n' +
    "        throw new Error('无法定位原追投轮次，请核对断点记录');\n" +
    '      }\n' +
    "      if (step.sub === 'started' && !st.checkpoint && matchingTarget(last, target) && last.id &&\n" +
    '          last.recheckable && last.zeroVideoTasks?.length && !step.chaseTaskRefreshRunId) {\n' +
    '        step.chaseTaskRefreshRunId = last.id;\n' +
    "        current.phase = last.zeroVideoTasks.join('，') + '，等待同步后刷新一次并核对原任务';\n" +
    '        runLog(current, current.phase);\n' +
    '        saveRun(current);\n' +
    '        await sleep(8000);\n' +
    '        checkStop();\n' +
    '        location.reload();\n' +
    '        await sleep(12000);\n' +
    "        throw new Error('追投核对刷新未完成，请在原千川标签页从断点继续');\n" +
    '      }\n' +
    '      if (!matchingTarget(last, target)');
  text = replaceOnce(text, "      if (last.status === 'needs_review' && st.checkpoint?.runId === last.id &&",
    "      if (!step.chaseTaskRefreshRunId && last.status === 'needs_review' && st.checkpoint?.runId === last.id &&");
  return replaceOnce(text,
    "          const { result } = await helperCall('chase', 'recheckRound', { ...target, runId: last.id }, 5 * 60000);",
    '          const originalId = step.chaseTaskRefreshRunId;\n' +
    "          if (originalId && originalId !== last.id) throw new Error('无法定位原追投轮次，请核对断点记录');\n" +
    "          const { result } = await helperCall('chase', 'recheckRound',\n" +
    '            { ...target, runId: last.id, verifyOriginalTaskIds: !!originalId }, 5 * 60000);');
}

function packageHelper(directory, [name, stem, currentVersion, nextFunction, root], android) {
  let text = source(directory, stem, currentVersion);
  if (!text.includes('// @version      ' + currentVersion)) throw new Error('Unexpected helper version: ' + stem);
  const start = text.indexOf('(function () {');
  if (start < 0 || !text.trimEnd().endsWith('})();')) throw new Error('Unexpected helper wrapper: ' + stem);
  text = text.slice(start + '(function () {'.length, text.lastIndexOf('})();'));
  const indent = name === 'governor' ? '    ' : '  ';
  text = replaceRange(text, indent + 'function installQcAuto(', indent + 'function ' + nextFunction + '(', '');
  text = replaceOnce(text, "installQcAuto('" + name + "',", "helperRegistry.register('" + name + "',");
  const rootLiteral = "'" + root + "'";
  const replacements = text.split(rootLiteral).length - 1;
  if (replacements !== (name === 'chase' ? 2 : 1)) throw new Error('Unexpected root id references: ' + stem);
  text = text.replaceAll(rootLiteral, "'" + root + "-bundled'");
  if (name === 'speed') text = adaptOrchestratedSpeed(adaptSpeedHelper(text), android);
  if (name === 'governor') text = adaptGovernorHelper(text);
  if (name === 'governor' && !android) {
    const marker = '      // Read the current task table; never switch pages or reuse a stale row for a write.';
    text = replaceOnce(text, marker, "      if (p.params.action === 'live-budget') await openTaskView();\n" + marker);
  }
  if (name === 'chase') text = adaptChaseVerification(adaptChaseHelper(text));
  if (android) {
    const styles = name === 'chase' ? "'</style>'," : '</style>`';
    const override = name === 'chase' ? "'" + androidHelperCss + "',\n      '</style>'," :
      androidHelperCss + '\n    </style>`';
    text = replaceOnce(text, styles, override);
    if (name === 'chase') {
      text = adaptAndroidChaseSubmission(adaptAndroidChase(text, directory));
      text = replaceRange(text, '  function viewportChanged() {', '  function assertViewport() {',
        androidChaseViewportChanged.toString().replace('function androidChaseViewportChanged(', 'function viewportChanged(')
          .split('\n').map(line => '  ' + line).join('\n') + '\n\n');
      text = replaceOnce(text, '      width: window.innerWidth,\n      height: window.innerHeight,',
        '      width: window.innerWidth,\n      height: window.innerHeight,\n' +
        '      visualHeight: window.visualViewport?.height || window.innerHeight,\n' +
        '      zoom: Number(window.visualViewport?.scale) || 1,');
    }
  }
  return "    mountWithPrivateStorage('" + name + "', function (GM_getValue, GM_setValue, sessionStorage) {" +
    text.split('\n').map((line, i) => i && line ? '    ' + line : line).join('\n') + '    });';
}

function adaptAndroid(text) {
  text = replaceOnce(text, '// @name         千川总控（一键串联调速/调控/追投）', '// @name         千川总控（安卓）');
  text = replaceOnce(text, '// @namespace    local.qianchuan.orchestrator', '// @namespace    local.qianchuan.orchestrator.android');
  text = text.replaceAll('/qianchuan-orchestrator-stable-windows.user.js', '/qianchuan-orchestrator-stable-android.user.js');
  text = replaceOnce(text, "const RUN_KEY = 'qc-orch-stable-run-v1';", "const RUN_KEY = 'qc-orch-android-run-v1';");
  text = replaceOnce(text, "const TAB_KEY = 'qc-orch-stable-tab-v1';", "const TAB_KEY = 'qc-orch-android-tab-v1';");
  text = replaceOnce(text, "'qc-stable-helper:' + name + ':'", "'qc-android-helper:' + name + ':'");
  text = replaceOnce(text, "  const LAUNCHER_KEY = 'qc-orch-launcher-v1';\n", '');
  text = replaceOnce(text, ', launcherBottom: Number(GM_getValue(LAUNCHER_KEY, 24)) || 24', '');
  text = replaceOnce(text, 'z-index:2147483645;inset:0;pointer-events:none', 'z-index:2147483647;inset:0;pointer-events:none');
  text = replaceOnce(text, '  </style>`;\n\n  function render()', androidPanelCss + '  </style>`;\n\n  function render()');
  text = replaceOnce(text, 'class="launcher ${launcherClass}" id="launch"',
    'class="launcher android ${launcherClass}" id="launch" aria-label="展开千川总控"');
  text = replaceOnce(text, ';bottom:${ui.launcherBottom}px', '');
  text = replaceOnce(text, '<small>v${VERSION} · 只做导航和调用助手', '<small>安卓 v${VERSION} · 只做导航和调用助手');

  const functions = [androidViewportGeometry, placeAndroidPanels, watchAndroidForeground, androidMayStart, navigateAndroidAccount]
    .map(fn => fn.toString().split('\n').map(line => line ? '  ' + line : '').join('\n'));
  text = replaceOnce(text, '  function startHere() {', functions.join('\n\n') + '\n\n  function startHere() {\n' +
    '    if (!androidMayStart()) return;');
  text = replaceOnce(text, '  function startFromArk() {', '  function startFromArk() {\n    if (!androidMayStart()) return;');
  text = replaceOnce(text, '  async function mainLoop(takeOver = false, lockHeld = false, manual = false) {\n    if (location.origin !== QC || !TAB) return;',
    '  async function mainLoop(takeOver = false, lockHeld = false, manual = false) {\n' +
    '    if (location.origin !== QC || !TAB || document.hidden) return;');
  text = replaceOnce(text, "      while (true) {\n        let run = loadRun();",
    "      while (!document.hidden) {\n        let run = loadRun();");
  text = replaceOnce(text, "            queueAccountTab(run, next.accountId);\n            saveRun(run);\n            accountTabs.sync();",
    '            navigateAndroidAccount(run, next.accountId);');
  text = replaceOnce(text, '    return !run.tabTransfer && (!run.handoff ||',
    '    return !run.tabTransfer && (!run.androidAccountNavigation || run.androidAccountNavigation.owner === TAB) &&\n' +
    '      (!run.handoff ||');
  text = replaceOnce(text, "          run.tab = TAB;\n          delete run.handoff;",
    '          run.tab = TAB;\n          delete run.androidAccountNavigation;\n          delete run.handoff;');
  text = replaceOnce(text, "          !run.closeTabTicket || url.searchParams.get('qcOrchTab') !== run.closeTabTicket ||",
    "          !(run.androidAccountNavigation?.ticket || run.closeTabTicket) ||\n" +
    "          url.searchParams.get('qcOrchTab') !== (run.androidAccountNavigation?.ticket || run.closeTabTicket) ||");
  text = replaceOnce(text, "      run.tabTransfer = { accountId: run.accountId, ticket: crypto.randomUUID(), handoff: false, previousTicket: run.closeTabTicket };",
    '      delete run.androidAccountNavigation;\n' +
    '      run.tabTransfer = { accountId: run.accountId, ticket: crypto.randomUUID(), handoff: false, previousTicket: run.closeTabTicket };');
  text = replaceOnce(text, "            pause(run, '未进入千川户 ' + run.accountId",
    "            if (run.androidAccountNavigation) {\n" +
    "              delete run.androidAccountNavigation;\n" +
    "              queueAccountTab(run, run.accountId);\n" +
    "            }\n" +
    "            pause(run, '未进入千川户 ' + run.accountId");
  text = replaceOnce(text, "  function claimRunIfMine() {\n    if (location.origin !== QC || !TAB) return;",
    "  function claimRunIfMine() {\n    if (location.origin !== QC || !TAB || document.hidden) return;");
  text = replaceOnce(text, " : '等待新打开的千川标签页接管…'",
    " : run.tabTransfer ? '等待关闭原工作页并切户。如页面停在这里，切回启动总控的标签页即可继续。' : '等待新打开的千川标签页接管…'");
  text = replaceOnce(text, "const { result } = await helperCall('chase', 'inspect', {}, 10000);",
    "const { result } = await helperCall('chase', 'inspect', {}, 60000);");
  text = replaceOnce(text, "return { note: '演练：已验证追投设置（'",
    "if (result.materialStatus === 'empty') return { skipped: true, note: '演练：当前没有可追投素材' };\n" +
    "        return { note: '演练：已识别素材表和分页，已验证追投设置（'");
  text = replaceOnce(text, "      step.status = 'pending'; step.note = '';",
    "      if (step.kind === 'chase' && /素材表格和分页栏|确认当前计划的素材列表/.test(run.error?.reason || '')) {\n" +
    "        step.resumes = 0;\n" +
    "        step.startedAt = Date.now();\n" +
    "      }\n" +
    "      step.status = 'pending'; step.note = '';");
  return replaceOnce(text, "  accountTabs.sync();\n  let lastSeen = '';",
    "  accountTabs.sync();\n  watchAndroidForeground();\n  let lastSeen = '';");
}

function isKnownPromotion(el) {
  return el.matches('.star-aigc-montage-modal,.overall-star-material-guide-modal-wrap,.overall-release-modal-v2-wrap') ||
    /全店托管重磅升级|单号单账户升级多号多账户投放|千川体验小调研|星选素材已支持\s*AIGC\s*混剪|投放千川星选素材\s*补充优质素材|开启联盟合作达人自动投|^低效计划清理通知/.test(text(el));
}

function floatingPromotions() {
  const roots = new Set();
  const dialogSelector = 'dialog[open],[role="dialog"],[role="alertdialog"],.main-vmok-plugin-modal__wrap,.tools-vmok-plugin-modal__wrap';
  const headings = document.querySelectorAll('h1,h2,h3,h4,[role="heading"],[class*="title" i],[class*="survey" i],[class*="questionnaire" i]');
  for (const heading of headings) {
    if (!visible(heading) || text(heading).length > 85 || !isKnownPromotion(heading)) continue;
    const dialog = heading.closest(dialogSelector);
    if (dialog && visible(dialog)) { roots.add(dialog); continue; }
    for (let parent = heading.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
      if (getComputedStyle(parent).position === 'fixed' && visible(parent)) { roots.add(parent); break; }
    }
  }
  return [...roots];
}

function popupCandidates() {
  const drawer = document.querySelector('.ad-detail-wrapper');
  const dialogs = document.querySelectorAll(
    '.tools-vmok-plugin-modal__wrap,.main-vmok-plugin-modal__wrap,.shepherd-element,[role="alertdialog"],' +
    '[role="dialog"],dialog[open],[aria-modal="true"],.star-aigc-montage-modal,' +
    '.overall-star-material-guide-modal-wrap,.overall-release-modal-v2-wrap'
  );
  const popups = [...new Set([...dialogs, ...floatingPromotions()])].filter(el =>
    visible(el) && !(drawer && el.contains(drawer)) && (!el.closest('.aurora-qc-drawer') || isKnownPromotion(el)));
  return popups.filter(el => !popups.some(parent => parent !== el && parent.contains(el) && isKnownPromotion(parent)));
}

function isUnrelatedPopup(el) {
  const words = text(el);
  if (el.matches('.assist-task-modal') ||
      /验证码|滑块验证|安全验证|人机验证|扫码|登录失效|重新登录|请先?登录|会话过期|账号异常|权限不足|访问受限|平台风控|确认删除|确定删除|新建调控任务|新建追投任务|编辑预算|修改预算|确认提交|确认充值|确认支付|确认付款|支付密码/.test(words)) return false;
  if (isKnownPromotion(el)) return true;
  return !Array.from(el.querySelectorAll('button,[role="button"],input[type="submit"]')).some(control =>
    visible(control) && (control.getAttribute('type') === 'submit' ||
      /^(确认|确定|提交|删除|充值|支付|付款|保存|去删除)/.test(text(control))));
}

async function checkNavigationPopups(afterHelperStops = false) {
  const popups = popupCandidates();
  if (!popups.length) return;
  const run = checkStop();
  const step = run.steps[run.idx];
  const sameStep = currentExecution?.id === run.id && currentExecution.idx === run.idx;
  const required = popups.find(el => !isUnrelatedPopup(el));
  const describe = el => text(el).slice(0, 160) || String(el.className);
  if (!sameStep || !step || required || (step.sub && !afterHelperStops)) {
    throw new Error('千川弹窗需要处理：「' + describe(required || popups[0]) + '」');
  }
  const labels = [...new Set(popups.map(describe))];
  const refreshed = step.refreshedPopups || [];
  if ((step.popupRefreshCount || 0) >= 3 || labels.every(label => refreshed.includes(label))) {
    // 有些公告每次刷新都会再次展示，只能通过公告自己的关闭控件消除。
    for (const popup of popups) {
      const closeSelector = '[class*="modal__close" i],[class*="modal-close" i],iconpark-icon[name="oc-icon-close"]';
      const controls = Array.from(popup.querySelectorAll('button,[role="button"],[aria-label],[title],' + closeSelector))
        .filter(el => visible(el) && (/^[×✕✖]$/.test(text(el)) ||
          /^(关闭|close)$/i.test(el.getAttribute('aria-label') || el.getAttribute('title') || '') ||
          el.matches(closeSelector)));
      const close = controls.find(el => controls.every(other => other === el || el.contains(other)));
      if (close) close.click();
    }
    await sleep(300);
    const remaining = popupCandidates()[0];
    if (!remaining) return true;
    throw new Error('刷新后仍有千川弹窗需要处理：「' + describe(remaining) + '」');
  }
  step.refreshedPopups = [...new Set([...refreshed, ...labels])];
  step.popupRefreshCount = (step.popupRefreshCount || 0) + 1;
  step.popupRefreshAt = Date.now();
  if (step.kind === 'chase' && step.sub === 'started') step.reopenChaseAfterPopup = true;
  run.phase = '检测到千川弹窗，刷新页面并从当前步骤继续';
  runLog(run, run.phase);
  saveRun(run);
  location.reload();
  await sleep(12000);
  throw new Error('千川页面刷新未完成，请在原标签页核对后从断点继续');
}

function adaptPopupRefreshFirst(text) {
  const helpers = [isKnownPromotion, floatingPromotions, popupCandidates, isUnrelatedPopup, checkNavigationPopups]
    .map(fn => fn.toString().split('\n').map(line => line ? '  ' + line : '').join('\n')).join('\n\n');
  text = replaceRange(text, '  function byText(root, texts) {', '  // ----------------------------- 安全点击',
    helpers + '\n\n  async function clearPopups() {\n' +
    '    await checkNavigationPopups();\n' +
    '    await sleep(300);\n' +
    '    await checkNavigationPopups();\n' +
    '  }\n\n');
  text = replaceOnce(text, '      checkStop();\n      dismissKnownPopups();\n      try {',
    '      const run = checkStop();\n' +
    '      if (!run.steps[run.idx]?.sub) await checkNavigationPopups();\n      try {');
  text = replaceOnce(text, "    const label = HELPERS[name].label + '「' + cmd + '」';",
    "    if (checkpoint) {\n" +
    "      const run = checkStop();\n" +
    "      if (!run.steps[run.idx]?.sub) await checkNavigationPopups();\n" +
    "    }\n" +
    "    const label = HELPERS[name].label + '「' + cmd + '」';");
  text = replaceOnce(text, "      sendCommand('chase', 'start', target,",
    "      await checkNavigationPopups();\n      sendCommand('chase', 'start', target,");
  text = replaceOnce(text, '        const last = restored?.lastRun;\n',
    '        if (step.reopenChaseAfterPopup && !restored.busy && !restored.refreshing && !restored.refreshPending &&\n' +
    '            matchingTarget(restored.lastRun, target) && restored.checkpoint?.runId === restored.lastRun.id && !restored.lastRun.pending) {\n' +
    '          await openChasePage(step);\n' +
    "          await helperCall('chase', 'lock', target, 60000);\n" +
    "          restored = helperStatus('chase');\n" +
    '        }\n' +
    '        const last = restored?.lastRun;\n');
  text = replaceRange(text, '    const watcher = setInterval(() => {', '    try {\n      await waitPageSettled();', '');
  text = replaceOnce(text, '      clearInterval(watcher);\n', '');
  text = replaceOnce(text, '          const cur = run.steps[run.idx];\n          cur.status = \'error\';',
    '          if (popupCandidates().some(isUnrelatedPopup) && !Object.keys(HELPERS).some(name => {\n' +
    '            const status = helperStatus(name);\n' +
    '            return status?.busy || status?.reloading || status?.refreshing || status?.refreshPending ||\n' +
    "              status?.lastCmd?.state === 'running' || standaloneBusy(name);\n" +
    '          })) {\n' +
    '            try {\n' +
    '              if (await checkNavigationPopups(true)) continue;\n' +
    '            } catch (popupError) {\n' +
    '              if (popupError instanceof StopRequested) break;\n' +
    '              error = popupError;\n' +
    '            }\n' +
    '            run = loadRun();\n' +
    "            if (run?.status !== 'running' || run.tab !== TAB || run.id !== currentExecution.id ||\n" +
    '                run.idx !== currentExecution.idx) break;\n' +
    '          }\n' +
    '          const cur = run.steps[run.idx];\n          cur.status = \'error\';');
  return text.replaceAll('      dismissKnownPopups();\n', '');
}

function currentChaseReview(run) {
  if (location.origin !== QC || run?.status !== 'error' || !chaseReviewTarget(run)) return null;
  try {
    mountHelpers();
    return helperStatus('chase')?.review || null;
  } catch (_) { return null; }
}

function queueChaseManualDecision(event, action) {
  if (!event.isTrusted) return;
  const run = loadRun();
  const review = currentChaseReview(run);
  if (!review) return;
  const description = (review.entries || [review]).map(group => '第 ' + group.groupNo + ' 组' +
    (group.name ? '，任务 ' + group.name : '') + '\n素材 ID：' + group.ids.join('、')).join('\n\n');
  const message = action === 'submitted'
    ? '确认列出的素材已经在千川追投成功，并进入总控的下一步？'
    : '确认这组素材在千川没有成功提交，并从这组素材重新追投？';
  if (!confirm(message + '\n\n' + description)) return;
  const step = run.steps[run.idx];
  step.chaseDecision = { id: crypto.randomUUID(), action, ...review };
  step.status = 'pending';
  step.note = '';
  step.resumes = 0;
  step.startedAt = Date.now();
  run.status = 'running';
  run.error = null;
  run.phase = action === 'submitted' ? '正在保存人工确认结果' : '正在恢复原素材追投';
  runLog(run, '人工确认列出的素材' + (action === 'submitted' ? '已追投' : '未追投') +
    '，素材 ID：' + review.ids.join('、'));
  saveRun(run);
  mainLoop();
}

function adaptChaseReviewController(text) {
  const helpers = [chaseReviewTarget, currentChaseReview, queueChaseManualDecision]
    .map(fn => fn.toString().split('\n').map(line => line ? '  ' + line : '').join('\n')).join('\n\n');
  text = replaceOnce(text, '  function reportText(run) {', helpers + '\n\n  function reportText(run) {');
  text = replaceOnce(text, "    lines.push('', '步骤：');",
    "    const review = currentChaseReview(run);\n" +
    "    if (review) for (const group of review.entries || [review]) {\n" +
    "      lines.push('', '待人工核对第 ' + group.groupNo + ' 组，原素材第 ' + group.page + ' 页');\n" +
    "      if (group.name) lines.push('任务名称：' + group.name);\n" +
    "      for (const id of group.ids) {\n" +
    "        const name = group.materials.find(item => item.id === id)?.name;\n" +
    "        lines.push(id + (name ? '  ' + name : ''));\n" +
    "      }\n" +
    "    }\n" +
    "    lines.push('', '步骤：');");
  text = replaceOnce(text, "  const MUTATING_COMMANDS = new Set(['startFirst', 'start', 'execute', 'resume']);",
    "  const MUTATING_COMMANDS = new Set(['startFirst', 'start', 'execute', 'resume', 'resolveReview']);");
  text = replaceOnce(text, "      if (last.status === 'needs_review' && st.checkpoint?.runId === last.id &&",
    "      if (st.review?.product && !step.reopenChaseAfterPopup) {\n" +
    "        throw new Error('推商品追投需要人工核对，素材 ID：' + st.review.ids.join('、'));\n" +
    '      }\n' +
    "      if (last.status === 'needs_review' && st.checkpoint?.runId === last.id &&");
  text = replaceOnce(text, "sendCommand('chase', 'resume', { ...target, runId: last.id }, { resumes });",
    "sendCommand('chase', 'resume', { ...target, runId: last.id }, { resumes, reopenChaseAfterPopup: false });");
  text = replaceOnce(text, "    async chase(step) {\n      const target = operationContext(step);",
    '    async chase(step) {\n' +
    '      const target = operationContext(step);\n' +
    '      if (step.chaseDecision) {\n' +
    '        const decision = step.chaseDecision;\n' +
    "        const { result } = await helperCall('chase', 'resolveReview', { ...target, ...decision }, 30000,\n" +
    "          { sub: 'started' });\n" +
    "        if (result.action === 'submitted') {\n" +
    "          await closeHelper('chase');\n" +
    "          return { note: '人工确认已追投，素材 ID：' + decision.ids.join('、') };\n" +
    '        }\n' +
    '        await openChasePage(step);\n' +
    "        await helperCall('chase', 'lock', target, 60000);\n" +
    "        sendCommand('chase', 'resume', { ...target, runId: decision.runId }, { sub: 'started', chaseDecision: null });\n" +
    '        return await monitorChase(target);\n' +
    '      }');
  text = replaceOnce(text, "          cur.sub = '';\n          cur.note =",
    "          cur.sub = '';\n          delete cur.chaseDecision;\n          cur.note =");
  text = replaceOnce(text, "    } else if (status === 'error' && run.tabTransfer) {",
    "    } else if (review) {\n" +
    '      const details = (review.entries || [review]).map(group => {\n' +
    '        const materials = group.ids.map(id => {\n' +
    '          const name = group.materials.find(item => item.id === id)?.name;\n' +
    '          return `<li>${esc(id)}${name ? \' · \' + esc(name) : \'\'}</li>`;\n' +
    '        }).join(\'\');\n' +
    '        return `<div class="muted">第 ${esc(group.groupNo)} 组 · 原素材第 ${esc(group.page)} 页${group.name ? \' · 任务 \' + esc(group.name) : \'\'}</div><ul>${materials}</ul>`;\n' +
    "      }).join('');\n" +
    '      actions = `<div class="card" style="margin-top:8px;overflow-wrap:anywhere">\n' +
    '        <div class="eyebrow">${esc(review.ids.length)} 条待核对素材</div>${details}\n' +
    '        <div class="muted">${review.product ? \'请在千川按素材 ID 核对，手动完成追投并确认成功后继续。\' : \'在千川调控列表按任务名核对，确认后选择下方操作。\'}</div>\n' +
    '        <div class="row"><button class="btn primary" id="chase-confirm">确认已追投，继续下一步</button>\n' +
    '        ${review.product ? \'\' : \'<button class="btn" id="chase-retry">确认未追投，从原素材继续</button>\'}</div>\n' +
    '        <div class="row"><button class="btn danger" id="abandon">结束本次运行</button></div></div>`;\n' +
    "    } else if (status === 'error' && run.tabTransfer) {");
  text = replaceOnce(text, "    const status = run ? run.status : '';",
    "    const status = run ? run.status : '';\n    const review = currentChaseReview(run);");
  return replaceOnce(text, "    if ($('retry')) $('retry').onclick = event => {",
    "    if ($('chase-confirm')) $('chase-confirm').onclick = event => queueChaseManualDecision(event, 'submitted');\n" +
    "    if ($('chase-retry')) $('chase-retry').onclick = event => queueChaseManualDecision(event, 'retry');\n" +
    "    if ($('retry')) $('retry').onclick = event => {");
}

function build(directory, { android = false } = {}) {
  const version = android ? androidVersion : windowsVersion;
  let text = source(directory, 'qianchuan-orchestrator-windows', '0.2.0');
  text = replaceOnce(text, '// @version      0.2.0', '// @version      ' + version);
  text = replaceOnce(text, "const VERSION = '0.2.0';", "const VERSION = '" + version + "';");
  const accountSource = additionalAccounts.map(account => JSON.stringify(account, null, 2).split('\n').join('\n    '));
  text = replaceOnce(text, '\n    }\n  ];\n  // ===================================================================',
    '\n    },\n    ' + accountSource.join(',\n    ') +
    '\n  ];\n  // ===================================================================');
  text = replaceOnce(text, "    });\n    steps.push({ code: '完成', kind: 'finish', title: '关闭助手界面，汇总结果' });",
    "      steps.push({ ...base, code: pre + '完成', kind: 'finish', title: '完成千川户 ' + acc.accountId + '，汇总结果' });\n" +
    '    });');
  text = replaceOnce(text, '    async finish() {',
    '    async finish(step) {\n      if (step.accountId) await ensureAccount(step.accountId);');
  text = replaceOnce(text, "const RUN_KEY = 'qc-orch-run-v2';", "const RUN_KEY = 'qc-orch-stable-run-v1';");
  text = replaceOnce(text, "const TAB_KEY = 'qc-orch-tab-v2';", "const TAB_KEY = 'qc-orch-stable-tab-v1';");
  text = replaceOnce(text, "  const CHANNEL = 'qc-orchestrator-v2';\n  const SCOPE = String(performance.timeOrigin);\n", '');
  text = text.replace(/    if \(!channelReady\) \{ alert\([^\n]+\); return; \}\n/g, '');
  text = replaceOnce(text, '// @run-at       document-idle',
    '// @updateURL    https://raw.githubusercontent.com/xiaomala73-lab/wechat-channels-reorder-assistant/refs/heads/codex/qianchuan-orchestrator-v0.2.0/qianchuan-orchestrator-stable-windows.user.js\n' +
    '// @downloadURL  https://raw.githubusercontent.com/xiaomala73-lab/wechat-channels-reorder-assistant/refs/heads/codex/qianchuan-orchestrator-v0.2.0/qianchuan-orchestrator-stable-windows.user.js\n' +
    '// @run-at       document-idle');
  text = replaceOnce(text, '// @grant        GM_openInTab',
    '// @grant        GM_openInTab\n// @grant        GM_addValueChangeListener');
  text = replaceRange(text, '  const helperStates = new Map();', '  const MUTATING_COMMANDS', [
    createHelperRegistry,
    mountWithPrivateStorage,
    listIsLoading,
    tableIsExplicitlyEmpty,
    ownedAccountTabs,
    queueAccountTab,
    standaloneBusy,
    standaloneSpeedSubmitting,
    installStandaloneGuard,
    standalonePreflight,
    belongsToHandoff,
    isOtherSpeedRound,
    recoverOtherSpeedRound,
  ].map(fn => fn.toString().split('\n').map(line => line ? '  ' + line : line).join('\n')).join('\n\n') + '\n\n' +
    '  const helperRegistry = createHelperRegistry();\n\n' +
    '  const accountTabs = ownedAccountTabs();\n\n' +
    '  const readPeerActivity = installStandaloneGuard();\n\n' +
    '  function mountHelpers() {\n' +
    '    if (helperRegistry.size()) return;\n' +
    '    if (location.pathname !== \'/overall-prom\' && location.pathname !== \'/overall-prom/detail\') {\n' +
    "      throw new Error('请先打开乘方计划列表或详情页');\n" +
    '    }\n' +
    '    const style = document.createElement(\'style\');\n' +
    "    style.id = 'qc-bundled-visibility';\n" +
    "    style.textContent = Object.values(HELPERS).map(({root}) => 'html:has(#' + root + ') #' + root + '-bundled{display:none!important}').join('\\n');\n" +
    '    document.documentElement.appendChild(style);\n' +
    scripts.map(helper => packageHelper(directory, helper, android)).join('\n\n') + '\n' +
    (android ? '    placeAndroidPanels();\n' : '') +
    '  }\n\n' +
    '  function helperStatus(name) {\n' +
    '    return helperRegistry.read(name);\n' +
    '  }\n\n' +
    '  async function waitHelper(name) {\n' +
    '    checkStop();\n' +
    '    mountHelpers();\n' +
    '    const status = helperStatus(name);\n' +
    "    if (!status) throw new Error(HELPERS[name].label + '初始化失败，请查看该助手面板');\n" +
    '    return status;\n' +
    '  }\n');
  text = replaceOnce(text,
    "    const helper = helperStates.get(name);\n    if (!helperStatus(name)) throw new Error('助手状态过期，请重试本步');\n    if (helper.st.busy || helper.st.lastCmd?.state === 'running')",
    "    const helper = helperStatus(name);\n    if (!helper) throw new Error('助手尚未初始化');\n    if (helper.busy || helper.lastCmd?.state === 'running')");
  text = replaceOnce(text,
    "    window.postMessage({ channel: CHANNEL, scope: SCOPE, type: 'command', name, id, cmd, args: args || {} }, helper.source);\n    return { id, source: helper.source };",
    '    helperRegistry.dispatch(name, id, cmd, args || {});\n    return id;');
  text = replaceOnce(text, '    const { id, source } = sendCommand(name, cmd, args, checkpoint);',
    '    const id = sendCommand(name, cmd, args, checkpoint);');
  text = replaceOnce(text, 'st && helperStates.get(name)?.source === source && st.lastCmd?.id === id', 'st?.lastCmd?.id === id');
  text = replaceOnce(text, '          const result = await STEPS[step.kind](step);',
    '          if (!await standalonePreflight(step)) break;\n          const result = await STEPS[step.kind](step);');
  text = replaceOnce(text, '        if (takeOver && run.tab !== TAB) {',
    '        if (takeOver && run.tab !== TAB) {\n          if (!belongsToHandoff(run)) return;');
  text = replaceOnce(text, "          run.tab = TAB;\n          runLog(run, '在当前千川标签页接管流程');",
    "          run.tab = TAB;\n          delete run.handoff;\n          runLog(run, '在当前千川标签页接管流程');");
  text = replaceOnce(text, 'if (!run.tab && Date.now() < run.claimUntil && urlAccount() === run.accountId && TAB) {',
    'if (!run.tab && Date.now() < run.claimUntil && urlAccount() === (run.steps[run.idx]?.accountId || run.accountId) && TAB && belongsToHandoff(run)) {');
  text = replaceOnce(text, "  function claimRunIfMine() {\n    const run = loadRun();",
    "  function claimRunIfMine() {\n" +
    "    if (location.origin !== QC || !TAB) return;\n" +
    "    recoverOtherSpeedRound(loadRun());\n" +
    "    const run = loadRun();");
  text = replaceOnce(text, '          run.idx++;\n          saveRun(run);',
    "          run.idx++;\n" +
    "          const next = run.steps[run.idx];\n" +
    "          if (cur.kind === 'finish' && next?.kind === 'enter' && cur.accountId !== next.accountId) {\n" +
    "            queueAccountTab(run, next.accountId);\n" +
    "            saveRun(run);\n" +
    "            accountTabs.sync();\n" +
    "            break;\n" +
    "          }\n" +
    "          saveRun(run);");
  text = replaceOnce(text, '        return await speedResult(recovered, target);',
    "        if (matchingTarget(recovered.run, target) && recovered.run.status === 'needs_review' && recovered.run.pending) {\n" +
    "          const result = await helperCall('speed', 'recheckFirst', target, 5 * 60000);\n" +
    "          return await speedResult(result.status, target);\n" +
    "        }\n" +
    "        if (!matchingTarget(recovered.run, target) || !recovered.run.retryablePreflight) return await speedResult(recovered, target);\n" +
    "        log('上次在首轮提交前核对任务列表时停止，重新核对后从计划列表继续');\n" +
    "        patchStep({ sub: '' });");
  text = replaceOnce(text, '    const id = sendCommand(name, cmd, args, checkpoint);\n    const end =',
    "    const id = sendCommand(name, cmd, args, checkpoint);\n    let lastPhase = '';\n    const end =");
  text = replaceOnce(text, "      if (st?.lastCmd?.id === id && st.lastCmd.state !== 'running') {",
    "      if (name === 'speed' && ['startFirst', 'recheckFirst'].includes(cmd) && st?.phase && st.phase !== lastPhase) {\n" +
    "        lastPhase = st.phase;\n        setPhase('调速助手：' + lastPhase);\n      }\n" +
    "      if (st?.lastCmd?.id === id && st.lastCmd.state !== 'running') {");
  text = replaceRange(text, "      const st = await waitHelper('speed');", "    async gov(step) {",
    "      const st = await waitHelper('speed');\n" +
    "      const activeLocal = ['scheduled', 'submitting', 'needs_review'].includes(st.run?.status);\n" +
    "      const skipSpeed = async note => {\n" +
    "        await closeHelper('speed');\n" +
    "        return { skipped: true, note: note + '，跳过调速首轮' };\n" +
    "      };\n" +
    "      if (activeLocal && st.run.accountId === target.accountId && st.run.planId === target.planId &&\n" +
    "          st.run.orchestrationId !== target.orchestrationId) {\n" +
    "        return await skipSpeed('该计划已有调速运行或待核对轮次');\n" +
    "      }\n" +
    "      if (st.busy || activeLocal) {\n" +
    "        throw new Error('调速助手有运行中或待核对的其他轮次：' + st.phase);\n" +
    "      }\n" +
    "      await helperCall('speed', 'lock', target, 15000);\n" +
    "      const checkExisting = async () => {\n" +
    "        const { result } = await helperCall('speed', 'inspectActive', target, 5 * 60000);\n" +
    "        if (result.conflict) return await skipSpeed(result.conflict);\n" +
    "        if (result.taskId) return await skipSpeed('已有在投一键调速任务 ' + result.taskId);\n" +
    "        return null;\n" +
    "      };\n" +
    "      const existing = await checkExisting();\n" +
    "      if (existing) return existing;\n" +
    "      if (isDry()) {\n" +
    "        const { result } = await helperCall('speed', 'inspect', {}, 10000);\n" +
    "        await closeHelper('speed');\n" +
    "        return { note: '演练：首轮预算 ' + (result.budgetCents / 100) + ' 元，时长 ' + result.hours + ' 小时' };\n" +
    "      }\n" +
    "      const peers = readPeerActivity ? await readPeerActivity(step.accountId) : [];\n" +
    "      if (peers.includes('speed')) {\n" +
    "        const appeared = await checkExisting();\n" +
    "        if (appeared) return appeared;\n" +
    "        throw new Error('独立调速助手正在提交或核对，暂未查到在投任务，保留本步');\n" +
    "      }\n" +
    "      let res;\n" +
    "      try { res = await helperCall('speed', 'startFirst', target, 15 * 60000, { sub: 'started' }); }\n" +
    "      catch (error) {\n" +
    "        if (isOtherSpeedRound(error.message)) {\n" +
    "          patchStep({ sub: '' });\n" +
    "          return await skipSpeed('其他标签页已有该计划的调速轮次，保留原轮次');\n" +
    "        }\n" +
    "        throw error;\n" +
    "      }\n" +
    "      return await speedResult(res.status, target);\n" +
    "    },\n\n");
  text = replaceOnce(text, "        const restored = await waitHelper('chase');",
    "        let restored = await waitHelper('chase');");
  text = replaceOnce(text, "          await helperCall('chase', 'lock', target, 60000);\n        }\n        return await monitorChase(target);",
    "          await helperCall('chase', 'lock', target, 60000);\n" +
    "          restored = helperStatus('chase');\n" +
    "        }\n" +
    "        const last = restored?.lastRun;\n" +
    "        if (!restored?.busy && !restored?.refreshing && !restored?.refreshPending && !restored?.checkpoint &&\n" +
    "            matchingTarget(last, target) && last.recheckable) {\n" +
    "          log('从断点只读核查原追投轮次');\n" +
    "          const { result } = await helperCall('chase', 'recheckRound', { ...target, runId: last.id }, 5 * 60000);\n" +
    "          if (!matchingTarget(result, target) || result.status !== 'verified' || result.pending) {\n" +
    "            throw new Error('原追投轮次尚未全部核对');\n" +
    "          }\n" +
    "          await closeHelper('chase');\n" +
    "          return { note: '断点核查通过，已确认原轮次 ' + result.verified + '/' + result.groups + ' 组' };\n" +
    "        }\n" +
    "        return await monitorChase(target);");
  text = replaceOnce(text, 'id="retry">检查并继续</button>', 'id="retry">从断点继续</button>');
  text = replaceOnce(text, 'id="skip">跳过本步继续</button>', 'id="skip">跳过本步，继续后续</button>');
  text = replaceOnce(text, '先在千川页面人工核对/处理，再点“重试本步”。重试会在当前标签页继续。',
    '在原千川标签页继续本轮。已经提交的步骤会先检查原记录。');
  text = replaceOnce(text, "      step.status = 'pending'; step.note = '';",
    "      if (step.kind === 'speed' && run.error?.reason?.includes('启动失败：该计划今天已有其他标签页的运行或待核对轮次')) step.sub = '';\n" +
    "      step.status = 'pending'; step.note = '';");
  text = replaceOnce(text, "run.phase = '检查并继续：' + step.title;", "run.phase = '从断点继续：' + step.title;");
  text = replaceOnce(text, "runLog(run, '用户点击“重试本步”');", "runLog(run, '用户点击「从断点继续」');");
  text = replaceOnce(text, "return { note: r.reason || '首轮已核对' };",
    "return { skipped: !!r.existingTaskId, note: r.reason || '首轮已核对' };");
  text = replaceOnce(text, "          cur.status = 'done';",
    "          cur.status = result?.skipped ? 'skipped' : 'done';");
  text = replaceOnce(text, "          runLog(run, '完成：' + cur.title",
    "          runLog(run, (result?.skipped ? '跳过：' : '完成：') + cur.title");
  text = replaceOnce(text, "return { note: (isDry() ? '演练：' : '') + '符合条件 ' + pv.count + ' 条' + pageNote };",
    "return { skipped: pv.count === 0, note: (isDry() ? '演练：' : '') +\n" +
    "          (pv.total === 0 ? '当前计划没有素材追投任务' : '符合条件 ' + pv.count + ' 条' + pageNote) };");
  text = replaceOnce(text, "return { note: '已继续本页并完成剩余 ' + result.count + ' 条' };",
    "return { note: '已继续本页并完成剩余 ' + result.count + ' 条' +\n" +
    "          (result.skippedIds?.length ? '，原页已找不到 ' + result.skippedIds.length + ' 条' : '') };");
  text = replaceOnce(text, "return { note: '已执行 ' + result.count + ' 条：' + (result.ids || []).join(', ') + pageNote };",
    "return { note: '已执行 ' + result.count + ' 条' + (result.ids?.length ? '：' + result.ids.join(', ') : '') +\n" +
    "        (result.skippedIds?.length ? '，原页已找不到 ' + result.skippedIds.length + ' 条' : '') + pageNote };");
  text = replaceOnce(text, "last.status === 'verified' || last.status === 'stopped_without_submit'",
    "last.status === 'verified' || (last.status === 'stopped_without_submit' && last.groups === 0 && !st.checkpoint)");
  text = replaceOnce(text, "return { note: last.status === 'verified'",
    "return { skipped: last.status === 'stopped_without_submit', note: last.status === 'verified'");
  text = replaceRange(text, "    if (!run || status === 'done' || status === 'stopped') {", "    } else if (status === 'running') {",
    [
      "    if (!run || status === 'done' || status === 'stopped') {",
      '      const available = buildSteps();',
      '      const selected = available[ui.startIdx];',
      '      const options = FLOW.map((account, index) => {',
      '        const entries = available.flatMap((step, i) => step.accountId === account.accountId ? [',
      '          `<option value="${i}" ${ui.startIdx === i ? \'selected\' : \'\'}>${esc(step.code + \' \' + step.title)}</option>`',
      '        ] : []);',
      '        return `<optgroup label="户 ${index + 1} · ${esc(account.accountId)}">${entries.join(\'\')}</optgroup>`;',
      "      }).join('');",
      "      const here = onQc && selected.accountId === urlAccount();",
      "      const startId = onQc ? 'start-here' : 'start-ark';",
      '      actions = `<div class="card"><label class="eyebrow" for="start-from">选择起始步骤</label>',
      '        <select id="start-from">${options}</select>',
      '        <div class="muted">${here ? \'从当前标签页开始\' : \'将在新标签页打开千川户 \' + esc(selected.accountId)}，并按顺序继续后续步骤。</div>',
      '        <label class="dry"><input type="checkbox" id="dry" ${ui.dry ? \'checked\' : \'\'}> 演练模式：只跳转、锁定、检查本页</label>',
      '        ${ui.confirm ? `<div class="warn">${ui.dry ? \'演练\' : \'正式运行\'}，从 ${esc(selected.code + \' \' + selected.title)} 开始。${ui.dry ? \'\' : \'后续可能执行删除、加预算、调速或追投提交。\'}确认开始？</div>',
      '          <div class="row"><button class="btn" id="cancel-start">取消</button><button class="btn primary" id="confirm-start">确认开始</button></div>`',
      '          : `<div class="row"><button class="btn primary" id="${startId}">从所选步骤开始</button></div>`}</div>`;',
      '',
    ].join('\n'));
  text = replaceOnce(text, "    const run = newRun(ui.startIdx, TAB, ui.dry);",
    "    const run = newRun(ui.startIdx, TAB, ui.dry);\n" +
    "    if (urlAccount() !== run.accountId) { startFromArk(); return; }\n" +
    "    run.tabLauncher = TAB;");
  text = replaceOnce(text, "    const run = newRun(0, '', ui.dry);",
    "    const run = newRun(ui.startIdx, '', ui.dry);");
  text = replaceOnce(text, " + '从巨量方舟启动；打开千川户 ' + run.accountId);",
    " + '从第 ' + run.steps[run.idx].code + ' 步启动，打开千川户 ' + run.accountId);");
  text = replaceRange(text, "    run.phase = '已打开新标签页，等待千川页面接管';", "\n  }\n\n  render();",
    "    queueAccountTab(run, run.accountId);\n    saveRun(run);\n    accountTabs.sync();");
  text = replaceOnce(text, "    } else if (status === 'error') {",
    "    } else if (status === 'error' && run.tabTransfer) {\n" +
    '      actions = `<div class="row">${!onQc || run.tabLauncher === TAB ? \'<button class="btn primary" id="retry-transfer">继续打开账户</button>\' : \'\'}<button class="btn danger" id="abandon">结束本次运行</button></div>`;\n' +
    "    } else if (status === 'error') {");
  text = replaceOnce(text, "    if ($('retry')) $('retry').onclick = event => {",
    "    if ($('retry-transfer')) $('retry-transfer').onclick = event => {\n" +
    "      if (!event.isTrusted) return;\n" +
    "      const run = loadRun();\n" +
    "      if (run?.status !== 'error' || !run.tabTransfer || (location.origin === QC && run.tabLauncher !== TAB)) return;\n" +
    "      const ticket = run.tabTransfer.previousTicket;\n" +
    "      if (ticket && !accountTabs.canClose(run, ticket)) {\n" +
    "        if (!confirm('请先关闭原工作标签页，再确认继续打开账户。')) return;\n" +
    "        run.tabTransfer.previousTicket = '';\n" +
    "      }\n" +
    "      run.tabLauncher = TAB;\n" +
    "      run.status = 'running'; run.error = null;\n" +
    "      saveRun(run);\n" +
    "      accountTabs.sync();\n" +
    "    };\n" +
    "    if ($('retry')) $('retry').onclick = event => {");
  text = replaceOnce(text, "      if (!confirm('确认已经处理第 ' + step.code + ' 步，再继续后面的步骤？')) return;",
    "      if (step.kind === 'finish' || step.kind === 'enter' || run.tabTransfer) { alert('请先确认账户或页面后，从断点继续'); return; }\n" +
    "      if (step.accountId && urlAccount() !== step.accountId) { alert('请在本步对应的千川账户继续'); return; }\n" +
    "      if (!confirm('确认已经处理第 ' + step.code + ' 步，再继续后面的步骤？')) return;");
  text = replaceOnce(text, "  // 其他标签页修改了运行记录时刷新界面\n",
    "  // 启动页管理本轮工作标签页，运行报告保存在脚本存储中。\n" +
    "  if (typeof GM_addValueChangeListener === 'function') {\n" +
    "    GM_addValueChangeListener(RUN_KEY, () => accountTabs.sync());\n" +
    "  }\n" +
    "  accountTabs.sync();\n");
  text = replaceOnce(text, "  setInterval(() => {\n    const run = loadRun();\n    const sig",
    "  setInterval(() => {\n    accountTabs.sync();\n    const run = loadRun();\n" +
    "    if (run?.status === 'running' && !run.tab) claimRunIfMine();\n" +
    "    const sig");
  if (/tampermonkey:message|tampermonkey:self|channelReady|installQcAuto/.test(text)) {
    throw new Error('Experimental message channel is still present in the stable build');
  }
  text = adaptChaseReviewController(adaptPopupRefreshFirst(adaptSpeedRecovery(text)));
  text = replaceOnce(text, "return s && !s.busy && s.run?.status !== 'submitting' ? s : null;",
    "return s && !s.busy && s.run?.status !== 'submitting' && !(matchingTarget(s.run, target) && s.run.popupRecovery) ? s : null;");
  text = replaceOnce(text, "      if (st?.lastCmd?.id === id && st.lastCmd.state !== 'running') {",
    "      if (st?.lastCmd?.id === id && st.lastCmd.state !== 'running' && !(name === 'speed' && st.reloading)) {");
  return android ? adaptAndroid(adaptAndroidChaseFlow(text)) :
    adaptWindowsGovernor(adaptWindowsChaseRecovery(text));
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const android = args.includes('--android');
  const input = args.find(arg => arg !== '--android');
  const directory = input ? path.resolve(input) : __dirname;
  const output = path.join(directory, android ? 'qianchuan-orchestrator-stable-android.user.js' :
    'qianchuan-orchestrator-stable-windows.user.js');
  fs.writeFileSync(output, build(directory, { android }));
  console.log(output);
}

module.exports = { build, createHelperRegistry };
