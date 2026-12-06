/* ============================================================
   界面渲染：机队 / 购机 / 航线 / 服务 / 机场 / 财务 / 总部
   ============================================================ */
(function(){
  var UI={};

  function G(){return State.G;}
  /* 取机型数据的兜底：老存档里可能留着已经不在库中的机型 id。
     直接 AC_BY_ID[x] 会抛异常，整页渲染中断 —— 机队卡片全没了、
     一键检修按钮点不到，玩家以为「某些飞机修不了」。 */
  function acOf(t){
    return AC_BY_ID[t]||{id:t,short:String(t||'未知机型'),mfr:'—',seats:0,range:0,price:0,
      lease:0,upkeep:0,cat:'narrow',tier:0,speed:800,fuel:3};
  }
  function lv(){return G().airline.livery;}
  function curOp(){ return window.State&&State.activeOp?State.activeOp():0; }
  function opLv(op){ return window.State&&State.liveryOf?State.liveryOf(op):lv(); }
  /* 一架飞机该用哪套涂装：所属公司的标准涂装 + 这架飞机的彩绘 */
  function acLv(a){
    var base=opLv(a&&a.op);
    return (window.Livery&&Livery.forAircraft)?Livery.forAircraft(a,base):base;
  }
  function opBadge(op){
    op=+op||0;
    if(!op) return '<span class="op-tag hq">总部</span>';
    var n=window.State?State.opName(op):'子公司';
    return '<span class="op-tag">'+U.esc(n)+'</span>';
  }

  /* ================= 通用 ================= */
  UI.toast=function(title,msg,kind,silent,dur){
    var box=document.getElementById('toasts');
    // 同时最多 3 条：手机上叠起来会盖住半个屏幕
    while(box.children.length>=3) box.removeChild(box.firstChild);
    var t=U.el('div','toast '+(kind||''),'<b>'+U.esc(title)+'</b>'+U.esc(msg||''));
    box.appendChild(t);
    if(window.Sound && !silent){
      Sound.play(kind==='bad'?'bad':kind==='gold'?'coin':kind==='good'?'ok':'notify');
    }
    var life=Math.max(1200,+dur||2600);
    setTimeout(function(){
      t.style.transition='.3s';t.style.opacity=0;t.style.transform='translateX(16px)';
      setTimeout(function(){t.remove();},320);
    },life);
  };

  UI.modal=function(opt){
    var root=document.getElementById('modal-root');
    root.classList.remove('hidden');
    document.body.classList.add('modal-on');   // 供手机端调整提示条位置，别压住弹窗底部主按钮
    root.innerHTML='<div class="modal'+(opt.wide?' wide':'')+'" id="modal-box">'+
      '<div class="modal-hd"><div><h3>'+U.esc(opt.title||'')+'</h3>'+(opt.sub?'<p>'+U.esc(opt.sub)+'</p>':'')+'</div>'+
      '<button class="modal-x" data-act="modal-close">×</button></div>'+
      '<div class="modal-bd">'+(opt.body||'')+'</div>'+
      (opt.footer?'<div class="modal-ft">'+opt.footer+'</div>':'')+
      '</div>';
    root.onclick=function(e){if(e.target===root) UI.closeModal();};
    if(window.Sound) Sound.play('pop');
    return document.getElementById('modal-box');
  };
  UI.closeModal=function(){
    var root=document.getElementById('modal-root');
    root.classList.add('hidden');root.innerHTML='';
    document.body.classList.remove('modal-on');
  };

  UI.confirm=function(title,body,okText,onOk,opt){
    opt=opt||{};
    UI.modal({title:title,sub:opt.sub,body:body,
      footer:'<button class="btn btn-ghost" '+(opt.onCancel?'id="confirm-cancel"':'data-act="modal-close"')+'>'+
        (opt.cancelText||'取消')+'</button>'+
        '<button class="btn '+(opt.danger?'btn-danger':'btn-primary')+'" id="confirm-ok">'+(okText||'确认')+'</button>'});
    var cc=document.getElementById('confirm-cancel');
    if(cc&&opt.onCancel) cc.onclick=function(){ UI.closeModal(); opt.onCancel(); };
    document.getElementById('confirm-ok').onclick=function(){
      UI.closeModal();
      if(onOk) onOk();
    };
  };

  /* ================= 机队 ================= */
  /* 机队提示：写成页面里的一行状态，而不是弹 toast —— 检修时屏幕不会跳 */
  UI.fleetNote=function(text,kind){
    var el=document.getElementById('fleet-note');
    if(!el) return;
    el.className='fleet-note'+(kind?' '+kind:'');
    el.innerHTML=text||'';
    el.style.opacity=text?1:0;
  };

  var fleetFilter='all';
  /* v5.0.0（#12 / #11）：机队除了按公司筛，还要能按「状态 / 归属 / 机龄」快速筛；
     排序默认「未安排航线的优先」，方便大后期一眼找到闲置飞机。 */
  var fleetState='all';
  var fleetSort='idle';
  /* 机队分页：一架飞机的卡片带 17 KB 的 SVG，120 架就是 2 MB HTML，
     浏览器光解析就要 70 ms 以上 —— 切一次机队页卡一下就是这个。
     先渲染 36 张（足够铺满任何屏幕），剩下的按需追加。 */
  var FLEET_PAGE=36, fleetShown=FLEET_PAGE;
  UI.setFleetFilter=function(v){ fleetFilter=v; fleetShown=FLEET_PAGE; UI.renderFleet(); };
  UI.setFleetState=function(v){ fleetState=v||'all'; fleetShown=FLEET_PAGE; UI.renderFleet(); };
  UI.setFleetSort=function(v){ fleetSort=v||'idle'; fleetShown=FLEET_PAGE; UI.renderFleet(); };
  UI.moreFleet=function(){ fleetShown+=FLEET_PAGE; UI.renderFleet(); };
  UI.resetFleetPage=function(){ fleetShown=FLEET_PAGE; };

  function fleetStateMatch(a,k){
    k=k||fleetState;
    if(k==='all') return true;
    if(k==='idle') return a.status!=='flying'&&a.status!=='maint'&&!a.pendingMaint;
    if(k==='flying') return a.status==='flying';
    if(k==='maint') return a.status==='maint'||!!a.pendingMaint;
    if(k==='own') return a.mode==='own';
    if(k==='lease') return a.mode!=='own';
    return true;
  }
  function fleetSorted(list){
    var out=list.slice();
    if(fleetSort==='cond') out.sort(function(a,b){return (a.cond||0)-(b.cond||0);});
    else if(fleetSort==='age') out.sort(function(a,b){return (State.ageOf(b)-State.ageOf(a));});
    else if(fleetSort==='type') out.sort(function(a,b){return String(a.type).localeCompare(String(b.type));});
    else out.sort(function(a,b){
      /* default/idle：未安排航线的排前面，再按机况升序（需要修的靠前） */
      var ar=a.routeId?1:0, br=b.routeId?1:0;
      if(ar!==br) return ar-br;
      return (a.cond||0)-(b.cond||0);
    });
    return out;
  }

  var RETIRE_NOTE='满 '+State.RETIRE_AGE+' 年可退役';
  function autoMaintBadge(){
    if(!window.State||!State.autoMaintCfg) return '';
    var c=State.autoMaintCfg();
    if(!c.on) return '<i class="am-off">关</i>';
    return '<i class="am-on">'+Math.round(c.threshold)+'%</i>';
  }
  /* v5.0.0（#17）：自动检修阈值面板 —— 停场机直接进厂，在飞的落地后进厂 */
  UI.openAutoMaint=function(){
    var c=State.autoMaintCfg();
    var has=!!(window.Research&&Research.has('maint'));
    var body='<div class="am-box">'+
      '<div class="am-row"><div><b>自动检修</b><span class="small muted">当机况低于阈值时自动安排检修</span></div>'+
        '<button class="am-sw'+(c.on?' on':'')+'" id="am-toggle">'+(c.on?'已开启':'已关闭')+'</button></div>'+
      '<div class="am-th"><div class="am-th-hd"><span>触发阈值</span><b id="am-th-v">'+Math.round(c.threshold)+'%</b></div>'+
        '<input type="range" id="am-th" min="20" max="95" step="5" value="'+Math.round(c.threshold)+'">'+
        '<div class="cfg-scale"><span>20% 只救急</span><span>95% 近乎强迫症</span></div></div>'+
      '<div class="cfg-info" style="margin-top:12px">'+
        (has?'停场的飞机会当场进厂；在飞的只登记「落地后进厂」并扣费，<b>不会偷偷召回</b>、不会掉声望。现金不足时自动跳过最贵的几架，下一天再试。'
            :'<b>需要研究「预测性维修」</b>：机载传感器能提前预警，才谈得上自动安排检修。')+
      '</div>'+
      (has?'':'<div class="row" style="gap:8px;margin-top:10px"><button class="btn btn-sm" data-act="view" data-view="research">去研究</button></div>')+
      '</div>';
    UI.modal({title:'自动检修',sub:'阈值由你定 · 只在机况跌到线下时动手',body:body,
      footer:'<button class="btn btn-ghost" data-act="modal-close">关闭</button>'+
        '<button class="btn btn-primary" id="am-save">保存</button>'});
    var on=c.on, th=c.threshold;
    var sw=document.getElementById('am-toggle');
    if(sw) sw.onclick=function(){
      on=!on;
      sw.classList.toggle('on',on);
      sw.textContent=on?'已开启':'已关闭';
    };
    var rg=document.getElementById('am-th');
    if(rg) rg.oninput=function(){
      th=+this.value;
      document.getElementById('am-th-v').textContent=th+'%';
    };
    document.getElementById('am-save').onclick=function(){
      State.setAutoMaint(on,th);
      UI.closeModal();
      UI.renderFleet();
      UI.toast('自动检修已'+(on?'开启':'关闭'),on?('机况低于 '+th+'% 自动安排'):'仍可手动检修','good');
    };
  };

  UI.renderFleet=function(){
    var g=G();
    var body=document.getElementById('fleet-body');
    var byCompany=g.fleet.filter(function(a){ return fleetFilter==='all'||(+a.op||0)===+fleetFilter; });
    var list=fleetSorted(byCompany.filter(fleetStateMatch));
    /* 一键检修永远作用于全机队，所以这里也按全机队统计 ——
       否则在「只看某家子公司」时按钮会少算，玩家以为漏修了 */
    var all=g.fleet.filter(function(a){return !!a;});
    var need=all.filter(function(a){return a.cond<99.5&&a.status!=='maint'&&!a.pendingMaint;});
    var inYard=all.filter(function(a){return a.status==='maint';}).length;
    var booked=all.filter(function(a){return a.pendingMaint;}).length;
    var status='';
    if(inYard) status+='<span class="small muted">'+inYard+' 架在厂</span>';
    if(booked) status+='<span class="small muted">'+booked+' 架已预约</span>';
    if(!need.length&&!inYard&&!booked&&list.length) status+='<span class="small muted">机况良好</span>';
    document.getElementById('fleet-act').innerHTML=status+
      (need.length?'<button class="btn btn-sm" data-act="maintain-all">一键检修全队 '+need.length+' 架 · '+U.money(need.reduce(function(s,a){return s+State.maintCost(a.uid);},0))+'</button>':'')+
      '<button class="btn btn-sm" data-act="auto-maint">自动检修'+(autoMaintBadge())+'</button>'+
      '<button class="btn btn-sm btn-primary" data-act="view" data-view="market">引进新飞机</button>';

    var flying=g.fleet.filter(function(a){return a.status==='flying';}).length;
    var totalSeats=g.fleet.reduce(function(s,a){return s+(acOf(a.type).seats||0);},0);
    var avgCond=g.fleet.length?Math.round(g.fleet.reduce(function(s,a){return s+(+a.cond||0);},0)/g.fleet.length):0;
    var avgAge=g.fleet.length?g.fleet.reduce(function(s,a){return s+State.ageOf(a);},0)/g.fleet.length:0;

    var html='<div class="kpis">'+
      '<div class="kpi"><span>集团机队</span><b>'+g.fleet.length+'</b><i>'+flying+' 架在空</i></div>'+
      '<div class="kpi"><span>总座位数</span><b>'+totalSeats.toLocaleString()+'</b><i>日运力约 '+Math.round(totalSeats*3).toLocaleString()+' 座</i></div>'+
      '<div class="kpi"><span>平均机况</span><b>'+avgCond+'%</b><i>低于 40% 会停场</i></div>'+
      '<div class="kpi '+(avgAge>=18?'bad':(avgAge>=12?'':'good'))+'"><span>平均机龄</span><b>'+avgAge.toFixed(1)+' 年</b>'+
        '<i>'+RETIRE_NOTE+'</i></div>'+
      '</div>';

    /* 公司筛选：集团机队一多，必须能一眼看清哪架属于谁 */
    var chips=[{k:'all',n:'全部 '+g.fleet.length}];
    if(window.Company){
      Company.list().forEach(function(c){
        var n=Company.fleetOf(c.op).length;
        chips.push({k:String(c.op),n:(c.op?'':'总部 · ')+c.name+' '+n});
      });
    }
    html+='<div class="mk-filters">'+chips.map(function(c){
      var on=String(fleetFilter)===String(c.k);
      return '<button class="chip'+(on?' on':'')+'" data-act="fleet-filter" data-f="'+c.k+'"'+
        (on?' style="border-color:#102A45;color:#102A45;font-weight:700"':'')+'>'+U.esc(c.n)+'</button>';
    }).join('')+'</div>';

    /* 状态 / 归属 筛选 + 排序（#12 / #11） */
    var stChips=[
      {k:'all',n:'全部状态'},{k:'idle',n:'闲置'},{k:'flying',n:'在飞'},
      {k:'maint',n:'检修/预约'},{k:'own',n:'自有'},{k:'lease',n:'租赁'}
    ];
    var stN={all:byCompany.length};
    ['idle','flying','maint','own','lease'].forEach(function(k){
      stN[k]=byCompany.filter(function(a){ return fleetStateMatch(a,k); }).length;
    });
    html+='<div class="mk-filters fleet-f2">'+stChips.map(function(c){
      var on=fleetState===c.k;
      var n=stN[c.k]||0;
      return '<button class="chip'+(on?' on':'')+(n?'':' dim')+'" data-act="fleet-state" data-s="'+c.k+'">'+
        c.n+(c.k==='all'?'':' <i>'+n+'</i>')+'</button>';
    }).join('')+
      '<label class="fleet-sort"><span>排序</span><select data-act="fleet-sort" class="mini-sel">'+
        [['idle','未安排优先'],['cond','机况从差到好'],['age','机龄从老到新'],['type','按机型']].map(function(o){
          return '<option value="'+o[0]+'"'+(fleetSort===o[0]?' selected':'')+'>'+o[1]+'</option>';
        }).join('')+'</select></label>'+
      '<span class="small muted right">'+list.length+' 架在列</span></div>';

    html+='<div class="fleet-note" id="fleet-note"></div>';

    if(!g.fleet.length){
      body.innerHTML=html+'<div class="empty"><b>机库还空着</b><p>支线客机是创业航司的起点。一架 C909 或 E190，就足够开通你的第一条航线。</p>'+
        '<button class="btn btn-primary" data-act="view" data-view="market">去购机</button></div>';
      return;
    }
    if(!list.length){
      body.innerHTML=html+'<div class="empty"><b>这家公司还没有飞机</b><p>切换到「全部」，或者去购机市场给这家公司引进飞机。</p></div>';
      return;
    }

    html+='<div class="fleet-grid">'+list.slice(0,fleetShown).map(function(a){return fleetCard(a);}).join('')+'</div>';
    if(list.length>fleetShown){
      var rest=list.length-fleetShown;
      html+='<div class="more-row"><button class="btn" data-act="fleet-more">再显示 '+
        Math.min(FLEET_PAGE,rest)+' 架（还有 '+rest+' 架）</button></div>';
    }
    body.innerHTML=html;
  };

  function fleetCard(a){
    var t=acOf(a.type),r=a.routeId?State.routeById(a.routeId):null;
    var st='';
    if(a.status==='maint') st='<span class="tag warn">检修中</span>';
    else if(a.status==='flying') st='<span class="tag info">执飞中</span>'+(a.pendingMaint?'<span class="tag warn">落地后检修</span>':'');
    else if(a.pendingMaint) st='<span class="tag warn">已预约检修</span>';
    else if(r) st='<span class="tag ok">待命</span>';
    else st='<span class="tag">闲置</span>';
    var condCls=a.cond>70?'':(a.cond>40?'mid':'low');
    var pct=0,eta='';
    if(a.status==='flying'&&a.flight){
      pct=Math.round((State.G.hour-a.flight.dep)/(a.flight.arr-a.flight.dep)*100);
      eta=Math.max(0,Math.round((a.flight.arr-State.G.hour)*60))+' 分钟后落地';
    }
    var routeLine=r?('<b>'+r.from+'</b>'+(r.via?(' <span class="muted">→ '+r.via+' →</span>'):' <span class="muted">⇄</span> ')+' <b>'+r.to+'</b> <small class="muted">'+
      U.esc(U.apLabel(AIRPORT_BY_CODE[r.from]))+(r.via?(' 经停 '+r.via):'')+' - '+U.esc(U.apLabel(AIRPORT_BY_CODE[r.to]))+'</small>'):'<span class="muted">未指派航线</span>';

    var full=a.cond>=99.5;   // 与 State.maintain 的「无需检修」阈值保持一致，避免 99% 却点不动
    /* 在飞的飞机点检修 = 当场召回：按钮上直接写清楚是召回，
       不然玩家点了不知道会发生什么（以前写「落地检修」，点了其实什么都没发生） */
    var maintBtn=full?'机况良好':(a.pendingMaint?'已约检修':
      (a.status==='flying'?'召回检修 '+U.money(State.maintCost(a.uid)):'检修 '+U.money(State.maintCost(a.uid))));
    var maintOff=full||a.status==='maint'||!!a.pendingMaint;
    var maintTip=full?'机况已经在 100%，无需检修':
      (a.status==='flying'?'飞机在飞：点一下立即召回、取消本班并马上进厂':'');
    var paint=null;
    if(a.paint&&window.PAINT_BY_ID&&PAINT_BY_ID[a.paint]) paint=PAINT_BY_ID[a.paint];
    var age=State.ageOf(a);
    var ageTxt='机龄 '+(age>=10?Math.round(age):age.toFixed(1))+' 年';
    var ageCls=age>=18?' old':(age>=12?' mid':'');
    var oldTag=age>=18?'<span class="tag warn">高龄</span>':'';
    return '<div class="ac-card" data-uid="'+a.uid+'">'+
      '<div class="ac-art">'+ACRender.render(a.type,acLv(a))+
        (paint?'<span class="paint-tag" style="border-color:'+paint.tone[0]+'">彩绘 · '+U.esc(paint.name)+'</span>':'')+
        '<div class="ac-cond">'+a.uid+' · 机况 '+Math.round(a.cond)+'% <i class="ac-age'+ageCls+'">'+ageTxt+'</i></div>'+
      '</div>'+
      '<div class="ac-body">'+
        '<div class="ac-top"><div><div class="ac-name">'+U.esc(t.short)+'</div>'+
          '<div class="ac-sub">'+t.mfr+' · '+(a.mode==='lease'?'租赁':'自有')+' · 已飞 '+Math.round(a.hours)+' h</div></div>'+
          '<div class="ac-tags">'+opBadge(a.op)+oldTag+st+'</div></div>'+
        '<div class="ac-spec">'+
          '<div>座位<b>'+(t.seats||(t.payload+'t'))+'</b></div>'+
          '<div>航程<b>'+t.range.toLocaleString()+'</b></div>'+
          '<div>日频次<b>'+(r?State.flightsPerDay(a.type,r.dist):'—')+'</b></div>'+
        '</div>'+
        '<div class="cond-bar '+condCls+'"><i style="width:'+a.cond+'%"></i></div>'+
        '<div class="ac-route">'+routeLine+'</div>'+
        (a.status==='flying'?('<div class="small muted">'+eta+' · 载客 '+a.flight.pax+' 人 · 本段收入 '+U.money(a.flight.rev)+'</div>'+
          '<div class="cond-bar"><i style="width:'+pct+'%;background:#1D3E60"></i></div>'):'')+
        (a.status==='maint'?('<div class="small muted">预计 '+Math.max(0,Math.ceil(a.maintEnd-State.G.hour))+' 小时后出厂 · 结算后机况回到 100%</div>'):'')+
        (a.pendingMaint?('<div class="small muted">已预约检修 · '+(a.status==='flying'?'落地后进厂':'进厂')+
          '，约 '+a.pendingMaint.hours+' 小时出厂（'+U.money(a.pendingMaint.cost)+' 已扣）</div>'):'')+
        '<div class="ac-acts">'+
          (r?'<button class="btn btn-sm" data-act="unassign" data-uid="'+a.uid+'">调离航线</button>':
             '<button class="btn btn-sm btn-primary" data-act="assign-open" data-uid="'+a.uid+'">指派航线</button>')+
          '<button class="btn btn-sm" data-act="maintain" data-uid="'+a.uid+'" '+(maintOff?'disabled':'')+
            ' title="'+(maintTip||'')+'">'+maintBtn+'</button>'+
          '<button class="btn btn-sm" data-act="paint" data-uid="'+a.uid+'">'+(paint?'换彩绘':'彩绘')+'</button>'+
          (a.mode==='lease'?'<button class="btn btn-sm" data-act="buyout" data-uid="'+a.uid+'">买断</button>':'')+
          (a.mode==='own'&&t.seats>0&&State.cargoVariant&&State.cargoVariant(a.type)?
            '<button class="btn btn-sm" data-act="to-cargo" data-uid="'+a.uid+'">改货</button>':'')+
          (a.mode==='own'&&age>=State.RETIRE_AGE?
            '<button class="btn btn-sm" data-act="retire" data-uid="'+a.uid+'">退役</button>':'')+
          ((G().subs||[]).length?'<button class="btn btn-sm" data-act="move-ac" data-uid="'+a.uid+'">调机</button>':'')+
          '<button class="btn btn-sm btn-danger" data-act="sell" data-uid="'+a.uid+'">处置</button>'+
        '</div>'+
      '</div></div>';
  }

  UI.openAssign=function(uid){
    var g=G(),a=State.fleetById(uid);
    if(!a) return;
    var t=AC_BY_ID[a.type];
    var list=g.routes.filter(function(r){return r.dist<=t.range;});
    var body='<div class="small muted mb12">'+t.short+'：航程上限 '+t.range.toLocaleString()+' km，最多载 '+(t.seats||t.payload+' 吨')+'。</div>';
    if(!list.length){
      body+='<div class="empty"><b>没有可飞的航线</b><p>先去开通一条航程匹配的航线，再回来指派。</p></div>';
    } else {
      var scored=list.map(function(r){return {r:r,est:State.estimate(uid,r.id)};})
        .sort(function(a,b){return (b.est?b.est.perDay:0)-(a.est?a.est.perDay:0);});
      body+='<div class="grid" style="gap:8px">'+scored.map(function(o){
        var r=o.r, est=o.est;
        var A=AIRPORT_BY_CODE[r.from],B=AIRPORT_BY_CODE[r.to];
        return '<div class="card card-pad row" style="justify-content:space-between">'+
          '<div><b>'+U.esc(U.apLabel(A))+(r.via?(' 经停 '+r.via):'')+' ⇄ '+U.esc(U.apLabel(B))+'</b> <span class="muted small">'+r.from+(r.via?('-'+r.via):'')+'-'+r.to+' · '+r.dist.toLocaleString()+' km</span>'+
          '<div class="small muted">日均客流 '+(est?Math.round(est.pax*est.fd).toLocaleString():r.demand)+' 人 · 预估上座 '+Math.round((est?est.lf:0)*100)+'% · 日利润 <b class="'+(est&&est.perDay>0?'':'muted')+'">'+U.money(est?est.perDay:0)+'</b></div></div>'+
          '<button class="btn btn-sm btn-primary" data-act="assign" data-uid="'+uid+'" data-route="'+r.id+'">指派</button></div>';
      }).join('')+'</div>';
    }
    UI.modal({title:'指派航线',sub:t.short+' · '+a.uid,body:body,
      footer:'<button class="btn btn-ghost" data-act="modal-close">关闭</button>'});
  };

  /* v5.0.0（#20）：到龄飞机的三条出路 —— 退役拆解 / 转卖 / 客改货 */
  UI.openRetire=function(uid){
    var q=State.retireQuote(uid);
    var a=State.fleetById(uid);
    if(!q.ok||!a){ UI.toast('找不到这架飞机','','bad'); return; }
    var t=acOf(a.type);
    if(q.flying){ UI.toast('飞机在飞','落地后再处置这架 '+t.short,'bad'); return; }
    var row=function(title,desc,money,btn,cls){
      return '<div class="ret-row"><div><b>'+title+'</b><span class="small muted">'+desc+'</span></div>'+
        '<div class="ret-val">'+(money!=null?U.money(money):'—')+'</div>'+btn+'</div>';
    };
    var body='<div class="ret-hd"><b>'+U.esc(t.short)+'</b><span class="small muted">'+a.uid+' · 机龄 '+
      (q.age>=10?Math.round(q.age):q.age.toFixed(1))+' 年 · 机况 '+Math.round(q.cond)+'%</span></div>'+
      (q.eligible?'':'<div class="ret-tip">机龄未满 '+State.RETIRE_AGE+' 年：可以转卖或改货，拆解退役要等到满 15 年。</div>')+
      '<div class="ret-list">'+
        row('退役拆解','拆掉卖航材，回收价最低，但立刻腾出机位（不挑机龄）',q.scrap,
          '<button class="btn btn-sm '+(q.eligible?'btn-danger':'')+'" data-act="retire-do" data-uid="'+uid+'" '+(q.eligible?'':'disabled')+'>退役</button>')+
        row('转卖二手',(q.own?'按机龄折旧后的残值成交，48 小时内买家接机':'退租，押金按合同退还'),q.trade,
          '<button class="btn btn-sm" data-act="sell" data-uid="'+uid+'">'+(q.own?'转卖':'退租')+'</button>')+
        (q.cargo?row('客改货','付改装费改成同系列货机，继续飞货运航线',q.cargoCost,
          '<button class="btn btn-sm" data-act="to-cargo" data-uid="'+uid+'">改货</button>'):'')+
      '</div>'+
      '<div class="cfg-note" style="margin-top:12px">机龄越大，检修费越高、残值越低；'+
        '满 18 年的飞机会在机队里标「高龄」，建议逐步退出。</div>';
    UI.modal({title:'退役与处置',sub:U.esc(t.short)+' · '+a.uid,body:body,
      footer:'<button class="btn btn-ghost" data-act="modal-close">关闭</button>'});
  };

  /* 从航线这边反向挑飞机：列出全部机队 + 日均运量参考 */
  UI.openAssignToRoute=function(routeId){
    var g=G(), r=State.routeById(routeId);
    if(!r) return;
    var A=AIRPORT_BY_CODE[r.from], B=AIRPORT_BY_CODE[r.to];
    var cargo=r.kind==='cargo';
    if(!g.fleet.length){
      UI.modal({title:r.from+' ⇄ '+r.to,sub:'还没有飞机',
        body:'<div class="empty"><b>机库空着</b><p>这条航线需要一架航程 ≥ '+r.dist.toLocaleString()+' km 的'+(cargo?'货机':'客机')+'。先去购机市场'+(cargo?'引进一架货机':'租一架')+'。</p></div>',
        footer:'<button class="btn btn-ghost" data-act="modal-close">关闭</button>'+
          '<button class="btn btn-primary" data-act="view" data-view="market">去购机</button>'});
      return;
    }
    var rows=g.fleet.map(function(a){
      var t=AC_BY_ID[a.type];
      /* 客机不能飞货运、货机不能载客 —— 这类机型直接标出来，别让玩家点了才被拒 */
      var wrongType=cargo?t.seats>0:t.seats===0;
      var fit=t.range>=r.dist&&!wrongType;
      var flying=a.status==='flying';
      var maint=a.status==='maint';
      var here=r.aircraft.indexOf(a.uid)>=0;
      var n=Math.max(1,r.aircraft.length+(here?0:1));
      var m=fit?State.metrics({type:a.type,from:r.from,dist:r.dist,demand:r.demand,
        intl:r.intl,price:r.price,svc:r.svc,mature:r.mature,cond:a.cond,fleetN:n}):null;
      var vol=m?(cargo?m.cargo:m.pax):0;
      var act;
      var can=fit&&!flying&&!maint&&!here;
      if(here) act='<button class="btn btn-sm" disabled>已在执飞</button>';
      else if(wrongType) act='<button class="btn btn-sm" disabled>'+(cargo?'客机不能拉货':'货机不能载客')+'</button>';
      else if(!fit) act='<button class="btn btn-sm" disabled>航程不足</button>';
      else if(flying) act='<button class="btn btn-sm" disabled>在空中</button>';
      else if(maint) act='<button class="btn btn-sm" disabled>检修中</button>';
      else act='<button class="btn btn-sm btn-primary" data-act="assign" data-uid="'+a.uid+'" data-route="'+r.id+'">派上去</button>';
      return '<tr class="'+(here?'on-row':'')+'">'+
        '<td class="cb"><input type="checkbox" class="asg-cb" value="'+a.uid+'" data-route="'+r.id+'" '+(can?'':'disabled')+'></td>'+
        '<td><b>'+U.esc(t.short)+'</b> <span class="muted small">'+U.esc(a.uid)+'</span>'+
          (a.routeId&&!here?'<br><small class="muted">已在 '+(State.routeById(a.routeId)?State.routeById(a.routeId).from+'⇄'+State.routeById(a.routeId).to:'其他航线')+'</small>':'')+
          '<br><small class="muted">机龄 '+(State.ageOf(a)>=10?Math.round(State.ageOf(a)):State.ageOf(a).toFixed(1))+' 年</small></td>'+
        '<td class="pl hide-sm">'+Math.round(a.cond)+'%</td>'+
        '<td class="pl '+(fit?'':'muted')+'">'+(m?(cargo?U.round(vol,1)+' t':vol.toLocaleString()):'—')+'</td>'+
        '<td class="pl">'+(m?Math.round(m.lf*100)+'%':'—')+'</td>'+
        '<td class="pl hide-sm '+(m&&m.perDay>0?'win':m&&m.perDay<0?'loss':'')+'">'+(m?U.money(m.perDay):'—')+'</td>'+
        '<td>'+act+'</td></tr>';
    }).join('');

    UI.modal({title:'给 '+U.apLabel(A)+' — '+U.apLabel(B)+' 派飞机',sub:r.from+' ⇄ '+r.to+' · '+r.dist.toLocaleString()+' km · 航线需求 '+r.demand+(cargo?' 吨/天':' 人/天'),
      wide:true,
      body:'<div class="small muted mb12">'+(cargo
        ? '「日均货量」是这个机型派到这条航线后，一天能运走多少吨（含当前运价与产品）。'+(r.aircraft.length?'已派的货机越多，单机分到的货源越少。':'')
        : '「日均客流」是这个机型派到这条航线后，一天能卖出多少张票（含当前票价与产品）。已派的飞机越多，单机分到的客流越少。')+
        '<br>机队大时不必一架一架点：勾选多架，一次派上去。</div>'+
        '<div class="tbl-scroll"><table class="route-table asg-tbl"><thead><tr>'+
        '<th class="cb"><input type="checkbox" id="asg-all" title="全选可派的飞机"></th>'+
        '<th>机型 / 机号</th><th class="hide-sm">机况</th><th>'+(cargo?'日均货量':'日均客流')+'</th><th>'+(cargo?'载运率':'上座率')+'</th><th class="hide-sm">日利润</th><th></th>'+
        '</tr></thead><tbody>'+rows+'</tbody></table></div>',
      footer:'<button class="btn btn-ghost" data-act="modal-close">关闭</button>'+
        '<button class="btn btn-primary" id="asg-many" data-act="assign-many" data-route="'+r.id+'" disabled>派上选中的 0 架</button>'});
  };

  /* ================= 购机市场 ================= */
  var mkFilter='all';
  var mkTab='new';                 // new=全新机 / used=飞机市场（二手·拍卖）
  UI.setMarketTab=function(t){ mkTab=(t==='used')?'used':'new'; UI.renderMarket(); };

  function mkTabs(){
    var M=window.AcMarket;
    var n=M?M.listings().length:0;
    return '<div class="mk-tabs">'+
      '<button class="mk-tab'+(mkTab==='new'?' on':'')+'" data-act="mk-tab" data-t="new">全新机</button>'+
      '<button class="mk-tab'+(mkTab==='used'?' on':'')+'" data-act="mk-tab" data-t="used">飞机市场'+(n?'<i>'+n+'</i>':'')+'</button>'+
      '</div>';
  }

  UI.renderMarket=function(){
    var g=G();
    var body=document.getElementById('market-body');
    var op=curOp();
    var co=window.Company?Company.get(op):{name:g.airline.name,code:g.airline.code};
    document.getElementById('market-act').innerHTML=
      '<span class="small muted">声望 '+Math.round(g.rep)+' · 解锁至 '+TIER_NAME[repTier()]+'</span>'+
      '<button class="btn btn-sm" data-act="op-menu">引进到：'+U.esc(co.name)+' ▾</button>';

    if(mkTab==='used'){
      document.getElementById('market-act').innerHTML=
        '<span class="small muted">现金 '+U.money(g.cash)+'</span>'+
        '<button class="btn btn-sm btn-primary" data-act="au-list">上架我的飞机</button>'+
        '<button class="btn btn-sm" data-act="op-menu">引进到：'+U.esc(co.name)+' ▾</button>';
      body.innerHTML=mkTabs()+usedMarketHTML();
      return;
    }

    var cats=[['all','全部'],['prop','涡桨'],['rjet','支线'],['narrow','窄体'],['wide','宽体'],['jumbo','巨无霸'],['cargo','货机'],['super','超音速']];
    var html=mkTabs()+'<div class="mk-filters">'+cats.map(function(c){
      return '<button class="chip'+(mkFilter===c[0]?' on':'')+'" data-act="mk-filter" data-f="'+c[0]+'" style="'+(mkFilter===c[0]?'border-color:#102A45;color:#102A45;font-weight:700':'')+'">'+c[1]+'</button>';
    }).join('')+'<span class="small muted right">共 '+AIRCRAFT.length+' 种机型</span></div>';

    var list=AIRCRAFT.filter(function(t){return mkFilter==='all'||t.cat===mkFilter;});
    html+='<div class="mk-grid">'+list.map(function(t){return marketCard(t,op);}).join('')+'</div>';
    body.innerHTML=html;
  };
  function repTier(){var g=G();for(var i=TIER_REP.length-1;i>=0;i--){if(g.rep>=TIER_REP[i])return i;}return 0;}

  /* ---------- 飞机市场（二手 / 拍卖） ---------- */
  function leftText(ends){
    var g=G();
    var h=Math.max(0,ends-g.hour);
    if(h>=24){
      var d=Math.floor(h/24), hr=Math.round(h%24);
      if(hr>=24){ d++; hr=0; }
      return d+' 天'+(hr?' '+hr+' 小时':'');
    }
    return Math.max(1,Math.round(h))+' 小时';
  }
  function mktLivery(l){
    var base=window.Livery?Livery.base():null;
    if(l.mine&&l.op!=null) base=opLv(l.op);
    return (window.Livery&&Livery.forAircraft)?Livery.forAircraft({paint:l.paint},base):base;
  }
  /* ---------- AI 航司名片（v4.0.2 拍卖拟真） ----------
     名字 + 色点 + 风格，全部是字面信息，不依赖悬浮；title 里再补一份档案。 */
  function aiChip(name){
    var p=(window.AcMarket&&AcMarket.persona)?AcMarket.persona(name):null;
    if(!p||!p.name) return '<b>'+U.esc(name||'—')+'</b>';
    return '<span class="ai-chip" title="'+U.esc(p.name+'｜'+p.style+'派｜'+p.since+' 年成立｜机队 '+p.fleet+' 架｜'+p.motto)+'">'+
      '<i class="ai-dot" style="background:'+p.color+'"></i>'+
      '<span class="ai-nm">'+U.esc(p.name)+'</span>'+
      '<em class="ai-st">'+p.style+'</em></span>';
  }
  /* 竞价流水：最新在上，最多显示 max 条；老存档没有 log 就整块不渲染 */
  function bidLogHTML(l,max){
    var g=G();
    var log=(l.log||[]).slice();
    if(!log.length) return '';
    log.sort(function(a,b){ return b.h-a.h; });
    max=max||6;
    var rows=log.slice(0,max).map(function(b){
      var ago=Math.max(0,(g.hour||0)-(+b.h||0));
      var when=ago<0.6?'刚刚':(ago<24?Math.max(1,Math.round(ago))+' 小时前':Math.round(ago/24)+' 天前');
      var isYou=b.k==='you';
      var who=b.k==='start'?'挂牌起拍':(isYou?'<b>你</b>':aiChip(b.by));
      return '<li'+(isYou?' class="me"':'')+'><span class="bi-w">'+who+'</span>'+
        '<span class="bi-a">'+U.money(b.amt)+'</span>'+
        '<span class="bi-t">'+when+'</span></li>';
    }).join('');
    var last=log[0];
    return '<details class="au-bids">'+
      '<summary>竞价记录 <b>'+Math.max(0,l.bidN||0)+'</b>'+
        '<span class="bi-last">最近 '+(last.k==='you'?'你':U.esc(last.by||''))+' · '+U.money(last.amt)+'</span></summary>'+
      '<ol>'+rows+'</ol></details>';
  }
  /* 成交凭证：谁买的、几轮、相对估值溢价多少 */
  function certHTML(h){
    var t=AC_BY_ID[h.type]||{short:h.type};
    var pct=(h.ref>0&&h.price)?Math.round((h.price/h.ref-1)*100):null;
    var via={auction:'拍卖落槌',buynow:'一口价',listing:'挂牌成交',lost:'他航拍走'}[h.via]||'成交';
    var who=(h.buyer&&h.buyer!=='你')?aiChip(h.buyer):'<span class="tag info">你购入</span>';
    return '<div class="cert">'+
      '<div class="cert-main">'+
        '<div class="cert-top"><b>'+U.esc(t.short)+'</b><span class="cert-via">'+via+'</span></div>'+
        '<div class="cert-sub">机况 '+Math.round(h.cond||80)+'% · 第 '+h.day+' 天'+
          (h.bids>1?' · '+h.bids+' 轮竞价':'')+' · 买家 '+who+'</div>'+
      '</div>'+
      '<div class="cert-price"><b>'+U.money(h.price)+'</b>'+
        (pct==null?'<span class="muted">—</span>':
          '<span class="'+(pct>=0?'up':'down')+'">'+(pct>=0?'溢价 ':'折价 ')+Math.abs(pct)+'%</span>')+
      '</div>'+
    '</div>';
  }
  function auCard(l){
    var t=AC_BY_ID[l.type]; if(!t) return '';
    var M=window.AcMarket;
    var fv=M?M.fairValue(l.type,l.cond):0;
    var bn=M?M.buyNowPrice(l):0;
    var next=l.cur+l.step;
    var over=Math.round((l.cur/Math.max(1,fv)-1)*100);
    var isTop=(l.top==='you');
    var gate=State.researchGate?State.researchGate(l.type):null;
    var fans=(l.v0||0)+(l.bidN||0)*6;
    var tag=isTop?'<span class="tag gold">你是最高价</span>'
      :(l.an?'<span class="tag gold">An-225 专场</span>':'<span class="tag">机况 '+Math.round(l.cond)+'%</span>');
    return '<div class="au-card'+(isTop?' hot':'')+'">'+
      '<div class="au-art">'+ACRender.render(t.id,mktLivery(l))+'</div>'+
      '<div class="au-body">'+
        '<div class="au-hd"><div><b>'+U.esc(t.short)+'</b>'+
          '<span class="small muted"> '+U.esc(t.mfr)+' · '+CAT_NAME[t.cat]+' · '+(t.seats?t.seats+' 座':t.payload+' 吨')+'</span></div>'+tag+'</div>'+
        '<div class="au-meta">卖家 '+aiChip(l.seller)+' · 剩余 <b>'+leftText(l.ends)+'</b></div>'+
        '<div class="au-meta">'+l.bidN+' 次出价 · '+fans+' 人围观 · 主要对手 '+aiChip(l.rival||l.seller)+'</div>'+
        (gate?'<div class="au-gate">'+U.esc(gate)+'</div>':'')+
        '<div class="au-price">'+
          '<div>当前价<b>'+U.money(l.cur)+'</b><small>估值 '+U.money(fv)+(over>0?' · 溢价 '+over+'%':'')+'</small></div>'+
          '<div>一口价<b>'+U.money(bn)+'</b><small>'+(isTop?'已冻结 '+U.money(l.myBid):'约估值 1.4 倍')+'</small></div>'+
        '</div>'+
        bidLogHTML(l,6)+
        '<div class="au-btns">'+
          (gate?'<button class="btn btn-sm btn-wait" data-act="view" data-view="research">去研究资质</button>':
            (isTop
              ? '<button class="btn btn-sm btn-wait" disabled>等待落槌</button>'
              : '<button class="btn btn-sm btn-primary" data-act="au-bid" data-id="'+l.id+'">出价 '+U.money(next)+'</button>'))+
          (gate?'':'<button class="btn btn-sm" data-act="au-buy" data-id="'+l.id+'" title="一口价 '+U.money(bn)+'">一口价</button>')+
        '</div>'+
      '</div></div>';
  }
  function mineCard(l){
    var t=AC_BY_ID[l.type]; if(!t) return '';
    var pctv=Math.min(100,Math.round(((l.bid||0)/Math.max(1,l.price))*100));
    var fans=(l.v0||0)+(l.bidN||0)*5;
    return '<div class="au-card mine">'+
      '<div class="au-art">'+ACRender.render(t.id,mktLivery(l))+'</div>'+
      '<div class="au-body">'+
        '<div class="au-hd"><div><b>'+U.esc(t.short)+'</b>'+
          '<span class="small muted"> 机况 '+Math.round(l.cond)+'%</span></div><span class="tag info">我的挂牌</span></div>'+
        '<div class="au-meta">要价 <b>'+U.money(l.price)+'</b> · 剩余 <b>'+leftText(l.ends)+'</b></div>'+
        '<div class="au-meta">'+(l.bidN||0)+' 次出价 · '+fans+' 人围观'+
          (l.bidBy?' · 最高出价 '+aiChip(l.bidBy):'')+'</div>'+
        '<div class="au-prog"><i style="width:'+pctv+'%"></i></div>'+
        '<div class="au-price">'+
          '<div>最高出价<b>'+U.money(l.bid||0)+'</b><small>'+(l.bid?'差 '+U.money(Math.max(0,l.price-l.bid))+' 到要价':'还没人出价')+'</small></div>'+
          '<div>估值<b>'+U.money(window.AcMarket?AcMarket.fairValue(l.type,l.cond):0)+'</b><small>流拍会退回机队</small></div>'+
        '</div>'+
        bidLogHTML(l,6)+
        '<div class="au-btns">'+
          '<button class="btn btn-sm" data-act="au-cancel" data-id="'+l.id+'">撤下挂牌</button>'+
        '</div>'+
      '</div></div>';
  }
  function usedMarketHTML(){
    var M=window.AcMarket;
    if(!M) return '<div class="empty"><b>飞机市场未启用</b><small>脚本未加载</small></div>';
    var ls=M.listings(), mn=M.mine(), hist=M.history();
    var anLeft=M.anLeft();
    var html='<div class="au-stats">'+
      '<div><b>'+ls.length+'</b><small>在拍机源</small></div>'+
      '<div><b>'+mn.length+'</b><small>我的挂牌</small></div>'+
      '<div><b>'+anLeft+'</b><small>本周 An-225 在架</small></div>'+
      '<div><b>'+hist.length+'</b><small>近期成交</small></div>'+
      '</div>'+
      '<div class="small muted" style="line-height:1.8;margin:-4px 0 14px">'+
        '二手飞机按机况折价，出价后现金会被冻结，被其他航司超越会全额退回。'+
        '每家对手风格固定：<b>激进</b>敢加到估值 1.34 倍，<b>稳健</b>过线就收手，'+
        '<b>捡漏</b>只等最后两小时压价，<b>收藏</b>见 An-225 必抢。看清是谁在跟，再决定要不要压线。'+
        'An-225 只在飞机市场流通，每个自然周投放 '+M.AN_PER_WEEK+' 架。</div>';

    html+='<div class="au-sect"><h4>拍卖中</h4>'+(ls.length?'':'<span class="small muted">暂时没有机源，下一小时会有航司挂牌</span>')+'</div>';
    html+='<div class="au-grid">'+ls.map(auCard).join('')+'</div>';

    html+='<div class="au-sect"><h4>我的挂牌</h4>'+
      '<button class="btn btn-sm" data-act="au-list">上架飞机</button></div>';
    html+= mn.length?('<div class="au-grid">'+mn.map(mineCard).join('')+'</div>')
      :('<div class="empty small"><b>还没有挂牌</b><small>点「上架飞机」把机队里闲置的自有飞机挂出去，自己定价</small></div>');

    if(hist.length){
      html+='<div class="au-sect"><h4>成交凭证</h4>'+
        '<span class="small muted">谁买走的、几轮竞价、相对估值贵了多少，都留档</span></div>'+
        '<div class="au-hist">'+hist.slice(0,8).map(certHTML).join('')+'</div>';
    }
    return html;
  }
  /* 上架选机弹窗（由 app.js 调用） */
  UI.openAuctionList=function(uid){
    var g=G();
    var own=g.fleet.filter(function(a){return a.mode==='own';});
    if(uid){
      var a=State.fleetById(uid); if(!a) return;
      var t=AC_BY_ID[a.type];
      var fv=window.AcMarket?AcMarket.fairValue(a.type,a.cond):Math.round(t.price*0.6);
      UI.modal({title:'上架我的飞机',sub:t.short+' · 机况 '+Math.round(a.cond)+'%',
        body:'<div class="small muted mb12" style="line-height:1.8">自定义一个要价，其他航司会每小时往上加价，'+
          '加到你的要价就成交；挂三天没人接盘会流拍退回机队。参考估值 <b>'+U.money(fv)+'</b>。</div>'+
          '<label class="small muted">挂牌价（元）</label>'+
          '<input class="inp" id="au-price" type="number" min="100000" step="100000" value="'+fv+'" style="width:100%;margin-top:6px">',
        footer:'<button class="btn btn-ghost" data-act="modal-close">取消</button>'+
          '<button class="btn btn-primary" data-act="au-list-do" data-uid="'+a.uid+'">确认上架</button>'});
      setTimeout(function(){var el=document.getElementById('au-price');if(el){el.focus();el.select();}},60);
      return;
    }
    if(!own.length){
      UI.modal({title:'上架我的飞机',body:'<div class="small muted">机队里还没有自有飞机。租赁的飞机要先买断才能挂牌。</div>',
        footer:'<button class="btn btn-ghost" data-act="modal-close">知道了</button>'});
      return;
    }
    UI.modal({title:'上架我的飞机',sub:'选一架要卖的飞机',
      body:'<div class="grid" style="gap:8px">'+own.map(function(a){
        var t=AC_BY_ID[a.type];
        var fv=window.AcMarket?AcMarket.fairValue(a.type,a.cond):0;
        return '<button class="btn" style="justify-content:space-between" data-act="au-list-pick" data-uid="'+a.uid+'">'+
          '<span>'+U.esc(t.short)+' <span class="small muted">'+a.uid+' · 机况 '+Math.round(a.cond)+'%</span></span>'+
          '<span class="small muted">估值 '+U.money(fv)+'</span></button>';
      }).join('')+'</div>'});
  };

  function marketCard(t,op){
    var g=G();
    op=op==null?curOp():op;
    var locked=t.tier>g.rep;
    var need=TIER_REP[t.tier];
    var gate=State.researchGate?State.researchGate(t.id):null;
    var gateName=t.cat==='cargo'?'货运运营':'宽体运营';
    var noLic=!State.licensed(t.id);
    var supreme=!!t.supreme;
    var mktOnly=!!t.market;
    var ln=State.leaseNeed(t.id);
    var noRecord=g.stats.flights<ln.flights;
    var canLease=g.cash>=t.lease*3&&!locked&&!noRecord&&!noLic&&!gate&&!mktOnly;
    var canBuy=g.cash>=t.price&&!locked&&!noLic&&!gate&&!mktOnly;
    var owned=g.fleet.filter(function(a){return a.type===t.id;}).length;
    var btnLabel=gate?'需研究':(noLic?(supreme?'至尊购买权':'限定机型'):(locked?'声望不足':(noRecord?'需 '+ln.flights+' 班记录':'租赁')));
    var btnTip=gate?gate:(noLic?(supreme?'在通行证至尊档达到对应等级并领取购买权':(t.short+' 需关注 UP 主')):(locked?'需要声望 '+need+'（当前 '+Math.round(g.rep)+'）':(noRecord?'需累计 '+ln.flights+' 个航班记录（当前 '+g.stats.flights+'），先飞几班':'')));
    var lockCls=function(ok){return ok?'':' btn-wait';};
    var overlay='';
    if(mktOnly){
      overlay='<div class="mk-lock"><div><b>★ 仅限飞机市场</b><small>每周 '+((window.AcMarket&&AcMarket.AN_PER_WEEK)||5)+' 架，需拍卖</small></div></div>';
    } else if(gate){
      overlay='<div class="mk-lock"><div><b>'+(t.cat==='cargo'?'货运机型':'宽体机型')+'</b><small>需研究「'+gateName+'」</small></div></div>';
    } else if(noLic){
      overlay=supreme
        ? '<div class="mk-lock gold"><div><b>★ 至尊购买权</b><small>关注 + 三连，通行证等级解锁</small></div></div>'
        : '<div class="mk-lock"><div><b>★ 限定机型</b><small>关注 UP 主解锁运营权</small></div></div>';
    } else if(locked){
      overlay='<div class="mk-lock"><div><b>声望未达标</b><small>需要声望 '+need+'（当前 '+Math.round(g.rep)+'）</small></div></div>';
    }
    return '<div class="mk-card'+(noLic?' lic-locked':'')+(gate?' gate-locked':'')+'">'+
      '<div class="ac-art" style="position:relative">'+ACRender.render(t.id,opLv(op))+
        (owned?'<div class="ac-cond">已拥有 '+owned+' 架</div>':'')+
        overlay+
      '</div>'+
      '<div class="ac-body">'+
        '<div class="ac-top"><div><div class="ac-name">'+U.esc(t.short)+'</div>'+
          '<div class="ac-sub">'+t.mfr+' · '+CAT_NAME[t.cat]+' · '+t.year+'</div></div>'+
          '<span class="tag '+(mktOnly?'gold':supreme?'gold':noLic?'gold':t.tier>=3?'gold':t.tier===2?'info':'')+'">'+(mktOnly?'市场专供':supreme?'至尊':noLic?'限定':TIER_NAME[t.tier])+'</span></div>'+
        '<div class="small muted" style="min-height:34px;line-height:1.6">'+U.esc(t.note)+'</div>'+
        '<div class="ac-spec">'+
          '<div>'+(t.seats?'座位':'载重')+'<b>'+(t.seats?t.seats:t.payload+'t')+'</b></div>'+
          '<div>航程<b>'+t.range.toLocaleString()+'</b></div>'+
          '<div>巡航<b>'+t.speed+'</b></div>'+
        '</div>'+
        '<div class="mk-price">'+
          '<div>月租<b>'+U.money(t.lease)+'</b></div>'+
          '<div>押金<b>'+U.money(t.lease*3)+'</b></div>'+
          '<div>售价<b>'+U.money(t.price)+'</b></div>'+
        '</div>'+
        '<div class="ac-acts">'+
          (mktOnly
            ? '<button class="btn btn-sm btn-primary" data-act="mk-tab" data-t="used">去飞机市场竞拍</button>'
            : (gate
            ? '<button class="btn btn-sm btn-wait" data-act="view" data-view="research">去研究「'+gateName+'」</button>'
            : noLic
              ? (supreme
                  ? '<button class="btn btn-sm btn-gold" data-act="view" data-view="pass">至尊购买权</button>'
                  : '<button class="btn btn-sm btn-gold" data-act="follow">关注 UP 主解锁</button>')
              : '<button class="btn btn-sm'+(canLease?' btn-primary':' btn-wait')+'" data-act="lease" data-type="'+t.id+'" title="'+btnTip+'">'+btnLabel+'</button>'+
                '<button class="btn btn-sm'+lockCls(canBuy)+'" data-act="buy" data-type="'+t.id+'" title="'+(canBuy?'':(locked?'需要声望 '+need:'现金不足，售价 '+U.money(t.price)))+'">购买</button>'))+
        '</div>'+
      '</div></div>';
  }
  UI.setMarketFilter=function(f){mkFilter=f;UI.renderMarket();};

  /* ================= 航线 ================= */
  /* 票价下拉：固定档 + 当前值（配置弹窗里可以拖到任意百分比，不能被下拉吞掉） */
  function priceOpts(cur){
    var base=[0.7,0.8,0.9,1.0,1.1,1.2,1.3,1.4];
    var c=Math.round((cur==null?1:cur)*100)/100;
    var has=base.some(function(p){return Math.abs(p-c)<0.005;});
    if(has) return base;
    return base.concat([c]).sort(function(a,b){return a-b;});
  }

  /* 当前用来开通航线的基地（bug：以前写死总部，导致"换不了基地"） */
  var routeBase=null;
  var routeKind='pax';
  var rtSort='default';
  function baseList(){
    var g=G();
    var bs=State.basesOf(curOp());
    return Object.keys(bs).sort(function(a,b){
      var hq=(window.Company?Company.get(curOp()):{hq:g.airline.hq}).hq;
      var ha=hq===a?0:1, hb=hq===b?0:1;
      return ha-hb || (AIRPORT_BY_CODE[b].pax-AIRPORT_BY_CODE[a].pax);
    });
  }
  function ensureBase(){
    var list=baseList();
    if(!list.length) return null;
    if(!routeBase||list.indexOf(routeBase)<0) routeBase=list[0];
    return routeBase;
  }
  UI.setRouteBase=function(c){routeBase=c;UI.renderRoutes();};

  var CARGO_SVC=['标准货','快件','冷链','专机'];
  function svcName(kind,lv){
    if(kind==='cargo') return CARGO_SVC[U.clamp(Math.round(lv||1),1,4)-1];
    return State.svcOf(lv).name;
  }
  UI.setRouteKind=function(k){ routeKind=k||'pax'; UI.renderRoutes(); };
  UI.setRouteSort=function(v){ rtSort=v||'default'; UI.renderRoutes(); };

  UI.renderRoutes=function(){
    var g=G();
    var body=document.getElementById('routes-body');
    var base=ensureBase();
    var op=curOp();
    var bs=State.basesOf(op), ss=State.slotsOf(op);
    var opts=baseList().map(function(c){
      var a=AIRPORT_BY_CODE[c];
      var free=(ss[c]||0)-g.routes.filter(function(r){return r.from===c&&(+r.op||0)===op;}).length;
      return '<option value="'+c+'"'+(c===base?' selected':'')+'>'+a.city+' '+c+'（空闲时刻 '+Math.max(0,free)+'）</option>';
    }).join('');
    var baseFree=base?State.slotFree(base,op):false;
    var cargoOk=!(window.Research)||Research.has('cargo');
    document.getElementById('routes-act').innerHTML=
      (baseList().length>1?'<select class="mini-sel base-sel" data-act="route-base">'+opts+'</select>':'')+
      (base&&!baseFree?'<button class="btn btn-sm" data-act="buy-slot" data-code="'+base+'">时刻已满 · 购买时刻</button>':'')+
      '<button class="btn btn-sm btn-primary" data-act="route-picker" data-from="'+(base||g.airline.hq)+'" data-kind="'+(routeKind==='cargo'?'cargo':'pax')+'"'+(baseFree?'':' disabled')+'>从 '+
        (base?AIRPORT_BY_CODE[base].city:'总部')+' 开通'+(routeKind==='cargo'?'货运':'')+'航线</button>';

    var mine=g.routes.filter(function(r){return (+r.op||0)===op;});
    var shown=routeKind==='all'?g.routes:mine.filter(function(r){return (r.kind||'pax')===routeKind;});
    /* v5.0.0（#37）：航线多起来后按日利润 / 上座率 / 距离排序，亏损线一眼可见 */
    var sorted=shown.slice();
    if(rtSort==='profit') sorted.sort(function(a,b){return (State.routeTotal(b.id).perDay||0)-(State.routeTotal(a.id).perDay||0);});
    else if(rtSort==='lf') sorted.sort(function(a,b){return (State.routeTotal(b.id).lf||0)-(State.routeTotal(a.id).lf||0);});
    else if(rtSort==='dist') sorted.sort(function(a,b){return (b.dist||0)-(a.dist||0);});
    else if(rtSort==='loss') sorted.sort(function(a,b){return (State.routeTotal(a.id).perDay||0)-(State.routeTotal(b.id).perDay||0);});
    shown=sorted;

    var tabs='<div class="rt-tabs">'+
      '<button class="'+(routeKind==='pax'?'on':'')+'" data-act="rt-kind" data-k="pax">客运航线 <b>'+mine.filter(function(r){return r.kind!=='cargo';}).length+'</b></button>'+
      '<button class="'+(routeKind==='cargo'?'on':'')+'" data-act="rt-kind" data-k="cargo">货运航线 <b>'+mine.filter(function(r){return r.kind==='cargo';}).length+'</b>'+(cargoOk?'':' <i class="lock-dot">需研究</i>')+'</button>'+
      '<button class="'+(routeKind==='all'?'on':'')+'" data-act="rt-kind" data-k="all">集团全部 <b>'+g.routes.length+'</b></button>'+
      '<label class="fleet-sort" style="margin-left:auto"><span>排序</span><select class="mini-sel" data-act="rt-sort">'+
        [['default','默认'],['profit','日利润从高到低'],['loss','亏损优先'],['lf','上座率'],['dist','航程']].map(function(o){
          return '<option value="'+o[0]+'"'+(rtSort===o[0]?' selected':'')+'>'+o[1]+'</option>';
        }).join('')+'</select></label>'+
      '<span class="small muted">当前公司：'+(window.Company?U.esc(Company.name(op)):'总部')+'</span>'+
      '<button class="btn btn-xs" data-act="op-menu">切换公司</button>'+
    '</div>';

    if(!shown.length){
      body.innerHTML=tabs+'<div class="empty"><b>'+(routeKind==='cargo'?'还没有货运航线':'还没有航线')+'</b><p>'+
        (routeKind==='cargo'
          ? (cargoOk?'货运航线与客运航线互相独立：同一对机场可以同时有客运和货运。选一座基地，挑一个货源地。':'先去「研究」完成「货运运营」，才能开通货运航线。')
          : '航线就是航司的生命线。选一座基地，挑一个航程合适的城市，买下航权，配置好票价与产品，再把飞机派上去。')+
        '</p><button class="btn btn-primary" data-act="route-picker" data-from="'+(base||g.airline.hq)+'" data-kind="'+(routeKind==='cargo'?'cargo':'pax')+'">开通第一条'+(routeKind==='cargo'?'货运':'')+'航线</button>'+
        (routeKind==='cargo'&&!cargoOk?'<button class="btn" data-act="view" data-view="research">去研究</button>':'')+'</div>';
      return;
    }

    var totalDay=0, totalDep=0, lfSum=0, lfN=0;
    shown.forEach(function(r){
      var t=State.routeTotal(r.id);
      totalDay+=t.perDay; totalDep+=t.profit;
      if(t.n){lfSum+=t.lf;lfN++;}
    });
    var cargoN=shown.filter(function(r){return r.kind==='cargo';}).length;

    var html=tabs+'<div class="kpis">'+
      '<div class="kpi"><span>在列航线</span><b>'+shown.length+'</b><i>客运 '+(shown.length-cargoN)+' · 货运 '+cargoN+'</i></div>'+
      '<div class="kpi"><span>日均利润（估）</span><b class="'+(totalDay>=0?'':'neg')+'">'+U.money(totalDay)+'</b><i>按当前油价 '+State.fuelPrice().toFixed(1)+' 元/kg</i></div>'+
      '<div class="kpi"><span>单班利润合计</span><b>'+U.money(totalDep)+'</b><i>每飞一班赚多少</i></div>'+
      '<div class="kpi"><span>'+(cargoN?'平均载运率':'平均上座率')+'</span><b>'+(lfN?Math.round(lfSum/lfN*100):0)+'%</b><i>'+(cargoN?'货运按吨位计':'受票价与产品影响')+'</i></div>'+
      '</div>';

    html+='<div class="tbl-scroll"><table class="route-table"><thead><tr>'+
      '<th>航线</th><th>距离/km</th><th>需求/天</th><th>日运力</th><th>执飞机型</th><th>产品</th><th>票价</th><th>日利润</th><th>操作</th>'+
      '</tr></thead><tbody>';

    shown.forEach(function(r){
      var A=AIRPORT_BY_CODE[r.from],B=AIRPORT_BY_CODE[r.to];
      var tot=State.routeTotal(r.id);
      var cargo=r.kind==='cargo';
      var cap=0,acList=[];
      r.aircraft.forEach(function(uid){
        var a=State.fleetById(uid);if(!a)return;
        var t=AC_BY_ID[a.type];
        cap+=(t.seats>0?t.seats:t.payload*100)*State.flightsPerDay(a.type,r.dist);
        acList.push('<b>'+t.short+'</b><small class="muted">'+Math.round(tot.n?tot.pax/tot.n:0)+(cargo?' t':' 人')+'/班</small>');
      });
      html+='<tr class="'+(cargo?'cargo-row':'')+'">'+
        '<td><div class="route-pair">'+r.from+(r.via?(' <i>→</i> '+r.via):'')+' <i>⇄</i> '+r.to+'</div><small class="muted">'+U.esc(U.apLabel(A))+(r.via?(' 经停 '+r.via):'')+' - '+U.esc(U.apLabel(B))+
          ' · '+(r.intl?'国际':'国内')+(cargo?' · <b class="amber">货运</b>':' ')+(r.mature<1?' · 培育 '+Math.round(r.mature*100)+'%':'')+
          ' · '+opBadge(r.op)+'</small></td>'+
        '<td class="pl">'+r.dist.toLocaleString()+'</td>'+
        '<td>'+r.demand+(cargo?' t':' 人')+'</td>'+
        '<td>'+cap.toLocaleString()+'</td>'+
        '<td>'+(acList.length?acList.join('<br>'):'<span class="tag warn">未派机</span>')+'</td>'+
        '<td><select data-act="svc-sel" data-id="'+r.id+'" class="mini-sel">'+
          State.ROUTE_SVC.map(function(s){
            return '<option value="'+s.lv+'"'+(r.svc===s.lv?' selected':'')+'>'+svcName(r.kind,s.lv)+'</option>';
          }).join('')+'</select></td>'+
        '<td><select data-act="price-sel" data-id="'+r.id+'" class="mini-sel">'+
          priceOpts(r.price).map(function(p){
            return '<option value="'+p+'"'+(Math.abs(r.price-p)<0.005?' selected':'')+'>'+(p*100).toFixed(0)+'%</option>';
          }).join('')+'</select></td>'+
        '<td class="pl '+(tot.perDay>0?'win':tot.perDay<0?'loss':'')+'">'+(acList.length?U.money(tot.perDay):'—')+
          (acList.length?'<br><small class="muted">单班 '+U.money(tot.profit)+' · '+(cargo?'载运 ':'上座 ')+Math.round(tot.lf*100)+'%</small>':'')+'</td>'+
        '<td><div class="row" style="gap:5px"><button class="btn btn-sm '+(acList.length?'':'btn-primary')+'" data-act="assign-route" data-id="'+r.id+'">'+
          (acList.length?'加派飞机':'选择飞机')+'</button>'+
          '<button class="btn btn-sm" data-act="route-detail" data-id="'+r.id+'">详情</button></div></td>'+
      '</tr>';
    });
    html+='</tbody></table></div>';
    body.innerHTML=html;
  };

  var rpRegion='all', rpFrom='', rpKind='pax', rpQ='', rpData=null;

  /* 搜索：三字码 / 城市 / 机场名 / 英文名 / 国家，都参与匹配 */
  function rpMatch(ap){
    var q=String(rpQ||'').trim().toLowerCase();
    if(!q) return true;
    var hay=(ap.c+' '+ap.city+' '+ap.name+' '+ap.en+' '+ap.country).toLowerCase();
    if(hay.indexOf(q)>=0) return true;
    /* 空格分词：多词同时命中（如「上海 浦东」） */
    var parts=q.split(/\s+/).filter(Boolean);
    if(parts.length>1){ return parts.every(function(w){ return hay.indexOf(w)>=0; }); }
    return false;
  }

  function rpSorted(list){
    var q=String(rpQ||'').trim().toLowerCase();
    if(q){
      list.sort(function(a,b){
        function rank(x){
          var c=x.ap.c.toLowerCase();
          if(c===q) return 0;
          if(c.indexOf(q)===0) return 1;
          if(x.ap.city.toLowerCase()===q) return 2;
          if(x.ap.city.toLowerCase().indexOf(q)===0) return 3;
          return 4;
        }
        var d=rank(a)-rank(b);
        if(d) return d;
        return b.demand/Math.max(1,b.cost)-a.demand/Math.max(1,a.cost);
      });
    } else {
      list.sort(function(a,b){return b.demand/Math.max(1,b.cost)-a.demand/Math.max(1,a.cost);});
    }
    return list;
  }

  function rpChipsHtml(){
    var q=String(rpQ||'').trim();
    var base=rpData.filter(function(x){ return !q||rpMatch(x.ap); });
    var cnt={all:base.length};
    base.forEach(function(x){ cnt[x.ap.r]=(cnt[x.ap.r]||0)+1; });
    return [{k:'all',n:'全部'}].concat(REGIONS).map(function(R){
      var n=cnt[R.k]||0;
      return '<button class="chip'+(rpRegion===R.k?' on':'')+(n?'':' dim')+'" data-act="rp-region" data-k="'+R.k+'">'+
        R.n+'<i>'+n+'</i></button>';
    }).join('');
  }

  function rpBodyHtml(){
    var cargo=rpKind==='cargo';
    var list=rpSorted(rpData.filter(function(x){
      if(rpRegion!=='all'&&x.ap.r!==rpRegion) return false;
      return rpMatch(x.ap);
    }));
    var total=list.length;
    list=list.slice(0,80);
    var rows=list.map(function(x){
      return '<tr>'+
        '<td><b>'+x.ap.c+'</b> <span class="muted small">'+U.esc(U.apName(x.ap))+'</span>'+
          '<br><small class="muted">'+U.esc(x.ap.city)+' · '+U.esc(x.ap.country)+' · '+x.ap.cls+'</small></td>'+
        '<td class="pl hide-sm">'+x.dist.toLocaleString()+'</td>'+
        '<td class="pl hide-sm">'+x.demand+(cargo?' t':'')+'</td>'+
        '<td class="pl hide-sm">'+(x.intl?'<span class="tag">国际</span>':'<span class="tag ok">国内</span>')+'</td>'+
        '<td class="pl">'+U.money(x.cost)+'</td>'+
        '<td><button class="btn btn-sm '+(x.has?'':'btn-primary')+'" data-act="route-setup" data-from="'+rpFrom+'" data-to="'+x.ap.c+'" data-kind="'+rpKind+'" '+(x.has?'disabled':'')+'>'+(x.has?'已开通':'配置')+'</button></td>'+
      '</tr>';
    }).join('');
    if(!rows){
      rows='<tr><td colspan="6"><div class="small muted" style="padding:18px 6px;line-height:1.8">'+
        (rpQ?'没有找到匹配「'+U.esc(rpQ)+'」的机场。':'这个分区里没有航程内的机场，换个分区看看。')+
        (rpQ&&rpRegion!=='all'?'<br>可以切到「全部」再搜一次。':'')+'</div></td></tr>';
    }
    return {html:rows, total:total, shown:list.length};
  }

  /* 只重绘内容区，不重建弹窗 —— 输入框的焦点与光标位置才能保住 */
  function rpPaint(full){
    var box=document.getElementById('modal-box');
    if(!box||!document.getElementById('rp-body')){
      if(rpFrom) UI.openRoutePicker(rpFrom,rpKind);
      return;
    }
    if(full!==false){
      var ch=box.querySelector('#rp-chips');
      if(ch) ch.innerHTML=rpChipsHtml();
    }
    var r=rpBodyHtml();
    var tb=box.querySelector('#rp-body');
    if(tb) tb.innerHTML=r.html;
    var c=box.querySelector('#rp-count');
    if(c){
      c.textContent = r.total>r.shown ? ('共 '+r.total+' 个，显示前 '+r.shown) :
        (r.total?('共 '+r.total+' 个'):'无匹配');
    }
  }

  UI.setRpRegion=function(k){ rpRegion=k; rpPaint(true); };
  UI.setRpQ=function(v){ rpQ=v||''; rpPaint(false); };

  UI.openRoutePicker=function(fromCode,kind){
    var g=G();
    rpFrom=fromCode;
    rpKind=kind==='cargo'?'cargo':'pax';
    var cargo=rpKind==='cargo';
    var op=curOp();
    if(cargo&&window.Research&&!Research.has('cargo')){
      UI.modal({title:'还没有货运资质',sub:'研究「货运运营」后开放',
        body:'<div class="small" style="line-height:1.9">货运航线要用独立的货运需求与货机来飞。'+
          '先在「研究」里完成 <b>货运运营</b>（90 研究点），再回来开线。<br><br>'+
          '<span class="muted">研究点来自各基地的研究室，按天自动产出。</span></div>',
        footer:'<button class="btn btn-ghost" data-act="modal-close">稍后</button>'+
          '<button class="btn btn-primary" data-act="view" data-view="research">去研究</button>'});
      return;
    }
    if(!State.baseOf(fromCode,op)){
      UI.toast('还不是基地','先在该机场购买时刻，才能开设航线','bad');
      return;
    }
    if(!State.slotFree(fromCode,op)){
      UI.toast('时刻已满','这个基地的时刻用完了，去「机场」再买一个','bad');
      return;
    }
    var from=AIRPORT_BY_CODE[fromCode];
    var best=0;
    g.fleet.forEach(function(a){ if((+a.op||0)===op) best=Math.max(best,acOf(a.type).range); });
    if(!best){ g.fleet.forEach(function(a){best=Math.max(best,acOf(a.type).range);}); }

    rpData=AIRPORTS.filter(function(a){return a.c!==fromCode;}).map(function(a){
      var d=U.dist(from,a);
      var dm=cargo?World.cargoDemand(from,a):World.routeDemand(from,a);
      return {ap:a,dist:d,demand:dm.demand,intl:dm.intl,cost:State.permitCost(fromCode,a.c),
        has:g.routes.some(function(r){return r.from===fromCode&&r.to===a.c&&(+r.op||0)===op&&(r.kind||'pax')===rpKind;})};
    }).filter(function(x){return x.dist<=Math.max(best,1200)+50;});

    var body='<div class="rp-search">'+
        '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" stroke-width="2"/>'+
          '<path d="M15.4 15.4 21 21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>'+
        '<input id="rp-q" type="search" autocomplete="off" placeholder="搜索城市 / 机场 / 三字码，如 上海、虹桥、PVG" value="'+U.esc(rpQ)+'">'+
        '<span class="rp-count" id="rp-count"></span></div>'+
      '<div class="mk-filters rp-chips" id="rp-chips">'+rpChipsHtml()+'</div>'+
      '<div class="small muted mb12">按「需求/成本」排序。'+
        (cargo?'货运需求按货邮吞吐单独估算，与同机场对的客运航线互不影响。':'只显示机队航程能飞到的机场。')+
        '点「配置」可以调票价与产品，先看清单班能赚多少再付许可费。</div>'+
      '<div class="tbl-scroll"><table class="route-table rp-tbl"><thead><tr><th>目的地</th><th class="hide-sm">距离</th>'+
        '<th class="hide-sm">需求/天</th><th class="hide-sm">航权</th><th>许可费</th><th></th></tr></thead>'+
        '<tbody id="rp-body"></tbody></table></div>';

    UI.modal({title:'从 '+from.city+' 开通'+(cargo?'货运':'客运')+'航线',
      sub:(best?('航程上限 '+best.toLocaleString()+' km'):'机队里还没有飞机 · 先显示 1,250 km 内的机场')+
        ' · 当前公司：'+(window.Company?Company.name(op):'总部'),
      wide:true, body:body,
      footer:'<button class="btn btn-ghost" data-act="modal-close">关闭</button>'});

    rpPaint(true);

    var el=document.getElementById('rp-q');
    if(el){
      el.addEventListener('input',function(){ UI.setRpQ(this.value); });
      el.addEventListener('keydown',function(e){
        if(e.key==='Escape'){ this.value=''; UI.setRpQ(''); }
        if(e.key==='Enter'){
          e.preventDefault();
          var btn=document.querySelector('#rp-body .btn-primary');
          if(btn) btn.click();
        }
      });
      /* 手机端不自动弹键盘，桌面端直接可输入 */
      if(!/Mobi|Android|iPhone|iPad/i.test(navigator.userAgent)){
        setTimeout(function(){ try{ el.focus(); el.setSelectionRange(el.value.length,el.value.length);}catch(_){} },80);
      }
    }
  };

  /* ---------- 开通航线：票价 + 产品 + 实时预估 ---------- */
  var cfg={from:null,to:null,price:1,svc:2,kind:'pax',via:null};
  var CARGO_DESC=[
    '标准普货：舱位随到随走，价格最低，适合填舱。',
    '快件：优先装载与分拣，时效溢价明显。',
    '冷链：温控集装箱，生鲜与医药货主愿意付高价。',
    '专机：整板包机，适合超大件与项目货。'
  ];

  /* 经停候选：绕飞代价（两段和 − 直飞距离）不超过直飞 55% 的机场，
     按多绕的公里数排序 —— 玩家一眼能看出「经停这个点要多飞多少」。 */
  function viaOptions(from,to){
    var A=AIRPORT_BY_CODE[from],B=AIRPORT_BY_CODE[to];
    if(!A||!B) return '';
    var direct=U.dist(A,B);
    return AIRPORTS.filter(function(a){
      if(a.c===from||a.c===to) return false;
      var d1=U.dist(A,a),d2=U.dist(a,B);
      if(d1<80||d2<80) return false;
      return (d1+d2)<=direct*1.55+300;
    }).map(function(a){
      var d1=U.dist(A,a),d2=U.dist(a,B);
      return {a:a,extra:(d1+d2)-direct};
    }).sort(function(x,y){return x.extra-y.extra;}).slice(0,26)
    .map(function(x){
      return '<option value="'+x.a.c+'">'+x.a.c+' · '+U.esc(x.a.city)+'（+'+Math.round(x.extra)+' km）</option>';
    }).join('');
  }
  UI.viaOptions=viaOptions;

  UI.openRouteConfig=function(from,to,kind){
    var A=AIRPORT_BY_CODE[from],B=AIRPORT_BY_CODE[to];
    if(!A||!B) return;
    var cargo=kind==='cargo';
    cfg={from:from,to:to,price:1,svc:2,kind:cargo?'cargo':'pax',via:null,ref:null};
    /* v5.0.0（#80）：参考机型可换 —— 默认取机队里最大的可用机型，
       玩家也可以指定某一型来估算（比如想比较 787 与 777 在同一条线上的收益） */
    var refTypes={};
    G().fleet.forEach(function(a){
      if((+a.op||0)!==curOp()) return;
      var t=acOf(a.type);
      if(!t||!t.range) return;
      if(cargo?t.seats!==0:t.seats===0) return;
      refTypes[a.type]=t;
    });
    var refOpts='<option value="">自动（机队里最大的可用机型）</option>'+Object.keys(refTypes).map(function(id){
      var t=refTypes[id];
      return '<option value="'+id+'">'+U.esc(t.short)+'（'+(t.seats?t.seats+' 座':(t.payload||0)+' t')+' · '+t.range.toLocaleString()+' km）</option>';
    }).join('');
    var box=UI.modal({title:from+' → '+to,sub:U.apName(A)+' — '+U.apName(B)+(cargo?' · 货运航线':' · 客运航线'),wide:true,
      body:'<div class="cfg-grid">'+
        '<div class="cfg-left">'+
          '<div class="cfg-via-row">'+
            '<label for="cfg-via">经停</label>'+
            '<select id="cfg-via"><option value="">直飞（不经停）</option>'+viaOptions(from,to)+'</select>'+
            '<span class="small muted" id="cfg-via-note">经停可把两段客流串起来，代价是多飞一段航程与航权费</span>'+
          '</div>'+
          '<div class="cfg-via-row">'+
            '<label for="cfg-ref">参考机型</label>'+
            '<select id="cfg-ref">'+refOpts+'</select>'+
            '<span class="small muted">只影响右侧估算，实际执飞由你派的飞机决定</span>'+
          '</div>'+
          '<div class="panel-title">票价策略</div>'+
          '<div class="cfg-fare"><div class="cfg-fare-hd"><span>'+(cargo?'运价指数':'相对基准票价')+'</span><b id="cfg-price-v">100%</b></div>'+
            '<input type="range" id="cfg-price" min="70" max="140" step="5" value="100" class="cfg-range">'+
            '<div class="cfg-scale"><span>70% 低价抢货</span><span>100%</span><span>140% 高溢价</span></div></div>'+
          '<div class="panel-title mt16">'+(cargo?'货运产品':'客舱产品')+'</div>'+
          '<div class="cfg-svc" id="cfg-svc">'+State.ROUTE_SVC.map(function(s){
            return '<button class="cfg-svc-card'+(s.lv===2?' on':'')+'" data-act="cfg-svc" data-lv="'+s.lv+'">'+
              '<div class="cfg-svc-hd"><b>'+(cargo?CARGO_SVC[s.lv-1]:s.name)+'</b><span>'+(cargo?['C','E','K','V'][s.lv-1]:s.tag)+'</span></div>'+
              '<div class="cfg-svc-desc">'+(cargo?CARGO_DESC[s.lv-1]:s.desc)+'</div>'+
              '<div class="cfg-svc-meta"><span>'+(cargo?'运价 +':'票价 +')+Math.round(s.fare*100)+'%</span>'+
                '<span>'+(cargo?'分拣成本 ':'每客成本 ')+U.money(s.perPax)+'</span></div></button>';
          }).join('')+'</div>'+
          '<div class="cfg-info" id="cfg-info"></div>'+
        '</div>'+
        '<div class="cfg-right" id="cfg-est"></div>'+
      '</div>',
      footer:'<button class="btn btn-ghost" data-act="modal-close">再想想</button>'+
        '<button class="btn" data-act="open-route" data-from="'+from+'" data-to="'+to+'" data-kind="'+cfg.kind+'">仅开通（<span id="cfg-cost2"></span>）</button>'+
        '<button class="btn btn-primary" id="cfg-ok" data-act="open-route-assign" data-from="'+from+'" data-to="'+to+'" data-kind="'+cfg.kind+'">付 <span id="cfg-cost"></span> 开通并选机</button>'});
    var range=box.querySelector('#cfg-price');
    range.oninput=function(){cfg.price=+this.value/100;box.querySelector('#cfg-price-v').textContent=this.value+'%';renderCfgEst();};
    var vsel=box.querySelector('#cfg-via');
    if(vsel) vsel.onchange=function(){
      cfg.via=this.value||null;
      var nt=document.getElementById('cfg-via-note');
      if(nt) nt.textContent=cfg.via
        ? ('经停 '+cfg.via+'：航程与航权费按两段合计，班次会相应减少')
        : '经停可把两段客流串起来，代价是多飞一段航程与航权费';
      renderCfgEst();
    };
    var rsel=box.querySelector('#cfg-ref');
    if(rsel) rsel.onchange=function(){ cfg.ref=this.value||null; renderCfgEst(); };
    renderCfgEst();
  };

  function renderCfgEst(){
    var box=document.getElementById('cfg-est');
    if(!box) return;
    var cargo=cfg.kind==='cargo';
    var m=State.routePreview(cfg.from,cfg.to,cfg.price,cfg.svc,cfg.kind,null,cfg.via,cfg.ref||null);
    if(!m){box.innerHTML='<div class="small muted">无法预估</div>';return;}
    var bar=function(v,total,color){
      var pct=total>0?U.clamp(v/total*100,0,100):0;
      return '<i style="width:'+pct+'%;background:'+color+'"></i>';
    };
    var profitCls=m.profit>=0?'win':'loss';
    var info=document.getElementById('cfg-info');
    if(info){
      var A=AIRPORT_BY_CODE[cfg.from],B=AIRPORT_BY_CODE[cfg.to];
      info.innerHTML='<div class="panel-title mt16">航线信息</div>'+
        '<div class="cfg-info-grid">'+
          '<div><span>航线</span><b>'+U.esc(U.apLabel(A))+(cfg.via?(' 经停 '+cfg.via):'')+' — '+U.esc(U.apLabel(B))+'</b></div>'+
          '<div><span>距离</span><b>'+m.dist.toLocaleString()+' km</b></div>'+
          '<div><span>'+(cargo?'货邮需求':'市场需求')+'</span><b>'+m.demand+(cargo?' 吨/天':' 人/天')+'</b></div>'+
          '<div><span>航权类型</span><b>'+(m.intl?'国际':'国内')+' · '+B.cls+'</b></div>'+
          '<div><span>每日班次</span><b>'+m.fd+' 班</b></div>'+
          '<div><span>'+(cargo?'基准运价':'基准票价')+'</span><b>'+U.money(cargo?Math.round(m.dist*4.4*(m.dist<1200?1.32:1)):State.fare(m.dist,m.intl,cfg.svc))+'</b></div>'+
        '</div>';
    }
    box.innerHTML=
      '<div class="cfg-est-head">'+
        '<div><span class="small muted">参考机型</span><b>'+acOf(m.ac.type).short+(m.ac.ghost?' <span class="tag">无可用机</span>':'')+'</b></div>'+
        '<div class="right"><span class="small muted">许可费</span><b>'+U.money(m.permit)+'</b></div>'+
      '</div>'+
      '<div class="cfg-metric"><div><span>'+(cargo?'载运率':'上座率')+'</span><b>'+Math.round(m.lf*100)+'%</b></div>'+
        '<div><span>每班'+(cargo?'载重':'客座')+'</span><b>'+(cargo?(m.cargo+'/'+U.round(m.cap,1)+' t'):(m.pax+' / '+m.seats))+'</b></div>'+
        '<div><span>日均'+(cargo?'货量':'客流')+'</span><b>'+Math.round((cargo?m.cargo:m.pax)*m.fd).toLocaleString()+(cargo?' t':'')+'</b></div>'+
        '<div><span>'+(cargo?'吨公里单价':'人均票价')+'</span><b>'+U.money(cargo?Math.round(m.revenue/Math.max(1,(m.cargo||1)*m.dist)):m.unitFare)+'</b></div></div>'+
      '<div class="cfg-split"><div class="panel-title">每班损益</div>'+
        '<div class="cfg-bar"><span>收入 '+U.money(m.revenue)+'</span><div class="cfg-bar-t">'+bar(m.revenue,m.revenue,'#166F6B')+'</div></div>'+
        '<div class="cfg-bar"><span>燃油 '+U.money(m.fuel)+'</span><div class="cfg-bar-t">'+bar(m.fuel,m.revenue,'#B4763A')+'</div></div>'+
        '<div class="cfg-bar"><span>起降与航路 '+U.money(m.fees)+'</span><div class="cfg-bar-t">'+bar(m.fees,m.revenue,'#8A7C5C')+'</div></div>'+
        '<div class="cfg-bar"><span>机组 '+U.money(m.crew)+'</span><div class="cfg-bar-t">'+bar(m.crew,m.revenue,'#6E7E8C')+'</div></div>'+
        '<div class="cfg-bar"><span>损耗 '+U.money(m.wear)+'</span><div class="cfg-bar-t">'+bar(m.wear,m.revenue,'#98A0A8')+'</div></div>'+
        '<div class="cfg-bar"><span>'+(cargo?'分拣与操作':'客舱服务')+' '+U.money(m.svcCost)+'</span><div class="cfg-bar-t">'+bar(m.svcCost,m.revenue,'#A07A5E')+'</div></div>'+
      '</div>'+
      '<div class="cfg-total"><div><span>单班利润</span><b class="'+profitCls+'">'+U.money(m.profit)+'</b></div>'+
        '<div><span>每日 '+m.fd+' 班 · 日利润</span><b class="'+profitCls+'">'+U.money(m.perDay)+'</b></div></div>'+
      '<div class="cfg-note">'+(m.ac.ghost?'<b style="color:#B4763A">机队里还没有航程够的'+(cargo?'货机':'客机')+'</b>：开通后要先去「购机」引进一架航程 ≥ '+m.dist.toLocaleString()+' km 的机型，才能指派执飞。<br>':'')+
        (m.profit>0
        ? '按当前声望 '+Math.round(G().rep)+'、油价 '+State.fuelPrice().toFixed(1)+' 元/kg 估算，约 '+(m.payback!=null?m.payback+' 班':'—')+' 收回许可费（按班次毛利，未计固定支出）。新航线有培育期，前 40 班左右会低于此值。'
        : '这个组合目前是亏的：降'+(cargo?'运价':'价')+'能拉'+(cargo?'货量':'客座')+'但摊薄收入，升产品能提价与需求但要付'+(cargo?'操作':'每客')+'成本。')+'</div>';
    var c=document.getElementById('cfg-cost');
    if(c) c.textContent=U.money(m.permit);
    var c2=document.getElementById('cfg-cost2');
    if(c2) c2.textContent=U.money(m.permit);
  }

  UI.setCfgSvc=function(lv){
    cfg.svc=lv;
    document.querySelectorAll('#cfg-svc .cfg-svc-card').forEach(function(b){
      b.classList.toggle('on',+b.dataset.lv===lv);
    });
    renderCfgEst();
  };
  UI.getCfg=function(){return cfg;};
  UI.refreshCfgEst=renderCfgEst;

  UI.openRouteDetail=function(id){
    var g=G(),r=State.routeById(id);
    if(!r) return;
    var A=AIRPORT_BY_CODE[r.from],B=AIRPORT_BY_CODE[r.to];
    var tot=State.routeTotal(r.id);
    var rows=r.aircraft.map(function(uid){
      var a=State.fleetById(uid);if(!a)return'';
      var e=State.estimate(uid,r.id);
      return '<div class="mp-row"><span>'+acOf(a.type).short+' · '+a.uid+'</span><b>'+
        (e?(U.money(e.profit)+' / 班 · '+Math.round(e.lf*100)+'%'):'—')+'</b></div>';
    }).join('')||'<div class="small muted">还没有飞机</div>';
    UI.modal({title:r.from+(r.via?(' → '+r.via+' → '):' ⇄ ')+r.to,
      sub:U.apName(A)+(r.via?(' · 经停 '+U.apName(AIRPORT_BY_CODE[r.via])):'')+' — '+U.apName(B),wide:true,
      body:'<div class="confirm-list">'+
        '<div><span>距离</span><b>'+r.dist.toLocaleString()+' km'+(r.via?('（经停 '+r.via+'）'):'')+'</b></div>'+
        '<div><span>市场需求</span><b>'+r.demand+' 人/天</b></div>'+
        '<div><span>客舱产品</span><b>'+State.svcOf(r.svc).name+'</b></div>'+
        '<div><span>票价系数</span><b>'+(r.price*100|0)+'%</b></div>'+
        '<div><span>人均票价</span><b>'+U.money(State.fare(r.dist,r.intl,r.svc)*r.price)+'</b></div>'+
        '<div><span>航线培育</span><b>'+Math.round(r.mature*100)+'%</b></div>'+
        '<div><span>累计航班</span><b>'+r.flights+'</b></div>'+
        '<div><span>累计旅客</span><b>'+r.totalPax.toLocaleString()+'</b></div>'+
        '<div><span>累计收入</span><b>'+U.money(r.totalRev)+'</b></div>'+
      '</div>'+
      '<div class="panel-title mt16">当前执飞表现</div>'+
      '<div class="confirm-list">'+
        '<div><span>单班收入</span><b>'+U.money(tot.rev)+'</b></div>'+
        '<div><span>单班成本</span><b>'+U.money(tot.cost)+'</b></div>'+
        '<div><span>单班利润</span><b class="'+(tot.profit>=0?'win':'loss')+'">'+U.money(tot.profit)+'</b></div>'+
        '<div><span>日均利润</span><b class="'+(tot.perDay>=0?'win':'loss')+'">'+U.money(tot.perDay)+'</b></div>'+
      '</div>'+
      '<div class="panel-title mt16">执飞机型</div>'+rows,
      footer:'<button class="btn btn-danger" data-act="close-route" data-id="'+r.id+'">关停航线</button>'+
        '<button class="btn btn-primary" data-act="modal-close">完成</button>'});
  };

  /* ================= 服务 ================= */
  UI.renderService=function(){
    var g=G();
    var body=document.getElementById('service-body');
    var total=Object.keys(State.SVC_DEF).reduce(function(s,k){return s+g.service[k];},0);
    document.getElementById('service-act').innerHTML='<span class="small muted">服务总分 '+total+' / '+(Object.keys(State.SVC_DEF).length*5)+'</span>';

    var html='<div class="kpis">'+
      '<div class="kpi"><span>服务评分</span><b>'+Math.round(State.serviceScore()*100)+'</b><i>影响上座率与口碑</i></div>'+
      '<div class="kpi"><span>声望</span><b>'+Math.round(g.rep)+'</b><i>解锁更大机型</i></div>'+
      '<div class="kpi"><span>月服务支出</span><b>'+U.money((g.service.cabin+g.service.catering+g.service.lounge+g.service.ife+g.service.crew-5+(g.service.wifi||0))*45000)+'</b><i>随等级提升</i></div>'+
      '<div class="kpi"><span>取消航班</span><b>'+g.stats.cancelled+'</b><i>会扣声望</i></div>'+
      '</div><div class="svc-grid">';

    Object.keys(State.SVC_DEF).forEach(function(k){
      var d=State.SVC_DEF[k],l=g.service[k];
      var cost=l>=5?0:State.svcCost(k,l);
      html+='<div class="svc-card"><div class="svc-head"><div class="svc-name">'+d.name+'</div><span class="tag info">Lv.'+l+'</span></div>'+
        '<div class="svc-desc">'+d.desc+'</div>'+
        '<div class="levels">'+[1,2,3,4,5].map(function(i){return '<i class="'+(i<=l?'on':'')+'"></i>';}).join('')+'</div>'+
        '<div class="svc-foot"><small>'+(l>=5?'已满级':'升级 <b>'+U.money(cost)+'</b>')+'</small>'+
        '<button class="btn btn-sm '+(l>=5?'':'btn-primary')+'" data-act="svc-up" data-key="'+k+'" '+(l>=5||g.cash<cost?'disabled':'')+'>'+(l>=5?'满级':'升级')+'</button></div></div>';
    });
    html+='</div>';
    body.innerHTML=html;
  };

  /* ================= 机场 ================= */
  var apRegion='all';
  UI.setApRegion=function(k){apRegion=k||'all';UI.renderAirports();};

  UI.renderAirports=function(){
    var g=G();
    var body=document.getElementById('airports-body');
    var bases=Object.keys(g.bases).length;
    var sel='<select class="mini-sel" data-act="ap-region">'+
      '<option value="all"'+(apRegion==='all'?' selected':'')+'>七大分区 · 全部</option>'+
      REGIONS.map(function(R){
        return '<option value="'+R.k+'"'+(apRegion===R.k?' selected':'')+'>'+R.n+'</option>';
      }).join('')+'</select>';
    document.getElementById('airports-act').innerHTML=sel+'<span class="small muted">'+bases+' 个基地 · '+Object.keys(g.slots).reduce(function(s,k){return s+g.slots[k];},0)+' 个时刻</span>';

    var list=AIRPORTS.slice().sort(function(a,b){
      var ab=g.bases[a.c]?1:0,bb=g.bases[b.c]?1:0;
      if(ab!==bb) return bb-ab;
      return b.pax-a.pax;
    }).filter(function(a){
      if(apRegion!=='all') return a.r===apRegion;
      return a.t<=2||g.bases[a.c];
    }).slice(0,60);

    var html='<div class="kpis">'+
      '<div class="kpi"><span>基地数量</span><b>'+bases+'</b><i>可开通航线的起点</i></div>'+
      '<div class="kpi"><span>时刻总数</span><b>'+Object.keys(g.slots).reduce(function(s,k){return s+g.slots[k];},0)+'</b><i>每条航线占用 1 个</i></div>'+
      '<div class="kpi"><span>已用时刻</span><b>'+g.routes.length+'</b><i>关停航线可释放</i></div>'+
      '<div class="kpi"><span>月时刻租金</span><b>'+U.money(g.routes.reduce(function(x,r){var a=AIRPORT_BY_CODE[r.from];return x+(a.t===1?120000:a.t===2?60000:25000);},0))+'</b><i>按基地时刻计费</i></div>'+
      '</div>';

    html+='<div class="ap-grid">'+list.map(function(a){
      var own=g.slots[a.c]||0;
      var used=g.routes.filter(function(r){return r.from===a.c;}).length;
      var isHQ=g.airline.hq===a.c;
      var price=State.slotPrice(a.c);
      var slots='';
      if(own===0){ slots='<span class="small muted">尚未取得时刻</span>'; }
      else { for(var i=0;i<own;i++) slots+='<i class="'+(i<used?'on':'')+'"></i>'; }
      return '<div class="ap-card">'+
        '<div class="ap-head"><div><div class="ap-code">'+a.c+' <small class="ap-cls">'+a.cls+'</small></div><div class="ap-city">'+U.esc(U.apName(a))+'</div></div>'+
          '<div class="right"><span class="hq-tier '+(a.t===1?'t1':'')+'">'+(isHQ?'总部':a.t===1?'枢纽':a.t===2?'干线':'支线')+'</span></div></div>'+
        '<div class="ap-slots">'+slots+'</div>'+
        '<div class="ap-foot"><span>时刻 '+used+'/'+own+' · 年客流 '+a.pax+'M</span>'+
          '<button class="btn btn-sm" data-act="buy-slot" data-code="'+a.c+'" '+(g.cash<price?'disabled':'')+'>'+(own?'增购':'设基地')+' '+U.money(price)+'</button></div>'+
      '</div>';
    }).join('')+'</div>';
    body.innerHTML=html;
  };

  /* ================= 财务 ================= */
  UI.renderFinance=function(){
    var g=G();
    var body=document.getElementById('finance-body');
    document.getElementById('finance-act').innerHTML='<button class="btn btn-sm btn-primary" data-act="loan-open">申请贷款</button>';

    var recent=g.finance.daily.slice(-30);
    var rev=recent.reduce(function(s,d){return s+d.rev;},0);
    var cost=recent.reduce(function(s,d){return s+d.cost;},0);
    var profit=rev-cost;

    var html='<div class="kpis">'+
      '<div class="kpi '+(g.cash<0?'bad':'good')+'"><span>现金</span><b>'+U.money(g.cash)+'</b><i>可动用资金</i></div>'+
      '<div class="kpi"><span>净资产</span><b>'+U.money(State.netWorth())+'</b><i>含飞机残值、扣除负债</i></div>'+
      '<div class="kpi"><span>近 30 天收入</span><b>'+U.money(rev)+'</b><i>支出 '+U.money(cost)+'</i></div>'+
      '<div class="kpi '+(profit>=0?'good':'bad')+'"><span>近 30 天净利</span><b>'+U.money(profit)+'</b><i>日均 '+U.money(profit/30)+'</i></div>'+
      '</div>';

    html+='<div class="fin-cols"><div class="card card-pad"><div class="panel-title">最近 30 天现金流</div>'+cashChart(recent)+'</div>'+
      '<div class="card card-pad"><div class="panel-title">固定支出结构（月）</div>'+costTable()+'</div></div>';

    html+='<div class="card card-pad mt16"><div class="panel-title">银行贷款</div>';
    if(!g.loans.length){
      html+='<div class="small muted">暂无贷款。贷款可以加速扩张，但每月要还本付息。</div>';
    } else {
      html+=g.loans.map(function(l){
        return '<div class="loan-row"><div><b>'+U.money(l.remain)+'</b><small>年息 '+(l.rate*100).toFixed(1)+'% · 剩余 '+l.left+' 期 · 月供 '+U.money(l.monthly)+'</small></div>'+
          '<button class="btn btn-sm" data-act="repay" data-id="'+l.id+'">提前结清</button></div>';
      }).join('');
    }
    html+='</div>';

    /* v5.0.0（#57）：年度财报 —— 月报只留 24 期，年报按自然年累计，不会随月报轮转丢掉 */
    var years=(g.finance&&g.finance.years)||[];
    html+='<div class="card card-pad mt16"><div class="panel-title">年度财报'+
      '<span class="tech-cat-d" style="margin-left:8px">月报改为右下角提示，不再弹窗打断</span></div>';
    if(!years.length){
      html+='<div class="small muted">还没有跨年数据。经营满一个自然年后，这里会按年汇总收入、支出与净利。</div>';
    } else {
      html+='<div class="tbl-scroll"><table class="route-table"><thead><tr>'+
        '<th>财年</th><th class="pl">结算月数</th><th class="pl">收入</th><th class="pl">支出</th><th class="pl">净利</th><th class="pl">利润率</th>'+
        '</tr></thead><tbody>'+years.slice().sort(function(a,b){return b.y-a.y;}).map(function(y){
          return '<tr><td><b>'+y.y+' 年</b></td><td class="pl">'+(y.months||0)+' 个月</td>'+
            '<td class="pl">'+U.money(y.rev)+'</td><td class="pl">'+U.money(y.cost)+'</td>'+
            '<td class="pl '+(y.profit>=0?'win':'loss')+'">'+U.money(y.profit)+'</td>'+
            '<td class="pl">'+(y.rev?Math.round(y.profit/y.rev*100)+'%':'—')+'</td></tr>';
        }).join('')+'</tbody></table></div>';
      var cy=years.filter(function(y){return y.y===U.yearOf(State.day());})[0];
      if(cy){
        html+='<div class="small muted" style="margin-top:8px">今年（'+cy.y+'）已结算 '+cy.months+' 个月：'+
          '收入 '+U.money(cy.rev)+'，支出 '+U.money(cy.cost)+'，净利 <b class="'+(cy.profit>=0?'win':'loss')+'">'+U.money(cy.profit)+'</b>。</div>';
      }
    }
    html+='</div>';
    body.innerHTML=html;
  };

  function cashChart(days){
    if(!days.length) return '<div class="empty" style="padding:24px">还没有经营数据，飞几个航班再来</div>';
    var w=520,h=150,padL=4,padR=4,padT=12,padB=16;
    var vals=days.map(function(d){return d.rev-d.cost;});
    var maxP=Math.max.apply(null,[0].concat(vals));
    var maxN=Math.min.apply(null,[0].concat(vals));
    var span=(maxP-maxN)||1;
    var usable=h-padT-padB;
    var zeroY=maxN<0?padT+(maxP/span)*usable:h-padB;
    var step=(w-padL-padR)/days.length;
    var bw=Math.max(3,Math.min(13,step-3));
    var bars=days.map(function(d,i){
      var v=d.rev-d.cost;
      var hgt=Math.max(1,Math.abs(v)/span*usable);
      var x=padL+i*step+(step-bw)/2;
      var y=v>=0?zeroY-hgt:zeroY;
      var col=v>=0?'#166F6B':'#C0453C';
      return '<rect x="'+x.toFixed(1)+'" y="'+y.toFixed(1)+'" width="'+bw.toFixed(1)+'" height="'+hgt.toFixed(1)+'" fill="'+col+'" opacity=".82" rx="1"/>';
    }).join('');
    var grid='';
    for(var gi=0;gi<=2;gi++){
      var gy=padT+usable*gi/2;
      grid+='<line x1="0" y1="'+gy+'" x2="'+w+'" y2="'+gy+'" stroke="#E3DED1" stroke-width="0.8" stroke-dasharray="2 3"/>';
    }
    return '<svg viewBox="0 0 '+w+' '+h+'" style="width:100%;height:150px;display:block">'+
      grid+'<line x1="0" y1="'+zeroY+'" x2="'+w+'" y2="'+zeroY+'" stroke="#C9C3B4" stroke-width="1"/>'+bars+'</svg>'+
      '<div class="row small muted" style="gap:14px;margin-top:8px"><span><i style="display:inline-block;width:8px;height:8px;background:#166F6B;margin-right:4px"></i>盈利日</span>'+
      '<span><i style="display:inline-block;width:8px;height:8px;background:#C0453C;margin-right:4px"></i>亏损日</span>'+
      '<span class="right">最高日 '+U.money(maxP)+'</span></div>';
  }

  function costTable(){
    var g=G();
    var rows=[
      ['飞机租金',State.monthlyLease()],
      ['检修预留',State.monthlyUpkeep()],
      ['人员薪酬',State.monthlyStaff()],
      ['总部与行政',State.monthlyHQ()],
      ['航线时刻',State.routeRent()],
      ['贷款利息',g.loans.reduce(function(s,l){return s+l.remain*l.rate/12;},0)]
    ];
    var total=rows.reduce(function(s,r){return s+r[1];},0);
    return '<table class="mini">'+rows.map(function(r){
      return '<tr><td class="lbl">'+r[0]+'</td><td>'+U.money(r[1])+'</td></tr>';
    }).join('')+'<tr><td class="lbl" style="font-weight:700;padding-top:9px">合计</td><td style="font-weight:700;padding-top:9px">'+U.money(total)+'</td></tr></table>';
  }

  UI.openLoan=function(){
    var g=G();
    var limit=Math.max(3000000,State.netWorth()*0.9);
    var opts=[];
    [[3000000,24],[8000000,36],[20000000,48],[50000000,60]].forEach(function(o){
      var of=State.loanOffer(o[0],o[1]);
      var ok=o[0]<=limit;
      opts.push('<div class="loan-row"><div><b>'+U.money(o[0])+'</b><small>'+o[1]+' 期 · 年息 '+(of.rate*100).toFixed(1)+'% · 月供 '+U.money(of.monthly)+'</small></div>'+
        '<button class="btn btn-sm '+(ok?'btn-primary':'')+'" data-act="loan-take" data-amt="'+o[0]+'" data-term="'+o[1]+'" '+(ok?'':'disabled')+'>'+(ok?'借款':'超授信')+'</button></div>');
    });
    UI.modal({title:'申请银行贷款',sub:'授信额度 '+U.money(limit)+' · 声望越高利率越低',
      body:opts.join('')+'<div class="small muted mt12">贷款会按月上账，本金逐期摊还。现金流断裂会导致声望下跌。</div>',
      footer:'<button class="btn btn-ghost" data-act="modal-close">关闭</button>'});
  };

  /* ================= 总部 ================= */
  UI.renderHQ=function(){
    var g=G();
    var body=document.getElementById('hq-body');
    document.getElementById('hq-act').innerHTML='<button class="btn btn-sm btn-primary" data-act="livery-edit">编辑涂装</button>';
    var hq=AIRPORT_BY_CODE[g.airline.hq];
    var demo=g.fleet.length?g.fleet[0].type:'C909';
    var big=g.fleet.filter(function(a){return a.mode==='own';})[0];
    if(big) demo=big.type;

    var html='<div class="fin-cols">'+
      '<div class="card" style="overflow:hidden">'+
        '<div class="lv-stage" style="border:none;border-radius:0;padding:14px 10px">'+
          '<div class="lv-badge">'+U.esc(g.airline.code)+' · '+U.esc(g.airline.callsign)+'</div>'+
          ACRender.render(demo,g.airline.livery)+
          '<div class="lv-caption">当前涂装 · '+acOf(demo).short+'</div>'+
        '</div>'+
        '<div class="card-pad">'+
          '<div class="row" style="justify-content:space-between;align-items:flex-start">'+
            '<div><div style="font-size:18px;font-weight:800">'+U.esc(g.airline.name)+'</div>'+
            '<div class="small muted">总部 '+hq.city+' · '+hq.name+'（'+hq.c+'）· 成立第 '+State.day()+' 天</div></div>'+
            '<div style="text-align:right"><div class="small muted">声望</div><div style="font-size:22px;font-weight:800;font-family:var(--f-num)">'+Math.round(g.rep)+'</div></div>'+
          '</div>'+
          '<div class="divider"></div>'+
          '<div class="row" style="gap:8px"><button class="btn btn-sm" data-act="rename">改名与代码</button>'+
          '<button class="btn btn-sm" data-act="livery-edit">换涂装</button></div>'+
        '</div>'+
      '</div>'+
      '<div class="card card-pad"><div class="panel-title">经营概览</div>'+
        '<table class="mini">'+
          '<tr><td class="lbl">净资产</td><td>'+U.money(State.netWorth())+'</td></tr>'+
          '<tr><td class="lbl">机队 / 航线</td><td>'+g.fleet.length+' / '+g.routes.length+'</td></tr>'+
          '<tr><td class="lbl">累计航班</td><td>'+g.stats.flights+'</td></tr>'+
          '<tr><td class="lbl">累计旅客</td><td>'+Math.round(g.stats.pax).toLocaleString()+'</td></tr>'+
          '<tr><td class="lbl">累计收入</td><td>'+U.money(g.stats.revenue)+'</td></tr>'+
          '<tr><td class="lbl">累计成本</td><td>'+U.money(g.stats.cost)+'</td></tr>'+
          '<tr><td class="lbl">总飞行里程</td><td>'+Math.round(g.stats.distance).toLocaleString()+' km</td></tr>'+
        '</table>'+
        '<div class="panel-title mt16">成就</div><div class="row" style="flex-wrap:wrap;gap:6px">'+
          State.ACH.map(function(a){
            var got=g.achievements.indexOf(a.id)>=0;
            return '<span class="tag '+(got?'gold':'')+'" title="'+U.esc(a.desc)+'" style="'+(got?'':'opacity:.45')+'">'+(got?'★ ':'☆ ')+a.name+'</span>';
          }).join('')+
        '</div>'+
      '</div>'+
    '</div>';

    body.innerHTML=html;
  };

  UI.openLivery=function(fromWizard,cb){
    var g=G();
    var box=UI.modal({title:'涂装设计室',sub:'所有机队将同步换装 · 可随时回来修改',wide:true,
      body:'<div class="livery-editor" id="lv-editor"></div>',
      footer:'<button class="btn btn-ghost" data-act="modal-close">取消</button>'+
        '<button class="btn btn-primary" id="lv-save">保存涂装</button>'});
    var ed=Livery.editor(box.querySelector('#lv-editor'),Livery.clone(g.airline.livery),{type:g.fleet[0]?g.fleet[0].type:'C909'});
    box.querySelector('#lv-save').onclick=function(){
      g.airline.livery=Livery.clone(ed.get());
      State.emit('livery');
      UI.closeModal();
      UI.toast('涂装已更新','全机队完成换装','good');
      if(cb) cb();
    };
  };

  UI.openRename=function(){
    var g=G();
    UI.modal({title:'航司信息',sub:'名称与代码会出现在机身和时刻表上',
      body:'<div class="form-rows">'+
        '<label class="field"><span>航空公司名称</span><input id="rn-name" maxlength="14" value="'+U.esc(g.airline.name)+'"></label>'+
        '<div class="field-row"><label class="field field-sm"><span>二字代码</span><input id="rn-code" maxlength="2" value="'+U.esc(g.airline.code)+'" style="text-transform:uppercase"></label>'+
        '<label class="field"><span>呼号</span><input id="rn-call" maxlength="12" value="'+U.esc(g.airline.callsign)+'" style="text-transform:uppercase"></label></div>'+
      '</div>',
      footer:'<button class="btn btn-ghost" data-act="modal-close">取消</button><button class="btn btn-primary" id="rn-ok">保存</button>'});
    document.getElementById('rn-ok').onclick=function(){
      var n=document.getElementById('rn-name').value.trim();
      var cc=(document.getElementById('rn-call').value||'').toUpperCase();
      if(!n){UI.toast('名称不能为空','','bad');return;}
      g.airline.name=n;
      g.airline.code=(document.getElementById('rn-code').value||'AL').toUpperCase();
      g.airline.callsign=cc||'AIRLINE';
      g.airline.livery.title=n;
      State.emit('rename');
      UI.closeModal();
      UI.toast('已更新','新的航司信息已生效','good');
    };
  };

  /* ================= 月度报告 ================= */
  UI.openMonthly=function(rep){
    var ok=rep.profit>=0;
    UI.modal({title:'第 '+rep.month+' 个月经营结算',sub:U.dateStr(rep.month*30,0),
      body:'<div class="report-hero"><div><small>本月净利</small><div class="big" style="color:'+(ok?'#2F7D53':'#C0453C')+'">'+U.money(rep.profit)+'</div></div>'+
        '<div style="margin-left:auto;text-align:right"><small>现金余额</small><div style="font-size:18px;font-weight:700;font-family:var(--f-num)">'+U.money(rep.cash)+'</div></div></div>'+
        '<div class="report-cols"><table class="mini">'+
          '<tr><td class="lbl">营业收入</td><td>'+U.money(rep.rev)+'</td></tr>'+
          '<tr><td class="lbl">营业成本</td><td>'+U.money(rep.cost)+'</td></tr>'+
          '<tr><td class="lbl">机队规模</td><td>'+rep.fleet+' 架</td></tr>'+
        '</table><table class="mini">'+
          '<tr><td class="lbl">航线数量</td><td>'+rep.routes+'</td></tr>'+
          '<tr><td class="lbl">累计旅客</td><td>'+rep.pax.toLocaleString()+'</td></tr>'+
          '<tr><td class="lbl">声望</td><td>'+Math.round(rep.rep)+'</td></tr>'+
        '</table></div>',
      footer:'<button class="btn btn-primary" data-act="modal-close">继续经营</button>'});
  };

  /* ================= 机场 / 飞机面板（地图） ================= */
  var panelTimer=null;
  function setPanelTimer(fn){
    if(panelTimer){clearInterval(panelTimer);panelTimer=null;}
    if(fn) panelTimer=setInterval(fn,1000);
  }

  UI.openAirportPanel=function(code){
    setPanelTimer(null);
    UI._lastPlane=null;
    if(window.MapView&&MapView.closeDock) MapView.closeDock();
    var g=G();
    var a=AIRPORT_BY_CODE[code];
    if(!a) return;
    var panel=document.getElementById('map-panel');
    var isBase=State.baseOf(code);
    var isHQ=g.airline.hq===code;
    var routes=g.routes.filter(function(r){return r.from===code||r.to===code;});
    var slots=g.slots[code]||0, used=g.routes.filter(function(r){return r.from===code;}).length;
    var best=0;g.fleet.forEach(function(x){best=Math.max(best,acOf(x.type).range);});
    var reach=AIRPORTS.filter(function(x){return x.c!==code&&U.dist(a,x)<=best;}).length;

    panel.innerHTML='<button class="mp-close" data-act="panel-close">×</button>'+
      '<div class="mp-code">'+a.c+'</div><div class="mp-name">'+U.esc(U.apName(a))+'</div>'+
      '<div class="mp-city">'+U.esc(a.country)+' · '+REGION_NAME[a.r]+' · '+a.cls+' · '+(a.t===1?'国际枢纽':a.t===2?'干线机场':'支线机场')+'</div>'+
      '<div class="mp-rows">'+
        '<div class="mp-row"><span>年旅客量</span><b>'+a.pax+' 百万</b></div>'+
        '<div class="mp-row"><span>我的时刻</span><b>'+used+' / '+slots+'</b></div>'+
        '<div class="mp-row"><span>我的航线</span><b>'+routes.length+' 条</b></div>'+
        '<div class="mp-row"><span>机队可达</span><b>'+reach+' 个机场</b></div>'+
      '</div>'+
      (isHQ?'<div class="tag gold mt12">总部所在地</div>':isBase?'<div class="tag info mt12">我的基地</div>':'')+
      '<div class="mp-acts">'+
        (isBase&&State.slotFree(code)?'<button class="btn btn-sm btn-primary" data-act="route-picker" data-from="'+code+'" data-kind="'+(routeKind==='cargo'?'cargo':'pax')+'">开通'+(routeKind==='cargo'?'货运':'')+'航线</button>':'')+
        (isBase&&!State.slotFree(code)?'<button class="btn btn-sm" data-act="buy-slot" data-code="'+code+'">购买时刻 '+U.money(State.slotPrice(code))+'</button>':'')+
        (!isBase?'<button class="btn btn-sm" data-act="buy-slot" data-code="'+code+'">设为基地 '+U.money(State.slotPrice(code))+'</button>':'')+
      '</div>'+
      (isBase&&!State.slotFree(code)
        ? '<div class="small muted mp-slot-hint">这个基地的 '+slots+' 个时刻都排满了。买 1 个新时刻，就能继续从 '+code+' 开通航线。</div>'
        : '')+
      (routes.length?'<div class="mp-sub">本站航线</div>'+routes.slice(0,6).map(function(r){
        var other=r.from===code?r.to:r.from;
        return '<div class="mp-aircraft"><b>'+other+'</b><small>'+r.dist.toLocaleString()+' km · '+(r.aircraft.length?r.aircraft.length+' 架':'未指派')+'</small></div>';
      }).join(''):'');
    panel.classList.remove('hidden');
  };
  /* ---------- 点击地图飞机：飞行计划卡 ---------- */
  function durTxt(h){
    var m=Math.max(0,Math.round(h*60));
    if(m<60) return m+' 分钟';
    return Math.floor(m/60)+' 小时 '+(m%60?m%60+' 分':'整');
  }

  UI.openPlane=function(uid){
    var panel=document.getElementById('map-panel');
    if(!State.fleetById(uid)) return;
    if(window.MapView&&MapView.closeDock) MapView.closeDock();
    UI._lastPlane=uid;

    function paint(){
      var g=G(),a=State.fleetById(uid);
      if(!a){setPanelTimer(null);return;}
      var t=AC_BY_ID[a.type];
      var f=a.flight;
      var r=f?State.routeById(f.routeId):(a.routeId?State.routeById(a.routeId):null);
      var live=a.status==='flying'&&f;

      var fromC,toC;
      if(live){ fromC=f.dir==='return'?r.to:r.from; toC=f.dir==='return'?r.from:r.to; }
      else if(r){ fromC=r.from; toC=r.to; }

      var stTag,stTxt;
      if(a.status==='flying'){stTag='info';stTxt='空中巡航';}
      else if(a.status==='maint'){stTag='warn';stTxt='停场检修';}
      else if(r){stTag='ok';stTxt='过站待命';}
      else {stTag='';stTxt='闲置·未指派';}

      var flightNo=g.airline.code+(100+parseInt(String(uid).replace(/\D/g,''),10));
      var pct=0;
      if(live) pct=U.clamp((g.hour-f.dep)/Math.max(0.01,f.arr-f.dep),0,1);

      function kv(k,v){return '<div><span>'+k+'</span><b>'+v+'</b></div>';}

      var rows='<div class="mp-kv">'+
        kv('机号',U.esc(uid))+kv('机况',Math.round(a.cond)+'%')+
        kv('累计飞行',Math.round(a.hours)+' h')+kv('起落循环',a.cycles+' 次')+
      '</div>';

      var plan='';
      if(live){
        var A=AIRPORT_BY_CODE[fromC],B=AIRPORT_BY_CODE[toC];
        plan='<div class="mp-sub">本次飞行计划</div>'+
          '<div class="mp-od"><b>'+fromC+'</b><span>'+U.esc(U.apLabel(A))+'</span><i>→</i><b>'+toC+'</b><span>'+U.esc(U.apLabel(B))+'</span></div>'+
          '<div class="mp-kv">'+
            kv('起飞',U.clockStr(f.dep%24))+kv('预计落地',U.clockStr(f.arr%24))+
            kv('航段距离',f.dist.toLocaleString()+' km')+kv('计划轮挡',durTxt(f.block))+
            kv(t.seats?'载客':'载货',t.seats?(f.pax+' 人 · '+Math.round(f.lf*100)+'%'):(f.cargo+' t'))+
            kv('本段收入',U.money(f.rev))+
          '</div>'+
          '<div class="mp-prog"><i style="width:'+Math.round(pct*100)+'%"></i></div>'+
          '<div class="mp-prog-t"><span>航路进度 '+Math.round(pct*100)+'%</span><span>'+durTxt(Math.max(0,f.arr-g.hour))+' 后落地</span></div>';
      } else if(a.status==='maint'){
        plan='<div class="mp-sub">维修计划</div>'+
          '<div class="mp-kv">'+
            kv('预计出厂',Math.max(1,Math.ceil(a.maintEnd-g.hour))+' 小时后')+
            kv('停场原因','定检 / 机况恢复')+
          '</div>';
      } else {
        plan='<div class="mp-sub">待命计划</div>'+
          '<div class="mp-kv">'+
            kv('下一班起飞',(r&&a.nextDep!=null?U.clockStr(a.nextDep%24)+' · '+(a.nextDep>g.hour?durTxt(a.nextDep-g.hour):'待调度'):'尚未排班'))+
            kv('今日已飞',(a.depCount||0)+' 班')+
          '</div>';
      }

      var acts='';
      if(live&&r) acts+='<button class="btn btn-sm" data-act="route-detail" data-id="'+r.id+'">查看航线</button>';
      /* v4.0.6：不管在飞、待命还是检修，都能直接进去飞 */
      acts+='<button class="btn btn-sm btn-primary" data-act="fly-open" data-uid="'+uid+'" data-route="'+(a.routeId||'')+'">'+
        (live?'接管降落':'手动降落')+'</button>';
      acts+='<button class="btn btn-sm" data-act="fly-open" data-mode="full" data-uid="'+uid+'" data-route="'+(a.routeId||'')+'">全程飞行</button>';
      if(!r) acts+='<button class="btn btn-sm" data-act="assign-open" data-uid="'+uid+'">指派航线</button>';
      acts+='<button class="btn btn-sm" data-act="plane-fleet" data-uid="'+uid+'">在机队中查看</button>';

      panel.innerHTML='<button class="mp-close" data-act="panel-close">×</button>'+
        '<div class="mp-flight">'+U.esc(flightNo)+' <span class="tag '+stTag+'">'+stTxt+'</span></div>'+
        '<div class="mp-name">'+U.esc(t.short)+' · '+U.esc(uid)+'</div>'+
        '<div class="mp-city">'+U.esc(g.airline.name)+'（'+U.esc(g.airline.code)+'）</div>'+
        '<div class="mp-art">'+ACRender.render(a.type,lv())+'</div>'+
        rows+
        plan+
        '<div class="mp-acts">'+acts+'</div>';
      panel.classList.remove('hidden');
    }

    paint();
    setPanelTimer(function(){
      var vm=document.getElementById('view-map');
      if(panel.classList.contains('hidden')||(vm&&vm.classList.contains('hidden'))){setPanelTimer(null);return;}
      paint();
    });
  };

  UI.closePanel=function(){
    setPanelTimer(null);
    document.getElementById('map-panel').classList.add('hidden');
    if(window.MapView&&MapView.openDock) MapView.openDock();
  };

  /* ================= 手动降落 ================= */

  UI.renderFly=function(){
    var g=G(),st=g.stats;
    var body=document.getElementById('fly-body');
    var lvl=window.Pass?Pass.level():1;
    var best=(st.bestRate==null)?null:(+st.bestRate).toFixed(1);
    document.getElementById('fly-act').innerHTML='<span class="small muted">手动降落 '+(st.manual||0)+' 次 · 最佳接地 '+(best?best+' m/s':'—')+' · 通行证 Lv.'+lvl+'</span>';

    var flying=g.fleet.filter(function(a){return a.status==='flying';});
    var idle=g.fleet.filter(function(a){return a.status!=='flying'&&a.status!=='maint';});

    var html='<div class="kpis">'+
      '<div class="kpi"><span>可接管航班</span><b>'+flying.length+'</b><i>空中 · 随时抢下来自己落</i></div>'+
      '<div class="kpi"><span>待命机队</span><b>'+idle.length+'</b><i>可以练进近</i></div>'+
      '<div class="kpi"><span>手动降落</span><b>'+(st.manual||0)+'</b><i>每班一次考核</i></div>'+
      '<div class="kpi"><span>最佳接地</span><b>'+(best||'—')+'</b><i>'+(best?'m/s · 越轻越好':'还没有记录')+'</i></div>'+
      '</div>';

    html+='<div class="fly-brief"><div class="fly-brief-t">落地手册</div>'+
      '<div class="fly-brief-g">'+
        '<div><b>↑ / ↓</b><span>俯仰 · 控制下沉率与拉平</span></div>'+
        '<div><b>← / →</b><span>油门 · 控制进近速度</span></div>'+
        '<div><b>PAPI</b><span>两白两红＝正好在下滑道</span></div>'+
        '<div><b>接地</b><span>1.2 m/s 以内算完美，注意别冲出去</span></div>'+
        '<div><b>全程飞行</b><span>推满油门 → Vr 抬轮 → 收轮爬升 → 巡航 → 下降 → 进近，巡航可跳过；任何状态的飞机都能飞</span></div>'+
      '</div></div>';

    /* 天气 / 难度 */
    var wxList=(window.MG&&MG.WX)?MG.WX:[];
    if(wxList.length){
      html+='<div class="wx-row">'+wxList.map(function(w,i){
        return '<button class="wx-card'+(i===MG.wxIndex?' on':'')+'" data-act="wx-pick" data-i="'+i+'">'+
          '<div class="wx-hd"><b>'+w.name+'</b><span>得分 ×'+w.mult.toFixed(2)+'</span></div>'+
          '<div class="wx-desc">'+w.desc+'</div></button>';
      }).join('')+'</div>';
    }

    if(!g.fleet.length){
      body.innerHTML=html+'<div class="empty"><b>还没有飞机可以落</b><p>先去购机市场租一架支线客机，再回来练进近。</p>'+
        '<button class="btn btn-primary" data-act="view" data-view="market">去购机</button></div>';
      return;
    }

    html+='<div class="fly-grid">'+g.fleet.map(function(a){return flyCard(a);}).join('')+'</div>';
    html+='<div class="rank-teaser"><div><b>全服同业榜</b>'+
      '<span class="small muted">落地评分 · 航司声望 · 净资产，和别的玩家比一比</span></div>'+
      '<button class="btn btn-sm" data-act="view" data-view="peers">去看排行</button></div>';
    body.innerHTML=html;
  };

  function flyCard(a){
    var t=AC_BY_ID[a.type];
    var r=a.routeId?State.routeById(a.routeId):null;
    var flying=a.status==='flying';
    var maint=a.status==='maint';
    var tag=flying?'<span class="tag info">空中 · 可接管</span>':
      maint?'<span class="tag warn">检修</span>':
      r?'<span class="tag ok">待命</span>':'<span class="tag">本场</span>';
    var dest=r?(' ⇄ '+r.to):'';
    return '<div class="fly-card">'+
      '<div class="ac-art">'+ACRender.render(a.type,lv())+'<div class="ac-cond">'+a.uid+' · 机况 '+Math.round(a.cond)+'%</div></div>'+
      '<div class="ac-body">'+
        '<div class="ac-top"><div><div class="ac-name">'+U.esc(t.short)+'</div>'+
          '<div class="ac-sub">'+(r?r.from+dest+' · '+r.dist.toLocaleString()+' km':'未指派航线 · 训练空域')+'</div></div>'+tag+'</div>'+
        '<div class="ac-spec">'+
          '<div>座位<b>'+(t.seats||(t.payload+'t'))+'</b></div>'+
          '<div>航程<b>'+t.range.toLocaleString()+'</b></div>'+
          '<div>'+(flying?'本段收入':'单次奖金上限')+'<b>'+(flying&&a.flight?U.money(a.flight.rev):U.money(Math.round(t.lease*0.45)))+'</b></div>'+
        '</div>'+
        '<div class="ac-acts">'+
          '<button class="btn btn-sm '+(flying?'btn-primary':'')+'" data-act="fly-open" data-uid="'+a.uid+'" data-route="'+(a.routeId||'')+'">'+
            (flying?'接管降落':'训练进近')+'</button>'+
          /* v4.0.6：全程飞行不再挑状态，空中/检修中也能飞 */
          '<button class="btn btn-sm" data-act="fly-open" data-mode="full" data-uid="'+a.uid+'" data-route="'+(a.routeId||'')+'">全程飞行</button>'+
        '</div>'+
      '</div></div>';
  }

  /* ================= 同业 / 好友 / 排行榜 ================= */
  var rankBoard=1, rankPeriod='week', peerTab='rank';
  var peerResults=[], rankLimit=500, rankSubmitAt=0;

  function ttTag(name,tone){
    if(!name) return '';
    return '<span class="tt '+(window.Profile?Profile.toneClass(tone):'tt-plain')+'">'+U.esc(name)+'</span>';
  }
  function brandBox(t,l,k,sz){
    sz=sz||30;
    return '<span class="rk-brand" style="background:'+U.esc(t||'#102A45')+';width:'+sz+'px;height:'+sz+'px">'+
      ACRender.mark(l||'wing',k||'#fff',Math.round(sz*0.56))+'</span>';
  }
  function avaBox(face,name,sz){
    sz=sz||22;
    if(face) return '<img class="ava" src="'+U.esc(face)+'" alt="" referrerpolicy="no-referrer" style="width:'+sz+'px;height:'+sz+'px">';
    return '<span class="ava" style="width:'+sz+'px;height:'+sz+'px">'+U.esc(String(name||'?').slice(0,1))+'</span>';
  }

  UI.renderPeers=function(){
    var g=G();
    var body=document.getElementById('peers-body');
    if(!body) return;
    var friends=Social.list();
    var card=Social.card();
    var hasRank=!!(window.Toy&&Toy.hasRank());
    var me=Profile.current(g);
    var banned=Profile.isBanned();
    var rankTxt='—';
    var cached=Social.rankCache();
    var mine=cached.filter(function(x){return x.uid===Profile.uid();})[0];
    if(mine&&mine.rank) rankTxt='#'+mine.rank;

    document.getElementById('peers-act').innerHTML=
      '<span class="small muted">'+(hasRank?'全服排行榜已连接':'端外演练 · 排行榜需在 B 站内打开')+'</span>';

    var html='';

    if(banned){
      html+='<div class="ban-banner"><b>账号已被作者限制</b><span>'+
        U.esc((banned.why||'违反社区规则'))+' · 限制期间无法上榜与发送好友申请，经营不受影响。'+
        '如有疑问请联系作者。</span></div>';
    }

    html+='<div class="kpis">'+
      '<div class="kpi"><span>好友</span><b>'+friends.length+'</b><i>最多 60 位 · 名次随榜单更新</i></div>'+
      '<div class="kpi"><span>当前称号</span><b style="font-size:16px">'+(me?U.esc(me.name):'—')+'</b><i>解锁成就自动获得</i></div>'+
      '<div class="kpi"><span>全服名次</span><b>'+rankTxt+'</b><i>按上一次拉取的榜单</i></div>'+
      '<div class="kpi"><span>我的净资产</span><b>'+U.money(State.netWorth())+'</b><i>同业对比的主指标</i></div>'+
      '</div>';

    /* ---------- 我的名片 ---------- */
    html+='<div class="card card-pad me-card">'+
      '<div class="me-row">'+
        brandBox(card.t,card.l,card.k,46)+
        '<div class="me-id">'+
          '<div class="me-name">'+U.esc(card.n)+' '+ttTag(card.ti,card.tt)+'</div>'+
          '<div class="me-sub">'+avaBox(card.bf,card.bn||Profile.name(),20)+
            '<span>'+U.esc(card.bn||Profile.name())+'</span>'+
            '<i>·</i><span>'+U.esc(card.c)+'</span>'+
            '<i>·</i><span>第 '+card.d+' 天</span>'+
            '<i>·</i><span>'+U.money(card.w)+'</span>'+
          '</div>'+
        '</div>'+
        '<div class="me-acts">'+
          '<button class="btn btn-sm" data-act="peer-code">我的名片码</button>'+
          '<button class="btn btn-sm" data-act="peer-share">分享</button>'+
        '</div>'+
      '</div>'+
      '<div class="tt-pick">'+
        '<div class="tt-pick-hd"><b>展示称号</b><span class="small muted">解锁成就后自动获得，点选一个展示</span></div>'+
        '<div class="tt-chips">'+titleChips(g)+'</div>'+
        (me&&me.granted?'<div class="tt-granted">🎖 作者授予：'+ttTag(me.name,me.tone)+
          ' <button class="btn btn-xs" data-act="peer-redeem">更换授权码</button></div>':'')+
        '<div class="tt-pick-ft"><button class="btn btn-xs" data-act="peer-redeem">输入作者指令码</button>'+
          '<span class="small muted" style="margin-left:8px">作者授称号时给你一段码，粘进去即生效</span></div>'+
      '</div>'+
    '</div>';

    /* ---------- 标签页 ---------- */
    var aucN=(window.Capital?Capital.listings().length:0);
    html+='<div class="peer-tabs">'+
      '<button data-act="peer-tab" data-tab="rank" class="'+(peerTab==='rank'?'on':'')+'">全服排行榜</button>'+
      '<button data-act="peer-tab" data-tab="friends" class="'+(peerTab==='friends'?'on':'')+'">好友</button>'+
      '<button data-act="peer-tab" data-tab="rivals" class="'+(peerTab==='rivals'?'on':'')+'">竞争航司</button>'+
      '<button data-act="peer-tab" data-tab="invest" class="'+(peerTab==='invest'?'on':'')+'">投资广场</button>'+
      '<button data-act="peer-tab" data-tab="subauc" class="'+(peerTab==='subauc'?'on':'')+'">子公司拍卖'+
        (aucN?(' <i>'+aucN+'</i>'):'')+'</button>'+
      (Profile.isAuthor()?'<button data-act="author-open" class="auth">作者控制台</button>':'')+
    '</div>';

    if(peerTab==='rank'){
      html+='<div class="card card-pad peer-rank">'+
        '<div class="panel-title row" style="justify-content:space-between;flex-wrap:wrap;gap:8px">'+
          '<span>全服同业榜 <i class="rank-cap">前 '+rankLimit+' 名</i></span>'+
          '<span class="seg" id="rank-tabs">'+
            '<button data-act="rank-tab" data-board="1" class="'+(rankBoard===1?'on':'')+'">落地评分</button>'+
            '<button data-act="rank-tab" data-board="2" class="'+(rankBoard===2?'on':'')+'">航司声望</button>'+
            '<button data-act="rank-tab" data-board="3" class="'+(rankBoard===3?'on':'')+'">净资产</button>'+
          '</span>'+
        '</div>'+
        '<div class="row small muted" style="gap:10px;margin:2px 0 8px">'+
          '<span class="seg seg-sm">'+
            '<button data-act="rank-period" data-p="week" class="'+(rankPeriod==='week'?'on':'')+'">本周</button>'+
            '<button data-act="rank-period" data-p="all" class="'+(rankPeriod==='all'?'on':'')+'">总榜</button>'+
          '</span>'+
          '<span>'+(rankBoard===1?'按单次落地得分':rankBoard===2?'按航司声望':'按净资产（万元）')+'</span>'+
          '<span style="margin-left:auto">点行尾 + 直接加好友</span>'+
        '</div>'+
        '<div class="rank-body" id="rank-body"><div class="rank-empty">读取中…</div></div>'+
      '</div>';
    }else if(peerTab==='rivals'){
      html+=rivalsPane(g);
    }else if(peerTab==='invest'){
      html+=investPane(g);
    }else if(peerTab==='subauc'){
      html+=subAucPane(g);
    }else{
      html+=friendsPane(g,friends);
    }

    body.innerHTML=html;
    if(peerTab==='rank') UI.loadRank(rankBoard);

    /* 打开同业页时顺手把自己的资料推上榜，保证别人看到的是最新航司 */
    if(hasRank&&Date.now()-rankSubmitAt>60000&&!banned){
      rankSubmitAt=Date.now();
      Social.submitProfile();
    }
  };

  /* ---------- 竞争航司（v4.0 #15） ---------- */
  function rivalsPane(g){
    if(!window.Rivals) return '<div class="empty">竞争航司模块未加载</div>';
    var list=Rivals.all();
    var con=Rivals.contested();
    var avg=con.length?con.reduce(function(s,x){return s+x.mul;},0)/con.length:1;
    var html='<div class="kpis">'+
      '<div class="kpi"><span>竞争对手</span><b>'+list.length+'</b><i>每天自行扩张航线网络</i></div>'+
      '<div class="kpi"><span>被抢航线</span><b class="'+(con.length?'loss':'')+'">'+con.length+'</b><i>/ '+g.routes.length+' 条</i></div>'+
      '<div class="kpi"><span>平均客流系数</span><b>'+(avg*100).toFixed(0)+'%</b><i>同城对飞会被分走客流</i></div>'+
      '<div class="kpi"><span>最强对手</span><b style="font-size:15px">'+
        U.esc((list.slice().sort(function(a,b){return Rivals.valueOf(b)-Rivals.valueOf(a);})[0]||{}).name||'—')+'</b><i>按机队与网络估值</i></div>'+
      '</div>';

    if(con.length){
      html+='<div class="card card-pad mt14"><div class="panel-title">正在被抢的航线</div>'+
        '<div class="rv-con">'+con.slice(0,8).map(function(x){
          var r=x.route;
          return '<div class="rv-con-row"><b>'+r.from+' ⇄ '+r.to+'</b>'+
            '<span class="small muted">'+U.esc(x.who.join('、')||'同行')+'</span>'+
            '<em class="'+(x.mul<0.8?'loss':'')+'">客流 '+(x.mul*100).toFixed(0)+'%</em></div>';
        }).join('')+'</div></div>';
    }

    html+='<div class="rv-grid">'+list.map(function(rv){
      var val=Rivals.valueOf(rv), prof=Rivals.dayProfit(rv);
      var mine=g.routes.filter(function(r){
        return rv.routes.some(function(x){
          var a=[x.from,x.to].sort().join(''),b=[r.from,r.to].sort().join('');
          return a===b;
        });
      }).length;
      return '<div class="rv-card">'+
        '<div class="rv-art">'+ACRender.render((rv.fleet[0]||{}).type||'A320ceo',(rv.livery||Livery.base()))+'</div>'+
        '<div class="rv-body">'+
          '<div class="rv-hd"><b>'+U.esc(rv.name)+'</b><span class="tag">'+U.esc(rv.code)+'</span>'+
            (mine?'<span class="tag gold">对飞 '+mine+'</span>':'')+'</div>'+
          '<div class="small muted">基地 '+U.esc(rv.hq)+' · 声望 '+Math.round(rv.rep)+
            ' · '+rv.routes.length+' 条航线 · '+rv.fleet.reduce(function(a,f){return a+(f.n||1);},0)+' 架飞机</div>'+
          '<div class="rv-spec"><div>估值<b>'+U.money(val)+'</b></div><div>日利润<b>'+U.money(prof)+'</b></div></div>'+
          '<button class="btn btn-sm" data-act="cap-invest" data-id="rv:'+rv.id+'">投资这家</button>'+
        '</div></div>';
    }).join('')+'</div>';
    return html;
  }

  /* ---------- 投资广场（v4.0 #6） ---------- */
  function investPane(g){
    if(!window.Capital) return '<div class="empty">资本市场模块未加载</div>';
    var c=Capital.normalize(g);
    var inc=Capital.income();
    var t=Capital.targets();
    var html='<div class="kpis">'+
      '<div class="kpi"><span>持股公司</span><b>'+c.inv.length+'</b><i>最多 30% / 家</i></div>'+
      '<div class="kpi"><span>日分红收入</span><b class="win">'+U.money(inc.in)+'</b><i>按持股比例每日到账</i></div>'+
      '<div class="kpi"><span>对外分红支出</span><b class="'+(inc.out?'loss':'')+'">'+U.money(inc.out)+'</b><i>你出让的股权</i></div>'+
      '<div class="kpi"><span>我的估值</span><b>'+U.money(Capital.myValue())+'</b><i>净资产口径</i></div>'+
      '</div>';

    /* 我的持仓 */
    html+='<div class="card card-pad mt14"><div class="panel-title">我的持仓</div>'+
      (c.inv.length? '<div class="iv-list">'+c.inv.map(function(x){
        var tgt=t.filter(function(y){return y.id===x.id;})[0];
        return '<div class="iv-row"><div><b>'+U.esc(x.name)+'</b>'+
          '<span class="small muted"> 持股 '+(x.stake*100).toFixed(1)+'% · 投入 '+U.money(x.amount)+'</span>'+
          '<div class="small muted">日分红 <b class="win">'+U.money((x.perDay||0)*x.stake)+'</b> · 累计已收 '+U.money(x.paid)+
            (tgt?' · 当前估值 '+U.money(tgt.value):' · 该公司已不在市场')+'</div></div>'+
          '<button class="btn btn-sm" data-act="cap-redeem" data-id="'+x.id+'">退出（回收 92%）</button></div>';
      }).join('')+'</div>'
      : '<div class="empty" style="padding:18px 10px">还没有持股。挑一家看好的公司投点钱，每天按比例分红。</div>')+
    '</div>';

    /* 出让股权 */
    html+='<div class="card card-pad mt14"><div class="panel-title">接受投资 <span class="small muted">一次性拿现金，之后按比例分出利润</span></div>'+
      (c.in
        ? '<div class="iv-row"><div><b>外部持股 '+(c.in.share*100).toFixed(1)+'%</b>'+
            '<div class="small muted">已融资 '+U.money(c.in.amount)+' · 累计分出 '+U.money(c.in.paid)+' · 每日分出约 '+U.money(inc.out)+'</div></div>'+
            '<button class="btn btn-sm" data-act="cap-buyback">按 112% 回购</button></div>'
        : '<div class="iv-offer">'+[
            {s:0.05,t:'保守'},{s:0.12,t:'进取'},{s:0.25,t:'激进（上限）'}
          ].map(function(o){
            var cash=Math.round(Capital.myValue()*o.s*0.95);
            return '<button class="btn" data-act="cap-accept" data-share="'+o.s+'">出让 '+(o.s*100)+'% · 拿 '+U.money(cash)+
              '<small style="display:block;font-weight:400;opacity:.75">'+o.t+'</small></button>';
          }).join('')+'</div>')+
    '</div>';

    /* 可投对象 */
    html+='<div class="card card-pad mt14"><div class="panel-title">可投资的公司 <span class="small muted">起投 1% 股权</span></div>'+
      '<div class="iv-grid">'+t.map(function(x){
        var min=Math.max(500000,Math.round(x.value*0.01));
        var hold=x.holding?x.holding.stake:0;
        return '<div class="iv-card'+(hold?' held':'')+'">'+
          '<div class="iv-hd"><b>'+U.esc(x.name)+'</b>'+
            '<span class="tag '+(x.kind==='ai'?'':'info')+'">'+(x.kind==='ai'?'竞争对手':'同行玩家')+'</span></div>'+
          '<div class="small muted">'+(x.hq?('基地 '+U.esc(x.hq)+' · '):'')+x.routes+' 条航线'+
            (x.fleet?(' · '+x.fleet+' 架飞机'):'')+'</div>'+
          '<div class="iv-spec"><div>估值<b>'+U.money(x.value)+'</b></div>'+
            '<div>日利润<b>'+U.money(x.perDay)+'</b></div>'+
            '<div>起投<b>'+U.money(min)+'</b></div></div>'+
          (hold?'<div class="small win">已持有 '+(hold*100).toFixed(1)+'% · 日分红 '+U.money(x.perDay*hold)+'</div>':'')+
          '<button class="btn btn-sm'+(hold>=Capital.MAX_STAKE-1e-6?' btn-wait':'')+'" data-act="cap-invest" data-id="'+U.esc(x.id)+'"'+
            ' data-name="'+U.esc(x.name)+'" data-value="'+x.value+'" data-perday="'+x.perDay+'" data-kind="'+x.kind+'"'+
            ' data-routes="'+x.routes+'"'+
            (hold>=Capital.MAX_STAKE-1e-6?' disabled':'')+'>'+(hold?'追加投资':'投资')+'</button>'+
        '</div>';
      }).join('')+'</div></div>';
    return html;
  }

  /* ---------- 子公司拍卖行（v4.0 #7） ---------- */
  function subAucPane(g){
    if(!window.Capital) return '<div class="empty">资本市场模块未加载</div>';
    var c=Capital.normalize(g);
    var ls=Capital.listings();
    var room=Capital.room();
    var hist=Capital.history();
    function left(h){ var v=Math.max(0,h-(g.hour||0)); return v>=24?(Math.floor(v/24)+' 天 '+(Math.round(v%24))+' 小时'):(Math.round(v)+' 小时'); }

    var html='<div class="kpis">'+
      '<div class="kpi"><span>子公司栏位</span><b class="'+(room<=0?'loss':'')+'">'+(g.subs.length)+' / '+Company.MAX+'</b><i>'+(room>0?('还能容纳 '+room+' 家'):'栏位已满，无法竞拍')+'</i></div>'+
      '<div class="kpi"><span>在拍项目</span><b>'+ls.length+'</b><i>每周上新，48 小时结拍</i></div>'+
      '<div class="kpi"><span>我的挂牌</span><b>'+(c.mine?'1':'0')+'</b><i>成交收 3% 佣金</i></div>'+
      '<div class="kpi"><span>历史成交</span><b>'+hist.length+'</b><i>买 / 卖都记在这里</i></div>'+
      '</div>';

    if(room<=0){
      html+='<div class="au-warn"><b>子公司栏位已满</b><span>最多 '+Company.MAX+' 家。想竞拍请先出售或放弃一家子公司。</span></div>';
    }

    /* 我的挂牌 */
    if(c.mine){
      var m=c.mine;
      var pct=Math.min(100,Math.round((m.bid/Math.max(1,m.ask))*100));
      html+='<div class="card card-pad mt14"><div class="panel-title">我的挂牌</div>'+
        '<div class="au-mine">'+
          '<div class="au-mine-hd"><b>'+U.esc(m.name)+'</b><span class="tag gold">拍卖中</span>'+
            '<span class="small muted right">剩余 '+left(m.ends)+'</span></div>'+
          '<div class="au-prog"><i style="width:'+pct+'%"></i></div>'+
          '<div class="au-price"><div>要价<b>'+U.money(m.ask)+'</b></div>'+
            '<div>最高出价<b>'+U.money(m.bid)+'</b><small>'+(m.bid?'差 '+U.money(Math.max(0,m.ask-m.bid)):'还没人出价')+'</small></div>'+
            '<div>出价次数<b>'+(m.bids||0)+'</b><small>达到要价 98% 即成交</small></div>'+
            '<div>估值<b>'+U.money(m.fair||0)+'</b><small>同行最高出到估值的 1.22 倍</small></div></div>'+
          (m.bid?'':'<button class="btn btn-sm" data-act="sub-cancel">撤下挂牌</button>')+
        '</div></div>';
    }else{
      var sellable=[];
      g.subs.forEach(function(s,i){
        sellable.push({op:i+1,s:s,val:Company.valueOf(i+1)});
      });
      html+='<div class="card card-pad mt14"><div class="panel-title">出售我的子公司 <span class="small muted">挂 48 小时，成交后整家公司（含机队与航线）转给买家</span></div>'+
        (sellable.length
          ? '<div class="iv-offer">'+sellable.map(function(x){
              return '<button class="btn" data-act="sub-list" data-op="'+x.op+'">'+
                U.esc(x.s.name)+' <small style="display:block;font-weight:400;opacity:.75">估值 '+U.money(x.val)+'</small></button>';
            }).join('')+'</div>'
          : '<div class="empty" style="padding:16px 10px">还没有子公司。先在「集团」里设立或收购一家。</div>')+
      '</div>';
    }

    html+='<div class="au-grid">'+ls.map(function(l){
      var fv=Capital.fairValue(l);
      var hot=l.cur>=l.ask*0.9;
      return '<div class="au-card'+(hot?' hot':'')+'">'+
        '<div class="au-art">'+ACRender.render((l.fleet[0]||{}).type||'B738',(l.livery||Livery.base()))+'</div>'+
        '<div class="au-body">'+
          '<div class="au-hd"><b>'+U.esc(l.name)+'</b><span class="tag">'+U.esc(l.code)+'</span></div>'+
          '<div class="au-meta">基地 <b>'+U.esc(l.hq)+'</b> · 声望 '+l.rep+'<br>'+
            '机队 '+l.fleet.map(function(f){return (AC_BY_ID[f.type]||{}).short+'×'+f.n;}).join(' / ')+
            '<br>航线 '+l.routes+' 条 · 估值 <b>'+U.money(fv)+'</b></div>'+
          '<div class="au-price"><div>当前价<b>'+U.money(l.cur)+'</b><small>'+(l.top==='you'?'你领先':l.top==='ai'?'同行领先':'暂无出价')+'</small></div>'+
            '<div>一口价<b>'+U.money(Math.round(l.ask*1.08))+'</b><small>剩余 '+left(l.ends)+'</small></div></div>'+
          '<div class="au-btns">'+
            '<button class="btn btn-sm'+(room<=0?' btn-wait':'')+'" data-act="sub-bid" data-id="'+l.id+'"'+
              (room<=0?' disabled':'')+'>出价</button>'+
            '<button class="btn btn-sm btn-primary'+(room<=0?' btn-wait':'')+'" data-act="sub-buy" data-id="'+l.id+'"'+
              (room<=0?' disabled':'')+'>一口价</button>'+
          '</div>'+
        '</div></div>';
    }).join('')+'</div>';

    if(hist.length){
      html+='<div class="au-sect"><h4>成交记录</h4></div><div class="au-hist">'+hist.slice(0,8).map(function(h){
        return '<div><span class="tag">'+(h.type==='buy'?'买入':'卖出')+'</span>'+
          '<b>'+U.esc(h.name)+'</b><span class="small muted">第 '+(h.day||0)+' 天</span>'+
          '<span class="pl '+(h.type==='buy'?'loss':'win')+'">'+(h.type==='buy'?'-':'+')+U.money(h.price)+'</span></div>';
      }).join('')+'</div>';
    }
    return html;
  }

  function titleChips(g){
    var un=Profile.unlocked(g);
    var cur=Profile.current(g);
    var out='';
    if(!un.length){
      out+='<span class="small muted">还没有解锁任何称号 —— 完成第一次航班就会拿到「初出茅庐」。</span>';
    }else{
      out+=un.map(function(t){
        var on=cur&&!cur.granted&&cur.id===t.id;
        return '<button class="tt-chip'+(on?' on':'')+'" data-act="peer-title" data-id="'+t.id+'" title="'+U.esc(t.desc)+'">'+
          ttTag(t.name,t.tone)+'</button>';
      }).join('');
      if(cur&&!cur.granted){
        out+='<button class="tt-chip'+(g.profile.title?'':' on')+'" data-act="peer-title" data-id="">不展示</button>';
      }
    }
    return out;
  }

  /* ---------- 好友面板 ---------- */
  function friendsPane(g,friends){
    var html='';

    html+='<div class="card card-pad">'+
      '<div class="panel-title">添加好友 <span class="small muted">搜 B 站用户名 / 航司名，或直接在排行榜点 +</span></div>'+
      '<div class="friend-add">'+
        '<input id="peer-q" placeholder="输入 B 站用户名 / 航司名 / 二字码" autocomplete="off">'+
        '<button class="btn btn-primary" data-act="peer-search">搜索</button>'+
      '</div>'+
      '<div class="peer-results" id="peer-results">'+searchResults()+'</div>'+
    '</div>';

    html+='<div class="card card-pad mt14">'+
      '<div class="panel-title row" style="justify-content:space-between">'+
        '<span>好友</span><span class="small muted">'+friends.length+' 位 · 最多 60</span></div>'+
      (friends.length
        ? '<div class="friend-grid">'+friends.map(friendCard).join('')+'</div>'
        : '<div class="empty" style="padding:22px 10px"><b>还没有好友</b>'+
          '<p>去「全服排行榜」找个人点行尾的 <b>+</b>，一次点击就加好了，不用任何口令。<br>加上之后，他的名次与得分会跟着每期榜单自动更新。</p></div>')+
    '</div>';

    var ladder=Social.ladder();
    html+='<div class="card card-pad mt14"><div class="panel-title">行业基准</div>'+
      '<div class="ladder">'+ladder.map(function(l){
        return '<div class="ladder-row'+(l.reached?' reached':'')+(l.current?' current':'')+'">'+
          '<i></i><span>'+l.name+'</span>'+
          '<b>'+U.money(l.worth)+'</b>'+
          '<div class="ladder-bar"><i style="width:'+Math.round(l.pct*100)+'%"></i></div>'+
        '</div>';
      }).join('')+'</div>'+
      '<div class="small muted mt12">净资产是航司价值的总和（现金 + 飞机残值 − 负债）。</div></div>';

    /* 兜底：跨设备/换号时，把名片码发给对方也能加，但不再是主流程 */
    html+='<div class="card card-pad mt14">'+
      '<div class="panel-title">名片码 <span class="small muted">可选 · 对方不在榜单上时用</span></div>'+
      '<div class="friend-add" style="margin-top:8px">'+
        '<input id="peer-code-in" placeholder="粘贴对方的名片码（AP2- 开头）">'+
        '<button class="btn" data-act="peer-read">添加</button>'+
      '</div>'+
      '<div class="row" style="gap:6px;margin-top:8px">'+
        '<button class="btn btn-xs" data-act="peer-code">我的名片码</button>'+
        '<span class="small muted">只在对方看不到你的榜单条目时才需要</span>'+
      '</div>'+
    '</div>';

    return html;
  }

  function searchResults(){
    if(!peerResults.length) return '<div class="small muted mt8">搜索后可一键添加，不需要对方确认。</div>';
    return '<div class="res-list">'+peerResults.map(function(r,i){
      return '<div class="res-row">'+
        (r.mark?brandBox(r.mark.t,r.mark.l,r.mark.k,28):'<span class="rk-fc">'+avaBox(r.face,r.name,28)+'</span>')+
        '<div class="res-id"><div class="res-name">'+U.esc(r.airline||r.name||'（未公开航司）')+' '+ttTag(r.title,r.tone)+'</div>'+
          '<div class="res-sub">'+avaBox(r.face,r.name,16)+'<span>'+U.esc(r.name||'匿名机长')+'</span>'+
          (r.code?'<i>·</i><span>'+U.esc(r.code)+'</span>':'')+
          (r.friend?'<i>·</i><span class="tag ok">已是好友</span>':'')+'</div></div>'+
        '<button class="btn btn-sm '+(r.friend?'':'btn-primary')+'" data-act="peer-add" data-i="'+i+'" '+(r.friend?'disabled':'')+'>'+
          (r.friend?'已添加':'加好友')+'</button>'+
      '</div>';
    }).join('')+'</div>';
  }

  function friendCard(f){
    var known=Social.hasStats(f);
    var cmp=known?Social.compareWith(f):[];
    var lead=known?Social.leadCount(f):0;
    var rk=Social.rankOf(f.uid);
    var rankNo=(rk&&rk.rank)||f.rank||0;
    var score=(rk&&rk.score)||f.score||0;
    var rows=known?cmp.map(function(c){
      var cls=c.lead>0?'win':'loss';
      return '<div class="fc-row"><span>'+c.k+'</span><b>'+c.theirs+'</b>'+
        '<i class="'+cls+'">'+(c.lead>0?'我领先':('落后 '+c.diffTxt.replace('-','')))+'</i></div>';
    }).join(''):'';
    var title=f.n||f.bn||'匿名机长';
    return '<div class="friend-card">'+
      '<div class="fc-hd">'+
        (f.n?brandBox(f.t,f.l,f.k,32):'<span class="rk-fc">'+avaBox(f.bf,f.bn,32)+'</span>')+
        '<div style="min-width:0"><div class="fc-name">'+U.esc(title)+' '+ttTag(f.ti,f.tt)+'</div>'+
        (f.n?'<div class="small muted fc-user">'+avaBox(f.bf,f.bn,15)+'<span>'+U.esc(f.bn||'匿名机长')+'</span>'+
          (known?'<i>·</i>第 '+(f.d||1)+' 天':'')+'</div>'
          :'<div class="small muted fc-user"><span>B 站玩家</span>'+(known?'<i>·</i><span>第 '+(f.d||1)+' 天</span>':'')+'</div>')+
        '</div>'+
        (known?'<span class="tag '+(lead>=3?'ok':'')+'">'+lead+' / '+cmp.length+'</span>'
             :'<span class="tag">'+(rankNo?('#'+rankNo):'未上榜')+'</span>')+
      '</div>'+
      (known?'<div class="fc-rows">'+rows+'</div>':'')+
      '<div class="fc-foot">'+
        '<span class="small muted">'+(known
          ? (f.rs&&f.rs.length?('航线 '+f.rs.length+' 条快照'):('更新于 '+(f.ts?new Date(f.ts).toLocaleDateString('zh-CN'):'—')))
          : ('落地得分 '+(score?Number(score).toLocaleString():'—')+(f.ts?' · 读于 '+new Date(f.ts).toLocaleDateString('zh-CN'):'')))+'</span>'+
        '<div class="row" style="gap:5px">'+
        '<button class="btn btn-xs" data-act="friend-del" data-id="'+U.esc(f.uid)+'">移除</button></div></div>'+
    '</div>';
  }

  /* ---------- 排行榜 ---------- */
  /* 榜单分数换算成金额：平台 score 是压缩过的数，unit 表示单位
     （4=万、6=百万）。老数据没有 unit，按万处理。 */
  function rankMoney(x){
    var sc=Number(x&&x.score||0), u=Number(x&&(x.unit||x.su)||0);
    if(!u) u=4;
    return U.money(sc*Math.pow(10,u));
  }
  function paintRank(host,list,note){
    var bannedIds=Profile.bans();
    var meUid=Profile.uid();
    var myOpen=(window.Toy&&Toy.uid)?Toy.uid():'';
    var myName=Profile.name()||'';
    UI._rankList=list;
    var rows=list.map(function(x,i){
      var isBan=!!bannedIds[x.uid];
      var bn=x.nickname||x.name||'匿名机长';
      var face=x.avatar||x.face||'';
      var self=(x.uid&&(x.uid===meUid||(myOpen&&x.uid===myOpen)))||(!!myName&&bn===myName);
      /* 平台行里没有航司资料；自己的航司本地就有，好友的航司来自名片码 —— 有就补上 */
      var loc=(!self&&x.uid)?Social.byId(x.uid):null;
      var gNow=G();
      var curT=window.Profile?Profile.current(gNow):null;
      var air=x.airline||(self?((gNow&&gNow.airline&&gNow.airline.name)||''):((loc&&loc.n)||''));
      var code=x.airCode||(self?((gNow&&gNow.airline&&gNow.airline.code)||''):((loc&&loc.c)||''));
      var ti=x.title||(self?((curT&&curT.name)||''):((loc&&loc.ti)||''));
      var tt2=x.tone||(self?((curT&&curT.tone)||''):((loc&&loc.tt)||''));
      /* 平台 extra 不回传、也没配共享存储时，用本机记下的称号兜底：
         只要曾经在某次榜单里见过这个玩家的称号，下次还能显示出来。 */
      if(!ti&&x.uid&&window.Social&&Social.titleOf){
        var tc=Social.titleOf(x.uid);
        if(tc){ ti=tc.ti; tt2=tc.tt; }
      }else if(ti&&x.uid&&window.Social&&Social.cacheTitle){
        Social.cacheTitle(x.uid,ti,tt2);
      }
      var sub='';
      if(air) sub+='<b>'+U.esc(air)+'</b>'+(code?'<em>'+U.esc(code)+'</em>':'');
      if(ti) sub+=(sub?'<i>·</i>':'')+ttTag(ti,tt2);
      var isFr=!!(x.uid&&Social.isFriend(x.uid));
      return '<div class="rk-row'+(self?' me':'')+(isBan?' banned':'')+'">'+
        '<i class="rk-no'+(x.rank<=3?' top':'')+'">'+x.rank+'</i>'+
        '<span class="rk-fc">'+avaBox(face,bn,34)+'</span>'+
        '<div class="rk-id">'+
          '<div class="rk-name">'+U.esc(bn)+
            (self?'<span class="tag">我</span>':'')+
            (isBan?'<span class="tag danger">已封禁</span>':'')+
          '</div>'+
          (sub?'<div class="rk-sub">'+sub+'</div>':'')+
        '</div>'+
        '<b class="rk-score">'+rankMoney(x)+'</b>'+
        (self||isBan?'':'<button class="rk-add'+(isFr?' on':'')+'" data-act="peer-add-row" data-i="'+i+'" '+
          (isFr?'disabled':'')+' title="'+(isFr?'已是好友':'加为好友')+'">'+(isFr?'✓':'+')+'</button>')+
      '</div>';
    }).join('');
    if(!rows) rows='<div class="rank-empty">这一期还没有人上榜 —— 你可以是第一个。</div>';
    var curT2=window.Profile?Profile.current(G()):null;
    var tip='称号会随成绩一起上报，榜单上所有玩家都能看到你当前的称号'+
      (curT2?('（你现在是「'+U.esc(curT2.name)+'」）'):'（在「总部」里领取）')+'。';
    host.innerHTML=(note?'<div class="rank-note">'+note+'</div>':'')+
      '<div class="rk-tip">'+tip+'</div>'+
      '<div class="rk-list">'+rows+'</div>';
  }

  UI.loadRank=function(board,period){
    if(board) rankBoard=board;
    if(period) rankPeriod=period;
    var box=document.getElementById('rank-body');
    if(!box) return;
    var vw=document.getElementById('view-peers');
    if(vw&&vw.classList.contains('hidden')) return;
    box.innerHTML='<div class="rank-empty">读取中…</div>';
    if(!window.Toy||!Toy.hasRank()){
      /* 端外 / 平台不可用：有缓存就先显示上一次的榜单快照 */
      var cache=Social.rankCache().slice().sort(function(a,b){return (a.rank||9999)-(b.rank||9999);});
      if(cache.length){
        paintRank(box,cache,'这是本机最近一次拉到的榜单快照。在 B 站 App 内打开本作可以拉到实时榜。');
      }else{
        box.innerHTML='<div class="rank-empty">全服榜要在 B 站 App 里打开本作才会出现（Toy 排行榜）。'+
          '<br><span class="muted">当前是本地演练模式：可以用自己的成绩对照「好友与申请」里的行业基准。</span></div>';
      }
      return;
    }
    Promise.all([
      Toy.rank(rankBoard,rankPeriod,rankLimit),
      (window.Toy&&Toy.myRank)?Toy.myRank(rankBoard,rankPeriod):Promise.resolve(null)
    ]).then(function(res){
      var list=res[0],mine=res[1];
      var host=document.getElementById('rank-body');
      if(!host) return;
      if(!list){host.innerHTML='<div class="rank-empty">排行榜暂时不可用，稍后再试。</div>';return;}
      Social.cacheRank(list);
      paintRank(host,list,'');
      /* 若作者配了共享存储：拉一次全服航司名片，把航司名 / 称号补进榜单 */
      if(window.Social&&Social.sharedOn&&Social.sharedOn()){
        Social.pullCards(list.map(function(x){return x.uid;}).filter(Boolean)).then(function(m){
          var hit=0;
          list.forEach(function(x){
            var c=x.uid&&m[x.uid];
            if(!c) return;
            if(!x.airline&&c.airline){ x.airline=c.airline; x.airCode=c.airCode||x.airCode; hit++; }
            if(!x.title&&c.title){ x.title=c.title; x.tone=c.tone; }
            if(!x.mark&&c.mark) x.mark=c.mark;
          });
          if(hit){
            var h2=document.getElementById('rank-body');
            if(h2) paintRank(h2,list,'');
          }
        });
      }
      if(mine&&mine.ranked){
        /* myRank 接口不返回 extra，单位按自己的净资产推：与提交时同一规则 */
        if(!mine.unit) mine.unit=(State.netWorth()>=1e10?6:4);
        var mt=window.Profile?Profile.current(G()):null;
        host.insertAdjacentHTML('beforeend','<div class="rank-me">我的名次 <b>#'+mine.rank+'</b> · '+
          rankMoney(mine)+
          (mt?(' · <span class="tt '+(Profile.toneClass(mt.tone))+'">'+U.esc(mt.name)+'</span>'):'')+'</div>');
      }else if(mine){
        host.insertAdjacentHTML('beforeend','<div class="rank-me">还没有上榜，飞一班或落一次地就有了。</div>');
      }
    });
  };

  /* ---------- 好友申请：生成 / 读取 / 同意 ---------- */
  function openRequest(target){
    var code=Social.requestCode(target);
    if(!code){UI.toast('生成失败','先进入游戏再发申请','bad');return;}
    var t=target||{};
    UI.modal({title:'好友申请码',sub:'把这段码发给「'+(t.name||'对方')+'」',
      body:'<div class="small" style="line-height:1.8">对方在「同业 → 好友与申请」里粘贴这段码并同意，'+
        '就会收到你现在的航司名片。他同意后还会给你一条回执码，粘回来就完成互相添加。</div>'+
        '<textarea class="peer-code" id="req-code" readonly style="height:96px">'+U.esc(code)+'</textarea>'+
        '<div class="small muted mt8">也可以在好友搜索里按航司名找，找到后点「申请」。</div>',
      footer:'<button class="btn btn-ghost" data-act="modal-close">关闭</button>'+
        '<button class="btn" data-act="copy-req">复制申请码</button>'+
        '<button class="btn btn-primary" data-act="share-req">分享</button>'});
  }
  UI.openRequest=openRequest;

  function previewCode(code){
    var p=Social.preview(code);
    if(!p.ok){UI.toast('读取失败',p.msg||'','bad');return;}
    if(p.kind==='card'){
      UI.confirm('加入好友','<b>'+U.esc(p.card.n)+'</b> · '+U.esc(p.card.bn||'匿名机长')+
        '<br><span class="small muted">这是一张名片快照，加入后可以对比数据（不含双向关系）。</span>','加入好友',function(){
          var r=Social.add(code);
          if(!r.ok&&!r.updated){UI.toast('加入失败',r.msg,'bad');return;}
          UI.toast(r.updated?'已更新好友资料':'已加入好友',p.card.n,'good');
          UI.renderPeers();
        });
      return;
    }
    if(p.kind==='ack'){
      UI.confirm('回执码','<b>'+U.esc(p.card.n)+'</b> 确认与你互为好友。','完成添加',function(){
        var r=Social.applyAck(code);
        if(!r.ok&&!r.updated){UI.toast('添加失败',r.msg,'bad');return;}
        UI.toast('已成为好友',p.card.n,'gold');
        UI.renderPeers();
      });
      return;
    }
    /* request */
    var c=p.card;
    UI.modal({title:'好友申请',sub:p.msg?('「'+p.msg+'」'):'来自 '+U.esc(c.bn||'匿名机长'),
      body:'<div class="me-row" style="margin-bottom:10px">'+
        brandBox(c.t,c.l,c.k,44)+
        '<div class="me-id"><div class="me-name">'+U.esc(c.n)+' '+ttTag(c.ti,c.tt)+'</div>'+
        '<div class="me-sub">'+avaBox(c.bf,c.bn,18)+'<span>'+U.esc(c.bn||'匿名机长')+'</span>'+
        '<i>·</i><span>第 '+(c.d||1)+' 天</span><i>·</i><span>'+U.money(c.w||0)+'</span></div></div></div>'+
        '<div class="small muted">同意后对方会进入你的好友列表，同时生成一条回执码 —— 复制发回给对方，双方就都能看到彼此的数据。</div>',
      footer:'<button class="btn btn-ghost" data-act="modal-close">稍后再说</button>'+
        '<button class="btn btn-primary" id="pend-ok">同意并生成回执</button>'});
    var btn=document.getElementById('pend-ok');
    if(btn) btn.onclick=function(){
      var r=Social.acceptRequest(code);
      if(!r.ok){UI.toast('添加失败',r.msg||'','bad');return;}
      Social.dropPending(code);
      UI.closeModal();
      UI.modal({title:'已添加好友',sub:U.esc(r.card.n)+' · 把回执码发回给对方',
        body:'<div class="small" style="line-height:1.8">对方粘贴这条回执码后，两边的好友关系就完整了。'+
          '以后想刷新对方数据，让他再发一次邀请码即可。</div>'+
          '<textarea class="peer-code" id="ack-code" readonly style="height:96px">'+U.esc(r.ack)+'</textarea>',
        footer:'<button class="btn btn-primary" data-act="copy-ack">复制回执码</button>'});
      UI.renderPeers();
    };
  }
  UI.previewCode=previewCode;

  /* ---------- 给 app.js 用的几个入口 ---------- */
  UI.setPeerTab=function(x){ peerTab=x||'rank'; UI.renderPeers(); };
  UI.peerResults=function(){ return peerResults; };
  UI.setPeerResults=function(arr){ peerResults=arr||[]; };

  /* ---------- 作者控制台 ---------- */
  var auTarget=null, auTone='gold', auQuery='';

  function auResults(){
    var q=auQuery.toLowerCase();
    if(!q){
      /* 默认直接列出榜单上的玩家，点一下就能选中，不用先搜索 */
      var rc=Social.rankCache().slice().sort(function(a,b){return (a.rank||9999)-(b.rank||9999);});
      if(rc.length){
        return rc.slice(0,10).map(function(r){
          return {uid:r.uid,name:r.name,airline:r.airline,code:r.code,face:r.face,
            title:r.title,tone:r.tone,mark:r.mark,rank:r.rank};
        });
      }
      return Social.directory().slice(0,8);
    }
    return Social.directory().filter(function(x){
      return ((x.name||'')+'|'+(x.airline||'')+'|'+(x.uid||'')).toLowerCase().indexOf(q)>=0;
    }).slice(0,10);
  }

  function auRoster(){
    var rows=Profile.roster();
    if(!rows.length) return '<div class="small muted">还没有授予或封禁记录。</div>';
    return rows.map(function(r){
      return '<div class="au-row">'+
        '<div class="au-id"><b>'+U.esc(r.airline||'—')+'</b>'+
          '<span>'+U.esc(r.name)+' · '+U.esc(r.uid)+'</span></div>'+
        '<div class="au-tags">'+
          (r.grant?ttTag(r.grant.title,r.grant.tone):'<span class="small muted">无称号</span>')+
          (r.ban?'<span class="tag danger">已封禁</span>':'')+'</div>'+
        '<div class="au-acts">'+
          '<button class="btn btn-xs" data-act="au-pick" data-uid="'+U.esc(r.uid)+'">选中</button>'+
          (r.ban?'<button class="btn btn-xs" data-act="au-unban-code" data-uid="'+U.esc(r.uid)+'">生成解封码</button>':
                 '<button class="btn btn-xs" data-act="au-ban-code" data-uid="'+U.esc(r.uid)+'">生成封禁码</button>')+
        '</div>'+
      '</div>';
    }).join('');
  }

  UI.openAuthor=function(){
    if(!Profile.isAuthor()){
      UI.toast('没有权限','作者控制台只对作者开放','bad');
      return;
    }
    var body=
      '<div class="au-note">作者工具是<strong>本地生效 + 指令码</strong>：你在自己设备上记录一次，'+
        '把生成的指令码发给玩家，对方粘贴后即生效。排行榜上被封禁的玩家会显示「已封禁」。</div>'+

      '<div class="au-sec"><div class="au-sec-hd"><b>1 · 选择玩家</b>'+
        '<span class="small muted">默认列出榜单玩家，点一下即选中；也可以搜用户名</span></div>'+
        '<div class="friend-add">'+
          '<input id="au-q" placeholder="搜索玩家，或直接粘贴对方 UID" value="'+U.esc(auQuery)+'">'+
          '<button class="btn" data-act="au-search">搜索</button>'+
        '</div>'+
        '<div class="au-results" id="au-results">'+auResults().map(function(r){
          return '<button class="au-res" data-act="au-pick" data-uid="'+U.esc(r.uid)+'">'+
            brandBox(r.mark&&r.mark.t,r.mark&&r.mark.l,r.mark&&r.mark.k,24)+
            '<span>'+U.esc(r.airline||r.name||'匿名机长')+'</span>'+
            (r.airline&&r.name?'<i>'+U.esc(r.name)+'</i>':(r.code?'<i>'+U.esc(r.code)+'</i>':''))+'</button>';
        }).join('')+'</div>'+
        '<div class="au-target" id="au-target">'+(auTarget?
          ('当前目标：<b>'+U.esc(auTarget.airline||'—')+'</b> · '+U.esc(auTarget.name||'')+' · <code>'+U.esc(auTarget.uid)+'</code>'):
          '<span class="small muted">还没有选中玩家</span>')+'</div>'+
      '</div>'+

      '<div class="au-sec"><div class="au-sec-hd"><b>2 · 授予称号</b>'+
        '<span class="small muted">选个常用称号，或自己写 ≤ 8 字</span></div>'+
        '<div class="tt-chips" style="margin-bottom:8px">'+
          ['金牌机长','洲际老手','轻着陆','机队总管','环球机长','新手上路'].map(function(t){
            return '<button class="tt-chip" data-act="au-preset" data-t="'+t+'">'+t+'</button>';
          }).join('')+
        '</div>'+
        '<div class="field-row">'+
          '<label class="field"><span>称号名</span><input id="au-title" maxlength="8" placeholder="例如：金牌机长"></label>'+
        '</div>'+
        '<div class="tone-row" id="au-tones">'+Profile.TONES.map(function(t){
          return '<button class="tone-btn'+(auTone===t.k?' on':'')+'" data-act="au-tone" data-tone="'+t.k+'">'+
            '<i class="tt-dot '+(window.Profile?Profile.toneClass(t.k):'tt-gold')+'"></i>'+t.n+'</button>';
        }).join('')+'</div>'+
        '<div class="preview-line" id="au-preview">效果：'+ttTag('示例称号',auTone)+'</div>'+
        '<div class="row" style="gap:6px;margin-top:8px">'+
          '<button class="btn btn-sm btn-primary" data-act="au-grant">生成授予码</button>'+
        '</div>'+
        '<textarea class="peer-code" id="au-code" readonly style="height:70px" placeholder="生成的指令码会出现在这里"></textarea>'+
      '</div>'+

      '<div class="au-sec"><div class="au-sec-hd"><b>3 · 封禁 / 解封</b>'+
        '<span class="small muted">封禁后对方无法上榜与发好友申请</span></div>'+
        '<div class="field-row"><label class="field"><span>原因（会显示给对方）</span>'+
          '<input id="au-why" maxlength="24" placeholder="例如：使用外挂 / 冒用官方名义"></label></div>'+
        '<div class="row" style="gap:6px">'+
          '<button class="btn btn-sm btn-danger" data-act="au-ban">生成封禁码</button>'+
          '<button class="btn btn-sm" data-act="au-unban">生成解封码</button>'+
        '</div>'+
      '</div>'+

      '<div class="au-sec"><div class="au-sec-hd"><b>4 · 名单</b>'+
        '<span class="small muted">本机记录，仅你可见</span></div>'+
        '<div class="au-roster">'+auRoster()+'</div>'+
      '</div>'+

      '<div class="au-sec"><div class="au-sec-hd"><b>5 · 玩家端：粘贴指令码</b>'+
        '<span class="small muted">玩家在「同业 → 兑换作者指令码」里粘贴</span></div>'+
        '<div class="friend-add">'+
          '<input id="au-apply" placeholder="APT- / APB- / APU- 指令码">'+
          '<button class="btn" data-act="au-apply">应用到自己</button>'+
        '</div>'+
        '<div class="small muted mt8">作者自己也可以用它自测：把码粘进去就会在本机生效。</div>'+
      '</div>'+

      '<div class="au-sec"><div class="au-sec-hd"><b>6 · 全服航司名片（可选）</b>'+
        '<span class="small muted">填了才生效</span></div>'+
        '<div class="friend-add">'+
          '<input id="au-shared" placeholder="共享存储 ID，形如 st_xxxxxxxxxxxxxxxx" value="'+U.esc(Social.sharedId?Social.sharedId():'')+'">'+
          '<button class="btn" data-act="au-shared">保存</button>'+
        '</div>'+
        '<div class="small muted mt8">平台榜单只回昵称与分数，拿不到航司名。'+
          '在创作中心创建一个「共享存储」，把它的 ID 填在这里，玩家进榜单时就会把航司名片写进去，'+
          '之后所有人的排行榜都能显示航司名与称号。留空则保持现状。</div>'+
      '</div>';

    UI.modal({title:'作者控制台',sub:'授予称号 · 封禁管理 · 指令码',wide:true,body:body,
      footer:'<button class="btn btn-primary" data-act="modal-close">关闭</button>'});
  };

  UI.auState={get target(){return auTarget;},set target(v){auTarget=v;},
    get tone(){return auTone;},set tone(v){auTone=v;},
    get query(){return auQuery;},set query(v){auQuery=v;}};


  /* ================= 集团与子公司 ================= */
  function hqCity(code){
    var a=AIRPORT_BY_CODE[code];
    return a?(a.city+' · '+code):(code||'—');
  }
  function subDemoType(op){
    var f=Company.fleetOf(op);
    if(f.length) return f[0].type;
    var g=G();
    return (g.fleet[0]&&g.fleet[0].type)||'C909';
  }

  function subCard(c){
    var op=+c.op||0, isHQ=!op;
    var fleet=Company.fleetOf(op);
    var routes=Company.routesOf(op);
    var cg=routes.filter(function(r){return r.kind==='cargo';}).length;
    var dp=Company.dayProfit(op);
    var prof=isHQ?null:((c.stats&&c.stats.profit)||0);
    var active=(+curOp())===op;
    return '<div class="sub-card'+(active?' on':'')+'">'+
      '<div class="ac-art">'+ACRender.render(subDemoType(op),c.livery||G().airline.livery)+'</div>'+
      '<div class="sub-bd">'+
        '<div class="sub-hd"><b>'+U.esc(c.name||'—')+'</b><code>'+U.esc(c.code||'')+'</code></div>'+
        '<div class="sub-tags">'+(isHQ?'<span class="tag info">总部</span>':'<span class="tag gold">子公司</span>')+
          (active?'<span class="tag ok">经营中</span>':'')+'</div>'+
        '<div class="sub-meta">'+U.esc(hqCity(c.hq))+' · 呼号 '+U.esc(c.callsign||'—')+
          (isHQ?'':(' · '+(U.dateStr?U.dateStr(c.since||1):('第 '+(c.since||1)+' 天'))+'成立'))+'</div>'+
        '<div class="sub-kv">'+
          '<div><span>机队</span><b>'+fleet.length+'</b></div>'+
          '<div><span>航线</span><b>'+routes.length+'</b><i>货运 '+cg+'</i></div>'+
          '<div><span>日利润</span><b class="'+(dp>=0?'win':'loss')+'">'+U.money(dp)+'</b></div>'+
          '<div><span>累计净利</span><b>'+(isHQ?'合并':U.money(prof))+'</b></div>'+
        '</div>'+
        '<div class="sub-acts">'+
          (active?'<button class="btn btn-xs" disabled>正在经营</button>':
            '<button class="btn btn-xs btn-primary" data-act="op-switch" data-op="'+op+'">切换经营</button>')+
          '<button class="btn btn-xs" data-act="sub-livery" data-op="'+op+'">涂装</button>'+
          '<button class="btn btn-xs" data-act="op-fleet" data-op="'+op+'">看机队</button>'+
          (isHQ?'':'<button class="btn btn-xs btn-danger" data-act="subs-dissolve" data-op="'+op+'">解散</button>')+
        '</div>'+
      '</div></div>';
  }

  var AI_SCALE=['支线','区域','中型'];
  function aiCard(o){
    var g=G();
    var fleetTxt=o.fleet.map(function(f){
      var t=AC_BY_ID[f.type]||{};
      return (t.short||f.type)+' ×'+f.n;
    }).join(' · ');
    var n=o.fleet.reduce(function(s,f){return s+f.n;},0);
    var open=Company.unlocked()&&Company.room()>0;
    var afford=g.cash>=o.price;
    return '<div class="ai-card">'+
      '<div class="ai-hd"><div><b>'+U.esc(o.name)+'</b><code>'+U.esc(o.code)+'</code></div>'+
        '<span class="tag '+(o.scale>0.75?'gold':'info')+'">'+AI_SCALE[o.scale>0.75?2:(o.scale>0.5?1:0)]+'</span></div>'+
      '<div class="ai-meta">'+U.esc(hqCity(o.hq))+' · 机龄 '+o.age+' 年 · 声望 '+o.rep+'</div>'+
      '<div class="ai-fleet">'+U.esc(fleetTxt)+'</div>'+
      '<div class="ai-kv">'+
        '<div><span>机队</span><b>'+n+' 架</b></div>'+
        '<div><span>航线</span><b>'+o.routes+' 条</b></div>'+
        '<div><span>报价</span><b class="'+(afford?'':'loss')+'">'+U.money(o.price)+'</b></div>'+
      '</div>'+
      '<div class="row" style="gap:6px">'+
        '<button class="btn btn-sm" data-act="subs-detail" data-id="'+U.esc(o.id)+'">详情</button>'+
        '<button class="btn btn-sm '+(open&&afford?'btn-primary':'btn-wait')+'" data-act="subs-acquire" data-id="'+U.esc(o.id)+'">'+
          (Company.room()<=0?'名额已满':(afford?'收购并设为子公司':'现金不足'))+'</button>'+
      '</div>'+
    '</div>';
  }

  /* 公司切换：顶栏 / 购机 / 航线页共用 */
  UI.openOpMenu=function(){
    if(!window.Company) return;
    var cur=+curOp();
    var g=G();
    var body=Company.list().map(function(c){
      var op=+c.op||0;
      var fleet=Company.fleetOf(op).length;
      var routes=Company.routesOf(op).length;
      return '<button class="op-row'+(op===cur?' on':'')+'" data-act="op-switch" data-op="'+op+'">'+
        brandBox(c.livery&&c.livery.logo,c.livery&&c.livery.logoColor,c.livery&&c.livery.tail,30)+
        '<div class="op-id"><b>'+U.esc(c.name)+'</b>'+
          '<span>'+U.esc(c.code||'')+' · '+U.esc(hqCity(c.hq))+' · '+fleet+' 架 · '+routes+' 条航线</span></div>'+
        (op===cur?'<span class="tag ok">当前</span>':'<span class="tag">切换</span>')+
      '</button>';
    }).join('');
    UI.modal({title:'选择经营主体',sub:'购机、开线、买时刻都会记在这家公司名下',
      body:'<div class="op-list">'+body+'</div>'+
        (Company.room()>0?'<div class="small muted" style="margin-top:10px">还有 '+Company.room()+' 个子公司名额，'+
          '可以在「集团」页设立或收购。</div>':''),
      footer:'<button class="btn btn-ghost" data-act="view" data-view="subs">集团管理</button>'+
        '<button class="btn btn-primary" data-act="modal-close">关闭</button>'});
  };

  UI.renderSubs=function(){
    var body=document.getElementById('subs-body');
    if(!body||!window.Company) return;
    var g=G();
    var subs=Company.subs();
    var tier=Pass.tier(), open=Company.unlocked(), room=Company.room();
    var act=document.getElementById('subs-act');
    if(act) act.innerHTML='<span class="small muted">名额 '+subs.length+' / '+Company.maxSlots()+'</span>'+
      (Company.slotCost&&Company.maxSlots()<9?
        '<button class="btn btn-sm" data-act="subs-slot">扩容 +1 · '+U.money(Company.slotCost())+'</button>':'')+
      '<button class="btn btn-sm btn-primary" data-act="subs-new">设立子公司</button>';

    var cargoN=g.routes.filter(function(r){return r.kind==='cargo';}).length;
    var overhead=State.subOverhead?State.subOverhead():0;
    var html='<div class="kpis">'+
      '<div class="kpi"><span>集团成员</span><b>'+(subs.length+1)+'</b><i>总部 + '+subs.length+' 家子公司</i></div>'+
      '<div class="kpi"><span>集团机队</span><b>'+g.fleet.length+'</b><i>'+g.routes.length+' 条航线 · 货运 '+cargoN+' 条</i></div>'+
      '<div class="kpi'+(overhead?' bad':'')+'"><span>子公司管理费</span><b>'+U.money(overhead)+'</b><i>每月 · 随家数递增</i></div>'+
      '<div class="kpi'+(open?' good':'')+'"><span>通行证档位</span><b>'+Pass.TIER_NAME[tier]+'</b><i>'+(open?'子公司已解锁':'需关注 + 三连')+'</i></div>'+
      '</div>';

    if(!open){
      html+='<div class="gate-box">'+
        '<div class="gate-hd"><b>子公司 / 收购功能未解锁</b><span class="tag gold">至尊通行证</span></div>'+
        '<div class="small" style="line-height:1.9">设立子公司、收购电脑航司是<strong>至尊通行证</strong>的权益：'+
          '关注 UP 主 + 给 v3.1.0 更新视频一键三连（'+U.esc(window.GAME_BVID||'')+'）即可解锁，'+
          '完成后点「检测三连」，会实时读取你在 B 站的点赞 / 投币 / 收藏状态。'+
          '<br><span class="muted">子公司可以设在其他机场，拥有独立涂装与独立机队；基础名额 5 家，可以用钱扩到 9 家。</span></div>'+
        '<div class="row" style="gap:8px;margin-top:10px;flex-wrap:wrap">'+
          (tier<1?'<button class="btn btn-sm btn-primary" data-act="pass-follow">关注 UP 主</button>':'<span class="tag ok">已关注</span>')+
          (tier<2?'<button class="btn btn-sm btn-gold" data-act="pass-sanlian">去三连</button>':'<span class="tag ok">已三连</span>')+
          (tier<2?'<button class="btn btn-sm" data-act="pass-triple-check">检测三连</button>':'')+
          '<button class="btn btn-sm" data-act="view" data-view="pass">看通行证</button>'+
        '</div></div>';
    }

    html+='<div class="panel-title mt16">集团成员</div><div class="sub-grid">'+
      Company.list().map(subCard).join('')+'</div>';

    if(open){
      var mkt=Company.market();
      html+='<div class="panel-title mt24">电脑航司收购市场</div>'+
        '<div class="small muted" style="margin:-6px 0 12px">每月刷新一批待售航司。收购后整支机队与航线网络并入集团，成为你的子公司，'+
        '可以马上换成自己的涂装，也可以留在原基地继续飞。</div>';
      html+=mkt.length?'<div class="ai-grid">'+mkt.map(aiCard).join('')+'</div>':
        '<div class="empty"><b>这个月的标的都被你收走了</b><p>下个月会有新的航司挂牌。</p></div>';
    }
    body.innerHTML=html;
  };

  /* 新建子公司：基地 + 名称 + 涂装 */
  function hqChoices(){
    var taken={};
    Company.list().forEach(function(c){ if(c&&c.hq) taken[c.hq]=1; });
    return AIRPORTS.filter(function(a){return a.t<=3&&!taken[a.c];})
      .sort(function(a,b){return (a.t-b.t)||String(a.city).localeCompare(String(b.city));});
  }

  UI.openSubNew=function(){
    if(!Company.unlocked()){
      UI.toast('还没解锁','子公司需要至尊通行证（关注 + 三连）','bad');
      return;
    }
    if(Company.room()<=0){UI.toast('名额已满','每个玩家最多 '+Company.MAX+' 家子公司','bad');return;}
    var cost=Company.createCost();
    var list=hqChoices();
    var box=UI.modal({title:'设立子公司',sub:'选择基地机场 · 独立涂装与机队 · '+U.money(cost),wide:true,
      body:'<div class="sub-new">'+
        '<div class="sub-new-form">'+
          '<div class="field-row">'+
            '<label class="field"><span>公司名称</span><input id="sub-name" maxlength="14" placeholder="例如：云岭航空"></label>'+
            '<label class="field field-sm"><span>二字码</span><input id="sub-code" maxlength="2" placeholder="YL" style="text-transform:uppercase"></label>'+
          '</div>'+
          '<label class="field" style="margin-top:8px"><span>呼号</span><input id="sub-call" maxlength="12" placeholder="YUNLING" style="text-transform:uppercase"></label>'+
          '<label class="field" style="margin-top:8px"><span>基地机场（'+list.length+' 个可选）</span>'+
            '<select id="sub-hq">'+list.map(function(a){
              return '<option value="'+a.c+'">'+U.esc(a.city+' · '+a.name+'（'+a.c+'）')+'</option>';
            }).join('')+'</select></label>'+
          '<div class="sub-note">设立费用 <b>'+U.money(cost)+'</b>，含 2 个基地时刻与全套地面保障。'+
            '子公司的现金与集团共用，利润会直接回流集团账户。</div>'+
          '<div class="row" style="gap:6px;margin-top:10px;flex-wrap:wrap">'+
            '<button class="btn btn-xs" data-act="sub-roll">随机一套涂装</button>'+
          '</div>'+
        '</div>'+
        '<div class="sub-new-lv"><div class="panel-title">子公司涂装</div><div id="sub-lv"></div></div>'+
      '</div>',
      footer:'<button class="btn btn-ghost" data-act="modal-close">取消</button>'+
        '<button class="btn btn-primary" id="sub-ok">付 '+U.money(cost)+' 设立</button>'});
    var seed=U.pick?U.pick(['云岭','青岚','长风','星野','澄江','朔风','南屿','锦程']):'云岭';
    var ed=Livery.editor(box.querySelector('#sub-lv'),Livery.random(seed+'航空'),{type:'C909'});
    var roll=box.querySelector('[data-act="sub-roll"]');
    if(roll) roll.onclick=function(){
      ed.apply(Livery.random((document.getElementById('sub-name').value||'新')+'航空'));
    };
    box.querySelector('#sub-ok').onclick=function(){
      var name=(document.getElementById('sub-name').value||'').trim();
      var code=(document.getElementById('sub-code').value||'').trim().toUpperCase();
      var call=(document.getElementById('sub-call').value||'').trim().toUpperCase();
      var hq=document.getElementById('sub-hq').value;
      var lvx=Livery.clone(ed.get());
      lvx.title=name||'子公司';
      var r=Company.create({name:name,code:code,callsign:call,hq:hq,livery:lvx});
      if(!r.ok){
        UI.toast('设立失败',r.msg,'bad');
        if(r.needVip) UI.renderSubs();
        return;
      }
      UI.closeModal();
      UI.toast('子公司成立',r.sub.name+'（'+r.sub.code+'）· 基地 '+hq,'gold');
      UI.renderSubs();
    };
  };

  /* v5.0.0（#26）：收购前把标的的机队与航线摊开看 */
  UI.openSubDetail=function(id){
    var d=Company.offerDetail(id);
    if(!d){ UI.toast('标的已下架','这个月的收购名单刷新了','bad'); return; }
    var o=d.off;
    var rows=d.fleet.map(function(f){
      return '<tr><td><b>'+U.esc(f.short)+'</b></td><td class="pl">'+f.n+' 架</td>'+
        '<td class="pl">'+(f.seats?f.seats+' 座':(f.payload||0)+' t')+'</td>'+
        '<td class="pl">'+Math.round(f.range||0).toLocaleString()+' km</td></tr>';
    }).join('');
    UI.modal({title:o.name+' · 收购详情',sub:o.code+' · 基地 '+hqCity(o.hq),wide:true,
      body:'<div class="kpis" style="margin-bottom:12px">'+
        '<div class="kpi"><span>机队</span><b>'+d.total+' 架</b><i>'+d.fleet.length+' 种机型</i></div>'+
        '<div class="kpi"><span>航线</span><b>'+o.routes+' 条</b><i>并入后按需求自动重建</i></div>'+
        '<div class="kpi"><span>平均机龄</span><b>'+o.age+' 年</b><i>接手后检修费会更高</i></div>'+
        '<div class="kpi"><span>报价</span><b>'+U.money(o.price)+'</b><i>含机队与航线网络</i></div>'+
      '</div>'+
      '<div class="tbl-scroll"><table class="route-table"><thead><tr><th>机型</th><th class="pl">数量</th><th class="pl">座位 / 载重</th><th class="pl">航程</th></tr></thead>'+
      '<tbody>'+rows+'</tbody></table></div>'+
      '<div class="cfg-note" style="margin-top:12px">收购后整支机队与航线并入集团，成为第 '+(Company.subs().length+1)+' 家子公司；'+
        '机队会保留原有的高机龄，接手后建议先排一轮检修。</div>',
      footer:'<button class="btn btn-ghost" data-act="modal-close">关闭</button>'+
        '<button class="btn btn-primary" data-act="subs-acquire" data-id="'+U.esc(o.id)+'">收购 · '+U.money(o.price)+'</button>'});
  };

  /* v5.0.0（#14）：解散子公司（不是卖掉，没有任何转让款） */
  UI.openDissolve=function(op){
    var info=Company.dissolveInfo(op);
    if(!info){ UI.toast('只能解散子公司','总部不能解散','bad'); return; }
    UI.modal({title:'解散 '+info.sub.name,sub:'不可撤销 · 不会得到任何转让款',
      body:'<div class="gate-box" style="margin:0">'+
        '<div class="gate-hd"><b>解散前请确认</b><span class="tag warn">不可撤销</span></div>'+
        '<div class="small" style="line-height:1.95">'+
          '· <b>'+info.fleet+' 架飞机</b>会全部转回总部（机况、机龄、彩绘都不变）'+(info.flying?('；其中 '+info.flying+' 架在飞，落地后自动归队'):'')+'<br>'+
          '· <b>'+info.routes+' 条航线</b>会就地注销，已付的航权许可费<b>不退</b><br>'+
          '· 这家子公司的名字、代码、涂装与时刻一并作废，<b>没有任何转让款</b><br>'+
          '· 想把子公司换成现金，请到「拍卖行 → 出售子公司」，而不是解散'+
        '</div></div>',
      footer:'<button class="btn btn-ghost" data-act="modal-close">再想想</button>'+
        '<button class="btn btn-danger" data-act="subs-dissolve-do" data-op="'+op+'">确认解散</button>'});
  };

  /* 改某家公司的涂装（总部或子公司） */
  UI.openCompanyLivery=function(op){
    var c=Company.get(op);
    if(!c) return;
    var box=UI.modal({title:'涂装设计室',sub:U.esc(c.name)+' · 只影响这家公司的机队',wide:true,
      body:'<div id="co-lv"></div>',
      footer:'<button class="btn btn-ghost" data-act="modal-close">取消</button>'+
        '<button class="btn btn-primary" id="co-lv-save">保存涂装</button>'});
    var ed=Livery.editor(box.querySelector('#co-lv'),Livery.clone(c.livery||G().airline.livery),
      {type:subDemoType(op)});
    box.querySelector('#co-lv-save').onclick=function(){
      var next=Livery.clone(ed.get());
      var g=G();
      if(!op){ g.airline.livery=next; }
      else {
        var s=Company.get(op);
        if(!s) return;
        s.livery=next;
      }
      State.emit('livery');
      UI.closeModal();
      UI.toast('涂装已更新',c.name,'good');
      UI.renderSubs();
    };
  };

  /* ================= 研究与开发 ================= */
  var EFF_NAME={rev:'航线收入',fuel:'燃油成本',slot:'航权 / 时刻',svc:'服务升级',
    maint:'检修费用',wear:'机况损耗',turn:'过站周转',rp:'研究点产出',
    cargoRev:'货运收入',subCost:'子公司开支'};

  function techEffs(r){
    var out=[];
    Object.keys(r.eff||{}).forEach(function(k){
      if(k==='cargo') out.push('<span class="tech-eff unlock">货运航线 + 货机</span>');
      else if(k==='wide') out.push('<span class="tech-eff unlock">宽体 / 巨无霸 / 超音速</span>');
      else if(k==='paint') out.push('<span class="tech-eff unlock">彩绘方案</span>');
      else{
        var v=r.eff[k];
        out.push('<span class="tech-eff">'+(EFF_NAME[k]||k)+' <b>'+(v>0?'+':'−')+
          Math.abs(Math.round(v*100))+'%</b></span>');
      }
    });
    return out.join('');
  }

  function labRows(){
    var rows=[];
    Company.list().forEach(function(c){
      var bases=State.basesOf(c.op)||{};
      Object.keys(bases).forEach(function(code){
        var lab=Research.labAt(c.op,code);
        rows.push({op:c.op,co:c.name,code:code,hq:!!(bases[code]&&bases[code].hq),lv:lab?lab.lv:0});
      });
    });
    rows.sort(function(a,b){ return (b.lv-a.lv)||((b.hq?1:0)-(a.hq?1:0))||String(a.code).localeCompare(String(b.code)); });
    return rows;
  }

  UI.renderResearch=function(){
    var body=document.getElementById('research-body');
    if(!body||!window.Research) return;
    var g=G();
    var pts=Research.points(), rate=Research.dayRate(), done=Research.doneCount();
    var labs=Research.labs();
    var act=document.getElementById('research-act');
    if(act) act.innerHTML='<span class="small muted">研究点 <b>'+pts+'</b> · 日产 '+rate+'</span>'+
      (pts>=1?'<button class="btn btn-sm" data-act="research-sell">出售研究点</button>':'')+
      '<button class="btn btn-sm" data-act="view" data-view="hq">去总部</button>';

    var html='<div class="kpis">'+
      '<div class="kpi"><span>研究点</span><b>'+pts+'</b><i>已完成 '+done+' / '+RESEARCH.length+' 项</i></div>'+
      '<div class="kpi'+(rate>0?' good':'')+'"><span>每日产出</span><b>'+rate+'</b><i>来自 '+labs.length+' 座研究室</i></div>'+
      '<div class="kpi"><span>已建研究室</span><b>'+labs.length+'</b><i>只能建在自家基地</i></div>'+
      '<div class="kpi'+(Research.has('cargo')?' good':'')+'"><span>货运资质</span><b>'+(Research.has('cargo')?'已解锁':'未解锁')+'</b>'+
        '<i>'+(Research.has('wide')?'宽体已解锁':'宽体未解锁')+'</i></div>'+
      '</div>';

    if(!labs.length){
      html+='<div class="gate-box"><div class="gate-hd"><b>还没有研究室</b>'+
        '<span class="tag warn">研究点来源</span></div>'+
        '<div class="small" style="line-height:1.9">在<strong>自家基地机场</strong>建一座研究室，每天就会产出研究点；'+
        '研究室可以升级到 Lv.5，日产从 1.6 提到 5.2。研究点用来解锁货运模块、宽体机型与各种经营加成。</div></div>';
    }

    var rows=labRows();
    html+='<div class="panel-title mt16">研究室</div>';
    if(!rows.length){
      html+='<div class="empty"><b>还没有基地机场</b><p>先去机场页把某座机场设为基地，才能在那里建研究室。</p></div>';
    }else{
      html+='<div class="lab-list">'+rows.map(function(r){
        var a=AIRPORT_BY_CODE[r.code]||{city:r.code,name:''};
        var yieldTxt=r.lv?Research.labYield(r.lv).toFixed(1):'—';
        var upCost=r.lv?Research.upCost(r.lv):0;
        var btn=r.lv
          ? (r.lv>=Research.maxLv?'<button class="btn btn-xs" disabled>已满级</button>':
             '<button class="btn btn-xs" data-act="lab-up" data-op="'+r.op+'" data-code="'+r.code+'">升级 '+U.money(upCost)+'</button>')
          : '<button class="btn btn-xs btn-primary" data-act="lab-build" data-op="'+r.op+'" data-code="'+r.code+'">建设 '+U.money(Research.buildCost())+'</button>';
        return '<div class="lab-row'+(r.lv?' on':'')+'">'+
          '<div class="lab-ap"><b>'+U.esc(a.city)+'</b><code>'+r.code+'</code>'+
            (r.hq?'<span class="tag info">基地</span>':'')+'</div>'+
          '<div class="lab-co small muted">'+U.esc(r.co)+'</div>'+
          '<div class="lab-lv">'+(r.lv?('<b>Lv.'+r.lv+'</b><i>日产 '+yieldTxt+'</i>'):'<span class="small muted">未建</span>')+'</div>'+
          '<div class="lab-act">'+btn+'</div>'+
        '</div>';
      }).join('')+'</div>';
    }

    RESEARCH_CAT.forEach(function(cat){
      var items=RESEARCH.filter(function(r){return r.cat===cat.k;});
      html+='<div class="panel-title mt24">'+U.esc(cat.n)+' <span class="tech-cat-d">'+U.esc(cat.d)+'</span></div>'+
        '<div class="tech-grid">'+items.map(function(r){
          var isDone=Research.has(r.id);
          var miss=(r.req||[]).filter(function(x){return !Research.has(x);});
          var afford=pts>=r.cost;
          var cls='tech-card'+(isDone?' done':(miss.length?' locked':(afford?' open':'')));
          var btn;
          if(isDone) btn='<span class="tag ok">已掌握</span>';
          else if(miss.length){
            btn='<span class="tag">需 '+(RESEARCH_BY_ID[miss[0]]||{}).name+'</span>';
          }else if(!afford){
            btn='<button class="btn btn-xs btn-wait" data-act="research-start" data-id="'+r.id+'">还差 '+
              Math.ceil(r.cost-pts)+' 点</button>';
          }else{
            btn='<button class="btn btn-xs btn-primary" data-act="research-start" data-id="'+r.id+'">研究 · '+r.cost+'</button>';
          }
          return '<div class="'+cls+'">'+
            '<div class="tech-hd"><b>'+U.esc(r.name)+'</b><span class="tech-cost">'+r.cost+' 点</span></div>'+
            '<div class="tech-desc">'+U.esc(r.desc)+'</div>'+
            '<div class="tech-effs">'+techEffs(r)+'</div>'+
            '<div class="tech-ft">'+btn+'</div>'+
          '</div>';
        }).join('')+'</div>';
    });
    body.innerHTML=html;
  };

  /* v5.0.0（#61）：研究点换成现金 */
  UI.openResearchSell=function(){
    if(!window.Research) return;
    var pts=Research.points(), price=Research.pointPrice();
    if(pts<1){ UI.toast('没有可卖的研究点','先在基地建研究室，或等明天产出','bad'); return; }
    UI.modal({title:'出售研究点',sub:'1 点 = '+U.money(price)+' · 当前 '+pts+' 点',
      body:'<div class="am-box">'+
        '<div class="am-row"><div><b>要卖多少点</b><span class="small muted">卖出的点不能回购</span></div>'+
          '<input id="rs-n" type="number" min="1" max="'+Math.floor(pts)+'" value="'+Math.floor(pts)+'" style="width:110px;text-align:right"></div>'+
        '<div class="row" style="gap:6px;margin-top:10px">'+
          [10,50,100].filter(function(n){return n<pts;}).map(function(n){
            return '<button class="btn btn-xs" data-rs="'+n+'">卖 '+n+' 点</button>';
          }).join('')+
          '<button class="btn btn-xs" data-rs="'+Math.floor(pts)+'">全部卖出</button>'+
        '</div>'+
        '<div class="cfg-info" style="margin-top:12px" id="rs-echo">可得 <b>'+U.money(Math.floor(pts)*price)+'</b></div>'+
        '<div class="cfg-note" style="margin-top:8px">后期研究点常常溢出；换成现金比躺着好，但别忘了留够下一项科技的点数。</div>'+
      '</div>',
      footer:'<button class="btn btn-ghost" data-act="modal-close">取消</button>'+
        '<button class="btn btn-primary" id="rs-ok">卖出</button>'});
    var inp=document.getElementById('rs-n'), echo=document.getElementById('rs-echo');
    function upd(){
      var n=Math.max(0,Math.min(Math.floor(pts),Math.floor(+inp.value||0)));
      echo.innerHTML='可得 <b>'+U.money(n*price)+'</b>'+(n<1?'（至少 1 点）':'');
    }
    if(inp) inp.oninput=upd;
    document.querySelectorAll('[data-rs]').forEach(function(b){
      b.onclick=function(){ inp.value=b.dataset.rs; upd(); };
    });
    document.getElementById('rs-ok').onclick=function(){
      var n=Math.floor(+inp.value||0);
      var r=Research.sellPoints(n);
      if(!r.ok){ UI.toast('出售失败',r.msg,'bad'); return; }
      UI.closeModal();
      UI.toast('研究点已出售',r.n+' 点 · 入账 '+U.money(r.gain),'gold');
      UI.renderResearch();
    };
  };

  /* ================= 飞行安全 ================= */
  var TIER_CLS={minor:'minor',moderate:'mod',severe:'sev'};
  var TIER_TXT={minor:'轻微',moderate:'中度',severe:'严重'};

  function safeRows(){
    var g=G();
    return (g.accidents||[]).slice(0,10);
  }

  UI.renderSafety=function(){
    var body=document.getElementById('safety-body');
    if(!body||!window.Accident) return;
    var g=G();
    var lv=Accident.trainLv(g);
    var cur=Accident.TRAIN[lv];
    var nx=Accident.nextTrain(g);
    var ri=Accident.rateInfo(g);
    var st=Accident.statsOf(g);
    var lowCond=g.fleet.filter(function(a){return a.cond<60;}).length;
    var act=document.getElementById('safety-act');
    if(act) act.innerHTML='<span class="small muted">培训 Lv.'+lv+' · '+U.esc(cur.name)+'</span>'+
      '<button class="btn btn-sm" data-act="view" data-view="fleet">去机队检修</button>';

    var pips='';
    for(var i=0;i<5;i++) pips+='<i class="'+(i<lv?'on':'')+'"></i>';

    var html='<div class="safe-hero">'+
      '<div class="safe-card">'+
        '<div class="panel-title">飞行员培训</div>'+
        '<div class="safe-lv"><b>Lv.'+lv+'</b><span>'+U.esc(cur.name)+'</span></div>'+
        '<div class="safe-pips">'+pips+'</div>'+
        '<div class="safe-desc">'+U.esc(cur.desc)+'</div>'+
        '<div class="safe-mul"><span>单班事故率</span><b>×'+cur.mult.toFixed(2)+'</b></div>'+
        (nx
          ? '<button class="btn btn-primary btn-block" data-act="safety-up">升级至「'+U.esc(nx.name)+'」 · '+U.money(nx.cost)+'</button>'+
            '<div class="safe-next">下一档：单班事故率 ×'+nx.mult.toFixed(2)+'</div>'
          : '<button class="btn btn-block" disabled>已是最高培训标准</button>'+
            '<div class="safe-next">即使拉满，仍有约 1 / '+Math.round(1/(Accident.BASE_RATE*0.38))+' 班的余量风险</div>')+
      '</div>'+
      '<div class="safe-card">'+
        '<div class="panel-title">风险概览</div>'+
        '<div class="risk-grid">'+
          '<div><span>当前单班事故率</span><b>约 1 / '+ri.oneIn.toLocaleString()+'</b></div>'+
          '<div class="'+(lowCond?'warn':'')+'"><span>机况低于 60%</span><b>'+lowCond+' 架</b></div>'+
          '<div><span>累计事故</span><b>'+((st.minor+st.moderate+st.severe)||0)+' 起</b></div>'+
          '<div><span>累计罚款与维修</span><b>'+U.money(st.fines||0)+'</b></div>'+
        '</div>'+
        '<div class="safe-note">事故率由<strong>培训水平</strong>与<strong>单机机况</strong>共同决定：机况低于 60% 时风险 ×1.7，低于 35% 时 ×2.6。'+
          '前 260 个航班或前 15 天属于新手保护期，只会出现轻微事故。</div>'+
      '</div>'+
    '</div>';

    var pend=g.safety&&g.safety.pending;
    if(pend){
      var pa=Accident.accById(pend.accId);
      var left=Math.max(0,pend.deadline-State.day());
      if(pa){
        html+='<div class="safe-alert"><span class="tag bad">待处理</span>'+
          '<div><b>'+U.esc(pa.typeShort)+' '+U.esc(pa.uidA)+' · '+U.esc(pa.cause)+'</b>'+
          '<span>严重事故善后尚未处理，还剩 '+left+' 天；超期将按最低标准处理，并可能引发家属抗议。</span></div>'+
          '<button class="btn btn-sm btn-danger" data-act="aftermath" data-id="'+pa.id+'">立即处理</button></div>';
      }
    }

    html+='<div class="panel-title mt24">事故档案</div>';
    var rows=safeRows();
    if(!rows.length){
      html+='<div class="empty"><b>暂无事故记录</b><p>机队规模越大、机况越差，风险越高。保持检修与培训，事故率会明显下降。</p></div>';
    }else{
      html+='<div class="acc-list">'+rows.map(function(a){
        var chip='<span class="acc-chip '+TIER_CLS[a.tier]+'">'+TIER_TXT[a.tier]+'</span>';
        var money=a.fine+(a.repair||0)+(a.extraCost||0);
        var extra=a.tier==='severe'&&a.handled==='open'?'<span class="tag bad">待善后</span>':
          (a.protested?'<span class="tag warn">家属抗议</span>':'');
        return '<div class="acc-row">'+chip+
          '<div class="acc-main"><b>'+U.esc(a.cause)+'</b>'+
            '<span>第 '+a.day+' 天 · '+U.esc(a.typeShort)+' '+U.esc(a.uidA)+' · '+U.esc(a.routeText)+
            (a.fatalities?' · '+a.fatalities+' 人遇难':'')+extra+'</span></div>'+
          '<div class="acc-money"><b>'+U.money(money)+'</b><i>罚款'+(a.repair?'+维修':'')+'</i></div>'+
          '<div class="acc-act">'+
            '<button class="btn btn-xs" data-act="open-report" data-id="'+a.id+'">报告</button>'+
            (a.newsId?'<button class="btn btn-xs" data-act="open-paper" data-id="'+a.newsId+'">报纸</button>':'')+
            (a.tier==='severe'&&a.handled==='open'?'<button class="btn btn-xs btn-danger" data-act="aftermath" data-id="'+a.id+'">善后</button>':'')+
          '</div></div>';
      }).join('')+'</div>';
    }

    var news=(g.news||[]).slice(0,8);
    html+='<div class="panel-title mt24">报纸档案 <span class="tech-cat-d">《民航观察》</span></div>';
    if(!news.length){
      html+='<div class="small muted" style="padding:6px 2px 0">还没有上过报。中度以上事故会登上头版。</div>';
    }else{
      html+='<div class="news-list">'+news.map(function(n){
        return '<div class="news-row">'+
          '<div class="news-meta"><span>第 '+n.no+' 期</span><i>'+U.esc(n.dateText||'')+'</i></div>'+
          '<b>'+U.esc(n.headline)+'</b>'+
          '<div class="news-act">'+(n.kind==='protest'?'<span class="tag warn">舆情</span>':'')+
            '<button class="btn btn-xs" data-act="open-paper" data-id="'+n.id+'">阅读</button></div>'+
        '</div>';
      }).join('')+'</div>';
    }

    html+='<div class="safe-foot">事故报告依据《民用航空器事件调查规定》编写，含封面、经过、飞行数据、原因分析与处理决定共 5 页；'+
      '报纸为当期头版，可在本页随时回看。</div>';

    if(window.Community) html+=Community.foot();

    body.innerHTML=html;
  };

  /* ---------- 报纸插图（纯 SVG，印刷网点风格） ---------- */
  function paperArt(seed,kind){
    var s=seed||1;
    if(kind==='protest'){
      var win='';
      for(var r=0;r<4;r++) for(var c=0;c<6;c++){
        win+='<rect x="'+(62+c*54)+'" y="'+(62+r*32)+'" width="30" height="18" fill="#8C8779" opacity="'+(0.4+((r+c+s)%3)*0.12).toFixed(2)+'"/>';
      }
      var crowd='';
      for(var i=0;i<13;i++){
        var x=120+i*32+((i*s)%9);
        crowd+='<circle cx="'+x+'" cy="'+(232-((i+s)%4)*4)+'" r="7" fill="#3A3A36"/>'+
          '<rect x="'+(x-6)+'" y="'+(239-((i+s)%4)*4)+'" width="12" height="26" fill="#3A3A36"/>';
      }
      return '<svg class="paper-svg" viewBox="0 0 640 300" role="img" aria-label="家属在办公楼外举牌">'+
        '<defs><pattern id="rhtA" width="5" height="5" patternUnits="userSpaceOnUse">'+
          '<circle cx="1.3" cy="1.3" r="1" fill="#1b1b18" opacity=".15"/></pattern></defs>'+
        '<rect width="640" height="300" fill="#EDE9DE"/>'+
        '<rect y="196" width="640" height="104" fill="#D8D3C5"/>'+
        '<rect x="34" y="34" width="330" height="162" fill="#C6C1B3"/>'+
        win+
        '<rect x="34" y="34" width="330" height="10" fill="#A8A294"/>'+
        '<rect x="250" y="120" width="70" height="76" fill="#7E7A6E"/>'+
        '<rect x="380" y="150" width="90" height="46" fill="#CFCABC"/>'+
        '<rect x="404" y="120" width="6" height="32" fill="#3A3A36"/>'+
        '<rect x="396" y="96" width="120" height="26" fill="#F6F3EA" stroke="#3A3A36" stroke-width="1.4"/>'+
        '<path d="M402 104h104M402 111h84" stroke="#3A3A36" stroke-width="1.6"/>'+
        '<rect x="86" y="150" width="96" height="26" fill="#F6F3EA" stroke="#3A3A36" stroke-width="1.4"/>'+
        '<path d="M92 158h82M92 165h62" stroke="#3A3A36" stroke-width="1.5"/>'+
        crowd+
        '<rect width="640" height="300" fill="url(#rhtA)"/>'+
        '<rect x="1.5" y="1.5" width="637" height="297" fill="none" stroke="#BDB8AA" stroke-width="3"/>'+
      '</svg>';
    }
    /* 机场现场：跑道、航空器、救援车辆 */
    var cones='';
    for(var k=0;k<5;k++) cones+='<path d="M'+(452+k*24)+' 236l5-12 5 12z" fill="#C7742F"/>';
    var rain='';
    for(var q=0;q<14;q++) rain+='<path d="M'+(24+q*44)+' '+(22+(q*19)%70)+'l-7 26" stroke="#9AA0A6" stroke-width="1" opacity=".26"/>';
    var wins='';
    for(var w=0;w<10;w++) wins+='<rect x="'+(168+w*13)+'" y="'+(30+((w===9)?1:0))+'" width="7" height="4" rx="1.6" fill="#B9B7AE" opacity=".9"/>';
    return '<svg class="paper-svg" viewBox="0 0 640 260" role="img" aria-label="事故现场：跑道上的航空器与救援车辆">'+
      '<defs>'+
        '<linearGradient id="rsky" x1="0" y1="0" x2="0" y2="1">'+
          '<stop offset="0" stop-color="#C6C9CD"/><stop offset="0.7" stop-color="#DFDDD3"/><stop offset="1" stop-color="#EDEAE0"/></linearGradient>'+
        '<pattern id="rhtB" width="5" height="5" patternUnits="userSpaceOnUse">'+
          '<circle cx="1.3" cy="1.3" r="1" fill="#1b1b18" opacity=".13"/></pattern>'+
      '</defs>'+
      '<rect width="640" height="260" fill="url(#rsky)"/>'+
      rain+
      /* 草坪与跑道 */
      '<path d="M0 168h640v92H0z" fill="#B6B2A4"/>'+
      '<path d="M236 168h170l104 92H136z" fill="#58554D"/>'+
      '<path d="M286 168h70l34 92H252z" fill="#46443E"/>'+
      '<path d="M292 180h58M286 200h70M280 220h82M274 240h94" stroke="#E9E5D8" stroke-width="3.2" opacity=".75" stroke-dasharray="20 16"/>'+
      /* 航空器侧视 */
      '<g transform="translate(196 96) rotate(-3)">'+
        '<path d="M96 48 L188 106 L136 108 L76 52 Z" fill="#25251F" opacity=".5"/>'+
        '<path d="M10 36 C12 20 30 13 52 11 L268 7 C294 7 316 17 330 31 C316 43 294 51 268 51 L52 49 C30 47 12 44 10 36 Z" fill="#2E2E2A"/>'+
        '<path d="M298 15 C312 18 322 24 329 31 C322 38 312 43 298 46 Z" fill="#5E5E56"/>'+
        '<path d="M20 28 L36 -20 L68 -20 L52 28 Z" fill="#2E2E2A"/>'+
        '<path d="M14 36 L-20 27 L-25 35 L2 45 Z" fill="#2E2E2A"/>'+
        '<path d="M120 50 L190 100 L132 102 L96 55 Z" fill="#3A3A33"/>'+
        '<ellipse cx="152" cy="60" rx="19" ry="11" fill="#22221F"/>'+
        '<ellipse cx="152" cy="60" rx="13" ry="6.5" fill="#4A4A44"/>'+
        '<path d="M146 50 l4 -8 h12 l3 8 z" fill="#22221F"/>'+
        wins+
        '<path d="M96 50v14M196 51v13" stroke="#22221F" stroke-width="3"/>'+
        '<circle cx="96" cy="68" r="5" fill="#1E1E1A"/><circle cx="196" cy="68" r="5" fill="#1E1E1A"/>'+
        '<circle cx="322" cy="26" r="2.4" fill="#E8C56A"/>'+
      '</g>'+
      /* 救援车辆 */
      '<g><rect x="66" y="196" width="60" height="22" rx="3" fill="#B23A32"/>'+
        '<rect x="76" y="184" width="32" height="14" rx="2" fill="#B23A32"/>'+
        '<rect x="80" y="187" width="10" height="6" fill="#E4DCD0"/>'+
        '<circle cx="80" cy="220" r="6" fill="#26261F"/><circle cx="112" cy="220" r="6" fill="#26261F"/>'+
        '<circle cx="92" cy="180" r="4" fill="#D9483D"/></g>'+
      '<g><rect x="136" y="202" width="54" height="17" rx="3" fill="#2F5C88"/>'+
        '<circle cx="148" cy="221" r="5" fill="#26261F"/><circle cx="178" cy="221" r="5" fill="#26261F"/>'+
        '<circle cx="163" cy="197" r="4" fill="#4C86C6"/></g>'+
      cones+
      '<path d="M566 168v-44M566 124h16" stroke="#6C685C" stroke-width="3"/>'+
      '<circle cx="582" cy="122" r="7" fill="#E8C56A" opacity=".9"/>'+
      '<rect width="640" height="260" fill="url(#rhtB)"/>'+
      '<rect x="1.5" y="1.5" width="637" height="257" fill="none" stroke="#BDB8AA" stroke-width="3"/>'+
    '</svg>';
  }

  /* ---------- 报纸 ---------- */
  UI.openPaper=function(id){
    var g=G();
    if(!window.Accident) return;
    var n=Accident.newsById(id);
    if(!n){UI.toast('找不到这期报纸','','bad');return;}
    var isProtest=n.kind==='protest';
    var body='<div class="paper'+(isProtest?' protest':'')+'">'+
      '<div class="paper-top"><span>'+U.esc(n.dateText||'')+'　'+U.esc(n.weekday||'')+'</span>'+
        '<span>第 '+n.no+' 期 · 今日 8 版</span></div>'+
      '<div class="paper-kicker">'+U.esc(n.kicker||'')+'</div>'+
      '<h1 class="paper-h1">'+U.esc(n.headline)+'</h1>'+
      '<p class="paper-sub">'+U.esc(n.sub)+'</p>'+
      '<div class="paper-by">'+U.esc(n.byline||'')+'</div>'+
      '<div class="paper-body">'+
        '<figure class="paper-fig">'+paperArt(n.artSeed,isProtest?'protest':'scene')+
          '<figcaption>'+U.esc(n.caption||'')+'</figcaption></figure>'+
        '<p class="paper-lead">'+U.esc(n.lead||'')+'</p>'+
        '<div class="paper-cols">'+(n.body||[]).map(function(p){return '<p>'+U.esc(p)+'</p>';}).join('')+'</div>'+
        (n.pull?'<blockquote class="paper-pull">'+U.esc(n.pull)+'</blockquote>':'')+
        '<div class="paper-stats">'+(n.stats||[]).map(function(x){
          return '<div><span>'+U.esc(x[0])+'</span><b>'+U.esc(x[1])+'</b></div>';
        }).join('')+'</div>'+
      '</div>'+
      '<div class="paper-foot"><span>本报记者 现场报道</span><span>编辑：要闻部 ｜ 版式：A1</span></div>'+
    '</div>';

    var footer='<button class="btn btn-ghost" data-act="modal-close">收起报纸</button>';
    if(n.accId) footer+='<button class="btn" data-act="open-report" data-id="'+n.accId+'">查看事故报告</button>';
    var acc=n.accId?Accident.accById(n.accId):null;
    if(acc&&acc.tier==='severe'&&acc.handled==='open'){
      footer+='<button class="btn btn-danger" data-act="aftermath" data-id="'+acc.id+'">处理善后</button>';
    }
    UI.modal({title:'民航观察',sub:'事故报道 · 头版',wide:true,
      body:body,footer:footer});
    if(window.Sound) Sound.play('pop');
  };

  /* ---------- 事故调查报告（多页） ---------- */
  var rptState={accId:null,page:0};

  function rptKv(rows){
    return '<table class="rpt-kv">'+rows.map(function(r){
      return '<tr><th>'+U.esc(r[0])+'</th><td>'+U.esc(r[1])+'</td></tr>';
    }).join('')+'</table>';
  }
  function rptTable(b){
    return '<table class="rpt-tbl"><thead><tr>'+b.head.map(function(h){return '<th>'+U.esc(h)+'</th>';}).join('')+
      '</tr></thead><tbody>'+b.rows.map(function(r){
        return '<tr>'+r.map(function(c){return '<td>'+U.esc(c)+'</td>';}).join('')+'</tr>';
      }).join('')+'</tbody></table>';
  }
  function rptBlocks(blocks){
    return (blocks||[]).map(function(b){
      if(b.t==='doc') return '<div class="rpt-org">'+U.esc(b.text)+'</div>';
      if(b.t==='docsub') return '<div class="rpt-orgsub">'+U.esc(b.text)+'</div>';
      if(b.t==='bigtitle') return '<div class="rpt-bigtitle">'+U.esc(b.text)+'</div>';
      if(b.t==='kv') return rptKv(b.rows);
      if(b.t==='p') return '<p class="rpt-p">'+U.esc(b.text)+'</p>';
      if(b.t==='h') return '<h3 class="rpt-h">'+U.esc(b.text)+'</h3>';
      if(b.t==='ol') return '<ol class="rpt-ol">'+(b.items||[]).map(function(x){return '<li>'+U.esc(x)+'</li>';}).join('')+'</ol>';
      if(b.t==='ul') return '<ul class="rpt-ul">'+(b.items||[]).map(function(x){return '<li>'+U.esc(x)+'</li>';}).join('')+'</ul>';
      if(b.t==='table') return rptTable(b);
      if(b.t==='tl') return '<table class="rpt-tl">'+(b.rows||[]).map(function(r){
        return '<tr><th>'+U.esc(r[0])+'</th><td>'+U.esc(r[1])+'</td></tr>';
      }).join('')+'</table>';
      if(b.t==='note') return '<div class="rpt-note">'+U.esc(b.text)+'</div>';
      if(b.t==='sign') return '<div class="rpt-sign">'+U.esc(b.text)+'</div>';
      if(b.t==='stamp') return '<div class="rpt-stamp">'+U.esc(b.text)+'</div>';
      return '';
    }).join('');
  }

  UI.openReport=function(id,page){
    var a=Accident.accById(id);
    if(!a||!a.report){UI.toast('找不到这份报告','','bad');return;}
    var pages=a.report.pages||[];
    if(!pages.length) return;
    var p=Math.max(0,Math.min(pages.length-1,page==null?rptState.page:page));
    rptState={accId:id,page:p};
    var pg=pages[p];
    var body='<div class="rpt"><div class="rpt-sheet">'+
      '<div class="rpt-head"><span>民航事故调查中心</span><span>'+U.esc(a.reportNo||'')+'　密级：内部</span></div>'+
      '<div class="rpt-hdline"></div>'+
      '<div class="rpt-page">'+rptBlocks(pg.blocks)+'</div>'+
      '<div class="rpt-foot"><span>'+U.esc(a.reportNo||'')+'</span>'+
        '<span>第 '+(p+1)+' 页 / 共 '+pages.length+' 页</span></div>'+
      '</div></div>';
    var footer='<button class="btn btn-ghost" data-act="modal-close">关闭</button>'+
      '<button class="btn" data-act="rpt-page" data-d="-1"'+(p<=0?' disabled':'')+'>上一页</button>'+
      '<button class="btn" data-act="rpt-page" data-d="1"'+(p>=pages.length-1?' disabled':'')+'>下一页</button>';
    UI.modal({title:'事故调查报告',sub:(pg.title||'')+' · 第 '+(p+1)+' / '+pages.length+' 页',wide:true,
      body:body,footer:footer});
  };
  UI.rptNext=function(d){
    var a=Accident.accById(rptState.accId);
    if(!a) return;
    UI.openReport(rptState.accId,rptState.page+d);
  };

  /* ---------- 严重事故善后 ---------- */
  UI.openAftermath=function(id){
    var a=Accident.accById(id);
    if(!a||a.tier!=='severe'){UI.toast('这起事故不需要善后','','bad');return;}
    var g=G();
    var after=Accident.AFTER;
    var body='<div class="aft">'+
      '<div class="aft-hd"><span class="acc-chip sev">严重事故</span>'+
        '<b>'+U.esc(a.typeShort)+' '+U.esc(a.uidA)+' · '+U.esc(a.routeText)+'</b></div>'+
      '<div class="aft-facts">'+
        '<div><span>遇难</span><b>'+a.fatalities+' 人</b></div>'+
        '<div><span>受伤</span><b>'+a.injuries+' 人</b></div>'+
        '<div><span>已缴罚款</span><b>'+U.money(a.fine)+'</b></div>'+
        '<div><span>剩余期限</span><b>'+(g.safety&&g.safety.pending?Math.max(0,g.safety.pending.deadline-State.day()):0)+' 天</b></div>'+
      '</div>'+
      '<p class="small muted" style="line-height:1.9;margin:10px 0 4px">善后方案会决定家属与舆论的反应：'+
        '赔付越充分，声誉损失越小；拖到责任认定之后再谈最省钱，但很可能引发抗议与二次舆情。'+
        '善后方案选定后不可更改。</p>'+
      '<div class="aft-opts">'+['full','standard','cold'].map(function(k){
        var o=after[k];
        var cost=Math.round(a.fine*o.extra);
        var disabled=g.cash<cost;
        return '<button class="aft-opt'+(k==='full'?' primary':'')+'" data-act="accident-handle" data-id="'+a.id+'" data-opt="'+k+'"'+(disabled?' disabled':'')+'>'+
          '<div class="aft-opt-hd"><b>'+U.esc(o.name)+'</b><span>'+(cost?'再支出 '+U.money(cost):'无额外支出')+'</span></div>'+
          '<div class="aft-opt-desc">'+U.esc(o.desc)+'</div>'+
          '<div class="aft-opt-risk">家属抗议风险 '+(o.key==='cold'?'高':(o.key==='standard'?'中':'低'))+
            (disabled?' · 现金不足':'')+'</div>'+
        '</button>';
      }).join('')+'</div></div>';
    UI.modal({title:'事故善后',sub:'善后方案决定舆论走向',wide:true,body:body,
      footer:'<button class="btn btn-ghost" data-act="modal-close">稍后处理</button>'+
        '<button class="btn" data-act="open-report" data-id="'+a.id+'">先看调查报告</button>'});
  };

  /* ================= 彩绘工坊（单机） ================= */
  UI.openPaint=function(uid){
    var g=G();
    var a=State.fleetById(uid);
    if(!a){UI.toast('找不到这架飞机','','bad');return;}
    var sel=a.paint||null;
    var box=UI.modal({title:'彩绘工坊',sub:a.uid+' · '+acOf(a.type).short+' · 只影响这一架',wide:true,
      body:'<div class="pt-stage" id="pt-stage"></div><div class="pt-list" id="pt-list"></div>',
      footer:'<button class="btn btn-ghost" data-act="modal-close">关闭</button>'+
        '<button class="btn" data-act="paint-studio" data-uid="'+a.uid+'">自定义彩绘</button>'+
        '<button class="btn" id="pt-clear">恢复标准涂装</button>'+
        '<button class="btn btn-primary" id="pt-ok">喷涂</button>'});

    function draw(){
      var stage=document.getElementById('pt-stage');
      if(stage){
        var p=sel?PAINT_BY_ID[sel]:null;
        stage.innerHTML='<div class="pt-plane">'+ACRender.render(a.type,acLv({type:a.type,op:a.op,paint:sel}))+'</div>'+
          '<div class="pt-info"><b>'+U.esc(p?p.name:'公司标准涂装')+'</b>'+
            '<span>'+U.esc(p?p.desc:'按所属公司的标准涂装执行，全机队统一。')+'</span>'+
            (p?('<em>喷涂费用 '+U.money(p.price)+'</em>'):'')+'</div>';
      }
      var list=document.getElementById('pt-list');
      if(!list) return;
      var items=[{id:'',p:{name:'标准涂装',desc:'不打彩绘',tone:['#E9EDF1','#C7D0D8'],price:0},open:true}]
        .concat(Livery.paints().map(function(x){ return {id:x.p.id,p:x.p,open:x.open}; }));
      list.innerHTML=items.map(function(it){
        var p=it.p, on=(sel||'')===(it.id||'');
        var owned=a.paint===it.id&&it.id;
        return '<button class="pt-item'+(on?' on':'')+(it.open?'':' locked')+'" data-paint="'+(it.id||'')+'">'+
          '<i class="pt-sw" style="background:linear-gradient(135deg,'+p.tone[0]+','+p.tone[1]+')"></i>'+
          '<span class="pt-nm">'+U.esc(p.name)+'</span>'+
          '<span class="pt-px">'+(it.open?(owned?'在用':(p.price?U.money(p.price):'—')):'未解锁')+'</span>'+
          (it.open?'':'<i class="pt-lk">锁</i>')+
        '</button>';
      }).join('');
      list.querySelectorAll('[data-paint]').forEach(function(btn){
        btn.onclick=function(){
          var id=this.dataset.paint;
          if(id&&!Livery.canUsePaint(id)){
            UI.toast('这套彩绘未解锁',PAINT_BY_ID[id].unlock==='research'?'需要研究「彩绘工坊」':'需要通行证奖励','bad');
            return;
          }
          sel=id||null;
          draw();
        };
      });
    }
    draw();

    box.querySelector('#pt-ok').onclick=function(){
      if(!sel){ return apply(null,0); }
      if(a.paint===sel){UI.closeModal();return;}
      if(!Livery.canUsePaint(sel)){UI.toast('无法使用','这套彩绘还没解锁','bad');return;}
      var p=PAINT_BY_ID[sel];
      if(g.cash<p.price){UI.toast('现金不足','喷涂需要 '+U.money(p.price),'bad');return;}
      apply(sel,p.price);
    };
    box.querySelector('#pt-clear').onclick=function(){ apply(null,0); };
    function apply(id,cost){
      if(cost) g.cash-=cost;
      a.paint=id||null;
      State.emit('fleet');State.emit('cash');
      UI.closeModal();
      UI.toast(id?'已完成喷涂':'已恢复标准涂装',
        id?(PAINT_BY_ID[id].name+' · '+U.money(cost)):'',id?'gold':'');
    }
  };

  /* ---------- 自定义彩绘设计器（v4.0 · 需「彩绘工坊」研究） ---------- */
  /* 预设色板：平板/内置 WebView 里 <input type=color> 不一定弹得出来，
     给一排可直接点的色块（反馈 #69）。 */
  var PS_COLORS=['#102A45','#1D3E60','#166F6B','#B08A48','#C0392B','#2E7D32',
    '#6D4C9F','#E0E0E0','#FFFFFF','#111111'];
  function swatchRow(cur,key){
    return PS_COLORS.map(function(c){
      return '<button type="button" class="ps-sw'+(String(cur).toUpperCase()===c?' on':'')+
        '" data-key="'+key+'" data-c="'+c+'" style="background:'+c+'"></button>';
    }).join('');
  }
  UI.openPaintStudio=function(uid){
    var g=G();
    var a=State.fleetById(uid);
    if(!a){UI.toast('找不到这架飞机','','bad');return;}
    if(!window.Research||!Research.has('paint')){
      UI.confirm('彩绘工坊还没建',
        '<div class="small" style="line-height:1.9">自定义彩绘需要先完成研究 <b>「彩绘工坊」</b>（45 研究点）。<br>'+
        '建好之后你就可以自己挑图案、配色、位置和倾角，画完直接喷到某架飞机上。</div>',
        '去研究',function(){ App.switchView('research'); });
      return;
    }
    var t=AC_BY_ID[a.type];
    var st={name:'我的彩绘', shape:'chevron', c1:'#102A45', c2:'#B08A48',
      pos:50, h:42, angle:0, density:4};
    var my=State.customPaints();
    var body=
      '<div class="ps-wrap">'+
        '<div class="ps-stage" id="ps-stage"></div>'+
        '<div class="ps-form">'+
          '<label class="ps-row"><span>名称</span><input id="ps-name" maxlength="10" value="'+U.esc(st.name)+'"></label>'+
          '<label class="ps-row"><span>图案</span><select id="ps-shape">'+
            State.PAINT_SHAPES.map(function(x){return '<option value="'+x[0]+'"'+(x[0]==='chevron'?' selected':'')+'>'+x[1]+'</option>';}).join('')+
          '</select></label>'+
          '<label class="ps-row"><span>主色</span><input id="ps-c1" type="color" value="'+st.c1+'">'+
            '<em class="ps-sw-row">'+swatchRow(st.c1,'c1')+'</em></label>'+
          '<label class="ps-row"><span>辅色</span><input id="ps-c2" type="color" value="'+st.c2+'">'+
            '<em class="ps-sw-row">'+swatchRow(st.c2,'c2')+'</em></label>'+
          '<label class="ps-row"><span>位置</span><input id="ps-pos" type="range" min="0" max="100" value="'+st.pos+'"><em id="ps-pos-v">'+st.pos+'%</em></label>'+
          '<label class="ps-row"><span>厚度</span><input id="ps-h" type="range" min="5" max="92" value="'+st.h+'"><em id="ps-h-v">42%</em></label>'+
          '<label class="ps-row"><span>倾角</span><input id="ps-angle" type="range" min="-40" max="40" value="0"><em id="ps-angle-v">0°</em></label>'+
          '<label class="ps-row"><span>密度</span><input id="ps-density" type="range" min="1" max="7" value="'+st.density+'"><em id="ps-density-v">'+st.density+'</em></label>'+
        '</div>'+
      '</div>'+
      (my.length?('<div class="small muted mt8">已保存的自定义彩绘（'+my.length+'/'+8+'）：'+
        my.map(function(p){return '<span class="ps-tag">'+U.esc(p.name)+'</span>';}).join('')+'</div>'
        + '<div class="ps-del" id="ps-del">'+
          my.map(function(p){return '<button class="btn btn-sm" data-act="ps-del" data-id="'+p.id+'">删除「'+U.esc(p.name)+'」</button>';}).join('')+
        '</div>')
        :'');
    var box=UI.modal({title:'自定义彩绘',sub:t.short+' · '+a.uid+' · 只影响这一架',wide:true,
      body:body,
      footer:'<button class="btn btn-ghost" data-act="modal-close">取消</button>'+
        '<button class="btn btn-primary" id="ps-save">保存并喷涂 · '+U.money(State.CUSTOM_PAINT_PRICE)+'</button>'});

    function livePaint(){
      window.PAINT_BY_ID['__live']={
        id:'__live', name:st.name||'预览', unlock:'research', price:State.CUSTOM_PAINT_PRICE,
        tone:[st.c1,st.c2], desc:'', custom:true,
        shape:st.shape, c1:st.c1, c2:st.c2,
        pos:st.pos/100, h:st.h/100, angle:st.angle, density:st.density
      };
      return '__live';
    }
    function draw(){
      var stage=document.getElementById('ps-stage');
      if(!stage) return;
      var pid=livePaint();
      stage.innerHTML='<div class="ps-plane">'+ACRender.render(a.type,acLv({type:a.type,op:a.op,paint:pid}))+'</div>'+
        '<div class="ps-note">喷涂后只影响这一架飞机，全机队标准涂装不变。</div>';
    }
    function bindRange(id,key,label){
      var el=document.getElementById(id), out=document.getElementById(id+'-v');
      if(!el) return;
      el.oninput=function(){
        st[key]=+el.value;
        if(out) out.textContent=el.value+(label||'');
        draw();
      };
    }
    var nm=document.getElementById('ps-name');
    if(nm) nm.oninput=function(){ st.name=nm.value; };
    var shp=document.getElementById('ps-shape');
    if(shp) shp.onchange=function(){ st.shape=shp.value; draw(); };
    var c1=document.getElementById('ps-c1');
    if(c1) c1.oninput=function(){ st.c1=c1.value; draw(); };
    var c2=document.getElementById('ps-c2');
    if(c2) c2.oninput=function(){ st.c2=c2.value; draw(); };
    bindRange('ps-pos','pos','%');
    bindRange('ps-h','h','%');
    bindRange('ps-angle','angle','°');
    bindRange('ps-density','density','');
    /* 预设色板（平板友好） */
    box.addEventListener('click',function(e){
      var b=null;
      for(var n=e.target;n&&n!==box;n=n.parentNode){
        if(n.classList&&n.classList.contains('ps-sw')){b=n;break;}
      }
      if(!b) return;
      var k=b.dataset.key, c=b.dataset.c;
      if(k==='c1') st.c1=c; else st.c2=c;
      var inp=document.getElementById('ps-'+k);
      if(inp) inp.value=c;
      box.querySelectorAll('.ps-sw[data-key="'+k+'"]').forEach(function(x){
        x.classList.toggle('on',x===b);
      });
      draw();
    });
    draw();

    var save=document.getElementById('ps-save');
    if(save) save.onclick=function(){
      var p=State.CUSTOM_PAINT_PRICE;
      if(g.cash<p){UI.toast('现金不足','喷涂需要 '+U.money(p),'bad');return;}
      var r=State.addCustomPaint(st);
      if(!r.ok){UI.toast('保存失败',r.msg,'bad');return;}
      g.cash-=p;
      a.paint=r.paint.id;
      State.emit('fleet');State.emit('cash');
      delete window.PAINT_BY_ID['__live'];
      UI.closeModal();
      UI.toast('已喷涂',r.paint.name+' · '+U.money(p),'gold');
      UI.renderFleet();
    };
  };

  /* ================= 通行证（100 级 · 三档） ================= */
  var passOnly=false;
  UI.setPassOnly=function(v){ passOnly=!!v; UI.renderPass(); };
  UI.passOnly=function(){ return passOnly; };

  var TIER_TRACK=['f','p','s'];
  var TIER_CLS=['f','p','s'];

  UI.renderPass=function(){
    var body=document.getElementById('pass-body');
    if(!body||!window.Pass) return;
    var st=Pass.state, pr=Pass.progress(), tier=Pass.tier(), lv=pr.lv;
    var nf=Pass.claimable('f'), np=Pass.claimable('p'), ns=Pass.claimable('s');
    var act=document.getElementById('pass-act');
    if(act) act.innerHTML='<span class="small muted">累计经验 '+Math.round(st.xp)+' · Lv.'+lv+' / '+Pass.MAX+'</span>'+
      '<button class="btn btn-sm" data-act="pass-claim-all" data-track="f">领基础'+(nf?' ('+nf+')':'')+'</button>'+
      (tier>=1?'<button class="btn btn-sm btn-gold" data-act="pass-claim-all" data-track="p">领高级'+(np?' ('+np+')':'')+'</button>':'')+
      (tier>=2?'<button class="btn btn-sm btn-gold" data-act="pass-claim-all" data-track="s">领至尊'+(ns?' ('+ns+')':'')+'</button>':'');

    var subTxt=pr.lv>=Pass.MAX?'已满级 · 继续飞行累积经验（不再升级）':
      (Math.round(pr.cur)+' / '+Math.round(pr.next)+' 经验 · 距 Lv.'+(pr.lv+1)+' 还差 '+Math.max(0,Math.round(pr.next-pr.cur)));

    var html='<div class="pass-hero">'+
      '<div class="pass-hero-l"><div class="pass-lv-big">'+pr.lv+'</div>'+
        '<div><div class="pass-hero-t">航司通行证</div>'+
          '<div class="small muted">'+Pass.TIER_NAME[tier]+'档 · 经验 ×'+Pass.TIER_MULT[tier]+' · 共 '+Pass.MAX+' 级</div></div></div>'+
      '<div class="pass-prog"><div class="pass-prog-bar"><i style="width:'+Math.round(pr.pct*100)+'%"></i></div>'+
        '<div class="pass-prog-t small">'+subTxt+'</div></div>'+
      '</div>';

    /* 三档说明 + 解锁入口 */
    html+='<div class="ptier-grid">'+[0,1,2].map(function(t){
      var on=tier>=t;
      var btnCls=t===0?'btn-wait':(t===1?'btn-primary':'btn-gold');
      var btnTxt=t===0?'默认拥有':(t===1?(on?'已开通':'关注解锁'):(on?'已开通':'一键三连'));
      var actTyp=t===1?'pass-follow':'pass-sanlian';
      return '<div class="ptier'+(on?' on':'')+' '+TIER_CLS[t]+'">'+
        '<div class="ptier-hd"><b>'+Pass.TIER_NAME[t]+'通行证</b>'+
          '<span class="tag '+(on?'ok':'')+'">'+(on?'已解锁':'未解锁')+'</span></div>'+
        '<div class="ptier-desc">'+Pass.TIER_DESC[t]+'</div>'+
        '<div class="ptier-ft"><span>经验 ×'+Pass.TIER_MULT[t]+'</span>'+
          (t===0?'':(on?'<span class="tag gold">生效中</span>':
            '<button class="btn btn-xs '+btnCls+'" data-act="'+actTyp+'">'+btnTxt+'</button>'))+
        '</div></div>';
    }).join('')+'</div>';

    /* 权益速览：机型购买权 */
    var licAll=[];
    Pass.RW.forEach(function(r){
      if(r.s&&r.s.license) licAll.push({id:r.s.license,track:'s'});
      if(r.p&&r.p.license) licAll.push({id:r.p.license,track:'p'});
    });
    if(licAll.length){
      html+='<div class="lic-box"><div class="lic-hd"><b>机型购买权</b>'+
        '<span class="small muted">旗舰机型需要通行证权益才能引进</span></div><div class="lic-list">'+
        licAll.map(function(x){
          var t=AC_BY_ID[x.id]||{short:x.id};
          var has=Pass.hasLic(x.id);
          return '<span class="lic-chip'+(has?' on':'')+'">'+U.esc(t.short)+
            '<i>'+(x.track==='s'?'至尊':'高级')+'</i>'+(has?' ✓':'')+'</span>';
        }).join('')+'</div></div>';
    }

    html+='<div class="pass-legend">'+
      '<span><i class="dot free"></i>基础</span>'+
      '<span><i class="dot prem"></i>高级（关注）</span>'+
      '<span><i class="dot sup"></i>至尊（关注 + 三连）</span>'+
      '<button class="chip right'+(passOnly?' on':'')+'" data-act="pass-only">'+(passOnly?'只看可领取':'显示全部')+'</button>'+
      '</div>';

    var rows=[];
    for(var i=0;i<Pass.MAX;i++){
      if(passOnly&&!rowClaimable(i,tier,lv,st)) continue;
      rows.push(passRow(Pass.RW[i],i,st,tier,lv));
    }
    if(!rows.length){
      rows.push('<div class="empty"><b>暂时没有可领取的奖励</b><p>继续飞行累积经验，升级后会有新的奖励。</p></div>');
    }
    if(window.Community) html+=Community.foot();
    html+='<div class="pass-head"><span>等级</span><span>基础</span><span>高级</span><span>至尊</span></div>';
    html+='<div class="pass-list">'+rows.join('')+'</div>';
    body.innerHTML=html;
  };

  function rowClaimable(i,tier,lv,st){
    if(lv<i+1) return false;
    return TIER_TRACK.some(function(t){
      var r=Pass.RW[i]&&Pass.RW[i][t];
      if(!r) return false;
      var need=t==='p'?1:(t==='s'?2:0);
      if(tier<need) return false;
      var key=(i+1)+(t==='s'?'s':t);
      return !(st.claimed&&st.claimed[key]);
    });
  }

  function passRow(row,i,st,tier,cur){
    var lv=i+1;
    /* 当前等级由调用方算一次传进来：以前每行都调一次 Pass.level()（内部还要循环），
       100 行就是 100 次重复计算 */
    var reached=cur>=lv;
    var cls='pass-row'+(reached?' reached':'')+(lv%10===0?' milestone':'')+(lv===Pass.MAX?' final':'');
    return '<div class="'+cls+'">'+
      '<div class="pass-lv"><b>'+lv+'</b><span>'+(lv%10===0?'里程碑':'LV')+'</span></div>'+
      passCell(row.f,'f',i,st,reached,tier)+
      passCell(row.p,'p',i,st,reached,tier)+
      passCell(row.s,'s',i,st,reached,tier)+
    '</div>';
  }

  function passCell(r,track,i,st,reached,tier){
    if(!r) return '<div class="pass-cell empty">—</div>';
    var lv=i+1;
    var key=lv+(track==='s'?'s':track);
    var claimed=!!(st.claimed&&st.claimed[key]);
    var needT=track==='p'?1:(track==='s'?2:0);
    var lockT=tier<needT;
    var txt=Pass.rewardText(r), sub='';
    if(r.license){
      var lt=AC_BY_ID[r.license];
      txt=(lt?lt.short:r.license)+' 购买权';
      sub=Pass.hasLic(r.license)?'已获得':(track==='s'?'至尊专属':'高级专属');
    }else if(r.livery!=null){
      var ps=Livery.PRESETS[r.livery];
      txt='涂装「'+(ps?ps.name:'限定')+'」';
      sub=((st.unlocked||[]).indexOf(r.livery)>=0)?'已拥有':'限定涂装';
    }else if(r.paint){
      sub=Pass.hasPaint(r.paint)?'已获得':'单机彩绘';
    }else{
      sub=Pass.rewardSub(r);
    }
    var btn;
    if(claimed) btn='<button class="btn btn-sm" disabled>已领取</button>';
    else if(!reached) btn='<button class="btn btn-sm" disabled>未解锁</button>';
    else if(lockT) btn='<button class="btn btn-sm btn-wait" data-act="'+(track==='s'?'pass-sanlian':'pass-follow')+'">'+
      (track==='s'?'去三连':'去关注')+'</button>';
    else btn='<button class="btn btn-sm btn-primary" data-act="pass-claim" data-i="'+i+'" data-track="'+track+'">领取</button>';
    return '<div class="pass-cell '+track+(claimed?' claimed':'')+(reached?' ready':'')+(lockT?' lockt':'')+'">'+
      '<div class="pass-rw"><b>'+txt+'</b>'+(sub?'<small>'+U.esc(sub)+'</small>':'')+'</div>'+btn+'</div>';
  }

  /* 视图 → 渲染函数。以前 renderAll 一次把 13 个视图全画一遍（读档那一拍要卡好几秒），
     其实同一时刻只有一个视图看得见；其余视图在 switchView 里本来就会重画，
     所以这里只画当前那一个。 */
  var VIEW_FN={
    fleet:'renderFleet', market:'renderMarket', routes:'renderRoutes', fly:'renderFly',
    peers:'renderPeers', pass:'renderPass', service:'renderService',
    airports:'renderAirports', finance:'renderFinance', hq:'renderHQ',
    subs:'renderSubs', research:'renderResearch', safety:'renderSafety'
  };
  UI.renderView=function(v){
    var n=VIEW_FN[v];
    if(!n||!UI[n]) return false;
    try{ UI[n](); return true; }catch(e){ console.warn('[ui] render '+v+' failed',e); return false; }
  };
  UI.renderAll=function(){
    var cur=(window.App&&App.view)?App.view():'map';
    if(cur==='map'){ if(window.MapView&&MapView.refresh) MapView.refresh(); return; }
    UI.renderView(cur);
  };


  window.UI=UI;
})();
