/* ============================================================
   研究系统（v3.1.0）
   ------------------------------------------------------------
   研究室建在基地机场，按天产出研究点；升级提高日产。
   研究点用来点亮 RESEARCH 表里的科技，效果统一从 eff() 读取。
   ============================================================ */
(function(){
  var R={};

  function G(){ return window.State?State.G:null; }

  function S(){
    var g=G(); if(!g) return null;
    if(!g.research||typeof g.research!=='object') g.research={};
    var s=g.research;
    if(typeof s.pts!=='number'||!isFinite(s.pts)) s.pts=0;
    if(!s.done||typeof s.done!=='object') s.done={};
    if(!s.labs||typeof s.labs!=='object') s.labs={};
    return s;
  }
  R.state=S;

  R.points=function(){ var s=S(); return s?Math.floor(s.pts*10)/10:0; };
  R.has=function(id){ var s=S(); return !!(s&&s.done&&s.done[id]); };
  R.doneCount=function(){ var s=S(); if(!s) return 0; return Object.keys(s.done).length; };

  /* 汇总某一类效果；数据里用负数表示"降低" */
  R.eff=function(k){
    var s=S(); if(!s) return 0;
    var v=0;
    RESEARCH.forEach(function(r){
      if(!s.done[r.id]||!r.eff||r.eff[k]==null) return;
      v+=r.eff[k];
    });
    return v;
  };
  R.mult=function(k){ return 1+R.eff(k); };

  R.can=function(id){
    var s=S(); if(!s) return {ok:false,msg:'存档未加载'};
    var r=RESEARCH_BY_ID[id];
    if(!r) return {ok:false,msg:'没有这项研究'};
    if(s.done[id]) return {ok:false,msg:'已经研究完成'};
    var miss=(r.req||[]).filter(function(x){return !s.done[x];});
    if(miss.length){
      return {ok:false,msg:'需要先完成「'+(RESEARCH_BY_ID[miss[0]]||{}).name+'」'};
    }
    if(s.pts<r.cost) return {ok:false,msg:'研究点不足，需要 '+r.cost+' 点（当前 '+R.points()+'）',need:r.cost,have:R.points()};
    return {ok:true};
  };

  R.start=function(id){
    var c=R.can(id);
    if(!c.ok) return c;
    var s=S(), r=RESEARCH_BY_ID[id];
    s.pts-=r.cost;
    s.done[id]=Date.now();
    State.log('完成研究：'+r.name+'（−'+r.cost+' 研究点）','ach');
    State.emit('research');
    return {ok:true,item:r};
  };

  /* ---------- v5.0.0：研究点出售（#61） ----------
     后期研究点会溢出，玩家希望能换成现金。定价按「一点 ≈ 3.5 万元」，
     一座满级研究室日产 5.2 点 ≈ 18 万/天，远低于一条宽体航线的利润，
     不会变成印钞机；卖出去的点不可回购，避免来回套利。 */
  var POINT_PRICE=35000;
  R.pointPrice=function(){ return POINT_PRICE; };
  R.canSell=function(n){
    var s=S(); if(!s) return {ok:false,msg:'存档未加载'};
    n=Math.floor(+n||0);
    if(n<=0) return {ok:false,msg:'至少卖 1 点'};
    if(s.pts<n) return {ok:false,msg:'研究点不足（当前 '+R.points()+' 点）',have:R.points()};
    return {ok:true};
  };
  R.sellPoints=function(n){
    var c=R.canSell(n);
    if(!c.ok) return c;
    var g=G(); if(!g) return {ok:false,msg:'存档未加载'};
    n=Math.floor(n);
    var s=S();
    s.pts-=n;
    var gain=n*POINT_PRICE;
    g.cash+=gain;
    State.log('出售研究点 '+n+' 点，入账 '+U.money(gain),'ach');
    State.emit('research'); State.emit('cash');
    return {ok:true,n:n,gain:gain};
  };

  /* ---------- 研究室 ---------- */
  var LAB_BASE=4000000, LAB_UP=6000000, MAX_LV=5;

  function key(op,code){ return (+op||0)+'|'+code; }

  R.labAt=function(op,code){
    var s=S(); if(!s) return null;
    var lab=s.labs[key(op,code)];
    return lab||null;
  };
  R.labCount=function(){
    var s=S(); if(!s) return 0;
    return Object.keys(s.labs).length;
  };
  R.labs=function(){
    var s=S(); if(!s) return [];
    var out=[];
    Object.keys(s.labs).forEach(function(k){
      var p=k.split('|'), lab=s.labs[k];
      out.push({op:+p[0],code:p[1],lv:lab.lv||1,since:lab.since||1});
    });
    return out;
  };
  R.maxLv=MAX_LV;

  R.buildCost=function(){ return Math.round(LAB_BASE*(1+0.55*R.labCount())); };
  R.upCost=function(lv){ return Math.round(LAB_UP*Math.pow(lv,1.45)); };

  /* 每个研究室的日产量：Lv1 1.6 / Lv2 2.5 / Lv3 3.4 / Lv4 4.3 / Lv5 5.2 */
  R.labYield=function(lv){ return 1.6+(Math.max(1,Math.min(MAX_LV,lv))-1)*0.9; };
  R.dayRate=function(){
    var base=0;
    R.labs().forEach(function(l){ base+=R.labYield(l.lv); });
    return Math.round(base*R.mult('rp')*10)/10;
  };

  R.build=function(op,code){
    var g=G(); if(!g) return {ok:false,msg:'存档未加载'};
    op=op==null?Company.active():+op;
    if(!State.baseOf(code,op)) return {ok:false,msg:'这里还不是公司的基地机场'};
    if(R.labAt(op,code)) return {ok:false,msg:'这座机场已经有研究室了'};
    var c=R.buildCost();
    if(g.cash<c) return {ok:false,msg:'现金不足，建设研究室需要 '+U.money(c)};
    g.cash-=c;
    var s=S();
    s.labs[key(op,code)]={lv:1,since:State.day(),cost:c};
    State.log('在 '+AIRPORT_BY_CODE[code].city+' 建成研究室（Lv.1）','ach');
    State.emit('research'); State.emit('cash');
    return {ok:true,cost:c};
  };

  R.upgrade=function(op,code){
    var g=G(); if(!g) return {ok:false,msg:'存档未加载'};
    var lab=R.labAt(op,code);
    if(!lab) return {ok:false,msg:'这里还没有研究室'};
    if(lab.lv>=MAX_LV) return {ok:false,msg:'研究室已满级'};
    var c=R.upCost(lab.lv);
    if(g.cash<c) return {ok:false,msg:'现金不足，升级需要 '+U.money(c)};
    g.cash-=c;
    lab.lv++;
    State.log('研究室升级至 Lv.'+lab.lv+'（'+AIRPORT_BY_CODE[code].city+'）','ach');
    State.emit('research'); State.emit('cash');
    return {ok:true,lv:lab.lv,cost:c};
  };

  /* 每日结算调用一次：按研究室产出累加（保留小数，界面显示一位） */
  R.accrue=function(days){
    var s=S(); if(!s) return 0;
    var rate=R.dayRate();
    if(rate<=0) return 0;
    s.pts+=rate*(days||1);
    State.emit('research');
    return rate*(days||1);
  };

  /* 研究点直接发放（通行证奖励等） */
  R.add=function(n){
    var s=S(); if(!s||!n) return;
    s.pts+=n;
    State.emit('research');
  };

  /* 老存档兼容：已经拥有货机 / 宽体的玩家自动视为已掌握对应资质 */
  R.grandfather=function(g){
    if(!g) return;
    if(!g.research||typeof g.research!=='object') g.research={};
    var s=g.research;
    if(!s.done) s.done={};
    var hasCargo=false,hasWide=false;
    (g.fleet||[]).forEach(function(a){
      var t=AC_BY_ID[a&&a.type]; if(!t) return;
      if(t.cat==='cargo') hasCargo=true;
      if(t.cat==='wide'||t.cat==='jumbo'||t.cat==='super') hasWide=true;
    });
    if(hasCargo) s.done.cargo=s.done.cargo||1;
    if(hasWide) s.done.wide=s.done.wide||1;
  };

  window.Research=R;
})();
