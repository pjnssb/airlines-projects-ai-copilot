/* ============================================================
   航司通行证（v3.1.0：100 级 · 三档）
   ------------------------------------------------------------
   基础档：所有人
   高级档：关注 UP 主
   至尊档：关注 + 三连
   经验倍率：1× / 1.5× / 2×
   奖励类型：现金 / 声望 / 研究点 / 限定涂装 / 单机彩绘 / 机型购买权
   ============================================================ */
(function(){
  var MAX=100;

  /* 累计经验：升到第 n 级所需
     v3.3.0 调整：原来是 60(n-1)+2.2(n-1)²，100 级总共只要 27502 点 ——
     十来架飞机的机队两三个月就满级，通行证没有重量。
     改成带三次项的曲线：前 10 级几乎不变（新手照样一两个小时升几级），
     30 级以后明显变陡，100 级总量 141581，约为原来的 5 倍。 */
  function need(n){ n=Math.max(1,n); var m=n-1; return Math.round(55*m+3*m*m+0.11*m*m*m); }

  var TIER_NAME=['基础','高级','至尊'];
  var TIER_DESC=[
    '所有玩家默认拥有',
    '关注 UP 主解锁 · 经验 ×1.5',
    '关注 + 一键三连解锁 · 经验 ×2'
  ];
  var TIER_MULT=[1,1.5,2];

  function G(){ return window.State?State.G:null; }
  function P(){
    var g=G(); if(!g) return null;
    if(!g.pass||typeof g.pass!=='object') g.pass={};
    var p=g.pass;
    if(typeof p.xp!=='number'||!isFinite(p.xp)) p.xp=0;
    if(!p.claimed||typeof p.claimed!=='object') p.claimed={};
    if(!Array.isArray(p.unlocked)) p.unlocked=[];
    if(!Array.isArray(p.lic)) p.lic=[];
    if(!Array.isArray(p.paints)) p.paints=[];
    return p;
  }

  /* ---------- 档位 ---------- */
  function tier(){
    if(window.Toy&&Toy.vipTier) return Toy.vipTier();
    var f=window.isFollowed?isFollowed():!!U.store.get('followed',false);
    if(!f) return 0;
    return (U.store.get('sanlian',false)===true)?2:1;
  }

  /* ---------- 奖励表（按等级生成，稳定不随机） ---------- */
  var LIC_PREM=['C919','MD11','DC10'];                 // 高级档 25/50/75 级
  var LIC_SUP=['A35K','B77W','B748','A388','CONC','OVERTURE']; // 至尊档 30/45/60/75/90/100
  var RW=[];

  function row(i){
    var lv=i+1, r={};
    /* --- 基础档 --- */
    if(lv>=100) r.f={cash:20000000,rep:5,milestone:true};
    else if(lv%10===0) r.f={cash:600000+lv*90000,milestone:true};
    else if(lv%5===0) r.f={rp:2+Math.floor(lv/12)};
    else if(lv%3===0) r.f={rep:1};
    else r.f={cash:120000+lv*16000};

    /* --- 高级档 --- */
    if(lv%25===0&&lv<100&&LIC_PREM[(lv/25-1)%3]) r.p={license:LIC_PREM[(lv/25-1)%3]};
    else if(lv%10===0) r.p={livery:8+Math.floor(lv/10)%7};
    else if(lv%5===0) r.p={rp:4+Math.floor(lv/10)};
    else if(lv%4===0) r.p={rep:2};
    else r.p={cash:Math.round((220000+lv*40000)*1.4)};

    /* --- 至尊档 --- */
    if(lv===100) r.s={cash:60000000,rep:10,milestone:true};
    else if(lv%15===0&&LIC_SUP[lv/15-1]) r.s={license:LIC_SUP[lv/15-1]};
    else if([12,24,36,48,72,84].indexOf(lv)>=0) r.s={paint:['sakura','sunset','aurora'][Math.floor(lv/12)%3]};
    else if(lv%10===0) r.s={rp:10+Math.floor(lv/5)};
    else if(lv%5===0) r.s={rp:6+Math.floor(lv/8)};
    else if(lv%3===0) r.s={rep:2};
    else r.s={cash:Math.round(260000+lv*52000)};
    return r;
  }
  for(var i=0;i<MAX;i++) RW.push(row(i));

  /* ---------- 等级 / 进度 ---------- */
  function level(){
    var p=P(); if(!p) return 1;
    var n=1;
    while(n<MAX&&p.xp>=need(n+1)) n++;
    return n;
  }
  function progress(){
    var p=P(); if(!p) return {lv:1,cur:0,next:need(2),pct:0};
    var lv=level();
    if(lv>=MAX) return {lv:MAX,cur:1,next:1,pct:1};
    var a=need(lv), b=need(lv+1);
    return {lv:lv,cur:p.xp-a,next:b-a,pct:Math.min(1,Math.max(0,(p.xp-a)/(b-a)))};
  }

  function addXp(n){
    var p=P(); if(!p||n<=0) return;
    var before=level();
    p.xp+=Math.round(n*TIER_MULT[tier()]);
    var after=level();
    if(after>before&&window.UI){
      UI.toast('通行证升级','等级 '+after+' · 有新的奖励可领取','gold');
      if(window.State) State.emit('pass');
    }
  }

  /* ---------- 奖励文案 ---------- */
  function rewardText(r){
    if(!r) return '';
    if(r.cash) return '¥'+(r.cash>=1e8?(r.cash/1e8).toFixed(1)+'亿':Math.round(r.cash/10000)+'万');
    if(r.rp) return '研究点 +'+r.rp;
    if(r.rep) return '声望 +'+r.rep;
    if(r.license) return ((window.AC_BY_ID&&AC_BY_ID[r.license])||{}).short+' 购买权';
    if(r.paint) return '彩绘「'+(((window.PAINT_BY_ID||{})[r.paint]||{}).name||'限定')+'」';
    if(r.livery!=null) return '限定涂装';
    return '—';
  }
  function rewardSub(r){
    if(!r) return '';
    if(r.license) return '至尊通行证专属';
    if(r.paint) return '单机彩绘';
    if(r.livery!=null){ var ps=(window.Livery&&Livery.PRESETS[r.livery]); return ps?ps.name:''; }
    if(r.milestone) return '里程碑';
    return '';
  }

  /* ---------- 领取 ----------
     silent=true 时不发事件：一键领取要靠这个，否则 100 次领取会触发
     100 轮"重画机队 + 重画航线 + 重画整张地图"，手机上直接卡十几秒。 */
  function claim(i,track,silent){
    var p=P(); if(!p) return {ok:false,msg:'存档未加载'};
    var lv=+i+1;
    var t=track==='p'?1:(track==='s'?2:0);
    if(tier()<t) return {ok:false,msg:'需要'+TIER_NAME[t]+'通行证'};
    if(level()<lv) return {ok:false,msg:'等级不足'};
    var key=lv+(track==='s'?'s':track);
    if(p.claimed[key]) return {ok:false,msg:'已领取'};
    var r=RW[i]&&RW[i][track];
    if(!r) return {ok:false,msg:'没有奖励'};
    p.claimed[key]=1;
    var g=State.G;
    if(r.cash) g.cash+=r.cash;
    if(r.rep) g.rep=U.clamp(g.rep+r.rep,0,100);
    if(r.rp&&window.Research) Research.add(r.rp);
    if(r.license&&p.lic.indexOf(r.license)<0) p.lic.push(r.license);
    if(r.paint&&p.paints.indexOf(r.paint)<0) p.paints.push(r.paint);
    if(r.livery!=null&&p.unlocked.indexOf(r.livery)<0) p.unlocked.push(r.livery);
    if(!silent){ State.emit('cash');State.emit('pass');State.emit('fleet'); }
    return {ok:true,reward:r,text:rewardText(r)};
  }

  function claimAll(track){
    var p=P(); if(!p) return {n:0,cash:0,rep:0,rp:0};
    var t=track==='p'?1:(track==='s'?2:0);
    if(tier()<t) return {n:0,cash:0,rep:0,rp:0};
    var lim=level(), n=0, cash=0, rep=0, rp=0;
    for(var i=0;i<lim&&i<MAX;i++){
      var res=claim(i,track,true);
      if(!res.ok) continue;
      n++;
      var r=res.reward;
      if(r.cash) cash+=r.cash;
      if(r.rep) rep+=r.rep;
      if(r.rp) rp+=r.rp;
    }
    /* 全部领完只广播一次，UI 重画一轮就够 */
    if(n){ State.emit('cash'); State.emit('pass'); State.emit('fleet'); }
    return {n:n,cash:cash,rep:rep,rp:rp};
  }

  function claimable(track){
    var p=P(); if(!p) return 0;
    var t=track==='p'?1:(track==='s'?2:0);
    if(tier()<t) return 0;
    var n=0,lim=level();
    for(var i=0;i<lim&&i<MAX;i++){
      if(RW[i]&&RW[i][track]&&!p.claimed[(i+1)+(track==='s'?'s':track)]) n++;
    }
    return n;
  }

  function hasLic(id){ var p=P(); return !!(p&&p.lic&&p.lic.indexOf(id)>=0); }
  function hasPaint(id){ var p=P(); return !!(p&&p.paints&&p.paints.indexOf(id)>=0); }

  /* 老存档兼容：已经在飞的旗舰机型，直接补上购买权 */
  function grandfather(g){
    if(!g) return;
    var p=P(); if(!p) return;
    if(!Array.isArray(p.lic)) p.lic=[];
    (g.fleet||[]).forEach(function(a){
      var t=window.AC_BY_ID&&a&&AC_BY_ID[a.type];
      if(!t||!t.supreme) return;
      if(p.lic.indexOf(t.id)<0) p.lic.push(t.id);
    });
  }

  window.Pass={
    MAX:MAX, RW:RW, need:need, level:level, progress:progress,
    addXp:addXp, claim:claim, claimAll:claimAll, claimable:claimable,
    rewardText:rewardText, rewardSub:rewardSub,
    tier:tier, TIER_NAME:TIER_NAME, TIER_DESC:TIER_DESC, TIER_MULT:TIER_MULT,
    hasLic:hasLic, hasPaint:hasPaint, grandfather:grandfather,
    premium:function(){ return tier()>=1?{ok:false,msg:'已解锁'}:{ok:false,msg:'需要关注 UP 主'}; },
    get state(){return P();}
  };
})();
