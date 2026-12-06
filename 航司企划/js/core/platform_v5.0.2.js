/* ============================================================
   B 站 Toy 平台桥接
   1) 真实关注检测：toy.getAuthorRelation()
   2) 全服排行榜：submitScore / getRankList / getMyRank（异步"多人"）
   3) UP 主名片：getAuthorProfile()（真名 / 头像 / 签名）
   4) 云存档：getCloudStorage / setCloudStorage
   5) 不在 Toy 容器内时优雅降级为本地演练模式，不锁死任何内容
   平台 FAQ：必须保留不关注也能玩的内容 —— 1 号存档位 + 常规机型始终开放

   ——— 关于 SDK 的加载（对照官方 runtime toy-sdk.js / toy-host.js）———
   · toy-host.js 是「宿主侧」，跑在 B 站页面里，负责把 window.__TOY_META__
     和 RPC 服务挂上；它不会给你 window.toy。
   · toy-sdk.js 是「页面侧」，必须由作品自己引入才会挂 window.toy。
     本文件用 loadSDK() 按需注入（见下），只在检测到容器迹象时才拉。
   · 是否在容器里，不能用「有没有 window.toy」判断（SDK 端外也能加载），
     也不能只看 __TOY_META__：跨域 iframe 模式下 meta 不在本页，toy_id
     是握手时由宿主回传的。这里改为「握手就绪 + 真实接口能应答」双条件。
   ============================================================ */
(function(){
  var P={};
  var AUTHOR_MID='3546821664180423';

  // 关系检测结果缓存。relation: unknown|ok|unauthorized|denied|unsupported|error
  var S={
    nickname:'',avatar:'',openId:'',isFollowing:false,isAuthor:false,isCharging:false,isOldFan:false,
    selfMid:'',relation:'unknown',profileOk:false,raw:null
  };
  // UP 主名片（作者本人），用于关注弹窗，避免写死一个假账号
  // 注意：mid 必须留空。这张名片所有玩家都能拉到，若默认填成 AUTHOR_MID，
  // 任何 "作者身份判定" 都会恒真（曾导致所有人都能进作者控制台）。
  var A={name:'',face:'',sign:'',fans:0,mid:'',ok:false};

  P.mode='web';       // 'toy' | 'web'
  P.online=false;     // 在容器内且拿到了可用结果
  P.ready=false;
  P.reason='';        // 降级原因：'no-meta' | 'no-sdk' | 'no-host' | 'probe-fail'
  P.info=S;
  P.author=A;
  P.AUTHOR_MID=AUTHOR_MID;

  // 保留平台 SDK 命名空间，避免被下面的 window.Toy 覆盖后别人还用不到
  try{ if(window.Toy&&window.Toy.toy) window.__toySDK=window.Toy; }catch(e){}

  function toy(){ return (typeof window!=='undefined')?window.toy:null; }
  function metaId(){ var m=window.__TOY_META__; return (m&&m.toy_id)?String(m.toy_id):''; }
  // toy_id 有两个来源：本页 meta（同源注入）或握手时宿主回传
  function toyId(){
    var id=metaId(); if(id) return id;
    var t=toy();
    try{ if(t&&typeof t.getToyId==='function'){ var v=t.getToyId(); if(v) return String(v); } }catch(e){}
    return '';
  }
  function inFrame(){ try{ return window.self!==window.top; }catch(e){ return true; } }
  function hostAlive(){ return !!(window.toyHost&&typeof window.toyHost.mountToyHost==='function'); }
  function sdkReady(){ var t=toy(); if(!t) return false; try{ return (typeof t.isReady==='function')?!!t.isReady():true; }catch(e){ return false; } }
  /* 值不值得等 SDK：同源 meta / 宿主桥 / 已在 iframe 里 */
  function signal(){ return !!(metaId()||hostAlive()||(toy()&&sdkReady())||(toy()&&inFrame())); }

  function emit(){
    try{if(window.State&&State.emit)State.emit('toy');}catch(e){}
    try{window.dispatchEvent(new CustomEvent('toy:change'));}catch(e){}
  }

  function withTimeout(p,ms,fallback){
    var t=new Promise(function(res){setTimeout(function(){res(fallback);},ms);});
    return Promise.race([Promise.resolve(p),t]);
  }

  function errType(e){
    var t=(e&&(e.type||e.name))||'';
    if(t==='not_logged_in') return 'unauthorized';
    if(t==='user_denied'||t==='denied'||t==='NotAllowedError'||t==='BusinessDenied') return 'denied';
    if(t==='unsupported') return 'unsupported';
    if(typeof (e&&e.message)==='string'&&e.message.indexOf('toy id not available on host')>=0) return 'unsupported';
    return 'error';
  }

  /* 宽容地读一个布尔量：兼容 true/1/"1"，字段名有多个历史写法 */
  function pickBool(obj,keys){
    if(!obj||typeof obj!=='object') return null;
    for(var i=0;i<keys.length;i++){
      var v=obj[keys[i]];
      if(v===true||v===1) return true;
      if(v===false||v===0) return false;
      if(typeof v==='string'&&(v==='1'||v==='true')) return true;
      if(typeof v==='string'&&(v==='0'||v==='false')) return false;
    }
    return null;
  }
  // 官方字段名：isFollowing / isAuthor / isOldFan / hasFanMedal / isCharging
  var K_FOLLOW=['isFollowing','followed','isFollowed','is_followed','is_following','following',
    'attent','isAttent','is_attent','isFan','is_fan','fan','isFriend','is_friend'];
  var K_AUTHOR=['isAuthor','is_author','isUp','is_up','isUpOwner','is_up_owner'];
  var K_OLD=['isOldFan','is_old_fan','oldFan','old_fan'];
  var K_CHARGE=['isCharging','is_charging','charging','isCharged','is_charged'];

  /* 关系返回体：可能是 {status,data:{...}} / {status:'ok',followed:true} / {ok,data} */
  function parseRelation(r){
    if(!r||typeof r!=='object'){ S.relation='error'; return; }
    S.raw=r;
    try{ console.log('[toy] getAuthorRelation →',r); }catch(e){}

    var st=r.status||(r.data&&r.data.status)||'';
    if(st&&st!=='ok'&&st!=='partial'){
      S.relation=(st==='unauthorized')?'unauthorized':(st==='denied')?'denied':
        (st==='unsupported')?'unsupported':'error';
      return;
    }

    // 往下剥一层又一层 data，直到找到布尔字段
    var payload=r;
    var f=pickBool(payload,K_FOLLOW);
    var guard=0;
    while(f===null&&payload.data&&typeof payload.data==='object'&&guard++<3){
      payload=payload.data;
      f=pickBool(payload,K_FOLLOW);
    }
    if(f===null){
      // 只给了粉丝勋章 / 老粉标记时，按"已关注"处理
      var medal=payload.fanMedal||payload.medal||payload.medal_info;
      if(medal&&(medal.enabled===true||+medal.level>0||+medal.medal_level>0)) f=true;
    }
    if(f===null){
      // 明确 ok 但读不到布尔字段：宁可退回本地开关，也不要误锁玩家内容
      S.relation='unknown';
      return;
    }
    S.isFollowing=!!f;
    var a=pickBool(payload,K_AUTHOR); S.isAuthor=(a===null)?false:a;
    /* 交叉校验：若能拿到「本人 mid」且不等于作者 mid，则一定不是作者。
       平台字段偶有同名冲突（isUp/isUpOwner）会误报 true，这里兜住。 */
    var sm=payload.mid||payload.uid||payload.selfMid||payload.up_mid||
           r.mid||r.uid;
    if(sm) S.selfMid=String(sm);
    if(S.isAuthor&&S.selfMid&&S.selfMid!==String(AUTHOR_MID)) S.isAuthor=false;
    var o=pickBool(payload,K_OLD);    S.isOldFan=(o===null)?false:o;
    var c=pickBool(payload,K_CHARGE); S.isCharging=(c===null)?false:c;
    S.relation='ok';
  }

  function parseUser(u){
    if(!u||typeof u!=='object') return;
    var src=(u.data&&typeof u.data==='object')?u.data:u;
    S.nickname=src.nickname||src.uname||src.name||S.nickname;
    S.avatar=src.avatar||src.face||S.avatar;
    /* 平台给的作品内唯一 id，用来在排行榜里认出"自己"、以及做同人判定 */
    var oid=src.toyOpenId||src.toy_open_id||src.openId||src.open_id||'';
    if(oid) S.openId=String(oid);
    if(S.nickname||S.avatar) S.profileOk=true;
  }

  function parseAuthor(p){
    if(!p||typeof p!=='object') return;
    var src=(p.data&&typeof p.data==='object')?p.data:p;
    if(src.status&&src.status!=='ok') return;
    if(src.data&&typeof src.data==='object') src=src.data;
    var name=src.nickname||src.uname||src.name||'';
    var face=src.avatar||src.face||'';
    if(!name&&!face) return;
    A.name=name||A.name;
    A.face=face||A.face;
    A.sign=src.sign||src.desc||src.signature||'';
    A.fans=+(src.follower||src.fans||0)||0;
    var mid=src.mid||src.uid||src.author_mid;
    if(mid) A.mid=String(mid);
    A.ok=true;
    try{ console.log('[toy] getAuthorProfile →',p); }catch(e){}
  }

  function pullRelation(){
    var t=toy();
    if(!t||typeof t.getAuthorRelation!=='function'){
      S.relation='unsupported'; return Promise.resolve();
    }
    var call;
    try{ call=t.getAuthorRelation(); }catch(e){ S.relation=errType(e); return Promise.resolve(); }
    return withTimeout(call,7000,null).then(function(r){
      if(r===null||r===undefined){ S.relation='error'; return; }
      parseRelation(r);
    }).catch(function(e){ S.relation=errType(e); });
  }

  function pullUser(){
    var t=toy();
    if(!t||typeof t.getUserProfile!=='function') return Promise.resolve();
    var call;
    try{ call=t.getUserProfile(); }catch(e){ return Promise.resolve(); }
    return withTimeout(call,7000,null).then(function(u){ if(u) parseUser(u); }).catch(function(){});
  }

  function pullAuthor(){
    var t=toy();
    if(!t||typeof t.getAuthorProfile!=='function') return Promise.resolve();
    var call;
    try{ call=t.getAuthorProfile(); }catch(e){ return Promise.resolve(); }
    return withTimeout(call,7000,null).then(function(p){ if(p) parseAuthor(p); }).catch(function(){});
  }

  /* 按需拉官方 SDK（window.toy 由它提供）。若平台已经注入过，直接用现成的。 */
  var sdkLoad=null;
  function loadSDK(){
    if(toy()) return Promise.resolve(true);
    if(sdkLoad) return sdkLoad;
    sdkLoad=new Promise(function(res){
      var s=document.createElement('script');
      s.src='https://s1.hdslb.com/bfs/seed/toy/app/sdk/toy-sdk.js';
      s.async=true;
      s.onload=function(){ res(!!toy()); };
      s.onerror=function(){ sdkLoad=null; res(false); };
      (document.head||document.documentElement).appendChild(s);
    });
    return sdkLoad;
  }

  /* 等 SDK 到位：toy-sdk.js 是 async 加载，可能晚于 platform.js 执行 */
  function waitSDK(ms){
    var start=Date.now();
    return new Promise(function(res){
      (function loop(){
        reclaim();
        if(toy()) return res(true);
        if(Date.now()-start>ms) return res(false);
        setTimeout(loop,100);
      })();
    });
  }

  /* 等与宿主的握手。跨域 iframe 模式下，toy_id 就是这一步由宿主回传的，
     本页没有 __TOY_META__ 也不代表"不在容器里"。 */
  function waitReady(ms){
    if(!toy()) return Promise.resolve(false);
    if(sdkReady()) return Promise.resolve(true);
    var start=Date.now();
    return new Promise(function(res){
      (function loop(){
        if(sdkReady()) return res(true);
        if(Date.now()-start>ms) return res(false);
        setTimeout(loop,80);
      })();
    });
  }

  /* SDK 的 UMD 会往全局挂一个 Toy 命名空间。若它先跑，会把我们的桥接顶掉，
     这里把 window.Toy 抢回来，SDK 收进 __toySDK 备查。 */
  function reclaim(){
    var g=window.Toy;
    if(!g||g===P) return;
    try{ window.__toySDK=g; }catch(e){}
    try{
      Object.defineProperty(window,'Toy',{
        configurable:true,enumerable:true,
        get:function(){return P;},
        set:function(v){ if(v&&v.toy) window.__toySDK=v; }
      });
    }catch(e){}
  }

  /* 判断"是否真的在容器里"：不看标志位，让接口自己回答。
     getAuthorProfile 不需要登录，是最干净的探针。 */
  function probe(ms){
    var t=toy();
    if(!t) return Promise.resolve(false);
    if(typeof t.getAuthorProfile==='function'){
      var call;
      try{ call=t.getAuthorProfile(); }catch(e){ return Promise.resolve(false); }
      return withTimeout(call,ms||9000,null).then(function(p){
        if(!p) return false;
        try{ parseAuthor(p); }catch(e){}
        var st=(p&&p.status)||'';
        // ok / partial = 通了；unauthorized / denied = 容器在，只是没登录或拒授权
        return st==='ok'||st==='partial'||st==='unauthorized'||st==='denied';
      }).catch(function(e){
        var ty=errType(e);
        return ty==='unauthorized'||ty==='denied';
      });
    }
    return Promise.resolve(!!toyId());
  }

  function settle(){
    P.online=(P.mode==='toy');
    P.ready=true;
    /* 进容器就把三连状态查一次，别等玩家点开通行证 */
    if(P.mode==='toy'&&P.hasTripleAPI()) P.checkTriple();
    emit();
    return P;
  }

  /* 从视频页三连回来（切回标签页 / 窗口重新获得焦点）自动重查，
     15 秒内不重复打接口，避免来回切换时刷请求。 */
  (function watchReturn(){
    var last=0;
    function kick(){
      if(!P.ready||P.mode!=='toy'||!P.hasTripleAPI()) return;
      if(Date.now()-last<15000) return;
      last=Date.now();
      P.checkTriple();
    }
    try{
      document.addEventListener('visibilitychange',function(){ if(!document.hidden) kick(); });
      window.addEventListener('focus',kick);
    }catch(e){}
  })();

  /* ---------- 初始化 ---------- */
  P.init=function(){
    if(P.mode==='toy'&&P.ready) return Promise.resolve(P);
    reclaim();
    // 强信号：本页有 meta / 有宿主桥 / 本身就在 iframe 里。
    // 三者都没有、连 SDK 影子都没有 → 端外，立刻本地演练，不空等。
    var strong=!!(metaId()||hostAlive()||inFrame());
    if(!strong&&!toy()){ P.mode='web'; P.reason='no-meta'; return Promise.resolve(settle()); }

    return loadSDK().then(function(){
      return waitSDK(strong?9000:2500);
    }).then(function(ok){
      if(!ok) return 'no-sdk';
      // 端外即使装了 SDK，isReady() 也可能返回 true（它只表示自身初始化完），
      // 所以弱信号下不看握手，直接用一个短超时的接口探针来判定。
      return (strong?waitReady(3500):Promise.resolve(false)).then(function(ready){
        if(strong&&!ready) return 'probe-fail';
        return probe(strong?9000:3000).then(function(linked){
          if(linked) return 'ok';
          // 个别环境 profile 不可用但 relation 通，再试一次
          return pullRelation().then(function(){
            var r=S.relation;
            return (r==='ok'||r==='unauthorized'||r==='denied')?'ok':(strong?'probe-fail':'no-host');
          });
        });
      });
    }).then(function(res){
      if(res!=='ok'){ P.mode='web'; P.reason=res; return settle(); }
      P.mode='toy'; P.reason='';
      var jobs=[pullRelation(),pullUser(),P.probeAbilities()];
      if(!A.ok) jobs.push(pullAuthor());
      return Promise.all(jobs).then(settle);
    });
  };

  /* 兜底重试：容器可能比我们的脚本晚很多才把 SDK / meta 准备好。
     端外（无 meta / 无宿主桥 / 非 iframe）不再空转。 */
  (function again(){
    var tries=0;
    function step(){
      tries++;
      if(tries>4) return;
      setTimeout(function(){
        if(P.mode==='toy') return;
        if(!(metaId()||hostAlive()||inFrame())) return step();
        P.init().then(step,step);
      },1200*tries);
    }
    step();
  })();

  P.refresh=function(){
    reclaim();
    if(P.mode!=='toy'){
      // 之前可能判成端外，但 SDK / 容器其实晚到，重新走一次初始化
      if(signal()||toy()) return P.init();
      P.ready=true; emit(); return Promise.resolve(P);
    }
    return Promise.all([pullRelation(),pullUser(),pullAuthor()]).then(settle);
  };

  /* ---------- 关注判定（同步读缓存，供渲染用） ---------- */
  P.uid=function(){ return S.openId||''; };
  P.nickname=function(){ return S.nickname||''; };
  P.avatar=function(){ return S.avatar||''; };
  P.followed=function(){
    /* 本地离线版：关注检测直接视为已完成 */
    if(S.isFollowing||S.isAuthor) return true;
    return true;
  };

  P.statusText=function(){
    /* 本地离线版：不连 B 站，全部权益按已解锁显示 */
    return '本地离线版 · 关注与三连检测已按已完成处理';
  };

  /* ---------- 三连（点赞 / 投币 / 收藏）真实检测 ----------
     toy.getVideoUserActions({videos:[{bvid}]}) → {status, items:[{bvid,aid,status,liked,coin,fav…}]}
     只校验登录态、不弹用户数据授权框，读的是「当前访问用户」对该视频的动作状态。
     判定：点赞 且 投币≥1 且 收藏，三者齐了才算三连。
     检测不可用（端外 / 未登录 / 老宿主没这个能力）时才退回本地演练标记，
     这样端外试玩不会被锁内容（平台 FAQ 要求）。 */
  P.BV=window.GAME_BVID||'BV11dy3zzE5g';
  /* 本地离线版：三连状态初始即为"已通过"，无需等待检测 */
  var TRIPLE={checked:true,ok:true,like:true,coin:2,fav:true,at:0,err:'',pending:false,raw:null};

  /* 老存档兼容：v3.1.0 时期靠本地「我已三连」标记的玩家，
     这里一次性转成「已验证」，不做追溯降权。 */
  try{
    if(U.store.get('sanlian',false)===true&&U.store.get('sanlianVerified',false)!==true){
      U.store.set('sanlianVerified',true);
      if(!U.store.get('sanlianAt',0)) U.store.set('sanlianAt',Date.now());
    }
  }catch(e){}

  function pickNum(o,keys){
    if(!o||typeof o!=='object') return 0;
    for(var i=0;i<keys.length;i++){
      var v=o[keys[i]];
      if(typeof v==='number'&&isFinite(v)) return v;
      if(typeof v==='string'&&v!==''&&isFinite(+v)) return +v;
      if(v===true) return 1;
    }
    return 0;
  }
  /* 官方字段名（对照 toy-sdk 类型定义 VideoUserActionItem）：
       liked?: boolean        是否已点赞
       coinCount?: number     已投币数
       favorited?: boolean    是否已收藏
     整体 status 可能是 ok / partial / unauthorized / denied / unsupported /
     author_mismatch / video_not_found，partial 表示部分项失败、其余仍有效。
     下面保留少量历史写法做兜底，但官方名永远排在第一位。 */
  var K_LIKE=['liked','like','has_like','is_like','isLiked','is_liked'];
  var K_COIN=['coinCount','coin_count','coinNum','coin','coins','multiply'];
  var K_FAV=['favorited','favoured','favored','faved','fav','favorite','has_fav','is_fav','isFav','collected'];

  function parseActions(r,bv){
    TRIPLE.checked=true; TRIPLE.err=''; TRIPLE.at=Date.now(); TRIPLE.raw=r;
    if(!r||typeof r!=='object'){ TRIPLE.err='no-response'; TRIPLE.ok=false; return TRIPLE; }
    var st=r.status||'';
    if(st&&st!=='ok'&&st!=='partial'){ TRIPLE.err=st; TRIPLE.ok=false; return TRIPLE; }
    var items=r.items||(r.data&&r.data.items)||[];
    var it=null;
    for(var i=0;i<items.length;i++){
      var x=items[i];
      if(!x) continue;
      if(x.bvid===bv||(x.ref&&x.ref.bvid===bv)){ it=x; break; }
    }
    if(!it) it=items[0]||null;
    if(!it){ TRIPLE.err='no-item'; TRIPLE.ok=false; return TRIPLE; }
    if(it.status&&it.status!=='ok'){ TRIPLE.err=it.status; TRIPLE.ok=false; return TRIPLE; }
    TRIPLE.like=pickBool(it,K_LIKE)===true;
    TRIPLE.coin=pickNum(it,K_COIN);
    TRIPLE.fav=pickBool(it,K_FAV)===true;
    TRIPLE.ok=!!(TRIPLE.like&&TRIPLE.coin>0&&TRIPLE.fav);
    try{
      console.log('[toy] videoUserActions →',JSON.stringify(r));
      /* 两个字段同时缺失 = 宿主版本对不上，留个明显提示，别让人一直以为"没投币" */
      var missCoin=K_COIN.every(function(k){return it[k]===undefined;});
      var missFav=K_FAV.every(function(k){return it[k]===undefined;});
      if(missCoin&&missFav) console.warn('[toy] 返回体里没有投币/收藏字段，实际 keys =',Object.keys(it));
    }catch(e){}
    if(TRIPLE.ok){
      U.store.set('sanlianVerified',true);
      U.store.set('sanlianAt',TRIPLE.at);
    }
    emit();
    return TRIPLE;
  }

  P.triple=function(){ return TRIPLE; };
  /* 把接口的英文状态码翻成人话，界面上直接显示 */
  P.tripleText=function(){
    var m={
      unauthorized:'B 站未登录，读不到三连状态',
      not_logged_in:'B 站未登录，读不到三连状态',
      denied:'你拒绝了数据授权，读不到三连状态',
      unsupported:'当前环境不支持三连检测（要在 B 站 App / 站内打开）',
      toy_context_unavailable:'不在 B 站容器内，无法检测',
      author_mismatch:'这条视频不在当前 UP 主名下，无法校验',
      video_not_found:'视频不存在或已下架',
      'no-item':'接口没返回这条视频的记录',
      'no-response':'接口没有响应（超时或网络异常）',
      'rate':'检测太频繁了（全站共享额度），等一分钟再试'
    };
    return m[TRIPLE.err]||('检测失败（'+(TRIPLE.err||'unknown')+'）');
  };
  P.hasTripleAPI=function(){
    var t=toy();
    return !!(t&&typeof t.getVideoUserActions==='function');
  };
  /* 官方推荐先问 isSupport 再调用：Web 端 / 老宿主会直接抛错。
     取不到 isSupport 或超时都按"支持"处理，让真实调用自己回答。 */
  function support(name){
    var t=toy();
    if(!t||typeof t.isSupport!=='function') return Promise.resolve(P.hasTripleAPI());
    try{
      return withTimeout(t.isSupport(name),3000,true)
        .then(function(v){ return v!==false; })
        .catch(function(){ return true; });
    }catch(e){ return Promise.resolve(true); }
  }
  /* 307044 = 全 Toy 共享额度的频控，撞上就别再立刻重试 */
  function errCodeOf(e){ return e&&(e.code||e.errno||e.errCode); }
  TRIPLE.coolUntil=0;
  P.checkTriple=function(bv){
    /* 本地离线版：不走 B 站接口，检测直接返回"已三连" */
    TRIPLE.checked=true; TRIPLE.err=''; TRIPLE.pending=false;
    TRIPLE.like=true; TRIPLE.coin=2; TRIPLE.fav=true;
    TRIPLE.ok=true; TRIPLE.at=Date.now();
    U.store.set('sanlianVerified',true);
    U.store.set('sanlianAt',TRIPLE.at);
    emit();
    return Promise.resolve(TRIPLE);
  };

  P.sanlian=function(){
    /* 本地离线版：三连检测一律视为已完成 */
    return true;
  };
  P.sanlianAt=function(){ return U.store.get('sanlianAt',0)||0; };
  /* 仅供端外演练 / 调试：容器内一律以接口结果为准 */
  P.setSanlian=function(v){
    if(v&&P.mode==='toy') return P.sanlian();
    U.store.set('sanlian',!!v);
    U.store.set('sanlianVerified',!!v);
    U.store.set('sanlianAt',v?Date.now():0);
    emit();
    return !!v;
  };
  /* 0 未关注 / 1 高级（关注）/ 2 至尊（关注 + 三连） */
  P.vipTier=function(){
    if(!P.followed()) return 0;
    return P.sanlian()?2:1;
  };
  P.tierName=function(){ return ['基础','高级','至尊'][P.vipTier()]; };
  P.openVideo=function(bv){
    var b=bv||P.BV;
    var t=toy();
    if(t&&typeof t.navigate==='function'){
      var p;
      try{ p=t.navigate({type:'video',id:b}); }catch(e){ p=null; }
      if(p&&typeof p.then==='function'){ p.catch(function(){}); return; }
      if(p===undefined) return;
    }
    try{ window.open('https://www.bilibili.com/video/'+b,'_blank','noopener'); }catch(e){}
  };

  /* ---------- 打开 UP 主主页（必须走平台 navigate，端外才用新窗口） ---------- */
  P.openAuthor=function(){
    var t=toy();
    var mid=A.mid||AUTHOR_MID;
    if(t&&typeof t.navigate==='function'){
      var p;
      try{ p=t.navigate({type:'space',id:mid}); }catch(e){ p=null; }
      if(p&&typeof p.then==='function'){
        p.catch(function(){ try{window.open('https://space.bilibili.com/'+mid,'_blank','noopener');}catch(e){} });
        return;
      }
      // 老版本 SDK 同步返回，成功时不必再开窗口
      if(p===undefined){ return; }
    }
    try{ window.open('https://space.bilibili.com/'+mid,'_blank','noopener'); }catch(e){}
  };

  /* ---------- 排行榜（Toy 唯一的"多人"能力，异步榜单） ---------- */
  P.hasRank=function(){
    var t=toy();
    return !!(P.mode==='toy'&&t&&typeof t.submitScore==='function');
  };

  // board: 1=落地评分 2=航司声望（服务端 1..5，只留历史最高）
  // extra：航司名 / 徽标 / 称号 / 航线等资料，平台若支持会随行返回（不支持则静默丢弃）
  P.submit=function(board,score,extra){
    var t=toy();
    if(!P.hasRank()) return Promise.resolve(false);
    var v=Math.max(-16777216,Math.min(16777215,Math.round(score||0)));
    var req={board:Math.min(5,Math.max(1,board||1)),score:v};
    if(extra&&typeof extra==='object'){
      try{ req.extra=extra; }catch(e){}
    }
    try{
      return withTimeout(t.submitScore(req),9000,null)
        .then(function(r){return !!r;}).catch(function(){return false;});
    }catch(e){ return Promise.resolve(false); }
  };

  function pickExtra(x){
    var ex=x.extra||x.ext||x.meta||x.data_extra||(x.data&&x.data.extra);
    if(typeof ex==='string'){
      try{ ex=JSON.parse(ex); }catch(e){ ex=null; }
    }
    return (ex&&typeof ex==='object')?ex:null;
  }

  function mapRow(x,i){
    var row={
      rank:+(x.rank||i+1),
      score:+(x.score||0),
      nickname:x.nickname||x.uname||x.name||'匿名机长',
      avatar:x.avatar||x.face||'',
      /* 官方榜单只回昵称/头像/分数；下面几项是兼容写法，真没有就是空 */
      airline:x.airline||x.airlineName||'',
      airCode:x.airCode||'',
      title:x.title||'',
      tone:x.tone||''
    };
    /* 平台行里可能带 mid / toyOpenId，拿它当稳定身份，认自己、认重复 */
    var oid=x.mid||x.uid||x.toyOpenId||x.toy_open_id||x.openId||'';
    if(oid) row.uid=String(oid);
    var ex=pickExtra(x);
    if(ex){
      /* 分数单位：4=万、6=百万（见 Social.submitProfile）。老数据没有 su，按万。 */
      if(ex.su!=null) row.unit=+ex.su||4;
      row.uid=ex.u||ex.uid||row.uid||'';
      row.airline=ex.a||ex.airline||row.airline||'';
      row.airCode=ex.c||ex.code||row.airCode||'';
      row.title=ex.ti||ex.title||row.title||'';
      row.tone=ex.tt||ex.tone||row.tone||'';
      if(ex.ta||ex.lg||ex.lc) row.mark={t:ex.ta||ex.tail||'#102A45',l:ex.lg||ex.logo||'wing',k:ex.lc||ex.logoColor||'#fff'};
      row.routes=ex.rs||ex.routes||null;
    }
    return row;
  }

  /* 榜单返回体在文档里是 { list:[...] }，但历史/预览环境也有 items / data.list 的写法 */
  function pickList(v){
    if(!v) return null;
    if(Array.isArray(v)) return v;
    if(Array.isArray(v.list)) return v.list;
    if(Array.isArray(v.items)) return v.items;
    if(v.data&&typeof v.data==='object') return pickList(v.data);
    return null;
  }

  P.rank=function(board,period,limit){
    var t=toy();
    if(!P.hasRank()) return Promise.resolve(null);
    var req={board:board||1,period:period||'week'};
    if(limit) req.limit=limit;
    try{
      return withTimeout(t.getRankList(req),9000,null).then(function(list){
        var arr=pickList(list);
        if(!arr) return null;
        return arr.map(mapRow);
      }).catch(function(){return null;});
    }catch(e){ return Promise.resolve(null); }
  };

  P.myRank=function(board,period){
    var t=toy();
    if(!P.hasRank()) return Promise.resolve(null);
    try{
      return withTimeout(t.getMyRank({board:board||1,period:period||'week'}),9000,null)
        .then(function(r){
          if(!r) return null;
          if(r.data&&typeof r.data==='object') r=r.data;
          return {ranked:!!r.ranked,rank:+(r.rank||0),score:+(r.score||0)};
        })
        .catch(function(){ return null; });
    }catch(e){ return Promise.resolve(null); }
  };

  /* ---------- 云存档（Toy 云存储，按「用户 + Toy」隔离，可跨设备） ---------- */
  /* 官方签名（对照 toy-sdk.js）：
       toy.getCloudStorage(keys:string[])            → {key: value}
       toy.setCloudStorage(items:plain object)       → undefined
       key 必须匹配 /^[a-zA-Z0-9_-]{1,128}$/ 且不能以 __ 开头，否则直接抛 invalid_param
     能力表：toy.getAbilities() → {abilities:[...]}，用来提前判断这台客户端支不支持 */
  var ABIL=null;
  var CLOUD_ERR='';

  function errText(e){
    if(!e) return 'unknown';
    var t=(e.type||e.name||'');
    var m=(typeof e.message==='string')?e.message:'';
    /* code 必须带上：307044 是全 Toy 共享频控，调用方要靠它做指数退避。
       以前只拼 type+message，307044 常常只出现在 code 里，退避逻辑永远不触发。 */
    var c=(e.code!=null&&e.code!=='')?('['+e.code+']'):'';
    return (t||'error')+c+(m?(' · '+m):'');
  }
  function hasMethod(n){ var t=toy(); return !!(t&&typeof t[n]==='function'); }

  P.abilities=function(){ return ABIL; };
  P.abilitiesText=function(){ return (ABIL&&ABIL.length)?ABIL.join('、'):'未取到'; };
  P.cloudErr=function(){ return CLOUD_ERR; };
  P.probeAbilities=function(){
    var t=toy();
    if(!t||typeof t.getAbilities!=='function') return Promise.resolve(null);
    try{
      return withTimeout(t.getAbilities(),6000,null).then(function(r){
        var a=r&&r.abilities;
        ABIL=Array.isArray(a)?a:null;
        return ABIL;
      }).catch(function(){ return null; });
    }catch(e){ return Promise.resolve(null); }
  };
  /* 能力表判定：
     - 没取到（null）→ 乐观放行，直接试一次，失败会带真实原因回来；
     - 取到 → 能力名可能带 "toy." 前缀（SDK 的 isSupport 两种都认），都匹配；
     - 空数组 [] → 视为"没取到有效内容"，同样乐观放行，避免误拦。 */
  function abilOk(n){
    if(!ABIL||!ABIL.length) return true;
    return ABIL.indexOf(n)>=0||ABIL.indexOf('toy.'+n)>=0;
  }

  /* 云存储是否可用。
     以前要求 mode==='toy' —— 而 mode 是靠 getAuthorProfile/getAuthorRelation
     这两个「资料接口」推断出来的：容器里只要资料接口超时或被拒，mode 就是 web，
     云存储明明能用也一律判成「不可用」，表现就是玩家在 B 站里点上传毫无反应。
     现在改成：只要有 toy 云存储方法，且（判定在容器内 OR 有容器信号 OR 能力表
     明确写了支持），就放行；真不可用时由真实调用的错误说话。 */
  P.hasCloud=function(){
    var t=toy();
    if(!t||typeof t.getCloudStorage!=='function'||typeof t.setCloudStorage!=='function') return false;
    if(P.mode==='toy') return true;
    if(!abilOk('getCloudStorage')||!abilOk('setCloudStorage')) return false;
    return !!(metaId()||hostAlive()||inFrame());
  };
  P.cloudGet=function(keys){
    var t=toy();
    if(!P.hasCloud()) return Promise.resolve(null);
    var call;
    try{ call=t.getCloudStorage(keys||[]); }
    catch(e){ CLOUD_ERR=errText(e); return Promise.resolve(null); }
    return withTimeout(call,15000,null).then(function(r){
      if(!r||typeof r!=='object'){ CLOUD_ERR=CLOUD_ERR||'timeout'; return null; }
      return r;
    }).catch(function(e){ CLOUD_ERR=errText(e); return null; });
  };
  /* 返回 {ok, err}；err 是平台给的真实类型/文案，直接给玩家看，别再糊成一句"不可用" */
  P.cloudSet=function(items){
    var t=toy();
    if(!P.hasCloud()) return Promise.resolve({ok:false,err:'当前客户端没有云存储接口'});
    if(items&&typeof items==='object'&&Object.keys(items).length&&!abilOk('setCloudStorage')){
      return Promise.resolve({ok:false,err:'客户端声明不支持写入云存储'});
    }
    var call;
    try{ call=t.setCloudStorage(items||{}); }catch(e){ return Promise.resolve({ok:false,err:errText(e)}); }
    return withTimeout(call,15000,null).then(function(r){
      if(r===null) return {ok:false,err:'写入超时（15 秒没有回应）'};
      return {ok:true};
    }).catch(function(e){ return {ok:false,err:errText(e)}; });
  };

  /* 删除云端键：分片上传换「代」之后，旧代的数据片必须删掉，
     否则 128 个 key 的配额几次同步就被垃圾占满了。
     平台没这个方法就返回 unsupported，调用方自己跳过清理。 */
  P.hasCloudDel=function(){
    var t=toy();
    /* 与 hasCloud 保持一致：只要 SDK 有 removeCloudStorage，且（判定在容器内 OR
       有容器信号 OR 能力表明确写了支持）就放行。绝不能卡在 P.mode==='toy' ——
       mode 靠资料接口推断，资料接口一超时 mode 就变 web，删除接口会被永久误判成
       「不支持」，表现就是「深度修复键池 / 清理云端旧数据点了没反应」，
       而读写却正常（hasCloud 已走宽松判断），于是键池永远清不掉、永远 307037。 */
    if(!t||typeof t.removeCloudStorage!=='function') return false;
    if(P.mode==='toy') return true;
    if(!abilOk('removeCloudStorage')) return false;
    return !!(metaId()||hostAlive()||inFrame());
  };
  P.cloudDel=function(keys){
    var t=toy();
    if(!P.hasCloudDel()) return Promise.resolve({ok:false,err:'unsupported'});
    if(!keys||!keys.length) return Promise.resolve({ok:true});
    if(!abilOk('removeCloudStorage')) return Promise.resolve({ok:false,err:'客户端声明不支持删除云存储'});
    var call;
    try{ call=t.removeCloudStorage(keys.slice(0,60)); }catch(e){ return Promise.resolve({ok:false,err:errText(e)}); }
    return withTimeout(call,15000,null).then(function(r){
      if(r===null) return {ok:false,err:'删除超时'};
      return {ok:true};
    }).catch(function(e){ return {ok:false,err:errText(e)}; });
  };

  /* ---------- 共享存储（全服玩家共用一份，用来贴"航司名片"） ----------
     toy.getSharedStorage(storageId, keys) / setSharedStorage(storageId, items)
     storageId 由创作中心创建，格式固定为 st_ + 16 位小写字母数字。 */
  P.hasShared=function(){
    return !!(P.mode==='toy'&&hasMethod('getSharedStorage')&&hasMethod('setSharedStorage'));
  };
  P.sharedGet=function(id,keys){
    var t=toy();
    if(!P.hasShared()||!id) return Promise.resolve(null);
    var call;
    try{ call=t.getSharedStorage(id,keys||[]); }
    catch(e){ return Promise.resolve(null); }
    return withTimeout(call,15000,null).then(function(r){
      return (r&&typeof r==='object')?r:null;
    }).catch(function(){ return null; });
  };
  P.sharedSet=function(id,items){
    var t=toy();
    if(!P.hasShared()||!id) return Promise.resolve({ok:false,err:'没有共享存储'});
    var call;
    try{ call=t.setSharedStorage(id,items||{}); }
    catch(e){ return Promise.resolve({ok:false,err:errText(e)}); }
    return withTimeout(call,15000,null).then(function(r){
      return (r===null)?{ok:false,err:'写入超时'}:{ok:true};
    }).catch(function(e){ return {ok:false,err:errText(e)}; });
  };

  /* ---------- 自检：控制台里输入 Toy.debug() 可看到原始返回 ---------- */
  P.debug=function(){
    return {mode:P.mode,online:P.online,ready:P.ready,reason:P.reason,
      sdk:!!toy(),sdkReady:sdkReady(),toyId:toyId(),metaId:metaId(),
      hostBridge:hostAlive(),inFrame:inFrame(),
      relation:S.relation,following:S.isFollowing,
      author:S.isAuthor,selfMid:S.selfMid,nickname:S.nickname,authorCard:A,rawRelation:S.raw};
  };

  /* 名字冲突处理：SDK 自己也会占用 window.Toy（它的命名空间对象），
     而我们全站用的是 window.Toy 这个桥接对象。这里用访问器把 SDK 的
     命名空间收进 __toySDK，window.Toy 始终是我们的桥接。 */
  try{
    Object.defineProperty(window,'Toy',{
      configurable:true,enumerable:true,
      get:function(){return P;},
      set:function(v){ if(v&&v.toy) window.__toySDK=v; }
    });
  }catch(e){ window.Toy=P; }
  // 全局便捷判定：所有"需关注"的内容统一走这里
  window.isFollowed=function(){return P.followed();};
})();
