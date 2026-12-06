/* ============================================================
   存档系统 v3
   ------------------------------------------------------------
   双重保障：
     1) 本地：主存档 ap_save_N 之外，轮转保留 2 份备份（_bak1 / _bak2）。
        读取时主存档坏了自动回退备份，玩家不会因为一次写坏就丢档。
     2) 云端：B 站 Toy 云存储（按用户 + 作品隔离，可跨设备）。
        自动同步（节流）+ 手动上传/下载，标题页可一键从云端恢复。

   兼容：键名仍是 ap_save_1..3、ap_meta_1..3，老版本存档原样可读；
        首次运行会把老存档复制进备份位，之后才允许覆盖。
   ============================================================ */
(function(){
  var SV=4;
  var SLOTS=3;
  var autoLocalMs=180000;      // 自动本地保存间隔（3 分钟）
  var autoCloudMs=180000;      // 自动云同步最短间隔（3 分钟）
  var lastCloudAt=0, cloudBusy=false;

  function G(){ return window.State?State.G:null; }

  function kMain(slot){return 'save_'+slot;}
  function kBak(slot,i){return 'save_'+slot+'_bak'+i;}
  function kMeta(slot){return 'meta_'+slot;}
  function kIndex(){return 'saves_index';}

  function now(){return Date.now();}

  /* ---------- IndexedDB 镜像 ----------
     平台在版本更新 / 清缓存时会把整个 localStorage 抹掉，但 IndexedDB 是
     另一套存储，通常不会跟着被清。每次写主存档都异步镜像一份；
     启动时如果 localStorage 空了，就从镜像里把存档捞回来，
     玩家不会因为平台换版本就白玩几十天。 */
  var IDB_NAME='ap_airlines_v3', IDB_STORE='mirror';
  var _db=null;
  function idbOpen(){
    return new Promise(function(res,rej){
      try{
        if(!window.indexedDB) return rej(new Error('no-idb'));
        var r=indexedDB.open(IDB_NAME,1);
        r.onupgradeneeded=function(){
          var d=r.result;
          if(!d.objectStoreNames.contains(IDB_STORE)) d.createObjectStore(IDB_STORE,{keyPath:'k'});
        };
        r.onsuccess=function(){ res(r.result); };
        r.onerror=function(){ rej(r.error||'idb-error'); };
        r.onblocked=function(){ rej(new Error('idb-blocked')); };
      }catch(e){ rej(e); }
    });
  }
  function db(){
    if(_db) return Promise.resolve(_db);
    return idbOpen().then(function(d){ _db=d; return d; });
  }
  function idbPut(k,v){
    return db().then(function(d){
      return new Promise(function(res){
        try{
          var tx=d.transaction(IDB_STORE,'readwrite');
          tx.objectStore(IDB_STORE).put({k:k,v:v,t:now()});
          tx.oncomplete=function(){res(true);};
          tx.onerror=function(){res(false);};
          tx.onabort=function(){res(false);};
        }catch(e){ res(false); }
      });
    }).catch(function(){ return false; });
  }
  function idbAll(){
    return db().then(function(d){
      return new Promise(function(res){
        try{
          var tx=d.transaction(IDB_STORE,'readonly');
          var rq=tx.objectStore(IDB_STORE).getAll();
          rq.onsuccess=function(){ res(rq.result||[]); };
          rq.onerror=function(){ res([]); };
        }catch(e){ res([]); }
      });
    }).catch(function(){ return []; });
  }
  /* 删镜像：玩家主动删档 / 覆盖存档时必须连镜像一起删，
     否则下次启动 mirrorRestore 会把「已经删掉的档」又救回来。 */
  function idbDel(k){
    return db().then(function(d){
      return new Promise(function(res){
        try{
          var tx=d.transaction(IDB_STORE,'readwrite');
          tx.objectStore(IDB_STORE).delete(k);
          tx.oncomplete=function(){res(true);};
          tx.onerror=function(){res(false);};
          tx.onabort=function(){res(false);};
        }catch(e){ res(false); }
      });
    }).catch(function(){ return false; });
  }

  /* 本机救援 / 对账：IndexedDB 镜像写回 localStorage
     ------------------------------------------------------------
     不只在「本地被清空」时才救 —— 玩家报「保存不了」最常见的原因是
     localStorage 配额满了：localStorage.setItem 抛异常，但 IndexedDB 还能写。
     那样本地主键还留着上一次的旧数据，只判断「键存不存在」就永远不会回填。
     这里改成按 updatedAt 比对：镜像比本地新 2 秒以上就以镜像为准。 */
  function mirrorRestore(){
    return idbAll().then(function(rows){
      var out=[];
      (rows||[]).forEach(function(r){
        var m=/^main_(\d)$/.exec(String(r&&r.k||''));
        if(!m) return;
        var slot=+m[1];
        var d=(typeof r.v==='string')?parse(r.v):parse(JSON.stringify(r.v));
        if(!d) return;
        var local=parse(U.store.get(kMain(slot),null));
        var lt=local?(+local.updatedAt||0):0;
        var mt=+d.updatedAt||0;
        /* v4.1.0：原来是「镜像比本地新 2 秒以上」才回填。但本地写入失败时
           主键还留着更旧的档，时间戳可能只差几百毫秒，就被判成「本地不旧」
           而放弃回填 —— 玩家于是永远停在旧档上。现在只要镜像不旧于本地就回填。 */
        if(local&&mt<=lt) return;                // 本地不旧，绝不覆盖
        var res=write(slot,d,{
          name:d.airline&&d.airline.name, code:d.airline&&d.airline.code,
          hq:d.airline&&d.airline.hq, livery:d.airline&&d.airline.livery,
          cash:d.cash, day:Math.floor((d.hour||0)/24)+1,
          fleet:(d.fleet||[]).length, routes:(d.routes||[]).length,
          updatedAt:mt||now(), rep:d.rep,
          title:d.profile&&d.profile.title||null
        });
        if(res.ok) out.push({slot:slot,name:(d.airline&&d.airline.name)||'',
          day:Math.floor((d.hour||0)/24)+1,fromMirror:true});
      });
      return out;
    }).catch(function(){ return []; });
  }

  /* 存档救援：把能搜到的所有存档都翻出来
     ------------------------------------------------------------
     以前只列「localStorage 的 ap_ 键」+「IDB 的 main_N」，而且外面 UI
     还会按内容去重，结果玩家只看到一条本地 + 一条云端，备份全被折叠掉了。
     现在：
       1) 扫 localStorage 的**每一个键**（不限定前缀），只要是能解析出 airline
          的对象就列出来 —— 老版本键名、被改过名的键都能捞到；
       2) 解析失败的、看着像被截断的存档单独标成「损坏」，也给一条；
       3) IDB 镜像**所有条目**都列（不只 main_N）；
       4) 每条都带上「是哪一份」的标签（主存档 / 备份1 / 备份2 / 镜像 / 旧键名）。
     去重交给 UI 决定，这里保证一份不少。 */
  function keyLabel(key){
    var k=String(key||'');
    var m=/^save_(\d)(?:_bak(\d))?$/.exec(k);
    if(m) return m[2]?('机位 '+m[1]+' · 备份'+m[2]):('机位 '+m[1]+' · 主存档');
    m=/^autosave_(\d)$/.exec(k);
    if(m) return '机位 '+m[1]+' · 自动存档';
    m=/^backup_(\d)$/.exec(k);
    if(m) return '机位 '+m[1]+' · 旧备份';
    return '其他键：'+k;
  }
  function slotOfKey(key){
    var m=/^(?:save|autosave|backup)_(\d)/.exec(String(key||''));
    return m?+m[1]:0;
  }

  function salvage(){
    var items=[];
    var seen={};      /* 同一个键只列一次（localStorage 里键名唯一，这里防重复扫描） */

    function push(src,key,label,d,raw,extra){
      if(!d||!d.airline||typeof d.airline!=='object') return;
      var id=src+'|'+key;
      if(seen[id]) return;
      seen[id]=1;
      var it={
        src:src, key:key, label:label||src,
        slot:slotOfKey(key)||(+d.slot)||1,   /* 键名里的机位更可信：复制出来的档内部 slot 会串号 */
        name:(d.airline&&d.airline.name)||'(未命名)',
        code:(d.airline&&d.airline.code)||'',
        hq:(d.airline&&d.airline.hq)||'',
        day:Math.floor((d.hour||0)/24)+1,
        cash:d.cash||0,
        routes:(d.routes||[]).length,
        fleet:(d.fleet||[]).length,
        rep:d.rep||0,
        ts:+d.updatedAt||0,
        _raw:raw
      };
      if(extra) for(var k in extra) it[k]=extra[k];
      items.push(it);
    }

    /* 1) localStorage：扫全部键，不限定前缀 */
    try{
      for(var i=0;i<localStorage.length;i++){
        var full=localStorage.key(i);
        if(!full) continue;
        var raw=null;
        try{ raw=localStorage.getItem(full); }catch(e){ continue; }
        if(!raw||raw.length<40) continue;
        var key=full.replace(/^ap_/,'');
        if(key==='saves_index'||key.indexOf('meta_')===0) continue;
        var d=null;
        try{ d=unpack(JSON.parse(raw)); }catch(e){ d=null; }
        if(!d&&raw.indexOf('"airline"')>=0){
          /* 解析不了但确实像存档：标成损坏，至少让玩家知道它还在 */
          if(!seen['broken|'+key]){
            seen['broken|'+key]=1;
            var nm=/"name"\s*:\s*"([^"]{0,40})"/.exec(raw.slice(0,600));
            var hr=/"hour"\s*:\s*(\d+)/.exec(raw);
            items.push({src:'broken',key:key,label:keyLabel(key)+' · 损坏',slot:slotOfKey(key)||1,
              name:nm?nm[1]:'(损坏)',code:'',hq:'',day:hr?Math.floor(+hr[1]/24)+1:1,
              cash:0,routes:0,fleet:0,rep:0,ts:0,_raw:null,broken:true,bytes:raw.length});
          }
          continue;
        }
        if(!d) continue;
        /* localStorage 被平台清空过、只剩半截的情况：能解析就算有效 */
        push('local',key,keyLabel(key)+' · 本机',d,raw,{bytes:raw.length});
      }
    }catch(e){}

    /* 2) IndexedDB 镜像：所有条目 */
    return idbAll().then(function(rows){
      (rows||[]).forEach(function(r){
        if(!r) return;
        var key=String(r.k||'');
        var d=(typeof r.v==='string')?parse(r.v):parse(JSON.stringify(r.v));
        var label='镜像 · '+key;
        var m=/^main_(\d)$/.exec(key);
        if(m) label='机位 '+m[1]+' · 本机镜像';
        push('mirror',key,label,d,r.v,{bytes:(typeof r.v==='string')?r.v.length:0,mirrorAt:r.t||0});
      });
      return items;
    }).catch(function(){ return items; });
  }

  /* 从救援结果里恢复一份到指定槽位 */
  function restoreItem(it,slot){
    if(!it) return {ok:false,msg:'没有可恢复的数据'};
    var data=null;
    if(it._raw!=null){
      data=parse(it._raw);
    }
    if(!data&&it._data) data=it._data;
    if(!data) return {ok:false,msg:'这条记录已经损坏，无法解析'};
    slot=+slot||it.slot||1;
    var d=JSON.parse(JSON.stringify(data));
    d.slot=slot;
    d.updatedAt=now();
    return write(slot,d,{
      name:d.airline&&d.airline.name, code:d.airline&&d.airline.code,
      hq:d.airline&&d.airline.hq, livery:d.airline&&d.airline.livery,
      cash:d.cash, day:Math.floor((d.hour||0)/24)+1,
      fleet:(d.fleet||[]).length, routes:(d.routes||[]).length,
      updatedAt:now(), rep:d.rep
    });
  }

  /* ---------- 索引（标题页快速展示，不解析整份存档） ---------- */
  function index(){
    var o=U.store.get(kIndex(),null);
    return (o&&typeof o==='object')?o:{};
  }
  function setIndex(slot,obj){
    var ix=index();
    ix[slot]=Object.assign(ix[slot]||{},obj);
    U.store.set(kIndex(),ix);
  }
  function cloudStamp(slot){
    var ix=index();
    return (ix[slot]&&ix[slot].cloudTs)||0;
  }
  function localStamp(slot){
    var ix=index();
    if(ix[slot]&&ix[slot].updatedAt) return ix[slot].updatedAt;
    var m=U.store.get(kMeta(slot),null);
    return (m&&m.updatedAt)||0;
  }

  /* ---------- 读 ---------- */
  /* 本地存档两种形态：
     1) 老版本：直接就是存档对象
     2) 新版：{__z:1,s:'<压缩串>'}  —— 本地也压缩，手机 WebView 的
        localStorage 配额往往只有几百 KB，一份后期存档 130KB × 9 份
        （3 槽 × 主+2 备份）就撑爆了，写失败等于白玩。压完约 1/4。
     v3.9.9：压缩档多存 h（内容哈希）与 n（原文长度）。B 站大退时
     WebView 进程会被直接杀掉，localStorage 里可能留下「写了一半」的
     串 —— 它能被 JSON.parse 解开，但解开的东西是残缺的，以前会
     当成好档读进去，玩家看到的就是「存档变空/卡死」。现在先对哈希。 */
  function unpack(v){
    if(v==null) return null;
    if(typeof v==='string'){ try{ v=JSON.parse(v); }catch(e){ return null; } }
    if(!v||typeof v!=='object') return null;
    if(v.__z===1&&typeof v.s==='string'){
      var raw=(window.Pack&&Pack.unzip)?Pack.unzip(v.s):null;
      if(!raw) return null;
      if(typeof v.h==='number'&&sum(raw)!==v.h) return null;      // 内容对不上：判坏
      if(typeof v.n==='number'&&raw.length!==v.n) return null;    // 长度对不上：判坏
      try{ return JSON.parse(raw); }catch(e){ return null; }
    }
    return v;
  }
  function packLocal(data){
    var raw;
    try{ raw=JSON.stringify(data); }catch(e){ return data; }
    var z=(window.Pack&&Pack.zip)?Pack.zip(raw):null;
    /* 压不动（小存档）就别包一层，省得反而变大 */
    if(!z||z.length>=raw.length*0.85) return data;
    return {__z:1,s:z,h:sum(raw),n:raw.length};
  }

  function parse(raw){
    if(raw==null) return null;
    var d=unpack(raw);
    if(!d||typeof d!=='object') return null;
    if(!d.airline||typeof d.airline!=='object') return null;
    return d;
  }

  /* 写完回读：不只是「能读出来」，而是「读回来的就是我刚写的那一份」。
     ------------------------------------------------------------
     旧实现只判断 parse(raw) 有没有 airline —— 解析出来的是**上一次的旧档**
     也照样算「成功」。于是 localStorage 配额满、setItem 静默失败时，
     界面显示「已保存」，实际一直停在几小时前的那份，大退回来就回档。
     这就是「保存了形同虚设」的根因。

     现在按打包串比对：压缩档比 n（原文长度）+ h（内容哈希），
     未压缩档比 updatedAt。任何一项对不上都判失败，走降级链重写。 */
  function verifyWrite(slot,packed){
    try{
      var got=U.store.get(kMain(slot),null);
      if(got==null) return false;
      if(packed&&typeof packed==='object'&&packed.__z===1){
        return !!(got&&typeof got==='object'&&got.__z===1&&
          got.n===packed.n&&got.h===packed.h);
      }
      var d=parse(got);
      if(!d||!d.airline) return false;
      if(packed&&typeof packed==='object'&&packed.updatedAt)
        return (+d.updatedAt||0)===(+packed.updatedAt||0);
      return true;
    }catch(e){ return false; }
  }

  /* ---------- 即时保存（v3.9.9） ----------
     以前只有 3 分钟心跳 + 关闭页面时补存。玩家买完飞机、开完航线直接
     大退，最后一次操作就丢了。这里给业务侧一个便宜的「刚才那步很重要，
     现在就落盘」入口：
       · 1.5 秒内的连续调用合并成一次（开一条线会连发几个事件）
       · 与 State.save 同一条路径，不改变数据格式 */
  var _touchAt=0, _touchTimer=null;
  function touchSave(){
    if(!window.State||!State.G) return;
    var t=now();
    if(t-_touchAt<1500){
      if(!_touchTimer){
        _touchTimer=setTimeout(function(){
          _touchTimer=null; _touchAt=now();
          try{ if(State.G) State.save(null,true); }catch(e){}
        },1600);
      }
      return;
    }
    _touchAt=t;
    try{ State.save(null,true); }catch(e){}
  }

  /* 启动自检：把三个槽都读一遍，主档坏了就顺手用备份修好，并报告结果。
     这一步很便宜（每槽最多解压一次），但能把「大退写残」在进标题页之前
     就修掉，而不是等玩家点进游戏才发现是空档。 */
  function selfCheck(){
    var out={repaired:[],lost:[],ok:0};
    for(var s=1;s<=SLOTS;s++){
      var hasAny=(U.store.get(kMain(s),null)!=null)||
                 (U.store.get(kBak(s,1),null)!=null)||(U.store.get(kBak(s,2),null)!=null);
      if(!hasAny) continue;
      var r=null;
      try{ r=read(s); }catch(e){}
      if(!r){ out.lost.push(s); continue; }
      if(r.recovered){
        out.repaired.push({slot:s,from:r.from,damaged:!!r.damaged,
          day:Math.floor((r.data.hour||0)/24)+1,name:(r.data.airline&&r.data.airline.name)||''});
      }else out.ok++;
    }
    return out;
  }

  /* 返回 {data, from:'main'|'bak1'|'bak2', recovered:bool}
     v3.9.9：主档坏了（大退写残）时，除了回退备份，还把备份回写主档。
     不回写的话，下一次保存又会把「坏主档」推进备份位，把唯一的好档挤掉。 */
  function read(slot){
    var mainRaw=U.store.get(kMain(slot),null);
    var main=parse(mainRaw);
    if(main) return {data:main,from:'main',recovered:false};
    /* 主档存在但解不出来 = 损坏。标记一下，让上层提示玩家，而不是静默用旧档 */
    var damaged=(mainRaw!=null);
    for(var i=1;i<=2;i++){
      var bRaw=U.store.get(kBak(slot,i),null);
      var b=parse(bRaw);
      if(b){
        if(damaged){
          /* 用备份修复主档；原来的坏主档已无价值，直接覆盖 */
          try{ U.store.set(kMain(slot),bRaw); }catch(e){}
        }
        return {data:b,from:'bak'+i,recovered:true,damaged:damaged};
      }
    }
    return null;
  }

  /* ---------- 写 ---------- */
  /* ============================================================
     落盘快照（v4.1.0 重写）
     ------------------------------------------------------------
     体积是所有存档故障的总源头：
       · 本地：手机 WebView 的 localStorage 只有 2~5 MB，3 槽 ×（主 + 2 备份）
         = 9 份，一份 130 KB 的后期档光 UTF-16 就占 1.1 MB，配额一满
         setItem 就抛异常 —— 于是「自动保存了，大退回来全没了」。
       · 云端：B 站 Toy 每用户只有 128 个 key、每 key ≤ 1024 B，一份压缩后
         54 KB 的档要 61 片，三个槽共用永远放不下（玩家截图里的原话）。

     这里统一成「快照」：只裁**历史流水**（日志、日财务、油价历史、报纸、
     成交记录、竞争航司的展示性数据）与**可重建的展示字段**。
     飞机、航线、现金、研究、子公司股权这些玩家资产一律不动 ——
     动了就不是「瘦身」，是「回档」。
     ============================================================ */
  var SNAP=[
    /* 0：本地主档。日志/日财务这两张表在游戏里都只用到「最近一段」，
       留着全部 240 条日志、420 天日财务纯粹是在撑大存档 —— 适度收紧，
       既保住玩家看得到的近期记录，又给本机配额留出余量。 */
    {log:200,daily:300,months:24,econ:120,news:40,acc:40,mkt:20,subLog:12,rival:9999},
    /* 1：云端常规 */
    {log:200,daily:240,months:24,econ:120,news:24,acc:24,mkt:12,subLog:8,rival:40},
    /* 2：云端偏紧 */
    {log:120,daily:120,months:18,econ:60,news:16,acc:16,mkt:8,subLog:6,rival:24},
    /* 3：很紧 —— 只留标题级记录 */
    {log:40,daily:45,months:12,econ:20,news:8,acc:8,mkt:4,subLog:4,rival:12},
    /* 4：极限 —— 保住能接着玩的最小集 */
    {log:8,daily:10,months:6,econ:0,news:0,acc:4,mkt:0,subLog:2,rival:8}
  ];

  function compact(g,lv){
    lv=Math.max(0,Math.min(SNAP.length-1,+lv||0));
    var L=SNAP[lv], o;
    try{ o=JSON.parse(JSON.stringify(g)); }catch(e){ return g; }
    if(!o||typeof o!=='object') return g;

    if(Array.isArray(o.log)&&o.log.length>L.log) o.log=o.log.slice(0,L.log);
    if(o.finance){
      if(Array.isArray(o.finance.daily)&&o.finance.daily.length>L.daily)
        o.finance.daily=o.finance.daily.slice(-L.daily);
      if(Array.isArray(o.finance.months)&&o.finance.months.length>L.months)
        o.finance.months=o.finance.months.slice(-L.months);
    }
    if(o.econ&&Array.isArray(o.econ.hist))
      o.econ.hist=L.econ?o.econ.hist.slice(-L.econ):[];
    if(Array.isArray(o.news)&&o.news.length>L.news) o.news=o.news.slice(0,L.news);
    if(Array.isArray(o.accidents)&&o.accidents.length>L.acc) o.accidents=o.accidents.slice(0,L.acc);
    if(o.mkt){
      if(Array.isArray(o.mkt.history)) o.mkt.history=L.mkt?o.mkt.history.slice(0,L.mkt):[];
      if(Array.isArray(o.mkt.listings)&&o.mkt.listings.length>16) o.mkt.listings=o.mkt.listings.slice(0,16);
      if(Array.isArray(o.mkt.mine)&&o.mkt.mine.length>16) o.mkt.mine=o.mkt.mine.slice(0,16);
    }
    if(o.cap){
      if(Array.isArray(o.cap.hist)&&o.cap.hist.length>30) o.cap.hist=o.cap.hist.slice(0,30);
      if(Array.isArray(o.cap.inv)&&o.cap.inv.length>24) o.cap.inv=o.cap.inv.slice(0,24);
    }
    if(o.ai&&Array.isArray(o.ai.taken)&&o.ai.taken.length>60) o.ai.taken=o.ai.taken.slice(-60);

    /* 飞机：只清「落地后可重建」的一次性运行时字段。
       正在飞的航班必须留着，否则读档时飞机会永远卡在 flying。 */
    if(Array.isArray(o.fleet)){
      for(var i=0;i<o.fleet.length;i++){
        var a=o.fleet[i]; if(!a) continue;
        if(a.status!=='flying'||!a.flight) a.flight=null;
        if(a.paint==null) delete a.paint;
        if(a.routeId===undefined) a.routeId=null;
      }
    }
    /* 竞争航司：routes 只用于排名展示与抢客计算，按等级截断 */
    if(Array.isArray(o.rivals)){
      for(var r0=0;r0<o.rivals.length;r0++){
        var rv=o.rivals[r0]; if(!rv) continue;
        if(Array.isArray(rv.routes)&&rv.routes.length>L.rival) rv.routes=rv.routes.slice(0,L.rival);
        if(Array.isArray(rv.fleet)&&rv.fleet.length>12) rv.fleet=rv.fleet.slice(0,12);
      }
    }
    /* 子公司：内部经营流水裁到最近几条 */
    if(Array.isArray(o.subs)){
      for(var s0=0;s0<o.subs.length;s0++){
        var sb=o.subs[s0]; if(!sb) continue;
        if(Array.isArray(sb.log)&&sb.log.length>L.subLog) sb.log=sb.log.slice(0,L.subLog);
        if(Array.isArray(sb.hist)&&sb.hist.length>L.subLog*2) sb.hist=sb.hist.slice(-L.subLog*2);
      }
    }
    /* 报纸正文是单条最大的文本块：低等级只留标题与日期 */
    if(lv>=3){
      if(Array.isArray(o.news)){
        o.news=o.news.map(function(n){
          return n?{id:n.id,d:n.d,k:n.k,t:n.t||n.title||''}:n;
        });
      }
    }
    return o;
  }

  /* 兼容旧名：以前 save.js 内部叫 slimForCloud / trimDeep */
  function slimForCloud(g){ return compact(g,1); }

  /* 备份推进时只做字符串搬运，绝不解析。
     ------------------------------------------------------------
     旧版为了判断「旧主档是不是比备份新」，把两份存档都 unpack 了一遍：
     等于每次保存多解压 2 × 60 ms。而时间戳本来就记在索引里，
     直接读数就行 —— 这一步从 ~120 ms 降到 0。 */
  /* 「到底是没空间，还是写进去被改坏了」——用一个 1 字节的小键试一下就知道：
       · 空间真满：连这个小键都写不进去；
       · 内容被截断 / 被改写：小键正常，只有大档写不对。
     这个区分很要紧：没空间才可以牺牲备份，被改坏时删备份等于把最后的退路也烧了
     —— 玩家嘴里「更新完存档就没了」有一部分就是这么烧掉的。 */
  function storageQuotaFull(){
    var k='probe_q', w=false, got=null;
    try{ w=!!U.store.set(k,'1'); }catch(e){ w=false; }
    if(w){ got=U.store.get(k,null); }
    try{ U.store.del(k); }catch(e){}
    return !(w&&got==='1');
  }

  function write(slot,data,meta){
    if(!slot||!data) return {ok:false,msg:'没有可保存的数据'};
    slot=+slot;
    /* 先把现有主存档推进备份位（滚动保留 2 份），再覆盖主存档。
       时间戳一律从索引取：老存档若没有索引记录（升级前写的）才回退到
       meta 里的时间，仍然不解析正文。 */
    var oldRaw=U.store.get(kMain(slot),null);
    var bak1Ts=0;
    if(oldRaw!=null){
      var ix=index()[slot]||{};
      var oldTs=+ix.updatedAt||localStamp(slot)||0;
      var b1Ts=+ix.bak1Ts||0;
      /* 只有比备份更新时才推进，避免把一份更好的档挤掉 */
      if(!b1Ts||oldTs>=b1Ts){
        var b1raw=U.store.get(kBak(slot,1),null);
        if(b1raw!=null) U.store.set(kBak(slot,2),b1raw);
        U.store.set(kBak(slot,1),oldRaw);
        bak1Ts=oldTs;
      }else{
        bak1Ts=b1Ts;
      }
    }

    /* v4.1.0：本地也走快照（level 0）。以前存的是内存对象的原样拷贝，
       后期一份 130 KB，9 份就是 1 MB+ —— 手机 WebView 配额一满就静默失败。 */
    var packed=packLocal(compact(data,0));
    var ok=U.store.set(kMain(slot),packed)&&verifyWrite(slot,packed);
    if(!ok){
      /* 配额满了：逐级让路，尽量把主存档写进去
         1) 再裁一档历史（level 2）后重写
         2) 牺牲本槽的两份备份
         3) 还不行就清掉其它槽的备份（保命优先：主存档 > 备份） */
      var slim=packLocal(compact(data,2));
      ok=U.store.set(kMain(slot),slim)&&verifyWrite(slot,slim);
      if(ok) packed=slim;
      /* 只有「真的没空间」才继续牺牲备份 */
      if(!ok&&storageQuotaFull()){
        U.store.del(kBak(slot,2)); U.store.del(kBak(slot,1));
        ok=U.store.set(kMain(slot),slim)&&verifyWrite(slot,slim);
        if(ok) packed=slim;
      }
      if(!ok&&storageQuotaFull()){
        for(var s2=1;s2<=SLOTS;s2++){
          if(s2===slot) continue;
          U.store.del(kBak(s2,1)); U.store.del(kBak(s2,2));
        }
        ok=U.store.set(kMain(slot),slim)&&verifyWrite(slot,slim);
        if(ok) packed=slim;
      }
      if(!ok){
        /* 本机彻底写不进去：至少把这份数据落进 IndexedDB 镜像。
           localStorage 会被平台清、也会满，但 IndexedDB 的配额大几个数量级。 */
        try{ idbPut('main_'+slot,packLocal(compact(data,2))); }catch(e){}
        return {ok:false,idbOnly:true,
          msg: storageQuotaFull()
            ? ('本机存储已满（localStorage 写不进去）。这份存档已存进本机镜像，'+
               '请到「云存档」手动上传一次，或删除一个不用的存档位腾空间')
            : ('本机写入校验失败：内容被截断或改写。原有存档与备份都已保留，'+
               '这份最新状态已存进本机镜像；请稍后重试，或到「云存档」手动上传一次')};
      }
    }

    if(meta){
      U.store.set(kMeta(slot),meta);
      setIndex(slot,{updatedAt:meta.updatedAt||now(),name:meta.name,day:meta.day,cash:meta.cash,code:meta.code,
        bak1Ts:bak1Ts||undefined});
    }
    /* v4.1.0：每次保存都同步落一份 IndexedDB 镜像。
       以前是 4 分钟一次，结果「最后一次操作之后大退」时镜像是旧的，
       启动比对时反而判定本地更新、不回填 —— 玩家看到的就是回档。
       现在写的是同一个压缩串，一次 put 几毫秒，异步不等。 */
    mirrorNow(slot,packed);
    return {ok:true,from:'main'};
  }

  function mirrorNow(slot,packed){
    try{
      idbPut('main_'+slot,packed).then(function(ok2){
        if(ok2) setIndex(slot,{mirrorTs:now()});
      });
    }catch(e){}
  }

  /* 兼容旧名：早期代码直接调 mirrorSoon，语义已改为「立刻镜像」 */
  function mirrorSoon(slot,data){ mirrorNow(slot,packLocal(compact(data,0))); }

  /* 本机存储自检：容量、是否还能写、镜像是否可用 */
  function storageInfo(){
    var bytes=0,keys=0;
    try{
      for(var i=0;i<localStorage.length;i++){
        var k=localStorage.key(i); if(!k) continue;
        keys++;
        var v=localStorage.getItem(k)||'';
        bytes+=(k.length+v.length)*2;         // UTF-16，近似真实占用
      }
    }catch(e){}
    var canWrite=false;
    try{
      localStorage.setItem('ap__probe','1');
      localStorage.removeItem('ap__probe');
      canWrite=true;
    }catch(e){ canWrite=false; }
    return {bytes:bytes,keys:keys,canWrite:canWrite,idb:!!_db};
  }

  function remove(slot){
    U.store.del(kMain(slot));
    U.store.del(kBak(slot,1));
    U.store.del(kBak(slot,2));
    U.store.del(kMeta(slot));
    var ix=index();
    if(ix[slot]){ delete ix[slot]; U.store.set(kIndex(),ix); }
    /* 镜像也要删：不删的话，下次启动 mirrorRestore 会把玩家刚删掉的档救回来，
       表现就是「删了存档，重进又冒出来」。 */
    try{ idbDel('main_'+slot); }catch(e){}
  }

  /* ---------- 老存档保护 ---------- */
  /* 首次进入 v3 时，把已有的主存档复制一份到备份位。
     只做一次（备份位已有内容就不动），确保升级当口不会因为新写入把老档挤没。 */
  function migrate(){
    var moved=0;
    for(var s=1;s<=SLOTS;s++){
      var raw=U.store.get(kMain(s),null);
      if(raw==null) continue;
      var hasBak=U.store.get(kBak(s,1),null)!=null;
      if(!hasBak){
        var d=parse(raw);
        if(d){ U.store.set(kBak(s,1),raw); moved++; }
      }
      var ix=index();
      if(!ix[s]||!ix[s].updatedAt){
        var m=U.store.get(kMeta(s),null);
        setIndex(s,{updatedAt:(m&&m.updatedAt)||now(),name:(m&&m.name)||'',day:(m&&m.day)||1});
      }
    }
    if(moved) try{ console.log('[save] 已为 '+moved+' 份老存档建立备份'); }catch(e){}
    return moved;
  }

  /* ---------- 列表 ----------
     v3.9.9：以前 exists 只看主档，主档一旦被大退写坏，标题页就直接
     显示「新建航空公司」——玩家以为几十天的档没了（其实备份好好的）。
     现在主档坏了/丢了但备份在，也照常显示为可读档，并标 fromBak，
     让 UI 提示「已从备份恢复」。 */
  function list(){
    var out=[];
    for(var s=1;s<=SLOTS;s++){
      var m=U.store.get(kMeta(s),null);
      var main=parse(U.store.get(kMain(s),null));
      var bak=null;
      if(!main){
        for(var i=1;i<=2;i++){
          bak=parse(U.store.get(kBak(s,i),null));
          if(bak) break;
        }
      }
      var data=main||bak||null;
      var cts=cloudStamp(s);
      var rec=Object.assign({slot:s,exists:!!data,hasBackup:!!bak&&!!main,
        fromBak:!main&&!!bak,cloudTs:cts,updatedAt:localStamp(s)},m||{});
      /* meta 丢了（平台清了键、或从备份捞回来）时，用存档本体补展示信息，
         否则列表上会是一条「无名航司 · 第 undefined 天」 */
      if(data&&(!rec.name||!rec.day)){
        var a=data.airline||{};
        if(!rec.name) rec.name=a.name||'未命名航司';
        if(!rec.code) rec.code=a.code||'';
        if(!rec.day) rec.day=Math.floor((data.hour||0)/24)+1;
        if(rec.cash==null) rec.cash=data.cash||0;
        if(rec.fleet==null) rec.fleet=(data.fleet||[]).length;
        if(rec.routes==null) rec.routes=(data.routes||[]).length;
      }
      out.push(rec);
    }
    return out;
  }

  /* ---------- 云端 ----------
     平台是 KV 存储，单键值有字节上限，早期版本把整份 JSON 塞进一个 key，
     经营到中期（30–60 KB）时会被服务端直接拒掉，界面上只显示一句
     「云存储不可用」。现在改成：压缩 → 切片 → 一个清单 key + N 个数据 key，
     清单里记长度与校验和，读回来先验再解析。

     B 站 Toy 云存储硬限制（官方）：每用户每作品最多 128 个 key，
     每个 value ≤ 1024 字节。这里几条硬约束：
       · 切片按「UTF-8 字节」切，单片 ≤ 900 字节留余量（中文 1 字 3 字节，
         按字符切必被服务端整单拒收）；
       · 三个存档位共用 128 个 key，每位最多 40 片 + 1 个清单；
       · 压缩：优先原生 deflate（CompressionStream，实测 12×），
         不可用时退回 LZW（3.6×）。一份 136KB 的重档：LZW 49.9KB（56 片，
         超限存不下）→ deflate 11.4KB（17 片，稳稳存下）。这就是
         「存档一大就传不上云」的根因与解法。
       · 分片换「代」（gen）：新数据写新代 → 最后写清单提交 → 再删旧代。
         以前原地覆盖，写到一半失败会把旧的云端存档也一起废掉；
         现在提交点之前的任何失败都只是留下垃圾片，旧档完好可读。 */
  var CHUNK=900;        // 每片字节数（< 1024 上限，留余量）
  var KEY_CAP=128;      // 平台硬限制：每用户每作品 128 个 key
  var KEY_RESERVE=6;    // 留给清单 / 清理 / 失败残留的余量
  var MAXCH=44;         // 读不到清单（或没有云接口）时的保守值
  /* v4.1.1 起不再「每个存档位各切一块」：三个位共用一个键池，只要三份加起来
     不超过总容量就能存。HARD_MAX 只作为「一个槽理论上最多能占几片」的扫描
     上界（= 整池都给它），不再参与额度计算。 */
  var HARD_MAX=KEY_CAP;
  /* 孤儿分片扫描窗口。云端没有「列键」接口，只能按我们自己定的键名去探；
     连续失败会把「代」写成 1、2、3…（本档 11 片，128 个键刚好装 11 代），
     所以从 0 往上探 48 代能覆盖绝大多数现场；深度修复再放宽到 256。 */
  var GEN_SCAN=48;
  var GEN_SCAN_DEEP=256;
  var SWEEP_BUDGET=512; // 一次清扫最多删多少个键名（控频控额度：约 9 次删除请求）
  var CLOUD_MSG='';     // 最近一次云端失败的真实原因
  var lastQuotaAt=0;    // 最近一次「云端键满」的时间（面板据此提醒玩家先清理）
  var cloudFails=0;     // 连续失败次数（用于 307044 指数退避）
  var cloudNextAt=0;    // 限流解除时间（307044，手动也要等）
  var cloudCoolAt=0;    // 其它失败的短冷却（只拦自动同步，手动点「上传」立刻放行）

  function hasCloud(){
    return !!(window.Toy&&Toy.hasCloud&&Toy.hasCloud());
  }
  function cloudKey(slot){return 'apsave3_'+slot;}            // 清单
  /* gen==null 是 v4.0.0 之前的老格式（没有代，直接 _p0/_p1…），读取时兼容 */
  function chunkKey(slot,gen,i){
    return gen==null?('apsave3_'+slot+'_p'+i):('apsave3_'+slot+'_'+gen+'_p'+i);
  }
  function isRate(err){ return /307044/.test(String(err||'')); }
  /* 配额 / 键数用尽的完整指纹（v5.0.0 修）。
     307037「存储条目数已达上限」以前完全没被识别 —— 它既不含 quota，也不含
     「数量上限」，所以被当成普通抖动重试两次；每次重试还会再写十几个新分片，
     玩家越点越满，最后 128 个键全成了「没有清单指向」的孤儿。
     截图里的『本档可用 121 片 / 失败 · 条目数已达上限』就是这么来的。 */
  function isQuota(err){
    var s=String(err||'');
    if(/307044/.test(s)) return false;          /* 限频 ≠ 配额，退避逻辑单独管 */
    return /307037|条目数|已达上限|存储.{0,8}上限|storage.{0,24}(full|limit|max)|quota|too many|数量上限|配额|存储空间|空间不足|内存不足/i.test(s);
  }
  /* 平台拒收的形态不统一：{type:'http_error',code:307044}、{err:'...'}、Error。
     以前只取 type（或 message），限流码 307044 就被吞掉了 —— 玩家看到
     「云端写入失败：http_error」，程序也不知道该退避。这里把能拿到的都拼上。 */
  function errText(e){
    if(e==null) return '未知错误';
    if(typeof e==='string') return e;
    if(e.err) return String(e.err);
    var p=[];
    if(e.type) p.push(String(e.type));
    if(e.code!=null) p.push(String(e.code));
    if(e.message){
      var j=p.join(' ');
      if(j.indexOf(String(e.message))<0) p.push(String(e.message));
    }
    return p.join(' / ')||'未知错误';
  }
  /* 精确的 UTF-8 字节串，避免用 TextEncoder 时还得处理 polyfill 差异 */
  function utf8(s){
    var out=[],i,c;
    for(i=0;i<s.length;i++){
      c=s.charCodeAt(i);
      if(c<0x80) out.push(c);
      else if(c<0x800) out.push(0xC0|(c>>6),0x80|(c&63));
      else if(c>=0xD800&&c<=0xDBFF&&i+1<s.length){
        var c2=s.charCodeAt(i+1);
        var cp=0x10000+((c-0xD800)<<10)+(c2-0xDC00);
        out.push(0xF0|(cp>>18),0x80|((cp>>12)&63),0x80|((cp>>6)&63),0x80|(cp&63)); i++;
      }else out.push(0xE0|(c>>12),0x80|((c>>6)&63),0x80|(c&63));
    }
    return out;
  }
  function byteLen(s){ return utf8(s).length; }
  function sum(s){
    var h=0;
    for(var i=0;i<s.length;i++){ h=(h*31+s.charCodeAt(i))>>>0; }
    return h;
  }
  /* 按字节边界把字符串切成 ≤ CHUNK 字节的片，绝不截断多字节字符 */
  function splitChunks(s){
    var bytes=utf8(s), parts=[], start=0;
    while(start<bytes.length){
      var end=Math.min(start+CHUNK,bytes.length);
      parts.push(bytesToStr(bytes.slice(start,end)));
      start=end;
    }
    return parts;
  }
  function bytesToStr(a){
    var s='',i=0,c;
    while(i<a.length){
      c=a[i++];
      if(c<0x80) s+=String.fromCharCode(c);
      else if(c<0xE0) s+=String.fromCharCode(((c&31)<<6)|(a[i++]&63));
      else if(c<0xF0) s+=String.fromCharCode(((c&15)<<12)|((a[i++]&63)<<6)|(a[i++]&63));
      else{
        var cp=((c&7)<<18)|((a[i++]&63)<<12)|((a[i++]&63)<<6)|(a[i++]&63);
        cp-=0x10000; s+=String.fromCharCode(0xD800+(cp>>10),0xDC00+(cp&1023));
      }
    }
    return s;
  }
  /* 分级裁剪的统一入口（v4.1.0 起实现合并到 compact） */
  function trimDeep(g,level){
    return compact(g,Math.max(1,Math.min(SNAP.length-1,+level||1)));
  }

  /* 云端打包：{b:2 原生deflate | 1 LZW | 0 原文, s:base64url}
     只在这里拼，push / pull / cloudInfo 共用同一套规则。 */
  function packCloud(g){
    var raw;
    try{ raw=JSON.stringify({sv:SV,slot:g.slot,data:slimForCloud(g)}); }
    catch(e){ return Promise.resolve(null); }
    function fallback(){
      var lz=(window.Pack&&Pack.zip)?Pack.zip(raw):null;
      return lz?{b:1,s:lz}:{b:0,s:raw};
    }
    var p=(window.Pack&&Pack.deflate)?Pack.deflate(raw):Promise.resolve(null);
    return p.then(function(z){ return z?{b:2,s:z}:fallback(); },
                  function(){ return fallback(); });
  }
  function unpackCloud(b,s){
    b=+b||0;
    if(b===2){
      if(!window.Pack||!Pack.inflate) return Promise.resolve(null);
      return Pack.inflate(s).then(function(t){
        if(!t) return null;
        try{ return JSON.parse(t); }catch(e){ return null; }
      },function(){ return null; });
    }
    if(b===1){
      var t=(window.Pack&&Pack.unzip)?Pack.unzip(s):null;
      if(!t) return Promise.resolve(null);
      try{ return Promise.resolve(JSON.parse(t)); }catch(e){ return Promise.resolve(null); }
    }
    try{ return Promise.resolve(JSON.parse(s)); }catch(e){ return Promise.resolve(null); }
  }

  /* 选压缩档位：先不裁；仍超过预算片数才逐级砍历史数据。
     v4.1.0：五级（0..4）。以前只有三级、且到级仍超就放弃 ——
     玩家截图里的「54KB / 61 片 / 额度 60 片」就是这么卡死的。
     现在一路裁到「能接着玩的最小集」，只要还在额度内就一定传得上去。 */
  function planCloud(g,maxCh){
    var cap=Math.max(6,+maxCh||MAXCH), lv=0, last=null;
    function step(){
      var src=lv?compact(g,lv):g;
      return packCloud(src).then(function(bd){
        if(!bd) return null;
        var parts=splitChunks(bd.s);
        last={bd:bd,parts:parts,lv:lv,over:parts.length>cap};
        if(parts.length<=cap||lv>=SNAP.length-1) return last;
        /* 已经裁到最狠还超，就不必再压了（省 CPU，也省平台额度） */
        lv++;
        return step();
      });
    }
    return step().then(function(r){ return r||last; });
  }

  /* v4.1.1：三个存档位「共用一个键池」，不再每个位切一块固定额度。
     以前的做法有两个致命后果：
       · 一个玩家只玩一个档，也被卡在几十片（先 40、后 60、再 104），
         后期存档明明还放得下，却被判「太大」；
       · 三个位都占着时，虽然三份加起来离 128 还很远，也会因为
         「free / 2」这种预留被砍掉一半额度。
     现在只算两件事：
       · free    = 总容量扣掉「其它两个位的清单+数据片」与本档清单位置后，
                   本档最多能用几片数据片（提交后的稳态占用）
       · capDual = free - 旧代片数（换代瞬间新旧两代要同时存在）
     约束因此变成一个整体：三份（清单+数据片）加起来 ≤ 128，任何一份就都写得进去。
     返回 {free,capDual,other,otherHeads,selfN,used,heads}。 */
  function partBudget(slot,selfHead){
    if(!hasCloud()) return Promise.resolve({cap:MAXCH,capDual:MAXCH,free:KEY_CAP,
      other:0,otherHeads:0,selfN:0,used:0,heads:{}});
    var keys=[];
    for(var s=1;s<=SLOTS;s++) keys.push(cloudKey(s));
    return Toy.cloudGet(keys).then(function(res){
      var heads={},otherChunks=0,otherHeads=0,selfN=0;
      for(var s2=1;s2<=SLOTS;s2++){
        var raw=res&&res[cloudKey(s2)];
        if(!raw) continue;
        var h=null;
        try{ h=JSON.parse(raw); }catch(e){ continue; }
        if(!h||typeof h.n!=='number') continue;
        heads[s2]=h;
        var n=Math.max(0,+h.n||0);
        if(s2===slot) selfN=n;
        else{ otherHeads++; otherChunks+=n; }
      }
      /* 本档自己的清单固定占 1 个键；其它位的清单已经计进 otherHeads */
      if(selfHead&&typeof selfHead.n==='number') selfN=Math.max(0,+selfHead.n||0);
      var free=KEY_CAP-KEY_RESERVE-1-otherHeads-otherChunks;
      free=Math.max(4,free);
      return {free:free,
        capDual:Math.max(4,free-selfN),
        cap:Math.max(4,free-selfN),          /* 兼容旧调用点 */
        other:otherChunks,otherHeads:otherHeads,selfN:selfN,
        used:otherChunks+otherHeads,heads:heads};
    },function(){ return {cap:MAXCH,capDual:MAXCH,free:KEY_CAP,
      other:0,otherHeads:0,selfN:0,used:0,heads:{}}; });
  }

  /* 读清单（1 个 key，很便宜）。返回解析后的对象或 null */
  function readHead(slot){
    if(!hasCloud()) return Promise.resolve(null);
    return Toy.cloudGet([cloudKey(slot)]).then(function(res){
      var raw=res&&res[cloudKey(slot)];
      if(!raw) return null;
      try{ return JSON.parse(raw); }catch(e){ return null; }
    },function(){ return null; });
  }

  function cloudPush(slot,force,confirmOverwrite){
    if(!hasCloud()) return Promise.resolve({ok:false,msg:'当前环境没有云存储接口'});
    if(cloudBusy) return Promise.resolve({ok:false,msg:'正在同步中'});
    var g=G();
    if(!g) return Promise.resolve({ok:false,msg:'没有进行中的游戏'});
    if(!force&&now()-lastCloudAt<autoCloudMs) return Promise.resolve({ok:false,msg:'稍后才同步'});
    /* 307044 是全 Toy 共享的频控额度，撞上了就一定要退避 ——
       手动点「上传」也一样拦，否则连点几次会把额度烧得更久。
       第一次 1 分钟、之后 2/4/8…最多 30 分钟。 */
    if(now()<cloudNextAt){
      var wait=Math.max(1,Math.ceil((cloudNextAt-now())/1000));
      return Promise.resolve({ok:false,rate:true,
        msg:'云端限流中，'+(wait>60?Math.ceil(wait/60)+' 分钟':wait+' 秒')+'后自动重试'});
    }
    /* 刚失败过：自动同步先歇一下，手动上传照常放行 */
    if(!force&&now()<cloudCoolAt){
      return Promise.resolve({ok:false,cool:true,msg:'刚刚失败过，稍后再自动同步'});
    }
    slot=+slot||g.slot;

    /* v5.0.0 覆盖策略反转：玩家要找回的是「最近一次游玩数据」，不是几十天的
       老档。所以自动同步（force=false）不再因为「云端进度更靠前」而跳过 ——
       一律以本机最新状态为准，3 分钟自动覆盖。
       唯一保留的弱保护：手动点「上传」（force=true）时，若检测到云端进度明显
       更靠前（很可能玩家重开新档），仍提示一次让玩家确认，避免手滑烧掉老档；
       玩家确认后以 confirmOverwrite=true 重新调用，直接放行覆盖。 */
    return readHead(slot).then(function(head){
      var block=guardHead(slot,head,force,g);
      if(block&&!confirmOverwrite) return block;
      return cloudPushNow(slot,force,g,head);
    });
  }

  /* 返回 null 表示可以写；返回 {ok:false,...} 表示被保护拦下 */
  function guardHead(slot,head,force,g){
    if(!force||!head) return null;      /* 自动同步（force=false）一律放行，最新覆盖 */
    var m=head.m||{};
    var myDay=Math.floor((g.hour||0)/24)+1;
    var cloudDay=+m.d||0;
    var cloudCash=+m.w||0;
    /* 仅手动上传时：云端天数比我多 5 天以上、且我这局还很新（<10 天）
       → 极可能是重开的新档，提示确认，不直接覆盖。 */
    if(cloudDay>=myDay+5&&myDay<=10){
      CLOUD_MSG='云端有一份第 '+cloudDay+' 天的存档，需确认后覆盖';
      return {ok:false,blocked:true,manual:true,
        msg:'云端已有更靠前的存档（第 '+cloudDay+' 天 · 现金 '+Math.round(cloudCash/10000)+' 万）。确认要覆盖成当前这份新档吗？可在「云存档」里先把旧档下载回来。'};
    }
    return null;
  }

  /* ---------- 旧代数据片回收 ----------
     换代会留下上一代的数据片，不删的话 128 个 key 几次同步就满了。
     删除接口有的客户端没有（或临时限流），那就把清单记在本机，下次同步再删。 */
  var _canDel=null;
  function cloudCanDel(){
    /* 不缓存结论：这个判断很便宜（只是看接口在不在），但缓存会带来两个坑 ——
       SDK 晚到被永久判死，以及热更新后能力变了还按老结论走。 */
    _canDel=!!(window.Toy&&Toy.hasCloudDel&&Toy.hasCloudDel());
    return _canDel;
  }
  function gcKey(slot){ return 'cloud_gc_'+slot; }
  function pendingGc(slot){
    var a=U.store.get(gcKey(slot),[]);
    return Array.isArray(a)?a.filter(function(x){return x&&x.n>0&&x.g!==undefined;}).slice(0,4):[];
  }
  function setGc(slot,list){
    if(list&&list.length) U.store.set(gcKey(slot),list.slice(0,4));
    else U.store.del(gcKey(slot));
  }
  function delGens(slot,gens){
    if(!gens||!gens.length) return Promise.resolve(true);
    if(!cloudCanDel()) return Promise.resolve(false);
    var keys=[];
    gens.forEach(function(x){
      /* 按 HARD_MAX 删整片区域：清单长度 n 可能比实际写过的片数小
         （新档变小了），只删前 n 片会把尾部碎片永远留在配额里。 */
      for(var i=0;i<HARD_MAX;i++) keys.push(chunkKey(slot,x.g,i));
    });
    if(!keys.length) return Promise.resolve(true);
    var chain=Promise.resolve(), okAll=true;
    for(var b=0;b<keys.length;b+=60){
      (function(slice){
        chain=chain.then(function(){
          if(!okAll) return;
          return Toy.cloudDel(slice).then(function(r){ if(!r||!r.ok) okAll=false; },
            function(){ okAll=false; });
        });
      })(keys.slice(b,b+60));
    }
    return chain.then(function(){ return okAll; });
  }

  /* ---------- 孤儿分片探测与清扫（v5.0.0） ----------
     清单还在时，按清单就能精确算出活动片；清单一旦丢了（早期 dropOther 腾挪、
     平台丢键、连续失败把代写满），云端就只剩一堆**没有任何清单指向的分片**。
     它们实实在在占着 128 个键，而预算算法只读三个清单，看到的是
     「其它存档位已占 0 个 · 本档可用 121 片」—— 于是永远算得出空间、
     永远传不上去。
     这里用「每代只探第 0 片」的方式把真实存在的代找出来（1 键/代，48 代也就
     两次读请求），再整代删掉。没有清单指向的组成不了任何可读存档
     （cloudPull 只认清单），删掉不损失内容，只是把键池腾出来。 */
  function probeLiveGens(slot,head,maxGen){
    if(!hasCloud()) return Promise.resolve([]);
    var cand=[],seen={};
    function add(g){
      g=Math.round(+g);
      if(!(g>=0)||g>4096||seen[g]) return;
      seen[g]=1; cand.push(g);
    }
    /* 有清单时优先探「当前代前后」—— 失败重传留下的孤儿总是紧挨着当前代 */
    if(head&&typeof head.g==='number'){
      add(head.g); if(head.g>0) add(head.g-1);
      for(var d=1;d<=12;d++) add(head.g+d);
    }
    pendingGc(slot).forEach(function(x){ if(typeof x.g==='number') add(x.g); });
    var top=Math.max(1,maxGen||GEN_SCAN);
    for(var g0=0;g0<top;g0++) add(g0);

    var out=[], chain=Promise.resolve();
    for(var i=0;i<cand.length;i+=24){
      (function(bb){
        chain=chain.then(function(){
          var keys=bb.map(function(g){ return chunkKey(slot,g,0); });
          return Toy.cloudGet(keys).then(function(res){
            if(!res) return;
            bb.forEach(function(g){ if(typeof res[chunkKey(slot,g,0)]==='string') out.push(g); });
          },function(){});
        });
      })(cand.slice(i,i+24));
    }
    return chain.then(function(){ out.sort(function(a,b){ return a-b; }); return out; });
  }

  /* 删掉「清单没指向」的整代分片。按整代删除，绝不半途只删一半 ——
     半删会留下新的尾巴，下次又得再扫一遍。 */
  function sweepOrphans(slot,head,opt){
    opt=opt||{};
    if(!cloudCanDel()) return Promise.resolve({ok:false,keys:0,gens:0,msg:'这个客户端不支持删除云端数据'});
    return probeLiveGens(slot,head,opt.scan).then(function(gens){
      var live=(head&&typeof head.g==='number')?head.g:null;
      var dead=gens.filter(function(g){ return live===null||g!==live; });
      if(!dead.length) return {ok:true,keys:0,gens:0,gensAlive:gens.length};
      /* 每代删 64 个片名：足够覆盖绝大多数存档（≈57KB 压缩后），
         超出 64 片的大档由「单代覆盖时删尾部」那一步兜底。 */
      var per=Math.min(HARD_MAX,Math.max(16,+opt.perGen||64));
      var budget=Math.max(per,+opt.budget||SWEEP_BUDGET);
      var maxGens=Math.max(1,Math.floor(budget/per));
      var keys=[];
      for(var i=0;i<dead.length&&i<maxGens;i++){
        for(var j=0;j<per;j++) keys.push(chunkKey(slot,dead[i],j));
      }
      var chain=Promise.resolve(), allOk=true, done=0;
      for(var b0=0;b0<keys.length;b0+=60){
        (function(slice){
          chain=chain.then(function(){
            if(!allOk) return;
            return Toy.cloudDel(slice).then(function(r){
              if(r&&r.ok) done+=slice.length; else allOk=false;
            },function(){ allOk=false; });
          });
        })(keys.slice(b0,b0+60));
      }
      return chain.then(function(){
        return {ok:allOk,keys:done,gens:Math.min(dead.length,maxGens),
          rest:Math.max(0,dead.length-maxGens),gensAlive:gens.length};
      });
    });
  }

  /* 只回收「确定是垃圾」的 key：待删的旧代 + 已迁移后遗留的老格式片。
     绝不碰别的存档位的清单，也绝不碰当前清单指向的那一代。

     force=true（空间已经写不进去时）：连「当前清单是老格式」的那 56 片也删，
     并且**再扫一遍孤儿代**（清单丢了的时候，只有扫才能找到它们）。
     以前这里因为「老格式还活着」而跳过删除，于是玩家升级后云端一直卡着
     56 + 56 + 56 片老分片，新档 61 片永远写不进去（截图里的 128/60 就是这个）。
     删老格式有代价：这次上传若失败，云端那份旧副本会失效 —— 但本机存档完好，
     而且新档一旦提交成功，老格式本来就该删。 */
  function reclaimSpace(slot,head,force){
    if(!cloudCanDel()) return Promise.resolve({ok:false,keys:0,msg:'这个客户端不支持删除云端数据'});
    var jobs=[], done=true, freed=0;
    var dead=pendingGc(slot).filter(function(x){
      return !(head&&typeof head.g==='number'&&x.g===head.g);
    });
    if(dead.length){
      jobs.push(delGens(slot,dead).then(function(ok){
        if(ok){ setGc(slot,[]); freed+=dead.length*HARD_MAX; } else done=false;
        return ok;
      }));
    }
    /* 老格式的 _p0.._pN 只有在「清单是旧的、且没有代」时才可能是活的。
       其余情况（清单已带代 / 清单不存在或坏了）它们一定是垃圾。 */
    var legacyLive=!!(head&&typeof head.n==='number'&&typeof head.g!=='number');
    if(!legacyLive||force){
      var legacy=[];
      for(var i=0;i<HARD_MAX;i++) legacy.push(chunkKey(slot,null,i));
      jobs.push(Toy.cloudDel(legacy).then(function(r){
        if(r&&r.ok) freed+=legacy.length; else done=false;
        return !!(r&&r.ok);
      },function(){ done=false; return false; }));
    }
    return Promise.all(jobs).then(function(){
      if(!force) return {ok:done,keys:freed};
      /* 扫孤儿：清单丢了、或清单只认得一部分时，这是唯一能把键池腾出来的办法。
         平时（force=false）不做，它要探几十个键，不该白花频控额度。 */
      return sweepOrphans(slot,head,{scan:GEN_SCAN}).then(function(r){
        return {ok:done&&r.ok!==false,keys:freed+(r.keys||0),
          gens:r.gens||0,rest:r.rest||0,
          gensAlive:r.gensAlive||0,
          msg:r.msg||''};
      });
    });
  }

  /* 提交后回读：清单在、首末两片在、长度与哈希都对得上，才算真的传上去了。
     云端偶有「读己之写」延迟，隔 300ms 再确认一次，避免误报失败。 */
  function verifyCommit(slot,gen,n,len,h,retry){
    var probe=[cloudKey(slot),chunkKey(slot,gen,0)];
    if(n>1) probe.push(chunkKey(slot,gen,n-1));
    return Toy.cloudGet(probe).then(function(res){
      if(!res) return false;
      var mk=res[cloudKey(slot)];
      if(!mk) return false;
      var hd=null;
      try{ hd=JSON.parse(mk); }catch(e){ return false; }
      if(!hd||hd.n!==n||hd.len!==len||hd.h!==h||+hd.g!==+gen) return false;
      if(typeof res[chunkKey(slot,gen,0)]!=='string') return false;
      if(n>1&&typeof res[chunkKey(slot,gen,n-1)]!=='string') return false;
      return true;
    },function(){ return false; }).then(function(good){
      if(good) return true;
      if(retry) return false;
      return new Promise(function(r){ setTimeout(r,300); }).then(function(){
        return verifyCommit(slot,gen,n,len,h,true);
      });
    });
  }

  /* 上传：预算 → 打包 → 分片 → 提交清单 → 回读校验。
     任何一步失败都按原因自救一次：
       · 键数/配额类 → 回收旧代与老格式垃圾 → 重新算预算再传
       · 回读校验失败 / 超时 → 隔 400ms 重传
       · 307044 → 指数退避（绝不在窗口里硬顶）
     这样「传不上去」的每一种已知成因都有对应的自动处理，而不是丢一句失败。 */
  function cloudPushNow(slot,force,g,head){
    var attempt=0, reclaimed=false, singleTry=false, sweptGens=0, sweptRest=0;
    /* 键池实在腾不出来时的最后一招：把这一代写进**已经存在**的旧代里，
       覆盖已有的键不会增加条目数 —— 这是「客户端不支持删除」时唯一能自救的路。
       一个代可能只有半截片（写满配额时正好断在中间），所以要逐个候选试。 */
    var reuseGen=null, reuseCand=null, reuseIdx=0;

    function fail(e){
      var msg=errText(e);
      CLOUD_MSG=msg;
      cloudFails++;
      /* 配额类先判：它往往也带 http_error，但处理方式完全不同（清理空间，不是等）。 */
      if(isQuota(msg)){
        cloudCoolAt=now()+20000;
        lastQuotaAt=now();
        var tail=sweptGens
          ? ('本次已回收 '+sweptGens+' 代历史分片'+(sweptRest?('，还有 '+sweptRest+' 代没清完，请再点一次「深度修复键池」'):'')+'。')
          : '请点「深度修复键池」后再试。';
        return {ok:false,quota:true,err:msg,
          msg:'云端上传失败：128 个键被历史分片占满（'+msg+'）。'+tail};
      }
      if(isRate(msg)){
        cloudNextAt=now()+Math.min(1800000,60000*Math.pow(2,cloudFails-1));
        var wait=Math.max(1,Math.ceil((cloudNextAt-now())/1000));
        return {ok:false,rate:true,err:msg,
          msg:'云端限流中，'+(wait>60?Math.ceil(wait/60)+' 分钟':wait+' 秒')+
              '后自动重试（'+msg+'）'};
      }
      /* 非限流失败只做短冷却，而且只拦自动同步：
         玩家手动点「上传」时应当立刻重试，否则会以为按钮坏了 */
      cloudCoolAt=now()+Math.min(120000,15000*cloudFails);
      return {ok:false,err:msg,msg:'云端写入失败：'+msg};
    }

    /* 这些错误再试一百次也一样，别浪费额度 */
    var PERMANENT=/unsupported|unauthorized|denied|not_logged_in|no_permission|invalid_param|age_restricted|too big|value too/i;

    function write(p,headNow,single){
      var s=p.bd.s, n=p.parts.length, sBytes=byteLen(s), h=sum(s);
      if(headNow&&headNow.n===n&&headNow.len===s.length&&headNow.h===h&&(+headNow.b||0)===p.bd.b){
        lastCloudAt=now(); cloudFails=0;
        return Promise.resolve({ok:true,unchanged:true,msg:'云端已是最新',parts:n});
      }

      /* 有删除接口才换代（可回滚、可续传）；没有就只能原地覆盖，键数才可控。
         上一次失败可能已把「下一代」记成待删孤儿；若沿用同一个号，提交后的
         清理会把刚写好的这一代当垃圾删掉 —— 上传显示成功、读回来却是空。

         v4.1.0 新增 single 模式：空间实在不够放「新旧两代」时，复用当前代
         原地覆盖。代价是这次写入若中断，云端那份会残缺（本机存档不受影响）；
         换来的是「大档也永远传得上去」，不再像以前那样直接放弃。 */
      var gen;
      if(reuseGen!=null){
        gen=reuseGen;
      }else if(single&&headNow&&typeof headNow.g==='number'){
        gen=headNow.g;
      }else{
        gen=cloudCanDel()?((headNow&&typeof headNow.g==='number')?headNow.g+1:1):1;
        if(cloudCanDel()){
          var gcNow=pendingGc(slot), guard=0;
          while(gcNow.some(function(x){ return x.g===gen; })&&guard++<64) gen++;
        }
      }
      var items={}, batchKeys=[], i, kk;
      for(i=0;i<n;i++){ kk=chunkKey(slot,gen,i); items[kk]=p.parts[i]; batchKeys.push(kk); }

      /* 清单里顺手带一份极小的名片，标题页不用读数据片就能显示「云端有什么档」；
         bk 记着「上一代的位置」，万一这一代读不回来（平台偶发丢片），
         读取方可以自动退回上一份完整存档，而不是直接判成「云端没档」。 */
      var nm=String((g.airline&&g.airline.name)||'').slice(0,40);
      var bk=null;
      if(headNow&&headNow.n>0&&!single&&!(headNow.g===gen)){
        bk={g:(typeof headNow.g==='number'?headNow.g:null),n:headNow.n,
            b:(+headNow.b||0),len:headNow.len,h:headNow.h};
      }
      var manifest=JSON.stringify({v:2,sv:SV,ts:now(),slot:slot,b:p.bd.b,n:n,
        len:s.length,h:h,g:gen,trim:p.lv,single:single?1:0,bk:bk||undefined,
        m:{n:nm,d:Math.floor((g.hour||0)/24)+1,w:g.cash||0}});

      /* 提交成功后要删的旧代：只删「早于上一代」的历史分片。
         v5.0.0 双份策略：每个存档位云端只保留「当前代 + 上一代（bk 备份）」两份。
         上一代 headNow 要保留下来当回退备份（万一当前代读不回来自动退到它），
         所以每次提交后要删掉的是：
           ① pendingGc 里比 headNow 更早的失败孤儿代；
           ② 「上上代」—— headNow 自己清单里的 bk 指向的那一代，这次提交后它
              从「备份」降级成「第三份」，必须删，否则三代并存、几次就堆满 128。
         以前这里把 headNow 也推进 dead 删掉了 —— 结果 bk 指针指向的上一代
         提交后立刻被删，「保留两份」名存实亡。 */
      var dead=pendingGc(slot).filter(function(x){
        if(x.g===gen) return false;                       /* 绝不删正在写的这一代 */
        if(headNow&&typeof headNow.g==='number'&&x.g>=headNow.g) return false; /* 保留上一代 */
        return true;                                       /* 更早的失败孤儿代 */
      });
      /* 上上代 = headNow.bk：这次提交后它成了第三份，删掉（每次只删这 1 个老档） */
      if(headNow&&headNow.bk&&typeof headNow.bk.g==='number'){
        var thirdG=headNow.bk.g;
        if(thirdG!==gen&&!(headNow&&typeof headNow.g==='number'&&thirdG===headNow.g)){
          dead.push({g:thirdG,n:(+headNow.bk.n)||0});
        }
      }
      /* single 模式复用当前代原位覆盖：headNow 指向的就是正在写的这一代，
         它的上一代备份在 headNow.bk 里，同样按上面逻辑删「上上代」即可。 */

      /* 分批串行写入：平台对「单次写入的键数量」有隐性上限，一次塞 20+ 键会被拒。
         先写数据片，最后单独写清单 —— 清单是提交点，只有它写成功才算一份完整存档。 */
      cloudBusy=true;
      var BATCH=6, chain=Promise.resolve(), err='';
      for(var b=0;b<batchKeys.length;b+=BATCH){
        (function(keys){
          chain=chain.then(function(){
            if(err) return;
            var batch={};
            keys.forEach(function(k3){ batch[k3]=items[k3]; });
            return Toy.cloudSet(batch).then(function(r){
              if(!r||!r.ok) err=(r&&r.err)||errText(r);
            },function(e){ err=errText(e); });
          });
        })(batchKeys.slice(b,b+BATCH));
      }
      return chain.then(function(){
        if(err) throw {err:err,phase:'chunks'};
        var mk={}; mk[cloudKey(slot)]=manifest;
        return Toy.cloudSet(mk);
      }).then(function(r){
        if(!r||!r.ok) throw {err:(r&&r.err)||errText(r),phase:'manifest'};
        cloudBusy=false;
        return verifyCommit(slot,gen,n,s.length,h,false).then(function(good){
          if(!good) throw {err:'写入后回读校验失败（云端没有这份数据）',phase:'verify',verify:true};
        }).then(function(){
          lastCloudAt=now(); cloudFails=0;
          setIndex(slot,{cloudTs:now(),cloudParts:n,cloudBytes:sBytes,cloudGen:gen});
          /* 单代覆盖时新档可能比旧档小：把旧的尾部片删掉。
             不删的话它们会一直算不进清单、却实实在在占着键池 ——
             共池之后这就是「明明只看得到 n 片，却报 key 上限 128」。 */
          var tail=[];
          if(single&&headNow&&(+headNow.n||0)>n&&cloudCanDel()){
            var oldN=Math.min(+headNow.n||0,HARD_MAX);
            for(var ii=n;ii<oldN;ii++) tail.push(chunkKey(slot,gen,ii));
          }
          var delTail=Promise.resolve(true);
          if(tail.length){
            delTail=Toy.cloudDel(tail).then(function(r){ return !!(r&&r.ok); },function(){ return false; });
          }
          return delTail.then(function(){
            return delGens(slot,dead).then(function(done){
              /* 尾部片删失败不记账：pendingGc 的整代删除会把刚写的片带走，
                 交给下次「配额报错 → reclaimSpace」扫描当前代尾部即可。 */
              setGc(slot,done?[]:dead);
              return {ok:true,parts:n,bytes:sBytes,bytesText:Math.round(sBytes/1024)+'KB',
                dropped:droppedSlots>0?droppedSlots:0,
                msg:'已同步到云端（'+n+' 片 · '+Math.round(sBytes/1024)+'KB'+
                    (p.lv?(' · 已压缩 '+(p.lv===1?'部分':p.lv===2?'较多':'全部')+'历史数据'):'')+
                    (droppedSlots>0?(' · 已腾出 '+droppedSlots+' 个其它存档位的云端副本'):'')+'）'};
            });
          });
        });
      }).catch(function(e){
        cloudBusy=false;
        var m=errText(e); CLOUD_MSG=m;
        /* 数据片成了孤儿：记账，下次确认清单没指向它之后再删 */
        if(cloudCanDel()&&!(e&&e.verify)) setGc(slot,pendingGc(slot).concat([{g:gen,n:n}]));
        return {ok:false,err:m,verify:!!(e&&e.verify),phase:(e&&e.phase)||''};
      });
    }

    /* b = partBudget 的结果。single=true 时按「整个可用池」算（放弃双代回滚），
       否则按「扣掉旧代之后还剩多少」算 —— 两者都不再看固定的每槽额度。 */
    function go(b,single,headNow){
      var cap=single?b.free:b.capDual;
      cap=Math.max(4,Math.min(cap,b.free));
      return (headNow!==undefined?Promise.resolve(headNow):readHead(slot)).then(function(head){
        return planCloud(g,cap).then(function(p){
          if(!p) return {ok:false,err:'存档序列化失败',msg:'存档序列化失败，请重试'};
          if(p.over){
            var sBytes=byteLen(p.bd.s), n=p.parts.length;
            return {ok:false,tooBig:true,parts:n,bytes:sBytes,cap:cap,soft:b.free,
              other:b.other,otherHeads:b.otherHeads,keys:KEY_CAP,
              msg:'这份存档压缩后 '+Math.round(sBytes/1024)+'KB（历史数据已裁到最小集），需要 '+n+
                  ' 片；本档当前最多能用 '+b.free+' 片（云端共 '+KEY_CAP+' 个键，其它存档位已占 '+
                  b.used+' 个）'};
          }
          return write(p,head,single);
        },function(e){
          return {ok:false,err:errText(e),phase:'pack'};
        });
      },function(e){
        return {ok:false,err:errText(e),phase:'head'};
      });
    }

    /* 其它存档位的云端副本：删掉给这一档腾空间。
       本机三份存档都还在（删的是云端镜像），玩家下次切到那边会自动重传。
       v4.1.1：自动同步时**只清 30 天以上没人动过的陈旧副本** —— 玩家说的
       「自动云存档把老云端存档清掉了」，就是这么清出来的。真正需要腾挪
       最近还在玩的存档位时，必须由玩家手动点上传（那是有意识的操作），
       而且会明确提示腾掉了哪一个。 */
    function dropOther(b,staleOnly){
      var keys=[], dropped=[];
      for(var s=1;s<=SLOTS;s++){
        if(s===slot) continue;
        var h=b.heads[s];
        if(!h) continue;
        /* 本机必须有这份档（主档或备份）才允许删云端副本。
           云端可能是某些玩家「换机后唯一的一份」，那种情况绝不能碰。 */
        var local=parse(U.store.get(kMain(s),null))||
                  parse(U.store.get(kBak(s,1),null))||parse(U.store.get(kBak(s,2),null));
        /* 本机没有、但云端副本已经放了 30 天以上 —— 这是历史遗留，
           连玩家自己都换了几十个存档了，可以回收。 */
        var stale=!!(h.ts&&(now()-+h.ts>30*86400e3));
        if(!local&&!stale) continue;
        if(staleOnly&&!stale) continue;
        keys.push(cloudKey(s));
        /* 连尾部碎片一起删：只删清单记录的 n 片，超出 n 的旧碎片刻会永远留在
           键池里 —— 下一次配额又满，而清单里已经看不到它们了（就是孤儿）。 */
        for(var i=0;i<HARD_MAX;i++) keys.push(chunkKey(s,(typeof h.g==='number'?h.g:null),i));
        dropped.push(s);
      }
      if(!keys.length) return Promise.resolve(0);
      var chain=Promise.resolve(), allOk=true;
      for(var b0=0;b0<keys.length;b0+=40){
        (function(slice){
          chain=chain.then(function(){
            if(!allOk) return;
            return Toy.cloudDel(slice).then(function(r){ if(!r||!r.ok) allOk=false; },
              function(){ allOk=false; });
          });
        })(keys.slice(b0,b0+40));
      }
      return chain.then(function(){
        if(allOk) dropped.forEach(function(s2){ setIndex(s2,{cloudTs:0}); setGc(s2,[]); });
        return allOk?dropped.length:0;
      });
    }

    var droppedSlots=0, droppedOnce=false;
    /* 读清单 / 算预算 / 打包这几层都可能抛；只有超时值得再试一次，
       其余直接给结论（避免在频控额度里空转）。 */
    function retryOrFail(e){
      attempt++;
      var msg=errText(e);
      if(attempt<=1&&/timeout|超时/i.test(msg)){
        return new Promise(function(res){ setTimeout(res,600); }).then(step);
      }
      return fail(msg);
    }
    /* 第一次用 cloudPush 已经读过的清单，省一个请求（Toy 的请求额度很紧） */
    var firstHead=head;
    function step(){
      var cached=firstHead; firstHead=undefined;
      return (cached!==undefined?Promise.resolve(cached):readHead(slot)).then(function(head){
        return partBudget(slot,head).then(function(b){
          return go(b,false,head).then(function(r){
            if(r&&r.ok) return r;
            if(r&&r.tooBig){
              /* ① 先清垃圾：旧代、早期按字符切的老格式分片（每槽 56 片）常常
                 把键池占掉一大半。以前只在报「配额满」时才清，报「太大」时
                 直接放弃，于是永远卡死。 */
              if(!reclaimed&&cloudCanDel()){
                reclaimed=true;
                return reclaimSpace(slot,head,true).then(function(sv){
                  if(sv&&sv.gens) sweptGens+=sv.gens;
                  if(sv&&sv.rest) sweptRest=sv.rest;
                  if(sv&&sv.gens) CLOUD_MSG='已回收 '+sv.gens+' 代云端历史分片';
                  return step();
                });
              }
              /* ② 单代覆盖：不碰任何别人的存档，只是放弃「中途失败可回滚」，
                    把本档上限从 free-旧代 抬到 free（整池都给它）。
                    这一步能救「本档要 61 片、池里只剩 60 片」这种差一片的僵局。 */
              if(!singleTry&&r.parts<=b.free){
                singleTry=true;
                return go(b,true,head);
              }
              /* ③ 三份加起来确实超了：自动同步只清「30 天没人动」的陈旧副本，
                    绝不在后台删掉另两个还在玩的存档位（那正是玩家说的「老档被清掉」）。
                    手动点上传时才允许腾挪本机有备份的副本，并明确告知腾了哪个。 */
              if(!droppedOnce&&cloudCanDel()){
                droppedOnce=true;
                return dropOther(b,!force).then(function(cnt){
                  droppedSlots=cnt||0;
                  if(cnt) CLOUD_MSG='已腾出其它存档位的云端副本（本机存档不受影响）';
                  return step();
                });
              }
              /* 三份加起来确实超了：别每 2.5 分钟重试一遍（每次都要读清单、
                 打包、扫垃圾，白烧频控额度）。十分钟后再看一次。 */
              cloudCoolAt=now()+600000;
              return r;
            }
            var msg=(r&&(r.err||r.msg))||CLOUD_MSG||'未知错误';
            /* 配额 / 键数用尽：一次都不要再盲写。先回收（含扫孤儿代），
               回收完仍然报满就直接给结论 —— 以前这里走的是「重试两次」，
               而每重试一次都会再多写十几个分片，玩家越点越满，最后
               128 个键全成孤儿，永远传不上去。 */
            if(isQuota(msg)){
              if(!reclaimed&&cloudCanDel()){
                reclaimed=true;
                return reclaimSpace(slot,head,true).then(function(sv){
                  sweptGens+=(sv&&sv.gens)||0;
                  if(sv&&sv.rest) sweptRest=sv.rest;
                  if(!sv||!sv.gens) sweptRest=1;      /* 没清出东西：别假装还有救 */
                  if(sv&&sv.gens) CLOUD_MSG='已回收 '+sv.gens+' 代云端历史分片';
                  return step();
                });
              }
              /* 没有删除接口、或删完仍然满：改成覆盖一个**已存在**的旧代。
                 写入已存在的键不会新增条目，这是这类客户端唯一能自救的路。
                 候选按「代号从小到大」试：早期代通常是写满的（池子填满前
                 每一代都是完整写下来的），最后一代常常只有半截片。 */
              if(!reuseCand&&hasCloud()){
                return probeLiveGens(slot,head,GEN_SCAN).then(function(gens){
                  var liveG=(head&&typeof head.g==='number')?head.g:null;
                  reuseCand=gens.filter(function(x){ return x!==liveG; })
                    .sort(function(a2,b2){ return a2-b2; });
                  if(!reuseCand.length) return fail(msg);
                  reuseIdx=0; reuseGen=reuseCand[0];
                  CLOUD_MSG='改为覆盖云端第 '+reuseGen+' 代的旧分片';
                  return step();
                },function(){ return fail(msg); });
              }
              if(reuseCand&&reuseIdx+1<reuseCand.length){
                reuseIdx++;
                reuseGen=reuseCand[reuseIdx];
                CLOUD_MSG='改为覆盖云端第 '+reuseGen+' 代的旧分片';
                return step();
              }
              return fail(msg);
            }
            attempt++;
            if(attempt>2) return fail(msg);
            /* 权限/参数类错误重试也没用，直接给结论；其余（网络抖动、超时、
               回读校验、读己之写延迟）都值得再试一次。 */
            if(PERMANENT.test(msg)) return fail(msg);
            return new Promise(function(res){ setTimeout(res,400); }).then(step);
          },retryOrFail);
        },retryOrFail);
      },retryOrFail);
    }
    return step();
  }

  /* ---------- 云端空间清理 ----------
     「云存档内存不足」的另一半原因：换代留下的旧数据片、以及早期版本
     按「字符」切片留下的 apsave3_x_p0..p55（56 片/槽）会一直占着
     128 个 key 的配额，新档反而没地方写。云端没有「列键」接口，
     但键名规则是我们自己定的，按规则删是安全的（删不存在的键不影响结果）。

     v4.1.0 重要修正：以前连三个存档位的**清单**一起删，玩家点一下
     「清理云端旧数据」，云端的三份存档就全没了 —— 这正是很多人说的
     「一同步/一清理，老云端存档就消失」。现在只删**确认是垃圾的键**：
       · 非当前代的旧分片
       · 早期没有代的老格式分片（且当前清单不指向它）
       · 当前代里超出清单长度 n 的尾部碎片
     清单一个都不碰，清完云端该读的还是能读。 */
  function cloudPurge(){
    if(!hasCloud()) return Promise.resolve({ok:false,msg:'当前环境没有云存储接口'});
    if(!cloudCanDel()) return Promise.resolve({ok:false,msg:'这个客户端不支持删除云端数据，只能覆盖上传'});
    var cur=(G()&&G().slot)||1;
    return Promise.all([partBudget(cur),readHead(cur)]).then(function(arr){
      var b=arr[0], curHead=arr[1];
      var heads={}, orphanSlots=[];
      for(var sk=1;sk<=SLOTS;sk++) heads[sk]=(b.heads&&b.heads[sk])||null;
      heads[cur]=curHead||heads[cur];   /* 当前槽的清单要单独读（以最新为准） */
      var keys=[];
      for(var s=1;s<=SLOTS;s++){
        var h=heads[s];
        /* 没有清单的槽：以前直接跳过，于是「清单丢了、键还占着」的现场
           （玩家截图里的 121/128 + 307037）根本清不掉。现在交给孤儿扫描。 */
        if(!h){ orphanSlots.push(s); continue; }
        var liveG=(typeof h.g==='number')?h.g:null;
        var liveN=(+h.n)||0;
        /* 历史代：只看当前代前后各几代 —— 代是递增的，玩家同步几百次后
           liveG 会很大，从 0 扫到 liveG 会发出上万次删除请求（烧频控额度）。 */
        if(typeof liveG==='number'){
          var gFrom=Math.max(0,liveG-4);
          for(var g=gFrom;g<=liveG+3;g++){
            if(g===liveG) continue;
            for(var i=0;i<HARD_MAX;i++) keys.push(chunkKey(s,g,i));
          }
        }
        /* 老格式：只有当前清单不是老格式时才一定是垃圾 */
        var legacyLive=!!(liveN>0&&typeof h.g!=='number');
        if(!legacyLive){
          /* 老格式最多到 56 片（早期按字符切的版本），不必扫到 HARD_MAX */
          for(var i2=0;i2<56;i2++) keys.push(chunkKey(s,null,i2));
        }
        /* 当前代尾部的碎片（清单只认前 n 片） */
        if(liveN>0&&liveN<HARD_MAX){
          for(var i3=liveN;i3<HARD_MAX;i3++) keys.push(chunkKey(s,liveG,i3));
        }
      }
      var chain=Promise.resolve(), okAll=true, done=0;
      for(var b0=0;b0<keys.length;b0+=40){
        (function(slice){
          chain=chain.then(function(){
            if(!okAll) return;
            return Toy.cloudDel(slice).then(function(r){
              if(r&&r.ok) done+=slice.length;
              else okAll=false;
            },function(){ okAll=false; });
          });
        })(keys.slice(b0,b0+40));
      }
      return chain.then(function(){
        /* 清单已丢的机位：按「每代只探 p0」把真实存在的代找出来整代删掉。
           这些键没有任何清单指向，本来就拼不出可读存档，删掉不损失内容。 */
        var sweeps=[];
        orphanSlots.forEach(function(s4){
          sweeps.push(sweepOrphans(s4,null,{scan:GEN_SCAN}).then(function(r){
            if(r&&r.keys){ done+=r.keys; okAll=okAll&&r.ok!==false; }
            return r;
          }));
        });
        return sweeps.reduce(function(pr,fn){ return pr.then(fn); },Promise.resolve());
      }).then(function(){
        for(var s3=1;s3<=SLOTS;s3++){ setGc(s3,[]); }
        lastCloudAt=0;
        return okAll
          ? {ok:true,cnt:done,msg:'已清理云端历史分片（共 '+done+' 个键名），现有存档不受影响'}
          : {ok:false,cnt:done,msg:'清理到一半被限流中断，稍后再点一次'};
      },function(e){
        return {ok:false,msg:'清理失败：'+((e&&(e.type||e.message))||'未知错误')};
      });
    });
  }

  /* 诊断用：真实探一遍云端被我们的命名规则占了多少键。
     只探每代 p0（1 键/代），成本 ≈ 代数/24 次读请求。
     parts 是「抽样下界」：每代最多数 32 片，够玩家判断量级。 */
  function cloudProbeUsage(slot,deep){
    if(!hasCloud()) return Promise.resolve(null);
    var g=G();
    slot=+slot||(g&&g.slot)||1;
    return readHead(slot).then(function(head){
      return probeLiveGens(slot,head,deep?GEN_SCAN_DEEP:GEN_SCAN).then(function(gens){
        var live=(head&&typeof head.g==='number')?head.g:null;
        var parts=0, chain=Promise.resolve();
        gens.forEach(function(gn){
          chain=chain.then(function(){
            var ks=[];
            for(var i=0;i<Math.min(HARD_MAX,32);i++) ks.push(chunkKey(slot,gn,i));
            return Toy.cloudGet(ks).then(function(r){
              if(!r) return;
              for(var j=0;j<ks.length;j++) if(typeof r[ks[j]]==='string') parts++;
            },function(){});
          });
        });
        return chain.then(function(){
          return {slot:slot,gens:gens.length,genList:gens,parts:parts,
            live:live,hasHead:!!head,headN:head?(+head.n||0):0,
            orphanGens:gens.filter(function(x){ return live===null||x!==live; }).length};
        });
      });
    },function(){ return null; });
  }

  /* 深度修复：把三个机位里「清单没指向」的整代分片全部扫掉。
     deep=true 时扫描窗口放到 256 代（请求更多，只在明确救火时用）。
     v5.0.0 修复：以前每个机位只扫一轮，受 SWEEP_BUDGET 预算限制，
     128 键全被孤儿占满（11 代 × 11 片）时一轮只能删 8 代、剩 3 代，
     玩家点完「深度修复」发现还报 307037，体感就是「点了没反应」。
     现在改成**循环清扫直到没有残留**（预算放宽到覆盖整片 256 代），
     点一次就彻底清干净。 */
  function cloudDeepRepair(deep){
    if(!hasCloud()) return Promise.resolve({ok:false,msg:'当前环境没有云存储接口'});
    if(!cloudCanDel()) return Promise.resolve({ok:false,msg:'这个客户端不支持删除云端数据，只能覆盖上传'});
    var total=0, gens=0, allOk=true, round=0, MAX_ROUND=6;
    var scan=deep?GEN_SCAN_DEEP:GEN_SCAN;
    /* 深度修复：预算放宽到「整片扫描窗口 × 每代 64 片」，一轮即可覆盖 256 代 */
    var bigBudget=scan*64;
    function sweepAll(){
      round++;
      var s=0, restTotal=0;
      function next(){
        s++;
        if(s>SLOTS){
          /* 有残留且没到上限 → 再来一轮，直到清干净 */
          if(restTotal>0&&round<MAX_ROUND) return sweepAll();
          return Promise.resolve({ok:allOk,keys:total,gens:gens,rest:restTotal,
            msg: gens?('已清理 '+gens+' 代云端历史分片'+
                  (restTotal?('，仍有 '+restTotal+' 代未清完（可能遇到限流）'):'')+
                  '；云端键池已腾出空间')
              : '没有找到可清理的历史分片。如果仍报「条目数已达上限」，把「云端检测」那张表发给作者'});
        }
        return readHead(s).then(function(h){
          /* 老格式分片（chunkKey(s,null,i)）：清单全丢时它们一定是垃圾。
             这里在扫孤儿代之外，把老格式也一并清掉 —— 否则「深度修复」删完
             有代号的孤儿，还剩一堆老格式 _p{i} 占着键，玩家看到还报 307037
             又会以为没反应。 */
          var legacyKeys=[];
          if(!h){ for(var li=0;li<56;li++) legacyKeys.push(chunkKey(s,null,li)); }
          var legacyP=(legacyKeys.length&&cloudCanDel())
            ? Toy.cloudDel(legacyKeys).then(function(r){
                if(r&&r.ok) total+=legacyKeys.length;
                else if(r) allOk=false;
                return r;
              },function(){ allOk=false; })
            : Promise.resolve(null);
          return legacyP.then(function(){
            return sweepOrphans(s,h,{scan:scan,budget:bigBudget}).then(function(r){
              if(r){
                total+=r.keys||0; gens+=r.gens||0; restTotal+=r.rest||0;
                if(r.ok===false) allOk=false;
              }
              return next();
            },function(){ return next(); });
          });
        },function(){ return next(); });
      }
      return next();
    }
    return sweepAll();
  }

  /* 供检测弹窗 / 云存档面板显示：这份存档要几片、池里还剩多少。
     v4.1.1：同时给出「三档共用」的池子情况，玩家能自己判断是哪个存档位占得太多。 */
  function cloudInfo(slot){
    var g=G();
    if(!g) return Promise.resolve({parts:0,bytes:0,max:CHUNK,codec:'-',trim:0});
    slot=slot||g.slot;
    return readHead(slot).then(function(head){
      return partBudget(slot,head).then(function(b){
        var base={cap:b.capDual,capDual:b.capDual,free:b.free,other:b.other,
          otherHeads:b.otherHeads,selfN:b.selfN,used:b.used,hard:HARD_MAX,keys:KEY_CAP,
          hasHead:!!head,quotaWarn:(now()-lastQuotaAt<1800e3)};
        return planCloud(g,b.capDual).then(function(p){
          if(!p){
            base.parts=0;base.bytes=0;base.max=CHUNK;base.codec='-';base.trim=0;
            return base;
          }
          base.parts=p.parts.length;base.bytes=byteLen(p.bd.s);base.max=CHUNK;
          base.codec=p.bd.b===2?'deflate':(p.bd.b===1?'lzw':'raw');
          base.trim=p.lv;base.over=!!p.over;
          return base;
        });
      });
    });
  }

  /* 按清单读一代数据片并解包。返回存档对象或 null */
  function pullGen(slot,head,gen){
    if(!head||typeof head.n!=='number'||head.n<=0) return Promise.resolve(null);
    var keys=[];
    for(var i=0;i<head.n;i++) keys.push(chunkKey(slot,gen,i));
    var got={}, chain=Promise.resolve(), BATCH=6;
    for(var b=0;b<keys.length;b+=BATCH){
      (function(kk){
        chain=chain.then(function(){
          return Toy.cloudGet(kk).then(function(r2){
            if(!r2) throw new Error('read-empty');
            kk.forEach(function(k3){ if(typeof r2[k3]==='string') got[k3]=r2[k3]; });
          },function(){ throw new Error('read-fail'); });
        });
      })(keys.slice(b,b+BATCH));
    }
    return chain.then(function(){
      var s='';
      for(var j=0;j<head.n;j++){
        var part=got[chunkKey(slot,gen,j)];
        if(typeof part!=='string') return null;
        s+=part;
      }
      if(typeof head.len==='number'&&s.length!==head.len) return null;
      if(typeof head.h==='number'&&sum(s)!==head.h) return null;
      /* b: 0 原文 / 1 LZW / 2 原生 deflate（v4.0.1 起默认） */
      return unpackCloud(head.b,s);
    }).then(function(wrap){
      if(!wrap||!wrap.data||!wrap.data.airline) return null;
      return wrap.data;
    }).catch(function(){ return null; });
  }

  /* 读某存档位的云端副本：{data,ts,legacy}
     v4.1.0：当前代读不回来（平台偶发丢片 / 上传中断）时，退回清单里的 bk
     ——上一代完整存档。以前这种情况直接返回 null，玩家看到的就是
     「云端存档没了」，于是以为自动同步清掉了老档。 */
  function cloudPull(slot){
    if(!hasCloud()) return Promise.resolve(null);
    slot=+slot;
    return Toy.cloudGet([cloudKey(slot)]).then(function(res){
      var raw=res&&res[cloudKey(slot)];
      if(!raw) return null;
      var head=null;
      try{ head=JSON.parse(raw); }catch(e){ return null; }

      /* 旧格式：直接就是 {sv,ts,slot,data} */
      if(head&&head.data&&head.data.airline){
        return {data:head.data,ts:head.ts||0,legacy:true};
      }
      if(!head||typeof head.n!=='number') return null;

      var gen=(typeof head.g==='number')?head.g:null;
      return pullGen(slot,head,gen).then(function(data){
        if(data) return {data:data,ts:head.ts||0,legacy:false};
        var bk=head.bk;
        if(!bk||typeof bk.n!=='number'||!bk.n) return null;
        return pullGen(slot,bk,(typeof bk.g==='number'?bk.g:null)).then(function(d2){
          if(!d2) return null;
          return {data:d2,ts:head.ts||0,legacy:false,fromBackup:true};
        });
      });
    },function(){ return null; });
  }

  /* 把云端存档落到本地（会保留现有主存档进备份） */
  function cloudRestore(slot,cloudData){
    if(!cloudData) return {ok:false,msg:'没有云端数据'};
    cloudData.updatedAt=cloudData.updatedAt||now();
    var meta={
      name:cloudData.airline&&cloudData.airline.name,
      code:cloudData.airline&&cloudData.airline.code,
      hq:cloudData.airline&&cloudData.airline.hq,
      livery:cloudData.airline&&cloudData.airline.livery,
      cash:cloudData.cash,day:Math.floor((cloudData.hour||0)/24)+1,
      fleet:(cloudData.fleet||[]).length,routes:(cloudData.routes||[]).length,
      updatedAt:now(),rep:cloudData.rep
    };
    return write(slot,cloudData,meta);
  }

  /* 启动探测：哪些存档位只有云端有 */
  function probeCloud(){
    if(!hasCloud()) return Promise.resolve([]);
    var keys=[];
    for(var s=1;s<=SLOTS;s++) keys.push(cloudKey(s));
    return Toy.cloudGet(keys).then(function(res){
      if(!res) return [];
      var out=[];
      for(var s=1;s<=SLOTS;s++){
        var raw=res[cloudKey(s)];
        if(!raw) continue;
        var w=null;
        try{ w=JSON.parse(raw); }catch(e){ continue; }
        if(!w) continue;
        var m=w.m||{};
        var name=m.n||(w.data&&w.data.airline&&w.data.airline.name)||'';
        if(!name&&!w.data) continue;      /* 老格式读不到名字就跳过 */
        out.push({slot:s,ts:w.ts||0,name:name,
          day:m.d||(w.data?Math.floor(((w.data.hour)||0)/24)+1:1),
          cash:m.w||(w.data&&w.data.cash)||0,
          parts:w.n||1,size:w.len||0,
          hasLocal:!!parse(U.store.get(kMain(s),null))});
      }
      return out;
    },function(){return [];});
  }

  function stats(){
    var out={lastLocal:0,lastCloud:0};
    for(var s=1;s<=SLOTS;s++){
      out.lastLocal=Math.max(out.lastLocal,localStamp(s));
      out.lastCloud=Math.max(out.lastCloud,cloudStamp(s));
    }
    return out;
  }

  /* 自动存档节流：主循环每 45s 调一次；云端 2.5 分钟一次。
     注意这里传 force=false —— 自动同步必须走「防覆盖保护」，
     否则玩家重开新档会把云端几十天的老档盖掉。
     v4.1.0：一律返回 Promise，让调用方能拿到失败原因并弹提示 ——
     以前失败结果被丢掉，玩家完全不知道云端一直没传上去。 */
  function auto(force){
    var g=G();
    if(!g) return Promise.resolve({ok:false,skip:'nogame'});
    if(!hasCloud()) return Promise.resolve({ok:false,skip:'nocloud'});
    if(now()<cloudNextAt) return Promise.resolve({ok:false,skip:'rate',msg:'云端限流中'});
    var ix=index(),cts=(ix[g.slot]&&ix[g.slot].cloudTs)||0;
    if(force){
      /* 手动/兜底触发：绕过节流，但仍然走防覆盖保护（force=false 的那条路） */
      return cloudPush(g.slot,false);
    }
    if(now()-lastCloudAt>autoCloudMs && now()-cts>autoCloudMs) return cloudPush(g.slot,false);
    return Promise.resolve({ok:false,skip:'throttle'});
  }

  /* 云端提示文案：把技术错误翻译成玩家看得懂的一句话 */
  function cloudHint(r){
    if(!r) return '云端同步失败';
    if(r.skip) return '';
    if(r.ok) return '';
    if(r.tooBig) return '这份存档需要 '+(r.parts||0)+' 片（'+Math.round((r.bytes||0)/1024)+'KB），'+
      '三档合计只剩 '+(r.soft||0)+' 片可用；到另外两个机位精简一次历史数据，'+
      '或在云存档面板手动上传（可腾出本机已备份的副本）';
    if(r.rate) return '云端频控中，稍后自动重试';
    if(r.blocked) return '云端有更靠前的存档，已跳过自动覆盖';
    if(r.quota) return '云端配额已满，请到「云存档」清理一次';
    return (r.msg||'云端同步失败');
  }

  window.Save={
    SV:SV,SLOTS:SLOTS,autoLocalMs:autoLocalMs,autoCloudMs:autoCloudMs,
    migrate:migrate,read:read,write:write,remove:remove,list:list,
    mirrorRestore:mirrorRestore,salvage:salvage,restoreItem:restoreItem,touchSave:touchSave,selfCheck:selfCheck,
    index:index,localStamp:localStamp,cloudStamp:cloudStamp,
    hasCloud:hasCloud,cloudPush:cloudPush,cloudPull:cloudPull,cloudRestore:cloudRestore,
    cloudPurge:cloudPurge,cloudInfo:cloudInfo,probeCloud:probeCloud,stats:stats,auto:auto,storageInfo:storageInfo,
    cloudProbeUsage:cloudProbeUsage,cloudDeepRepair:cloudDeepRepair,sweepOrphans:sweepOrphans,
    isQuota:isQuota,
    cloudKey:cloudKey,cloudHint:cloudHint,cloudMsg:function(){return CLOUD_MSG;},
    /* 诊断/自检用：跳过节流直接跑一次上传（force 语义与正常一致）。 */
    _pushNow:cloudPushNow,
    compact:compact
  };
})();
