const assert = require('node:assert/strict');
const {test} = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');

const sources = [
  'qianchuan-live-speed-windows.user.js',
  'qianchuan-orchestrator-stable-windows.user.js',
  'qianchuan-orchestrator-stable-android.user.js'
];
const planId = '1837421927864619';

for (const file of sources) {
  function fixture(header, activePlan = planId) {
    const source = fs.readFileSync(file, 'utf8');
    const start = source.indexOf('function detailIdentity()');
    const end = source.indexOf('function assertIdentity()', start);
    const openStart = source.indexOf('async function openTasks()');
    const openEnd = source.indexOf('async function closeTasks()', openStart);
    const speed = {innerText:'一键调速',className:'main-vmok-plugin-radio-item--checked',isConnected:true};
    const tab = {getAttribute:name=>name==='aria-selected'?'true':null};
    const drawer = {
      innerText:header,
      querySelector:selector => selector.includes('title-') ? {innerText:'计划名称'} :
        selector.includes('-tab-uni_task_center') ? tab :
        selector.includes('-panel-uni_task_center') ? {} : null,
      querySelectorAll:selector => selector.includes('oc-radio-group-item') ? [speed] : []
    };
    const context = {
      state:{lock:{planId:activePlan},run:null},
      document:{querySelectorAll:selector=>selector==='.ad-detail-wrapper'?[drawer]:[]},
      urlContext:()=>({detail:true,accountId:'1835686976036939',planId:activePlan}),
      one:(list)=>{assert.equal(list.length,1);return list[0];},
      text:el=>el.innerText.trim().replace(/\s+/g,' '), visible:()=>true,
      wait:async(check,label)=>{const result=check();if(!result)throw Error(label+'等待超时');return result;},
      click:async()=>{throw Error('The already-open read-only task tab should not require a click');},
      clearSpeedTaskSearch:async()=>{}, taskTable:()=>({data:{},footer:{}})
    };
    const api = vm.runInNewContext(source.slice(start,end)+source.slice(openStart,openEnd)+
      '\nassertIdentity=()=>detailIdentity(); ({detailIdentity,openTasks});',context);
    return {api,drawer};
  }

  test(file+' accepts actual plan ID punctuation and whitespace, and opens the existing task page', async()=>{
    for(const label of [
      '计划ID:'+planId,
      '计划ID: '+planId,
      '计划ID：'+planId,
      '计划ID： '+planId,
      '计划 ID : \n'+planId
    ]){
      const {api,drawer}=fixture('推直播间\n投放中\n'+label+'\n抖音号ID:68874547636');
      assert.equal(api.detailIdentity().planId,planId);
      assert.equal(api.detailIdentity().active,true);
      assert.equal(await api.openTasks(),drawer);
    }
  });

  test(file+' rejects another plan, a numeric prefix, missing and conflicting identities',()=>{
    for(const label of [
      '计划ID:1888888888888888',
      '计划ID:'+planId+'9',
      '抖音号ID:'+planId,
      '计划ID:'+planId+'\n计划ID:1888888888888888'
    ]){
      assert.throws(()=>fixture('投放中\n'+label).api.detailIdentity(),/计划详情 ID 与网址不一致/);
    }
  });
}
