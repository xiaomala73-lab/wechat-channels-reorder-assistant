'use strict';

const fs = require('node:fs');
const path = require('node:path');

const version = '0.2.1';
const scripts = [
  ['speed', 'qianchuan-live-speed-windows', '1.3.1', 'autoRunSummary'],
  ['governor', 'qianchuan-task-governor-windows', '0.2.1', 'autoPreview'],
  ['chase', 'qianchuan-chase-windows', '0.5.1', 'autoRunSummary'],
];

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

function packageHelper(directory, [name, stem, currentVersion, nextFunction]) {
  let text = source(directory, stem, currentVersion);
  if (!text.includes('// @version      ' + currentVersion)) throw new Error('Unexpected helper version: ' + stem);
  const start = text.indexOf('(function () {');
  if (start < 0 || !text.trimEnd().endsWith('})();')) throw new Error('Unexpected helper wrapper: ' + stem);
  text = text.slice(start + '(function () {'.length, text.lastIndexOf('})();'));
  const indent = name === 'governor' ? '    ' : '  ';
  text = replaceRange(text, indent + 'function installQcAuto(', indent + 'function ' + nextFunction + '(', '');
  text = replaceOnce(text, "installQcAuto('" + name + "',", "helperRegistry.register('" + name + "',");
  return "    mountWithPrivateStorage('" + name + "', function (GM_getValue, GM_setValue, sessionStorage) {" +
    text.split('\n').map((line, i) => i && line ? '    ' + line : line).join('\n') + '    });';
}

function build(directory) {
  let text = source(directory, 'qianchuan-orchestrator-windows', '0.2.0');
  text = replaceOnce(text, '// @version      0.2.0', '// @version      ' + version);
  text = replaceOnce(text, "const VERSION = '0.2.0';", "const VERSION = '" + version + "';");
  text = replaceOnce(text, "const RUN_KEY = 'qc-orch-run-v2';", "const RUN_KEY = 'qc-orch-stable-run-v1';");
  text = replaceOnce(text, "const TAB_KEY = 'qc-orch-tab-v2';", "const TAB_KEY = 'qc-orch-stable-tab-v1';");
  text = replaceOnce(text, "  const CHANNEL = 'qc-orchestrator-v2';\n  const SCOPE = String(performance.timeOrigin);\n", '');
  text = text.replace(/    if \(!channelReady\) \{ alert\([^\n]+\); return; \}\n/g, '');
  text = replaceOnce(text, '// @run-at       document-idle',
    '// @updateURL    https://raw.githubusercontent.com/xiaomala73-lab/wechat-channels-reorder-assistant/refs/heads/codex/qianchuan-orchestrator-v0.2.0/qianchuan-orchestrator-stable-windows.user.js\n' +
    '// @downloadURL  https://raw.githubusercontent.com/xiaomala73-lab/wechat-channels-reorder-assistant/refs/heads/codex/qianchuan-orchestrator-v0.2.0/qianchuan-orchestrator-stable-windows.user.js\n' +
    '// @run-at       document-idle');
  text = replaceRange(text, '  const helperStates = new Map();', '  const MUTATING_COMMANDS', [
    createHelperRegistry,
    mountWithPrivateStorage,
  ].map(fn => fn.toString().split('\n').map(line => line ? '  ' + line : line).join('\n')).join('\n\n') + '\n\n' +
    '  const helperRegistry = createHelperRegistry();\n\n' +
    '  function mountHelpers() {\n' +
    '    if (helperRegistry.size()) return;\n' +
    '    if (location.pathname !== \'/overall-prom\' && location.pathname !== \'/overall-prom/detail\') {\n' +
    "      throw new Error('请先打开乘方计划列表或详情页');\n" +
    '    }\n' +
    '    const installed = Object.values(HELPERS).filter(helper => document.getElementById(helper.root));\n' +
    '    if (installed.length) {\n' +
    "      throw new Error('检测到单独启用的' + installed.map(helper => helper.label).join('、') + '。请停用这三个独立助手，刷新原标签页后继续。');\n" +
    '    }\n' +
    scripts.map(helper => packageHelper(directory, helper)).join('\n\n') + '\n' +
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
  if (/tampermonkey:message|tampermonkey:self|channelReady|installQcAuto/.test(text)) {
    throw new Error('Experimental message channel is still present in the stable build');
  }
  return text;
}

if (require.main === module) {
  const directory = process.argv[2] ? path.resolve(process.argv[2]) : __dirname;
  const output = path.join(directory, 'qianchuan-orchestrator-stable-windows.user.js');
  fs.writeFileSync(output, build(directory));
  console.log(output);
}

module.exports = { build, createHelperRegistry };
