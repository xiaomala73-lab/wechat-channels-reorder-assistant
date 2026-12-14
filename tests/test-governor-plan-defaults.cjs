const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const products={
 '1852467269069907':'1.5','1867759385277658':'1.5','1874562792641564':'1.5',
 '1871602977211450':'1.5','1867205504686219':'1.5','1861549677969523':'2.2',
 '1840851764337800':'2','1832800495529143':'2.3','1832698672535955':'2.3','1832698376359401':'2.3'};
const lives={'1832698106712151':'2.3','1837421927864619':'1.5'};
const liveBudget={
 '1832698106712151':{roi:'2.3',gap:'99',add:'300'},
 '1837421927864619':{roi:'1.5',gap:'99',add:'300'}
};
function load(platform,saved={},lock=null,renderPanel=false){
 const source=fs.readFileSync(`qianchuan-task-governor-${platform}.user.js`,'utf8');
 const store=new Map([['qc-task-governor-config-v1',saved],['qc-task-governor-lock-v1-test',lock]]);
 const elements = new Map();
 let html = '';
 const panel = {
  get innerHTML() {return html;},
  set innerHTML(value) {html = value; elements.clear();},
  querySelector() {return null;},
  getElementById(id) {
   if (!html.includes('id="' + id + '"')) return null;
   if (!elements.has(id)) elements.set(id, {});
   return elements.get(id);
  }
 };
 const context={panel,console,sessionStorage:{getItem:()=> 'test'},GM_getValue:(k,f)=>store.has(k)?structuredClone(store.get(k)):f,
 GM_setValue:(k,v)=>store.set(k,structuredClone(v)),source};
 vm.createContext(context);
 const renderStart = source.indexOf('    function render()');
 const renderEnd = source.indexOf(platform==='windows'?'\n    render();\n    window.setInterval':'\n    render();\n    window.addEventListener',renderStart);
 const panelCode = renderPanel ? source.slice(renderStart,renderEnd) : 'function render(){}';
 vm.runInContext(source.slice(source.indexOf('    const CFG_KEY'),source.indexOf("    host.style.cssText = 'position:fixed;z-index"))+panelCode+`
 const shadow=${renderPanel ? 'panel' : '{getElementById:()=>null}'};
 const launcherPlacement={bind(){}};
 const css='';
 urlInfo=()=>state.lock;
 globalThis.api={cfg,state,lockCurrent,settings,render,PLAN_ROI_DEFAULTS,PLAN_LIVE_BUDGET_DEFAULTS,
 lock(kind,planId,accountId='123'){detailIdentity=()=>({kind,planId,accountId,planName:'test'});lockCurrent();},
 select(action){changeAction(action);}};`,context);
 return {api:context.api,store,source,panel};
}
for(const platform of ['windows','android']){
 test(`${platform}: exact preset maps and version/update metadata`,()=>{
  const {api,source}=load(platform);
   assert.deepEqual(JSON.parse(JSON.stringify(api.PLAN_ROI_DEFAULTS)),{product:products,live:lives});
   assert.deepEqual(JSON.parse(JSON.stringify(api.PLAN_LIVE_BUDGET_DEFAULTS)),liveBudget);
  for(const id of [...Object.keys(products),...Object.keys(lives)])assert.match(id,/^\d{16}$/);
  const version=platform==='windows'?'0.2.3':'0.1.24';
  assert.match(source,new RegExp('@version\\s+'+version.replaceAll('.','\\.')));
  for(const key of ['updateURL','downloadURL']) {
   const line=source.split('\n').find(line=>line.startsWith('// @'+key+' '));
   const branch=platform==='windows'?'refs/heads/codex/qianchuan-orchestrator-v0.2.0':'main';
   assert.equal(line.trim().split(/\s+/).at(-1),`https://raw.githubusercontent.com/xiaomala73-lab/wechat-channels-reorder-assistant/${branch}/qianchuan-task-governor-${platform}.user.js`);
  }
 });
 test(`${platform}: busy operations cannot change plan or defaults`,()=>{
  const {api}=load(platform);api.lock('product','1852467269069907');api.cfg.productRoi='1.9';
  api.state.busy=true;api.lock('product','1861549677969523');api.select('live-delete');
  assert.equal(api.state.lock.planId,'1852467269069907');assert.equal(api.cfg.productRoi,'1.9');
  assert.equal(api.cfg.action,'product-delete');
 });
 test(`${platform}: changed account binding resets even with identical plan ID`,()=>{
  const h=load(platform);h.api.lock('product','1852467269069907');h.api.cfg.productRoi='99';h.api.settings();
  const next=load(platform,h.store.get('qc-task-governor-config-v1'),{...h.api.state.lock,accountId:'456'});
  assert.equal(next.api.cfg.productRoi,'1.5');
 });
 test(`${platform}: all ten product plan defaults and default action`,()=>{
  const {api}=load(platform,{action:'live-budget',productRoi:'99'});
  for(const [id,roi] of Object.entries(products)){
   api.lock('product',id);
   assert.equal(api.cfg.action,'product-delete');assert.equal(api.cfg.productRoi,roi);
   assert.equal(api.settings().marketingRoi,Number(roi));
   assert.equal(api.state.preview,null);
  }
 });
 test(`${platform}: both live deletion defaults apply on selection`,()=>{
  const {api}=load(platform,{action:'live-budget',liveBudgetRoi:'4',gap:'10',add:'20'});
  for(const [id,roi] of Object.entries(lives)){
   api.lock('live',id); assert.equal(api.cfg.action,'live-budget');
   api.select('live-delete');assert.equal(api.cfg.liveDeleteRoi,roi);
   assert.equal(api.settings().roi,Number(roi));
   api.select('live-budget');
   assert.deepEqual({roi:api.cfg.liveBudgetRoi,gap:api.cfg.gap,add:api.cfg.add},liveBudget[id]);
  }
 });
 test(`${platform}: live budget defaults apply by plan ID`,()=>{
  const {api}=load(platform,{action:'live-delete',liveBudgetRoi:'9',gap:'10',add:'20'});
  api.lock('live','1832698106712151');
  assert.equal(api.cfg.action,'live-delete');
  api.select('live-budget');
  assert.deepEqual({roi:api.cfg.liveBudgetRoi,gap:api.cfg.gap,add:api.cfg.add},liveBudget['1832698106712151']);
  api.lock('live','1837421927864619');
  assert.deepEqual({roi:api.cfg.liveBudgetRoi,gap:api.cfg.gap,add:api.cfg.add},liveBudget['1837421927864619']);
 });
 test(`${platform}: unknown or wrong-kind IDs clear ROI and require manual entry`,()=>{
  const {api}=load(platform,{productRoi:'99',liveDeleteRoi:'99',liveBudgetRoi:'99',gap:'99',add:'99'});
  for(const id of ['9999999999999999',...Object.keys(lives)]){
   api.lock('product',id);assert.equal(api.cfg.productRoi,'');assert.throws(()=>api.settings(),/ROI/);
  }
  for(const id of ['9999999999999999',...Object.keys(products)]){
   api.lock('live',id);api.select('live-delete');assert.equal(api.cfg.liveDeleteRoi,'');
   api.select('live-budget');assert.deepEqual({roi:api.cfg.liveBudgetRoi,gap:api.cfg.gap,add:api.cfg.add},{roi:'',gap:'',add:''});
   assert.throws(()=>api.settings(),/ROI/);
  }
 });
 test(`${platform}: relock restores preset, edits survive settings and matching reload`,()=>{
  const h=load(platform);h.api.lock('product','1852467269069907');h.api.cfg.productRoi='1.8';
  assert.equal(h.api.settings().marketingRoi,1.8);
  const reloaded=load(platform,h.store.get('qc-task-governor-config-v1'),h.api.state.lock);
  assert.equal(reloaded.api.cfg.productRoi,'1.8');
  h.api.lock('product','1852467269069907');assert.equal(h.api.cfg.productRoi,'1.5');
 });
 test(`${platform}: old restored lock cannot inherit another plan's threshold`,()=>{
  const {api}=load(platform,{action:'product-delete',productRoi:'99',liveDeleteRoi:'99'},
   {kind:'product',planId:'9999999999999999',accountId:'123',planName:'test'});
  assert.equal(api.cfg.productRoi,'');
 });
 test(`${platform}: the separate keep-zero button selects the right mode for each plan`,()=>{
  for (const [kind,id,roiKey,field] of [
   ['live','1832698106712151','liveDeleteRoi','live-delete-roi'],
   ['product','1852467269069907','productRoi','product-roi']
  ]) {
   const {api,panel}=load(platform,{action:'live-delete'},null,true);
   api.lock(kind,id);
   assert.match(panel.innerHTML,new RegExp('option value="'+kind+'-delete"'));
   assert.match(panel.innerHTML,/id="keep-zero-delete" aria-pressed="false"/);
   api.cfg[roiKey]='1.81';
   api.state.preview={targets:[]};
   panel.getElementById('keep-zero-delete').onclick();
   assert.equal(api.cfg.action,kind+'-delete-keep-zero');
   assert.equal(api.cfg[roiKey],'1.81');
   assert.equal(api.state.preview,null);
   assert.match(panel.innerHTML,/id="keep-zero-delete" aria-pressed="true"/);
   assert.match(panel.innerHTML,new RegExp('id="'+field+'"'));
   panel.getElementById('action').onchange({target:{value:kind+'-delete'}});
   assert.equal(api.cfg.action,kind+'-delete');
   assert.match(panel.innerHTML,/id="keep-zero-delete" aria-pressed="false"/);
  }
 });
 test(`${platform}: choosing action invalidates preview and saves preset`,()=>{
  const h=load(platform);h.api.lock('live','1832698106712151');h.api.state.preview={targets:[1]};
  h.api.select('live-delete');assert.equal(h.api.state.preview,null);
  assert.equal(h.store.get('qc-task-governor-config-v1').liveDeleteRoi,'2.3');
  assert.match(h.source,/onchange = e => \{ changeAction\(e.target.value\); \}/);
 });
}
