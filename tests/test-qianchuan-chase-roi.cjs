'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const rootNames = ['qianchuan-chase-windows.user.js', 'qianchuan-chase-android.user.js',
  'qianchuan-orchestrator-stable-windows.user.js'];
const workspaceNames = ['qianchuan-chase-windows-v0.4.44.user.js', 'qianchuan-chase-windows-v0.5.2.user.js',
  'qianchuan-chase-android-v0.4.46.user.js', 'qianchuan-orchestrator-stable-windows.user.js'];
const repoRoot = path.dirname(__dirname);
const inRepo = fs.existsSync(path.join(repoRoot, rootNames[0]));
const directory = inRepo ? repoRoot : __dirname;

for (const file of inRepo ? rootNames : workspaceNames) {
  test(file + ' applies plan ROI defaults on lock and preserves manual changes on relock', async () => {
    const script = fs.readFileSync(path.join(directory, file), 'utf8');
    const preset = script.match(/^\s*const LIVE_PLAN_ROI_DEFAULTS = [^\r\n]+/m);
    const start = script.indexOf('function chasePlanDefaults(');
    const end = script.indexOf('function filterChip(', start);
    assert.ok(preset && start >= 0 && end > start);
    let current;
    const state = { config: {}, busy: false };
    const capture = vm.runInNewContext(preset[0] + '\n' + script.slice(start, end) + '\ncaptureCurrent;', {
      state,
      dismissKnownPromo: async () => {},
      context: () => current,
      addLog() {},
      setPhase: message => assert.fail(message),
      render() {},
    });

    async function lock(planId, planKind, accountId = 'account') {
      current = { accountId, accountName: 'account', planId, planName: 'plan', planKind };
      await capture();
      assert.equal(state.config.planId, planId);
      return state.config.roiThreshold;
    }

    assert.equal(await lock('1837421927864619', 'live'), 1);
    state.config.roiThreshold = 1.8;
    assert.equal(await lock('1837421927864619', 'live'), 1.8);
    assert.equal(await lock('1832698106712151', 'live'), 2);
    assert.equal(await lock('1837421927864619', 'live'), 1);
    assert.equal(await lock('18374219278646190', 'live'), 2);
    assert.equal(await lock('1832800495529143', 'product'), 1);
    assert.equal(state.config.roiGroupSize, 1);
    assert.equal(state.config.budget, 100);
    assert.equal(state.config.bid, 10.5);
    if (file === 'qianchuan-chase-windows.user.js') {
      await lock('1832800495529143', 'product', '1802095151281444');
      assert.equal(state.config.roiGroupSize, 3);
      assert.equal(state.config.dateGroupSize, 3);
      assert.equal(state.config.tailMin, 1);
      state.config.roiGroupSize = 4;
      await lock('1832800495529143', 'product', '1802095151281444');
      assert.equal(state.config.roiGroupSize, 4);
      await lock('another-plan', 'product', '1802095151281444');
      assert.equal(state.config.roiGroupSize, 3);
      assert.equal(state.config.dateGroupSize, 3);
      assert.equal(state.config.tailMin, 3);
      await lock('1832800495529143', 'product', 'another-account');
      assert.equal(state.config.roiGroupSize, 1);
    }
    assert.equal(await lock('1837421927864619', 'live', 'different account'), 1);
  });
}

test('orchestrated live chase includes materials marked as controlling', () => {
  const windowsChase = fs.readFileSync(path.join(directory, 'qianchuan-chase-windows.user.js'), 'utf8');
  const stableOrchestrator = fs.readFileSync(path.join(directory, 'qianchuan-orchestrator-stable-windows.user.js'), 'utf8');
  const androidChase = fs.readFileSync(path.join(directory, 'qianchuan-chase-android.user.js'), 'utf8');
  const stableAndroidOrchestrator = fs.readFileSync(path.join(directory, 'qianchuan-orchestrator-stable-android.user.js'), 'utf8');
  for (const script of [windowsChase, stableOrchestrator, androidChase, stableAndroidOrchestrator]) {
    assert.match(script, /state\.config\.skipControlling && !state\.currentRun\?\.orchestrationId/);
    assert.match(script, /skipControlling: cfg\.planKind === 'live' \? cfg\.skipControlling && !orchestrationId : false/);
  }
});
