const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { test } = require('node:test');

const source = fs.readFileSync('qianchuan-task-governor-windows.user.js', 'utf8');
const helpersStart = source.indexOf('    function hourlyPlanUrl(');
const helpersEnd = source.indexOf('    function assertLock()', helpersStart);
const tickStart = source.indexOf('    async function hourlyBudgetTick()', helpersEnd);
const tickEnd = source.indexOf('    function render()', tickStart);
assert.ok(helpersStart >= 0 && helpersEnd > helpersStart && tickStart > helpersEnd && tickEnd > tickStart);

const fixedNow = 1800000000000;
const detailUrl = 'https://qianchuan.jinritemai.com/overall-prom/detail?campaignType=1&uniTab=ad&aavid=1234567890123456&adId=1832698106712151#?marGoal=2';
function setup(startUrl = 'https://qianchuan.jinritemai.com/home') {
  const schedule = {
    accountId: '1234567890123456', planId: '1832698106712151', planName: '测试直播计划',
    detailUrl, params: { action: 'live-budget', roi: 230, gap: 9900, add: 30000 },
    nextAt: fixedNow - 1, inFlight: false, refreshAt: 0, zeroVideoRefreshFor: 0
  };
  const events = [];
  const c = {
    URL, URLSearchParams,
    Date: class extends Date { static now() { return fixedNow; } },
    state: { busy: false, hourlyTickBusy: false, hourlyBudget: schedule, stop: false },
    location: {
      href: startUrl,
      get pathname() { return new URL(this.href).pathname; },
      assign(url) { events.push(['assign', url]); this.href = url; },
      reload() { events.push('reload'); }
    },
    saveHourlyBudget() { events.push(['save', structuredClone(schedule)]); },
    phase(message) { events.push(['phase', message]); },
    log(message) { events.push(['log', message]); },
    stopHourlyBudget(message) { schedule.inFlight = false; events.push(['stopped', message]); },
    render() { events.push('render'); },
    text: node => node?.text || '',
    visible: () => true,
    one(items) { assert.equal(items.length, 1); return items[0]; },
    wait: async check => {
      const result = await check();
      if (!result) throw new Error('等待条件未满足');
      return result;
    },
    assertLock: () => ({ kind: 'live', accountId: schedule.accountId, planId: schedule.planId }),
    settings: () => schedule.params,
    openTaskView: async () => events.push('open-task-view'),
    taskTable: () => ({ rows: [] }),
    checkpoint: () => null,
    previewPage: async () => {
      c.state.lastPreview = { ok: true };
      c.state.preview = { targets: [{ id: 'task-1' }] };
      events.push('preview');
    },
    executePage: async resume => {
      events.push(['execute', resume]);
      c.state.lastExec = { ok: true, count: 1 };
      return true;
    },
    detailIdentity() {
      const back = { text: '推直播间', click: () => {
        events.push('click-push-live-home');
        c.location.href = 'https://qianchuan.jinritemai.com/overall-prom?aavid=1234567890123456&campaignType=1&uniTab=ad#?marGoal=2';
      } };
      return { drawer: { querySelectorAll: () => [back] } };
    },
    urlInfo() {
      const url = new URL(c.location.href);
      const hash = new URLSearchParams(url.hash.replace(/^#\??/, ''));
      return {
        accountId: url.searchParams.get('aavid'),
        kind: hash.get('marGoal') === '2' ? 'live' : '',
        detail: /^\d+$/.test(url.searchParams.get('adId') || '')
      };
    }
  };
  vm.createContext(c);
  vm.runInContext(source.slice(helpersStart, helpersEnd) + source.slice(tickStart, tickEnd) +
    '\nglobalThis.api = { hourlyPlanUrl, hourlyBudgetTick };', c);
  return { c, schedule, events, api: c.api };
}

test('定时时间到后，保存本轮状态并返回已锁定直播计划', async () => {
  const e = setup();
  await e.api.hourlyBudgetTick();
  const navigation = e.events.find(event => Array.isArray(event) && event[0] === 'assign');
  assert.equal(navigation[1], detailUrl);
  assert.equal(e.schedule.inFlight, true);
  assert.equal(e.schedule.stage, 'returning-to-plan');
  assert.equal(e.c.state.hourlyTickBusy, false);
});

test('素材列表显示共0条视频时只刷新一次并保留待执行轮次', async () => {
  const e = setup(detailUrl);
  e.c.taskTable = () => ({ rows: [{ text: '素材 共0条视频' }] });
  await e.api.hourlyBudgetTick();
  assert.equal(e.events.at(-1), 'reload');
  assert.equal(e.schedule.zeroVideoRefreshFor, e.schedule.nextAt);
  assert.equal(e.schedule.inFlight, true);
});

test('执行完成后回到推直播间首页并保留下一小时倒计时', async () => {
  const e = setup(detailUrl);
  await e.api.hourlyBudgetTick();
  assert.ok(e.events.includes('open-task-view'));
  assert.ok(e.events.includes('preview'), JSON.stringify(e.events));
  assert.ok(e.events.some(event => Array.isArray(event) && event[0] === 'execute' && event[1] === false));
  assert.ok(e.events.includes('click-push-live-home'));
  assert.match(e.c.location.href, /\/overall-prom\?/);
  assert.equal(e.schedule.inFlight, false);
  assert.equal(e.schedule.nextAt, fixedNow + 3600000);
});

test('旧定时记录缺少详情 URL 时按账户和计划 ID 生成安全目标地址', () => {
  const e = setup();
  delete e.schedule.detailUrl;
  const target = e.api.hourlyPlanUrl(e.schedule);
  assert.equal(target.origin, 'https://qianchuan.jinritemai.com');
  assert.equal(target.pathname, '/overall-prom/detail');
  assert.equal(target.searchParams.get('aavid'), e.schedule.accountId);
  assert.equal(target.searchParams.get('adId'), e.schedule.planId);
  assert.equal(target.hash, '#?marGoal=2');
});
