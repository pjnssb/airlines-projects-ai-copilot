/* ============================================================
   资本市场（v4.0）
   ------------------------------------------------------------
   #6 投资广场：投资竞争对手 / 同行玩家的公司，按持股比例每天分红；
      也可以出售自己航司的一部分股权换取现金，之后按比例分出利润。
   #7 子公司拍卖行：把子公司挂到市场上竞拍出售；也能拍下别人挂的子公司。
      「栏位不足则无法竞拍」——子公司上限 5 家，位置不够直接拦下。

   所有状态都在 G.cap 里，老存档由 normalize 补齐。
   ============================================================ */
(function(){
  var C={};
  var WEEK_H=24*7;
  var AUC_HOURS=48;          // 一场拍卖挂 48 小时
  var AUC_FEE=0.03;          // 成交佣金 3%
  var MIN_FAIR=2e7;          // 没有这个估值的子公司不许挂牌（空壳卖天价的老漏洞）
  var MAX_MULT=2.2;          // 要价上限 = 估值 × 2.2（再高不会有买家）
  var MAX_STAKE=0.30;        // 单家公司最多持有 30%
  var MAX_SELL=0.25;         // 最多出让 25% 给外部投资人

  function G(){ return window.State?State.G:null; }
  function now(){ return G()?G().hour:0; }
  function dayIdx(){ return G()?Math.floor(G().hour/24):0; }

  function normalize(g){
    g=g||G(); if(!g) return null;
    var c=g.cap;
    if(!c||typeof c!=='object') c=g.cap={};
    if(!Array.isArray(c.inv)) c.inv=[];
    if(!Array.isArray(c.listed)) c.listed=[];
    if(!Array.isArray(c.hist)) c.hist=[];
    if(c.mine==null) c.mine=null;
    if(typeof c.week!=='number'||!isFinite(c.week)) c.week=-1;
    if(typeof c.lastTick!=='number'||!isFinite(c.lastTick)) c.lastTick=-1;
    c.inv=c.inv.filter(function(x){ return x&&typeof x==='object'&&x.id; });
    c.inv.forEach(function(x){
      if(typeof x.stake!=='number'||!isFinite(x.stake)) x.stake=0;
      if(typeof x.amount!=='number'||!isFinite(x.amount)) x.amount=0;
      if(typeof x.paid!=='number'||!isFinite(x.paid)) x.paid=0;
      if(typeof x.perDay!=='number'||!isFinite(x.perDay)) x.perDay=0;
    });
    c.listed=c.listed.filter(function(x){ return x&&x.id&&AIRPORT_BY_CODE[x.hq]; });
    c.listed.forEach(function(x){
      if(typeof x.cur!=='number'||!isFinite(x.cur)) x.cur=+x.ask||1e8;
      if(typeof x.ask!=='number'||!isFinite(x.ask)) x.ask=x.cur;
      if(typeof x.ends!=='number'||!isFinite(x.ends)) x.ends=now()+AUC_HOURS;
      if(!Array.isArray(x.fleet)) x.fleet=[];
      if(typeof x.top!=='string') x.top='';
    });
    if(c.mine){
      if(typeof c.mine.bid!=='number'||!isFinite(c.mine.bid)) c.mine.bid=0;
      if(typeof c.mine.ends!=='number'||!isFinite(c.mine.ends)) c.mine.ends=now()+AUC_HOURS;
      /* 估值快照：AI 只按它出价。老存档没有这个字段，用当前实际资产补算一次；
         算不出来也不能拿「要价」当估值 —— 那正是「开多高 AI 都买」的根源。 */
      if(typeof c.mine.fair!=='number'||!isFinite(c.mine.fair)||c.mine.fair<=0){
        var vv=0;
        try{ vv=Company.valueOf(c.mine.op); }catch(e){ vv=0; }
        c.mine.v0=(typeof c.mine.v0==='number')?c.mine.v0:vv;
        c.mine.fair=Math.max(MIN_FAIR,vv);
      }
      if(typeof c.mine.v0!=='number'||!isFinite(c.mine.v0)) c.mine.v0=0;
    }
    if(c.hist.length>30) c.hist.length=30;
    return c;
  }

  /* ================= 投资广场 ================= */

  /* 可投资对象：竞争 AI 航司 + 榜单上的同行玩家 */
  C.targets=function(){
    var g=G(); if(!g) return [];
    var out=[];
    if(window.Rivals){
      Rivals.all().forEach(function(rv){
        var val=Rivals.valueOf(rv), prof=Rivals.dayProfit(rv);
        out.push({id:'rv:'+rv.id, kind:'ai', name:rv.name, code:rv.code, hq:rv.hq,
          value:val, perDay:prof, routes:(rv.routes||[]).length,
          fleet:(rv.fleet||[]).reduce(function(s,f){return s+(f.n||1);},0),
          rep:rv.rep, rival:rv});
      });
    }
    /* 同行玩家：只取榜单缓存里比自己强的，避免「投资自己人」式的无效操作 */
    try{
      var cache=(window.Social&&Social.rankCache)?Social.rankCache():[];
      var me=(window.Profile&&Profile.uid)?Profile.uid():'';
      cache.forEach(function(r){
        if(!r||!r.uid||r.uid===me) return;
        /* v3.9.9：以前这里读 r.nw / r.w，而榜单缓存的字段是 score（压缩过的），
           两个都不存在 → 所有同行的估值全部落到同一个兜底值，
           投资广场看起来「每家数据都一样」。现在按 score × 单位换算，
           再用 uid 的哈希给一个 ±8% 的稳定差异（同一玩家每次看到都一样）。 */
        var u=+(r.unit||r.su||0)||4;
        var val=(+r.nw||0)||((+r.score||0)*Math.pow(10,u));
        if(!val) val=Math.max(2e9,State.netWorth()*0.8);
        var h=0, key=String(r.uid||'');
        for(var hi=0;hi<key.length;hi++) h=(h*31+key.charCodeAt(hi))>>>0;
        val=Math.round(val*(0.92+(h%17)/100));
        out.push({id:'pe:'+r.uid, kind:'peer', name:r.airline||r.nickname||'同行航司',
          code:r.code||'', hq:'', value:Math.round(val), perDay:Math.round(val*0.0009),
          routes:(r.rs||[]).length, fleet:0, rep:r.rep||0, peer:r});
      });
    }catch(e){}
    /* 已持有的排前面，方便看收益 */
    var mine={};
    normalize(g).inv.forEach(function(x){ mine[x.id]=x; });
    out.forEach(function(t){ t.holding=mine[t.id]||null; });
    out.sort(function(a,b){
      if(!!a.holding!==!!b.holding) return a.holding?-1:1;
      return b.value-a.value;
    });
    return out.slice(0,14);
  };

  /* v3.9.9：按 id 单独解析一个标的。
     targets() 会重新生成并只留前 14 名 —— 玩家点开投资弹窗、填完金额再确认，
     中间榜单刷新一次，id 就可能「不在市场上」了（手机上尤其容易触发，
     因为弹窗期间后台还在拉榜）。这里不依赖列表，直接按 id 还原。 */
  function targetById(id){
    if(!id) return null;
    var hit=C.targets().filter(function(x){return x.id===id;})[0];
    if(hit) return hit;
    var m=/^rv:(.+)$/.exec(String(id));
    if(m&&window.Rivals){
      var rv=Rivals.all().filter(function(x){return x.id===m[1];})[0];
      if(rv){
        var val=Rivals.valueOf(rv);
        return {id:id,kind:'ai',name:rv.name,code:rv.code,hq:rv.hq,value:val,
          perDay:Rivals.dayProfit(rv),routes:(rv.routes||[]).length,
          fleet:(rv.fleet||[]).reduce(function(s,f){return s+(f.n||1);},0),rep:rv.rep,rival:rv};
      }
    }
    var m2=/^pe:(.+)$/.exec(String(id));
    if(m2&&window.Social&&Social.rankCache){
      var r=Social.rankCache().filter(function(x){return x.uid===m2[1];})[0];
      if(r){
        var u=+(r.unit||r.su||0)||4;
        var v=(+r.score||0)*Math.pow(10,u)||Math.max(2e9,State.netWorth()*0.8);
        return {id:id,kind:'peer',name:r.airline||r.nickname||'同行航司',
          code:r.code||'',hq:'',value:Math.round(v),perDay:Math.round(v*0.0009),
          routes:(r.rs||[]).length,fleet:0,rep:r.rep||0,peer:r};
      }
    }
    return null;
  }
  C.targetById=targetById;

  C.invest=function(id,amount,preset){
    var g=G(); if(!g) return {ok:false,msg:'存档未加载'};
    var c=normalize(g);
    var t=(preset&&preset.id===id)?preset:targetById(id);
    if(!t) return {ok:false,msg:'这家公司已经不在市场上了'};
    /* 走 targetById 还原出来的标的没有 holding，补上，否则 30% 上限会失效 */
    if(!t.holding){
      var hh=normalize(g).inv.filter(function(x){return x.id===id;})[0];
      if(hh) t.holding=hh;
    }
    amount=Math.round(+amount||0);
    var min=Math.max(500000,Math.round(t.value*0.01));
    if(amount<min) return {ok:false,msg:'最少投入 '+U.money(min)+'（约 1% 股权）'};
    var cur=t.holding?t.holding.stake:0;
    var add=amount/t.value;
    if(cur+add>MAX_STAKE+1e-6)
      return {ok:false,msg:'单家公司最多持有 '+Math.round(MAX_STAKE*100)+'%，你还能再投 '+U.money(Math.max(0,(MAX_STAKE-cur)*t.value))};
    if(g.cash<amount) return {ok:false,msg:'现金不足，需要 '+U.money(amount)};
    g.cash-=amount;
    if(t.holding){
      t.holding.stake+=add; t.holding.amount+=amount; t.holding.perDay=t.perDay;
    }else{
      c.inv.push({id:t.id,kind:t.kind,name:t.name,code:t.code,hq:t.hq,
        stake:add,amount:amount,perDay:t.perDay,since:dayIdx(),paid:0,value:t.value});
    }
    State.log('投资 '+t.name+' '+U.money(amount)+'，持股 '+(add*100).toFixed(1)+'%，预计日分红 '+U.money(t.perDay*add),'money');
    State.emit('cash');
    return {ok:true,stake:add,perDay:t.perDay*add};
  };

  C.redeem=function(id){
    var g=G(); if(!g) return {ok:false,msg:'存档未加载'};
    var c=normalize(g);
    var i=-1;
    for(var k=0;k<c.inv.length;k++) if(c.inv[k].id===id) i=k;
    if(i<0) return {ok:false,msg:'你没有持有这家公司的股权'};
    var x=c.inv[i];
    /* 退出折价 8%：防止「投一天就退」当无风险套利 */
    var back=Math.round(x.amount*0.92);
    g.cash+=back;
    c.inv.splice(i,1);
    State.log('退出对 '+x.name+' 的投资，收回 '+U.money(back)+'（累计分红 '+U.money(x.paid)+'）','money');
    State.emit('cash');
    return {ok:true,back:back};
  };

  /* 出售自己航司股权：一次性拿钱，之后按比例分利润出去 */
  C.myValue=function(){
    var g=G(); if(!g) return 0;
    return Math.max(1e9,Math.round(State.netWorth()));
  };
  C.accept=function(share){
    var g=G(); if(!g) return {ok:false,msg:'存档未加载'};
    var c=normalize(g);
    share=U.clamp(+share||0,0.03,MAX_SELL);
    var have=c.in?c.in.share:0;
    if(have+share>MAX_SELL+1e-6)
      return {ok:false,msg:'最多出让 '+Math.round(MAX_SELL*100)+'%，已经出让 '+Math.round(have*100)+'%'};
    var val=C.myValue();
    var cash=Math.round(val*share*0.95);      // 融资折价 5%
    g.cash+=cash;
    if(!c.in) c.in={from:'战略投资人',amount:cash,share:share,since:dayIdx(),paid:0};
    else { c.in.amount+=cash; c.in.share+=share; }
    State.log('出让 '+(share*100).toFixed(1)+'% 股权，融资 '+U.money(cash)+'（此后按比例分出利润）','money');
    State.emit('cash');
    return {ok:true,cash:cash,share:share};
  };
  C.buyback=function(){
    var g=G(); if(!g) return {ok:false,msg:'存档未加载'};
    var c=normalize(g);
    if(!c.in) return {ok:false,msg:'当前没有外部持股'};
    var cost=Math.round(c.in.amount*1.12);
    if(g.cash<cost) return {ok:false,msg:'回购需要 '+U.money(cost)};
    g.cash-=cost;
    c.in=null;
    State.log('按 12% 溢价回购外部股权，支出 '+U.money(cost),'money');
    State.emit('cash');
    return {ok:true,cost:cost};
  };

  /* ================= 子公司拍卖行 ================= */

  function companyRoom(){
    if(window.Company) return Company.room();
    var g=G(); return 5-((g&&g.subs)||[]).length;
  }
  C.room=companyRoom;

  var SUB_NAMES=['云港航空','青川航空','南屿航空','瀚海航空','曙星航空','长洲航空','琥珀航空','澜山航空'];
  var SUB_CODES=['YG','QC','NY','HH','SX','CZ','HP','LS'];

  function mkListing(g,idx){
    var rnd=U.rng('subauc'+(g.createdAt||1)+'w'+Math.floor(now()/WEEK_H)+'i'+idx);
    var name=SUB_NAMES[Math.floor(rnd()*SUB_NAMES.length)]||'待售子公司';
    var code=SUB_CODES[Math.floor(rnd()*SUB_CODES.length)]||'SB';
    var hubs=AIRPORTS.filter(function(a){return a.t===2;});
    var hq=(hubs[Math.floor(rnd()*hubs.length)]||AIRPORTS[0]).c;
    var pool=AIRCRAFT.filter(function(t){return t.cat!=='super'&&t.cat!=='jumbo'&&t.tier<=3;});
    var fleet=[],n=3+Math.round(rnd()*5),left=n;
    for(var k=0;k<3&&left>0;k++){
      var t=pool[Math.floor(rnd()*pool.length)];
      if(!t) continue;
      var cnt=Math.max(1,Math.min(left,1+Math.round(rnd()*2)));
      fleet.push({type:t.id,n:cnt});
      left-=cnt;
    }
    var routesN=4+Math.round(rnd()*8);
    var val=0;
    fleet.forEach(function(f){ var t=AC_BY_ID[f.type]; if(t) val+=t.price*0.58*(f.n||1); });
    val+=routesN*4.6e6;
    var ask=Math.round(val*(0.92+rnd()*0.22)/1e6)*1e6;
    var lv=window.Livery?Livery.random(name):{};
    lv.title=name;
    return {
      id:'SA'+Math.floor(rnd()*1e6),
      name:name, code:code, hq:hq, livery:lv,
      fleet:fleet, routes:routesN, rep:Math.round(38+rnd()*40),
      ask:ask, cur:Math.round(ask*0.62/1e5)*1e5, top:'',
      bids:0, ends:now()+AUC_HOURS,
      scale:0.4+rnd()*0.5
    };
  }

  function refreshListings(g){
    var c=normalize(g);
    var wk=Math.floor(now()/WEEK_H);
    if(c.week===wk&&c.listed.length) return;
    c.week=wk;
    /* 把过期的清掉，再补到 3 家 */
    c.listed=c.listed.filter(function(x){ return x.ends>now(); });
    while(c.listed.length<3) c.listed.push(mkListing(g,c.listed.length+c.week*7));
  }

  C.listings=function(){
    var g=G(); if(!g) return [];
    refreshListings(g);
    return normalize(g).listed.slice();
  };

  C.fairValue=function(l){
    if(!l) return 0;
    var v=0;
    (l.fleet||[]).forEach(function(f){ var t=AC_BY_ID[f.type]; if(t) v+=t.price*0.55*(f.n||1); });
    return Math.round(v+(l.routes||0)*4.2e6);
  };

  function buildSub(g,src,op){
    var lv=window.Livery?Livery.clone(src.livery||{}):{};
    lv.title=src.name;
    var sub={
      id:'S'+Date.now().toString(36).slice(-5),
      name:src.name, code:src.code, callsign:(src.code||'SUB')+'AIR',
      hq:src.hq, livery:lv, since:State.day(), cost:src.ask||0,
      bases:{}, slots:{}, aiId:src.id||null, acquired:true,
      stats:{rev:0,cost:0,profit:0}
    };
    sub.bases[src.hq]={since:State.day(),hq:true};
    sub.slots[src.hq]=Math.max(3,Math.round((src.routes||4)/2));
    g.subs.push(sub);
    return sub;
  }

  function moveFleetIn(g,src,op,sub){
    var added=[];
    (src.fleet||[]).forEach(function(f){
      for(var i=0;i<(f.n||1);i++){
        var t=AC_BY_ID[f.type]; if(!t) continue;
        var a={uid:'A'+(g.seq.ac++),type:f.type,mode:'own',op:op,
          cond:U.rint(62,93),hours:U.rint(3000,24000),cycles:U.rint(600,5000),
          status:'idle',routeId:null,flight:null,nextDep:g.hour+1.5,
          lease:0,age:U.rint(3,16),maintLeft:100,engine:100,delivered:State.day(),spots:0};
        g.fleet.push(a); added.push(a);
      }
    });
    /* 航线：从基地出发，按需求挑目的地 */
    var base=AIRPORT_BY_CODE[src.hq];
    var maxRange=0;
    added.forEach(function(a){ var t=AC_BY_ID[a.type]; if(t) maxRange=Math.max(maxRange,t.range); });
    if(base&&maxRange>0){
      var cands=AIRPORTS.filter(function(a){return a.c!==src.hq&&U.dist(base,a)<=Math.max(900,maxRange*0.85);})
        .map(function(a){ return {ap:a,d:World.routeDemand(base,a).demand,dist:U.dist(base,a)}; })
        .sort(function(x,y){return y.d-x.d;})
        .slice(0,Math.max(2,Math.min(src.routes||4,12)));
      cands.forEach(function(c){
        var dm=World.routeDemand(base,c.ap);
        var r={id:'R'+(g.seq.route++),from:src.hq,to:c.ap.c,dist:Math.round(c.dist),
          demand:dm.demand,intl:dm.intl,price:1,svc:2,mature:0.9,
          opened:State.day(),aircraft:[],totalPax:0,totalRev:0,flights:0,
          kind:'pax',op:op};
        var pick=added.filter(function(a){ return !a.routeId&&((AC_BY_ID[a.type]||{}).range||0)>=r.dist; })[0];
        if(pick){ pick.routeId=r.id; r.aircraft.push(pick.uid); }
        g.routes.push(r);
      });
      var used=g.routes.filter(function(r){return (+r.op||0)===op;}).length;
      if(sub&&sub.slots) sub.slots[src.hq]=Math.max(sub.slots[src.hq]||0,used,3);
    }
    return added.length;
  }

  /* 竞拍：栏位不足直接拦下（玩家明确要求的行为） */
  C.bid=function(id){
    var g=G(); if(!g) return {ok:false,msg:'存档未加载'};
    var c=normalize(g);
    refreshListings(g);
    var l=c.listed.filter(function(x){return x.id===id;})[0];
    if(!l) return {ok:false,msg:'这件拍品已经结束了'};
    if(g.hour>=l.ends) return {ok:false,msg:'这场拍卖已经结束'};
    if(companyRoom()<=0) return {ok:false,noRoom:true,msg:'子公司栏位不足（最多 '+Company.MAX+' 家），无法竞拍'};
    var need=Math.round((l.cur+Math.max(1e5,l.ask*0.04))/1e5)*1e5;
    if(g.cash<need) return {ok:false,msg:'现金不足，这次出价需要 '+U.money(need)};
    g.cash-=need;
    l.cur=need; l.top='you'; l.bids=(l.bids||0)+1;
    State.log('竞拍子公司「'+l.name+'」出价 '+U.money(need),'money');
    State.emit('cash');
    return {ok:true,price:need};
  };

  C.buyNow=function(id){
    var g=G(); if(!g) return {ok:false,msg:'存档未加载'};
    var c=normalize(g);
    refreshListings(g);
    var l=c.listed.filter(function(x){return x.id===id;})[0];
    if(!l) return {ok:false,msg:'这件拍品已经结束了'};
    if(companyRoom()<=0) return {ok:false,noRoom:true,msg:'子公司栏位不足（最多 '+Company.MAX+' 家），无法竞拍'};
    var price=Math.round(l.ask*1.08/1e5)*1e5;
    if(g.cash<price) return {ok:false,msg:'现金不足，一口价 '+U.money(price)};
    g.cash-=price;
    var op=g.subs.length+1;
    var sub=buildSub(g,l,op);
    var n=moveFleetIn(g,l,op,sub);
    c.listed=c.listed.filter(function(x){return x.id!==l.id;});
    c.hist.unshift({t:now(),type:'buy',name:l.name,price:price,fleet:n,day:dayIdx()});
    State.log('一口价买下子公司「'+l.name+'」，付出 '+U.money(price)+'，接入 '+n+' 架飞机','base');
    State.emit('company'); State.emit('cash'); State.emit('fleet'); State.emit('routes');
    return {ok:true,op:op,name:l.name,price:price,fleet:n};
  };

  /* ---------- 玩家挂牌出售子公司 ---------- */
  C.listMine=function(op,ask){
    var g=G(); if(!g) return {ok:false,msg:'存档未加载'};
    var c=normalize(g);
    if(c.mine) return {ok:false,msg:'你已经有一家子公司在拍卖中了'};
    op=+op||0;
    if(op<=0||op>g.subs.length) return {ok:false,msg:'只能出售子公司，总部不能卖'};
    var sub=g.subs[op-1];
    var v0=Company.valueOf(op)||0;
    /* 没有机队/航线的空壳按最低估值算（还能卖掉，但只值这个价）。
       以前这里只给下限、结算时却把「要价」当估值，于是 10 亿也照买。 */
    var fair=Math.max(MIN_FAIR,v0);
    ask=Math.round((+ask||0)/1e5)*1e5;
    if(!ask) ask=Math.round(fair*1.05/1e5)*1e5;
    if(ask<fair*0.45) return {ok:false,msg:'要价太低（估值的 45% 以下），会被视为恶意抛售'};
    if(ask>fair*MAX_MULT)
      return {ok:false,msg:'要价不能超过估值的 '+MAX_MULT+' 倍（'+U.money(Math.round(fair*MAX_MULT))+'）—— 没有同行会接'};
    c.mine={op:op,name:sub.name,code:sub.code,hq:sub.hq,ask:ask,fair:fair,v0:v0,
      cur:Math.round(ask*0.55/1e5)*1e5,bid:0,bids:0,ends:now()+AUC_HOURS,since:now()};
    State.log('把子公司「'+sub.name+'」挂上拍卖行，要价 '+U.money(ask),'base');
    State.emit('company');
    return {ok:true,ask:ask,fair:fair};
  };

  C.cancelMine=function(){
    var g=G(); if(!g) return {ok:false,msg:'存档未加载'};
    var c=normalize(g);
    if(!c.mine) return {ok:false,msg:'没有在拍的项目'};
    if(c.mine.bid>0) return {ok:false,msg:'已经有人出价了，不能撤下'};
    c.mine=null;
    State.emit('company');
    return {ok:true};
  };
  C.mine=function(){ var g=G(); return g?normalize(g).mine:null; };
  C.history=function(){ var g=G(); return g?normalize(g).hist:[]; };
  /* 正在拍卖的子公司 op（供 moveAircraft / 资产操作冻结用） */
  C.frozenOp=function(){
    var g=G(); if(!g) return -1;
    var m=normalize(g).mine;
    return m?+m.op||0:-1;
  };

  /* 把子公司从集团里摘出去（含机队与航线），并重排 op 下标 */
  function dropSub(g,op){
    if(op<=0||op>g.subs.length) return null;
    var sub=g.subs[op-1];
    g.fleet=g.fleet.filter(function(a){ return (+a.op||0)!==op; });
    g.routes=g.routes.filter(function(r){ return (+r.op||0)!==op; });
    g.subs.splice(op-1,1);
    g.fleet.forEach(function(a){ if((+a.op||0)>op) a.op=(+a.op)-1; });
    g.routes.forEach(function(r){ if((+r.op||0)>op) r.op=(+r.op)-1; });
    var cur=+g.op||0;
    if(cur===op) g.op=0;
    else if(cur>op) g.op=cur-1;
    return sub;
  }
  C.dropSub=dropSub;

  /* ---------- 每日结算 + 每小时推进 ---------- */
  C.tick=function(g){
    g=g||G(); if(!g) return;
    var c=normalize(g);
    var h=g.hour||0;

    /* 每小时推进一次拍卖（AI 出价 / 到点结算） */
    if(h-c.lastTick>=1){
      c.lastTick=Math.floor(h);
      refreshListings(g);

      /* 我挂出去的子公司：AI 逐步抬价，接近要价就成交 */
      var mine=c.mine;
      if(mine){
        var fair=0;
        try{ fair=Company.valueOf(mine.op); }catch(e){ fair=0; }
        /* 关键：算不出当前价值时用「挂牌时的估值快照」，绝不能用要价。
           用要价当估值 = AI 无论多贵都按 122% 接盘。 */
        if(!fair||fair<1e6) fair=+mine.fair||0;
        var curFair=0;
        try{ curFair=Company.valueOf(mine.op); }catch(e){ curFair=0; }
        if(h>=mine.ends){
          /* 结算以「当下实时的资产残值」为准，绝不信挂牌时的估值快照。
             v5.0.1（刷钱漏洞）：玩家可挂牌天价后抽空机队，若还按旧 fair 成交
             AI 会照价收购空壳。现在无论中间怎么挪资产，成交价都跟着实际残值走。 */
          var v0=+mine.v0||0;
          var stripped=(v0>=MIN_FAIR&&curFair<v0*0.6);
          if(stripped){
            State.log('子公司「'+mine.name+'」流拍：挂牌后资产已大幅变动','bad');
          }else if(mine.bid>=mine.ask*0.98){
            /* 成交价 = min(最高出价, 实时残值 × 1.22)，用实时残值封顶。
               空壳（实时残值归零）在这里会被压到最低估值，无法再套现天价。 */
            var realFair=Math.max(MIN_FAIR,curFair);
            var ceiling=Math.round(realFair*1.22/1e5)*1e5;
            var price=Math.min(mine.bid,ceiling);
            var got=Math.round(price*(1-AUC_FEE));
            g.cash+=got;
            var sold=dropSub(g,mine.op);
            c.hist.unshift({t:h,type:'sell',name:mine.name,price:got,day:Math.floor(h/24)});
            State.log('子公司「'+mine.name+'」拍卖成交 '+U.money(got)+'（含 '+(AUC_FEE*100|0)+'% 佣金'+
              (sold?'':'')+'）','base');
            State.emit('company');State.emit('cash');State.emit('fleet');State.emit('routes');
          }else{
            State.log('子公司「'+mine.name+'」流拍：最高出价只到 '+U.money(mine.bid),'base');
          }
          c.mine=null;
        }else if(Math.random()<0.55){
          /* AI 只会为「实时残值」付溢价，且不会出到超过你的要价（多一分都是白给）。
             这里也改成实时残值：资产被抽走后，AI 的封顶立刻跟着掉，不会抬到天价。 */
          var live=0;
          try{ live=Company.valueOf(mine.op); }catch(e){ live=0; }
          var liveFair=Math.max(MIN_FAIR,live);
          var cap=Math.min(liveFair*1.22,mine.ask);
          if(mine.bid<cap){
            var step=Math.max(1e5,Math.round(mine.ask*0.05/1e5)*1e5);
            mine.bid=Math.min(cap,mine.bid?mine.bid+step:Math.round(mine.ask*0.7/1e5)*1e5);
            mine.bids=(mine.bids||0)+1;
            if(mine.bids%2===1)
              State.log('拍卖行：有人对「'+mine.name+'」出价 '+U.money(mine.bid),'other');
          }
        }
      }

      /* 别人挂的子公司：AI 抬价；到点我最高就归我 */
      c.listed.forEach(function(l){
        if(h>=l.ends){
          if(l.top==='you'){
            var op=g.subs.length+1;
            if(op>Company.MAX){
              /* 结算时栏位已满（玩家先买了别的子公司）：退款并流拍 */
              g.cash+=l.cur;
              State.log('「'+l.name+'」结算时子公司栏位已满，出价已退回','bad');
            }else{
              var sub=buildSub(g,l,op);
              var n=moveFleetIn(g,l,op,sub);
              c.hist.unshift({t:h,type:'buy',name:l.name,price:l.cur,fleet:n,day:Math.floor(h/24)});
              State.log('拍下子公司「'+l.name+'」，成交 '+U.money(l.cur)+'，接入 '+n+' 架飞机','base');
              State.emit('company');State.emit('fleet');State.emit('routes');
            }
            l.done=true;
          }else{
            l.done=true;
            if(l.top==='ai') State.log('「'+l.name+'」被同行拍走','other');
          }
          return;
        }
        /* AI 出价：按公允价值上限，逐步抬 */
        if(l.top!=='you'&&Math.random()<0.16){
          var fv=C.fairValue(l)*1.18;
          if(l.cur<fv){
            l.cur=Math.round((l.cur+Math.max(1e5,l.ask*0.05))/1e5)*1e5;
            l.top='ai'; l.bids=(l.bids||0)+1;
          }
        }
      });
      c.listed=c.listed.filter(function(x){ return !x.done&&x.ends>h-1; });
    }
  };

  /* 每日分红：投资收钱；接受的投资往外分 */
  C.tickDay=function(g){
    g=g||G(); if(!g) return;
    var c=normalize(g);
    var got=0;
    c.inv.forEach(function(x){
      var t=C.targets().filter(function(y){return y.id===x.id;})[0];
      if(t) x.perDay=t.perDay;
      var pay=Math.round((x.perDay||0)*x.stake);
      if(pay>0){
        g.cash+=pay; x.paid=(x.paid||0)+pay; got+=pay;
      }
    });
    if(got>0) g.finance.today.rev+=got;

    if(c.in&&c.in.share>0){
      var mine=0;
      try{ mine=Company.dayProfit(0)||0; }catch(e){ mine=0; }
      if(mine>0){
        var out=Math.round(mine*c.in.share);
        if(out>0){ g.cash-=out; c.in.paid=(c.in.paid||0)+out; got-=out; }
      }
    }
    if(got) State.emit('cash');
  };

  /* 分红 / 分出的估算，给界面用 */
  C.income=function(){
    var g=G(); if(!g) return {in:0,out:0};
    var c=normalize(g);
    var i=0,o=0;
    c.inv.forEach(function(x){ i+=Math.round((x.perDay||0)*x.stake); });
    if(c.in&&c.in.share){
      try{ o=Math.round((Company.dayProfit(0)||0)*c.in.share); }catch(e){ o=0; }
    }
    return {in:i,out:o};
  };

  C.normalize=normalize;
  C.MAX_STAKE=MAX_STAKE;
  C.MAX_SELL=MAX_SELL;
  C.AUC_HOURS=AUC_HOURS;
  window.Capital=C;
})();
