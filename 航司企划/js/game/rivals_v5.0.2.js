/* ============================================================
   竞争 AI 航空公司（v4.0 · #15）
   ------------------------------------------------------------
   以前地图上的「他航航线」只来自好友分享，世界上没有真正的对手：
   玩家开什么线都没人抢，运价想怎么定就怎么定。
   这里给每份存档生成 5–6 家会自己扩张的 AI 航司：
     · 有自己的基地、机队、航线网络
     · 每天有一定概率开新线（受机队航程与基地限制）
     · 与玩家同城对飞的航线会抢走客流（competition 系数）
   竞争系数直接进 metrics，所以票价、上座率、利润都跟着变。
   ============================================================ */
(function(){
  var R={};
  var MAXR=6;

  var NAMES=['东方星耀','南洋联合','北陆航空','赤道国际','银河快运','金鹏航空','极光航空','蓝鲸航空',
    '长风万里','星槎远航','青麓航空','望舒国际'];
  var CODES=['ES','SU','NL','EQ','GX','JP','AU','BW','CF','XC','QL','WS'];
  var CALLS=['STAR','UNION','NORTH','EQUATOR','GALAXY','GOLDEN','AURORA','WHALE',
    'GALE','RAFT','GREEN','MOON'];

  function G(){ return window.State?State.G:null; }
  function list(g){ g=g||G(); if(!g) return []; if(!Array.isArray(g.rivals)) g.rivals=[]; return g.rivals; }

  function pairKey(a,b){ return a<b?a+'-'+b:b+'-'+a; }

  /* ---------- 生成 ---------- */
  function make(g){
    var rnd=U.rng('rivals'+(g.createdAt||1));
    var used={};
    var out=[];
    var namePool=NAMES.slice(), codePool=CODES.slice();
    var n=5+Math.round(rnd()*1.4);                 // 5–6 家
    /* 基地优先给大机场，AI 才会真的和玩家抢枢纽 */
    var hubs=AIRPORTS.filter(function(a){return a.t<=2;});
    var pick=hubs.slice().sort(function(x,y){return (y.t===1?1:0)-(x.t===1?1:0);});
    for(var i=0;i<n;i++){
      var ni=Math.floor(rnd()*namePool.length);
      var xi=Math.floor(rnd()*codePool.length);
      var name=namePool.splice(ni,1)[0]||('对手航空'+i);
      var code=codePool.splice(xi,1)[0]||('X'+i);
      if(!name||used[code]){ continue; }
      used[code]=1;
      var hq=pick[Math.min(pick.length-1,i*2+Math.floor(rnd()*2))];
      if(!hq) continue;
      if(hq.c===(g.airline&&g.airline.hq)&&i<2) hq=pick[Math.min(pick.length-1,i*2+2)]||hq;
      var scale=0.4+rnd()*0.6;
      var fleet=[];
      var pool=AIRCRAFT.filter(function(t){return t.seats>0&&t.cat!=='super'&&t.tier<=3;});
      var fn=2+Math.round(scale*7);
      for(var k=0;k<2;k++){
        var t=pool[Math.floor(rnd()*pool.length)];
        if(!t) continue;
        fleet.push({type:t.id,n:Math.max(1,Math.round(fn/2))});
      }
      var lv=window.Livery?Livery.random(name):{};
      lv.title=name;
      var rv={
        id:'RV'+i, name:name, code:code,
        callsign:CALLS[i%CALLS.length],
        hq:hq.c, livery:lv,
        rep:Math.round(28+scale*52),
        scale:scale, since:State.day(),
        fleet:fleet, routes:[],
        cash:Math.round(6e8*scale),
        ai:true
      };
      /* 开局先给 2–4 条从基地出发的航线 */
      var base=AIRPORT_BY_CODE[rv.hq];
      var maxR=0; fleet.forEach(function(f){ var a=AC_BY_ID[f.type]; if(a) maxR=Math.max(maxR,a.range); });
      var cands=AIRPORTS.filter(function(a){return a.c!==rv.hq&&U.dist(base,a)<=Math.max(900,maxR*0.8);})
        .map(function(a){ return {a:a,d:World.routeDemand(base,a).demand}; })
        .sort(function(x,y){return y.d-x.d;})
        .slice(0,2+Math.round(scale*3));
      cands.forEach(function(c){
        rv.routes.push({from:rv.hq,to:c.a.c,dist:Math.round(U.dist(base,c.a)),demand:c.d,opened:1});
      });
      out.push(rv);
    }
    return out;
  }

  /* 老存档 / 新开档都走这里：没有就生成，有就补字段 */
  function normalize(g){
    g=g||G(); if(!g) return [];
    if(!Array.isArray(g.rivals)||!g.rivals.length){
      g.rivals=make(g);
    }
    g.rivals=g.rivals.filter(function(r){
      return r&&typeof r==='object'&&AIRPORT_BY_CODE[r.hq];
    });
    g.rivals.forEach(function(r){
      if(!Array.isArray(r.routes)) r.routes=[];
      if(!Array.isArray(r.fleet)) r.fleet=[];
      if(typeof r.rep!=='number'||!isFinite(r.rep)) r.rep=35;
      if(typeof r.scale!=='number'||!isFinite(r.scale)) r.scale=0.6;
      if(!r.name) r.name=r.code||'对手航空';
      if(!r.code) r.code='XX';
      r.routes=r.routes.filter(function(x){
        return x&&AIRPORT_BY_CODE[x.from]&&AIRPORT_BY_CODE[x.to];
      });
    });
    return g.rivals;
  }

  /* ---------- 估值 / 盈利 ---------- */
  function fleetValue(rv){
    var v=0;
    (rv.fleet||[]).forEach(function(f){
      var t=AC_BY_ID[f.type]; if(!t) return;
      v+=t.price*0.55*(f.n||1);
    });
    return Math.round(v);
  }
  R.valueOf=function(rv){
    if(!rv) return 0;
    return Math.round(fleetValue(rv)+(rv.routes||[]).length*5.5e6*(0.6+(rv.scale||0.6)));
  };
  /* 日利润：航线数 × 单线日均 × 声望系数。用于分红与排行榜展示 */
  R.dayProfit=function(rv){
    if(!rv) return 0;
    var n=(rv.routes||[]).length;
    var per=520000*(0.55+(rv.scale||0.6)*0.9)*(0.7+(rv.rep||30)/120);
    return Math.round(n*per);
  };
  R.byId=function(id){ return list().filter(function(r){return r.id===id;})[0]||null; };
  R.all=function(){ return list().slice(); };

  /* ---------- 竞争系数 ----------
     同城对飞（不论方向）权重最高；对手把基地设在你的起降点也会分走客流。
     下限 0.55：就算被全面夹击也还有一半市场，不至于直接判死。 */
  /* competition 在 metrics 里被高频调用（每次预估 × 每条航线 × 每架飞机），
     所以把「对手航线对」预建成一张表，网络没变就复用。
     以前每条航线都要遍历 6 家 × 40 条做字符串比较，手机上明显掉帧。 */
  var _pair=null, _hq=null, _sig='';
  function buildIndex(g){
    var sig='';
    _pair={}; _hq={};
    (g.rivals||[]).forEach(function(rv){
      sig+=rv.routes.length+',';
      _hq[rv.hq]=(_hq[rv.hq]||0)+1;
      rv.routes.forEach(function(x){ _pair[pairKey(x.from,x.to)]=1; });
    });
    _sig=sig;
    return _pair;
  }
  R.invalidate=function(){ _pair=null; _sig=''; };

  R.competition=function(g,from,to){
    g=g||G();
    if(!g||!g.rivals||!g.rivals.length) return 1;
    var sig='';
    g.rivals.forEach(function(rv){ sig+=rv.routes.length+','; });
    if(!_pair||sig!==_sig) buildIndex(g);
    var n=0;
    if(_pair[pairKey(from,to)]) n+=1.2;
    n+=(_hq[from]||0)*0.35+(_hq[to]||0)*0.35;
    if(!n) return 1;
    return Math.max(0.55,1-0.115*n);
  };

  /* 玩家航线被抢的明细：给「竞争航司」面板用 */
  R.contested=function(){
    var g=G(); if(!g) return [];
    var out=[];
    g.routes.forEach(function(r){
      var m=R.competition(g,r.from,r.to);
      if(m<0.999){
        out.push({route:r, mul:m, who:list().filter(function(rv){
          return rv.routes.some(function(x){return pairKey(x.from,x.to)===pairKey(r.from,r.to);});
        }).map(function(rv){return rv.name;})});
      }
    });
    return out.sort(function(a,b){return a.mul-b.mul;});
  };

  /* ---------- 每日扩张 ---------- */
  R.tickDay=function(g){
    g=g||G(); if(!g) return;
    normalize(g);
    var dayIdx=Math.floor((g.hour||0)/24);
    g.rivals.forEach(function(rv){
      /* 声望缓慢漂移：玩家越强，对手也越努力（保持竞争压力） */
      rv.rep=U.clamp(rv.rep+(Math.random()-0.42)*0.35,20,99);
      if(rv.routes.length>=42) return;
      var chance=0.28+(rv.scale||0.6)*0.22;
      if(Math.random()>chance) return;
      var maxR=0;
      (rv.fleet||[]).forEach(function(f){ var t=AC_BY_ID[f.type]; if(t) maxR=Math.max(maxR,t.range); });
      if(!maxR) return;
      /* 一半从基地开，一半从已有航点延伸（形成网络感） */
      var origin=rv.hq;
      if(rv.routes.length&&Math.random()<0.5) origin=rv.routes[Math.floor(Math.random()*rv.routes.length)].to;
      var O=AIRPORT_BY_CODE[origin];
      if(!O) return;
      var used={};
      rv.routes.forEach(function(x){ used[pairKey(x.from,x.to)]=1; });
      var cands=AIRPORTS.filter(function(a){
        if(a.c===origin) return false;
        if(used[pairKey(origin,a.c)]) return false;
        var d=U.dist(O,a);
        return d>=180&&d<=maxR*0.92;
      });
      if(!cands.length) return;
      /* 偏好大机场：越大的机场越容易被选中 */
      var pickA=cands[Math.floor(Math.pow(Math.random(),1.6)*cands.length)];
      if(!pickA) return;
      rv.routes.push({from:origin,to:pickA.c,dist:Math.round(U.dist(O,pickA)),
        demand:World.routeDemand(O,pickA).demand,opened:dayIdx+1});
      if(rv.routes.length%6===0){
        State.log('竞争对手 '+rv.name+' 把网络扩到 '+rv.routes.length+' 条航线','other');
      }
    });
  };

  R.normalize=normalize;
  R.pairKey=pairKey;
  R.MAX=MAXR;
  window.Rivals=R;
})();
