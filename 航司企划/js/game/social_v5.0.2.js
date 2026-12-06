/* ============================================================
   同业与好友（异步联机）v3
   ------------------------------------------------------------
   B 站 Toy 没有实时联机 / 房间，能给玩家之间搭桥的只有：
     1) 全服排行榜（异步，能带一份航司资料）
     2) 可以互相转发的文本（邀请码 / 申请码 / 回执码）
   所以好友系统做成「申请 → 同意 → 回执」三步：
     A 搜到 B → 生成申请码（含 A 的航司名片）发给 B
     B 粘贴申请码 → 看到 A 的名片 → 同意 → 得到回执码发回 A
     A 粘贴回执码 → 双方互为好友，之后随时看到对方的航司数据快照
   好友卡上的「刷新」可以从排行榜拿到对方最新一期的资料。
   ============================================================ */
(function(){
  var S={};
  var KEY='friends';          // 保留原键：老版本的好友不会丢
  var DIR_KEY='dir';          // 玩家目录（搜索用）
  var RANK_KEY='rankcache';   // 最近一次拉到的榜单行
  var PEND_KEY='pending_friend';

  var CARD_PREFIX='AP2-';
  var REQ_PREFIX='APR-';
  var ACK_PREFIX='APA-';
  var LEGACY='AP1-';

  function G(){return State.G;}
  function myUid(){return (window.Profile&&Profile.uid)?Profile.uid():'P0';}

  /* ---------- base64url ---------- */
  function enc(o){
    try{
      return btoa(unescape(encodeURIComponent(JSON.stringify(o))))
        .replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
    }catch(e){ return ''; }
  }
  function dec(s){
    s=String(s||'').replace(/-/g,'+').replace(/_/g,'/');
    while(s.length%4) s+='=';
    return JSON.parse(decodeURIComponent(escape(atob(s))));
  }

  /* ---------- 名片归一化 ---------- */
  function norm(c){
    if(!c||typeof c!=='object') return null;
    var n=c.n||c.airline||'';
    var bn=c.bn||c.bname||'';
    if(!n&&!bn) return null;
    return {
      v:c.v||1,
      uid:c.uid||('N'+U.hash((n||bn)+'|'+(c.c||'')+'|'+bn)),
      n:n, c:c.c||'', s:c.s||'',
      t:c.t||'#102A45', l:c.l||'wing', k:c.k||'#FFFFFF',
      r:+(c.r||0), w:+(c.w||0), f:+(c.f||0), rt:+(c.rt||0),
      p:+(c.p||0), fl:+(c.fl||0), d:+(c.d||0), b:+(c.b||0),
      bn:bn, bf:c.bf||'', ti:c.ti||'', tt:c.tt||'',
      /* 来自排行榜的条目：只有名次与得分，没有经营数据 */
      rank:+(c.rank||0), score:+(c.score||0), src:c.src||'',
      rs:Array.isArray(c.rs)?c.rs.slice(0,12):[],
      /* 是否真的带过经营数据（只有昵称+航司名的申请码名片是没有的） */
      has:('has' in c)?!!c.has:(('w' in c)||('rt' in c)||('f' in c)||('p' in c)),
      ts:c.ts||Date.now()
    };
  }
  S.norm=norm;

  /* ---------- 好友列表 ---------- */
  S.list=function(){
    var arr=U.store.get(KEY,[])||[];
    var out=[];
    var seen={};
    arr.forEach(function(x){
      var c=norm(x);
      if(!c||seen[c.uid]) return;
      seen[c.uid]=1;
      out.push(c);
    });
    return out;
  };
  S.save=function(arr){ U.store.set(KEY,arr.slice(0,60)); };

  function addCard(c){
    var card=norm(c);
    if(!card) return {ok:false,msg:'名片内容不完整'};
    if(card.uid===myUid()) return {ok:false,msg:'这是你自己的航司'};
    var arr=S.list();
    var i=-1;
    arr.forEach(function(x,n){ if(x.uid===card.uid) i=n; });
    if(i>=0){
      /* 已存在：保留更新的快照 */
      if((card.ts||0)>=(arr[i].ts||0)) arr[i]=card;
      S.save(arr); mergeDir(card);
      return {ok:true,card:card,updated:true};
    }
    arr.push(card);
    S.save(arr);
    mergeDir(card);
    return {ok:true,card:card};
  }
  S.remove=function(id){ S.save(S.list().filter(function(x){return x.uid!==id;})); };
  S.addCard=addCard;

  /* 从排行榜一键加好友（不生成任何码）：
     平台榜单只给得到「昵称 / 头像 / 名次 / 得分」，就只存这些，不编造经营数据。 */
  S.addFromRank=function(row){
    if(!row) return {ok:false,msg:'没有这名玩家'};
    var card=norm({
      uid:row.uid||('R'+U.hash(String(row.nickname||''))),
      n:row.airline||'', bn:row.nickname||'', bf:row.avatar||'',
      ti:row.title||'', tt:row.tone||'',
      t:row.mark&&row.mark.t, l:row.mark&&row.mark.l, k:row.mark&&row.mark.k,
      rank:row.rank||0, score:row.score||0, src:'rank', has:false, ts:Date.now()
    });
    if(!card) return {ok:false,msg:'这一行没有可用资料'};
    if(card.uid===myUid()) return {ok:false,msg:'这是你自己'};
    var arr=S.list(),i=-1;
    arr.forEach(function(x,n){ if(x.uid===card.uid) i=n; });
    if(i>=0){
      arr[i]=Object.assign({},arr[i],card);
      S.save(arr);
      return {ok:true,card:card,updated:true};
    }
    arr.unshift(card);
    S.save(arr);
    mergeDir(card);
    return {ok:true,card:card};
  };
  S.isFriend=function(uid){
    if(!uid) return false;
    return S.list().some(function(x){return x.uid===uid;});
  };
  S.byId=function(uid){
    if(!uid) return null;
    return S.list().filter(function(x){return x.uid===uid;})[0]||null;
  };
  /* ---------- 称号缓存（v4.0） ----------
     平台榜单里的 extra 不一定回传，共享存储也只有作者配了才有。
     所以把每次在榜单/名片里见到的「称号 + 配色」按 uid 记在本机：
     下次拉榜单时即使平台什么都不给，也还能把称号补在名字后面。
     这样「称号在排行榜上对所有玩家可见」不依赖任何服务端能力。 */
  var TT_KEY='ttcache';
  S.titleCache=function(){ var m=U.store.get(TT_KEY,{}); return (m&&typeof m==='object')?m:{}; };
  S.titleOf=function(uid){
    if(!uid) return null;
    var m=S.titleCache(), v=m[String(uid)];
    return (v&&v.ti)?v:null;
  };
  S.cacheTitle=function(uid,ti,tt){
    if(!uid||!ti) return;
    var m=S.titleCache();
    var k=String(uid);
    var old=m[k];
    if(old&&old.ti===ti&&old.tt===(tt||'')) return;
    m[k]={ti:String(ti).slice(0,16),tt:String(tt||'').slice(0,12),ts:Date.now()};
    /* 只留最近 400 条，避免把本机存储撑爆 */
    var keys=Object.keys(m);
    if(keys.length>400){
      keys.sort(function(a,b){return (m[a].ts||0)-(m[b].ts||0);});
      for(var i=0;i<keys.length-400;i++) delete m[keys[i]];
    }
    U.store.set(TT_KEY,m);
  };
  /* 榜单里某个 uid 的最新名次（好友卡用它显示实时位置） */
  S.rankOf=function(uid){
    var hit=S.rankCache().filter(function(x){return x.uid===uid;})[0];
    return hit||null;
  };

  /* ---------- 玩家目录（搜索用） ---------- */
  function dir(){
    var d=U.store.get(DIR_KEY,[])||[];
    return Array.isArray(d)?d:[];
  }
  function saveDir(d){ U.store.set(DIR_KEY,d.slice(0,800)); }

  function mergeDir(card){
    if(!card) return;
    var d=dir();
    var hit=null;
    d.forEach(function(x){ if(x.uid===card.uid) hit=x; });
    var rec={
      uid:card.uid,
      name:card.bn||card.n,
      airline:card.n,
      code:card.c,
      face:card.bf||'',
      title:card.ti||'', tone:card.tt||'',
      mark:{t:card.t,l:card.l,k:card.k},
      ts:card.ts||Date.now()
    };
    if(hit) Object.assign(hit,rec); else d.unshift(rec);
    d.sort(function(a,b){return (b.ts||0)-(a.ts||0);});
    saveDir(d);
  }
  S.mergeDir=mergeDir;

  S.directory=function(){
    var out=[],seen={},seenKey={},me=myUid();
    function push(x){
      if(!x||!x.uid) return;
      var key=(x.uid===me)?'':x.uid;
      var sk=((x.airline||'')+'|'+(x.name||'')).toLowerCase();
      if(x.uid===me) return;                 // 自己不进目录
      if(sk==='|'||seenKey[sk]) return;      // 同名航司/同一玩家只留一条
      if(key&&seen[key]) return;
      if(key) seen[key]=1;
      seenKey[sk]=1;
      out.push(x);
    }
    S.list().forEach(function(c){
      push({uid:c.uid,name:c.bn||c.n,airline:c.n,code:c.c,face:c.bf,title:c.ti,tone:c.tt,
        mark:{t:c.t,l:c.l,k:c.k},ts:c.ts,friend:true});
    });
    S.rankCache().forEach(push);
    dir().forEach(push);
    return out;
  };

  /* 搜索 B 站用户名 / 航司名 / 二字码 */
  S.search=function(q){
    q=String(q||'').trim().toLowerCase();
    if(!q) return [];
    return S.directory().filter(function(x){
      return ((x.name||'')+'|'+(x.airline||'')+'|'+(x.code||'')).toLowerCase().indexOf(q)>=0;
    }).slice(0,20);
  };

  /* ---------- 排行榜缓存（同时补齐玩家资料） ---------- */
  S.rankCache=function(){
    var a=U.store.get(RANK_KEY,[]);
    return Array.isArray(a)?a:[];
  };
  S.cacheRank=function(rows){
    if(!rows||!rows.length) return;
    var cache=S.rankCache();
    var byId={};
    cache.forEach(function(r){byId[r.uid]=r;});
    rows.forEach(function(x){
      var uid=x.uid||('R'+U.hash(String(x.nickname||'')));
      var rec={
        uid:uid,
        name:x.nickname||'',
        airline:x.airline||'',
        code:x.airCode||'',
        face:x.avatar||'',
        title:x.title||'', tone:x.tone||'',
        mark:x.mark||null,
        rs:x.routes||[],
        rank:x.rank||0, score:x.score||0,
        ts:Date.now()
      };
      byId[uid]=rec;
      mergeDir({uid:uid,n:rec.airline||rec.name,c:rec.code,bn:rec.name,bf:rec.face,
        ti:rec.title,tt:rec.tone,t:rec.mark&&rec.mark.t,l:rec.mark&&rec.mark.l,k:rec.mark&&rec.mark.k,ts:rec.ts});
    });
    var out=Object.keys(byId).map(function(k){return byId[k];}).slice(0,600);
    U.store.set(RANK_KEY,out);
  };

  /* ---------- 我的名片 / 分享 ---------- */
  S.card=function(){
    if(window.Profile&&Profile.card) return Profile.card();
    return null;
  };
  S.myCode=function(){
    var c=S.card();
    return c?CARD_PREFIX+enc(c):'';
  };

  /* 兼容老邀请码（AP1- / AP2-） */
  S.add=function(code){
    code=String(code||'').trim().replace(/\s+/g,'');
    var prefix=null;
    if(code.indexOf(CARD_PREFIX)===0) prefix=CARD_PREFIX;
    else if(code.indexOf(LEGACY)===0) prefix=LEGACY;
    if(!prefix) return {ok:false,msg:'邀请码格式不对，应以 '+CARD_PREFIX+' 开头'};
    var o;
    try{ o=dec(code.slice(prefix.length)); }catch(e){ return {ok:false,msg:'邀请码已损坏，请重新复制'}; }
    if(!o||!o.n) return {ok:false,msg:'邀请码内容不完整'};
    return addCard(o);
  };

  /* ---------- 好友申请 / 回执 ---------- */
  function targetInfo(t){
    if(!t) return {uid:'',name:'',airline:''};
    if(typeof t==='string') return {uid:t,name:'',airline:''};
    return {uid:t.uid||'',name:t.name||t.bn||'',airline:t.airline||t.n||''};
  }

  S.requestCode=function(target,msg){
    var c=S.card();
    if(!c) return '';
    var t=targetInfo(target);
    return REQ_PREFIX+enc({k:'r',v:3,to:t.uid,tn:t.name,ta:t.airline,
      msg:String(msg||'').slice(0,60),ts:Date.now(),card:c});
  };

  S.preview=function(code){
    code=String(code||'').trim().replace(/\s+/g,'');
    try{
      if(code.indexOf(REQ_PREFIX)===0){
        var r=dec(code.slice(REQ_PREFIX.length));
        if(!r||!r.card) return {ok:false,msg:'申请码已损坏'};
        return {ok:true,kind:'request',card:norm(r.card),msg:r.msg||'',to:r.to,tn:r.tn};
      }
      if(code.indexOf(ACK_PREFIX)===0){
        var a=dec(code.slice(ACK_PREFIX.length));
        if(!a||!a.card) return {ok:false,msg:'回执码已损坏'};
        return {ok:true,kind:'ack',card:norm(a.card),to:a.to};
      }
      if(code.indexOf(CARD_PREFIX)===0||code.indexOf(LEGACY)===0){
        var p=code.indexOf(CARD_PREFIX)===0?CARD_PREFIX:LEGACY;
        var c=dec(code.slice(p.length));
        if(!c||!c.n) return {ok:false,msg:'邀请码已损坏'};
        return {ok:true,kind:'card',card:norm(c)};
      }
    }catch(e){ return {ok:false,msg:'这段码解析不了，可能复制不完整'}; }
    return {ok:false,msg:'这不是好友申请码 / 回执码'};
  };

  /* 同意别人的申请：加入好友 + 生成回执码 */
  S.acceptRequest=function(code){
    var p=S.preview(code);
    if(!p.ok) return p;
    if(p.kind!=='request') return {ok:false,msg:'这段不是好友申请码'};
    var r=addCard(p.card);
    if(!r.ok&&!r.updated) return r;
    var ack=ACK_PREFIX+enc({k:'a',v:3,to:p.card.uid,tn:p.card.bn||p.card.n,ts:Date.now(),card:S.card()});
    return {ok:true,card:r.card,ack:ack,updated:!!r.updated};
  };

  /* 收到对方的回执：确认双向 */
  S.applyAck=function(code){
    var p=S.preview(code);
    if(!p.ok) return p;
    if(p.kind!=='ack') return {ok:false,msg:'这段不是回执码'};
    var r=addCard(p.card);
    if(!r.ok&&!r.updated) return r;
    return {ok:true,card:r.card};
  };

  /* 收到的申请先存着，等玩家决定 */
  S.pending=function(){ return U.store.get(PEND_KEY,[])||[]; };
  S.addPending=function(code,card){
    var arr=S.pending();
    if(arr.some(function(x){return x.code===code;})) return false;
    arr.unshift({code:code,card:card,ts:Date.now()});
    U.store.set(PEND_KEY,arr.slice(0,20));
    return true;
  };
  S.dropPending=function(code){
    U.store.set(PEND_KEY,S.pending().filter(function(x){return x.code!==code;}));
  };

  /* ---------- 对比 ---------- */
  function metrics(card,me){
    return [
      {k:'净资产',mine:me.w,theirs:card.w,fmt:function(v){return U.money(v);},hi:true},
      {k:'声望',mine:me.r,theirs:card.r,fmt:function(v){return Math.round(v);},hi:true},
      {k:'机队',mine:me.f,theirs:card.f,fmt:function(v){return v+' 架';},hi:true},
      {k:'航线',mine:me.rt,theirs:card.rt,fmt:function(v){return v+' 条';},hi:true},
      {k:'累计旅客',mine:me.p,theirs:card.p,fmt:function(v){return Math.round(v).toLocaleString();},hi:true}
    ];
  }
  S.compareWith=function(card){
    var me=S.card();
    if(!me) return [];
    return metrics(card,me).map(function(m){
      return {k:m.k,mine:m.fmt(m.mine),theirs:m.fmt(m.theirs),
        lead:(m.hi?(m.mine>=m.theirs):(m.mine<=m.theirs))?1:-1,
        diff:m.mine-m.theirs,diffTxt:(m.mine>=m.theirs?'+':'')+m.fmt(m.mine-m.theirs)};
    });
  };
  S.leadCount=function(card){
    return S.compareWith(card).filter(function(x){return x.lead>0;}).length;
  };
  /* 对方是否同步过经营数据（只有好友码名片时是没有的） */
  S.hasStats=function(card){
    return !!card&&card.has!==false;
  };

  /* ---------- 行业基准 ---------- */
  var LADDER=[
    {n:'刚起步的地方航司',w:3e7},
    {n:'区域支线航司',w:1.2e8},
    {n:'国内干线航司',w:6e8},
    {n:'洲际网络航司',w:2.4e9},
    {n:'全球一线航司',w:9e9},
    {n:'航空集团',w:3e10}
  ];
  S.ladder=function(){
    var w=State.netWorth();
    var cur=-1;
    LADDER.forEach(function(l,i){if(w>=l.w) cur=i;});
    return LADDER.map(function(l,i){
      return {name:l.n,worth:l.w,reached:i<=cur,current:i===cur+1,
        pct:U.clamp(w/l.w,0,1)};
    });
  };

  /* ---------- 分享 / 复制 ---------- */
  S.copy=function(text){
    try{
      if(navigator.clipboard&&navigator.clipboard.writeText){
        navigator.clipboard.writeText(text);
        return true;
      }
    }catch(e){}
    try{
      var ta=document.createElement('textarea');
      ta.value=text;ta.style.position='fixed';ta.style.opacity='0';
      document.body.appendChild(ta);ta.select();
      document.execCommand('copy');ta.remove();
      return true;
    }catch(e){return false;}
  };

  S.share=function(text){
    var t=window.toy;
    if(t&&typeof t.share==='function'){
      try{
        return Promise.resolve(t.share({path:'index.html'}))
          .then(function(){return {ok:true,mode:'share'};})
          .catch(function(){return {ok:false,mode:'share'};});
      }catch(e){}
    }
    var ok=S.copy(text||S.myCode());
    return Promise.resolve({ok:ok,mode:'copy'});
  };

  /* ---------- 排行榜提交（board+score 必带，资料能带就带） ---------- */
  S.submitProfile=function(){
    if(!window.Toy||!Toy.hasRank()) return;
    var c=S.card();
    if(!c) return;
    var g=G();
    /* 称号随分数一起上报：平台若支持 extra 会原样带回来，
       这样别人在榜单上就能看到你的称号，不只是昵称。
       v3.9.9：总资产分数改「自适应单位」。
       平台 score 是 float32，整数精度上限 2^24-1 = 16,777,215 ——
       以前固定按「万」提交，净资产超过 1677 亿的玩家全部被截成
       16777215，榜单前二十看起来一模一样。现在净资产过 100 亿就
       按「百万元」提交，并用 su 标明单位，展示时再乘回去。 */
    var nw=State.netWorth();
    var unit=nw>=1e10?6:4;
    var ex={u:c.uid,a:c.n,c:c.c,ta:c.t,l:c.l,lc:c.k,ti:c.ti,tt:c.tt};
    var ex2=Object.assign({},ex,{su:unit});
    Toy.submit(2,Math.round(g.rep),ex2);
    Toy.submit(3,Math.round(nw/Math.pow(10,unit)),ex2);
    S.publishCard();
  };

  /* ---------- 全服航司名片（共享存储） ----------
     平台榜单只回昵称/头像/分数，拿不到航司名。
     这里把每个玩家的航司名片写到「共享存储」里的一个 key（u+平台 uid），
     拉榜单时一次性读回来合并 —— 这样排行榜就能显示航司名与称号了。
     SHARED_ID 需要作者在创作中心创建一个共享存储后填进来，格式 st_xxxxxxxxxxxxxxxx。 */
  var SHARED_ID='';
  var pubAt=0;
  try{ if(!SHARED_ID&&window.U){ var _sid=U.store.get('sharedId',''); if(_sid) SHARED_ID=String(_sid); } }catch(e){}
  S.sharedOn=function(){
    return !!(SHARED_ID&&window.Toy&&Toy.hasShared&&Toy.hasShared()&&Toy.uid&&Toy.uid());
  };
  S.publishCard=function(force){
    if(!S.sharedOn()) return Promise.resolve(false);
    if(!force&&Date.now()-pubAt<600000) return Promise.resolve(false);
    var c=S.card();
    if(!c) return Promise.resolve(false);
    var items={};
    items['u'+Toy.uid()]=JSON.stringify({n:c.n,c:c.c,t:c.t,l:c.l,k:c.k,ti:c.ti,tt:c.tt,
      bn:c.bn||Toy.nickname(),bf:c.bf||Toy.avatar(),r:Math.round(c.r||0),f:c.f||0,rt:c.rt||0,ts:Date.now()});
    pubAt=Date.now();
    return Toy.sharedSet(SHARED_ID,items).then(function(r){return !!(r&&r.ok);},function(){return false;});
  };
  /* 读一批 uid 的名片，返回 {uid: 名片} */
  S.pullCards=function(uids){
    if(!S.sharedOn()||!uids||!uids.length) return Promise.resolve({});
    var keys=uids.slice(0,200).map(function(u){return 'u'+u;});
    return Toy.sharedGet(SHARED_ID,keys).then(function(res){
      var out={};
      if(!res) return out;
      Object.keys(res).forEach(function(k){
        var v=res[k],o=null;
        try{ o=typeof v==='string'?JSON.parse(v):v; }catch(e){}
        if(!o||!o.n) return;
        out[k.slice(1)]={airline:o.n,airCode:o.c,title:o.ti,tone:o.tt,
          mark:{t:o.t||'#102A45',l:o.l||'wing',k:o.k||'#fff'},
          nickname:o.bn||'',avatar:o.bf||'',ts:o.ts||0};
      });
      return out;
    },function(){ return {}; });
  };
  S.sharedId=function(v){ if(v!==undefined){ SHARED_ID=String(v||''); } return SHARED_ID; };

  /* 只保留自己上传所需字段，避免码太长 */
  S.cloudKeys=function(){ return []; };

  window.Social=S;
})();
