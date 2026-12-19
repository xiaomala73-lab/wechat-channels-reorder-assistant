// ==UserScript==
// @name         千川总控（安卓）
// @namespace    local.qianchuan.orchestrator.android
// @version      0.2.30
// @description  从巨量方舟一键进入指定千川户，按固定顺序调用调速助手、调控助手、追投助手；断点续跑；出错时报告停在哪一步
// @match        https://agent.oceanengine.com/*
// @match        https://qianchuan.jinritemai.com/*
// @updateURL    https://raw.githubusercontent.com/xiaomala73-lab/wechat-channels-reorder-assistant/refs/heads/codex/qianchuan-orchestrator-v0.2.0/qianchuan-orchestrator-stable-android.user.js
// @downloadURL  https://raw.githubusercontent.com/xiaomala73-lab/wechat-channels-reorder-assistant/refs/heads/codex/qianchuan-orchestrator-v0.2.0/qianchuan-orchestrator-stable-android.user.js
// @run-at       document-idle
// @sandbox      DOM
// @noframes
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_openInTab
// @grant        GM_addValueChangeListener
// @grant        GM_setClipboard
// ==/UserScript==

(function () {
  'use strict';
  if (window.top !== window.self || document.getElementById('qc-orchestrator-root')) return;

  // ======================= 流程配置（只改这里） =======================
  // 每户依次运行直播、常规商品计划、仅素材追投的商品计划（chaseOnlyProductPlanIds）。
  const FLOW = [
    {
      accountId: '1835686976036939',
      livePlanId: '1837421927864619',
      productPlanIds: ['1874562792641564', '1867759385277658', '1852467269069907']
    },
    {
      "accountId": "1784966466243595",
      "livePlanId": "1832698106712151",
      "productPlanIds": [
        "1832698672535955",
        "1832698376359401"
      ]
    },
    {
      "accountId": "1839689997046217",
      "productPlanIds": [
        "1840851764337800"
      ],
      "chaseOnlyProductPlanIds": [
        "1884536995811337"
      ]
    },
    {
      "accountId": "1848833559624839",
      "productPlanIds": [
        "1871602977211450",
        "1867205504686219",
        "1861549677969523"
      ]
    },
    {
      "accountId": "1802095151281444",
      "productPlanIds": [
        "1832800495529143"
      ]
    },
    {
      "accountId": "1883609797284937",
      "productPlanIds": [],
      "chaseOnlyProductPlanIds": [
        "1883713826827459"
      ]
    }
  ];
  // ===================================================================

  const VERSION = '0.2.30';
  const RUN_KEY = 'qc-orch-android-run-v1';
  const TAB_KEY = 'qc-orch-android-tab-v1';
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
      const chaseOnly = acc.chaseOnlyProductPlanIds || [];
      const products = [...new Set([...acc.productPlanIds, ...chaseOnly])];
      products.forEach((planId, i) => {
        const p = { ...base, planId, mode: 'product' };
        if (!chaseOnly.includes(planId)) {
          const govCode = i === 0 ? '4' : (i + 5) + '.1';
          steps.push({ ...p, code: pre + govCode, kind: 'gov', action: 'product-delete',
            title: '商品计划 ' + planId + '：调控助手 低ROI删除' });
        }
        const chaseCode = i === 0 ? '5' : (i + 5) + '.2';
        steps.push({ ...p, code: pre + chaseCode, kind: 'chase', title: '商品计划 ' + planId + '：追投助手 开始追投并提交' });
      });
      steps.push({ ...base, code: pre + '完成', kind: 'finish', title: '完成千川户 ' + acc.accountId + '，汇总结果' });
    });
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

  async function clearPopups() {
    await checkNavigationPopups();
    await sleep(300);
    await checkNavigationPopups();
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
      const run = checkStop();
      if (!run.steps[run.idx]?.sub) await checkNavigationPopups();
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
  function readAndroidAccount(url) {
    const ids = url.searchParams.getAll('aavid');
    if (ids.length !== 1 || !/^\d+$/.test(ids[0])) throw new Error('网址中的账户 ID 无效或不唯一');
    const accountId = ids[0];
    const boxes = Array.from(document.querySelectorAll('.account-info-box')).filter(el => el.isConnected);
    const shown = boxes.filter(visible);
    // 手机布局可折叠账户栏。只在没有可见账户栏时核对折叠节点，不能仅凭网址推断账户。
    const candidates = shown.length ? shown : boxes;
    if (!candidates.length) throw new Error('页面账户栏尚未加载，请在原千川页面核对账户');
    const names = new Set();
    let matched = false;
    for (const box of candidates) {
      const label = text(box) || (shown.length ? '' : (box.textContent || '').trim().replace(/\s+/g, ' '));
      if (!label && !shown.length) continue;
      const matches = [...label.matchAll(/ID\s*[：:]\s*(\d+)/gi)];
      if (matches.length !== 1) throw new Error('页面账户 ID 未加载完整或不唯一');
      if (matches[0][1] !== accountId) throw new Error('网址与页面账户 ID 不一致');
      const name = label.slice(0, matches[0].index).trim();
      if (name) names.add(name);
      matched = true;
    }
    if (!matched) throw new Error('折叠的账户栏中未找到账户 ID，请展开账户信息后继续');
    if (names.size > 1) throw new Error('页面账户名称存在冲突');
    return { accountId, accountName: [...names][0] || '' };
  }
  function accountShown(accountId) {
    try { return readAndroidAccount(new URL(location.href)).accountId === accountId; }
    catch (_) { return false; }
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
    const prefix = 'qc-android-helper:' + name + ':';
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
          !(run.androidAccountNavigation?.ticket || run.closeTabTicket) ||
          url.searchParams.get('qcOrchTab') !== (run.androidAccountNavigation?.ticket || run.closeTabTicket) ||
          url.searchParams.get('accountId') !== run.accountId) return false;
      let message = '';
      try {
        const payload = JSON.parse(document.querySelector('pre')?.innerText || document.body.innerText);
        if (payload?.code && typeof payload.msg === 'string') message = payload.msg;
      } catch (_) { return false; }
      if (!/无权跳转该客户|权限不足|登录失效|请先登录/.test(message)) return false;
      delete run.androidAccountNavigation;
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
            if (run.androidAccountNavigation) {
              delete run.androidAccountNavigation;
              queueAccountTab(run, run.accountId);
            }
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
    return !run.tabTransfer && (!run.androidAccountNavigation || run.androidAccountNavigation.owner === TAB) &&
      (!run.handoff || (run.handoff.from !== TAB &&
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

  const helperRegistry = createHelperRegistry();

  const accountTabs = ownedAccountTabs();

  const readPeerActivity = installStandaloneGuard();

  function mountHelpers() {
    if (helperRegistry.size()) return;
    if (location.pathname !== '/overall-prom' && location.pathname !== '/overall-prom/detail') {
      throw new Error('请先打开乘方计划列表或详情页');
    }
    const style = document.createElement('style');
    style.id = 'qc-bundled-visibility';
    style.textContent = Object.values(HELPERS).map(({root}) => 'html:has(#' + root + ') #' + root + '-bundled{display:none!important}').join('\n');
    document.documentElement.appendChild(style);
    mountWithPrivateStorage('speed', function (GM_getValue, GM_setValue, sessionStorage) {
      'use strict';

      const ROOT = 'qc-live-speed-scheduler-root-bundled';
      if (window.top !== window.self || document.getElementById(ROOT)) return;
      const host = document.createElement('div');
      host.id = ROOT;
      host.style.cssText = 'position:fixed;right:0;top:60%;z-index:2147483646;padding:10px;background:#eaf3ff;color:#175aaf;border-radius:10px 0 0 10px;font:12px sans-serif;pointer-events:auto';
      host.textContent = '调速助手正在启动';
      document.documentElement.appendChild(host);
      try {

      const LEGACY_RUN_KEY = 'qc-live-speed-scheduler-run-v1';
      const LEGACY_LOG_KEY = 'qc-live-speed-scheduler-report-v1';
      const TAB_KEY = 'qc-live-speed-scheduler-tab-v1';
      const PLAN_KEY_PREFIX = 'qc-live-speed-scheduler-plan-v2-';
      const LAUNCHER_KEY = 'qc-live-speed-scheduler-launcher-top-v1';
      const TICK_MS = 5000;
      const LATE_MS = 5 * 60 * 1000;
      const MAX_SCAN_PAGES = 100;
      const SUBMIT_VERIFY_MS = 3 * 60 * 1000;
      const VERIFY_RETRY_MS = 5000;
      const MAX_VERIFY_SCANS = 8;
      let tabToken = '';
      try {
        tabToken = sessionStorage.getItem(TAB_KEY) || '';
        if (!tabToken) {
          tabToken = Math.random().toString(36).slice(2) + Date.now().toString(36);
          sessionStorage.setItem(TAB_KEY, tabToken);
        }
      } catch (_) { /* 无法跨刷新确认原标签页时不自动续跑 */ }
      const RUN_KEY = 'qc-live-speed-scheduler-run-v2-' + tabToken;
      const LOG_KEY = 'qc-live-speed-scheduler-report-v2-' + tabToken;
      const CFG_KEY = 'qc-live-speed-scheduler-config-v2-' + tabToken;
      function planRunKey(run) { return PLAN_KEY_PREFIX + run.accountId + '-' + run.planId; }
      function activeRun(run) { return !!run && ['scheduled', 'submitting', 'needs_review'].includes(run.status); }
      function runDay(run) {
        if (/^\d{4}-\d{2}-\d{2}$/.test(run?.day || '')) return run.day;
        const startedAt = Number(run?.startedAt);
        return Number.isFinite(startedAt) && startedAt > 0 ? localDay(new Date(startedAt)) : '';
      }
      function retireOldPlanLease(lock, saved) {
        const key = planRunKey(lock);
        const other = GM_getValue(key, null);
        if (!activeRun(other)) return other;
        const oldDay = runDay(other);
        const orphanedInThisTab = other.owner === tabToken &&
          (!activeRun(saved) || saved.startedAt !== other.startedAt);
        if (!(oldDay && oldDay < localDay()) && !orphanedInThisTab) return other;
        const latest = GM_getValue(key, null);
        if (!latest || latest.owner !== other.owner || latest.startedAt !== other.startedAt ||
            latest.status !== other.status) return latest;
        GM_setValue(key, { ...latest, status: 'complete', updatedAt: Date.now(),
          reason: oldDay && oldDay < localDay() ? '前一日轮次已结束' : '本标签页无对应的运行轮次' });
        return null;
      }
      let initialRun = GM_getValue(RUN_KEY, null);
      if (!initialRun && tabToken) {
        const legacy = GM_getValue(LEGACY_RUN_KEY, null);
        if (legacy && legacy.owner === tabToken) {
          initialRun = legacy;
          GM_setValue(RUN_KEY, legacy);
          const previous = GM_getValue(planRunKey(legacy), null);
          if (!activeRun(previous) ||
              (previous.owner === legacy.owner && previous.startedAt === legacy.startedAt)) {
            GM_setValue(planRunKey(legacy), { owner: legacy.owner, startedAt: legacy.startedAt,
              day: runDay(legacy), status: legacy.status, updatedAt: Date.now() });
          }
        }
      }
      if (activeRun(initialRun) && runDay(initialRun) && runDay(initialRun) < localDay()) {
        initialRun.status = 'complete';
        initialRun.nextAt = 0;
        initialRun.reason = '前一日轮次已结束；昨日未确认的提交请人工核对';
        GM_setValue(RUN_KEY, initialRun);
        retireOldPlanLease(initialRun, initialRun);
      }
      const initialReport = GM_getValue(LOG_KEY,
        initialRun ? GM_getValue(LEGACY_LOG_KEY, '') : '');
      const storedCfg = GM_getValue(CFG_KEY, GM_getValue('qc-live-speed-scheduler-config-v1', {}));
      const cfg = Object.assign({ budget: '', hours: '', intervalHours: '', dailyCap: '' }, storedCfg);
      if (cfg.intervalHours === '' && Number(cfg.intervalMinutes) > 0) cfg.intervalHours = Number(cfg.intervalMinutes) / 60;
      for (const [key, value] of Object.entries({ budget: 200, hours: 2, intervalHours: 2, dailyCap: 1600 })) {
        if (cfg[key] === '') cfg[key] = value;
      }
      const state = {
        open: false, busy: false, reloading: false, stopAfterSubmit: false, stopRequested: false, phase: '请锁定当前直播计划',
        lock: null, run: initialRun, rows: [], selectedId: '',
        logs: [], report: initialReport, panelScroll: 0,
        launcherTop: Math.max(12, Math.min(88, Number(GM_getValue(LAUNCHER_KEY, 66)) || 66))
      };
      function esc(value) {
        return String(value == null ? '' : value).replace(/[&<>"']/g, c =>
          ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
      }
      function text(el) { return (el && el.innerText || '').trim().replace(/\s+/g, ' '); }
      function visible(el) {
        if (!el || !el.isConnected) return false;
        const r = el.getBoundingClientRect(), s = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && s.display !== 'none' && s.visibility !== 'hidden';
      }
      function one(items, label) {
        const found = Array.from(items).filter(visible);
        if (found.length !== 1) throw new Error(label + '应恰好出现一次，实际 ' + found.length + ' 次');
        return found[0];
      }
      function localDay(date = new Date()) {
        const parts = new Intl.DateTimeFormat('en-US', {
          timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit'
        }).formatToParts(date);
        const get = type => parts.find(x => x.type === type).value;
        return get('year') + '-' + get('month') + '-' + get('day');
      }
      function moneyCents(value) {
        const n = Number(value);
        if (!Number.isFinite(n) || n <= 0 || Math.abs(Math.round(n * 100) - n * 100) > 0.000001) return NaN;
        return Math.round(n * 100);
      }
      function yuan(cents) { return (cents / 100).toFixed(2); }
      function timeText(ms) {
        return ms ? new Date(ms).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : '—';
      }
      function durationText(ms) {
        if (!Number.isFinite(ms) || ms <= 0) return '00:00:00';
        const seconds = Math.ceil(ms / 1000);
        return [Math.floor(seconds / 3600), Math.floor(seconds % 3600 / 60), seconds % 60]
          .map(n => String(n).padStart(2, '0')).join(':');
      }
      function saveRun() {
        const saved = GM_getValue(RUN_KEY, null);
        // A duplicated tab can share the same token. A superseded callback must not replace the new run.
        if (state.run && saved?.owner === state.run.owner && saved.startedAt > state.run.startedAt) {
          render();
          return;
        }
        GM_setValue(RUN_KEY, state.run);
        if (state.run) {
          const key = planRunKey(state.run), current = GM_getValue(key, null);
          if (!current || (!activeRun(current) && Number(state.run.startedAt) > Number(current.startedAt || 0)) ||
              (current.owner === state.run.owner && current.startedAt === state.run.startedAt)) {
            GM_setValue(key, { owner: state.run.owner, startedAt: state.run.startedAt,
              day: state.run.day, status: state.run.status, updatedAt: Date.now() });
          }
        }
        render();
      }
      function saveCfg() { GM_setValue(CFG_KEY, cfg); }
      function log(message) {
        const line = new Date().toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) + '  ' + message;
        state.logs.push(line);
        state.logs = state.logs.slice(-100);
        if (state.run) {
          state.run.logs = (state.run.logs || []).concat(line).slice(-120);
          saveRun();
        }
        render();
      }
      function phase(message) { state.phase = message; render(); }
      function report(message) {
        const r = state.run;
        state.report = [
          '千川直播定时一键调速助手',
          r ? '账户 ID：' + r.accountId + '；计划：' + r.planName + '（' + r.planId + '）' : '未启动',
          r ? '日期：' + r.day + '；单次预算：' + yuan(r.budgetCents) + '元；时长：' + r.hours + '小时；间隔：' + r.intervalMinutes / 60 + '小时；当日上限：' + yuan(r.capCents) + '元' : '',
          r ? '本轮已确认任务：' + (r.confirmed || []).length + ' 次；最近核对的该计划今日调控预算：' + yuan(r.lastTodayCents || 0) + '元' : '',
          r ? '状态：' + r.status + '；下次执行：' + timeText(r.nextAt) : '',
          '结果：' + message,
          '', ...(r && r.logs || state.logs).slice(-50)
        ].filter(Boolean).join('\n');
        GM_setValue(LOG_KEY, state.report);
        render();
      }
      function stopRun(message, status = 'stopped') {
        if (state.run) {
          state.run.status = status;
          state.run.nextAt = 0;
          state.run.reason = message;
          saveRun();
        }
        phase((status === 'complete' ? '当日完成：' : '已停止：') + message);
        log(message);
        report(message);
      }
      function blockCheck(allowUnrelated = false) {
        const popup = speedPromotionPopup();
        if (!popup) return;
        if (popup.protected) throw new Error('千川弹窗需要人工处理：' + popup.label);
        if (allowUnrelated) return;
        const error = new Error('检测到千川弹窗：' + popup.label);
        error.code = 'SPEED_POPUP';
        throw error;
      }
      function assertLease() {
        if (!activeRun(state.run)) return;
        const saved = GM_getValue(RUN_KEY, null);
        const plan = GM_getValue(planRunKey(state.run), null);
        if (!saved || saved.owner !== tabToken || saved.startedAt !== state.run.startedAt ||
            saved.status !== state.run.status || !plan || plan.owner !== tabToken ||
            plan.startedAt !== state.run.startedAt || plan.status !== state.run.status) {
          throw new Error('本轮已在另一标签页改变或停止');
        }
      }
      function urlContext() {
        const u = new URL(location.href);
        const campaignType = u.searchParams.get('campaignType');
        const uniTab = u.searchParams.get('uniTab');
        if (u.origin !== 'https://qianchuan.jinritemai.com' ||
            !['/overall-prom', '/overall-prom/detail'].includes(u.pathname) ||
            !u.hash.includes('marGoal=2') || (campaignType && campaignType !== '1') ||
            (uniTab && uniTab !== 'ad') || !/^\d+$/.test(u.searchParams.get('aavid') || '')) {
          throw new Error('请进入千川乘方的直播计划页面');
        }
        return { accountId: u.searchParams.get('aavid'), detail: u.pathname.endsWith('/detail'), planId: u.searchParams.get('adId') || '' };
      }
      function overviewRows() {
        const u = urlContext();
        if (u.detail) return [];
        return Array.from(document.querySelectorAll('tr[data-row-key]')).filter(visible).map(row => {
          const id = row.getAttribute('data-row-key') || '';
          const cells = row.querySelectorAll('td');
          const nameEl = row.querySelector('[id="ad-name-' + id + '"] .aurora-qc-typography-content');
          return { id, name: text(nameEl), active: cells.length > 2 && /投放中/.test(text(cells[2])), row };
        }).filter(item => /^\d+$/.test(item.id) && item.name);
      }
      function detailIdentity() {
        const u = urlContext();
        if (!u.detail) throw new Error('当前不是计划详情页');
        const drawer = one(document.querySelectorAll('.ad-detail-wrapper'), '直播计划详情');
        const planIds = Array.from(drawer.innerText.slice(0, 650).matchAll(/计划\s*ID\s*[：:]\s*(\d+)\b/gi), match => match[1]);
        if (planIds.length !== 1 || planIds[0] !== u.planId) {
          throw new Error('计划详情 ID 与网址不一致');
        }
        const name = text(drawer.querySelector('[class*="title-"]')) || '';
        return { accountId: u.accountId, planId: u.planId, name, active: /投放中/.test(drawer.innerText.slice(0, 650)), drawer };
      }
      function assertIdentity(allowUnrelated = false) {
        blockCheck(allowUnrelated);
        if (!state.run && !state.lock) throw new Error('尚未锁定直播计划');
        const lock = state.run && ['scheduled', 'submitting', 'needs_review'].includes(state.run.status) ? state.run : state.lock;
        if (!lock) throw new Error('尚未锁定直播计划');
        const u = urlContext();
        if (u.accountId !== lock.accountId) throw new Error('账户已切换');
        if (u.detail) {
          const d = detailIdentity();
          if (d.planId !== lock.planId || !d.active) throw new Error('计划已切换或不在投放中');
          return d;
        }
        const row = overviewRows().find(x => x.id === lock.planId);
        if (!row || !row.active || row.name !== lock.planName) throw new Error('当前页找不到锁定的在投直播计划');
        return { accountId: u.accountId, planId: row.id, name: row.name, active: true, row: row.row };
      }
      async function wait(check, label, timeout = 16000) {
        const end = Date.now() + timeout;
        while (Date.now() < end) {
          blockCheck();
          const value = check();
          if (value) return value;
          await new Promise(resolve => setTimeout(resolve, 180));
        }
        throw new Error(label + '等待超时');
      }
      async function click(el, label, beforeClick) {
        const resolve = typeof el === 'function' ? el : () => el;
        let target = resolve();
        if (!target || !target.isConnected) throw new Error(label + '不存在');
        if (state.stopRequested && state.run?.status !== 'submitting') throw new Error('用户请求停止，未继续提交');
        assertLease();
        assertIdentity();
        phase('即将操作：' + label);
        await new Promise(resolve => setTimeout(resolve, 180));
        target = typeof el === 'function' ? await wait(() => {
          try { const fresh = resolve(); return fresh?.isConnected ? fresh : null; }
          catch (_) { return null; }
        }, label + '刷新后入口', 10000) : resolve();
        if (!target || !target.isConnected) throw new Error(label + '在点击前消失');
        if (state.stopRequested && state.run?.status !== 'submitting') throw new Error('用户请求停止，未继续提交');
        assertLease();
        assertIdentity();
        if (beforeClick) beforeClick(target);
        target.click();
        await new Promise(resolve => setTimeout(resolve, 420));
      }
      function chooseLock() {
        try {
          if (state.busy) throw new Error('执行中不可更换计划');
          if (state.run && ['scheduled', 'submitting', 'needs_review'].includes(state.run.status)) {
            throw new Error('已有未结束的一键调速轮次');
          }
          const u = urlContext();
          let selected;
          if (u.detail) {
            const d = detailIdentity();
            if (!d.active || !d.name) throw new Error('当前详情未能确认在投计划名称');
            selected = { id: d.planId, name: d.name };
          } else {
            const rows = overviewRows().filter(x => x.active);
            selected = rows.find(x => x.id === state.selectedId) || (rows.length === 1 ? rows[0] : null);
            if (!selected) throw new Error('请先在助手中选择当前页的一条在投直播计划');
          }
          if (state.run && (state.run.planId !== selected.id || state.run.accountId !== u.accountId) &&
              !['scheduled', 'submitting', 'needs_review'].includes(state.run.status)) {
            state.run = null;
            GM_setValue(RUN_KEY, null);
          }
          state.lock = { accountId: u.accountId, planId: selected.id, planName: selected.name };
          state.selectedId = selected.id;
          phase('已锁定 ' + selected.name + '（' + selected.id + '）');
          log('锁定账户 ' + u.accountId + ' → ' + selected.name + '（' + selected.id + '）');
        } catch (error) { phase('锁定失败：' + error.message); }
      }
      function readCfg() {
        for (const [key, id] of [['budget', 'budget'], ['hours', 'hours'], ['intervalHours', 'interval'], ['dailyCap', 'cap']]) {
          const el = shadow.getElementById(id);
          if (!el) throw new Error('助手表单缺少 ' + id);
          cfg[key] = Number(el.value);
        }
        const budgetCents = moneyCents(cfg.budget), capCents = moneyCents(cfg.dailyCap);
        if (!Number.isInteger(budgetCents)) throw new Error('单次预算须为大于 0 且最多两位小数的金额');
        if (!Number.isInteger(capCents) || capCents < budgetCents) throw new Error('当日上限须不小于单次预算');
        if (!Number.isFinite(cfg.hours) || cfg.hours < 0.5 || cfg.hours > 24 || !Number.isInteger(cfg.hours * 2)) {
          throw new Error('调控时长须为 0.5–24 小时，且是 0.5 的整数倍');
        }
        const intervalMinutes = cfg.intervalHours * 60;
        if (!Number.isFinite(cfg.intervalHours) || cfg.intervalHours < 0.5 || cfg.intervalHours > 24 ||
            !Number.isInteger(cfg.intervalHours * 2) || !Number.isInteger(intervalMinutes)) {
          throw new Error('续投间隔须为 0.5–24 小时，且是 0.5 的整数倍');
        }
        saveCfg();
        return { budgetCents, capCents, hours: cfg.hours, intervalMinutes };
      }
      function taskTable(drawer) {
        const selectedTab = drawer.querySelector('[id$="-tab-uni_task_center"][aria-selected="true"]');
        if (!selectedTab) throw new Error('当前不是计划的调控页');
        if (Array.from(drawer.querySelectorAll('.main-vmok-plugin-oc-filter-echo-item')).some(visible)) {
          throw new Error('调控任务列表已有额外筛选，无法核对当日全部预算；请清除筛选');
        }
        if (drawer.querySelector('input[placeholder="输入任务名称或ID搜索"]')?.value.trim()) {
          throw new Error('调控任务列表正在按任务名称或 ID 搜索；请清空搜索');
        }
        if (Array.from(drawer.querySelectorAll('input[placeholder="请选择"]'))
          .some(input => visible(input) && input.value.trim())) {
          throw new Error('调控任务列表已有状态筛选，无法核对当日全部预算；请清除筛选');
        }
        const tab = one(Array.from(drawer.querySelectorAll('.main-vmok-plugin-oc-radio-group-item'))
          .filter(x => text(x) === '一键调速'), '一键调速任务标签');
        if (!tab.className.includes('--checked')) throw new Error('当前调控列表不是一键调速');
        const tables = Array.from(drawer.querySelectorAll('table.main-vmok-plugin-table')).filter(visible);
        const header = tables.find(t => text(t).includes('调控预算(元)') && text(t).includes('创建时间'));
        if (!header) throw new Error('调控列表预算或创建时间列未就绪');
        const container = header.closest('.main-vmok-plugin-table__container');
        if (!container || !drawer.contains(container)) throw new Error('未定位到一键调速任务表');
        const data = tables.find(t => container.contains(t) && t.querySelector('tbody tr.main-vmok-plugin-tr'));
        const footers = Array.from(drawer.querySelectorAll('.main-vmok-plugin-oc-pagination-wrapper')).filter(visible);
        if (footers.length > 1) throw new Error('任务分页栏出现多个，无法核对任务');
        const footer = footers[0] || null;
        return { data, footer, header, container };
      }
      function isEmptyTaskText(value) {
        return /(?:共\s*0\s*条|暂无.{0,16}(?:数据|任务|记录)|未查询到.{0,16}(?:数据|任务|记录)|没有.{0,12}(?:数据|任务|记录))/.test(String(value || ''));
      }
      function speedTaskListLoading(drawer) {
        return Array.from(drawer.querySelectorAll('.main-vmok-plugin-spin__block, .main-vmok-plugin-spin__block-mask'))
          .some(visible);
      }
      function emptyTaskList(drawer, table) {
        if (speedTaskListLoading(drawer) || (table.data && taskRows(table.data).length)) return false;
        const marker = table.container.querySelector('.main-vmok-plugin-table__empty-wrapper');
        return (visible(marker) && isEmptyTaskText(text(marker))) ||
          (visible(table.header) && /共\s*0\s*条(?:任务|记录)?/.test(text(table.header)));
      }
      function taskListReady(drawer) {
        if (speedTaskListLoading(drawer)) return false;
        const table = taskTable(drawer);
        return (table.data && taskRows(table.data).length > 0) || emptyTaskList(drawer, table);
      }
      function taskRows(data) {
        if (!data) return [];
        return Array.from(data.querySelectorAll('tbody tr.main-vmok-plugin-tr')).map(tr => {
          const cells = Array.from(tr.querySelectorAll(':scope > td'));
          if (cells.length < 8 && isEmptyTaskText(text(tr))) return null;
          if (cells.length < 8) throw new Error('调控任务列数异常');
          const nameCell = text(cells[1]), id = (nameCell.match(/ID[：:]\s*(\d+)/) || [])[1];
          const name = nameCell.replace(/\s*ID[：:]\s*\d+[\s\S]*$/, '').trim();
          const day = (text(cells[7]).match(/\d{4}-\d{2}-\d{2}/) || [])[0];
          const budget = Number(text(cells[5]).replace(/,/g, ''));
          const hoursText = text(cells[6]);
          const hoursMatch = hoursText.match(/^(\d+(?:\.\d+)?)(?=\s|$)/);
          const hours = hoursMatch ? Number(hoursMatch[1]) : NaN;
          if (!id || !name || !day || !Number.isFinite(budget) || budget < 0 || !Number.isFinite(hours)) {
            throw new Error('调控任务名称、日期或金额未就绪');
          }
          const createdRaw = text(cells[7]);
          const time = (createdRaw.match(/\d{2}:\d{2}:\d{2}/) || [])[0];
          if (!time) throw new Error('调控任务创建时间未就绪');
          const [year, month, date] = day.split('-').map(Number);
          const [hour, minute, second] = time.split(':').map(Number);
          return { id, name, day, budgetCents: Math.round(budget * 100), hours,
            mode: text(cells[3]), goal: text(cells[4]), state: text(cells[2]),
            createdAt: Date.UTC(year, month - 1, date, hour - 8, minute, second) };
        }).filter(Boolean);
      }
      function taskDateRange(drawer) {
        const prefixes = Array.from(drawer.querySelectorAll('.main-vmok-plugin-custom-input__prefix'))
          .filter(x => visible(x) && text(x) === '任务开始时间：');
        if (!prefixes.length) return null;
        const prefix = one(prefixes, '任务开始时间筛选标签');
        const range = prefix.closest('.main-vmok-plugin-range-picker');
        if (!range) throw new Error('任务开始时间筛选标签结构未就绪');
        return {
          start: range.querySelector('input[placeholder="开始日期"]')?.value || '',
          end: range.querySelector('input[placeholder="结束日期"]')?.value || ''
        };
      }
      async function applyTodayFilter(drawer, today = localDay(), shortcutLabel = '今天') {
        const selected = taskDateRange(drawer);
        if (selected?.start === today && selected.end === today) {
          await wait(() => {
            try { const table = taskTable(drawer); return taskListReady(drawer) &&
              taskRows(table.data).every(x => x.day === today); }
            catch (_) { return false; }
          },
            shortcutLabel + '的调控任务数据加载', 20000);
          return;
        }
        let range;
        if (selected) {
          const prefix = one(Array.from(drawer.querySelectorAll('.main-vmok-plugin-custom-input__prefix'))
            .filter(x => text(x) === '任务开始时间：'), '当前任务日期筛选标签');
          range = prefix.closest('.main-vmok-plugin-range-picker');
          if (!range) throw new Error('当前任务日期筛选控件不存在');
        } else {
          const more = one(Array.from(drawer.querySelectorAll('button'))
            .filter(x => text(x).startsWith('更多筛选')), '调控任务更多筛选');
          await click(more, '打开调控任务更多筛选');
          range = await wait(() => {
            const editors = Array.from(document.querySelectorAll(
              '.main-vmok-plugin-oc-filter-date-range-filter .main-vmok-plugin-range-picker'))
              .filter(visible);
            if (editors.length === 1) return editors[0];
            const inputs = Array.from(document.querySelectorAll('input[placeholder="开始日期"]'))
              .filter(visible);
            const ranges = inputs.map(x => x.closest('.main-vmok-plugin-range-picker'))
              .filter(x => x && x.querySelector('input[placeholder="结束日期"]'));
            return ranges.length === 1 ? ranges[0] : null;
          }, '任务开始时间筛选控件');
        }
        await click(range.querySelector('input[placeholder="开始日期"]'), '打开任务开始时间日期选择器');
        const shortcut = await wait(() => {
          try {
            return one(Array.from(document.querySelectorAll('.main-vmok-plugin-oc-range-picker-shortcut-item'))
              .filter(x => text(x) === shortcutLabel), '日期选择器“' + shortcutLabel + '”快捷项');
          } catch (_) { return null; }
        }, shortcutLabel + '快捷项');
        await click(shortcut, '选择' + shortcutLabel + '的任务开始时间');
        await wait(() => range.querySelector('input[placeholder="开始日期"]')?.value === today &&
          range.querySelector('input[placeholder="结束日期"]')?.value === today,
        '任务开始时间设为' + shortcutLabel, 5000);
        if (!selected) {
          const confirms = Array.from(document.querySelectorAll('button'))
            .filter(x => visible(x) && text(x) === '确定');
          if (confirms.length === 1) await click(confirms[0], '应用' + shortcutLabel + '的任务日期筛选');
        }
        await wait(() => {
          try {
            const applied = taskDateRange(drawer), table = taskTable(drawer);
            if (applied?.start !== today || applied.end !== today) return false;
            const rows = taskRows(table.data);
            return rows.every(x => x.day === today) && taskListReady(drawer);
          } catch (_) { return false; }
        }, shortcutLabel + '的调控任务列表刷新', 20000);
        log('已将当前计划的一键调速任务开始时间筛选为 ' + today);
      }
      async function openTasks() {
        const where = await wait(() => {
          try { return assertIdentity(); } catch (_) { return null; }
        }, '锁定计划页面刷新', 20000);
        if (!where.row) {
          const tab = where.drawer.querySelector('[id$="-tab-uni_task_center"]');
          if (!tab) throw new Error('找不到调控标签');
          if (tab.getAttribute('aria-selected') !== 'true') await click(tab, '调控标签');
        } else {
          const currentChart = () => {
            const row = assertIdentity().row;
            if (!row) return null;
            const labels = Array.from(row.querySelectorAll('td:nth-child(6) [class*="taskLabel-"]'))
              .filter(x => text(x) === '一键调速');
            if (labels.length !== 1) return null;
            return labels[0].closest('[class*="assistTask-"]')
              ?.querySelector('iconpark-icon[name="oc-chart-histogram"]') || null;
          };
          await wait(() => { try { return currentChart(); } catch (_) { return null; } },
            '当前计划的一键调速任务入口加载', 20000);
          await click(currentChart, '查看当前计划调控任务');
        }
        let detailError = '';
        const drawer = await wait(() => {
          try {
            const d = detailIdentity();
            const lock = state.run && ['scheduled', 'submitting', 'needs_review'].includes(state.run.status) ? state.run : state.lock;
            if (d.planId !== lock.planId) return null;
            return d.drawer.querySelector('[id$="-panel-uni_task_center"]') ? d.drawer : null;
          } catch (error) { detailError = error.message; return null; }
        }, '当前计划调控页', 20000).catch(error => {
          throw new Error(error.message + (detailError ? '；' + detailError : '；调控面板尚未就绪'));
        });
        const speed = await wait(() => {
          const option = Array.from(drawer.querySelectorAll('.main-vmok-plugin-oc-radio-group-item'))
            .find(x => visible(x) && text(x) === '一键调速');
          return option || null;
        }, '一键调速标签');
        if (!speed.className.includes('--checked')) await click(speed, '一键调速列表');
        await wait(() => { try { taskTable(drawer); return true; } catch (_) { return false; } }, '一键调速任务表', 20000);
        return drawer;
      }
      async function closeTasks() {
        if (!urlContext().detail) return;
        const d = detailIdentity().drawer;
        const back = one(d.querySelectorAll('button[class*="liveRoomLink-"]'), '返回推直播间按钮');
        await click(back, '返回直播计划列表');
        await wait(() => {
          try {
            const lock = state.run && ['scheduled', 'submitting', 'needs_review'].includes(state.run.status) ? state.run : state.lock;
            return !urlContext().detail && overviewRows().some(x => x.id === lock.planId);
          }
          catch (_) { return false; }
        }, '返回锁定计划列表', 18000);
      }
      async function scanToday(day = localDay(), shortcutLabel = '今天') {
        const drawer = await openTasks();
        await applyTodayFilter(drawer, day, shortcutLabel);
        await wait(() => {
          try { return taskListReady(drawer); } catch (_) { return false; }
        }, '调控任务数据加载', 20000);
        let table = taskTable(drawer);
        let { footer } = table;
        if (emptyTaskList(drawer, table)) {
          if (state.run && shortcutLabel === '今天') { state.run.lastTodayCents = 0; state.run.lastScanAt = Date.now(); saveRun(); }
          if (shortcutLabel !== '今天') await applyTodayFilter(drawer);
          await closeTasks();
          return { items: [], totalCents: 0 };
        }
        if (!footer) throw new Error('有调控任务但缺少任务分页栏');
        const active = one(footer.querySelectorAll('.main-vmok-plugin-page-turner__item--active'), '任务当前页');
        if (text(active) !== '1') {
          const priorFirst = taskRows(taskTable(drawer).data)[0]?.id;
          await click(() => one(Array.from(taskTable(drawer).footer.querySelectorAll('li.main-vmok-plugin-page-turner__item'))
            .filter(x => text(x) === '1'), '任务第一页'), '任务第一页');
          await wait(() => {
            try {
              const table = taskTable(drawer);
              return text(one(table.footer.querySelectorAll('.main-vmok-plugin-page-turner__item--active'), '任务页')) === '1' &&
                taskRows(table.data)[0]?.id !== priorFirst;
            }
            catch (_) { return false; }
          }, '任务第一页数据');
        }
        const today = day, items = [], ids = new Set();
        let page = 0;
        while (++page <= MAX_SCAN_PAGES) {
          await wait(() => {
            try {
              const current = taskTable(drawer);
              return current.data && taskRows(current.data).length > 0;
            } catch (_) { return false; }
          }, '第 ' + page + ' 页调控任务字段完整加载', 20000);
          table = taskTable(drawer);
          const rows = taskRows(table.data);
          const selected = taskDateRange(drawer);
          if (selected?.start !== today || selected.end !== today) {
            throw new Error('任务日期筛选已变化，停止预算核对');
          }
          for (const item of rows) {
            if (ids.has(item.id)) throw new Error('翻页后出现重复任务 ID，列表尚未稳定');
            ids.add(item.id);
            if (item.day !== today) {
              throw new Error('按' + shortcutLabel + '筛选后仍出现其他创建日期的任务，无法核对任务列表');
            }
            items.push(item);
          }
          footer = table.footer;
          if (!footer) throw new Error('翻页前任务分页栏消失');
          const next = Array.from(footer.querySelectorAll('li.main-vmok-plugin-page-turner__item'))
            .find(x => x.querySelector('.main-vmok-plugin-page-turner__next-icon'));
          if (!next) throw new Error('任务列表缺少下一页状态');
          if (next.className.includes('--disabled') || next.getAttribute('aria-disabled') === 'true') break;
          const priorFirst = rows[0].id;
          await click(() => {
            const current = taskTable(drawer).footer;
            const currentPage = one(current.querySelectorAll('.main-vmok-plugin-page-turner__item--active'), '任务当前页');
            if (text(currentPage) !== String(page)) throw new Error('任务页在点击前改变');
            const freshNext = one(Array.from(current.querySelectorAll('li.main-vmok-plugin-page-turner__item'))
              .filter(x => x.querySelector('.main-vmok-plugin-page-turner__next-icon')), '下一页按钮');
            return freshNext.className.includes('--disabled') ? null : freshNext;
          }, '核对调控任务第 ' + (page + 1) + ' 页');
          await wait(() => {
            try { const t = taskTable(drawer); return taskRows(t.data)[0]?.id !== priorFirst &&
              text(one(t.footer.querySelectorAll('.main-vmok-plugin-page-turner__item--active'), '任务页')) === String(page + 1); }
            catch (_) { return false; }
          }, '调控任务翻页', 16000);
        }
        if (page > MAX_SCAN_PAGES) throw new Error('今日任务超过安全扫描页数，无法确认当日上限');
        const totalCents = items.reduce((sum, x) => sum + x.budgetCents, 0);
        if (state.run && shortcutLabel === '今天') { state.run.lastTodayCents = totalCents; state.run.lastScanAt = Date.now(); saveRun(); }
        if (shortcutLabel !== '今天') await applyTodayFilter(drawer);
        await closeTasks();
        return { items, totalCents };
      }
      function setInput(input, value) {
        if (!input || !visible(input)) throw new Error('平台输入框不存在或不可见');
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        input.focus(); setter.call(input, String(value));
        input.dispatchEvent(new InputEvent('input', { bubbles: true, data: String(value), inputType: 'insertText' }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
        input.blur();
      }
      function createModal() {
        const found = Array.from(document.querySelectorAll('[role="dialog"]')).filter(x =>
          visible(x) && text(x).includes('新建调控任务') && text(x).includes('调控总预算') && text(x).includes('调控时长'));
        return one(found, '新建调控任务弹窗');
      }
      function field(modal, label) {
        return one(Array.from(modal.querySelectorAll('.main-vmok-plugin-oc-row')).filter(x =>
          text(x.querySelector('.main-vmok-plugin-oc-title-text')) === label), label + '字段');
      }
      function chosenOption(modal, label) {
        return one(Array.from(field(modal, label).querySelectorAll('.main-vmok-plugin-oc-radio-group-item'))
          .filter(x => x.classList.contains('main-vmok-plugin-radio-item--checked') ||
            x.getAttribute('aria-checked') === 'true'), label + '当前选中项');
      }
      async function selectRadio(modal, label, choice) {
        const row = field(modal, label);
        const option = one(Array.from(row.querySelectorAll('.main-vmok-plugin-oc-radio-group-item'))
          .filter(x => text(x) === choice), label + '选项');
        if (!option.classList.contains('main-vmok-plugin-radio-item--checked')) {
          await click(option, label + '：' + choice);
        }
        await wait(() => {
          try { return text(chosenOption(modal, label)) === choice; }
          catch (_) { return false; }
        }, label + '选中“' + choice + '”', 5000);
      }
      async function openCreateModal() {
        await closeTasks();
        phase('已返回计划列表，等待当前计划行的“一键调速 +”创建入口');
        await wait(() => {
          const row = assertIdentity().row;
          if (!row) return null;
          const labels = Array.from(row.querySelectorAll('td:nth-child(6) [class*="taskLabel-"]'))
            .filter(x => text(x) === '一键调速');
          if (labels.length !== 1) return null;
          const action = labels[0].closest('[class*="assistTask-"]');
          const icons = action && Array.from(action.querySelectorAll('iconpark-icon[name="oc-icon-plus"]'));
          return icons && icons.length === 1 ? icons[0] : null;
        }, '当前计划行的一键调速“+”入口加载', 20000);
        await click(() => {
          const row = assertIdentity().row;
          const labels = Array.from(row.querySelectorAll('td:nth-child(6) [class*="taskLabel-"]'))
            .filter(x => text(x) === '一键调速');
          return labels.length === 1 ? labels[0].closest('[class*="assistTask-"]')
            ?.querySelector('iconpark-icon[name="oc-icon-plus"]') : null;
        }, '从计划列表行内“+”新建一键调速任务', () => { state.awaitingSpeedForm = true; });
        return await wait(() => {
          try { return createModal(); } catch (_) { return null; }
        }, '一键调速创建弹窗', 12000);
      }
      function taskName(run) {
        const seq = String((run.confirmed || []).length + 1).padStart(2, '0');
        const nonce = Math.random().toString(36).slice(2, 6).toUpperCase();
        return 'QCS_' + run.day.replace(/-/g, '') + '_一键起量_' + run.planId + '_' + seq + '_' + nonce;
      }
      async function prepareModal(modal, run, name) {
        await selectRadio(modal, '调控方式', '一键起量');
        await selectRadio(modal, '起量探索目标', '直播间购买');
        const budget = one(field(modal, '调控总预算').querySelectorAll('input.main-vmok-plugin-input'), '调控总预算输入框');
        const hours = one(field(modal, '调控时长').querySelectorAll('input.main-vmok-plugin-input'), '调控时长输入框');
        const nameInput = one(field(modal, '任务名称').querySelectorAll('input.main-vmok-plugin-input'), '任务名称输入框');
        for (const [input, value] of [[budget, yuan(run.budgetCents)], [hours, run.hours], [nameInput, name]]) {
          blockCheck();
          setInput(input, value);
        }
        await new Promise(resolve => setTimeout(resolve, 450));
        blockCheck();
        if (Number(budget.value) !== run.budgetCents / 100) throw new Error('提交前调控总预算与锁定配置不一致');
        if (Number(hours.value) !== run.hours) throw new Error('提交前调控时长与锁定配置不一致');
        if (nameInput.value !== name) throw new Error('提交前任务名称与本轮任务名不一致');
        if (text(chosenOption(modal, '调控方式')) !== '一键起量') throw new Error('提交前调控方式未选中一键起量');
        if (text(chosenOption(modal, '起量探索目标')) !== '直播间购买') throw new Error('提交前起量探索目标未选中直播间购买');
      }
      // 先观察实际 DOM，再判定超时：后台计时器恢复时，不能因墙钟已过期而漏掉已关闭的弹窗。
      function waitSubmittedModal(modal) {
        phase('已点击提交，等待平台关闭弹窗；后台延迟时继续观察，不重复提交');
        const started = Date.now();
        return new Promise((resolve, reject) => {
          let observer, timer, finished = false, warned = false;
          function finish(error) {
            if (finished) return;
            finished = true;
            clearTimeout(timer); observer?.disconnect();
            window.removeEventListener('focus', inspect);
            document.removeEventListener('visibilitychange', inspect);
            error ? reject(error) : resolve();
          }
          function inspect() {
            if (finished) return;
            try {
              assertLease(); blockCheck();
              if (!visible(modal)) { finish(); return; }
              const elapsed = Date.now() - started;
              if (elapsed >= SUBMIT_VERIFY_MS) {
                finish(new Error('提交弹窗在延长观察后仍未关闭；保留待核对任务，不重复提交')); return;
              }
              if (!warned && elapsed >= 30000) {
                warned = true;
                log('提交弹窗尚未关闭，继续观察最多3分钟；切回页面时立即检查，不重复点击提交');
                phase('提交后页面响应较慢，正在延长观察；不会重复提交');
              }
              clearTimeout(timer); timer = setTimeout(inspect, 1000);
            } catch (error) { finish(error); }
          }
          observer = new MutationObserver(inspect);
          observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true,
            attributeFilter: ['class', 'style', 'hidden', 'aria-hidden'] });
          window.addEventListener('focus', inspect);
          document.addEventListener('visibilitychange', inspect);
          inspect();
        });
      }
      function pendingHit(run, scan) {
        const hits = scan.items.filter(x => x.name === run.pending.name);
        if (hits.length > 1) throw new Error('任务名在调控列表中出现 ' + hits.length + ' 次；结果待人工核对');
        if (!hits.length) return null;
        const hit = hits[0];
        if (hit.budgetCents !== run.pending.budgetCents || hit.hours !== run.hours ||
            hit.mode !== '一键起量' || hit.goal !== '直播间购买' || hit.day !== run.day ||
            !Number.isFinite(hit.createdAt) || hit.createdAt <= 0 || hit.createdAt > Date.now() + 60000) {
          throw new Error('任务已出现但预算、时长、创建时间或目标与本轮参数不一致');
        }
        if ((run.confirmed || []).some(x => x.id === hit.id)) throw new Error('任务已在本轮确认记录中，停止以避免重复计数');
        return hit;
      }
      async function verifyFirstSpeedPending(run) {
        assertLease();
        if (run.pending?.skipListCheck) throw new Error('提交时未能确认弹窗关闭，保留原提交记录，可跳过本步继续');
        if (localDay() !== run.day) throw new Error('核对期间已跨日，保留原首轮待核对记录');
        phase('按原任务名称只读核对调速首轮，不重复提交');
        if (run.status === 'submitting' && !run.verificationRefresh) {
          phase('等待千川同步首轮任务，稍后只读核对一次');
          await new Promise(resolve => setTimeout(resolve, 12000));
        }
        let scan, loadingIssue = '';
        try {
          scan = await scanToday();
        } catch (error) {
          if (!/等待超时|列表尚未稳定/.test(error.message)) throw error;
          loadingIssue = error.message;
        }
        assertLease();
        const hit = scan ? pendingHit(run, scan) : null;
        delete run.activeDuringVerify;
        if (!hit && scan && run.orchestrationId) {
          const active = scan.items.filter(isActiveSpeedTask);
          if (active.length) {
            assertIdentity();
            run.activeDuringVerify = active.map(item => item.id);
            stopRun('同计划已有在投一键调速任务 ' + run.activeDuringVerify.join('、') +
              '，跳过调速首轮，保留原提交待核对记录', 'needs_review');
            return;
          }
        }
        if (!hit) {
          throw new Error('未核对到原首轮任务「' + run.pending.name + '」（预算 ' + yuan(run.pending.budgetCents) +
            ' 元，时长 ' + run.hours + ' 小时）' + (loadingIssue ? '，' + loadingIssue : '') + '，保留待核对记录');
        }
        run.confirmed.push({ name: hit.name, id: hit.id, budgetCents: hit.budgetCents, createdAt: hit.createdAt });
        run.pending = null;
        run.lastTodayCents = scan.totalCents;
        stopRun('首轮任务 ' + hit.id + ' 已核对' + (hit.state ? '，平台显示：' + hit.state : ''), 'complete');
      }

      async function verifyPending() {
        const run = state.run;
        if (!run || !run.pending) throw new Error('没有待核对的提交');
        if (run.firstOnly) return await verifyFirstSpeedPending(run);
        phase('提交后只在“调控”页核对结果，不在此页创建任务');
        const deadline = Date.now() + SUBMIT_VERIFY_MS;
        let scan, hit;
        for (let attempt = 1; attempt <= MAX_VERIFY_SCANS; attempt++) {
          assertLease();
          if (localDay() !== run.day) throw new Error('核对期间已跨日，停止自动续投');
          let transientError = '';
          try { scan = await scanToday(); }
          catch (error) {
            // 仅重试加载类错误；账户/计划、权限、筛选和预算等不一致仍立即停止。
            if (!/等待超时|列表尚未稳定/.test(error.message)) throw error;
            transientError = error.message; scan = null;
          }
          assertLease();
          hit = scan ? pendingHit(run, scan) : null;
          if (hit) break;
          if (attempt === MAX_VERIFY_SCANS || Date.now() >= deadline) {
            throw new Error('提交后自动核对仍未找到唯一且参数吻合的任务' +
              (transientError ? '：' + transientError : '') + '；保留待核对记录');
          }
          log('提交后第 ' + attempt + ' 次核对尚未确认' + (transientError ? '：' + transientError : '：新任务暂未进入列表') +
            '；5秒后再次只读核对，不重复提交');
          phase('正在自动核对已提交任务（第 ' + (attempt + 1) + ' 次），确认后自动恢复倒计时');
          await new Promise(resolve => setTimeout(resolve, VERIFY_RETRY_MS));
        }
        run.confirmed.push({ name: hit.name, id: hit.id, budgetCents: hit.budgetCents, createdAt: hit.createdAt });
        run.pending = null;
        run.lastTodayCents = scan.totalCents;
        run.nextAt = hit.createdAt + run.intervalMinutes * 60000;
        if (state.stopAfterSubmit) {
          stopRun('当前提交已核对成功，按停止请求结束自动续投');
        } else if (scan.totalCents + run.budgetCents > run.capCents) {
          stopRun('当前计划今日已安排 ' + yuan(scan.totalCents) + ' 元，下一次将超过上限 ' + yuan(run.capCents) + ' 元', 'complete');
        } else if (localDay(new Date(run.nextAt)) !== run.day) {
          stopRun('下一次调控时间已跨日，本轮结束', 'complete');
        } else if (Date.now() - run.nextAt > LATE_MS) {
          stopRun('任务已确认，但下一轮预定时间已超过5分钟，不自动补投');
        } else {
          run.status = 'scheduled';
          run.reason = '';
          saveRun();
          phase('已核对任务 ' + hit.id + '；下次执行 ' + timeText(run.nextAt));
          log('已确认任务 ' + hit.name + '（' + hit.id + '），今日累计 ' + yuan(scan.totalCents) + ' 元');
          report('等待下次自动调控');
        }
      }
      function scheduleFromActiveTask(run, scan) {
        const active = scan.items.filter(x => /调控中/.test(x.state) &&
          x.mode === '一键起量' && x.goal === '直播间购买');
        if (!active.length) return false;
        active.sort((a, b) => b.createdAt - a.createdAt ||
          (BigInt(b.id) > BigInt(a.id) ? 1 : -1));
        const hit = active[0];
        if (hit.createdAt > Date.now() + 60000) throw new Error('调控中任务的创建时间晚于当前时间，无法恢复倒计时');
        if ((run.confirmed || []).some(x => x.id === hit.id)) {
          throw new Error('上一轮任务 ' + hit.id + ' 仍显示调控中；请等待平台更新后再决定是否续投');
        }
        run.confirmed.push({ name: hit.name, id: hit.id, budgetCents: hit.budgetCents,
          createdAt: hit.createdAt, source: 'existing' });
        run.lastTodayCents = scan.totalCents;
        run.nextAt = hit.createdAt + run.intervalMinutes * 60000;
        if (run.firstOnly) {
          stopRun('已核对现有调控任务 ' + hit.id + '，无需重复创建首轮', 'complete');
        } else if (scan.totalCents + run.budgetCents > run.capCents) {
          stopRun('已找到调控中任务 ' + hit.id + '；下一次将超过当日上限', 'complete');
        } else if (localDay(new Date(run.nextAt)) !== run.day) {
          stopRun('已找到调控中任务 ' + hit.id + '；下次调控时间已跨日', 'complete');
        } else if (Date.now() - run.nextAt > LATE_MS) {
          stopRun('已找到调控中任务 ' + hit.id + '；错过预定时间超过 5 分钟，不自动补投');
        } else {
          run.status = 'scheduled';
          saveRun();
          phase('已找到调控中任务 ' + hit.id + '；下次执行 ' + timeText(run.nextAt));
          log('按现有任务创建时间 ' + timeText(hit.createdAt) + ' 恢复倒计时；今日累计 ' +
            yuan(scan.totalCents) + ' 元；本次不重复提交');
          report('已从调控中任务恢复定时，等待下一轮');
        }
        return true;
      }
      function firstSubmitKey(run) {
        return planRunKey(run) + '-first-submit-' + run.day;
      }
      function hasSubmittedToday(run, previous) {
        return GM_getValue(firstSubmitKey(run), false) || previous.some(item =>
          item?.accountId === run.accountId && item.planId === run.planId && runDay(item) === run.day &&
          (item.pending || item.confirmed?.length > 0));
      }
      function isActiveSpeedTask(item) {
        return !!item.id && /^调控中(?:\s|$)/.test(item.state) && item.mode === '一键起量' && item.goal === '直播间购买';
      }

      async function findActiveSpeedTask() {
        for (const [day, label] of [[localDay(), '今天'], [localDay(new Date(Date.now() - 86400000)), '昨天']]) {
          const scan = await scanToday(day, label);
          const active = scan.items.find(isActiveSpeedTask);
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

      async function submitOnce(directFirst = false) {
        const run = state.run;
        if (!run || run.status !== 'scheduled') throw new Error('轮次状态不允许提交');
        if (localDay() !== run.day) { stopRun('已跨到新的一天', 'complete'); return; }
        assertIdentity();
        const orchestratedFirst = run.firstOnly && !!run.orchestrationId;
        if (run.firstOnly && !orchestratedFirst) {
          let existing;
          try { existing = await findActiveSpeedTask(); }
          catch (error) { run.preflightFailed = true; throw error; }
          if (existing) {
            run.confirmed.push({ id: existing.id, source: 'existing' });
            stopRun('已有在投一键调速任务 ' + existing.id + '，跳过调速首轮', 'complete');
            return;
          }
        }
        const firstKey = firstSubmitKey(run);
        if (orchestratedFirst && (!directFirst || GM_getValue(firstKey, false))) {
          run.skippedPriorSubmission = true;
          stopRun('本助手今天已有该计划的提交记录，跳过调速首轮', 'complete');
          return;
        }
        if (directFirst && !GM_getValue(firstKey, false)) {
          if (run.budgetCents > run.capCents) throw new Error('首轮预算超过该计划当日上限');
          phase('今日首次启动，直接创建首轮一键调速');
        } else {
          directFirst = false;
          phase('提交前只读核对该计划今日预算；随后返回计划列表，从“一键调速 +”创建');
          let scan = await scanToday();
          while (scan.items.some(x => /调控中/.test(x.state) &&
            (run.confirmed || []).some(confirmed => confirmed.id === x.id))) {
            if (Date.now() - run.nextAt > LATE_MS) {
              throw new Error('上一轮任务在预定时间后 5 分钟仍显示调控中，未重复提交');
            }
            phase('上一轮任务仍显示调控中，10 秒后重新核对；此时不会重复提交');
            await new Promise(resolve => setTimeout(resolve, 10000));
            if (state.stopRequested) throw new Error('用户请求停止，未继续提交');
            scan = await scanToday();
          }
          if (scheduleFromActiveTask(run, scan)) return;
          if (scan.totalCents + run.budgetCents > run.capCents) {
            stopRun('当前计划今日已安排 ' + yuan(scan.totalCents) + ' 元；再提交 ' + yuan(run.budgetCents) + ' 元将超过上限 ' + yuan(run.capCents) + ' 元', 'complete');
            return;
          }
        }
        const name = taskName(run);
        let modal;
        try { modal = await openCreateModal(); }
        finally { state.awaitingSpeedForm = false; }
        let submit;
        try {
          await prepareModal(modal, run, name);
          submit = one(Array.from(modal.querySelectorAll('button.main-vmok-plugin-button'))
            .filter(x => text(x) === '提交'), '一键调速提交按钮');
          if (submit.disabled) throw new Error('平台提交按钮不可用');
        } catch (error) {
          const cancel = Array.from(modal.querySelectorAll('button.main-vmok-plugin-button'))
            .filter(x => visible(x) && text(x) === '取消');
          if (error.code !== 'SPEED_POPUP' && cancel.length === 1) {
            try { await click(cancel[0], '关闭未提交的调控弹窗'); }
            catch (closeError) { log('未能自动关闭未提交弹窗：' + closeError.message); }
          }
          throw error;
        }
        await click(submit, '提交一键起量任务', target => {
          if (orchestratedFirst && run.promotionRefresh?.continuing && run.promotionRefresh.nextAt === run.nextAt && !totalOwnsSpeedRound(run)) {
            throw new Error('总控步骤已停止或切换，未提交调控任务');
          }
          if (target.disabled || state.stopRequested || localDay() !== run.day) throw new Error('提交按钮不可用、已停止或跨日，任务尚未提交');
          if (target.closest('[role="dialog"]') !== modal || createModal() !== modal) throw new Error('一键调速提交前表单已变化');
          if (directFirst && GM_getValue(firstKey, false)) throw new Error('本计划今日已有提交记录，请重新核对');
          GM_setValue(firstKey, true);
          if (directFirst) run.lastTodayCents = run.budgetCents;
          run.pending = { name, budgetCents: run.budgetCents, clickedAt: Date.now(), hiddenAtSubmit: document.hidden };
          if (orchestratedFirst) run.pending.skipListCheck = true;
          run.status = 'submitting';
          saveRun();
          log('提交前锁定任务 ' + name + '；预算 ' + yuan(run.budgetCents) + ' 元，时长 ' + run.hours + ' 小时；页面' + (document.hidden ? '位于后台' : '位于前台'));
        });
        await waitSubmittedModal(modal);
        if (orchestratedFirst) {
          assertLease();
          run.submittedWithoutReview = { name: run.pending.name, dialogClosedAt: Date.now() };
          run.pending = null;
          stopRun('一键调速已提交，弹窗已关闭，继续下一步', 'complete');
          return;
        }
        await verifyPending();
      }
      function speedPromotionPopup() {
        const selector = 'dialog[open],[role="dialog"],[role="alertdialog"],[aria-modal="true"],.main-vmok-plugin-modal__wrap,' +
          '.tools-vmok-plugin-modal__wrap,.overall-release-modal-v2-wrap,.overall-star-material-guide-modal-wrap,.star-aigc-montage-modal,.shepherd-element';
        const words = el => [text(el), el.getAttribute('alt'), ...Array.from(el.querySelectorAll('img[alt]'), img => img.getAttribute('alt'))].filter(Boolean).join(' ');
        const known = label => /全店托管重磅升级|单号单账户升级多号多账户投放|立即开启全店托管|^低效计划清理通知|千川体验小调研|星选素材已支持|开启联盟合作达人自动投/.test(label.replace(/\s+/g, ''));
        const roots = new Set(Array.from(document.querySelectorAll(selector)).filter(visible));
        const createForms = Array.from(roots).filter(el => {
          const label = words(el);
          const completeForm = label.includes('调控总预算') && label.includes('调控时长');
          const platformDialog = el.getAttribute('role') === 'dialog' &&
            /(?:^|\s)aurora-qc-modal(?:\s|$)/.test(String(el.className || ''));
          const opening = state.awaitingSpeedForm && /^新建调控任务\s*调控工具\s*一键调速/.test(label.trim());
          return label.includes('新建调控任务') && (completeForm || platformDialog || opening);
        });
        // 无语义角色的宣传浮层，仅从已识别标题向上寻找 fixed 容器；普通页面横幅不算弹窗。
        for (const title of document.querySelectorAll('h1,h2,h3,h4,[role="heading"],[class*="title" i],img[alt]')) {
          if (!visible(title) || !known(words(title)) || text(title).length > 150) continue;
          const dialog = title.closest(selector);
          if (dialog && visible(dialog)) { roots.add(dialog); continue; }
          for (let parent = title.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
            if (getComputedStyle(parent).position === 'fixed' && visible(parent)) { roots.add(parent); break; }
          }
        }
        const protectedText = /验证码|滑块|安全验证|人机验证|扫码|登录失效|重新登录|请先登录|会话过期|权限不足|访问受限|平台风控|新建追投任务|编辑预算|确认删除|确定删除|确认提交|确认支付|支付密码/;
        let unrelated = null;
        for (const el of roots) {
          const label = words(el);
          if (protectedText.test(label)) return { protected: true, label: label.slice(0, 100) };
          // 忽略创建表单及其容器，同时继续检查独立出现的验证码等受保护弹窗。
          if (createForms.some(form => el === form || form.contains?.(el) ||
              (el.contains?.(form) && label.includes('新建调控任务')))) continue;
          if (label.includes('新建调控任务') && label.includes('调控总预算') && label.includes('调控时长')) continue;
          const summary = label.slice(0, 100) || '未命名弹窗';
          if (!known(label) && (label.includes('新建调控任务') ||
              Array.from(el.querySelectorAll('button,[role="button"],input[type="submit"]')).some(button =>
                visible(button) && (button.getAttribute('type') === 'submit' || /^(提交|删除|去删除|支付|充值|保存)/.test(text(button)) ||
                  (/^(确认|确定)/.test(text(button)) && /预算|追投|调控|删除|支付|充值|暂停/.test(label)))))) {
            return { protected: true, label: summary };
          }
          unrelated ||= { protected: false, label: summary };
        }
        return unrelated;
      }
      function speedRoundLate(run) {
        const recovering = run.promotionRefresh?.nextAt === run.nextAt && run.promotionRefresh.continuing;
        return !recovering && Date.now() - run.nextAt > LATE_MS;
      }
      function refreshSpeedPromotion(run) {
        if (state.reloading) return true;
        if (!run || run.owner !== tabToken || run.status !== 'scheduled' || run.pending ||
            state.stopRequested || run.day !== localDay() || Date.now() < run.nextAt) return false;
        const popup = speedPromotionPopup();
        if (!popup || popup.protected) return false;
        assertLease();
        if (urlContext().accountId !== run.accountId) throw new Error('推广弹窗出现时账户已变化，未刷新或提交');
        if (speedRoundLate(run)) throw new Error('弹窗出现时已错过本轮预定时间超过 5 分钟');
        const previous = run.promotionRefresh?.nextAt === run.nextAt ? run.promotionRefresh.attempts : 0;
        run.promotionRefresh = { nextAt: run.nextAt, attempts: previous + 1, requestedAt: Date.now(), continuing: true };
        run.refreshRequestedFor = run.nextAt;
        run.refreshCompletedFor = 0;
        phase('遇到千川弹窗，刷新后继续设置原调控任务');
        log('第 ' + (previous + 1) + ' 次刷新，保留原轮次和参数。弹窗：' + popup.label);
        saveRun(); // 提交状态、原定时间、预算及已确认任务均保留，不创建新轮次。
        state.reloading = true;
        location.reload();
        return true;
      }
      function refreshSpeedVerification(run, error) {
        if (error?.code !== 'SPEED_POPUP' || !run?.pending || run.firstOnly || run.status !== 'submitting' ||
            run.owner !== tabToken || run.day !== localDay() || urlContext().accountId !== run.accountId) return false;
        assertLease();
        run.pending.popupRefreshAt = Date.now();
        run.pending.stopAfterVerify = state.stopAfterSubmit || !!run.pending.stopAfterVerify;
        phase('提交后遇到千川弹窗，刷新后核对原任务');
        saveRun();
        state.reloading = true;
        location.reload();
        return true;
      }
      async function refreshBeforeNextRound(run) {
        assertLease();
        assertIdentity();
        phase('下一轮已到点，返回锁定计划列表后刷新网页');
        await closeTasks();
        await wait(() => {
          try { return assertIdentity().row || null; }
          catch (_) { return null; }
        }, '刷新前锁定计划列表', 20000);
        if (state.stopRequested) throw new Error('用户请求停止，未刷新或提交下一轮');
        assertLease();
        run.refreshRequestedFor = run.nextAt;
        run.refreshCompletedFor = 0;
        saveRun();
        log('下一轮到点；已返回锁定计划列表，准备刷新网页');
        state.reloading = true;
        location.reload();
      }
      async function resumeAfterRefresh(run) {
        phase('网页已刷新，等待锁定计划和一键调速入口重新加载');
        const ready = await wait(() => {
          if (speedPromotionPopup()?.protected === false) return 'promotion';
          try {
            const identity = assertIdentity();
            if (identity.drawer) return identity;
            const row = identity.row;
            if (!row) return null;
            const labels = Array.from(row.querySelectorAll('td:nth-child(6) [class*="taskLabel-"]'))
              .filter(x => text(x) === '一键调速');
            return labels.length === 1 ? labels[0].closest('[class*="assistTask-"]')
              ?.querySelector('iconpark-icon[name="oc-icon-plus"]') : null;
          } catch (_) { return null; }
        }, '刷新后锁定计划和一键调速“+”入口', 30000);
        if (ready === 'promotion' || speedPromotionPopup()?.protected === false) {
          refreshSpeedPromotion(run);
          return false;
        }
        if (state.stopRequested) throw new Error('用户请求停止，未提交下一轮');
        if (speedRoundLate(run)) throw new Error('刷新后错过预定时间超过 5 分钟；不自动补投');
        assertLease();
        run.refreshCompletedFor = run.nextAt;
        saveRun();
        log('网页刷新完成；已重新确认锁定计划和一键调速创建入口');
        return true;
      }
      async function cycle(first, directFirst = false) {
        if (state.busy) return;
        state.busy = true;
        state.stopRequested = false;
        state.stopAfterSubmit = false;
        render();
        try {
          const run = state.run;
          if (!run || run.owner !== tabToken || run.status !== 'scheduled') throw new Error('当前标签页没有可执行的轮次');
          if (!first && speedRoundLate(run)) throw new Error('错过预定时间超过 5 分钟；不自动补投');
          if (!first && Date.now() < run.nextAt) return;
          if (refreshSpeedPromotion(run)) return;
          if (first && run.promotionRefresh?.nextAt === run.nextAt && run.promotionRefresh.continuing) {
            phase('网页已刷新，等待恢复原调控任务');
            await wait(() => {
              try { return assertIdentity(); } catch (_) { return null; }
            }, '刷新后锁定的直播计划', 30000);
          } else if (!first) {
            if (run.refreshRequestedFor !== run.nextAt) {
              await refreshBeforeNextRound(run);
              return;
            }
            if (run.refreshCompletedFor !== run.nextAt && !await resumeAfterRefresh(run)) return;
          }
          if (state.stopRequested) throw new Error('用户请求停止，未提交下一轮');
          await submitOnce(directFirst);
        } catch (error) {
          if (error?.code === 'SPEED_POPUP') {
            try { if (refreshSpeedPromotion(state.run) || refreshSpeedVerification(state.run, error)) return; }
            catch (refreshError) { error = refreshError; }
          }
          const message = error && error.message || String(error);
          if (state.run) {
            if (state.run.pending || state.run.status === 'submitting') stopRun(message + '；结果不明确，请先到调控页核对任务，禁止直接重提', 'needs_review');
            else stopRun(message);
          } else phase('执行停止：' + message);
        } finally {
          state.busy = false;
          render();
        }
      }
      async function start(firstOnly = false, orchestrationId = '') {
        if (state.busy) return;
        try {
          const saved = GM_getValue(RUN_KEY, null);
          if (saved && ['scheduled', 'submitting', 'needs_review'].includes(saved.status)) {
            throw new Error('已有未结束的一键调速轮次，请先处理或停止');
          }
          if (state.run && ['scheduled', 'submitting', 'needs_review'].includes(state.run.status)) {
            throw new Error('已有运行或待核对轮次，请先处理');
          }
          if (!state.lock) throw new Error('请先锁定当前直播计划');
          const other = retireOldPlanLease(state.lock, saved);
          if (activeRun(other)) throw new Error('该计划今天已有其他标签页的运行或待核对轮次（开始于 ' +
            timeText(other.startedAt) + '）；请在原计划标签页处理，避免重复提交');
          const form = readCfg();
          assertIdentity(true);
          if (!tabToken) throw new Error('浏览器未提供可跨刷新识别的当前标签页');
          const run = {
            ...state.lock, ...form, owner: tabToken, day: localDay(), status: 'scheduled',
            startedAt: Date.now(), nextAt: Date.now(), confirmed: [], pending: null,
            firstOnly: firstOnly === true, orchestrationId,
            lastTodayCents: 0, lastScanAt: 0, logs: [], reason: ''
          };
          const previousOwnerRun = other?.owner ? GM_getValue('qc-live-speed-scheduler-run-v2-' + other.owner, null) : null;
          const directFirst = !hasSubmittedToday(run, [saved, previousOwnerRun]);
          run.firstCycle = { nextAt: run.nextAt, directFirst };
          state.run = run;
          saveRun();
          log(directFirst ? '今日首次启动，按设定金额和时长创建首轮' : (firstOnly && orchestrationId ? '今日已有本助手提交记录，检查本地记录后跳过首轮' : '今日已有本助手提交记录，先核对再启动'));
          await cycle(true, directFirst);
        } catch (error) { phase('启动失败：' + error.message); }
      }
      function localTakeoverSource(lock, lease) {
        if (state.run && state.run.accountId === lock.accountId && state.run.planId === lock.planId &&
            state.run.takeoverCheckPending) return state.run.takeoverSource;
        if (!activeRun(lease)) return null;
        const key = 'qc-live-speed-scheduler-run-v2-' + lease.owner;
        let source = GM_getValue(key, null);
        if (!source) {
          const legacy = GM_getValue(LEGACY_RUN_KEY, null);
          if (legacy && legacy.owner === lease.owner && legacy.startedAt === lease.startedAt) source = legacy;
        }
        if (source && (source.owner !== lease.owner || source.startedAt !== lease.startedAt ||
            source.accountId !== lock.accountId || source.planId !== lock.planId)) {
          throw new Error('旧轮次记录与计划锁不一致，未接管');
        }
        if (source?.takeoverCheckPending) {
          const inherited = source.takeoverSource;
          if (inherited && (inherited.accountId !== lock.accountId || inherited.planId !== lock.planId)) {
            throw new Error('上次接管保留的任务信息与当前计划不一致');
          }
          return inherited || { owner: source.owner, startedAt: source.startedAt, status: source.status,
            accountId: source.accountId, planId: source.planId, pending: null };
        }
        const status = source?.status || lease.status;
        const missingPending = !source?.pending && ['submitting', 'needs_review'].includes(status);
        return source ? { owner: source.owner, startedAt: source.startedAt, status, missingPending,
          accountId: source.accountId, planId: source.planId, day: source.day,
          hours: source.hours, pending: source.pending ? { ...source.pending } : null } :
          { owner: lease.owner, startedAt: lease.startedAt, status, missingPending, day: lease.day,
            accountId: lock.accountId, planId: lock.planId, pending: null };
      }
      function verifyTakeoverPending(source, scan, today) {
        if (!source?.pending && !source?.missingPending) return;
        const sourceDay = runDay(source);
        if (sourceDay && sourceDay < today) {
          log('旧轮次的待确认记录属于 ' + sourceDay + '，接管按今天的平台任务恢复倒计时');
          return;
        }
        const p = source.pending;
        if (!p) throw new Error('旧轮次缺少待确认的任务信息，无法从今日列表核实提交结果');
        const hits = scan.items.filter(item => item.name === p.name);
        if (sourceDay !== today || hits.length !== 1 || hits[0].day !== today ||
            hits[0].budgetCents !== p.budgetCents || hits[0].hours !== source.hours ||
            hits[0].mode !== '一键起量' || hits[0].goal !== '直播间购买') {
          throw new Error('今日待确认提交尚未匹配。任务名 ' + p.name + '，预算 ' + yuan(p.budgetCents) +
            ' 元，时长 ' + source.hours + ' 小时，同名结果 ' + hits.length + ' 条。请在千川核实后再次点击本机接管');
        }
      }
      function scheduleTakeover(run, scan) {
        run.lastTodayCents = scan.totalCents;
        run.lastScanAt = Date.now();
        const items = scan.items.filter(item => item.day === run.day &&
          item.mode === '一键起量' && item.goal === '直播间购买');
        if (items.some(item => !Number.isFinite(item.createdAt) || item.createdAt > Date.now() + 60000)) {
          throw new Error('今日任务创建时间无法确认，未恢复自动续投');
        }
        items.sort((a, b) => b.createdAt - a.createdAt);
        const latest = items[0];
        if (latest) GM_setValue(firstSubmitKey(run), true);
        run.confirmed = latest ? [{ name: latest.name, id: latest.id, budgetCents: latest.budgetCents,
          createdAt: latest.createdAt, source: 'local-takeover' }] : [];
        run.nextAt = latest ? latest.createdAt + run.intervalMinutes * 60000 : Date.now();
        run.pending = null;
        run.takeoverCheckPending = false;
        if (scan.totalCents + run.budgetCents > run.capCents) {
          stopRun('本机接管核对完成；下一次预算将超过当日上限', 'complete');
        } else if (localDay(new Date(run.nextAt)) !== run.day) {
          stopRun('本机接管核对完成；下一次调控时间已跨日', 'complete');
        } else if (Date.now() - run.nextAt > LATE_MS) {
          stopRun('本机接管核对完成；最近任务的续投时间已超过5分钟，不自动补投');
        } else {
          run.status = 'scheduled';
          run.reason = '';
          saveRun();
          phase(latest ? '本机已接管；按最近任务恢复定时，下次 ' + timeText(run.nextAt) :
            '本机已接管；今日没有一键调速任务，下一次检查后创建首轮');
          log(latest ? '接管核对任务 ' + latest.id + '；按创建时间 ' + timeText(latest.createdAt) + ' 恢复倒计时' :
            '本机接管核对：今日无匹配任务，等待定时检查后创建首轮');
          report('本机接管核对完成；仅接管本浏览器同一计划的记录，不影响其他电脑');
        }
      }
      async function takeoverLocal() {
        if (state.busy || state.reloading) return;
        let claimed = false;
        state.busy = true; render();
        try {
          if (!state.lock || !tabToken) throw new Error('请先锁定当前计划');
          if (activeRun(state.run) && (state.run.accountId !== state.lock.accountId || state.run.planId !== state.lock.planId)) {
            throw new Error('本标签页还有其他计划的轮次，请先停止后再接管');
          }
          const form = readCfg();
          assertIdentity();
          const lock = { ...state.lock }, key = planRunKey(lock);
          const lease = GM_getValue(key, null);
          const saved = GM_getValue(RUN_KEY, null);
          const sourceLease = activeRun(lease) ? lease : activeRun(saved) ? saved : state.run;
          const source = localTakeoverSource(lock, sourceLease);
          if (activeRun(saved) && (saved.accountId !== lock.accountId || saved.planId !== lock.planId)) {
            throw new Error('本标签页保存着其他计划的轮次，未接管');
          }
          const latestLease = GM_getValue(key, null);
          if (JSON.stringify(latestLease) !== JSON.stringify(lease)) throw new Error('计划运行权正在变化，请稍后重试接管');
          const run = { ...lock, ...form, owner: tabToken, day: localDay(), status: 'needs_review',
            startedAt: Math.max(Date.now(), Number(lease?.startedAt || 0) + 1, Number(source?.startedAt || 0) + 1), nextAt: 0,
            confirmed: [], pending: null, lastTodayCents: 0, lastScanAt: 0, logs: [],
            reason: '本机接管中，仅核对今日任务', takeoverCheckPending: true, takeoverSource: source };
          state.run = run;
          // Reserve ownership before any asynchronous page work. Old pages fail assertLease before clicking.
          GM_setValue(key, { owner: run.owner, startedAt: run.startedAt, day: run.day,
            status: run.status, updatedAt: Date.now(), takeoverFrom: source?.owner || '' });
          claimed = true;
          state.stopRequested = false; state.stopAfterSubmit = false;
          saveRun();
          log('开始本机接管；已阻止本浏览器旧标签页后续操作，正在只读核对今日任务');
          await new Promise(resolve => setTimeout(resolve, 250));
          assertLease();
          const scan = await scanToday();
          assertLease();
          if (state.stopRequested) throw new Error('用户已停止接管核对');
          const sourceKey = source?.owner ? 'qc-live-speed-scheduler-run-v2-' + source.owner : '';
          const currentSource = sourceKey ? GM_getValue(sourceKey, null) : null;
          if (currentSource && currentSource.startedAt === source.startedAt && currentSource.pending &&
              JSON.stringify(currentSource.pending) !== JSON.stringify(source.pending)) {
            run.takeoverSource = { ...source, missingPending: false, day: currentSource.day, hours: currentSource.hours,
              pending: { ...currentSource.pending } };
            throw new Error('旧标签页出现新的待确认提交，接管已暂停，请先核对');
          }
          verifyTakeoverPending(source, scan, run.day);
          if (source?.pending && runDay(source) === run.day) {
            log('千川已确认旧轮次的提交，按今日任务恢复定时');
          }
          scheduleTakeover(run, scan);
          if (sourceKey && source.owner !== tabToken && currentSource &&
              currentSource.startedAt === source.startedAt && currentSource.accountId === lock.accountId && currentSource.planId === lock.planId) {
            GM_setValue(sourceKey, { ...currentSource, status: 'stopped', nextAt: 0,
              reason: '本浏览器已由其他标签页接管', takenOverBy: tabToken, takenOverAt: Date.now() });
          }
        } catch (error) {
          const message = error?.message || String(error);
          if (claimed) stopRun(message, 'needs_review');
          else phase('本机接管未开始：' + message);
        } finally { state.busy = false; render(); }
      }
      function requestStop() {
        if (state.busy && state.run?.takeoverCheckPending) {
          state.stopRequested = true;
          phase('已请求停止；本机接管核对结束后不会自动提交');
          return;
        }
        if (!state.run || !['scheduled', 'submitting'].includes(state.run.status)) return;
        if (state.run.status === 'submitting' && state.run.pending?.popupRefreshAt) {
          state.stopAfterSubmit = true;
          state.run.pending.stopAfterVerify = true;
          saveRun();
          phase('已请求停止；待当前提交结果核对后结束');
        } else if (state.reloading) {
          stopRun('用户停止自动续投；下一轮刷新后不会提交');
        } else if (state.busy && state.run.status === 'submitting') {
          state.stopAfterSubmit = true;
          phase('已请求停止；待当前提交结果核对后结束');
        } else if (state.busy) {
          state.stopRequested = true;
          phase('已请求停止；当前检查结束后不再提交');
        } else stopRun('用户停止自动续投');
      }
      async function reconcile() {
        if (state.busy || !state.run || state.run.status !== 'needs_review' || !state.run.pending) return;
        state.busy = true; render();
        try {
          if (!tabToken || state.run.owner !== tabToken) throw new Error('请在原启动标签页核对并恢复定时');
          if (state.run.day !== localDay()) throw new Error('已跨日，不能恢复昨日自动续投');
          assertIdentity();
          const run = state.run, p = run.pending;
          const scan = await scanToday();
          const hits = scan.items.filter(x => x.name === p.name);
          if (hits.length !== 1 || hits[0].budgetCents !== p.budgetCents ||
              hits[0].hours !== run.hours || hits[0].day !== run.day ||
              hits[0].mode !== '一键起量' || hits[0].goal !== '直播间购买') {
            throw new Error('未找到唯一且参数吻合的任务；仍需人工核对');
          }
          const hit = hits[0];
          if ((run.confirmed || []).some(x => x.id === hit.id)) throw new Error('任务已在本轮确认记录中，停止以避免重复计数');
          run.confirmed.push({ name: hit.name, id: hit.id,
            budgetCents: hit.budgetCents, createdAt: hit.createdAt });
          run.pending = null;
          run.lastTodayCents = scan.totalCents;
          run.nextAt = hit.createdAt + run.intervalMinutes * 60000;
          if (run.firstOnly) {
            stopRun('首轮任务 ' + hit.id + ' 已核对，后续由人工操作', 'complete');
          } else if (scan.totalCents + run.budgetCents > run.capCents) {
            stopRun('已核对任务 ' + hit.id + '；下一次将超过当日上限', 'complete');
          } else if (localDay(new Date(run.nextAt)) !== run.day) {
            stopRun('已核对任务 ' + hit.id + '；下次调控时间已跨日', 'complete');
          } else if (Date.now() - run.nextAt > LATE_MS) {
            stopRun('已核对任务 ' + hit.id + '；错过预定时间超过 5 分钟，不自动补投');
          } else {
            run.status = 'scheduled';
            run.reason = '';
            saveRun();
            phase('已核对任务 ' + hit.id + '；下次执行 ' + timeText(run.nextAt));
            log('已确认任务 ' + hit.name + '（' + hit.id + '），恢复本轮定时；今日累计 ' + yuan(scan.totalCents) + ' 元');
            report('已恢复本轮自动续投，等待下次调控');
          }
        } catch (error) { phase('核对未完成：' + error.message); report(error.message); }
        finally { state.busy = false; render(); }
      }
      async function recoverSubmitting() {
        const run = state.run;
        if (document.hidden || state.busy || state.reloading || !run ||
            run.owner !== tabToken || run.status !== 'submitting' || !run.pending) return;
        state.busy = true;
        render();
        try {
          // 页面从后台恢复后只核对已提交任务，不重新打开创建弹窗或重复提交。
          if (run.pending.popupRefreshAt) {
            if (Date.now() - run.pending.popupRefreshAt < TICK_MS) return;
            await wait(() => {
              try { return assertIdentity(); } catch (_) { return null; }
            }, '刷新后核对原调控任务', 30000);
            state.stopAfterSubmit ||= !!run.pending.stopAfterVerify;
          }
          await verifyPending();
        } catch (error) {
          try { if (refreshSpeedVerification(run, error)) return; }
          catch (refreshError) { error = refreshError; }
          const message = error && error.message || String(error);
          if (state.run?.pending || state.run?.status === 'submitting') {
            stopRun(message + '；结果不明确，请先到调控页核对任务，禁止直接重提', 'needs_review');
          } else {
            phase('提交结果核对失败：' + message);
          }
        } finally {
          state.busy = false;
          render();
        }
      }
      function totalOwnsSpeedRound(run) {
        const total = loadRun();
        const step = total?.steps[total.idx];
        return total?.status === 'running' && total.tab === TAB && step?.kind === 'speed' && step.sub === 'started' &&
          run.orchestrationId === total.id + ':' + step.code && run.accountId === step.accountId && run.planId === step.planId;
      }
      function timerTick() {
        const run = state.run;
        if (!run || run.owner !== tabToken || state.reloading) return;
        if (run.status === 'submitting') {
          recoverSubmitting();
          return;
        }
        const recovering = run.promotionRefresh?.nextAt === run.nextAt && run.promotionRefresh.continuing;
        if (run.status !== 'scheduled' || state.busy || (run.firstOnly && !recovering)) return;
        const saved = GM_getValue(RUN_KEY, null);
        const plan = GM_getValue(planRunKey(run), null);
        if (!saved || saved.startedAt !== run.startedAt || saved.owner !== tabToken || saved.status !== 'scheduled' ||
            !plan || plan.startedAt !== run.startedAt || plan.owner !== tabToken || plan.status !== 'scheduled') {
          if (saved && saved.startedAt === run.startedAt) state.run = saved;
          phase('该计划运行记录已改变；本标签页不再自动执行');
          return;
        }
        if (localDay() !== run.day) { stopRun('日期已变更，本轮结束', 'complete'); return; }
        if (recovering && run.firstOnly && !totalOwnsSpeedRound(run)) return;
        if (recovering && Date.now() - run.promotionRefresh.requestedAt < TICK_MS) return;
        if (Date.now() < run.nextAt) return;
        if (recovering && run.firstCycle?.nextAt === run.nextAt) cycle(true, run.firstCycle.directFirst);
        else cycle(false);
      }

      host.style.cssText = 'position:fixed;z-index:2147483646;inset:0;pointer-events:none';
      host.textContent = '';
      const shadow = host.attachShadow({ mode: 'open' });
      const css = `<style>
        :host{font-family:-apple-system,BlinkMacSystemFont,"SF Pro Display","PingFang SC","Microsoft YaHei",sans-serif;color:#1d1d1f}*{box-sizing:border-box}button,input,select{font:inherit}button{cursor:pointer}button:disabled{opacity:.5;cursor:not-allowed}
        .launcher{pointer-events:auto;position:fixed;right:0;z-index:2147483645;width:34px;min-height:118px;writing-mode:vertical-rl;letter-spacing:2px;background:rgba(0,122,255,.95);color:#fff;border:1px solid rgba(255,255,255,.4);border-right:0;border-radius:13px 0 0 13px;padding:11px 7px;box-shadow:0 6px 20px rgba(0,72,158,.23);font-size:12px;font-weight:600;cursor:grab;touch-action:none;user-select:none;backdrop-filter:blur(12px)}
        .panel{pointer-events:auto;position:fixed;right:12px;top:12px;width:min(390px,calc(100vw - 24px));height:calc(100vh - 24px);max-height:calc(100dvh - 24px);overflow:hidden;display:flex;flex-direction:column;z-index:2147483646;background:rgba(250,251,253,.97);border:1px solid rgba(200,208,220,.7);border-radius:18px;box-shadow:0 18px 48px rgba(28,41,62,.2),0 2px 8px rgba(28,41,62,.08);backdrop-filter:blur(18px);font-size:13px;line-height:1.5}
        .head{flex:none;display:flex;align-items:center;justify-content:space-between;min-height:58px;padding:12px 14px 12px 18px;background:rgba(255,255,255,.92);border-bottom:1px solid #e5e9ef}.head strong{font-size:15px}.head strong:before{content:"";display:inline-block;width:9px;height:9px;margin-right:9px;border-radius:50%;background:#007aff;box-shadow:0 0 0 4px #eaf3ff;vertical-align:1px}.head small{display:block;margin:3px 0 0 18px;color:#7c8595;font-size:11px}.head button{width:30px;height:30px;border:0;border-radius:50%;background:#f0f2f5;color:#596272;font-size:21px}
        .body{min-height:0;flex:1;overflow-y:auto;padding:14px 16px 18px;scrollbar-color:#c8d0db transparent;scrollbar-width:thin}.card{background:#fff;border:1px solid #e5e9ef;border-radius:13px;padding:11px 12px;margin-bottom:12px;box-shadow:0 1px 3px rgba(24,44,72,.035);overflow-wrap:anywhere}.eyebrow{font-size:12px;font-weight:700;color:#596273;margin-bottom:7px}.title{font-weight:700}.muted,.hint{font-size:11px;color:#697386;line-height:1.55}.hint{margin-top:8px}.warn{color:#a14b0c}.grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}.field{min-width:0;display:block;margin:5px 0;color:#505b6d;font-size:12px}.field input,.field select{display:block;width:100%;min-height:37px;margin-top:5px;border:1px solid #d6dde7;border-radius:10px;padding:8px 10px;background:#fff;color:#1d1d1f;font-size:13px}.field input:focus,.field select:focus{outline:none;border-color:#007aff;box-shadow:0 0 0 3px rgba(0,122,255,.12)}
        .row{display:flex;gap:8px;margin-top:10px}.btn{border:1px solid #cbdcff;border-radius:10px;padding:9px 11px;background:#fff;color:#0066d6;font-weight:600;flex:1}.btn:hover:not(:disabled){background:#edf5ff}.btn.primary{background:#007aff;color:#fff;border-color:#007aff}.btn.stop{color:#d33b32;border-color:#ffd4d1;flex:0 0 56px}.status{padding:10px 11px;background:#eaf3ff;border:1px solid #d9eaff;border-radius:10px;color:#175aaf;font-weight:700}.metrics{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:10px}.metric{min-width:0;padding:10px;background:#f7f9fc;border:1px solid #e6ebf2;border-radius:10px}.metric span{display:block;color:#6e7787;font-size:11px}.metric strong{display:block;margin-top:3px;color:#233044;font-size:15px;font-variant-numeric:tabular-nums}.metric strong.accent{color:#006ee6;font-size:18px;letter-spacing:.4px}.log{height:110px;overflow:auto;background:#17202f;color:#dbe8fa;border-radius:11px;padding:9px 10px;white-space:pre-wrap;font:11px/1.55 Consolas,monospace}.report{max-height:180px;overflow:auto;white-space:pre-wrap;border:1px solid #e5e9ef;border-radius:11px;padding:10px;font:11px/1.5 Consolas,monospace}
      .panel{right:var(--qc-android-right,12px);top:var(--qc-android-top,12px);width:var(--qc-android-width,calc(100vw - 24px));height:var(--qc-android-height,calc(100dvh - 24px));max-height:var(--qc-android-height,calc(100dvh - 24px));transform:scale(var(--qc-android-scale,1));transform-origin:top right}.body{min-height:0;overscroll-behavior:contain}
        </style>`;
      function render() {
        const oldBody = shadow.querySelector('.body');
        if (oldBody) state.panelScroll = oldBody.scrollTop;
        let rows = [];
        try { rows = overviewRows().filter(x => x.active); } catch (_) { /* 非直播页时保持最小化入口 */ }
        state.rows = rows;
        const lock = state.run && ['scheduled', 'submitting', 'needs_review'].includes(state.run.status) ? state.run : state.lock;
        const run = state.run;
        const active = run && ['scheduled', 'submitting', 'needs_review'].includes(run.status);
        const lockedOptions = rows.map(x => `<option value="${esc(x.id)}" ${state.selectedId === x.id ? 'selected' : ''}>${esc(x.name)}（${esc(x.id)}）</option>`).join('');
        const displayNext = displayNextAt(run);
        const next = displayNext ? timeText(displayNext) : '—';
        const countdown = displayNext ? durationText(displayNext - Date.now()) : '—';
        const remainingCents = run ? Math.max(0, run.capCents - (run.lastTodayCents || 0)) : null;
        shadow.innerHTML = css + `<button id="launch" class="launcher" title="点击展开，拖动调整位置" style="display:${state.open ? 'none' : 'block'};top:${esc(state.launcherTop)}%">调速助手</button>
          <div class="panel" style="display:${state.open ? 'flex' : 'none'}"><div class="head"><div><strong>千川直播定时调速助手</strong><small>v1.3.9 · 支持千川总控 · 后台恢复自动核对 · 支持本机接管 · 当前直播计划 · 默认静默最小化</small></div><button id="minimize" title="最小化">−</button></div><div class="body">
          <div class="card"><div class="eyebrow">锁定当前直播计划</div><div class="title">${esc(lock?.planName || '尚未锁定')}</div><div class="muted">账户 ${esc(lock?.accountId || '—')} · 计划 ${esc(lock?.planId || '—')}</div>${!urlContextSafeDetail() ? `<label class="field">当前页在投计划<select id="plan-choice" ${state.busy || active ? 'disabled' : ''}><option value="">请选择计划</option>${lockedOptions}</select></label>` : '<div class="hint">当前位于直播计划详情页，可直接锁定该计划。</div>'}<div class="row"><button class="btn" id="lock" ${state.busy || active ? 'disabled' : ''}>锁定当前计划</button></div></div>
          <div class="card"><div class="eyebrow">一键调速参数</div><div class="hint">调控工具：一键调速 · 调控方式：一键起量 · 起量探索目标：直播间购买</div><div class="grid"><label class="field">单次调控总预算（元）<input id="budget" type="number" min="0.01" step="0.01" value="${esc(cfg.budget)}" ${state.busy || active ? 'disabled' : ''}></label><label class="field">调控时长（小时）<input id="hours" type="number" min="0.5" max="24" step="0.5" value="${esc(cfg.hours)}" ${state.busy || active ? 'disabled' : ''}></label><label class="field">续投间隔（小时）<input id="interval" type="number" min="0.5" max="24" step="0.5" value="${esc(cfg.intervalHours)}" ${state.busy || active ? 'disabled' : ''}></label><label class="field">该计划当日上限（元）<input id="cap" type="number" min="0.01" step="0.01" value="${esc(cfg.dailyCap)}" ${state.busy || active ? 'disabled' : ''}></label></div><div class="hint">上限计入当前计划今天调控列表中的全部一键调速任务，包括人工创建的任务。下一次提交会超出上限时结束本轮。</div></div>
          <div class="card"><div class="eyebrow">执行</div><div class="hint warn">每天首次启动直接按设定预算和时长创建，首轮计入当日上限。提交后核对新任务和今日预算，再按设定间隔续投。当天再次启动时先核对任务。</div><div class="row"><button class="btn primary" id="start" ${state.busy || active ? 'disabled' : ''}>启动定时调速</button><button class="btn stop" id="stop" ${run && (['scheduled', 'submitting'].includes(run.status) || (state.busy && run.takeoverCheckPending)) ? '' : 'disabled'}>停止</button></div><div class="row"><button class="btn" id="takeover" ${state.busy || state.reloading || !state.lock ? 'disabled' : ''}>本机接管并核对今日任务</button></div><div class="hint">按千川今日最新的一键起量任务恢复倒计时。接管本浏览器中同一计划的定时，其他电脑的脚本独立运行。</div>${run && run.status === 'needs_review' && !run.takeoverCheckPending ? '<div class="row"><button class="btn" id="reconcile">核对已提交任务并恢复定时（不重提）</button></div>' : ''}</div>
          <div class="card"><div class="eyebrow">执行状态</div><div class="status">${esc(state.phase)}</div><div class="metrics"><div class="metric"><span>距离下一轮</span><strong id="countdown" class="accent">${esc(countdown)}</strong></div><div class="metric"><span>单次调控预算</span><strong>${run ? yuan(run.budgetCents) + ' 元' : cfg.budget ? esc(cfg.budget) + ' 元' : '—'}</strong></div><div class="metric"><span>调控时长</span><strong>${run ? run.hours + ' 小时' : cfg.hours ? esc(cfg.hours) + ' 小时' : '—'}</strong></div><div class="metric"><span>今日剩余额度</span><strong>${remainingCents === null ? '—' : yuan(remainingCents) + ' 元'}</strong></div></div><div class="hint">${run ? '状态：' + esc(run.status) + ' · 本轮确认 ' + (run.confirmed || []).length + ' 次 · 今日已安排 ' + yuan(run.lastTodayCents || 0) + ' 元' : '尚未启动'}<br>下一轮预计：${esc(next)}${run?.lastScanAt ? ' · 预算核对于 ' + esc(timeText(run.lastScanAt)) : ''}</div></div>
          <div class="card"><div class="eyebrow">执行记录</div><div class="log">${esc((run?.logs || state.logs).slice(-35).join('\n') || '尚无记录')}</div></div><div class="card"><div class="eyebrow">结果报告</div><div class="report">${esc(state.report || '执行后生成报告')}</div><div class="row"><button class="btn" id="copy">复制报告</button></div></div></div></div>`;
        const launcher = shadow.getElementById('launch');
        let drag = null, moved = false;
        launcher.onpointerdown = e => { drag = { y: e.clientY, top: launcher.getBoundingClientRect().top }; launcher.setPointerCapture(e.pointerId); };
        launcher.onpointermove = e => {
          if (!drag) return;
          if (Math.abs(e.clientY - drag.y) > 5) moved = true;
          if (!moved) return;
          const top = Math.max(12, Math.min(innerHeight - launcher.offsetHeight - 12, drag.top + e.clientY - drag.y));
          launcher.style.top = top + 'px'; state.launcherTop = top / innerHeight * 100;
        };
        launcher.onpointerup = () => { if (moved) GM_setValue(LAUNCHER_KEY, state.launcherTop); drag = null; setTimeout(() => { moved = false; }, 0); };
        launcher.onclick = () => { if (!moved) { state.open = true; render(); } };
        shadow.getElementById('minimize').onclick = () => { state.open = false; render(); };
        shadow.getElementById('lock').onclick = chooseLock;
        shadow.getElementById('start').onclick = event => { if (event.isTrusted) void start(); };
        shadow.getElementById('takeover').onclick = event => { if (event.isTrusted) void takeoverLocal(); };
        shadow.getElementById('stop').onclick = requestStop;
        const choice = shadow.getElementById('plan-choice');
        if (choice) choice.onchange = e => { state.selectedId = e.target.value; };
        for (const [key, id] of [['budget', 'budget'], ['hours', 'hours'], ['intervalHours', 'interval'], ['dailyCap', 'cap']]) {
          const input = shadow.getElementById(id);
          if (input) input.onchange = e => { cfg[key] = e.target.value; saveCfg(); };
        }
        const rec = shadow.getElementById('reconcile');
        if (rec) rec.onclick = event => { if (event.isTrusted) void reconcile(); };
        shadow.getElementById('copy').onclick = () => { if (state.report) GM_setClipboard(state.report); };
        if (oldBody) shadow.querySelector('.body').scrollTop = state.panelScroll;
      }
      function urlContextSafeDetail() { try { return urlContext().detail; } catch (_) { return false; } }

      function displayNextAt(run) {
        if (!run) return 0;
        if (run.status === 'scheduled') return Number(run.nextAt) || 0;
        if (run.status === 'submitting' && run.pending) {
          const clickedAt = Number(run.pending.clickedAt) || 0;
          const intervalMs = Number(run.intervalMinutes) * 60000;
          return clickedAt > 0 && intervalMs > 0 ? clickedAt + intervalMs : 0;
        }
        return 0;
      }

      function refreshCountdown() {
        const value = shadow.getElementById('countdown');
        const nextAt = displayNextAt(state.run);
        if (value) value.textContent = nextAt ? durationText(nextAt - Date.now()) : '—';
      }

      if (state.run) {
        state.lock = { accountId: state.run.accountId, planId: state.run.planId, planName: state.run.planName };
        state.selectedId = state.run.planId;
        if (state.run.status === 'submitting' && !state.run.pending?.popupRefreshAt) {
          state.run.status = 'needs_review';
          state.run.reason = '页面在提交结果确认前刷新；禁止自动重提';
          saveRun();
        }
        if (state.run.status === 'scheduled') {
          state.phase = state.run.owner !== tabToken ? '另一个标签页持有本轮；本标签页不自动续投' :
            state.run.refreshRequestedFor === state.run.nextAt &&
            state.run.refreshCompletedFor !== state.run.nextAt ?
              '网页已刷新，等待锁定计划重新加载' :
              '静默等待下次调控：' + timeText(state.run.nextAt);
        } else state.phase = state.run.reason || '请查看本轮状态';
      }
      render();
      setInterval(timerTick, TICK_MS);
      setInterval(refreshCountdown, 1000);
      window.addEventListener('focus', timerTick);
      document.addEventListener('visibilitychange', () => { if (!document.hidden) timerTick(); });
      window.addEventListener('pageshow', e => {
        if (e.persisted) { state.open = false; render(); timerTick(); }
      });
      function canRetrySpeedPreflight(run) {
        return !!run && run.firstOnly && run.status === 'stopped' && !run.pending &&
          !run.confirmed?.length && (run.preflightFailed === true ||
            /^(?:今天|昨天)的调控任务(?:列表刷新|数据加载)等待超时$/.test(run.reason || ''));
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

      function canResumeAndroidSpeedForm(run) {
        return run?.firstOnly === true && !!run.orchestrationId && run.owner === tabToken &&
          run.status === 'stopped' && run.day === localDay() && run.firstCycle?.directFirst === true &&
          !run.pending && !run.submittedWithoutReview && !run.skippedPriorSubmission &&
          Array.isArray(run.confirmed) && !run.confirmed.length &&
          /^千川弹窗需要人工处理：\s*新建调控任务\s*调控工具\s*一键调速/.test(run.reason || '') &&
          !/验证|登录|扫码|权限|风控|支付|确认提交|删除|编辑预算|新建追投任务/.test(run.reason) &&
          !GM_getValue(firstSubmitKey(run), false);
      }

      function autoRunSummary(r) {
        return r ? { status: r.status, owner: r.owner, ownTab: r.owner === tabToken, accountId: r.accountId,
          planId: r.planId, planName: r.planName, day: r.day, startedAt: r.startedAt, nextAt: r.nextAt || 0,
          confirmed: (r.confirmed || []).length, existingTaskId: r.confirmed?.find(item => item.source === 'existing')?.id || '',
          popupRecovery: r.status === 'scheduled' && r.promotionRefresh?.nextAt === r.nextAt && !!r.promotionRefresh?.continuing,
          activeDuringVerify: r.activeDuringVerify, skippedPriorSubmission: !!r.skippedPriorSubmission,
          submittedWithoutReview: !!r.submittedWithoutReview,
          retryableForm: canResumeAndroidSpeedForm(r),
          retryablePreflight: canRetrySpeedPreflight(r), orchestrationId: r.orchestrationId || '', firstOnly: !!r.firstOnly, pending: r.pending ? r.pending.name : '',
          reason: r.reason || '', lastTodayCents: r.lastTodayCents || 0 } : null;
      }
      helperRegistry.register('speed', () => ({
        busy: state.busy, reloading: state.reloading, open: state.open, phase: state.phase,
        lock: state.lock, today: localDay(), run: autoRunSummary(state.run)
      }), {
        lock: ({ accountId, planId }) => {
          state.open = true;
          render();
          if (urlContext().accountId !== accountId) throw new Error('调速助手账户不一致');
          if (activeRun(state.run)) throw new Error('已有未结束的一键调速轮次');
          state.lock = null;
          if (state.busy) throw new Error('调速助手正在执行，不能锁定');
          if (planId) state.selectedId = String(planId);
          chooseLock();
          if (!state.lock || (planId && state.lock.planId !== String(planId))) throw new Error(state.phase || '锁定失败');
          return { lock: state.lock };
        },
        startFirst: async ({ accountId, planId, orchestrationId, retryFormAt }) => {
          if (state.busy || activeRun(state.run)) throw new Error('调速助手有运行中的轮次');
          if (!orchestrationId || state.lock?.accountId !== accountId || state.lock?.planId !== planId) throw new Error('调速账户、计划或运行标识不一致');
          if (retryFormAt !== undefined) {
            const saved = GM_getValue(RUN_KEY, null);
            if (!retryFormAt || !canResumeAndroidSpeedForm(saved) || saved.startedAt !== retryFormAt ||
                saved.orchestrationId !== orchestrationId || saved.planId !== planId || saved.accountId !== accountId) {
              throw new Error('原调速断点或提交记录已变化，请核对原任务');
            }
            const form = readCfg();
            if (['budgetCents', 'hours', 'capCents'].some(key => saved[key] !== form[key])) {
              throw new Error('调速预算、时长或上限已变化，请核对原设置');
            }
          }
          await start(true, orchestrationId);
          if (state.run?.orchestrationId !== orchestrationId) throw new Error(state.phase);
          return { phase: state.phase, run: autoRunSummary(state.run) };
        },
        recheckFirst: recheckFirstSpeedTask,
        inspectActive: inspectSpeedTask,
        inspect: () => readCfg(),
        close: () => { state.open = false; render(); return true; }
      });
      } catch (error) {
        host.style.cssText = 'position:fixed;right:0;top:50%;z-index:2147483646;max-width:300px;padding:12px;background:#fff0ee;color:#a32920;border:1px solid #f2b9b2;border-radius:10px 0 0 10px;font:12px/1.5 sans-serif;pointer-events:auto';
        const message = '调速助手启动失败：' + (error && error.message || String(error));
        if (host.shadowRoot) host.shadowRoot.textContent = message;
        else host.textContent = message;
        console.error('千川直播定时调速助手启动失败', error);
      }
    });

    mountWithPrivateStorage('governor', function (GM_getValue, GM_setValue, sessionStorage) {
      'use strict';

      const ROOT = 'qc-task-governor-root-bundled';
      if (window.top !== window.self || document.getElementById(ROOT)) return;
      const host = document.createElement('div');
      host.id = ROOT;
      host.style.cssText = 'position:fixed;right:0;top:62%;z-index:2147483646;padding:9px;background:#eaf3ff;color:#175aaf;border-radius:10px 0 0 10px;font:12px sans-serif;pointer-events:auto';
      host.textContent = '调控助手正在启动';
      document.documentElement.appendChild(host);

      try {
        const CFG_KEY = 'qc-task-governor-config-v1';
        const TAB_KEY = 'qc-task-governor-tab-v1';
        const LOCK_PREFIX = 'qc-task-governor-lock-v1-';
        const REPORT_PREFIX = 'qc-task-governor-report-v1-';
        const LAUNCHER_KEY = 'qc-task-governor-launcher-top-v1';
        const AUTO_BUDGET_KEY_PREFIX = 'qc-task-governor-hourly-budget-v1-';
        const CONTINUE_PREFIX = 'qc-governor-continue-v1-';
        const MAX_PREVIEW_AGE = 2 * 60 * 1000;
        let tabToken = '';
        try {
          tabToken = sessionStorage.getItem(TAB_KEY) || '';
          if (!tabToken) {
            tabToken = Math.random().toString(36).slice(2) + Date.now().toString(36);
            sessionStorage.setItem(TAB_KEY, tabToken);
          }
        } catch (_) { /* 刷新后无法可靠恢复当前标签页锁定时要求重新锁定 */ }
        const savedCfg = GM_getValue(CFG_KEY, {});
        const cfg = Object.assign({ action: '', liveDeleteRoi: '', liveBudgetRoi: '',
          gap: '', add: '', productRoi: '', productMarketingRoi: '', productPaymentRoi: '' }, savedCfg);
        if (cfg.productMarketingRoi === '' && cfg.productDeleteRoi !== undefined) cfg.productMarketingRoi = cfg.productDeleteRoi;
        if (cfg.productPaymentRoi === '' && cfg.productDeleteRoi !== undefined) cfg.productPaymentRoi = cfg.productDeleteRoi;
        delete cfg.productDeleteRoi;
        if (!Object.prototype.hasOwnProperty.call(savedCfg, 'productRoi')) {
          const oldValues = [cfg.productMarketingRoi, cfg.productPaymentRoi]
            .map(value => String(value == null ? '' : value).trim()).filter(value => value !== '');
          // Unequal old thresholds must be re-entered, never silently pick a deletion threshold.
          if (oldValues.length && oldValues.every(value => /^\d+(?:\.\d{1,2})?$/.test(value) &&
              Number.isFinite(Number(value)) && Number(value) === Number(oldValues[0]))) cfg.productRoi = oldValues[0];
        }
        delete cfg.productMarketingRoi;
        delete cfg.productPaymentRoi;
        const state = {
          open: false, busy: false, stop: false, phase: '请进入计划详情并锁定当前计划',
          lock: tabToken ? GM_getValue(LOCK_PREFIX + tabToken, null) : null,
          preview: null, continuation: tabToken ? GM_getValue(CONTINUE_PREFIX + tabToken, {}) : {}, logs: [], report: tabToken ? GM_getValue(REPORT_PREFIX + tabToken, '') : '',
          scrollTop: 0, launcherTop: Math.max(12, Math.min(88, Number(GM_getValue(LAUNCHER_KEY, 62)) || 62)),
          hourlyBudget: tabToken ? GM_getValue(AUTO_BUDGET_KEY_PREFIX + tabToken, null) : null,
          hourlyTickBusy: false
        };
        function esc(value) {
          return String(value == null ? '' : value).replace(/[&<>"']/g,
            c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
        }
        function text(el) { return (el && el.innerText || '').trim().replace(/\s+/g, ' '); }
        function visible(el) {
          if (!el || !el.isConnected) return false;
          const r = el.getBoundingClientRect(), s = getComputedStyle(el);
          return r.width > 0 && r.height > 0 && s.display !== 'none' && s.visibility !== 'hidden';
        }
        function one(items, label) {
          const found = Array.from(items).filter(visible);
          if (found.length !== 1) throw new Error(label + '应恰好出现一次，实际 ' + found.length + ' 次');
          return found[0];
        }
        function number(value, label, positive = false) {
          const raw = String(value == null ? '' : value).trim();
          if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) throw new Error(label + '须填写最多两位小数的非负数');
          const n = Number(raw);
          if (!Number.isFinite(n) || (positive && n <= 0)) throw new Error(label + '须大于 0');
          return n;
        }
        function cents(value, label, positive = false) {
          return Math.round(number(value, label, positive) * 100);
        }
        function parseMoney(value) {
          const s = String(value == null ? '' : value).replace(/,/g, '').trim();
          return /^\d+(?:\.\d{1,2})?$/.test(s) ? Math.round(Number(s) * 100) : NaN;
        }
        function parseRoi(value) {
          const s = String(value == null ? '' : value).replace(/,/g, '').trim();
          return /^\d+(?:\.\d+)?$/.test(s) ? Number(s) : NaN;
        }
        function dashRoi(value) {
          return /^[-—–−－]+$/.test(String(value == null ? '' : value).trim());
        }
        function yuan(value) { return (value / 100).toFixed(2); }
        function log(message) {
          const line = new Date().toLocaleTimeString('zh-CN', { hour12: false }) + '  ' + message;
          state.logs.push(line);
          state.logs = state.logs.slice(-100);
          render();
        }
        function phase(message) { state.phase = message; render(); }
        function report(message) {
          const lock = state.lock;
          state.report = [
            '千川调控助手',
            lock ? '账户：' + lock.accountId + '；计划：' + lock.planName + '（' + lock.planId + '）' : '尚未锁定计划',
            '结果：' + message, '', ...state.logs.slice(-60)
          ].join('\n');
          if (tabToken) GM_setValue(REPORT_PREFIX + tabToken, state.report);
          render();
        }
        function urlInfo() {
          const u = new URL(location.href);
          const hash = new URLSearchParams(u.hash.replace(/^#\??/, ''));
          const kind = hash.get('marGoal') === '2' ? 'live' : hash.get('marGoal') === '1' ? 'product' : '';
          if (u.origin !== 'https://qianchuan.jinritemai.com' ||
              !['/overall-prom', '/overall-prom/detail'].includes(u.pathname) ||
              u.searchParams.get('campaignType') !== '1' || u.searchParams.get('uniTab') !== 'ad' ||
              !/^\d+$/.test(u.searchParams.get('aavid') || '') || !kind) {
            throw new Error('请进入千川乘方的推直播或推商品计划页');
          }
          const planId = u.searchParams.get('adId') || '';
          return { accountId: u.searchParams.get('aavid'), planId,
            detail: /^\d+$/.test(planId), kind };
        }
        function detailIdentity() {
          const u = urlInfo();
          // 推商品详情以 /overall-prom?adId=... 抽屉显示，不一定切换到 /detail 路径。
          if (!/^\d+$/.test(u.planId)) throw new Error('请先打开一条计划的详情页');
          const drawer = one(document.querySelectorAll('.ad-detail-wrapper'), '计划详情');
          const intro = text(drawer).slice(0, 650);
          if (!new RegExp('(?:计划)?ID[：:]\\s*' + u.planId + '(?!\\d)').test(intro)) {
            throw new Error('详情中的计划 ID 与网址不一致');
          }
          const name = text(drawer.querySelector('[class*="detailHeader-"] [class*="title-"]'));
          if (!name) throw new Error('未能读取当前计划名称');
          if (!/投放中/.test(intro)) throw new Error('当前计划未显示投放中');
          return { ...u, planName: name, drawer };
        }
        function assertLock() {
          if (!state.lock) throw new Error('请先锁定当前计划');
          const d = detailIdentity();
          if (d.accountId !== state.lock.accountId || d.planId !== state.lock.planId ||
              d.kind !== state.lock.kind || d.planName !== state.lock.planName) {
            throw new Error('账户或计划已切换，请重新锁定');
          }
          return d;
        }
        const PLAN_ROI_DEFAULTS = Object.freeze({
          product: Object.freeze({
            '1852467269069907': '1.5', '1867759385277658': '1.5',
            '1874562792641564': '1.5', '1871602977211450': '1.5',
            '1867205504686219': '1.5', '1861549677969523': '2.2',
            '1840851764337800': '2', '1832800495529143': '2.3',
            '1832698672535955': '2.3', '1832698376359401': '2.3'
          }),
          live: Object.freeze({ '1832698106712151': '2.3', '1837421927864619': '1.5' })
        });
        const PLAN_LIVE_BUDGET_DEFAULTS = Object.freeze({
          '1832698106712151': Object.freeze({ roi: '2.3', gap: '99', add: '300' }),
          '1837421927864619': Object.freeze({ roi: '1.5', gap: '99', add: '300' })
        });
        function isLiveDelete(action) {
          return action === 'live-delete' || action === 'live-delete-keep-zero';
        }
        function isProductDelete(action) {
          return action === 'product-delete' || action === 'product-delete-keep-zero';
        }
        function defaultsScope(lock) { return [lock.accountId, lock.kind, lock.planId].join(':'); }
        function applyLiveBudgetDefaults(lock) {
          const defaults = lock?.kind === 'live' ? PLAN_LIVE_BUDGET_DEFAULTS[lock.planId] : null;
          cfg.liveBudgetRoi = defaults?.roi || '';
          cfg.gap = defaults?.gap || '';
          cfg.add = defaults?.add || '';
        }
        function applyPlanDefaults(lock) {
          cfg.productRoi = lock.kind === 'product' ? PLAN_ROI_DEFAULTS.product[lock.planId] || '' : '';
          cfg.liveDeleteRoi = lock.kind === 'live' ? PLAN_ROI_DEFAULTS.live[lock.planId] || '' : '';
          applyLiveBudgetDefaults(lock);
          if (lock.kind === 'product') cfg.action = 'product-delete';
          else if (!isLiveDelete(cfg.action) && cfg.action !== 'live-budget') cfg.action = '';
          cfg.planDefaultsScope = defaultsScope(lock);
          state.preview = null;
          GM_setValue(CFG_KEY, cfg);
        }
        function changeAction(action) {
          if (state.busy) return;
          const preserveLiveRoi = isLiveDelete(cfg.action) && isLiveDelete(action) && action !== cfg.action;
          cfg.action = action;
          if (isLiveDelete(action) && state.lock?.kind === 'live' && !preserveLiveRoi) {
            cfg.liveDeleteRoi = PLAN_ROI_DEFAULTS.live[state.lock.planId] || '';
          }
          if (action === 'live-budget' && state.lock?.kind === 'live') applyLiveBudgetDefaults(state.lock);
          state.preview = null;
          GM_setValue(CFG_KEY, cfg);
          render();
        }
        if (state.lock && cfg.planDefaultsScope !== defaultsScope(state.lock)) applyPlanDefaults(state.lock);
        function lockCurrent() {
          try {
            if (state.busy) throw new Error('正在执行，暂不能更换计划');
            readCfg();
            const d = detailIdentity();
            state.lock = { accountId: d.accountId, planId: d.planId,
              planName: d.planName, kind: d.kind };
            applyPlanDefaults(state.lock);
            if (tabToken) GM_setValue(LOCK_PREFIX + tabToken, state.lock);
            state.preview = null;
            phase('已锁定' + (d.kind === 'live' ? '推直播' : '推商品') + '计划');
            log('锁定 ' + d.planName + '（' + d.planId + '）');
          } catch (error) { phase('锁定失败：' + error.message); }
        }
        async function wait(check, label, timeout = 16000) {
          const until = Date.now() + timeout;
          while (Date.now() < until) {
            if (state.stop) throw new Error('用户已停止本轮操作');
            const value = check();
            if (value) return value;
            await new Promise(resolve => setTimeout(resolve, 200));
          }
          throw new Error(label + '等待超时');
        }
        function actionKind() {
          const a = cfg.action;
          const d = assertLock();
          if (isLiveDelete(a) || a === 'live-budget') {
            if (d.kind !== 'live') throw new Error('当前不是推直播计划');
          } else if (isProductDelete(a)) {
            if (d.kind !== 'product') throw new Error('当前不是推商品计划');
          } else throw new Error('请先选择操作');
          return a;
        }
        async function openTaskView() {
          let d = assertLock();
          if (d.kind === 'live' && /已选\s*\d+\s*个?\s*任务/.test(text(d.drawer).slice(0, 1200))) {
            throw new Error('页面已有勾选任务，请先取消勾选再检查本页');
          }
          const tab = d.drawer.querySelector('[id$="-tab-uni_task_center"]');
          if (!tab) throw new Error('未找到计划详情中的“调控”标签');
          if (tab.getAttribute('aria-selected') !== 'true') {
            tab.click();
            await wait(() => {
              try { return assertLock().drawer.querySelector('[id$="-tab-uni_task_center"][aria-selected="true"]'); }
              catch (_) { return null; }
            }, '调控标签');
          }
          d = assertLock();
          const expected = d.kind === 'live' ? '素材/人群追投' : '素材追投';
          const option = await wait(() => Array.from(d.drawer.querySelectorAll('.main-vmok-plugin-oc-radio-group-item'))
            .find(x => visible(x) && text(x) === expected), expected + '标签');
          if (!option.classList.contains('main-vmok-plugin-radio-item--checked')) option.click();
          let lastTableError = null;
          try {
            await wait(() => {
              try { return taskTable().rows; }
              catch (error) { lastTableError = error; return null; }
            }, expected + '任务表', 20000);
          } catch (error) {
            if (lastTableError && /等待超时/.test(error.message)) {
              throw new Error(expected + '任务表未就绪：' + lastTableError.message);
            }
            throw error;
          }
          return assertLock();
        }
        function taskTable() {
          const d = assertLock();
          const selected = Array.from(d.drawer.querySelectorAll('.main-vmok-plugin-oc-radio-group-item'))
            .filter(x => visible(x) && x.classList.contains('main-vmok-plugin-radio-item--checked'));
          const expected = d.kind === 'live' ? '素材/人群追投' : '素材追投';
          const normalView = selected.length === 1 && text(selected[0]) === expected;
          // 千川勾选直播任务后会用“已选 N 个任务”操作栏替换顶部类型标签，表格仍是同一张表。
          const batchView = d.kind === 'live' && /已选\s*\d+\s*个?\s*任务/.test(text(d.drawer).slice(0,1200));
          if (!normalView && !batchView) throw new Error('当前不是“' + expected + '”列表');
          const tables = Array.from(d.drawer.querySelectorAll('table.main-vmok-plugin-table')).filter(visible);
          const header = tables.find(t => Array.from(t.querySelectorAll('thead th')).some(x => text(x) === '任务名称'));
          if (!header) throw new Error('任务表表头未加载');
          if (listIsLoading(d.drawer, visible)) throw new Error('任务数据仍在加载');
          const container = header.closest('.main-vmok-plugin-table__container');
          if (!container || !d.drawer.contains(container)) throw new Error('未定位到当前任务表容器');
          const rows = Array.from(container.querySelectorAll('tbody tr.main-vmok-plugin-tr')).filter(visible);
          const empty = normalView && tableIsExplicitlyEmpty(container, rows, visible, text);
          if (!rows.length && !empty) throw new Error('任务数据仍在加载');
          if (empty) return { d, rows, column: {}, roiLabels: [], page: '1', size: '', empty };
          const labels = Array.from(header.querySelectorAll('thead tr:first-child th')).map(text);
          const required = d.kind === 'live' ? ['任务名称', '调控状态', '调控预算(元)', '调控消耗'] :
            ['任务名称', '调控状态', '调控综合成本', '调控消耗'];
          const column = {};
          const normalized = value => value.replace(/\s+/g, '').replace(/[（(]元[）)]/g, '');
          for (const label of required) {
            const positions = labels.map((x, i) => normalized(x) === normalized(label) ? i : -1).filter(i => i >= 0);
            if (positions.length !== 1) throw new Error('缺少唯一的“' + label + '”列');
            column[label] = positions[0];
          }
          const roiOptions = d.kind === 'live' ? ['调控支付ROI'] : ['调控综合营销ROI', '调控1小时净成交综合营销ROI', '调控支付ROI'];
          const roiLabels = [];
          for (const label of roiOptions) {
            const positions = labels.map((value, index) => normalized(value) === normalized(label) ? index : -1).filter(index => index >= 0);
            if (positions.length > 1) throw new Error('任务表中“' + label + '”列重复');
            if (positions.length === 1) { column[label] = positions[0]; roiLabels.push(label); }
          }
          if (d.kind === 'live' && !roiLabels.includes('调控支付ROI')) throw new Error('任务表缺少“调控支付ROI”列');
          if (d.kind === 'product' && !roiLabels.length) throw new Error('任务表没有可用的调控 ROI 列');
          const footer = d.drawer.querySelector('.main-vmok-plugin-oc-pagination-wrapper');
          const active = footer && footer.querySelector('.main-vmok-plugin-page-turner__item--active');
          const page = active ? text(active) : '1';
          const sizeInput = footer && footer.querySelector('.main-vmok-plugin-select--xs input');
          const size = sizeInput ? sizeInput.value : '';
          return { d, rows, column, roiLabels, page, size, empty };
        }
        function readRows(table) {
          return table.rows.map(row => {
            const cells = Array.from(row.querySelectorAll(':scope > td'));
            const nameCell = cells[table.column['任务名称']];
            const rawName = text(nameCell);
            const id = (rawName.match(/ID[：:]\s*(\d+)/) || [])[1];
            if (!id || cells.length <= Math.max(...Object.values(table.column))) throw new Error('任务行 ID 或列数异常');
            const status = text(cells[table.column['调控状态']]);
            const budget = table.d.kind === 'live' ? parseMoney(text(cells[table.column['调控预算(元)']])) : NaN;
            const comprehensiveCost = table.d.kind === 'product' ?
              parseMoney(text(cells[table.column['调控综合成本']])) : NaN;
            const spend = parseMoney(text(cells[table.column['调控消耗']]));
            const marketingRaw = Number.isInteger(table.column['调控综合营销ROI']) ?
              text(cells[table.column['调控综合营销ROI']]) : '';
            const paymentRaw = Number.isInteger(table.column['调控支付ROI']) ?
              text(cells[table.column['调控支付ROI']]) : '';
            const netMarketingRaw = Number.isInteger(table.column['调控1小时净成交综合营销ROI']) ?
              text(cells[table.column['调控1小时净成交综合营销ROI']]) : '';
            const netMarketingRoi = parseRoi(netMarketingRaw);
            const marketingRoi = parseRoi(marketingRaw);
            const paymentRoi = parseRoi(paymentRaw);
            const roi = table.d.kind === 'live' ? paymentRoi : NaN;
            return { id, name: rawName.replace(/\s*ID[：:]\s*\d+[\s\S]*$/, '').trim(),
              status, budget, comprehensiveCost, spend, roi, marketingRoi, paymentRoi,
              netMarketingRoi, netMarketingRoiDash: dashRoi(netMarketingRaw),
              marketingRoiDash: dashRoi(marketingRaw), paymentRoiDash: dashRoi(paymentRaw), row };
          });
        }
        function readCfg() {
          for (const [key, id] of [['action', 'action'], ['liveDeleteRoi', 'live-delete-roi'],
            ['liveBudgetRoi', 'live-budget-roi'], ['gap', 'gap'], ['add', 'add'],
            ['productRoi', 'product-roi']]) {
            const el = shadow.getElementById(id);
            if (el) cfg[key] = el.value;
          }
          GM_setValue(CFG_KEY, cfg);
        }
        function settings() {
          readCfg();
          const action = actionKind();
          if (isLiveDelete(action)) return { action, roi: number(cfg.liveDeleteRoi, '直播删除 ROI 阈值') };
          if (isProductDelete(action)) {
            const roi = number(cfg.productRoi, '调控 ROI 阈值');
            return { action, marketingRoi: roi, paymentRoi: roi };
          }
          return { action, roi: number(cfg.liveBudgetRoi, '追加预算 ROI 下限'),
            gap: cents(cfg.gap, '预算与消耗差值'), add: cents(cfg.add, '每次追加金额', true) };
        }
        function eligible(item, params) {
          if (isProductDelete(params.action)) {
            if (!Number.isSafeInteger(item.comprehensiveCost) || item.comprehensiveCost <= 0 ||
                !Number.isSafeInteger(item.spend) || item.spend <= 0) return false;
            return item.marketingRoiDash || item.netMarketingRoiDash || item.paymentRoiDash ||
              (Number.isFinite(item.netMarketingRoi) && item.netMarketingRoi < params.marketingRoi) ||
              (Number.isFinite(item.marketingRoi) && item.marketingRoi < params.marketingRoi) ||
              (Number.isFinite(item.paymentRoi) && item.paymentRoi < params.paymentRoi);
          }
          if (!Number.isFinite(item.roi)) return false;
          if (isLiveDelete(params.action)) {
            const hasSpend = Number.isSafeInteger(item.spend) && item.spend > 0;
            return /调控中/.test(item.status) && item.roi < params.roi &&
              (params.action === 'live-delete' || hasSpend);
          }
          if (params.action !== 'live-budget') return false;
          if (!(item.roi >= params.roi) || !Number.isSafeInteger(item.budget) || item.budget < 0 ||
              !Number.isSafeInteger(item.spend) || item.spend < 0) return false;
          const status = (item.status || '').replace(/\s+/g, '');
          const remaining = item.budget - item.spend;
          if (/已暂停/.test(status)) {
            return item.spend > 0 && remaining <= 0 && /任务预算不足/.test(status) &&
              !/手动|人工|已结束|调控结束|已终止|已取消|账户余额不足/.test(status);
          }
          return /调控中/.test(status) && remaining < params.gap;
        }
        function sameValues(a, b) {
          const equalNumber = (x, y) => x === y || (Number.isNaN(x) && Number.isNaN(y));
          const equalOptionalRoi = (x, y) => equalNumber(x, y) ||
            ((x == null || Number.isNaN(x)) && (y == null || Number.isNaN(y)));
          return a.id === b.id && a.status === b.status && equalNumber(a.roi, b.roi) &&
            equalNumber(a.marketingRoi, b.marketingRoi) && equalNumber(a.paymentRoi, b.paymentRoi) &&
            a.marketingRoiDash === b.marketingRoiDash && a.paymentRoiDash === b.paymentRoiDash &&
            equalOptionalRoi(a.netMarketingRoi, b.netMarketingRoi) && !!a.netMarketingRoiDash === !!b.netMarketingRoiDash &&
            equalNumber(a.budget, b.budget) && equalNumber(a.comprehensiveCost, b.comprehensiveCost) &&
            equalNumber(a.spend, b.spend);
        }
        function rowsById(table) {
          const items = readRows(table), map = new Map();
          for (const item of items) {
            if (map.has(item.id)) throw new Error('本页出现重复任务 ID');
            map.set(item.id, item);
          }
          return map;
        }
        async function previewPage() {
          if (state.busy) return;
          if (checkpoint()) { phase('本轮尚未结束，请先继续或结束本轮'); return; }
          readCfg();
          state.busy = true; state.stop = false; state.preview = null; render();
          try {
            const params = settings();
            await openTaskView();
            const table = taskTable(), items = readRows(table);
            const targets = items.filter(x => eligible(x, params)).map(x => ({
              id: x.id, name: x.name, status: x.status, roi: x.roi,
              marketingRoi: x.marketingRoi, paymentRoi: x.paymentRoi,
              netMarketingRoi: x.netMarketingRoi, netMarketingRoiDash: x.netMarketingRoiDash,
              marketingRoiDash: x.marketingRoiDash, paymentRoiDash: x.paymentRoiDash,
              budget: x.budget, comprehensiveCost: x.comprehensiveCost, spend: x.spend
            }));
            state.preview = { params, targets, page: table.page, size: table.size,
              roiLabels: table.roiLabels, scope: taskScope(table),
              accountId: table.d.accountId, planId: table.d.planId, kind: table.d.kind,
              at: Date.now() };
            state.preview.total = taskTotal(table);
            state.lastPreview = { ok: true, count: targets.length, at: Date.now() };
            phase('本页 ' + items.length + ' 条任务，符合条件 ' + targets.length + ' 条；请核对下方清单');
            log('检查第 ' + table.page + ' 页：' + targets.length + ' 条符合“' + params.action + '”条件；ROI 列：' + table.roiLabels.join('、') +
              (isProductDelete(params.action) ? '；综合成本和消耗均大于 0，任一 ROI 为“—”或低于阈值：综合营销 ' + params.marketingRoi + '、支付 ' + params.paymentRoi : ''));
            report('已生成本页预览；尚未修改千川任务');
          } catch (error) {
            state.lastPreview = { ok: false, message: error.message, at: Date.now() };
            phase('检查失败：' + error.message); report(error.message);
          }
          finally { state.busy = false; render(); }
        }
        function usesProductDeleteSnapshot(p) {
          return !!p.orchestrationId && p.kind === 'product' && isProductDelete(p.params.action);
        }

        function currentPreview(orchestrationId) {
          const p = state.preview;
          if (!p || !p.targets.length) throw new Error('请先检查本页，且确认存在符合条件的任务');
          if (Date.now() - p.at > MAX_PREVIEW_AGE) throw new Error('预览已超过 2 分钟，请重新检查');
          const params = settings();
          if (JSON.stringify(params) !== JSON.stringify(p.params)) throw new Error('条件已改变，请重新检查');
          const t = taskTable();
          if (t.d.accountId !== p.accountId || t.d.planId !== p.planId || t.d.kind !== p.kind ||
              JSON.stringify(t.roiLabels) !== JSON.stringify(p.roiLabels) ||
              t.page !== p.page || t.size !== p.size) throw new Error('计划或页码已变化，请重新检查');
          if (usesProductDeleteSnapshot({ ...p, orchestrationId })) {
            if (taskScope(t) !== p.scope) throw new Error('调控筛选已变化，请重新检查');
            return { p, t };
          }
          const map = rowsById(t);
          for (const old of p.targets) {
            const fresh = map.get(old.id);
            if (!fresh || !sameValues(old, fresh) || !eligible(fresh, params)) {
              throw new Error('任务 ' + old.id + ' 的状态或数据已变化，请重新检查');
            }
          }
          return { p, t };
        }
        function taskById(id) {
          const table = taskTable();
          return rowsById(table).get(id) || null;
        }
        function visibleDeleteModal(expected) {
          const modals = Array.from(document.querySelectorAll('.main-vmok-plugin-modal')).filter(visible);
          return one(modals.filter(m => text(m).includes(expected) && text(m).includes('删除后不可恢复')),
            '千川删除确认弹窗');
        }
        async function confirmDelete(expected, beforeSubmit) {
          const modal = await wait(() => {
            try { return visibleDeleteModal(expected); } catch (_) { return null; }
          }, '删除确认弹窗', 8000);
          const yes = one(Array.from(modal.querySelectorAll('button')).filter(b => text(b) === '确定'), '删除确认按钮');
          if (yes.disabled || yes.getAttribute('aria-disabled') === 'true') throw new Error('千川删除确定按钮不可用');
          if (beforeSubmit() === false) return null;
          yes.click();
          return modal;
        }
        function continuationKey(lock) { return lock ? lock.accountId + ':' + lock.planId + ':' + lock.kind : ''; }
        function checkpoint() { return state.continuation[continuationKey(state.lock)]; }
        function saveCheckpoint(value) {
          const key = continuationKey(state.lock);
          const records = {...state.continuation};
          if (value) records[key] = value;
          else delete records[key];
          if (tabToken) GM_setValue(CONTINUE_PREFIX + tabToken, records);
          state.continuation = records;
        }
        function taskScope(table) {
          return JSON.stringify([new URL(location.href).searchParams.get('dateRange'),
            Array.from(table.d.drawer.querySelectorAll('[class*="filter-echo-item"],input[type="search"],input[placeholder*="任务名称"],th[aria-sort]'))
              .filter(visible).map(el => [text(el), el.value || '', el.getAttribute('aria-sort') || ''])]);
        }
        function checkpointRows(p, table = taskTable(), checkScope = true) {
          if (table.d.accountId !== p.accountId || table.d.planId !== p.planId || table.d.kind !== p.kind ||
              table.page !== p.page || table.size !== p.size || (checkScope && taskScope(table) !== p.scope) ||
              JSON.stringify(table.roiLabels) !== JSON.stringify(p.roiLabels)) {
            throw new Error('请回到原调控任务页（第 ' + p.page + ' 页，' + p.size + '）并恢复原来的 ROI 列');
          }
          return rowsById(table);
        }
        function taskTotal(table) {
          if (table.empty) return 0;
          const totals = new Set(Array.from(text(table.d.drawer).matchAll(/共\s*([0-9,]+)\s*条(?:任务|记录)/g),
            m => Number(m[1].replace(/,/g, ''))));
          return totals.size === 1 ? [...totals][0] : null;
        }
        function stageAction(p, ids, budget = null) {
          if (state.stop) throw new Error('用户已停止，未提交');
          const table = taskTable(), record = checkpoint();
          // The selected-task toolbar can hide the original filters during live batch deletion.
          const map = checkpointRows(p, table, !isLiveDelete(p.params.action));
          if (!record || record.pending) throw new Error('上次提交未核实，未执行新操作');
          for (const id of ids) {
            const expected = p.targets.find(x => x.id === id), fresh = map.get(id);
            if (usesProductDeleteSnapshot(p)) {
              if (!expected || !record.remaining.some(task => task.id === id)) throw new Error('任务不在原删除清单中');
              if (!fresh) return false;
            } else if (!expected || !fresh || !sameValues(expected, fresh) || !eligible(fresh, p.params)) {
              throw new Error('提交前任务 ' + id + ' 已变化，未提交');
            }
          }
          saveCheckpoint({...record, pending: {ids, budget, total: budget === null ? taskTotal(table) : null}});
        }
        function finishAction(ids) {
          const record = checkpoint();
          saveCheckpoint({...record, pending: null, remaining: record.remaining.filter(x => !ids.includes(x.id))});
        }
        function actionConfirmed(p, pending, recovering) {
          const table = taskTable();
          if (table.d.accountId !== p.accountId || table.d.planId !== p.planId || table.d.kind !== p.kind ||
              taskScope(table) !== p.scope) return false;
          if (pending.budget !== null) return checkpointRows(p, table).get(pending.ids[0])?.budget === pending.budget;
          const total = taskTotal(table);
          const confirmedTotal = Number.isSafeInteger(pending.total) && total === pending.total - pending.ids.length;
          if (confirmedTotal) {
            // Removing the last item on a page can move the task list back one page.
            const size = Number(String(p.size).match(/^\d+/)?.[0]);
            const last = Math.max(1, Math.ceil(total / size));
            if (total === 0 && table.page === '1' && table.rows.length === 0) return true;
            if (size > 0 && Number(p.page) > last && Number(table.page) === last && table.size === p.size) {
              const map = rowsById(table);
              return pending.ids.every(id => !map.has(id));
            }
          }
          const map = checkpointRows(p, table);
          return pending.ids.every(id => !map.has(id)) &&
            (confirmedTotal || (!recovering && pending.total === null));
        }
        async function waitRemoved(p, ids) {
          await wait(() => {
            try { return actionConfirmed(p, checkpoint().pending, false); } catch (_) { return false; }
          }, '删除后任务列表更新', 20000);
          finishAction(ids);
        }
        async function resumePreview(record) {
          const original = record.preview;
          if (JSON.stringify(settings()) !== JSON.stringify(original.params)) throw new Error('请恢复本轮原筛选条件再续跑');
          // Legacy live deletion checkpoints excluded zero or unknown spend.
          const p = !record.deleteModeVersion && original.params.action === 'live-delete'
            ? {...original, params: {...original.params, action: 'live-delete-keep-zero'}}
            : original;
          const {drawer} = assertLock();
          if (Array.from(document.querySelectorAll('.main-vmok-plugin-modal,[role="dialog"],[class*="popover"][class*="content"]'))
            .some(el => visible(el) && !el.contains(drawer) &&
              (el.matches('.main-vmok-plugin-modal,[role="dialog"]') || (text(el).includes('调控日预算') && el.querySelector('input'))))) {
            throw new Error('请先核实并关闭千川弹窗');
          }
          // Read the current task table; never switch pages or reuse a stale row for a write.
          const table = taskTable();
          if (record.pending) {
            if (!actionConfirmed(p, record.pending, true)) throw new Error('上次提交结果仍未核实：' + record.pending.ids.join(', ') + '。请刷新原任务页后再继续；不会重提');
            log('已从平台列表核实上次提交：' + record.pending.ids.join(', '));
            finishAction(record.pending.ids);
          }
          const remaining = checkpoint().remaining;
          if (!remaining.length) return {...p, targets: []};
          const map = checkpointRows(p, table);
          if (Array.from(map.values()).some(x => x.row.querySelector('input[type="checkbox"]')?.checked ||
              x.row.querySelector('[role="checkbox"][aria-checked="true"]'))) throw new Error('请先取消页面残留勾选，再继续本轮');
          if (usesProductDeleteSnapshot(p)) return {...p, targets: remaining};
          const targets = [];
          for (const old of remaining) {
            const fresh = map.get(old.id);
            if (!fresh || !eligible(fresh, p.params) || (p.params.action === 'live-budget' && old.budget !== fresh.budget)) {
              log('续跑跳过已离开本页、已变更预算或不再达标的任务：' + old.id);
              continue;
            }
            const {row, ...target} = fresh;
            targets.push(target);
          }
          saveCheckpoint({...checkpoint(), remaining: targets});
          return {...p, targets};
        }
        async function deleteLive(p) {
          const selectedByScript = [];
          const selected = readRows(taskTable()).filter(x => x.row.querySelector('input[type="checkbox"]')?.checked);
          if (selected.length) throw new Error('页面已有勾选任务，请先清空勾选再执行');
          let submitted = false;
          try {
            for (const old of p.targets) {
              if (state.stop) throw new Error('用户已停止本轮操作');
              const fresh = taskById(old.id);
              if (!fresh || !sameValues(old, fresh)) throw new Error('任务 ' + old.id + ' 已变化');
              const box = one(fresh.row.querySelectorAll('input[type="checkbox"]'), '任务 ' + old.id + ' 的勾选框');
              box.click(); selectedByScript.push(old.id);
              await wait(() => {
                try {
                  const checked = new Set(readRows(taskTable())
                    .filter(x => x.row.querySelector('input[type="checkbox"]')?.checked).map(x => x.id));
                  return selectedByScript.every(id => checked.has(id));
                } catch (_) { return false; }
              }, '任务 ' + old.id + ' 勾选后列表稳定', 6000);
            }
            const now = readRows(taskTable()).filter(x => x.row.querySelector('input[type="checkbox"]')?.checked).map(x => x.id);
            if (now.length !== p.targets.length || now.some(id => !selectedByScript.includes(id))) {
              throw new Error('实际勾选任务与预览不一致');
            }
            assertLock();
            const button = one(Array.from(document.querySelectorAll('button,[role="button"]'))
              .filter(b => text(b) === '删除'), '顶部批量删除按钮');
            button.click();
            const expected = '确定删除所选的' + p.targets.length + '条任务吗？';
            const modal = await wait(() => {
              try { return visibleDeleteModal(expected); } catch (_) { return null; }
            }, '批量删除确认弹窗', 8000);
            if (!text(modal).includes(expected)) throw new Error('千川确认数量与预览不一致');
            if (state.stop) throw new Error('用户已停止本轮操作');
            await confirmDelete(expected, () => stageAction(p, selectedByScript));
            submitted = true;
            await waitRemoved(p, selectedByScript);
            log('直播任务本页已删除 ' + selectedByScript.length + ' 条：' + selectedByScript.join(', '));
          } finally {
            if (!submitted) {
              const modal = Array.from(document.querySelectorAll('.main-vmok-plugin-modal'))
                .find(x => visible(x) && text(x).includes('确定删除所选的'));
              modal?.querySelector('.main-vmok-plugin-modal__close-icon')?.click();
              for (let pass = 0; pass < 3; pass++) {
                let changed = false;
                for (const id of selectedByScript) {
                  try {
                    const row = taskById(id)?.row;
                    const box = row?.querySelector('input[type="checkbox"]');
                    if (box?.checked) {
                      box.click(); changed = true;
                      await new Promise(resolve => setTimeout(resolve, 250));
                    }
                  } catch (_) { /* 页面刷新中，下一轮重新找任务 */ }
                }
                if (!changed) break;
              }
              const leftovers = selectedByScript.filter(id => {
                try { return taskById(id)?.row.querySelector('input[type="checkbox"]')?.checked; }
                catch (_) { return false; }
              });
              if (leftovers.length) log('未提交；请人工取消仍勾选的任务：' + leftovers.join(', '));
            }
          }
        }
        async function deleteProduct(p) {
          const ids = [], skippedIds = [];
          const frozen = usesProductDeleteSnapshot(p);
          const skipMissingTask = id => {
            const record = checkpoint();
            if (!record || record.pending) throw new Error('上次提交未核实，保留原清单');
            finishAction([id]);
            skippedIds.push(id);
            log('原任务 ' + id + ' 已离开当前任务页，已跳过');
          };
          for (const old of p.targets) {
            if (state.stop) throw new Error('用户已停止；已完成 ' + ids.length + ' 条');
            const fresh = frozen ? checkpointRows(p).get(old.id) : taskById(old.id);
            if (frozen && !fresh) { skipMissingTask(old.id); continue; }
            if (!frozen && (!fresh || !sameValues(old, fresh) || !eligible(fresh, p.params))) {
              throw new Error('任务 ' + old.id + ' 已变化或不再符合删除条件；已完成 ' + ids.length + ' 条');
            }
            const icon = one(fresh.row.querySelectorAll('iconpark-icon[name="oc-icon-delete"]'),
              '任务 ' + old.id + ' 的单条删除按钮');
            icon.click();
            const expected = '确定删除所选的任务吗？';
            let submitted = false;
            try {
              await wait(() => {
                try { return visibleDeleteModal(expected); } catch (_) { return null; }
              }, '任务 ' + old.id + ' 的删除确认', 8000);
              if (state.stop) throw new Error('用户已停止；已完成 ' + ids.length + ' 条');
              if (!await confirmDelete(expected, () => stageAction(p, [old.id]))) {
                skipMissingTask(old.id);
                continue;
              }
              submitted = true;
            } finally {
              if (!submitted) {
                const modal = Array.from(document.querySelectorAll('.main-vmok-plugin-modal'))
                  .find(x => visible(x) && text(x).includes(expected));
                modal?.querySelector('.main-vmok-plugin-modal__close-icon')?.click();
              }
            }
            await waitRemoved(p, [old.id]);
            ids.push(old.id);
            log('商品素材追投任务已删除 ' + old.id + '；本页累计 ' + ids.length + ' 条');
          }
          return { ids, skippedIds };
        }
        function setInput(input, value) {
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
          input.focus(); setter.call(input, String(value));
          input.dispatchEvent(new InputEvent('input', { bubbles: true, data: String(value), inputType: 'insertText' }));
          input.dispatchEvent(new Event('change', { bubbles: true }));
          input.blur();
        }
        function budgetPopover() {
          const input = one(Array.from(document.querySelectorAll('input[placeholder="请输入"]')).filter(x =>
            visible(x) && text(x.closest('.main-vmok-plugin-oc-row-input')).includes('调控日预算')),
          '调控日预算输入框');
          let box = input.parentElement;
          while (box && (!Array.from(box.querySelectorAll('button')).some(b => visible(b) && text(b) === '取消') ||
              !Array.from(box.querySelectorAll('button')).some(b => visible(b) && text(b) === '确定'))) box = box.parentElement;
          if (!box || box === document.body) throw new Error('预算编辑弹层按钮未就绪');
          const cancel = one(Array.from(box.querySelectorAll('button')).filter(b => text(b) === '取消'), '预算取消按钮');
          const confirm = one(Array.from(box.querySelectorAll('button')).filter(b => text(b) === '确定'), '预算确定按钮');
          return { input, box, cancel, confirm };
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

        async function addBudget(p) {
          let count = 0;
          for (const old of p.targets) {
            if (state.stop) throw new Error('用户已停止；已完成 ' + count + ' 条');
            const pop = await openBudgetEditor(p, old);
            let submitted = false;
            try {
              const current = parseMoney(pop.input.value);
              if (current !== old.budget) throw new Error('任务 ' + old.id + ' 弹层预算与列表不一致');
              const match = text(pop.box).match(/当前最多可再追加预算\s*([\d,.]+)/);
              if (match && parseMoney(match[1]) < p.params.add) throw new Error('任务 ' + old.id + ' 可追加额度小于设定金额');
              const target = old.budget + p.params.add;
              if (!Number.isSafeInteger(target)) throw new Error('新预算金额超出安全范围');
              setInput(pop.input, yuan(target));
              if (parseMoney(pop.input.value) !== target) throw new Error('任务 ' + old.id + ' 的新预算输入未生效');
              if (state.stop) throw new Error('用户已停止；未提交任务 ' + old.id);
              assertLock();
              const beforeSubmit = taskById(old.id);
              if (!beforeSubmit || !sameValues(old, beforeSubmit) || !eligible(beforeSubmit, p.params)) {
                throw new Error('任务 ' + old.id + ' 提交前状态、ROI 或预算已变化；未提交');
              }
              if (pop.confirm.disabled || pop.confirm.getAttribute('aria-disabled') === 'true') throw new Error('预算确定按钮不可用');
              stageAction(p, [old.id], target);
              submitted = true;
              pop.confirm.click();
              await wait(() => checkpointRows(p).get(old.id)?.budget === target, '任务 ' + old.id + ' 新预算更新', 20000);
              finishAction([old.id]);
              count++;
              log('任务 ' + old.id + ' 预算 ' + yuan(old.budget) + ' → ' + yuan(target) + ' 元');
            } finally { if (!submitted && pop.cancel.isConnected) pop.cancel.click(); }
          }
        }
        function closePausedRun() {
          if (state.busy) return;
          const current = checkpoint();
          if (!current) return;
          try {
            saveCheckpoint(null);
          } catch (error) {
            phase('结束本轮失败：' + error.message);
            return;
          }
          state.preview = null;
          const message = '已结束本轮，请重新检查后再执行';
          const pendingNote = current.pending ? '；本轮最后一次提交未核实（任务 ID：' + current.pending.ids.join('、') + '）' : '';
          phase(message);
          report(message + pendingNote);
        }
        async function executePage(resume = false, orchestrationId = '') {
          if (state.busy) return;
          readCfg();
          state.busy = true; state.stop = false; render();
          let action = '';
          try {
            assertLock();
            const existing = checkpoint();
            if (resume && !existing) throw new Error('当前计划没有可继续的本轮记录');
            if (!resume && existing) throw new Error('本轮尚未结束，请使用「继续本轮」');
            const preflight = resume ? null : currentPreview(orchestrationId);
            const p = resume ? await resumePreview(existing) : {...preflight.p, orchestrationId, scope: taskScope(preflight.t)};
            if (!resume) saveCheckpoint({preview: {...p, orchestrationId, targets: []}, remaining: p.targets, pending: null, deleteModeVersion: 2});
            action = p.params.action;
            phase('正在执行第 ' + p.page + ' 页，共 ' + p.targets.length + ' 条');
            log('开始执行 ' + action + '，任务 ID：' + p.targets.map(x => x.id).join(', '));
            let ids = p.targets.map(target => target.id);
            let skippedIds = [];
            if (p.targets.length) {
              if (isLiveDelete(action)) await deleteLive(p);
              else if (isProductDelete(action)) ({ ids, skippedIds } = await deleteProduct(p));
              else await addBudget(p);
            }
            const result = { count: ids.length, ids, skippedIds };
            const completedRun = p.orchestrationId || orchestrationId;
            if (completedRun && tabToken) {
              GM_setValue('qc-governor-completed-v2-' + tabToken,
                { orchestrationId: completedRun, action, ...result });
            }
            saveCheckpoint(null);
            state.preview = null;
            phase('本页操作完成，请等待平台刷新后再检查下一页');
            report('本页 ' + result.count + ' 条任务已完成' + (skippedIds.length ? '，跳过 ' + skippedIds.length + ' 条' : '') +
              '；可继续检查当前页或下一页');
            state.lastExec = { ok: true, action, ...result, at: Date.now() };
            return true;
          } catch (error) {
            state.lastExec = { ok: false, action, message: error.message, at: Date.now() };
            state.preview = null;
            phase('已停止：' + error.message);
            report(error.message + '。若平台结果不明确，请人工核对任务 ID，勿直接重试。');
            return false;
          } finally { state.busy = false; render(); }
        }

        host.style.cssText = 'position:fixed;z-index:2147483646;inset:0;pointer-events:none';
        host.textContent = '';
        const shadow = host.attachShadow({ mode: 'open' });
        const css = `<style>
          :host{font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;color:#243047}*{box-sizing:border-box}button,input,select{font:inherit}button{cursor:pointer}button:disabled{opacity:.48;cursor:not-allowed}
          .launcher{pointer-events:auto;position:fixed;right:0;width:35px;min-height:122px;writing-mode:vertical-rl;letter-spacing:2px;background:#087bfa;color:white;border:1px solid #a7caff;border-right:0;border-radius:13px 0 0 13px;padding:10px 7px;box-shadow:0 8px 24px #064d9d40;font-size:12px;font-weight:700;cursor:grab;touch-action:none;user-select:none}
          .panel{pointer-events:auto;position:fixed;right:12px;top:12px;width:min(404px,calc(100vw - 24px));height:calc(100dvh - 24px);display:flex;flex-direction:column;overflow:hidden;background:#f7f9fc;border:1px solid #dce4ee;border-radius:20px;box-shadow:0 18px 48px #23395233;font-size:13px;line-height:1.5}
          .head{flex:none;display:flex;align-items:center;justify-content:space-between;min-height:63px;padding:12px 16px;background:white;border-bottom:1px solid #e5eaf2}.head strong{font-size:15px}.head strong:before{content:"";display:inline-block;width:9px;height:9px;margin-right:9px;border-radius:50%;background:#087bfa;box-shadow:0 0 0 4px #e8f2ff}.head small{display:block;margin:3px 0 0 18px;color:#8a95a7;font-size:11px}.head button{width:31px;height:31px;border:0;border-radius:50%;background:#eff2f6;color:#607082;font-size:20px}
          .body{min-height:0;flex:1;overflow:auto;padding:14px 15px 18px;scrollbar-width:thin}.card{background:white;border:1px solid #e4eaf2;border-radius:14px;padding:12px;margin-bottom:12px;box-shadow:0 1px 4px #25344c08;overflow-wrap:anywhere}.eyebrow{font-size:12px;font-weight:700;color:#657387;margin-bottom:8px}.title{font-weight:700}.muted,.hint{color:#738196;font-size:11px;line-height:1.55}.hint{margin-top:8px}.warn{color:#ad5714}.grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}.field{display:block;margin:5px 0;color:#526177;font-size:12px}.field input,.field select{display:block;width:100%;min-height:38px;margin-top:5px;padding:8px 10px;border:1px solid #d4deea;border-radius:10px;background:white;color:#243047}.field input:focus,.field select:focus{outline:none;border-color:#087bfa;box-shadow:0 0 0 3px #087bfa20}.row{display:flex;gap:8px;margin-top:10px}.btn{flex:1;padding:9px 10px;border:1px solid #cbdfff;border-radius:10px;background:white;color:#086bd6;font-weight:700}.btn.primary{background:#087bfa;border-color:#087bfa;color:white}.btn.stop{flex:0 0 54px;color:#c93934;border-color:#ffd8d4}.status{padding:10px;border:1px solid #dcecff;border-radius:10px;background:#eaf4ff;color:#1459af;font-weight:700}.item{padding:8px 0;border-bottom:1px solid #edf0f4;font-size:11px}.item:last-child{border-bottom:0}.item b{display:block;font-size:12px}.pill{display:inline-block;margin:3px 5px 0 0;padding:2px 6px;border-radius:5px;background:#eef5ff;color:#2867b5}.check{display:flex;align-items:flex-start;gap:7px;margin-top:10px;color:#9b4c17;font-size:11px}.check input{margin-top:2px}.log{height:105px;overflow:auto;border-radius:10px;background:#172236;color:#dceaff;padding:9px;white-space:pre-wrap;font:11px/1.5 Consolas,monospace}.report{max-height:150px;overflow:auto;white-space:pre-wrap;border:1px solid #e2e8ef;border-radius:10px;padding:9px;font:11px/1.5 Consolas,monospace}
        .panel{right:var(--qc-android-right,12px);top:var(--qc-android-top,12px);width:var(--qc-android-width,calc(100vw - 24px));height:var(--qc-android-height,calc(100dvh - 24px));max-height:var(--qc-android-height,calc(100dvh - 24px));transform:scale(var(--qc-android-scale,1));transform-origin:top right}.body{min-height:0;overscroll-behavior:contain}
        </style>`;
        function saveHourlyBudget() {
          if (tabToken) GM_setValue(AUTO_BUDGET_KEY_PREFIX + tabToken, state.hourlyBudget);
        }
        function stopHourlyBudget(reason) {
          if (state.busy) state.stop = true;
          state.hourlyBudget = null;
          saveHourlyBudget();
          if (reason) phase(reason);
          else render();
        }
        function startHourlyBudget() {
          try {
            if (!tabToken) throw new Error('当前标签页无法保存定时状态');
            if (state.busy || checkpoint()) throw new Error('请先完成或结束当前调控轮次');
            const current = detailIdentity();
            if (!state.lock || state.lock.accountId !== current.accountId || state.lock.planId !== current.planId ||
                state.lock.kind !== current.kind || state.lock.planName !== current.planName) lockCurrent();
            const lock = assertLock();
            if (lock.kind !== 'live') throw new Error('定时追加预算仅适用于直播计划');
            changeAction('live-budget');
            const params = settings();
            state.hourlyBudget = { accountId: lock.accountId, planId: lock.planId,
              planName: lock.planName, params, enabledAt: Date.now(), nextAt: Date.now() + 3600000,
              inFlight: false, refreshAt: 0 };
            saveHourlyBudget();
            log('已开启每小时自动追加预算，首轮将在 1 小时后执行');
            render();
          } catch (error) { phase('启动定时追加失败：' + error.message); }
        }
        async function hourlyBudgetTick() {
          const schedule = state.hourlyBudget;
          if (!schedule || state.busy || state.hourlyTickBusy) return;
          if (!schedule.inFlight && Date.now() < schedule.nextAt) return;
          state.hourlyTickBusy = true;
          try {
            const lock = await wait(() => {
              try { return assertLock(); } catch (_) { return null; }
            }, '定时计划详情加载', 30000);
            if (lock.kind !== 'live' || lock.accountId !== schedule.accountId || lock.planId !== schedule.planId) {
              stopHourlyBudget('定时追加已停止：当前页面与启动时锁定的直播计划不同');
              return;
            }
            if (JSON.stringify(settings()) !== JSON.stringify(schedule.params)) {
              stopHourlyBudget('定时追加已停止：筛选参数已变化，请重新开启');
              return;
            }
          } catch (error) {
            stopHourlyBudget('定时追加已停止：' + error.message);
            return;
          }
          if (!schedule.inFlight) {
            schedule.inFlight = true;
            saveHourlyBudget();
            render();
          }
          try {
            const succeeded = await executePage(!!checkpoint());
            if (state.hourlyBudget !== schedule) return;
            if (!succeeded) {
              const message = state.lastExec?.message || state.phase;
              if (/预算编辑弹层等待超时/.test(message) &&
                  (!schedule.refreshAt || Date.now() - schedule.refreshAt > 10 * 60 * 1000)) {
                schedule.refreshAt = Date.now();
                saveHourlyBudget();
                phase('预算弹窗未正常打开，刷新页面后继续核对本轮进度');
                location.reload();
                return;
              }
              stopHourlyBudget('定时追加暂停：' + message);
              return;
            }
            schedule.inFlight = false;
            schedule.refreshAt = 0;
            schedule.nextAt = Date.now() + 3600000;
            saveHourlyBudget();
            log('本轮定时追加已结束，下次执行将在 1 小时后');
            render();
          } catch (error) {
            stopHourlyBudget('定时追加暂停：' + error.message);
          } finally { state.hourlyTickBusy = false; }
        }
        function render() {
          const old = shadow.querySelector('.body');
          if (old) state.scrollTop = old.scrollTop;
          const lock = state.lock, p = state.preview;
          let current = null;
          try { current = urlInfo(); } catch (_) { /* 页面尚未就绪 */ }
          const kind = current?.kind || lock?.kind || '';
          const needsRelock = lock && current && (lock.accountId !== current.accountId ||
            lock.planId !== current.planId || lock.kind !== current.kind);
          const live = kind === 'live';
          const choices = live ? `<option value="live-delete">直播低 ROI 批量删除</option><option value="live-budget">直播高 ROI 追加预算</option>` :
            `<option value="product-delete">商品低 ROI 批量删除（逐条执行）</option>`;
          const action = (live ? isLiveDelete(cfg.action) || cfg.action === 'live-budget' :
            kind === 'product' && isProductDelete(cfg.action)) ? cfg.action : '';
          const protectedAction = live ? 'live-delete-keep-zero' : 'product-delete-keep-zero';
          const protectedMode = action === protectedAction;
          const keepZeroButton = kind === 'live' || kind === 'product' ?
            '<div class="row"><button type="button" class="btn ' + (protectedMode ? 'primary' : '') +
            '" id="keep-zero-delete" aria-pressed="' + protectedMode + '" ' + (state.busy ? 'disabled' : '') +
            '>低 ROI 删除（保留 0 消耗）</button></div>' : '';
          const fieldDisabled = state.busy || state.hourlyBudget ? 'disabled' : '';
          const conditionFields = isLiveDelete(action) ?
            `<label class="field">调控支付 ROI 低于<input id="live-delete-roi" type="number" min="0" step="0.01" value="${esc(cfg.liveDeleteRoi)}" ${fieldDisabled}></label>` :
            action === 'live-budget' ?
            `<div class="grid"><label class="field">调控支付 ROI 不低于<input id="live-budget-roi" type="number" min="0" step="0.01" value="${esc(cfg.liveBudgetRoi)}" ${fieldDisabled}></label><label class="field">预算 − 消耗低于（元）<input id="gap" type="number" min="0" step="0.01" value="${esc(cfg.gap)}" ${fieldDisabled}></label><label class="field">每条追加预算（元）<input id="add" type="number" min="0.01" step="0.01" value="${esc(cfg.add)}" ${fieldDisabled}></label></div>` :
            isProductDelete(action) ?
            `<label class="field">调控 ROI 低于（综合营销 / 1小时净成交 / 支付共用）<input id="product-roi" type="number" min="0" step="0.01" value="${esc(cfg.productRoi)}" ${fieldDisabled}></label>` :
            '<div class="hint">选择操作后，填写该操作需要的条件。</div>';
          const conditionHint = isLiveDelete(action) ? '仅筛选当前页“调控中”且 ROI 低于阈值的任务。' :
            action === 'live-budget' ? 'ROI 达标后，调控中任务按预算与消耗的差值阈值筛选。已暂停且提示“任务预算不足”的任务，只有消耗达到当前预算才会追加。' :
            isProductDelete(action) ? '只填一个 ROI 阈值，支持页面显示的调控综合营销 ROI、调控1小时净成交综合营销 ROI 和调控支付 ROI；已显示的列共用阈值，任一列为“—”或低于阈值即符合条件。仍要求综合成本和消耗都大于 0；未显示的列不参与判断。' : '';
          const targets = p?.targets || [];
          const paused = !!checkpoint();
          const missingProductRoi = p?.kind === 'product' ? ['调控综合营销ROI', '调控支付ROI']
            .filter(label => !p.roiLabels.includes(label) &&
              !(label === '调控综合营销ROI' && p.roiLabels.includes('调控1小时净成交综合营销ROI'))) : [];
          const previewItems = targets.slice(0, 100).map(x => `<div class="item"><b>${esc(x.name || x.id)}</b><span class="pill">ID ${esc(x.id)}</span>${isProductDelete(p.params.action) ? `${p.roiLabels.includes('调控1小时净成交综合营销ROI') ? `<span class="pill">调控1小时净成交综合营销ROI ${Number.isFinite(x.netMarketingRoi) ? esc(x.netMarketingRoi) : x.netMarketingRoiDash ? '—' : '不可用'}</span>` : ''}${p.roiLabels.includes('调控综合营销ROI') ? `<span class="pill">调控综合营销ROI ${Number.isFinite(x.marketingRoi) ? esc(x.marketingRoi) : x.marketingRoiDash ? '—' : '不可用'}</span>` : ''}${p.roiLabels.includes('调控支付ROI') ? `<span class="pill">调控支付ROI ${Number.isFinite(x.paymentRoi) ? esc(x.paymentRoi) : x.paymentRoiDash ? '—' : '不可用'}</span>` : ''}<span class="pill">综合成本 ${yuan(x.comprehensiveCost)} 元</span><span class="pill">调控消耗 ${yuan(x.spend)} 元</span>` : `<span class="pill">ROI ${esc(x.roi)}</span>`}${Number.isInteger(x.budget) ? `<span class="pill">预算 ${yuan(x.budget)}</span><span class="pill">消耗 ${yuan(x.spend)}</span>` : ''}${p.params.action === 'live-budget' ? `<span class="pill">拟改为 ${yuan(x.budget + p.params.add)}</span>` : ''}</div>`).join('');
          shadow.innerHTML = css + `<button id="launch" class="launcher" style="display:${state.open ? 'none' : 'block'};top:${esc(state.launcherTop)}%" title="点击展开，拖动调整位置">调控助手</button>
            <div class="panel" style="display:${state.open ? 'flex' : 'none'}"><div class="head"><div><strong>千川调控助手</strong><small>v0.2.2 · 支持每小时定时追加预算 · 按计划预填默认参数</small></div><button id="minimize" title="最小化">−</button></div><div class="body">
            <div class="card"><div class="eyebrow">锁定当前计划</div><div class="title">${esc(lock?.planName || '尚未锁定')}</div><div class="muted">账户 ${esc(lock?.accountId || '—')} · 计划 ${esc(lock?.planId || '—')} · ${lock?.kind === 'live' ? '推直播' : lock?.kind === 'product' ? '推商品' : '未识别'}</div>${needsRelock ? '<div class="hint warn">当前页面与已锁定计划不同，请重新锁定当前计划。</div>' : ''}<div class="row"><button id="lock" class="btn" ${state.busy || state.hourlyBudget ? 'disabled' : ''}>锁定当前计划</button></div></div>
            <div class="card"><div class="eyebrow">筛选条件</div><label class="field">本次操作<select id="action" ${fieldDisabled}><option value="">请选择</option>${choices}${protectedMode ? '<option value="' + protectedAction + '" hidden>低 ROI 删除（保留 0 消耗）</option>' : ''}</select></label>${keepZeroButton}${conditionFields}
            ${protectedMode ? '<div class="hint">只筛选调控消耗已确认大于 0 且符合低 ROI 删除条件的任务。</div>' : ''}<div class="hint">锁定商品计划时自动选择低 ROI 删除；名单内预填 ROI，名单外留空。可手动修改；重新锁定或重新选择直播低 ROI 删除会恢复默认值。</div>${conditionHint ? `<div class="hint">${conditionHint}</div>` : ''}</div>
            <div class="card"><div class="eyebrow">执行本页</div><div class="hint warn">先检查并核对任务清单，再点击执行。直播删除仅勾选本页合格任务并批量删除；商品删除逐条执行；预算逐条改为当前值加设定金额。可先在千川选 100 条/页；跨页请逐页检查。删除后不可恢复。</div><div class="row"><button id="preview" class="btn" ${state.busy || state.hourlyBudget || !lock ? 'disabled' : ''}>检查本页</button><button id="execute" class="btn primary" ${state.busy || state.hourlyBudget || paused || !p?.targets.length ? 'disabled' : ''}>执行本页 ${targets.length} 条</button><button id="stop" class="btn stop" ${state.busy ? '' : 'disabled'}>停止</button></div>${paused ? '<div class="row"><button id="resume" class="btn primary" '+ (state.busy ? 'disabled' : '') +'>继续本轮</button><button id="close-run" class="btn" '+ (state.busy ? 'disabled' : '') +'>结束本轮</button></div>' : ''}${p?.targets.length ? '<label class="check"><input id="ack" type="checkbox">我已核对下方任务 ID、ROI 和金额，确认执行本页操作</label>' : ''}</div>
            ${live ? `<div class="card"><div class="eyebrow">每小时定时追加预算</div><div class="status" id="hourly-budget-status">${state.hourlyBudget ? (state.hourlyBudget.inFlight ? '正在执行本轮' : '下次执行倒计时 01:00:00') : '尚未开启'}</div><div class="hint">开启时自动锁定当前直播计划并选择「直播高 ROI 追加预算」，按计划默认参数运行。启动后可随时停止。</div><div class="row"><button id="hourly-budget-start" class="btn primary" ${state.busy || state.hourlyBudget ? 'disabled' : ''}>开启每小时执行</button><button id="hourly-budget-stop" class="btn stop" ${state.hourlyBudget ? '' : 'disabled'}>停止定时</button></div></div>` : ''}
            <div class="card"><div class="eyebrow">执行状态</div><div class="status">${esc(state.phase)}</div>${p ? `<div class="hint">第 ${esc(p.page)} 页 · ${esc(p.size || '当前条数')} · ROI 列：${esc(p.roiLabels.join('、'))} · 预览于 ${new Date(p.at).toLocaleTimeString('zh-CN', { hour12: false })}</div>${missingProductRoi.length ? `<div class="hint warn">当前表格未显示：${esc(missingProductRoi.join('、'))}；这些指标不参与判定。</div>` : ''}<div style="max-height:240px;overflow:auto;margin-top:8px">${previewItems || '<div class="muted">本页没有符合条件的任务</div>'}</div>` : '<div class="hint">尚未生成本页预览</div>'}</div>
            <div class="card"><div class="eyebrow">执行记录</div><div class="log">${esc(state.logs.join('\n') || '尚无记录')}</div></div><div class="card"><div class="eyebrow">结果报告</div><div class="report">${esc(state.report || '执行后生成报告')}</div><div class="row"><button id="copy" class="btn">复制报告</button></div></div></div></div>`;
          const actionInput = shadow.getElementById('action');
          actionInput.value = action;
          actionInput.onchange = e => { changeAction(e.target.value); };
          const keepZeroDelete = shadow.getElementById('keep-zero-delete');
          if (keepZeroDelete) keepZeroDelete.onclick = () => {
            if (!protectedMode) changeAction(protectedAction);
          };
          for (const [key, id] of [['liveDeleteRoi', 'live-delete-roi'], ['liveBudgetRoi', 'live-budget-roi'],
            ['gap', 'gap'], ['add', 'add'], ['productRoi', 'product-roi']]) {
            const input = shadow.getElementById(id);
            if (input) input.onchange = e => { cfg[key] = e.target.value; state.preview = null; GM_setValue(CFG_KEY, cfg); render(); };
          }
          shadow.getElementById('minimize').onclick = () => { state.open = false; render(); };
          shadow.getElementById('lock').onclick = lockCurrent;
            const hourlyStart = shadow.getElementById('hourly-budget-start');
            if (hourlyStart) hourlyStart.onclick = event => { if (event.isTrusted) startHourlyBudget(); };
            const hourlyStop = shadow.getElementById('hourly-budget-stop');
            if (hourlyStop) hourlyStop.onclick = event => { if (event.isTrusted) stopHourlyBudget('已停止每小时定时追加'); };
          shadow.getElementById('preview').onclick = previewPage;
          shadow.getElementById('execute').onclick = event => {
            if (!event.isTrusted) return;
            if (!shadow.getElementById('ack')?.checked) { phase('请先核对并勾选确认本页清单'); return; }
            executePage();
          };
          const resume = shadow.getElementById('resume');
          if (resume) resume.onclick = event => { if (event.isTrusted) void executePage(true); };
          const closeRun = shadow.getElementById('close-run');
          if (closeRun) closeRun.onclick = closePausedRun;
          shadow.getElementById('stop').onclick = () => { state.stop = true; phase('已请求停止；当前未完成的操作会暂停'); };
          shadow.getElementById('copy').onclick = () => { if (state.report) GM_setClipboard(state.report); };
          const launcher = shadow.getElementById('launch');
          let drag = null, moved = false;
          launcher.onpointerdown = e => { drag = { y: e.clientY, top: launcher.getBoundingClientRect().top }; launcher.setPointerCapture(e.pointerId); };
          launcher.onpointermove = e => {
            if (!drag) return;
            if (Math.abs(e.clientY - drag.y) > 5) moved = true;
            if (!moved) return;
            const top = Math.max(12, Math.min(innerHeight - launcher.offsetHeight - 12, drag.top + e.clientY - drag.y));
            launcher.style.top = top + 'px'; state.launcherTop = top / innerHeight * 100;
          };
          launcher.onpointerup = () => { if (moved) GM_setValue(LAUNCHER_KEY, state.launcherTop); drag = null; setTimeout(() => { moved = false; }, 0); };
          launcher.onclick = () => { if (!moved) { state.open = true; render(); } };
          if (old) shadow.querySelector('.body').scrollTop = state.scrollTop;
        }
        render();
        window.setInterval(() => {
          const schedule = state.hourlyBudget;
          const display = shadow.getElementById('hourly-budget-status');
          if (schedule && display && !schedule.inFlight) {
            const seconds = Math.max(0, Math.ceil((schedule.nextAt - Date.now()) / 1000));
            const hours = Math.floor(seconds / 3600);
            const minutes = Math.floor((seconds % 3600) / 60);
            const remainder = seconds % 60;
            display.textContent = '下次执行倒计时 ' + [hours, minutes, remainder].map(x => String(x).padStart(2, '0')).join(':');
          }
          void hourlyBudgetTick();
        }, 1000);
        if (state.hourlyBudget?.inFlight) window.setTimeout(() => void hourlyBudgetTick(), 3000);
        window.addEventListener('pageshow', e => { if (e.persisted) { state.open = false; state.preview = null; render(); } });
        function autoPreview() {
          const p = state.preview;
          return p ? { at: p.at, action: p.params.action, kind: p.kind, accountId: p.accountId, planId: p.planId, page: p.page, size: p.size,
            filters: p.params, rows: p.targets,
            total: p.total == null ? null : p.total, count: p.targets.length, ids: p.targets.map(x => x.id) } : null;
        }
        helperRegistry.register('governor', () => {
          const cp = checkpoint();
          return { busy: state.busy, open: state.open, phase: state.phase, lock: state.lock, action: cfg.action,
            paused: !!cp, completion: tabToken ? GM_getValue('qc-governor-completed-v2-' + tabToken, null) : null,
            checkpointAction: cp?.preview?.params?.action || '',
            checkpointRun: cp?.preview?.orchestrationId || '', pendingIds: cp?.pending?.ids || [], remaining: cp?.remaining?.length || 0,
            preview: autoPreview(), lastPreview: state.lastPreview || null, lastExec: state.lastExec || null };
        }, {
          lock: ({ accountId, planId }) => {
            state.open = true;
            render();
            const target = detailIdentity();
            if (target.accountId !== accountId || target.planId !== planId) throw new Error('调控页面账户或计划不符');
            state.lock = null;
            if (state.busy) throw new Error('调控助手正在执行，不能锁定');
            lockCurrent();
            if (!state.lock || (planId && state.lock.planId !== String(planId))) throw new Error(state.phase || '锁定失败');
            return { lock: state.lock, action: cfg.action };
          },
          setAction: ({ action }) => {
            if (state.busy) throw new Error('调控助手正在执行，不能切换操作');
            changeAction(action);
            if (cfg.action !== action) throw new Error('操作未切换为 ' + action);
            return { action: cfg.action };
          },
          preview: async () => {
            if (state.busy) throw new Error('调控助手正在执行');
            state.lastPreview = null;
            await previewPage();
            if (!state.lastPreview) throw new Error(state.phase || '检查本页未执行');
            if (!state.lastPreview.ok) throw new Error(state.lastPreview.message);
            return autoPreview();
          },
          execute: async ({ expected, orchestrationId }) => {
            if (state.busy) throw new Error('调控助手正在执行');
            const p = state.preview;
            if (!p || !p.targets.length) throw new Error('没有可执行的本页预览');
            if (!orchestrationId || !expected || JSON.stringify(autoPreview()) !== JSON.stringify(expected)) throw new Error('本页预览、任务或参数已变化，请重新检查');
            state.lastExec = null;
            await executePage(false, orchestrationId);
            if (!state.lastExec) throw new Error(state.phase || '执行本页未开始');
            if (!state.lastExec.ok) throw new Error(state.lastExec.message);
            return state.lastExec;
          },
          resume: async ({ action, orchestrationId }) => {
            if (state.busy) throw new Error('调控助手正在执行');
            const saved = checkpoint();
            if (!orchestrationId || saved?.preview?.orchestrationId !== orchestrationId ||
                saved.preview.params.action !== action || saved.pending) throw new Error('继续记录不属于总控本步，或存在未核实的提交');
            state.lastExec = null;
            await executePage(true, orchestrationId);
            if (!state.lastExec) throw new Error(state.phase || '继续本轮未开始');
            if (!state.lastExec.ok) throw new Error(state.lastExec.message);
            return state.lastExec;
          },
          close: () => { state.open = false; render(); return true; }
        });
      } catch (error) {
        host.style.cssText = 'position:fixed;right:0;top:50%;z-index:2147483646;max-width:320px;padding:12px;background:#fff0ee;color:#a32920;border:1px solid #f2b9b2;border-radius:10px 0 0 10px;font:12px/1.5 sans-serif;pointer-events:auto';
        const message = '调控助手启动失败：' + (error && error.message || String(error));
        if (host.shadowRoot) host.shadowRoot.textContent = message;
        else host.textContent = message;
        console.error('千川调控助手启动失败', error);
      }
    });

    mountWithPrivateStorage('chase', function (GM_getValue, GM_setValue, sessionStorage) {
      'use strict';

      if (window.top !== window.self || document.getElementById('qc-chase-helper-root-bundled')) return;

      var STORAGE_KEY = 'qc-chase-helper-journal-v1';
      var BATCH_KEY = 'qc-chase-helper-live-batch-v1';
      var REFRESH_KEY = 'qc-chase-helper-refresh-v1';
      var REFRESH_TAB_KEY = 'qc-chase-helper-refresh-tab-v1';
      var LAUNCHER_TOP_KEY = 'qc-chase-helper-launcher-top-v1';
      var MAX_PRODUCT_GROUPS = 20;
      var MAX_LIVE_GROUPS = 40;
      var MIN_BUDGET = 100;
      var MAX_BUDGET = 500;
      var MAX_HOURS = 24;
      const LIVE_PLAN_ROI_DEFAULTS = Object.freeze({ '1837421927864619': 1, '1832698106712151': 2 });
      var SOURCE_LABEL = '自选投放素材';
      var FILTER_LABEL = '自选投放';
      var SUCCESS_RE = /操作成功|创建成功|提交成功/;
      var FAILURE_RE = /操作失败|创建失败|提交失败|请求失败|系统繁忙|稍后重试/;
      var RETRYABLE_FAILURE_RE = /操作失败|创建失败|提交失败/;
      var state = {
        config: {
          mode: 'roi',
          planKind: 'product',
          accountId: '',
          accountName: '',
          planId: '',
          planName: '',
          budget: 100,
          hours: 24,
          maxGroups: 20,
          roiGroupSize: 10,
          dateGroupSize: 20,
          roiThreshold: 1,
          roiStrategy: 'strict',
          startDate: '',
          endDate: '',
          dashPolicy: 'pause',
          skipControlling: true,
          bid: 10.5,
          liveGoal: '直播间成交',
          liveRoiTarget: '',
          liveGender: '女',
          tailMin: 5
        },
        busy: false,
        stopRequested: false,
        stopMessage: '用户已请求停止',
        viewportLock: null,
        phase: '等待锁定当前计划',
        logs: [],
        report: '',
        currentRun: null,
        batch: null,
        batchRunActive: false,
        refreshing: false,
        resumeRun: null,
        open: false,
        panelScrollTop: 0,
        launcherTop: 42,
        lastConfirmedRefreshAt: 0
      };
      var savedLauncherTop = Number(GM_getValue(LAUNCHER_TOP_KEY, 42));
      if (Number.isFinite(savedLauncherTop)) state.launcherTop = Math.max(12, Math.min(88, savedLauncherTop));
      var journal = GM_getValue(STORAGE_KEY, { runs: [] });
      if (!journal || !Array.isArray(journal.runs)) journal = { runs: [] };
      var savedBatch = GM_getValue(BATCH_KEY, null);
      if (savedBatch && typeof savedBatch === 'object' &&
          ['navigating', 'running', 'refreshing', 'needs_review'].includes(savedBatch.status)) state.batch = savedBatch;
      if (location.pathname === '/overall-prom' && location.hash.includes('marGoal=2')) {
        state.config.planKind = 'live';
        state.config.roiThreshold = 2;
      }

      function saveBatch() {
        GM_setValue(BATCH_KEY, state.batch);
      }

      function esc(value) {
        return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
          return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
      }

      function sleep(ms) {
        return new Promise(function (resolve) { setTimeout(resolve, ms); });
      }

      function visible(el) {
        if (!el || !el.isConnected) return false;
        var r = el.getBoundingClientRect();
        var s = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
      }

      function unique(items, label) {
        var found = Array.from(items).filter(visible);
        if (found.length !== 1) throw new Error(label + '应恰好出现一次，实际为' + found.length + '次');
        return found[0];
      }

      function exactText(el) {
        return (el && el.innerText || '').trim().replace(/\s+/g, ' ');
      }

      function waitFor(check, label, timeout) {
        var limit = Date.now() + (timeout || 5000);
        return new Promise(function (resolve, reject) {
          function step() {
            try {
              var value = check();
              if (value) return resolve(value);
              if (Date.now() > limit) return reject(new Error('等待超时：' + label));
              setTimeout(step, 120);
            } catch (error) { reject(error); }
          }
          step();
        });
      }

      function saveJournal() {
        journal.runs = journal.runs.slice(-30);
        GM_setValue(STORAGE_KEY, journal);
      }

      function addLog(message) {
        var line = new Date().toLocaleTimeString('zh-CN', { hour12: false }) + '  ' + message;
        state.logs.push(line);
        state.logs = state.logs.slice(-60);
        if (state.currentRun) {
          state.currentRun.logs.push(line);
          state.currentRun.logs = state.currentRun.logs.slice(-100);
          saveJournal();
        }
        render();
      }

      function setPhase(message) {
        state.phase = message;
        render();
      }

      var CLICK_PREVIEW_MS = 180;
      var CLICK_SETTLE_MS = 520;

      async function dismissKnownPromo() {
        const popup = popupCandidates().find(isUnrelatedPopup);
        if (popup) throw new Error('遇到无关千川弹窗：' + text(popup).slice(0, 160));
      }

      async function safeClick(el, label, allowDuringStop, onBeforeClick) {
        await dismissKnownPromo();
        if (!visible(el)) throw new Error(label + '不可见');
        if (!allowDuringStop) assertViewport();
        if (state.stopRequested && !allowDuringStop) throw new Error(state.stopMessage);
        setPhase('即将点击：' + label);
        await sleep(CLICK_PREVIEW_MS);
        if (!visible(el)) throw new Error(label + '在点击前已消失');
        if (!allowDuringStop) assertViewport();
        if (state.stopRequested && !allowDuringStop) throw new Error(state.stopMessage);
        var drawer = document.querySelector('.ad-detail-wrapper');
        var inAllowedSurface = (drawer && drawer.contains(el)) ||
          !!el.closest('.assist-task-modal') ||
          !!el.closest('.main-vmok-plugin-modal__wrap') ||
          !!el.closest('[class*="paginationContainer"]') ||
          !!el.closest('.main-vmok-plugin-oc-popover-text__content') ||
          !!el.closest('.main-vmok-plugin-select__options') ||
          !!el.closest('.main-vmok-plugin-option__content') ||
          !!el.closest('.main-vmok-plugin-cascader-panel') ||
          !!el.closest('li.main-vmok-plugin-cascader-panel__selection-item');
        if (!inAllowedSurface) throw new Error(label + '不在允许操作的素材或追投界面内');
        if (typeof onBeforeClick === 'function') onBeforeClick();
        el.click();
        setPhase('已点击：' + label);
        await sleep(CLICK_SETTLE_MS);
      }

      function viewportChanged() {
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

      function assertViewport() {
        if (viewportChanged()) {
          state.stopRequested = true;
          state.stopMessage = '浏览器窗口、屏幕分辨率或缩放比例改变，已停止后续操作';
        }
      }

      window.addEventListener('resize', function () {
        if (state.busy && viewportChanged() && !state.stopRequested) {
          state.stopRequested = true;
          state.stopMessage = '浏览器窗口、屏幕分辨率或缩放比例改变，已停止后续操作';
          addLog(state.stopMessage);
        }
      });

      function textMatch(root, selector, text, label) {
        return unique(Array.from(root.querySelectorAll(selector)).filter(function (el) {
          return exactText(el) === text;
        }), label);
      }

      function checkPlatformBlock() {
        var toolsModals = Array.from(document.querySelectorAll('.tools-vmok-plugin-modal__wrap')).filter(visible);
        if (toolsModals.some(function (el) {
          return !exactText(el).includes('开启联盟合作达人自动投') ||
            !exactText(el).includes('新建自动投放计划');
        })) throw new Error('出现了未知推广弹窗，已停止');
        var siteModals = Array.from(document.querySelectorAll('.main-vmok-plugin-modal__wrap')).filter(visible);
        if (siteModals.some(function (el) { return !el.classList.contains('assist-task-modal'); })) {
          throw new Error('出现了非追投弹窗，已停止');
        }
        var dialogs = Array.from(document.querySelectorAll('[role="dialog"], .main-vmok-plugin-modal__wrap'))
          .filter(visible).map(exactText).join(' ');
        if (/请输入验证码|滑块验证|登录已失效|登录失效|权限不足|访问受限|平台风控/.test(dialogs)) {
          throw new Error('检测到登录、验证、权限或平台风控提示');
        }
      }

      function context(requiredTab, ignoreLock) {
        checkPlatformBlock();
        var url = new URL(location.href);
        var livePlan = url.pathname === '/overall-prom/detail' && url.hash.includes('marGoal=2');
        var productPlan = url.pathname === '/overall-prom' && url.hash.includes('marGoal=1');
        if (url.origin !== 'https://qianchuan.jinritemai.com' || (!livePlan && !productPlan)) {
          throw new Error('不是千川乘方商品或直播计划素材页');
        }
        if (url.searchParams.get('campaignType') !== '1' || url.searchParams.get('uniTab') !== 'ad') {
          throw new Error('当前不是乘方在投计划路径');
        }
        var account = readAndroidAccount(url);
        var accountId = account.accountId;
        var accountName = account.accountName || (state.config.accountId === accountId && state.config.accountName) || '';
        var drawer = unique(document.querySelectorAll('.ad-detail-wrapper'), '计划详情抽屉');
        var topLines = (drawer.innerText || '').split('\n').map(function (s) { return s.trim(); }).filter(Boolean).slice(0, 12);
        var planName = livePlan ? topLines[2] : topLines[0] || '';
        var planIdMatch = topLines.join('\n').match(livePlan ? /计划ID[：:]\s*(\d+)/ : /ID[：:]\s*(\d+)/);
        if (!planIdMatch) throw new Error('无法读取当前计划 ID');
        var planId = planIdMatch[1];
        if (url.searchParams.get('aavid') !== accountId || url.searchParams.get('adId') !== planId) {
          throw new Error('网址与页面展示的账户或计划 ID 不一致');
        }
        if (!topLines.includes('投放中')) throw new Error('当前计划不是“投放中”');
        if (livePlan) {
          if (topLines[0] !== '推直播间' || !planName || !topLines.includes('直播大屏')) {
            throw new Error('当前计划不是推直播间计划');
          }
          if (requiredTab === 'creative' && !Array.from(drawer.querySelectorAll('.main-vmok-plugin-oc-radio-group-item'))
            .some(function (el) { return exactText(el) === '视频' && el.className.includes('--checked'); })) {
            throw new Error('直播计划必须在“素材→视频”页');
          }
        } else {
          var goods = document.querySelector('[id$="-tab-1"][aria-selected="true"]');
          var activeTabs = Array.from(document.querySelectorAll('[role="tab"][aria-selected="true"]')).map(exactText);
          var oldSelfSelect = activeTabs.includes('商品自选');
          var newSelfSelect = activeTabs.includes('计划视图') &&
            Array.from(document.querySelectorAll('label')).some(function (label) {
              var radio = label.querySelector('input[type="radio"]');
              return visible(label) && exactText(label) === '商品自选' && radio && radio.checked;
            });
          if (!goods || !activeTabs.includes('商品') || !(oldSelfSelect || newSelfSelect)) {
            throw new Error('必须在“商品→商品自选”或“商品→计划视图→商品自选”的在投计划中');
          }
        }
        if (requiredTab) {
          var tab = drawer.querySelector('[id$="-tab-' + requiredTab + '"][aria-selected="true"]');
          if (!tab) throw new Error('当前计划抽屉未处于指定标签：' + requiredTab);
        }
        if (!ignoreLock && state.config.accountId && (
          accountId !== state.config.accountId ||
          accountName !== state.config.accountName ||
          planId !== state.config.planId ||
          planName !== state.config.planName ||
          (livePlan ? 'live' : 'product') !== state.config.planKind
        )) throw new Error('账户或计划已改变，已停止');
        return { drawer: drawer, accountId: accountId, accountName: accountName, planId: planId,
          planName: planName, planKind: livePlan ? 'live' : 'product' };
      }

      function chasePlanDefaults(planId, accountId, planKind = 'product') {
        let size = planId === '1832800495529143' ? 1 : planId === '1840851764337800' ? 2 : 0;
        if (planKind === 'product') {
          if (accountId === '1839689997046217' && planId === '1884536995811337') size = 2;
          if (accountId === '1883609797284937' && planId === '1883713826827459') size = 5;
        }
        const groupSize = accountId === '1802095151281444' ? 3 : size;
        return { maxGroups: 20, roiGroupSize: groupSize || 10, dateGroupSize: groupSize || 20,
          tailMin: Math.min(size || 5, groupSize || 5) };
      }

      async function captureCurrent() {
        try {
          if (state.busy) throw new Error('执行过程中不能切换计划');
          await dismissKnownPromo();
          var current = context('creative', true);
          var changed = state.config.accountId !== current.accountId || state.config.planId !== current.planId ||
            state.config.planKind !== current.planKind;
          state.config.planKind = current.planKind;
          state.config.accountId = current.accountId;
          state.config.accountName = current.accountName;
          state.config.planId = current.planId;
          state.config.planName = current.planName;
          if (changed) {
            state.config.mode = 'roi';
            state.config.budget = 100;
            state.config.hours = 24;
            Object.assign(state.config, chasePlanDefaults(current.planId, current.accountId, current.planKind));
            state.config.roiThreshold = current.planKind === 'live'
              ? (LIVE_PLAN_ROI_DEFAULTS[current.planId] ?? 2)
              : 1;
            state.config.roiStrategy = 'strict';
            state.config.startDate = '';
            state.config.endDate = '';
            state.config.dashPolicy = 'pause';
            state.config.skipControlling = true;
            state.config.bid = 10.5;
            state.config.liveGoal = '直播间成交';
            state.config.liveRoiTarget = '';
            state.config.liveGender = '女';
          }
          state.currentRun = null;
          state.report = '';
          state.phase = '已锁定当前' + (current.planKind === 'live' ? '直播' : '商品自选') + '计划；可主动再次创建追投任务';
          addLog('锁定 ' + current.accountName + ' → ' + current.planName + '（' + current.planId + '）');
        } catch (error) { setPhase('锁定失败：' + error.message); }
        render();
      }

      function filterChip(drawer, text) {
        return Array.from(drawer.querySelectorAll('.main-vmok-plugin-oc-filter-echo-item'))
          .some(function (el) { return exactText(el).replace(/\s+/g, '').includes(text.replace(/\s+/g, '')); });
      }

      async function ensureSourceFilter() {
        if (state.config.planKind === 'live') {
          context('creative');
          addLog('已确认直播素材→视频页');
          return;
        }
        var drawer = context('creative').drawer;
        if (filterChip(drawer, '素材类型：' + FILTER_LABEL)) return;
        var button = unique(drawer.querySelectorAll('.main-vmok-plugin-more-filter-btn button'), '素材页“更多筛选”按钮');
        if (!/^更多筛选(?:\s*\d+)?$/.test(exactText(button))) {
          throw new Error('“更多筛选”按钮文字无法识别：' + exactText(button));
        }
        await safeClick(button, '更多筛选');
        var item = await waitFor(function () {
          return Array.from(document.querySelectorAll('.main-vmok-plugin-body-title-item'))
            .filter(visible).find(function (el) { return exactText(el).includes('素材类型'); });
        }, '素材类型筛选');
        var popup = item.closest('.main-vmok-plugin-oc-popover-text__content');
        if (!popup || !visible(popup)) throw new Error('无法确认素材筛选面板');
        var selectInput = unique(
          item.querySelectorAll('.main-vmok-plugin-oc-filter-select-filter input.main-vmok-plugin-input[readonly][placeholder="请选择"]'),
          '素材类型“请选择”输入框'
        );
        await safeClick(selectInput, '素材类型“请选择”输入框');
        var option = await waitFor(function () {
          return Array.from(document.querySelectorAll('li.main-vmok-plugin-cascader-panel__selection-item'))
            .filter(visible).find(function (el) { return exactText(el) === FILTER_LABEL; });
        }, FILTER_LABEL + '选项');
        await safeClick(option, FILTER_LABEL + '选项');
        var confirm = textMatch(popup, 'button', '确定', '筛选“确定”按钮');
        await safeClick(confirm, '筛选确定');
        await waitFor(function () {
          return filterChip(context('creative').drawer, '素材类型：' + FILTER_LABEL);
        }, '自选素材筛选生效', 8000);
        addLog('素材类型已筛选为“' + FILTER_LABEL + '”');
      }

      // Match whole column names: the 24-hour metric is a different measure.
      var MATERIAL_ROI_LABELS = ['1小时净成交综合营销ROI', '综合营销ROI'];
      function materialRoiLabel(headers) {
        for (var label of MATERIAL_ROI_LABELS) {
          var count = headers.filter(function (value) { return value === label; }).length;
          if (count > 1) throw new Error('素材 ROI 列重复：' + label);
          if (count === 1) return label;
        }
        return '';
      }
      function materialSortLabel(table, label) {
        if (!MATERIAL_ROI_LABELS.includes(label)) return label;
        var actual = materialRoiLabel(table.headers);
        if (!actual) throw new Error('素材表缺少综合营销 ROI 或 1小时净成交综合营销 ROI');
        var run = state.busy && state.currentRun;
        // Runs created before this compatibility update used the legacy column.
        if (run && !run.roiLabel && run.groups.some(function (group) { return group.uiSuccess; })) {
          run.roiLabel = '综合营销ROI';
        }
        if (run && run.roiLabel && run.roiLabel !== actual) {
          throw new Error('本轮 ROI 列已改变，请恢复原列或结束本轮后重新开始');
        }
        return actual;
      }

      function tableLayoutVisible(el) {
        if (!el || !el.isConnected) return false;
        for (var node = el; node && node.nodeType === 1; node = node.parentElement) {
          var style = getComputedStyle(node);
          if (style.display === 'none' || style.visibility === 'hidden' || node.hidden ||
              node.getAttribute('aria-hidden') === 'true') return false;
        }
        // Some Android table wrappers have a zero-sized box although their cells are laid out.
        return visible(el) || Array.from(el.querySelectorAll('th, td, input, button')).some(visible);
      }

      function materialHeaderCells(head) {
        return Array.from(head.querySelectorAll('thead tr')).map(function (tr) {
          return Array.from(tr.querySelectorAll(':scope > th'));
        }).sort(function (a, b) { return b.length - a.length; })[0] || [];
      }

      function materialHeaderCheckbox(table) {
        // Android may render the header and all material rows inside the same table.
        // Scope to the actual first header cell; never include tbody checkboxes.
        var cells = materialHeaderCells(table.head);
        if (!cells.length) throw new Error('\u7D20\u6750\u8868\u5934\u7B2C\u4E00\u5217\u5C1A\u672A\u52A0\u8F7D');
        return unique(cells[0].querySelectorAll('input[type="checkbox"]'), '\u7D20\u6750\u8868\u5934\u5168\u9009');
      }

      function materialHeaderText(th) {
        var label = exactText(th).replace(/\s+/g, '');
        // New live UI renamed the audit column. Keep the cell index and all status checks.
        return label === '\u7D20\u6750\u72B6\u6001' ? '\u5BA1\u6838\u72B6\u6001' : label;
      }

      function materialTable(drawer) {
        var required = state.config.planKind === 'live' ? ['\u89C6\u9891\u7C7B\u578B', '\u7D20\u6750\u8FFD\u6295', '\u89C6\u9891'] : [];
        required.push('\u521B\u5EFA\u65F6\u95F4');
        required.push('\u64CD\u4F5C', '\u5BA1\u6838\u72B6\u6001');
        var tables = Array.from(drawer.querySelectorAll('table')).filter(tableLayoutVisible);
        var candidates = tables.map(function (head) {
          return { head: head, headers: materialHeaderCells(head).map(materialHeaderText) };
        }).filter(function (table) {
          return (state.config.mode !== 'roi' || !!materialRoiLabel(table.headers)) &&
            required.every(function (label) { return table.headers.includes(label); }) &&
            (table.headers.includes('\u89C6\u9891') || table.headers.includes('\u7D20\u6750\u7C7B\u578B'));
        });
        if (!candidates.length) {
          var observed = tables.map(function (table) {
            return materialHeaderCells(table).map(materialHeaderText).join('|');
          }).filter(Boolean).join(' / ');
          throw new Error('\u672A\u8BC6\u522B\u5B8C\u6574\u7D20\u6750\u8868\u5934\uFF1Btable=' + tables.length +
            '\uFF1B\u5217=' + (observed.slice(0, 700) || '\u65E0') +
            '\uFF1B\u9700\u8981=' + required.join('|'));
        }
        var pairs = [];
        candidates.forEach(function (candidate) {
          // Prefer the nearest table container, so the background plan list or a fixed-column
          // clone can never be paired with an unrelated material header.
          for (var root = candidate.head; root && drawer.contains(root); root = root.parentElement) {
            var nearby = root === candidate.head ? [root] : Array.from(root.querySelectorAll('table'));
            var bodies = nearby.filter(function (body) {
              if (!tableLayoutVisible(body)) return false;
              var rows = Array.from(body.querySelectorAll('tbody tr')).filter(visible);
              return rows.length && rows.every(function (row) {
                var cells = Array.from(row.querySelectorAll(':scope > td'));
                return cells.length === candidate.headers.length &&
                  /\u7D20\u6750\s*ID[\uFF1A:]\s*\d+/.test(exactText(row));
              });
            });
            if (bodies.length) {
              bodies.forEach(function (body) {
                pairs.push({ head: candidate.head, body: body, headers: candidate.headers });
              });
              break;
            }
            if (root === drawer) break;
          }
        });
        if (!pairs.length) throw new Error('\u7D20\u6750\u8868\u5934\u5DF2\u8BC6\u522B\uFF0C\u7B49\u5F85\u5217\u6570\u5339\u914D\u7684\u7D20\u6750\u884C');
        var signatures = new Set(pairs.map(function (pair) {
          return pair.headers.join('|') + ':' + Array.from(pair.body.querySelectorAll('tbody tr')).filter(visible)
            .map(function (row) { return (exactText(row).match(/\u7D20\u6750\s*ID[\uFF1A:]\s*(\d+)/) || [])[1]; }).join('|');
        }));
        if (signatures.size !== 1) throw new Error('\u627E\u5230\u591A\u4E2A\u4E0D\u4E00\u81F4\u7684\u7D20\u6750\u8868\uFF0C\u7B49\u5F85\u9875\u9762\u5237\u65B0');
        var head = pairs[0].head;
        var body = pairs[0].body;
        var headers = pairs[0].headers;
        var missing = required.filter(function (label) { return !headers.includes(label); });
        if (state.config.planKind !== 'live' && !headers.includes('\u89C6\u9891') && !headers.includes('\u7D20\u6750\u7C7B\u578B')) {
          missing.push('\u89C6\u9891\u6216\u7D20\u6750\u7C7B\u578B');
        }
        if (missing.length) throw new Error('\u7D20\u6750\u8868\u7F3A\u5C11\u5217\u201C' + missing.join('\u3001') + '\u201D\uFF1B\u5F53\u524D\u8868\u5934\uFF1A' + headers.join('\u3001'));
        return { head: head, body: body, headers: headers };
      }

      function materialPageSizeInput(footer) {
        var inputs = Array.from(footer.querySelectorAll('input[readonly]')).filter(function (input) {
          return tableLayoutVisible(input) && /^\d+\s*\u6761\s*\/\s*\u9875$/.test((input.value || '').trim());
        });
        return unique(inputs, '\u6BCF\u9875\u6761\u6570');
      }

      function materialPagination(drawer) {
        var legacy = Array.from(drawer.querySelectorAll('.main-vmok-plugin-oc-pagination-wrapper'))
          .filter(tableLayoutVisible);
        if (legacy.length === 1) return legacy[0];
        if (legacy.length > 1) throw new Error('\u5F53\u524D\u62BD\u5C49\u5185\u6709\u591A\u4E2A\u7D20\u6750\u5206\u9875\u680F');
        var candidates = Array.from(drawer.querySelectorAll('[class*="pagination"], [class*="Pagination"]'))
          .filter(function (el) {
            if (!tableLayoutVisible(el) || !/\u5171\s*\d+\s*\u6761\u8BB0\u5F55/.test(exactText(el))) return false;
            try { return !!materialPageSizeInput(el); } catch (_) { return false; }
          });
        var innermost = candidates.filter(function (el) {
          return !candidates.some(function (other) { return other !== el && el.contains(other); });
        });
        return unique(innermost, '\u7D20\u6750\u5206\u9875\u680F');
      }

      function activeSort(table, label) {
        label = materialSortLabel(table, label);
        var candidates = materialHeaderCells(table.head).filter(function (th) {
          return materialHeaderText(th) === label;
        });
        var th = unique(candidates, label + '\u5217');
        return th.getAttribute('aria-sort') === 'descending' ||
          !!th.querySelector('[class*="sorter-down--active"]');
      }

      function sortedPageSignature(label) {
        var drawer = context('creative').drawer;
        var table = materialTable(drawer);
        label = materialSortLabel(table, label);
        if (!activeSort(table, label)) return '';
        var column = table.headers.indexOf(label);
        if (column < 0) return '';
        var footer = materialPagination(drawer);
        var countMatch = exactText(footer).match(/\u5171\s*(\d+)\s*\u6761\u8BB0\u5F55/);
        var sizeInput = materialPageSizeInput(footer);
        var size = Number((sizeInput.value || '').match(/^\d+/)?.[0]);
        if (!countMatch || !Number.isInteger(size) || size < 1) return '';
        var expected = Math.min(size, Number(countMatch[1]) - (pageNumber(drawer) - 1) * size);
        var rows = Array.from(table.body.querySelectorAll('tbody tr')).filter(visible);
        if (expected < 1 || rows.length !== expected) return '';
        var previous = null;
        var signature = [];
        for (var i = 0; i < rows.length; i++) {
          var cells = Array.from(rows[i].querySelectorAll(':scope > td'));
          if (cells.length !== table.headers.length) return '';
          var raw = exactText(cells[column]);
          var id = (exactText(cells[1]).match(/\u7D20\u6750ID[\uFF1A:]\s*(\d+)/) || [])[1];
          if (!id) return '';
          signature.push(id + ':' + raw);
          var value;
          if (MATERIAL_ROI_LABELS.includes(label)) {
            if (/^[-\u2014\u2013\/]*$/.test(raw) || raw === '\u6682\u65E0\u6570\u636E') continue;
            value = Number(raw.replace(/,/g, ''));
            if (!Number.isFinite(value)) continue;
          } else {
            var date = raw.match(/\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}/);
            if (!date) return '';
            value = date[0];
          }
          if (previous !== null && value > previous) return '';
          previous = value;
        }
        return label + ':' + signature.join('|');
      }

      async function waitForStableSort(label) {
        var lastSignature = '';
        var stableSince = 0;
        await waitFor(function () {
          var signature = '';
          try { signature = sortedPageSignature(label); } catch (_) { /* \u9875\u9762\u5207\u6362\u4E2D\u7684\u77ED\u6682\u7A7A\u8868 */ }
          if (!signature) { lastSignature = ''; return false; }
          if (signature !== lastSignature) {
            lastSignature = signature;
            stableSince = Date.now();
            return false;
          }
           return Date.now() - stableSince >= 1500;
        }, label + '\u964D\u5E8F\u53CA\u6574\u9875\u6570\u636E\u7A33\u5B9A', 12000);
      }

      async function ensureSort(label) {
        var drawer = context('creative').drawer;
        var table = materialTable(drawer);
        label = materialSortLabel(table, label);
        if (MATERIAL_ROI_LABELS.includes(label) && state.currentRun) {
          state.currentRun.roiLabel = label;
          saveJournal();
        }
        if (!activeSort(table, label)) {
          var th = unique(materialHeaderCells(table.head).filter(function (el) {
            return materialHeaderText(el) === label;
          }), label + '\u6392\u5E8F\u5217');
          var down = unique(th.querySelectorAll('[class*="sorter-down"]'), label + '\u964D\u5E8F\u7BAD\u5934');
          await safeClick(down, label + '\u964D\u5E8F\u7BAD\u5934');
        }
        await waitForStableSort(label);
        addLog('\u5DF2\u786E\u8BA4\u201C' + label + '\u964D\u5E8F\u201D\u53CA\u6574\u9875\u6570\u636E\u7A33\u5B9A');
      }

      async function ensurePageSize(size) {
        var lastIssue = '\u7D20\u6750\u8868\u683C\u4ECD\u5728\u52A0\u8F7D';
        var ready = await waitFor(function () {
          try {
            var drawer = context('creative').drawer;
            materialTable(drawer);
            var footer = materialPagination(drawer);
            var input = materialPageSizeInput(footer);
            return { footer: footer, input: input };
          } catch (error) { lastIssue = error.message; return false; }
        }, '\u7D20\u6750\u8868\u683C\u548C\u5206\u9875\u680F\u52A0\u8F7D', 30000).catch(function (error) {
          if (error.message.startsWith('\u7B49\u5F85\u8D85\u65F6\uFF1A')) {
            throw new Error('\u7D20\u6750\u8868\u683C\u548C\u5206\u9875\u680F30\u79D2\u540E\u4ECD\u672A\u5C31\u7EEA\uFF1A' + lastIssue + '\uFF1B\u672A\u52FE\u9009\u6216\u63D0\u4EA4\u7D20\u6750');
          }
          throw error;
        });
        var footer = ready.footer;
        var input = ready.input;
        if (Number(input.value.match(/^\d+/)?.[0]) !== size) {
          await safeClick(input, '\u6BCF\u9875\u6761\u6570');
          var option = await waitFor(function () {
            return Array.from(document.querySelectorAll('.main-vmok-plugin-select__options .main-vmok-plugin-option__content'))
              .filter(visible).find(function (el) { return exactText(el) === size + '\u6761/\u9875'; });
          }, size + '\u6761/\u9875\u9009\u9879');
          await safeClick(option, size + '\u6761/\u9875\u9009\u9879');
        }
        await waitFor(function () {
          try {
            var drawer = context('creative').drawer;
            var f = materialPagination(drawer);
            var i = materialPageSizeInput(f);
            if (Number(i.value.match(/^\d+/)?.[0]) !== size) return false;
            var countMatch = exactText(f).match(/\u5171\s*(\d+)\s*\u6761\u8BB0\u5F55/);
            if (!countMatch) return false;
            var currentPage = pageNumber(drawer);
            var expected = Math.min(size, Number(countMatch[1]) - (currentPage - 1) * size);
            var count = Array.from(materialTable(drawer).body.querySelectorAll('tbody tr')).filter(visible).length;
            return expected > 0 && count === expected;
          } catch (_) { return false; }
        }, '\u6BCF\u9875' + size + '\u6761\u53CA\u5BF9\u5E94\u7D20\u6750\u884C\u751F\u6548', 30000);
        addLog('\u6BCF\u9875\u6761\u6570\u5DF2\u8BBE\u7F6E\u4E3A' + size);
      }

      function materialRowId(cell) {
        var idMatches = Array.from(exactText(cell).matchAll(/素材ID[：:]\s*(\d+)/g));
        if (!idMatches.length) throw new Error('无法读取素材 ID');
        return idMatches[idMatches.length - 1][1];
      }

      function rowsNow() {
        var drawer = context('creative').drawer;
        if (state.config.planKind !== 'live' && !filterChip(drawer, '素材类型：' + FILTER_LABEL)) {
          throw new Error('自选素材筛选已失效');
        }
        var table = materialTable(drawer);
        var sortLabel = state.config.mode === 'roi' ? '综合营销ROI' : '创建时间';
        if (!activeSort(table, sortLabel)) throw new Error('翻页后无法确认' + sortLabel + '降序');
        var hi = {
          op: table.headers.indexOf('操作'),
          audit: table.headers.includes('审核状态') ? table.headers.indexOf('审核状态') :
            table.headers.indexOf('素材状态'),
          source: table.headers.indexOf(state.config.planKind === 'live' ? '视频类型' : '素材类型'),
          chasing: table.headers.indexOf('素材追投'),
          date: table.headers.indexOf('创建时间'),
          roi: table.headers.indexOf(materialRoiLabel(table.headers))
        };
        if ([hi.op, hi.audit, hi.source, hi.date].some(function (v) { return v < 0; }) ||
            (state.config.mode === 'roi' && hi.roi < 0)) throw new Error('素材表缺少必需列');
        var seen = new Set();
        var rows = Array.from(table.body.querySelectorAll('tbody tr')).filter(visible).map(function (tr) {
          var cells = Array.from(tr.querySelectorAll(':scope > td'));
          if (cells.length !== table.headers.length) throw new Error('素材行列数与表头不一致');
          var id = materialRowId(cells[1]);
          if (seen.has(id)) throw new Error('同页出现重复素材 ID：' + id);
          seen.add(id);
          var roiRaw = hi.roi >= 0 ? exactText(cells[hi.roi]) : '';
          var roi = null;
          if (state.config.mode === 'roi') {
            roi = /^[-—–\/]*$/.test(roiRaw) || roiRaw === '暂无数据' ? null : Number(roiRaw.replace(/,/g, ''));
            if (roi !== null && !Number.isFinite(roi)) roi = null;
          }
          var dateRaw = exactText(cells[hi.date]);
          var dateMatch = dateRaw.match(/\d{4}-\d{2}-\d{2}/);
          if (!dateMatch) throw new Error('无法解析素材创建日期：' + id);
          var check = cells[0].querySelector('input[type="checkbox"]');
          if (!check) throw new Error('找不到素材勾选框：' + id);
          return {
            id: id,
            name: exactText(cells[1]).replace(/\s*素材ID[：:]\s*\d+[\s\S]*$/, '').trim(),
            row: tr,
            check: check,
            source: exactText(cells[hi.source]),
            audit: exactText(cells[hi.audit]),
            chasing: hi.chasing < 0 ? '' : exactText(cells[hi.chasing]),
            operation: exactText(cells[hi.op]),
            date: dateMatch[0],
            roi: roi,
            roiRaw: roiRaw
          };
        });
        if (!rows.length) throw new Error('当前素材页没有可读取的行');
        for (var i = 1; i < rows.length; i++) {
          if (state.config.mode === 'date' && rows[i].date > rows[i - 1].date) {
            throw new Error('当前页创建日期不是降序');
          }
          if (state.config.mode === 'roi' && rows[i].roi !== null && rows[i - 1].roi !== null &&
              rows[i].roi > rows[i - 1].roi) {
            throw new Error('当前页综合营销 ROI 不是降序');
          }
        }
        return { drawer: drawer, table: table, rows: rows };
      }

      function validateRows(rows) {
        rows.forEach(function (item) {
          if (!eligibleForChase(item)) throw new Error('素材 ' + item.id + ' 当前状态不可追投：审核“' +
            item.audit + '”、素材追投“' + item.chasing + '”');
          if (state.config.planKind === 'live') {
            if (!item.source) throw new Error('素材 ' + item.id + ' 的视频类型为空');
            if (!item.operation.includes('追投')) throw new Error('素材 ' + item.id + ' 没有追投入口');
          } else if (item.source !== SOURCE_LABEL) throw new Error('素材 ' + item.id + ' 不是自选投放素材');
        });
      }

      async function waitForProductRowsReady() {
        var lastIssue = '素材行或追投入口仍在加载';
        var waitingShown = false;
        function waiting() {
          if (!waitingShown) {
            setPhase('等待商品素材行和追投入口加载（最多25秒）');
            waitingShown = true;
          }
        }
        try {
          return await waitFor(function () {
            assertViewport();
            if (state.stopRequested) throw new Error(state.stopMessage);
            try {
              var bundle = rowsNow();
              var label = state.config.mode === 'roi' ? '综合营销ROI' : '创建时间';
              if (!sortedPageSignature(label)) {
                lastIssue = label + '排序或整页素材尚未加载完成';
                waiting();
                return false;
              }
              validateRows(bundle.rows.filter(eligibleForChase));
              return bundle;
            } catch (error) {
              lastIssue = error.message;
              waiting();
              return false;
            }
          }, '商品素材行及追投入口加载', 25000);
        } catch (error) {
          if (error.message.startsWith('等待超时：')) {
            throw new Error('商品素材列表25秒后仍未就绪：' + lastIssue + '；未勾选下一组');
          }
          throw error;
        }
      }

      function chaseStatusKnown(item) {
        return /未追投|调控中|调控结束|追投结束|已结束|已完成|已追投|已暂停/.test(item.chasing.replace(/\s+/g, ''));
      }

      async function waitForLiveStatusPage(minStableMs) {
        var stableSignature = '';
        var stableSince = 0;
        var dataLabel = state.config.mode === 'roi' ? '综合营销ROI' : '创建时间';
        var lastIssue = dataLabel + '或素材追投状态仍在刷新';
        setPhase('等待直播素材' + dataLabel + '与“素材追投”状态刷新（最多30秒）');
        try {
          return await waitFor(function () {
            assertViewport();
            if (state.stopRequested) throw new Error(state.stopMessage);
            var bundle;
            try { bundle = rowsNow(); } catch (error) {
              stableSignature = '';
              lastIssue = error.message;
              return false;
            }
            var firstSelectable = bundle.rows.find(function (item) { return !materialBlocked(item); });
            if (state.config.mode === 'roi' && firstSelectable && firstSelectable.roi === null) {
              stableSignature = '';
              lastIssue = '当前页首条可选素材的综合营销ROI尚未显示有效数字';
              return false;
            }
            var invalidRoiSeen = false;
            for (var i = 0; i < bundle.rows.length; i++) {
              var item = bundle.rows[i];
              if (materialBlocked(item)) continue;
              if (!item.audit || item.audit === '-') {
                stableSignature = '';
                lastIssue = '素材 ' + item.id + ' 的审核状态尚未显示';
                return false;
              }
              if (state.config.mode === 'roi') {
                if (item.roi === null) invalidRoiSeen = true;
                else if (invalidRoiSeen) {
                  stableSignature = '';
                  lastIssue = '当前页 ROI 数值与无效值仍在重新排序';
                  return false;
                }
              }
              if (!chaseStatusKnown(item)) {
                stableSignature = '';
                lastIssue = '素材 ' + item.id + ' 的“素材追投”状态' +
                  (item.chasing ? '未识别：' + item.chasing : '尚未显示');
                return false;
              }
            }
            var signature = bundle.rows.map(function (item) {
              return [item.id, item.roiRaw, item.date, item.audit, item.chasing].join(':');
            }).join('|');
            if (signature !== stableSignature) {
              stableSignature = signature;
              stableSince = Date.now();
              return false;
            }
            var stableMs = minStableMs || (Date.now() - state.lastConfirmedRefreshAt < 15000 ? 250 : 1800);
            return Date.now() - stableSince >= stableMs ? bundle : false;
          }, '直播素材' + dataLabel + '与追投状态刷新完成', 30000);
        } catch (error) {
          if (error.message.startsWith('等待超时：')) {
            var notReady = new Error('等待直播素材' + dataLabel + '与追投状态30秒后仍未就绪：' + lastIssue + '；未勾选或提交当前组');
            notReady.code = 'LIVE_DATA_NOT_READY';
            throw notReady;
          }
          throw error;
        }
      }

      async function waitForLiveReadyGroup(ids, expectedPage, expectedPageIds) {
        var stableSignature = '';
        var stableSince = 0;
        var changedPageSignature = '';
        var changedPageSince = 0;
        var lastIssue = '素材行仍在刷新';
        setPhase('等待第' + expectedPage + '页素材追投入口刷新（最多15秒）');
        try {
          return await waitFor(function () {
            assertViewport();
            if (state.stopRequested) throw new Error(state.stopMessage);
            var bundle, currentPage;
            try {
              bundle = rowsNow();
              currentPage = pageNumber(bundle.drawer);
            } catch (error) {
              stableSignature = '';
              lastIssue = error.message;
              return false;
            }
            if (currentPage !== expectedPage) {
              stableSignature = '';
              lastIssue = '当前页码已变化';
              return false;
            }
            var currentPageSignature = bundle.rows.map(function (row) { return row.id; }).join('|');
            if (currentPageSignature !== expectedPageIds.join('|')) {
              stableSignature = '';
              lastIssue = '当前页素材或顺序仍在变化';
              if (currentPageSignature !== changedPageSignature) {
                changedPageSignature = currentPageSignature;
                changedPageSince = Date.now();
                return false;
              }
              if (Date.now() - changedPageSince >= 1200) {
                var changed = new Error('第' + expectedPage + '页素材顺序已更新，须重新选材');
                changed.code = 'LIVE_PAGE_REORDERED';
                throw changed;
              }
              return false;
            }
            changedPageSignature = '';
            var chosen = [];
            for (var i = 0; i < ids.length; i++) {
              var row = bundle.rows.find(function (item) { return item.id === ids[i]; });
              if (!row || (!materialBlocked(row) &&
                  (!row.audit || row.audit === '-' || !row.source ||
                    !row.operation.includes('追投') || !chaseStatusKnown(row)))) {
                stableSignature = '';
                lastIssue = '素材 ' + ids[i] + ' 的视频类型、追投状态或追投入口尚未显示';
                return false;
              }
              chosen.push(row);
            }
            var signature = chosen.map(function (row) {
              return [row.id, row.source, row.operation, row.audit, row.chasing, row.roiRaw, row.date].join(':');
            }).join('|');
            if (signature !== stableSignature) {
              stableSignature = signature;
              stableSince = Date.now();
              return false;
            }
            return Date.now() - stableSince >=
              (Date.now() - state.lastConfirmedRefreshAt < 15000 ? 250 : 1000) ?
              { bundle: bundle, chosen: chosen } : false;
          }, '直播素材追投入口刷新完成', 15000);
        } catch (error) {
          if (error.message.startsWith('等待超时：')) {
            throw new Error('第' + expectedPage + '页等待追投入口15秒后仍未就绪：' + lastIssue + '；未勾选或提交当前组');
          }
          throw error;
        }
      }

      function materialBlocked(item) {
        return /审核(?:不|未)通过/.test(item.audit || '') ||
          /已暂停/.test((item.audit || '') + ' ' + (item.chasing || ''));
      }

      function eligibleForChase(item) {
        // 商品的审核状态和单行操作入口不作为选材门槛；平台弹窗会再次核对实际接收的素材 ID。
        if (state.config.planKind !== 'live') return true;
        if (materialBlocked(item)) return false;
        if (!item.audit || item.audit === '-') throw new Error('素材 ' + item.id + ' 的审核状态无法确认');
        // 新增素材可能明确显示“未审核”；只在日期模式且日期落入所选范围时放行。
        // 初选、勾选前校验和提交前复核共用此判断，避免复核时又被取消勾选。
        var dateUnreviewed = state.config.mode === 'date' &&
          (item.audit || '').replace(/\s+/g, '') === '未审核' &&
          !!item.date && item.date >= state.config.startDate && item.date <= state.config.endDate;
        if (!/审核通过/.test(item.audit) && !dateUnreviewed) return false;
        if (!chaseStatusKnown(item)) throw new Error('素材 ' + item.id + ' 的追投状态无法确认');
        // 总控先运行调控，再运行直播追投；该轮应允许刚调控过的素材进入追投筛选。
        var skipControlling = state.config.skipControlling && !state.currentRun?.orchestrationId;
        return !skipControlling || !/调控中|正在调控/.test(item.chasing.replace(/\s+/g, ''));
      }

      function selectedCount(drawer) {
        var match = (drawer.innerText || '').match(/已选\s*(\d+)\s*个/);
        return match ? Number(match[1]) : 0;
      }

      function assertRowsStillEligible(ids) {
        var latest = rowsNow().rows;
        ids.forEach(function (id) {
          var item = latest.find(function (row) { return row.id === id; });
          var eligible = false;
          try { eligible = !!item && eligibleForChase(item); } catch (_) { /* 列刷新中，按状态变化重读 */ }
          if (!item || (state.config.planKind === 'live' && !item.operation.includes('追投')) ||
              (state.config.planKind === 'live' ? !item.source : item.source !== SOURCE_LABEL) ||
              !eligible) {
            var error = new Error('素材 ' + id + ' 的来源或可选状态在勾选前变化');
            error.code = 'LIVE_SELECTION_CHANGED';
            throw error;
          }
        });
      }

      async function clearAttemptSelection(ids, expectedPage) {
        var bundle = await waitFor(function () {
          try {
            var current = rowsNow();
            return pageNumber(current.drawer) === expectedPage ? current : false;
          } catch (_) { return false; }
        }, '返回未提交组的素材页', 10000);
        var checked = bundle.rows.filter(function (item) { return item.check.checked; });
        var allowed = new Set(ids);
        if (checked.some(function (item) { return !allowed.has(item.id); })) {
          throw new Error('选材时出现本组以外的勾选，禁止继续');
        }
        if (!checked.length) {
          if (selectedCount(bundle.drawer) !== 0) throw new Error('选材数量与勾选框不一致，禁止继续');
          return;
        }
        for (var i = 0; i < checked.length; i++) {
          await clickMaterialCheckbox(checked[i].id, false, checked.length - i);
        }
        await waitFor(function () {
          var current = rowsNow();
          return selectedCount(current.drawer) === 0 &&
            current.rows.every(function (item) { return !item.check.checked; });
        }, '未提交组的勾选清零', 10000);
      }

      function materialSelection(drawer, id) {
        var body = materialTable(drawer).body;
        var ids = [], target = null;
        Array.from(body.querySelectorAll('tbody tr')).filter(visible).forEach(function (tr) {
          var cells = tr.querySelectorAll(':scope > td');
          var check = cells[0]?.querySelector('input[type="checkbox"]');
          if (!check) throw new Error('素材复选框尚未就绪');
          var rowId = materialRowId(cells[1]);
          if (rowId === id) {
            if (target) throw new Error('同页出现重复素材 ID：' + id);
            target = check;
          }
          if (check.checked) ids.push(rowId);
        });
        return { ids: ids, target: target, count: selectedCount(drawer) };
      }

      async function clickMaterialCheckbox(id, shouldCheck, expectedBefore) {
        await dismissKnownPromo();
        assertViewport();
        if (state.stopRequested) throw new Error(state.stopMessage);
        var ready = await waitFor(function () {
          assertViewport();
          if (state.stopRequested) throw new Error(state.stopMessage);
          var bundle;
          try { bundle = rowsNow(); } catch (_) { return false; }
          var item = bundle.rows.find(function (row) { return row.id === id; });
          if (!item || !visible(item.check) || !bundle.drawer.contains(item.check) ||
              selectedCount(bundle.drawer) !== expectedBefore || item.check.checked === shouldCheck) return false;
          if (shouldCheck && state.config.planKind === 'live' && (!item.audit || item.audit === '-')) return false;
          if (shouldCheck && state.config.planKind !== 'live' && item.source !== SOURCE_LABEL) return false;
          if (shouldCheck && state.config.planKind === 'live' && !materialBlocked(item) &&
              (!item.source || !item.operation.includes('追投') || !chaseStatusKnown(item))) return false;
          return { bundle: bundle, item: item };
        }, '素材 ' + id + ' 的勾选框、审核状态及追投入口就绪', shouldCheck && state.config.planKind === 'live' ? 30000 : 10000).catch(function (error) {
          if (shouldCheck && state.config.planKind === 'live' && error.message.startsWith('等待超时：')) {
            error.code = 'LIVE_DATA_NOT_READY';
          }
          throw error;
        });
        if (shouldCheck) assertRowsStillEligible([id]);
        assertViewport();
        if (state.stopRequested) throw new Error(state.stopMessage);
        var page = pageNumber(ready.bundle.drawer);
        var expectedIds = ready.bundle.rows.filter(function (row) { return row.check.checked; })
          .map(function (row) { return row.id; });
        var drawer = context('creative').drawer;
        var before = materialSelection(drawer, id);
        if (pageNumber(drawer) !== page || before.count !== expectedBefore || expectedIds.length !== expectedBefore ||
            !sameIds(before.ids, expectedIds) || !visible(before.target) || before.target.checked === shouldCheck) {
          throw new Error('点击前素材页或勾选状态已改变：' + id);
        }
        var wanted = shouldCheck ? expectedIds.concat(id) : expectedIds.filter(function (value) { return value !== id; });
        if (shouldCheck) rememberChasePage(page, wanted);
        before.target.click();
        var observed = '';
        try {
          // Selection can settle before all the ROI and sort cells finish updating.
          await waitFor(function () {
            assertViewport();
            if (state.stopRequested) throw new Error(state.stopMessage);
            var current, currentPage;
            try {
              var currentDrawer = context('creative').drawer;
              currentPage = pageNumber(currentDrawer);
              current = materialSelection(currentDrawer, id);
            } catch (error) {
              observed = error.message;
              return false;
            }
            if (currentPage !== page) throw new Error('等待勾选生效时素材页码发生变化');
            observed = '工具栏已选 ' + current.count + ' 条，表格已选 ID：' + (current.ids.join(', ') || '-') +
              '；预期 ID：' + (wanted.join(', ') || '-');
            return current.target && current.target.checked === shouldCheck &&
              current.count === wanted.length && sameIds(current.ids, wanted);
          }, '素材 ' + id + (shouldCheck ? '勾选' : '取消勾选') + '生效', 10000);
        } catch (error) {
          if (observed && error.message.startsWith('等待超时：')) error.message += '；最后读到：' + observed;
          throw error;
        }
      }

      async function selectRows(bundle, chosen, alreadySelected) {
        var rows = bundle.rows;
        validateRows(chosen);
        if (selectedCount(bundle.drawer) !== alreadySelected) {
          throw new Error('选中素材数量与脚本记录不一致');
        }
        if (chosen.length === rows.length && alreadySelected === 0) {
          var headerCheck = materialHeaderCheckbox(bundle.table);
          if (headerCheck.checked) throw new Error('表头此前已经勾选');
          await safeClick(headerCheck, '素材表头全选', false, function () {
            assertRowsStillEligible(chosen.map(function (item) { return item.id; }));
          });
        } else {
          for (var i = 0; i < chosen.length; i++) {
            if (i === 0 || (i + 1) % 5 === 0) {
              setPhase('正在勾选素材 ' + (i + 1) + '/' + chosen.length);
            }
            await clickMaterialCheckbox(chosen[i].id, true, alreadySelected + i);
          }
        }
        var wanted = alreadySelected + chosen.length;
        await waitFor(function () {
          return selectedCount(context('creative').drawer) === wanted;
        }, '已选' + wanted + '条素材');
        if (chosen.length === rows.length && alreadySelected === 0) {
          if (rows.some(function (item) { return !item.check.checked; })) {
            throw new Error('表头全选后有素材未勾选');
          }
        } else {
          var latest = rowsNow().rows;
          if (chosen.some(function (item) {
            var current = latest.find(function (row) { return row.id === item.id; });
            return !current || !current.check.checked;
          })) throw new Error('整组素材勾选状态与目标 ID 不一致');
        }
      }

      function setInputValue(input, value) {
        var setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(input, String(value));
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
        input.blur();
      }

      function sameIds(a, b) {
        return a.length === b.length && a.slice().sort().join('|') === b.slice().sort().join('|');
      }

      function assertSelectedGroup(ids) {
        var bundle = rowsNow();
        var checked = bundle.rows.filter(function (item) { return item.check.checked; });
        var checkedIds = checked.map(function (item) { return item.id; });
        if (selectedCount(bundle.drawer) !== ids.length || !sameIds(checkedIds, ids)) {
          throw new Error('追投前勾选素材已变化，禁止继续点击');
        }
        validateRows(checked);
      }

      async function openChaseModal(ids) {
        for (var attempt = 1; attempt <= 2; attempt++) {
          var opened = Array.from(document.querySelectorAll('.assist-task-modal')).filter(visible);
          if (opened.length) return unique(opened, '追投素材弹窗');
          assertSelectedGroup(ids);
          var button = await waitFor(function () {
            try { return textMatch(context('creative').drawer, 'button', '追投', '已选素材工具栏追投按钮'); }
            catch (_) { return false; }
          }, '已选素材工具栏追投按钮加载', 10000);
          var clicked = false;
          try {
            await safeClick(button, '素材工具栏追投', false, function () {
              assertSelectedGroup(ids);
              clicked = true;
            });
          } catch (clickError) {
            if (clicked || attempt === 2 || state.stopRequested) throw clickError;
            assertSelectedGroup(ids);
            addLog('追投入口在点击前变化；已复核当前组选材，重试打开一次');
            await sleep(350);
            continue;
          }
          try {
            return await waitFor(function () {
              return Array.from(document.querySelectorAll('.assist-task-modal')).filter(visible)[0];
            }, '追投素材弹窗', 5000);
          } catch (error) {
            if (Array.from(document.querySelectorAll('.assist-task-modal')).some(visible)) throw error;
            if (attempt === 2 || state.stopRequested) throw error;
            assertSelectedGroup(ids);
            addLog('追投弹窗未打开；已复核当前组选材，重试打开一次');
            await sleep(350);
          }
        }
        throw new Error('追投弹窗未打开');
      }

      async function waitForPostSubmitRefresh(before) {
        var started = Date.now();
        var lastSignature = '';
        var stableSince = 0;
        var refreshObserved = false;
        var label = state.config.mode === 'roi' ? '综合营销ROI' : '创建时间';
        var kind = state.config.planKind === 'live' ? '直播' : '商品';
        setPhase('已见操作成功；等待' + kind + '素材列表刷新就绪（最多25秒）');
        while (Date.now() - started < 25000) {
          assertViewport();
          if (state.stopRequested) throw new Error(state.stopMessage);
          var bundle, currentPage, count, signature;
          try {
            bundle = rowsNow();
            currentPage = pageNumber(bundle.drawer);
            count = selectedCount(bundle.drawer);
            signature = sortedPageSignature(label);
            if (state.config.planKind !== 'live') validateRows(bundle.rows.filter(eligibleForChase));
            if (signature) {
              signature += '|' + bundle.rows.map(function (item) {
                return [item.id, item.source, item.operation, item.audit, item.chasing].join(':');
              }).join('|');
            }
          } catch (_) {
            lastSignature = '';
            stableSince = 0;
            await sleep(250);
            continue;
          }
          if (currentPage !== before.page) {
            throw new Error('提交后千川自动刷新改变了素材页码，已停止以防漏选或重复追投');
          }
          var firstRow = bundle.table.body.querySelector('tbody tr');
          if (!before.firstRow.isConnected || !before.body.isConnected ||
              bundle.table.body !== before.body || firstRow !== before.firstRow ||
              (before.selectedCount > 0 && count === 0)) refreshObserved = true;
          var selectionReady = state.config.planKind === 'live' ||
            (count === 0 && bundle.rows.every(function (item) { return !item.check.checked; }));
          var liveDataReady = state.config.planKind !== 'live' ||
            bundle.rows.every(function (item) {
              return materialBlocked(item) || (item.audit && item.audit !== '-' && chaseStatusKnown(item));
            });
          if (!refreshObserved || !signature || !selectionReady || !liveDataReady) {
            lastSignature = '';
            stableSince = 0;
          } else if (signature !== lastSignature) {
            lastSignature = signature;
            stableSince = Date.now();
          } else if (Date.now() - stableSince >= 250) {
            state.lastConfirmedRefreshAt = Date.now();
            addLog(kind + '素材列表已重新加载且数据就绪；继续下一组');
            return;
          }
          await sleep(250);
        }
        throw new Error(kind + '计划提交成功，但25秒内无法确认素材列表已刷新就绪；已停止，禁止直接重提上一组');
      }

      function taskName(groupNo) {
        var d = new Date();
        var day = [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('');
        return (state.config.planKind === 'live' ? 'QCL_' : 'QC_') + day + '_' + state.config.mode.toUpperCase() + '_' + state.config.planId + '_' +
          String(groupNo).padStart(2, '0') + '_' + Date.now().toString(36);
      }

      function selectedRadio(modal, label) {
        return unique(Array.from(modal.querySelectorAll('.main-vmok-plugin-oc-radio-group-item'))
          .filter(function (el) { return exactText(el) === label && visible(el); }), label + '选项');
      }

      async function fillLiveModal(modal, name) {
        var cfg = state.config;
        var cost = selectedRadio(modal, '控成本追投');
        if (!cost.className.includes('--checked')) await safeClick(cost, '控成本追投');
        var goal = selectedRadio(modal, cfg.liveGoal);
        if (!goal.className.includes('--checked')) await safeClick(goal, cfg.liveGoal);
        if (!selectedRadio(modal, '控成本追投').className.includes('--checked') ||
            !selectedRadio(modal, cfg.liveGoal).className.includes('--checked')) {
          throw new Error('直播追投方式或优化目标未选中');
        }
        var budget = unique(Array.from(modal.querySelectorAll('input.main-vmok-plugin-input[placeholder="请输入"]')).filter(visible), '直播调控日预算输入框');
        var bid = cfg.liveGoal === '直播间成交' ?
          unique(Array.from(modal.querySelectorAll('input.main-vmok-plugin-input[placeholder="请输入期望的成交成本"]')).filter(visible), '直播我的出价输入框') :
          unique(Array.from(modal.querySelectorAll('input')).filter(function (el) {
            return visible(el) && /综合营销\s*ROI/.test(el.getAttribute('placeholder') || '');
          }), '直播综合营销ROI目标输入框');
        var nameInput = unique(modal.querySelectorAll('input.main-vmok-plugin-input[placeholder="请输入任务名称，1-50个字符"]'), '直播任务名称输入框');
        var target = cfg.liveGoal === '直播间成交' ? cfg.bid : Number(cfg.liveRoiTarget);
        setInputValue(budget, cfg.budget);
        setInputValue(bid, target);
        setInputValue(nameInput, name);
        if (Number(budget.value) !== cfg.budget || Number(bid.value) !== target || nameInput.value !== name) {
          throw new Error('直播预算、出价或任务名称未写入');
        }
        var audienceButton = textMatch(modal, 'button', '+ 设置定向', '设置定向按钮');
        await safeClick(audienceButton, '设置定向');
        var panel = await waitFor(function () {
          return Array.from(modal.querySelectorAll('.panel.drill-content')).filter(visible)[0];
        }, '设置定向面板');
        var genderRow = unique(Array.from(panel.querySelectorAll('.main-vmok-plugin-oc-row-radio'))
          .filter(function (el) { return exactText(el).startsWith('性别 '); }), '性别定向行');
        var gender = selectedRadio(genderRow, cfg.liveGender);
        if (!gender.className.includes('--checked')) await safeClick(gender, '定向性别' + cfg.liveGender);
        if (!selectedRadio(genderRow, cfg.liveGender).className.includes('--checked')) throw new Error('性别' + cfg.liveGender + '未选中');
        var confirm = textMatch(panel, 'button', '确定', '定向确定按钮');
        await safeClick(confirm, '确定性别' + cfg.liveGender + '定向');
        await waitFor(function () { return !visible(panel); }, '定向面板关闭');
        return { budgetInput: budget, bidInput: bid, nameInput: nameInput, target: target, goal: cfg.liveGoal, gender: cfg.liveGender,
          genderVerified: true };
      }

      async function submitGroup(items, manualRetry = null) {
        var cfg = state.config;
        var drawer = context('creative').drawer;
        if (items.length < 1 || items.length > 20) throw new Error('单组素材数量越界');
        if (selectedCount(drawer) !== items.length) throw new Error('提交前已选数量不匹配');
        var selectedIds = items.map(function (x) { return x.id; });
        var submittedThisRun = new Set();
        state.currentRun.groups.forEach(function (group) {
          if (group.uiSuccess) {
            (group.ids || []).forEach(function (id) { submittedThisRun.add(id); });
            (group.platformSkippedIds || []).forEach(function (id) { submittedThisRun.add(id); });
          }
        });
        var repeated = selectedIds.find(function (id) { return submittedThisRun.has(id); });
        if (repeated) throw new Error('素材 ' + repeated + ' 在本轮已显示追投成功，禁止再次提交');
        var modal = await openChaseModal(selectedIds);
        if (!exactText(modal).includes('追投素材')) throw new Error('打开的不是追投素材弹窗');
        var modalSignature = '';
        var modalStableSince = 0;
        var modalAudit = await waitFor(function () {
          var content = exactText(modal);
          var countMatch = content.match(/已添加[：:]\s*(\d+)\s*\/\s*20/);
          var modalIds = Array.from(content.matchAll(/素材ID[：:]\s*(\d+)/g)).map(function (m) { return m[1]; });
          var filterMatch = content.match(/已为您过滤\s*(\d+)\s*个\s*不符合条件的视频/);
          var accepted = countMatch ? Number(countMatch[1]) : -1;
          var skippedIds = selectedIds.filter(function (id) { return !modalIds.includes(id); });
          var valid = visible(modal) && accepted > 0 && accepted === modalIds.length &&
            new Set(modalIds).size === modalIds.length &&
            modalIds.every(function (id) { return selectedIds.includes(id); }) &&
            (accepted === selectedIds.length ? !filterMatch && sameIds(modalIds, selectedIds) :
              !!filterMatch && Number(filterMatch[1]) === skippedIds.length);
          if (!valid) { modalSignature = ''; modalStableSince = 0; return false; }
          var signature = modalIds.join('|') + '/' + skippedIds.join('|');
          if (signature !== modalSignature) { modalSignature = signature; modalStableSince = Date.now(); return false; }
          return Date.now() - modalStableSince >= 800 ? { acceptedIds: modalIds, skippedIds: skippedIds } : false;
        }, '千川弹窗已接收素材清单稳定', 10000).catch(function (error) {
          var content = exactText(modal);
          var count = (content.match(/已添加[：:]\s*(\d+)\s*\/\s*20/) || [])[1] || '未读到';
          throw new Error('勾选' + selectedIds.length + '条，弹窗已添加' + count + '条；未能核对平台过滤提示和素材 ID，未提交：' + error.message);
        });
        var acceptedIds = modalAudit.acceptedIds;
        var skippedIds = modalAudit.skippedIds;
        if (manualRetry && !sameIds(acceptedIds, manualRetry.ids)) throw new Error('千川未接收完整原素材清单，未重投');
        if (skippedIds.length) addLog('千川明确过滤' + skippedIds.length + '条不符合条件素材：' + skippedIds.join('、') + '；本组按弹窗实际接收的' + acceptedIds.length + '条提交');
        function assertModalSelection() {
          var current = rowsNow();
          var checked = current.rows.filter(function (item) { return item.check.checked; });
          var checkedIds = checked.map(function (item) { return item.id; });
          var count = selectedCount(current.drawer);
          if (count === selectedIds.length && sameIds(checkedIds, selectedIds)) {
            validateRows(checked);
            return;
          }
          if (skippedIds.length && count === acceptedIds.length && sameIds(checkedIds, acceptedIds)) {
            validateRows(checked);
            return;
          }
          throw new Error('千川过滤后素材表勾选与追投弹窗不一致，禁止提交');
        }
        var name = manualRetry?.name || taskName(state.currentRun.groups.length + 1);
        var budgetInput, hoursInput, nameInput, liveFields;
        if (cfg.planKind === 'live') {
          liveFields = await fillLiveModal(modal, name);
          budgetInput = liveFields.budgetInput;
          nameInput = liveFields.nameInput;
        } else {
          budgetInput = unique(Array.from(modal.querySelectorAll('input[placeholder="请输入"]'))
            .filter(function (el) { return !el.hasAttribute('min'); }), '调控预算输入框');
          hoursInput = unique(modal.querySelectorAll('input[min="0.5"][max="24"]'), '调控时长输入框');
          nameInput = unique(modal.querySelectorAll('input[placeholder="请输入任务名称，1-50个字符"]'), '任务名称输入框');
          setInputValue(budgetInput, cfg.budget);
          setInputValue(hoursInput, cfg.hours);
          setInputValue(nameInput, name);
        }
        if (!Number.isInteger(cfg.budget) || cfg.budget < MIN_BUDGET || cfg.budget > MAX_BUDGET || (hoursInput && cfg.hours > MAX_HOURS)) throw new Error('参数超过脚本安全上限');
        context('creative');
        var submit = cfg.planKind === 'live' ?
          unique(Array.from(modal.querySelectorAll('button.main-vmok-plugin-button'))
            .filter(function (el) { return exactText(el) === '提交'; }), '直播追投弹窗提交按钮') :
          textMatch(modal, 'button', '提交', '追投弹窗提交按钮');
        function formReady(button) {
          if (!visible(modal) || !visible(button) || button.disabled || button.getAttribute('aria-disabled') === 'true') return false;
          if (!budgetInput.isConnected || !nameInput.isConnected || (hoursInput && !hoursInput.isConnected)) return false;
          if (Number(budgetInput.value) !== cfg.budget ||
              (hoursInput && Number(hoursInput.value) !== cfg.hours) || nameInput.value !== name) return false;
          var currentIds = Array.from(exactText(modal).matchAll(/素材ID[：:]\s*(\d+)/g))
            .map(function (match) { return match[1]; });
          if (!sameIds(currentIds, acceptedIds)) return false;
          if (cfg.planKind === 'live' && (Number(liveFields.bidInput.value) !== liveFields.target ||
              !selectedRadio(modal, '控成本追投').className.includes('--checked') ||
              !selectedRadio(modal, cfg.liveGoal).className.includes('--checked') ||
              liveFields.gender !== cfg.liveGender || !liveFields.genderVerified)) return false;
          return true;
        }
        var stableSince = 0;
        await waitFor(function () {
          if (!formReady(submit)) { stableSince = 0; return false; }
          if (!stableSince) stableSince = Date.now();
          return Date.now() - stableSince >= 700;
        }, '追投弹窗参数和提交按钮稳定', 6000);
        assertModalSelection();
        var record = {
          name: name,
          ids: acceptedIds,
          materials: acceptedIds.map(id => ({ id, name: items.find(item => item.id === id)?.name || '' })),
          count: acceptedIds.length,
          platformSkippedIds: skippedIds,
          budget: cfg.budget,
          hours: cfg.planKind === 'live' ? null : cfg.hours,
          bid: cfg.planKind === 'live' && cfg.liveGoal === '直播间成交' ? cfg.bid : null,
          liveRoiTarget: cfg.planKind === 'live' && cfg.liveGoal === '综合营销ROI' ? Number(cfg.liveRoiTarget) : null,
          liveGoal: cfg.planKind === 'live' ? cfg.liveGoal : null,
          liveGender: cfg.planKind === 'live' ? cfg.liveGender : null,
          page: pageNumber(drawer),
          status: 'prepared',
          submitAttempts: 0,
          roiBoundary: cfg.mode === 'roi' && cfg.roiStrategy === 'whole_group' &&
            items.some(item => item.roi === null || item.roi < cfg.roiThreshold),
          createdAt: new Date().toISOString(),
          taskId: ''
        };
        var materialBefore = {
          page: pageNumber(drawer),
          body: materialTable(drawer).body,
          firstRow: materialTable(drawer).body.querySelector('tbody tr'),
          selectedCount: selectedCount(drawer)
        };
        if (!materialBefore.firstRow) throw new Error('提交前素材列表未就绪');
        state.currentRun.groups.push(record);
        saveJournal();
        addLog('第' + state.currentRun.groups.length + '组：勾选' + items.length + '条，弹窗接收' + acceptedIds.length + '条，任务名 ' + name);
        var messages = [];
        var observer = new MutationObserver(function (changes) {
          changes.forEach(function (change) {
            if (change.type === 'characterData') {
              messages.push((change.target.textContent || '').slice(0, 500));
            }
            Array.from(change.addedNodes || []).forEach(function (node) {
              if (node.nodeType === 1) messages.push((node.innerText || '').slice(0, 500));
              if (node.nodeType === 3) messages.push((node.textContent || '').slice(0, 500));
            });
          });
        });
        observer.observe(document.body, { childList: true, subtree: true, characterData: true });
        async function waitSubmitOutcome(fromIndex) {
          var failureSeenAt = 0;
          return await waitFor(function () {
            var output = messages.slice(fromIndex).join(' ');
            if (SUCCESS_RE.test(output) && !visible(modal)) return { kind: 'success', output: output };
            if (FAILURE_RE.test(output)) {
              if (!failureSeenAt) failureSeenAt = Date.now();
              if (Date.now() - failureSeenAt >= 1500) return { kind: 'failure', output: output };
            }
            return false;
          }, '“操作成功”提示及弹窗关闭', 30000);
        }
        var clicked = false;
        try {
          if (state.stopRequested) {
            state.currentRun.groups.pop();
            saveJournal();
            throw new Error(state.stopMessage + '，当前组未提交');
          }
          if (cfg.planKind === 'live' && (Number(liveFields.bidInput.value) !== liveFields.target ||
              !selectedRadio(modal, '控成本追投').className.includes('--checked') ||
              !selectedRadio(modal, cfg.liveGoal).className.includes('--checked') ||
              liveFields.gender !== cfg.liveGender || !liveFields.genderVerified)) {
            throw new Error('直播追投参数提交前复核失败');
          }
          try {
            await safeClick(submit, '追投弹窗提交', false, function () {
              if (!formReady(submit)) throw new Error('提交前弹窗参数或按钮已变化');
              record.status = 'submitting';
              record.submitAttempts = 1;
              if (manualRetry) delete state.currentRun.manualRetry;
              saveJournal();
              clicked = true;
            });
          } catch (clickError) {
            if (clicked || state.stopRequested) throw clickError;
            assertModalSelection();
            var freshSubmit = cfg.planKind === 'live' ?
              unique(Array.from(modal.querySelectorAll('button.main-vmok-plugin-button'))
                .filter(function (el) { return exactText(el) === '提交'; }), '直播追投弹窗提交按钮') :
              textMatch(modal, 'button', '提交', '追投弹窗提交按钮');
            if (!formReady(freshSubmit)) throw clickError;
            addLog('提交按钮在点击前变化；已复核参数且首次未点击，重试点击一次');
            await safeClick(freshSubmit, '追投弹窗提交', false, function () {
              if (!formReady(freshSubmit)) throw new Error('重试前弹窗参数或按钮已变化');
              record.status = 'submitting';
              record.submitAttempts = 1;
              if (manualRetry) delete state.currentRun.manualRetry;
              saveJournal();
              clicked = true;
            });
          }
          var outcome = await waitSubmitOutcome(0);
          if (outcome.kind === 'failure') {
            if (!RETRYABLE_FAILURE_RE.test(outcome.output)) {
              throw new Error('千川提示请求异常，但未明确提交失败；禁止自动重试');
            }
            var retryStableSince = 0;
            var retryState = await waitFor(function () {
              assertViewport();
              if (state.stopRequested) throw new Error(state.stopMessage);
              if (SUCCESS_RE.test(messages.join(' ')) && !visible(modal)) return { lateSuccess: true };
              if (SUCCESS_RE.test(messages.join(' '))) throw new Error('曾出现成功提示，禁止再次提交');
              if (!visible(modal)) throw new Error('追投弹窗已关闭，不能确认首次提交失败');
              assertModalSelection();
              var fresh = cfg.planKind === 'live' ?
                unique(Array.from(modal.querySelectorAll('button.main-vmok-plugin-button'))
                  .filter(function (el) { return exactText(el) === '提交'; }), '直播追投弹窗提交按钮') :
                textMatch(modal, 'button', '提交', '追投弹窗提交按钮');
              if (!formReady(fresh)) { retryStableSince = 0; return false; }
              if (!retryStableSince) retryStableSince = Date.now();
              return Date.now() - retryStableSince >= 700 ? { button: fresh } : false;
            }, '明确失败后的同一追投弹窗和参数稳定', 6000);
            if (retryState.lateSuccess) {
              addLog('第' + state.currentRun.groups.length + '组：失败提示后页面又显示成功，未再次提交');
            } else {
              var retryFrom = messages.length;
              record.retryReason = '千川明确提示提交失败且弹窗、素材和参数未变化';
              addLog('第' + state.currentRun.groups.length + '组：千川明确提示失败；已复核原弹窗和参数，仅重试提交一次');
              await safeClick(retryState.button, '追投弹窗提交（失败后唯一一次重试）', false, function () {
                if (SUCCESS_RE.test(messages.join(' '))) throw new Error('重试前出现成功提示，禁止再次提交');
                if (!formReady(retryState.button)) throw new Error('重试前弹窗参数或按钮已变化');
                assertModalSelection();
                record.submitAttempts = 2;
                saveJournal();
              });
              outcome = await waitSubmitOutcome(retryFrom);
              if (outcome.kind !== 'success') throw new Error('千川再次提示提交失败；已用完一次自动重试');
            }
          }
          record.uiSuccess = true;
          record.status = 'ui_success';
          saveJournal();
          addLog('第' + state.currentRun.groups.length + '组：页面显示操作成功');
        } catch (error) {
          if (!clicked) {
            if (manualRetry) state.currentRun.manualRetry = manualRetry;
            if (state.currentRun.groups[state.currentRun.groups.length - 1] === record) {
              state.currentRun.groups.pop();
              saveJournal();
            }
            throw error;
          }
          record.status = 'uncertain';
          record.error = error.message;
          saveJournal();
          throw new Error('第' + state.currentRun.groups.length + '组提交结果不明确，禁止重试：' + error.message);
        } finally { observer.disconnect(); }
        if (record.uiSuccess) await waitForPostSubmitRefresh(materialBefore);
      }

      async function clearSubmittedSelection(items, expectedPage, platformSkippedIds) {
        var bundle = await waitFor(function () {
          try {
            var current = rowsNow();
            return pageNumber(current.drawer) === expectedPage ? current : false;
          } catch (_) { return false; }
        }, '提交后返回原素材页', 10000);
        var drawer = bundle.drawer;
        var checked = bundle.rows.filter(function (item) { return item.check.checked; });
        var count = selectedCount(drawer);
        if (count === 0 && checked.length === 0) return;
        var checkedIds = checked.map(function (item) { return item.id; });
        var originalIds = items.map(function (item) { return item.id; });
        var acceptedIds = originalIds.filter(function (id) { return !(platformSkippedIds || []).includes(id); });
        if ((count !== 0 && count !== checked.length) ||
            !(sameIds(checkedIds, originalIds) ||
              ((platformSkippedIds || []).length && sameIds(checkedIds, acceptedIds)))) {
          throw new Error('提交后遗留勾选与上一组素材不一致，已停止后续追投');
        }
        if (checked.length === bundle.rows.length) {
          var headerCheck = materialHeaderCheckbox(bundle.table);
          if (!headerCheck.checked) throw new Error('提交后表头勾选状态不一致');
          await safeClick(headerCheck, '取消上一组表头全选');
        } else {
          for (var i = 0; i < checked.length; i++) {
            await clickMaterialCheckbox(checked[i].id, false, checked.length - i);
          }
        }
        await waitFor(function () {
          var current = rowsNow();
          return selectedCount(current.drawer) === 0 &&
            current.rows.every(function (item) { return !item.check.checked; });
        }, '上一组素材勾选全部清除', 10000);
        addLog('已核对并取消上一组残留勾选，继续下一组');
      }

      function pageNumber(drawer) {
        var footer = materialPagination(drawer);
        var active = unique(footer.querySelectorAll('.main-vmok-plugin-page-turner__item--active'), '当前页码');
        var number = Number(exactText(active));
        if (!Number.isInteger(number) || number < 1) throw new Error('无法读取当前页码');
        return number;
      }

      async function nextPage() {
        var drawer = context('creative').drawer;
        var footer = materialPagination(drawer);
        var oldPage = pageNumber(drawer);
        var oldRows = rowsNow().rows;
        var oldIds = oldRows.map(function (item) { return item.id; }).join('|');
        var boundary = oldRows[oldRows.length - 1];
        var next = unique(Array.from(footer.querySelectorAll('li.main-vmok-plugin-page-turner__item'))
          .filter(function (el) { return !!el.querySelector('.main-vmok-plugin-page-turner__next-icon'); }), '下一页按钮');
        if (next.className.includes('disabled') || next.getAttribute('aria-disabled') === 'true') return false;
        if (selectedCount(context('creative').drawer) !== 0) throw new Error('翻页前仍有未提交勾选，已阻止翻页以免丢失素材');
        await safeClick(next, '下一页');
        await waitFor(function () {
          return pageNumber(context('creative').drawer) === oldPage + 1;
        }, '翻到第' + (oldPage + 1) + '页', 10000);
        await waitFor(function () {
          var table = materialTable(context('creative').drawer);
          var ids = Array.from(table.body.querySelectorAll('tbody tr')).map(function (tr) {
            return (exactText(tr).match(/素材ID[：:]\s*(\d+)/) || [])[1] || '';
          }).join('|');
          return ids && ids !== oldIds;
        }, '下一页素材数据更新', 10000);
        var label = state.config.mode === 'roi' ? '综合营销ROI' : '创建时间';
        if (state.config.planKind === 'live') await waitForLiveStatusPage();
        await waitForStableSort(label);
        var first = rowsNow().rows[0];
        if (state.config.mode === 'date' && first.date > boundary.date) {
          throw new Error('翻页后创建日期次序倒退');
        }
        if (state.config.mode === 'roi' && first.roi !== null && boundary.roi !== null && first.roi > boundary.roi) {
          throw new Error('翻页后 ROI 次序倒退');
        }
        addLog('已翻到第' + (oldPage + 1) + '页，并确认' + label +
          (state.config.planKind === 'live' ? '、素材追投状态' : '') + '及降序数据已刷新');
        return true;
      }

      function roiPageSize() {
        if (state.config.planKind === 'live') return 100;
        return state.config.roiGroupSize <= 10 ? 10 : 20;
      }

      function hasNextPage(drawer) {
        var footer = materialPagination(drawer);
        var next = unique(Array.from(footer.querySelectorAll('li.main-vmok-plugin-page-turner__item'))
          .filter(function (el) { return !!el.querySelector('.main-vmok-plugin-page-turner__next-icon'); }), '下一页按钮');
        return !next.className.includes('disabled') && next.getAttribute('aria-disabled') !== 'true';
      }

      async function auditAndRefillLiveGroup(initialIds, targetCount, expectedPage, expectedPageIds,
        submittedIds, attemptIds) {
        var cfg = state.config;
        var excluded = new Set();
        var cursor = Math.max.apply(null, initialIds.map(function (id) { return expectedPageIds.indexOf(id); }));
        var expectedSignature = expectedPageIds.join('|');
        for (var round = 1; round <= Math.max(6, targetCount + 2); round++) {
          setPhase('第' + expectedPage + '页提交前复核审核状态与已选素材（第' + round + '次）');
          var bundle = await waitForLiveStatusPage(1800);
          if (pageNumber(bundle.drawer) !== expectedPage ||
              bundle.rows.map(function (item) { return item.id; }).join('|') !== expectedSignature) {
            var reordered = new Error('提交前素材页码或顺序变化，须重新选材');
            reordered.code = 'LIVE_PAGE_REORDERED';
            throw reordered;
          }
          var checked = bundle.rows.filter(function (item) { return item.check.checked; });
          if (selectedCount(bundle.drawer) !== checked.length ||
              checked.some(function (item) { return !attemptIds.has(item.id); })) {
            throw new Error('提交前勾选数量或素材 ID 与本组不一致，禁止提交');
          }
          var invalid = checked.filter(function (item) {
            return !eligibleForChase(item) || !item.source || !item.operation.includes('追投') ||
              (cfg.mode === 'roi' ? item.roi === null || item.roi < cfg.roiThreshold :
                item.date < cfg.startDate || item.date > cfg.endDate);
          });
          for (var i = 0; i < invalid.length; i++) {
            var bad = invalid[i];
            excluded.add(bad.id);
            await clickMaterialCheckbox(bad.id, false, checked.length - i);
            addLog('提交前复核：素材 ' + bad.id + ' 审核“' + bad.audit + '”、追投“' +
              bad.chasing + '”，已取消勾选并寻找后续达标素材');
          }
          var current = rowsNow();
          var chosen = current.rows.filter(function (item) { return item.check.checked; });
          if (selectedCount(current.drawer) !== chosen.length) {
            throw new Error('复核取消勾选后数量未同步，禁止提交');
          }
          var replacements = [];
          for (var j = cursor + 1; j < current.rows.length &&
              chosen.length + replacements.length < targetCount; j++) {
            var candidate = current.rows[j];
            cursor = j;
            if (submittedIds.has(candidate.id) || excluded.has(candidate.id) || candidate.check.checked ||
                !eligibleForChase(candidate)) continue;
            if (cfg.mode === 'roi') {
              if (candidate.roi === null || candidate.roi < cfg.roiThreshold) break;
            } else {
              if (candidate.date < cfg.startDate) break;
              if (candidate.date > cfg.endDate) continue;
            }
            if (!candidate.source || !candidate.operation.includes('追投')) continue;
            replacements.push(candidate);
          }
          if (replacements.length) {
            replacements.forEach(function (item) { attemptIds.add(item.id); });
            addLog('提交前复核：从后续素材补选' + replacements.length + '条，重新核对整组');
            await selectRows(current, replacements, chosen.length);
            continue;
          }
          if (invalid.length) continue;
          validateRows(chosen);
          return chosen;
        }
        var unstable = new Error('提交前素材审核或追投状态反复变化，已停止本组提交');
        unstable.code = 'LIVE_SELECTION_CHANGED';
        throw unstable;
      }

      async function runLivePages() {
        var cfg = state.config;
        var size = cfg.mode === 'roi' ? cfg.roiGroupSize : cfg.dateGroupSize;
        var pageSteps = 0;
        var submittedIds = new Set();
        state.currentRun.groups.forEach(function (group) {
          if (group.uiSuccess) {
            (group.ids || []).forEach(function (id) { submittedIds.add(id); });
            (group.platformSkippedIds || []).forEach(function (id) { submittedIds.add(id); });
          }
        });
        var pageRebases = 0;
        while (state.currentRun.groups.length < cfg.maxGroups) {
          assertViewport();
          if (state.stopRequested) throw new Error(state.stopMessage);
          if (++pageSteps > 300) throw new Error('超过300次直播素材页扫描，已停止');
          var bundle = await waitForLiveStatusPage();
          var page = pageNumber(bundle.drawer);
          rememberChasePage(page);
          if (bundle.rows.length > 100) throw new Error('当前直播素材页超过100条');
          if (selectedCount(bundle.drawer) !== 0) throw new Error('当前页存在未清除的勾选，禁止继续');
          var pageIds = bundle.rows.map(function (item) { return item.id; });
          var eligibleIds = [];
          var boundary = '';
          for (var i = 0; i < bundle.rows.length; i++) {
            var item = bundle.rows[i];
            if (!eligibleForChase(item)) continue;
            if (cfg.mode === 'roi') {
              if (item.roi === null) { boundary = 'ROI 无效'; break; }
              if (item.roi < cfg.roiThreshold) { boundary = 'ROI＜' + cfg.roiThreshold; break; }
            } else {
              if (item.date < cfg.startDate) { boundary = '创建时间早于' + cfg.startDate; break; }
              if (item.date > cfg.endDate) continue;
            }
            if (!submittedIds.has(item.id)) eligibleIds.push(item.id);
          }
          var nextExists = hasNextPage(bundle.drawer);
          var offset = 0;
          var selectionRetries = 0;
          var restartPage = false;
          while (offset < eligibleIds.length && state.currentRun.groups.length < cfg.maxGroups) {
            var count = Math.min(size, eligibleIds.length - offset);
            var pageRemainder = count < size && !boundary && nextExists;
            if (count < cfg.tailMin && !pageRemainder) break;
            var ids = eligibleIds.slice(offset, offset + count);
            var ready;
            try {
              ready = await waitForLiveReadyGroup(ids, page, pageIds);
            } catch (error) {
              if (error.code !== 'LIVE_PAGE_REORDERED') throw error;
              if (selectedCount(context('creative').drawer) !== 0) {
                throw new Error('素材页顺序变化时存在未清除勾选，禁止重新选材');
              }
              if (++pageRebases > 5) throw new Error('第' + page + '页素材顺序反复变化，已停止以防重复追投');
              addLog('第' + page + '页素材顺序已更新；排除已提交素材后重新选材（' + pageRebases + '/5）');
              restartPage = true;
              break;
            }
            var fresh = ready.bundle;
            if (selectedCount(fresh.drawer) !== 0) throw new Error('上一组勾选未清除，禁止继续');
            var chosen = ready.chosen;
            var newlyBlocked;
            try {
              newlyBlocked = chosen.filter(function (item) { return !eligibleForChase(item); });
            } catch (error) {
              addLog('第' + page + '页审核状态短暂未显示，等待列表重新稳定后选材');
              await waitForLiveStatusPage();
              restartPage = true;
              break;
            }
            if (newlyBlocked.length) {
              var skipIds = new Set(newlyBlocked.map(function (item) { return item.id; }));
              eligibleIds = eligibleIds.filter(function (id) { return !skipIds.has(id); });
              addLog('第' + page + '页新出现调控中、已暂停或审核未通过素材' + newlyBlocked.length + '条，已跳过并重新凑组');
              continue;
            }
            chosen.forEach(function (item) {
              if (cfg.mode === 'roi' && (item.roi === null || item.roi < cfg.roiThreshold)) {
                throw new Error('待追投素材 ROI 已变化：' + item.id);
              }
              if (cfg.mode === 'date' && (item.date < cfg.startDate || item.date > cfg.endDate)) {
                throw new Error('待追投素材创建日期已变化：' + item.id);
              }
            });
            validateRows(chosen);
            var attemptIds = new Set(ids);
            try {
              await selectRows(fresh, chosen, 0);
              chosen = await auditAndRefillLiveGroup(ids, count, page, pageIds, submittedIds, attemptIds);
            } catch (error) {
              try {
                await clearAttemptSelection(Array.from(attemptIds), page);
              } catch (clearError) {
                throw new Error('提交前复核中断，且无法确认本组勾选已清除：' + clearError.message +
                  '；原因为：' + error.message);
              }
              if (error.code === 'LIVE_PAGE_REORDERED') {
                if (++pageRebases > 5) throw new Error('第' + page + '页素材顺序反复变化，已停止以防重复追投');
                addLog('提交前素材页顺序变化；本组勾选已清除，重新读取当前页（' + pageRebases + '/5）');
                restartPage = true;
                break;
              }
              if (error.code !== 'LIVE_SELECTION_CHANGED') throw error;
              if (++selectionRetries > 5) throw new Error('第' + page + '页素材调控状态反复变化，已清除未提交勾选并停止');
              var refreshed = await waitForLiveStatusPage();
              if (pageNumber(refreshed.drawer) !== page) {
                throw new Error('重选时当前页码变化，已停止以防重复追投');
              }
              if (refreshed.rows.map(function (item) { return item.id; }).join('|') !== pageIds.join('|')) {
                if (selectedCount(refreshed.drawer) !== 0) {
                  throw new Error('重选时素材顺序变化且仍有勾选，禁止继续');
                }
                if (++pageRebases > 5) {
                  throw new Error('第' + page + '页重选时素材顺序反复变化，已停止以防重复追投');
                }
                addLog('第' + page + '页素材调控状态及顺序变化；未提交组勾选已清除，重新读取当前页（' + pageRebases + '/5）');
                restartPage = true;
                break;
              }
              var remaining = eligibleIds.slice(offset).filter(function (id) {
                var latest = refreshed.rows.find(function (item) { return item.id === id; });
                if (!latest) throw new Error('重选时素材已消失：' + id);
                if (cfg.mode === 'roi' && (latest.roi === null || latest.roi < cfg.roiThreshold)) {
                  throw new Error('重选时素材 ROI 已变化：' + id);
                }
                if (cfg.mode === 'date' && (latest.date < cfg.startDate || latest.date > cfg.endDate)) {
                  throw new Error('重选时素材创建日期已变化：' + id);
                }
                return eligibleForChase(latest);
              });
              eligibleIds = eligibleIds.slice(0, offset).concat(remaining);
              addLog('第' + page + '页勾选前状态变化；已清除未提交勾选并跳过不可选素材，重新凑组');
              continue;
            }
            selectionRetries = 0;
            if (chosen.length === 0 ||
                (chosen.length < cfg.tailMin && !(chosen.length < size && !boundary && nextExists))) {
              await clearAttemptSelection(Array.from(attemptIds), page);
              return '第' + page + '页提交前复核后仅剩' + chosen.length +
                '条达标素材，未达到本页提交条件，已清除勾选并停止';
            }
            var actualIds = chosen.map(function (item) { return item.id; });
            pageRemainder = chosen.length < size && !boundary && nextExists;
            await submitGroup(chosen);
            actualIds.forEach(function (id) { submittedIds.add(id); });
            offset += chosen.length;
            if (pageRemainder) addLog('第' + page + '页翻页前余量' + chosen.length + '条已单独提交；下一页恢复每组' + size + '条');
            await clearSubmittedSelection(chosen, page,
              state.currentRun.groups[state.currentRun.groups.length - 1].platformSkippedIds);
            addLog('第' + page + '页上一组提交成功；重新读取当前页并排除已提交的' + submittedIds.size + '条素材');
            restartPage = true;
            pageRebases = 0;
            break;
          }
          if (restartPage) continue;
          if (state.currentRun.groups.length >= cfg.maxGroups) return '第' + page + '页达到单计划' + cfg.maxGroups + '组上限';
          var pending = eligibleIds.length - offset;
          if (pending > 0) {
            var tail = '第' + page + '页剩余' + pending + '条合格素材，未提交';
            if (!boundary && nextExists) {
              state.currentRun.incomplete = true;
              return tail + '；千川翻页不保留勾选，无法与下一页合并凑满' + size + '条，已在翻页前暂停；未进入调控核查';
            }
            tail += '；低于尾组' + cfg.tailMin + '条下限';
            return tail + (boundary ? '；遇到' + boundary + '后停止' : '；已到最后一页');
          }
          if (boundary) return '第' + page + '页遇到' + boundary + '，已完成此前符合条件的素材';
          if (!nextExists) return '第' + page + '页已到素材列表末尾';
          if (!await nextPage()) return '第' + page + '页已到素材列表末尾';
        }
        return '达到单计划追投组数上限';
      }

      async function submitProductPageGroup(items) {
        var before = rowsNow();
        var page = pageNumber(before.drawer);
        var ids = items.map(function (item) { return item.id; });
        var checkedIds = before.rows.filter(function (item) { return item.check.checked; })
          .map(function (item) { return item.id; });
        if (selectedCount(before.drawer) !== ids.length || !sameIds(ids, checkedIds)) {
          throw new Error('提交前当前页勾选与本组素材ID不一致，禁止继续');
        }
        await submitGroup(items);
        var group = state.currentRun.groups[state.currentRun.groups.length - 1];
        await clearSubmittedSelection(items, page, group.platformSkippedIds);
        if (state.currentRun.productAttempt) {
          delete state.currentRun.productAttempt;
          saveJournal();
        }
      }

      async function runRoiStrict() {
        var cfg = state.config;
        var selected = [];
        var handled = consumedChaseIds(state.currentRun);
        var reason = '';
        var steps = 0;
        while (state.currentRun.groups.length < cfg.maxGroups) {
          assertViewport();
          if (state.stopRequested) throw new Error(state.stopMessage);
          if (++steps > 300) throw new Error('超过300次素材页扫描，已停止');
          var bundle = await waitForProductRowsReady();
          rememberChasePage(pageNumber(bundle.drawer));
          if (bundle.rows.length > roiPageSize()) throw new Error('当前页素材数超过每页设置');
          if (selectedCount(bundle.drawer) !== selected.length) throw new Error('跨页选中数量未保留，禁止继续');
          var candidates = bundle.rows.filter(function (item) { return !handled.has(item.id); });
          var eligible = [];
          var boundary = '';
          for (var i = 0; i < candidates.length; i++) {
            var item = candidates[i];
            if (!eligibleForChase(item)) continue;
            if (item.roi === null) { boundary = 'ROI 为“—”'; break; }
            if (item.roi < cfg.roiThreshold) { boundary = 'ROI＜' + cfg.roiThreshold; break; }
            eligible.push(item);
          }
          var chosen = eligible.slice(0, cfg.roiGroupSize - selected.length);
          if (chosen.length) {
            rememberProductChaseAttempt(selected.concat(chosen), bundle.drawer);
            await selectRows(bundle, chosen, selected.length);
            chosen.forEach(function (item) { handled.add(item.id); selected.push(item); });
          }
          if (selected.length === cfg.roiGroupSize) {
            await submitProductPageGroup(selected);
            selected = [];
            if (state.currentRun.groups.length >= cfg.maxGroups) {
              reason = '达到单计划' + cfg.maxGroups + '组上限';
              break;
            }
            if (eligible.length > chosen.length) continue;
          }
          if (boundary) {
            reason = '第' + pageNumber(bundle.drawer) + '页首次出现' + boundary + '，仅追投此前达到阈值的素材';
            break;
          }
          if (selected.length && hasNextPage(bundle.drawer)) {
            if (selectedCount(bundle.drawer) !== selected.length) throw new Error('翻页前已选素材数量不匹配');
            await submitProductPageGroup(selected);
            addLog('本页剩余' + selected.length + '条达标素材已单独提交；下一页重新成组');
            selected = [];
            if (state.currentRun.groups.length >= cfg.maxGroups) {
              reason = '达到单计划' + cfg.maxGroups + '组上限';
              break;
            }
          }
          if (!await nextPage()) { reason = '素材列表已到最后一页'; break; }
        }
        if (selected.length >= (cfg.planKind === 'live' ? cfg.tailMin : 1) && state.currentRun.groups.length < cfg.maxGroups) {
          if (selectedCount(context('creative').drawer) !== selected.length) throw new Error('尾组选中数量不匹配');
          await submitProductPageGroup(selected);
          reason += '；末组' + selected.length + '条达标素材已提交';
        } else if (selected.length) {
          reason += '；剩余' + selected.length + '条不足尾组' + cfg.tailMin + '条下限，未提交';
        }
        return reason || '达到单计划追投组数上限';
      }

      async function runRoiWholeGroup() {
        var cfg = state.config;
        var selected = [];
        var handled = consumedChaseIds(state.currentRun);
        var stopAfterGroup = false;
        var pausedForDash = false;
        var reason = '';
        var steps = 0;
        while (state.currentRun.groups.length < cfg.maxGroups) {
          assertViewport();
          if (state.stopRequested) throw new Error(state.stopMessage);
          if (++steps > 300) throw new Error('超过300次素材页扫描，已停止');
          var bundle = await waitForProductRowsReady();
          rememberChasePage(pageNumber(bundle.drawer));
          if (bundle.rows.length > roiPageSize()) throw new Error('当前页素材数超过每页设置');
          if (selectedCount(bundle.drawer) !== selected.length) throw new Error('跨页选中数量未保留，禁止继续');
          var candidates = bundle.rows.filter(function (item) { return !handled.has(item.id) && eligibleForChase(item); });
          var pageHasBelow = candidates.some(function (item) {
            return item.roi !== null && item.roi < cfg.roiThreshold;
          });
          if (!stopAfterGroup && cfg.dashPolicy === 'pause' && !pageHasBelow &&
              candidates.some(function (item) { return item.roi === null; })) {
            pausedForDash = true;
            reason = '第' + pageNumber(bundle.drawer) + '页出现 ROI 为“—”的素材，按安全策略暂停';
            break;
          }
          var chosen = [];
          for (var i = 0; i < candidates.length && chosen.length < cfg.roiGroupSize - selected.length; i++) {
            var item = candidates[i];
            if (item.roi === null || item.roi < cfg.roiThreshold) stopAfterGroup = true;
            chosen.push(item);
          }
          if (chosen.length) {
            rememberProductChaseAttempt(selected.concat(chosen), bundle.drawer);
            await selectRows(bundle, chosen, selected.length);
            chosen.forEach(function (item) { handled.add(item.id); selected.push(item); });
          }
          if (selected.length === cfg.roiGroupSize) {
            await submitProductPageGroup(selected);
            selected = [];
            if (stopAfterGroup) {
              reason = '第' + pageNumber(bundle.drawer) + '页首次跨过 ROI ' + cfg.roiThreshold + ' 阈值，整组提交后停止';
              break;
            }
            if (state.currentRun.groups.length >= cfg.maxGroups) {
              reason = '达到单计划' + cfg.maxGroups + '组上限';
              break;
            }
            if (candidates.length > chosen.length) continue;
          }
          if (selected.length && hasNextPage(bundle.drawer)) {
            if (selectedCount(bundle.drawer) !== selected.length) throw new Error('翻页前已选素材数量不匹配');
            await submitProductPageGroup(selected);
            addLog('本页剩余' + selected.length + '条素材已单独提交；下一页重新成组');
            selected = [];
            if (stopAfterGroup) {
              reason = '第' + pageNumber(bundle.drawer) + '页已跨过 ROI ' + cfg.roiThreshold + ' 阈值，提交后停止';
              break;
            }
            if (state.currentRun.groups.length >= cfg.maxGroups) {
              reason = '达到单计划' + cfg.maxGroups + '组上限';
              break;
            }
          }
          if (!await nextPage()) { reason = '素材列表已到最后一页'; break; }
        }
        if (pausedForDash && selected.length) {
          reason += '；已有' + selected.length + '条未满组素材保持勾选，未提交';
        } else if (selected.length && state.currentRun.groups.length < cfg.maxGroups) {
          if (selectedCount(context('creative').drawer) !== selected.length) throw new Error('尾组选中数量不匹配');
          await submitProductPageGroup(selected);
          reason += '；末组' + selected.length + '条已提交';
        }
        return reason || '达到单计划追投组数上限';
      }

      async function runRoi() {
        if (state.config.planKind === 'live') return runLivePages();
        return state.config.roiStrategy === 'strict' ? runRoiStrict() : runRoiWholeGroup();
      }

      async function runDate() {
        if (state.config.planKind === 'live') return runLivePages();
        var cfg = state.config;
        var selected = [];
        var handled = consumedChaseIds(state.currentRun);
        var reason = '';
        var pageSteps = 0;
        while (state.currentRun.groups.length < cfg.maxGroups) {
          assertViewport();
          if (state.stopRequested) throw new Error(state.stopMessage);
          if (++pageSteps > 300) throw new Error('超过300次素材页扫描，已停止');
          var bundle = await waitForProductRowsReady();
          rememberChasePage(pageNumber(bundle.drawer));
          if (bundle.rows.length > 20) throw new Error('当前页超过20条');
          if (selectedCount(bundle.drawer) !== selected.length) {
            throw new Error('跨页选中数量未保留，禁止继续');
          }
          var eligible = bundle.rows.filter(function (item) {
            return item.date >= cfg.startDate && item.date <= cfg.endDate && !handled.has(item.id) && eligibleForChase(item);
          });
          var room = cfg.dateGroupSize - selected.length;
          var chosen = eligible.slice(0, room);
          if (chosen.length) {
            rememberProductChaseAttempt(selected.concat(chosen), bundle.drawer);
            await selectRows(bundle, chosen, selected.length);
            chosen.forEach(function (item) { handled.add(item.id); selected.push(item); });
          }
          if (selected.length === cfg.dateGroupSize) {
            await submitProductPageGroup(selected);
            selected = [];
            if (state.currentRun.groups.length >= cfg.maxGroups) {
              reason = '达到单计划' + cfg.maxGroups + '组上限';
              break;
            }
            if (eligible.length > chosen.length) continue;
          }
          var olderThanStart = bundle.rows.some(function (item) { return item.date < cfg.startDate; });
          if (olderThanStart) {
            reason = '第' + pageNumber(bundle.drawer) + '页出现早于起始日期' + cfg.startDate + '的素材';
            break;
          }
          if (selected.length && hasNextPage(bundle.drawer)) {
            if (selectedCount(bundle.drawer) !== selected.length) throw new Error('翻页前已选素材数量不匹配');
            await submitProductPageGroup(selected);
            addLog('本页剩余' + selected.length + '条符合日期的素材已单独提交；下一页重新成组');
            selected = [];
            if (state.currentRun.groups.length >= cfg.maxGroups) {
              reason = '达到单计划' + cfg.maxGroups + '组上限';
              break;
            }
          }
          if (!await nextPage()) {
            reason = '素材列表已到最后一页';
            break;
          }
        }
        if (selected.length >= cfg.tailMin && selected.length < cfg.dateGroupSize && state.currentRun.groups.length < cfg.maxGroups) {
          if (selectedCount(context('creative').drawer) !== selected.length) throw new Error('尾组选中数量不匹配');
          await submitProductPageGroup(selected);
          reason += '；尾组' + selected.length + '条已提交';
        } else if (selected.length > 0 && selected.length < cfg.tailMin) {
          reason += '；剩余' + selected.length + '条不足' + cfg.tailMin + '条，未提交';
        }
        return reason;
      }

      function taskTable(drawer) {
        var heads = Array.from(drawer.querySelectorAll('.main-vmok-plugin-table__head-wrapper')).filter(visible);
        var head = heads.find(function (el) {
          return exactText(el).includes('任务名称') && exactText(el).includes('素材');
        });
        if (!head) throw new Error('无法定位素材追投任务表头');
        var wrapper = head.parentElement;
        var body = wrapper.querySelector('.main-vmok-plugin-table__body-wrapper');
        if (!body) throw new Error('无法定位素材追投任务表体');
        var headers = Array.from(head.querySelectorAll('thead tr:first-child th')).map(exactText);
        return { body: body, headers: headers };
      }

      async function openTaskCenter() {
        var drawer = context().drawer;
        var tab = unique(Array.from(drawer.querySelectorAll('[role="tab"]')).filter(function (el) {
          return el.id.endsWith('-tab-uni_task_center') && exactText(el) === '调控';
        }), '调控标签');
        if (tab.getAttribute('aria-selected') !== 'true') await safeClick(tab, '调控标签', true);
        await waitFor(function () {
          return !!context('uni_task_center').drawer;
        }, '调控任务页');
        drawer = context('uni_task_center').drawer;
        const taskLabel = state.config.planKind === 'live' ? '素材/人群追投' : '素材追投';
        const findTaskRadio = () => {
          const page = context('uni_task_center').drawer;
          const radios = Array.from(page.querySelectorAll('.main-vmok-plugin-oc-radio-group-item'))
            .filter(el => visible(el) && exactText(el) === taskLabel);
          if (radios.length > 1) throw new Error(taskLabel + '任务标签出现多个');
          return radios[0] || null;
        };
        const radio = await waitFor(findTaskRadio, taskLabel + '任务标签', 15000);
        if (!radio.className.includes('--checked')) await safeClick(radio, taskLabel + '任务标签', true);
        await waitFor(() => findTaskRadio()?.className.includes('--checked'), '确认进入' + taskLabel + '任务列表', 10000);
        await waitFor(function () { return taskTable(context('uni_task_center').drawer); }, '素材追投任务列表', 10000);
      }

      function taskRows() {
        var table = taskTable(context('uni_task_center').drawer);
        var h = table.headers;
        var nameIdx = h.findIndex(function (x) { return x.includes('任务名称'); });
        var countIdx = h.findIndex(function (x) { return x === '素材'; });
        var statusIdx = h.findIndex(function (x) { return x.includes('调控状态'); });
        var budgetIdx = h.findIndex(function (x) { return x.includes('调控预算'); });
        var hoursIdx = h.findIndex(function (x) { return x.includes('调控时长'); });
        if ([nameIdx, countIdx, statusIdx, budgetIdx].some(function (x) { return x < 0; }) ||
            (state.config.planKind !== 'live' && hoursIdx < 0)) {
          throw new Error('素材追投任务列表列名已改变');
        }
        return Array.from(table.body.querySelectorAll('tbody tr')).filter(visible).map(function (tr) {
          var cells = Array.from(tr.querySelectorAll(':scope > td')).map(exactText);
          var nameCell = cells[nameIdx] || '';
          var taskId = (nameCell.match(/ID[：:]\s*(\d+)/) || [])[1] || '';
          var materialCell = cells[countIdx] || '';
          var countMatch = materialCell.match(/共\s*(\d+)\s*条视频/);
          var singleMaterial = !countMatch && /素材ID[：:]\s*\d+/.test(materialCell);
          var budget = (cells[budgetIdx] || '').match(/[\d,.]+/);
          var hours = hoursIdx < 0 ? null : (cells[hoursIdx] || '').match(/[\d.]+/);
          return {
            name: nameCell.replace(/\s*ID[：:]\s*\d+[\s\S]*$/, '').trim(),
            taskId: taskId,
            count: countMatch ? Number(countMatch[1]) : (singleMaterial ? 1 : null),
            state: cells[statusIdx],
            budget: budget ? Number(budget[0].replace(/,/g, '')) : null,
            hours: hours ? Number(hours[0]) : null
          };
        });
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

      async function scanChaseTasks(expected, waitForRecent) {
        const hits = Object.create(null);
        for (const group of expected) hits[group.name] = [];
        try {
          await waitFor(() => {
            const { drawer } = context('uni_task_center');
            return !listIsLoading(drawer, visible) && taskRows().some(row => row.taskId);
          }, '素材追投任务数据', 10000);
        } catch (error) {
          if (error.message !== '等待超时：素材追投任务数据') throw error;
          return { hits, incompleteScan: false };
        }
        var firstFooters = Array.from(context('uni_task_center').drawer.querySelectorAll('.main-vmok-plugin-oc-pagination-wrapper')).filter(visible);
        if (firstFooters.length > 1) throw new Error('任务分页栏出现多个，无法安全核查');
        if (firstFooters.length === 1) {
          var firstFooter = firstFooters[0];
          var activePage = unique(firstFooter.querySelectorAll('.main-vmok-plugin-page-turner__item--active'), '任务当前页码');
          if (exactText(activePage) !== '1') {
            var beforeId = taskRows()[0] && taskRows()[0].taskId;
            var firstPage = unique(Array.from(firstFooter.querySelectorAll('li.main-vmok-plugin-page-turner__item'))
              .filter(function (el) { return exactText(el) === '1'; }), '任务第1页');
            await safeClick(firstPage, '任务列表第1页', true);
            await waitFor(function () {
              var footer = unique(context('uni_task_center').drawer.querySelectorAll('.main-vmok-plugin-oc-pagination-wrapper'), '任务分页栏');
              var active = unique(footer.querySelectorAll('.main-vmok-plugin-page-turner__item--active'), '任务当前页码');
              var first = taskRows()[0];
              return exactText(active) === '1' && first && first.taskId !== beforeId;
            }, '任务列表回到第1页', 8000);
          }
        }
        if (waitForRecent) {
          try {
            await waitFor(() => taskRows().some(row => row.taskId && Object.hasOwn(hits, row.name)),
              '新追投任务进入调控列表', 20000);
          } catch (error) {
            if (error.message !== '等待超时：新追投任务进入调控列表') throw error;
          }
        }
        var page = 0;
        var canContinue = true;
        while (page < 20 && canContinue) {
          page++;
          taskRows().forEach(function (row) {
            if (Object.prototype.hasOwnProperty.call(hits, row.name)) hits[row.name].push(row);
          });
          var drawer = context('uni_task_center').drawer;
          var footers = Array.from(drawer.querySelectorAll('.main-vmok-plugin-oc-pagination-wrapper')).filter(visible);
          if (footers.length > 1) throw new Error('任务分页栏出现多个，无法安全核查');
          if (footers.length === 0) break;
          var nexts = Array.from(footers[0].querySelectorAll('li.main-vmok-plugin-page-turner__item'))
            .filter(function (el) { return !!el.querySelector('.main-vmok-plugin-page-turner__next-icon'); });
          if (nexts.length !== 1 || nexts[0].className.includes('disabled') ||
              nexts[0].getAttribute('aria-disabled') === 'true') break;
          var firstBefore = taskRows()[0] && taskRows()[0].taskId;
          await safeClick(nexts[0], '任务列表下一页', true);
          await waitFor(function () {
            var first = taskRows()[0];
            return first && first.taskId !== firstBefore;
          }, '任务列表翻页', 8000);
          if (page === 20) canContinue = false;
        }
        return { hits, incompleteScan: !canContinue };
      }

      async function verifyTasks(waitForRecent, taskIds) {
        await openTaskCenter();
        const expected = state.currentRun.groups;
        let scan = await scanChaseTasks(expected, waitForRecent);
        if (state.currentRun.orchestrationId && !scan.incompleteScan &&
            expected.some(g => !scan.hits[g.name].length) && await clearChaseStatusFilter()) {
          scan = await scanChaseTasks(expected, false);
        }
        const { hits, incompleteScan } = scan;
        expected.forEach(function (g) {
          var found = hits[g.name] || [];
          if (taskIds?.has(g.name) && (found.length !== 1 || found[0].taskId !== taskIds.get(g.name))) {
            g.status = 'original_task_not_matched';
            g.actual = null;
            return;
          }
          if (found.length !== 1) {
            g.status = found.length > 1 ? 'possible_duplicate' : 'not_found';
            g.taskId = found[0] ? found[0].taskId : '';
          } else {
            var row = found[0];
            g.taskId = row.taskId;
            g.status = chaseTaskMatches(g, row, state.config.planKind) ? 'verified' : 'mismatch';
            g.actual = { count: row.count, budget: row.budget, hours: row.hours, state: row.state };
          }
        });
        saveJournal();
        if (incompleteScan) {
          state.currentRun.verifyIncomplete = true;
          state.currentRun.stopReason += '；任务列表扫描达到20页，重复任务检查不完整';
          addLog('任务列表扫描达到20页，重复任务检查不完整');
        }
        var verified = expected.filter(function (g) { return g.status === 'verified'; }).length;
        addLog('调控→素材追投核查：' + verified + '/' + expected.length + '组数据完全匹配');
        return !incompleteScan && verified === expected.length;
      }

      function validateConfig(overviewMode) {
        var cfg = state.config;
        var current = overviewMode ? null : context('creative');
        if (!cfg.accountId || (!overviewMode && !cfg.planId)) throw new Error('请先锁定当前计划');
        if (current && current.planKind !== cfg.planKind) throw new Error('锁定计划类型与页面不一致');
        if (!Number.isInteger(cfg.budget) || cfg.budget < MIN_BUDGET || cfg.budget > MAX_BUDGET) {
          throw new Error('单组预算须为100–500元整数');
        }
        if (cfg.planKind !== 'live' && (!Number.isFinite(cfg.hours) || cfg.hours < 0.5 || cfg.hours > MAX_HOURS)) {
          throw new Error('调控时长须为0.5–24小时');
        }
        var maxAllowedGroups = cfg.planKind === 'live' ? MAX_LIVE_GROUPS : MAX_PRODUCT_GROUPS;
        if (!Number.isInteger(cfg.maxGroups) || cfg.maxGroups < 1 || cfg.maxGroups > maxAllowedGroups) {
          throw new Error('本轮组数须为1–' + maxAllowedGroups + '组');
        }
        var groupSize = cfg.mode === 'roi' ? cfg.roiGroupSize : cfg.dateGroupSize;
        if (!Number.isInteger(groupSize) || groupSize < 1 || groupSize > 20) {
          throw new Error('单组视频数量须为1–20条整数');
        }
        if (cfg.planKind === 'live' || cfg.mode === 'date') {
          if (!Number.isInteger(cfg.tailMin) || cfg.tailMin < 1 || cfg.tailMin > groupSize) {
            throw new Error('最终页/停止点尾组最低数量须为1–' + groupSize + '条整数，不得大于每组数量');
          }
        }
        if (cfg.planKind === 'live') {
          if (!['直播间成交', '综合营销ROI'].includes(cfg.liveGoal)) throw new Error('直播优化目标无法识别');
          if (!['不限', '男', '女'].includes(cfg.liveGender)) throw new Error('直播性别定向无法识别');
          if (cfg.liveGoal === '直播间成交' && (!Number.isFinite(cfg.bid) || cfg.bid <= 0 || cfg.bid > 1000)) {
            throw new Error('直播“我的出价”须为0–1000元之间的正数');
          }
          if (cfg.liveGoal === '综合营销ROI' &&
              (!Number.isFinite(Number(cfg.liveRoiTarget)) || Number(cfg.liveRoiTarget) <= 0 || Number(cfg.liveRoiTarget) > 1000)) {
            throw new Error('直播综合营销ROI目标须为0–1000之间的正数');
          }
          if (cfg.mode === 'roi' && cfg.roiStrategy !== 'strict') {
            throw new Error('直播 ROI 追投只支持严格筛选达标素材');
          }
        }
        if (cfg.mode === 'roi') {
          if (cfg.planKind === 'live') {
            var today = new Date();
            var localDay = [today.getFullYear(), String(today.getMonth() + 1).padStart(2, '0'),
              String(today.getDate()).padStart(2, '0')].join('-');
            if (new URL(location.href).searchParams.get('dateRange') !== localDay + ',' + localDay) {
              throw new Error('直播 ROI 模式须将千川数据日期设为系统当天：' + localDay);
            }
          }
          if (!Number.isFinite(cfg.roiThreshold) || cfg.roiThreshold < 0 || cfg.roiThreshold > 1000) {
            throw new Error('ROI 阈值须为0–1000之间的数值');
          }
          if (!['whole_group', 'strict'].includes(cfg.roiStrategy)) throw new Error('ROI 追投策略无法识别');
        }
        if (cfg.mode === 'date') {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(cfg.startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(cfg.endDate) ||
              cfg.startDate > cfg.endDate) {
            throw new Error('请填写有效的创建日期区间，起始日期不能晚于结束日期');
          }
        }
      }

      function readFormSnapshot() {
        var get = function (id) {
          var el = shadow.getElementById(id);
          if (!el) throw new Error('操作面板缺少输入项：' + id);
          return el;
        };
        var cfg = state.config;
        cfg.budget = Number(get('budget').value);
        if (cfg.planKind === 'live' || cfg.mode === 'date') cfg.tailMin = Number(get('tail-min').value);
        if (cfg.planKind === 'live') {
          cfg.liveGoal = get('live-goal').value;
          cfg.liveGender = get('live-gender').value;
          if (cfg.liveGoal === '直播间成交') cfg.bid = Number(get('bid').value);
          else cfg.liveRoiTarget = get('live-roi-target').value.trim();
          cfg.skipControlling = get('skip-controlling').checked;
        } else cfg.hours = Number(get('hours').value);
        cfg.maxGroups = Number(get('max-groups').value);
        if (cfg.mode === 'roi') {
          cfg.roiGroupSize = Number(get('group-size').value);
          cfg.roiThreshold = get('roi-threshold').value.trim() === '' ? NaN : Number(get('roi-threshold').value);
          cfg.roiStrategy = cfg.planKind === 'live' ? 'strict' : get('roi-strategy').value;
          if (cfg.roiStrategy === 'whole_group') cfg.dashPolicy = get('dash-policy').value;
        }
        if (cfg.mode === 'date') {
          cfg.dateGroupSize = Number(get('group-size').value);
          cfg.startDate = get('start-date').value;
          cfg.endDate = get('end-date').value;
        }
      }

      function makeReport(run) {
        var groups = run.groups;
        var verified = groups.filter(function (g) { return g.status === 'verified'; });
        var abnormal = groups.filter(function (g) {
          return g.status !== 'verified' && !(run.status === 'submitted' && g.status === 'ui_success');
        });
        var uiSuccess = groups.filter(function (g, index) {
          return g.uiSuccess || ['ui_success', 'verified', 'mismatch', 'possible_duplicate'].includes(g.status) ||
            (run.logs || []).some(function (line) {
              return line.includes('第' + (index + 1) + '组：页面显示操作成功');
            });
        });
        return [
          run.accountName + ' → ' + run.planName,
          '模式：' + (run.mode === 'roi' ? (run.roiLabel || '综合营销ROI') + '降序' : '创建日期降序'),
          '计划类型：' + (run.planKind === 'live' ? '推直播间' : '商品自选') +
            (run.planKind === 'live' ? '；控成本追投；优化目标' + run.liveGoal + '；' +
              (run.liveGoal === '直播间成交' ? '我的出价' + run.bid + '元' : '综合营销ROI目标' + run.liveRoiTarget) +
              '；定向性别' + run.liveGender + '；' +
              (run.skipControlling ? '跳过调控中素材' : '不跳过调控中素材') : ''),
          '设置：每组' + (run.groupSize || (run.mode === 'roi' ? 10 : 20)) + '条' +
            (run.mode === 'roi' ? '；ROI≥' + (run.roiThreshold == null ? 1 : run.roiThreshold) +
              '；' + (run.roiStrategy === 'strict' ? '严格只追投达标素材' : '跨阈值整组提交后停止') :
              (run.startDate && run.endDate ? '；创建日期' + run.startDate + '至' + run.endDate + '（含两端）' : '')) +
            (run.tailMin != null ? '；最终页/停止点尾组至少' + run.tailMin + '条' : ''),
          '确认成功组数：' + verified.length + '；页面显示成功组数：' + uiSuccess.length,
          '任务核查状态：' + (run.status === 'submitted' ? '已提交，跳过任务列表核查' : run.verifyDeferred ? '追投中途停止，未自动离开素材页；可手动点击“只重新核查未核清任务（不提交）”' :
            (run.status === 'verified' ? '已统一核查' :
              (groups.length ? '已核查，仍有任务待确认' : '本轮未创建任务'))),
          '每组实际素材数量：' + groups.map(function (g) { return g.count + '条（' + g.status + '）'; }).join('、'),
          '平台过滤未追投素材：' + (groups.flatMap(function (g) { return g.platformSkippedIds || []; }).join('、') || '无'),
          '明确失败后自动重试的组数：' + groups.filter(function (g) { return g.submitAttempts === 2; }).length + '；每组最多重试一次',
          '确认追投素材总数：' + verified.reduce(function (n, g) { return n + g.count; }, 0),
          '确认调控日预算：' + verified.reduce(function (n, g) { return n + g.budget; }, 0) + '元',
          '停止位置和原因：' + run.stopReason,
          '未执行计划：无（本轮仅锁定一条计划）',
          '重复任务、提交异常或风控：' + (abnormal.length ?
            abnormal.map(function (g) {
              var actual = g.actual ? '，任务列表为' + g.actual.count + '条/' + g.actual.budget +
                '元/' + (run.planKind === 'live' ? '' : g.actual.hours + '小时/') + g.actual.state : '';
              return g.name + ' ' + g.status + actual + (g.error ? ' ' + g.error : '');
            }).join('；') :
            (run.status === 'submitted' ? '提交阶段未记录异常，已跳过任务列表核查' :
              run.verifyIncomplete ? '任务列表未扫描完，重复情况未能排除' : '本轮已扫描任务中未发现；未检测到平台风控')),
          '任务 ID：' + groups.map(function (g) { return g.taskId || '未读取'; }).join('、')
        ].join('\n');
      }

      function liveOverview() {
        var url = new URL(location.href);
        if (url.pathname !== '/overall-prom' || !url.hash.includes('marGoal=2') ||
            url.searchParams.get('campaignType') !== '1' || url.searchParams.get('uniTab') !== 'ad') {
          throw new Error('批量入口仅在“乘方→直播→在投计划”总览页使用');
        }
        return readAndroidAccount(url);
      }

      async function scanLivePlans() {
        await dismissKnownPromo();
        var account = liveOverview();
        var plans = [];
        var skipped = [];
        var seen = new Set();
        for (var page = 1; page <= 300; page++) {
          var footer = unique(document.querySelectorAll('[class*="paginationContainer"]'), '直播计划分页栏');
          var active = unique(footer.querySelectorAll('.aurora-qc-pagination-item-active'), '直播计划页码');
          if (Number(exactText(active)) !== page) throw new Error('直播计划页码与扫描进度不一致');
          var rows = Array.from(document.querySelectorAll('tr[data-row-key]')).filter(visible).filter(function (tr) {
            return !!tr.querySelector('[id^="ad-name-"]');
          });
          if (!rows.length) throw new Error('直播计划列表没有可读取的计划行');
          rows.forEach(function (tr) {
            var id = tr.getAttribute('data-row-key');
            var cells = Array.from(tr.querySelectorAll(':scope > td'));
            if (!/^\d+$/.test(id || '') || cells.length < 3 || seen.has(id)) throw new Error('直播计划 ID 或行数据异常');
            seen.add(id);
            var heading = cells[1].querySelector('#ad-name-' + id);
            if (!heading || !exactText(heading).includes('直播大屏')) throw new Error('计划 ' + id + ' 不是直播大屏计划');
            var lines = (heading.innerText || '').split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
            var name = lines[1] || '';
            if (!name || name === '素材') throw new Error('无法读取直播计划名称：' + id);
            var status = exactText(cells[2]);
            if (status.split(' ').includes('投放中')) plans.push({ id: id, name: name });
            else skipped.push({ id: id, name: name, reason: '状态不是投放中：' + status });
          });
          var next = unique(footer.querySelectorAll('li.aurora-qc-pagination-next'), '直播计划下一页');
          if (next.className.includes('disabled') || next.getAttribute('aria-disabled') === 'true') {
            return { account: account, plans: plans, skipped: skipped };
          }
          var button = unique(next.querySelectorAll('button'), '直播计划下一页按钮');
          await safeClick(button, '直播计划下一页');
          await waitFor(function () {
            var f = unique(document.querySelectorAll('[class*="paginationContainer"]'), '直播计划分页栏');
            var a = unique(f.querySelectorAll('.aurora-qc-pagination-item-active'), '直播计划页码');
            return Number(exactText(a)) === page + 1;
          }, '直播计划翻页', 10000);
        }
        throw new Error('直播计划列表超过300页，已停止');
      }

      function livePlanUrl(planId) {
        var url = new URL(location.href);
        url.pathname = '/overall-prom/detail';
        url.searchParams.set('adId', planId);
        url.hash = '?marGoal=2&page=1&pageSize=10&sortType=desc&uniVideoTab=2&adDetailTab=creative';
        return url.toString();
      }

      async function startLiveBatch() {
        if (state.busy) return;
        state.busy = true;
        state.stopRequested = false;
        state.report = '';
        render();
        try {
          readFormSnapshot();
          var result = await scanLivePlans();
          state.config.planKind = 'live';
          state.config.accountId = result.account.accountId;
          state.config.accountName = result.account.accountName;
          state.config.planId = '';
          state.config.planName = '';
          validateConfig(true);
          if (!result.plans.length) throw new Error('本账户没有投放中的直播计划');
          if (state.batch && ['navigating', 'running', 'needs_review'].includes(state.batch.status)) {
            throw new Error('已有未完成的直播批量任务，请先人工核对');
          }
          state.batch = {
            status: 'navigating', account: result.account, plans: result.plans,
            skipped: result.skipped, index: 0, reports: [], config: Object.assign({}, state.config),
            startedAt: new Date().toISOString()
          };
          saveBatch();
          location.assign(livePlanUrl(result.plans[0].id));
        } catch (error) { setPhase('直播批量开始失败：' + error.message); }
        finally { state.busy = false; render(); }
      }

      function advanceLiveBatch(run) {
        var batch = state.batch;
        if (!batch || batch.status !== 'running') return;
        var target = batch.plans[batch.index];
        if (!target || !run || run.planId !== target.id || run.accountId !== batch.account.accountId) {
          batch.status = 'needs_review';
          saveBatch();
          setPhase('批量中断：计划身份或提交记录不一致');
          return;
        }
        batch.reports.push(makeReport(run));
        if (!['verified', 'stopped_without_submit'].includes(run.status)) {
          batch.status = 'needs_review';
          saveBatch();
          state.report = batch.reports.join('\n\n') + '\n\n未执行计划：' +
            batch.plans.slice(batch.index + 1).map(function (p) { return p.name + '（' + p.id + '）：前一计划结果待核对'; }).concat(
              batch.skipped.map(function (p) { return p.name + '（' + p.id + '）：' + p.reason; })
            ).join('；');
          setPhase('批量中断：当前计划须人工核对，后续计划未执行');
          return;
        }
        batch.index++;
        if (batch.index >= batch.plans.length) {
          batch.status = 'complete';
          saveBatch();
          state.report = batch.reports.join('\n\n') + '\n\n账户批量完成。未执行计划：' +
            (batch.skipped.length ? batch.skipped.map(function (p) { return p.name + '：' + p.reason; }).join('；') : '无');
          setPhase('全部在投直播计划处理完毕');
          return;
        }
        batch.status = 'navigating';
        saveBatch();
        location.assign(livePlanUrl(batch.plans[batch.index].id));
      }

      async function resumeLiveBatch() {
        var batch = state.batch;
        if (!batch) return;
        if (batch.status === 'running') {
          setPhase('批量流程因页面刷新中断，请人工核对当前计划，禁止自动重提');
          return;
        }
        if (batch.status !== 'navigating') return;
        var target = batch.plans[batch.index];
        if (!target || new URL(location.href).searchParams.get('adId') !== target.id) return;
        try {
          await dismissKnownPromo();
          var current = await waitFor(function () {
            try { return context('creative', true); } catch (_) { return null; }
          }, '批量计划素材页', 15000);
          if (current.accountId !== batch.account.accountId || current.planId !== target.id ||
              current.planName !== target.name || current.planKind !== 'live') {
            throw new Error('批量计划账户、名称或 ID 不匹配');
          }
          state.config = Object.assign({}, batch.config, {
            accountId: current.accountId, accountName: current.accountName,
            planId: current.planId, planName: current.planName, planKind: 'live'
          });
          batch.status = 'running';
          saveBatch();
          render();
          state.batchRunActive = true;
          await start();
          state.batchRunActive = false;
        } catch (error) {
          state.batchRunActive = false;
          batch.status = 'needs_review';
          saveBatch();
          setPhase('批量中断：' + error.message);
        }
      }

      async function recheckPending(target = null) {
        if (state.busy) return;
        state.busy = true;
        state.stopRequested = false;
        state.report = '';
        render();
        try {
          await dismissKnownPromo();
          var current = context(null, true);
          if (target && (target.accountId !== current.accountId || target.planId !== current.planId ||
              !target.orchestrationId || !target.runId)) throw new Error('断点追投的账户、计划或轮次不匹配');
          var pending = journal.runs.filter(function (run) {
            return run.accountId === current.accountId && run.planId === current.planId &&
              (target ? run.id === target.runId && run.orchestrationId === target.orchestrationId &&
                run.status === 'needs_review' && !run.manuallyClosed && !run.executionError && !run.incomplete && run.groups.length > 0
                : run.groups.some(g => g.status !== 'verified'));
          });
          if (!pending.length) throw new Error('当前计划没有待核查的脚本提交记录');
          state.config.accountId = current.accountId;
          state.config.accountName = current.accountName;
          state.config.planId = current.planId;
          state.config.planName = current.planName;
          state.config.planKind = current.planKind;
          const point = chaseCheckpoint(state.config);
          if (target && (point || pending.length !== 1)) throw new Error('当前还有续跑记录，无法直接结束这轮追投');
          const run = target ? pending[0] : pending.find(item => item.id === point?.runId) || pending[pending.length - 1];
          state.currentRun = run;
          setPhase('只重新核查调控任务，不提交素材');
          run.verifyIncomplete = false;
          const taskIds = target ? new Map(run.groups.filter(g => target.verifyOriginalTaskIds ||
            (g.taskId && ['mismatch', 'verified', 'original_task_not_matched'].includes(g.status)))
            .map(g => [g.name, g.taskId])) : undefined;
          var allGood = await verifyTasks(false, taskIds);
          if (!run.verifyIncomplete) {
            run.groups.forEach(group => {
              if (group.status === 'verified' && !group.uiSuccess) {
                group.uiSuccess = true;
                group.recovered = true;
              }
            });
          }
          run.verifyDeferred = false;
          run.status = allGood ? 'verified' : 'needs_review';
          saveJournal();
          state.report = makeReport(run);
          setPhase(allGood ? '核查完成；未新增追投任务' : '核查未通过；未新增追投任务');
          if (target && !allGood) {
            const zero = productChaseZeroVideoTasks(run);
            throw new Error(zero.length ? zero.join('，') + '，仍待平台同步，请从断点继续核查' :
              '原追投任务的 ID、名称、素材数、预算、时长或状态仍未全部匹配');
          }
          return autoRunSummary(run);
        } catch (error) {
          if (state.currentRun) state.report = makeReport(state.currentRun);
          setPhase('重新核查停止：' + error.message);
          if (target) throw error;
        } finally {
          state.busy = false;
          state.currentRun = null;
          render();
        }
      }

      function refreshUnreadyLivePage(run, error) {
        if (error.code !== 'LIVE_DATA_NOT_READY' || run.planKind !== 'live' || state.stopRequested) return false;
        if (run.groups.some(function (group) { return !group.uiSuccess; })) return false;
        var current = context('creative');
        var page = pageNumber(current.drawer);
        var checked = Array.from(current.drawer.querySelectorAll('tbody input[type="checkbox"]'))
          .some(function (input) { return input.checked; });
        if (selectedCount(current.drawer) !== 0 || checked) return false;
        var attempts = run.refreshAttemptsByPage || {};
        var total = Object.keys(attempts).reduce(function (sum, key) { return sum + attempts[key]; }, 0);
        if ((attempts[page] || 0) >= 1 || total >= 3) return false;
        if (state.batchRunActive && (!state.batch || state.batch.status !== 'running')) return false;
        var tabToken = run.id + '-' + Date.now() + '-' + Math.random().toString(36).slice(2);
        try { sessionStorage.setItem(REFRESH_TAB_KEY, tabToken); }
        catch (_) { return false; }
        attempts[page] = (attempts[page] || 0) + 1;
        run.refreshAttemptsByPage = attempts;
        run.status = 'refreshing';
        run.stopReason = '第' + page + '页数据未就绪，正在刷新并返回原素材页';
        saveJournal();
        GM_setValue(REFRESH_KEY, {
          runId: run.id, accountId: run.accountId, planId: run.planId, planName: run.planName,
          page: page, url: location.href, config: Object.assign({}, state.config),
          viewport: Object.assign({}, state.viewportLock), tabToken: tabToken,
          batch: !!state.batchRunActive, createdAt: Date.now()
        });
        if (state.batchRunActive) {
          state.batch.status = 'refreshing';
          saveBatch();
        }
        state.refreshing = true;
        addLog('第' + page + '页 ROI/追投状态未就绪；已保存本轮' + run.groups.length +
          '组提交记录，刷新后返回该页自动继续（本页第' + attempts[page] + '次）');
        setPhase('刷新千川页面并恢复第' + page + '页');
        location.reload();
        return true;
      }

      async function resumeAfterDataRefresh(checkpoint) {
        var run = journal.runs.find(function (item) { return item.id === checkpoint.runId; });
        try {
          if (run?.manuallyClosed) throw new Error('本轮已手动结束，不能自动恢复');
          if (!run || run.status !== 'refreshing' || Date.now() - checkpoint.createdAt > 5 * 60 * 1000 ||
              !Number.isInteger(checkpoint.page) || checkpoint.page < 1 || checkpoint.page > 300) {
            throw new Error('刷新恢复记录已失效');
          }
          var savedUrl = new URL(checkpoint.url);
          var currentUrl = new URL(location.href);
          if (currentUrl.origin !== savedUrl.origin || currentUrl.pathname !== savedUrl.pathname ||
              currentUrl.searchParams.get('aavid') !== checkpoint.accountId ||
              currentUrl.searchParams.get('adId') !== checkpoint.planId ||
              currentUrl.searchParams.get('dateRange') !== savedUrl.searchParams.get('dateRange')) {
            throw new Error('刷新后网址的账户、计划或数据日期已改变');
          }
          if (!checkpoint.viewport) throw new Error('刷新前窗口尺寸记录缺失');
          state.viewportLock = checkpoint.viewport;
          if (viewportChanged()) throw new Error('刷新后浏览器窗口、屏幕分辨率或缩放比例已改变');
          state.config = Object.assign({}, checkpoint.config);
          state.currentRun = run;
          state.logs = (run.logs || []).slice(-60);
          state.busy = true;
          state.stopRequested = false;
          setPhase('刷新后恢复原直播计划素材页');
          await dismissKnownPromo();
          var current = await waitFor(function () {
            try { return context(null, true); } catch (_) { return null; }
          }, '刷新后的直播计划详情', 30000);
          if (current.accountId !== checkpoint.accountId || current.planId !== checkpoint.planId ||
              current.planName !== checkpoint.planName || current.planKind !== 'live') {
            throw new Error('刷新后的账户或直播计划与原运行不一致');
          }
          var creativeTab = unique(current.drawer.querySelectorAll('[id$="-tab-creative"]'), '直播素材标签');
          if (creativeTab.getAttribute('aria-selected') !== 'true') await safeClick(creativeTab, '返回素材标签');
          current = context(null, true);
          var videoTab = unique(Array.from(current.drawer.querySelectorAll('.main-vmok-plugin-oc-radio-group-item'))
            .filter(function (el) { return exactText(el) === '视频'; }), '直播视频标签');
          if (!videoTab.className.includes('--checked')) await safeClick(videoTab, '返回视频素材');
          await waitFor(function () {
            try { return context('creative', true); } catch (_) { return null; }
          }, '刷新后的直播视频素材页', 15000);
          validateConfig();
          await ensureSourceFilter();
          await ensurePageSize(100);
          await ensureSort(state.config.mode === 'roi' ? '综合营销ROI' : '创建时间');
          var page = pageNumber(context('creative').drawer);
          if (page > checkpoint.page) {
            var footer = materialPagination(context('creative').drawer);
            var first = unique(Array.from(footer.querySelectorAll('li.main-vmok-plugin-page-turner__item'))
              .filter(function (el) { return exactText(el) === '1'; }), '素材第1页');
            await safeClick(first, '返回素材第1页');
            await waitFor(function () { return pageNumber(context('creative').drawer) === 1; }, '返回素材第1页', 10000);
            page = 1;
          }
          while (page < checkpoint.page) {
            if (!await nextPage()) throw new Error('无法返回刷新前的第' + checkpoint.page + '页');
            page = pageNumber(context('creative').drawer);
          }
          if (page !== checkpoint.page) throw new Error('刷新后素材页码与原运行不一致');
          var ready = await waitForLiveStatusPage();
          if (selectedCount(ready.drawer) !== 0 || ready.rows.some(function (item) { return item.check.checked; })) {
            throw new Error('刷新后素材页存在勾选，禁止自动继续');
          }
          if (run.groups.some(function (group) { return !group.uiSuccess; })) {
            throw new Error('本轮有提交结果不明的组，禁止自动继续');
          }
          assertViewport();
          if (state.stopRequested) throw new Error(state.stopMessage);
          GM_setValue(REFRESH_KEY, null);
          sessionStorage.removeItem(REFRESH_TAB_KEY);
          run.status = 'running';
          run.stopReason = '';
          saveJournal();
          if (checkpoint.batch) {
            if (!state.batch || state.batch.status !== 'refreshing') throw new Error('直播批量记录无法匹配刷新恢复');
            state.batch.status = 'running';
            saveBatch();
          }
          addLog('已返回第' + page + '页并确认数据就绪；沿用本轮已提交素材 ID 自动继续');
          state.busy = false;
          state.viewportLock = null;
          state.currentRun = null;
          state.resumeRun = run;
          state.batchRunActive = !!checkpoint.batch;
          render();
          await start();
          if (!state.refreshing && run.status === 'running') {
            throw new Error('刷新后自动继续未完成，已停止本轮');
          }
          state.batchRunActive = false;
        } catch (error) {
          GM_setValue(REFRESH_KEY, null);
          sessionStorage.removeItem(REFRESH_TAB_KEY);
          if (run) {
            run.status = 'needs_review';
            run.verifyDeferred = run.groups.length > 0;
            run.stopReason = '刷新后恢复失败：' + error.message;
            saveJournal();
            state.report = makeReport(run);
          }
          if (checkpoint.batch && state.batch) {
            state.batch.status = 'needs_review';
            saveBatch();
          }
          setPhase('刷新恢复停止：' + error.message);
        } finally {
          if (!state.refreshing) {
            state.busy = false;
            state.viewportLock = null;
            state.resumeRun = null;
            state.batchRunActive = false;
            render();
          }
        }
      }

      const CHASE_CONTINUE_PREFIX = 'qc-chase-continue-v1-';

      function chaseContinueKey(cfg) {
        return cfg.accountId && cfg.planId ? CHASE_CONTINUE_PREFIX + cfg.accountId + ':' + cfg.planId : '';
      }

      function chaseCheckpoint(cfg = state.config) {
        try { return JSON.parse(sessionStorage.getItem(chaseContinueKey(cfg)) || 'null'); }
        catch (_) { return null; }
      }

      function setChaseCheckpoint(cfg, value) {
        const key = chaseContinueKey(cfg);
        if (value) sessionStorage.setItem(key, JSON.stringify(value));
        else sessionStorage.removeItem(key);
      }

      function rememberChasePage(page, wanted) {
        const point = chaseCheckpoint();
        if (!point || point.runId !== state.currentRun?.id) throw new Error('本轮进度未能读取，禁止提交');
        if (!wanted && page === point.page) return;
        setChaseCheckpoint(state.config, {...point, page, selected: wanted || []});
      }

      function consumedChaseIds(run) {
        return new Set(run.groups.filter(g => g.uiSuccess).flatMap(g => [...g.ids, ...(g.platformSkippedIds || [])]));
      }

      async function clearChaseResumeSelection(checkpoint, drawer) {
        if (!selectedCount(drawer)) return;
        const page = pageNumber(drawer), selection = materialSelection(drawer);
        if (page !== checkpoint.page || selection.count !== selection.ids.length ||
            selection.ids.some(id => !checkpoint.selected.includes(id))) {
          throw new Error('页面存在无法确认来源的勾选，请先手动取消勾选');
        }
        await clearAttemptSelection(checkpoint.selected, page);
      }

      async function restoreChasePage(target) {
        let drawer = context('creative').drawer;
        const current = pageNumber(drawer);
        if (current > target) {
          const footer = materialPagination(drawer);
          const first = unique(Array.from(footer.querySelectorAll('li.main-vmok-plugin-page-turner__item'))
            .filter(el => exactText(el) === '1'), '素材第 1 页');
          await safeClick(first, '返回素材第 1 页');
          await waitFor(() => pageNumber(context('creative').drawer) === 1, '返回素材第 1 页', 10000);
        }
        while (pageNumber(context('creative').drawer) < target) {
          if (!await nextPage()) throw new Error('无法返回本轮中断的第 ' + target + ' 页');
        }
      }

      async function closePausedRun() {
        if (state.busy) return;
        const point = chaseCheckpoint();
        if (!point) return;
        try {
          const run = journal.runs.find(item => item.id === point.runId);
          const pending = run ? run.groups.filter(group =>
            group.status !== 'prepared' && group.status !== 'verified') : [];
          const warning = !run ? '\n本轮日志缺失，历史提交结果无法确认，请到平台核对。' :
            pending.length ? '\n还有 ' + pending.length + ' 组待核查，记录会保留，可稍后点击“只重新核查未核清任务”。' : '';
          if (!window.confirm('结束本轮？只结束脚本续跑，平台已提交的追投任务继续保留。' + warning)) return;
          state.busy = true;
          state.stopRequested = false;
          if (run) {
            run.manuallyClosed = true;
            run.closedAt = new Date().toISOString();
            run.verifyDeferred = pending.length > 0;
            run.status = pending.length ? 'needs_review' :
              (run.groups.some(group => group.status === 'verified') ? 'verified' : 'stopped_without_submit');
            saveJournal();
            state.report = makeReport(run);
          }
          const refresh = GM_getValue(REFRESH_KEY, null);
          if (refresh?.runId === point.runId) {
            GM_setValue(REFRESH_KEY, null);
            sessionStorage.removeItem(REFRESH_TAB_KEY);
          }
          const batch = state.batch;
          if (batch?.account?.accountId === state.config.accountId &&
              batch.plans?.[batch.index]?.id === state.config.planId) {
            batch.status = 'cancelled';
            saveBatch();
            state.batchRunActive = false;
          }
          setChaseCheckpoint(state.config, null);
          state.resumeRun = null;
          state.currentRun = null;
          state.refreshing = false;
          let selectionHint = '';
          if (point.selected?.length) {
            try {
              const {drawer} = context(null);
              if (selectedCount(drawer)) {
                context('creative');
                if (point.dateRange !== new URL(location.href).searchParams.get('dateRange') ||
                    Array.from(document.querySelectorAll('.assist-task-modal')).some(visible)) {
                  throw new Error('素材日期已变化或追投弹窗仍打开');
                }
                await clearChaseResumeSelection(point, drawer);
              }
            } catch (error) {
              selectionHint = '；如有旧勾选，请手动取消后再开始';
              addLog('未能清理本轮遗留勾选：' + error.message);
            }
          }
          addLog('用户已结束本轮；历史任务和核查记录保留，未新增或取消平台任务');
          setPhase('已结束本轮，可以重新设置追投参数' + selectionHint +
            (pending.length ? '；' + pending.length + ' 组待核查记录已保留' : !run ? '；历史提交请到平台核对' : ''));
        } catch (error) { setPhase('结束本轮失败：' + error.message); }
        finally {
          if (state.busy) {
            state.busy = false;
            render();
          }
        }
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
          try { materialTable(drawer); return 'rows'; } catch (_) { /* 等待完整表格，或确认当前表为空 */ }
            const tables = Array.from(drawer.querySelectorAll('.main-vmok-plugin-table__container')).filter(table => {
              if (!visible(table)) return false;
              const labels = Array.from(table.querySelectorAll('thead th')).map(exactText);
              return labels.includes('视频') && labels.includes(live ? '视频类型' : '素材类型');
            });
            if (tables.length === 1) {
              const [container] = tables;
              const rows = Array.from(container.querySelectorAll('tbody tr')).filter(visible);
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

      async function start(manualResume = false, orchestrationId = '') {
        if (state.busy) return;
        try { if (manualResume !== true) readFormSnapshot(); } catch (error) { setPhase('开始前检查失败：' + error.message); return; }
        state.busy = true;
        state.stopRequested = false;
        state.stopMessage = '用户已请求停止';
        state.viewportLock = {
          width: window.innerWidth,
          height: window.innerHeight,
          visualHeight: window.visualViewport?.height || window.innerHeight,
          zoom: Number(window.visualViewport?.scale) || 1,
          ratio: window.devicePixelRatio,
          screenWidth: window.screen.width,
          screenHeight: window.screen.height,
          availableWidth: window.screen.availWidth,
          availableHeight: window.screen.availHeight
        };
        state.currentRun = null;
        state.report = '';
        render();
        try {
          await dismissKnownPromo();
          const point = chaseCheckpoint();
          if (manualResume === true) {
            const current = context('creative');
            if (!point || point.config.planKind !== current.planKind || point.config.planName !== current.planName ||
                point.config.accountName !== current.accountName ||
                point.dateRange !== new URL(location.href).searchParams.get('dateRange')) {
              throw new Error('请回到本轮原账户、计划、素材页和数据日期后继续');
            }
            const saved = journal.runs.find(item => item.id === point.runId &&
              item.accountId === current.accountId && item.planId === current.planId);
            if (!saved) throw new Error('本轮提交日志已缺失，无法安全继续');
            if (saved.manuallyClosed) throw new Error('本轮已手动结束，请重新开始');
            saved.groups = saved.groups.filter(group => group.status !== 'prepared');
            if (saved.groups.some(group => !group.uiSuccess || ['possible_duplicate', 'mismatch'].includes(group.status))) {
              throw new Error('本轮有提交结果未核实；请先点「只重新核查未核清任务」，核查通过后回素材页继续');
            }
            if (Array.from(document.querySelectorAll('.assist-task-modal')).some(visible)) {
              throw new Error('请先关闭千川追投弹窗，再继续本轮');
            }
            state.config = {...point.config};
            state.logs = (saved.logs || []).slice(-60);
            validateConfig();
            await clearChaseResumeSelection(point, current.drawer);
            state.resumeRun = saved;
            saved.status = 'running';
          } else if (point && !state.resumeRun) {
            throw new Error('本轮尚未结束，请使用「继续本轮」');
          }
          validateConfig();
          const materialDrawer = context('creative').drawer;
          if (selectedCount(materialDrawer) !== 0) throw new Error('页面已有勾选素材，请先取消后再继续');
          var cfg = state.config;
          var run = state.resumeRun || {
            id: 'run-' + Date.now(),
            accountId: cfg.accountId,
            accountName: cfg.accountName,
            planId: cfg.planId,
            planName: cfg.planName,
            planKind: cfg.planKind,
            bid: cfg.planKind === 'live' && cfg.liveGoal === '直播间成交' ? cfg.bid : null,
            liveRoiTarget: cfg.planKind === 'live' && cfg.liveGoal === '综合营销ROI' ? Number(cfg.liveRoiTarget) : null,
            liveGoal: cfg.planKind === 'live' ? cfg.liveGoal : null,
            liveGender: cfg.planKind === 'live' ? cfg.liveGender : null,
            skipControlling: cfg.planKind === 'live' ? cfg.skipControlling && !orchestrationId : false,
            mode: cfg.mode,
            groupSize: cfg.mode === 'roi' ? cfg.roiGroupSize : cfg.dateGroupSize,
            tailMin: cfg.planKind === 'live' || cfg.mode === 'date' ? cfg.tailMin : null,
            roiThreshold: cfg.mode === 'roi' ? cfg.roiThreshold : null,
            roiStrategy: cfg.mode === 'roi' ? cfg.roiStrategy : '',
            startDate: cfg.mode === 'date' ? cfg.startDate : '',
            endDate: cfg.mode === 'date' ? cfg.endDate : '',
            status: 'running',
            startedAt: new Date().toISOString(),
            groups: [],
            logs: [],
            stopReason: '',
            orchestrationId
          };
          state.currentRun = run;
          if (state.resumeRun) {
            if (run.accountId !== cfg.accountId || run.planId !== cfg.planId || run.status !== 'running' ||
                run.groups.some(function (group) { return !group.uiSuccess; })) {
              throw new Error('刷新后的本轮追投记录无法安全续跑');
            }
            state.resumeRun = null;
            addLog('刷新后恢复同一轮追投；已排除先前成功的' +
              run.groups.reduce(function (sum, group) { return sum + group.count; }, 0) + '条素材');
            run.executionError = false;
            run.incomplete = false;
            run.verifyDeferred = false;
          } else journal.runs.push(run);
          saveJournal();
          if (!point) setChaseCheckpoint(cfg, {runId: run.id, config: {...cfg}, page: null, selected: [],
            dateRange: new URL(location.href).searchParams.get('dateRange')});
          setPhase('设置素材筛选和排序');
          await ensureSourceFilter();
          if (run.orchestrationId && !run.groups.length && (!point || (!point.page && !point.selected?.length)) &&
              await waitForChaseMaterials() === 'empty') {
            run.status = 'stopped_without_submit';
            run.stopReason = '当前筛选下没有可追投素材';
            saveJournal();
            setChaseCheckpoint(cfg, null);
            state.report = makeReport(run);
            setPhase(run.stopReason);
            return;
          }
          await ensurePageSize(cfg.mode === 'roi' ? roiPageSize() : (cfg.planKind === 'live' ? 100 : 20));
          await ensureSort(cfg.mode === 'roi' ? '综合营销ROI' : '创建时间');
          if (manualResume === true && point.page) await restoreChasePage(point.page);
          rowsNow();
          delete run.productAttempt;
          setPhase('逐页追投');
          try {
            await retryOriginalChaseMaterials(run);
            run.stopReason = run.groups.some(group => group.uiSuccess && group.roiBoundary) ?
              '本轮已提交跨过 ROI 阈值的一组；只核查提交结果' :
              (cfg.mode === 'roi' ? await runRoi() : await runDate());
          } catch (error) {
            if (refreshUnreadyLivePage(run, error)) return;
            run.executionError = true;
            run.stopReason = error.message;
            addLog('执行停止：' + error.message);
          }
          if (androidChaseHasSubmissionReceipts(run)) {
            run.status = 'submitted';
            saveJournal();
            setChaseCheckpoint(cfg, null);
            state.report = makeReport(run);
            setPhase('已提交 ' + run.groups.length + ' 组，继续下一步');
            return;
          }
          if (!run.executionError && !run.incomplete) setChaseCheckpoint(cfg, null);
          if (run.executionError || run.incomplete) {
            run.status = 'needs_review';
            run.verifyDeferred = run.groups.length > 0;
            if (run.verifyDeferred) addLog('追投未正常结束；保留当前素材页，不自动进入调控核查。可手动只重新核查未核清任务');
          } else if (run.orchestrationId && run.groups.length) {
            run.status = 'needs_review';
            run.stopReason += '；有提交未收到成功提示，保留原记录';
          } else if (run.groups.length) {
            setPhase('统一核查调控→素材追投');
            try {
              var allGood = await verifyTasks(true);
              run.status = allGood ? 'verified' : 'needs_review';
            } catch (verifyError) {
              run.status = 'needs_review';
              run.stopReason += '；任务核查失败：' + verifyError.message;
              addLog('任务核查失败：' + verifyError.message);
            }
          } else {
            run.status = 'stopped_without_submit';
          }
          saveJournal();
          state.report = makeReport(run);
          setPhase(run.verifyDeferred ? '已停止；未自动核查，请查看报告' :
            (run.status === 'verified' ? '已完成并核查' : '已停止，请查看报告'));
        } catch (error) {
          if (state.currentRun) {
            state.currentRun.status = 'needs_review';
            state.currentRun.stopReason = error.message;
            saveJournal();
            state.report = makeReport(state.currentRun);
          }
          setPhase('已停止：' + error.message);
          addLog('安全停止：' + error.message);
        } finally {
          state.busy = false;
          state.viewportLock = null;
          state.resumeRun = null;
          render();
          if (state.batchRunActive && !state.refreshing) advanceLiveBatch(state.currentRun);
        }
      }

      function bindInput(id, key, parser) {
        var el = shadow.getElementById(id);
        if (!el) return;
        el.addEventListener('input', function () {
          state.config[key] = parser ? parser(el.value) : el.value;
        });
      }

      var host = document.createElement('div');
      host.id = 'qc-chase-helper-root-bundled';
      document.body.appendChild(host);
      var shadow = host.attachShadow({ mode: 'open' });

      function render() {
        var cfg = state.config;
        var status = state.phase;
        var oldBody = shadow.querySelector('.body');
        var bodyScrollTop = oldBody && oldBody.getClientRects().length ? oldBody.scrollTop : state.panelScrollTop;
        state.panelScrollTop = bodyScrollTop;
        var logs = state.logs.slice(-12).map(function (line) {
          return '<div class="logline">' + esc(line) + '</div>';
        }).join('');
        var html = [
          '<style>',
          ':host{all:initial;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Display","PingFang SC","Microsoft YaHei",sans-serif;color:#1d1d1f}',
          '*{box-sizing:border-box}',
          '.launcher{position:fixed;right:0;z-index:2147483645;width:34px;min-height:116px;writing-mode:vertical-rl;letter-spacing:2px;background:rgba(0,122,255,.95);color:#fff;border:1px solid rgba(255,255,255,.38);border-right:0;border-radius:13px 0 0 13px;padding:11px 7px;box-shadow:0 6px 20px rgba(0,72,158,.22);font-size:12px;font-weight:600;cursor:grab;touch-action:none;user-select:none;backdrop-filter:blur(12px)}',
          '.launcher:hover{background:#0066d6;width:38px}',
          '.panel{position:fixed;right:12px;top:12px;width:min(380px,calc(100vw - 24px));height:calc(100vh - 24px);max-height:calc(100dvh - 24px);overflow:hidden;flex-direction:column;z-index:2147483646;background:rgba(250,251,253,.97);border:1px solid rgba(200,208,220,.7);border-radius:18px;box-shadow:0 18px 48px rgba(28,41,62,.2),0 2px 8px rgba(28,41,62,.08);backdrop-filter:blur(18px);font-size:13px}',
          '.head{flex:none;display:flex;align-items:center;justify-content:space-between;min-height:58px;padding:12px 14px 12px 18px;color:#1d1d1f;background:rgba(255,255,255,.92);border-bottom:1px solid #e5e9ef}',
          '.head strong{font-size:15px;letter-spacing:.2px;font-weight:700}.head strong:before{content:"";display:inline-block;width:9px;height:9px;margin-right:9px;border-radius:50%;background:#007aff;box-shadow:0 0 0 4px #eaf3ff;vertical-align:1px}',
          '.head button{width:30px;height:30px;display:grid;place-items:center;color:#596272;background:#f0f2f5;border:0;border-radius:50%;font-size:21px;line-height:1;cursor:pointer}.head button:hover{background:#e3e7ed;color:#1d1d1f}',
          '.body{min-height:0;flex:1;overflow-y:auto;overscroll-behavior:contain;padding:14px 16px 18px;scrollbar-color:#c8d0db transparent;scrollbar-width:thin}',
          '.muted{color:#7c8595}.card{background:#fff;border:1px solid #e5e9ef;border-radius:13px;padding:11px 12px;margin-bottom:12px;line-height:1.55;overflow-wrap:anywhere;box-shadow:0 1px 3px rgba(24,44,72,.035)}',
          '.section{font-size:12px;font-weight:700;letter-spacing:.4px;color:#596273;margin:16px 0 8px}.tabs{display:flex;gap:3px;padding:3px;background:#ebeff4;border-radius:12px}.tabs button{flex:1}',
          'button{font-family:inherit;cursor:pointer;transition:background .16s,border-color .16s,box-shadow .16s}button:disabled{opacity:.5;cursor:not-allowed}',
          '.tab{border:0;background:transparent;border-radius:9px;padding:9px 7px;color:#687284}.tab.on{background:#fff;color:#0066d6;font-weight:700;box-shadow:0 1px 4px rgba(28,41,62,.12)}',
          '.grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:8px}.field{display:block;min-width:0;margin:7px 0;color:#505b6d;font-size:12px}',
          '.field input,.field select{display:block;width:100%;min-height:37px;margin-top:5px;border:1px solid #d6dde7;border-radius:10px;padding:8px 10px;background:#fff;color:#1d1d1f;font-size:13px;outline:none}.field input:focus,.field select:focus{border-color:#007aff;box-shadow:0 0 0 3px rgba(0,122,255,.12)}',
          '.row{display:flex;align-items:flex-start;gap:8px;margin:10px 0;line-height:1.45}.row input{margin:2px 0 0;accent-color:#007aff}',
          '.btn{border:1px solid #cbdcff;border-radius:10px;padding:9px 11px;color:#0066d6;background:#fff;font-weight:600}.btn:hover:not(:disabled){background:#edf5ff}.primary{background:#007aff;border-color:#007aff;color:#fff;flex:1}.primary:hover:not(:disabled){background:#0069df}.danger{border-color:#ffd4d1;color:#d33b32}.danger:hover:not(:disabled){background:#fff2f0}',
          '.buttons{display:flex;gap:8px;margin-top:12px}.status{padding:10px 11px;background:#eaf3ff;border:1px solid #d9eaff;border-radius:10px;color:#175aaf;font-weight:700;line-height:1.45}',
          '.log{height:110px;overflow:auto;background:#17202f;color:#dbe8fa;border-radius:11px;padding:9px 10px;font-family:Consolas,monospace;font-size:11px;line-height:1.55}',
          '.report{white-space:pre-wrap;background:#fff;border:1px solid #e5e9ef;border-radius:11px;padding:10px;max-height:190px;overflow:auto;line-height:1.5}',
          '.small{font-size:11px;line-height:1.48;color:#697386}.warn{color:#a14b0c}',
          '.panel{right:var(--qc-android-right,12px);top:var(--qc-android-top,12px);width:var(--qc-android-width,calc(100vw - 24px));height:var(--qc-android-height,calc(100dvh - 24px));max-height:var(--qc-android-height,calc(100dvh - 24px));transform:scale(var(--qc-android-scale,1));transform-origin:top right}.body{min-height:0;overscroll-behavior:contain}',
          '</style>',
          '<button class="launcher" id="launch" title="点击展开，拖动可调整位置" aria-label="展开千川追投助手" style="display:', state.open === false ? 'block' : 'none', ';top:', esc(state.launcherTop), '%">追投助手</button>',
          '<div class="panel" style="display:', state.open === false ? 'none' : 'flex', '">',
          '<div class="head"><strong>千川素材追投助手 v0.5.4</strong><button id="close" title="最小化" aria-label="最小化助手">−</button></div>',
          '<div class="body">',
          '<div class="card"><div class="muted">锁定账户 / ', cfg.planKind === 'live' ? '推直播间计划' : '商品自选计划', '</div>',
          '<strong>', esc(cfg.accountName || '尚未锁定'), '</strong><br>',
          esc(cfg.accountId || '账户 ID 待读取'), '<br>',
          '<strong>', esc(cfg.planName || '计划待读取'), '</strong><br>',
          esc(cfg.planId || '计划 ID 待读取'), '<br>',
          '<button class="btn" id="capture" style="margin-top:7px">锁定当前素材页计划</button></div>',
          cfg.planKind === 'live' && location.pathname === '/overall-prom' ?
            '<div class="card"><strong>账户内全部在投直播计划</strong><div class="small">逐条处理账户内全部在投直播计划。每计划独立计组数；异常时停止批量流程。</div><button class="btn primary" id="batch-start" style="width:100%;margin-top:7px">' +
            '开始全部在投直播计划追投' + '</button></div>' : '',
          state.batch && state.batch.status !== 'complete' ?
            '<div class="card"><strong>直播批量进度：</strong>' + esc(state.batch.status) + '，第' +
            esc((state.batch.index || 0) + 1) + '/' + esc(state.batch.plans.length) + '条计划。' +
            '<div class="small warn">中断后请先核对调控任务。结束记录仅停止自动续跑。</div>' +
            '<button class="btn danger" id="batch-reset">结束未完成批量流程</button></div>' : '',
          '<div class="section">执行逻辑</div><div class="tabs">',
          '<button class="tab ', cfg.mode === 'roi' ? 'on' : '', '" id="mode-roi">按 ROI 追投</button>',
          '<button class="tab ', cfg.mode === 'date' ? 'on' : '', '" id="mode-date">按创建日期追投</button></div>',
          '<div class="card" style="margin-top:9px">',
          cfg.mode === 'roi' ?
            ((cfg.planKind === 'live' ? '直播视频' : '自选投放素材') + ' · 综合营销 ROI 降序（优先1小时净成交，兼容旧列） · ' + roiPageSize() + ' 条/页。' +
              (cfg.roiStrategy === 'strict' ? '只选 ROI≥' + cfg.roiThreshold + ' 的素材；尾组达到' + (cfg.planKind === 'live' ? cfg.tailMin : 1) + '条才提交。' :
                '首次遇到 ROI＜' + cfg.roiThreshold + ' 时，凑满当前组提交后停止；该组可能包含低于阈值的素材。')) :
            ((cfg.planKind === 'live' ? '直播视频' : '自选投放素材') + ' · 创建时间降序 · ' + (cfg.planKind === 'live' ? 100 : 20) + ' 条/页。只选起始日至结束日（含两端）内创建的素材；每 ' + cfg.dateGroupSize + ' 条一组，尾组至少 ' + cfg.tailMin + ' 条才提交。'),
          '</div>',
          cfg.mode === 'date' ? [
            '<div class="grid"><label class="field">创建日期从（含）<input id="start-date" type="date" value="', esc(cfg.startDate), '"></label>',
            '<label class="field">创建日期到（含）<input id="end-date" type="date" value="', esc(cfg.endDate), '"></label></div>',
            '<div class="small">按创建时间降序扫描；遇到早于“从”日期的素材即停止。只追投一天时，两个日期填同一天。</div>'
          ].join('') : [
            '<div class="grid"><label class="field">ROI 阈值（含等于）<input id="roi-threshold" type="number" min="0" max="1000" step="0.01" value="', esc(cfg.roiThreshold), '"></label>',
            cfg.planKind === 'live' ? '<div class="field">追投策略<br><strong>严格只追投达标素材</strong></div>' :
              '<label class="field">追投策略<select id="roi-strategy">' +
              '<option value="whole_group" ' + (cfg.roiStrategy === 'whole_group' ? 'selected' : '') + '>跨阈值整组后停止</option>' +
              '<option value="strict" ' + (cfg.roiStrategy === 'strict' ? 'selected' : '') + '>严格只追投达标素材</option></select></label>', '</div>',
            cfg.planKind !== 'live' && cfg.roiStrategy === 'whole_group' ? [
              '<label class="field">遇到 ROI “—”且本组尚未跨阈值时',
              '<select id="dash-policy"><option value="pause" ', cfg.dashPolicy === 'pause' ? 'selected' : '', '>暂停并反馈（默认）</option>',
              '<option value="below" ', cfg.dashPolicy === 'below' ? 'selected' : '', '>视为低于阈值，整组提交后停止</option></select></label>'
            ].join('') : '<div class="small">严格模式遇到 ROI “—”会停止，不会追投该条及后续素材。</div>'
          ].join(''),
          '<div class="section">追投参数</div><div class="grid">',
          '<label class="field">', cfg.planKind === 'live' ? '调控日预算' : '单组预算', '（元）<input id="budget" type="number" min="100" max="500" step="1" value="', esc(cfg.budget), '"></label>',
          cfg.planKind === 'live' ? (cfg.liveGoal === '直播间成交' ?
            '<label class="field">我的出价（元/成交）<input id="bid" type="number" min="0.01" max="1000" step="0.01" value="' + esc(cfg.bid) + '"></label>' :
            '<label class="field">综合营销ROI目标<input id="live-roi-target" type="number" min="0.01" max="1000" step="0.01" value="' + esc(cfg.liveRoiTarget) + '"></label>') :
            '<label class="field">时长（小时）<input id="hours" type="number" min="0.5" max="24" step="0.5" value="' + esc(cfg.hours) + '"></label>',
          '<label class="field">本轮最多创建组数<input id="max-groups" type="number" min="1" max="', cfg.planKind === 'live' ? MAX_LIVE_GROUPS : MAX_PRODUCT_GROUPS, '" step="1" value="', esc(cfg.maxGroups), '"></label>',
          '<label class="field">每组视频数量（条）<input id="group-size" type="number" min="1" max="20" step="1" value="', esc(cfg.mode === 'roi' ? cfg.roiGroupSize : cfg.dateGroupSize), '"></label>',
          cfg.planKind === 'live' || cfg.mode === 'date' ? '<label class="field">最终页/停止点尾组最低数量<input id="tail-min" type="number" min="1" max="20" step="1" value="' + esc(cfg.tailMin) + '"></label>' : '',
          '<div class="field">允许已追投素材<br><strong>是</strong></div></div>',
          cfg.planKind !== 'live' && cfg.mode === 'date' ?
            '<div class="small">尾组最低数量仅用于最后一页或遇到早于起始日期的停止点；达到最低数量才提交尾组，不足则不提交。有下一页且尚未到日期停止点时，本页余组会先提交再翻页。</div>' : '',
          cfg.planKind === 'live' ?
            '<div class="small">直播 ROI 追投只选审核通过的素材；按创建日期追投也允许日期范围内的“未审核”素材。跳过已暂停和审核不通过；整组勾选后再次等待列表稳定，取消不符合当前模式规则的素材并从后面补选，复核通过才提交。</div>' :
            '<div class="small">推商品按 ROI 或创建日期选自选投放素材，不按审核状态取消勾选。翻页前会先提交本页余组；千川追投弹窗若过滤素材，只按弹窗实际接收的素材提交。</div>',
          cfg.planKind === 'live' ? [
            '<div class="card">追投方式：控成本追投。<div class="grid">',
            '<label class="field">优化目标<select id="live-goal">',
            '<option value="直播间成交" ', cfg.liveGoal === '直播间成交' ? 'selected' : '', '>直播间成交</option>',
            '<option value="综合营销ROI" ', cfg.liveGoal === '综合营销ROI' ? 'selected' : '', '>综合营销ROI</option></select></label>',
            '<label class="field">定向性别<select id="live-gender">',
            '<option value="不限" ', cfg.liveGender === '不限' ? 'selected' : '', '>不限</option>',
            '<option value="男" ', cfg.liveGender === '男' ? 'selected' : '', '>男</option>',
            '<option value="女" ', cfg.liveGender === '女' ? 'selected' : '', '>女</option></select></label></div>',
            '<label class="row"><input id="skip-controlling" type="checkbox" ', cfg.skipControlling ? 'checked' : '', '> 跳过“素材追投”列显示调控中的素材</label>',
            '<div class="small">直播每页100条；同页凑组并提交，翻页不携带勾选。有下一页时，本页剩余合格素材会单独提交一组（即使低于尾组最低数量），再翻页继续。数据等待30秒仍未就绪时，每页最多自动刷新一次，返回原页并沿用本轮素材ID继续。</div></div>'
          ].join('') : '',
          '<div class="card" id="quantity-preview">本轮最多 ', esc(cfg.maxGroups), ' 组 × 每组 ',
          esc(cfg.mode === 'roi' ? cfg.roiGroupSize : cfg.dateGroupSize), ' 条 = 最多 ',
          esc(cfg.maxGroups * (cfg.mode === 'roi' ? cfg.roiGroupSize : cfg.dateGroupSize)), ' 条素材。</div>',
          '<div class="small">可再次执行同一计划；本地历史提交记录仅用于核查，不阻止新一轮创建。千川明确提示“操作失败”且原弹窗、素材和参数不变时，只重试提交一次；结果不明或超时仍会停止。</div>',
          '<div class="small">正常追投结束后统一进入调控页核查；中途异常或手动停止时留在素材页，待手动核查，不自动重提。</div>',
          '<div class="hint">推商品翻页前先提交本页余量，再清空勾选并翻页；不足设定条数也会单独成组，预算仍按单组设置，并计入组数上限。</div>',
          '<div class="small warn">单计划追投仅操作当前锁定的计划。运行中不操作原计划预算、ROI 目标和投放状态。</div>',
          '<div class="buttons"><button class="btn primary" id="start" ', state.busy || chaseCheckpoint(cfg) ? 'disabled' : '', '>',
          '开始追投并提交', '</button>',
          '<button class="btn danger" id="stop" ', state.busy ? '' : 'disabled', '>停止</button></div>',
          chaseCheckpoint(cfg) ? '<div class="buttons"><button class="btn primary" id="resume" ' + (state.busy ? 'disabled' : '') + '>继续本轮</button>' +
            '<button class="btn" id="close-run" ' + (state.busy ? 'disabled' : '') + '>结束本轮</button></div>' : '',
          '<button class="btn" id="recheck" style="width:100%;margin-top:8px" ', state.busy ? 'disabled' : '', '>只重新核查未核清任务（不提交）</button>',
          '<div class="section">执行状态</div><div class="status">', esc(status), '</div>',
          '<div class="section">执行记录</div><div class="log">', logs || '暂无记录', '</div>',
          state.report ? '<div class="section">结果报告</div><div class="report">' + esc(state.report) + '</div><button class="btn" id="copy" style="margin-top:7px">复制报告</button>' : '',
          '</div></div>'
        ].join('');
        shadow.innerHTML = html;
        var newBody = shadow.querySelector('.body');
        if (newBody) newBody.scrollTop = bodyScrollTop;
        var launcher = shadow.getElementById('launch');
        var dragStart = null;
        var suppressLaunchClick = false;
        launcher.onpointerdown = function (event) {
          dragStart = { y: event.clientY, top: launcher.getBoundingClientRect().top };
          launcher.setPointerCapture(event.pointerId);
        };
        launcher.onpointermove = function (event) {
          if (!dragStart) return;
          if (Math.abs(event.clientY - dragStart.y) > 5) suppressLaunchClick = true;
          if (!suppressLaunchClick) return;
          var top = Math.max(12, Math.min(window.innerHeight - launcher.offsetHeight - 12,
            dragStart.top + event.clientY - dragStart.y));
          launcher.style.top = top + 'px';
          state.launcherTop = top / window.innerHeight * 100;
        };
        launcher.onpointerup = function () {
          if (suppressLaunchClick) GM_setValue(LAUNCHER_TOP_KEY, state.launcherTop);
          dragStart = null;
          setTimeout(function () { suppressLaunchClick = false; }, 0);
        };
        launcher.onpointercancel = function () { dragStart = null; suppressLaunchClick = false; };
        launcher.onclick = function () {
          if (suppressLaunchClick) return;
          state.open = true;
          render();
        };
        shadow.getElementById('close').onclick = function () { state.open = false; render(); };
        shadow.getElementById('capture').onclick = captureCurrent;
        var batchButton = shadow.getElementById('batch-start');
        if (batchButton) batchButton.onclick = event => { if (event.isTrusted) void startLiveBatch(); };
        var batchReset = shadow.getElementById('batch-reset');
        if (batchReset) batchReset.onclick = function () {
          if (state.busy) return;
          state.batch.status = 'cancelled';
          saveBatch();
          state.batch = null;
          setPhase('已结束批量自动续跑；未提交新任务');
        };
        shadow.getElementById('mode-roi').onclick = function () {
          if (state.busy) return;
          cfg.mode = 'roi'; render();
        };
        shadow.getElementById('mode-date').onclick = function () {
          if (state.busy) return;
          cfg.mode = 'date'; render();
        };
        bindInput('budget', 'budget', Number);
        bindInput('hours', 'hours', Number);
        bindInput('bid', 'bid', Number);
        bindInput('live-roi-target', 'liveRoiTarget');
        var liveGoal = shadow.getElementById('live-goal');
        if (liveGoal) liveGoal.onchange = function () { cfg.liveGoal = liveGoal.value; render(); };
        var liveGender = shadow.getElementById('live-gender');
        if (liveGender) liveGender.onchange = function () { cfg.liveGender = liveGender.value; };
        bindInput('tail-min', 'tailMin', Number);
        var skip = shadow.getElementById('skip-controlling');
        if (skip) skip.onchange = function () { cfg.skipControlling = skip.checked; };
        bindInput('max-groups', 'maxGroups', Number);
        bindInput('group-size', cfg.mode === 'roi' ? 'roiGroupSize' : 'dateGroupSize', Number);
        function updateQuantityPreview() {
          var groups = Number(shadow.getElementById('max-groups').value);
          var size = Number(shadow.getElementById('group-size').value);
          var maxAllowed = cfg.planKind === 'live' ? MAX_LIVE_GROUPS : MAX_PRODUCT_GROUPS;
          shadow.getElementById('quantity-preview').textContent =
            Number.isInteger(groups) && groups >= 1 && groups <= maxAllowed &&
            Number.isInteger(size) && size >= 1 && size <= 20 ?
              '本轮最多 ' + groups + ' 组 × 每组 ' + size + ' 条 = 最多 ' + (groups * size) + ' 条素材。' :
              '请填写有效组数（1–' + maxAllowed + '）和每组视频数量（1–20）。';
        }
        shadow.getElementById('max-groups').addEventListener('input', updateQuantityPreview);
        shadow.getElementById('group-size').addEventListener('input', updateQuantityPreview);
        bindInput('roi-threshold', 'roiThreshold', function (value) {
          return value.trim() === '' ? NaN : Number(value);
        });
        shadow.getElementById('group-size').addEventListener('change', function () { if (!state.busy) render(); });
        var roiThresholdInput = shadow.getElementById('roi-threshold');
        if (roiThresholdInput) roiThresholdInput.addEventListener('change', function () { if (!state.busy) render(); });
        bindInput('start-date', 'startDate');
        bindInput('end-date', 'endDate');
        var dash = shadow.getElementById('dash-policy');
        if (dash) dash.onchange = function () { cfg.dashPolicy = dash.value; };
        var strategy = shadow.getElementById('roi-strategy');
        if (strategy) strategy.onchange = function () { cfg.roiStrategy = strategy.value; render(); };
        shadow.getElementById('start').onclick = event => { if (event.isTrusted) void start(); };
        const resume = shadow.getElementById('resume');
        if (resume) resume.onclick = event => { if (event.isTrusted) void start(true); };
        const closeRun = shadow.getElementById('close-run');
        if (closeRun) closeRun.onclick = closePausedRun;
        shadow.getElementById('recheck').onclick = () => recheckPending();
        shadow.getElementById('stop').onclick = function () {
          state.stopRequested = true;
          state.stopMessage = '用户已请求停止';
          addLog('用户请求停止；当前提交若已点击，会先等待结果再停止');
        };
        var copy = shadow.getElementById('copy');
        if (copy) copy.onclick = function () { GM_setClipboard(state.report, 'text'); addLog('报告已复制'); };
        if (state.busy) {
          ['capture', 'budget', 'hours', 'bid', 'live-roi-target', 'live-goal', 'live-gender', 'tail-min', 'skip-controlling', 'max-groups', 'group-size', 'roi-threshold', 'roi-strategy', 'start-date', 'end-date', 'dash-policy']
            .forEach(function (id) {
              var el = shadow.getElementById(id);
              if (el) el.disabled = true;
            });
        }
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

      function androidChaseHasSubmissionReceipts(run) {
        return !!run.orchestrationId && !run.executionError && !run.incomplete && !run.manuallyClosed &&
          !!run.groups?.length && run.groups.every(group => group.uiSuccess === true &&
            ['ui_success', 'verified'].includes(group.status));
      }

      function autoRunSummary(r) {
        return r ? { id: r.id, status: r.status, startedAt: r.startedAt, accountId: r.accountId, planId: r.planId,
          orchestrationId: r.orchestrationId || '', pending: (r.groups || []).some(g => g.status !== 'prepared' && (!g.uiSuccess || ['possible_duplicate', 'mismatch'].includes(g.status))),
          recheckable: r.status === 'needs_review' && !r.manuallyClosed && !r.executionError && !r.incomplete && !!r.groups?.length,
          zeroVideoTasks: productChaseZeroVideoTasks(r),
          submissionFinished: androidChaseHasSubmissionReceipts(r) && (r.status === 'submitted' ||
            (r.status === 'needs_review' && (r.stopReason || '').includes('；任务核查失败：'))),
          groups: (r.groups || []).length,
          verified: (r.groups || []).filter(function (g) { return g.status === 'verified'; }).length,
          stopReason: r.stopReason || '', manuallyClosed: !!r.manuallyClosed } : null;
      }
      helperRegistry.register('chase', function () {
        var cfg = state.config, cp = null;
        try { cp = chaseCheckpoint(cfg); } catch (_) { cp = null; }
        var runs = journal.runs.filter(function (r) { return r.accountId === cfg.accountId && r.planId === cfg.planId; });
        return { busy: state.busy, refreshing: state.refreshing, open: state.open !== false, phase: state.phase,
          lock: cfg.accountId ? { accountId: cfg.accountId, planId: cfg.planId, planName: cfg.planName, planKind: cfg.planKind } : null,
          checkpoint: cp ? { runId: cp.runId, page: cp.page } : null,
          review: pendingChaseReview(chaseReviewTarget(loadRun())),
          currentRun: autoRunSummary(state.currentRun), lastRun: autoRunSummary(runs[runs.length - 1]),
          refreshPending: !!GM_getValue(REFRESH_KEY, null) };
      }, {
        lock: async function (args) {
          state.open = true;
          render();
          const target = context('creative', true);
          if (args.accountId !== target.accountId || args.planId !== target.planId) throw new Error('追投页面账户或计划不符');
          if (state.busy) throw new Error('追投助手正在执行，不能锁定');
          await captureCurrent();
          if (state.phase.startsWith('锁定失败') || state.config.accountId !== args.accountId || state.config.planId !== args.planId) {
            throw new Error(state.phase || '锁定失败');
          }
          return { planId: state.config.planId, planKind: state.config.planKind };
        },
        start: async function ({ accountId, planId, orchestrationId }) {
          if (!orchestrationId || state.config.accountId !== accountId || state.config.planId !== planId) throw new Error('追投账户、计划或运行标识不一致');
          if (state.busy) throw new Error('追投助手正在执行');
          if (chaseCheckpoint()) throw new Error('存在未结束的本轮，应使用继续本轮');
          await start(false, orchestrationId);
          return { phase: state.phase, run: autoRunSummary(state.currentRun) };
        },
        resume: async function ({ orchestrationId, runId }) {
          if (state.busy) throw new Error('追投助手正在执行');
          const point = chaseCheckpoint();
          const previous = point && journal.runs.find(item => item.id === point.runId);
          if (!orchestrationId || previous?.orchestrationId !== orchestrationId || previous.id !== runId ||
              autoRunSummary(previous).pending || previous.manuallyClosed) throw new Error('继续记录不属于总控本步，或存在未核实的提交');
          await start(true);
          return { phase: state.phase, run: autoRunSummary(state.currentRun) };
        },
        resolveReview: resolveChaseReview,
        recheckRound: target => recheckPending(target),
        inspect: async function () {
          readFormSnapshot();
          validateConfig();
          await ensureSourceFilter();
          const materialStatus = await waitForChaseMaterials();
          if (materialStatus === 'rows') {
            const { drawer } = context('creative');
            materialTable(drawer);
            materialPageSizeInput(materialPagination(drawer));
          }
          return { ...state.config, materialStatus };
        },
        close: function () { state.open = false; render(); return true; }
      });
      render();
      var savedRefresh = GM_getValue(REFRESH_KEY, null);
      if (savedRefresh) {
        var currentTabToken = '';
        try { currentTabToken = sessionStorage.getItem(REFRESH_TAB_KEY) || ''; } catch (_) { /* 不跨标签页自动恢复 */ }
        if (currentTabToken && currentTabToken === savedRefresh.tabToken) resumeAfterDataRefresh(savedRefresh);
        else setPhase('另一千川标签页正在恢复素材数据；本标签页不自动续跑');
      }
      else if (state.batch && state.batch.status === 'refreshing') {
        state.batch.status = 'needs_review';
        saveBatch();
        setPhase('直播批量刷新恢复记录缺失，已停止自动续跑');
      } else if (state.batch) resumeLiveBatch();
    });
    placeAndroidPanels();
  }

  function helperStatus(name) {
    return helperRegistry.read(name);
  }

  async function waitHelper(name) {
    checkStop();
    mountHelpers();
    const status = helperStatus(name);
    if (!status) throw new Error(HELPERS[name].label + '初始化失败，请查看该助手面板');
    return status;
  }
  const MUTATING_COMMANDS = new Set(['startFirst', 'start', 'execute', 'resume', 'resolveReview']);
  function sendCommand(name, cmd, args, checkpoint) {
    const run = checkStop();
    const step = run.steps[run.idx];
    const helper = helperStatus(name);
    if (!helper) throw new Error('助手尚未初始化');
    if (helper.busy || helper.lastCmd?.state === 'running') throw new Error(HELPERS[name].label + '正在执行');
    if (MUTATING_COMMANDS.has(cmd) && (run.dryRun !== false || !checkpoint || urlAccount() !== step.accountId ||
        !accountShown(step.accountId))) throw new Error('当前运行模式或页面身份不允许提交');
    const id = crypto.randomUUID();
    if (checkpoint) patchStep({ ...checkpoint, cmdId: id, cmdSentAt: Date.now() });
    helperRegistry.dispatch(name, id, cmd, args || {});
    return id;
  }
  async function helperCall(name, cmd, args, timeout = 60000, checkpoint = null) {
    await waitHelper(name);
    if (checkpoint) {
      const run = checkStop();
      if (!run.steps[run.idx]?.sub) await checkNavigationPopups();
    }
    const label = HELPERS[name].label + '「' + cmd + '」';
    log('调用 ' + label + (args && Object.keys(args).length ? ' ' + JSON.stringify(args) : ''));
    const id = sendCommand(name, cmd, args, checkpoint);
    let lastPhase = '';
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      checkStop();
      const st = helperStatus(name);
      if (name === 'speed' && ['startFirst', 'recheckFirst'].includes(cmd) && st?.phase && st.phase !== lastPhase) {
        lastPhase = st.phase;
        setPhase('调速助手：' + lastPhase);
      }
      if (st?.lastCmd?.id === id && st.lastCmd.state !== 'running' && !(name === 'speed' && st.reloading)) {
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
      let retryForm = false;
      const target = operationContext(step);
      if (step.sub === 'started') {
        await waitHelper('speed');
        const recovered = await waitFor(() => {
          const s = helperStatus('speed');
          return s && !s.busy && s.run?.status !== 'submitting' && !(matchingTarget(s.run, target) && s.run.popupRecovery) ? s : null;
        }, '调速助手核对首轮', 15 * 60000);
        if (recovered.run?.activeDuringVerify?.length) return await speedResult(recovered, target);
        if (matchingTarget(recovered.run, target) && recovered.run.status === 'needs_review' && recovered.run.pending) {
          const result = await helperCall('speed', 'recheckFirst', target, 5 * 60000);
          return await speedResult(result.status, target);
        }
        if (!matchingTarget(recovered.run, target)) return await speedResult(recovered, target);
        retryForm = step.manualSpeedRetry && recovered.run.retryableForm;
        if (retryForm) {
          target.retryFormAt = recovered.run.startedAt || 0;
          log('上次在调速表单加载时停止，先核对原计划在投任务');
        } else {
          if (!recovered.run.retryablePreflight) return await speedResult(recovered, target);
          log('上次在首轮提交前核对任务列表时停止，重新核对后从计划列表继续');
          patchStep({ sub: '' });
        }
      }
      await ensureLiveList(step.accountId, step.planId);
      await clearPopups();
      const st = await waitHelper('speed');
      const activeLocal = ['scheduled', 'submitting', 'needs_review'].includes(st.run?.status);
      const skipSpeed = async note => {
        await closeHelper('speed');
        return { skipped: true, note: note + '，跳过调速首轮' };
      };
      if (activeLocal && st.run.accountId === target.accountId && st.run.planId === target.planId &&
          st.run.orchestrationId !== target.orchestrationId) {
        return await skipSpeed('该计划已有调速运行或待核对轮次');
      }
      if (st.busy || activeLocal) {
        throw new Error('调速助手有运行中或待核对的其他轮次：' + st.phase);
      }
      await helperCall('speed', 'lock', target, 15000);
      const checkExisting = async () => {
        const { result } = await helperCall('speed', 'inspectActive', target, 5 * 60000);
        if (result.conflict) return await skipSpeed(result.conflict);
        if (result.taskId) return await skipSpeed('已有在投一键调速任务 ' + result.taskId);
        return null;
      };
      if (isDry() || retryForm) {
        const existing = await checkExisting();
        if (existing) return existing;
      }
      if (isDry()) {
        const { result } = await helperCall('speed', 'inspect', {}, 10000);
        await closeHelper('speed');
        return { note: '演练：首轮预算 ' + (result.budgetCents / 100) + ' 元，时长 ' + result.hours + ' 小时' };
      }
      const peers = readPeerActivity ? await readPeerActivity(step.accountId) : [];
      if (peers.includes('speed')) {
        throw new Error('当前账户的独立调速助手正在提交或核对，保留本步');
      }
      let res;
      try { res = await helperCall('speed', 'startFirst', target, 15 * 60000, { sub: 'started', manualSpeedRetry: false }); }
      catch (error) {
        if (isOtherSpeedRound(error.message)) {
          patchStep({ sub: '' });
          return await skipSpeed('其他标签页已有该计划的调速轮次，保留原轮次');
        }
        throw error;
      }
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
        return { note: '已继续本页并完成剩余 ' + result.count + ' 条' +
          (result.skippedIds?.length ? '，原页已找不到 ' + result.skippedIds.length + ' 条' : '') };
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
        return { skipped: pv.count === 0, note: (isDry() ? '演练：' : '') +
          (pv.total === 0 ? '当前计划没有素材追投任务' : '符合条件 ' + pv.count + ' 条' + pageNote) };
      }
      const { result } = await helperCall('governor', 'execute', { expected: pv, orchestrationId: target.orchestrationId },
        15 * 60000, { sub: 'executing', ids: pv.ids });
      await closeHelper('governor');
      return { note: '已执行 ' + result.count + ' 条' + (result.ids?.length ? '：' + result.ids.join(', ') : '') +
        (result.skippedIds?.length ? '，原页已找不到 ' + result.skippedIds.length + ' 条' : '') + pageNote };
    },

    async chase(step) {
      const target = operationContext(step);
      if (step.chaseDecision) {
        const decision = step.chaseDecision;
        const { result } = await helperCall('chase', 'resolveReview', { ...target, ...decision }, 30000,
          { sub: 'started' });
        if (result.action === 'submitted') {
          await closeHelper('chase');
          return { note: '人工确认已追投，素材 ID：' + decision.ids.join('、') };
        }
        await openChasePage(step);
        await helperCall('chase', 'lock', target, 60000);
        sendCommand('chase', 'resume', { ...target, runId: decision.runId }, { sub: 'started', chaseDecision: null });
        return await monitorChase(target);
      }
      if (step.sub === 'started') {
        let restored = await waitHelper('chase');
        if (!restored.busy && !restored.refreshing && !restored.refreshPending && !matchingTarget(restored.lastRun, target)) {
          await openChasePage(step);
          await helperCall('chase', 'lock', target, 60000);
          restored = helperStatus('chase');
        }
        if (step.reopenChaseAfterPopup && !restored.busy && !restored.refreshing && !restored.refreshPending &&
            matchingTarget(restored.lastRun, target) && restored.checkpoint?.runId === restored.lastRun.id && !restored.lastRun.pending) {
          await openChasePage(step);
          await helperCall('chase', 'lock', target, 60000);
          restored = helperStatus('chase');
        }
        const submitted = await finishAndroidChaseSubmission(restored, target);
        if (submitted) return submitted;
        return await monitorChase(target);
      }
      await openChasePage(step);
      const st = await waitHelper('chase');
      if (st.busy || st.refreshing || st.refreshPending) throw new Error('追投助手有运行中或恢复中的轮次：' + st.phase);
      await helperCall('chase', 'lock', target, 60000);
      if (helperStatus('chase')?.checkpoint) throw new Error('该计划的追投助手存在另一轮记录，请先核对');
      if (isDry()) {
        const { result } = await helperCall('chase', 'inspect', {}, 60000);
        await closeHelper('chase');
        if (result.materialStatus === 'empty') return { skipped: true, note: '演练：当前没有可追投素材' };
        return { note: '演练：已识别素材表和分页，已验证追投设置（' + result.mode + '，每组 ' +
          (result.mode === 'roi' ? result.roiGroupSize : result.dateGroupSize) + ' 条）' };
      }
      await checkNavigationPopups();
      sendCommand('chase', 'start', target, { sub: 'started', startedAt: Date.now(), resumes: 0 });
      return await monitorChase(target);
    },

    async finish(step) {
      if (step.accountId) await ensureAccount(step.accountId);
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
    await waitFor(() => readAndroidAccount(new URL(location.href)).accountId === step.accountId,
      '追投素材页核对账户 ' + step.accountId, 10000);
  }

  async function speedResult(st, target) {
    const r = st?.run;
    if (matchingTarget(r, target) && r.firstOnly && r.status === 'complete' && r.submittedWithoutReview && !r.pending && !r.nextAt) {
      await closeHelper('speed');
      return { note: r.reason };
    }
    if (matchingTarget(r, target) && r.firstOnly && ((r.status === 'needs_review' && r.pending && r.activeDuringVerify?.length) ||
        (r.status === 'complete' && !r.pending && r.skippedPriorSubmission))) {
      await closeHelper('speed');
      return { skipped: true, note: r.reason };
    }
    if (matchingTarget(r, target) && r.firstOnly && r.status === 'complete' && r.confirmed > 0 && !r.pending && !r.nextAt) {
      await closeHelper('speed');
      return { skipped: !!r.existingTaskId, note: r.reason || '首轮已核对' };
    }
    throw new Error('调速首轮结果需核对：' + (r?.reason || st?.phase || '没有匹配的运行记录'));
  }

  async function finishAndroidChaseSubmission(status, target) {
    const last = status?.lastRun;
    if (status?.busy || status?.refreshing || status?.refreshPending || status?.checkpoint ||
        !matchingTarget(last, target) || !last.submissionFinished || last.pending || last.manuallyClosed) return null;
    await closeHelper('chase');
    return { note: '已提交 ' + last.groups + ' 组，继续下一步' };
  }

  async function monitorChase(target) {
    const run = checkStop();
    const initialStep = run.steps[run.idx];
    const deadline = initialStep.startedAt + CHASE_MAX_MINUTES * 60000;
    setPhase('正在等待追投助手完成');
    while (Date.now() <= deadline) {
      const current = checkStop();
      const step = current.steps[current.idx];
      const st = helperStatus('chase');
      const command = st?.lastCmd?.id === step.cmdId ? st.lastCmd : null;
      if (!st || st.busy || st.refreshing || st.refreshPending || command?.state === 'running' ||
          (!command && Date.now() - step.cmdSentAt < 5000)) {
        await sleep(1000);
        continue;
      }
      if (command?.state === 'error') throw new Error('追投助手返回：' + command.error);
      const submitted = await finishAndroidChaseSubmission(st, target);
      if (submitted) return submitted;
      const last = st.lastRun;
      if (!matchingTarget(last, target) || last.manuallyClosed || last.pending) {
        throw new Error('追投结果需核对：' + (last?.stopReason || st.phase || '没有匹配的运行记录'));
      }
      if (last.status === 'verified' || (last.status === 'stopped_without_submit' && last.groups === 0 && !st.checkpoint)) {
        await closeHelper('chase');
        return { skipped: last.status === 'stopped_without_submit', note: last.status === 'verified' ? '已核查 ' + last.verified + '/' + last.groups + ' 组' :
          '本轮未提交' + (last.stopReason ? '（' + last.stopReason + '）' : '') };
      }
      if (st.review?.product && !step.reopenChaseAfterPopup) {
        throw new Error('推商品追投需要人工核对，素材 ID：' + st.review.ids.join('、'));
      }
      if (last.status === 'needs_review' && st.checkpoint?.runId === last.id &&
          (step.resumes || 0) < CHASE_MAX_RESUMES) {
        const resumes = (step.resumes || 0) + 1;
        log('继续同一轮追投，第 ' + resumes + ' 次：' + (last.stopReason || st.phase));
        sendCommand('chase', 'resume', { ...target, runId: last.id }, { resumes, reopenChaseAfterPopup: false });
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
    if (location.origin !== QC || !TAB || document.hidden) return;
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
          if (!belongsToHandoff(run)) return;
          if (urlAccount() !== (run.steps[run.idx]?.accountId || run.accountId)) return;
          if (run.tab && run.steps[run.idx]?.sub) {
            if (manual) alert('本步可能已有提交，请先恢复原标签页并核对');
            return;
          }
          run.tab = TAB;
          delete run.androidAccountNavigation;
          delete run.handoff;
          runLog(run, '在当前千川标签页接管流程');
          saveRun(run);
        }
        if (run.tab === TAB) await mainLoop(false, true);
      });
      return;
    }
    looping = true;
    try {
      await waitPageSettled();
      while (!document.hidden) {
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
          if (!await standalonePreflight(step)) break;
          const result = await STEPS[step.kind](step);
          run = checkStop();
          const cur = run.steps[run.idx];
          cur.status = result?.skipped ? 'skipped' : 'done';
          cur.sub = '';
          delete cur.chaseDecision;
          cur.note = result && result.note || '';
          cur.endedAt = Date.now();
          runLog(run, (result?.skipped ? '跳过：' : '完成：') + cur.title + (cur.note ? ' —— ' + cur.note : ''));
          run.idx++;
          const next = run.steps[run.idx];
          if (cur.kind === 'finish' && next?.kind === 'enter' && cur.accountId !== next.accountId) {
            navigateAndroidAccount(run, next.accountId);
            break;
          }
          saveRun(run);
        } catch (error) {
          run = loadRun();
          if (error instanceof StopRequested || !run) break;
          if (run.status !== 'running' || run.tab !== TAB || run.id !== currentExecution.id ||
              run.idx !== currentExecution.idx) break;
          if (popupCandidates().some(isUnrelatedPopup) && !Object.keys(HELPERS).some(name => {
            const status = helperStatus(name);
            return status?.busy || status?.reloading || status?.refreshing || status?.refreshPending ||
              status?.lastCmd?.state === 'running' || standaloneBusy(name);
          })) {
            try {
              if (await checkNavigationPopups(true)) continue;
            } catch (popupError) {
              if (popupError instanceof StopRequested) break;
              error = popupError;
            }
            run = loadRun();
            if (run?.status !== 'running' || run.tab !== TAB || run.id !== currentExecution.id ||
                run.idx !== currentExecution.idx) break;
          }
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
      looping = false;
      render();
      if (restartRequested) {
        restartRequested = false;
        setTimeout(mainLoop, 200);
      }
    }
  }

  function claimRunIfMine() {
    if (location.origin !== QC || !TAB || document.hidden) return;
    recoverOtherSpeedRound(loadRun());
    const run = loadRun();
    if (!run || run.status !== 'running' || location.origin !== QC) return;
    if (!run.tab && Date.now() < run.claimUntil && urlAccount() === (run.steps[run.idx]?.accountId || run.accountId) && TAB && belongsToHandoff(run)) {
      setTimeout(() => mainLoop(true), 1500);
      return;
    }
    if (run.tab === TAB) setTimeout(mainLoop, 1500);
  }

  // ----------------------------- 报告 -----------------------------
  function chaseReviewTarget(active) {
    const step = active?.steps[active.idx];
    if (active?.tab !== TAB || active.dryRun !== false || step?.kind !== 'chase' ||
        step.sub !== 'started' || urlAccount() !== step.accountId) return null;
    return { accountId: step.accountId, planId: step.planId, orchestrationId: active.id + ':' + step.code };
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
    const review = currentChaseReview(run);
    if (review) for (const group of review.entries || [review]) {
      lines.push('', '待人工核对第 ' + group.groupNo + ' 组，原素材第 ' + group.page + ' 页');
      if (group.name) lines.push('任务名称：' + group.name);
      for (const id of group.ids) {
        const name = group.materials.find(item => item.id === id)?.name;
        lines.push(id + (name ? '  ' + name : ''));
      }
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
  host.style.cssText = 'position:fixed;z-index:2147483647;inset:0;pointer-events:none';
  document.documentElement.appendChild(host);
  const shadow = host.attachShadow({ mode: 'open' });
  const ui = { open: false, confirm: false, startIdx: 0, dry: true };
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
  </style>`;

  function render() {
    const run = loadRun();
    const onQc = location.origin === QC;
    const status = run ? run.status : '';
    const review = currentChaseReview(run);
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
      const available = buildSteps();
      const selected = available[ui.startIdx];
      const options = FLOW.map((account, index) => {
        const entries = available.flatMap((step, i) => step.accountId === account.accountId ? [
          `<option value="${i}" ${ui.startIdx === i ? 'selected' : ''}>${esc(step.code + ' ' + step.title)}</option>`
        ] : []);
        return `<optgroup label="户 ${index + 1} · ${esc(account.accountId)}">${entries.join('')}</optgroup>`;
      }).join('');
      const here = onQc && selected.accountId === urlAccount();
      const startId = onQc ? 'start-here' : 'start-ark';
      actions = `<div class="card"><label class="eyebrow" for="start-from">选择起始步骤</label>
        <select id="start-from">${options}</select>
        <div class="muted">${here ? '从当前标签页开始' : '将在新标签页打开千川户 ' + esc(selected.accountId)}，并按顺序继续后续步骤。</div>
        <label class="dry"><input type="checkbox" id="dry" ${ui.dry ? 'checked' : ''}> 演练模式：只跳转、锁定、检查本页</label>
        ${ui.confirm ? `<div class="warn">${ui.dry ? '演练' : '正式运行'}，从 ${esc(selected.code + ' ' + selected.title)} 开始。${ui.dry ? '' : '后续可能执行删除、加预算、调速或追投提交。'}确认开始？</div>
          <div class="row"><button class="btn" id="cancel-start">取消</button><button class="btn primary" id="confirm-start">确认开始</button></div>`
          : `<div class="row"><button class="btn primary" id="${startId}">从所选步骤开始</button></div>`}</div>`;
    } else if (status === 'running') {
      actions = `<div class="row"><button class="btn danger" id="stop">停止总控</button>${!mine && onQc && urlAccount() === (run.steps[run.idx]?.accountId || run.accountId) ? '<button class="btn" id="take">在本标签页继续</button>' : ''}</div>
        ${!mine ? `<div class="warn">${run.tab ? '流程由另一个千川标签页执行中。' : run.tabTransfer ? '等待关闭原工作页并切户。如页面停在这里，切回启动总控的标签页即可继续。' : '等待新打开的千川标签页接管…'}</div>` : ''}`;
    } else if (review) {
      const details = (review.entries || [review]).map(group => {
        const materials = group.ids.map(id => {
          const name = group.materials.find(item => item.id === id)?.name;
          return `<li>${esc(id)}${name ? ' · ' + esc(name) : ''}</li>`;
        }).join('');
        return `<div class="muted">第 ${esc(group.groupNo)} 组 · 原素材第 ${esc(group.page)} 页${group.name ? ' · 任务 ' + esc(group.name) : ''}</div><ul>${materials}</ul>`;
      }).join('');
      actions = `<div class="card" style="margin-top:8px;overflow-wrap:anywhere">
        <div class="eyebrow">${esc(review.ids.length)} 条待核对素材</div>${details}
        <div class="muted">${review.product ? '请在千川按素材 ID 核对，手动完成追投并确认成功后继续。' : '在千川调控列表按任务名核对，确认后选择下方操作。'}</div>
        <div class="row"><button class="btn primary" id="chase-confirm">确认已追投，继续下一步</button>
        ${review.product ? '' : '<button class="btn" id="chase-retry">确认未追投，从原素材继续</button>'}</div>
        <div class="row"><button class="btn danger" id="abandon">结束本次运行</button></div></div>`;
    } else if (status === 'error' && run.tabTransfer) {
      actions = `<div class="row">${!onQc || run.tabLauncher === TAB ? '<button class="btn primary" id="retry-transfer">继续打开账户</button>' : ''}<button class="btn danger" id="abandon">结束本次运行</button></div>`;
    } else if (status === 'error') {
      actions = `<div class="row">${onQc ? '<button class="btn primary" id="retry">从断点继续</button><button class="btn" id="skip">跳过本步，继续后续</button>' : ''}<button class="btn danger" id="abandon">结束本次运行</button></div>
        ${onQc ? '<div class="muted" style="margin-top:6px">在原千川标签页继续本轮。已经提交的步骤会先检查原记录。</div>' : ''}`;
    }
    const err = run && run.error ? `<div class="err">停在：第 ${esc(run.error.code)} 步 —— ${esc(run.error.title)}\n原因：${esc(run.error.reason)}${run.error.helperPhase ? '\n助手状态：' + esc(run.error.helperPhase) : ''}\n时间：${esc(stamp(run.error.at))}</div>` : '';
    shadow.innerHTML = css + `<button class="launcher android ${launcherClass}" id="launch" aria-label="展开千川总控" style="display:${ui.open ? 'none' : 'block'}"><span class="dot"></span>${launcherText}</button>
      <div class="panel" style="display:${ui.open ? 'flex' : 'none'}"><div class="head"><div><strong>千川总控</strong><small>安卓 v${VERSION} · 只做导航和调用助手，不改出价、不开关计划</small></div><button id="min" title="最小化">−</button></div>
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
    if ($('retry-transfer')) $('retry-transfer').onclick = event => {
      if (!event.isTrusted) return;
      const run = loadRun();
      if (run?.status !== 'error' || !run.tabTransfer || (location.origin === QC && run.tabLauncher !== TAB)) return;
      const ticket = run.tabTransfer.previousTicket;
      if (ticket && !accountTabs.canClose(run, ticket)) {
        if (!confirm('请先关闭原工作标签页，再确认继续打开账户。')) return;
        run.tabTransfer.previousTicket = '';
      }
      run.tabLauncher = TAB;
      run.status = 'running'; run.error = null;
      saveRun(run);
      accountTabs.sync();
    };
    if ($('chase-confirm')) $('chase-confirm').onclick = event => queueChaseManualDecision(event, 'submitted');
    if ($('chase-retry')) $('chase-retry').onclick = event => queueChaseManualDecision(event, 'retry');
    if ($('retry')) $('retry').onclick = event => {
      if (!event.isTrusted) return;
      const run = loadRun();
      if (!run || run.status !== 'error') return;
      const step = run.steps[run.idx];
      if (step.accountId && urlAccount() !== step.accountId) { alert('请在本步对应的千川账户继续'); return; }
      if (step.sub && run.tab !== TAB) { alert('请在原标签页核对该助手的提交记录'); return; }
      if (step.kind === 'speed' && run.error?.reason?.includes('启动失败：该计划今天已有其他标签页的运行或待核对轮次')) step.sub = '';
      if (step.kind === 'speed' && step.sub === 'started') step.manualSpeedRetry = true;
      if (step.kind === 'chase' && /素材表格和分页栏|确认当前计划的素材列表/.test(run.error?.reason || '')) {
        step.resumes = 0;
        step.startedAt = Date.now();
      }
      step.status = 'pending'; step.note = '';
      run.status = 'running'; run.error = null; run.tab = TAB; run.phase = '从断点继续：' + step.title;
      runLog(run, '用户点击「从断点继续」');
      saveRun(run); mainLoop();
    };
    if ($('skip')) $('skip').onclick = event => {
      if (!event.isTrusted) return;
      const run = loadRun();
      if (!run || run.status !== 'error') return;
      const step = run.steps[run.idx];
      if (step.kind === 'finish' || step.kind === 'enter' || run.tabTransfer) { alert('请先确认账户或页面后，从断点继续'); return; }
      if (step.accountId && urlAccount() !== step.accountId) { alert('请在本步对应的千川账户继续'); return; }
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

  function startHere() {
    if (!androidMayStart()) return;
    const old = loadRun();
    if (old && old.status === 'running') return;
    if (!TAB) { alert('浏览器未提供标签页标识，无法开始'); return; }
    const run = newRun(ui.startIdx, TAB, ui.dry);
    if (urlAccount() !== run.accountId) { startFromArk(); return; }
    run.tabLauncher = TAB;
    ui.dry = true;
    runLog(run, (run.dryRun ? '【演练】' : '') + '在千川页面手动开始，从第 ' + run.steps[ui.startIdx].code + ' 步起');
    saveRun(run);
    mainLoop();
  }

  function startFromArk() {
    if (!androidMayStart()) return;
    const old = loadRun();
    if (old && old.status === 'running') return;
    const run = newRun(ui.startIdx, '', ui.dry);
    ui.dry = true;
    runLog(run, (run.dryRun ? '【演练】' : '') + '从第 ' + run.steps[run.idx].code + ' 步启动，打开千川户 ' + run.accountId);
    queueAccountTab(run, run.accountId);
    saveRun(run);
    accountTabs.sync();
  }

  render();
  // 启动页管理本轮工作标签页，运行报告保存在脚本存储中。
  if (typeof GM_addValueChangeListener === 'function') {
    GM_addValueChangeListener(RUN_KEY, () => accountTabs.sync());
  }
  accountTabs.sync();
  watchAndroidForeground();
  let lastSeen = '';
  setInterval(() => {
    accountTabs.sync();
    const run = loadRun();
    if (run?.status === 'running' && !run.tab) claimRunIfMine();
    const sig = run ? run.id + run.status + run.idx + run.logs.length + (run.tab || '') : '';
    if (sig !== lastSeen) { lastSeen = sig; render(); }
  }, 1500);
  claimRunIfMine();
  window.addEventListener('pageshow', e => { if (e.persisted) claimRunIfMine(); });
})();
