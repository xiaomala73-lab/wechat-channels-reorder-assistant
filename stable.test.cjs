'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const { randomUUID } = require('node:crypto');
const { build } = require('./build-stable.cjs');

const script = build(__dirname);
const mockScript = script.replace(/\}\)\(\);\s*$/, '\n  globalThis.testApi = { mountHelpers, waitHelper, sendCommand, loadRun, saveRun, newRun, TAB };\n})();\n');

function runPage(url, existing = []) {
  const nodes = new Map(existing.map(id => [id, { id }]));
  const session = new Map();
  const db = new Map();
  const opened = [];
  const alerts = [];
  const errors = [];
  const ignored = () => {};
  const none = () => null;
  const empty = () => [];
  const root = { appendChild: element => nodes.set(element.id, element) };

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
    location: new URL(url),
    document: {
      body: root,
      documentElement: root,
      querySelector: none,
      querySelectorAll: empty,
      addEventListener: ignored,
      getElementById: id => nodes.get(id),
      createElement: () => ({
        style: {},
        attachShadow() { return (this.shadowRoot = createShadow()); },
      }),
    },
    sessionStorage: {
      getItem: key => session.get(key) ?? null,
      setItem: (key, value) => session.set(key, String(value)),
      removeItem: key => session.delete(key),
    },
    window: { addEventListener: ignored },
    addEventListener: ignored,
    setInterval: ignored,
    setTimeout: ignored,
    crypto: { randomUUID },
    console: { error: (...args) => errors.push(args.map(String).join(' ')) },
    alert: message => alerts.push(message),
    GM_getValue: (key, fallback) => db.has(key) ? structuredClone(db.get(key)) : fallback,
    GM_setValue: (key, value) => db.set(key, structuredClone(value)),
    GM_openInTab: url => opened.push(url),
    GM_setClipboard: ignored,
    URL,
    URLSearchParams,
  });
  context.window.top = context.window.self = context.window;
  vm.runInContext(mockScript, context);
  return { ...context.testApi, nodes, session, db, opened, alerts, errors };
}

test('the stable package matches its source build and contains a single userscript header', () => {
  const file = path.join(__dirname, 'qianchuan-orchestrator-stable-windows.user.js');
  assert.equal(fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n'), script);
  assert.equal((script.match(/^\/\/ ==UserScript==$/gm) || []).length, 1);
  assert.match(script, /^\/\/ @version\s+0\.2\.2$/m);
  assert.match(script, /LIVE_PLAN_ROI_DEFAULTS = Object\.freeze\(\{ '1837421927864619': 1, '1832698106712151': 2 \}\)/);
  assert.doesNotMatch(script, /tampermonkey:|data-qc-auto-cmd|unsafeWindow|channelReady/);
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
  assert.equal(page.nodes.size, 4);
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

test('a standalone helper blocks combined initialization before the bundle can act', async () => {
  const page = runPage('https://qianchuan.jinritemai.com/overall-prom?aavid=1835686976036939',
    ['qc-chase-helper-root']);
  page.saveRun(page.newRun(1, page.TAB, true));
  await assert.rejects(page.waitHelper('speed'), /检测到单独启用的追投助手/);
  assert.equal(page.nodes.size, 2);
  assert.equal(page.opened.length, 0);
});
