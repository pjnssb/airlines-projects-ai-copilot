/* ============================================================
   集团与子公司（v3.1.0）
   ------------------------------------------------------------
   集团公司（op=0）就是玩家最初那家航司，沿用 G.airline / G.bases / G.slots。
   子公司（op=1..5）各自拥有：名称、二字码、呼号、基地、涂装、基地时刻、
   机队与航线。所有飞机与航线都带 op 字段，指回它属于哪家公司。
   现金是集团统一账户：子公司赚的钱直接回到集团，避免"子公司破产卡死"。
   ============================================================ */
(function(){
  var C={};
  var MAX_SUB=5;              // 基础名额
  var SLOT_MAX=9;             // 花钱最多能扩到 9 家
  var BASE_COST=25000000;

  function G(){ return window.State?State.G:null; }
  function subs(){ var g=G(); if(!g) return []; if(!Array.isArray(g.subs)) g.subs=[]; return g.subs; }
  C.MAX=MAX_SUB;
  C.subs=subs;

  /* ---------- 基础读取 ---------- */
  C.count=function(){ return 1+subs().length; };
  C.active=function(){ var g=G(); if(!g) return 0; return Math.max(0,Math.min(subs().length,+g.op||0)); };
  C.setActive=function(op){
    var g=G(); if(!g) return;
    op=Math.max(0,Math.min(subs().length,+op||0));
    if(op===g.op) return;
    g.op=op;
    if(window.State) State.emit('company');
  };
  C.get=function(op){
    var g=G(); if(!g) return null;
    op=+op||0;
    if(!op) return {op:0,parent:true,name:g.airline.name,code:g.airline.code,
      callsign:g.airline.callsign,hq:g.airline.hq,livery:g.airline.livery};
    var s=subs()[op-1];
    if(!s) return null;
    s.op=op;
    return s;
  };
  C.list=function(){
    var out=[C.get(0)];
    subs().forEach(function(s,i){ out.push(C.get(i+1)); });
    return out.filter(Boolean);
  };
  C.name=function(op){
    var c=C.get(op); return c?c.name:'集团';
  };
  C.short=function(op){ return op?('子公司 '+(op)):'总部'; };
  C.liveryOf=function(op){
    var g=G(); if(!g) return (window.Livery?Livery.base():{});
    var c=C.get(op);
    if(c&&c.livery) return c.livery;
    return g.airline.livery||(window.Livery?Livery.base():{});
  };
  C.basesOf=function(op){
    var g=G(); if(!g) return {};
    op=op==null?C.active():+op;
    if(!op) return g.bases||(g.bases={});
    var s=subs()[op-1];
    if(!s) return {};
    return s.bases||(s.bases={});
  };
  C.slotsOf=function(op){
    var g=G(); if(!g) return {};
    op=op==null?C.active():+op;
    if(!op) return g.slots||(g.slots={});
    var s=subs()[op-1];
    if(!s) return {};
    return s.slots||(s.slots={});
  };

  /* 子公司价值：机队残值 + 航线网络 + 现金贡献 */
  C.valueOf=function(op){
    var g=G(); if(!g) return 0;
    var v=0;
    g.fleet.forEach(function(a){
      if((+a.op||0)!==(+op||0)) return;
      var t=AC_BY_ID[a.type]; if(!t) return;
      /* v5.0.0：与净值口径统一，自有飞机按机龄残值计 */
      v+=a.mode==='own'?(State.residual?State.residual(a):t.price*0.6*(a.cond/100)):t.lease*1.2;
    });
    g.routes.forEach(function(r){
      if((+r.op||0)!==(+op||0)) return;
      v+=6000000+(r.dist||0)*120;
    });
    return Math.round(v);
  };

  /* ---------- 解锁条件 ---------- */
  C.tier=function(){
    if(window.Pass&&Pass.tier) return Pass.tier();
    if(window.Toy&&Toy.vipTier) return Toy.vipTier();
    return 0;
  };
  C.unlocked=function(){ return C.tier()>=2; };
  /* v5.0.0（#30）：名额不再死卡 5 家 —— 基础 5 家，之后可以用钱再买，
     每多一家价格上浮（6000 万起，逐级 +2500 万），最多 9 家。 */
  C.baseMax=MAX_SUB;
  C.slotExtra=function(){
    var g=G(); if(!g) return 0;
    var n=+g.subExtra||0;
    return Math.max(0,Math.min(SLOT_MAX-MAX_SUB,Math.round(n)));
  };
  C.maxSlots=function(){ return MAX_SUB+C.slotExtra(); };
  C.slotCost=function(){
    var e=C.slotExtra();
    if(e>=SLOT_MAX-MAX_SUB) return 0;
    return 60000000+e*25000000;
  };
  C.buySlot=function(){
    var g=G(); if(!g) return {ok:false,msg:'存档未加载'};
    if(!C.unlocked()) return {ok:false,needVip:true,msg:'子公司功能需要至尊通行证（关注 + 三连）'};
    if(C.slotExtra()>=SLOT_MAX-MAX_SUB) return {ok:false,msg:'子公司名额已经扩到上限（'+SLOT_MAX+' 家）'};
    var c=C.slotCost();
    if(g.cash<c) return {ok:false,msg:'现金不足，扩张名额需要 '+U.money(c)};
    g.cash-=c;
    g.subExtra=C.slotExtra()+1;
    State.log('集团扩容：子公司名额 +1（现可开设 '+C.maxSlots()+' 家，花费 '+U.money(c)+'）','base');
    State.emit('company'); State.emit('cash');
    return {ok:true,cost:c,max:C.maxSlots()};
  };
  C.room=function(){ return C.maxSlots()-subs().length; };
  C.createCost=function(){ return BASE_COST+subs().length*12000000; };

  /* 基地是否被别家公司占用（同一座机场不重复做总部，但可以做基地） */
  function hqTaken(code){
    var g=G();
    if(g.airline.hq===code) return '总部';
    var s=subs().filter(function(x){return x.hq===code;})[0];
    return s?s.name:'';
  }
  C.hqTaken=hqTaken;

  /* ---------- 新建子公司 ---------- */
  C.create=function(opt){
    opt=opt||{};
    var g=G(); if(!g) return {ok:false,msg:'存档未加载'};
    if(!C.unlocked()) return {ok:false,needVip:true,msg:'子公司需要「关注 + 三连」解锁（至尊通行证）'};
    if(C.room()<=0) return {ok:false,msg:'子公司名额已满（'+C.maxSlots()+' 家）：可以在集团页扩容，或先解散一家'};
    var name=String(opt.name||'').trim().slice(0,14);
    var code=String(opt.code||'').toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,2)||'SB';
    var hq=opt.hq;
    if(!name) return {ok:false,msg:'给子公司起个名字'};
    if(!AIRPORT_BY_CODE[hq]) return {ok:false,msg:'基地机场不存在'};
    var taken=hqTaken(hq);
    if(taken) return {ok:false,msg:hq+' 已经是'+taken+'的基地，子公司需要另选机场'};
    if(g.subs.some(function(s){return s.code===code;})) return {ok:false,msg:'二字代码已被另一家子公司占用'};
    var cost=C.createCost();
    if(g.cash<cost) return {ok:false,msg:'现金不足，设立子公司需要 '+U.money(cost)};
    g.cash-=cost;
    var lv=opt.livery||(window.Livery?Livery.base():{});
    lv=window.Livery?Livery.clone(lv):lv;
    if(!lv.title) lv.title=name;
    var sub={
      id:'S'+Date.now().toString(36).slice(-5),
      name:name, code:code,
      callsign:String(opt.callsign||code+'AIR').toUpperCase().slice(0,12),
      hq:hq, livery:lv,
      since:State.day(), cost:cost,
      bases:{}, slots:{},
      aiId:null, stats:{rev:0,cost:0,profit:0}
    };
    sub.bases[hq]={since:State.day(),hq:true};
    sub.slots[hq]=2;
    g.subs.push(sub);
    State.log('设立子公司「'+name+'」（'+code+'），基地 '+AIRPORT_BY_CODE[hq].city+'，投入 '+U.money(cost),'base');
    State.emit('company'); State.emit('cash');
    return {ok:true,sub:sub,op:g.subs.length,cost:cost};
  };

  /* ---------- v5.0.0：解散子公司（#14） ----------
     不是「卖掉」：没有任何转让款，飞机全部收回总部，航线与时刻就地注销。
     航线注销不退款，这是解散的代价；想换现金请走「集团 → 出售子公司」。 */
  C.dissolveInfo=function(op){
    op=+op||0;
    var g=G(); if(!g) return null;
    if(op<=0||op>subs().length) return null;
    var sub=subs()[op-1];
    var fleet=g.fleet.filter(function(a){return (+a.op||0)===op;});
    var routes=g.routes.filter(function(r){return (+r.op||0)===op;});
    return {op:op,sub:sub,fleet:fleet.length,routes:routes.length,
      flying:fleet.filter(function(a){return a.status==='flying';}).length,
      value:C.valueOf(op)};
  };
  C.dissolve=function(op){
    var g=G(); if(!g) return {ok:false,msg:'存档未加载'};
    op=+op||0;
    var info=C.dissolveInfo(op);
    if(!info) return {ok:false,msg:'只能解散子公司（总部不能解散）'};
    /* v5.0.1（刷钱漏洞）：挂牌拍卖中的子公司不能解散，否则可「挂牌天价 → 解散抽回机队 →
       AI 按旧估值照价收购空壳」。必须先撤拍再解散。 */
    if(window.Capital&&Capital.frozenOp&&Capital.frozenOp()===op)
      return {ok:false,msg:'这家子公司正在拍卖中，无法解散，请先在资本市场撤拍'};
    /* 飞机全部改挂总部，不删不改机况；航线关闭并释放时刻 */
    g.fleet.forEach(function(a){ if((+a.op||0)===op){ a.op=0; a.pendingMaint=a.pendingMaint||null; } });
    g.routes=g.routes.filter(function(r){ return (+r.op||0)!==op; });
    g.subs.splice(op-1,1);
    /* 重排下标：后面的子公司整体前移一位，否则 op 会指向错的飞机 */
    g.fleet.forEach(function(a){ if((+a.op||0)>op) a.op=(+a.op)-1; });
    g.routes.forEach(function(r){ if((+r.op||0)>op) r.op=(+r.op)-1; });
    var cur=+g.op||0;
    if(cur===op) g.op=0;
    else if(cur>op) g.op=cur-1;
    State.log('解散子公司「'+info.sub.name+'」：'+info.fleet+' 架飞机已转回总部，'+
      info.routes+' 条航线注销（无转让款、许可费不退）','base');
    State.emit('company'); State.emit('fleet'); State.emit('routes');
    return {ok:true,fleet:info.fleet,routes:info.routes};
  };
  /* 收购标的详情（#26）：把机型清单、基地、航线规模摊开给玩家看 */
  C.offerDetail=function(id){
    var off=C.market().filter(function(o){return o.id===id;})[0];
    if(!off) return null;
    var fleet=off.fleet.map(function(f){
      var t=AC_BY_ID[f.type]||{};
      return {type:f.type,short:t.short||f.type,n:f.n,seats:t.seats||0,payload:t.payload||0,range:t.range||0};
    });
    var total=fleet.reduce(function(s,x){return s+x.n;},0);
    return {off:off,fleet:fleet,total:total};
  };

  /* ---------- 电脑航司收购市场 ---------- */
  var NAMES=['长风航空','远岫航空','青麓航空','北辰航空','海晏航空','雁栖航空','云梦航空','拾光航空',
    '南风航空','归屿航空','星槎航空','望舒航空','流火航空','白露航空','既白航空','东篱航空'];
  var CODES=['CF','YX','QL','BC','HY','YQ','YM','SG','NF','GY','XC','WS','LH','BL','JB','DL'];
  var CALLS=['GALE','RIDGE','GREEN','POLAR','CALM','NEST','DREAM','GLOW',
    'SOUTH','ISLE','RAFT','MOON','FLARE','DEW','DAWN','FENCE'];

  function pool(){
    /* 可被电脑航司使用的机型池：只到宽体，避免收购来一堆巨无霸 */
    return AIRCRAFT.filter(function(t){return t.cat!=='cargo'&&t.cat!=='super'&&t.cat!=='jumbo';});
  }

  function makeOffer(i,rnd){
    var names=NAMES.slice(),codes=CODES.slice(),calls=CALLS.slice();
    /* 用随机序列挑，避免不同 offer 撞名 */
    var pi=Math.floor(rnd()*names.length); var name=names.splice(pi,1)[0];
    var ci=Math.floor(rnd()*codes.length); var code=codes.splice(ci,1)[0];
    var call=calls[Math.floor(rnd()*calls.length)];
    var g=G();
    var hqs=AIRPORTS.filter(function(a){return a.t<=2&&a.c!==g.airline.hq;});
    var hq=hqs[Math.floor(rnd()*hqs.length)].c;
    var scale=0.35+rnd()*0.65;                    // 0.35 小航司 → 1.0 中型
    var types=pool().filter(function(t){return t.tier<=(scale>0.75?3:scale>0.5?2:1);});
    var fleet=[],n=2+Math.round(scale*8),left=n;
    for(var k=0;k<3&&left>0;k++){
      var t=types[Math.floor(rnd()*types.length)];
      var cnt=Math.max(1,Math.min(left,1+Math.round(rnd()*3)));
      fleet.push({type:t.id,n:cnt});
      left-=cnt;
    }
    var routesN=Math.max(4,Math.round(n*1.4+rnd()*6));
    var lv=window.Livery?Livery.random(name):{};
    lv.title=name; if(lv.sub!=null) lv.sub=call+' AIRLINES';
    var value=0;
    fleet.forEach(function(f){ var t=AC_BY_ID[f.type]; value+=t.price*0.55*f.n; });
    value+=routesN*4200000;
    value=Math.round((value*(0.9+rnd()*0.3))/1000000)*1000000;
    return {
      id:'AI'+(i+1)+'-'+Math.floor(rnd()*900+100),
      name:name, code:code, callsign:call, hq:hq,
      fleet:fleet, routes:routesN, rep:Math.round(30+scale*45),
      age:Math.round(6+scale*40), price:value, livery:lv,
      scale:scale
    };
  }

  function genOffers(){
    var g=G(); if(!g) return [];
    var rnd=U.rng('aimkt'+(g.createdAt||1)+'d'+Math.floor(State.day()/30));
    var out=[];
    for(var i=0;i<6;i++) out.push(makeOffer(i,rnd));
    return out;
  }

  C.market=function(force){
    var g=G(); if(!g) return [];
    if(!g.ai) g.ai={offers:null,taken:[],gen:0};
    var gen=Math.floor((State.day()-1)/30);
    if(force||!Array.isArray(g.ai.offers)||!g.ai.offers.length||g.ai.gen!==gen){
      g.ai.offers=genOffers();
      g.ai.gen=gen;
      g.ai.taken=[];
    }
    return g.ai.offers.filter(function(o){ return g.ai.taken.indexOf(o.id)<0; });
  };

  /* 买家付钱 → 整支机队 + 航线网络并入集团，成为第 op 家子公司 */
  C.acquire=function(offerId){
    var g=G(); if(!g) return {ok:false,msg:'存档未加载'};
    if(!C.unlocked()) return {ok:false,needVip:true,msg:'收购需要「关注 + 三连」解锁子公司功能'};
    if(C.room()<=0) return {ok:false,msg:'子公司名额已满（'+C.maxSlots()+' 家）：可以在集团页扩容，或先解散一家'};
    var off=C.market().filter(function(o){return o.id===offerId;})[0];
    if(!off) return {ok:false,msg:'这家公司已经被收购或下架了'};
    if(hqTaken(off.hq)) return {ok:false,msg:off.hq+' 已被其他公司占用'};
    if(g.cash<off.price) return {ok:false,msg:'现金不足，收购报价 '+U.money(off.price)};

    g.cash-=off.price;
    var lv=window.Livery?Livery.clone(off.livery):off.livery;
    lv.title=off.name;
    var sub={
      id:'S'+Date.now().toString(36).slice(-5),
      name:off.name, code:off.code, callsign:off.callsign,
      hq:off.hq, livery:lv, since:State.day(), cost:off.price,
      bases:{}, slots:{}, aiId:off.id, acquired:true,
      prevRep:off.rep, prevAge:off.age,
      stats:{rev:0,cost:0,profit:0}
    };
    var op=g.subs.length+1;
    sub.bases[off.hq]={since:State.day(),hq:true};
    sub.slots[off.hq]=Math.max(3,Math.round(off.routes/2));
    g.subs.push(sub);

    /* 机队过户 */
    var added=[];
    off.fleet.forEach(function(f){
      for(var i=0;i<f.n;i++){
        var t=AC_BY_ID[f.type]; if(!t) continue;
        var a={
          uid:'A'+(g.seq.ac++), type:f.type, mode:'own',
          op:op,
          cond:U.rint(Math.max(45,78-Math.round(off.age*0.4)),96),
          hours:U.rint(4000,32000), cycles:U.rint(800,7000),
          status:'idle', routeId:null, flight:null, nextDep:g.hour+1.5,
          lease:0, age:Math.min(28,Math.round(off.age*0.7+U.rint(0,4))),
          maintLeft:100, engine:100, delivered:State.day(), spots:0
        };
        g.fleet.push(a); added.push(a);
      }
    });

    /* 航线网络过户：从子公司基地出发，按需求挑目的地 */
    var myAc=added.slice();
    var base=AIRPORT_BY_CODE[off.hq];
    var maxRange=0;
    myAc.forEach(function(a){ maxRange=Math.max(maxRange,((AC_BY_ID[a.type]||{}).range||0)); });
    var cands=AIRPORTS.filter(function(a){return a.c!==off.hq&&U.dist(base,a)<=Math.max(1200,maxRange);})
      .map(function(a){ return {ap:a,d:World.routeDemand(base,a).demand,dist:U.dist(base,a)}; })
      .sort(function(a,b){return b.d-a.d;})
      .slice(0,Math.max(3,Math.min(off.routes,14)));
    var madeRoutes=0;
    cands.forEach(function(c,i){
      var dm=World.routeDemand(base,c.ap);
      var r={
        id:'R'+(g.seq.route++), from:off.hq, to:c.ap.c, dist:c.dist,
        demand:dm.demand, intl:dm.intl, price:1, svc:2,
        mature:0.88+Math.random()*0.12, opened:State.day(),
        aircraft:[], totalPax:0, totalRev:0, flights:U.rint(20,240),
        kind:'pax', op:op
      };
      /* 能飞的飞机直接派上去，一架对一条线 */
      var pick=myAc.filter(function(a){ return !a.routeId&&((AC_BY_ID[a.type]||{}).range||0)>=r.dist; })[0];
      if(pick){ pick.routeId=r.id; pick.status='idle'; r.aircraft.push(pick.uid); }
      g.routes.push(r);
      madeRoutes++;
    });
    /* 时刻占用与航线数对齐，避免"航线比时刻多" */
    var used=g.routes.filter(function(r){return (+r.op||0)===op;}).length;
    sub.slots[off.hq]=Math.max(sub.slots[off.hq]||0,used,3);

    g.ai.taken.push(off.id);
    State.log('收购 '+off.name+'（'+off.code+'）：并入 '+added.length+' 架飞机、'+madeRoutes+' 条航线，作价 '+U.money(off.price),'base');
    State.emit('company'); State.emit('cash'); State.emit('fleet'); State.emit('routes');
    return {ok:true,sub:sub,op:op,cost:off.price,fleet:added.length,routes:madeRoutes};
  };

  /* ---------- 公司维度统计 ---------- */
  C.fleetOf=function(op){
    var g=G(); if(!g) return [];
    return g.fleet.filter(function(a){ return (+a.op||0)===(+op||0); });
  };
  C.routesOf=function(op){
    var g=G(); if(!g) return [];
    return g.routes.filter(function(r){ return (+r.op||0)===(+op||0); });
  };
  C.dayProfit=function(op){
    var out=0;
    C.routesOf(op).forEach(function(r){
      var t=State.routeTotal(r.id);
      out+=t.perDay||0;
    });
    return Math.round(out);
  };
  C.acName=function(a){ return (AC_BY_ID[a.type]||{}).short||a.type; };

  window.Company=C;
})();
