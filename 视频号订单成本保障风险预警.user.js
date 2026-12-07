// ==UserScript==
// @name         视频号订单成本保障风险预警
// @namespace    local.channels.cost-protection-risk
// @version      0.1.12
// @description  按ROI范围扫描在投标准订单，估算成本保障风险并由用户决定是否停止加热
// @match        https://channels.weixin.qq.com/promote/*
// @updateURL    https://raw.githubusercontent.com/xiaomala73-lab/wechat-channels-reorder-assistant/main/%E8%A7%86%E9%A2%91%E5%8F%B7%E8%AE%A2%E5%8D%95%E6%88%90%E6%9C%AC%E4%BF%9D%E9%9A%9C%E9%A3%8E%E9%99%A9%E9%A2%84%E8%AD%A6.user.js
// @downloadURL  https://raw.githubusercontent.com/xiaomala73-lab/wechat-channels-reorder-assistant/main/%E8%A7%86%E9%A2%91%E5%8F%B7%E8%AE%A2%E5%8D%95%E6%88%90%E6%9C%AC%E4%BF%9D%E9%9A%9C%E9%A3%8E%E9%99%A9%E9%A2%84%E8%AD%A6.user.js
// @run-at       document-idle
// @noframes
// @grant        GM_getValue
// @grant        GM_setValue
// ==/UserScript==

(function () {
  'use strict';

  const ROOT = 'channels-cost-protection-risk';
  if (window.top !== window.self || document.getElementById(ROOT)) return;

  const PREF_KEY = ROOT + ':preferences:v1';
  const savedPreferences = GM_getValue(PREF_KEY, {}) || {};
  const defaults = Object.assign({ roiMinimum: '', roiMaximum: '', panelPosition: null }, savedPreferences);
  if (!Object.prototype.hasOwnProperty.call(savedPreferences, 'roiMaximum') && savedPreferences.roiMinimum != null) {
    defaults.roiMaximum = String(savedPreferences.roiMinimum);
    defaults.roiMinimum = '';
  }
  const state = { stopConfirmation: null, scanning: false, stopping: false, stopProgress: '', complete: false, page: 0, totalPages: 0, account: '', rows: [], error: '' };
  const host = document.createElement('div');
  host.id = ROOT;
  host.style.cssText = 'position:fixed;inset:0;z-index:2147483646;pointer-events:none';
  document.documentElement.appendChild(host);
  const shadow = host.attachShadow({ mode: 'open' });

  const css = `<style>
    :host{font:13px/1.5 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;color:#1e293b}*{box-sizing:border-box}
    button,input{font:inherit}button{cursor:pointer}button:disabled{opacity:.48;cursor:not-allowed}
    .launcher{pointer-events:auto;position:fixed;right:0;top:39%;z-index:2147483646;width:34px;min-height:122px;border:1px solid #d6e7ff;border-right:0;border-radius:12px 0 0 12px;background:#087bff;color:white;padding:10px 7px;writing-mode:vertical-rl;box-shadow:0 5px 18px #0b64bb44;font-weight:700}
    .panel{pointer-events:auto;position:fixed;width:min(410px,calc(100vw - 24px));height:calc(100dvh - 24px);display:flex;flex-direction:column;border:1px solid #dce5f1;border-radius:17px;background:#f8fbff;box-shadow:0 18px 45px #22334d35;overflow:hidden}
    .head{flex:none;display:flex;align-items:center;justify-content:space-between;padding:13px 15px;background:white;border-bottom:1px solid #e4eaf2;cursor:move;touch-action:none;user-select:none}.head strong{font-size:15px}.head small{display:block;color:#738196;font-size:11px}.head button{width:30px;height:30px;border:0;border-radius:50%;background:#eef2f7;color:#5a6473;font-size:19px;cursor:pointer}
    .body{min-height:0;overflow:auto;padding:13px}.card{padding:12px;margin-bottom:11px;border:1px solid #e1e8f1;border-radius:12px;background:white}.title{font-weight:700;margin-bottom:7px}.muted{color:#697789;font-size:11px}.hint{color:#697789;font-size:11px;margin-top:7px}.status{padding:9px 10px;background:#eaf3ff;color:#135fae;border-radius:9px;font-weight:700;overflow-wrap:anywhere}
    input{width:100%;padding:8px 9px;border:1px solid #ccd8e8;border-radius:8px;outline:0;background:white;color:#1e293b}input:focus{border-color:#087bff;box-shadow:0 0 0 3px #087bff18}
    .row{display:flex;gap:8px;align-items:center;margin-top:9px}.row label{flex:1;min-width:0}.row input{width:96px;flex:none}.rangeRow{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:9px}.rangeField{min-width:0}.rangeField label{display:block;margin-bottom:4px;color:#536273;font-size:11px}.rangeField input{width:100%}.btn{border:1px solid #c9dcf7;border-radius:9px;background:white;color:#0765d5;padding:8px 10px;font-weight:700}.btn.primary{width:100%;background:#087bff;border-color:#087bff;color:white}.btn.danger{color:#c7423d;border-color:#ffd2ce;background:#fff;white-space:nowrap}.btn.batch{width:100%;margin-top:8px}
    .progress{height:6px;margin-top:9px;overflow:hidden;border-radius:8px;background:#eaf0f7}.progress span{display:block;height:100%;border-radius:inherit;background:#087bff;transition:width .2s}.progress.indeterminate span{width:35%;animation:slide 1.1s ease-in-out infinite alternate}@keyframes slide{from{transform:translateX(0)}to{transform:translateX(185%)}}
    .stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px;margin-top:9px}.stat{min-width:0;padding:8px;background:#f4f7fb;border-radius:8px}.stat b{display:block;font-size:16px;color:#1e293b}.stat span{display:block;color:#697789;font-size:10px;overflow-wrap:anywhere}
    .list{display:grid;gap:8px;margin-top:9px}.item{padding:10px;border:1px solid #e6ecf3;border-radius:10px;background:#fff}.itemTop{display:flex;justify-content:space-between;gap:8px;align-items:flex-start}.item b{min-width:0;overflow-wrap:anywhere}.badge{flex:none;padding:2px 7px;border-radius:99px;background:#fff1e8;color:#a44915;font-size:10px;font-weight:700}.item .meta{margin-top:5px;color:#536273;font-size:11px;overflow-wrap:anywhere}.item .flag{color:#a44915;font-weight:700}.itemActions{display:flex;justify-content:flex-end;margin-top:8px}.error{margin-top:8px;padding:8px 9px;border-radius:8px;background:#fff1f0;color:#a12622;font-weight:700;overflow-wrap:anywhere}
    .confirmBackdrop{position:absolute;inset:59px 0 0;z-index:4;background:#f8fbffed}.confirmLayer{position:absolute;inset:66px 12px auto;max-height:calc(100% - 78px);z-index:5;display:flex;flex-direction:column;min-height:0;padding:18px;border:1px solid #dce5f1;border-radius:13px;background:#fff;box-shadow:0 0 0 14px #f8fbffed,0 8px 26px #22334d22}.confirmHeading{display:flex;gap:10px;align-items:center}.confirmHeading h3{margin:0;font-size:16px}.confirmHeading p{margin:3px 0 0;color:#738196;font-size:12px}.confirmIcon{display:grid;place-items:center;width:34px;height:34px;border-radius:50%;background:#fff1e8;color:#c36522;font-weight:800;font-size:20px}.confirmText{margin:15px 0 12px;color:#536273;font-size:12px}.confirmOrders{flex:1;min-height:0;overflow:auto;list-style:none;margin:0;padding:0}.confirmOrders li{padding:10px 11px;margin-bottom:8px;border:1px solid #e1e8f1;border-radius:9px;background:#f8fbff}.confirmOrders strong,.confirmOrders span,.confirmOrders small{display:block;overflow-wrap:anywhere}.confirmOrders span{margin-top:3px;color:#536273;font-size:11px}.confirmOrders small{margin-top:3px;color:#738196}.confirmHint{margin:12px 0;color:#738196;font-size:11px}.confirmActions{display:flex;gap:8px}.confirmActions button{flex:1}.confirmActions .danger{color:#fff;background:#d94841;border-color:#d94841}
  </style>`;
  let open = false;
  function clampPosition(left, top) {
    const panel = shadow.querySelector('.panel');
    const width = panel?.offsetWidth || Math.min(410, innerWidth - 24);
    const height = panel?.offsetHeight || innerHeight - 24;
    return {
      left: Math.max(8, Math.min(Math.round(left), innerWidth - width - 8)),
      top: Math.max(8, Math.min(Math.round(top), innerHeight - height - 8))
    };
  }
  function defaultPosition() {
    const width = Math.min(410, innerWidth - 24);
    return clampPosition(innerWidth >= 850 ? innerWidth - width - 434 : innerWidth - width - 12, innerWidth >= 850 ? 12 : 62);
  }
  function currentPosition() {
    const saved = defaults.panelPosition;
    return saved && Number.isFinite(saved.left) && Number.isFinite(saved.top)
      ? clampPosition(saved.left, saved.top)
      : defaultPosition();
  }
  function bindPanelDrag() {
    const panel = shadow.querySelector('.panel');
    const head = shadow.querySelector('.head');
    if (!panel || !head) return;
    head.addEventListener('pointerdown', event => {
      if (event.button !== 0 || event.target.closest('button')) return;
      const rect = panel.getBoundingClientRect();
      const offsetX = event.clientX - rect.left;
      const offsetY = event.clientY - rect.top;
      head.setPointerCapture(event.pointerId);
      const move = moveEvent => {
        const position = clampPosition(moveEvent.clientX - offsetX, moveEvent.clientY - offsetY);
        defaults.panelPosition = position;
        panel.style.left = position.left + 'px';
        panel.style.top = position.top + 'px';
      };
      const finish = () => {
        head.removeEventListener('pointermove', move);
        head.removeEventListener('pointerup', finish);
        head.removeEventListener('pointercancel', finish);
        GM_setValue(PREF_KEY, defaults);
      };
      head.addEventListener('pointermove', move);
      head.addEventListener('pointerup', finish, { once: true });
      head.addEventListener('pointercancel', finish, { once: true });
      event.preventDefault();
    });
  }

  function clean(value) { return String(value == null ? '' : value).trim().replace(/\s+/g, ' '); }
  function esc(value) { return String(value == null ? '' : value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
  function visible(el) { if (!el || !el.isConnected) return false; const r = el.getBoundingClientRect(), s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.display !== 'none' && s.visibility !== 'hidden'; }
  function number(value) {
    const normalized = clean(value).normalize('NFKC').replace(/[￥¥元,\s]/g, '');
    if (!/^-?(?:\d+|\d*\.\d+)$/.test(normalized)) return null;
    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? parsed : null;
  }
  function roiNumber(value) {
    const normalized = clean(value).normalize('NFKC').replace(/,/g, '');
    const match = normalized.match(/-?(?:\d+\.?\d*|\.\d+)/);
    if (!match) return null;
    const parsed = Number(match[0]);
    return Number.isFinite(parsed) ? parsed : null;
  }
  function orderTable() {
    return [...document.querySelectorAll('table')].find(table => {
      const header = [...table.querySelectorAll('thead tr')].flatMap(row => [...row.cells]).map(cell => clean(cell.innerText));
      return ['订单信息','投放进度','订单状态'].every(label => header.includes(label)) && header.includes('出价(ROI)');
    }) || null;
  }
  function isList() {
    return location.origin === 'https://channels.weixin.qq.com' && /\/promote\/pages\/platform\/order-list\/?$/.test(location.pathname) && !!orderTable();
  }
  function accountName() { return clean(document.querySelector('.account-info .name')?.innerText); }
  function readRows() {
    const table = orderTable();
    if (!table) throw new Error('请打开订单管理中的标准订单列表');
    const header = [...table.querySelectorAll('thead tr:last-child th, thead tr:last-child td')].map(cell => clean(cell.innerText));
    const index = label => header.indexOf(label);
    const required = ['订单信息','投放进度','订单状态','出价(ROI)','直接成交ROI','直接成交订单数'];
    if (required.some(label => index(label) < 0)) throw new Error('订单表缺少必需列：' + required.filter(label => index(label) < 0).join('、'));
    return [...table.querySelectorAll('tbody tr')].filter(visible).map(row => {
      const cells = [...row.querySelectorAll(':scope > td')];
      if (cells.length < header.length - 1) return null;
      const first = clean(cells[index('订单信息')]?.innerText);
      const id = (first.match(/\b\d{10,}_\d+\b/) || [])[0];
      if (!id) return null;
      const progress = clean(cells[index('投放进度')]?.innerText).normalize('NFKC').match(/([\d,.]+)\s*\/\s*[￥¥]?\s*([\d,.]+)/);
      const bidText = clean(cells[index('出价(ROI)')]?.innerText);
      const bid = number(bidText);
      const roi = roiNumber(cells[index('直接成交ROI')]?.innerText);
      const count = number(cells[index('直接成交订单数')]?.innerText);
      const amountIndex = index('直接成交金额');
      const name = first.split(/短视频加热|直播加热/)[0].trim();
      return {
        id, name, promoteType: first.includes('直播加热') ? '直播' : first.includes('短视频加热') ? '短视频' : '未知类型',
        spent: progress ? number(progress[1]) : null, budget: progress ? number(progress[2]) : null,
        status: clean(cells[index('订单状态')]?.innerText), bidText, bid, bidIsCost: /[￥¥元]/.test(bidText),
        roi, count, amount: amountIndex >= 0 ? number(cells[amountIndex]?.innerText) : null,
        page: pageNumber(), row
      };
    }).filter(Boolean);
  }
  function pageNumber() {
    const direct = Number(clean(document.querySelector('.finder-ui-desktop-pagination__num_current')?.innerText));
    if (Number.isInteger(direct) && direct > 0) return direct;
    const input = document.querySelector('.finder-ui-desktop-pagination__input');
    const fromInput = Number(input?.value);
    return Number.isInteger(fromInput) && fromInput > 0 ? fromInput : 1;
  }
  function maxPage() {
    const pager = document.querySelector('.finder-ui-desktop-pagination');
    const nums = [...(pager?.querySelectorAll('.finder-ui-desktop-pagination__num') || [])]
      .map(el => Number(clean(el.innerText))).filter(value => Number.isInteger(value) && value > 0);
    return Math.max(1, ...nums);
  }
  function orderTotal() {
    const match = document.body.innerText.match(/订单总数（\s*([\d,]+)\s*）/);
    return match ? number(match[1]) : null;
  }
  function setInput(input, value) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    if (!setter) throw new Error('无法操作平台页码输入框');
    setter.call(input, String(value));
    input.dispatchEvent(new Event('input', { bubbles:true }));
    input.dispatchEvent(new Event('change', { bubbles:true }));
  }
  function rowsSignature(rows = readRows()) { return rows.map(row => row.id + ':' + row.spent).join('|'); }
  async function waitForPage(page, previousSignature = '') {
    const deadline = Date.now() + 15000;
    let last = '';
    let stable = 0;
    while (Date.now() < deadline) {
      if (!isList()) throw new Error('扫描期间已离开标准订单列表');
      if (pageNumber() === page) {
        const rows = readRows();
        const sig = rowsSignature(rows);
        if (sig && sig !== previousSignature && sig === last) { if (!stable) stable = Date.now(); if (Date.now() - stable >= 350) return rows; }
        else { last = sig; stable = 0; }
      }
      await new Promise(resolve => setTimeout(resolve, 150));
    }
    throw new Error('等待第 ' + page + ' 页订单加载超时');
  }
  async function gotoPage(target) {
    if (pageNumber() === target) return waitForPage(target);
    const previousSignature = rowsSignature();
    const pager = document.querySelector('.finder-ui-desktop-pagination');
    const input = pager?.querySelector('input.finder-ui-desktop-pagination__input');
    const jump = [...(pager?.querySelectorAll('a,button') || [])].find(el => clean(el.innerText) === '跳转');
    if (!input || !jump) throw new Error('找不到平台订单分页跳转控件');
    setInput(input, target);
    jump.click();
    return waitForPage(target, previousSignature);
  }
  function statusFilter() {
    const field = document.querySelector('.finder-card .finder-ui-desktop-form__dropdowncascade-label');
    if (!field) throw new Error('找不到平台订单状态筛选器');
    return field;
  }
  function selectedStatuses(field = statusFilter()) {
    const summary = clean(field.querySelector('dt')?.innerText);
    if (!summary || summary === '选择订单状态') return [];
    return [...field.querySelectorAll('li')]
      .map(li => clean(li.querySelector('[title]')?.getAttribute('title') || li.innerText))
      .filter(label => summary.includes(label));
  }
  function checkedStatuses(field = statusFilter()) {
    return [...field.querySelectorAll('li')]
      // checked 样式类在详情返回、取消勾选后可能残留；以原生复选框状态为准。
      .filter(li => {
        const input = li.querySelector('input[type="checkbox"]');
        return input ? input.checked : li.classList.contains('checked');
      })
      .map(li => clean(li.querySelector('[title]')?.getAttribute('title') || li.innerText));
  }
  async function setStatusFilters(statuses) {
    const field = statusFilter();
    const menu = field.querySelector('.finder-ui-desktop-dropdown-menu');
    const isMenuOpen = () => menu && getComputedStyle(menu).display !== 'none';
    if (!isMenuOpen()) field.querySelector('dt')?.click();
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline && !isMenuOpen()) {
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    if (!isMenuOpen()) {
      throw new Error('无法打开平台订单状态筛选菜单');
    }
    const desired = new Set(statuses);
    for (const li of field.querySelectorAll('li')) {
      const label = clean(li.querySelector('[title]')?.getAttribute('title') || li.innerText);
      const currentlySelected = checkedStatuses(field).includes(label);
      if (currentlySelected !== desired.has(label)) {
        li.querySelector('.finder-ui-desktop-dropdown__list-ele-contain')?.click();
        const changeDeadline = Date.now() + 1000;
        while (Date.now() < changeDeadline && checkedStatuses(field).includes(label) !== desired.has(label)) {
          await new Promise(resolve => setTimeout(resolve, 50));
        }
      }
    }
    const actual = checkedStatuses(field);
    if (actual.length !== desired.size || actual.some(label => !desired.has(label))) {
      throw new Error('无法确认平台订单状态筛选已设置');
    }
    if (isMenuOpen()) field.querySelector('dt')?.click();
    const closeDeadline = Date.now() + 2000;
    while (Date.now() < closeDeadline && isMenuOpen()) await new Promise(resolve => setTimeout(resolve, 50));
    if (isMenuOpen()) throw new Error('订单状态菜单未能收起，未提交筛选');
  }
  async function applyStatusFilter(expectedStatuses) {
    // 切换复选项时平台也可能临时重建表头，等到表格可读后再采集基线。
    await waitStopState(() => isList(), '筛选前订单列表加载');
    const beforeTotal = orderTotal();
    const beforeSignature = rowsSignature();
    const expected = new Set(expectedStatuses);
    const alreadyApplied = selectedStatuses().length === expected.size && selectedStatuses().every(label => expected.has(label));
    const button = [...document.querySelectorAll('.finder-card button')].find(el => clean(el.innerText) === '筛选');
    if (!button) throw new Error('找不到平台“筛选”按钮');
    button.click();
    const deadline = Date.now() + 15000;
    let lastSignature = '';
    let stableSince = 0;
    while (Date.now() < deadline) {
      if (!/\/promote\/pages\/platform\/order-list\/?$/.test(location.pathname)) throw new Error('筛选期间已离开标准订单列表');
      if (!isList()) {
        await new Promise(resolve => setTimeout(resolve, 150));
        continue;
      }
      const rows = readRows();
      const total = orderTotal();
      const signature = rowsSignature(rows);
      const rowsMatch = expected.size === 0
        ? true
        : rows.length > 0 && rows.every(row => [...expected].some(status => row.status.includes(status)));
      const changed = (total !== null && beforeTotal !== null && total !== beforeTotal) || signature !== beforeSignature;
      const settledSignature = String(total) + ':' + signature;
      const totalMatchesRows = total !== null && total >= rows.length && !(total === 0 && rows.length > 0);
      if (signature && settledSignature === lastSignature) {
        if (!stableSince) stableSince = Date.now();
        if (Date.now() - stableSince >= 350 && totalMatchesRows && rowsMatch && (changed || alreadyApplied)) return;
      } else {
        lastSignature = settledSignature;
        stableSince = 0;
      }
      await new Promise(resolve => setTimeout(resolve, 150));
    }
    throw new Error(expected.has('加热中')
      ? '已勾选“加热中”并点击筛选，但列表仍未确认只显示在投订单，已停止扫描，结果未完成'
      : '已提交恢复原订单状态筛选，但平台列表未确认更新，已停止扫描，结果未完成');
  }
  function assess(row) {
    const active = /加热中|投放中/.test(row.status) && !/已结束|已取消|审核未通过/.test(row.status);
    const minimumRoi = defaults.roiMinimum === '' ? null : Number(defaults.roiMinimum);
    const maximumRoi = defaults.roiMaximum === '' ? null : Number(defaults.roiMaximum);
    const matchesRoi = Number.isFinite(row.roi) && (minimumRoi === null || row.roi >= minimumRoi) && (maximumRoi === null || row.roi <= maximumRoi);
    if (!active || !matchesRoi) return null;
    if (!row.bidIsCost || !(row.bid > 0)) return { ...row, estimate: null, risk: false, note: 'ROI 出价目标：赔付预期消耗口径未知，无法可靠估算' };
    if (!(row.spent > 0) || !(row.count > 0)) return { ...row, estimate: null, risk: false, note: '当前无有效样本，无法按成交成本外推' };
    const currentCPA = row.spent / row.count;
    const forecastConversions = row.budget > 0 ? row.budget / currentCPA : null;
    const expectedSpend = Number.isFinite(forecastConversions) ? row.bid * forecastConversions : null;
    const ratio = expectedSpend > 0 ? row.budget / expectedSpend : null;
    const risk = Number.isFinite(ratio) && ratio > 1.2;
    const cashGate = row.spent >= 300;
    const conversionGate = row.count >= 2;
    const qualification = cashGate && conversionGate
      ? '消耗及成交数已达常见门槛；支付方式、有效成交及其他资格仍需核实'
      : `预测风险；当前${cashGate ? '' : '未达到300元消耗门槛'}${!cashGate && !conversionGate ? '，' : ''}${conversionGate ? '' : '未达到2次成交门槛'}`;
    return {
      ...row, estimate: { currentCPA, forecastConversions, expectedSpend, ratio }, risk,
      note: risk ? qualification : '目前趋势未超过严格120%线'
    };
  }
  function allActiveRows() { return state.rows.filter(row => /加热中|投放中/.test(row.status) && !/已结束|已取消|审核未通过/.test(row.status)); }
  function candidates() {
    const minimumRoi = defaults.roiMinimum === '' ? null : Number(defaults.roiMinimum);
    const maximumRoi = defaults.roiMaximum === '' ? null : Number(defaults.roiMaximum);
    if ((minimumRoi !== null && (!Number.isFinite(minimumRoi) || minimumRoi < 0)) ||
        (maximumRoi !== null && (!Number.isFinite(maximumRoi) || maximumRoi < 0)) ||
        (minimumRoi === null && maximumRoi === null) ||
        (minimumRoi !== null && maximumRoi !== null && minimumRoi > maximumRoi)) return [];
    return allActiveRows().filter(row => !stopRecord(row.id)).map(row => assess(row)).filter(Boolean);
  }
  function groupedCandidates() {
    const matches = candidates();
    return {
      below: matches.filter(row => row.estimate && !row.risk),
      above: matches.filter(row => row.estimate && row.risk),
      unknown: matches.filter(row => !row.estimate || !Number.isFinite(row.estimate.ratio))
    };
  }
  function readRoiRange() {
    const minText = shadow.querySelector('#minimum')?.value.trim() || '';
    const maxText = shadow.querySelector('#maximum')?.value.trim() || '';
    const min = minText === '' ? null : Number(minText);
    const max = maxText === '' ? null : Number(maxText);
    if (min === null && max === null) throw new Error('请至少填写 ROI 下限或上限');
    if ((min !== null && (!Number.isFinite(min) || min < 0)) || (max !== null && (!Number.isFinite(max) || max < 0))) throw new Error('ROI 上下限须为0或正数');
    if (min !== null && max !== null && min > max) throw new Error('ROI 下限不能大于上限');
    defaults.roiMinimum = minText;
    defaults.roiMaximum = maxText;
    GM_setValue(PREF_KEY, defaults);
  }
  async function scan() {
    if (state.scanning || state.stopping || state.stopConfirmation) return;
    if (!isList()) { state.error = '请先进入视频号加热平台 → 订单管理 → 标准订单'; render(); return; }
    state.scanning = true; state.complete = false; state.error = ''; state.rows = []; state.page = 0;
    const account = accountName();
    if (!account) { state.scanning = false; state.error = '未读到账户名称，请确认平台页面已加载'; render(); return; }
    state.account = account;
    const startPage = pageNumber();
    let originalStatuses = [];
    let filterChanged = false;
    try {
      originalStatuses = checkedStatuses();
      filterChanged = true;
      await setStatusFilters(['加热中']);
      await applyStatusFilter(['加热中']);
      await new Promise(resolve => setTimeout(resolve, 300));
      const pages = maxPage();
      if (pages > 20) throw new Error('“加热中”筛选后仍超过20页，已停止扫描以避免读取过大的结果集');
      state.totalPages = pages;
      const found = new Map();
      for (let page = 1; page <= pages; page++) {
        if (!isList() || accountName() !== account) throw new Error('扫描期间页面或账户发生变化，已停止');
        const rows = await gotoPage(page);
        if (!rows.length || rows.some(row => !/加热中|投放中/.test(row.status) || /已结束|已取消|审核未通过/.test(row.status))) {
          throw new Error(`第 ${page} 页含非在投订单或未读到订单，已停止并标记为未完成`);
        }
        for (const row of rows) found.set(row.id, { ...row, page });
        state.rows = [...found.values()]; state.page = page; render();
      }
      state.rows = [...found.values()];
      state.complete = true;
    } catch (error) { state.error = error.message; }
    finally {
      if (isList() && accountName() === account && filterChanged) {
        try {
          await setStatusFilters(originalStatuses);
          await applyStatusFilter(originalStatuses);
          const restoredPage = Math.min(startPage, maxPage());
          if (pageNumber() !== restoredPage) await gotoPage(restoredPage);
        } catch (restoreError) {
          state.error = (state.error ? state.error + '；' : '') + '恢复原筛选或页码失败：' + restoreError.message;
        }
      } else if (isList() && accountName() === account && pageNumber() !== startPage) {
        await gotoPage(startPage).catch(() => {});
      }
      state.scanning = false; render();
    }
  }
  // 只读取可见弹窗；平台会预先渲染隐藏的确认框和“已停止”反馈。
  function platformDialogs() {
    return [...document.querySelectorAll('.finder-ui-desktop-dialog')].filter(visible);
  }
  function dialogWithTitle(title) {
    const matches = platformDialogs().filter(el => clean(el.querySelector('.finder-ui-desktop-dialog__title')?.innerText) === title);
    if (matches.length > 1) throw new Error('出现多个“' + title + '”窗口，已暂停');
    return matches[0] || null;
  }
  function stopRecord(id) {
    return (GM_getValue(ROOT + ':stop-requests:v1', {}) || {})[state.account + ':' + id];
  }
  function recordStop(id, status) {
    const key = ROOT + ':stop-requests:v1';
    const records = GM_getValue(key, {}) || {};
    records[state.account + ':' + id] = { status, time: Date.now() };
    GM_setValue(key, records);
  }
  function assertStopAccount() {
    if (accountName() !== state.account) throw new Error('账户已变化，已停止操作');
  }
  // 状态等待使用 DOM 观察，短周期补查 URL 与计算样式；绝不把固定延时当成功。
  function waitStopState(check, label, timeout = 15000) {
    return new Promise((resolve, reject) => {
      let observer, timer, poll, done = false;
      const finish = (error, value) => {
        if (done) return;
        done = true; observer?.disconnect(); clearTimeout(timer); clearInterval(poll);
        error ? reject(error) : resolve(value);
      };
      const inspect = () => {
        if (done) return;
        try { assertStopAccount(); const value = check(); if (value) finish(null, value); }
        catch (error) { finish(error); }
      };
      observer = new MutationObserver(inspect);
      observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, characterData: true });
      timer = setTimeout(() => finish(new Error(label + '等待超时；请核对平台，脚本不会自动重复提交')), timeout);
      poll = setInterval(inspect, 200);
      inspect();
    });
  }
  async function prepareStopList() {
    await waitStopState(() => {
      if (!isList()) return false;
      const field = document.querySelector('.finder-card .finder-ui-desktop-form__dropdowncascade-label');
      const filterButton = [...document.querySelectorAll('.finder-card button')].find(el => visible(el) && clean(el.innerText) === '筛选');
      return field && visible(field) && filterButton;
    }, '在投订单列表控件加载');
    // 平台刷新列表可能丢失筛选，不能沿用上一笔的页数与状态。
    // 每笔重新提交筛选；若恰逢平台重建覆盖了筛选，只重新筛选，不重复停止订单。
    for (let attempt = 0; attempt < 2; attempt++) {
      assertStopAccount();
      await setStatusFilters(['加热中']);
      await applyStatusFilter(['加热中']);
      const rows = await gotoPage(pageNumber());
      const checked = checkedStatuses(), selected = selectedStatuses();
      const activeOnly = rows.length > 0 && rows.every(row => /加热中|投放中/.test(row.status) && !/已结束|已取消|结束中|结算中|审核未通过/.test(row.status));
      if (checked.length === 1 && checked[0] === '加热中' && selected.length === 1 && selected[0] === '加热中' && activeOnly) {
        const pages = maxPage();
        if (pages > 20) throw new Error('重新筛选后确认“加热中”列表仍超过20页，请缩小日期范围后重新扫描');
        return;
      }
    }
    throw new Error('返回后未能恢复并核验“加热中”筛选；未操作下一笔订单');
  }
  async function locateStopOrder(item) {
    await prepareStopList();
    const pages = maxPage();
    // 恢复筛选、其他订单结束后，扫描时的页码只作为提示，最终必须按编号寻找。
    const order = [...new Set([pageNumber(), Math.min(item.page, pages),
      ...Array.from({ length: pages }, (_, i) => i + 1)])];
    for (const page of order) {
      assertStopAccount();
      const found = (await gotoPage(page)).find(row => row.id === item.id);
      if (found) return found;
    }
    throw new Error('未找到在投订单 ' + item.id + '，请重新扫描');
  }
  function validateStopCandidate(item, fresh, groupKey) {
    if (!fresh || fresh.id !== item.id || fresh.name !== item.name || fresh.budget !== item.budget ||
        fresh.bid !== item.bid || fresh.bidIsCost !== item.bidIsCost) {
      throw new Error('订单编号、名称、预算或出价发生变化，请重新扫描');
    }
    const assessed = assess(fresh);
    const group = !assessed?.estimate ? 'unknown' : assessed.risk ? 'above' : 'below';
    if (!assessed || group !== groupKey) throw new Error('订单 ' + item.id + ' 的实时 ROI 或风险分组已变化，未停止该订单，请重新扫描');
    return assessed;
  }
  function listStopNotice(text) {
    return [...document.querySelectorAll('div,span,p')].some(el => visible(el) && clean(el.innerText) === text);
  }
  function stopSubmittedState(id) {
    if (!isList()) return false;
    const row = readRows().find(row => row.id === id);
    return row && /^(?:结算中|结束中|已停止加热|已结束(?:\s*[-－—]\s*.*)?)$/.test(clean(row.status));
  }
  async function processStop(item, groupKey) {
    if (stopRecord(item.id)) throw new Error('订单 ' + item.id + ' 已提交或结果待核对，请先核对平台，勿重复停止');
    const fresh = validateStopCandidate(item, await locateStopOrder(item), groupKey);
    if (platformDialogs().length) throw new Error('已有平台弹窗，请先人工处理');
    await waitStopState(() => !listStopNotice('结束订单成功') && !listStopNotice('结束订单失败'), '上一笔操作提示消退', 10000);
    const links = [...fresh.row.querySelectorAll('a')].filter(a => visible(a) && clean(a.innerText) === '更多');
    if (links.length !== 1) throw new Error('未找到该订单唯一的“更多”入口');
    const more = links[0];
    // 浮层会移动到 body；优先跟踪原节点。首次延迟创建时，仅接受此次点击后唯一新显示的菜单。
    const wrapper = more.closest('.finder-ui-desktop-popover__wrp');
    if (!wrapper) throw new Error('未找到与该订单关联的更多菜单');
    let popover = wrapper.querySelector('.finder-ui-desktop-popover');
    if (visible(popover)) more.click();
    await waitStopState(() => !visible(popover), '收起订单旧菜单');
    const before = new Map([...document.querySelectorAll('.finder-ui-desktop-popover')].map(el => [el, visible(el)]));
    const endEntries = menu => [...menu.querySelectorAll('.finder-ui-desktop-popover__desc div')]
      .filter(el => visible(el) && clean(el.innerText) === '结束订单');
    if ([...before].some(([menu, shown]) => shown && endEntries(menu).length)) throw new Error('已有其他订单的结束菜单打开，请先收起');
    more.click();
    const end = await waitStopState(() => {
      if (!isList()) throw new Error('已离开标准订单列表，未结束订单');
      if (!fresh.row.isConnected || !more.isConnected) throw new Error('目标订单行已更新，请重新扫描');
      if (!popover) {
        const newlyShown = [...document.querySelectorAll('.finder-ui-desktop-popover')]
          .filter(menu => visible(menu) && before.get(menu) !== true && endEntries(menu).length);
        if (newlyShown.length > 1) throw new Error('本次出现多个结束菜单，未提交');
        popover = newlyShown[0] || null;
      }
      if (!popover || !visible(popover)) return false;
      const entries = endEntries(popover);
      if (entries.length !== 1) throw new Error('该订单菜单中“结束订单”入口不唯一');
      return entries[0];
    }, '该订单的结束菜单');
    assertStopAccount();
    validateStopCandidate(item, readRows().find(row => row.id === item.id), groupKey);
    if (platformDialogs().length || !visible(end) || !fresh.row.isConnected || !more.isConnected) throw new Error('结束前页面状态发生变化，未提交');
    // 此菜单会直接提交，无二次平台确认；用户已在助手面板内确认本批清单。
    recordStop(item.id, 'pending');
    end.click();
    await waitStopState(() => {
      if (!isList()) throw new Error('结束订单后离开列表，结果待人工核对');
      if (listStopNotice('结束订单失败')) throw new Error('平台提示“结束订单失败”，结果待核对，不自动重试');
      return stopSubmittedState(item.id) || listStopNotice('结束订单成功');
    }, '平台结束订单反馈', 25000);
    recordStop(item.id, 'submitted');
    state.rows = state.rows.filter(row => row.id !== item.id);
    if (more.isConnected && visible(popover)) more.click();
  }
  async function runStopItems(items, groupKey, label) {
    state.stopping = true; state.error = ''; state.stopProgress = '正在准备停止并复核在投订单…'; render();
    const originalPage = pageNumber();
    let originalStatuses, confirmed = 0, currentId = "";
    try {
      originalStatuses = checkedStatuses();
      for (let index = 0; index < items.length; index++) {
        state.stopProgress = label + '：正在处理 ' + (index + 1) + '/' + items.length + ' · ' + items[index].id;
        render();
        currentId = items[index].id;
        await processStop(items[index], groupKey);
        confirmed++;
      }
      state.error = '平台已确认提交停止 ' + confirmed + ' 笔；平台提示约20分钟后生效，请稍后核验。';
    } catch (error) {
      confirmed = items.filter(item => stopRecord(item.id)?.status === 'submitted').length;
      state.error = '已确认提交 ' + confirmed + '/' + items.length + ' 笔；已暂停' + (currentId ? '（订单 ' + currentId + '）' : '') + '：' + error.message;
    } finally {
      if (isList() && accountName() === state.account && originalStatuses) {
        try {
          await setStatusFilters(originalStatuses);
          await applyStatusFilter(originalStatuses);
          await gotoPage(Math.min(originalPage, maxPage()));
        } catch (error) { state.error += '；恢复筛选失败：' + error.message; }
      }
      state.stopping = false; state.stopProgress = ''; render();
    }
  }
  function requestStopConfirmation(items, groupKey, label) {
    if (state.scanning || state.stopping || state.stopConfirmation) return;
    if (!isList() || accountName() !== state.account) { state.error = '账户或页面已变化，请重新扫描'; render(); return; }
    // 保留本次已扫描的清单，执行时仍逐单核验，不把后来出现的订单自动加入。
    state.stopConfirmation = { items: items.slice(), groupKey, label, account: state.account };
    state.error = ''; open = true; render();
    shadow.querySelector('#cancel-stop-confirmation')?.focus({ preventScroll: true });
  }
  function cancelStopConfirmation() {
    state.stopConfirmation = null;
    render();
  }
  async function confirmStopSelection() {
    const pending = state.stopConfirmation;
    if (!pending || state.stopping || state.scanning) return;
    state.stopConfirmation = null; // 同步消费确认，重复点击不会启动第二批。
    if (!isList() || accountName() !== pending.account || state.account !== pending.account) {
      state.error = '确认期间账户或页面已变化，请重新扫描'; render(); return;
    }
    await runStopItems(pending.items, pending.groupKey, pending.label);
  }
  function startPauseFlow(id) {
    if (state.scanning || state.stopping || state.stopConfirmation) return;
    const item = candidates().find(row => row.id === id);
    if (!item) return;
    requestStopConfirmation([item], !item.estimate ? 'unknown' : item.risk ? 'above' : 'below', '停止加热');
  }
  function bulkStop(groupKey) {
    if (state.stopConfirmation) return;
    if (!state.complete || state.scanning || state.stopping || !isList() || accountName() !== state.account) {
      state.error = '请在订单列表完成扫描后再批量停止'; render(); return;
    }
    if (!['above', 'below'].includes(groupKey)) return;
    const rows = groupedCandidates()[groupKey];
    if (!rows.length) return;
    requestStopConfirmation(rows, groupKey, groupKey === 'above' ? '超过赔付线' : '未超过赔付线');
  }
  function renderStopConfirmation() {
    const pending = state.stopConfirmation;
    if (!pending) return '';
    const rows = pending.items.map(row => '<li><strong>' + esc(row.name || '未命名') +
      '</strong><span>' + esc(row.id) + '</span><small>ROI ' + esc(row.roi) + ' · 消耗 ¥' + esc(row.spent) + '/¥' + esc(row.budget) + '</small></li>').join('');
    return '<div class="confirmBackdrop" aria-hidden="true"></div><section class="confirmLayer" role="dialog" aria-modal="true" aria-labelledby="stop-confirm-title">' +
      '<div class="confirmHeading"><span class="confirmIcon">!</span><div><h3 id="stop-confirm-title">确认停止 ' + pending.items.length + ' 笔订单</h3><p>' + esc(pending.label) + '</p></div></div>' +
      '<p class="confirmText">确认后将从列表的“更多 → 结束订单”逐笔执行。订单进入结算中后继续下一笔。</p>' +
      '<ul class="confirmOrders">' + rows + '</ul>' +
      '<p class="confirmHint">执行前核验编号、ROI 和分组；结果不明时暂停，不重复提交。</p>' +
      '<div class="confirmActions"><button class="btn" id="cancel-stop-confirmation">取消</button><button class="btn danger" id="confirm-stop-selection">确认停止 ' + pending.items.length + ' 笔</button></div></section>';
  }
  function render() {
    const list = candidates();
    const groups = groupedCandidates();
    const activeCount = allActiveRows().length;
    const progressPercent = state.totalPages ? Math.min(100, Math.round(state.page / state.totalPages * 100)) : 0;
    const renderItems = (rows, showRiskBadge) => rows.length ? rows.map(row => {
      const est = row.estimate;
      const metrics = est
        ? `直接成交 ROI ${row.roi} · 出价 ¥${row.bid} · 消耗 ¥${row.spent}/¥${row.budget} · 成交 ${row.count}<br>当前成交成本 ¥${est.currentCPA.toFixed(2)} · 预计消耗/预期消耗 ${Number.isFinite(est.ratio) ? (est.ratio * 100).toFixed(1) + '%' : '无法计算'}`
        : `直接成交 ROI ${row.roi ?? '未读到'} · 出价 ${esc(row.bidText)} · 消耗 ¥${row.spent ?? '未读到'}/¥${row.budget ?? '未读到'} · ${row.note}`;
      return `<article class="item"><div class="itemTop"><b>${esc(row.name || '未命名')} · ${esc(row.id)}</b>${showRiskBadge ? `<span class="badge">${row.risk ? '超过赔付线' : '未超过赔付线'}</span>` : '<span class="badge">待核实</span>'}</div><div class="meta">${esc(row.promoteType)} · 第 ${row.page} 页 · ${esc(row.status)}</div><div class="meta">${metrics}</div><div class="meta flag">${esc(row.note)}</div><div class="itemActions"><button class="btn danger" data-pause="${esc(row.id)}" ${state.stopping?'disabled':''}>停止加热</button></div></article>`;
    }).join('') : '<div class="muted">此分组暂无订单。</div>';
    const groupCard = (title, key, rows) => `<section class="card"><div class="title">${title} · ${rows.length} 笔</div><button class="btn danger batch" data-bulk="${key}" ${!state.complete || state.stopping || !rows.length ? 'disabled' : ''}>一键停止本组 ${rows.length} 笔</button><div class="list">${renderItems(rows, true)}</div></section>`;
    const roiRangeLabel = defaults.roiMinimum !== '' && defaults.roiMaximum !== '' ? `ROI ${defaults.roiMinimum}–${defaults.roiMaximum}` : defaults.roiMinimum !== '' ? `ROI ≥ ${defaults.roiMinimum}` : defaults.roiMaximum !== '' ? `ROI ≤ ${defaults.roiMaximum}` : '未设置 ROI 范围';
    const readableRoiCount = state.rows.filter(row => Number.isFinite(row.roi)).length;
    const progressLabel = state.scanning
      ? state.page ? `正在扫描第 ${state.page}/${state.totalPages} 页 · 已读取 ${state.rows.length} 笔` : '正在应用“加热中”筛选…'
      : state.complete ? `扫描完成 · ${roiRangeLabel} · 在投 ${state.rows.length} 笔 · ROI 已读取 ${readableRoiCount} 笔 / 未读取 ${state.rows.length - readableRoiCount} 笔` : '尚未完成扫描';
    const position = currentPosition();
    shadow.innerHTML = css + `<button id="launch" class="launcher" style="display:${open ? 'none' : 'block'}">成本风险</button><section class="panel" style="left:${position.left}px;top:${position.top}px;display:${open ? 'flex' : 'none'}"><header class="head"><div><strong>视频号成本保障风险预警</strong><small>v0.1.12 · 趋势估算 · 不代表平台确认赔付</small></div><button id="min" title="最小化">−</button></header><main class="body"><section class="card"><div class="title">账户与扫描</div><div class="muted">${esc(state.account || accountName() || '尚未识别账户')}</div><div class="rangeRow"><div class="rangeField"><label for="minimum">ROI ≥</label><input id="minimum" inputmode="decimal" placeholder="不限" value="${esc(defaults.roiMinimum)}" ${state.scanning || state.stopping?'disabled':''}></div><div class="rangeField"><label for="maximum">ROI ≤</label><input id="maximum" inputmode="decimal" placeholder="不限" value="${esc(defaults.roiMaximum)}" ${state.scanning || state.stopping?'disabled':''}></div></div><div class="hint">填写上下限可筛选区间；只填“ROI ≤”即可按低 ROI 筛选。</div><div class="row"><button class="btn primary" id="scan" ${state.scanning || state.stopping?'disabled':''}>${state.scanning?'正在扫描…':'扫描加热中的订单'}</button></div><div class="status" style="margin-top:9px">${state.stopping ? esc(state.stopProgress) : progressLabel}</div>${state.scanning ? `<div class="progress ${state.page ? '' : 'indeterminate'}"><span style="width:${state.page ? progressPercent : 35}%"></span></div>` : ''}<div class="hint">临时筛选“加热中”并扫描全部分页，结束后恢复原筛选与页码。预测比例严格超过 120% 归为超过赔付线。</div></section>${state.complete ? `<section class="card"><div class="title">扫描汇总</div><div class="stats"><div class="stat"><b>${state.rows.length}</b><span>读取订单</span></div><div class="stat"><b>${activeCount}</b><span>在投订单</span></div><div class="stat"><b>${list.length}</b><span>ROI 条件命中</span></div></div></section>${groupCard('未超过赔付线', 'below', groups.below)}${groupCard('超过赔付线', 'above', groups.above)}<section class="card"><div class="title">暂无法判断 · ${groups.unknown.length} 笔</div><div class="hint">ROI 出价或缺少成交样本，无法可靠估算赔付线；不会误归入未超过线。</div><div class="list">${renderItems(groups.unknown, false)}</div></section>` : `<section class="card"><div class="title">扫描结果</div><div class="muted">扫描完成后按 ROI 条件和预测赔付线分组显示订单。</div></section>`}${state.error ? `<div class="error">${esc(state.error)}</div>` : ''}<section class="card"><div class="title">判定与操作</div><div class="muted">趋势估算使用当前成交成本外推。平台有效成交、支付方式及其他赔付资格仍需人工核实。停止前逐单复核编号、状态和指标；面板确认后从列表菜单逐笔结束；收到平台成功反馈后继续，异常时暂停且不重复提交。</div></section></main>${renderStopConfirmation()}</section>`;
    bindPanelDrag();
    shadow.querySelector('#launch')?.addEventListener('click', () => { open = true; render(); });
    shadow.querySelector('#min')?.addEventListener('click', () => { state.stopConfirmation = null; open = false; render(); });
    shadow.querySelector('#cancel-stop-confirmation')?.addEventListener('click', cancelStopConfirmation);
    shadow.querySelector('#confirm-stop-selection')?.addEventListener('click', confirmStopSelection);
    shadow.querySelector('.confirmLayer')?.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.preventDefault(); cancelStopConfirmation(); }
      if (event.key === 'Tab') {
        const cancel = shadow.querySelector('#cancel-stop-confirmation'), accept = shadow.querySelector('#confirm-stop-selection');
        if (event.shiftKey && shadow.activeElement === cancel) { event.preventDefault(); accept.focus(); }
        else if (!event.shiftKey && shadow.activeElement === accept) { event.preventDefault(); cancel.focus(); }
      }
    });
    shadow.querySelector('#scan')?.addEventListener('click', () => {
      try { readRoiRange(); state.error = ''; scan(); }
      catch (error) { state.error = error.message; render(); }
    });
    ['#minimum', '#maximum'].forEach(selector => shadow.querySelector(selector)?.addEventListener('change', () => {
      try { readRoiRange(); state.error = ''; render(); }
      catch (error) { state.error = error.message; render(); }
    }));
    shadow.querySelectorAll('[data-pause]').forEach(button => button.addEventListener('click', () => startPauseFlow(button.dataset.pause)));
    shadow.querySelectorAll('[data-bulk]').forEach(button => button.addEventListener('click', () => bulkStop(button.dataset.bulk)));
  }

  render();
})();
