// ==UserScript==
// @name         千川达人追投 · 商品自选
// @namespace    local.qianchuan.daren.chase
// @downloadURL  https://raw.githubusercontent.com/xiaomala73-lab/wechat-channels-reorder-assistant/refs/heads/codex/qianchuan-orchestrator-v0.2.0/qianchuan-daren-chase.user.js
// @updateURL    https://raw.githubusercontent.com/xiaomala73-lab/wechat-channels-reorder-assistant/refs/heads/codex/qianchuan-orchestrator-v0.2.0/qianchuan-daren-chase.user.js
// @version      0.2.12
// @description  按综合成本降序扫描，创建时视频 ROI 可留空，清理时仅检查计划综合成本大于 0 元的追投任务。分别预览确认。
// @match        https://qianchuan.jinritemai.com/*
// @noframes
// @run-at       document-idle
// @sandbox      DOM
// @grant        GM_getValue
// @grant        GM_setValue
// ==/UserScript==

(() => {
  'use strict';
  const ACCOUNT = '1883080537981964';
  const HOST = 'https://qianchuan.jinritemai.com';
  const ENTRY = HOST + '/overall-prom?aavid=' + ACCOUNT +
    '&campaignType=1&uniTab=ad#?marGoal=1&uniVideoTab=1&overallPromViewTab=plan&smartBidType=0&page=1';
  const VIDEO = '24小时净成交综合营销ROI';
  const TASK = '调控1小时净成交综合营销ROI';
  const COST = '调控综合成本';
  const PLAN_COST = '综合成本';
  const key = 'daren-v1-' + ACCOUNT;
  function matchesTargetUrl(u) {
    const ids=u.searchParams.getAll('aavid');
    return u.origin===HOST && ids.length===1 && ids[0]===ACCOUNT;
  }
  function matchesTargetPage() {
    const infos=[...document.querySelectorAll('.account-info-box')];
    return infos.length>0 && infos.every(e=>txt(e).match(/ID[：:]\s*(\d+)/)?.[1]===ACCOUNT);
  }
  const requireOk = (ok, msg) => { if (!ok) throw new Error(msg); };
  const unique = (items, label) => {
    requireOk(items.length === 1, label + '应唯一，找到 ' + items.length + ' 个');
    return items[0];
  };
  const same = (a,b) => a.length === b.length && [...a].sort().join('|') === [...b].sort().join('|');
  const numeric = raw => {
    const s = String(raw ?? '').trim();
    return /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(s) && Number.isFinite(+s.replaceAll(',',''))
      ? +s.replaceAll(',','') : null;
  };
  function parsePlanCost(raw) {
    // 同一格可显示「267.68」和「基础 251.94」。主值缺失时不能用基础金额代替。
    const parts=String(raw ?? '').trim().split(/\s*基础\s*/);
    if(parts.length>2 || (parts.length===2 && !/^[-—]$/.test(parts[1]) && numeric(parts[1])===null)) return null;
    const negative=parts[0].startsWith('-');
    const amount=numeric(negative?parts[0].slice(1):parts[0]);
    return negative && amount!==null ? -amount : amount;
  }
  function validate(c, mode) {
    for (const [field,title,min,max,step] of mode === 'create' ?
      [['planCost','计划综合成本',0,Infinity],['threshold','视频 ROI',0,Infinity],
       ['size','每组条数',1,20,1],['limit','每计划组数',1,20,1],
       ['budget','每组预算',100,500,1],['hours','追投小时数',0.5,24,0.5]] :
      [['cost','调控综合成本',0,Infinity],['low','任务 ROI',0,Infinity]]) {
      const n = c[field];
      if(field==='threshold' && n===null) continue;
      requireOk(Number.isFinite(n) && n >= min && n <= max && (!step || Number.isInteger(n/step)),
        '请检查' + title + (step ? '（' + min + '–' + max + '，步长 ' + step + '）' : '，请输入非负数'));
    }
  }
  const eligible = (v,c) => v.selectable && (c.threshold===null || (Number.isFinite(v.roi) && v.roi >= c.threshold));
  function eligibilityIssue(preview,row,c) {
    if(eligible(row,c)) return '';
    const roi=Number.isFinite(row.roi)?row.roi:'无有效值';
    const reason=!row.selectable?'当前不可追投':!Number.isFinite(row.roi)?'无法读取 ROI':'低于门槛 '+c.threshold;
    return '视频 '+row.id+'（预览 ROI '+(preview.roi??'—')+'，当前 '+roi+'）'+reason;
  }
  const removable = (t,c) => t.status === '调控中' && Number.isFinite(t.cost) && t.cost >= c.cost &&
    Number.isFinite(t.roi) && t.roi < c.low;
  function groupVideos(rows,c,blocked = new Set()) {
    validate(c,'create');
    const videos = rows.filter(v => eligible(v,c) && !blocked.has(v.id))
      .sort((a,b) => (b.roi??-1) - (a.roi??-1) || a.id.localeCompare(b.id));
    requireOk(new Set(videos.map(v => v.id)).size === videos.length, '视频 ID 重复，请重新扫描');
    const groups = [];
    for (let i=0; i<videos.length && groups.length<c.limit; i+=c.size) groups.push(videos.slice(i,i+c.size));
    return groups;
  }
  function parseRow(headers,values,mode,needRoi=true) {
    requireOk(values.length === headers.length, '表头和数据列数不一致');
    const read = label => values[unique(headers.map((name,i)=>name===label?i:-1).filter(i=>i>=0),label)];
    if (mode === 'create') {
      const id = unique([...read('视频').matchAll(/素材ID[：:]\s*(\d+)/g)],'素材 ID')[1];
      const type=read('素材类型'), operation=read('操作'), audit=read('审核状态');
      const roiRaw=needRoi || headers.filter(h=>h===VIDEO).length===1 ? read(VIDEO) : '';
      return {id, roi:numeric(roiRaw), selectable:type === '自选投放素材' &&
        operation.split(/\s+/).includes('追投') && !/拒绝|不通过|失败|禁止/.test(audit),
        ready:!!(type && operation && audit && (!needRoi || roiRaw))};
    }
    const cell = read('任务名称');
    const match = unique([...cell.matchAll(/ID[：:]\s*(\d+)/g)],'任务 ID');
    const status=read('调控状态'), costRaw=read(COST), roiRaw=read(TASK);
    return {id:match[1], name:cell.slice(0,match.index).trim(), status,
      cost:numeric(costRaw), roi:numeric(roiRaw), ready:!!(status && costRaw && roiRaw)};
  }
  // 以下适配千川乘方页面。仅通过界面操作，不调用投放接口。
  const visible = el => !!el?.isConnected && el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
  const all = (s,root=document) => [...root.querySelectorAll(s)].filter(visible);
  const one = (s,root,label=s) => unique(all(s,root),label);
  const txt = e => e?.innerText?.trim() ?? '';
  const byName = (s,name,root) => unique(all(s,root).filter(e=>txt(e)===name),name);
  const active = e => e?.getAttribute('aria-selected') === 'true';
  const off = e => !e || e.disabled || e.getAttribute('aria-disabled')==='true' || /disabled/.test(e.className);
  const pause = n => new Promise(resolve=>setTimeout(resolve,n));
  const dateNow = () => new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(new Date());
  let busy=false, stopped=false, snapshot=null, lockDate='';
  function guard() {
    requireOk(!stopped, '已停止');
    const u = new URL(location.href);
    requireOk(matchesTargetUrl(u), '账户网址不匹配，停止');
    requireOk(matchesTargetPage(), '账户不匹配，停止');
    requireOk(u.pathname==='/overall-prom' && u.searchParams.get('campaignType')==='1' &&
      u.searchParams.get('uniTab')==='ad' && new URLSearchParams(u.hash.slice(2)).get('marGoal')==='1','请先定位到乘方商品页');
    if (lockDate) requireOk(u.searchParams.get('dateRange')===lockDate && day===dateNow(), '日期范围已变化，请重新预览');
  }
  let day='';
  function listGuard() {
    guard();
    requireOk(active(byName('[role=tab][id$="-tab-1"]','商品')) &&
      active(byName('[role=tab][id$="-tab-plan"]','计划视图')) &&
      byName('label','商品自选').querySelector('input[type=radio]')?.checked,'未选中商品 → 计划视图 → 商品自选');
  }
  function detail(id,mode,verifyTab=true) {
    listGuard();
    const d=one('.ad-detail-wrapper',document,'计划详情');
    const lines=txt(d).split('\n').slice(0,8).map(s=>s.trim());
    requireOk(lines.some(s=>new RegExp('^ID[：:]\\s*'+id+'$').test(s)) &&
      new URL(location.href).searchParams.get('adId')===id, '计划 ID 不匹配');
    // 创建看主计划投放状态，清理看素材追投任务自身的调控状态。
    if (mode!=='clean') requireOk(lines.some(line=>/^投放中(?:\s|$)/.test(line)),'目标计划未在投放中');
    if (verifyTab) {
      requireOk(active(tab(d,mode)), '计划标签已变化');
      const date=['开始日期','结束日期'].map(x=>one('input[placeholder="请选择'+x+'"]',d,x).value).join(',');
      requireOk(date===lockDate, '计划统计日期与列表不一致');
    }
    return d;
  }
  function click(e) {
    guard();
    requireOk(visible(e) && !off(e),'目标控件失效或禁用');
    e.click();
  }
  async function wait(fn,label,ms=12000,stable=0) {
    const end=Date.now()+ms;
    let last='', since=0,reason='';
    do {
      requireOk(!stopped,'已停止');
      try {
        const result=fn();
        if (result) {
          const sig=result.signature || 'ok';
          if (sig!==last) {last=sig;since=Date.now();}
          if (Date.now()-since>=stable) return result;
        } else last='';
      } catch(e) { reason=e.message; last=''; }
      await pause(120);
    } while(Date.now()<end);
    throw new Error(label+'超时'+(reason?' · '+reason:''));
  }
  function plans() {
    listGuard();
    requireOk(!all('.ad-detail-wrapper').length,'请先关闭计划详情');
    const pager=one('.aurora-qc-pagination',document,'计划分页');
    const total=numeric(txt(one('.aurora-qc-pagination-total-text',pager)).match(/共\s*([\d,]+)\s*条/)?.[1]);
    const page=numeric(txt(one('.aurora-qc-pagination-item-active',pager)));
    const size=numeric(txt(pager).match(/(\d+)\s*条\s*\/\s*页/)?.[1]);
    // 表头和虚拟滚动表体可能分属两个 table。
    const nodes=all('tr[data-row-key]').filter(r=>/^\d+$/.test(r.dataset.rowKey));
    const {header,headers}=unique(all('table thead tr')
      .map(header=>({header,headers:[...header.cells].map(e=>txt(e).replace(/\s+|[（(]元[）)]/g,''))}))
      .filter(({headers:h})=>h.some(s=>s==='计划'||s==='计划名称') && h.includes('投放状态')),'计划列表表头');
    const wrapper=header.closest('.aurora-qc-table-wrapper') || header.closest('table');
    requireOk(!all('.aurora-qc-spin-spinning, [aria-busy="true"]',wrapper).length,'等待计划列表刷新');
    const statusIndex=unique(headers.map((name,i)=>name==='投放状态'?i:-1).filter(i=>i>=0),'投放状态列');
    const costIndexes=headers.map((name,i)=>name===PLAN_COST?i:-1).filter(i=>i>=0);
    // 缺列或重复列时不猜测计划成本。
    const costIndex=costIndexes.length===1?costIndexes[0]:-1;
    const rows=nodes.map(r=>{
      const id=r.dataset.rowKey;
      requireOk(r.cells.length===headers.length,'计划行列数与表头不一致');
      const cell=one('[id="ad-name-'+id+'"]',r,'计划名称');
      const link=one('.aurora-qc-promotion-product-adinfo-name-row .aurora-qc-typography-content',cell,'计划详情链接');
      requireOk(txt(cell).match(/ID[：:]\s*(\d+)/)?.[1]===id,'计划 ID 不一致');
      const costRaw=costIndex>=0?txt(r.cells[costIndex]):'';
      // 新版状态单元格会把「保」等图标文本拼在「投放中」后面，不能再要求整段文本严格等于「投放中」。
      return {id,name:txt(link),running:/^投放中(?:\s|$)/.test(txt(r.cells[statusIndex])),
        cost:parsePlanCost(costRaw),costRaw,link,listPage:page};
    });
    requireOk(page && total && size && rows.length===Math.min(size,total-(page-1)*size),'等待计划列表加载');
    requireOk(new Set(rows.map(r=>r.id)).size===rows.length,'计划列表出现重复 ID');
    const costHeader=header.cells[costIndex];
    const {sort,sortButton}=costSort(costHeader);
    const b=paged(rows,pager,page,total,'.aurora-qc-pagination-prev','.aurora-qc-pagination-next');
    return {...b,pager,costHeader,sortButton,sort,size,signature:sort+b.signature};
  }
  function costSort(th) {
    if(!th) return {sort:'none'};
    // 新表头将排序状态放在指标按钮上，未排序时没有 data-order。只识别当前成本列。
    const buttons=all('button',th).filter(button=>
      txt(button).replace(/\s+|[（(]元[）)]/g,'')===PLAN_COST &&
      (button.hasAttribute('data-order') || /^综合成本(?:[（(]元[）)])?[,，](未排序|升序|降序)$/.test(
        (button.getAttribute('aria-label')||'').replace(/\s+/g,''))));
    const sortButton=buttons.length===1?buttons[0]:null;
    if(buttons.length>1) return {sort:'conflict'};
    const order=sortButton?.dataset.order;
    const label=sortButton?.getAttribute('aria-label')?.trim() || '';
    const state=th.getAttribute('aria-sort');
    const down=order==='desc' || /[,，]\s*降序$/.test(label) || state==='descending' ||
      !!th.querySelector('.aurora-qc-table-column-sorter-down.active');
    const up=order==='asc' || /[,，]\s*升序$/.test(label) || state==='ascending' ||
      !!th.querySelector('.aurora-qc-table-column-sorter-up.active');
    if((down && up) || ((down || up) && /[,，]\s*未排序$/.test(label))) return {sort:'conflict'};
    return {sortButton,sort:down?'desc':up?'asc':'none'};
  }
  function checkDescending(b,previous=Infinity) {
    requireOk(b.total===1 || b.sort==='desc','未确认综合成本降序，请在千川将「综合成本(元)」设为降序后重新扫描');
    for(const row of b.rows) {
      if(row.cost===null) continue;
      requireOk(row.cost<=previous,'综合成本顺序发生变化，请按降序重新扫描');
      previous=row.cost;
    }
    return previous;
  }
  async function startCostScan() {
    setStatus('正在按综合成本降序排列计划…');
    let b=await wait(plans,'读取计划列表',12000);
    if(b.total===1) return b;
    requireOk(b.costHeader,'未找到唯一的「综合成本(元)」列，无法按成本降序扫描');
    // 千川表头按点击次数循环切换。每次等方向改变、列表稳定后再决定是否再点。
    for(let i=0;b.sort!=='desc' && i<3;i++) {
      const before=b.sort;
      const arrows=all('.aurora-qc-table-column-sorter-down',b.costHeader);
      const control=b.sortButton || (arrows.length===1?arrows[0]:null);
      requireOk(before!=='conflict' && control && !off(control),'无法确认「综合成本(元)」排序控件，请检查该列表头并设为降序');
      click(control);
      b=await wait(()=>{
        const next=plans();
        return next.costHeader && next.sort!=='conflict' && next.sort!==before && next;
      },'切换综合成本排序，请检查「综合成本(元)」表头',10000,600);
    }
    if(b.page!==1) await setPlanPage(1);
    return wait(()=>{
      const first=plans();
      requireOk(first.page===1,'等待计划首页');
      checkDescending(first);
      return first;
    },'核对综合成本降序',6000,360);
  }
  function paged(rows,pager,page,total,prev,next) {
    const get=s=>{const e=pager?.querySelector(s)?.closest('li');return off(e)?null:e;};
    return {rows,page,total,prev:get(prev),next:get(next),
      signature:JSON.stringify([page,total,rows.map(({node,link,check,...v})=>v)])};
  }
  const tab=(d,m)=>m==='create'?byName('[id$="-tab-creative"]','素材',d):byName('[id$="-tab-uni_task_center"]','调控',d);
  const radio=(d,name)=>byName('.main-vmok-plugin-oc-radio-group-item',name,d);
  const checked=e=>e.classList.contains('main-vmok-plugin-radio-item--checked');
  const labels=mode=>mode==='create'?['自选素材','视频']:['素材追投'];
  function table(id,mode,batch=null) {
    const d=detail(id,mode);
    // 首次读表必须核对筛选项。已核对的本组勾选后，千川可能用批量工具栏替换筛选栏。
    const selecting=mode==='create' && batch?.planId===id && selectedCount(d)>0;
    const filters=all('.main-vmok-plugin-oc-radio-group-item',d);
    for (const name of labels(mode)) {
      const matches=filters.filter(e=>txt(e)===name);
      if (selecting && !matches.length) {
        requireOk(/已选\s*\d+\s*个\s*视频/.test(txt(d)),'未找到已选视频工具栏');
        continue;
      }
      requireOk(checked(unique(matches,name)), '列表类型已变化');
    }
    requireOk(!txt(d).includes('加载中...'),'数据加载中');
    const head=one('.main-vmok-plugin-table__head-wrapper table',d,'数据表头');
    const headers=[...head.rows[0].cells].map(e=>txt(e).replace(/\s+|[（(]元[）)]/g,''));
    const needRoi=mode!=='create' || (job==='scan'?config:runConfig).threshold!==null;
    const required=mode==='create'?['视频']:['任务名称',COST,TASK];
    if(mode==='create' && needRoi) required.push(VIDEO);
    for (const name of required) unique(headers.filter(x=>x===name),name);
    const nodes=all('.main-vmok-plugin-table__body-wrapper tbody tr',d);
    if (!nodes.length && /哎呀[,，]?\s*暂无数据|共\s*0\s*条/.test(txt(d))) return paged([],null,1,0);
    const pagers=all('.main-vmok-plugin-oc-pagination-wrapper',d);
    // 单页在批量操作期间可能隐藏分页。只有整页 ID 与勾选前一致时才能复用页码。
    const single=selecting && !pagers.length && batch.singlePage;
    const pager=single?null:unique(pagers,'详情分页');
    const total=single?single.length:numeric(txt(pager).match(/共\s*([\d,]+)\s*条/)?.[1]);
    const page=single?1:numeric(txt(one('.main-vmok-plugin-page-turner__item--active',pager)));
    requireOk(page && total && nodes.length,'分页数据未加载');
    const rows=nodes.map(node=>{
      const row=parseRow(headers,[...node.cells].map(txt),mode,needRoi);
      if (mode==='create') {
        row.check=node.cells[0].querySelector('input[type=checkbox]');
        row.selectable=!!(row.selectable && row.check && !row.check.disabled);
      }
      return {...row,node,page};
    });
    requireOk(rows.every(r=>r.ready),'指标或操作列仍在加载');
    if (single) requireOk(same(single,rows.map(r=>r.id)),'批量勾选期间单页视频清单已变化');
    return paged(rows,pager,page,total,'.main-vmok-plugin-page-turner__prev-icon','.main-vmok-plugin-page-turner__next-icon');
  }


  // 操作面板。所有站点数据都通过 textContent 渲染。
  const DEFAULTS = Object.freeze({planCost:0,threshold:null,size:5,limit:4,budget:100,hours:24,cost:30,low:0.8});
  let config = {...DEFAULTS}, currentMode = 'create';
  try {
    const saved = GM_getValue(key + '-config', null);
    if (saved && typeof saved === 'object') for (const k of Object.keys(DEFAULTS)) if (Number.isFinite(saved[k])) config[k]=saved[k];
  } catch (_) {}
  const ui = {};
  function el(tag, attrs={}, children=[]) {
    const node=document.createElement(tag);
    for (const [k,v] of Object.entries(attrs)) {
      if (k==='class') node.className=v;
      else if (k==='text') node.textContent=v;
      else { node.setAttribute(k,String(v)); if(k==='value') node.value=String(v); }
    }
    for (const child of children) node.append(child);
    return node;
  }
  const host=el('div',{id:'qc-daren-chase-root'});
  const shadow=host.attachShadow({mode:'open'});
  const css = `
    :host{all:initial;--blue:#275ce7;--ink:#192941;--muted:#607089;--line:#e3e8f1;--red:#c53739;
      color:var(--ink);font:13px/1.55 "Segoe UI","Microsoft YaHei",sans-serif;font-variant-numeric:tabular-nums;color-scheme:light}
    *{box-sizing:border-box} [hidden]{display:none!important}
    button,input{font:inherit;color:inherit}button{background:none;cursor:pointer;border:0;padding:0;display:inline-flex;
      align-items:center;justify-content:center;gap:7px;border-radius:8px;transition:background .15s,color .15s}
    button:disabled{cursor:not-allowed}button:focus-visible,summary:focus-visible{outline:3px solid #94b5ff;outline-offset:1px}
    svg{width:16px;height:16px;flex:none}b,button{font-weight:600}
    .launch,.panel{position:fixed;right:22px;bottom:22px;z-index:2147483646;box-shadow:0 12px 44px #132a5426,0 2px 8px #132a5412}
    .launch{background:var(--blue);color:white;border-radius:22px;height:40px;padding:0 17px;font-size:14px}
    .panel{display:flex;flex-direction:column;background:white;border:1px solid var(--line);width:428px;
      max-width:calc(100vw - 24px);max-height:calc(100vh - 44px);border-radius:18px;overflow:hidden}
    .head,.row,.tabs,.actions,.status,.input,.meta,summary{display:flex;align-items:center}
    .head{gap:11px;padding:19px 20px 16px}.brand{display:grid;place-items:center;width:40px;height:40px;border-radius:12px;
      background:linear-gradient(135deg,#458cff,#244cda);color:white}.brand svg{width:25px;height:25px}
    .title{flex:1}.title b{font-size:17px;line-height:1.4;letter-spacing:.4px}.meta{font-size:12px;color:var(--muted);gap:7px;margin-top:2px}
    .meta span{height:10px;width:1px;background:#cfd7e4}.locate{font-size:12px;color:var(--blue);gap:4px;padding:5px 7px}
    .close{color:var(--muted);width:28px;height:28px}.close svg{width:18px;height:18px}
    .locate:hover,.close:hover{background:#eff4ff}.tabs{margin:0 20px 17px;padding:4px;border-radius:11px;background:#f0f3f9;gap:4px}
    .tabs button{flex:1;height:35px;color:var(--muted);font-size:14px}.tabs button:hover{color:var(--ink)}
    .tabs .on{background:#fff;color:var(--blue);box-shadow:0 1px 5px #2540741f}.tabs .on.clean{color:var(--red)}
    .body{overflow:auto;overscroll-behavior:contain;padding:0 20px;min-height:0;scrollbar-width:thin;scrollbar-color:#cfd8e9 transparent}
    .head,.tabs,.footer{flex:none}.box,.summary,.history{margin-bottom:16px}
    .grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px 16px}
    .field{display:grid;gap:6px}.field .row{justify-content:space-between;font-weight:500;color:#34435c;gap:5px}
    .field small,.sub,.history,.item small{font-size:12px;color:var(--muted);font-weight:400}
    .input{border:1px solid #d4ddeb;border-radius:9px;background:white;gap:6px;padding:0 11px;height:39px;color:#60718b;white-space:nowrap}
    .input:focus-within{border-color:#5485ff;box-shadow:0 0 0 3px #edf3ff}.input:has(:invalid){border-color:var(--red)}
    .input input{outline:none;border:0;background:none;padding:0;min-width:0;width:100%;height:100%;font-size:15px;color:var(--ink);font-weight:600}
    .input input::-webkit-inner-spin-button{margin:0}.input em{font:600 16px "Segoe UI";color:var(--blue)}
    .input:has(input:placeholder-shown) em{display:none}
    .metric{grid-column:1/-1;grid-template-columns:1fr 112px;align-items:center;gap:8px;padding-bottom:15px;border-bottom:1px solid var(--line)}
    .metric:last-child{border:0;padding:0}.metric b{display:block;font-size:14px;margin-bottom:2px}
    .hint{font-size:12px;line-height:1.7;color:var(--muted);margin-top:14px;display:flex;gap:7px;align-items:flex-start;white-space:pre-line}
    .hint svg,.status svg{margin-top:2px}.hint svg{width:15px;height:15px}
    .footer{padding:14px 20px 19px;border-top:1px solid var(--line);background:#fbfcff}
    .actions{gap:10px}.actions button{height:41px;font-size:14px;flex:1;border:1px solid #d6deed;background:white;color:#364763;border-radius:10px}
    .actions button:hover:enabled{background:#edf3ff}.actions .primary{background:var(--blue);border-color:transparent;color:white}
    .actions .primary:hover:enabled,.launch:hover{background:#1848cc}.actions .danger{background:var(--red);border-color:transparent;color:white}
    .actions .danger:hover:enabled{background:#ac292e}.actions .stop{color:var(--red);border-color:#fac8ca}
    .actions button:disabled{background:#eaf0f7;color:#607089;border-color:transparent;transition:none}
    .recap{display:flex;align-items:center;justify-content:space-between;gap:8px;color:#425774;margin:0 0 14px;line-height:1.75;white-space:pre-line}
    .recap button{color:var(--blue);flex:none;font-weight:500;font-size:12px;padding:5px 8px;background:#eef4ff}
    .status{gap:7px;font-size:13px;align-items:flex-start;margin-bottom:12px;color:#425774;white-space:pre-line;overflow-wrap:anywhere;max-height:22vh;overflow:auto}
    .status svg{color:var(--blue)}.status.ok,.ok svg{color:#087454}.status.warn,.warn svg{color:#98540a}.status.err,.err svg{color:#b52a32}
    .stats{background:#f0f5ff;display:grid;grid-template-columns:repeat(3,1fr);padding:13px 0;border-radius:11px;
      color:#455e87;text-align:center;font-size:12px}.stats b{display:block;font-size:19px;color:var(--blue);line-height:1.4}
    .stats div+div{border-left:1px solid #d9e3f8}.cleanStats{background:#fff3f1}.cleanStats b{color:var(--red)}
    .cleanStats div+div{border-color:#f4dedd}.previewTitle{justify-content:space-between;margin:14px 0 8px;gap:6px}
    .item{border:1px solid var(--line);border-radius:9px;padding:10px 12px;overflow-wrap:anywhere}.item+.item{margin-top:7px}
    summary{cursor:pointer;gap:8px;list-style:none}summary::-webkit-details-marker{display:none}summary svg{margin-left:auto;transition:transform .15s}
    details[open]>summary svg{transform:rotate(180deg)}summary span{flex:none;color:var(--blue)}
    .item small{display:block;margin-top:3px}.item .row{justify-content:space-between;font-size:12px;gap:8px}
    .group{border-top:1px solid var(--line);margin-top:7px;padding-top:7px;color:#425774;line-height:1.85}
    .choose{display:flex;align-items:center;gap:6px;cursor:pointer}.choose input{margin:0;accent-color:var(--blue);width:15px;height:15px}
    .choose small{margin:0 0 0 auto;color:#98540a}.group:has(input:not(:checked)) .row{color:#8290a5}
    .group b{font-size:12px}.history summary{font-weight:600}.log{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.75;margin-top:6px}
    .spin{animation:spin 1s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}
    @media(max-width:480px),(max-height:620px){.panel{bottom:10px;right:10px;max-height:calc(100vh - 20px);max-width:calc(100vw - 20px)}
      .head,.footer{padding:12px 14px}.head{gap:7px}.body{padding:0 14px}.tabs{margin:0 14px 12px}.grid{gap:12px}}
    @media(max-width:390px){.brand,.locate svg,.actions svg{display:none}.field:not(.metric) .row{flex-wrap:wrap;gap:2px 6px}
      .metric{grid-template-columns:1fr 90px}.actions button,.tabs button{font-size:13px}.grid{column-gap:9px}.title b{font-size:15px}}
    @media(max-height:380px){.panel{overflow:auto}.body{flex:none;overflow:visible}}
    @media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
  `;
  const paths={
    trend:'M4 20v-4m6 4v-7m6 7v-4M3 11l6-6 5 5 7-7m-6 0h6v6',
    pin:'M12 2v4m0 12v4M2 12h4m12 0h4M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0M12 12h.01',
    close:'M6 6l12 12M18 6 6 18', add:'M12 5v14M5 12h14',
    trash:'M3 6h18m-15 0 1 15h10l1-15M9 6V3h6v3m-5 4v7m4-7v7',
    scan:'M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4M3 12h18',
    lock:'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3m-4 5v2',
    info:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v5m0-9v.2',
    ok:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0m-14 0 3 3 5-6',
    down:'m6 9 6 6 6-6', spin:'M21 12a9 9 0 1 1-9-9', stop:'M5 5h14v14H5z'
  };
  function icon(name) {
    const ns='http://www.w3.org/2000/svg', svg=document.createElementNS(ns,'svg'), path=document.createElementNS(ns,'path');
    for(const [k,v] of Object.entries({viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-width':1.9,
      'stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':true})) svg.setAttribute(k,v);
    path.setAttribute('d',paths[name]); svg.append(path);
    if(name==='spin') svg.classList.add('spin');
    return svg;
  }
  const button=(cls,symbol,text)=>el('button',{type:'button',class:cls},[icon(symbol),text]);
  shadow.append(el('style',{text:css}));
  ui.launch=button('launch','trend','达人追投');
  ui.panel=el('section',{class:'panel','aria-label':'千川达人追投助手',hidden:''});
  ui.locate=button('locate','pin','定位计划');
  ui.locate.title='定位到目标商品计划';
  ui.collapse=el('button',{class:'close','aria-label':'收起面板'},[icon('close')]);
  const head=el('div',{class:'head'},[
    el('div',{class:'brand'},[icon('trend')]),
    el('div',{class:'title'},[el('b',{text:'千川达人追投'}),el('div',{class:'meta'},['商品自选',el('span'),ACCOUNT])]),
    ui.locate,ui.collapse
  ]);
  ui.createTab=button('create','add','创建追投');
  ui.cleanTab=button('clean','trash','清理低效追投');
  const tabs=el('div',{class:'tabs',role:'group','aria-label':'操作模式'},[ui.createTab,ui.cleanTab]);
  ui.createBox=el('div',{class:'box'});
  ui.cleanBox=el('div',{class:'box'});
  ui.inputs={};
  function field(name,label,unit,range,min=0,max=null,step='any',operator='') {
    const optional=name==='threshold';
    const input=el('input',{type:'number',step,min,value:config[name]??'','aria-label':label+' '+range+' '+operator});
    input.required=!optional;
    if(optional) input.placeholder='不限 ROI';
    if(max!==null) input.max=max;
    ui.inputs[name]=input;
    input.addEventListener('input',()=>{
      config[name]=optional && input.value==='' && !input.validity.badInput ? null : input.valueAsNumber;
      if (input.validity.valid && Object.values(config).every(v=>v===null || Number.isFinite(v))) {
        try { GM_setValue(key+'-config',{...config}); } catch (_) {}
      }
      resetPreview('参数已更改，请重新扫描。');
    });
    const title=operator ? el('div',{},[el('b',{text:label}),el('small',{text:range})])
      : el('div',{class:'row'},[label,el('small',{text:range})]);
    const control=el('div',{class:'input'},[input,unit]);
    if(operator) control.prepend(el('em',{text:operator}));
    return el('label',{class:'field'+(operator?' metric':'')},[title,control]);
  }
  const hint=text=>el('div',{class:'hint'},[icon('info'),text]);
  ui.createBox.append(el('div',{class:'grid'},[
    field('planCost','计划综合成本','','计划列表「综合成本(元)」，不含等于门槛',0,null,'any','>'),
    field('threshold','视频 ROI 门槛','','24 小时净成交综合营销 ROI · 留空不限',0,null,'any','≥'),
    field('size','每组视频','条','1–20',1,20,1),
    field('limit','每计划上限','组','1–20',1,20,1),
    field('budget','每组预算','元','100–500',100,500,1),
    field('hours','追投时长','小时','0.5–24',0.5,24,0.5)
    ]),hint('按综合成本降序扫描，遇到不超过门槛的金额即停止。ROI 留空时，所有可追投自选视频都参与分组，含暂无 ROI 的视频，仍受每计划组数上限限制。'));
  ui.cleanBox.append(el('div',{class:'grid'},[
    field('cost','调控综合成本','元','成本和 ROI 需同时达标',0,null,'any','≥'),
    field('low','任务 ROI 门槛','','调控 1 小时净成交综合营销 ROI',0,null,'any','<')
  ]),hint('仅检查综合成本 > 0 元的计划，含已暂停计划。降序列表到 0 元或末尾的横杠、空白即停止翻页。\n只删除符合条件的调控中追投任务，含手动创建的任务。保留原视频和主计划。'));
  ui.scan=button('primary','scan','只读扫描预览');
  ui.resume=el('button',{class:'primary resume',hidden:'',disabled:'',text:'继续本轮','aria-describedby':'qc-status'});
  ui.execute=el('button',{'aria-describedby':'qc-status',disabled:''});
  ui.stop=button('stop','stop','停止');
  ui.status=el('div',{class:'status',id:'qc-status',role:'status','aria-live':'polite'});
  ui.summary=el('div',{class:'summary','aria-label':'扫描预览',hidden:''});
  ui.log=el('div',{class:'log',role:'log'});
  ui.history=el('details',{class:'history',hidden:''},[el('summary',{},['运行记录',icon('down')]),ui.log]);
  ui.rules=el('span');
  ui.edit=el('button',{text:'修改参数'});
  ui.recap=el('div',{class:'recap',hidden:''},[ui.rules,ui.edit]);
  ui.edit.onclick=()=>{
    ui.recap.hidden=true; ui.createBox.hidden=false; ui.body.scrollTop=0;
    ui.inputs.threshold.focus({preventScroll:true});
  };
  ui.body=el('div',{class:'body'},[ui.recap,ui.createBox,ui.cleanBox,ui.summary,ui.history]);
  const footer=el('div',{class:'footer'},[ui.status,el('div',{class:'actions'},[ui.stop,ui.scan,ui.resume,ui.execute])]);
  ui.panel.append(head,tabs,ui.body,footer); shadow.append(ui.launch,ui.panel);
  const PREVIEW_TTL=30*60*1000;
  let expiryTimer,job='';
  function setLog(s) {
    ui.log.textContent=s; ui.history.hidden=!s;
    if(!s) ui.history.open=false;
  }
  function setStatus(s,kind='') {
    const symbol=kind==='ok'?'ok':busy&&!kind?'spin':'info';
    ui.status.replaceChildren(icon(symbol),el('span',{text:s}));
    ui.status.className='status '+kind;
    ui.status.scrollTop=0;
  }
  // 仅在当前页面记忆点击过提交的计划和素材，避免中止重扫时默认重复选中。
  const attempted=new Set();
  const attemptKey=(planId,id)=>day+'/'+planId+'/'+id;
  function selectedGroups(s) {
    return s.plans.flatMap(plan=>plan.groups.map((group,gi)=>({plan,group,gi})))
      .filter(({group})=>!s.excluded.has(group));
  }
  function workCount() {
    if(!snapshot || snapshot.paused || snapshot.mode!==currentMode) return 0;
    return currentMode==='create'?selectedGroups(snapshot).length:snapshot.tasks.length;
  }
  function validationError() {
    try { validate(config,currentMode); return ''; } catch(e) { return e.message; }
  }
  function discardPreview() {
    clearTimeout(expiryTimer);
    snapshot=null;
    ui.recap.hidden=true; ui.createBox.hidden=currentMode!=='create';
    ui.summary.replaceChildren(); ui.summary.hidden=true;
  }
  function resetPreview(message) {
    discardPreview();
    const error=validationError();
    setStatus(error||message,error?'err':'');
    refreshButtons();
  }
  function expirePreview() {
    if(!busy && snapshot && Date.now()-snapshot.createdAt>=PREVIEW_TTL) {
      resetPreview('预览已超过 30 分钟，请重新扫描。');
    }
  }
  function refreshButtons() {
    const create=currentMode==='create', n=workCount(), valid=!validationError();
    const ready=!busy && valid && n>0 && Date.now()-snapshot.createdAt<PREVIEW_TTL;
    ui.scan.disabled=busy||!valid;
    const paused=snapshot?.paused;
    ui.resume.hidden=busy || !paused;
    ui.resume.disabled=busy || !paused || !create || !valid || Date.now()-snapshot.createdAt>=PREVIEW_TTL;
    ui.scan.className=ready||paused?'':'primary';
    ui.scan.replaceChildren(icon(busy?'spin':'scan'),busy?(job==='scan'?'正在扫描':'正在执行'):(snapshot?'重新扫描':'只读扫描预览'));
    ui.execute.disabled=!ready; ui.execute.hidden=busy || !!paused;
    ui.execute.className=ready?(create?'primary':'danger'):'';
    ui.execute.replaceChildren(icon(ready?(create?'ok':'trash'):'lock'),
      create?'确认创建'+(ready?' '+n+' 组':''):'确认删除'+(ready?' '+n+' 条':''));
    ui.execute.title=ready?(create?'将提交追投，涉及真实预算':'将删除预览中的追投任务，无法恢复'):ui.status.textContent;
    ui.stop.hidden=!busy; ui.stop.disabled=!busy||stopped; ui.locate.disabled=busy; ui.edit.disabled=busy;
    for(const input of Object.values(ui.inputs)) input.disabled=busy;
    for(const input of ui.summary.querySelectorAll('.choose input')) input.disabled=busy;
    ui.createTab.disabled=busy; ui.cleanTab.disabled=busy;
  }
  function selectMode(mode) {
    if(busy) return;
    currentMode=mode;
    for(const [name,tab,box] of [['create',ui.createTab,ui.createBox],['clean',ui.cleanTab,ui.cleanBox]]) {
      const selected=name===mode;
      tab.classList.toggle('on',selected); tab.setAttribute('aria-pressed',String(selected)); box.hidden=!selected;
    }
    ui.body.scrollTop=0;
    resetPreview(mode==='create'?'先扫描预览。找到符合条件的视频组后即可确认创建。':'先扫描预览。找到符合条件的任务后即可确认删除。');
  }
  ui.launch.onclick=()=>{ expirePreview(); ui.launch.hidden=true; ui.panel.hidden=false; };
  ui.collapse.onclick=()=>{ ui.panel.hidden=true; ui.launch.hidden=false; };
  ui.createTab.onclick=()=>{if(currentMode!=='create') selectMode('create');};
  ui.cleanTab.onclick=()=>{if(currentMode!=='clean') selectMode('clean');};
  ui.stop.onclick=()=>{
    stopped=true; ui.stop.disabled=true;
    setStatus(job==='scan'?'正在停止扫描…':'正在停止…已提交的操作无法撤销。','warn');
  };
  ui.locate.onclick=()=>{
    if(busy) return;
    if(!matchesTargetUrl(new URL(location.href)) || !matchesTargetPage()) {
      resetPreview('无法确认当前账户是目标账户，已取消定位。');
      return;
    }
    location.replace(ENTRY);
  };
  document.addEventListener('visibilitychange',expirePreview);
  selectMode('create');


  class PageTimeout extends Error {}
  const PAGE_WAIT=20000, PAGE_RETRY=8000;
  function pageNumberButton(b,target) {
    const links=all('.aurora-qc-pagination-item-'+target,b.pager).filter(e=>txt(e)===String(target) && !off(e));
    return links.length===1?links[0]:null;
  }
  async function turnPlanPage(b,target) {
    const direct=pageNumberButton(b,target);
    const step=Math.sign(target-b.page), expected=direct?target:b.page+step;
    const label='计划列表第 '+b.page+' → '+expected+' 页';
    const before=new Set(b.rows.map(r=>r.id));
    const button=direct || (step>0?b.next:b.prev);
    requireOk(button,label+'无法翻页');
    const start=Date.now();
    let moved=false, retried=false, observed=b.page;
    click(button);
    try {
      return await wait(()=>{
        const n=plans();
        observed=n.page;
        const changed=n.rows.some(r=>!before.has(r.id));
        if(n.page!==b.page || changed) moved=true;
        // 只在页码和整页 ID 都没变时补一次导航。已切页时绝不再点下一页。
        if(!moved && !retried && Date.now()-start>=PAGE_RETRY) {
          const retry=pageNumberButton(n,expected) || (expected===b.page+step && (step>0?n.next:n.prev));
          if(retry && visible(retry) && !off(retry)) {
            retried=true;
            setLog(ui.log.textContent+label+' 未响应，重新请求翻页一次。\n');
            click(retry);
          }
        }
        if(n.page!==expected || !changed) return false;
        // 成本实时变化、相邻页有少量重复 ID 时仍能定位。扫描另行检查跨页重复。
        return {...n,signature:[n.page,n.sort,n.total,n.size,...n.rows.map(r=>r.id)].join('|')};
      },label,PAGE_WAIT,360);
    } catch(e) {
      listGuard();
      throw new PageTimeout(e.message+'（最近读到第 '+observed+' 页）');
    }
  }
  async function setPlanPage(target,planId='') {
    let b;
    try { b=await wait(plans,'等待计划列表',12000); }
    catch(e) { listGuard(); throw new PageTimeout(e.message); }
    let steps=0;
    while (b.page!==target) {
      if(planId && b.rows.some(r=>r.id===planId)) return b;
      requireOk(target>=1 && target<=Math.ceil(b.total/b.size),'计划页码已变化，请重新扫描');
      requireOk(++steps<=500,'计划翻页次数异常');
      b=await turnPlanPage(b,target);
    }
    return b;
  }
  async function openPlan(plan,mode='create',c=config) {
    const locating=mode==='create' && (job==='execute' || job==='resume');
    let b=await setPlanPage(plan.listPage,locating?plan.id:'');
    if(locating && !b.rows.some(r=>r.id===plan.id)) {
      // 实时成本可能使目标计划移至相邻页。只按原计划 ID 定位，绝不按行号替换。
      const pages=Math.ceil(b.total/b.size);
      for(const page of [plan.listPage-1,plan.listPage+1]) {
        if(page<1 || page>pages) continue;
        b=await setPlanPage(page,plan.id);
        if(b.rows.some(r=>r.id===plan.id)) break;
      }
    }
    const row=unique(b.rows.filter(r=>r.id===plan.id),'目标计划 '+plan.id);
    if(mode==='create') {
      checkDescending(b);
      requireOk(row.running && Number.isFinite(row.cost) && row.cost>c.planCost,'计划投放状态或综合成本已变化，请重新扫描');
    } else if(!Number.isFinite(row.cost) || row.cost<=0) {
      // 每次打开清理详情前重新读取主计划成本，包括确认删除后定位任务时。
      if(job==='execute') return null;
      throw new Error('计划 '+row.id+' 综合成本已变化或无法读取，请重新扫描');
    }
    click(row.link);
    return await wait(()=>detail(plan.id,mode,false), '打开计划 '+plan.id, 15000);
  }
  async function closePlan() {
    if (!all('.ad-detail-wrapper').length) return;
    listGuard();
    const d=one('.ad-detail-wrapper',document,'计划详情');
    const drawerBody=d.closest('.aurora-qc-drawer-body');
    requireOk(!!drawerBody,'找不到计划详情容器');
    const close=unique([...drawerBody.children].filter(e=>e.getAttribute('role')==='button'&&visible(e)),'关闭计划按钮');
    click(close);
    await wait(()=>!all('.ad-detail-wrapper').length,'关闭计划详情',10000);
  }
  async function prepareList(id,mode) {
    const d=detail(id,mode,false);
    const t=tab(d,mode);
    if (!active(t)) {
      click(t);
      await wait(()=>active(tab(detail(id,mode,false),mode)),mode==='create'?'打开素材页':'打开调控页',10000);
    }
    const wanted=mode==='clean'?['素材追投']:labels(mode);
    for (const name of wanted) {
      const r=await wait(()=>{
        const drawer=detail(id,mode);
        if(mode==='create' && selectedCount(drawer)>0) return {hasSelection:true};
        return radio(drawer,name);
      },'等待“'+name+'”选项',12000);
      requireOk(!r.hasSelection,'素材页已有勾选，请先取消勾选再重新扫描');
      if (!checked(r)) {
        click(r);
        await wait(()=>checked(radio(detail(id,mode),name)),'选择'+name,10000);
      }
    }
    return await wait(()=>{
      try { const b=table(id,mode); b.signature=b.signature+'|'+id+'|'+mode; return b; } catch(e) { return false; }
    },mode==='create'?'视频列表加载':'追投任务加载',15000);
  }
  async function walkDetail(id,mode,visit) {
    let b=table(id,mode), seen=new Set();
    while (b) {
      requireOk(seen.size<500,'详情页数异常');
      requireOk(!seen.has(b.page),'详情分页发生循环');
      seen.add(b.page);
      visit(b);
      if (!b.next) break;
      const before=b.signature, page=b.page;
      click(b.next);
      b=await wait(()=>{const n=table(id,mode);return n.page===page+1 && n.signature!==before?n:false;},'详情列表翻页',12000);
    }
  }
  async function seekDetail(read,target) {
    let seen=new Set();
    while (true) {
      const b=read();
      if (b.page===target) return b;
      requireOk(seen.size<500,'无法定位详情页 '+target);
      requireOk(!seen.has(b.page),'定位详情页时发生分页循环');
      seen.add(b.page);
      const button=b.page<target?b.next:b.prev;
      requireOk(button,'目标详情页 '+target+' 不可达');
      const old=b.page, sig=b.signature;
      click(button);
      await wait(()=>{const n=read();return n.page===old+(target>old?1:-1) && n.signature!==sig;},'定位详情页',12000);
    }
  }
  function updateSelection(s) {
    const selected=selectedGroups(s), n=selected.length;
    const stats=ui.summary.querySelectorAll('.stats b');
    stats[1].textContent=s.planCount;
    stats[2].textContent=n;
    const summary='已检查 '+s.checkedCount+'/'+s.total+' 条，在投计划 '+s.runningPlanCount+' 条，成本达标 '+s.planCount+' 条'+
      (s.costSkipped?'，成本未超门槛 '+s.costSkipped+' 条':'')+
      (s.missingCost?'，成本缺失 '+s.missingCost+' 条':'')+'。'+
      (s.checkedCount<s.total?'已按降序提前停止。':'')+
      (s.capped?'组数上限外 '+s.capped+' 条视频未入选。':'');
    const excluded=s.excluded.size?'，已排除 '+s.excluded.size+' 组':'';
    if(n) setStatus(summary+'已选 '+n+' 组'+excluded+'，预算合计 ¥'+(n*s.config.budget).toLocaleString('zh-CN')+'。','ok');
    else {
      let reason;
      if(!s.runningPlanCount) reason=s.checkedCount<s.total?'没有成本达标的投放中计划。':'没有投放中的计划。';
      else if(s.missingCost===s.runningPlanCount) reason='未读到综合成本，请检查「综合成本(元)」列及主金额。尚未扫描视频。';
      else if(!s.planCount) reason='已读取的综合成本均未超过 '+s.config.planCost+' 元，尚未扫描视频。';
      else if(!s.plans.length) reason=s.config.threshold===null?'没有可追投的自选视频。':'没有生成视频组，请检查视频追投资格和 24 小时 ROI 门槛。';
      else reason='未选中任何组。请先核对已提交记录，再勾选。';
      setStatus(summary+reason,'warn');
    }
    refreshButtons();
  }
  function renderPreview() {
    const s=snapshot, create=s.mode==='create', n=workCount();
    if(create && n) {
      const c=s.config;
      const roiRule=c.threshold===null?'不限 ROI（含暂无数据）':'视频 ROI ≥ '+c.threshold;
      ui.rules.textContent='计划综合成本 > '+c.planCost+' 元 · '+roiRule+'\n每组 '+c.size+' 条 · 每计划最多 '+c.limit+' 组\n每组预算 ¥'+c.budget+' · 追投 '+c.hours+' 小时';
      ui.createBox.hidden=true; ui.recap.hidden=false;
    }
    const stats=create?[['已检查计划',s.checkedCount+'/'+s.total],['在投且达标',s.planCount],['待创建组数',n]]:
      [['已查详情',s.planCount],['调控中任务',s.activeCount],['待删除任务',n]];
    ui.summary.hidden=false;
    ui.summary.replaceChildren(el('div',{class:'stats'+(create?'':' cleanStats')},
      stats.map(([label,value])=>el('div',{},[el('b',{text:value}),label]))));
    if(!create) {
      const stop=s.emptyTail?' · 已到无金额区，停止翻页':s.cutoff===null?'':' · 降至 ¥'+s.cutoff+' 停止';
      const missing=s.missingCost?' · 成本缺失跳过 '+s.missingCost+' 条':'';
      ui.summary.append(el('div',{class:'sub',text:'列表已检查 '+s.checkedCount+'/'+s.total+' 条'+stop+missing}));
    }
    const until=new Date(s.createdAt+PREVIEW_TTL).toLocaleTimeString('zh-CN',{hour12:false});
    ui.summary.append(el('div',{class:'row previewTitle'},[
      el('b',{text:create?'分组明细':'待删除追投任务'}),el('span',{class:'sub',text:'预览有效至 '+until})
    ]));
    if(create) {
      if(s.costAudit.length) {
        const audit=el('details',{class:'item'});
        audit.append(el('summary',{},[
          el('b',{text:'计划成本筛选'}),
          el('span',{text:'已查在投 '+s.runningPlanCount+' 条'}),
          icon('down')
        ]));
        audit.append(el('small',{text:'仅扫描综合成本 > '+s.config.planCost+' 元的在投计划'}));
        if(s.checkedCount<s.total) audit.append(el('small',{text:'已降至 ¥'+s.cutoff+'，剩余 '+(s.total-s.checkedCount)+' 条无需检查。'}));
        for(const p of s.costAudit) {
          const cost=Number.isFinite(p.cost)?'¥'+p.cost:
            (p.costRaw?'无法读取（'+p.costRaw.replace(/\s+/g,' ').slice(0,40)+'）':'无法读取');
          audit.append(el('small',{text:p.name+'（'+p.id+'） · '+cost+' · '+(p.passes?'已扫描视频':'跳过视频扫描')}));
        }
        ui.summary.append(audit);
      }
      if(!n) return;
      ui.summary.append(el('div',{class:'sub',text:'只创建勾选的组。旧版或刷新前已提交的组请手动取消勾选。'}));
      for(const p of s.plans) {
        const block=el('details',{class:'item'},[
          el('summary',{},[el('b',{text:p.name}),el('span',{text:p.groups.length+' 组'}),icon('down')]),
          el('small',{text:'计划 ID '+p.id+(p.capped?' · 已达组数上限，另有 '+p.capped+' 条未入选':'')})
        ]);
        block.open=p===s.plans[0] || p.groups.some(g=>g.some(v=>attempted.has(attemptKey(p.id,v.id))));
        p.groups.forEach((group,i)=>{
          const prior=group.some(v=>attempted.has(attemptKey(p.id,v.id)));
          const toggle=el('input',{type:'checkbox','aria-label':p.name+' 第 '+(i+1)+' 组'});
          toggle.checked=!prior;
          if(prior) s.excluded.add(group);
          toggle.onchange=()=>{
            if(busy || s!==snapshot) return;
            if(toggle.checked) s.excluded.delete(group); else s.excluded.add(group);
            updateSelection(s);
          };
          const label=el('label',{class:'choose'},[toggle,el('b',{text:'第 '+(i+1)+' 组 · '+group.length+' 条视频'})]);
          if(prior) label.append(el('small',{text:'含本页已点提交的素材'}));
          const rows=group.map(v=>el('div',{class:'row'},[v.id,el('b',{text:'ROI '+(v.roi??'—')})]));
          block.append(el('div',{class:'group'},[label,...rows]));
        });
        ui.summary.append(block);
      }
    } else if(!n) return;
    else for(const t of s.tasks) {
      ui.summary.append(el('div',{class:'item'},[
        el('b',{text:t.name||'追投任务'}),el('small',{text:'任务 ID '+t.id+' · '+t.status}),
        el('small',{text:'所属计划 '+t.planName+'（'+t.planId+'） · 计划综合成本 ¥'+t.planCost}),
        el('div',{class:'group row'},[el('span',{text:'调控综合成本 ¥'+t.cost}),el('span',{text:'1 小时 ROI '+t.roi})])
      ]));
    }
  }
  // 千川可能以「-\n基础 -」代替 0。只在已确认降序、且本页后面没有正成本时停止清理。
  function cleanTailIndex(b) {
    if(!b.costHeader) return -1;
    let lastPositive=-1;
    for(let i=0;i<b.rows.length;i++) if(b.rows[i].cost>0) lastPositive=i;
    return b.rows.findIndex((r,i)=>i>lastPositive && r.cost===null &&
      /^(?:[-—–−]{1,2}(?:\s*基础\s*[-—–−\d,.]+)?)?$/.test(r.costRaw));
  }
  async function scanByPlanCost(mode,c,visit) {
    const create=mode==='create', threshold=create?c.planCost:0, costAudit=[];
    let planCount=0, runningPlanCount=0, skippedPlans=0, costSkipped=0, missingCost=0;
    let b=await startCostScan(), previous=Infinity, cutoff=null, emptyTail=false;
    const seen=new Set(), {total,size}=b;
    const band=r=>r.cost===null?'missing':r.cost>threshold?'above':'below';
    while (true) {
      const page=b.page;
      requireOk(b.total===total && b.size===size,'计划数量或分页大小已变化，请重新扫描');
      previous=checkDescending(b,previous);
      const tail=create?-1:cleanTailIndex(b);
      for (const [i,row] of b.rows.entries()) {
        guard();
        requireOk(!seen.has(row.id),'计划跨页重复，请重新扫描');
        seen.add(row.id);
        if(i===tail) { emptyTail=true; break; }
        if(band(row)==='below') cutoff=row.cost;
        if (create && !row.running) {
          skippedPlans++;
          if(cutoff!==null) break;
          continue;
        }
        if(row.running) runningPlanCount++;
        if(create) costAudit.push({id:row.id,name:row.name,cost:row.cost,costRaw:row.costRaw,passes:band(row)==='above',listPage:page});
        if(!Number.isFinite(row.cost)) {
          missingCost++;
          if(create) setLog(ui.log.textContent+'计划 '+row.name+'（'+row.id+'）综合成本无法读取，跳过视频扫描。\n');
          continue;
        }
        if(cutoff!==null) { costSkipped++; break; }
        planCount++;
        setStatus('只读检查第 '+planCount+' 条计划的'+(create?'视频':'追投任务')+'：'+row.name, '');
        await openPlan(row,mode,c);
        try {
          await prepareList(row.id,mode);
          await visit(row);
        } finally { await closePlan(); }
      }
      const now=await wait(()=>{const n=plans();return n.page===page?n:false;},'等待计划列表恢复',12000,emptyTail?480:0);
      checkDescending(now);
      // 投放中的金额可能增长。仅当计划身份、投放状态或成本筛选结果变化时停止。
      requireOk(now.total===total && now.size===size && now.rows.every((r,i)=>r.id===b.rows[i].id &&
        (!create || r.running===b.rows[i].running) && band(r)===band(b.rows[i])),'计划列表已变化，请重新扫描');
      if(emptyTail) requireOk(cleanTailIndex(now)===tail,'综合成本仍在更新，请重新扫描');
      if(emptyTail || cutoff!==null || seen.size===total) break;
      b=await turnPlanPage(now,page+1);
      requireOk(b.rows.every(r=>!seen.has(r.id)),'计划跨页重复，请重新扫描');
    }
    return {planCount,runningPlanCount,skippedPlans,costAudit,costSkipped,missingCost,checkedCount:seen.size,total,cutoff,emptyTail};
  }
  async function scanCreate(c) {
    const out=[];
    let videoCount=0, skippedVideos=0, capped=0;
    const counts=await scanByPlanCost('create',c,async row=>{
      const rows=[];
      await walkDetail(row.id,'create',part=>{
        for (const v of part.rows) rows.push({...v,planId:row.id,planName:row.name});
      });
      requireOk(new Set(rows.map(v=>v.id)).size===rows.length,'计划内素材 ID 重复');
      const ineligible=rows.filter(v=>!eligible(v,c)).length;
      skippedVideos+=ineligible;
      const groups=groupVideos(rows,c);
      const count=groups.reduce((n,g)=>n+g.length,0), excess=rows.length-ineligible-count;
      videoCount+=count;
      capped+=excess;
      if (groups.length) out.push({id:row.id,name:row.name,listPage:row.listPage,groups,capped:excess});
    });
    return {...counts,out,videoCount,skippedVideos,capped};
  }
  async function scanClean(c) {
    const out=[]; let taskCount=0, activeCount=0;
    const counts=await scanByPlanCost('clean',c,async row=>{
      await walkDetail(row.id,'clean',part=>{
        for (const t of part.rows) {
          taskCount++;
          if (t.status==='调控中') activeCount++;
          if (removable(t,c)) out.push({...t,planId:row.id,planName:row.name,planCost:row.cost,listPage:row.listPage});
        }
      });
    });
    return {...counts,out,taskCount,activeCount};
  }


  function selectedCount(drawer) {
    const match=txt(drawer).match(/已选\s*(\d+)\s*个/);
    return match ? Number(match[1]) : 0;
  }
  function setInput(input,value) {
    const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;
    setter.call(input,String(value));
    input.dispatchEvent(new Event('input',{bubbles:true}));
    input.dispatchEvent(new Event('change',{bubbles:true}));
    input.blur();
  }
  // 只复核预览中已确认的 ID，按原组保留达标视频，绝不临时补入其他素材。
  async function recheckGroup(planId,group,c) {
    const read=()=>table(planId,'create');
    const keep=new Set();
    for(const page of new Set(group.map(v=>v.page))) {
      const b=await seekDetail(read,page);
      requireOk(selectedCount(detail(planId,'create'))===0 && b.rows.every(r=>!r.check?.checked),'素材页已有勾选，请先清空');
      for(const v of group.filter(x=>x.page===page)) {
        const row=unique(b.rows.filter(r=>r.id===v.id),'复核预览视频 '+v.id);
        const issue=eligibilityIssue(v,row,c);
        if(issue) {
          setLog(ui.log.textContent+'计划 '+planId+' 跳过'+issue+'。\n');
          continue;
        }
        if(c.threshold!==null && row.roi!==v.roi) setLog(ui.log.textContent+'视频 '+v.id+' 的 ROI 从 '+v.roi+' 变为 '+row.roi+'，仍达标。\n');
        keep.add(v.id);
      }
    }
    return group.filter(v=>keep.has(v.id));
  }
  function videoBatch(planId,group,first) {
    const singlePage=first.page===1 && first.rows.length===first.total && !first.next
      ?first.rows.map(r=>r.id):null;
    const read=()=>table(planId,'create',{planId,singlePage});
    const count=()=>selectedCount(detail(planId,'create'));
    function checkPage(b,expected) {
      const picked=b.rows.filter(r=>r.check?.checked);
      requireOk(picked.every(r=>group.some(v=>v.id===r.id)),'发现本组之外的勾选，请取消勾选并重新扫描');
      if(expected) {
        const wanted=expected.filter(v=>v.page===b.page);
        requireOk(same(picked.map(r=>r.id),wanted.map(v=>v.id)),'当前页勾选的视频 ID 与预览不一致');
        for(const row of picked) {
          const v=wanted.find(v=>v.id===row.id);
          const issue=eligibilityIssue(v,row,runConfig);
          requireOk(!issue,issue);
        }
      }
    }
    return {planId,group,read,count,checkPage};
  }
  async function setVideoChecked(batch,v,shouldCheck,before) {
    const {read,count,checkPage,group}=batch;
    const b=await seekDetail(read,v.page);
    const row=unique(b.rows.filter(x=>x.id===v.id),'视频 '+v.id);
    checkPage(b,shouldCheck?group.slice(0,before):null);
    requireOk(count()===before,'已选视频数与预期不一致，停止操作');
    if (shouldCheck) {
      const issue=eligibilityIssue(v,row,runConfig);
      requireOk(!issue,issue);
    }
    requireOk(row.check && row.check.checked!==shouldCheck,'视频 '+v.id+' 勾选状态与预期不一致');
    click(row.check);
    const after=before+(shouldCheck?1:-1);
    await wait(()=>{
      const current=read();
      requireOk(current.page===v.page,'视频页码变化');
      const fresh=unique(current.rows.filter(x=>x.id===v.id),'视频 '+v.id);
      requireOk(count()===after && fresh.check?.checked===shouldCheck,'工具栏数量或视频勾选状态与预期不符');
      checkPage(current,shouldCheck?group.slice(0,after):null);
      return true;
    },'核对视频勾选状态',8000,120);
  }
  let runConfig=null, runStamp='';
  async function clearAfterSuccess(batch) {
    if (!all('.ad-detail-wrapper').length) return;
    const {read,count,checkPage}=batch;
    let b=await wait(read,'等待追投后的素材列表',15000), steps=0;
    while (b.prev) {
      requireOk(++steps<500,'无法返回素材第一页');
      const page=b.page,sig=b.signature; click(b.prev);
      b=await wait(()=>{const n=read();return n.page===page-1&&n.signature!==sig?n:false;},'返回素材第一页',10000);
    }
    let pages=0;
    while (true) {
      requireOk(++pages<500,'清理勾选时页数异常');
      const current=read();
      checkPage(current);
      for (const row of current.rows.filter(r=>r.check?.checked)) {
        await setVideoChecked(batch,row,false,count());
      }
      const now=read();
      if (!now.next) break;
      const page=now.page,sig=now.signature; click(now.next);
      await wait(()=>{const n=read();return n.page===page+1&&n.signature!==sig;},'核对后翻页',10000);
    }
    const last=read();
    requireOk(last.rows.every(r=>!r.check?.checked) && count()===0,'提交成功但仍有选中素材，请人工取消勾选');
  }
  async function openChaseModal(batch) {
    const {planId,group,read,count,checkPage}=batch;
    for(const page of new Set(group.map(v=>v.page))) {
      const b=await seekDetail(read,page);
      checkPage(b,group);
      requireOk(count()===group.length,'跨页勾选数量变化');
    }
    const button=await wait(()=>{
      const d=detail(planId,'create');
      requireOk(count()===group.length,'打开追投前已选数量变化');
      checkPage(read(),group);
      const buttons=all('button,[role="button"]',d).filter(b=>!b.closest('table') && txt(b)==='追投' && !off(b));
      return unique(buttons,'已选视频工具栏追投按钮');
    },'核对批量追投工具栏',8000);
    click(button);
    return await wait(()=>{
      const modals=all('.assist-task-modal');
      if (modals.length>1) throw new Error('出现多个追投弹窗');
      if (!modals.length || !txt(modals[0]).includes('追投素材')) return false;
      return modals[0];
    },'打开追投弹窗',8000);
  }
  async function auditModal(modal,ids) {
    return await wait(()=>{
      requireOk(visible(modal) && txt(modal).includes('追投素材'),'追投弹窗已关闭');
      const content=txt(modal);
      const count=content.match(/已添加[：:]\s*(\d+)\s*\/\s*20/);
      const modalIds=[...content.matchAll(/素材ID[：:]\s*(\d+)/g)].map(m=>m[1]);
      const filtered=content.match(/已为您过滤\s*(\d+)\s*个\s*不符合条件的视频/);
      const accepted=count?Number(count[1]):-1;
      const skippedIds=ids.filter(x=>!modalIds.includes(x));
      requireOk(accepted>0 && accepted===modalIds.length && new Set(modalIds).size===modalIds.length,'弹窗素材数量待核对');
      requireOk(modalIds.every(x=>ids.includes(x)),'弹窗出现非本组素材');
      requireOk(accepted===ids.length?(!filtered && same(modalIds,ids)):(!!filtered&&Number(filtered[1])===skippedIds.length),'平台过滤数量与素材 ID 不一致');
      return {acceptedIds:modalIds,skippedIds,signature:modalIds.join('|')+'/'+skippedIds.join('|')};
    },'核对追投弹窗素材',10000,700);
  }
  function fillChase(modal,c,name) {
    const budget=unique([...modal.querySelectorAll('input[placeholder="请输入"]')].filter(e=>visible(e)&&!e.hasAttribute('min')),'追投预算输入框');
    const hours=one('input[min="0.5"][max="24"]',modal,'追投时长输入框');
    const task=one('input[placeholder="请输入任务名称，1-50个字符"]',modal,'任务名称输入框');
    setInput(budget,c.budget); setInput(hours,c.hours); setInput(task,name);
    return {budget,hours,task};
  }
  async function submitOnce(modal,c,name,audit,batch) {
    requireOk(visible(modal),'追投弹窗已关闭，未提交');
    const fields=fillChase(modal,c,name);
    const formOk=()=>{
      let ids=[...txt(modal).matchAll(/素材ID[：:]\s*(\d+)/g)].map(m=>m[1]);
      const buttons=all('button',modal).filter(b=>txt(b)==='提交');
      const submit=buttons.length===1?buttons[0]:null;
      return visible(submit) && !off(submit) &&
        Number(fields.budget.value)===c.budget && Number(fields.hours.value)===c.hours && fields.task.value===name &&
        same(ids,audit.acceptedIds);
    };
    await wait(()=>formOk(),'追投参数生效',6000,600);
    const submit=unique(all('button',modal).filter(b=>txt(b)==='提交'),'提交按钮');
    requireOk(formOk() && visible(submit) && !off(submit),'提交前参数或素材发生变化');
    const messages=[];
    const observer=new MutationObserver(changes=>{
      for (const change of changes) {
        if (change.type==='characterData') messages.push((change.target.textContent||'').slice(0,400));
        for (const n of change.addedNodes||[]) messages.push((n.innerText||n.textContent||'').slice(0,500));
      }
    });
    observer.observe(document.body,{childList:true,subtree:true,characterData:true});
    let clicked=false;
    try {
      // 只点击一次。失败、超时或被停止都不自动重试，避免重复创建追投。
      const selected=batch.count();
      const expected=selected===batch.group.length?batch.group:batch.group.filter(v=>audit.acceptedIds.includes(v.id));
      requireOk(selected===expected.length,'提交前已选数量与弹窗不一致');
      batch.checkPage(batch.read(),expected);
      requireOk(formOk(),'点击前参数或素材发生变化');
      click(submit);
      clicked=true;
      for(const id of audit.acceptedIds) attempted.add(attemptKey(batch.planId,id));
      const end=Date.now()+30000;
      while (Date.now()<end) {
        const output=messages.join(' ');
        const ok=/操作成功|创建成功|提交成功/.test(output);
        const fail=/操作失败|创建失败|提交失败|请求失败|系统繁忙|稍后重试/.test(output);
        requireOk(!(ok&&fail),'页面同时出现成功和失败提示，请人工核对是否已创建，禁止重试');
        if (fail) throw new Error('平台提示提交失败：'+output.slice(-180)+'；未自动重试');
        if (ok && !visible(modal)) return {clicked:true};
        if (stopped) throw new Error('已点击提交，随后被手动停止；结果未确认，请人工核对，禁止重试');
        await pause(150);
      }
      throw new Error('点击提交后 30 秒内未确认成功；结果不明确，请人工核对，禁止重试');
    } catch(e) { if(clicked) e.maybeSubmitted=true; throw e; }
    finally { observer.disconnect(); }
  }


  function showPaused(snap,run,reason) {
    const pending=run.queue.slice(run.index);
    const {plan,gi}=pending[0];
    const budget=(pending.length*snap.config.budget).toLocaleString('zh-CN');
    snap.paused=run;
    ui.createBox.hidden=true;
    ui.recap.hidden=false;
    ui.summary.hidden=false;
    const list=el('details',{class:'item'},[
      el('summary',{},[el('b',{text:'剩余 '+pending.length+' 组'}),el('span',{text:'预算合计 ¥'+budget}),icon('down')])
    ]);
    for(const item of pending) {
      list.append(el('small',{text:'计划 '+item.plan.id+' · 第 '+(item.gi+1)+' 组 · 素材 '+item.group.map(v=>v.id).join('、')}));
    }
    const until=new Date(snap.createdAt+PREVIEW_TTL).toLocaleTimeString('zh-CN',{hour12:false});
    ui.summary.replaceChildren(list,el('div',{class:'hint',text:'可继续至 '+until+'。重新扫描、改参数、切换模式或刷新会清除进度。'}));
    ui.body.scrollTop=0;
    const message='翻页暂停，已成功 '+run.done+' 组，剩余 '+pending.length+' 组。计划 '+plan.id+' 第 '+(gi+1)+' 组未提交。';
    setLog(ui.log.textContent+message+reason+'\n');
    setStatus(message+'核对后点「继续本轮」，将实际创建追投。','warn');
  }
  async function executeCreate(snap,run) {
    runConfig={...snap.config};
    if(!run) {
      const now=new Date();
      runStamp=[now.getFullYear(),now.getMonth()+1,now.getDate(),now.getHours(),now.getMinutes(),now.getSeconds()].map(n=>String(n).padStart(2,'0')).join('');
      run={queue:selectedGroups(snap),index:0,done:0,skippedVideos:0};
      setLog('开始创建。勾选前跳过不再达标的视频，每组仅提交一次。\n');
    } else {
      setLog(ui.log.textContent+'继续本轮，从第 '+(run.index+1)+' 组开始复核。\n');
    }
    for (;run.index<run.queue.length;run.index++) {
      const {plan,group:preview,gi}=run.queue[run.index], total=run.index+1;
      const title='计划 '+plan.name+'（'+plan.id+'）第 '+(gi+1)+' 组';
      let confirmed=false, submitted=false;
      try {
        guard();
        setStatus('创建 '+total+'/'+run.queue.length+'：'+title+'，复核 '+preview.length+' 条视频','');
        // 只有打开计划前的列表定位超时可续跑。提交及其后的任何异常都不会走到此分支。
        try {
          await openPlan(plan,'create',runConfig);
        } catch(e) {
          if(!(e instanceof PageTimeout) || stopped || snapshot!==snap ||
             Date.now()-snap.createdAt>=PREVIEW_TTL || all('.ad-detail-wrapper,.assist-task-modal,.main-vmok-plugin-modal').length) throw e;
          listGuard();
          showPaused(snap,run,e.message);
          return null;
        }
        const first=await prepareList(plan.id,'create');
        const group=await recheckGroup(plan.id,preview,runConfig);
        run.skippedVideos+=preview.length-group.length;
        if(!group.length) {
          setLog(ui.log.textContent+title+' 无达标视频，整组跳过，未提交。\n');
          await closePlan();
          continue;
        }
        const batch=videoBatch(plan.id,group,first);
        for (let i=0;i<group.length;i++) await setVideoChecked(batch,group[i],true,i);
        guard();
        const ids=group.map(v=>v.id);
        const modal=await openChaseModal(batch);
        const audit=await auditModal(modal,ids);
        requireOk(audit.acceptedIds.length>0,'平台未接受本组视频，未提交');
        const name=('达人追投_'+runStamp+'_'+plan.id+'_'+(gi+1)).slice(0,50);
        await submitOnce(modal,runConfig,name,audit,batch);
        confirmed=true; run.done++;
        const skipped=audit.skippedIds.length?'；平台过滤 '+audit.skippedIds.join('、')+'，未补位':'';
        setLog(ui.log.textContent+title+' 已确认提交成功，素材 ID '+audit.acceptedIds.join('、')+'，'+name+skipped+'\n');
        await clearAfterSuccess(batch);
        await closePlan();
      } catch(e) {
        submitted=!!e.maybeSubmitted;
        if (submitted) setLog(ui.log.textContent+'第 '+total+' 组已点击提交，但结果未确认：'+e.message+'\n请人工核对任务，不要重复点击。\n');
        if (confirmed) throw new Error(title+'已确认提交成功，但后续清空勾选或收起详情失败：'+e.message);
        const progress=run.done?'本轮已有 '+run.done+' 组提交成功，请勿重复创建。':'';
        throw new Error(progress+title+'：'+e.message+(submitted?'（提交结果不明确，请人工核对）':'（本组未提交）'));
      }
    }
    return {done:run.done,total:run.queue.length,skippedVideos:run.skippedVideos};
  }
  async function findTask(planId,taskId) {
    let b=table(planId,'clean'), seen=new Set();
    while (true) {
      requireOk(seen.size<500,'任务分页异常'); requireOk(!seen.has(b.page),'任务分页循环'); seen.add(b.page);
      const found=b.rows.find(r=>r.id===taskId);
      if (found) return found;
      if (!b.next) return null;
      const page=b.page,sig=b.signature; click(b.next);
      b=await wait(()=>{const n=table(planId,'clean');return n.page===page+1&&n.signature!==sig?n:false;},'查找追投任务',12000);
    }
  }
  async function deleteOnce(planId,taskId) {
    const b=table(planId,'clean');
    const row=unique(b.rows.filter(r=>r.id===taskId),'待删除任务 '+taskId);
    const icon=unique([...row.node.querySelectorAll('iconpark-icon[name="oc-icon-delete"]')].filter(visible),'任务 '+taskId+' 删除按钮');
    click(icon);
    const expected='确定删除所选的任务吗？';
    const modal=await wait(()=>{
      const modals=all('.main-vmok-plugin-modal').filter(m=>txt(m).includes(expected)&&txt(m).includes('删除后不可恢复'));
      return modals.length===1?modals[0]:false;
    },'删除确认弹窗',8000);
    const yes=unique(all('button',modal).filter(b=>txt(b)==='确定'),'删除确定按钮');
    requireOk(!off(yes),'删除确定按钮不可用');
    click(yes);
    const end=Date.now()+20000;
    while(Date.now()<end) {
      try { if (!table(planId,'clean').rows.some(r=>r.id===taskId)) return; } catch(_) {}
      await pause(200);
    }
    throw new Error('已点击删除确认，但 20 秒内未确认任务从列表移除；请人工核对，禁止重试');
  }
  async function executeClean(snap) {
    let done=0,skipped=0; setLog('开始清理预览中的在投追投任务。每条仅确认一次，不自动重试。\n');
    for (let i=0;i<snap.tasks.length;i++) {
      const item=snap.tasks[i];
      try {
        guard();
        setStatus('检查并清理 '+(i+1)+'/'+snap.tasks.length+'：任务 '+item.id,'');
        const drawer=await openPlan({id:item.planId,listPage:item.listPage},'clean');
        if(!drawer) {
          skipped++;
          setLog(ui.log.textContent+'计划 '+item.planId+' 综合成本未超过 0 元或无法读取，保留任务 '+item.id+'。\n');
          continue;
        }
        await prepareList(item.planId,'clean');
        const fresh=await findTask(item.planId,item.id);
        if (!fresh) { skipped++; setLog(ui.log.textContent+'任务 '+item.id+' 已不在列表，可能已结束或已被处理，跳过。\n'); await closePlan(); continue; }
        if (!removable(fresh,runConfig)) { skipped++; setLog(ui.log.textContent+'任务 '+item.id+' 的成本、ROI 或状态已不再满足条件，保留。\n'); await closePlan(); continue; }
        await deleteOnce(item.planId,item.id);
        done++; setLog(ui.log.textContent+'已确认从任务列表移除 '+item.id+'（'+item.planName+'）\n');
        await closePlan();
      } catch(e) { throw new Error('清理任务 '+item.id+'（'+item.planName+'）失败：'+e.message); }
    }
    return {done,skipped};
  }


  async function performScan() {
    discardPreview();
    setStatus('正在核对账户、日期和页面…');
    day=dateNow(); lockDate=day+','+day;
    guard(); listGuard();
    if(all('.ad-detail-wrapper').length) await closePlan();
    requireOk(!all('.assist-task-modal').length && !all('.main-vmok-plugin-modal').length,'页面有弹窗，请先关闭再扫描');
    const c={...config}, mode=currentMode;
    validate(c,mode);
    const result=mode==='create'?await scanCreate(c):await scanClean(c);
    guard(); listGuard();
    const {out,...counts}=result;
    snapshot={mode,config:c,createdAt:Date.now(),...counts,...(mode==='create'?{plans:out,excluded:new Set()}:{tasks:out})};
    renderPreview();
    const n=workCount();
    if(mode==='create') {
      updateSelection(snapshot);
    } else if(!snapshot.planCount) {
      setStatus(snapshot.missingCost===snapshot.checkedCount?'未读到计划综合成本，请检查「综合成本(元)」列。未打开计划详情。':
        '没有读到综合成本大于 0 元的计划，未打开计划详情。','warn');
    } else if(!n) {
      setStatus('没有调控中的任务同时满足成本和 ROI 条件，无需删除。','warn');
    } else {
      setStatus('将删除 '+n+' 条追投任务，含达标的手动任务。删除不可恢复。','warn');
    }
    expiryTimer=setTimeout(expirePreview,PREVIEW_TTL+10);
    ui.body.scrollTop=0;
  }
  async function performExecute(resume=false) {
    guard(); listGuard();
    const run=resume?snapshot?.paused:null;
    if(resume) {
      requireOk(run && snapshot.mode==='create' && currentMode==='create' && run.index<run.queue.length,'本轮进度已失效，请重新扫描');
      requireOk(Object.keys(snapshot.config).every(k=>snapshot.config[k]===config[k]),'参数发生变化，请重新扫描');
      requireOk(!all('.ad-detail-wrapper,.assist-task-modal,.main-vmok-plugin-modal').length,'请核对并关闭页面中的详情或弹窗');
    } else requireOk(workCount()>0,'请先按当前设置完成只读扫描预览');
    requireOk(Date.now()-snapshot.createdAt<PREVIEW_TTL,'预览超过 30 分钟，请重新扫描');
    const snap=snapshot, mode=snap.mode;
    validate(snap.config,mode);
    runConfig={...snap.config};
    if (mode==='create') {
      const r=await executeCreate(snap,run);
      if(!r) return;
      const skipped=r.skippedVideos?'复核跳过 '+r.skippedVideos+' 条视频，详见运行记录。':'可在「调控 → 素材追投」核对任务。';
      setStatus('已确认提交 '+r.done+'/'+r.total+' 组。'+skipped,r.skippedVideos?'warn':'ok');
    } else {
      const r=await executeClean(snap);
      setStatus('已确认移除 '+r.done+' 条，保留或跳过 '+r.skipped+' 条。','ok');
    }
    discardPreview();
  }
  async function exclusive(kind) {
    if (busy) return;
    job=kind; busy=true; stopped=false; refreshButtons();
    try {
      if (kind==='scan') await performScan(); else await performExecute(kind==='resume');
    } catch(e) {
      discardPreview();
      const message=(kind==='scan'?'扫描中止：':'执行中止：')+e.message;
      setStatus(message+(kind==='scan'?'。请检查后重新扫描。':'。请核对运行记录，不会自动重试。'),'err');
      setLog(ui.log.textContent+message+'\n');
    } finally {
      busy=false; stopped=false; job=''; expirePreview(); refreshButtons();
    }
  }
  ui.scan.onclick=()=>exclusive('scan');
  ui.resume.onclick=()=>exclusive('resume');
  ui.execute.onclick=()=>exclusive('execute');

  // 保留目标账户内的首次自动定位。其他账户或未指定账户的页面不展示助手、不跳转。
  const autoKey=key+'-auto';
  let autoHandled=false;
  function alreadyAtEntry(u) {
    const h=new URLSearchParams(u.hash.slice(2));
    return u.pathname==='/overall-prom' && u.searchParams.get('campaignType')==='1' &&
      u.searchParams.get('uniTab')==='ad' && h.get('marGoal')==='1' && h.get('overallPromViewTab')==='plan';
  }
  function syncAccountScope() {
    const u=new URL(location.href);
    if(!matchesTargetUrl(u)) {
      if(host.isConnected) {
        if(busy) stopped=true;
        resetPreview('账户已切换。返回目标账户后请重新扫描。');
        host.remove();
        ui.panel.hidden=true; ui.launch.hidden=false;
      }
      return;
    }
    if(!host.isConnected) document.documentElement.append(host);
    if(autoHandled || !matchesTargetPage()) return;
    autoHandled=true;
    try {
      if (!sessionStorage.getItem(autoKey)) {
        sessionStorage.setItem(autoKey,'1');
        if (!u.searchParams.has('adId') && !alreadyAtEntry(u)) location.replace(ENTRY);
      }
    } catch (_) {}
  }
  if (location.origin===HOST) {
    syncAccountScope();
    window.addEventListener('popstate',syncAccountScope);
    window.addEventListener('hashchange',syncAccountScope);
    // 千川在同一标签页用 History API 切户时可能没有导航事件。
    setInterval(syncAccountScope,400);
  }
})();
