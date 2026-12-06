/* ============================================================
   应用主控：启动、存档、新建流程、主循环、交互分发
   ============================================================ */
(function(){
  var App={};
  var speed=1, tickTimer=null, lastSave=0, lastTitleCheck=0;
  var wizard={step:0, livery:null, hq:'CTU', editor:null, slot:1};
  var monthlyQueue=[];
  var accidentOpening=false;   // 正在弹事故窗：别在同一拍里再取下一件
  var currentView='map';
  App.view=function(){ return currentView; };

  /* ================= 加载页 =================
     读档/新建要把存档解析、地图纹理、首屏渲染一口气做完，中间必然有几百毫秒
     的主线程占用。与其给玩家一个"点了没反应"的冻屏，不如铺一层加载页：
     文案分阶段推进，至少显示 340ms 避免一闪而过。 */
  var ldShownAt=0;
  function ldEls(){
    var box=document.getElementById('boot-loading');
    return {box:box,
      txt:document.getElementById('ld-txt'),
      bar:document.getElementById('ld-bar')};
  }
  function showLoading(text){
    var e=ldEls(); if(!e.box) return;
    ldShownAt=Date.now();
    e.box.classList.remove('hidden');
    if(e.txt) e.txt.textContent=text||'正在铺设跑道…';
    if(e.bar) e.bar.style.width='6%';
  }
  function stepLoading(text,pct){
    var e=ldEls(); if(!e.box||e.box.classList.contains('hidden')) return;
    if(e.txt&&text) e.txt.textContent=text;
    if(e.bar&&pct!=null) e.bar.style.width=Math.max(6,Math.min(100,pct))+'%';
  }
  function hideLoading(){
    var e=ldEls(); if(!e.box) return;
    var wait=Math.max(0,340-(Date.now()-ldShownAt));
    var fin=function(){
      if(e.bar) e.bar.style.width='100%';
      e.box.classList.add('hidden');
    };
    if(wait>0) setTimeout(fin,wait); else fin();
  }
  App.showLoading=showLoading; App.hideLoading=hideLoading; App.stepLoading=stepLoading;
  /* 等一帧再干活：保证加载页真的画到屏幕上，而不是刚设置完就被同步任务挡住 */
  function afterPaint(fn){
    if(window.requestAnimationFrame){
      requestAnimationFrame(function(){ requestAnimationFrame(fn); });
    }else setTimeout(fn,32);
  }
  /* 下一帧（但会在浏览器的布局/绘制阶段之后）执行：用来安置那些
     必须读布局但又不着急的结果，避免刚写完 DOM 就读尺寸引发的强制重排 */
  function rafDefer(fn){
    if(window.requestAnimationFrame) requestAnimationFrame(fn);
    else setTimeout(fn,16);
  }

  /* ================= 忙碌条 =================
     有些重活（切到上百架的机队页、开航面板、市场列表）没法完全消除，
     但可以做到「有反馈地慢」。关键是：先亮条 → 等一帧让它真的画出来 →
     再做重活。顺序反了的话浏览器根本没机会画，玩家看到的还是冻屏。 */
  var busyN=0, busyAt=0, busyHideTimer=null;
  /* 最短可见时长：不然一次 40ms 的渲染会让条只闪一下，反而像画面抖了 */
  var BUSY_MIN=280;
  function busyEnd(){
    busyN=Math.max(0,busyN-1);
    if(busyN) return;
    var el=document.getElementById('busy-bar'); if(!el) return;
    var left=BUSY_MIN-(Date.now()-busyAt);
    clearTimeout(busyHideTimer);
    if(left>0){ busyHideTimer=setTimeout(function(){ if(!busyN) el.classList.add('hidden'); },left); }
    else el.classList.add('hidden');
  }
  function busy(on,fn){
    var el=document.getElementById('busy-bar');
    if(!el){ if(fn) fn(); return; }
    if(on){
      if(!busyN){ busyAt=Date.now(); clearTimeout(busyHideTimer); }
      busyN++;
      el.classList.remove('hidden');
      if(fn){
        /* 让出两帧：第一帧提交样式，第二帧保证条已经出现在屏幕上 */
        afterPaint(function(){
          try{ fn(); }
          finally{ busyEnd(); }
        });
        return;
      }
      return;
    }
    busyEnd();
  }
  App.busy=busy;

  /* 顶栏「已保存」小提示：不打断操作，但让玩家确认进度没丢 */
  var saveTickTimer=null;
  function flashSaved(bad,at){
    var el=document.getElementById('save-tick');
    if(!el) return;
    el.textContent=bad?'未保存':'已保存';
    el.classList.toggle('bad',!!bad);
    el.classList.add('on');
    clearTimeout(saveTickTimer);
    saveTickTimer=setTimeout(function(){ el.classList.remove('on'); },bad?4200:1600);
  }
  App.flashSaved=flashSaved;


  function $(s){return document.querySelector(s);}
  function G(){return State.G;}

  /* ================= 启动 ================= */
  var booted=false;
  function boot(){
    /* 启动过程中要解析脚本、算地图纹理、画标题页，中间有几百毫秒主线程
       是满的 —— 玩家看到的就是「打开就卡一下」。
       现在加载层默认就显示着（见 index.html），这里只推进文案与进度，
       让那几百毫秒有东西可看，而不是一片白。 */
    showLoading('正在启动…');
    stepLoading('正在读取本机存档…',22);
    if(booted) return;
    booted=true;
    /* 版本角标 */
    var vt=document.getElementById('ver-tag');
    if(vt&&window.GAME_VER) vt.textContent='v'+GAME_VER;
    /* 主题在标题页就生效，免得进游戏时闪一下白 */
    applyTheme(U.store.get('theme','light'));
    /* 升级当口先给老存档留一份备份，再进入正常读写 */
    if(window.Save){
      try{ Save.migrate(); }catch(e){ console.warn('[save] migrate failed',e); }
    }
    renderSlots();
    /* v3.9.9：进标题页之前先自检三个槽。
       大退时写残的主档在这里就用备份顶上并回写，玩家看到的直接是
       「SLOT 01 · 第 N 天」，而不是「新建航空公司」。 */
    if(window.Save&&Save.selfCheck){
      try{
        var _sc=Save.selfCheck();
        if(_sc.repaired&&_sc.repaired.length){
          UI.toast('存档已自动修复',
            _sc.repaired.map(function(x){
              return 'SLOT 0'+x.slot+(x.name?(' '+x.name):'')+'（第 '+x.day+' 天 · 来自备份）';
            }).join(' · '),'gold');
          renderSlots();
        }
        if(_sc.lost&&_sc.lost.length){
          UI.toast('有存档需要找回',
            'SLOT '+_sc.lost.join(' / ')+' 本地数据已损坏，点「找回存档」可扫描镜像与备份','bad');
        }
      }catch(e){ console.warn('[save] selfCheck failed',e); }
    }
    /* 平台更新版本/清缓存会把 localStorage 整个抹掉。先看 IndexedDB 镜像里
       有没有存档，有就自动捞回来，别让玩家以为白玩了。 */
    if(window.Save&&Save.mirrorRestore){
      try{
        Save.mirrorRestore().then(function(list){
          if(list&&list.length){
            renderSlots();
            UI.toast('已从本机镜像恢复存档',
              list.map(function(x){return 'SLOT 0'+x.slot+' '+x.name+'（第 '+x.day+' 天）';}).join(' · '),
              'gold');
          }
          probeCloudSlots();
        },function(){ probeCloudSlots(); });
      }catch(e){ probeCloudSlots(); }
    }else{
      probeCloudSlots();
    }
    // 标题页装饰机
    var bp=document.createElement('div');
    bp.className='boot-plane';
    var bl=Livery.base(); bl.title=''; bl.showTitle=false; bl.tail='#102A45'; bl.stripe='#B08A48'; bl.logoColor='#B08A48';
    bp.innerHTML=ACRender.render('A320neo',bl);
    document.getElementById('screen-boot').appendChild(bp);
    $('#btn-follow').onclick=openFollow;
    $('#btn-about').onclick=openAbout;
    var bc=$('#btn-cloud');
    if(bc) bc.onclick=function(){ openCloud(); };
    var bs=$('#btn-salvage');
    if(bs) bs.onclick=function(){ openSalvage(); };
    // 点状态行 = 平台自检（排查"为什么还是本地演练"）
    var tst=$('#toy-status');
    if(tst) tst.onclick=function(){
      if(!window.Toy) return;
      var d=Toy.debug();
      try{ console.log('[toy] debug',d); }catch(e){}
      UI.toast('平台自检',
        (d.mode==='toy'?'Toy 容器内':'容器外')+' · SDK '+(d.sdk?'已加载':'未加载')+
        ' · toy_id '+(d.toyId||'缺失')+' · 关注状态 '+d.relation,
        d.mode==='toy'&&d.relation==='ok'?'good':'bad');
      Toy.refresh().then(syncToyUI);
      /* 顺手查一次三连：控制台里有原始返回，便于排查字段/权限问题 */
      if(Toy.hasTripleAPI&&Toy.hasTripleAPI()){
        Toy.checkTriple().then(function(T){
          try{ console.log('[toy] triple',T); }catch(e){}
          UI.toast('三连状态',
            T.err?Toy.tripleText():
              (T.ok?'三项齐全 · 至尊已生效':
                '点赞 '+(T.like?'✓':'✗')+' · 投币 '+T.coin+' 枚 · 收藏 '+(T.fav?'✓':'✗')),
            T.ok?'good':'bad');
        });
      }
    };

    document.querySelectorAll('#speed-ctl button').forEach(function(b){
      b.onclick=function(){
        speed=+this.dataset.sp;
        document.querySelectorAll('#speed-ctl button').forEach(function(x){x.classList.remove('on');});
        this.classList.add('on');
        if(G()) G().settings.speed=speed;
      };
    });
    document.addEventListener('click',onClick);
    document.addEventListener('change',onChange);
    window.addEventListener('beforeunload',function(){if(G()) State.save(null,true);});

    /* 声音：浏览器要求先有一次用户手势，标题页的点击就能把音频上下文打开 */
    if(window.Sound){
      var unlockOnce=function(){
        Sound.unlock();
        document.removeEventListener('pointerdown',unlockOnce,true);
        document.removeEventListener('keydown',unlockOnce,true);
      };
      document.addEventListener('pointerdown',unlockOnce,true);
      document.addEventListener('keydown',unlockOnce,true);
      Sound.syncIcon();
    }

    // B 站 Toy：真实关注检测 + 排行榜能力探测
    if(window.Toy){
      Toy.init().then(function(){syncToyUI();});
      window.addEventListener('toy:change',syncToyUI);
    }
    /* 标题页已经画好了，撤掉启动层 */
    stepLoading('就绪',100);
    hideLoading();
  }

  var lastTier=-1;
  function syncToyUI(){
    var el=document.getElementById('toy-status');
    if(el&&window.Toy){
      el.textContent=Toy.statusText();
      el.className='toy-status'+(Toy.mode==='toy'?' toy':'')+(followed()?' on':'');
    }
    renderSlots();
    if(G()&&currentView==='fly') UI.renderFly();
    if(G()&&currentView==='peers') UI.renderPeers();
    /* 档位因为三连检测而变了（比如从高级升到至尊）：整屏重画一次 */
    var t=(window.Pass&&G())?Pass.tier():-1;
    if(t!==lastTier){
      var first=(lastTier===-1);
      lastTier=t;
      if(!first&&G()){ UI.renderAll(); updateTop(); }
    }
  }

  function followed(){
    if(window.Toy) return Toy.followed();
    return !!U.store.get('followed',false);
  }

  function toyLine(){
    if(!window.Toy) return '';
    return '<div class="toy-line'+(followed()?' on':'')+'"><i></i>'+U.esc(Toy.statusText())+'</div>';
  }

  function toyRefresh(){
    if(!window.Toy) return;
    UI.toast('正在检测','读取你的关注状态…','');
    Toy.refresh().then(function(){
      var ok=followed();
      var mr=document.getElementById('modal-root');
      if(mr&&!mr.classList.contains('hidden')) UI.closeModal();
      renderSlots();
      if(G()){
        if(currentView==='market')UI.renderMarket();
        if(currentView==='pass')UI.renderPass();
        if(currentView==='fly')UI.renderFly();
        if(currentView==='peers')UI.renderPeers();
        if(currentView==='fleet')UI.renderFleet();
        if(currentView==='map')MapView.refresh();
      }
      UI.toast(ok?'已检测到关注':'尚未检测到关注',
        ok?'限定机型、2/3 号存档位、高级通行证已开放':'在 B 站关注 UP 主后再点一次检测',ok?'gold':'bad');
    });
  }

  /* 云端探测结果：slot -> {ts,name,day,cash}
     本地索引里的 cloudTs 是缓存在 localStorage 的，一旦被平台清掉，
     标题页就认不出「云端还有存档」。所以启动时真去云端问一次。 */
  var cloudRemote={};
  function probeCloudSlots(){
    if(!window.Save||!Save.hasCloud()||!Save.probeCloud) return;
    try{
      Save.probeCloud().then(function(list){
        cloudRemote={};
        (list||[]).forEach(function(x){ cloudRemote[x.slot]=x; });
        renderSlots();
      },function(){});
    }catch(e){}
  }

  function renderSlots(){
    var box=$('#save-slots');
    var saves=State.listSaves();
    var cloudOn=!!(window.Save&&Save.hasCloud());
    box.innerHTML=saves.map(function(s){
      var locked=s.slot>1&&!followed();
      /* 本地索引没记云端时间时，用启动探测到的云端记录兜底 */
      var cr=cloudRemote[s.slot];
      var cts=s.cloudTs||(cr&&cr.ts)||0;
      var cname=s.name||(cr&&cr.name)||'';
      if(locked){
        return '<div class="slot locked" data-act="follow-hint">'+
          '<div><div class="slot-no">SLOT 0'+s.slot+'</div><div class="slot-lock-ico">🔒</div></div>'+
          '<div><div class="slot-empty-title">未解锁</div><div class="slot-empty-desc">关注 UP 主后开放第 2、3 个存档位</div></div>'+
          '<div class="small muted">点击查看</div></div>';
      }
      if(!s.exists){
        if(cts){
          return '<div class="slot slot-cloud" data-act="cloud-load" data-slot="'+s.slot+'">'+
            '<div><div class="slot-no">SLOT 0'+s.slot+'</div><div class="slot-empty-title">云端存档</div>'+
            '<div class="slot-empty-desc">本机没有这份记录 · '+(cname?U.esc(cname)+' · ':'')+'点此从云端恢复</div></div>'+
            '<div class="small muted">☁ '+new Date(cts).toLocaleDateString('zh-CN')+' →</div></div>';
        }
        return '<div class="slot" data-act="new-game" data-slot="'+s.slot+'">'+
          '<div><div class="slot-no">SLOT 0'+s.slot+'</div><div class="slot-empty-title">新建航空公司</div>'+
          '<div class="slot-empty-desc">从一个航徽、一座基地机场开始</div></div>'+
          '<div class="small muted">¥800 万启动资金 →</div></div>';
      }
      var l=s.livery||Livery.base();
      var d=Math.floor((s.day||1));
      var cloudNew=cloudOn&&cts&&cts>(s.updatedAt||0)+60000;
      return '<div class="slot" data-act="load" data-slot="'+s.slot+'">'+
        '<div><div class="slot-hd"><div class="slot-brand">'+
          '<div class="slot-badge" style="background:'+l.tail+'">'+ACRender.mark(l.logo,l.logoColor||'#fff',20,l.logoLetter)+'</div>'+
          '<div><div class="slot-name">'+U.esc(s.name)+'</div><div class="slot-code">'+U.esc(s.code)+' · 第 '+d+' 天</div></div>'+
        '</div><span class="slot-no">0'+s.slot+'</span></div>'+
        '<div class="slot-meta"><div>现金<b>'+U.money(s.cash)+'</b></div><div>机队<b>'+s.fleet+' 架</b></div><div>航线<b>'+s.routes+' 条</b></div></div></div>'+
        '<button class="slot-del" data-act="del-save" data-slot="'+s.slot+'">删除存档</button>'+
        (cloudNew?'<span class="slot-cloud-tag" title="云端有更新的记录">☁ 云端较新</span>':'')+
        (s.fromBak?'<span class="slot-bak-tag" title="主存档损坏，已用备份顶上">备份恢复</span>':
          (s.hasBackup?'<span class="slot-bak-tag" title="本地另有 1 份备份">已备份</span>':''))+
        '</div>';
    }).join('');
  }

  /* ================= 关注解锁 ================= */
  var FOLLOW_REWARD='<div class="follow-reward">关注后解锁：<br>· <b>2 号 / 3 号存档位</b>，同时经营三家航司<br>'+
    '· <b>限定机型运营权</b>：A380、协和、MD-11、DC-10、C919<br>'+
    '· 通行证<b>高级轨道</b>（经验 ×1.5 + 限定涂装）</div>'+
    '<div class="small mt12">不关注也能完整游玩：1 号存档位与全部常规机型始终开放。</div>';

  /* UP 主名片：名字/头像/签名全部来自平台 getAuthorProfile()，不再写死假账号 */
  function authorCard(action){
    var a=(window.Toy&&Toy.author)||{};
    var name=a.name||'UP 主';
    var sub=a.sign||(a.fans?('bilibili UP 主 · '+Math.round(a.fans/10000*10)/10+' 万粉'):'bilibili UP 主');
    var ava=a.face
      ? '<img src="'+U.esc(a.face)+'" alt="" referrerpolicy="no-referrer">'
      : U.esc(name.slice(0,1)||'航');
    var right='';
    if(action==='follow'){
      right='<button class="btn btn-sm bili-btn right" id="btn-do-follow">＋ 关注</button>';
    }else if(action==='done'){
      right='<span class="tag ok right">已关注</span>';
    }else if(action==='local'){
      right='<span class="tag ok right">已完成</span>';
    }
    return '<div class="follow-card"><div class="follow-ava">'+ava+'</div>'+
      '<div style="min-width:0"><div class="follow-name">'+U.esc(name)+'</div>'+
      '<div class="follow-sub">'+U.esc(sub)+'</div></div>'+right+'</div>';
  }

  function openFollow(){
    // 还没读完平台状态就先等一拍，避免误判成"端外"
    if(window.Toy&&!Toy.ready){
      UI.toast('正在连接 B 站','读完关注状态就打开','');
      Toy.init().then(function(){openFollow();});
      return;
    }
    var isToy=(window.Toy&&Toy.mode==='toy');
    if(followed()){
      UI.modal({title:isToy?'已解锁全部存档位':'本地离线版 · 已解锁全部存档位',sub:isToy?'感谢关注':'关注与三连检测已按完成处理',
        body:authorCard(isToy?'done':'local')+
          '<div class="follow-reward">三个存档位已全部开放，旗舰机型运营权与通行证高级 / 至尊轨道也已解锁。</div>'+
          toyLine(),
        footer:'<button class="btn btn-primary" data-act="modal-close">好的</button>'});
      return;
    }
    UI.modal({title:'解锁存档位与限定机型',sub:'关注 UP 主，开放第 2 / 3 个机位',
      body:authorCard(isToy?'follow':'local')+FOLLOW_REWARD+toyLine(),
      footer:'<button class="btn btn-ghost" data-act="modal-close">稍后再说</button>'+
        (isToy?'<button class="btn" data-act="toy-refresh">重新检测</button>':'')+
        '<button class="btn" data-act="open-space">打开 UP 主主页</button>'});
    var b=document.getElementById('btn-do-follow');
    if(b) b.onclick=function(){
      if(isToy){
        Toy.openAuthor();
        this.textContent='已打开 B 站';
        UI.toast('已跳转 UP 主主页','关注后回到这里点「重新检测」','');
      }else{
        // 端外演练：打开本地开关，便于自查解锁内容
        U.store.set('followed',true);
        UI.closeModal();
        renderSlots();
        if(currentView==='market') UI.renderMarket();
        if(currentView==='pass') UI.renderPass();
        UI.toast('本地演练：已解锁','发布到 B 站 Toy 后会改用真实关注检测','gold');
      }
    };
  }

  /* 特别鸣谢：第二轮提议里反馈过问题的玩家 */
  function creditsBlock(){
    var c=window.CREDITS;
    if(!c||!(c.names||[]).length) return '';
    var names=c.names.map(function(n){
      /* 原文档里有几位玩家的昵称是 emoji，复制到 docx 时被替换成了不可见字符
         （U+FFF4 之类），这里统一剔除；剔完为空就给个中性称呼，别留空白胶囊 */
      var show=String(n==null?'':n)
        .replace(/[\u200B-\u200F\uFEFF\uFFF0-\uFFFF\u3164\u115F\u2800]/g,'')
        .trim();
      return '<span class="cr-name'+(show?'':' cr-blank')+'">'+
        U.esc(show||'一位不愿署名的玩家')+'</span>';
    }).join('');
    return '<div class="cr-wrap">'+
      '<div class="cr-title">'+U.esc(c.title||'特别鸣谢')+'</div>'+
      (c.sub?'<div class="cr-sub">'+U.esc(c.sub)+'</div>':'')+
      '<div class="cr-list">'+names+'</div>'+
      (c.note?'<div class="cr-note">'+U.esc(c.note)+'</div>':'')+
    '</div>';
  }

  function openAbout(){
    var ver=window.GAME_VER||'3.0.9';
    var logs=(window.CHANGELOG||[]).map(function(c,i){
      var items=c.items.map(function(x){return '<li>'+x+'</li>';}).join('');
      return '<div class="cl-item'+(i===0?' now':'')+'">'+
        '<div class="cl-head"><b>v'+c.v+'</b>'+
          (i===0?'<span class="cl-tag">当前版本</span>':'')+
          '<span class="cl-name">'+U.esc(c.t||'')+'</span>'+
          '<span class="cl-date">'+U.esc(c.d||'')+'</span></div>'+
        '<ul class="cl-ul">'+items+'</ul></div>';
    }).join('');

    UI.modal({title:'关于《航司企划》',
      sub:'Airlines Projects · v'+ver+(window.GAME_VER_NOTE?' · '+GAME_VER_NOTE:''),
      wide:true,
      body:(window.Community?Community.card():'')+
        '<div class="small" style="line-height:1.9;color:#495563">'+
        '你接手一家只有 800 万现金的初创航空公司。租下第一架支线客机，开通第一条航线，'+
        '在油价、竞争与机况之间活下去，然后把它变成一家飞遍全球的航司。<br><br>'+
        '<b>玩法</b>：租赁/购买飞机 → 开通航线（开通后自己挑飞机）→ 调整票价与服务 → 一键检修 → 贷款扩张。<br>'+
        '<b>涂装</b>：机身、机腹、腰线、尾翼图案、航徽、文字全部可自定义，全机队联动。<br>'+
        '<b>机队</b>：'+AIRCRAFT.length+' 种机型，从 C909、ATR42 到 A380、协和。<br>'+
        '<b>机场</b>：'+AIRPORTS.length+' 座机场（含 4F/4E/4D/4C 各级），按七大地理分区浏览，地图上点航线可看航线数据。<br><br>'+
        '<span class="muted">本作为 HTML5 单机游戏 + B 站异步联机（排行榜与好友靠文本码传递，无需房间）。'+
        '地图数据来自 Natural Earth。</span>'+
        '</div>'+
        creditsBlock()+
        '<div class="cl-wrap"><div class="cl-title">更新日志</div><div class="cl-list">'+logs+'</div></div>',
      footer:'<button class="btn btn-primary" data-act="modal-close">开始经营</button>'});
  }

  /* ================= 启动更新日志弹窗 =================
     每次打开游戏先弹一次当版更新内容；「全部版本」跳到关于本作里回看历史。 */
  var clShown=false;
  function showChangelog(force){
    if(clShown&&!force) return;
    var cl=(window.CHANGELOG||[])[0];
    if(!cl) return;
    if(!document.getElementById('modal-root').classList.contains('hidden')) return;
    clShown=true;
    var tier=window.Pass?Pass.tier():0;
    var sanlian=!!(window.Toy&&Toy.sanlian?Toy.sanlian():U.store.get('sanlian',false));
    UI.modal({title:'v'+cl.v+' 更新内容',
      sub:(cl.t?cl.t+' · ':'')+(window.GAME_VER_NOTE||''),wide:true,
      body:'<div class="cl-pop">'+
        '<div class="cl-pop-hd"><span class="cl-ver">v'+U.esc(cl.v)+'</span>'+
          '<span class="cl-date">'+U.esc(cl.d||'')+'</span></div>'+
        '<ul class="cl-ul">'+cl.items.map(function(x){return '<li>'+x+'</li>';}).join('')+'</ul>'+
        (tier<2?('<div class="cl-tip">本版本的<strong>子公司 / 收购 / 旗舰机型购买权</strong>属于至尊通行证权益：'+
          '关注 UP 主 + 三连 '+(window.GAME_BVID||'')+' 即可解锁。'+(sanlian?'（已记录三连）':'')+'</div>'):'')+
        '</div>',
      footer:'<button class="btn btn-ghost" data-act="cl-all">全部版本</button>'+
        (tier<2?'<button class="btn btn-gold" data-act="pass-sanlian">去三连解锁至尊</button>':'')+
        '<button class="btn btn-primary" data-act="modal-close">开始经营</button>'});
  }
  App.showChangelog=showChangelog;

  /* ================= 至尊通行证 · 三连验证 ================= */
  function triRow(label,txt,state){
    var tag=state==='ok'?'<span class="tag ok">已完成</span>':
            state==='wait'?'<span class="tag">检测中</span>':
            state==='na'?'<span class="tag">无法检测</span>':
            '<span class="tag warn">待完成</span>';
    return '<div class="tri-row"><span class="tri-k">'+label+'</span>'+
      '<span class="tri-v">'+(txt||'')+'</span>'+tag+'</div>';
  }
  function openTriple(){
    var T=(window.Toy&&Toy.triple)?Toy.triple():{checked:false};
    var fol=window.Toy?!!Toy.followed():!!U.store.get('followed',false);
    var state=function(ok){ return T.pending?'wait':(T.checked?(T.err?'na':(ok?'ok':'no')):'no'); };
    var st;
    if(T.pending) st='正在读取你在 B 站的点赞 / 投币 / 收藏状态…';
    else if(!T.checked) st='点「重新检测」读取当前状态';
    else if(T.err) st=(window.Toy&&Toy.tripleText)?Toy.tripleText():('检测没拿到结果（'+U.esc(T.err)+'）');
    else if(T.ok) st='三连已确认，至尊通行证生效';
    else st='还差几步，去视频页补完再回来';
    UI.modal({title:'至尊通行证 · 三连验证',sub:'本地离线版 · 检测已按完成处理',
      body:'<div class="tri-list">'+
          triRow('关注 UP 主','',state(fol))+
          triRow('点赞','',state(T.like))+
          triRow('投币',T.coin>0?('已投 '+T.coin+' 枚'):'',state(T.coin>0))+
          triRow('收藏','',state(T.fav))+
        '</div>'+
        '<div class="tri-st'+(T.ok?' ok':'')+'">'+st+'</div>'+
        '<div class="small muted" style="margin-top:8px;line-height:1.75">'+
          '本地离线版不再连接 B 站接口，四项检测均直接返回已完成。'+
          '<br>至尊权益：经验 ×2、100 级专属奖励、旗舰机型购买权、子公司与收购、限定彩绘。</div>',
      footer:'<button class="btn btn-ghost" data-act="modal-close">稍后</button>'+
        '<button class="btn" data-act="pass-video">去视频页</button>'+
        '<button class="btn '+(T.ok?'btn-ghost':'btn-gold')+'" data-act="pass-triple-check">重新检测</button>'+
        (T.ok?'<button class="btn btn-primary" data-act="modal-close">继续经营</button>':'')});
  }
  App.openTriple=openTriple;

  /* ================= 新建流程 ================= */
  function openWizard(slot){
    /* 云端这个机位有档、本机却是空的 —— 玩家很可能是「更新后本地被清」，
       这时候新建会直接把名字占掉，容易让玩家误以为云端那份也没了。
       先确认一次，默认引导去恢复。 */
    var cr=cloudRemote[slot];
    if(cr&&cr.ts){
      UI.confirm('云端还有这份存档',
        '<div class="small" style="line-height:1.9">SLOT 0'+slot+' 在云端有一份 <b>'+
        U.esc(cr.name||'存档')+'</b>（第 '+(cr.day||1)+' 天 · 现金 '+U.money(cr.cash||0)+'）。<br>'+
        '<span class="muted">新建会占用这个机位。建议先把云端那份恢复回来——恢复后本机就有了，'+
        '再决定要不要重开。</span></div>',
        '先恢复云端',function(){
          loadCloudSlot(slot);
        },{cancelText:'仍要新建',onCancel:function(){ startWizard(slot); }});
      return;
    }
    startWizard(slot);
  }
  function startWizard(slot){
    wizard={step:0, livery:null, hq:'CTU', editor:null, slot:slot};
    $('#screen-boot').classList.add('hidden');
    $('#screen-new').classList.remove('hidden');
    $('#inp-name').value='云雀航空';
    $('#inp-code').value='AL';
    $('#inp-callsign').value='SKYLARK';
    buildSuggest();
    buildHqPicker();
    setStep(0);
  }

  function buildSuggest(){
    var names=['云雀航空','长风航空','赤道航空','北纬三十度','青鸟航空','远山航空','白鹭航空','星野航空'];
    $('#name-suggest').innerHTML='<span class="small muted" style="align-self:center;margin-right:4px">试试：</span>'+
      names.map(function(n){return '<button class="chip" data-act="pick-name" data-name="'+n+'">'+n+'</button>';}).join('');
  }

  function setStep(n){
    wizard.step=n;
    document.querySelectorAll('.new-pane').forEach(function(p){
      p.classList.toggle('hidden',+p.dataset.pane!==n);
    });
    document.querySelectorAll('#new-steps li').forEach(function(li){
      li.classList.toggle('on',+li.dataset.step===n);
    });
    document.querySelectorAll('#new-dots i').forEach(function(d,i){d.classList.toggle('on',i===n);});
    $('#new-step-label').textContent='0'+(n+1)+' / 03 · '+['命名','涂装','总部'][n];
    $('#btn-new-next').textContent=n===2?'成立航空公司':'下一步';
    $('#btn-new-back').style.visibility=n===0?'hidden':'visible';

    if(n===1&&!wizard.editor){
      var name=$('#inp-name').value.trim()||'云雀航空';
      var base=Livery.base();
      base.title=name;
      base.sub=($('#inp-callsign').value||'AIRLINES').toUpperCase()+' AIRLINES';
      wizard.editor=Livery.editor($('#livery-editor'),base,{type:'C909'});
    }
    if(n===2) renderHqPreview();
  }

  function buildHqPicker(){
    var list=AIRPORTS.filter(function(a){return a.t<=2;}).sort(function(a,b){return b.pax-a.pax;});
    $('#hq-picker').innerHTML=
      '<div class="hq-list" id="hq-list">'+
        '<div style="padding:10px 12px;border-bottom:1px solid var(--line);position:sticky;top:0;background:#fff;z-index:2">'+
          '<input id="hq-search" placeholder="搜索城市 / 机场 / 三字码" style="width:100%;height:32px;border:1px solid var(--line-2);border-radius:4px;padding:0 10px;font-size:12.5px;outline:none">'+
        '</div>'+
        list.map(function(a){
          return '<div class="hq-row'+(a.c===wizard.hq?' on':'')+'" data-act="pick-hq" data-code="'+a.c+'" data-search="'+a.c+a.city+a.name+'">'+
            '<span class="hq-code">'+a.c+'</span>'+
            '<span><span class="hq-nm">'+a.city+' · '+a.name+'</span><br><span class="hq-city">'+U.esc(a.country)+' · 年客流 '+a.pax+'M</span></span>'+
            '<span class="hq-tier '+(a.t===1?'t1':'')+'">'+(a.t===1?'枢纽':'干线')+'</span></div>';
        }).join('')+
      '</div>'+
      '<div class="hq-preview" id="hq-preview"></div>';
    var search=$('#hq-search');
    search.oninput=function(){
      var q=this.value.toLowerCase();
      document.querySelectorAll('#hq-list .hq-row').forEach(function(r){
        r.style.display=r.dataset.search.toLowerCase().indexOf(q)>=0?'':'none';
      });
    };
    renderHqPreview();
  }

  function renderHqPreview(){
    var box=$('#hq-preview'); if(!box) return;
    var a=AIRPORT_BY_CODE[wizard.hq];
    var reach=AIRPORTS.filter(function(x){return x.c!==a.c&&U.dist(a,x)<=2225;});
    var best=reach.map(function(x){
      var d=World.routeDemand(a,x);
      return {ap:x,d:d.demand,dist:U.dist(a,x)};
    }).sort(function(x,y){return y.d-x.d;}).slice(0,3);
    box.innerHTML='<div><div class="hq-pv-head"><span class="hq-pv-code">'+a.c+'</span>'+
      '<span><span class="hq-pv-name">'+a.city+' · '+a.name+'</span><br><span class="hq-pv-city">'+U.esc(a.country)+' · '+(a.t===1?'国际枢纽':'干线机场')+'</span></span></div></div>'+
      '<div class="hq-stat-grid">'+
        '<div class="hq-stat"><span>初始时刻</span><b>4 个</b></div>'+
        '<div class="hq-stat"><span>年旅客量</span><b>'+a.pax+' M</b></div>'+
        '<div class="hq-stat"><span>C909 可达</span><b>'+reach.length+' 个机场</b></div>'+
        '<div class="hq-stat"><span>区域</span><b>'+REGION_NAME[a.r]+'</b></div>'+
      '</div>'+
      '<div><div class="panel-title">开局推荐航线</div>'+best.map(function(b){
        return '<div class="mp-row"><span>'+b.ap.c+' '+b.ap.city+'</span><b>'+b.dist.toLocaleString()+'km · '+b.d+'人/天</b></div>';
      }).join('')+'</div>'+
      '<div class="hq-reach">总部决定了你的初始棋盘。枢纽机场需求大但时刻贵且竞争激烈；干线机场更容易做独飞航线。</div>';
  }

  function wizardNext(){
    if(wizard.step===0){
      var name=$('#inp-name').value.trim();
      var call=($('#inp-callsign').value||'').trim().toUpperCase();
      var code=($('#inp-code').value||'AL').trim().toUpperCase();
      if(!name){UI.toast('还差个名字','给你的航司起个名字吧','bad');return;}
      if(wizard.editor){
        wizard.editor.apply({title:name,sub:(call||'AIRLINES')+' AIRLINES'});
      }
      setStep(1);
    } else if(wizard.step===1){
      setStep(2);
    } else {
      startNew();
    }
  }

  function startNew(){
    /* 最后一道闸：这个机位如果其实已经有存档（索引丢了 / 读档判空），
       直接 newGame + save 会把老档挤成备份。先提醒一次。 */
    var hasLocal=!!(window.Save&&Save.read&&Save.read(wizard.slot));
    if(hasLocal){
      UI.confirm('这个机位已有存档',
        '<div class="small" style="line-height:1.9">SLOT 0'+wizard.slot+' 本机其实存着一份存档，'+
        '新建会把它压成备份（仍可在「找回存档」里捞回）。<br>'+
        '<span class="muted">如果你是想接着玩，点「取消」回到标题页读档。</span></div>',
        '仍要新建',function(){ doStartNew(); },{danger:true});
      return;
    }
    doStartNew();
  }
  function doStartNew(){
    var nm=$('#inp-name').value.trim()||'云雀航空';
    var cl=($('#inp-callsign').value||'SKYLARK').toUpperCase();
    var data={
      slot:wizard.slot,
      name:nm,
      code:($('#inp-code').value||'AL').toUpperCase(),
      callsign:cl,
      livery:wizard.editor?wizard.editor.get():Livery.base(),
      hq:wizard.hq
    };
    data.livery.title=data.name;
    State.newGame(data);
    State.save(wizard.slot,true);
    $('#screen-new').classList.add('hidden');
    showLoading('正在组建航空公司…');
    afterPaint(function(){
      bootIntoGame({ fresh:true });
    });
  }

  /* ================= 读档：走加载页 ================= */
  function loadSlot(slot){
    showLoading('正在读取存档…');
    afterPaint(function(){
      var okLoad=false, err=null;
      try{ okLoad=!!State.load(slot); }
      catch(e){ err=e; }
      /* v5.0.1：主档 + 备份都读不出时，先尝试从 IndexedDB 镜像回填一次再读。
         平台更新清缓存会把 localStorage 抹掉，但镜像通常还在；
         以前这里直接判「读不出来」弹找回存档，玩家其实白走一步。 */
      if(!okLoad&&!err&&window.Save&&Save.mirrorRestore){
        hideLoading();
        Save.mirrorRestore().then(function(){
          err=null;
          try{ okLoad=!!State.load(slot); }
          catch(e2){ err=e2; }
          finishLoadSlot(slot,okLoad,err);
        },function(){
          finishLoadSlot(slot,okLoad,err);
        });
        return;
      }
      finishLoadSlot(slot,okLoad,err);
    });
  }
  function finishLoadSlot(slot,okLoad,err){
    if(err){
      hideLoading();
      console.error('[load] 读档异常',err);
      /* 读档过程中抛异常（老存档字段类型不对）也要让玩家知道去哪救，
         而不是点一下没反应、以为存档没了 */
      UI.confirm('这份存档读取失败',
        '<div class="small" style="line-height:1.9">解析过程中出错了：<br>'+
        '<span class="muted">'+U.esc((err&&err.message)||'未知错误')+'</span><br><br>'+
        '可以用「找回存档」扫描本机与云端的记录，'+
        '挑一份能读的恢复到这个机位。</div>',
        '去找回存档',function(){ openSalvage(); });
      return;
    }
    if(!okLoad){
      hideLoading();
      UI.confirm('这份存档读不出来',
        '<div class="small" style="line-height:1.9">存档可能已损坏，或者被平台清理了。<br><br>'+
        '「找回存档」会把本机备份、本机镜像和云端记录全部翻出来，'+
        '一般都能捞回一份。</div>',
        '去找回存档',function(){ openSalvage(); });
      return;
    }
    stepLoading('正在编排航线与机队…',45);
    bootIntoGame({ fromLoad:true });
  }

  /* 进入游戏的统一入口：建地图 → 首屏渲染都在加载页后面做完，
     最后等地图纹理就绪再收加载页（首次要现算纹理，之后走缓存几乎瞬时）。 */
  function bootIntoGame(opt){
    opt=opt||{};
    stepLoading('正在铺设跑道…',60);
    enterGame();
    stepLoading('正在准备地图…',82);
    var ready=(window.MapView&&MapView.warm)?MapView.warm():null;
    var finish=function(){
      stepLoading('就绪',100);
      hideLoading();
      if(opt.fromLoad&&State.lastLoad&&State.lastLoad.recovered){
        UI.toast('已从备份恢复','主存档读取失败，自动回退到上一份备份','gold');
      }
      if(opt.fresh){
        setTimeout(function(){
          UI.toast('航空公司成立','点击地图上的金色星标（总部）开始','gold');
        },420);
      }
    };
    if(ready&&ready.then) ready.then(finish,finish); else finish();
  }

  /* ================= 进入游戏 ================= */
  var eventsBound=false;
  function enterGame(){
    $('#screen-boot').classList.add('hidden');
    $('#screen-new').classList.add('hidden');
    $('#screen-game').classList.remove('hidden');
    speed=(G().settings&&G().settings.speed)||1;
    applyTheme((G().settings&&G().settings.theme)||U.store.get('theme','light'));
    document.querySelectorAll('#speed-ctl button').forEach(function(b){
      b.classList.toggle('on',+b.dataset.sp===speed);
    });
    MapView.init();
    MapView.onAirport=function(code){
      UI.openAirportPanel(code);
      MapView.select(code,null);
      MapView.focus(code,Math.max(2.4,0));
    };
    MapView.onRoute=function(id){
      /* 点航线 → 右侧弹出 Flightradar24 风格的数据卡（航线详情竖排面板） */
      var r=State.routeById(id);
      if(!r) return;
      MapView.select(null,id);
      MapView.showRoute(id);
    };
    MapView.onPlane=function(uid){
      UI.openPlane(uid);
    };
    UI.renderAll();
    updateTop();
    /* 手机竖屏可视宽度小，初始缩放别太近，先给个大致范围 */
    MapView.focus(G().airline.hq,window.innerWidth<700?1.0:1.6);
    Tutorial.init();
    initRailNav();
    startLoop();
    startHeartbeat();
    if(window.AI&&AI.mount) AI.mount();
    /* 每次打开游戏先看一眼这次更新了什么 */
    setTimeout(function(){ showChangelog(); },700);
    if(eventsBound) return;
    eventsBound=true;
    State.on(function(type,data){
      if(type==='monthly'){monthlyQueue.push(data);}
      if(type==='livery'||type==='rename'){UI.renderAll();if(currentView==='map')MapView.refresh();updateTop();}
      /* 只重画当前看得见的视图：以前这里无条件重画机队+航线+降落三个视图，
         一键领通行证那种"连发几十个事件"的场景会把这个成本放大几十倍。 */
      if(type==='fleet'||type==='routes'){
        if(currentView==='fleet') UI.renderFleet();
        if(currentView==='routes') UI.renderRoutes();
        if(currentView==='fly') UI.renderFly();
        if(currentView==='map') MapView.refresh();
        updateTop();
      }
      if(type==='cash'||type==='finance'){updateTop();}
      if(type==='pass'){if(currentView==='pass') UI.renderPass();}
      if(type==='service'){UI.renderService();updateTop();}
      if(type==='airports'){
        if(currentView==='airports') UI.renderAirports();
        if(currentView==='map') MapView.refresh();
      }
      if(type==='research'){if(currentView==='research') UI.renderResearch();}
      if(type==='safety'){
        updateTop();
        if(currentView==='safety') UI.renderSafety();
        if(currentView==='fleet') UI.renderFleet();
      }
      if(type==='company'){
        if(currentView==='subs') UI.renderSubs();
        updateTop();
        if(currentView==='map'&&MapView&&MapView.refresh) MapView.refresh();
      }
      if(type==='day'){
        updateTop();
        /* 每游戏日一次全页重建（机队/航线页 20–70 ms）是「玩着玩着卡一下」
           的另一半原因 —— 而玩家其实看不出「第 N 天」这一瞬间页面重排了。
           合并成一次、延后到空闲帧，并把重复触发折叠成一次。 */
        scheduleDayRender();
      }
    });
  }

  var topLogoKey='';
  /* 「新的一天」触发的整页重绘：延迟 600 ms + 合并。
     地图页本来就由它自己的 rAF 画飞机，这里只补航线/机场。 */
  var dayRenderTimer=null;
  function scheduleDayRender(){
    if(dayRenderTimer) return;
    dayRenderTimer=setTimeout(function(){
      dayRenderTimer=null;
      var g=G(); if(!g) return;
      if(currentView==='map'){ MapView.refresh(); return; }
      /* 只重画当前视图，且机队页保持玩家已经展开的页数 */
      UI.renderView(currentView);
    },600);
  }
  /* v5.0.0（#73）：深色 UI。挂在 body.dark 上，配色全部走 CSS 变量覆盖，
     地图 / 小游戏 / 飞机渲染仍是 canvas / SVG，不动它们。 */
  function applyTheme(t){
    var dark=(t==='dark');
    document.body.classList.toggle('dark',dark);
    var ic=document.getElementById('theme-ic');
    if(ic) ic.textContent=dark?'日':'夜';
    var b=document.getElementById('btn-theme');
    if(b) b.title=dark?'切换到浅色':'切换到深色';
    try{ U.store.set('theme',dark?'dark':'light'); }catch(e){}
    var g=G();
    if(g&&g.settings) g.settings.theme=dark?'dark':'light';
  }
  function toggleTheme(){
    var dark=document.body.classList.contains('dark');
    applyTheme(dark?'light':'dark');
    UI.toast(dark?'已切换到浅色':'已切换到深色',dark?'回到日间配色':'夜间配色已开启','');
  }

  function updateTop(){
    var g=G(); if(!g) return;
    $('#tb-airline').textContent=g.airline.name;
    $('#tb-code').textContent=g.airline.code+' · '+g.airline.callsign;
    $('#stat-cash').textContent=U.money(g.cash);
    $('#stat-cash').classList.toggle('neg',g.cash<0);
    $('#stat-net').textContent=U.money(State.netWorth());
    $('#stat-rep').textContent=Math.round(g.rep);
    $('#rep-fill').style.width=U.clamp(g.rep,0,100)+'%';
    /* v5.0.0（#57）：日期改成「2026年3月5日 08:30」，不再显示「第 N 天」 */
    $('#stat-date').textContent=U.dateFull(State.day(),State.hourOfDay());
    /* 航徽是 SVG 字符串，拼一次 + innerHTML 解析一次都不便宜；
       而这东西只有换涂装才会变，没必要每秒重建 4 次 */
    var lv=g.airline.livery;
    var key=(lv.logo||'')+'|'+(lv.logoColor||'')+'|'+(lv.logoLetter||'')+'|'+(lv.tail||'');
    if(key!==topLogoKey){
      topLogoKey=key;
      $('#tb-logo').innerHTML=ACRender.mark(lv.logo,lv.logoColor||'#fff',22,lv.logoLetter);
      $('#tb-logo').style.background=lv.tail;
    }
  }

  /* ================= 主循环 ================= */
  /* ================= 3 分钟心跳存档 =================
     玩家的核心抱怨是「玩着玩着没存上」。定时器必须和游戏内的模拟时钟解耦：
     暂停、切到后台、手机锁屏时 tick 可能根本不跑，但存档不能停。
     所以这里用真实时间 setInterval：
       · 每 3 分钟：本地保存一次（State.save）
       · 每 3 分钟：云端同步一次（Save.auto，内部仍走防覆盖保护）
     另外页面被隐藏 / 关闭前再补一次本地保存，尽量减少「最后一次操作」丢失。 */
  var hbTimer=null, hbLastLocal=0, hbLastCloud=0, hbFlushed=false;

  /* 云端同步失败要在右下角明确告诉玩家（v4.1.0）。
     以前 Save.auto 的返回值直接被丢掉 —— 云端一直失败，玩家毫不知情，
     以为云存档在保护自己，直到换设备才发现没有。
     节流：同一类失败 5 分钟最多提示一次，避免刷屏。 */
  var cloudWarnAt=0, cloudOkAt=0;
  function noteCloud(r){
    if(!r) return;
    if(r.ok){
      /* 为了让本档传上去而腾挪了其它存档位的云端副本 —— 必须告诉玩家，
         否则他切到另一个机位时会以为「云端存档被清掉了」。 */
      if(r.dropped&&window.UI&&UI.toast){
        UI.toast('已腾出云端空间','为上传本档，清理了 '+r.dropped+' 个其它存档位的云端副本（本机存档完好，切过去会自动重传）','gold',false,9000);
        cloudWarnAt=Date.now();
        return;
      }
      /* 恢复成功后给一条小的绿色提示，让玩家知道云端又好了 */
      if(cloudWarnAt&&Date.now()-cloudWarnAt>60000&&Date.now()-cloudOkAt>600000){
        cloudOkAt=Date.now();
        if(window.UI&&UI.toast) UI.toast('云端已恢复',(r.parts||'')+' 片已写入','good');
      }
      return;
    }
    if(r.skip||r.blocked) return;      /* 节流中 / 防覆盖保护：不是故障 */
    if(Date.now()-cloudWarnAt<300000) return;
    cloudWarnAt=Date.now();
    var hint=(window.Save&&Save.cloudHint)?Save.cloudHint(r):(r.msg||'');
    if(window.UI&&UI.toast){
      UI.toast('云端存档未同步',hint+'。本机存档不受影响，可到「云存档」手动重试','bad');
    }
  }
  App.noteCloud=noteCloud;

  function heartbeat(force){
    if(!G()) return;
    var t=Date.now();
    var okLocal=null;
    /* v3.9.9：本地从 3 分钟缩到 45 秒。B 站大退是直接杀 WebView，
       页面关闭事件不一定能跑到，靠 3 分钟心跳最多丢三分钟进度；
       现在写一份档只要 2~3 ms，45 秒一次几乎无感。
       云端仍保持 3 分钟（Toy 是共享频控，不能提频）。 */
    if(force||t-hbLastLocal>=45000){
      hbLastLocal=t;
      okLocal=State.save(null,true);
      flashSaved(okLocal===false);
      /* 关页/切后台时，如果本地写失败了，至少让玩家在离开前看到 */
      if(okLocal===false&&force&&window.UI&&UI.toast){
        UI.toast('本机存档没能写入','已转存本机镜像，请在「云存档」里手动上传一次','bad');
      }
    }
    if(force||t-hbLastCloud>=180000){
      hbLastCloud=t;
      if(window.Save&&Save.auto) Save.auto(false).then(noteCloud,function(){});
    }
  }
  function startHeartbeat(){
    if(hbTimer) clearInterval(hbTimer);
    hbLastLocal=Date.now(); hbLastCloud=Date.now();
    hbTimer=setInterval(function(){ heartbeat(false); },15000);   // 15s 检查一次，内部按 45 秒节流
    if(!hbFlushed){
      hbFlushed=true;
      document.addEventListener('visibilitychange',function(){
        if(document.visibilityState==='hidden') heartbeat(true);
      });
      /* freeze/resume 是 Chrome 的页面生命周期事件：B 站部分版本的
         WebView 会先冻结页面再杀进程，这时 pagehide 不一定触发。 */
      document.addEventListener('freeze',function(){ heartbeat(true); });
      window.addEventListener('pagehide',function(){ heartbeat(true); });
      window.addEventListener('beforeunload',function(){ heartbeat(true); });
    }
  }

  function startLoop(){
    if(tickTimer) clearInterval(tickTimer);
    tickTimer=setInterval(function(){
      var g=G(); if(!g) return;
      // 执飞小游戏期间暂停经营模拟，避免两套时间轴打架
      if(window.MG&&MG.isOpen){updateTop();return;}
      if(speed>0){
        var dt=0.0625*speed;      // 250ms 推进 0.0625 游戏小时 → 1 秒 ≈ 15 分钟游戏时间
        Sim.tick(dt);
        g.played+=dt;
      }
      if(Tutorial.active) Tutorial.check();
      if(window.Profile&&Date.now()-lastTitleCheck>1200){ lastTitleCheck=Date.now(); Profile.watch(); }
      updateTop();
      /* 飞机的逐帧刷新交给 MapView 自己的 rAF（已限到 25fps），
         这里再画一次只是白干一遍同样的 DOM 写入 */
      if(monthlyQueue.length){
        var rep=monthlyQueue.shift();
        /* v5.0.0（#57）：月报不再抢屏弹窗 —— 改成右下角一条可读的提示，
           想看细节去「财务 → 年度财报」，经营节奏不会被打断 */
        UI.toast('月度财报 · '+(rep.month||1)+' 月',
          '收入 '+U.money(rep.rev)+' · 支出 '+U.money(rep.cost)+' · 净利 '+U.money(rep.profit),
          rep.profit>=0?'good':'bad', false, 4600);
        State.save(null,true);
      }
      /* 事故通报 / 善后：等玩家自己关掉当前弹窗再弹，不硬抢 */
      if(window.Accident&&!accidentOpening&&Accident.hasQueue()&&!(window.MG&&MG.isOpen)){
        var mo=document.getElementById('modal-root');
        if(mo&&mo.classList.contains('hidden')){
          var ev=Accident.shift();
          if(ev){
            accidentOpening=true;
            /* 出事先停下来：让玩家看清报纸与报告 */
            speed=0;
            document.querySelectorAll('#speed-ctl button').forEach(function(b){b.classList.toggle('on',+b.dataset.sp===0);});
            if(G()) G().settings.speed=0;
            setTimeout(function(){
              try{
                if(ev.kind==='paper') UI.openPaper(ev.id);
                else if(ev.kind==='aftermath') UI.openAftermath(ev.id);
                else if(ev.kind==='report') UI.openReport(ev.id,0);
              }catch(err){ console.error('[accident] 弹窗失败',err); }
              finally{ accidentOpening=false; }
            },160);
          }
        }
      }
      if(Date.now()-lastSave>45000){
        lastSave=Date.now();
        flashSaved(State.save(null,true)===false);
        if(window.Save&&Save.auto) Save.auto().then(noteCloud,function(){});   // 云端节流同步（2.5 分钟一次）
      }
    },250);
  }

  /* ================= 视图切换 ================= */
  /* 哪些视图在数据量大了以后会明显阻塞主线程（机队卡片一架一个 17KB SVG） */
  function heavyView(view){
    var g=G(); if(!g) return false;
    if(view==='fleet'||view==='market') return (g.fleet||[]).length>24;
    if(view==='routes'||view==='peers') return (g.routes||[]).length>24;
    return false;
  }

  App.getSpeed=function(){ return speed; };
  App.setSpeed=function(v){
    speed=U.clamp(+v||0,0,8);
    if([0,1,2,4,8].indexOf(speed)<0) speed=1;
    document.querySelectorAll('#speed-ctl button').forEach(function(b){
      b.classList.toggle('on',+b.dataset.sp===speed);
    });
    if(G()) G().settings.speed=speed;
  };

  App.switchView=function(view){
    currentView=view;
    /* 机队超过一屏时回到第一页：不然上次展开的 200 张会一直跟着你 */
    if(view==='fleet'&&UI.resetFleetPage) UI.resetFleetPage();
    document.querySelectorAll('.rail button').forEach(function(b){b.classList.toggle('on',b.dataset.view===view);});
    document.querySelectorAll('.view').forEach(function(v){v.classList.toggle('hidden',v.id!=='view-'+view);});
    if(view==='map'){
      MapView.refresh();
      // 回到地图时续上之前打开的飞机面板
      var p=document.getElementById('map-panel');
      if(UI._lastPlane&&p&&!p.classList.contains('hidden')) UI.openPlane(UI._lastPlane);
      rafDefer(function(){ syncRailNav(true); });
      return;
    }
    if(heavyView(view)){
      /* 先亮条、让出两帧、再渲染：顺序必须是这个，否则浏览器根本来不及
         把那条忙碌条画出来，玩家看到的还是「点了没反应然后突然好了」。 */
      busy(true);
      afterPaint(function(){
        try{ UI.renderView(view); }
        finally{
          busy(false);
          rafDefer(function(){ syncRailNav(true); });
        }
      });
      return;
    }
    UI.renderView(view);
    /* 底栏高亮居中要读 getBoundingClientRect —— 那是强制同步布局。
       刚写完一大片 innerHTML 就地测，浏览器必须把整页重排一遍，
       机队页 120 架时这一步能吃掉 100 ms 以上。挪到下个渲染帧再做。 */
    rafDefer(function(){ syncRailNav(true); });
  };

  /* ================= 手机底栏左右箭头 =================
     竖屏放不下 11 个入口，默认只露出前几个，剩下的要横向滑出来。
     这里做两件事：①两侧按"还有没有内容"显示小箭头；②第一次进游戏给一句提示。 */
  var railNavBound=false, railHintTimer=null;
  function railIsNarrow(){
    return !!(window.matchMedia&&window.matchMedia('(max-width:760px)').matches);
  }
  function hideRailHint(seen){
    var el=document.getElementById('rail-hint');
    if(el) el.classList.add('hidden');
    clearTimeout(railHintTimer);
    if(seen) U.store.set('railHintSeen',1);
  }
  function showRailHint(){
    var el=document.getElementById('rail-hint');
    if(!el||!el.classList.contains('hidden')) return;
    if(U.store.get('railHintSeen',0)) return;
    /* 新手引导条正占着底栏上方这块位置，提示气泡会被它盖住 —— 等它收起来再弹 */
    var coach=document.getElementById('coach');
    if(coach&&!coach.classList.contains('hidden')){
      clearTimeout(railHintTimer);
      railHintTimer=setTimeout(showRailHint,3500);
      return;
    }
    el.classList.remove('hidden');
    clearTimeout(railHintTimer);
    railHintTimer=setTimeout(function(){ hideRailHint(true); },7000);
  }
  function syncRailNav(centerActive){
    var rail=document.getElementById('rail');
    var l=document.getElementById('rail-nav-l'), r=document.getElementById('rail-nav-r');
    if(!rail||!l||!r) return;
    var narrow=railIsNarrow();
    var max=rail.scrollWidth-rail.clientWidth;
    /* 切视图时把当前项滚到中间，别让高亮项躲在屏幕外看不见 */
    if(centerActive&&narrow&&max>6){
      var on=rail.querySelector('button.on');
      if(on){
        var rr=rail.getBoundingClientRect(), br=on.getBoundingClientRect();
        var delta=(br.left-rr.left)-(rail.clientWidth-br.width)/2;
        rail.scrollLeft=Math.max(0,Math.min(max,rail.scrollLeft+delta));
      }
    }
    var x=rail.scrollLeft;
    var scrollable=narrow&&max>6;
    l.classList.toggle('show',scrollable&&x>4);
    r.classList.toggle('show',scrollable&&x<max-4);
    if(scrollable&&x<max-4) showRailHint();
  }
  function initRailNav(){
    if(railNavBound) return;
    var rail=document.getElementById('rail');
    var l=document.getElementById('rail-nav-l'), r=document.getElementById('rail-nav-r');
    if(!rail||!l||!r) return;
    railNavBound=true;
    var tick=false;
    rail.addEventListener('scroll',function(){
      hideRailHint(true);
      if(tick) return;
      tick=true;
      (window.requestAnimationFrame||function(f){setTimeout(f,16);})(function(){
        tick=false; syncRailNav(false);
      });
    },{passive:true});
    function nudge(dir){
      hideRailHint(true);
      var step=Math.max(64,rail.clientWidth*0.7);
      if(rail.scrollBy) rail.scrollBy({left:dir*step,behavior:'smooth'});
      else rail.scrollLeft+=dir*step;
      setTimeout(function(){ syncRailNav(false); },360);
    }
    l.onclick=function(){ nudge(-1); };
    r.onclick=function(){ nudge(1); };
    var rt=null;
    window.addEventListener('resize',function(){
      clearTimeout(rt);
      rt=setTimeout(function(){ syncRailNav(false); },160);
    });
    setTimeout(function(){ syncRailNav(true); },420);
  }
  App.syncRailNav=syncRailNav;

  /* ================= 交互 ================= */
  var lastSfx = 0;
  function onClick(e){
    var t=e.target.closest('[data-act]');
    if(!t) return;
    var act=t.dataset.act;
    var g=G();

    /* 通用点击音：仅按钮/可点卡片，60ms 内不叠音 */
    if(window.Sound && !t.disabled){
      var now=Date.now();
      if(now-lastSfx>60){ lastSfx=now; Sound.play(act==='view'?'nav':'click'); }
    }

    switch(act){
      case 'modal-close': UI.closeModal(); break;
      case 'new-game': openWizard(+t.dataset.slot); break;
      case 'follow-hint': openFollow(); break;
      case 'del-save': {
        var slot=+t.dataset.slot;
        UI.confirm('删除存档','确定删除「'+(State.listSaves()[slot-1].name||'')+'」吗？此操作不可撤销。','删除',function(){
          State.removeSave(slot);renderSlots();
        },{danger:true});
        e.stopPropagation();
        break;
      }
      case 'load': {
        loadSlot(+t.dataset.slot);
        break;
      }
      case 'cloud-load': {
        loadCloudSlot(+t.dataset.slot);
        break;
      }
      case 'pick-name':
        $('#inp-name').value=t.dataset.name;
        break;
      case 'pick-hq':
        wizard.hq=t.dataset.code;
        document.querySelectorAll('#hq-list .hq-row').forEach(function(r){r.classList.toggle('on',r.dataset.code===wizard.hq);});
        renderHqPreview();
        break;
      case 'view': {
        if(!document.getElementById('modal-root').classList.contains('hidden')) UI.closeModal();
        App.switchView(t.dataset.view);
        break;
      }
      /* ---------- v4.0 资本市场 ---------- */
      case 'cap-invest': {
        var tid=t.dataset.id;
        /* 先按 id 精确还原，再退回列表；最后用卡片上带的数据兜底 ——
           弹窗停留期间榜单/对手数据刷新过也不会「已下架」 */
        var tgt=(Capital.targetById?Capital.targetById(tid):null)||
                Capital.targets().filter(function(x){return x.id===tid;})[0];
        if(!tgt&&t.dataset.value){
          tgt={id:tid,name:t.dataset.name||'标的公司',value:+t.dataset.value||0,
            perDay:+t.dataset.perday||0,kind:t.dataset.kind||'ai',
            routes:+t.dataset.routes||0,fleet:0,hq:''};
        }
        if(!tgt){ UI.toast('已经下架','这家公司不在市场上了','bad'); break; }
        var minA=Math.max(500000,Math.round(tgt.value*0.01));
        var holdP=tgt.holding?tgt.holding.stake:0;
        var maxA=Math.round((Capital.MAX_STAKE-holdP)*tgt.value);
        UI.modal({title:'投资 '+tgt.name,
          sub:U.money(tgt.value)+' 估值 · 日利润 '+U.money(tgt.perDay)+(holdP?(' · 已持有 '+(holdP*100).toFixed(1)+'%'):''),
          body:'<div class="small" style="line-height:1.9">投入金额（现金 '+U.money(G().cash)+'）</div>'+
            '<input id="cap-amt" type="number" min="'+minA+'" step="100000" value="'+Math.min(minA*5,maxA)+'" '+
              'style="width:100%;margin-top:6px;padding:8px 10px;border:1px solid #ddd;border-radius:6px;font:inherit">'+
            '<div class="small muted" style="margin-top:8px;line-height:1.8">'+
              '起投 '+U.money(minA)+'（1% 股权）· 最多再投 '+U.money(Math.max(0,maxA))+
              '<br>按持股比例每天分红，退出时按投入的 92% 回收。</div>',
          footer:'<button class="btn btn-ghost" data-act="modal-close">取消</button>'+
            '<button class="btn btn-primary" data-act="cap-invest-do" data-id="'+U.esc(tid)+'"'+
              ' data-name="'+U.esc(tgt.name||'')+'" data-value="'+(tgt.value||0)+'"'+
              ' data-perday="'+(tgt.perDay||0)+'" data-kind="'+(tgt.kind||'ai')+'"'+
              ' data-routes="'+(tgt.routes||0)+'">确认投资</button>'});
        break;
      }
      case 'cap-invest-do': {
        var amt=+(document.getElementById('cap-amt')||{}).value||0;
        var preset=null;
        if(t.dataset.value){
          preset={id:t.dataset.id,name:t.dataset.name||'标的公司',value:+t.dataset.value||0,
            perDay:+t.dataset.perday||0,kind:t.dataset.kind||'ai',routes:+t.dataset.routes||0,fleet:0,hq:''};
        }
        var ri=Capital.invest(t.dataset.id,amt,preset);
        if(!ri.ok){ UI.toast('投资失败',ri.msg,'bad'); break; }
        UI.closeModal();
        UI.toast('投资成功','持股 '+(ri.stake*100).toFixed(1)+'% · 预计日分红 '+U.money(ri.perDay),'gold');
        UI.renderPeers(); updateTop();
        break;
      }
      case 'cap-redeem': {
        var rr=Capital.redeem(t.dataset.id);
        if(!rr.ok){ UI.toast('退出失败',rr.msg,'bad'); break; }
        UI.toast('已退出投资','收回 '+U.money(rr.back),'good');
        UI.renderPeers(); updateTop();
        break;
      }
      case 'cap-accept': {
        var sh=+t.dataset.share||0.05;
        var cashGain=Math.round(Capital.myValue()*sh*0.95);
        UI.confirm('出让 '+(sh*100)+'% 股权',
          '<div class="small" style="line-height:1.9">立即获得 <b>'+U.money(cashGain)+'</b> 现金，'+
          '此后每天按 <b>'+(sh*100)+'%</b> 的比例把当日利润分给投资人。<br>'+
          '<span class="muted">可以随时按 112% 溢价回购。连续亏损时这份分出不设下限。</span></div>',
          '确认出让',function(){
            var ra=Capital.accept(sh);
            if(!ra.ok){ UI.toast('出让失败',ra.msg,'bad'); return; }
            UI.closeModal(); UI.renderPeers(); updateTop();
            UI.toast('融资到账',U.money(ra.cash),'gold');
          });
        break;
      }
      case 'cap-buyback': {
        var rb=Capital.buyback();
        if(!rb.ok){ UI.toast('回购失败',rb.msg,'bad'); break; }
        UI.toast('已回购全部外部股权','支出 '+U.money(rb.cost),'good');
        UI.renderPeers(); updateTop();
        break;
      }

      /* ---------- v4.0 子公司拍卖行 ---------- */
      case 'sub-bid': {
        var bid=Capital.bid(t.dataset.id);
        if(!bid.ok){ UI.toast('出价失败',bid.msg,bid.noRoom?'bad':''); break; }
        UI.toast('出价成功',U.money(bid.price),'gold');
        UI.renderPeers(); updateTop();
        break;
      }
      case 'sub-buy': {
        var bu=Capital.buyNow(t.dataset.id);
        if(!bu.ok){ UI.toast('买不下来',bu.msg,'bad'); break; }
        UI.toast('已买下子公司',bu.name+' · 接入 '+bu.fleet+' 架飞机 · '+U.money(bu.price),'gold');
        UI.renderPeers(); updateTop();
        break;
      }
      case 'sub-list': {
        var op=+t.dataset.op||0;
        var sub=G().subs[op-1];
        if(!sub){ UI.toast('找不到这家子公司','','bad'); break; }
        var val=Company.valueOf(op);
        if(!val||val<2e7){ UI.toast('无法挂牌','这家子公司没有可估值的机队与航线','bad'); break; }
        var ask0=Math.round(val*1.05/1e5)*1e5;
        var lo=Math.round(val*0.45/1e5)*1e5, hi=Math.round(val*2.2/1e5)*1e5;
        UI.modal({title:'出售「'+sub.name+'」',
          sub:'估值 '+U.money(val)+' · 挂 48 小时 · 成交收 3% 佣金',
          body:'<div class="small" style="line-height:1.9">要价（可挂 '+U.money(lo)+' – '+U.money(hi)+'）</div>'+
            '<input id="sub-ask" type="number" min="'+lo+'" max="'+hi+'" step="100000" value="'+ask0+'" '+
              'style="width:100%;margin-top:6px;padding:8px 10px;border:1px solid #ddd;border-radius:6px;font:inherit">'+
            '<div class="small muted" style="margin-top:8px;line-height:1.8">同行最多只会出到<b>估值的 1.22 倍</b>，'+
            '要价高于这个数就卖不掉。成交后这家子公司的机队与航线会整体转给买家，'+
            '你的集团不再拥有它。挂出期间不能撤下（除非无人出价）。</div>',
          footer:'<button class="btn btn-ghost" data-act="modal-close">取消</button>'+
            '<button class="btn btn-primary" data-act="sub-list-do" data-op="'+op+'">确认挂牌</button>'});
        break;
      }
      case 'sub-list-do': {
        var ask=+(document.getElementById('sub-ask')||{}).value||0;
        var rl=Capital.listMine(+t.dataset.op,ask);
        if(!rl.ok){ UI.toast('挂牌失败',rl.msg,'bad'); break; }
        UI.closeModal();
        UI.toast('已挂牌','要价 '+U.money(rl.ask),'gold');
        UI.renderPeers();
        break;
      }
      case 'sub-cancel': {
        var rc=Capital.cancelMine();
        if(!rc.ok){ UI.toast('撤不下来',rc.msg,'bad'); break; }
        UI.toast('已撤下挂牌','','good');
        UI.renderPeers();
        break;
      }
      case 'op-menu': UI.openOpMenu(); break;
      case 'mk-filter': UI.setMarketFilter(t.dataset.f); break;
      case 'mk-tab': UI.setMarketTab(t.dataset.t); break;
      /* ---------- v4.0 飞机市场 / 拍卖行 ---------- */
      case 'au-bid': {
        if(!window.AcMarket) break;
        var auL=null, auLs=AcMarket.listings();
        for(var ai=0;ai<auLs.length;ai++){ if(auLs[ai].id===t.dataset.id){ auL=auLs[ai]; break; } }
        if(!auL) break;
        var auT=AC_BY_ID[auL.type]||{short:auL.type};
        var auNext=auL.cur+auL.step;
        UI.confirm('出价竞拍',
          '<div class="small" style="line-height:1.9">对 <b>'+U.esc(auT.short)+'</b>（机况 '+Math.round(auL.cond)+'%）出价 <b>'+U.money(auNext)+'</b>。<br>'+
          '出价后这笔钱会被冻结，直到拍卖结束；如果被其他航司超越，会<b>全额退回</b>。<br>'+
          '剩余时间 '+Math.max(1,Math.round(auL.ends-g.hour))+' 小时。</div>',
          '确认出价 '+U.money(auNext),function(){
            var rb=AcMarket.bid(auL.id);
            if(!rb.ok){ UI.toast('出价失败',rb.msg,'bad'); return; }
            if(window.Sound) Sound.play('ok');
            UI.toast('出价成功','当前最高价 '+U.money(rb.price),'good');
            UI.renderMarket(); updateTop();
          });
        break;
      }
      case 'au-buy': {
        if(!window.AcMarket) break;
        var auB=null, auBs=AcMarket.listings();
        for(var bi=0;bi<auBs.length;bi++){ if(auBs[bi].id===t.dataset.id){ auB=auBs[bi]; break; } }
        if(!auB) break;
        var auBT=AC_BY_ID[auB.type]||{short:auB.type};
        var auBn=AcMarket.buyNowPrice(auB);
        UI.confirm('一口价买断',
          '<div class="small" style="line-height:1.9">直接支付 <b>'+U.money(auBn)+'</b> 把这架 <b>'+U.esc(auBT.short)+'</b> 收进机队，'+
          '不用等拍卖结束。<br>机况 '+Math.round(auB.cond)+'%，二手估值 '+U.money(AcMarket.fairValue(auB.type,auB.cond))+'。</div>',
          '支付 '+U.money(auBn),function(){
            var ru=AcMarket.buyNow(auB.id);
            if(!ru.ok){ UI.toast('买断失败',ru.msg,'bad'); return; }
            if(window.Sound) Sound.play('buy');
            UI.toast('买断成功',auBT.short+' 已入列','gold');
            UI.renderMarket(); UI.renderFleet(); updateTop();
          });
        break;
      }
      case 'au-list': UI.openAuctionList(); break;
      case 'au-list-pick': UI.openAuctionList(t.dataset.uid); break;
      case 'au-list-do': {
        if(!window.AcMarket) break;
        var priceIn=+((document.getElementById('au-price')||{}).value||0);
        var rl=AcMarket.listMine(t.dataset.uid,priceIn);
        if(!rl.ok){ UI.toast('上架失败',rl.msg,'bad'); break; }
        UI.closeModal();
        UI.toast('已上架','挂牌价 '+U.money(rl.price)+'，等买家出价','good');
        UI.renderMarket(); UI.renderFleet(); updateTop();
        break;
      }
      case 'au-cancel': {
        if(!window.AcMarket) break;
        UI.confirm('撤下挂牌','撤下后飞机立刻回到机队，可以重新定价再挂。','撤下',function(){
          var rc=AcMarket.cancelMine(t.dataset.id);
          if(!rc.ok){ UI.toast('撤回失败',rc.msg,'bad'); return; }
          UI.toast('已撤下','飞机已退回机队','good');
          UI.renderMarket(); UI.renderFleet();
        });
        break;
      }
      case 'rp-region': UI.setRpRegion(t.dataset.k); break;
      case 'lease': {
        var r1=State.leaseAircraft(t.dataset.type);
        if(!r1.ok){
          UI.toast('无法租赁',r1.msg,'bad');
          if(r1.needFollow) openFollow();
        }
        else{
          if(window.Sound) Sound.play('buy');
          UI.toast('已引进 '+AC_BY_ID[t.dataset.type].short,'押金 '+U.money(r1.deposit)+'，月租 '+U.money(AC_BY_ID[t.dataset.type].lease),'good',true);
          UI.renderMarket();UI.renderFleet();
        }
        break;
      }
      case 'buy': {
        var r2=State.buyAircraft(t.dataset.type);
        if(!r2.ok){
          UI.toast('无法购买',r2.msg,'bad');
          if(r2.needFollow) openFollow();
        }
        else{
          if(window.Sound) Sound.play('buy');
          UI.toast('已购入 '+AC_BY_ID[t.dataset.type].short,'这是你的自有资产','good',true);
          UI.renderMarket();UI.renderFleet();
        }
        break;
      }
      case 'fly-open': {
        if(!g) break;
        UI.closePanel&&UI.closePanel();
        MG.open(t.dataset.uid,t.dataset.route||null,t.dataset.mode||null);
        break;
      }
      case 'rank-tab': {
        document.querySelectorAll('#rank-tabs button').forEach(function(b){
          b.classList.toggle('on',b.dataset.board===t.dataset.board);
        });
        UI.loadRank(+t.dataset.board);
        break;
      }
      case 'open-space': {
        if(window.Toy) Toy.openAuthor();
        else window.open('https://space.bilibili.com/3546821664180423','_blank','noopener');
        break;
      }
      case 'toy-refresh': toyRefresh(); break;
      case 'pass-claim': {
        var pc=Pass.claim(+t.dataset.i,t.dataset.track);
        if(!pc.ok) UI.toast('无法领取',pc.msg,'bad');
        else{UI.toast('已领取',pc.text,'gold');UI.renderPass();updateTop();}
        break;
      }
      case 'pass-claim-all': {
        var pa=Pass.claimAll(t.dataset.track);
        if(pa.n){
          var bits=[];
          if(pa.cash) bits.push(U.money(pa.cash));
          if(pa.rep) bits.push('声望 +'+pa.rep);
          if(pa.rp) bits.push('研究点 +'+pa.rp);
          UI.toast('已领取 '+pa.n+' 项奖励',bits.length?bits.join(' · '):'通行证奖励已入库','gold');
        }else{
          UI.toast('没有可领取的奖励','继续飞行累积经验','');
        }
        UI.renderPass();updateTop();
        break;
      }
      case 'pass-premium': {
        if(!followed()){openFollow();break;}
        var pm=Pass.premium();
        if(!pm.ok) UI.toast('无法开通',pm.msg,'bad');
        else{UI.toast('高级轨道已开通','经验 ×1.5，可领取高级奖励','gold');UI.renderPass();}
        break;
      }
      case 'assign-open': UI.openAssign(t.dataset.uid); break;
      case 'assign': {
        var r3=State.assign(t.dataset.uid,t.dataset.route);
        if(!r3.ok) UI.toast('无法指派',r3.msg,'bad');
        else{
          UI.closeModal();
          var rt3=State.routeById(t.dataset.route);
          UI.toast('已派机',AC_BY_ID[State.fleetById(t.dataset.uid).type].short+' → '+
            (rt3?AIRPORT_BY_CODE[rt3.from].city+' ⇄ '+AIRPORT_BY_CODE[rt3.to].city:''),'good');
          UI.renderFleet();UI.renderRoutes();
        }
        break;
      }
      case 'assign-route': UI.openAssignToRoute(t.dataset.id); break;
      case 'unassign': {
        var r4=State.unassign(t.dataset.uid);
        if(r4&&!r4.ok) UI.toast('操作失败',r4.msg,'bad');
        else UI.renderFleet();
        break;
      }
      case 'maintain': {
        var r5=State.maintain(t.dataset.uid);
        if(!r5.ok){
          if(r5.need) UI.modal({title:'现金不足，检修未开始',sub:r5.msg,
            body:'<div class="small" style="line-height:1.8">'+
              '检修费按机型价格和当前机况计算，机况越差越贵。<br>'+
              '可以先在「财务」申请短期贷款，也可以只修机况最差的那几架。</div>',
            footer:'<button class="btn btn-ghost" data-act="modal-close">稍后</button>'+
              '<button class="btn btn-primary" data-act="goto-finance">去财务贷款</button>'});
          else UI.toast('无法检修',r5.msg,'bad');
        }
        else{
          UI.renderFleet();
          var acU=State.fleetById(t.dataset.uid);
          var acShort=(AC_BY_ID[acU&&acU.type]||{}).short||(acU&&acU.type)||'这架飞机';
          UI.fleetNote('<b>'+acShort+'</b> '+
            (r5.healed?'按预约直接进厂':(r5.recalled?'已紧急召回、取消本班并进厂':'已送厂定检'))+
            (r5.cost?(' · '+U.money(r5.cost)):'')+' · 约 6–12 小时出厂'+
            (r5.recalled&&r5.pax?(' · '+r5.pax+' 名旅客改签'):''),'ok');
          Tutorial.setFlag('maint');
        }
        break;
      }
      case 'maintain-all': {
        var rma=State.maintainAll();
        if(!rma.ok){
          if(rma.need){
            /* 一架都修不起：别只丢一句 toast，直接说明差多少、怎么解决 */
            UI.modal({title:'现金不足，检修未开始',sub:'全机队需 '+U.money(rma.need)+' · 当前现金 '+U.money(rma.cash),
              body:'<div class="small" style="line-height:1.8">机修费按机型价格与当前机况计算。<br>'+
                '一键检修会<b>先修机况最差的那几架</b>，现金够修几架就修几架；这次连一架都不够，所以没动。'+
                '<br><br>还差 <b>'+U.money(rma.short)+'</b>。可以先在「财务」借一笔短期贷款，或者挑一两架最差的单独修。</div>',
              footer:'<button class="btn btn-ghost" data-act="modal-close">稍后</button>'+
                '<button class="btn btn-primary" data-act="goto-finance">去财务贷款</button>'});
          } else UI.toast('无法检修',rma.msg,'bad');
        }
        else{
          UI.renderFleet();
          var tail='';
          if(rma.recalled) tail+='（其中 '+rma.recalled+' 架在飞，已紧急召回并取消本班';
          if(rma.pax) tail+='，'+rma.pax+' 名旅客改签';
          if(rma.recalled) tail+='）';
          if(rma.healed) tail+='（'+rma.healed+' 架已落地，直接送厂）';
          if(rma.skipped) tail+=' · 还有 '+rma.skipped+' 架因现金不足没修';
          UI.fleetNote('<b>'+rma.n+' 架</b> 已安排检修'+tail+' · 合计 '+U.money(rma.cost)+
            ' · 推进时间即可出厂',rma.skipped?'bad':'ok');
          UI.toast('已安排检修',rma.n+' 架 · '+U.money(rma.cost),'ok');
          Tutorial.setFlag('maint');
          /* 有没修上的：把具体是哪几架、各要多少钱列出来，
             不要只丢一个数字让玩家以为「某些飞机修不了」 */
          if(rma.skipped&&rma.shortList&&rma.shortList.length){
            var rows=rma.shortList.slice(0,8).map(function(x){
              return '<div style="display:flex;justify-content:space-between;gap:10px">'+
                '<span>'+U.esc(x.short)+' <span class="muted">'+x.uid+'</span></span>'+
                '<b>'+U.money(x.cost)+'</b></div>';
            }).join('');
            var more=rma.shortList.length>8?('<div class="small muted">还有 '+(rma.shortList.length-8)+' 架未列出</div>'):'';
            UI.modal({title:'还有 '+rma.skipped+' 架没修',
              sub:'这次现金只够先修机况最差的 '+rma.n+' 架',
              body:'<div class="small" style="line-height:1.9">'+rows+more+
                '<div class="small muted" style="margin-top:8px">这些飞机机况更接近满值，排在后面；'+
                '拨款后再点一次「一键检修全队」即可。</div></div>',
              footer:'<button class="btn btn-ghost" data-act="modal-close">知道了</button>'+
                '<button class="btn btn-primary" data-act="goto-finance">去财务贷款</button>'});
          }
        }
        break;
      }
      case 'goto-finance': UI.closeModal(); App.switchView('finance'); break;
      /* ---------- v5.0.0 新增动作 ---------- */
      case 'fleet-state': UI.setFleetState(t.dataset.s); break;
      case 'fleet-sort': UI.setFleetSort(t.value); break;
      case 'rt-sort': UI.setRouteSort(t.value); break;
      case 'auto-maint': UI.openAutoMaint(); break;
      case 'retire': UI.openRetire(t.dataset.uid); break;
      case 'retire-do': {
        var qr=State.retireQuote(t.dataset.uid);
        if(!qr.ok){ UI.toast('无法退役',qr.msg,'bad'); break; }
        var qa=State.fleetById(t.dataset.uid);
        var qshort=((AC_BY_ID[(qa&&qa.type)]||{}).short||'飞机');
        UI.confirm('退役拆解',
          '确定让这架 <b>'+U.esc(qshort)+'</b>（机龄 '+Math.round(qr.age)+' 年）退役吗？<br>'+
          '<span class="small muted">拆解回收 '+U.money(qr.scrap)+'，飞机将从机队移除，不可恢复。</span>',
          '退役拆解',function(){
            var rr=State.retireAircraft(t.dataset.uid);
            if(!rr.ok){ UI.toast('无法退役',rr.msg,'bad'); return; }
            UI.closeModal();
            UI.toast('已退役拆解','回收 '+U.money(rr.gain),'gold');
            UI.renderFleet();
          },{danger:true});
        break;
      }
      case 'assign-many': {
        var uids=Array.prototype.slice.call(document.querySelectorAll('.asg-cb:checked')).map(function(x){return x.value;});
        if(!uids.length){ UI.toast('先勾选飞机','每架飞机左侧的方块','bad'); break; }
        var am=State.assignMany(uids,t.dataset.route);
        UI.closeModal();
        UI.toast('批量派机',am.ok+' 架已派上航线'+(am.fail.length?(' · '+am.fail.length+' 架未通过'):''),am.ok?'good':'bad');
        if(am.fail.length){
          UI.toast('有飞机没派上',am.fail[0].msg,'bad',false,4200);
        }
        UI.renderRoutes(); UI.renderFleet();
        break;
      }
      case 'subs-slot': {
        var bs=Company.buySlot();
        if(!bs.ok){ UI.toast('扩容失败',bs.msg,'bad'); break; }
        UI.toast('名额已扩容','现在最多 '+bs.max+' 家子公司','gold');
        UI.renderSubs();
        break;
      }
      case 'subs-detail': UI.openSubDetail(t.dataset.id); break;
      case 'subs-dissolve': UI.openDissolve(+t.dataset.op); break;
      case 'subs-dissolve-do': {
        var dr=Company.dissolve(+t.dataset.op);
        if(!dr.ok){ UI.toast('解散失败',dr.msg,'bad'); break; }
        UI.closeModal();
        UI.toast('子公司已解散',dr.fleet+' 架飞机转回总部 · '+dr.routes+' 条航线注销','');
        UI.renderFleet();
        UI.renderSubs();
        break;
      }
      case 'research-sell': UI.openResearchSell(); break;
      case 'theme': toggleTheme(); break;
      case 'sell': {
        var a=State.fleetById(t.dataset.uid);
        UI.confirm('处置飞机','确定'+(a.mode==='own'?'出售':'退租')+' '+((AC_BY_ID[a.type]||{}).short||a.type)+' 吗？',(a.mode==='own'?'出售':'退租'),function(){
          var r6=State.sellAircraft(t.dataset.uid);
          if(!r6.ok) UI.toast('无法处置',r6.msg,'bad');
          else{UI.toast('已处置','回收 '+U.money(r6.val),'good');UI.renderFleet();}
        },{danger:true});
        break;
      }
      case 'buyout': {
        var ab=State.fleetById(t.dataset.uid); if(!ab) break;
        var tb=AC_BY_ID[ab.type];
        var bprice=Math.round(tb.price*(0.48+0.44*(ab.cond/100))*
          (1-Math.min(0.12,Math.max(0,+ab.hours||0)/20000*0.12)));
        UI.confirm('买断这架飞机',
          '<div class="small" style="line-height:1.9">买断 <b>'+tb.short+'</b> 后月租清零，飞机转为自有资产。<br>'+
          '买断价 <b>'+U.money(bprice)+'</b>（按机况 '+Math.round(ab.cond)+'% 折算），比买新机省 '+
          Math.round((1-bprice/tb.price)*100)+'%。</div>',
          '确认买断',function(){
            var rb=State.buyoutAircraft(t.dataset.uid);
            if(!rb.ok){ UI.toast('买断失败',rb.msg,'bad'); return; }
            UI.toast('已买断','月租清零，支出 '+U.money(rb.price),'good');
            UI.renderFleet(); updateTop();
          });
        break;
      }
      case 'to-cargo': {
        var acx=State.fleetById(t.dataset.uid); if(!acx) break;
        var tcx=AC_BY_ID[acx.type], tvId=State.cargoVariant(acx.type), tv=AC_BY_ID[tvId];
        var ccost=Math.round(tcx.price*0.16);
        UI.confirm('客改货',
          '<div class="small" style="line-height:1.9">把 <b>'+tcx.short+'</b> 改装为货机 <b>'+tv.short+'</b>（载重 '+tv.payload+' 吨）。<br>'+
          '改装费 <b>'+U.money(ccost)+'</b>，机况会掉 6 个点，原航线自动解除。</div>',
          '确认改装',function(){
            var rc=State.convertCargo(t.dataset.uid);
            if(!rc.ok){ UI.toast('改装失败',rc.msg,'bad'); return; }
            UI.toast('改装完成','已转为 '+AC_BY_ID[rc.type].short,'gold');
            UI.renderFleet(); updateTop();
          });
        break;
      }
      case 'move-ac': {
        var am=State.fleetById(t.dataset.uid); if(!am) break;
        var ops=[{op:0,name:g.airline.name+'（总部）'}];
        (g.subs||[]).forEach(function(s,i){ ops.push({op:i+1,name:s.name}); });
        var moveBody='<div class="small muted mb12">把 '+U.esc(AC_BY_ID[am.type].short)+' 划到另一家公司名下，'+
          '原航线会解除，落地后才能调机。</div><div class="grid" style="gap:8px">'+
          ops.map(function(o){
            if((+am.op||0)===o.op) return '<button class="btn" disabled>'+U.esc(o.name)+' · 当前</button>';
            return '<button class="btn" data-act="move-ac-do" data-uid="'+am.uid+'" data-op="'+o.op+'">'+U.esc(o.name)+'</button>';
          }).join('')+'</div>';
        UI.modal({title:'调机',sub:'母子公司之间转移飞机',body:moveBody});
        break;
      }
      case 'move-ac-do': {
        var rm=State.moveAircraft(t.dataset.uid,+t.dataset.op);
        if(!rm.ok){ UI.toast('调机失败',rm.msg,'bad'); break; }
        UI.closeModal();
        UI.toast('调机完成','飞机已转入新公司','good');
        UI.renderFleet(); MapView.refresh(); updateTop();
        break;
      }
      case 'route-picker': {
        if(!g) break;
        UI.closePanel&&UI.closePanel();
        UI.openRoutePicker(t.dataset.from||g.airline.hq,t.dataset.kind);
        break;
      }
      case 'route-setup': {
        UI.openRouteConfig(t.dataset.from,t.dataset.to,t.dataset.kind);
        break;
      }
      case 'cfg-svc': UI.setCfgSvc(+t.dataset.lv); break;
      case 'open-route': openRouteNow(t.dataset.from,t.dataset.to,false,t.dataset.kind); break;
      case 'open-route-assign': openRouteNow(t.dataset.from,t.dataset.to,true,t.dataset.kind); break;
      case 'rank-period': {
        document.querySelectorAll('[data-act="rank-period"]').forEach(function(b){
          b.classList.toggle('on',b.dataset.p===t.dataset.p);
        });
        UI.loadRank(0,t.dataset.p);
        break;
      }
      case 'wx-pick': {
        MG.setWx(+t.dataset.i);
        UI.renderFly();
        break;
      }
      case 'peer-copy': {
        var okCopy=Social.copy(Social.myCode());
        UI.toast(okCopy?'邀请码已复制':'复制失败',
          okCopy?'发给朋友，对方粘进「添加好友」':'请手动选中文本框复制',okCopy?'good':'bad');
        break;
      }
      case 'peer-share': {
        Social.share().then(function(r){
          if(r.mode==='share'&&r.ok) UI.toast('已打开分享','把链接发给朋友即可','good');
          else if(r.mode==='copy'&&r.ok) UI.toast('邀请码已复制','端外模式不支持分享面板','good');
          else UI.toast('分享未完成','可以手动复制邀请码','bad');
        });
        break;
      }
      case 'peer-tab': UI.setPeerTab(t.dataset.tab); break;
      case 'peer-title': {
        var pr=Profile.setTitle(t.dataset.id||null);
        if(pr&&!pr.ok) UI.toast('无法更换',pr.msg,'bad');
        else{
          var cur=Profile.current(G());
          UI.toast('称号已更新',cur?cur.name:'不展示称号','gold');
        }
        UI.renderPeers();
        break;
      }
      case 'peer-search': {
        var q=(document.getElementById('peer-q')||{}).value||'';
        var res=Social.search(q);
        UI.setPeerResults(res);
        UI.renderPeers();
        var inpQ=document.getElementById('peer-q');
        if(inpQ) inpQ.value=q;
        if(!res.length) UI.toast('没找到这家航司','试试完整 B 站用户名，或让对方把邀请码发给你','bad');
        break;
      }
      case 'peer-add': {
        if(Profile.isBanned()){UI.toast('账号受限','限制期间无法添加好友','bad');break;}
        var tr=UI.peerResults()[+t.dataset.i];
        if(!tr){UI.toast('找不到这名玩家','刷新一下再试','bad');break;}
        var ar=Social.addFromRank({uid:tr.uid,nickname:tr.name,avatar:tr.face,
          airline:tr.airline,airCode:tr.code,title:tr.title,tone:tr.tone,mark:tr.mark});
        if(ar.ok){
          UI.toast(ar.updated?'已更新':'已加为好友',tr.airline||tr.name||'','good');
          UI.renderPeers();
        }else UI.toast('加不上',ar.msg||'','bad');
        break;
      }
      case 'peer-add-row': {
        if(Profile.isBanned()){UI.toast('账号受限','限制期间无法添加好友','bad');break;}
        var row=(UI._rankList||[])[+t.dataset.i];
        if(!row){UI.toast('找不到这一行','重载一次榜单','bad');break;}
        var ar2=Social.addFromRank(row);
        if(ar2.ok){
          UI.toast(ar2.updated?'已更新好友':'已加为好友',(row.airline||row.nickname||''),'good');
          t.textContent='✓'; t.disabled=true; t.classList.add('on');
        }else UI.toast('加不上',ar2.msg||'','bad');
        break;
      }
      case 'peer-read': {
        var codeIn=(document.getElementById('peer-code-in')||{}).value||'';
        var pv=Social.preview(codeIn);
        if(!pv.ok){UI.toast('读取失败',pv.msg||'','bad');break;}
        var pc=pv.card;
        if(!pc){UI.toast('读取失败','这段码里没有名片','bad');break;}
        var rd=Social.addCard(pc);
        if(rd.ok||rd.updated){
          UI.toast('已添加',(pc.n||pc.bn||''),'good');
          UI.renderPeers();
        }else UI.toast('加不上',rd.msg||'','bad');
        break;
      }
      case 'peer-code': {
        var mc=Social.myCode();
        UI.modal({title:'我的名片码',sub:G().airline.name+' · 第 '+State.day()+' 天',
          body:'<div class="small" style="line-height:1.8">平时不用这个：在排行榜里点对方行尾的 <b>+</b> 就加上了。'+
            '<br>只有对方没上榜、你也搜不到他时，才把这段码发过去，让他在「好友 → 名片码」里粘贴。</div>'+
            '<textarea class="peer-code" id="my-code" readonly style="height:96px">'+U.esc(mc)+'</textarea>',
          footer:'<button class="btn btn-ghost" data-act="modal-close">关闭</button>'+
            '<button class="btn btn-primary" data-act="copy-mycode">复制名片码</button>'});
        break;
      }
      case 'copy-mycode': {
        var ta0=document.getElementById('my-code');
        var ok0=Social.copy(ta0?ta0.value:Social.myCode());
        UI.toast(ok0?'已复制':'复制失败',ok0?'发给朋友即可':(ta0?'请手动选中文本复制':''),ok0?'good':'bad');
        break;
      }
      case 'copy-req': {
        var ta1=document.getElementById('req-code');
        var ok1=Social.copy(ta1?ta1.value:'');
        UI.toast(ok1?'申请码已复制':'复制失败',ok1?'发给对方，让对方在好友页粘贴':'' ,ok1?'good':'bad');
        break;
      }
      case 'share-req': {
        var ta2=document.getElementById('req-code');
        Social.share(ta2?ta2.value:'').then(function(r){
          UI.toast(r.ok?'已分享':'分享未完成',r.ok?'对方打开后粘贴即可':'可以手动复制申请码',r.ok?'good':'bad');
        });
        break;
      }
      case 'copy-ack': {
        var ta3=document.getElementById('ack-code');
        var ok3=Social.copy(ta3?ta3.value:'');
        UI.toast(ok3?'回执码已复制':'复制失败',ok3?'发回给对方即可完成互相添加':'',ok3?'good':'bad');
        break;
      }
      case 'peer-redeem': {
        UI.modal({title:'兑换作者指令码',sub:'授予称号 / 解除限制',
          body:'<div class="small" style="line-height:1.8">把作者发给你的指令码粘进来（APT- 授予称号 / APB- 限制 / APU- 解封）。</div>'+
            '<textarea class="peer-code" id="redeem-in" style="height:90px" placeholder="APT-…"></textarea>',
          footer:'<button class="btn btn-ghost" data-act="modal-close">取消</button>'+
            '<button class="btn btn-primary" data-act="redeem-apply">兑换</button>'});
        break;
      }
      case 'redeem-apply': {
        var rv=(document.getElementById('redeem-in')||{}).value||'';
        var ar=Profile.applyCode(rv);
        UI.toast(ar.ok?'已生效':'兑换失败',ar.msg||'',ar.ok?(ar.kind==='grant'?'gold':'good'):'bad');
        if(ar.ok){UI.closeModal();UI.renderPeers();updateTop();}
        break;
      }
      case 'author-open': UI.openAuthor(); break;
      case 'au-search': {
        UI.auState.query=(document.getElementById('au-q')||{}).value||'';
        auRefresh();
        break;
      }
      case 'au-pick': {
        var uidPick=t.dataset.uid;
        var found=Social.directory().filter(function(x){return x.uid===uidPick;})[0];
        UI.auState.target=found||{uid:uidPick,name:'',airline:''};
        auRefresh();
        break;
      }
      case 'au-preset': {
        var pInp=document.getElementById('au-title');
        if(pInp){ pInp.value=t.dataset.t||''; }
        var pv3=document.getElementById('au-preview');
        if(pv3) pv3.innerHTML='效果：'+ttPreview(t.dataset.t||'示例称号',UI.auState.tone);
        break;
      }
      case 'au-tone': {
        UI.auState.tone=t.dataset.tone;
        document.querySelectorAll('#au-tones .tone-btn').forEach(function(b){
          b.classList.toggle('on',b.dataset.tone===t.dataset.tone);
        });
        var pv2=document.getElementById('au-preview');
        var ttl=(document.getElementById('au-title')||{}).value||'示例称号';
        if(pv2) pv2.innerHTML='效果：'+ttPreview(ttl,t.dataset.tone);
        break;
      }
      case 'au-shared': {
        var sid=((document.getElementById('au-shared')||{}).value||'').trim();
        if(sid&&!/^st_[a-z0-9]{16}$/.test(sid)){
          UI.toast('格式不对','共享存储 ID 是 st_ 加 16 位小写字母数字','bad');
          break;
        }
        U.store.set('sharedId',sid);
        Social.sharedId(sid);
        UI.toast(sid?'已保存':'已清空',sid?'下一位玩家进榜单时开始写名片':'不再使用共享存储','gold');
        break;
      }
      case 'au-grant': {
        var tg=UI.auState.target;
        if(!tg||!tg.uid){UI.toast('先选一个玩家','在上面的搜索结果里点一下','bad');break;}
        var title=(document.getElementById('au-title')||{}).value.trim();
        if(!title){UI.toast('还差称号名','写一个 8 字以内的称号','bad');break;}
        var tone=UI.auState.tone;
        Profile.setGrant(tg.uid,{title:title,tone:tone,ts:Date.now(),from:'作者'});
        var codeG=Profile.codeGrant(tg,title,tone);
        var boxG=document.getElementById('au-code');
        if(boxG) boxG.value=codeG;
        Social.copy(codeG);
        UI.toast('授予码已生成并复制','发给「'+(tg.name||tg.uid)+'」，对方兑换后生效','gold');
        auRefresh(true);
        break;
      }
      case 'au-ban': {
        var tb=UI.auState.target;
        if(!tb||!tb.uid){UI.toast('先选一个玩家','','bad');break;}
        var why=(document.getElementById('au-why')||{}).value.trim()||'违反社区规则';
        Profile.setBan(tb.uid,{ts:Date.now(),why:why});
        var codeB=Profile.codeBan(tb,why);
        var boxB=document.getElementById('au-code');
        if(boxB) boxB.value=codeB;
        Social.copy(codeB);
        UI.toast('封禁码已生成并复制','发给对方后对方会进入受限模式','bad');
        auRefresh(true);
        break;
      }
      case 'au-unban':
      case 'au-unban-code': {
        var tu=(t.dataset.uid?{uid:t.dataset.uid,name:'',airline:''}:UI.auState.target);
        if(!tu||!tu.uid){UI.toast('先选一个玩家','','bad');break;}
        Profile.setBan(tu.uid,null);
        var codeU=Profile.codeUnban(tu);
        var boxU=document.getElementById('au-code');
        if(boxU) boxU.value=codeU;
        Social.copy(codeU);
        UI.toast('解封码已生成并复制','发给对方后限制解除','good');
        auRefresh(true);
        break;
      }
      case 'au-ban-code': {
        Profile.setBan(t.dataset.uid,{ts:Date.now(),why:'违反社区规则'});
        var codeB2=Profile.codeBan({uid:t.dataset.uid},'违反社区规则');
        Social.copy(codeB2);
        UI.toast('封禁码已复制','','bad');
        auRefresh(true);
        break;
      }
      case 'au-apply': {
        var av=(document.getElementById('au-apply')||{}).value||'';
        var ares=Profile.applyCode(av);
        UI.toast(ares.ok?'已生效':'应用失败',ares.msg||'',ares.ok?'good':'bad');
        auRefresh(true);
        break;
      }
      case 'friend-del': {
        Social.remove(t.dataset.id);
        UI.renderPeers();
        UI.toast('已移除','好友航司已从列表删除','');
        break;
      }
      case 'route-detail': UI.openRouteDetail(t.dataset.id); break;
      case 'rt-card-close': MapView.hideRoute(); break;
      case 'close-route': {
        UI.confirm('关停航线','关停后时刻会释放，但已支付的许可费不退还。','确认关停',function(){
          var r7=State.closeRoute(t.dataset.id);
          if(r7&&!r7.ok) UI.toast('无法关停',r7.msg,'bad');
          else{UI.toast('航线已关停','','');UI.closeModal();UI.renderRoutes();MapView.refresh();}
        },{danger:true});
        break;
      }
      case 'svc-up': {
        var r8=State.upgradeService(t.dataset.key);
        if(!r8.ok) UI.toast('升级失败',r8.msg,'bad');
        else{UI.toast('服务升级',State.SVC_DEF[t.dataset.key].name+' 更好了','good');UI.renderService();}
        break;
      }
      case 'buy-slot': {
        var r9=State.buySlot(t.dataset.code);
        if(!r9.ok) UI.toast('购买失败',r9.msg,'bad');
        else{
          UI.toast('时刻已到手',AIRPORT_BY_CODE[t.dataset.code].city+' 基地容量 +1','good');
          UI.renderAirports();MapView.refresh();
          if(!document.getElementById('map-panel').classList.contains('hidden')) UI.openAirportPanel(t.dataset.code);
        }
        break;
      }
      case 'loan-open': UI.openLoan(); break;
      case 'loan-take': {
        var r10=State.takeLoan(+t.dataset.amt,+t.dataset.term);
        if(!r10.ok) UI.toast('贷款失败',r10.msg,'bad');
        else{UI.closeModal();UI.toast('贷款到账',U.money(+t.dataset.amt)+'，月供 '+U.money(r10.offer.monthly),'good');UI.renderFinance();}
        break;
      }
      case 'repay': {
        UI.confirm('提前结清','一次性还清需要支付剩余本金 + 2% 手续费。','结清',function(){
          var r11=State.repayLoan(t.dataset.id);
          if(!r11.ok) UI.toast('结清失败',r11.msg,'bad');
          else{UI.toast('贷款已结清','','good');UI.renderFinance();}
        });
        break;
      }
      case 'livery-edit': UI.openLivery(); break;
      case 'rename': UI.openRename(); break;
      case 'panel-close': UI.closePanel(); break;
      case 'plane-fleet': {
        UI.closePanel();
        App.switchView('fleet');
        var card=document.querySelector('#fleet-body .ac-card[data-uid="'+t.dataset.uid+'"]');
        if(card){
          card.classList.add('flash');
          card.scrollIntoView({block:'center',behavior:'smooth'});
          setTimeout(function(){card.classList.remove('flash');},1600);
        }
        break;
      }
      case 'coach-go': Tutorial.go(); break;
      case 'coach-next': Tutorial.next(); break;
      case 'coach-skip': Tutorial.skip(); break;
      case 'speed': break;
      case 'save': {
        if(State.save()) UI.toast('已保存','第 '+G().slot+' 号存档','good');
        break;
      }
      case 'menu': openMenu(); break;
      case 'ai': if(window.AI) AI.togglePanel(); break;
      case 'ai-settings': UI.closeModal(); if(window.AI) AI.openSettings(); break;
      case 'qq-copy': if(window.Community) Community.copy(t.dataset?t.dataset.qq:null); break;
      case 'audio': openAudio(); break;
      case 'audio-on':
        Sound.setEnabled(!Sound.enabled());
        UI.closeModal();
        setTimeout(openAudio,120);
        break;
      case 'audio-test': Sound.preview(t.dataset.s||'ok'); break;
      case 'cloud': openCloud(); break;
      case 'cloud-diag': cloudDiag(); break;
      case 'salvage': openSalvage(); break;
      case 'salvage-rescan':
        UI.closeModal();
        setTimeout(openSalvage,120);
        break;
      case 'salvage-restore': {
        var si=+t.dataset.idx;
        var row=salvageRows[si];
        doSalvageRestore(si,(row&&row.slot)||1);
        break;
      }
      case 'cloud-slot-push': {
        var sPush=+t.dataset.slot;
        var cur=G();
        if(!cur||cur.slot!==sPush){
          UI.toast('只能上传当前正在玩的存档','先读取 0'+sPush+' 号机位再上传','bad');
          break;
        }
        State.save(sPush,true);   // 先把最新状态落盘
        Save.cloudPush(sPush,true).then(function(r){
          /* 手动上传遇到「云端进度更靠前」：弹确认框，确认后再强制覆盖 */
          if(r&&r.manual){
            UI.confirm('确认覆盖云端存档',
              '<div class="small" style="line-height:1.9">'+U.esc(r.msg||'云端已有更靠前的存档')+'</div>',
              '确认覆盖',function(){
                Save.cloudPush(sPush,true,true).then(function(r2){
                  UI.toast(r2.ok?'已上传云端':'上传失败',
                    r2.ok?'换设备登录后可以下载回来':((window.Save&&Save.cloudHint)?Save.cloudHint(r2):(r2.msg||'')),
                    r2.ok?'good':'bad',r2.ok?2600:8000);
                  renderSlots();
                });
              },{danger:true});
            return;
          }
          UI.toast(r.ok?'已上传云端':'上传失败',
            r.ok?'换设备登录后可以下载回来':((window.Save&&Save.cloudHint)?Save.cloudHint(r):(r.msg||'')),
            r.ok?'good':'bad',r.ok?2600:8000);
          var box=document.getElementById('cloud-list');
          if(box) box.innerHTML=cloudRows();
          renderSlots();
        });
        break;
      }
      case 'cloud-slot-pull': {
        var sPull=+t.dataset.slot;
        loadCloudSlot(sPull);
        break;
      }
      case 'cloud-deep': {
        UI.confirm('深度修复云端键池',
          '<div class="small" style="line-height:1.9">云存储每作品只有 <b>128 个键</b>。'+
          '如果云端出现「明明没几份存档，却提示存储条目数已达上限」，说明键被'+
          '<b>清单已经丢失的历史分片</b>占住了 —— 本作会按自己的键名规则把云端翻一遍，'+
          '把<b>没有任何清单指向</b>的整代分片删掉。<br>'+
          '这些数据本来就拼不成存档（读回接口只认清单），删除<b>不会丢任何可玩内容</b>。<br>'+
          '<span class="muted">代价是要多发几次请求，请一次点一下、别连点。</span></div>',
          '开始修复',function(){
            UI.toast('正在深度修复','扫描云端历史分片…','');
            Save.cloudDeepRepair(false).then(function(r){
              UI.toast(r.ok?'修复完成':'修复中断',r.msg,r.ok?'good':'bad',r.ok?5200:8000);
              if(UI.closeModal) UI.closeModal();
              openCloud();
            });
          },{danger:true});
        break;
      }
      case 'cloud-purge': {
        UI.confirm('清理云端历史数据',
          '<div class="small" style="line-height:1.9">云存储每个作品只有 <b>128 个键</b>，'+
          '历史遗留的分片会占满配额，导致新存档传不上去。<br>'+
          '这里只删<b>历史分片</b>（旧版本留下的分片、超出清单的碎片），'+
          '<b>不会删除任何存档</b>，清完现有云端存档照常能下载。<br>'+
          '<span class="muted">本机存档同样不受影响。</span></div>',
          '确认清理',function(){
            UI.toast('正在清理','删除云端历史分片…','');
            Save.cloudPurge().then(function(r){
              UI.toast(r.ok?'清理完成':'清理中断',r.msg,r.ok?'good':'bad');
              if(UI.closeModal) UI.closeModal();
              openCloud();
            });
          },{danger:true});
        break;
      }
      case 'cloud-sync-all': {
        var gnow=G();
        if(!gnow){UI.toast('还没有进行中的存档','先进入游戏再同步','bad');break;}
        State.save(gnow.slot,true);
        Save.cloudPush(gnow.slot,true).then(function(r){
          if(r&&r.manual){
            UI.confirm('确认覆盖云端存档',
              '<div class="small" style="line-height:1.9">'+U.esc(r.msg||'云端已有更靠前的存档')+'</div>',
              '确认覆盖',function(){
                Save.cloudPush(gnow.slot,true,true).then(function(r2){
                  UI.toast(r2.ok?'已同步当前存档':'同步失败',
                    r2.ok?('0'+gnow.slot+' 号机位已写入云端 · '+(r2.parts||'')+' 片'):((window.Save&&Save.cloudHint)?Save.cloudHint(r2):(r2.msg||'')),
                    r2.ok?'good':'bad',r2.ok?2600:8000);
                  renderSlots();
                });
              },{danger:true});
            return;
          }
          UI.toast(r.ok?'已同步当前存档':'同步失败',
            r.ok?('0'+gnow.slot+' 号机位已写入云端 · '+(r.parts||'')+' 片'):((window.Save&&Save.cloudHint)?Save.cloudHint(r):(r.msg||'')),
            r.ok?'good':'bad',r.ok?2600:8000);
          var box2=document.getElementById('cloud-list');
          if(box2) box2.innerHTML=cloudRows();
          renderSlots();
        });
        break;
      }
      case 'menu-exit': {
        if(window.AI&&AI.onExitGame) AI.onExitGame();
        State.save(null,true);
        UI.closeModal();
        $('#screen-game').classList.add('hidden');
        $('#screen-boot').classList.remove('hidden');
        renderSlots();
        if(tickTimer) clearInterval(tickTimer);
        break;
      }
      case 'menu-tutorial': {
        G().tutorial={step:0,skipped:false,done:false,flags:{},v:2};
        UI.closeModal();Tutorial.init();
        break;
      }
      case 'follow': openFollow(); break;

      /* ---------- v3.1.0：子公司 / 研究 / 彩绘 / 档位 ---------- */
      case 'fleet-filter': UI.setFleetFilter(t.dataset.f); break;
      case 'fleet-more': UI.moreFleet(); break;
      case 'rt-kind': UI.setRouteKind(t.dataset.k); break;
      case 'op-switch': {
        if(!window.Company) break;
        Company.setActive(+t.dataset.op);
        var co=Company.get(+t.dataset.op);
        UI.toast('已切换经营主体',(co?co.name:'总部')+' · 之后的购机 / 开线都记在这家公司名下','good');
        UI.renderAll();updateTop();
        if(MapView&&MapView.refresh) MapView.refresh();
        break;
      }
      case 'op-fleet': {
        UI.setFleetFilter(String(t.dataset.op));
        App.switchView('fleet');
        break;
      }
      case 'subs-new': UI.openSubNew(); break;
      case 'sub-livery': UI.openCompanyLivery(+t.dataset.op); break;
      case 'subs-acquire': {
        var offers=Company.market().filter(function(o){return o.id===t.dataset.id;})[0];
        if(!offers){UI.toast('标的已下架','下个月再来看看','bad');break;}
        UI.confirm('收购 '+offers.name,
          '<div class="small" style="line-height:1.9">'+
            '<b>'+U.esc(offers.name)+'</b>（'+U.esc(offers.code)+'）· 基地 '+U.esc(AIRPORT_BY_CODE[offers.hq]?AIRPORT_BY_CODE[offers.hq].city:offers.hq)+'<br>'+
            offers.fleet.map(function(f){return (AC_BY_ID[f.type]||{}).short+' ×'+f.n;}).join(' · ')+'<br>'+
            '报价 <b>'+U.money(offers.price)+'</b>，收购后并入集团成为子公司，自有涂装保留、可随时替换。</div>',
          '确认收购',function(){
            var r=Company.acquire(offers.id);
            if(!r.ok){UI.toast('收购失败',r.msg,'bad');return;}
            UI.toast('收购完成',r.sub.name+' · 并入 '+r.fleet+' 架飞机、'+r.routes+' 条航线','gold');
            UI.renderAll();updateTop();
            if(MapView&&MapView.refresh) MapView.refresh();
          },{danger:true});
        break;
      }
      case 'lab-build': {
        var lb=Research.build(+t.dataset.op,t.dataset.code);
        if(!lb.ok) UI.toast('无法建设',lb.msg,'bad');
        else{UI.toast('研究室已建成','日产研究点开始累积','gold');UI.renderResearch();updateTop();}
        break;
      }
      case 'lab-up': {
        var lu=Research.upgrade(+t.dataset.op,t.dataset.code);
        if(!lu.ok) UI.toast('无法升级',lu.msg,'bad');
        else{UI.toast('研究室升级','Lv.'+lu.lv+' · 日产 '+Research.labYield(lu.lv).toFixed(1),'gold');UI.renderResearch();updateTop();}
        break;
      }
      case 'research-start': {
        var rs=Research.start(t.dataset.id);
        if(!rs.ok) UI.toast('无法研究',rs.msg,'bad');
        else{
          if(window.Sound) Sound.play('lvl');
          UI.toast('研究完成',rs.item.name+' · '+rs.item.desc,'gold',true);
          UI.renderResearch();UI.renderMarket();UI.renderRoutes();UI.renderFleet();
        }
        break;
      }
      case 'paint': UI.openPaint(t.dataset.uid); break;
      case 'paint-studio': UI.openPaintStudio(t.dataset.uid); break;
      case 'ps-del': {
        var rd=State.delCustomPaint(t.dataset.id);
        if(!rd.ok){ UI.toast('删除失败',rd.msg,'bad'); break; }
        UI.toast('已删除','该方案已从机队上撤下','good');
        UI.closeModal();
        break;
      }

      /* ---------- 飞行安全 ---------- */
      case 'safety-up': {
        var su=Accident.upgradeTrain();
        if(!su.ok){ UI.toast('无法升级',su.msg,'bad'); break; }
        if(window.Sound) Sound.play('lvl');
        UI.toast('培训升级','Lv.'+su.level.lv+' · '+su.level.name,'gold');
        UI.renderSafety();updateTop();
        break;
      }
      case 'open-paper': UI.openPaper(t.dataset.id); break;
      case 'open-report': UI.openReport(t.dataset.id,0); break;
      case 'rpt-page': UI.rptNext(+t.dataset.d); break;
      case 'aftermath': UI.openAftermath(t.dataset.id); break;
      case 'accident-handle': {
        var ah=Accident.choose(t.dataset.id,t.dataset.opt);
        if(!ah.ok){ UI.toast('无法提交方案',ah.msg,'bad'); break; }
        UI.closeModal();
        if(ah.protest){
          UI.toast('善后方案已提交','部分家属仍有异议，留意后续舆情','bad');
        }else{
          UI.toast('善后方案已提交',ah.opt.name+(ah.cost?' · 支出 '+U.money(ah.cost):''),'ok');
        }
        UI.renderSafety();updateTop();
        break;
      }

      /* 关注 / 三连：档位提升 */
      case 'pass-follow': openFollow(); break;
      case 'pass-sanlian': openTriple(); break;
      case 'pass-video': {
        if(window.Toy&&Toy.openVideo) Toy.openVideo(window.GAME_BVID);
        else window.open('https://www.bilibili.com/video/'+(window.GAME_BVID||''),'_blank','noopener');
        UI.toast('已打开视频','点赞 · 投币 · 收藏之后回来，会自动重新检测','');
        break;
      }
      case 'pass-triple-check': {
        UI.closeModal();
        UI.toast('正在检测','读取点赞 / 投币 / 收藏状态…','');
        if(!window.Toy||!Toy.checkTriple){ UI.toast('无法检测','当前环境不支持三连检测','warn'); break; }
        Toy.checkTriple().then(function(T){
          setTimeout(function(){ openTriple();
            if(T&&T.ok){ UI.toast('至尊通行证已解锁','经验 ×2 · 子公司 / 收购 / 旗舰机型全部开放','gold'); }
          },420);
        });
        break;
      }
      case 'pass-sanlian-ok': {
        /* 旧版本留下的按钮文案：一律转为真实检测，不再本地自证 */
        UI.closeModal(); setTimeout(openTriple,150);
        if(window.Toy&&Toy.checkTriple) Toy.checkTriple();
        break;
      }
      case 'pass-only': UI.setPassOnly(!UI.passOnly()); break;
      case 'cl-all': UI.closeModal(); setTimeout(openAbout,120); break;
    }
  }

  /* 开通航线：付完许可费就开通。
     绝不再自动抓一架空闲飞机——那会让玩家莫名其妙少一架可用机。
     withPick=true 时直接弹选机窗口，由玩家自己挑派哪一架。 */
  function openRouteNow(from,to,withPick,kind){
    var cf=UI.getCfg?UI.getCfg():{price:1,svc:2};
    /* 以按钮上的 data-kind 为准：弹窗里的 cfg 有可能被上一条航线带成旧值 */
    var k=(kind==='cargo'||kind==='pax')?kind:(cf.kind==='cargo'?'cargo':'pax');
    var ro=State.openRoute(from||cf.from,to||cf.to,{price:cf.price,svc:cf.svc,kind:k,via:cf.via||null});
    if(!ro.ok){
      UI.toast('开通失败',ro.msg,'bad');
      if(ro.needResearch){
        setTimeout(function(){ UI.closeModal(); App.switchView('research'); },420);
      }
      return;
    }
    UI.closeModal();
    var A=AIRPORT_BY_CODE[ro.route.from],B=AIRPORT_BY_CODE[ro.route.to];
    var cargo=ro.route.kind==='cargo';
    var pr=State.svcOf(ro.route.svc);
    UI.toast((cargo?'货运航线开通':'航线开通'),
      A.city+(ro.route.via?(' 经停 '+ro.route.via):'')+' ⇄ '+B.city+' · '+(cargo?'运价':pr.name)+' '+(ro.route.price*100|0)+'%',
      cargo?'gold':'good');
    App.switchView('routes');
    /* 新航线在另一个标签页下会被筛掉，看起来就像「跳回客运了」 */
    UI.setRouteKind(cargo?'cargo':'pax');
    MapView.refresh();
    /* 选机弹窗放在 toast 之后，避免两个弹层同一帧互相顶掉 */
    if(withPick) setTimeout(function(){ UI.openAssignToRoute(ro.route.id); },160);
  }

  function syncAsgCount(){
    var n=document.querySelectorAll('.asg-cb:checked').length;
    var btn=document.getElementById('asg-many');
    if(btn){
      btn.disabled=!n;
      btn.textContent='派上选中的 '+n+' 架';
    }
    var all=document.getElementById('asg-all');
    if(all){
      var total=document.querySelectorAll('.asg-cb:not([disabled])').length;
      all.checked=n>0&&n===total;
      all.indeterminate=n>0&&n<total;
    }
  }

  function onChange(e){
    var el=e.target;
    /* v5.0.0（#81）：派机表的多选 —— 勾选数量实时反馈到页脚按钮 */
    if(el&&el.id==='asg-all'){
      document.querySelectorAll('.asg-cb').forEach(function(cb){ if(!cb.disabled) cb.checked=el.checked; });
      syncAsgCount();
      return;
    }
    if(el&&el.classList&&el.classList.contains('asg-cb')){
      syncAsgCount();
      return;
    }
    var t=e.target.closest('[data-act]');
    if(!t) return;
    if(t.dataset.act==='route-base'){
      UI.setRouteBase(t.value);
    }
    if(t.dataset.act==='ap-region'){
      UI.setApRegion(t.value);
    }
    if(t.dataset.act==='rp-region'){
      UI.setRpRegion(t.value);
    }
    if(t.dataset.act==='price-sel'){
      var r=State.routeById(t.dataset.id);
      if(r) State.setPrice(t.dataset.id,+t.value);
      UI.renderRoutes();
      if(r) UI.toast(r.from+' ⇄ '+r.to,'票价调整为 '+(+t.value*100|0)+'%','');
    }
    if(t.dataset.act==='svc-sel'){
      var res=State.setRouteSvc(t.dataset.id,+t.value);
      if(res&&res.ok){
        var rt=State.routeById(t.dataset.id);
        var m=State.routeTotal(t.dataset.id);
        UI.renderRoutes();
        UI.toast('产品已调整',State.svcOf(+t.value).name+' · 日利润 '+U.money(m.perDay),'good');
      }
    }
  }

  /* 作者控制台重绘时保留正在输入的称号名与已生成的码 */
  function auRefresh(){
    var t1=document.getElementById('au-title');
    var draft=t1?t1.value:'';
    var c1=document.getElementById('au-code');
    var codeDraft=c1?c1.value:'';
    UI.openAuthor();
    var t2=document.getElementById('au-title');
    if(t2&&draft) t2.value=draft;
    var c2=document.getElementById('au-code');
    if(c2&&codeDraft) c2.value=codeDraft;
  }
  function ttPreview(name,tone){
    return '<span class="tt '+(window.Profile?Profile.toneClass(tone):'tt-gold')+'">'+U.esc(name)+'</span>';
  }

  /* ---------- 声音设置 ---------- */
  function openAudio(){
    if(!window.Sound){
      UI.toast('当前环境不支持音频','换用支持 WebAudio 的浏览器再试','bad');
      return;
    }
    var v=Sound.vol();
    var on=Sound.enabled();
    var box=UI.modal({title:'声音设置',sub:'背景音乐与音效都是实时合成的，不占流量',
      body:'<div class="vol-top">'+
          '<div class="vol-state '+(on?'on':'off')+'"><b>'+(on?'声音已开启':'已静音')+'</b>'+
            '<span>'+(on?'飞行时会有轻音乐与操作提示音':'点右侧按钮恢复')+'</span></div>'+
          '<button class="btn '+(on?'btn-ghost':'btn-primary')+'" data-act="audio-on">'+(on?'静音':'开启声音')+'</button>'+
        '</div>'+
        '<div class="vol-row"><label>背景音乐</label>'+
          '<input type="range" id="vol-bgm" min="0" max="100" step="1" value="'+Math.round(v.bgm*100)+'" class="vol-range">'+
          '<b id="vol-bgm-v">'+Math.round(v.bgm*100)+'%</b></div>'+
        '<div class="vol-row"><label>音效</label>'+
          '<input type="range" id="vol-sfx" min="0" max="100" step="1" value="'+Math.round(v.sfx*100)+'" class="vol-range">'+
          '<b id="vol-sfx-v">'+Math.round(v.sfx*100)+'%</b></div>'+
        '<div class="vol-test"><span class="small muted">试听</span>'+
          '<button class="btn btn-xs" data-act="audio-test" data-s="click">点击</button>'+
          '<button class="btn btn-xs" data-act="audio-test" data-s="ok">成功</button>'+
          '<button class="btn btn-xs" data-act="audio-test" data-s="bad">失败</button>'+
          '<button class="btn btn-xs" data-act="audio-test" data-s="coin">收益</button>'+
          '<button class="btn btn-xs" data-act="audio-test" data-s="lvl">升级</button></div>'+
        '<div class="vol-note">提示：如果听不到声音，先点一下页面任意位置——浏览器的自动播放策略要求先有一次点击。</div>',
      footer:'<button class="btn btn-primary" data-act="modal-close">完成</button>'});
    if(!box) return;
    var b1=box.querySelector('#vol-bgm'), b2=box.querySelector('#vol-sfx');
    if(b1) b1.addEventListener('input',function(){
      Sound.setBgmVol(this.value/100);
      box.querySelector('#vol-bgm-v').textContent=this.value+'%';
      if(!Sound.bgm.playing()) Sound.bgm.start();
    });
    if(b2) b2.addEventListener('input',function(){
      Sound.setSfxVol(this.value/100);
      box.querySelector('#vol-sfx-v').textContent=this.value+'%';
    });
    /* 拖动时给一次即时反馈，别让人以为滑条没生效 */
    if(b2) b2.addEventListener('change',function(){ Sound.play('click'); });
  }

  function openMenu(){
    var g=G();
    UI.modal({title:'菜单',sub:g.airline.name+' · '+U.dateStr(State.day()),
      body:'<div class="form-rows">'+
        '<div class="form-row"><span>当前存档</span><b>0'+g.slot+'</b></div>'+
        '<div class="form-row"><span>通行证等级</span><b>Lv.'+(window.Pass?Pass.level():1)+' / '+Pass.MAX+'</b></div>'+
        '<div class="form-row"><span>游戏内时长</span><b>'+Math.round(g.played)+' 小时</b></div>'+
        '<div class="form-row"><span>当前油价</span><b>'+State.fuelPrice().toFixed(1)+' 元/kg</b></div>'+
        '<div class="form-row"><span>快捷键</span><b>空格暂停 · 1/2/4/8 调速</b></div>'+
      '</div><div class="divider"></div>'+
      (window.Community?Community.card():'')+
      '<div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn btn-sm" data-act="save">立即保存</button>'+
      '<button class="btn btn-sm" data-act="view" data-view="peers">同业与好友</button>'+
      '<button class="btn btn-sm" data-act="view" data-view="pass">通行证</button>'+
      '<button class="btn btn-sm" data-act="cloud">云存档</button>'+
      '<button class="btn btn-sm" data-act="ai-settings">AI 运营副驾设置</button>'+
      '<button class="btn btn-sm" data-act="menu-tutorial">重开教程</button>'+
      '<button class="btn btn-sm" data-act="follow">关注 UP 主</button>'+
      (Profile.isAuthor()?'<button class="btn btn-sm btn-gold" data-act="author-open">作者控制台</button>':'')+'</div>',
      footer:'<button class="btn btn-ghost" data-act="menu-exit">保存并返回标题</button>'+
        '<button class="btn btn-primary" data-act="modal-close">继续游戏</button>'});
  }

  /* ---------- 云存档 ----------
     本地：主存档 + 2 份轮转备份（自动）
     云端：Toy 云存储（B 站内自动同步，也可手动上传/下载） */
  function fmtTs(ts){
    if(!ts) return '—';
    var d=new Date(ts);
    var p=function(n){return (n<10?'0':'')+n;};
    return (d.getMonth()+1)+'/'+d.getDate()+' '+p(d.getHours())+':'+p(d.getMinutes());
  }

  function cloudRows(){
    var saves=State.listSaves();
    var on=!!(window.Save&&Save.hasCloud());
    var head='<div class="cloud-diag">'+
      '<div class="cd-state '+(on?'ok':'bad')+'"><i></i>'+(on?'云端通道已就绪':'云端通道不可用')+'</div>'+
      '<div class="cd-txt">'+(on
        ? (window.Toy&&Toy.abilities()?('客户端支持：'+Toy.abilities().length+' 项能力'):'deflate 压缩后按 900 字节分片上传')
        : (window.Toy?U.esc(Toy.statusText()):'未加载平台桥接'))+'</div>'+
      '<button class="btn btn-xs" data-act="cloud-diag">检测</button>'+
      '</div>';
    return head+saves.map(function(s){
      var locked=s.slot>1&&!followed();
      var localTxt=s.exists?('第 '+(s.day||1)+' 天 · '+U.money(s.cash||0)):(locked?'未解锁（关注 UP 主后开放）':'本机无存档');
      var cloudTxt=s.cloudTs?'已同步 '+fmtTs(s.cloudTs):'还没有上传';
      if(locked&&s.cloudTs) cloudTxt='云端有记录 · 已同步 '+fmtTs(s.cloudTs);
      var newer=s.cloudTs&&s.cloudTs>(s.updatedAt||0)+60000;
      return '<div class="cloud-row'+(locked?' locked':'')+'">'+
        '<div class="cloud-row-hd"><b>SLOT 0'+s.slot+'</b>'+
          '<span class="small muted">'+U.esc(s.name||(locked?'未解锁':'空存档'))+'</span>'+
          (newer?'<span class="tag gold">云端较新</span>':'')+'</div>'+
        '<div class="cloud-row-meta">'+
          '<span>本机：'+localTxt+'<i>'+(s.exists?fmtTs(s.updatedAt):'')+'</i></span>'+
          '<span>云端：'+cloudTxt+'</span>'+
        '</div>'+
        '<div class="row" style="gap:6px;margin-top:6px">'+
          '<button class="btn btn-xs" data-act="cloud-slot-push" data-slot="'+s.slot+'" '+((s.exists&&!locked)?'':'disabled')+'>上传</button>'+
          '<button class="btn btn-xs" data-act="cloud-slot-pull" data-slot="'+s.slot+'" '+((s.cloudTs&&!locked)?'':'disabled')+'>下载</button>'+
        '</div>'+
      '</div>';
    }).join('');
  }

  /* 云端自检：不再用假数据自欺欺人，直接跑一次「真实存档上传 + 读回」，
     把平台返回的真实错误原话摊出来。假数据只写 6 键就成功，真实存档要写
     20+ 键，差异正是问题所在 —— 只有真实链路能暴露真相。 */
  function cloudDiag(){
    var out={mode:'—',reason:'—',sdk:'—',write:'—',read:'—',size:'—',parts:'—',quota:'—',probe:'—'};
    var t=window.Toy;
    var g=G();
    if(!t){ UI.toast('无法检测','平台桥接没有加载','bad'); return; }
    out.mode=t.mode; out.reason=t.reason||'—';
    out.sdk=t.abilitiesText?t.abilitiesText():'未取到能力表';
    if(!g){ UI.toast('无法检测','请先进入一个存档再检测','bad'); return; }
    UI.toast('正在检测云端','正在用你的真实存档做一次完整写读…','');

    function show(){
      var hint;
      var ok=out.write.indexOf('成功')>=0&&out.read.indexOf('成功')>=0;
      var quota=/307037|条目数|已达上限|配额/.test(String(out.write));
      if(ok){
        hint='真实存档上传并读回都成功了，云存档已恢复。刷新游戏后可在云存档弹窗看到同步时间。';
      } else if(quota){
        hint='这是<b>键池被历史分片占满</b>（不是你的存档的错）：128 个键里有一批已经没有任何清单指向的分片。'+
          '本作会自动清一遍；如果还不行，点下面「深度修复云端键池」——它会把云端按键名规则翻一遍，'+
          '只删拼不出存档的孤儿分片。';
      } else if(out.write.indexOf('成功')>=0){
        hint='写入成功但读回失败：数据写进去了但拼不回来。把这张截图发我。';
      } else {
        hint='真实存档上传失败，错误原因已显示在上表（「失败 · …」后面就是平台原话）。'+
          '把这张截图发我，我能据此精确定位。';
      }
      UI.modal({title:'云端检测',sub:'把这张表截图给作者就能定位问题',body:
        '<div class="diag-tb">'+
          '<div><span>运行模式</span><b>'+U.esc(out.mode)+'</b></div>'+
          '<div><span>判定原因</span><b>'+U.esc(out.reason)+'</b></div>'+
          '<div><span>接口能力</span><b>'+U.esc(out.sdk)+'</b></div>'+
          '<div><span>存档章节</span><b>'+U.esc(out.parts)+'</b></div>'+
          '<div><span>存档体积</span><b>'+U.esc(out.size)+'</b></div>'+
          '<div><span>云端占用</span><b>'+U.esc(out.quota)+'</b></div>'+
          '<div><span>键占用探针</span><b>'+out.probe+'</b></div>'+
          '<div><span>真实上传</span><b>'+U.esc(out.write)+'</b></div>'+
          '<div><span>真实读回</span><b>'+U.esc(out.read)+'</b></div>'+
        '</div>'+
        '<div class="small muted mt12">'+hint+'</div>',
        footer:'<button class="btn btn-ghost" data-act="cloud-deep">深度修复键池</button>'+
          '<button class="btn" data-act="cloud-sync-all">重试上传</button>'+
          '<button class="btn btn-primary" data-act="modal-close">关闭</button>'});
    }

    Promise.resolve(t.probeAbilities?t.probeAbilities():null)
      .then(function(){
        out.sdk=t.abilitiesText?t.abilitiesText():'未取到能力表';
        /* 先探一下这份存档会有几片、多大（deflate 是异步的，所以走 Promise） */
        if(window.Save&&Save.cloudInfo){
          return Save.cloudInfo(g.slot).then(function(info){
            out.parts=info.parts+' 片'+(info.codec&&info.codec!=='-'?(' · '+info.codec):'')+
              (info.trim?(' · 已裁历史 '+info.trim+' 级'):'');
            out.size=Math.round(info.bytes/1024)+' KB · 每片 ≤ '+info.max+' 字节';
            out.quota='三档共用 '+(info.keys||128)+' 键 · 其它存档位已占 '+((info.used||0))+
              ' 个 · 本档需 '+info.parts+' 片 / 本档可用 '+(info.free||0)+' 片'+
              (info.hasHead?'':' · 本档清单缺失');
          });
        }
      })
      .then(function(){
        /* 真实探一遍云端：清单说「占 0 个」，但平台说「键满」的时候，
           只有这一步能把「有多少孤儿代」摊出来。 */
        if(!window.Save||!Save.cloudProbeUsage) return null;
        return Save.cloudProbeUsage(g.slot,true).then(function(pr){
          if(!pr){ out.probe='探测失败'; return; }
          out.probe='实际 '+pr.gens+' 代 · 至少 '+pr.parts+' 片'+
            (pr.hasHead?('（清单指向第 '+pr.live+' 代 · '+pr.headN+' 片）'):'（本档清单丢了）')+
            (pr.orphanGens?(' · <span class="bad">孤儿 '+pr.orphanGens+' 代</span>'):'');
        },function(){ out.probe='探测失败'; });
      })
      .then(function(){
        return Save.cloudPush(g.slot,true);
      })
      .then(function(r){
        out.write=(r&&r.ok)?'成功（'+(r.parts||'')+' 片）':('失败 · '+((r&&r.msg)||'无返回'));
        if(!(r&&r.ok)){ show(); return null; }
        return Save.cloudPull(g.slot);
      })
      .then(function(pull){
        if(pull===null&&out.read==='—'&&out.write.indexOf('失败')>=0) return;
        out.read=(pull&&pull.data)?'成功（'+(pull.data.routes||[]).length+' 条航线）':'失败 · 读回为空';
        show();
      })
      .catch(function(e){
        out.write='失败 · '+((e&&(e.type||e.message))||'未知错误');
        show();
      });
  }

  function openCloud(){
    var cloudOn=!!(window.Save&&Save.hasCloud());
    UI.modal({title:'云存档与本地备份',sub:'双重保障：本地自动存档 + 轮转备份，B 站内再加一份云端',
      wide:true,
      body:'<div class="cloud-note">'+
        '<div><b>本机</b><span>自动保存，另保留 2 份轮转备份。主存档读坏了会自动回退备份。</span></div>'+
        '<div><b>云端</b><span>'+(cloudOn?'存档先用 deflate 压缩（约为原体积 1/12），再按 900 字节切片上传；按你的 B 站账号隔离，换设备登录能接着玩。'
          :'需在 B 站 App 内打开本作才有云存档；本机存档不受影响，随时可以继续玩。')+'</span></div>'+
        '</div>'+
        '<div class="cloud-note hidden" id="cloud-cap"></div>'+
        '<div class="cloud-list" id="cloud-list">'+cloudRows()+'</div>'+
        '<div class="small muted mt12">'+(window.Save?('最近本机保存 '+fmtTs(Save.stats().lastLocal)+(Save.stats().lastCloud?' · 最近云同步 '+fmtTs(Save.stats().lastCloud):'')):'')+'</div>',
      footer:(cloudOn?'<button class="btn btn-ghost" data-act="cloud-deep" title="按键名规则翻一遍云端，删掉没有任何清单指向的整代分片">深度修复键池</button>'+
        '<button class="btn btn-ghost" data-act="cloud-purge" title="删除云端历史分片，释放 128 个 key 的配额">清理云端旧数据</button>':'')+
        '<button class="btn" data-act="cloud-sync-all" '+(cloudOn?'':'disabled')+'>全部同步到云端</button>'+
        '<button class="btn btn-primary" data-act="modal-close">完成</button>'});
    /* 把「这份档要几片 / 还能用几片」直接摊给玩家看。
       以前只有一句「存不下」，玩家完全不知道差多少、能做什么。 */
    var gg=G();
    if(cloudOn&&window.Save&&Save.cloudInfo&&gg){
      Save.cloudInfo(gg.slot).then(function(info){
        var el=document.getElementById('cloud-cap');
        if(!el||!info) return;
        var otherKeys=(info.used||0);
        /* 清单说「其它位占 0 个」，但平台报「条目数已达上限」时，
           别再把「可用 121 片」摊给玩家看 —— 那是最误导人的一句话。 */
        var warn=!!(info.quotaWarn||(!info.hasHead&&otherKeys===0));
        el.innerHTML='<div><b>本档容量</b><span>压缩后 '+Math.round((info.bytes||0)/1024)+'KB · 需 '+
          (info.parts||0)+' 片 / 本档可用 '+(info.free||0)+' 片'+
          (info.trim?(' · 已裁历史 '+info.trim+' 级'):'')+'</span></div>'+
          '<div><b>云端总池</b><span>三档共用 '+(info.keys||128)+' 个键 · 其它存档位已占 '+
          otherKeys+' 个'+(info.otherHeads?('（'+info.otherHeads+' 份云端存档）'):'')+
          ' · 三份加起来不超 '+(info.keys||128)+' 就能存</span></div>'+
          (warn?'<div class="cd-warn"><b>键池可能被历史分片占满</b><span>'+
            '清单里看不到它们，但它们实际占着 128 个键，所以会出现「可用 121 片却提示条目数已达上限」。'+
            '点下面「深度修复键池」自动清一遍（只删拼不成存档的孤儿分片，不会删存档）。</span></div>':'');
        el.classList.remove('hidden');
      },function(){});
    }
  }

  /* 从云端恢复某个存档位并直接进入游戏 */
  function loadCloudSlot(slot){
    if(!window.Save||!Save.hasCloud()){
      UI.toast('云端不可用','请先在 B 站内打开本作','bad');
      return;
    }
    UI.toast('正在读取云端','稍等…','');
    Save.cloudPull(slot).then(function(res){
      if(!res||!res.data){UI.toast('云端没有存档','这个机位还没上传过','bad');return;}
      var d=res.data;
      var name=(d.airline&&d.airline.name)||'云端存档';
      var day=Math.floor((d.hour||0)/24)+1;
      UI.confirm('恢复云端存档',
        '<div class="small" style="line-height:1.9"><b>'+U.esc(name)+'</b> · 第 '+day+' 天 · 现金 '+U.money(d.cash||0)+
        '<br>云端时间 '+fmtTs(res.ts)+'<br><span class="muted">会写入 0'+slot+' 号机位，本机原有内容会自动进备份。</span></div>',
        '覆盖并读取',function(){
          var r=Save.cloudRestore(slot,d);
          /* v5.0.1（存档读取无反应）：cloudRestore 内部走 write()，本机 localStorage
             写不进时会返回 {ok:false, idbOnly:true} —— 数据其实已经落进 IndexedDB 镜像，
             不该当成「恢复失败」直接断掉，而应继续尝试从镜像/主档读回并进游戏。 */
          if(!r.ok&&!r.idbOnly){UI.toast('恢复失败',r.msg||'','bad');return;}
          UI.closeModal();
          /* 先触发一次镜像回填：把 IndexedDB 里的最新档写回 localStorage，
             否则 State.load 只读主档/备份，永远读不到刚写进镜像的那份。 */
          var done=function(){
            var g=null;
            try{ g=State.load(slot); }catch(e){ g=null; console.error('[cloud] 读档异常',e); }
            if(g){ enterGame(); }
            else{ openSalvage(); }
            renderSlots();
            UI.toast('已恢复云端存档',name,'gold');
          };
          if(r.idbOnly&&window.Save&&Save.mirrorRestore){
            Save.mirrorRestore().then(done,done);
          }else{
            done();
          }
        },{danger:true});
    });
  }

  /* ================= 存档救援 =================
     给「更新后存档不见 / 存不上」的玩家一条兜底通道：
     把本机能搜到的**所有**存档（主档、备份1、备份2、IndexedDB 镜像、
     老键名残留）+ 云端清单全部列出来，一份都不折叠。
     每行标明它到底是哪一份，玩家自己挑最新/最全的那份恢复。 */
  function openSalvage(){
    if(!window.Save||!Save.salvage){
      UI.toast('无法救援','存档模块未加载','bad'); return;
    }
    UI.toast('正在搜索','扫描本机与云端的存档残留…','');
    Save.salvage().then(function(local){
      var cloudP=function(){
        if(!Save.hasCloud()||!Save.probeCloud) return Promise.resolve([]);
        return Save.probeCloud().then(function(l){
          return (l||[]).map(function(x){
            return {src:'cloud',key:'cloud_'+x.slot,label:'云端 · 机位 '+x.slot,
              slot:x.slot,name:x.name||'(云端记录)',code:'',hq:'',
              day:x.day||1,cash:x.cash||0,routes:0,fleet:0,ts:x.ts||0,
              parts:x.parts||1,size:x.size||0};
          });
        },function(){ return []; });
      };
      return cloudP().then(function(cl){
        var all=(local||[]).concat(cl);
        all.sort(function(a,b){
          if(!!a.broken!==!!b.broken) return a.broken?1:-1;
          return (b.ts||0)-(a.ts||0);
        });

        var SRC={local:'本机',broken:'损坏',mirror:'本机镜像',cloud:'云端'};
        var cnt={local:0,mirror:0,cloud:0,broken:0};
        all.forEach(function(x){ cnt[x.src]=(cnt[x.src]||0)+1; });

        var si=window.Save.storageInfo?Save.storageInfo():{bytes:0,keys:0,canWrite:true};
        var head='<div class="sv-self">'+
          '<b>存储自检</b>'+
          '<span>本机占用 '+Math.round(si.bytes/1024)+' KB · '+si.keys+' 个键</span>'+
          '<span class="'+(si.canWrite?'ok':'bad')+'">'+(si.canWrite?'本机可写':'本机写入被拒绝（配额满/隐私模式）')+'</span>'+
          '<span class="'+(si.idb?'ok':'bad')+'">'+(si.idb?'本机镜像可用':'本机镜像不可用')+'</span>'+
          '</div>';
        var body;
        if(!all.length){
          body=head+'<div class="empty">没有找到任何可恢复的存档。<br><br>'+
            '<span class="muted">如果你是在 B 站里玩、并且之后换过设备，'+
            '请确认用的是同一个 B 站账号；早期版本的云存档可能从未上传成功过。</span></div>';
        }else{
          body=head+
            '<div class="sv-count">共找到 <b>'+all.length+'</b> 份记录：'+
              '本机 '+(cnt.local||0)+' · 镜像 '+(cnt.mirror||0)+' · 云端 '+(cnt.cloud||0)+
              (cnt.broken?(' · 损坏 '+(cnt.broken||0)):'')+
              '<span class="muted">（同一份内容的多个副本会分别列出，挑时间最新的那份恢复）</span></div>'+
            '<div class="salvage-list">'+all.map(function(x,i){
            return '<div class="salvage-row'+(x.broken?' bad':'')+(x.src==='cloud'?' cloud':'')+'">'+
              '<div class="sv-main"><b>'+U.esc(x.name)+'</b>'+
                (x.code?'<span class="muted"> '+U.esc(x.code)+'</span>':'')+
                '<div class="small muted">第 '+(x.day||1)+' 天 · 现金 '+U.money(x.cash||0)+
                  (x.routes?' · '+x.routes+' 条航线':'')+
                  (x.fleet?' · '+x.fleet+' 架飞机':'')+
                  (x.rep?' · 声望 '+Math.round(x.rep):'')+'</div></div>'+
              '<div class="sv-side">'+
                '<span class="tag'+(x.src==='cloud'?' gold':x.broken?' bad':'')+'">'+
                  U.esc(x.label||SRC[x.src]||x.src)+'</span>'+
                '<div class="small muted">'+(x.ts?fmtTs(x.ts):'时间未知')+
                  (x.broken?' · 无法解析':'')+'</div>'+
                (x.broken
                  ? '<button class="btn btn-xs btn-wait" disabled>已损坏</button>'
                  : '<button class="btn btn-xs" data-act="salvage-restore" data-idx="'+i+'">恢复到 0'+(x.slot||1)+'</button>')+
              '</div></div>';
          }).join('')+'</div>';
        }
        salvageRows=all;
        UI.modal({title:'找回存档',sub:'本机主档 / 备份 / 镜像 / 云端，能搜到的都在这里',wide:true,
          body:body,
          footer:'<button class="btn" data-act="salvage-rescan">重新扫描</button>'+
            '<button class="btn btn-primary" data-act="modal-close">关闭</button>'});
      });
    }).catch(function(e){
      UI.toast('扫描失败',(e&&e.message)||'未知错误','bad');
    });
  }
  function doSalvageRestore(idx,slot){
    var it=salvageRows[idx];
    if(!it){UI.toast('记录已失效','请重新扫描','bad');return;}
    if(it.src==='cloud'){
      loadCloudSlot(it.slot||slot);
      return;
    }
    UI.confirm('恢复这份存档',
      '<div class="small" style="line-height:1.9">将把 <b>'+U.esc(it.name)+'</b>（第 '+(it.day||1)+' 天）'+
      '写入 0'+(slot||it.slot||1)+' 号机位。<br><span class="muted">该机位现有内容会先进入备份。</span></div>',
      '恢复',function(){
        var r=Save.restoreItem(it,slot||it.slot||1);
        if(!r||!r.ok){UI.toast('恢复失败',(r&&r.msg)||'数据已损坏','bad');return;}
        UI.closeModal();
        renderSlots();
        UI.toast('已恢复存档',it.name,'gold');
        if(State.load(slot||it.slot||1)) enterGame();
      },{danger:true});
  }

  /* 快捷键 */
  document.addEventListener('keydown',function(e){
    if(!G()||$('#screen-game').classList.contains('hidden')) return;
    if(e.target.tagName==='INPUT'||e.target.tagName==='SELECT') return;
    if(e.code==='Space'){e.preventDefault();speed=speed>0?0:1;}
    if(e.key==='1')speed=1;if(e.key==='2')speed=2;if(e.key==='4')speed=4;if(e.key==='8')speed=8;
    document.querySelectorAll('#speed-ctl button').forEach(function(b){b.classList.toggle('on',+b.dataset.sp===speed);});
  });

  /* 绑定向导按钮 */
  document.addEventListener('DOMContentLoaded',function(){
    boot();
    $('#btn-new-next').onclick=wizardNext;
    $('#btn-new-back').onclick=function(){setStep(Math.max(0,wizard.step-1));};
  });
  if(document.readyState!=='loading'){boot();
    $('#btn-new-next').onclick=wizardNext;
    $('#btn-new-back').onclick=function(){setStep(Math.max(0,wizard.step-1));};
  }

  App.boot=boot;
  App.renderSlots=renderSlots;
  App.openCloud=openCloud;      /* 供宣传片/自动化直接调起云存档弹窗 */
  App.openSalvage=openSalvage;
  App.heartbeat=heartbeat;      /* 立即存档 + 云同步（收尾/切后台/自动化用） */
  window.App=App;
})();
