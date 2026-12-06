/* ============================================================
   游戏状态与玩家动作
   ============================================================ */
(function(){
  var G = null;
  var listeners = [];

  var SAVE_SLOTS = 3;
  var START_CASH = 8000000;

  function on(fn){listeners.push(fn);}
  function emit(type,data){
    listeners.forEach(function(f){try{f(type,data);}catch(e){console.error(e);}});
    /* v3.9.9：这几类事件都代表「玩家刚做了一次不可忽略的操作」
       （买机、开线、买断、检修、投资、成交…），立刻落一次盘。
       Save.touchSave 自带 1.5 秒合并，模拟循环里的高频 emit 不会拖慢。 */
    if((type==='cash'||type==='fleet'||type==='routes')&&window.Save&&Save.touchSave){
      try{ Save.touchSave(); }catch(e){}
    }
  }

  /* ---------- 新游戏 ---------- */
  function newGame(opt){
    var hq = AIRPORT_BY_CODE[opt.hq] || AIRPORT_BY_CODE['CTU'];
    G = {
      v:4,
      slot: opt.slot||1,
      op: 0,                    // 当前经营的公司：0=总部，1..5=子公司
      createdAt: Date.now(),
      played: 0,
      airline:{
        name: opt.name||'云雀航空',
        code: (opt.code||'AL').toUpperCase().slice(0,2),
        callsign: (opt.callsign||'SKYLARK').toUpperCase(),
        livery: opt.livery||Livery.base(),
        hq: hq.c
      },
      cash: START_CASH,
      rep: 22,
      hour: 6,          // 从第 1 天 06:00 开始
      fleet: [],
      routes: [],
      bases: {},
      slots: {},
      subs: [],         // 子公司
      rivals: [],       // v4.0：竞争 AI 航司（由 Rivals.normalize 生成）
      cap: null,        // v4.0：投资广场 / 子公司拍卖
      /* v4.0：飞机市场 / 拍卖行 —— 第三方拍品、我的挂牌、成交记录 */
      mkt:{listings:[],mine:[],history:[],seq:1,week:0,anWeek:-1,anLeft:0,lastH:-1},
      ai: {offers:null,taken:[],gen:0},
      research:{pts:0,done:{},labs:{}},
      /* v3.2.0：飞行安全 —— 培训等级、待处理善后、事故与报纸档案 */
      safety:{training:0,lastAt:0,pending:null,accSeq:0,lastTick:0},
      accidents:[],
      news:[],
      loans: [],
      service:{cabin:1,catering:1,lounge:1,ife:1,crew:1,wifi:0},
      econ:{fuel:1, hist:[]},
      stats:{flights:0,pax:0,revenue:0,cost:0,profit:0,cancelled:0,distance:0,manual:0,bestRate:null,cargo:0,accidents:0,crashed:0},
      finance:{daily:[],months:[],years:[],today:{rev:0,cost:0}},
      log:[],
      achievements: [],
      pass:{xp:0,claimed:{},premium:false,unlocked:[],lic:[],paints:[]},
      profile:{title:null,granted:[],banned:null,biliName:'',biliFace:'',showRoutes:true},
      paints:[],        // v4.0：自定义彩绘（彩绘工坊）
      tutorial:{step:0,skipped:false,done:false,flags:{},v:2},
      settings:{speed:1,autoSave:true,theme:'light',autoMaint:{on:false,threshold:60}},
      seq:{ac:1,route:1,loan:1,paint:0},
      lastMonthReport:null
    };
    G.bases[hq.c] = {since:1, hq:true};
    G.slots[hq.c] = 4;
    G.airline.livery.title = G.airline.name;

    log('欢迎登机。'+G.airline.name+' 正式成立，总部设于'+hq.city+hq.name+'。');
    emit('new',G);
    /* v4.0：新开档立刻生成竞争航司与资本市场结构。
       Rivals/Capital 本文件之后才加载，所以只能在运行时调用。 */
    if(window.Rivals) Rivals.normalize(G);
    if(window.Capital) Capital.normalize(G);
    return G;
  }

  /* ---------- 存取 ---------- */
  var lastLoad=null;   // {from:'main'|'bak1'|'bak2', recovered:bool}

  function slotMeta(slot){
    return U.store.get('meta_'+slot,null);
  }
  function listSaves(){
    if(window.Save) return Save.list();
    var out=[];
    for(var i=1;i<=SAVE_SLOTS;i++){
      var m=slotMeta(i);
      out.push(m?Object.assign({slot:i,exists:true},m):{slot:i,exists:false});
    }
    return out;
  }
  var saveFailAt=0;
  function save(slot, silent){
    if(!G) return false;
    slot = slot||G.slot;
    G.slot=slot; G.v=4; G.updatedAt=Date.now();
    var meta={
      name:G.airline.name, code:G.airline.code, hq:G.airline.hq,
      livery:G.airline.livery, cash:G.cash, day:day(), fleet:G.fleet.length,
      routes:G.routes.length, updatedAt:Date.now(), rep:G.rep,
      subs:(G.subs||[]).length,
      title:G.profile&&G.profile.title||null
    };
    var ok;
    if(window.Save){
      var res=Save.write(slot,G,meta);
      ok=!!res.ok;
      if(!ok&&res.msg){
        console.warn('[save]',res.msg);
        /* 写失败必须让玩家看见：以前只 console.warn，玩家玩一天才发现没存上。
           idbOnly 表示 localStorage 满了但 IndexedDB 镜像已落盘 —— 数据没丢，
           所以给一条黄色提示而不是红色报错，避免吓到玩家。
           v4.1.0：提示放右下角并延长到 8 秒 —— 存档失败是玩家最在意的一句话，
           2.6 秒一闪而过等于没说。 */
        if(window.UI&&UI.toast&&Date.now()-saveFailAt>60000){
          saveFailAt=Date.now();
          if(res.idbOnly){
            UI.toast('本机存档已满，已存入本机镜像',res.msg,'gold',false,8000);
          }else{
            UI.toast('存档未能写入本机',res.msg+'。请到「云存档」手动上传一次作为备份','bad',false,9000);
          }
        }
      }
    }else{
      ok=U.store.set('save_'+slot,G);
      if(ok) U.store.set('meta_'+slot,meta);
    }
    if(ok&&!silent) emit('saved',slot);
    return ok;
  }
  function load(slot){
    var pack=null;
    if(window.Save) pack=Save.read(slot);
    else{
      var d0=U.store.get('save_'+slot,null);
      pack=d0?{data:d0,from:'main',recovered:false}:null;
    }
    if(!pack||!pack.data) return null;
    var d=pack.data;
    G=d;
    lastLoad={from:pack.from,recovered:!!pack.recovered};

    // 兼容性补全
    /* v4.0：竞争对手从「废弃字段」变成真实系统。旧存档里的 rivals 是另一种
       结构的假数据，统一交给 Rivals.normalize 重新生成/校验。 */
    if(window.Rivals) Rivals.normalize(G);
    if(window.Capital) Capital.normalize(G);
    G.v=4;
    /* 下面这批 Array.isArray 保护不是多余的：老存档/残缺存档里任何一个
       字段类型不对，早期版本会在 .forEach 上直接抛异常，整条「读档 → 进游戏」
       的点击链就断了 —— 玩家看到的是「点了没反应」，跟存档丢了没区别。
       宁可缺一块数据，也不能不让玩家进游戏。 */
    if(!Array.isArray(G.routes)) G.routes=[];
    if(!Array.isArray(G.fleet)) G.fleet=[];
    if(!Array.isArray(G.loans)) G.loans=[];
    if(!Array.isArray(G.achievements)) G.achievements=[];
    if(!Array.isArray(G.log)) G.log=[];
    G.achievements=G.achievements||[]; G.log=G.log||[];
    G.settings=G.settings||{speed:1};
    G.seq=G.seq||{ac:1,route:1,loan:1};
    G.stats=G.stats||{flights:0,pax:0,revenue:0,cost:0,profit:0,cancelled:0,distance:0};
    if(G.stats.manual==null) G.stats.manual=0;
    if(G.stats.bestRate==null) G.stats.bestRate=null;
    G.pass=G.pass||{xp:0,claimed:{},premium:false,unlocked:[]};
    if(!G.pass.claimed||typeof G.pass.claimed!=='object') G.pass.claimed={};
    if(!Array.isArray(G.pass.unlocked)) G.pass.unlocked=[];
    if(!Array.isArray(G.pass.lic)) G.pass.lic=[];
    if(!Array.isArray(G.pass.paints)) G.pass.paints=[];
    /* ---- v3.1.0：子公司 / 研究 / 收购市场 ---- */
    G.subs=Array.isArray(G.subs)?G.subs.filter(function(s){return s&&typeof s==='object';}):[];
    if(G.subs.length>5) G.subs=G.subs.slice(0,5);
    G.subs.forEach(function(s){
      if(!s.id) s.id='S'+Math.random().toString(36).slice(2,7);
      if(!s.name) s.name='子公司';
      if(!s.code) s.code='SB';
      s.code=String(s.code).toUpperCase().slice(0,2);
      if(!s.callsign) s.callsign=s.code+'AIR';
      if(!AIRPORT_BY_CODE[s.hq]) s.hq=G.airline.hq;
      if(!s.livery||typeof s.livery!=='object') s.livery=(window.Livery&&Livery.base)?Livery.base():{};
      /* 涂装字段逐一校验：坏色值会让机队页渲染崩掉，这里先修好再进内存 */
      if(window.Livery&&Livery.normalize) s.livery=Livery.normalize(s.livery);
      s.bases=(s.bases&&typeof s.bases==='object')?s.bases:{};
      s.slots=(s.slots&&typeof s.slots==='object')?s.slots:{};
      if(!s.bases[s.hq]) s.bases[s.hq]={since:s.since||1,hq:true};
      if(!(s.slots[s.hq]>0)) s.slots[s.hq]=3;
      if(!s.stats||typeof s.stats!=='object') s.stats={rev:0,cost:0,profit:0};
    });
    G.op=Math.max(0,Math.min(G.subs.length,+G.op||0));
    G.research=(G.research&&typeof G.research==='object')?G.research:{pts:0,done:{},labs:{}};
    if(typeof G.research.pts!=='number'||!isFinite(G.research.pts)) G.research.pts=0;
    if(!G.research.done||typeof G.research.done!=='object') G.research.done={};
    if(!G.research.labs||typeof G.research.labs!=='object') G.research.labs={};
    if(!G.ai||typeof G.ai!=='object') G.ai={offers:null,taken:[],gen:0};
    /* ---- v3.2.0：安全 / 事故档案 ----
       老存档没有这些字段，补默认值即可，不追溯生成事故。 */
    G.safety=(G.safety&&typeof G.safety==='object')?G.safety:{training:0,lastAt:0,pending:null,accSeq:0,lastTick:0};
    if(typeof G.safety.training!=='number'||!isFinite(G.safety.training)) G.safety.training=0;
    G.safety.training=Math.max(0,Math.min(5,Math.round(G.safety.training)));
    if(typeof G.safety.lastAt!=='number'||!isFinite(G.safety.lastAt)) G.safety.lastAt=0;
    if(!G.safety.pending||typeof G.safety.pending!=='object') G.safety.pending=null;
    if(typeof G.safety.accSeq!=='number'||!isFinite(G.safety.accSeq)) G.safety.accSeq=0;
    if(typeof G.safety.lastTick!=='number') G.safety.lastTick=0;
    G.accidents=Array.isArray(G.accidents)?G.accidents.filter(function(a){return a&&typeof a==='object'&&a.id;}):[];
    if(G.accidents.length>14) G.accidents=G.accidents.slice(0,14);
    G.accidents.forEach(function(a){
      if(['minor','moderate','severe'].indexOf(a.tier)<0) a.tier='minor';
      if(!Array.isArray(a.timeline)) a.timeline=[];
      if(typeof a.fine!=='number'||!isFinite(a.fine)) a.fine=0;
      if(typeof a.repair!=='number'||!isFinite(a.repair)) a.repair=0;
      if(typeof a.fatalities!=='number') a.fatalities=0;
      if(typeof a.repLoss!=='number') a.repLoss=0;
      if(!a.report||typeof a.report!=='object'||!Array.isArray(a.report.pages)){
        a.report={no:a.reportNo||('CAIC-'+a.day),concl:'已结案',dateText:'',pages:[
          {title:'封面',blocks:[{t:'doc',text:'民 航 事 故 调 查 中 心'},
            {t:'bigtitle',text:'事 故 调 查 报 告'},
            {t:'kv',rows:[['报告编号',a.reportNo||'—'],['事故等级',a.tierName||'—'],['航空器',(a.typeShort||'—')+' / '+(a.uidA||'—')]]},
            {t:'p',text:a.causeDetail||'早期版本记录的事件，仅保留摘要。'},
            {t:'stamp',text:'已 结 案'}]},
          {title:'处理决定',blocks:[{t:'kv',rows:[['行政处罚',U.money(a.fine||0)]]},{t:'p',text:'本页为旧版本存档补全的摘要页。'}]}
        ]};
      }
    });
    G.news=Array.isArray(G.news)?G.news.filter(function(n){return n&&typeof n==='object'&&n.id;}):[];
    if(G.news.length>12) G.news=G.news.slice(0,12);
    G.news.forEach(function(n){
      if(!n.mast) n.mast='民航观察';
      if(!Array.isArray(n.body)) n.body=[];
      if(!Array.isArray(n.stats)) n.stats=[];
      if(typeof n.artSeed!=='number') n.artSeed=1;
    });
    if(G.safety.pending&&!G.accidents.some(function(a){return a.id===G.safety.pending.accId;})){
      G.safety.pending=null;
    }
    if(!G.seq.news) G.seq.news=G.news.length;
    if(typeof G.stats.accidents!=='number') G.stats.accidents=0;
    if(typeof G.stats.crashed!=='number') G.stats.crashed=0;
    G.finance=G.finance||{daily:[],months:[],today:{rev:0,cost:0}};
    if(!Array.isArray(G.finance.daily)) G.finance.daily=[];
    if(!Array.isArray(G.finance.months)) G.finance.months=[];
    if(!G.finance.today||typeof G.finance.today!=='object') G.finance.today={rev:0,cost:0};
    G.tutorial=G.tutorial||{step:0};
    G.profile=G.profile||{};
    if(!Array.isArray(G.profile.granted)) G.profile.granted=[];
    if(G.profile.banned===undefined) G.profile.banned=null;
    if(G.profile.showRoutes==null) G.profile.showRoutes=true;
    if(G.profile.title===undefined) G.profile.title=null;
    G.service=G.service||{cabin:1,catering:1,lounge:1,ife:1,crew:1,wifi:0};
    ['cabin','catering','lounge','ife','crew'].forEach(function(k){
      var v=G.service[k];
      if(typeof v!=='number'||!isFinite(v)||v<1) G.service[k]=1;
      if(v>5) G.service[k]=5;
    });
    /* Wi-Fi 是 v4.0 新加的服务项：从 0 级起，老存档补 0 */
    if(typeof G.service.wifi!=='number'||!isFinite(G.service.wifi)||G.service.wifi<0) G.service.wifi=0;
    if(G.service.wifi>5) G.service.wifi=5;
    if(typeof G.cash!=='number'||!isFinite(G.cash)) G.cash=0;
    if(typeof G.hour!=='number'||!isFinite(G.hour)) G.hour=6;
    if(typeof G.rep!=='number'||!isFinite(G.rep)) G.rep=22;
    if(!G.airline||typeof G.airline!=='object'){
      /* 连航司信息都没了：救不回来，但不要让上层崩 */
      G.airline={name:'未命名航空',code:'AL',callsign:'AIRLINE',hq:'PEK',livery:null};
    }
    if(!G.airline.livery) G.airline.livery=(window.Livery&&Livery.base)?Livery.base():{};
    // 教程 v2：删掉「亲自飞一班」一步，旧存档步数前移
    if((G.tutorial.v||0)<2){
      if((G.tutorial.step||0)>6) G.tutorial.step=Math.max(0,G.tutorial.step-1);
      G.tutorial.v=2;
    }
    /* 机队数据清洗：坏了的飞行计划 / 机况 / 出厂时间都会让「检修」看起来失灵 */
    G.fleet=Array.isArray(G.fleet)?G.fleet:[];
    G.fleet=G.fleet.filter(function(a){ return !!a&&typeof a==='object'; });
    G.fleet.forEach(function(a){
      if(!a) return;
      if(a.status==='flying'&&(!a.flight||typeof a.flight.arr!=='number')){a.status='idle';a.flight=null;}
      if(typeof a.cond!=='number'||!isFinite(a.cond)) a.cond=100;
      if(a.cond>100) a.cond=100;
      if(a.status==='maint'&&(typeof a.maintEnd!=='number'||!isFinite(a.maintEnd))) a.maintEnd=(G.hour||0)+2;
      if(a.pendingMaint&&typeof a.pendingMaint.hours!=='number') a.pendingMaint=null;
      /* 预约了检修却已经不在飞（飞行计划在清洗里被打回待命、接管小游戏异常退出等）：
         直接送厂。否则它会永远停在「已预约」，一键检修跳过、单架检修也拒绝 */
      if(a.pendingMaint&&a.status!=='flying'){
        if(a.status!=='maint'){
          a.status='maint';
          a.maintEnd=(G.hour||0)+(+a.pendingMaint.hours||8);
        }
        a.pendingMaint=null;
      }
      /* v3.1.0：飞机归属哪家公司 + 单机彩绘 */
      a.op=Math.max(0,Math.min(G.subs.length,+a.op||0));
      if(a.op&&!G.subs[a.op-1]) a.op=0;
      if(a.paint&&!((window.PAINT_BY_ID||{})[a.paint])) a.paint=null;
    });
    // 经济 v3：油价指数 + 航线产品档次 + 航线成熟度
    G.econ=G.econ||{fuel:1,hist:[]};
    if(typeof G.econ.fuel!=='number') G.econ.fuel=1;
    G.econ.hist=G.econ.hist||[];
    G.routes=G.routes.filter(function(r){ return !!r&&typeof r==='object'&&r.from&&r.to; });
    G.routes.forEach(function(r){
      if(!r.svc) r.svc=2;                                   // 老航线默认「标准」
      if(typeof r.price!=='number') r.price=1;
      if(typeof r.mature!=='number') r.mature=Math.min(MATURE_CAP,MATURE_0+(r.flights||0)*MATURE_STEP);
      /* v3.1.0：客运 / 货运 + 归属公司 */
      if(r.kind!=='cargo') r.kind='pax';
      r.op=Math.max(0,Math.min(G.subs.length,+r.op||0));
      if(r.op&&!G.subs[r.op-1]) r.op=0;
      if(!Array.isArray(r.aircraft)) r.aircraft=[];
      /* v4.0.4：货邮需求模型放量了，老存档里的货运航线 demand 还是旧值。
         这里只重算直飞货运线的需求，让升级前开的线也吃到新模型；
         经停线需求由两段客流合成，不在这里覆盖。客运模型没动，不重算，
         避免玩家已有航线的客流凭空变化。 */
      if(r.kind==='cargo'&&!r.via&&window.World){
        var _A=AIRPORT_BY_CODE[r.from],_B=AIRPORT_BY_CODE[r.to];
        if(_A&&_B) r.demand=World.cargoDemand(_A,_B).demand;
      }
    });
    /* 基地/时刻一致性修复（v3）：
       老存档里出现过「bases 有这座机场，但 slots 没有对应时刻」的情况，
       表现就是买完第二、第三个基地后，那里永远显示"时刻 0/0"，开不了航线。
       这里双向补全：有基地没时刻的补 1 个；有买过时刻但没登记基地的补登记。 */
    G.slots=G.slots||{};
    G.bases=G.bases||{};
    Object.keys(G.bases).forEach(function(c){
      if(!(G.slots[c]>0)) G.slots[c]=1;
    });
    Object.keys(G.slots).forEach(function(c){
      if(G.slots[c]>0&&!G.bases[c]) G.bases[c]={since:day(),hq:false};
    });
    if(G.airline&&G.airline.hq&&!G.bases[G.airline.hq]){
      G.bases[G.airline.hq]={since:1,hq:true};
      if(!(G.slots[G.airline.hq]>0)) G.slots[G.airline.hq]=4;
    }
    // 教程 v3：开通航线现在包含票价与产品配置
    G.tutorial.v=Math.max(G.tutorial.v||0,2);
    /* v3.1.0：老存档里已经有货机 / 宽体的玩家，自动视为已掌握对应资质，
       不能让"更新后反而买不了自己正在飞的机型"。 */
    if(window.Research&&Research.grandfather) Research.grandfather(G);
    /* 同理：已经拥有旗舰机型的玩家，直接授予该机型的购买权 */
    if(window.Pass&&Pass.grandfather) Pass.grandfather(G);
    /* v4.0：飞机市场数据结构清洗（老存档没有 mkt，补一份空市） */
    if(window.AcMarket&&AcMarket.normalize) AcMarket.normalize(G);
    /* v4.0：自定义彩绘 */
    G.paints=Array.isArray(G.paints)?G.paints.filter(function(p){
      return p&&typeof p==='object'&&p.id;
    }):[];
    if(G.paints.length>8) G.paints=G.paints.slice(0,8);
    if(typeof G.seq.paint!=='number'||!isFinite(G.seq.paint)) G.seq.paint=G.paints.length;
    registerPaints();
    emit('load',G);
    return G;
  }
  function removeSave(slot){
    if(window.Save) return Save.remove(slot);
    U.store.del('save_'+slot);U.store.del('meta_'+slot);
  }

  /* ---------- 查询 ---------- */
  function day(){return Math.floor((G.hour||0)/24)+1;}
  function hourOfDay(){return (G.hour||0)%24;}
  function ac(type){return AC_BY_ID[type];}
  /* 安全版：老存档里可能留着已下线机型的 id。凡是「取属性算钱」的地方都用它，
     否则 netWorth / monthlyUpkeep 一抛异常，顶栏和机队页整块都刷不出来。 */
  var AC_FALLBACK={id:'?',short:'未知机型',mfr:'—',cat:'narrow',seats:150,range:4000,speed:830,
    fuel:3,price:8e7,lease:4e5,upkeep:1.5e5,tier:0,len:30,dia:3,fin:9,eng:2,mount:'wing'};
  function acS(type){return AC_BY_ID[type]||AC_FALLBACK;}
  function routeById(id){return G.routes.filter(function(r){return r.id===id;})[0];}
  function fleetById(uid){return G.fleet.filter(function(a){return a.uid===uid;})[0];}
  function routesFrom(code){return G.routes.filter(function(r){return r.from===code;});}
  function flightsPerDay(acType,dist,stops){
    var t=ac(acType);
    /* 经停航线多一次落地/再放行，按每站 +0.75 小时轮挡算 */
    var block=dist/t.speed+0.55+(+stops||0)*0.75;   // 单程轮挡小时（含滑行）
    /* 运营窗口 12 小时（06:00–18:00 为主，夜间留检修与备降余量）。
       以前用 9.5 小时，短途一天只能排 3 班，洲际只排 1 班——
       洲际飞完一个单程就停一整天，玩家会觉得「飞一趟就不飞了」。
       这里长航线（block>7h）至少给一个往返（2 班），其余按窗口能排几班排几班。 */
    var fd=Math.floor(12/block);
    return Math.max(block>7?2:1,Math.min(8,fd));
  }
  // 与航班频次匹配的过站时间，保证模拟与预估一致
  function turnaroundFor(acType,dist,stops){
    var t=ac(acType);
    var block=dist/t.speed+0.55+(+stops||0)*0.75;
    var fd=flightsPerDay(acType,dist,stops);
    var base=Math.max(0.45,Math.min(1.6,12/fd-block));
    if(window.Research) base*=Research.mult('turn');
    return base;
  }
  /* 每架飞机固定的首班偏移（0–1.5h），避免全机队在同一分钟同时起飞。
     uid 往往是递增的短数字（"1","2","3"），简单累加散列几乎不分散，
     所以用 FNV-1a 再取模，保证相邻编号也能拉开。 */
  function depOffset(uid){
    var s=String(uid||''), h=2166136261;
    for(var i=0;i<s.length;i++){ h^=s.charCodeAt(i); h=Math.imul(h,16777619); }
    return ((h>>>0)%1000)/1000*1.5;
  }

  /* ---------- 公司维度 ---------- */
  function activeOp(){ return Math.max(0,Math.min((G.subs||[]).length,+G.op||0)); }
  function subsArr(){ if(!Array.isArray(G.subs)) G.subs=[]; return G.subs; }
  function basesOf(op){
    op=op==null?activeOp():+op;
    if(!op) return G.bases||(G.bases={});
    var s=subsArr()[op-1];
    return s?(s.bases||(s.bases={})):{};
  }
  function slotsOf(op){
    op=op==null?activeOp():+op;
    if(!op) return G.slots||(G.slots={});
    var s=subsArr()[op-1];
    return s?(s.slots||(s.slots={})):{};
  }
  function opName(op){
    op=+op||0;
    if(!op) return G.airline.name;
    var s=subsArr()[op-1];
    return s?s.name:'总部';
  }
  function liveryOf(op){
    op=+op||0;
    if(!op) return G.airline.livery;
    var s=subsArr()[op-1];
    return (s&&s.livery)?s.livery:G.airline.livery;
  }
  function baseOf(code,op){
    /* 老存档兜底：买过时刻就算基地（有些版本只写了 slots 没写 bases） */
    var b=basesOf(op), sl=slotsOf(op);
    return !!(b[code] || (sl&&sl[code]>0));
  }
  function slotFree(code,op){
    return (slotsOf(op)[code]||0) > G.routes.filter(function(r){return r.from===code&&(+r.op||0)===((op==null?activeOp():+op)||0);}).length;
  }
  function slotInfo(code,op){
    var o=(op==null?activeOp():+op)||0;
    var own=slotsOf(o)[code]||0;
    var used=G.routes.filter(function(r){return r.from===code&&(+r.op||0)===o;}).length;
    return {own:own,used:used,free:Math.max(0,own-used)};
  }

  /* ===== v5.0.0：机龄、残值与退役（对应提议 #20 / #64 / #66） =====
     机龄以「年」为单位存在 a.age 里（允许小数），每天推进 1/365。
     老存档没有 age 的按出厂新机处理，不会因为字段缺失把净值算成 0。 */
  var RETIRE_AGE=15;          // 可以申请退役拆解的最早机龄
  var RETIRE_HINT=18;         // 广播提醒的机龄
  function ageOf(a){
    var v=a&&a.age;
    if(typeof v!=='number'||!isFinite(v)||v<0) v=0;
    return v;
  }
  function condOf(a){
    var v=a&&a.cond;
    if(typeof v!=='number'||!isFinite(v)) v=100;
    return Math.max(0,Math.min(100,v));
  }
  /* 自有飞机残值：新机约 72% 售价（与原净值口径一致），
     6 年后每年再折 1.65%，最低保留 10%；机况按比例折算。 */
  function residual(a){
    var t=acS(a&&a.type);
    var base=(t&&t.price)||0;
    if(!base) return 0;
    var age=ageOf(a), cond=condOf(a);
    var f=0.72-Math.max(0,age-6)*0.0165;
    if(f<0.10) f=0.10;
    return Math.round(base*f*(cond/100));
  }
  /* 退役/转卖的报价与门槛：给机队卡片与处置弹窗共用，避免两处算得不一样 */
  function retireQuote(uid){
    var a=fleetById(uid);
    if(!a) return {ok:false,msg:'没有这架飞机'};
    var t=acS(a.type), age=ageOf(a), own=a.mode==='own';
    var res=own?residual(a):Math.round((t.lease||0)*1.4);
    var scrap=own?Math.round((t.price||0)*(0.045+0.02*(condOf(a)/100))):0;
    var trade=Math.round(res*0.88);
    var cargo=!!(own&&t.seats>0&&cargoVariant(a.type));
    return {ok:true,uid:uid,age:age,own:own,cond:condOf(a),
      eligible:age>=RETIRE_AGE, warn:age>=RETIRE_HINT,
      residual:res,scrap:scrap,trade:trade,cargo:cargo,
      cargoCost:cargo?Math.round((t.price||0)*0.16):0,
      flying:a.status==='flying'};
  }
  /* 退役拆解：只回收机体材料，价格远低于转卖；机龄满 15 年才能申请。
     想提前处理请走「处置 → 转卖 / 退租」。 */
  function retireAircraft(uid){
    var q=retireQuote(uid);
    if(!q.ok) return q;
    if(q.flying) return {ok:false,msg:'飞机正在执行航班，落地后才能退役'};
    if(!q.own) return {ok:false,msg:'租赁机没有退役一说，直接退租即可'};
    /* v5.0.1（刷钱漏洞）：挂牌拍卖中的子公司机队资产冻结，不能退役拆解。 */
    var ra=fleetById(uid);
    if(window.Capital&&Capital.frozenOp&&ra&&Capital.frozenOp()===+ra.op)
      return {ok:false,msg:'这架飞机所属的子公司正在拍卖中，资产已冻结，撤拍后才能处置'};
    if(!q.eligible) return {ok:false,msg:'机龄未满 '+RETIRE_AGE+' 年，提前退役只能按「处置 → 转卖」处理'};
    var a=fleetById(uid), t=acS(a.type);
    var gain=q.scrap;
    G.cash+=gain;
    G.fleet=G.fleet.filter(function(x){return x.uid!==uid;});
    if(a.routeId){
      var r=routeById(a.routeId);
      if(r) r.aircraft=r.aircraft.filter(function(x){return x!==uid;});
    }
    G.stats.cost-=gain;    // 回收冲减成本，不让财报把拆解款算成利润
    log(t.short+'（'+uid+'，机龄 '+Math.round(q.age)+' 年）退役拆解，回收 '+U.money(gain),'fleet');
    emit('fleet');emit('cash');
    return {ok:true,gain:gain,age:q.age};
  }
  /* 每天推进机龄：由 Sim.daily 调用（读档不会补算，避免离线几天就多出好几岁） */
  function ageTick(days){
    var d=(days==null?1:+days)/365;
    if(!(d>0)) return;
    G.fleet.forEach(function(a){
      if(!a) return;
      a.age=Math.max(0,ageOf(a)+d);
    });
  }

  function netWorth(){
    var v=G.cash;
    G.fleet.forEach(function(a){
      var t=acS(a.type);
      /* v5.0.0：自有飞机按「机龄折旧后的残值」计入，不再一律按新机价 × 机况。
         同样 90% 机况，飞了 20 年的老机不该和新交付的飞机一个价。 */
      if(a.mode==='own') v+=residual(a);
      else v+=t.lease*1.2;
    });
    G.loans.forEach(function(l){v-=l.remain;});
    return Math.round(v);
  }
  function monthlyLease(){
    return G.fleet.reduce(function(s,a){return s+(a.mode==='lease'?a.lease:0);},0);
  }
  function routeRent(){
    return G.routes.reduce(function(s,r){
      var t=(AIRPORT_BY_CODE[r.from]||{}).t;
      return s+(t===1?120000:t===2?60000:25000);
    },0);
  }
  function monthlyUpkeep(){
    /* v5.0.0：机龄越大，定检与大修预留越高（每年 +1.2%，20 年机约 +24%） */
    return G.fleet.reduce(function(s,a){
      return s+acS(a.type).upkeep*(1+ageOf(a)*0.012);
    },0)+
      (G.service.cabin+G.service.catering+G.service.lounge+G.service.ife+G.service.crew-5+(G.service.wifi||0))*45000;
  }
  function monthlyStaff(){
    return (6000*30)+G.fleet.length*3600*30+G.routes.length*1500*30+subOverhead();
  }
  /* 子公司的管理开支：每家一套独立财务 / 机务 / 销售班子 */
  function subOverhead(){
    var n=subsArr().length;
    if(!n) return 0;
    var base=n*360000;
    if(window.Research) base*=Research.mult('subCost');
    return Math.round(base);
  }
  function monthlyHQ(){return 6000*30+subsArr().length*120000;}
  function serviceScore(){
    var s=G.service;
    var v=(s.cabin-1)+(s.catering-1)+(s.lounge-1)+(s.ife-1)+(s.crew-1)+(s.wifi||0); // 0..25
    return v/25;
  }

  /* ---------- 油/费/时 ---------- */
  var FUEL_BASE=5.8;

  /* 航线产品档次：开通时选定，决定票价溢价、需求吸引力与每客成本 */
  /* 航线成熟度：新开航线从 80% 起，每飞一班涨一点，上限 105%
     （远程航线一天只有 1~2 班，所以这条曲线也是「培育期」的长度） */
  var MATURE_0=0.80, MATURE_CAP=1.05, MATURE_STEP=0.0035;

  var ROUTE_SVC=[
    {lv:1,name:'经济',tag:'Y',desc:'全经济舱、无免费餐食。成本最低，适合补贴航线与价格敏感市场。',
      fare:0.00,demand:0.00,perPax:16,rep:0.0},
    {lv:2,name:'标准',tag:'M',desc:'免费点心与饮品、标准座椅间距。多数干线航线的默认选择。',
      fare:0.07,demand:0.05,perPax:44,rep:0.25},
    {lv:3,name:'精品',tag:'Q',desc:'热餐、优先登机、加宽间距。商务客占比明显提升。',
      fare:0.16,demand:0.12,perPax:86,rep:0.7},
    {lv:4,name:'尊享',tag:'J',desc:'两舱布局、专属值机与贵宾车。高票价，也最吃成本与客座。',
      fare:0.30,demand:0.20,perPax:158,rep:1.3}
  ];
  function svcOf(lv){
    lv=Math.round(lv||1);
    return ROUTE_SVC[U.clamp(lv,1,ROUTE_SVC.length)-1];
  }
  function fuelPrice(){
    var idx=(G&&G.econ&&G.econ.fuel)||1;
    return FUEL_BASE*idx;
  }
  function fare(dist,intl,svcLv){
    var f=150+0.62*dist;
    if(intl) f*=1.15;
    f*=1+svcOf(svcLv).fare;
    return Math.round(f);
  }
  function landingFee(code,dist){
    var t=AIRPORT_BY_CODE[code];
    /* 航线被删、机场代码失效、老档里的野代码：别在这里抛异常。
       一旦抛在 Sim.complete 里，整条时间推进都会中断 ——
       飞机不落地、预约检修永远等不到，玩家看到的是「全都卡住了」。 */
    if(!t) return 1200+(+dist||0)*1.5+1000;
    var tf=t.t===1?5000:(t.t===2?2600:1000);
    return 1200+dist*1.5+tf;
  }

  /* 单班成本明细 */
  function opCost(o){
    var t=ac(o.type)||{fuel:3,price:1e8,seats:150,crew:6};
    var fuelMul=window.Research?Research.mult('fuel'):1;
    var fuel=o.dist*t.fuel*FUEL_BASE*(o.fuelIdx==null?1:o.fuelIdx)*fuelMul;
    var fees=landingFee(o.from,o.dist);
    var crew=1500+1600*o.block;
    var wear=o.dist*1.4*(t.price/100e6+0.5);
    /* 分拣/装卸按吨位计（货运），客运仍按人头。以前货机的这项恒为 0，
       面板上「分拣与操作 ¥0」看着像漏算。 */
    var svc=Math.round((o.pax||0)*svcOf(o.svc).perPax+(o.cargo||0)*svcOf(o.svc).perPax*0.6);
    return {fuel:Math.round(fuel),fees:Math.round(fees),crew:Math.round(crew),
      wear:Math.round(wear),svc:svc,total:Math.round(fuel+fees+crew+wear+svc)};
  }

  /* 单航线单班模型：上座率 → 客座 → 收入 / 成本 / 利润
     o:{type,from,dist,demand,intl,price,svc,mature,cond,fleetN} */
  function metrics(o){
    var t=ac(o.type);
    if(!t) return null;
    var fd=flightsPerDay(o.type,o.dist,o.stops);
    var block=o.dist/t.speed+0.55+(+o.stops||0)*0.75;
    var n=Math.max(1,o.fleetN||1);
    var mat=(o.mature==null)?MATURE_0:o.mature;
    var cond=(o.cond==null)?100:o.cond;
    var price=(o.price==null)?1:o.price;
    var svc=o.svc||2;

    // 基础吸引力：口碑 + 全公司服务设施 + 航线产品，再乘航线成熟度
    var q=(0.64+G.rep/100*0.26+serviceScore()*0.10)*mat;
    q+=svcOf(svc).demand;
    q-=(price-1)*1.05;                    // 价格弹性
    q-=(100-cond)/100*0.14;
    q=U.clamp(q,0.03,0.985);

    var dem=(o.demand||0)*(o.comp==null?1:o.comp);
    var seats=t.seats||0, pax=0, cargo=0, lf=0, cap=0, rev=0;
    var revMul=window.Research?Research.mult('rev'):1;
    if(seats>0){
      cap=dem/(fd*n);                     // 每班可分配需求
      pax=Math.round(Math.min(seats*q,cap));
      lf=pax/seats;
      var wifiMul=1+(G.service.wifi||0)*0.02;
      rev=Math.round(pax*fare(o.dist,o.intl,svc)*price*revMul*wifiMul);
    }else{
      /* 货运：日需求按航班数分摊到每班，不再额外乘 0.35 的折扣。
         以前小机场航线每班只运 1 吨出头，连油钱都不够，
         玩家反馈「货运基本都在亏」。单班载重上限取机体 90%，
         下限 6 吨，避免小机型被低需求直接饿死。
         v4.0.4：货舱装载率天然高于客座率（货代凑板、快递包舱），
         利用率按 q×1.15 算；吨公里单价从 2.9 提到 4.4 —— 原来
         737F 飞 1500 km 只有 56k 收入、49k 成本，几乎白飞。 */
      var perFlight=dem/(fd*n);
      var tons=Math.min(t.payload*0.90,Math.max(6,perFlight));
      var tonsCap=Math.max(2,perFlight);
      cargo=Math.round(Math.min(tons,tonsCap)*Math.min(0.97,q*1.15)*10)/10;
      /* cap 取「机体可用载重」与「需求分摊」的较小值：
         以前直接给 tonsCap，737F 飞国际线会显示 14.3 t / 37 t，
         像是只装了四成，其实机体只能装 20.7 吨，早已接近满载。 */
      cap=Math.min(t.payload*0.90,tonsCap);
      lf=q;
      var cRevMul=revMul*(window.Research?Research.mult('cargoRev'):1);
      /* 短途快递溢价：1200 km 内货机基本跑夜间快递/电商仓间调拨，
         吨公里单价明显高于普通普货（这也是现实中顺丰、京东货机的活法）。
         没有这一层，737F 飞 600 km 一天八班，起降费与机组就把利润吃干净了。 */
      var express=(o.dist<1200)?1.32:1;
      rev=Math.round(cargo*4.4*express*o.dist*price*(1+svcOf(svc).fare*0.25)*cRevMul);
    }
    var c=opCost({type:o.type,dist:o.dist,block:block,from:o.from,pax:pax,cargo:cargo,svc:svc});
    var profit=rev-c.total;
    return {type:o.type,t:t,fd:fd,block:block,lf:lf,pax:pax,cargo:cargo,cap:cap,
      seats:seats,unitFare:seats?Math.round(fare(o.dist,o.intl,svc)*price):0,
      revenue:rev,cost:c.total,profit:profit,perDay:Math.round(profit*fd),
      fuel:c.fuel,fees:c.fees,crew:c.crew,wear:c.wear,svcCost:c.svc};
  }

  function estimate(acUid,routeId){
    var a=fleetById(acUid), r=routeById(routeId);
    if(!a||!r) return null;
    var m=metrics({type:a.type,from:r.from,dist:r.dist,demand:r.demand,intl:r.intl,
      price:r.price,svc:r.svc,mature:r.mature,cond:a.cond,fleetN:r.aircraft.length,
      stops:r.via?1:0,
      comp:(window.Rivals?Rivals.competition(G,r.from,r.to):1)});
    if(!m) return null;
    m.aircraft=a.uid;
    return m;
  }

  /* 为一条已开通的航线挑一架「当前空闲且能飞」的最佳飞机 */
  function pickAcForRoute(route){
    if(!route) return null;
    var best=null,bestV=-1e18;
    var op=+route.op||0, cargo=route.kind==='cargo';
    G.fleet.forEach(function(a){
      if(a.status==='flying'||a.status==='maint'||a.pendingMaint) return;
      if((+a.op||0)!==op) return;
      var t=acS(a.type);
      if(t.range<route.dist) return;
      if(cargo?t.seats>0:t.seats===0) return;
      var m=metrics({type:a.type,from:route.from,dist:route.dist,demand:route.demand,
        intl:route.intl,price:route.price,svc:route.svc,mature:route.mature,
        cond:a.cond,fleetN:1});
      if(!m) return;
      var v=m.perDay-(a.routeId?9000:0);   // 已经派在别的航线上，优先级略低
      if(v>bestV){bestV=v;best=a;}
    });
    return best;
  }

  /* 开通 + 自动派机：一条指令走完「买航权 → 派飞机」 */
  function openRouteAndAssign(from,to,opt){
    var res=openRoute(from,to,opt);
    if(!res.ok) return res;
    var pick=pickAcForRoute(res.route);
    if(pick){
      var ar=assign(pick.uid,res.route.id);
      if(ar&&ar.ok) res.assigned=pick;
    }
    return res;
  }

  /* 开通前的整条航线预估：挑机队里最合适的机型当参考 */
  function bestAcFor(dist,kind,op,refType){
    kind=kind||'pax';
    /* v5.0.0（#80）：玩家在开线面板里指定的「参考机型」优先，
       找不到同型在册飞机时给幽灵机（只用于估算，不影响实际派机） */
    if(refType){
      var rt=ac(refType);
      if(rt&&rt.range>=dist&&(kind==='cargo'?rt.seats===0:rt.seats>0)){
        var same=G.fleet.filter(function(a){
          return a&&a.type===refType&&(op==null||(+a.op||0)===(+op||0));
        })[0];
        return {type:refType,uid:same?same.uid:null,cond:same?same.cond:100,ghost:!same,ref:true};
      }
    }
    var mine=function(a){
      if(op!=null&&(+a.op||0)!==(+op||0)) return false;
      var t=ac(a.type); if(!t||t.range<dist) return false;
      return kind==='cargo'?t.seats===0:t.seats>0;
    };
    var cands=G.fleet.filter(mine);
    /* 货运航线找不到货机时，不能拿客机来顶：metrics 会按客座算，预估值全错。
       客机兜底只对客运有意义，货运直接给幽灵货机。 */
    if(!cands.length&&kind!=='cargo') cands=G.fleet.filter(function(a){return ac(a.type).range>=dist&&(+a.op||0)===(op==null?activeOp():+op);});
    if(!cands.length) return {type:kind==='cargo'?'B738F':'C909',uid:null,cond:100,ghost:true};
    cands.sort(function(a,b){return (ac(b.type).seats||ac(b.type).payload*100)-(ac(a.type).seats||ac(a.type).payload*100);});
    return {type:cands[0].type,uid:cands[0].uid,cond:cands[0].cond,ghost:false};
  }
  function routePreview(from,to,price,svc,kind,op,via,refType){
    var A=AIRPORT_BY_CODE[from],B=AIRPORT_BY_CODE[to];
    if(!A||!B) return null;
    kind=kind||'pax';
    var legs=via?legInfo(from,via,to,kind):null;
    var dist=legs?legs.dist:U.dist(A,B);
    var dm=legs?legs.dm:((kind==='cargo')?World.cargoDemand(A,B):World.routeDemand(A,B));
    var pick=bestAcFor(dist,kind,op,refType);
    var m=metrics({type:pick.type,from:from,dist:dist,demand:dm.demand,intl:dm.intl,
      price:price,svc:svc,mature:MATURE_0,cond:pick.cond,fleetN:1,stops:via?1:0,
      comp:(window.Rivals?Rivals.competition(G,from,to):1)});
    if(!m) return null;
    m.dist=dist; m.demand=dm.demand; m.intl=dm.intl; m.ac=pick; m.kind=kind;
    m.via=via||null; m.stops=via?1:0;
    m.permit=via?Math.round((permitCost(from,via)+permitCost(via,to))*0.9):permitCost(from,to);
    m.payback=m.profit>0?Math.ceil(m.permit/m.profit):null;
    return m;
  }

  /* 经停航段：A→V→B。需求取两段的短板（经停只为把两段客流串起来，
     不会凭空多出客流），国际属性只要有一段跨境就算国际。 */
  function legInfo(from,via,to,kind){
    var A=AIRPORT_BY_CODE[from],V=AIRPORT_BY_CODE[via],B=AIRPORT_BY_CODE[to];
    if(!A||!V||!B||via===from||via===to) return null;
    var f=function(x,y){ return kind==='cargo'?World.cargoDemand(x,y):World.routeDemand(x,y); };
    var d1=f(A,V), d2=f(V,B);
    return {
      dist:U.dist(A,V)+U.dist(V,B),
      /* 需求 = 短板的本地市场 + 长板 25% 的联程客流。
         只用 min 会让经停航线几乎必亏（小经停点直接把整条线拖死），
         加上联程客更符合"经停是为了把两段串起来"的本意。 */
      dm:{demand:Math.max(20,Math.round((Math.min(d1.demand,d2.demand)+
            0.25*Math.max(d1.demand,d2.demand))*0.95)),
          intl:d1.intl||d2.intl},
      legs:[{from:from,to:via,dist:U.dist(A,V)},{from:via,to:to,dist:U.dist(V,B)}]
    };
  }

  /* 航线合计（当前已指派飞机） */
  function routeTotal(routeId){
    var r=routeById(routeId); if(!r) return {pax:0,rev:0,cost:0,profit:0,perDay:0,lf:0,n:0};
    var out={pax:0,rev:0,cost:0,profit:0,perDay:0,lf:0,n:0};
    r.aircraft.forEach(function(uid){
      var e=estimate(uid,r.id); if(!e) return;
      out.pax+=e.pax; out.rev+=e.revenue; out.cost+=e.cost; out.profit+=e.profit;
      out.perDay+=e.perDay; out.lf+=e.lf; out.n++;
    });
    if(out.n) out.lf/=out.n;
    return out;
  }

  function log(msg,kind){
    G.log.unshift({t:day(),h:Math.floor(hourOfDay()),msg:msg,kind:kind||'info'});
    if(G.log.length>240) G.log.pop();
  }

  /* ---------- 购机 / 租赁 ---------- */
  var LEASE_FLIGHTS=[0,40,150,400];
  function followed(){
    return !!(window.isFollowed?isFollowed():U.store.get('followed',false));
  }
  /* 旗舰机型运营权：
     - supreme：必须拿到通行证至尊档的「机型购买权」（关注 + 三连 + 达到等级）
     - license：关注 UP 主即可 */
  function licensed(typeId){
    var t=ac(typeId);
    if(!t) return true;
    if(t.supreme) return !!(window.Pass&&Pass.hasLic?Pass.hasLic(t.id):false);
    if(!t.license) return true;
    return followed();
  }
  /* 研究门槛：货运机型 / 宽体机型 */
  function researchGate(typeId){
    var t=ac(typeId);
    if(!t||!window.Research) return null;
    if(t.cat==='cargo'&&!Research.has('cargo')) return '货机需要先研究「货运运营」（点左侧「研究」）';
    if((t.cat==='wide'||t.cat==='jumbo'||t.cat==='super')&&!Research.has('wide')) return '宽体机型需要先研究「宽体运营」（点左侧「研究」）';
    return null;
  }
  function leaseNeed(typeId){
    var t=ac(typeId);
    return {flights:LEASE_FLIGHTS[t.tier],rep:TIER_REP[t.tier],deposit:Math.round(t.lease*3)};
  }
  function leaseAircraft(typeId,op){
    var t=ac(typeId);
    var opv=op==null?activeOp():Math.max(0,Math.min((G.subs||[]).length,+op||0));
    var gap=researchGate(typeId);
    if(gap) return {ok:false,needResearch:true,msg:gap};
    if(t.market) return {ok:false,msg:t.short+' 不在购机市场出售，只会在「飞机市场」拍卖'};
    var need=leaseNeed(typeId);
    var deposit=need.deposit;
    if(!licensed(typeId)){
      return {ok:false,needFollow:!t.supreme,needVip:!!t.supreme,
        msg:t.supreme?(t.short+' 的购买权需至尊通行证（关注 + 三连，并在通行证内领取）'):(t.short+' 的运营权需关注 UP 主后解锁')};
    }
    if(G.stats.flights<need.flights){return {ok:false,msg:'租赁公司要求至少 '+need.flights+' 个运营航班记录（当前 '+G.stats.flights+'）'};}
    if(G.cash<deposit){return {ok:false,msg:'现金不足，租赁押金需 '+U.money(deposit)};}
    if(unlockTier(typeId)>G.rep){return {ok:false,msg:'声望不足，'+TIER_NAME[unlockTier(typeId)]+'机型需声望 '+TIER_REP[unlockTier(typeId)]};}
    G.cash-=deposit;
    var a=makeAc(typeId,'lease',opv);
    G.fleet.push(a);
    log('租赁引进 '+t.short+'（押金 '+U.money(deposit)+'，月租 '+U.money(t.lease)+'）','fleet');
    emit('fleet'); emit('cash');
    return {ok:true,ac:a,deposit:deposit};
  }
  function buyAircraft(typeId,op){
    var t=ac(typeId);
    var opv=op==null?activeOp():Math.max(0,Math.min((G.subs||[]).length,+op||0));
    var gap=researchGate(typeId);
    if(gap) return {ok:false,needResearch:true,msg:gap};
    if(t.market) return {ok:false,msg:t.short+' 不在购机市场出售，只会在「飞机市场」拍卖'};
    if(!licensed(typeId)){
      return {ok:false,needFollow:!t.supreme,needVip:!!t.supreme,
        msg:t.supreme?(t.short+' 的购买权需至尊通行证（关注 + 三连，并在通行证内领取）'):(t.short+' 的运营权需关注 UP 主后解锁')};
    }
    if(G.cash<t.price){return {ok:false,msg:'现金不足，售价 '+U.money(t.price)};}
    if(unlockTier(typeId)>G.rep){return {ok:false,msg:'声望不足，需 '+TIER_REP[unlockTier(typeId)]};}
    G.cash-=t.price;
    var a=makeAc(typeId,'own',opv);
    G.fleet.push(a);
    G.stats.cost+=t.price;
    log('购入 '+t.short+'，自有资产 +1','fleet');
    emit('fleet'); emit('cash');
    return {ok:true,ac:a};
  }
  function makeAc(typeId,mode,op){
    var t=ac(typeId);
    return {
      uid:'A'+(G.seq.ac++),
      type:typeId, mode:mode,
      op:(+op||0),
      paint:null,
      cond: mode==='lease'?100:U.rint(72,96),
      hours:0, cycles:0,
      status:'idle', routeId:null, flight:null, nextDep:G.hour+1.5,
      lease: mode==='lease'?t.lease:0,
      /* v5.0.0：新交付的飞机从 0 年机龄开始；机龄由 Sim 每天推进，
         二手机（拍卖行 / 收购）会带自己的机龄进来。 */
      age: 0,
      maintLeft:100, engine:100,
      delivered:day(),
      spots:0
    };
  }
  function unlockTier(typeId){return ac(typeId).tier;}

  function sellAircraft(uid){
    var a=fleetById(uid); if(!a) return {ok:false,msg:'没有这架飞机'};
    if(a.status==='flying') return {ok:false,msg:'飞机正在执行航班，落地后才能处置'};
    /* v5.0.1（刷钱漏洞）：挂牌拍卖中的子公司机队资产冻结，不能单独出售。 */
    if(window.Capital&&Capital.frozenOp&&Capital.frozenOp()===+a.op)
      return {ok:false,msg:'这架飞机所属的子公司正在拍卖中，资产已冻结，撤拍后才能处置'};
    var t=acS(a.type);
    /* v5.0.0：转卖价 = 机龄折旧后的残值（残值已含机况），
       不再用「新机价 × 0.7 × 机况」，否则 20 年的老机能卖出接近新机的价（#64 / #66）。 */
    var val = a.mode==='own' ? Math.round(residual(a)*0.95) : Math.round(t.lease*1.5);
    G.cash+=val;
    G.fleet=G.fleet.filter(function(x){return x.uid!==uid;});
    if(a.routeId){
      var r=routeById(a.routeId);
      if(r) r.aircraft=r.aircraft.filter(function(x){return x!==uid;});
    }
    log((a.mode==='own'?'出售':'退租')+' '+t.short+'，回收 '+U.money(val),'fleet');
    emit('fleet'); emit('cash');
    return {ok:true,val:val};
  }

  /* ---------- v4.0：机队资产操作 ---------- */
  /* 买断正在租赁的飞机：按机况折旧，比买新机便宜 */
  function buyoutAircraft(uid){
    var a=fleetById(uid); if(!a) return {ok:false,msg:'没有这架飞机'};
    if(a.mode!=='lease') return {ok:false,msg:'这架飞机已经是自有资产'};
    var t=acS(a.type);
    /* v3.9.9：买断价从 0.42+0.38×机况 提到 0.48+0.44×机况。
       旧价在机况 100% 时只有新机价的 80%，加上二手市场给溢价，
       「租机→立即买断→转手」能稳定套利。新价满机况 92%，转手必亏。 */
    var price=Math.round(t.price*(0.48+0.44*(a.cond/100)));
    /* 再按已飞行小时折一点：同样 90% 机况，飞了 1.5 万小时的老机
       不该和刚交付的新机一个价（对应反馈 #64）。上限 12%。 */
    price=Math.round(price*(1-Math.min(0.12,Math.max(0,+a.hours||0)/20000*0.12)));
    if(G.cash<price) return {ok:false,msg:'现金不足，买断价 '+U.money(price)};
    G.cash-=price; G.stats.cost+=price;
    a.mode='own'; a.lease=0; a.buyoutAt=G.hour||0;
    a.age=Math.max(0,Math.round((100-a.cond)/10));
    log('买断 '+t.short+'，月租清零（'+U.money(price)+'）','fleet');
    emit('fleet');emit('cash');
    return {ok:true,price:price};
  }
  /* 客改货：自有客机改成同系列货机，改装费按机型售价的 16% */
  var CARGO_MAP={B738:'B738F',B38M:'B738F',B763:'B763F',B744:'B744F',
    A332:'A332F',A333:'A332F',A339:'A332F',B77W:'B777F',B772:'B777F',B789:'B777F',B788:'B777F'};
  function cargoVariant(typeId){ return CARGO_MAP[typeId]||null; }
  function convertCargo(uid){
    var a=fleetById(uid); if(!a) return {ok:false,msg:'没有这架飞机'};
    var t=acS(a.type);
    if(t.seats===0) return {ok:false,msg:'这已经是货机了'};
    if(a.mode!=='own') return {ok:false,msg:'只能改装自有飞机（租赁机请先买断）'};
    if(a.status==='flying') return {ok:false,msg:'飞机正在执行航班，落地后再改装'};
    /* v5.0.1（刷钱漏洞）：挂牌拍卖中的子公司机队资产冻结，不能改货。 */
    if(window.Capital&&Capital.frozenOp&&Capital.frozenOp()===+a.op)
      return {ok:false,msg:'这架飞机所属的子公司正在拍卖中，资产已冻结，撤拍后才能处置'};
    var target=cargoVariant(a.type);
    if(!target) return {ok:false,msg:t.short+' 暂无对应的货机改装方案'};
    var cost=Math.round(t.price*0.16);
    if(G.cash<cost) return {ok:false,msg:'改装费不足，需 '+U.money(cost)};
    G.cash-=cost; G.stats.cost+=cost;
    if(a.routeId){ var r=routeById(a.routeId); if(r) r.aircraft=r.aircraft.filter(function(x){return x!==uid;}); a.routeId=null; }
    a.type=target; a.cond=Math.max(40,a.cond-6); a.status='idle'; a.flight=null;
    log(t.short+' 完成客改货，转为 '+ac(target).short+'（'+U.money(cost)+'）','fleet');
    emit('fleet');emit('routes');emit('cash');
    return {ok:true,cost:cost,type:target};
  }
  /* 母子公司之间调机：把飞机整体划到另一家公司名下 */
  function moveAircraft(uid,toOp){
    var a=fleetById(uid); if(!a) return {ok:false,msg:'没有这架飞机'};
    var to=Math.max(0,Math.min((G.subs||[]).length,+toOp||0));
    if((+a.op||0)===to) return {ok:false,msg:'已经属于'+opName(to)};
    if(a.status==='flying') return {ok:false,msg:'飞机正在执行航班，落地后再调机'};
    /* v5.0.1（刷钱漏洞）：挂牌拍卖中的子公司资产被冻结，禁止把飞机调出/调进，
       否则玩家可「挂牌天价 → 抽空机队 → AI 按旧估值照价收购空壳」无限套现。 */
    if(window.Capital&&Capital.frozenOp){
      var fz=Capital.frozenOp();
      if(fz===a.op||fz===to){
        return {ok:false,msg:'这家子公司正在拍卖中，机队资产已冻结，成交或撤拍后才能调机'};
      }
    }
    if(a.routeId){ var r=routeById(a.routeId); if(r) r.aircraft=r.aircraft.filter(function(x){return x!==uid;}); a.routeId=null; }
    a.op=to; a.status='idle'; a.nextDep=G.hour+1.0;
    log('调机：'+acS(a.type).short+' 转入 '+opName(to),'fleet');
    emit('fleet');emit('routes');
    return {ok:true};
  }

  /* ---------- v4.0：自定义彩绘（彩绘工坊） ---------- */
  var PAINT_SHAPES=[
    ['stripe','斜条纹'],['chevron','箭形'],['dots','星点'],
    ['checker','格纹'],['gradient','渐变'],['brush','笔触']
  ];
  var SHAPE_NAME={}; PAINT_SHAPES.forEach(function(x){SHAPE_NAME[x[0]]=x[1];});
  var CUSTOM_PAINT_PRICE=2400000;
  var CUSTOM_PAINT_MAX=8;

  function customPaints(){
    if(!Array.isArray(G.paints)) G.paints=[];
    return G.paints;
  }
  /* 把玩家自绘的方案注册进 PAINT_BY_ID，渲染器与彩绘工坊就能当普通方案用 */
  function registerPaints(){
    if(!window.PAINT_BY_ID) return;
    customPaints().forEach(function(p){
      if(!p||!p.id) return;
      PAINT_BY_ID[p.id]={
        id:p.id, name:p.name||'自定义彩绘', unlock:'research',
        price:Math.round(+p.price||CUSTOM_PAINT_PRICE),
        tone:[p.c1||'#102A45',p.c2||p.c1||'#B08A48'],
        desc:'自己画的方案 · '+(SHAPE_NAME[p.shape]||'图案')+'（'+p.c1+' / '+p.c2+'）',
        custom:true, shape:p.shape, c1:p.c1, c2:p.c2,
        pos:+p.pos||0, h:+p.h||0.28, angle:+p.angle||0, density:+p.density||3
      };
    });
  }
  function hexOk(v,def){
    v=String(v||'').trim();
    return /^#[0-9a-fA-F]{6}$/.test(v)?v.toUpperCase():def;
  }
  function addCustomPaint(opt){
    opt=opt||{};
    if(!window.Research||!Research.has('paint')) return {ok:false,msg:'需要先研究「彩绘工坊」'};
    var list=customPaints();
    if(list.length>=CUSTOM_PAINT_MAX) return {ok:false,msg:'最多保存 '+CUSTOM_PAINT_MAX+' 套自定义彩绘，先删掉一套'};
    var name=String(opt.name||'').trim().slice(0,10);
    if(!name) return {ok:false,msg:'给这套彩绘起个名字'};
    var shape=SHAPE_NAME[opt.shape]?opt.shape:'stripe';
    var p={
      id:'C'+((G.seq.paint=(G.seq.paint||0)+1)),
      name:name, shape:shape,
      c1:hexOk(opt.c1,'#102A45'), c2:hexOk(opt.c2,'#B08A48'),
      pos:Math.max(0,Math.min(1,+opt.pos||0)),
      h:Math.max(0.05,Math.min(0.92,+opt.h||0.28)),
      angle:Math.max(-40,Math.min(40,Math.round(+opt.angle||0))),
      density:Math.max(1,Math.min(7,Math.round(+opt.density||3))),
      price:CUSTOM_PAINT_PRICE, at:day()
    };
    list.push(p);
    registerPaints();
    log('彩绘工坊：完成自定义彩绘「'+p.name+'」（'+SHAPE_NAME[shape]+'）','service');
    emit('service');
    return {ok:true,paint:p};
  }
  function delCustomPaint(id){
    var list=customPaints();
    var hit=list.filter(function(p){return p.id===id;})[0];
    if(!hit) return {ok:false,msg:'没有这套彩绘'};
    G.fleet.forEach(function(a){ if(a.paint===id) a.paint=null; });
    G.paints=list.filter(function(p){return p.id!==id;});
    if(window.PAINT_BY_ID) delete PAINT_BY_ID[id];
    log('已删除自定义彩绘「'+hit.name+'」','service');
    emit('service'); emit('fleet');
    return {ok:true};
  }

  /* ---------- 航线 ---------- */
  function permitCost(from,to){
    var A=AIRPORT_BY_CODE[from],B=AIRPORT_BY_CODE[to];
    var d=U.dist(A,B);
    var dfee = B.t===1?220000:(B.t===2?95000:35000);
    var v=40000+d*95+dfee;
    if(window.Research) v*=Research.mult('slot');
    return Math.round(v);
  }
  function openRoute(from,to,opt){
    opt=opt||{};
    var kind=opt.kind==='cargo'?'cargo':'pax';
    var opv=opt.op==null?activeOp():Math.max(0,Math.min((G.subs||[]).length,+opt.op||0));
    if(from===to) return {ok:false,msg:'起降机场不能相同'};
    if(kind==='cargo'&&window.Research&&!Research.has('cargo')){
      return {ok:false,needResearch:'cargo',msg:'还没有货运资质：先在「研究」里完成「货运运营」'};
    }
    if(!baseOf(from,opv)) return {ok:false,msg:opName(opv)+' 在 '+from+' 还不是基地'};
    if(!(slotsOf(opv)[from]>0)) return {ok:false,msg:'这个基地还没有时刻，请先在「机场」购买时刻'};
    if(!slotFree(from,opv)) return {ok:false,msg:'时刻已用完，请先在「机场」购买新时刻'};
    if(G.routes.some(function(r){return r.from===from&&r.to===to&&r.kind===kind&&(+r.op||0)===opv;})) 
      return {ok:false,msg:(kind==='cargo'?'这条货运航线':'这条航线')+'已经开过了'};
    var A=AIRPORT_BY_CODE[from],B=AIRPORT_BY_CODE[to];
    if(!A||!B) return {ok:false,msg:'机场不存在'};
    /* 经停：A→V→B，一段航权拆两段申请（合并计价打 9 折） */
    var via=opt.via&&opt.via!==from&&opt.via!==to?String(opt.via):null;
    var legs=via?legInfo(from,via,to,kind):null;
    if(via&&!legs) return {ok:false,msg:'经停机场不合法'};
    if(via&&G.routes.some(function(x){return x.from===from&&x.to===to&&(x.via||null)===via&&(+x.op||0)===opv;}))
      return {ok:false,msg:'这条经停航线已经开过了'};
    var dist=legs?legs.dist:U.dist(A,B);
    var cost=legs?Math.round((permitCost(from,via)+permitCost(via,to))*0.9):permitCost(from,to);
    if(G.cash<cost) return {ok:false,msg:'现金不足，航线许可费 '+U.money(cost)};
    G.cash-=cost;
    var d=legs?legs.dm:((kind==='cargo')?World.cargoDemand(A,B):World.routeDemand(A,B));
    var price=U.clamp(opt.price==null?1:opt.price,0.6,1.6);
    var svc=U.clamp(Math.round(opt.svc||2),1,ROUTE_SVC.length);
    var r={
      id:'R'+(G.seq.route++),
      from:from, to:to, dist:dist,
      via:via, legs:legs?legs.legs:null,
      kind:kind, op:opv,
      demand:d.demand, intl:d.intl,
      price:price, svc:svc, mature:MATURE_0, opened:day(),
      aircraft:[], totalPax:0, totalRev:0, flights:0
    };
    G.routes.push(r);
    log((kind==='cargo'?'开通货运航线 ':'开通航线 ')+U.apLabel(A)+(via?(' 经停 '+via):'')+'-'+U.apLabel(B)+'（'+dist.toLocaleString()+' km · '+
      svcOf(svc).name+'产品 · 票价 '+(price*100|0)+'%）'+(opv?(' · '+opName(opv)):''),'route');
    emit('routes'); emit('cash');
    return {ok:true,route:r};
  }
  function closeRoute(id){
    var r=routeById(id); if(!r) return;
    if(r.aircraft.length) return {ok:false,msg:'请先把飞机调离该航线'};
    G.routes=G.routes.filter(function(x){return x.id!==id;});
    var A=AIRPORT_BY_CODE[r.from],B=AIRPORT_BY_CODE[r.to];
    log('关停航线 '+U.apLabel(A)+'-'+U.apLabel(B),'route');
    emit('routes');
    return {ok:true};
  }
  function assign(uid,routeId){
    var a=fleetById(uid), r=routeById(routeId);
    if(!a||!r) return {ok:false,msg:'参数错误'};
    if(a.status==='flying') return {ok:false,msg:'飞机正在空中'};
    if(a.status==='maint') return {ok:false,msg:'飞机正在检修'};
    var t=ac(a.type);
    if((+a.op||0)!==(+r.op||0)) return {ok:false,msg:'这架飞机属于'+opName(a.op)+'，不能派给'+opName(r.op)+'的航线'};
    if(r.kind==='cargo'&&t.seats>0) return {ok:false,msg:'这是货运航线，需要货机（'+t.short+' 是客机）'};
    if(r.kind!=='cargo'&&t.seats===0) return {ok:false,msg:'这是客运航线，货机不能载客'};
    if(t.range < r.dist) return {ok:false,msg:'航程不足：'+t.short+' 最大 '+t.range.toLocaleString()+' km，该航线 '+r.dist.toLocaleString()+' km'};
    if(a.routeId){
      var old=routeById(a.routeId);
      if(old) old.aircraft=old.aircraft.filter(function(x){return x!==uid;});
    }
    a.routeId=routeId; a.status='idle'; a.nextDep=Math.max(a.nextDep,G.hour+0.3+depOffset(a.uid));
    if(r.aircraft.indexOf(uid)<0) r.aircraft.push(uid);
    emit('fleet'); emit('routes');
    return {ok:true};
  }
  /* v5.0.0：#81 开线时一次性把多架飞机派到同一条航线。
     逐架走 assign 的完整校验，任何一架不合格只跳过它，不影响其它飞机。 */
  function assignMany(uids,routeId){
    var ok=0,fail=[];
    (uids||[]).forEach(function(uid){
      var r=assign(uid,routeId);
      if(r&&r.ok) ok++;
      else fail.push({uid:uid,msg:(r&&r.msg)||'无法指派'});
    });
    return {ok:ok,fail:fail};
  }
  function unassign(uid){
    var a=fleetById(uid); if(!a) return;
    if(a.status==='flying') return {ok:false,msg:'飞机正在空中，无法调离'};
    var r=routeById(a.routeId);
    if(r) r.aircraft=r.aircraft.filter(function(x){return x!==uid;});
    a.routeId=null;
    emit('fleet'); emit('routes');
    return {ok:true};
  }
  function setPrice(routeId,v){
    var r=routeById(routeId); if(!r) return;
    r.price=U.clamp(v,0.6,1.6);
    emit('routes');
  }
  /* 调整航线产品档次：已开航线可以改，但不会退已花的钱 */
  function setRouteSvc(routeId,lv){
    var r=routeById(routeId); if(!r) return {ok:false,msg:'没有这条航线'};
    lv=U.clamp(Math.round(lv),1,ROUTE_SVC.length);
    if(r.svc===lv) return {ok:true};
    r.svc=lv;
    log(r.from+'-'+r.to+' 产品调整为「'+svcOf(lv).name+'」','route');
    emit('routes');
    return {ok:true};
  }

  /* ---------- 维护 ---------- */
  function maintCost(uid){
    var a=fleetById(uid); if(!a) return 0;
    var t=ac(a.type);
    /* 老档里可能留有不存在的机型、或数据里没有 price。
       以前这里 return 0，一键检修的「!c>0 就跳过」会把它当成无需检修的脏数据
       静默漏掉 —— 玩家看到的就是「个别飞机怎么点都修不了」。 */
    var base=(t&&t.price)?t.price*0.001:Math.max(60000,(t&&t.seats?t.seats:120)*520);
    var cond=typeof a.cond==='number'&&isFinite(a.cond)?a.cond:100;
    var v=base*(1+(100-cond)/80);
    /* v5.0.0：老飞机零件贵、工时多 —— 8 年以上每多一年，检修费 +3.5% */
    v*=1+Math.max(0,ageOf(a)-8)*0.035;
    if(window.Research) v*=Research.mult('maint');
    return Math.max(50000,Math.round(v));
  }

  /* 预约检修却已经不在飞（读档时飞行计划被判为坏、接管小游戏异常退出、
     落地时漏处理等）：直接送厂，别让 pendingMaint 一直挂着 ——
     挂着时 maintain 永远回「已安排落地后检修」，一键检修又会把它跳过，
     表现就是「这架飞机再也修不了」。返回是否发生了自愈。 */
  function flushPending(a){
    if(!a||!a.pendingMaint||a.status==='flying') return false;
    var h=+a.pendingMaint.hours;
    if(!(h>0)) h=8;
    a.pendingMaint=null;
    if(a.status==='maint'){                       /* 已经在厂里：只要别重复排队 */
      if(typeof a.maintEnd!=='number'||!isFinite(a.maintEnd)) a.maintEnd=(G.hour||0)+h;
      return true;
    }
    a.status='maint'; a.maintEnd=(G.hour||0)+h;
    log('已预约的 '+((ac(a.type)||{}).short||a.type)+' 已在地面，直接送厂定检','maint');
    return true;
  }
  /* 召回在飞航班、当场送厂（v4.1.2）。
     以前点检修只写 pendingMaint「落地后进厂」：宽体一飞十几小时，按钮就一直是
     「已约检修」，玩家的感受就是「天上飞的修不了，大飞机尤其修不了」。
     现在点了立即把飞机从航班上摘下来：本段收入不再结算、记一次航班取消、
     声望小幅下降，其余（航线、机位）不动，出厂后照常复飞。 */
  function recallFlight(a,hours){
    var f=a.flight, lost=0,pax=0,routeId=null,from=null,to=null;
    if(f){
      lost=Math.max(0,+f.rev||0);
      pax=Math.max(0,+f.pax||0);
      routeId=f.routeId||null;
      var r=routeId?routeById(routeId):null;
      if(r){from=r.from;to=r.to;}
      a.flight=null;
      G.stats.cancelled=(G.stats.cancelled||0)+1;
      G.rep=Math.max(0,G.rep-0.35);
    }
    a.status='maint';
    a.maintEnd=(G.hour||0)+hours;
    a.pendingMaint=null;
    a.nextDep=Math.max(+a.nextDep||0,(G.hour||0)+hours+1);
    a.depCount=0;
    return {lost:lost,pax:pax,routeId:routeId,from:from,to:to};
  }

  function maintain(uid){
    var a=fleetById(uid); if(!a) return {ok:false,msg:'没有这架飞机'};
    /* 预约了却已经落地：直接进厂（钱上次已扣，不重复收） */
    if(a.pendingMaint&&a.status!=='flying'){
      var was=a.status;
      flushPending(a);
      emit('fleet');
      return {ok:true,cost:0,queued:false,healed:true,
        msg:was==='maint'?'已在检修':'已送厂'};
    }
    /* 老存档留下的「落地后进厂」预约、飞机还在天上：同样当场召回，
       钱上次已经扣过，这里不重复收 —— 否则它会一直停在「已预约」状态，
       既不能重新下单、也不会自己进厂，玩家看到的就是「这架修不了」 */
    if(a.pendingMaint&&a.status==='flying'){
      var ph=+a.pendingMaint.hours||8;
      var prc=recallFlight(a,ph);
      log('召回 '+((ac(a.type)||{}).short||a.type)+(prc.from?('（'+prc.from+' → '+prc.to+'）'):'')+
        ' 返场检修（原预约已付费），本段航班取消','maint');
      emit('fleet'); emit('cash');
      return {ok:true,cost:0,queued:false,recalled:true,prepaid:true,
        pax:prc.pax,lost:prc.lost,hours:ph};
    }
    if(a.status==='maint') return {ok:false,msg:'已经在检修了'};
    if(a.cond>=99.5) return {ok:false,msg:'机况良好，无需检修'};
    var c=maintCost(uid);
    if(G.cash<c) return {ok:false,msg:'检修需 '+U.money(c)+'，当前现金 '+U.money(G.cash),need:c,cash:G.cash};
    G.cash-=c;
    G.tutorial.flags=G.tutorial.flags||{};
    G.tutorial.flags.maint=true;
    G.stats.cost+=c;
    var hours=6+Math.round(U.rand(2,6));
    var rc=null;
    if(a.status==='flying'){
      rc=recallFlight(a,hours);
      log('紧急召回 '+((ac(a.type)||{}).short||a.type)+
        (rc.from?('（'+rc.from+' → '+rc.to+'）'):'')+' 返场检修，本段航班取消'+
        (rc.pax?('，'+rc.pax+' 名旅客改签'):'')+'，费用 '+U.money(c),'maint');
    } else {
      a.status='maint'; a.maintEnd=G.hour+hours;
      log('安排 '+((ac(a.type)||{}).short||a.type)+' 进厂定检，费用 '+U.money(c),'maint');
    }
    emit('fleet'); emit('cash');
    return {ok:true,cost:c,queued:false,recalled:!!rc,
      pax:rc?rc.pax:0,lost:rc?rc.lost:0,hours:hours};
  }

  /* 一键维修：把机队里所有机况未满的飞机批量送厂，只发一次事件
     两条规矩：①机况最差的先修，现金只够修几架就先救最危险的；②不因为个别脏数据整批失败 */
  function maintainAll(){
    /* 先自愈：预约了却已落地的飞机直接进厂，否则它们既不在 pool 里、
       maintain 又回「已预约」，永远修不了 */
    var healed=0;
    G.fleet.forEach(function(a){ if(flushPending(a)) healed++; });
    if(healed) emit('fleet');

    /* 老存档留下的「预约检修 + 还在天上」：当场召回（费用上次已扣） */
    var preRecall=0,prePax=0;
    G.fleet.forEach(function(a){
      if(a&&a.pendingMaint&&a.status==='flying'){
        var rc=recallFlight(a,+a.pendingMaint.hours||8);
        preRecall++; prePax+=rc.pax;
      }
    });
    if(preRecall) emit('fleet');

    var pool=G.fleet.filter(function(a){
      if(!a) return false;
      /* 机型已不在库里也照样能修（费用走兜底价），只是别让它把整批带崩 */
      if(typeof a.cond!=='number'||!isFinite(a.cond)) return false;
      return a.cond<99.5 && a.status!=='maint' && !a.pendingMaint;
    });
    if(!pool.length){
      var yard=G.fleet.filter(function(a){return a&&a.status==='maint';}).length;
      /* 只把老预约的那几架召回了、其余机况都满：这也是一次成功的操作，
         不能回「机况良好」，否则玩家会以为白点了 */
      if(preRecall) return {ok:true,n:0,cost:0,recalled:preRecall,pax:prePax,
        skipped:0,need:0,cash:G.cash,shortList:[],healed:healed};
      if(yard) return {ok:false,msg:'机队都在厂里（'+yard+' 架），推进时间就会出厂',yard:yard};
      return {ok:false,msg:'全机队机况良好，不需要检修'};
    }

    pool.sort(function(a,b){return a.cond-b.cond;});     /* 机况最差的排前面 */
    var need=pool.reduce(function(s,a){return s+maintCost(a.uid);},0);
    var cash=isFinite(G.cash)?G.cash:0;
    var n=0,cost=0,recalled=0,lostRev=0,recallPax=0,skipped=0,shortList=[];
    pool.forEach(function(a){
      var c=maintCost(a.uid);
      if(!(c>0)) return;
      if(cash<c){skipped++;shortList.push({uid:a.uid,type:a.type,short:((ac(a.type)||{}).short||a.type),cost:c});return;}
      cash-=c;
      G.cash=cash; G.stats.cost+=c; cost+=c;
      var hours=6+Math.round(U.rand(2,6));
      /* 在飞的也一样当场召回进厂：不能留「已预约」吊着，
         长途宽体一飞十几小时，玩家会以为这架飞机永远修不了 */
      if(a.status==='flying'){
        var rc=recallFlight(a,hours);
        recalled++; lostRev+=rc.lost; recallPax+=rc.pax;
      }
      else{a.status='maint';a.maintEnd=G.hour+hours;}
      n++;
    });
    if(!n) return {ok:false,msg:'现金不足：全机队检修需 '+U.money(need)+'，当前现金 '+U.money(cash)+
      '，还差 '+U.money(need-cash),need:need,cash:cash,short:need-cash,skipped:skipped,shortList:shortList,healed:healed};
    G.tutorial.flags=G.tutorial.flags||{};
    G.tutorial.flags.maint=true;
    log('一键检修：'+n+' 架进厂'+(recalled?('（召回 '+recalled+' 架在飞航班）'):'')+'，合计 '+U.money(cost),'maint');
    emit('fleet'); emit('cash');
    return {ok:true,n:n,queued:0,recalled:recalled+preRecall,lost:lostRev,pax:recallPax+prePax,
      cost:cost,skipped:skipped,need:need,cash:cash,shortList:shortList,healed:healed};
  }

  /* ---------- v5.0.0：自动检修（对应提议 #17） ----------
     阈值由玩家自定义；需要研究「预测性维修」（传感器预警）才能启用。
     停场的直接进厂；在飞的登记「落地后进厂」并当场扣费 —— 不主动召回，
     免得玩家在长途巡航时被后台偷偷取消航班、掉声望。 */
  function autoMaintCfg(){
    if(!G.settings||typeof G.settings!=='object') G.settings={speed:1,autoSave:true};
    var c=G.settings.autoMaint;
    if(!c||typeof c!=='object') c=G.settings.autoMaint={on:false,threshold:60};
    c.threshold=Math.max(20,Math.min(95,+c.threshold||60));
    return c;
  }
  function setAutoMaint(on,threshold){
    var c=autoMaintCfg();
    if(typeof on==='boolean') c.on=on;
    if(threshold!=null) c.threshold=Math.max(20,Math.min(95,+threshold||60));
    emit('settings');
    return c;
  }
  function autoMaintRun(){
    var c=autoMaintCfg();
    if(!c.on) return {ok:false,off:true,n:0,queued:0,cost:0};
    if(!(window.Research&&Research.has('maint'))) return {ok:false,gate:true,n:0,queued:0,cost:0};
    var n=0,queued=0,cost=0,short=0;
    G.fleet.forEach(function(a){
      if(!a||a.status==='maint'||a.pendingMaint) return;
      if(condOf(a)>=c.threshold) return;
      var pr=maintCost(a.uid);
      if(!(pr>0)) return;
      if(G.cash<pr){short++;return;}
      G.cash-=pr; G.stats.cost+=pr; cost+=pr;
      var hours=6+Math.round(U.rand(2,6));
      if(a.status==='flying'){
        a.pendingMaint={hours:hours,cost:pr,auto:true};
        queued++;
      } else {
        a.status='maint'; a.maintEnd=(G.hour||0)+hours;
        n++;
      }
    });
    if(n||queued){
      log('自动检修：'+n+' 架进厂'+(queued?('，'+queued+' 架落地后进厂'):'')+
        '，合计 '+U.money(cost)+(short?('（现金不足，'+short+' 架暂缓）'):''),'maint');
      emit('fleet');emit('cash');
    }
    return {ok:true,n:n,queued:queued,cost:cost,short:short,threshold:c.threshold};
  }

  /* ---------- 服务 ---------- */
  var SVC_DEF = {
    cabin:{name:'客舱内饰', desc:'座椅间距、灯光与清洁度，直接影响商务客的选择。', base:1800000},
    catering:{name:'机上餐饮', desc:'餐食品质与酒水单，长途航线上的加分项。', base:1200000},
    lounge:{name:'贵宾休息室', desc:'在基地机场自营休息室，高价值旅客的忠诚度来源。', base:2400000},
    ife:{name:'机上娱乐', desc:'屏幕、Wi-Fi 与内容库，年轻旅客很在意。', base:1500000},
    crew:{name:'乘务培训', desc:'服务流程与应急训练，投诉率与口碑的关键。', base:900000},
    wifi:{name:'机上 Wi-Fi', desc:'卫星宽带，长航线商务客愿意为它多付票价；也影响整体服务评分。', base:1400000}
  };
  function svcCost(key,level){
    var d=SVC_DEF[key]; if(!d) return 0;
    var v=d.base*Math.pow(1.65,Math.max(1,level)-1);
    if(window.Research) v*=Research.mult('svc');
    return Math.round(v);
  }
  function upgradeService(key){
    var lv=G.service[key];
    if(lv>=5) return {ok:false,msg:'已是最高等级'};
    var c=svcCost(key,lv);
    if(G.cash<c) return {ok:false,msg:'现金不足，升级需 '+U.money(c)};
    G.cash-=c; G.service[key]=lv+1; G.rep=Math.min(100,G.rep+1.2);
    log(SVC_DEF[key].name+' 升级至 Lv.'+(lv+1),'service');
    emit('service'); emit('cash');
    return {ok:true};
  }

  /* ---------- 机场 / 时刻 ---------- */
  function slotPrice(code,op){
    var a=AIRPORT_BY_CODE[code];
    if(!a) return 0;
    var base=a.t===1?1200000:(a.t===2?600000:250000);
    var owned=(slotsOf(op)[code]||0);
    var v=base*(1+0.45*owned);
    if(window.Research) v*=Research.mult('slot');
    return Math.round(v);
  }
  function buySlot(code,op){
    var a=AIRPORT_BY_CODE[code];
    if(!a) return {ok:false,msg:'没有这个机场'};
    var opv=op==null?activeOp():Math.max(0,Math.min((G.subs||[]).length,+op||0));
    var bm=basesOf(opv), sm=slotsOf(opv);
    var p=slotPrice(code,opv);
    if(G.cash<p) return {ok:false,msg:'现金不足，时刻价格 '+U.money(p)};
    G.cash-=p;
    sm[code]=(sm[code]||0)+1;
    if(!bm[code]){bm[code]={since:day(),hq:false};log('设立新基地：'+a.city+a.name+(opv?('（'+opName(opv)+'）'):''),'base');}
    else log('在 '+a.city+' 增购 1 个时刻'+(opv?('（'+opName(opv)+'）'):''),'base');
    emit('airports'); emit('cash');
    return {ok:true,price:p};
  }

  /* ---------- 贷款 ---------- */
  function loanOffer(amount,term){
    var rate = 0.085 + (term>=36?0.012:0) - Math.min(0.03,G.rep/100*0.03);
    var monthlyRate=rate/12;
    var monthly=amount*monthlyRate/(1-Math.pow(1+monthlyRate,-term));
    return {amount:amount,term:term,rate:rate,monthly:Math.round(monthly),total:Math.round(monthly*term)};
  }
  function takeLoan(amount,term){
    var of=loanOffer(amount,term);
    var limit = Math.max(3000000, netWorth()*0.9);
    if(amount>limit) return {ok:false,msg:'授信额度不足，当前可贷 '+U.money(limit)};
    G.cash+=amount;
    G.loans.push({id:'L'+(G.seq.loan++),principal:amount,remain:amount,rate:of.rate,term:term,monthly:of.monthly,left:term,day:day()});
    log('获得银行贷款 '+U.money(amount)+'，期限 '+term+' 个月，年息 '+(of.rate*100).toFixed(1)+'%','loan');
    emit('finance'); emit('cash');
    return {ok:true,offer:of};
  }
  function repayLoan(id){
    var l=G.loans.filter(function(x){return x.id===id;})[0];
    if(!l) return {ok:false,msg:'没有这笔贷款'};
    var pay=Math.round(l.remain*1.02);
    if(G.cash<pay) return {ok:false,msg:'现金不足，需要 '+U.money(pay)};
    G.cash-=pay;
    G.loans=G.loans.filter(function(x){return x.id!==id;});
    log('提前结清贷款 '+U.money(l.principal),'loan');
    emit('finance'); emit('cash');
    return {ok:true};
  }

  /* ---------- 成就 ---------- */
  var ACH=[
    {id:'first',name:'首航',desc:'完成第一次商业航班',check:function(g){return g.stats.flights>=1;}},
    {id:'ten',name:'十架机队',desc:'机队规模达到 10 架',check:function(g){return g.fleet.length>=10;}},
    {id:'route10',name:'网络初成',desc:'开通 10 条航线',check:function(g){return g.routes.length>=10;}},
    {id:'pax1m',name:'百万旅客',desc:'累计运送 100 万名旅客',check:function(g){return g.stats.pax>=1000000;}},
    {id:'long',name:'越洋者',desc:'开通一条 8000km 以上航线',check:function(g){return g.routes.some(function(r){return r.dist>8000;});}},
    {id:'rich',name:'亿万资产',desc:'净资产突破 10 亿',check:function(g){return netWorth()>=1e9;}},
    {id:'rep80',name:'五星航司',desc:'声望达到 80',check:function(g){return g.rep>=80;}},
    {id:'cargo',name:'货运大亨',desc:'拥有 3 架以上货机',check:function(g){return g.fleet.filter(function(a){return ac(a.type).cat==='cargo';}).length>=3;}},
    {id:'soft',name:'轻着陆',desc:'手动降落接地率 ≤ 1.2 m/s',check:function(g){return g.stats.bestRate!=null&&g.stats.bestRate<=1.2;}},
    {id:'route50',name:'洲际网络',desc:'开通 50 条航线',check:function(g){return g.routes.length>=50;}},
    {id:'fleet50',name:'半百机队',desc:'机队规模达到 50 架',check:function(g){return g.fleet.length>=50;}},
    {id:'sub1',name:'集团化',desc:'设立或收购第一家子公司',check:function(g){return (g.subs||[]).length>=1;}},
    {id:'cargo5',name:'货通天下',desc:'开通 5 条货运航线',check:function(g){return g.routes.filter(function(r){return r.kind==='cargo';}).length>=5;}},
    {id:'research5',name:'研发驱动',desc:'完成 5 项研究',check:function(g){var d=g.research&&g.research.done||{};return Object.keys(d).length>=5;}},
    /* ---- v4.0 新增 ---- */
    {id:'fleet25',name:'机队帝国',desc:'机队规模达到 25 架',check:function(g){return g.fleet.length>=25;}},
    {id:'boss3',name:'集团化',desc:'拥有 3 家子公司',check:function(g){return (g.subs||[]).length>=3;}},
    {id:'heavy',name:'重货巨兽',desc:'拥有 An-225 或 An-124',check:function(g){return g.fleet.some(function(a){return a.type==='AN225'||a.type==='AN124';});}},
    {id:'sunchase',name:'逐日者',desc:'运营一架协和逐日',check:function(g){return g.fleet.some(function(a){return a.type==='CONC';});}},
    {id:'intl10',name:'洲际网络',desc:'开通 10 条洲际航线',check:function(g){return g.routes.filter(function(r){return r.intl;}).length>=10;}},
    {id:'online',name:'全程在线',desc:'机上 Wi-Fi 升到满级',check:function(g){return (g.service.wifi||0)>=5;}},
    {id:'clean',name:'零事故机队',desc:'累计 500 班且没有事故',check:function(g){return g.stats.flights>=500&&(g.stats.accidents||0)===0;}},
    {id:'billion',name:'十亿资产',desc:'净资产超过 10 亿',check:function(g){return netWorth()>=1e9;}},
    {id:'taxpayer',name:'纳税大户',desc:'累计缴纳洲际税 1000 万',check:function(g){return (g.stats.tax||0)>=1e7;}}
  ];
  function checkAchievements(){
    var got=false;
    ACH.forEach(function(a){
      if(!G.achievements.some(function(x){return x===a.id;}) && a.check(G)){
        G.achievements.push(a.id);
        log('解锁成就：'+a.name,'ach');
        if(window.Toast) Toast.show('达成成就',a.name,'gold');
        got=true;
      }
    });
    return got;
  }

  window.State = {
    get G(){return G;},
    set G(v){G=v;},
    get lastLoad(){return lastLoad;},
    on:on, emit:emit, newGame:newGame, save:save, load:load, removeSave:removeSave, listSaves:listSaves,
    day:day, hourOfDay:hourOfDay, ac:ac, routeById:routeById, fleetById:fleetById,
    routesFrom:routesFrom, flightsPerDay:flightsPerDay, turnaroundFor:turnaroundFor, depOffset:depOffset, baseOf:baseOf, slotFree:slotFree, slotInfo:slotInfo,
    activeOp:activeOp, basesOf:basesOf, slotsOf:slotsOf, opName:opName, liveryOf:liveryOf, subOverhead:subOverhead,
    netWorth:netWorth, monthlyLease:monthlyLease, monthlyUpkeep:monthlyUpkeep, monthlyStaff:monthlyStaff,
    monthlyHQ:monthlyHQ, routeRent:routeRent, serviceScore:serviceScore,
    fare:fare, landingFee:landingFee, estimate:estimate, log:log,
    ROUTE_SVC:ROUTE_SVC, svcOf:svcOf, fuelPrice:fuelPrice, FUEL_BASE:FUEL_BASE,
    metrics:metrics, opCost:opCost, matureStep:MATURE_STEP, MATURE_0:MATURE_0, MATURE_CAP:MATURE_CAP, routePreview:routePreview, routeTotal:routeTotal, bestAcFor:bestAcFor,
    leaseAircraft:leaseAircraft, leaseNeed:leaseNeed, buyAircraft:buyAircraft, sellAircraft:sellAircraft, unlockTier:unlockTier,
    buyoutAircraft:buyoutAircraft, convertCargo:convertCargo, cargoVariant:cargoVariant, moveAircraft:moveAircraft,
    customPaints:customPaints, addCustomPaint:addCustomPaint, delCustomPaint:delCustomPaint,
    registerPaints:registerPaints, PAINT_SHAPES:PAINT_SHAPES, CUSTOM_PAINT_PRICE:CUSTOM_PAINT_PRICE,
    licensed:licensed, researchGate:researchGate, followed:followed,
    permitCost:permitCost, openRoute:openRoute, closeRoute:closeRoute, assign:assign, unassign:unassign, assignMany:assignMany,
    openRouteAndAssign:openRouteAndAssign, pickAcForRoute:pickAcForRoute,
    setPrice:setPrice, setRouteSvc:setRouteSvc,
    maintCost:maintCost, maintain:maintain, maintainAll:maintainAll, flushPending:flushPending, SVC_DEF:SVC_DEF, svcCost:svcCost, upgradeService:upgradeService,
    ageOf:ageOf, condOf:condOf, residual:residual, retireQuote:retireQuote, retireAircraft:retireAircraft, ageTick:ageTick, RETIRE_AGE:RETIRE_AGE,
    autoMaintCfg:autoMaintCfg, setAutoMaint:setAutoMaint, autoMaintRun:autoMaintRun,
    slotPrice:slotPrice, buySlot:buySlot, loanOffer:loanOffer, takeLoan:takeLoan, repayLoan:repayLoan,
    checkAchievements:checkAchievements, ACH:ACH, START_CASH:START_CASH
  };
})();
