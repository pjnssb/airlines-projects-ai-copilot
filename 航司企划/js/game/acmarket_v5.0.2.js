/* ============================================================
   飞机市场与拍卖行（v4.0）
   ------------------------------------------------------------
   两个方向：
   1) 第三方拍卖 —— 其他航司挂出的二手飞机。玩家可以「出价」竞拍（出价时
      现金即被冻结），也可以「一口价」直接买断。时间到了由最高出价者成交，
      被别的公司超越会把冻结的钱全额退回。
   2) 我的挂牌 —— 玩家把自有飞机挂上市场、自定义要价，其他航司每小时往上
      加价，加到你的要价就成交；三天没人接盘则流拍退回机队。
   An-225 这类机型不在购机市场出售（t.market），只能在这里拍，
   每个自然周投放 5 架。
   ============================================================ */
(function(){
  var AI_NAMES=['长风航空','远岫航空','青麓航空','北辰航空','海晏航空','雁栖航空','云梦航空','拾光航空',
    '南风航空','归屿航空','星槎航空','望舒航空','流火航空','白露航空','既白航空','东篱航空'];

  /* ---------- 竞争对手档案 ----------
     平台没有跨玩家联机（见 README 里共享存储的结论），但「像真人」完全可以
     做出来：每个名字固定一家航司的底子——风格决定它敢加到多高、会不会压线
     抢，配色与成立年份让玩家记住「又是北辰在跟我抢」。全是确定性数据，
     不进存档也能算出来，老存档里的旧名字也会自动补一份档案。 */
  var STYLES={
    aggr:{s:'激进',cap:1.34,p:.34,late:true, an:0.06,m:'价高者得，从不看估值'},
    calm:{s:'稳健',cap:1.19,p:.28,late:false,an:0.00,m:'只买算得过账的飞机'},
    deal:{s:'捡漏',cap:1.07,p:.22,late:true, an:-0.02,m:'低于估值才出手，最后两小时捡尾盘'},
    coll:{s:'收藏',cap:1.24,p:.26,late:true, an:0.14,m:'稀有货不问价，An-225 必抢'}
  };
  /* 名字 → [风格, 主色, 成立年, 机队规模] */
  var HOUSE={
    '长风航空':['aggr','#B0453C',1998,126],
    '远岫航空':['calm','#2C6E7F',2004,88],
    '青麓航空':['deal','#6B7A3A',2011,41],
    '北辰航空':['aggr','#8A5A3B',1996,152],
    '海晏航空':['calm','#4A5D8A',2001,103],
    '雁栖航空':['coll','#8A4A6B',1993,37],
    '云梦航空':['deal','#3F6B4E',2013,29],
    '拾光航空':['calm','#9A7B33',2007,64],
    '南风航空':['aggr','#B0453C',1999,118],
    '归屿航空':['coll','#2C6E7F',1991,45],
    '星槎航空':['calm','#6B7A3A',2009,57],
    '望舒航空':['deal','#8A5A3B',2015,22],
    '流火航空':['aggr','#8A4A6B',2002,96],
    '白露航空':['calm','#3F6B4E',2006,73],
    '既白航空':['coll','#4A5D8A',1994,33],
    '东篱航空':['deal','#9A7B33',2012,26]
  };
  var PALETTE=['#B0453C','#2C6E7F','#6B7A3A','#8A5A3B','#4A5D8A','#8A4A6B','#3F6B4E','#9A7B33'];
  var STYLE_KEYS=['aggr','calm','deal','coll'];

  function hashName(n){
    var h=0; n=String(n||'');
    for(var i=0;i<n.length;i++) h=(h*131+n.charCodeAt(i))>>>0;
    return h;
  }
  function persona(name){
    name=String(name||'');
    var row=HOUSE[name], st, color, yr, fl;
    if(row){ st=STYLES[row[0]]; color=row[1]; yr=row[2]; fl=row[3]; }
    else{
      var h=hashName(name||'?');
      st=STYLES[STYLE_KEYS[h%4]]; color=PALETTE[h%8];
      yr=1992+(h%32); fl=16+(h%160);
    }
    return {name:name,style:st.s,cap:st.cap,p:st.p,late:st.late,an:st.an,
      motto:st.m,color:color,since:yr,fleet:fl};
  }

  var LIST_HOURS=48;      // 第三方拍卖挂多久
  var MINE_HOURS=72;      // 我的挂牌挂多久
  var AN_PER_WEEK=5;      // An-225 每周投放量
  var STOCK_TARGET=6;     // 常规二手挂牌保持几件

  function G(){return window.State?State.G:null;}
  function short(id){ return (window.AC_BY_ID&&AC_BY_ID[id]||{}).short||id; }
  function rk(v,u){ u=u||100000; return Math.round(v/u)*u; }
  function randName(){ return AI_NAMES[Math.floor(Math.random()*AI_NAMES.length)]; }

  /* ---------- 数据结构 ---------- */
  function mkt(g){
    g=g||G(); if(!g) return null;
    if(!g.mkt||typeof g.mkt!=='object') g.mkt={};
    return g.mkt;
  }
  function normalize(g){
    g=g||G(); if(!g) return null;
    var m=mkt(g);
    if(!Array.isArray(m.listings)) m.listings=[];
    if(!Array.isArray(m.mine)) m.mine=[];
    if(!Array.isArray(m.history)) m.history=[];
    if(typeof m.seq!=='number'||!isFinite(m.seq)) m.seq=1;
    if(typeof m.week!=='number'||!isFinite(m.week)) m.week=0;
    if(typeof m.anWeek!=='number'||!isFinite(m.anWeek)) m.anWeek=-1;
    if(typeof m.anLeft!=='number'||!isFinite(m.anLeft)) m.anLeft=0;
    if(typeof m.lastH!=='number'||!isFinite(m.lastH)) m.lastH=-1;
    var ok3=function(l){ return l&&typeof l==='object'&&AC_BY_ID[l.type]; };
    m.listings=m.listings.filter(ok3);
    m.mine=m.mine.filter(ok3);
    m.history=m.history.filter(function(h){return h&&typeof h==='object'&&AC_BY_ID[h.type];});
    if(m.history.length>20) m.history.length=20;
    /* 拍品：top 是字符串状态（''/'you'/'ai'），cur 是当前价 */
    m.listings.forEach(function(l){
      if(typeof l.cur!=='number'||!isFinite(l.cur)) l.cur=Math.max(1e5,+l.ask||1e6);
      if(typeof l.ask!=='number'||!isFinite(l.ask)) l.ask=l.cur;
      if(typeof l.step!=='number'||l.step<=0) l.step=Math.max(100000,rk(l.ask*0.05));
      if(typeof l.cond!=='number'||!isFinite(l.cond)) l.cond=80;
      if(typeof l.ends!=='number'||!isFinite(l.ends)) l.ends=0;
      if(typeof l.myBid!=='number'||!isFinite(l.myBid)) l.myBid=0;
      if(typeof l.bidN!=='number'||!isFinite(l.bidN)) l.bidN=0;
      if(l.top!=='you'&&l.top!=='ai') l.top='';
      if(typeof l.rival!=='string'||!l.rival) l.rival=l.seller||l.topBy||randName();
      if(typeof l.v0!=='number'||!isFinite(l.v0)) l.v0=U.rint(5,26);
      fixLog(l);
    });
    /* 我的挂牌：bid 是数字（当前最高出价），别和拍品的 top 混用 */
    m.mine.forEach(function(l){
      if(typeof l.price!=='number'||!isFinite(l.price)) l.price=Math.max(1e5,+l.ask||1e6);
      if(typeof l.ask!=='number'||!isFinite(l.ask)) l.ask=l.price;
      if(typeof l.cond!=='number'||!isFinite(l.cond)) l.cond=80;
      if(typeof l.ends!=='number'||!isFinite(l.ends)) l.ends=0;
      if(typeof l.bid!=='number'||!isFinite(l.bid)) l.bid=0;
      if(typeof l.bidN!=='number'||!isFinite(l.bidN)) l.bidN=0;
      if(typeof l.bidBy!=='string') l.bidBy='';
      if(typeof l.want!=='string'||!l.want) l.want=randName();
      if(typeof l.v0!=='number'||!isFinite(l.v0)) l.v0=U.rint(4,20);
      fixLog(l);
    });
    m.history.forEach(function(h){
      if(typeof h.buyer!=='string') h.buyer='';
      if(typeof h.via!=='string') h.via='auction';
      if(typeof h.bids!=='number'||!isFinite(h.bids)) h.bids=0;
      if(typeof h.ref!=='number'||!isFinite(h.ref)||h.ref<=0) h.ref=0;
    });
    return m;
  }

  /* 竞价流水：只保留最近 12 条，老存档没有这个字段就补空数组 */
  function fixLog(l){
    if(!Array.isArray(l.log)){ l.log=[]; return; }
    var bad=false;
    for(var i=0;i<l.log.length;i++){
      var b=l.log[i];
      if(!b||typeof b!=='object'||typeof b.amt!=='number'){ bad=true; break; }
    }
    if(bad) l.log=l.log.filter(function(x){ return x&&typeof x==='object'&&typeof x.amt==='number'; });
    if(l.log.length>12) l.log=l.log.slice(-12);
  }
  function pushBid(l,by,amt,kind,g){
    if(!Array.isArray(l.log)) l.log=[];
    l.log.push({h:Math.round((g.hour||0)*10)/10, by:String(by||''), amt:Math.round(+amt||0), k:kind||'ai'});
    if(l.log.length>12) l.log=l.log.slice(-12);
  }

  /* ---------- 估值 ---------- */
  /* 二手残值：机况是主要变量；绝版机体（market）额外溢价 */
  function fairValue(typeId,cond){
    var t=AC_BY_ID[typeId]; if(!t) return 0;
    var c=Math.max(0,Math.min(100,+cond||80));
    var v=t.price*(0.30+0.55*(c/100));
    if(t.market) v*=1.15;
    return rk(v);
  }
  function buyNowPrice(l){
    if(!l) return 0;
    var fv=fairValue(l.type,l.cond);
    var v=Math.max(fv*1.42,l.cur*1.18);
    return rk(v);
  }
  function stepOf(v){ return Math.max(100000,rk(v*0.05)); }

  /* ---------- 生成第三方挂牌 ---------- */
  function poolTypes(g){
    var tier=0;
    for(var i=TIER_REP.length-1;i>=0;i--){ if((g.rep||0)>=TIER_REP[i]){tier=i;break;} }
    return AIRCRAFT.filter(function(t){
      if(t.market||t.cat==='super') return false;
      if(t.tier>Math.min(3,tier+1)) return false;
      /* 还没拿到资质的机型不铺货：否则玩家拍了也飞不了，纯坑 */
      if(window.State&&State.researchGate&&State.researchGate(t.id)) return false;
      return true;
    });
  }
  function freshListing(g,typeId,opt){
    opt=opt||{};
    var t=AC_BY_ID[typeId]; if(!t) return null;
    var cond=opt.cond!=null?opt.cond:U.rint(52,96);
    var ask=opt.ask!=null?opt.ask:rk(fairValue(typeId,cond)*(0.45+Math.random()*0.3));
    var m=mkt(g);
    var seller=opt.seller||randName();
    var rival=randName();
    var l={
      id:'M'+(m.seq++), type:typeId, cond:cond,
      paint:null,
      ask:ask, cur:ask, step:stepOf(ask),
      ends:(g.hour||0)+(opt.hours!=null?opt.hours:(LIST_HOURS+U.rint(0,20))),
      top:'', topBy:'', myBid:0, bidN:0, rival:rival, v0:U.rint(5,26),
      log:[{h:Math.round((g.hour||0)*10)/10, by:seller, amt:ask, k:'start'}],
      seller:seller,
      an:!!t.market
    };
    return l;
  }
  function ensureStock(g){
    var m=mkt(g); if(!m) return;
    var live=m.listings.filter(function(l){return !l.an;}).length;
    var pool=poolTypes(g);
    var guard=0;
    while(live<STOCK_TARGET&&guard++<12){
      if(!pool.length) return;
      var t=pool[Math.floor(Math.random()*pool.length)];
      var l=freshListing(g,t.id);
      if(!l) return;
      m.listings.push(l); live++;
    }
  }

  /* ---------- 每周投放：An-225 ---------- */
  function weekRefresh(g,m){
    var wk=Math.floor(((window.State?State.day():1)-1)/7);
    if(m.anWeek===wk) return;
    m.anWeek=wk; m.anLeft=AN_PER_WEEK;
    var t=AC_BY_ID['AN225'];
    if(t){
      for(var i=0;i<AN_PER_WEEK;i++){
        var cond=U.rint(60,94);
        var base=fairValue('AN225',cond);
        var seller=AI_NAMES[(wk*3+i)%AI_NAMES.length];
        var rival=AI_NAMES[(wk*5+i*3+2)%AI_NAMES.length];
        if(rival===seller) rival=AI_NAMES[(wk*5+i*3+3)%AI_NAMES.length];
        var ask0=rk(base*(0.52+i*0.05));
        m.listings.push({
          id:'M'+(m.seq++), type:'AN225', cond:cond, paint:null,
          ask:ask0, cur:ask0,
          step:rk(base*0.06,1000000),
          ends:(g.hour||0)+16+i*26,
          top:'', topBy:'', myBid:0, bidN:0, rival:rival, v0:U.rint(18,46),
          log:[{h:Math.round((g.hour||0)*10)/10, by:seller, amt:ask0, k:'start'}],
          seller:seller,
          an:true, wk:wk
        });
      }
      State.log('飞机市场新一周开市：An-225 投放 '+AN_PER_WEEK+' 架，这种机体只在本市场流通','fleet');
    }
    ensureStock(g);
  }

  /* 本周还能拍到的 An-225 数量 = 本周投放且仍在架的拍品数。
     不能用「计数器逐次扣减」：跳周时上一周的旧货结算会把本周额度扣光。 */
  function anLeftOf(m){
    m=m||normalize();
    if(!m) return 0;
    var live=m.listings.filter(function(l){return l.an&&l.wk===m.anWeek;}).length;
    return Math.min(AN_PER_WEEK,Math.max(0,live));
  }

  /* ---------- 成交 / 退钱 ---------- */
  function refund(g,l){
    if(l&&l.myBid>0){ g.cash+=l.myBid; l.myBid=0; }
  }
  function deliver(g,l){
    var a={
      uid:'A'+(g.seq.ac++), type:l.type, mode:'own',
      op:Math.max(0,Math.min((g.subs||[]).length,+(window.State?State.activeOp():0)||0)),
      paint:l.paint||null,
      cond:Math.max(20,Math.round(l.cond||80)),
      hours:U.rint(2500,26000), cycles:U.rint(600,6800),
      status:'idle', routeId:null, flight:null, nextDep:(g.hour||0)+1.5,
      lease:0, age:Math.max(0,Math.round((100-(l.cond||80))/8)),
      maintLeft:100, engine:100, delivered:State.day(), spots:0
    };
    g.fleet.push(a);
    return a;
  }
  function pushHistory(m,o){
    m.history.unshift(o);
    if(m.history.length>20) m.history.length=20;
  }

  /* ---------- 拍卖推进（每小时一次） ----------
     每次出手先问「谁在跟」：每家航司有固定风格与心理价位上限，
     激进派敢加到估值 1.34 倍、捡漏派只肯在估值下方出手且专挑最后两小时。
     同一场里有 25% 概率换第二家进来抢，避免整场只有一个人在加价。 */
  function aiBid(g,l){
    var fv=fairValue(l.type,l.cond);
    var left=l.ends-g.hour;
    var who=persona(l.rival||l.seller);
    if(Math.random()<0.25){
      var alt=randName();
      if(alt!==who.name) who=persona(alt);
    }
    var cap=fv*(who.cap+(l.an?who.an:0));
    if(l.cur>=cap) return;                   /* 到心理价位了，收手 */
    if(left<2&&!who.late) return;            /* 稳健派不压线 */
    var p=who.p*(l.top==='you'?0.9:1.1);
    if(Math.random()>p) return;
    var nx=l.cur+l.step;
    if(nx>cap) return;
    if(l.top==='you'){
      refund(g,l);
      State.log('飞机市场：你在 '+short(l.type)+' 的竞价被 '+who.name+'（'+who.style+'）超越，冻结款已退回','bad');
    }
    l.cur=nx; l.step=stepOf(nx);
    l.top='ai'; l.topBy=who.name; l.bidN++;
    pushBid(l,who.name,nx,'ai',g);
  }
  function settle(g,m,l,idx){
    var t=short(l.type);
    if(l.top==='you'&&l.myBid>0){
      deliver(g,l);
      State.log('拍卖成交：'+t+' 已编入机队，成交价 '+U.money(l.myBid),'good');
      if(window.Toast) Toast.show('拍卖成交',t+' 已入列 · '+U.money(l.myBid),'gold');
      pushHistory(m,{type:l.type,cond:l.cond,price:l.myBid,day:State.day(),mine:false,
        buyer:'你',via:'auction',bids:l.bidN,ref:fairValue(l.type,l.cond),
        seller:l.seller,top:l.topBy||''});
      State.emit('fleet');
    }else{
      if(l.myBid>0) refund(g,l);
      if(l.top==='ai'&&l.bidN>0){
        State.log('飞机市场：'+t+' 被 '+l.topBy+' 拍走（'+U.money(l.cur)+'，'+l.bidN+' 轮竞价）','other');
        pushHistory(m,{type:l.type,cond:l.cond,price:l.cur,day:State.day(),mine:false,
          buyer:l.topBy,via:'lost',bids:l.bidN,ref:fairValue(l.type,l.cond),
          seller:l.seller,top:l.topBy||''});
      }else{
        State.log('飞机市场：'+t+' 流拍，没有航司出价','other');
      }
    }
    m.listings.splice(idx,1);
  }

  /* ---------- 我的挂牌推进 ----------
     买家也有画像：先由一位「意向买家」盯上（s.want），它按自己的心理价位
     一轮轮加价，加到位就成交。成交后凭证上写清楚是谁接的盘。 */
  function aiBuy(g,m,s,idx){
    var fair=fairValue(s.type,s.cond);
    var realAsking=Math.max(1,+s.price||1);
    if(s.bid<realAsking){
      var buyer=persona(s.want||(s.want=randName()));
      var chance=(realAsking<=fair*1.05)?0.30:(realAsking<=fair*1.35?0.16:0.05);
      if(Math.random()<chance){
        var st=Math.max(100000,rk(realAsking*0.06));
        var nxt=s.bid>0?(s.bid+st):rk(realAsking*0.74);
        /* v3.9.9：玩家挂牌的买家不溢价，最高只按估值（fair）接盘。
           以前这里是 fair×(0.98+风格上限×0.14)，激进派能出到 fair 的 1.16 倍；
           再配上偏低的历史买断价，「租机 → 立即买断 → 挂市场」就是一条刷钱路径。
           现在二手端封顶在 fair，而买断价最便宜也要新机价的 0.48（机况 0 时）
           仍高于同机况的 fair（0.30），两头一夹，套利空间为负。
           注意：封顶取 fair 而不是 fair×0.99 —— 按估值原价挂牌的玩家仍要能卖掉。 */
        var cap=fair;
        /* 加价压到心理价位为止，但最后一步允许直接顶到要价 —— 否则
           「出价停在要价下面一跳」会变成永远差一点成交。 */
        if(nxt>cap) nxt=cap;
        if(nxt>s.bid){
          s.bid=Math.min(realAsking,nxt);
          s.bidN=(s.bidN||0)+1;
          s.bidBy=buyer.name;
          pushBid(s,buyer.name,s.bid,'ai',g);
          if(Math.random()<0.6)
            State.log('飞机市场：'+buyer.name+'（'+buyer.style+'）对你的 '+short(s.type)+' 出价 '+U.money(s.bid),'other');
        }
      }
    }
    if(s.bid>=realAsking){
      var who=s.bidBy||persona(s.want).name;
      g.cash+=realAsking;
      State.log('挂牌成交：'+short(s.type)+' 被 '+who+' 以 '+U.money(realAsking)+' 买走，款项已入账','good');
      if(window.Toast) Toast.show('挂牌成交',short(s.type)+' · '+U.money(realAsking)+' · '+who,'gold');
      pushHistory(m,{type:s.type,cond:s.cond,price:realAsking,day:State.day(),mine:true,
        buyer:who,via:'listing',bids:s.bidN||1,ref:fairValue(s.type,s.cond)});
      m.mine.splice(idx,1);
      State.emit('cash');
    }
  }
  function restore(g,s){
    var op=Math.max(0,Math.min((g.subs||[]).length,+s.op||0));
    var a={
      uid:'A'+(g.seq.ac++), type:s.type, mode:'own', op:op,
      paint:s.paint||null, cond:Math.max(20,Math.round(s.cond||80)),
      hours:U.rint(1500,20000), cycles:U.rint(400,5200),
      status:'idle', routeId:null, flight:null, nextDep:(g.hour||0)+1.5,
      lease:0, age:Math.max(0,Math.round((100-(s.cond||80))/8)),
      maintLeft:100, engine:100, delivered:State.day(), spots:0
    };
    g.fleet.push(a);
    return a;
  }
  function expireMine(g,m,s,idx){
    restore(g,s);
    State.log('挂牌流拍：'+short(s.type)+' 挂了三天没人接盘，已退回机队','bad');
    m.mine.splice(idx,1);
    State.emit('fleet');
  }

  /* ---------- 主循环钩子 ---------- */
  function tick(g){
    g=g||G(); if(!g) return;
    var m=normalize(g); if(!m) return;
    var h=Math.floor(g.hour||0);
    if(m.lastH===h) return;
    m.lastH=h;

    weekRefresh(g,m);

    for(var i=m.listings.length-1;i>=0;i--){
      var l=m.listings[i];
      if(!l){ m.listings.splice(i,1); continue; }
      if(g.hour>=l.ends){ settle(g,m,l,i); continue; }
      aiBid(g,l);
    }
    for(var j=m.mine.length-1;j>=0;j--){
      var s=m.mine[j];
      if(!s){ m.mine.splice(j,1); continue; }
      if(g.hour>=s.ends){ expireMine(g,m,s,j); continue; }
      aiBuy(g,m,s,j);
    }
    ensureStock(g);
  }

  /* ---------- 玩家动作 ---------- */
  function findListing(g,id){
    var m=normalize(g);
    for(var i=0;i<m.listings.length;i++){ if(m.listings[i].id===id) return m.listings[i]; }
    return null;
  }
  function findMine(g,id){
    var m=normalize(g);
    for(var i=0;i<m.mine.length;i++){ if(m.mine[i].id===id) return m.mine[i]; }
    return null;
  }
  /* 市场机型也要过资质关：An-225 得先有货运运营研究 */
  function gateFor(typeId){
    if(!window.State||!State.researchGate) return null;
    return State.researchGate(typeId);
  }

  function bid(id){
    var g=G(); if(!g) return {ok:false,msg:'存档未加载'};
    var m=normalize(g);
    var l=findListing(g,id);
    if(!l) return {ok:false,msg:'这件拍品已经结束了'};
    if(g.hour>=l.ends) return {ok:false,msg:'这场拍卖已经结束'};
    if(l.top==='you') return {ok:false,msg:'你已经是最高出价了'};
    var gate=gateFor(l.type);
    if(gate) return {ok:false,needResearch:true,msg:gate};
    var need=l.cur+l.step;
    if(g.cash<need) return {ok:false,msg:'现金不足，本轮出价需要 '+U.money(need)};
    g.cash-=need;
    l.myBid=need; l.cur=need; l.step=stepOf(need);
    l.top='you'; l.topBy='你'; l.bidN++;
    pushBid(l,'你',need,'you',g);
    State.log('拍卖出价：'+short(l.type)+' '+U.money(need)+'（当前最高）','other');
    State.emit('cash');
    return {ok:true,price:need};
  }

  function buyNow(id){
    var g=G(); if(!g) return {ok:false,msg:'存档未加载'};
    var m=normalize(g);
    var l=findListing(g,id);
    if(!l) return {ok:false,msg:'这件拍品已经结束了'};
    var gate=gateFor(l.type);
    if(gate) return {ok:false,needResearch:true,msg:gate};
    var price=buyNowPrice(l);
    if(g.cash<price) return {ok:false,msg:'现金不足，一口价 '+U.money(price)};
    g.cash-=price;
    if(l.myBid>0){ g.cash+=l.myBid; l.myBid=0; }
    deliver(g,l);
    State.log('一口价买断：'+short(l.type)+'（'+U.money(price)+'）','fleet');
    if(window.Toast) Toast.show('买断成功',short(l.type)+' 已入列','gold');
    pushHistory(m,{type:l.type,cond:l.cond,price:price,day:State.day(),mine:false,
      buyer:'你',via:'buynow',bids:l.bidN,ref:fairValue(l.type,l.cond),seller:l.seller});
    var idx=m.listings.indexOf(l);
    if(idx>=0) m.listings.splice(idx,1);
    ensureStock(g);
    State.emit('fleet'); State.emit('cash');
    return {ok:true,price:price};
  }

  function listMine(uid,price){
    var g=G(); if(!g) return {ok:false,msg:'存档未加载'};
    var a=State.fleetById(uid);
    if(!a) return {ok:false,msg:'没有这架飞机'};
    var t=AC_BY_ID[a.type]; if(!t) return {ok:false,msg:'机型数据缺失'};
    if(a.mode!=='own') return {ok:false,msg:'租赁的飞机不能上架，请先买断'};
    /* 刚买断的飞机 48 小时内不能转手：堵「租机→买断→挂市场」的套利 */
    if(a.buyoutAt!=null&&(g.hour||0)-a.buyoutAt<48)
      return {ok:false,msg:'刚买断的飞机 48 小时内不能转手（避免租机套利）'};
    if(a.status==='flying') return {ok:false,msg:'飞机正在执行航班，落地后再上架'};
    if(a.status==='maint') return {ok:false,msg:'飞机正在定检，出库后再上架'};
    /* v5.0.1（刷钱漏洞）：挂牌拍卖中的子公司，其机队不许单独上架变卖，
       否则能「子公司挂天价 + 飞机单独卖」两头套现。 */
    if(window.Capital&&Capital.frozenOp&&Capital.frozenOp()===+a.op)
      return {ok:false,msg:'这架飞机所属的子公司正在拍卖中，资产已冻结，撤拍后才能单独处置'};
    price=Math.round(+price||0);
    var minP=Math.max(500000,rk(t.price*0.18));
    if(price<minP) return {ok:false,msg:'挂牌价太低，至少要 '+U.money(minP)};
    if(price>t.price*3) return {ok:false,msg:'挂牌价高得离谱，没人会看（上限 '+U.money(t.price*3)+'）'};
    if(a.routeId){
      var r=State.routeById(a.routeId);
      if(r) r.aircraft=r.aircraft.filter(function(x){return x!==uid;});
    }
    g.fleet=g.fleet.filter(function(x){return x.uid!==uid;});
    var m=normalize(g);
    var l={
      id:'U'+(m.seq++), type:a.type, cond:Math.round(a.cond||80), paint:a.paint||null,
      price:price, ask:price, cur:price, step:stepOf(price),
      ends:(g.hour||0)+MINE_HOURS, bid:0, bidN:0, bidBy:'',
      want:randName(), v0:U.rint(4,20),
      log:[{h:Math.round((g.hour||0)*10)/10, by:g.airline.name, amt:price, k:'start'}],
      seller:g.airline.name, op:+a.op||0, mine:true
    };
    m.mine.push(l);
    State.log('已上架：'+t.short+' 挂牌 '+U.money(price)+'，等买家出价','fleet');
    State.emit('fleet'); State.emit('routes');
    return {ok:true,id:l.id,price:price};
  }

  function cancelMine(id){
    var g=G(); if(!g) return {ok:false,msg:'存档未加载'};
    var m=normalize(g);
    var s=findMine(g,id);
    if(!s) return {ok:false,msg:'没有这条挂牌'};
    restore(g,s);
    m.mine.splice(m.mine.indexOf(s),1);
    State.log('已撤下挂牌：'+short(s.type),'fleet');
    State.emit('fleet');
    return {ok:true};
  }

  window.AcMarket={
    normalize:normalize,
    get data(){ var g=G(); return g?normalize(g):null; },
    listings:function(){ var g=G(); if(!g) return []; return normalize(g).listings.slice(); },
    mine:function(){ var g=G(); if(!g) return []; return normalize(g).mine.slice(); },
    history:function(){ var g=G(); if(!g) return []; return normalize(g).history.slice(); },
    anLeft:function(){ var g=G(); if(!g) return 0; return anLeftOf(normalize(g)); },
    fairValue:fairValue, buyNowPrice:buyNowPrice, stepOf:stepOf,
    persona:persona, AI_NAMES:AI_NAMES.slice(),
    bid:bid, buyNow:buyNow, listMine:listMine, cancelMine:cancelMine,
    tick:tick, AN_PER_WEEK:AN_PER_WEEK, MINE_HOURS:MINE_HOURS, LIST_HOURS:LIST_HOURS
  };
})();
