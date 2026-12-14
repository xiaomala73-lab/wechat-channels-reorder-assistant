// ==UserScript==
// @name         千川调控助手
// @namespace    local.qianchuan.task-governor
// @version      0.2.4
// @updateURL    https://raw.githubusercontent.com/xiaomala73-lab/wechat-channels-reorder-assistant/main/qianchuan-task-governor-windows.user.js
// @downloadURL  https://raw.githubusercontent.com/xiaomala73-lab/wechat-channels-reorder-assistant/main/qianchuan-task-governor-windows.user.js
// @description  直播高ROI任务追加预算，支持因任务预算不足暂停的任务；低ROI删除；先检查本页再执行
// @match        https://qianchuan.jinritemai.com/*
// @run-at       document-idle
// @sandbox      DOM
// @noframes
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_setClipboard
// ==/UserScript==

(function () {
  'use strict';

  const ROOT = 'qc-task-governor-root';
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
    function hourlyPlanUrl(schedule) {
      const target = new URL(schedule.detailUrl || 'https://qianchuan.jinritemai.com/overall-prom/detail');
      if (target.origin !== 'https://qianchuan.jinritemai.com') {
        throw new Error('定时计划地址不属于千川页面');
      }
      target.pathname = '/overall-prom/detail';
      target.searchParams.set('campaignType', '1');
      target.searchParams.set('uniTab', 'ad');
      target.searchParams.set('aavid', schedule.accountId);
      target.searchParams.set('adId', schedule.planId);
      target.hash = '?marGoal=2';
      return target;
    }
    function isHourlyPlanPage(schedule, target) {
      const current = new URL(location.href);
      const hash = new URLSearchParams(current.hash.replace(/^#\??/, ''));
      return current.origin === target.origin && current.pathname === target.pathname &&
        current.searchParams.get('campaignType') === '1' && current.searchParams.get('uniTab') === 'ad' &&
        current.searchParams.get('aavid') === schedule.accountId && current.searchParams.get('adId') === schedule.planId &&
        hash.get('marGoal') === '2';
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
      const body = tables.find(t => t !== header && t.querySelector('tbody tr.main-vmok-plugin-tr'));
      if (!body && !/共\s*0\s*条/.test(text(d.drawer))) throw new Error('任务数据仍在加载');
      const rows = body ? Array.from(body.querySelectorAll('tbody tr.main-vmok-plugin-tr')) : [];
      const footer = d.drawer.querySelector('.main-vmok-plugin-oc-pagination-wrapper');
      const active = footer && footer.querySelector('.main-vmok-plugin-page-turner__item--active');
      const page = active ? text(active) : '1';
      const sizeInput = footer && footer.querySelector('.main-vmok-plugin-select--xs input');
      const size = sizeInput ? sizeInput.value : '';
      return { d, rows, column, roiLabels, page, size };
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
          roiLabels: table.roiLabels,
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
    function currentPreview() {
      const p = state.preview;
      if (!p || !p.targets.length) throw new Error('请先检查本页，且确认存在符合条件的任务');
      if (Date.now() - p.at > MAX_PREVIEW_AGE) throw new Error('预览已超过 2 分钟，请重新检查');
      const params = settings();
      if (JSON.stringify(params) !== JSON.stringify(p.params)) throw new Error('条件已改变，请重新检查');
      const t = taskTable();
      if (t.d.accountId !== p.accountId || t.d.planId !== p.planId || t.d.kind !== p.kind ||
          JSON.stringify(t.roiLabels) !== JSON.stringify(p.roiLabels) ||
          t.page !== p.page || t.size !== p.size) throw new Error('计划或页码已变化，请重新检查');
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
      beforeSubmit();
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
        if (!expected || !fresh || !sameValues(expected, fresh) || !eligible(fresh, p.params)) {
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
      let count = 0;
      for (const old of p.targets) {
        if (state.stop) throw new Error('用户已停止；已完成 ' + count + ' 条');
        const fresh = taskById(old.id);
        if (!fresh || !sameValues(old, fresh) || !eligible(fresh, p.params)) {
          throw new Error('任务 ' + old.id + ' 已变化或不再符合删除条件；已完成 ' + count + ' 条');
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
          if (state.stop) throw new Error('用户已停止；已完成 ' + count + ' 条');
          await confirmDelete(expected, () => stageAction(p, [old.id]));
          submitted = true;
        } finally {
          if (!submitted) {
            const modal = Array.from(document.querySelectorAll('.main-vmok-plugin-modal'))
              .find(x => visible(x) && text(x).includes(expected));
            modal?.querySelector('.main-vmok-plugin-modal__close-icon')?.click();
          }
        }
        await waitRemoved(p, [old.id]);
        count++;
        log('商品素材追投任务已删除 ' + old.id + '；本页累计 ' + count + ' 条');
      }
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
      const fresh = rowsById(table).get(old.id);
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
      let icon;
      try {
        icon = await wait(() => {
          const cell = budgetCellForTask(p, old);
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
      } catch (error) {
        if (/预算位置及编辑按钮等待超时/.test(error.message)) {
          error.code = 'BUDGET_EDITOR_OPEN_TIMEOUT';
          error.taskId = old.id;
        }
        throw error;
      }
      if (state.stop) throw new Error('用户已停止；未打开任务 ' + old.id + ' 的预算编辑框');
      const cell = budgetCellForTask(p, old);
      if (cell !== positioned || !cell.contains(icon) || !budgetAnchorInView(icon)) {
        throw new Error('任务 ' + old.id + ' 的预算编辑按钮已变化，未打开编辑框');
      }
      icon.click();
      try {
        return await wait(() => { try { return budgetPopover(); } catch (_) { return null; } },
          '任务 ' + old.id + ' 的预算编辑弹层', 8000);
      } catch (error) {
        if (/预算编辑弹层等待超时/.test(error.message)) {
          error.code = 'BUDGET_EDITOR_OPEN_TIMEOUT';
          error.taskId = old.id;
        }
        throw error;
      }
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
        const preflight = resume ? null : currentPreview();
        const p = resume ? await resumePreview(existing) : {...preflight.p, scope: taskScope(preflight.t)};
        if (!resume) saveCheckpoint({preview: {...p, orchestrationId, targets: []}, remaining: p.targets, pending: null, deleteModeVersion: 2});
        action = p.params.action;
        phase('正在执行第 ' + p.page + ' 页，共 ' + p.targets.length + ' 条');
        log('开始执行 ' + action + '，任务 ID：' + p.targets.map(x => x.id).join(', '));
        if (p.targets.length) {
          if (isLiveDelete(action)) await deleteLive(p);
          else if (isProductDelete(action)) await deleteProduct(p);
          else await addBudget(p);
        }
        const completedRun = p.orchestrationId || orchestrationId;
        if (completedRun && tabToken) {
          GM_setValue('qc-governor-completed-v2-' + tabToken,
            { orchestrationId: completedRun, action, count: p.targets.length });
        }
        saveCheckpoint(null);
        state.preview = null;
        phase('本页操作完成，请等待平台刷新后再检查下一页');
        report('本页 ' + p.targets.length + ' 条任务已完成；可继续检查当前页或下一页');
        state.lastExec = { ok: true, action, count: p.targets.length, ids: p.targets.map(x => x.id), at: Date.now() };
        return true;
      } catch (error) {
        state.lastExec = { ok: false, action, message: error.message, code: error.code || '', taskId: error.taskId || '', at: Date.now() };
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
          planName: lock.planName, detailUrl: location.href, params, enabledAt: Date.now(), nextAt: Date.now() + 3600000,
          inFlight: false, stage: '', refreshAt: 0, editorRetryCount: 0, zeroVideoRefreshFor: 0 };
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
        if (!schedule.inFlight) {
          schedule.inFlight = true;
          schedule.stage = 'returning-to-plan';
          saveHourlyBudget();
        }
        const target = hourlyPlanUrl(schedule);
        if (!isHourlyPlanPage(schedule, target)) {
          phase('定时已到，正在返回锁定的直播计划');
          location.assign(target.href);
          return;
        }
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
        await openTaskView();
        const table = taskTable();
        if (table.rows.some(row => /共\s*0\s*条视频/.test(text(row))) &&
            schedule.zeroVideoRefreshFor !== schedule.nextAt) {
          schedule.zeroVideoRefreshFor = schedule.nextAt;
          schedule.stage = 'refreshing-empty-material-count';
          saveHourlyBudget();
          phase('素材列表显示共0条视频，刷新后继续本轮追加预算');
          location.reload();
          return;
        }
        schedule.stage = 'executing';
        saveHourlyBudget();
        let succeeded;
        if (checkpoint()) {
          succeeded = await executePage(true);
        } else {
          state.lastPreview = null;
          await previewPage();
          if (!state.lastPreview?.ok) throw new Error(state.lastPreview?.message || state.phase);
          if (!state.preview?.targets.length) {
            state.lastExec = { ok: true, action: 'live-budget', count: 0, ids: [], at: Date.now() };
            succeeded = true;
            log('本轮检查完成：没有符合追加预算条件的任务');
          } else {
            succeeded = await executePage(false);
          }
        }
        if (state.hourlyBudget !== schedule) return;
        if (!succeeded) {
          const message = state.lastExec?.message || state.phase;
          const currentCheckpoint = checkpoint();
          const safeToRetryBudgetEditor = state.lastExec?.code === 'BUDGET_EDITOR_OPEN_TIMEOUT' &&
            currentCheckpoint && !currentCheckpoint.pending && currentCheckpoint.remaining.length > 0 &&
            currentCheckpoint.preview?.params.action === 'live-budget';
          if (safeToRetryBudgetEditor && (Number(schedule.editorRetryCount) || 0) < 1) {
            schedule.refreshAt = Date.now();
            schedule.editorRetryCount = (Number(schedule.editorRetryCount) || 0) + 1;
            schedule.stage = 'refreshing-budget-editor-for-resume';
            saveHourlyBudget();
            log('任务 ' + (state.lastExec.taskId || '') + ' 的预算编辑弹层未打开；刷新后自动按“继续本轮”恢复，最多重试一次');
            phase('预算编辑弹层未打开，刷新后自动继续本轮（第 1 次重试）');
            location.reload();
            return;
          }
          stopHourlyBudget('定时追加暂停：' + message);
          return;
        }
        schedule.inFlight = false;
        schedule.stage = '';
        schedule.refreshAt = 0;
        schedule.editorRetryCount = 0;
        schedule.zeroVideoRefreshFor = 0;
        schedule.nextAt = Date.now() + 3600000;
        saveHourlyBudget();
        log('本轮定时追加已结束，下次执行将在 1 小时后');
        render();
        try {
          const d = detailIdentity();
          const back = one(Array.from(d.drawer.querySelectorAll('button[class*="liveRoomLink-"]'))
            .filter(button => visible(button) && text(button).includes('推直播间')), '返回推直播间首页按钮');
          back.click();
          await wait(() => {
            try {
              const u = urlInfo();
              return location.pathname === '/overall-prom' && u.accountId === schedule.accountId &&
                u.kind === 'live' && !u.detail;
            } catch (_) { return null; }
          }, '返回推直播间首页', 20000);
          phase('本轮追加完成，已返回推直播间首页；下次执行倒计时已启动');
        } catch (error) {
          phase('本轮追加已完成；返回推直播间首页失败：' + error.message);
          log('返回推直播间首页失败：' + error.message);
        }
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
        <div class="panel" style="display:${state.open ? 'flex' : 'none'}"><div class="head"><div><strong>千川调控助手</strong><small>v0.2.4 · 自动定位预算行 · 刷新后续跑一次</small></div><button id="minimize" title="最小化">−</button></div><div class="body">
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
    function installQcAuto(name, statusFn, commands) {
      const channel = 'qc-orchestrator-v2';
      const scope = String(performance.timeOrigin);
      let controller = '';
      let last = null;
      const reply = () => {
        if (!controller) return;
        let status;
        try { status = statusFn(); }
        catch (error) { status = { statusError: error.message }; }
        window.postMessage({ channel, scope, type: 'status', name, at: Date.now(), lastCmd: last, ...status }, controller);
      };
      window.addEventListener('tampermonkey:message', event => {
        const message = event.data;
        if (!message || message.channel !== channel || message.scope !== scope || message.name !== name ||
            typeof event.source !== 'string' || !event.source.startsWith('tampermonkey:')) return;
        if (message.type === 'discover') {
          if (last?.state === 'running' && controller !== event.source) return;
          controller = event.source;
          reply();
          return;
        }
        if (message.type !== 'command' || event.source !== controller || typeof message.id !== 'string' ||
            last?.id === message.id || last?.state === 'running') return;
        const command = Object.hasOwn(commands, message.cmd) ? commands[message.cmd] : null;
        last = { id: message.id, cmd: message.cmd, state: 'running' };
        reply();
        void (async () => {
          try {
            if (!command) throw new Error('未知指令：' + message.cmd);
            const result = await command(message.args || {});
            last = { ...last, state: 'done', result: result ?? null };
          } catch (error) {
            last = { ...last, state: 'error', error: error.message || String(error) };
          }
          reply();
        })();
      });
      setInterval(reply, 700);
    }

    function autoPreview() {
      const p = state.preview;
      return p ? { at: p.at, action: p.params.action, kind: p.kind, accountId: p.accountId, planId: p.planId, page: p.page, size: p.size,
        filters: p.params, rows: p.targets,
        total: p.total == null ? null : p.total, count: p.targets.length, ids: p.targets.map(x => x.id) } : null;
    }
    installQcAuto('governor', () => {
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
})();
