// ==UserScript==
// @name         千川总控（一键串联调速/调控/追投）
// @namespace    local.qianchuan.orchestrator
// @version      0.2.0
// @description  从巨量方舟一键进入指定千川户，按固定顺序调用调速助手、调控助手、追投助手；断点续跑；出错时报告停在哪一步
// @match        https://agent.oceanengine.com/*
// @match        https://qianchuan.jinritemai.com/*
// @run-at       document-idle
// @sandbox      DOM
// @noframes
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_openInTab
// @grant        GM_setClipboard
// ==/UserScript==

(function () {
  'use strict';
  if (window.top !== window.self || document.getElementById('qc-orchestrator-root')) return;

  // ======================= 流程配置（只改这里） =======================
  // 每个千川户：直播计划 ID（步骤 1–3），商品自选计划 ID 按执行顺序排列（步骤 4–7）。
  const FLOW = [
    {
      accountId: '1835686976036939',
      livePlanId: '1837421927864619',
      productPlanIds: ['1874562792641564', '1867759385277658', '1852467269069907']
    }
  ];
  // ===================================================================

  const VERSION = '0.2.0';
  const RUN_KEY = 'qc-orch-run-v2';
  const LAUNCHER_KEY = 'qc-orch-launcher-v1';
  const TAB_KEY = 'qc-orch-tab-v2';
  const CHANNEL = 'qc-orchestrator-v2';
  const SCOPE = String(performance.timeOrigin);
  const QC = 'https://qianchuan.jinritemai.com';
  const HELPERS = {
    speed: { root: 'qc-live-speed-scheduler-root', label: '调速助手', minVersion: '1.3.1' },
    governor: { root: 'qc-task-governor-root', label: '调控助手', minVersion: '0.2.1' },
    chase: { root: 'qc-chase-helper-root', label: '追投助手', minVersion: '0.5.1' }
  };
  const CHASE_MAX_MINUTES = 120;
  const CHASE_MAX_RESUMES = 3;
  const GOV_MAX_RESUMES = 2;
  let currentExecution = null;

  let TAB = '';
  try {
    TAB = sessionStorage.getItem(TAB_KEY) || '';
    if (!TAB) {
      TAB = 'tab-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      sessionStorage.setItem(TAB_KEY, TAB);
    }
  } catch (_) { TAB = ''; }

  // ----------------------------- 通用工具 -----------------------------
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const text = el => (el && el.innerText || '').trim().replace(/\s+/g, ' ');
  function visible(el) {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect(), s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.display !== 'none' && s.visibility !== 'hidden';
  }
  const clock = (ms = Date.now()) => new Date(ms).toLocaleTimeString('zh-CN', { hour12: false, timeZone: 'Asia/Shanghai' });
  const stamp = (ms = Date.now()) => new Date(ms).toLocaleString('zh-CN', { hour12: false, timeZone: 'Asia/Shanghai' });
  const urlAccount = () => new URL(location.href).searchParams.get('aavid') || '';
  const hashParam = name => new URLSearchParams(location.hash.replace(/^#\??/, '')).get(name) || '';
  const qcPlanUrl = (accountId, marGoal) =>
    QC + '/overall-prom?aavid=' + accountId + '&campaignType=1&uniTab=ad#?marGoal=' + marGoal;

  class StopRequested extends Error {}

  function loadRun() { return GM_getValue(RUN_KEY, null); }
  function saveRun(run) { GM_setValue(RUN_KEY, run); render(); }

  // ----------------------------- 流程定义 -----------------------------
  function buildSteps() {
    const steps = [];
    FLOW.forEach((acc, a) => {
      const pre = FLOW.length > 1 ? '户' + (a + 1) + '-' : '';
      const base = { accountId: acc.accountId };
      steps.push({ ...base, code: pre + '0', kind: 'enter', title: '进入千川户 ' + acc.accountId + '，关闭弹窗' });
      if (acc.livePlanId) {
        const live = { ...base, planId: acc.livePlanId, mode: 'live' };
        steps.push({ ...live, code: pre + '1', kind: 'speed', title: '直播：调速助手锁定计划并启动首轮' });
        steps.push({ ...live, code: pre + '2.1', kind: 'gov', action: 'live-delete', title: '直播：调控助手 低ROI批量删除' });
        steps.push({ ...live, code: pre + '2.2', kind: 'gov', action: 'live-budget', title: '直播：调控助手 高ROI追加预算' });
        steps.push({ ...live, code: pre + '3', kind: 'chase', title: '直播：追投助手 开始追投并提交' });
      }
      acc.productPlanIds.forEach((planId, i) => {
        const p = { ...base, planId, mode: 'product' };
        const govCode = i === 0 ? '4' : (i + 5) + '.1';
        const chaseCode = i === 0 ? '5' : (i + 5) + '.2';
        steps.push({ ...p, code: pre + govCode, kind: 'gov', action: 'product-delete',
          title: '商品计划 ' + planId + '：调控助手 低ROI删除' });
        steps.push({ ...p, code: pre + chaseCode, kind: 'chase', title: '商品计划 ' + planId + '：追投助手 开始追投并提交' });
      });
    });
    steps.push({ code: '完成', kind: 'finish', title: '关闭助手界面，汇总结果' });
    return steps.map(s => ({ ...s, status: 'pending', note: '', sub: '' }));
  }

  function newRun(startIdx, tab, dryRun) {
    const steps = buildSteps();
    steps.forEach((s, i) => { if (i < startIdx) { s.status = 'skipped'; s.note = '手动从后面的步骤开始'; } });
    return {
      id: crypto.randomUUID(), version: VERSION, createdAt: Date.now(),
      status: 'running', tab: tab || '', claimUntil: Date.now() + 3 * 60 * 1000,
      accountId: steps[startIdx]?.accountId || FLOW[0].accountId,
      idx: startIdx, steps, logs: [], error: null, phase: '准备开始', dryRun: !!dryRun
    };
  }

  function runLog(run, message) {
    const step = run.steps[run.idx];
    run.logs.push(clock() + '  [' + (step ? step.code : '-') + '] ' + message);
    run.logs = run.logs.slice(-400);
  }

  // 运行中的日志/状态写入（每次都重新读取，避免覆盖用户在其他页面点的“停止”）
  function log(message) {
    const run = loadRun();
    if (!run) return;
    runLog(run, message);
    saveRun(run);
  }
  function setPhase(message) {
    const run = loadRun();
    if (!run) return;
    run.phase = message;
    saveRun(run);
  }
  function checkStop() {
    const run = loadRun();
    if (!run || run.status !== 'running' || run.tab !== TAB ||
        (currentExecution && (run.id !== currentExecution.id || run.idx !== currentExecution.idx))) {
      throw new StopRequested('总控已停止或切换到其他步骤');
    }
    return run;
  }
  function isDry() { return checkStop().dryRun !== false; }
  function patchStep(patch) {
    const run = checkStop();
    Object.assign(run.steps[run.idx], patch);
    saveRun(run);
    return run.steps[run.idx];
  }

  // ----------------------------- 弹窗处理 -----------------------------
  function byText(root, texts) {
    const matches = Array.from(root.querySelectorAll('button, [role="button"]'))
      .filter(el => visible(el) && texts.includes(text(el)));
    return matches.length === 1 ? matches[0] : null;
  }
  const KNOWN_POPUPS = [
    { name: '星选素材已支持AIGC混剪',
      match: el => el.matches('.star-aigc-montage-modal') || /星选素材已支持\s*AIGC\s*混剪/.test(text(el)),
      close: el => byText(el, ['我知道了']) },
    { name: '投放千川星选素材推广',
      match: el => el.matches('.overall-star-material-guide-modal-wrap') || /投放千川星选素材\s*补充优质素材/.test(text(el)),
      close: el => el.querySelector('iconpark-icon.close') },
    { name: '乘方能力推广',
      match: el => el.matches('.overall-release-modal-v2-wrap'),
      close: el => el.querySelector('button.close-button') },
    { name: '联盟合作达人自动投推广',
      match: el => /开启联盟合作达人自动投/.test(text(el)),
      close: el => el.querySelector('.tools-vmok-plugin-modal__close-icon') }
  ];
  function popupCandidates() {
    const drawer = document.querySelector('.ad-detail-wrapper');
    const all = Array.from(document.querySelectorAll(
      '.tools-vmok-plugin-modal__wrap, .main-vmok-plugin-modal__wrap, .shepherd-element, [role="alertdialog"], [role="dialog"][aria-modal="true"], .star-aigc-montage-modal, .overall-star-material-guide-modal-wrap, .overall-release-modal-v2-wrap'))
      .filter(visible)
      .filter(el => !(drawer && el.contains(drawer)) && !el.closest('.aurora-qc-drawer'));
    return all.filter(el => !all.some(other => other !== el && other.contains(el) && KNOWN_POPUPS.some(k => k.match(other))));
  }
  function clickPopupControl(control) {
    control.click();
  }
  // 后台巡检：只关闭登记过的推广弹窗；助手执行中也可以运行（这些弹窗与助手的确认框无关）
  function dismissKnownPopups() {
    checkStop();
    let closed = 0;
    for (const el of popupCandidates()) {
      if (/验证码|滑块验证|登录失效|权限不足|访问受限|平台风控|确认删除|确定删除/.test(text(el))) continue;
      const known = KNOWN_POPUPS.find(k => { try { return k.match(el); } catch (_) { return false; } });
      if (!known) continue;
      const control = known.close(el);
      if (!visible(control)) continue;
      clickPopupControl(control);
      closed++;
      log('关闭弹窗：' + known.name);
    }
    return closed;
  }
  // 仅处理已识别的推广弹窗。保留未知弹窗供用户检查。
  async function clearPopups() {
    for (let round = 0; round < 8; round++) {
      await sleep(round ? 900 : 300);
      if (dismissKnownPopups()) continue;
      const popup = popupCandidates()[0];
      if (popup) throw new Error('千川弹窗需要处理：「' + (text(popup).slice(0, 160) || String(popup.className)) + '」');
      if (round >= 1) return;
    }
    throw new Error('千川弹窗持续出现，已停止');
  }

  // ----------------------------- 安全点击 -----------------------------
  // 总控自己只点导航类元素；涉及开关、编辑、删除、出价、预算、提交等文字的元素一律拒绝。
  const FORBIDDEN_TEXT = /编辑|删除|暂停|启用|开启|关闭投放|切换为全域|出价|预算|复制|新建|发布|提交|确定|确认|去设置|立即|投放乘方/;
  async function safeClick(el, label) {
    checkStop();
    await clearPopups();
    if (!el || !visible(el)) throw new Error(label + '：元素不存在或不可见');
    if (el.closest('[role="switch"], .aurora-qc-switch, button[class*="switch"], [class*="-switch-"]')) throw new Error(label + '：目标位于开关控件内，已拒绝点击');
    const words = text(el);
    if (words && FORBIDDEN_TEXT.test(words)) throw new Error(label + '：目标文字「' + words.slice(0, 30) + '」属于禁止点击范围');
    setPhase('点击：' + label);
    await sleep(200);
    checkStop();
    if (!visible(el)) throw new Error(label + '：点击前元素消失');
    el.click();
    await sleep(600);
  }
  async function waitFor(check, label, timeout = 20000) {
    const end = Date.now() + timeout;
    let lastError = '';
    while (Date.now() < end) {
      checkStop();
      dismissKnownPopups();
      try {
        const value = check();
        if (value) return value;
      } catch (error) { lastError = error.message; }
      await sleep(350);
    }
    throw new Error('等待超时：' + label + (lastError ? '（' + lastError + '）' : ''));
  }

  async function quickWait(check, timeout) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      try { const v = check(); if (v) return v; } catch (_) { /* 页面加载中 */ }
      await sleep(300);
    }
    return null;
  }
  // 刷新或跳转后先等页面主体加载完，避免把“还没加载出来”误判成“不在目标页面”
  async function waitPageSettled() {
    await quickWait(() => document.readyState === 'complete' && document.querySelector('.account-info-box') &&
      (drawerEl() || document.querySelector('tr[data-row-key]') || location.pathname === '/home'), 25000);
    await sleep(1200);
  }

  // ----------------------------- 页面导航 -----------------------------
  function drawerEl() { return Array.from(document.querySelectorAll('.ad-detail-wrapper')).find(visible) || null; }
  function topTab(name) {
    return Array.from(document.querySelectorAll('[role="tab"]'))
      .find(t => visible(t) && text(t) === name && !t.closest('.ad-detail-wrapper')) || null;
  }
  function accountShown(accountId) {
    const box = document.querySelector('.account-info-box');
    return !!box && new RegExp('ID[：:]\\s*' + accountId + '(?!\\d)').test(text(box));
  }
  async function hardNavigate(url, label) {
    checkStop();
    const target = new URL(url);
    log('打开页面：' + label);
    setPhase('打开页面：' + label);
    location.assign(url);
    const targetHash = new URLSearchParams(target.hash.replace(/^#\??/, ''));
    await waitFor(() => location.pathname === target.pathname && urlAccount() === target.searchParams.get('aavid') &&
      [...targetHash].every(([key, value]) => hashParam(key) === value), label, 10000);
  }
  async function ensureAccount(accountId) {
    if (urlAccount() !== accountId) await hardNavigate(qcPlanUrl(accountId, 2), '千川户 ' + accountId + ' 乘方直播');
    await waitFor(() => accountShown(accountId), '账户信息显示 ' + accountId, 30000);
  }
  async function closeDrawer() {
    const d = drawerEl();
    if (!d) return;
    const drawer = d.closest('.aurora-qc-drawer');
    if (!drawer) return; // 直播计划是独立详情页，不是抽屉
    const controls = [...drawer.querySelectorAll('[role="button"] > iconpark-icon[data-auto-id="qc-icon"][name="oc-icon-close"]')]
      .filter(visible);
    if (controls.length !== 1) throw new Error('找不到唯一的计划侧边栏关闭按钮');
    await safeClick(controls[0].parentElement, '关闭计划侧边栏');
    await waitFor(() => !drawerEl(), '计划侧边栏关闭', 10000);
  }
  async function leaveLiveDetail() {
    if (location.pathname !== '/overall-prom/detail') return;
    const d = drawerEl();
    const back = d && Array.from(d.querySelectorAll('button[class*="liveRoomLink-"]')).find(visible);
    if (!back) throw new Error('找不到直播详情页的“推直播间”返回按钮');
    await safeClick(back, '返回直播计划列表');
    await waitFor(() => location.pathname === '/overall-prom', '返回计划列表', 15000);
  }
  async function ensureOverall(accountId, marGoal) {
    await ensureAccount(accountId);
    await leaveLiveDetail();
    if (location.pathname !== '/overall-prom') {
      await hardNavigate(qcPlanUrl(accountId, marGoal), '乘方' + (marGoal === 2 ? '直播' : '商品'));
    }
    await closeDrawer();
    const name = marGoal === 2 ? '直播' : '商品';
    const tab = await waitFor(() => topTab(name), '乘方“' + name + '”标签', 20000);
    if (tab.getAttribute('aria-selected') !== 'true') {
      await safeClick(tab, '乘方“' + name + '”标签');
      await waitFor(() => topTab(name)?.getAttribute('aria-selected') === 'true' && hashParam('marGoal') === String(marGoal),
        '切换到' + name, 15000);
    }
  }
  function planRow(planId) {
    const rows = Array.from(document.querySelectorAll('tr[data-row-key="' + planId + '"]')).filter(visible);
    return rows.length === 1 ? rows[0] : null;
  }
  async function findPlanRow(planId) {
    if (planRow(planId)) return planRow(planId);
    const search = await quickWait(() => Array.from(document.querySelectorAll(
      'input[placeholder="输入计划名称/ID后回车搜索"], input[placeholder="请输入计划ID"]'))
      .find(visible), 4000);
    if (search) {
      const url = new URL(location.href);
      const params = new URLSearchParams(url.hash.replace(/^#\??/, ''));
      if (params.get('searchValue') !== planId) {
        params.set('searchValue', planId);
        params.set('searchOption', '1');
        params.set('page', '1');
        url.hash = '?' + params.toString();
        await hardNavigate(url.href, '在计划列表按 ID 筛选 ' + planId);
      }
    }
    return await waitFor(() => planRow(planId), '计划 ' + planId + ' 出现在指定列表', 25000);
  }
  async function ensureLiveList(accountId, planId) {
    await ensureOverall(accountId, 2);
    await findPlanRow(planId);
  }
  function liveDetailReady(planId) {
    const d = drawerEl();
    return location.pathname === '/overall-prom/detail' && new URL(location.href).searchParams.get('adId') === planId &&
      d && new RegExp('计划\\s*ID[：:]\\s*' + planId + '(?!\\d)').test(text(d)) ? d : null;
  }
  async function openLiveDetail(accountId, planId) {
    await ensureAccount(accountId);
    if (await quickWait(() => liveDetailReady(planId), 4000)) return;
    await ensureLiveList(accountId, planId);
    const link = await waitFor(() => {
      const el = planRow(planId)?.querySelector('.aurora-qc-promotion-live-adinfo-material');
      return el && visible(el) && /素材/.test(text(el)) ? el : null;
    }, '直播计划行里的“素材 >”入口', 25000);
    await safeClick(link, '直播计划 ' + planId + ' 的“素材 >”');
    await waitFor(() => liveDetailReady(planId), '直播计划详情页', 25000);
  }
  function productTabsReady() {
    const plan = Array.from(document.querySelectorAll('[role="tab"][id$="-tab-plan"]')).find(visible);
    const self = Array.from(document.querySelectorAll('label')).find(l => visible(l) && text(l) === '商品自选');
    return topTab('商品')?.getAttribute('aria-selected') === 'true' && plan?.getAttribute('aria-selected') === 'true' &&
      !!self?.querySelector('input[type="radio"]')?.checked;
  }
  async function ensureProductList(accountId) {
    await ensureOverall(accountId, 1);
    const plan = await waitFor(() => Array.from(document.querySelectorAll('[role="tab"][id$="-tab-plan"]')).find(visible),
      '“计划视图”标签', 20000);
    if (plan.getAttribute('aria-selected') !== 'true') {
      await safeClick(plan, '“计划视图”标签');
      await waitFor(() => plan.getAttribute('aria-selected') === 'true', '切换到计划视图', 15000);
    }
    const self = await waitFor(() => Array.from(document.querySelectorAll('label')).find(l => visible(l) && text(l) === '商品自选'),
      '“商品自选”选项', 15000);
    if (!self.querySelector('input[type="radio"]')?.checked) {
      await safeClick(self, '“商品自选”选项');
    }
    await waitFor(productTabsReady, '商品→计划视图→商品自选', 15000);
  }
  function productDrawerReady(planId) {
    const d = drawerEl();
    if (!d || !d.closest('.aurora-qc-drawer')) return null;
    const intro = text(d).slice(0, 400);
    return new URL(location.href).searchParams.get('adId') === planId &&
      new RegExp('ID[：:]\\s*' + planId + '(?!\\d)').test(intro) ? d : null;
  }
  async function openProductDrawer(accountId, planId) {
    await ensureAccount(accountId);
    if (await quickWait(() => productDrawerReady(planId) && productTabsReady(), 4000)) return;
    await ensureProductList(accountId);
    await findPlanRow(planId);
    // 切换标签后计划行可能先出现、行内链接稍后渲染，所以等链接本身出现
    const link = await waitFor(() => {
      const row = planRow(planId);
      if (!row) return null;
      const links = Array.from(row.querySelectorAll('span.aurora-qc-promotion-product-adinfo-arrow-name-title-text'))
        .filter(el => visible(el) && text(el) === '素材');
      if (links.length > 1) throw new Error('商品计划 ' + planId + ' 行内“素材 >”入口不唯一（' + links.length + ' 个）');
      return links[0] || null;
    }, '商品计划 ' + planId + ' 的“素材 >”入口', 25000);
    await safeClick(link, '商品计划 ' + planId + ' 的“素材 >”');
    await waitFor(() => productDrawerReady(planId), '商品计划 ' + planId + ' 侧边栏', 25000);
  }
  async function detailTab(name, label) {
    const d = drawerEl();
    if (!d) throw new Error('计划详情未打开');
    const find = () => {
      const tabs = [...(drawerEl()?.querySelectorAll('[role="tab"][id$="-tab-' + name + '"]') || [])]
        .filter(el => visible(el) && text(el) === label);
      return tabs.length === 1 ? tabs[0] : null;
    };
    const tab = await waitFor(find, '计划详情“' + label + '”标签');
    if (tab.getAttribute('aria-selected') !== 'true') {
      await safeClick(tab, '计划详情“' + label + '”标签');
      await waitFor(() => find()?.getAttribute('aria-selected') === 'true', '切换到“' + label + '”', 15000);
    }
  }
  async function detailRadio(label) {
    const find = () => {
      const options = [...(drawerEl()?.querySelectorAll('.main-vmok-plugin-oc-radio-group-item') || [])]
        .filter(el => visible(el) && text(el) === label);
      return options.length === 1 ? options[0] : null;
    };
    const option = await waitFor(find, '“' + label + '”选项', 20000);
    if (!option.className.includes('--checked')) {
      await safeClick(option, '“' + label + '”选项');
      await waitFor(() => find()?.className.includes('--checked'), '选中“' + label + '”', 15000);
    }
  }

  // ----------------------------- 调用各助手 -----------------------------
  const helperStates = new Map();
  const channelReady = (() => {
    const probe = crypto.randomUUID();
    let ready = false;
    const check = event => { if (event.data === probe) ready = true; };
    window.addEventListener('tampermonkey:message', check);
    try { window.postMessage(probe, 'tampermonkey:self'); } catch (_) { /* 油猴版本不支持 */ }
    window.removeEventListener('tampermonkey:message', check);
    return ready;
  })();
  window.addEventListener('tampermonkey:message', event => {
    const st = event.data;
    if (!st || st.channel !== CHANNEL || st.scope !== SCOPE || st.type !== 'status' || !Object.hasOwn(HELPERS, st.name) ||
        typeof event.source !== 'string' || !event.source.startsWith('tampermonkey:')) return;
    helperStates.set(st.name, { source: event.source, st, receivedAt: Date.now() });
  });
  function helperStatus(name) {
    const helper = helperStates.get(name);
    return helper && Date.now() - helper.receivedAt < 6000 ? helper.st : null;
  }
  async function waitHelper(name) {
    if (!channelReady) throw new Error('总控需要桌面 Tampermonkey 5.6 或以上的脚本通信功能');
    const h = HELPERS[name];
    const end = Date.now() + 30000;
    while (Date.now() < end) {
      checkStop();
      const st = helperStatus(name);
      if (st?.statusError) throw new Error(h.label + '读取状态失败：' + st.statusError);
      if (st) return st;
      window.postMessage({ channel: CHANNEL, scope: SCOPE, type: 'discover', name }, 'tampermonkey:*');
      await sleep(500);
    }
    if (document.getElementById(h.root)) {
      throw new Error(h.label + '版本过旧（缺少总控接口），请更新到 v' + h.minVersion + ' 或以上');
    }
    throw new Error('页面上没有检测到' + h.label + '，请确认油猴中已启用该脚本');
  }
  const MUTATING_COMMANDS = new Set(['startFirst', 'start', 'execute', 'resume']);
  function sendCommand(name, cmd, args, checkpoint) {
    const run = checkStop();
    const step = run.steps[run.idx];
    const helper = helperStates.get(name);
    if (!helperStatus(name)) throw new Error('助手状态过期，请重试本步');
    if (helper.st.busy || helper.st.lastCmd?.state === 'running') throw new Error(HELPERS[name].label + '正在执行');
    if (MUTATING_COMMANDS.has(cmd) && (run.dryRun !== false || !checkpoint || urlAccount() !== step.accountId ||
        !accountShown(step.accountId))) throw new Error('当前运行模式或页面身份不允许提交');
    const id = crypto.randomUUID();
    if (checkpoint) patchStep({ ...checkpoint, cmdId: id, cmdSentAt: Date.now() });
    window.postMessage({ channel: CHANNEL, scope: SCOPE, type: 'command', name, id, cmd, args: args || {} }, helper.source);
    return { id, source: helper.source };
  }
  async function helperCall(name, cmd, args, timeout = 60000, checkpoint = null) {
    await waitHelper(name);
    const label = HELPERS[name].label + '「' + cmd + '」';
    log('调用 ' + label + (args && Object.keys(args).length ? ' ' + JSON.stringify(args) : ''));
    const { id, source } = sendCommand(name, cmd, args, checkpoint);
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      checkStop();
      dismissKnownPopups();
      const st = helperStatus(name);
      if (st && helperStates.get(name)?.source === source && st.lastCmd?.id === id && st.lastCmd.state !== 'running') {
        if (st.lastCmd.state === 'error') {
          const err = new Error(HELPERS[name].label + '返回：' + st.lastCmd.error);
          err.helperPhase = st.phase;
          throw err;
        }
        return { result: st.lastCmd.result, status: st };
      }
      await sleep(400);
    }
    const st = helperStatus(name);
    const err = new Error(label + ' 超过 ' + Math.round(timeout / 60000) + ' 分钟未完成');
    err.helperPhase = st && st.phase;
    throw err;
  }
  async function closeHelper(name) {
    if (!helperStatus(name)) return;
    try { await helperCall(name, 'close', {}, 10000); }
    catch (error) { if (!(error instanceof StopRequested)) log('收起' + HELPERS[name].label + '失败：' + error.message); }
  }

  // ----------------------------- 各步骤 -----------------------------
  function operationContext(step) {
    return { accountId: step.accountId, planId: step.planId, orchestrationId: checkStop().id + ':' + step.code };
  }

  function matchingTarget(record, target) {
    return record?.accountId === target.accountId && record.planId === target.planId &&
      record.orchestrationId === target.orchestrationId;
  }

  const STEPS = {
    async enter(step) {
      await ensureAccount(step.accountId);
      await clearPopups();
      return { note: '已核对账户 ' + step.accountId };
    },

    async speed(step) {
      const target = operationContext(step);
      if (step.sub === 'started') {
        await waitHelper('speed');
        const recovered = await waitFor(() => {
          const s = helperStatus('speed');
          return s && !s.busy && s.run?.status !== 'submitting' ? s : null;
        }, '调速助手核对首轮', 15 * 60000);
        return await speedResult(recovered, target);
      }
      await ensureLiveList(step.accountId, step.planId);
      await clearPopups();
      const st = await waitHelper('speed');
      if (st.busy || ['scheduled', 'submitting', 'needs_review'].includes(st.run?.status)) {
        throw new Error('调速助手有运行中或待核对的轮次：' + st.phase);
      }
      await helperCall('speed', 'lock', target, 15000);
      if (isDry()) {
        const { result } = await helperCall('speed', 'inspect', {}, 10000);
        await closeHelper('speed');
        return { note: '演练：首轮预算 ' + (result.budgetCents / 100) + ' 元，时长 ' + result.hours + ' 小时' };
      }
      const res = await helperCall('speed', 'startFirst', target, 15 * 60000, { sub: 'started' });
      return await speedResult(res.status, target);
    },

    async gov(step) {
      const target = operationContext(step);
      if (step.mode === 'live') await openLiveDetail(step.accountId, step.planId);
      else await openProductDrawer(step.accountId, step.planId);
      await clearPopups();
      await detailTab('uni_task_center', '调控');
      await detailRadio(step.mode === 'live' ? '素材/人群追投' : '素材追投');
      await clearPopups();
      await helperCall('governor', 'lock', target, 15000);
      const st = helperStatus('governor');
      if (step.sub === 'executing') {
        if (st.completion?.orchestrationId === target.orchestrationId && st.completion.action === step.action && !st.paused) {
          await closeHelper('governor');
          return { note: '已恢复本页结果，确认完成 ' + st.completion.count + ' 条' };
        }
        if (!st.paused || st.checkpointRun !== target.orchestrationId || st.checkpointAction !== step.action ||
            st.pendingIds.length || (step.resumes || 0) >= GOV_MAX_RESUMES) {
          throw new Error('上次调控执行结果需核对。涉及任务 ID：' + (step.ids || []).join('、'));
        }
        await helperCall('governor', 'setAction', { action: step.action }, 10000);
        const { result } = await helperCall('governor', 'resume', { ...target, action: step.action },
          15 * 60000, { sub: 'executing', resumes: (step.resumes || 0) + 1 });
        await closeHelper('governor');
        return { note: '已继续本页并完成剩余 ' + result.count + ' 条' };
      }
      if (st.paused) throw new Error('该计划的调控助手存在另一轮记录，请先核对：' + st.phase);
      if (st.busy) throw new Error('调控助手正在执行：' + st.phase);
      await helperCall('governor', 'setAction', { action: step.action }, 10000);
      const pv = (await helperCall('governor', 'preview', {}, 3 * 60000)).result;
      if (pv?.accountId !== step.accountId || pv.planId !== step.planId || pv.action !== step.action ||
          pv.kind !== step.mode || !Number.isInteger(pv.count) || pv.count !== pv.ids?.length) {
        throw new Error('调控本页预览与当前运行的账户、计划或操作不一致');
      }
      const size = Number(String(pv.size || '').match(/\d+/)?.[0]) || 0;
      const pages = pv.total && size ? Math.ceil(pv.total / size) : 1;
      const pageNote = '；本次只检查第 ' + pv.page + ' 页' + (pages > 1 ? '，共 ' + pages + ' 页' : '');
      log('符合条件 ' + pv.count + ' 条' + (pv.count ? '（' + pv.ids.join(', ') + '）' : '') + pageNote);
      if (!pv.count || isDry()) {
        await closeHelper('governor');
        return { note: (isDry() ? '演练：' : '') + '符合条件 ' + pv.count + ' 条' + pageNote };
      }
      const { result } = await helperCall('governor', 'execute', { expected: pv, orchestrationId: target.orchestrationId },
        15 * 60000, { sub: 'executing', ids: pv.ids });
      await closeHelper('governor');
      return { note: '已执行 ' + result.count + ' 条：' + (result.ids || []).join(', ') + pageNote };
    },

    async chase(step) {
      const target = operationContext(step);
      if (step.sub === 'started') {
        const restored = await waitHelper('chase');
        if (!restored.busy && !restored.refreshing && !restored.refreshPending && !matchingTarget(restored.lastRun, target)) {
          await openChasePage(step);
          await helperCall('chase', 'lock', target, 60000);
        }
        return await monitorChase(target);
      }
      await openChasePage(step);
      const st = await waitHelper('chase');
      if (st.busy || st.refreshing || st.refreshPending) throw new Error('追投助手有运行中或恢复中的轮次：' + st.phase);
      await helperCall('chase', 'lock', target, 60000);
      if (helperStatus('chase')?.checkpoint) throw new Error('该计划的追投助手存在另一轮记录，请先核对');
      if (isDry()) {
        const { result } = await helperCall('chase', 'inspect', {}, 10000);
        await closeHelper('chase');
        return { note: '演练：已验证追投设置（' + result.mode + '，每组 ' +
          (result.mode === 'roi' ? result.roiGroupSize : result.dateGroupSize) + ' 条）' };
      }
      sendCommand('chase', 'start', target, { sub: 'started', startedAt: Date.now(), resumes: 0 });
      return await monitorChase(target);
    },

    async finish() {
      for (const name of Object.keys(HELPERS)) await closeHelper(name);
      await closeDrawer();
      return { note: '全部步骤结束' };
    }
  };

  async function openChasePage(step) {
    if (step.mode === 'live') await openLiveDetail(step.accountId, step.planId);
    else await openProductDrawer(step.accountId, step.planId);
    await clearPopups();
    await detailTab('creative', '素材');
    await detailRadio('视频');
    await clearPopups();
  }

  async function speedResult(st, target) {
    const r = st?.run;
    if (matchingTarget(r, target) && r.firstOnly && r.status === 'complete' && r.confirmed > 0 && !r.pending && !r.nextAt) {
      await closeHelper('speed');
      return { note: r.reason || '首轮已核对' };
    }
    throw new Error('调速首轮结果需核对：' + (r?.reason || st?.phase || '没有匹配的运行记录'));
  }

  async function monitorChase(target) {
    const run = checkStop();
    const initialStep = run.steps[run.idx];
    const deadline = initialStep.startedAt + CHASE_MAX_MINUTES * 60000;
    setPhase('正在等待追投助手完成');
    while (Date.now() <= deadline) {
      const current = checkStop();
      const step = current.steps[current.idx];
      dismissKnownPopups();
      const st = helperStatus('chase');
      const command = st?.lastCmd?.id === step.cmdId ? st.lastCmd : null;
      if (!st || st.busy || st.refreshing || st.refreshPending || command?.state === 'running' ||
          (!command && Date.now() - step.cmdSentAt < 5000)) {
        await sleep(1000);
        continue;
      }
      if (command?.state === 'error') throw new Error('追投助手返回：' + command.error);
      const last = st.lastRun;
      if (!matchingTarget(last, target) || last.manuallyClosed || last.pending) {
        throw new Error('追投结果需核对：' + (last?.stopReason || st.phase || '没有匹配的运行记录'));
      }
      if (last.status === 'verified' || last.status === 'stopped_without_submit') {
        await closeHelper('chase');
        return { note: last.status === 'verified' ? '已核查 ' + last.verified + '/' + last.groups + ' 组' :
          '本轮未提交' + (last.stopReason ? '（' + last.stopReason + '）' : '') };
      }
      if (last.status === 'needs_review' && st.checkpoint?.runId === last.id &&
          (step.resumes || 0) < CHASE_MAX_RESUMES) {
        const resumes = (step.resumes || 0) + 1;
        log('继续同一轮追投，第 ' + resumes + ' 次：' + (last.stopReason || st.phase));
        sendCommand('chase', 'resume', { ...target, runId: last.id }, { resumes });
        await sleep(1000);
        continue;
      }
      throw new Error('追投结果需核对（' + last.status + '）：' + (last.stopReason || st.phase));
    }
    throw new Error('追投助手超过 ' + CHASE_MAX_MINUTES + ' 分钟仍未结束');
  }

  // ----------------------------- 主循环 -----------------------------
  let looping = false;
  let restartRequested = false;
  async function mainLoop(takeOver = false, lockHeld = false, manual = false) {
    if (location.origin !== QC || !TAB) return;
    if (looping) { restartRequested = true; return; }
    if (!lockHeld) {
      if (!navigator.locks) { alert('浏览器未提供跨标签页运行锁'); return; }
      await navigator.locks.request('qc-orchestrator-v2-runner', { ifAvailable: true }, async lease => {
        if (!lease) {
          if (manual) alert('另一个标签页正在执行总控');
          return;
        }
        const run = loadRun();
        if (!run || run.status !== 'running') return;
        if (takeOver && run.tab !== TAB) {
          if (urlAccount() !== (run.steps[run.idx]?.accountId || run.accountId)) return;
          if (run.tab && run.steps[run.idx]?.sub) {
            if (manual) alert('本步可能已有提交，请先恢复原标签页并核对');
            return;
          }
          run.tab = TAB;
          runLog(run, '在当前千川标签页接管流程');
          saveRun(run);
        }
        if (run.tab === TAB) await mainLoop(false, true);
      });
      return;
    }
    looping = true;
    const watcher = setInterval(() => {
      const run = loadRun();
      if (run && run.status === 'running' && run.tab === TAB) dismissKnownPopups();
    }, 800);
    try {
      await waitPageSettled();
      while (true) {
        let run = loadRun();
        if (!run || run.status !== 'running' || run.tab !== TAB) break;
        const step = run.steps[run.idx];
        if (!step) {
          run.status = 'done';
          run.phase = '全部完成';
          runLog(run, '总控流程全部完成');
          saveRun(run);
          break;
        }
        if (step.status !== 'running') {
          step.status = 'running';
          step.startedAt = step.startedAt || Date.now();
          runLog(run, '开始：' + step.title);
        }
        run.phase = step.title;
        saveRun(run);
        currentExecution = { id: run.id, idx: run.idx };
        try {
          const result = await STEPS[step.kind](step);
          run = checkStop();
          const cur = run.steps[run.idx];
          cur.status = 'done';
          cur.sub = '';
          cur.note = result && result.note || '';
          cur.endedAt = Date.now();
          runLog(run, '完成：' + cur.title + (cur.note ? ' —— ' + cur.note : ''));
          run.idx++;
          saveRun(run);
        } catch (error) {
          run = loadRun();
          if (error instanceof StopRequested || !run) break;
          if (run.status !== 'running' || run.tab !== TAB || run.id !== currentExecution.id ||
              run.idx !== currentExecution.idx) break;
          const cur = run.steps[run.idx];
          cur.status = 'error';
          cur.note = error.message;
          run.status = 'error';
          run.error = { code: cur.code, title: cur.title, reason: error.message,
            helperPhase: error.helperPhase || '', at: Date.now(), url: location.href };
          run.phase = '已停止：' + error.message;
          runLog(run, '停止：' + error.message);
          saveRun(run);
          break;
        } finally {
          currentExecution = null;
        }
      }
    } finally {
      clearInterval(watcher);
      looping = false;
      render();
      if (restartRequested) {
        restartRequested = false;
        setTimeout(mainLoop, 200);
      }
    }
  }

  function claimRunIfMine() {
    const run = loadRun();
    if (!run || run.status !== 'running' || location.origin !== QC) return;
    if (!run.tab && Date.now() < run.claimUntil && urlAccount() === run.accountId && TAB) {
      setTimeout(() => mainLoop(true), 1500);
      return;
    }
    if (run.tab === TAB) setTimeout(mainLoop, 1500);
  }

  // ----------------------------- 报告 -----------------------------
  function reportText(run) {
    if (!run) return '尚无运行记录';
    const icon = { done: '✓', skipped: '–', error: '✗', running: '…', pending: '○' };
    const lines = ['千川总控报告（v' + (run.version || VERSION) + '）',
      '开始：' + stamp(run.createdAt) + '；状态：' + statusName(run.status) + (run.dryRun ? '；演练模式' : '')];
    if (run.error) {
      lines.push('', '停在：第 ' + run.error.code + ' 步 —— ' + run.error.title,
        '原因：' + run.error.reason);
      if (run.error.helperPhase) lines.push('助手当时状态：' + run.error.helperPhase);
      lines.push('时间：' + stamp(run.error.at), '页面：' + run.error.url);
    }
    lines.push('', '步骤：');
    run.steps.forEach(s => lines.push(icon[s.status] + ' ' + s.code + ' ' + s.title + (s.note ? ' —— ' + s.note : '')));
    lines.push('', '日志（最近 80 条）：', ...run.logs.slice(-80));
    return lines.join('\n');
  }
  function statusName(s) {
    return ({ running: '运行中', done: '已完成', error: '出错停止', stopped: '已手动停止' })[s] || s;
  }

  // ----------------------------- 界面 -----------------------------
  const host = document.createElement('div');
  host.id = 'qc-orchestrator-root';
  host.style.cssText = 'position:fixed;z-index:2147483645;inset:0;pointer-events:none';
  document.documentElement.appendChild(host);
  const shadow = host.attachShadow({ mode: 'open' });
  const ui = { open: false, confirm: false, startIdx: 0, dry: true, launcherBottom: Number(GM_getValue(LAUNCHER_KEY, 24)) || 24 };
  const css = `<style>
    :host{font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;color:#1f2a3d}*{box-sizing:border-box}
    button,select{font:inherit}button{cursor:pointer}button:disabled{opacity:.45;cursor:not-allowed}
    .launcher{pointer-events:auto;position:fixed;left:16px;padding:10px 16px;border:0;border-radius:22px;background:#5b3df5;color:#fff;font-size:13px;font-weight:700;box-shadow:0 8px 22px #5b3df555}
    .launcher .dot{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:7px;background:#c9c2ff;vertical-align:1px}
    .launcher.running .dot{background:#4ade80}.launcher.error .dot{background:#ff6b6b}
    .panel{pointer-events:auto;position:fixed;left:16px;bottom:16px;width:min(430px,calc(100vw - 32px));max-height:calc(100vh - 32px);display:flex;flex-direction:column;background:#fbfaff;border:1px solid #ddd6ff;border-radius:18px;box-shadow:0 18px 50px #2a1d7a33;font-size:13px;line-height:1.5;overflow:hidden}
    .head{display:flex;justify-content:space-between;align-items:center;padding:12px 14px 12px 16px;background:#fff;border-bottom:1px solid #ebe7ff}
    .head strong{font-size:15px}.head small{display:block;color:#8a84a8;font-size:11px}.head button{width:30px;height:30px;border:0;border-radius:50%;background:#f1eeff;color:#5b3df5;font-size:20px}
    .body{overflow:auto;padding:12px 14px 16px}.card{background:#fff;border:1px solid #ebe7ff;border-radius:13px;padding:11px 12px;margin-bottom:10px}
    .eyebrow{font-size:12px;font-weight:700;color:#6b6491;margin-bottom:6px}.muted{color:#7d7799;font-size:11px}
    .status{padding:9px 10px;border-radius:10px;background:#f1eeff;color:#4426d6;font-weight:700}.status.error{background:#fff0ee;color:#b42318}.status.done{background:#ecfdf3;color:#067647}
    .steps{list-style:none;margin:0;padding:0}.steps li{display:flex;gap:8px;padding:5px 0;border-bottom:1px dashed #eee9ff;font-size:12px}.steps li:last-child{border:0}
    .steps .ic{flex:0 0 16px;text-align:center;font-weight:700}.steps .done .ic{color:#12b76a}.steps .error .ic{color:#d92d20}.steps .running .ic{color:#5b3df5}.steps .skipped{color:#a9a3c4}
    .steps .code{flex:0 0 40px;color:#5b3df5;font-weight:700}.steps .note{display:block;color:#7d7799;font-size:11px}
    .row{display:flex;gap:8px;margin-top:9px;flex-wrap:wrap}.btn{flex:1;min-width:90px;padding:8px 10px;border:1px solid #d3caff;border-radius:10px;background:#fff;color:#4426d6;font-weight:700}
    .btn.primary{background:#5b3df5;border-color:#5b3df5;color:#fff}.btn.danger{color:#c4320a;border-color:#fecdca}
    .log{max-height:150px;overflow:auto;background:#1b1640;color:#e4defe;border-radius:10px;padding:8px 9px;white-space:pre-wrap;font:11px/1.5 Consolas,monospace}
    .err{background:#fff6f5;border:1px solid #fecdca;border-radius:10px;padding:9px 10px;color:#912018;font-size:12px;white-space:pre-wrap}
    select{width:100%;margin-top:6px;padding:7px 8px;border:1px solid #d3caff;border-radius:9px;background:#fff}
    .warn{color:#a15c07;font-size:11px;margin-top:6px}
    .dry{display:flex;gap:6px;align-items:flex-start;margin-top:8px;font-size:12px;color:#4426d6}.dry input{margin-top:3px}
    .badge{display:inline-block;margin-left:6px;padding:0 6px;border-radius:6px;background:#fef0c7;color:#93370d;font-size:11px}
  </style>`;

  function render() {
    const run = loadRun();
    const onQc = location.origin === QC;
    const status = run ? run.status : '';
    const mine = run && run.tab === TAB;
    const oldBody = shadow.querySelector('.body');
    const scroll = oldBody ? oldBody.scrollTop : 0;
    const steps = run ? run.steps : buildSteps();
    const icon = { done: '✓', skipped: '–', error: '✗', running: '▶', pending: '○' };
    const stepList = '<ul class="steps">' + steps.map(s =>
      `<li class="${esc(s.status)}"><span class="ic">${icon[s.status] || '○'}</span><span class="code">${esc(s.code)}</span><span>${esc(s.title)}${s.note ? `<span class="note">${esc(s.note)}</span>` : ''}</span></li>`).join('') + '</ul>';
    const launcherClass = status === 'running' ? 'running' : status === 'error' ? 'error' : '';
    const launcherText = status === 'running' ? '总控运行中' : status === 'error' ? '总控已停止' : '千川总控';
    let actions = '';
    if (!run || status === 'done' || status === 'stopped') {
      if (onQc) {
        const opts = buildSteps().map((s, i) => `<option value="${i}" ${ui.startIdx === i ? 'selected' : ''}>${esc(s.code + ' ' + s.title)}</option>`).join('');
        actions = `<div class="card"><div class="eyebrow">在当前标签页开始</div><div class="muted">正常使用请从巨量方舟页面点“千川一键执行”。这里用于测试或从中间某步开始。</div><select id="start-from">${opts}</select><label class="dry"><input type="checkbox" id="dry" ${ui.dry ? 'checked' : ''}> 演练模式：只跳转、锁定、检查本页，不执行删除/加预算/调速/追投提交</label>
          ${ui.confirm ? `<div class="warn">${ui.dry ? '演练：' : '正式运行：'}将从第 ${esc(buildSteps()[ui.startIdx].code)} 步开始${ui.dry ? '，只检查不执行' : '，依次执行删除、加预算和追投提交'}。确认开始？</div><div class="row"><button class="btn" id="cancel-start">取消</button><button class="btn primary" id="confirm-start">确认开始</button></div>`
            : `<div class="row"><button class="btn primary" id="start-here">从所选步骤开始</button></div>`}</div>`;
      } else {
        actions = `<div class="card"><div class="eyebrow">千川一键执行</div><div class="muted">将在新标签页依次进入：${esc(FLOW.map(a => a.accountId).join('、'))}，按下方步骤调用调速/调控/追投助手。新标签页请保持在前台。</div><label class="dry"><input type="checkbox" id="dry" ${ui.dry ? 'checked' : ''}> 演练模式：只跳转、锁定、检查本页，不执行删除/加预算/调速/追投提交</label>
          ${ui.confirm ? `<div class="warn">${ui.dry ? '演练：只跳转、锁定、检查，不执行任何修改。' : '正式运行：将依次执行删除低ROI任务、追加预算、调速、追投提交。'}确认开始？</div><div class="row"><button class="btn" id="cancel-start">取消</button><button class="btn primary" id="confirm-start">确认开始</button></div>`
            : `<div class="row"><button class="btn primary" id="start-ark">开始执行</button></div>`}</div>`;
      }
    } else if (status === 'running') {
      actions = `<div class="row"><button class="btn danger" id="stop">停止总控</button>${!mine && onQc && urlAccount() === (run.steps[run.idx]?.accountId || run.accountId) ? '<button class="btn" id="take">在本标签页继续</button>' : ''}</div>
        ${!mine ? `<div class="warn">${run.tab ? '流程由另一个千川标签页执行中。' : '等待新打开的千川标签页接管…'}</div>` : ''}`;
    } else if (status === 'error') {
      actions = `<div class="row">${onQc ? '<button class="btn primary" id="retry">检查并继续</button><button class="btn" id="skip">跳过本步继续</button>' : ''}<button class="btn danger" id="abandon">结束本次运行</button></div>
        ${onQc ? '<div class="muted" style="margin-top:6px">先在千川页面人工核对/处理，再点“重试本步”。重试会在当前标签页继续。</div>' : ''}`;
    }
    const err = run && run.error ? `<div class="err">停在：第 ${esc(run.error.code)} 步 —— ${esc(run.error.title)}\n原因：${esc(run.error.reason)}${run.error.helperPhase ? '\n助手状态：' + esc(run.error.helperPhase) : ''}\n时间：${esc(stamp(run.error.at))}</div>` : '';
    shadow.innerHTML = css + `<button class="launcher ${launcherClass}" id="launch" style="display:${ui.open ? 'none' : 'block'};bottom:${ui.launcherBottom}px"><span class="dot"></span>${launcherText}</button>
      <div class="panel" style="display:${ui.open ? 'flex' : 'none'}"><div class="head"><div><strong>千川总控</strong><small>v${VERSION} · 只做导航和调用助手，不改出价、不开关计划</small></div><button id="min" title="最小化">−</button></div>
      <div class="body">
        ${run ? `<div class="card"><div class="eyebrow">当前状态 · ${esc(statusName(status))}${run.dryRun ? '<span class="badge">演练</span>' : ''}</div><div class="status ${status === 'error' ? 'error' : status === 'done' ? 'done' : ''}">${esc(run.phase || '')}</div>${err ? '<div style="margin-top:8px">' + err + '</div>' : ''}${actions}</div>` : actions}
        <div class="card"><div class="eyebrow">执行步骤</div>${stepList}</div>
        ${run ? `<div class="card"><div class="eyebrow">日志</div><div class="log">${esc(run.logs.slice(-60).join('\n') || '尚无记录')}</div><div class="row"><button class="btn" id="copy">复制报告</button>${['done', 'stopped'].includes(status) ? '<button class="btn" id="clear">清除记录</button>' : ''}</div></div>` : ''}
      </div></div>`;
    const body = shadow.querySelector('.body');
    if (body) body.scrollTop = scroll;
    bind();
  }

  function bind() {
    const $ = id => shadow.getElementById(id);
    $('launch').onclick = () => { ui.open = true; render(); };
    $('min').onclick = () => { ui.open = false; ui.confirm = false; render(); };
    const sel = $('start-from');
    if (sel) sel.onchange = e => {
      if (e.isTrusted) ui.startIdx = Math.max(0, Math.min(buildSteps().length - 1, Number(e.target.value) || 0));
      ui.confirm = false; render();
    };
    if ($('dry')) $('dry').onchange = e => {
      if (e.isTrusted) ui.dry = e.target.checked;
      ui.confirm = false; render();
    };
    if ($('start-here')) $('start-here').onclick = () => { ui.confirm = true; render(); };
    if ($('start-ark')) $('start-ark').onclick = () => { ui.confirm = true; render(); };
    if ($('cancel-start')) $('cancel-start').onclick = () => { ui.confirm = false; render(); };
    if ($('confirm-start')) $('confirm-start').onclick = event => {
      if (!event.isTrusted) return;
      ui.confirm = false;
      if (location.origin === QC) startHere(); else startFromArk();
    };
    if ($('stop')) $('stop').onclick = event => {
      if (!event.isTrusted) return;
      const run = loadRun();
      if (!run || run.status !== 'running') return;
      const step = run.steps[run.idx];
      run.status = 'error';
      run.error = { code: step.code, title: step.title, reason: '用户手动停止总控', at: Date.now(), url: location.href };
      run.phase = '已手动停止（助手正在进行的操作会自行结束或停在安全点）';
      runLog(run, '用户手动停止总控');
      saveRun(run);
    };
    if ($('take')) $('take').onclick = event => {
      if (event.isTrusted) void mainLoop(true, false, true);
    };
    if ($('retry')) $('retry').onclick = event => {
      if (!event.isTrusted) return;
      const run = loadRun();
      if (!run || run.status !== 'error') return;
      const step = run.steps[run.idx];
      if (step.accountId && urlAccount() !== step.accountId) { alert('请在本步对应的千川账户继续'); return; }
      if (step.sub && run.tab !== TAB) { alert('请在原标签页核对该助手的提交记录'); return; }
      step.status = 'pending'; step.note = '';
      run.status = 'running'; run.error = null; run.tab = TAB; run.phase = '检查并继续：' + step.title;
      runLog(run, '用户点击“重试本步”');
      saveRun(run); mainLoop();
    };
    if ($('skip')) $('skip').onclick = event => {
      if (!event.isTrusted) return;
      const run = loadRun();
      if (!run || run.status !== 'error') return;
      const step = run.steps[run.idx];
      if (!confirm('确认已经处理第 ' + step.code + ' 步，再继续后面的步骤？')) return;
      step.status = 'skipped'; step.note = '用户跳过（原因：' + (run.error ? run.error.reason : '') + '）';
      run.idx++; run.status = 'running'; run.error = null; run.tab = TAB;
      runLog(run, '用户跳过第 ' + step.code + ' 步');
      saveRun(run); mainLoop();
    };
    if ($('abandon')) $('abandon').onclick = event => {
      if (!event.isTrusted) return;
      const run = loadRun();
      if (!run || run.status !== 'error') return;
      if (run.steps[run.idx]?.sub && !confirm('本步可能已有提交。确认已核对助手记录并结束这次总控？')) return;
      run.status = 'stopped'; run.phase = '已结束本次运行'; runLog(run, '用户结束本次运行'); saveRun(run);
    };
    if ($('copy')) $('copy').onclick = () => { GM_setClipboard(reportText(loadRun()), 'text'); $('copy').textContent = '已复制'; };
    if ($('clear')) $('clear').onclick = event => {
      if (event.isTrusted && ['done', 'stopped'].includes(loadRun()?.status)) { GM_setValue(RUN_KEY, null); render(); }
    };
  }

  function startHere() {
    const old = loadRun();
    if (old && old.status === 'running') return;
    if (!TAB) { alert('浏览器未提供标签页标识，无法开始'); return; }
    if (!channelReady) { alert('请使用 Tampermonkey 5.6 或以上的桌面版'); return; }
    const run = newRun(ui.startIdx, TAB, ui.dry);
    ui.dry = true;
    runLog(run, (run.dryRun ? '【演练】' : '') + '在千川页面手动开始，从第 ' + run.steps[ui.startIdx].code + ' 步起');
    saveRun(run);
    mainLoop();
  }

  function startFromArk() {
    const old = loadRun();
    if (old && old.status === 'running') return;
    if (!channelReady) { alert('请使用 Tampermonkey 5.6 或以上的桌面版'); return; }
    const run = newRun(0, '', ui.dry);
    ui.dry = true;
    runLog(run, (run.dryRun ? '【演练】' : '') + '从巨量方舟启动；打开千川户 ' + run.accountId);
    run.phase = '已打开新标签页，等待千川页面接管';
    saveRun(run);
    GM_openInTab('https://agent.oceanengine.com/agent/redirect/eshop?accountId=' + encodeURIComponent(run.accountId),
      { active: true, insert: true, setParent: true });
  }

  render();
  // 其他标签页修改了运行记录时刷新界面
  let lastSeen = '';
  setInterval(() => {
    const run = loadRun();
    const sig = run ? run.id + run.status + run.idx + run.logs.length + (run.tab || '') : '';
    if (sig !== lastSeen) { lastSeen = sig; render(); }
  }, 1500);
  claimRunIfMine();
  window.addEventListener('pageshow', e => { if (e.persisted) claimRunIfMine(); });
})();
