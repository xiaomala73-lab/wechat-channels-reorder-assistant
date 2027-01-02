// Offline UI smoke test. Run with Node and Playwright (Edge channel).
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../qianchuan-daren-chase.user.js'),'utf8')
  .replace('https://qianchuan.jinritemai.com\';',"http://localhost';");
assert(source.includes("const HOST = 'http://localhost'"));
const account=source.match(/const ACCOUNT = '(\d+)'/)[1];

function fixture({account,date,planCost=10}) {
  window.GM_getValue=()=>({threshold:1,size:1,limit:10});
  window.GM_setValue=(_,value)=>window.saved=value;
  window.actions=[];
  const main=document.createElement('main');
  document.body.append(main);
  main.innerHTML=`<div class="account-info-box">ID：${account}</div>
    <span role="tab" id="a-tab-1" aria-selected="true">商品</span>
    <span role="tab" id="a-tab-plan" aria-selected="true">计划视图</span>
    <label>商品自选<input type="radio" checked></label>
    <div class="aurora-qc-pagination"><span class="aurora-qc-pagination-total-text">共 1 条</span>
    <span class="aurora-qc-pagination-item-active">1</span> 10 条/页</div>
    <table class="aurora-qc-table-body"><thead><tr><th>计划名称</th><th>类型</th><th>投放状态</th><th>综合成本(元)</th></tr></thead><tbody><tr data-row-key="1001">
    <td id="ad-name-1001"><div class="aurora-qc-promotion-product-adinfo-name-row">
    <a class="aurora-qc-typography-content">春季上新 · 达人计划 A</a></div>ID：1001</td>
    <td>产品</td><td>投放中 保</td><td>${planCost==null?'':planCost}</td></tr></tbody></table>`;
  const videos=window.videos=[[101,1],[102,2.35],[103,'—'],[104,1.68]];
  const tasks=[[201,30,0.42,'调控中'],[202,40,0.8,'调控中'],[203,40,0.1,'调控结束'],[204,29,0.2,'调控中']];
  main.querySelector('a').onclick=event=>{
    const plan=event.currentTarget.closest('tr'), planId=plan.dataset.rowKey;
    (window.openedPlans??=[]).push(planId);
    window.detailOpens=(window.detailOpens||0)+1;
    const url=new URL(location.href); url.searchParams.set('adId',planId); history.replaceState({},'',url);
    const drawer=document.createElement('div');
    document.body.append(drawer); drawer.className='aurora-qc-drawer-body';
    drawer.innerHTML=`<div role="button">关闭</div><div class="ad-detail-wrapper">${plan.cells[2].innerText}<br>ID：${planId}<br>
      <input placeholder="请选择开始日期" value="${date}"><input placeholder="请选择结束日期" value="${date}">
      <span id="a-tab-creative">素材</span><span id="a-tab-uni_task_center">调控</span><div id="table"></div></div>`;
    drawer.firstChild.onclick=()=>{drawer.remove();url.searchParams.delete('adId');history.replaceState({},'',url);};
    for(const tab of drawer.querySelectorAll('span')) tab.onclick=()=>{
      tab.setAttribute('aria-selected','true');
      const create=tab.innerText==='素材';
      const headers=create?['选择','视频','24小时净成交综合营销ROI','素材类型','操作','审核状态']:
        ['任务名称','调控状态','调控综合成本','调控1小时净成交综合营销ROI','操作'];
      if(create && window.hideRoi) headers[2]='其他指标';
      const rows=create?videos.map(([id,roi])=>['<input type="checkbox" value="'+id+'">','素材ID：'+id,roi,'自选投放素材','<button>追投</button> 编辑 删除','通过']):
        tasks.map(([id,cost,roi,status])=>['手动追投 ID：'+id,status,cost,roi,'<iconpark-icon name="oc-icon-delete">删除</iconpark-icon>']);
      const root=drawer.querySelector('#table');
      root.innerHTML=(create?['自选素材','视频']:['素材追投']).map(x=>'<div class="main-vmok-plugin-oc-radio-group-item main-vmok-plugin-radio-item--checked">'+x+'</div>').join('')+
        `<div class="main-vmok-plugin-table__head-wrapper"><table><tr><th>${headers.join('</th><th>')}</th></tr></table></div>
        <div class="main-vmok-plugin-table__body-wrapper"><table>${rows.map(r=>'<tr><td>'+r.join('</td><td>')+'</td></tr>').join('')}</table></div>
        <div class="main-vmok-plugin-oc-pagination-wrapper">共 ${rows.length} 条<span class="main-vmok-plugin-page-turner__item--active">1</span></div>
        <div id="batch" hidden><span id="count"></span> 删除 排除 <button>追投</button> 添加标签</div>`;
      root.prepend(root.querySelector('#batch'));
      if(create && window.blockedId) root.querySelector('input[value="'+window.blockedId+'"]').disabled=true;
      const selected=()=>[...root.querySelectorAll(':checked')].map(i=>i.value);
      root.onchange=event=>{
        const count=selected().length;
        if(count && window.roiOnCheck!=null) event.target.closest('tr').cells[2].innerText=String(window.roiOnCheck);
        if(window.swapVideo && count) {
          event.target.checked=false;
          root.querySelector('input[value="101"]').checked=true;
        }
        for(const filter of root.querySelectorAll('.main-vmok-plugin-oc-radio-group-item')) filter.hidden=!!count && !window.keepFilters;
        root.querySelector('.main-vmok-plugin-oc-pagination-wrapper').hidden=!!count && !!window.hidePager;
        root.querySelector('#batch').hidden=!count;
        root.querySelector('#count').innerText='已选 '+count+' 个视频';
      };
      if(create && window.prechecked) root.querySelector('input[value="101"]').click();
      for(const rowButton of root.querySelectorAll('table button')) rowButton.onclick=()=>window.actions.push(['wrong-button']);
      root.querySelector('#batch button').onclick=()=>{
        window.opened=(window.opened||0)+1;
        const ids=selected();
        if(window.roiInModal!=null) root.querySelector(':checked').closest('tr').cells[2].innerText=String(window.roiInModal);
        const modal=document.createElement('div'); document.body.append(modal); modal.className='assist-task-modal';
        modal.innerHTML=`追投素材 已添加：${ids.length}/20 ${ids.map(id=>'素材ID：'+id).join(' ')}
          <input placeholder="请输入"><input min="0.5" max="24"><input placeholder="请输入任务名称，1-50个字符"><button>提交</button>`;
        modal.querySelector('button').onclick=()=>{
          (window.submittedPlans??=[]).push(planId);
          window.actions.push(['create',ids,...[...modal.querySelectorAll('input')].slice(0,2).map(i=>i.value)]);
          modal.remove(); const success=document.createElement('div');success.innerText=window.failSubmit?'请求失败':'提交成功';document.body.append(success);
        };
      };
      for(const icon of root.querySelectorAll('iconpark-icon')) icon.onclick=()=>{
        const modal=document.createElement('div'); document.body.append(modal); modal.className='main-vmok-plugin-modal';
        modal.innerHTML='确定删除所选的任务吗？删除后不可恢复<button>确定</button>';
        modal.querySelector('button').onclick=()=>{
          const row=icon.closest('tr'); window.actions.push(['delete',row.cells[0].innerText]); row.remove(); modal.remove();
        };
      };
    };
  };
}

// Split table, secondary cost text, non-plan rows and a short last page.
function splitPlans(resumeTest=false) {
  const main=document.querySelector('main'), body=main.querySelector('table');
  const template=body.querySelector('tbody tr'), open=template.querySelector('a').onclick;
  const head=document.createElement('table');
  body.before(head); body.removeAttribute('class');
  head.innerHTML='<thead><tr><th></th><th>计划</th><th>投放状态</th><th>投放设置</th><th>营销服务</th><th>调控工具</th><th>操作</th><th>投放类型</th><th>综合成本(元)</th><th>1小时净成交单均综合成本(元)</th></tr></thead>';
  const pager=main.querySelector('.aurora-qc-pagination');
  const costs=['267.68<br>基础 251.94','0.12 基础 0.12','0.06','0.04<br>基础 -','0.03<br>基础 0.03',
    '0.03<br>基础 0.03','0.02<br>基础 0.02','0.01<br>基础 0.01','-<br>基础 88','基础 100','其他 23','1,23.04','0.00<br>基础 0'];
  window.sortClicks=0;
  window.pages=[];
  window.planCosts=costs;
  const th=head.rows[0].cells[8];
  if(resumeTest) {
    costs.splice(0,costs.length,...Array.from({length:12},(_,i)=>String(20-i)),'0');
    th.setAttribute('aria-sort','descending');
    window.videos.splice(1);
  }
  th.innerHTML+='<span class="aurora-qc-table-column-sorter-down"> </span>';
  th.firstElementChild.style.cssText='display:inline-block;width:10px;height:10px';
  th.onclick=()=>{
    window.sortClicks++;
    const asc=window.sortClicks===1;
    th.setAttribute('aria-sort',asc?'ascending':'descending');
    setTimeout(()=>render(1),240);
  };
  function render(page) {
    pager.innerHTML='<span class="aurora-qc-pagination-total-text">共 67 条</span><span class="aurora-qc-pagination-item-active">'+page+'</span> 10 条/页';
    if(window.numberedPage) {
      const target=page===1?2:1;
      const number=document.createElement('li');
      number.className='aurora-qc-pagination-item-'+target;
      number.textContent=String(target);
      number.onclick=()=>{window.pages.push('direct '+target);render(target);};
      pager.append(number);
    }
    for(const [direction,step] of [['prev',-1],['next',1]]) {
      if(page+step<1 || page+step>7) continue;
      const button=document.createElement('li');
      button.innerHTML='<span class="aurora-qc-pagination-'+direction+'">'+direction+'</span>';
      button.onclick=()=>{
        window.pages.push(page+step);
        if(window.freezePage===page+step) return;
        if(window.loseClick) { window.loseClick=false;return; }
        if(window.slowPage) {
          pager.querySelector('.aurora-qc-pagination-item-active').innerText=String(page+step);
          setTimeout(()=>render(page+step),600);
        } else render(page+step);
      };
      pager.append(button);
    }
    body.innerHTML='<tbody><tr><td></td></tr><tr data-row-key="summary"><td>共67条计划</td></tr></tbody>';
    for(let i=(page-1)*10;i<Math.min(67,page*10);i++) {
      // Keep these IDs distinct from the earlier simulated submissions.
      const row=body.tBodies[0].insertRow(), id=String(window.overlap && i===19?3010:3001+i);
      row.dataset.rowKey=id;
      const value=th.getAttribute('aria-sort')==='descending' || th.querySelector('button[data-order="desc"]')?costs[i]:i;
      row.innerHTML='<td></td>'+template.cells[0].outerHTML.replaceAll('1001',id)+
        '<td>投放中<br>保</td>'+'<td></td>'.repeat(5)+'<td>'+(value??'-<br>基础 -')+'</td><td>999</td>';
      row.querySelector('a').onclick=open;
    }
  }
  window.renderPlans=render;
  render(1);
}

async function testMetricSort(context,url,account,date) {
  const page=await context.newPage();
  page.setDefaultTimeout(5000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(url);
  await page.evaluate(fixture,{account,date});
  await page.evaluate(splitPlans,false);
  await page.evaluate(()=>{
    const cells=document.querySelector('main thead tr').cells;
    const th=cells[8];
    th.onclick=null;
    window.otherClicks=0;
    cells[9].innerHTML='<button aria-label="1小时净成交单均综合成本(元)，未排序">1小时净成交单均综合成本(元)</button>';
    cells[9].firstChild.onclick=()=>window.otherClicks++;
    window.showSort=order=>{
      const label={none:'未排序',asc:'升序',desc:'降序'}[order];
      th.innerHTML='<span class="aurora-qc-table-title-text"><button type="button" aria-label="综合成本(元)，'+label+'">综合成本(元)<svg></svg></button></span>';
      const button=th.querySelector('button');
      if(order!=='none') button.dataset.order=order;
      button.onclick=()=>{
        window.sortClicks++;
        window.showSort({none:'asc',asc:'desc',desc:'none'}[order]);
      };
      window.renderPlans(1);
    };
    window.showSort('desc');
  });
  await page.addScriptTag({content:source});
  const panel=page.locator('#qc-daren-chase-root');
  const scan=async()=>{
    await panel.locator('.actions button').nth(1).click();
    await panel.locator('.stop').waitFor({state:'hidden',timeout:14000});
  };
  await panel.locator('.launch').click();
  await panel.locator('input[aria-label^="计划综合成本"]').fill('1');
  await panel.locator('input[aria-label^="视频 ROI 门槛"]').fill('1');
  await scan();
  assert.match(await panel.locator('.status').textContent(),/成本达标 1 条/);
  assert.deepEqual(await page.evaluate(()=>[sortClicks,openedPlans]),[0,['3001']]);
  await page.evaluate(()=>{
    document.querySelector('th button[data-order]').removeAttribute('data-order');
    window.openedPlans=[];
  });
  await scan();
  assert.deepEqual(await page.evaluate(()=>[sortClicks,openedPlans]),[0,['3001']]);
  await page.evaluate(()=>{window.showSort('none');window.openedPlans=[];});
  await panel.locator('.tabs .clean').click();
  await scan();
  assert.equal(await panel.locator('.actions button').last().textContent(),'确认删除 8 条');
  assert.deepEqual(await page.evaluate(()=>[sortClicks,otherClicks,openedPlans.length,actions]),[2,0,8,[]]);
  await page.evaluate(()=>{
    window.showSort('desc');
    window.openedPlans=[];
    document.querySelector('th button[data-order]').setAttribute('aria-label','综合成本(元)，升序');
  });
  await scan();
  assert.match(await panel.locator('.status').textContent(),/无法确认.*排序控件/);
  assert.deepEqual(await page.evaluate(()=>[sortClicks,otherClicks,openedPlans,actions]),[2,0,[],[]]);
  assert(await panel.locator('.actions button').last().isDisabled());
  assert.deepEqual(errors,[]);
  await page.close();
  console.log('PASS new metric button, pre-sorted, label-only, unsorted to descending, conflicting sort, neighboring metrics');
}

async function testResume(context,url,account,date) {
  const page=await context.newPage();
  page.setDefaultTimeout(5000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(url);
  await page.evaluate(fixture,{account,date});
  await page.evaluate(splitPlans,true);
  // Shorten only the pagination timers, leaving all submission and selection checks intact.
  await page.addScriptTag({content:source.replace('PAGE_WAIT=20000, PAGE_RETRY=8000','PAGE_WAIT=1800, PAGE_RETRY=360')});
  const panel=page.locator('#qc-daren-chase-root');
  const scan=panel.locator('.actions button').nth(1),execute=panel.locator('.actions button').last();
  const resume=panel.locator('.resume'),status=()=>panel.locator('.status').textContent();
  async function run(btn) {
    await btn.click({timeout:3000});
    await panel.locator('.stop').waitFor({state:'hidden',timeout:60000});
  }
  await panel.locator('.launch').click();
  await page.evaluate(()=>window.loseClick=true);
  await run(scan);
  assert.deepEqual(await page.evaluate(()=>pages),[2,2]);
  assert.equal(await execute.textContent(),'确认创建 12 组');
  await panel.locator('.summary details').last().locator('summary').click();
  await panel.locator('.choose input').last().uncheck();
  await page.evaluate(()=>{ window.pages=[]; window.freezePage=2; });
  await run(execute);
  const firstTen=Array.from({length:10},(_,i)=>String(3001+i));
  assert.deepEqual(await page.evaluate(()=>submittedPlans),firstTen);
  assert.match(await status(),/已成功 10 组，剩余 1 组.*3011.*未提交/);
  assert.match(await panel.locator('.summary').textContent(),/预算合计 ¥100/);
  assert(await resume.isEnabled()); assert(await execute.isDisabled());
  assert.deepEqual(await page.evaluate(()=>pages),[1,2,2]);
  await run(resume);
  assert.deepEqual(await page.evaluate(()=>submittedPlans),firstTen);
  assert(await resume.isEnabled());
  await page.evaluate(()=>{ window.pages=[]; window.freezePage=0; window.slowPage=true; window.overlap=true; });
  await run(resume);
  assert.deepEqual(await page.evaluate(()=>pages),[2]);
  assert.deepEqual(await page.evaluate(()=>submittedPlans),[...firstTen,'3011']);
  assert.match(await status(),/已确认提交 11\/11 组/);
  assert(await resume.isHidden()); assert(await execute.isDisabled());
  assert.equal((await panel.locator('.log').textContent()).match(/已确认提交成功/g).length,11);
  await page.evaluate(()=>{window.slowPage=false; window.overlap=false;window.renderPlans(1);});
  await run(scan);
  assert.equal(await execute.textContent(),'确认创建 1 组');
  await page.evaluate(()=>{window.freezePage=2; window.renderPlans(1);});
  await run(execute);
  assert(await resume.isEnabled());
  await panel.locator('.recap button').click();
  await panel.locator('input[aria-label^="每组预算"]').fill('101');
  assert(await resume.isHidden()); assert(await execute.isDisabled());
  await page.evaluate(()=>{window.freezePage=0;window.numberedPage=true;window.pages=[];window.renderPlans(1);});
  await run(scan);
  assert.deepEqual(await page.evaluate(()=>pages),['direct 2']);
  await page.evaluate(()=>window.failSubmit=true);
  await run(execute);
  assert.match(await status(),/提交结果不明确/);
  assert(await resume.isHidden()); assert(await execute.isDisabled());
  assert.deepEqual(await page.evaluate(()=>submittedPlans),[...firstTen,'3011','3012']);
  assert.deepEqual(errors,[]);
  await page.close();
  console.log('PASS lost click, ten successes, repeated pause, slow overlapping page, resume, exclusions, parameter reset, ambiguous submission');
}

(async()=>{
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try {
    const context=await browser.newContext({offline:true,viewport:{width:1100,height:840}});
    const page=await context.newPage();
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(5000);
    await context.route('**/*',route=>route.request().url().startsWith('http://localhost/')?
      route.fulfill({contentType:'text/html',body:'<style>body{background:#e9eef7}main,.aurora-qc-drawer-body,.main-vmok-plugin-modal,.assist-task-modal{opacity:0}</style><body></body>'}):route.abort());
    const navigation=await context.newPage();
    const local='http://localhost';
    for(const path of ['/home','/home?aavid=999','/home?aavid='+account+'&aavid=999']) {
      await navigation.goto(local+path);
      await navigation.evaluate(id=>{
        const info=document.createElement('div');
        info.className='account-info-box'; info.textContent='ID：'+id;
        document.body.append(info);
      },account); // A stale account badge must never override the URL.
      await navigation.addScriptTag({content:source});
      assert.equal(navigation.url(),local+path);
      assert.equal(await navigation.locator('#qc-daren-chase-root').count(),0);
      assert.equal(await navigation.evaluate(()=>sessionStorage.length),0);
    }
    await navigation.goto(local+'/home?aavid=999');
    await navigation.evaluate(()=>document.body.innerHTML='<div class="account-info-box">ID：999</div>');
    await navigation.addScriptTag({content:source});
    await navigation.evaluate(id=>history.pushState({},'', '/home?aavid='+id),account);
    await navigation.locator('#qc-daren-chase-root .launch').waitFor();
    assert.equal(navigation.url(),local+'/home?aavid='+account); // URL alone is insufficient to redirect.
    await navigation.locator('#qc-daren-chase-root .launch').click();
    await navigation.locator('#qc-daren-chase-root .locate').click();
    assert.equal(navigation.url(),local+'/home?aavid='+account);
    await navigation.evaluate(id=>document.querySelector('.account-info-box').textContent='ID：'+id,account);
    await navigation.waitForURL('**/overall-prom?*#*');
    assert.equal(new URL(navigation.url()).searchParams.get('aavid'),account);
    await navigation.close();
    const date=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(new Date());
    await page.goto(`http://localhost/overall-prom?aavid=${account}&campaignType=1&uniTab=ad&dateRange=${date},${date}#?marGoal=1&overallPromViewTab=plan`);
    await page.evaluate(fixture,{account,date});
    await page.addScriptTag({content:source});
    const get=s=>page.locator('#qc-daren-chase-root').locator(s);
    const shot=async name=>{
      if(!process.env.QC_SHOTS)return;
      const r=await get('.panel').boundingBox();
      await page.mouse.move(0,0);
      await page.screenshot({animations:'disabled',path:path.join(process.env.QC_SHOTS,name+'.png'),clip:{x:r.x-18,y:r.y-18,width:r.width+36,height:r.height+36}});
    };
    const scan=get('.actions button').nth(1),execute=get('.actions button').last(),threshold=get('input[aria-label^="视频 ROI 门槛"]'),planCost=get('input[aria-label^="计划综合成本"]');
    const status=()=>get('.status').textContent();
    const run=async btn=>{
      await btn.click();
      await get('.stop').waitFor({state:'hidden',timeout:18000});
      if(await get('.err').count())throw Error(await status());
    };
    await get('.launch').click();
    assert(await execute.isDisabled()); assert.match(await status(),/先扫描预览/);
    await planCost.fill('10'); await run(scan);
    assert.equal(await page.evaluate(()=>window.detailOpens||0),0);
    assert.match(await status(),/成本未超门槛 1 条/);
    assert.match(await status(),/尚未扫描视频/);
    assert.match(await get('.summary').textContent(),/跳过视频扫描/);
    await page.evaluate(()=>document.querySelector('main tbody tr').cells[3].innerText='');
    await planCost.fill('0'); await run(scan);
    assert.equal(await page.evaluate(()=>window.detailOpens||0),0);
    assert.match(await status(),/成本缺失 1 条/);
    assert.match(await status(),/未读到综合成本/);
    assert.doesNotMatch(await status(),/ROI/);
    assert.match(await get('.summary').textContent(),/无法读取 · 跳过视频扫描/);
    await page.evaluate(()=>document.querySelector('main tbody tr').cells[3].innerText='1,234.56\n基础 99.99');
    await planCost.fill('9');
    await run(scan);
    assert.equal(await page.evaluate(()=>window.detailOpens),1);
    assert.match(await get('.summary').textContent(),/¥1234\.56/);
    assert(await execute.isEnabled());
    const targetUrl=page.url();
    await page.evaluate(()=>history.pushState({},'', '/overall-prom?aavid=999'));
    await get('.panel').waitFor({state:'hidden'});
    assert.equal(new URL(page.url()).searchParams.get('aavid'),'999');
    await page.evaluate(url=>history.pushState({},'',url),targetUrl);
    await get('.launch').click();
    assert(await execute.isDisabled());
    await shot('create');
    await threshold.fill('-1');
    assert(await scan.isDisabled());
    await threshold.fill('');
    assert(await scan.isEnabled());
    assert.equal(await page.evaluate(()=>saved.threshold),null);
    await run(scan);
    assert.equal(await execute.textContent(),'确认创建 4 组');
    assert.match(await get('.recap').textContent(),/不限 ROI/);
    assert.match(await get('.group').last().textContent(),/103ROI —/);
    await get('.recap button').click();
    await threshold.fill('0'); await run(scan);
    assert.equal(await execute.textContent(),'确认创建 3 组');
    await get('.recap button').click();
    await threshold.fill('10'); await run(scan);
    assert(await execute.isDisabled()); assert.match(await status(),/没有生成视频组/);
    await threshold.fill('1'); await run(scan);
    assert.equal(await execute.textContent(),'确认创建 3 组'); assert(await execute.isEnabled());
    assert.match(await status(),/¥300/); await shot('ready');
    await get('.recap button').click();
    await get('input[aria-label^="每组视频"]').fill('2');
    assert(await execute.isDisabled()); assert.match(await status(),/重新扫描/);
    assert.equal(await page.evaluate(()=>saved.size),2);
    await run(scan);
    assert.equal(await execute.textContent(),'确认创建 2 组');
    await page.evaluate(()=>{const now=Date.now; window.restore=()=>Date.now=now;Date.now=()=>now()+1800001;document.dispatchEvent(new Event('visibilitychange'));});
    assert(await execute.isDisabled());assert.match(await status(),/30 分钟/);
    await page.evaluate(()=>window.restore());
    await run(scan);
    await page.evaluate(()=>document.querySelector('.account-info-box').textContent='ID：999');
    await scan.click();
    assert.match(await status(),/账户不匹配/); assert(await execute.isDisabled());
    await page.evaluate(id=>document.querySelector('.account-info-box').textContent='ID：'+id,account);
    await run(scan);
    await page.evaluate(()=>document.querySelector('main a').style.display='none');
    await scan.click(); await get('.stop').click();
    await get('.stop').waitFor({state:'hidden'});
    assert.match(await status(),/已停止/); assert(await execute.isDisabled());
    await page.evaluate(()=>document.querySelector('main a').style.display='');
    await run(scan);
    await get('.tabs .clean').click(); assert(await execute.isDisabled());
    await shot('clean');
    await get('input').last().fill('0.42'); await run(scan);
    assert(await execute.isDisabled()); assert.match(await status(),/无需删除/);
    await get('input').last().fill('0.8'); await run(scan);
    assert.equal(await execute.textContent(),'确认删除 1 条');assert(await execute.isEnabled());
    await shot('clean-ready');
    await get('.tabs .create').click(); assert(await execute.isDisabled());
    assert.deepEqual(await page.evaluate(()=>actions),[]);
    await run(scan);
    const choices=get('.choose input');
    await choices.first().uncheck();
    assert.equal(await execute.textContent(),'确认创建 1 组');
    assert.match(await status(),/¥100/);
    await choices.first().check();
    await page.evaluate(()=>{window.videos[1][1]=2.34;window.roiOnCheck=1;});
    await run(execute); assert(await execute.isDisabled());
    assert.match(await get('.log').textContent(),/2.34，仍达标/);
    await page.evaluate(()=>{window.videos[1][1]=2.35;window.roiOnCheck=null;});
    assert.deepEqual(await page.evaluate(()=>actions),[['create',['102','104'],'100','24'],['create',['101'],'100','24']]);
    await get('input[aria-label^="每组视频"]').fill('1');
    await get('input[aria-label^="每计划上限"]').fill('1');
    await page.evaluate(()=>window.hidePager=true);
    async function reselectFirst() {
      await run(scan);
      assert(await execute.isDisabled());
      assert(!await choices.first().isChecked());
      await choices.first().check();
    }
    await reselectFirst(); await run(execute);
    assert.deepEqual(await page.evaluate(()=>actions.slice(2)),[['create',['102'],'100','24']]);
    await page.evaluate(()=>{window.hidePager=false;window.keepFilters=true;});
    await reselectFirst(); await run(execute);
    assert.deepEqual(await page.evaluate(()=>actions.slice(3)),[['create',['102'],'100','24']]);
    await page.evaluate(()=>{window.keepFilters=false;window.swapVideo=true;});
    await reselectFirst(); await execute.click();
    await get('.stop').waitFor({state:'hidden',timeout:12000});
    assert.match(await status(),/本组未提交/);
    assert(await execute.isDisabled());
    assert.deepEqual(await page.evaluate(()=>[actions.length,opened]),[4,4]);
    await page.evaluate(()=>{window.swapVideo=false;window.prechecked=true;});
    await scan.click(); await get('.stop').waitFor({state:'hidden'});
    assert.match(await status(),/已有勾选/);
    assert(await execute.isDisabled());
    assert.deepEqual(await page.evaluate(()=>[actions.length,opened]),[4,4]);
    await page.evaluate(()=>window.prechecked=false);
    // Simulate the user's threshold, one previous success, one drift below it and one equal.
    await threshold.fill('0.5');
    await get('input[aria-label^="每计划上限"]').fill('10');
    await run(scan);
    assert.equal(await choices.count(),3);
    assert.equal(await get('.choose input:checked').count(),0);
    await choices.nth(1).check(); await choices.nth(2).check();
    await page.evaluate(()=>{window.videos[3][1]=0.49;window.videos[0][1]=0.5;});
    await run(execute);
    assert.match(await status(),/1\/2 组.*跳过 1 条/);
    assert.match(await get('.log').textContent(),/当前 0.49.*低于门槛 0.5/);
    assert.deepEqual(await page.evaluate(()=>actions.slice(4)),[['create',['101'],'100','24']]);
    await page.evaluate(()=>{window.videos[3][1]=1.68;window.videos[0][1]=1;});
    await get('input[aria-label^="每组视频"]').fill('2');
    await reselectFirst();
    await page.evaluate(()=>window.blockedId='102');
    await run(execute);
    assert.match(await get('.log').textContent(),/当前不可追投/);
    assert.deepEqual(await page.evaluate(()=>actions.slice(5)),[['create',['104'],'100','24']]);
    await page.evaluate(()=>window.blockedId=null);
    await reselectFirst();
    await page.evaluate(()=>{window.videos[1][1]='—';window.videos[3][1]=0.2;});
    await run(execute);
    assert.match(await status(),/0\/1 组.*跳过 2 条/);
    assert.equal(await page.evaluate(()=>opened),6);
    await page.evaluate(()=>{window.videos[1][1]=2.35;window.videos[3][1]=1.68;});
    await reselectFirst();
    await page.evaluate(()=>window.roiInModal=0.49);
    await execute.click();
    await get('.stop').waitFor({state:'hidden'});
    assert.match(await status(),/低于门槛 0.5.*本组未提交/);
    assert.deepEqual(await page.evaluate(()=>[actions.length,opened]),[6,7]);
    await page.evaluate(()=>{document.querySelector('.assist-task-modal').remove();window.roiInModal=null;});
    await page.evaluate(()=>document.querySelector('main tbody tr').cells[2].innerText='已暂停');
    await run(scan);
    assert(await execute.isDisabled()); assert.match(await status(),/没有投放中的计划/);
    await get('.tabs .clean').click();
    // A paused main plan remains in scope when its own cost is positive, even below the creation threshold.
    const setMainCost=value=>page.evaluate(value=>document.querySelector('main tbody tr').cells[3].innerText=value,value);
    await setMainCost('0.01\n基础 0.01');
    await run(scan);
    assert.equal(await execute.textContent(),'确认删除 1 条');
    const opens=await page.evaluate(()=>detailOpens);
    await setMainCost('0.00\n基础 99');
    await run(execute);
    assert.match(await status(),/已确认移除 0 条.*跳过 1 条/);
    assert.deepEqual(await page.evaluate(()=>[detailOpens,actions.length]),[opens,6]);
    for(const amount of ['0.00\n基础 99','-0.03','-\n基础 100','']) {
      await setMainCost(amount);
      await run(scan);
      assert(await execute.isDisabled());
      assert.match(await status(),/未打开计划详情/);
    }
    assert.equal(await page.evaluate(()=>detailOpens),opens);
    await setMainCost('0.01\n基础 0.01');
    await run(scan); await run(execute);
    assert.deepEqual(await page.evaluate(()=>actions.slice(6)),[['delete','手动追投 ID：201']]);
    assert(await execute.isDisabled());
    await page.evaluate(()=>{
      document.querySelector('main thead tr').deleteCell(3);
      document.querySelector('main tbody tr').deleteCell(3);
    });
    await run(scan);
    assert.match(await status(),/未读到计划综合成本/);
    assert.equal(await page.evaluate(()=>detailOpens),opens+2);
    assert(await execute.isDisabled());
    await get('.tabs .create').click();
    for(const [width,height] of [[360,520],[410,680],[960,440]]){
      await page.setViewportSize({width,height});
      const bounds=await get('.actions').boundingBox();
      assert(bounds.y+bounds.height<=height && bounds.x>=0 && bounds.x+bounds.width<=width);
      assert(await get('.body').evaluate(e=>e.scrollWidth<=e.clientWidth));
    }
    await page.evaluate(()=>document.querySelector('main tbody tr').cells[2].innerText='投放中');
    await run(scan);
    assert.match(await status(),/未读到综合成本/);
    assert(await execute.isDisabled());
    await page.setViewportSize({width:1100,height:840});
    await page.evaluate(splitPlans,false);
    await page.evaluate(()=>window.openedPlans=[]);
    await get('.tabs .clean').click();
    await run(scan);
    assert.equal(await execute.textContent(),'确认删除 8 条');
    assert.deepEqual(await page.evaluate(()=>[sortClicks,pages,openedPlans]),[2,[],['3001','3002','3003','3004','3005','3006','3007','3008']]);
    assert.match(await get('.summary').textContent(),/列表已检查 9\/67 条.*停止翻页/);
    assert.match(await get('.summary').textContent(),/计划综合成本 ¥0\.01/);
    assert.equal(await page.evaluate(()=>actions.length),7);
    await page.evaluate(()=>{
      window.renderPlans(1);
      window.pages=[]; window.openedPlans=[];
      document.querySelector('tr[data-row-key="3001"]').cells[8].innerText='0.00\n基础 50';
      for(const row of document.querySelectorAll('tr[data-row-key]')) {
        if(row.cells.length>8 && row.dataset.rowKey!=='3001') row.cells[8].innerText='-';
      }
    });
    await run(scan);
    assert(await execute.isDisabled());
    assert.match(await get('.summary').textContent(),/列表已检查 1\/67 条/);
    assert.deepEqual(await page.evaluate(()=>[pages,openedPlans]),[[],[]]);
    // A gap in the middle of a loaded page must not hide a later positive cost.
    await page.evaluate(()=>{
      const rows=[...document.querySelectorAll('main tbody tr[data-row-key]')].filter(r=>r.cells.length>8);
      rows[0].cells[8].innerText='3.00';
      rows[1].cells[8].innerText='-\n基础 -';
      rows[2].cells[8].innerText='0.01';
      rows[3].cells[8].innerText='—';
    });
    await run(scan);
    assert.deepEqual(await page.evaluate(()=>[pages,openedPlans]),[[],['3001','3003']]);
    assert.match(await get('.summary').textContent(),/列表已检查 4\/67 条.*停止翻页.*成本缺失跳过 1 条/);
    await page.evaluate(()=>{
      window.openedPlans=[];
      for(const row of document.querySelectorAll('main tbody tr')) if(row.cells.length>8) row.cells[8].innerText='';
    });
    await run(scan);
    assert(await execute.isDisabled());
    assert.deepEqual(await page.evaluate(()=>[pages,openedPlans]),[[],[]]);
    // Page 1 is entirely positive, page 2 contains only placeholders. Never request page 3.
    await page.evaluate(()=>{
      window.savedCosts=window.planCosts.slice();
      window.planCosts.splice(0,window.planCosts.length,...Array(10).fill('0.01'));
      window.renderPlans(1);
    });
    await run(scan);
    assert.match(await get('.summary').textContent(),/列表已检查 11\/67 条.*停止翻页/);
    assert.deepEqual(await page.evaluate(()=>[pages,openedPlans.length]),[[2],10]);
    await page.evaluate(()=>{
      window.planCosts.splice(0,window.planCosts.length,...window.savedCosts);
      window.pages=[];window.openedPlans=[];
    });
    console.log('PASS clean stops on blank or dash tail, preserves positive rows after gaps, no extra pages');
    await page.evaluate(()=>window.renderPlans(1));
    await get('.tabs .create').click();
    console.log('PASS clean only positive-cost plans, paused plans, zero cutoff, missing costs, execution recheck, task rules');
    await planCost.fill('1'); await threshold.fill('0.5'); await run(scan);
    assert.match(await status(),/已检查 2\/67 条.*成本达标 1 条.*提前停止/);
    assert.deepEqual(await page.evaluate(()=>[sortClicks,pages]),[2,[]]);
    assert.deepEqual(await page.evaluate(()=>openedPlans),['3001']);
    assert.match(await get('.summary').textContent(),/¥267\.68 · 已扫描视频/);
    assert(await execute.isEnabled());
    await get('.recap button').click();
    await page.evaluate(()=>window.openedPlans=[]);
    await planCost.fill('0.01'); await run(scan);
    assert.match(await status(),/已检查 8\/67 条.*成本达标 7 条.*提前停止/);
    assert.deepEqual(await page.evaluate(()=>[sortClicks,pages]),[2,[]]);
    assert.deepEqual(await page.evaluate(()=>openedPlans),['3001','3002','3003','3004','3005','3006','3007']);
    assert.match(await get('.summary').textContent(),/¥0\.01 · 跳过视频扫描/);
    await get('.recap button').click();
    await planCost.fill('0');
    await page.evaluate(()=>window.openedPlans=[]);
    await run(scan);
    assert.match(await status(),/已检查 13\/67 条.*成本达标 8 条.*成本缺失 4 条/);
    assert.deepEqual(await page.evaluate(()=>[openedPlans.length,pages]),[8,[2]]);
    await get('.recap button').click();
    await planCost.fill('1');
    await threshold.fill('');
    await get('input[aria-label^="每计划上限"]').fill('1');
    await run(scan);
    assert.match(await status(),/组数上限外 2 条视频/);
    assert.deepEqual(await page.evaluate(()=>pages),[2,1]);
    await get('.recap button').click();
    await get('input[aria-label^="每计划上限"]').fill('4');
    await page.evaluate(()=>{
      window.hideRoi=true;
      window.videos[2][1]='';
      window.blockedId='101';
    });
    await run(scan);
    assert.equal(await execute.textContent(),'确认创建 2 组');
    assert.equal(await get('.group .row').count(),3);
    await run(execute);
    assert.deepEqual(await page.evaluate(()=>actions.slice(7)),[['create',['102','103'],'100','24'],['create',['104'],'100','24']]);
    await page.evaluate(()=>{
      window.openedPlans=[];
      document.querySelector('main tbody tr[data-row-key="3002"]').cells[2].innerText='已暂停';
    });
    await run(scan);
    assert.match(await status(),/已检查 2\/67 条.*提前停止/);
    assert.deepEqual(await page.evaluate(()=>openedPlans),['3001']);
    // Sorting must be confirmed by both the header and the cost values.
    await page.evaluate(()=>{
      window.openedPlans=[];
      document.querySelector('main tbody tr[data-row-key="3002"]').cells[8].innerText='999';
    });
    await scan.click(); await get('.stop').waitFor({state:'hidden',timeout:9000});
    assert.match(await status(),/综合成本顺序发生变化/);
    assert(await execute.isDisabled());
    assert.deepEqual(await page.evaluate(()=>openedPlans),[]);
    await page.evaluate(()=>{
      const th=document.querySelector('main thead tr').cells[8];
      th.removeAttribute('aria-sort');
      th.firstElementChild.classList.add('active');
      document.querySelector('main tbody tr[data-row-key="3002"]').cells[8].innerText='0.12';
    });
    await run(scan);
    assert.deepEqual(await page.evaluate(()=>[sortClicks,openedPlans]),[2,['3001']]);
    await page.evaluate(()=>{
      window.openedPlans=[];
      document.querySelector('main thead tr').cells[9].innerText='综合成本（元）';
    });
    await scan.click(); await get('.stop').waitFor({state:'hidden'});
    assert.match(await status(),/未找到唯一的.*综合成本/);
    assert.deepEqual(await page.evaluate(()=>openedPlans),[]);
    assert(await execute.isDisabled());
    assert.deepEqual(errors,[]);
    console.log('PASS cost sorting, early stop in 67 plans, missing and duplicate costs, optional ROI, group caps, offline execution');
    console.log('PASS offline panel, validation, preview, expiry, modes, grouped creation, task deletion, small screens');
    await testMetricSort(context,targetUrl,account,date);
    await testResume(context,targetUrl,account,date);
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
