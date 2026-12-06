/* ============================================================
   玩家资料层：身份 / 称号 / 作者工具 / 他航航线
   ------------------------------------------------------------
   身份：B 站内用平台昵称与头像；端外用本地昵称（可改）。
   称号：解锁成就 → 自动获得对应称号，可在「同业」页挑一个展示，
        会出现在排行榜、好友卡与地图他航线的悬停里。
   作者：作者（UP 主本人）可以把称号授予指定玩家、改称号样式，
        也可以封禁 / 解封。单机 + 异步联机的架构下，这些指令
        通过"指令码"落到玩家设备（对方粘贴即生效），作者端同时
        保留一份本地名单用于展示。
   ============================================================ */
(function(){
  var P={};

  /* ---------- 身份 ---------- */
  function uid(){
    var v=U.store.get('player_uid',null);
    if(!v){
      v='P'+Date.now().toString(36).toUpperCase()+Math.random().toString(36).slice(2,6).toUpperCase();
      U.store.set('player_uid',v);
    }
    return v;
  }
  P.uid=uid;

  function localNick(){
    return U.store.get('local_nick','')||'';
  }
  P.setLocalNick=function(n){ U.store.set('local_nick',String(n||'').slice(0,16)); };

  /* 平台（B 站）资料：昵称 / 头像 */
  function bili(){
    var s=(window.Toy&&Toy.info)||{};
    var name=s.nickname||'';
    var face=s.avatar||'';
    if(!name) name=localNick();
    return {name:name,face:face,ok:!!(name||face),mode:(window.Toy?Toy.mode:'web')};
  }
  P.bili=bili;

  P.name=function(){ return bili().name||'未署名机长'; };

  /* ---------- 称号 ---------- */
  var TITLES=[
    {id:'rookie', name:'初出茅庐', ach:'first',   tone:'plain',  desc:'完成第一次商业航班'},
    {id:'fleet10',name:'机队总管', ach:'ten',     tone:'silver', desc:'机队规模达到 10 架'},
    {id:'net10',  name:'网络编织者',ach:'route10', tone:'teal',   desc:'开通 10 条航线'},
    {id:'pax1m',  name:'百万承运人',ach:'pax1m',   tone:'gold',   desc:'累计运送 100 万名旅客'},
    {id:'ocean',  name:'越洋船长', ach:'long',    tone:'blue',   desc:'开通一条 8000km 以上航线'},
    {id:'tycoon', name:'资本巨鳄', ach:'rich',    tone:'gold',   desc:'净资产突破 10 亿'},
    {id:'stars',  name:'五星掌柜', ach:'rep80',   tone:'violet', desc:'声望达到 80'},
    {id:'cargo',  name:'货运大亨', ach:'cargo',   tone:'amber',  desc:'拥有 3 架以上货机'},
    {id:'soft',   name:'轻着陆',   ach:'soft',    tone:'ice',    desc:'手动降落接地率 ≤ 1.2 m/s'},
    {id:'net50',  name:'洲际网络', ach:'route50', tone:'teal',   desc:'开通 50 条航线'},
    {id:'fleet50',name:'半百机队', ach:'fleet50', tone:'silver', desc:'机队规模达到 50 架'}
  ];
  P.TITLES=TITLES;

  /* 作者可选的称号样式（授予时挑一个） */
  P.TONES=[
    {k:'gold',n:'鎏金'},{k:'flame',n:'燃焰'},{k:'violet',n:'星辉'},
    {k:'ice',n:'霜蓝'},{k:'jade',n:'翡翠'},{k:'crimson',n:'赤金'},{k:'royal',n:'深蓝'}
  ];
  P.toneClass=function(tone){ return 'tt-'+(tone||'plain'); };
  P.toneName=function(tone){
    var t=P.TONES.filter(function(x){return x.k===tone;})[0];
    if(t) return t.n;
    var m={plain:'素色',silver:'银灰',teal:'青碧',blue:'海蓝',amber:'琥珀',gold:'鎏金',violet:'星辉',ice:'霜蓝'};
    return m[tone]||'素色';
  };

  function G(){ return window.State?State.G:null; }

  /* 作者授予记录：{uid:{title,tone,ts}} */
  P.grants=function(){ return U.store.get('grants',{})||{}; };
  P.grantOf=function(id){ return P.grants()[id||P.uid()]||null; };
  function setGrant(id,g){
    var all=P.grants();
    if(g) all[id]=g; else delete all[id];
    U.store.set('grants',all);
  }
  P.setGrant=setGrant;

  /* 封禁名单：{uid:{ts,reason}} */
  P.bans=function(){ return U.store.get('bans',{})||{}; };
  P.banOf=function(id){ return P.bans()[id||P.uid()]||null; };
  function setBan(id,b){
    var all=P.bans();
    if(b) all[id]=b; else delete all[id];
    U.store.set('bans',all);
  }
  P.setBan=setBan;

  P.isBanned=function(){ return !!P.banOf(P.uid()); };

  /* ---------- 解锁 / 当前称号 ---------- */
  function unlockedList(g){
    g=g||G();
    if(!g) return [];
    var out=[];
    TITLES.forEach(function(t){
      if((g.achievements||[]).indexOf(t.ach)>=0) out.push(t);
    });
    return out;
  }
  P.unlocked=unlockedList;

  /* 当前展示的称号：作者授予优先，其次玩家自选，最后取已解锁里最新的一个 */
  P.current=function(g){
    g=g||G();
    if(!g) return null;
    var gr=P.grantOf(P.uid());
    if(gr&&gr.title) return {id:'granted',name:gr.title,tone:gr.tone||'gold',granted:true,desc:'作者授予'};
    var want=g.profile&&g.profile.title;
    if(want){
      var t=TITLES.filter(function(x){return x.id===want;})[0];
      if(t&&(g.achievements||[]).indexOf(t.ach)>=0) return t;
    }
    var un=unlockedList(g);
    return un.length?un[un.length-1]:null;
  };

  P.setTitle=function(id){
    var g=G(); if(!g) return {ok:false,msg:'没有进行中的游戏'};
    if(id){
      var t=TITLES.filter(function(x){return x.id===id;})[0];
      if(!t) return {ok:false,msg:'没有这个称号'};
      if((g.achievements||[]).indexOf(t.ach)<0) return {ok:false,msg:'还没解锁这个称号'};
    }
    g.profile=g.profile||{};
    g.profile.title=id||null;
    State.emit('profile');
    return {ok:true};
  };

  /* 新解锁称号提示（主循环里低频调用，不刷屏） */
  var seen={};
  P.watch=function(){
    var g=G(); if(!g) return;
    var key=(g.slot||1)+'|';
    var un=unlockedList(g);
    var n=un.length;
    if(seen[key]==null){ seen[key]=n; return; }
    if(n<seen[key]){ seen[key]=n; return; }   // 换存档 / 读档后重新对齐
    if(n>seen[key]){
      var fresh=un.slice(seen[key]);
      seen[key]=n;
      fresh.slice(-2).forEach(function(t){
        if(window.Toast) Toast.show('解锁称号',t.name,'gold');
      });
      State.emit('profile');
    }
  };

  /* ---------- 名片（给好友 / 榜单 / 地图用） ---------- */
  function topRoutes(g,n){
    var arr=(g.routes||[]).slice().sort(function(a,b){
      var ta=State.routeTotal(a.id),tb=State.routeTotal(b.id);
      return (tb.perDay||0)-(ta.perDay||0);
    }).slice(0,n||10);
    return arr.map(function(r){return r.from+'-'+r.to;});
  }

  P.card=function(){
    var g=G(); if(!g) return null;
    var lv=g.airline.livery||{};
    var b=bili();
    var t=P.current(g);
    return {
      v:3, uid:P.uid(),
      n:g.airline.name, c:g.airline.code, s:g.airline.callsign,
      t:lv.tail||'#102A45', l:lv.logo||'wing', k:lv.logoColor||'#FFFFFF',
      r:Math.round(g.rep), w:Math.round(State.netWorth()),
      f:g.fleet.length, rt:g.routes.length,
      p:Math.round(g.stats.pax), fl:g.stats.flights, d:State.day(),
      b:(g.stats.bestRate==null?0:+g.stats.bestRate),
      bn:b.name||'', bf:b.face||'',
      ti:t?t.name:'', tt:t?t.tone:'',
      rs:topRoutes(g,10),
      ts:Date.now()
    };
  };

  /* ---------- 他航航线（地图灰线） ---------- */
  P.otherRoutes=function(){
    var out=[];
    var seen={};
    function push(list,owner){
      (list||[]).forEach(function(x){
        var s=typeof x==='string'?x:(x.from+'-'+x.to);
        if(!s||s.indexOf('-')<0) return;
        var parts=s.split('-');
        if(parts.length!==2) return;
        if(!AIRPORT_BY_CODE[parts[0]]||!AIRPORT_BY_CODE[parts[1]]) return;
        var key=parts[0]<parts[1]?parts[0]+parts[1]:parts[1]+parts[0];
        if(seen[key]) return;
        seen[key]=1;
        out.push({from:parts[0],to:parts[1],owner:owner||''});
      });
    }
    try{
      if(window.Social){
        Social.list().forEach(function(f){ push(f.rs,f.n); });
        var cache=Social.rankCache?Social.rankCache():[];
        cache.forEach(function(r){ push(r.rs,r.airline||r.nickname); });
      }
    }catch(e){}
    /* v4.0：竞争 AI 航司的航线也画在「他航航线」层上 */
    try{
      if(window.Rivals){
        Rivals.all().forEach(function(rv){
          push(rv.routes.map(function(x){return {from:x.from,to:x.to};}), rv.name);
        });
      }
    }catch(e){}
    return out.slice(0,240);
  };

  /* ---------- 作者判定 ----------
     唯一可信来源：平台服务端的关系结论 getAuthorRelation().isAuthor。
     绝不能拿 getAuthorProfile() 返回的 mid 来判断 —— 那是「UP 主名片」，
     任何玩家都能拉到，mid 恒等于作者 mid。之前就是这么写错的，
     结果所有人 isAuthor() 都返回 true，作者控制台全员可进。
     端外（无平台）调试留后门：必须再输一次性口令才会打开。 */
  P.isAuthor=function(){
    if(window.Toy){
      var s=Toy.info||{};
      if(s.isAuthor===true) return true;
      /* 平台已给出明确结论且不是作者：直接否，不再看本地开关 */
      var r=s.relation;
      if(r==='ok'||r==='unauthorized'||r==='denied') return false;
    }
    /* 平台给不出结论（端外 / 未登录 / 接口异常）时才允许本地调试开关 */
    return U.store.get('dev_author',false)===true;
  };
  /* 端外解锁：输入口令才允许打开作者工具 */
  P.unlockDev=function(code){
    var k=String(code||'').replace(/[\s\-_]/g,'').toUpperCase();
    if(k!=='APDEV') return false;
    U.store.set('dev_author',true);
    return true;
  };
  P.lockDev=function(){ U.store.set('dev_author',false); };
  P.toggleDevAuthor=function(v){
    U.store.set('dev_author',!!v);
  };

  /* ---------- 指令码：授予 / 封禁 / 解封 ---------- */
  function enc(obj){
    try{
      return btoa(unescape(encodeURIComponent(JSON.stringify(obj))))
        .replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
    }catch(e){ return ''; }
  }
  function dec(str,prefix){
    str=String(str||'').trim().replace(/\s+/g,'');
    if(prefix&&str.indexOf(prefix)!==0) return null;
    var body=prefix?str.slice(prefix.length):str;
    try{
      body=body.replace(/-/g,'+').replace(/_/g,'/');
      while(body.length%4) body+='=';
      return JSON.parse(decodeURIComponent(escape(atob(body))));
    }catch(e){ return null; }
  }
  P.enc=enc; P.dec=dec;

  /* 目标玩家：允许 {uid,name,airline}，也允许直接传 uid 字符串 */
  function tinfo(t){
    if(!t) return {uid:'',name:'',airline:''};
    if(typeof t==='string') return {uid:t,name:'',airline:''};
    return {uid:t.uid||'',name:t.name||t.bn||'',airline:t.airline||t.n||''};
  }
  function matchMe(o){
    if(!o) return false;
    var me=P.uid();
    if(o.u&&o.u===me) return true;
    var myName=(P.name()||'');
    var g=G();
    var myAir=g&&g.airline?g.airline.name:'';
    var nf=function(s){return String(s==null?'':s).trim().toLowerCase();};
    if(o.nm&&myName&&nf(o.nm)===nf(myName)) return true;
    if(o.an&&myAir&&nf(o.an)===nf(myAir)) return true;
    return false;
  }

  P.codeGrant=function(target,title,tone){
    var t=tinfo(target);
    if(!t.uid||!title) return '';
    return 'APT-'+enc({k:'t',u:t.uid,nm:t.name,an:t.airline,n:title,to:tone||'gold',a:P.name(),ts:Date.now()});
  };
  P.codeBan=function(target,reason){
    var t=tinfo(target);
    if(!t.uid) return '';
    return 'APB-'+enc({k:'b',u:t.uid,nm:t.name,an:t.airline,why:reason||'',a:P.name(),ts:Date.now()});
  };
  P.codeUnban=function(target){
    var t=tinfo(target);
    if(!t.uid) return '';
    return 'APU-'+enc({k:'u',u:t.uid,nm:t.name,an:t.airline,a:P.name(),ts:Date.now()});
  };

  /* 解析并应用一条作者指令；成功返回 {ok,msg,kind} */
  P.applyCode=function(str){
    var raw=String(str||'').trim();
    if(!raw) return {ok:false,msg:'指令码是空的'};
    var kind=raw.slice(0,4);
    if(['APT-','APB-','APU-'].indexOf(kind)<0) return {ok:false,msg:'这不是作者指令码'};
    var o=dec(raw,kind);
    if(!o||!o.u) return {ok:false,msg:'指令码损坏，请让作者重新生成'};
    if(!matchMe(o)) return {ok:false,msg:'这条指令不是发给你的（目标 '+(o.nm||o.u)+'）'};
    var me=P.uid();
    if(kind==='APT-'){
      setGrant(me,{title:String(o.n||'').slice(0,8),tone:o.to||'gold',ts:o.ts||Date.now(),from:o.a||'作者'});
      var g=G(); if(g){ g.profile=g.profile||{}; g.profile.granted=[{title:o.n,tone:o.to,ts:o.ts}]; State.emit('profile'); }
      return {ok:true,msg:'已获得作者授予的称号「'+o.n+'」',kind:'grant'};
    }
    if(kind==='APB-'){
      setBan(me,{ts:o.ts||Date.now(),why:o.why||'',by:o.a||'作者'});
      var g2=G(); if(g2){ g2.profile=g2.profile||{}; g2.profile.banned={ts:o.ts,why:o.why}; }
      State.emit('profile');
      return {ok:true,msg:'账号已被作者限制（'+(o.why||'违反社区规则')+'）',kind:'ban'};
    }
    setBan(me,null);
    var g3=G(); if(g3&&g3.profile) g3.profile.banned=null;
    State.emit('profile');
    return {ok:true,msg:'限制已解除，欢迎回来',kind:'unban'};
  };

  /* 作者端本地名单（授予 + 封禁），供控制台列表 */
  P.roster=function(){
    var grants=P.grants(),bans=P.bans();
    var ids={};
    Object.keys(grants).forEach(function(k){ids[k]=1;});
    Object.keys(bans).forEach(function(k){ids[k]=1;});
    var dir=(window.Social&&Social.directory)?Social.directory():[];
    var byId={};
    dir.forEach(function(d){byId[d.uid]=d;});
    return Object.keys(ids).map(function(id){
      var d=byId[id]||{};
      return {uid:id,name:d.name||'（未知玩家）',airline:d.airline||'',face:d.face||'',
        grant:grants[id]||null,ban:bans[id]||null};
    }).sort(function(a,b){
      var ta=(a.grant&&a.grant.ts)||(a.ban&&a.ban.ts)||0;
      var tb=(b.grant&&b.grant.ts)||(b.ban&&b.ban.ts)||0;
      return tb-ta;
    });
  };

  window.Profile=P;
})();
