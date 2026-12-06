/* ============================================================
   航班与经营模拟
   ============================================================ */
(function(){
  var CARGO_RATE=2.6;

  function G(){return State.G;}
  function clamp(v,a,b){return v<a?a:(v>b?b:v);}

  // 兼容旧接口：单班上座率（不参与结算，仅供展示/调试）
  function loadFactor(a,r){
    var m=State.metrics({type:a.type,from:r.from,dist:r.dist,demand:r.demand,intl:r.intl,
      price:r.price,svc:r.svc,mature:r.mature,cond:a.cond,fleetN:r.aircraft.length,
      stops:r.via?1:0,
      comp:(window.Rivals?Rivals.competition(g,r.from,r.to):1)});
    return m?m.lf:0;
  }
  function demandCap(a,r){
    var m=State.metrics({type:a.type,from:r.from,dist:r.dist,demand:r.demand,intl:r.intl,
      price:r.price,svc:r.svc,mature:r.mature,cond:a.cond,fleetN:r.aircraft.length,
      stops:r.via?1:0,
      comp:(window.Rivals?Rivals.competition(g,r.from,r.to):1)});
    if(!m||!m.cap) return 1;
    return clamp(m.cap/Math.max(1,m.seats),0.05,1);
  }

  function turnaround(a,dist,stops){
    var base=State.turnaroundFor(a.type,dist,stops);
    return base+(a.cond<60?0.4:0);
  }

  function dispatch(g,a){
    var r=State.routeById(a.routeId);
    if(!r) return false;
    var t=AC_BY_ID[a.type];
    /* 老存档里可能留着已下线机型的 id：以前这里直接 t.range 会把整个模拟
       循环抛断（表现是「读档后时间不动」），现在按「飞不了这条线」处理。 */
    if(!t||t.range<r.dist) return false;

    // 每日班次上限：飞完当日班次后停场过夜。次日首班按机体错开，
    // 否则整个机队会在同一分钟一起起飞（玩家看到的「全在 0 点起飞」）。
    var today=Math.floor(g.hour/24);
    if(a.depDay!==today){a.depDay=today;a.depCount=0;}
    var fd=State.flightsPerDay(a.type,r.dist,r.via?1:0);
    if(a.depCount>=fd){
      var off=State.depOffset?State.depOffset(a.uid):0;
      a.nextDep=Math.max(a.nextDep,(today+1)*24+6.0+off);
      return false;
    }

    // 机况太差：AOG
    if(a.cond<12){
      a.status='maint'; a.maintEnd=g.hour+10;
      g.stats.cancelled++;
      g.rep=Math.max(0,g.rep-0.7);
      State.log(t.short+' 因机况不达标取消航班，紧急停场检修','bad');
      if(window.Toast) Toast.show('航班取消',t.short+' 机况过低，已紧急停场',"bad");
      return false;
    }

    var m=State.metrics({type:a.type,from:r.from,dist:r.dist,demand:r.demand,intl:r.intl,
      price:r.price,svc:r.svc,mature:r.mature,cond:a.cond,fleetN:r.aircraft.length,
      stops:r.via?1:0,
      comp:(window.Rivals?Rivals.competition(g,r.from,r.to):1)});
    if(!m) return false;
    var block=m.block;
    var f={routeId:r.id,dep:g.hour,arr:g.hour+block,dist:r.dist,stops:r.via?1:0,
      pax:m.pax,cargo:m.cargo,rev:m.revenue,block:block,
      dir:a.spots%2?'return':'out',lf:m.lf,svc:r.svc,price:r.price};

    a.status='flying';
    a.flight=f;
    a.spots++;
    a.depCount=(a.depCount||0)+1;
    return true;
  }

  function complete(g,a){
    var f=a.flight; if(!f) {a.status='idle';return;}
    var r=State.routeById(f.routeId);
    /* 航线在飞行途中被删掉（或老档里 routeId 失效）：不能在这里崩，
       否则 tick 中断，全机队都不再落地。用一份影子航线照常结算本班。 */
    if(!r) r={from:(g.airline&&g.airline.hq)||'',to:(g.airline&&g.airline.hq)||'',
      svc:2,price:1,dist:f.dist||500,kind:'pax',intl:false,op:0};
    var t=AC_BY_ID[a.type]||{short:a.type||'未知机型',lease:0,seats:150};

    /* 每落地一班抽一次事故。严重事故不会计入本班收入 —— 飞机没了。 */
    var accHit=(window.Accident&&Accident.roll)?Accident.roll(g,a,f,r):null;
    if(accHit&&accHit.tier==='severe'){
      Accident.wreck(g,a,accHit);
      a.flight=null;
      State.checkAchievements();
      return 0;
    }

    var c=State.opCost({type:a.type,dist:f.dist,block:f.block,from:r?r.from:'',pax:f.pax||0,cargo:f.cargo||0,
      svc:(r&&r.svc)||2,fuelIdx:g.econ?g.econ.fuel:1});
    var cost=c.total;
    var profit=f.rev-cost;

    g.cash = Math.round(g.cash + profit);
    /* 洲际网络税：飞洲际航线要按本段收入缴税。
       这是 v4.0 新增的运营成本，研究「税务筹划」可以打七折。 */
    if(r && r.intl){
      var taxMul=(window.Research&&Research.has('taxplan'))?0.72:1;
      var tax=Math.round(f.rev*0.06*taxMul);
      if(tax>0){
        g.cash-=tax;
        g.stats.cost+=tax;
        g.finance.today.cost+=tax;
        g.stats.tax=(g.stats.tax||0)+tax;
      }
    }
    g.stats.revenue+=f.rev;
    g.stats.cost+=cost;
    g.stats.profit+=profit;
    g.stats.flights++;
    g.stats.pax+=f.pax;
    g.stats.distance+=f.dist;
    g.finance.today.rev+=f.rev;
    g.finance.today.cost+=cost;

    if(r){
      r.flights++; r.totalPax+=f.pax; r.totalRev+=f.rev;
      r.lastPax=f.pax; r.lastRev=f.rev; r.lastCost=cost;
      // 航线成熟度：飞得越多，客流培养得越好（上限 1.05）
      r.mature=Math.min(State.MATURE_CAP,(r.mature||State.MATURE_0)+State.matureStep);
      /* 子公司独立核算（只做展示，钱仍进集团账户） */
      if(window.Company&&r.op){
        var sb=Company.get(r.op);
        if(sb&&sb.stats){ sb.stats.rev=(sb.stats.rev||0)+f.rev; sb.stats.profit=(sb.stats.profit||0)+profit; }
      }
    }

    // 损耗（研究「预测性维修」可降低磨损）
    var wearMul=window.Research?Research.mult('wear'):1;
    a.cond=Math.max(0,a.cond-f.block*0.075*wearMul);
    a.hours+=f.block; a.cycles++;
    if(f.cargo>0) g.stats.cargo=(g.stats.cargo||0)+f.cargo;

    // 声望：产品档次越高、越赚钱，涨得越快
    var before=g.rep;
    var svcRep=r?State.svcOf(r.svc).rep:0;
    g.rep=clamp(g.rep+0.012+svcRep*0.006+(profit>0?0.01:0),0,100);
    if(Math.floor(before)!==Math.floor(g.rep)) State.emit('rep');

    // 通行证经验：飞得越远，攒得越快
    if(window.Pass) Pass.addXp(8+Math.round(f.dist/300));

    if(a.pendingMaint){
      a.status='maint';
      a.maintEnd=f.arr+a.pendingMaint.hours;
      a.pendingMaint=null;
      State.log(((AC_BY_ID[a.type]||{}).short||a.type||'飞机')+' 落地后进厂定检','maint');
      State.emit('fleet');
      a.flight=null;
      return profit;
    }
    a.flight=null;
    a.status='idle';
    a.nextDep=f.arr+turnaround(a,f.dist,f.stops);
    /* 中度事故：落地后机体受损，必须立即进厂，修好才能继续飞 */
    if(accHit&&accHit.tier==='moderate'&&window.Accident){
      Accident.damage(g,a);
      State.log(t.short+' 因事故损伤停场维修，预计 '+(Math.max(0,Math.round((a.maintEnd-g.hour))))+' 小时后放行','bad');
    }
    State.checkAchievements();
    return profit;
  }

  /* ---------- 日结算 ---------- */
  function daily(g,dayIdx){
    var fleetN=g.fleet.length, routeN=g.routes.length;
    var staff=6000+fleetN*3600+routeN*1500+State.subOverhead()/30;
    var hq=6000+((g.subs||[]).length*4000);
    var leaseAcc=State.monthlyLease()/30;
    var upkeepAcc=g.fleet.reduce(function(s,a){return s+((AC_BY_ID[a.type]||{}).upkeep||150000)/30;},0);
    var slotRent=State.routeRent()/30;
    var interest=g.loans.reduce(function(s,l){return s+l.remain*l.rate/360;},0);
    var svc=(g.service.cabin+g.service.catering+g.service.lounge+g.service.ife+g.service.crew-5+(g.service.wifi||0))*300;
    var total=staff+hq+leaseAcc+upkeepAcc+slotRent+interest+svc;

    g.cash=Math.round(g.cash-total);
    g.stats.cost+=total;
    g.finance.today.cost+=total;

    g.finance.daily.push({d:dayIdx,rev:Math.round(g.finance.today.rev),cost:Math.round(g.finance.today.cost),
      fixed:Math.round(total),fuel:g.econ.fuel,pax:0,flt:0});
    if(g.finance.daily.length>420) g.finance.daily.shift();
    g.finance.today={rev:0,cost:0};

    // 研究室产出研究点
    if(window.Research) Research.accrue(1);

    /* v5.0.0：机龄每天推进 1/365 年；自动检修在日切时跑一次
       （停场机当场进厂，在飞机登记落地后进厂） */
    if(State.ageTick) State.ageTick(1);
    if(State.autoMaintRun) State.autoMaintRun();

    // 竞争 AI 航司：每天尝试扩张网络（会抢走同城对飞航线的一部分客流）
    if(window.Rivals) Rivals.tickDay(g);
    // 资本市场：投资分红 / 对外分红
    if(window.Capital) Capital.tickDay(g);

    // 事故善后：超期自动按冷处理，到期触发家属抗议
    if(window.Accident) Accident.tickDay(g,dayIdx);

    // 油价：均值回归的随机游走，影响次日所有航班的燃油成本
    var f0=g.econ.fuel||1;
    g.econ.fuel=clamp(f0+(1-f0)*0.05+(Math.random()-0.5)*0.065,0.74,1.48);
    g.econ.hist.push(+g.econ.fuel.toFixed(3));
    if(g.econ.hist.length>60) g.econ.hist.shift();

    if(g.cash<0){
      g.rep=Math.max(0,g.rep-0.15);
      if(!g.cashWarned){
        g.cashWarned=true;
        State.log('现金为负，利息与信誉开始恶化。考虑关停亏损航线或提前还款。','bad');
        if(window.Toast) Toast.show('现金流告急','现金已为负，声望每天下降','bad');
      }
    } else if(g.cash>0) {
      g.cashWarned=false;
    }

    // 月度
    if(dayIdx%30===0) monthly(g,dayIdx);
  }

  function monthly(g,dayIdx){
    var last=g.finance.daily.slice(-30);
    var rev=0,cost=0;
    last.forEach(function(d){rev+=d.rev;cost+=d.cost;});
    // 还本
    g.loans.forEach(function(l){
      if(l.left<=0) return;
      var interestAmt=l.remain*l.rate/12;
      var principal=Math.max(0,l.monthly-interestAmt);
      l.remain=Math.max(0,l.remain-principal);
      l.left--;
      g.cash-=principal;
      cost+=principal;
    });
    g.loans=g.loans.filter(function(l){return l.remain>0&&l.left>0;});

    var rep={
      month:Math.floor(dayIdx/30),
      rev:Math.round(rev),cost:Math.round(cost),profit:Math.round(rev-cost),
      cash:Math.round(g.cash),pax:Math.round(g.stats.pax),
      fleet:g.fleet.length,routes:g.routes.length,rep:g.rep
    };
    g.finance.months.push(rep);
    if(g.finance.months.length>24) g.finance.months.shift();
    /* v5.0.0（#57）：按自然年累计年度财报 —— 月报只留 24 期，
       年度汇总另存一份，翻年报不用依赖月报还在不在。 */
    var yr=U.yearOf?U.yearOf(dayIdx+1):(2026+Math.floor(dayIdx/365));
    if(!Array.isArray(g.finance.years)) g.finance.years=[];
    var yb=g.finance.years.filter(function(x){return x.y===yr;})[0];
    if(!yb){ yb={y:yr,rev:0,cost:0,profit:0,months:0,pax:0}; g.finance.years.push(yb); }
    yb.rev+=rep.rev; yb.cost+=rep.cost; yb.profit+=rep.profit; yb.months++;
    yb.pax=Math.max(yb.pax||0,rep.pax||0);
    g.lastMonthReport=rep;
    State.log('第 '+rep.month+' 个月结算：收入 '+U.money(rep.rev)+'，支出 '+U.money(rep.cost)+'，净利 '+U.money(rep.profit),rep.profit>=0?'good':'bad');
    /* 经营成绩换通行证经验：盈利越多，月底这一笔越厚 */
    if(window.Pass) Pass.addXp(20+Math.max(0,Math.min(160,Math.round(rep.profit/500000))));
    State.emit('monthly',rep);
  }

  /* ---------- 主循环 ---------- */
  var lastDayIdx=null;
  var lastTickAt=0, ratePerMs=0.00025;   // 每毫秒推进多少游戏小时（由 tick 校准）

  function tick(dt){
    var g=G(); if(!g) return;
    if(dt>0) ratePerMs=dt/250;           // 主循环 250ms 一跳
    lastTickAt=Date.now();
    var prevIdx=Math.floor(g.hour/24);
    g.hour+=dt;
    var newIdx=Math.floor(g.hour/24);

    // 日期推进
    if(newIdx>prevIdx){
      for(var d=prevIdx+1;d<=newIdx;d++){
        daily(g,d+1);
      }
      State.emit('day');
    }

    /* 飞机市场：拍卖推进、每周 An-225 投放、我的挂牌出价
       （内部按整点去重，250ms 一跳不会重复结算） */
    if(window.AcMarket) AcMarket.tick(g);
    /* 资本市​场：子公司拍卖推进（内部按整点去重） */
    if(window.Capital) Capital.tick(g);

    // 飞机
    g.fleet.forEach(function(a){
      /* 预约检修但已经落地（脏档 / 接管小游戏异常退出 / 落地漏处理）：
         当场送厂，不然它会永远停在「已预约」而修不了 */
      if(a.pendingMaint&&a.status!=='flying'&&a.status!=='maint'){
        a.status='maint';
        a.maintEnd=g.hour+(+a.pendingMaint.hours||8);
        a.pendingMaint=null;
        State.log(((AC_BY_ID[a.type]||{}).short||a.type)+' 已在地面，按预约直接进厂定检','maint');
        State.emit('fleet');
      }else if(a.pendingMaint&&a.status==='maint'){
        a.pendingMaint=null;                       /* 已经在厂里，别重复排队 */
      }
      if(a.status==='maint'){
        /* 老档/异常档里可能没有 maintEnd，会永远卡在厂里、连一键检修也修不动 */
        if(typeof a.maintEnd!=='number'||!isFinite(a.maintEnd)) a.maintEnd=g.hour+2;
        if(a.maintEnd&&g.hour>=a.maintEnd){
          a.cond=100; a.status='idle'; a.maintEnd=null;
          a.nextDep=Math.max(a.nextDep,g.hour+0.5);
          State.log(((AC_BY_ID[a.type]||{}).short||a.type)+' 定检完成，机况恢复至 100%','good');
          State.emit('fleet');
        }
        return;
      }
      var guard=0;
      while(guard++<6){
        if(a.status==='flying'){
          /* 状态是「在飞」却没有航班（召回检修、老档脏数据）：退回待命，
             否则这里 a.flight.arr 会抛异常，整个模拟循环断掉 */
          if(!a.flight){
            a.status='idle';
            a.nextDep=Math.max(+a.nextDep||0,g.hour+0.5);
            State.emit('fleet');
            break;
          }
          if(g.hour>=a.flight.arr){ complete(g,a); continue; }
          break;
        }
        if(a.routeId && g.hour>=a.nextDep){
          if(dispatch(g,a)) continue;
          /* dispatch 可能在内部把 nextDep 推到了「次日 6 点」（当日班次已飞满）。
             以前这里无条件写 g.hour+0.5，会把这个排班直接盖掉：
             飞机于是每半小时重试一次，一过 24 点班次计数清零、立刻起飞，
             表现出来就是「全在 0 点起飞 / 飞完一趟就不再飞」。
             现在只在 dispatch 没有把时间推到未来时才兜底 +0.5。 */
          if(!(a.nextDep>g.hour)) a.nextDep=g.hour+0.5;
          break;
        }
        break;
      }
    });
  }

  /* 平滑时钟：在上一次 tick 的基础上按真实时间外推，让地图上的飞机每帧匀速滑动
     （上限一拍，暂停/切页时不会继续跑） */
  function nowHour(){
    var g=G(); if(!g) return 0;
    if(!lastTickAt) return g.hour;
    var e=Math.min(250,Math.max(0,Date.now()-lastTickAt));
    return g.hour+e*ratePerMs;
  }

  function planePositions(g,hour){
    var out=[];
    var h=(hour==null)?g.hour:hour;
    g.fleet.forEach(function(a){
      if(a.status!=='flying'||!a.flight) return;
      var r=State.routeById(a.flight.routeId); if(!r) return;
      var A=AIRPORT_BY_CODE[r.from],B=AIRPORT_BY_CODE[r.to];
      var t=(h-a.flight.dep)/(a.flight.arr-a.flight.dep);
      t=clamp(t,0,1);
      out.push({from:a.flight.dir==='return'?B:A,to:a.flight.dir==='return'?A:B,
        prog:t,color:a.flight.dir==='return'?'#C0453C':'#102A45',uid:a.uid,dir:a.flight.dir,
        arr:a.flight.arr,dep:a.flight.dep,block:a.flight.block});
    });
    return out;
  }

  window.Sim={tick:tick,loadFactor:loadFactor,demandCap:demandCap,planePositions:planePositions,
    nowHour:nowHour,dispatch:dispatch,complete:complete,fuelPrice:function(){return State.fuelPrice();}};
})();
