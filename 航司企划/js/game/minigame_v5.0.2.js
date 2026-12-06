/* ============================================================
   手动降落 v2 —— 透视追尾视角的真实进近
   ------------------------------------------------------------
   只考最后 4.6 km：压住下滑道 → 收油门 → 拉平 → 接地
   两条操纵通道：
     ↑ / ↓（W / S）  俯仰 —— 控制下沉率与拉平
     ← / →（A / D）  油门 —— 控制进近速度
   物理：推力 − 阻力 − 重力分量 → 空速；航迹角 → 下沉率；
         顶风改变地速（同样的姿态在顶风里落得更近）；
         速度过低失速，接地过快或太靠后会冲出跑道。
   ============================================================ */
(function(){
  var MG={};

  var root,cv,ctx,raf=null,running=false,lastT=0,autoStep=true;
  var S=null,C=null;
  var keys={up:false,down:false,thrUp:false,thrDn:false};

  var VW=800,VH=420,DPR=1,FOCAL=1;
  var cam={x:0,y:0,pitch:0,cp:1,sp:0};

  /* ---------- 世界几何（米） ---------- */
  var THR=0;            // 跑道入口
  var END=2600;         // 跑道末端
  var RWY_W=46;         // 跑道宽
  var TDZ_AIM=380;      // 瞄准接地点（距入口）
  var GLIDE=0.0524;     // 3° 下滑道
  var START=-2600;      // 起始位置
  var TRIM=2.2;         // 配平迎角
  var RAD=Math.PI/180;

  /* ---------- 全程飞行（v4.0.5）----------
     起飞滑跑 → 爬升 → 巡航 → 下降 → 进近接管。
     3D 追尾视角的地表细节只铺在跑道附近（±2 km），所以爬到 110 m 以上就切
     到「高空视角」；爬升/巡航/下降三段按 ×8 时间压缩，巡航可以一键跳过。 */
  var FULL_ALT=3000;     // 巡航高度（米）
  var FULL_TS=8;         // 巡航段的时间压缩倍率
  var ALT_3D=200;        // 高于这个高度改用高空视角（离地视角多留几秒，收轮看得完）
  var LOW_ALT=260;       // 离地段：低于这个高度用慢放时间尺度，抬轮与收轮看得清
  var LOW_TS=3.4;        // 离地段的倍率（真实秒感更强）
  var GEAR_SEC=3.0;      // 起落架收放时长（真实秒）
  var DESC_IN=520;       // 下降到 520 m 转入进近
  var CRUISE_SEC=20;     // 巡航段（真实秒，可跳过）

  /* ---------- 天气 / 难度 ---------- */
  var WX=[
    {key:'calm',name:'晴朗微风',desc:'能见度好、几乎无风。练习与刷分都合适。',
     wind:1.5,gust:0.18,fov:36,mult:1.00,sky:['#5E9AC6','#C3DCEB','#E9F2F7'],ground:'#6C8360',
     light:1,bonus:1.0,moon:false},
    {key:'gust',name:'侧风阵雨',desc:'顶风 9 m/s，下沉气流活跃，接地窗口更窄。',
     wind:9,gust:0.9,fov:34,mult:1.35,sky:['#5A6C7A','#93A6B2','#C6D1D7'],ground:'#5B6D52',
     light:0.86,bonus:1.25,moon:false},
    {key:'night',name:'夜航低能见',desc:'跑道灯是唯一参考，风切变让下滑道忽高忽低。',
     wind:4,gust:0.6,fov:32,mult:1.55,sky:['#07101D','#101F33','#1B3049'],ground:'#182119',
     light:0.42,bonus:1.45,moon:true}
  ];
  var wxIndex=0;

  MG.WX=WX;
  Object.defineProperty(MG,'wxIndex',{get:function(){return wxIndex;}});
  MG.setWx=function(i){
    wxIndex=U.clamp(+i||0,0,WX.length-1);
    U.store.set('wx',wxIndex);
    if(running&&cv) resize();
  };

  function clamp(v,a,b){return v<a?a:(v>b?b:v);}
  function refSpeed(t){return clamp(56+(t.seats||0)/32,56,78);}
  function spanOf(t){return 24+((t.seats||(t.payload||30)*100)||120)/16;}
  function aimPt(){return TDZ_AIM;}
  function ideal(x){var d=aimPt()-x;return d>0?d*GLIDE:0;}
  function W(){return WX[wxIndex];}

  /* ---------- 打开 ---------- */
  MG.open=function(uid,routeId,mode){
    if(running) MG.close();
    var a=State.fleetById(uid);
    if(!a){UI.toast('没有这架飞机','','bad');return;}

    var takeover=(a.status==='flying'&&!!a.flight);
    var r=takeover?State.routeById(a.flight.routeId):(routeId?State.routeById(routeId):null);
    /* v4.0.6：不再限制飞机状态 —— 空中、机坪、甚至检修中都能飞全程。
       在飞的飞机走 takeover，落地照常结算本段收入；训练不影响排班。 */
    var full=(mode==='full');
    C={uid:uid,type:a.type,route:r,takeover:takeover,rev:takeover?a.flight.rev:0,
       mode:full?'full':'land'};

    reset();
    buildUI(a,r);
    document.body.classList.add('mg-on');   // 手机端小游戏期间隐藏浮层提示，别压住仪表与结算卡
    running=true;lastT=0;
    loop();
  };

  function reset(){
    var t=AC_BY_ID[C.type];
    var ref=refSpeed(t);
    S={x:START,alt:ideal(START)+2.5,v:ref+3.5,vy:-3.7,pitch:-1.4,thr:0.42,gamma:-2.6,
       phase:'app',t:0,score:0,devSum:0,devN:0,touched:false,bounces:0,
       warn:'',warnT:-9,land:null,td:0,call:'',callT:-9,gs:ref+3.5,
       called:{},lastRate:0,refV:ref,
       smoke:[],dust:[],dustAcc:0,gearComp:0,gearVel:0,hold:0,pending:null,doneT:0,skid:0,
       rollT:0,rollV0:0,rolled:false};
    S.mode=C.mode||'land';
    if(S.mode==='full'){
      /* 停在跑道头，油门为零，抬轮速度取下进速度 +4 m/s */
      S.phase='tk';
      S.x=THR+90; S.alt=0; S.v=0; S.vy=0; S.pitch=0; S.thr=0; S.gamma=0; S.gs=0;
      S.vr=Math.round(ref+4);
      S.cruiseAlt=FULL_ALT; S.crT=0; S.crHold=0; S.fullT=0;
      S.takeoffScore=0; S.cruiseScore=null; S.rotV=0; S.skipCruise=false;
      S.gearAnim=0; S.gearT=null; S.ts=LOW_TS;
    }
  }

  /* ---------- 界面 ---------- */
  function buildUI(a,r){
    root=document.getElementById('mg-root');
    root.classList.remove('hidden');
    var t=AC_BY_ID[a.type];
    var w=W();
    var sub=C.takeover
      ? '<b style="color:#E0C48A">接管 '+U.esc(r?r.from+' → '+r.to:'在飞航班')+'</b> · 自动飞行已暂停'
      : (r?'训练进近 · '+U.esc(r.from+' ⇄ '+r.to):'训练进近 · 本场空域');
    root.innerHTML=
      '<div class="mg-wrap">'+
        '<header class="mg-top">'+
          '<div class="mg-id"><b>'+U.esc(t.short)+'</b><span>'+a.uid+' · '+sub+'</span></div>'+
          '<div class="mg-richt"><span class="mg-wx">'+w.name+'</span>'+
            '<span class="mg-phase" id="mg-phase">进近</span></div>'+
          '<button class="mg-x" data-mg="quit">✕</button>'+
        '</header>'+
        '<div class="mg-stage">'+
          '<canvas id="mg-cv"></canvas>'+
          '<div class="mg-hud" id="mg-hud"></div>'+
          '<div class="mg-pitch" id="mg-pitch">'+
            '<div class="pt-scale" id="pt-scale"><div class="pt-mark" id="pt-mark"><i></i></div></div>'+
            '<div class="pt-val" id="pt-val">0.0°</div>'+
            '<div class="pt-cap">俯仰</div>'+
          '</div>'+
          '<div class="mg-call" id="mg-call"></div>'+
          '<div class="mg-tip" id="mg-tip">↑↓ 俯仰 · ←→ 油门，把飞机压在下滑道上</div>'+
          '<canvas class="mg-gear hidden" id="mg-gear"></canvas>'+
          '<div class="mg-ctl">'+
            '<div class="mg-pad"><button data-mg="up" aria-label="抬头">▲</button>'+
              '<span>俯仰</span><button data-mg="down" aria-label="低头">▼</button></div>'+
            '<div class="mg-pad thr"><button data-mg="thrDn" aria-label="减油门">◀</button>'+
              '<span>油门</span><button data-mg="thrUp" aria-label="加油门">▶</button></div>'+
          '</div>'+
          (C.mode==='full'?'<button class="mg-skip hidden" id="mg-skip">跳过巡航 ›</button>':'')+
          '<div class="mg-result hidden" id="mg-result"></div>'+
        '</div>'+
      '</div>';
    cv=document.getElementById('mg-cv');
    ctx=cv.getContext('2d');
    root.querySelector('[data-mg="quit"]').onclick=quit;
    var skb=document.getElementById('mg-skip');
    if(skb) skb.onclick=function(){ if(S) S.skipCruise=true; };

    /* 俯仰刻度尺：刻度一次性生成，指针每帧移动 */
    (function buildPitchScale(){
      var sc=document.getElementById('pt-scale');
      if(!sc) return;
      sc.insertAdjacentHTML('afterbegin',[-10,-5,0,5,10,15].map(function(v){
        var t=(15-v)/25*100;
        return '<div class="pt-t'+(v===0?' zero':'')+'" style="top:'+t.toFixed(1)+'%">'+
          '<i></i><span>'+v+'</span></div>';
      }).join(''));
    })();

    ['up','down','thrUp','thrDn'].forEach(function(dir){
      var b=root.querySelector('[data-mg="'+dir+'"]');
      if(!b) return;
      var on=function(e){if(e.preventDefault)e.preventDefault();keys[dir]=true;b.classList.add('on');};
      var off=function(){keys[dir]=false;b.classList.remove('on');};
      b.addEventListener('pointerdown',on);
      b.addEventListener('pointerup',off);
      b.addEventListener('pointercancel',off);
      b.addEventListener('pointerleave',off);
      b.addEventListener('touchstart',on,{passive:false});
      b.addEventListener('touchend',off);
      b.addEventListener('mousedown',on);
      b.addEventListener('mouseup',off);
      b.addEventListener('mouseleave',off);
    });
    resize();
    window.addEventListener('resize',resize);
  }

  function resize(){
    if(!cv) return;
    var box=cv.parentElement.getBoundingClientRect();
    DPR=Math.min(2,window.devicePixelRatio||1);
    VW=Math.max(320,Math.round(box.width));
    VH=Math.max(240,Math.round(box.height));
    cv.width=Math.round(VW*DPR);
    cv.height=Math.round(VH*DPR);
    cv.style.width=VW+'px';
    cv.style.height=VH+'px';
    FOCAL=(VH*0.5)/Math.tan(W().fov*RAD);
    if(ctx){ctx.setTransform(DPR,0,0,DPR,0,0);draw();}
  }

  /* ---------- 物理（米 / 秒） ---------- */
  function step(dt){
    if(S.phase==='done') return;
    if(S.phase==='tk'||S.phase==='climb'||S.phase==='cruise'||S.phase==='desc'){ stepFull(dt); return; }
    if(S.phase==='roll'){ rollStep(dt); return; }
    S.t+=dt;

    // 俯仰：有输入时按杆，松手缓慢回到配平姿态
    var pIn=(keys.up?1:0)-(keys.down?1:0);
    if(pIn) S.pitch+=pIn*13*dt;
    else S.pitch+=(-1.6-S.pitch)*0.70*dt;
    S.pitch=clamp(S.pitch,-9,15);

    // 油门
    var tIn=(keys.thrUp?1:0)-(keys.thrDn?1:0);
    if(tIn) S.thr=clamp(S.thr+tIn*0.55*dt,0,1);

    // 航迹角滞后于俯仰
    var gT=(S.pitch-TRIM)*0.95;
    S.gamma+=(gT-S.gamma)*Math.min(1,3.0*dt);

    // 空速：推力 − 阻力 − 重力沿航迹分量
    var acc=4.9*S.thr-0.00062*S.v*S.v-9.8*Math.sin(S.gamma*RAD);
    S.v=clamp(S.v+acc*dt,32,118);

    // 下沉率
    var vyT=S.v*Math.sin(S.gamma*RAD);
    S.stall=false;
    if(S.v<54){S.stall=true;vyT-=(54-S.v)*1.35;}
    if(S.alt<9) vyT+=(9-S.alt)*0.06*clamp(S.v/68,0.4,1.3);       // 地面效应
    var gust=W().gust*(0.25+0.75*clamp(S.alt/140,0,1));
    vyT+=(Math.sin(S.t*0.8)+0.55*Math.sin(S.t*1.97+1.2))*gust;
    S.vy+=(vyT-S.vy)*2.8*dt;

    S.alt+=S.vy*dt;
    if(S.alt<0) S.alt=0;

    S.gs=Math.max(9,S.v-W().wind);
    S.x+=S.gs*dt;

    // 下滑道采样（入口前 1.8km、仍在空中）
    if(!S.touched&&S.alt>1.2&&S.x>-1800&&S.x<-40){
      S.devSum+=Math.abs(S.alt-ideal(S.x));S.devN++;
    }

    if(!S.touched&&S.alt<=0.18){
      if(S.x<THR+5){crash('在跑道入口前接地');return;}
      if(S.x>END-8){crash('冲出跑道末端');return;}
      touch();
      /* 接地后已经切到 roll（滑跑）状态，别再被下面的 phase 赋值覆盖 */
      if(S.phase==='done'||S.phase==='roll') return;
    }
    if(!S.touched&&S.x>END+380){crash('复飞太晚 · 冲出跑道');return;}

    S.phase=(S.alt<16&&!S.touched)?'flare':'app';
    callouts();
  }

  /* ============================================================
     全程飞行：起飞 → 爬升 → 巡航 → 下降 → 交给进近
     ============================================================ */
  function stepFull(dt){
    S.t+=dt; S.fullT+=dt;
    /* 起落架收放：按真实时间走，抬轮后 2.4 秒收完 */
    if(S.gearT!=null){
      S.gearT+=dt;
      S.gearAnim=clamp(S.gearT/GEAR_SEC,0,1);
      if(S.gearAnim>=1){ S.gearAnim=1; S.gearT=null; call('起落架已收起'); }
    }
    var pIn=(keys.up?1:0)-(keys.down?1:0);
    var tIn=(keys.thrUp?1:0)-(keys.thrDn?1:0);
    if(tIn) S.thr=clamp(S.thr+tIn*0.6*dt,0,1);

    /* ---------- 起飞滑跑：推满油门，到 Vr 拉杆 ---------- */
    if(S.phase==='tk'){
      if(S.thr<1) S.thr=Math.min(1,S.thr+0.5*dt);   /* 松手时自动把油门推满 */
      S.v=clamp(S.v+(3.6*S.thr-0.00030*S.v*S.v)*dt,0,110);
      S.x+=S.v*dt; S.gs=S.v; S.alt=0; S.vy=0; S.gamma=0;
      if(pIn) S.pitch=clamp(S.pitch+pIn*10*dt,-2,14);
      else S.pitch+=(0-S.pitch)*2.4*dt;
      if(S.v>S.vr-6&&!S.tkCall1){ S.tkCall1=1; call('V1 · 拉杆抬轮'); }
      if(S.v>=S.vr&&S.pitch>=4.5){
        S.phase='climb'; S.vy=4; S.gamma=9; S.rotV=S.v;
        /* 抬轮速度越贴近 Vr 越稳：高了浪费跑道、低了差点擦尾 */
        S.takeoffScore=Math.round(clamp(200-Math.abs(S.rotV-S.vr)*9,0,200));
        S.gearT=0;                       /* 开始收起落架（2.4 秒收完） */
        warn('离地 · 正爬升','#9FD8E6'); call('起落架收起');
      }
      if(S.x>END-24) crash('冲出跑道末端 · 抬轮太晚');
      return;
    }

    /* ---------- 爬升 / 巡航 / 下降 ----------
       离地段（0 → LOW_ALT）从 LOW_TS 平滑加速到 FULL_TS：
       以前这一段也按 ×8 走，抬轮后一两秒就穿到巡航高度，
       看着像"瞬间上天"。慢放之后抬轮、离地、收轮都看得清。 */
    var climbTs=FULL_TS;
    if(S.phase==='climb'){
      var ramp=clamp((S.alt-40)/(LOW_ALT-40),0,1);
      climbTs=LOW_TS+(FULL_TS-LOW_TS)*ramp;
    }
    var lowAlt=(S.alt<LOW_ALT);
    var de=Math.min(0.12,dt*climbTs);
    S.ts=climbTs;

    if(pIn) S.pitch=clamp(S.pitch+pIn*9*dt,-12,18);
    else{
      /* 松手自动配平：爬升段给一个正常爬升姿态，不用一直摁着 */
      var tgt=(S.phase==='desc')?-2:(S.phase==='cruise'?2.2:(S.pitch>10?10:7.5));
      S.pitch+=(tgt-S.pitch)*1.2*dt;
    }

    /* 俯仰 → 升降率：每度 3 m/s，配平 2.8° 即零升降。
       上限离地段 8.5 m/s（屏幕上 ≈29 m/s，能看清地面远去）、
       高空 22 m/s。以前 ×8 时 26 m/s 的实际爬升率是 ~187 m/s，
       所以"一抬头就上去了" */
    var vyT=(S.pitch-2.8)*3.0;
    if(S.phase==='cruise'){
      vyT=(S.pitch-2.2)*3.0+clamp((S.cruiseAlt-S.alt)*0.02,-8,8);
    }
    if(S.phase==='desc'){
      vyT=(S.pitch-2.8)*3.0-13;
      if(S.alt<900) vyT=Math.max(vyT,-14);
    }
    vyT=clamp(vyT,-26,lowAlt?8.5:22);
    S.vy+=(vyT-S.vy)*(lowAlt?1.4:2.0)*de;
    S.alt=Math.max(0,S.alt+S.vy*de);
    var sinG=clamp(S.vy/Math.max(60,S.v),-0.5,0.5);
    S.v=clamp(S.v+(14*S.thr-0.0009*S.v*S.v-9.8*sinG)*de,100,250);
    S.x+=S.v*de; S.gs=S.v;

    if(S.phase==='climb'){
      if(S.alt>=S.cruiseAlt-2){
        S.alt=S.cruiseAlt; S.vy=0; S.phase='cruise'; S.crT=0; S.crHold=0;
        warn('到达巡航高度 '+S.cruiseAlt+' m','#9FD8E6');
        var sk0=document.getElementById('mg-skip'); if(sk0) sk0.classList.remove('hidden');
      }
    }else if(S.phase==='cruise'){
      /* 巡航计时按真实秒走：这是让玩家"飞一会儿"的段，不该被时间压缩吃掉 */
      S.crT+=dt;
      if(Math.abs(S.alt-S.cruiseAlt)<=320) S.crHold+=dt;
      if(S.crT>=CRUISE_SEC||S.skipCruise){
        S.phase='desc';
        warn('开始下降 · 准备进近','#E0C48A');
        var sk1=document.getElementById('mg-skip'); if(sk1) sk1.classList.add('hidden');
      }
    }else if(S.phase==='desc'){
      if(S.alt<=DESC_IN){ handoff(); return; }
    }
    if(S.crT>0) S.cruiseScore=Math.round(clamp(S.crHold/Math.max(1,S.crT),0,1)*200);
  }

  /* 下降段结束：把飞机放到五边入口，交给原有的进近物理 */
  function handoff(){
    var ref=S.refV;
    S.phase='app';
    S.x=START; S.alt=ideal(START)+2.5; S.v=ref+3.5; S.vy=-3.7;
    S.pitch=-1.4; S.gamma=-2.6; S.thr=0.42;
    S.devSum=0; S.devN=0; S.touched=false; S.called={}; S.bounces=0;
    S.skipCruise=false;
    S.gearAnim=0; S.gearT=null;   /* 进近：起落架放下 */
    warn('已切入五边 · 自己落','#9FD8E6');
    call('下滑道建立');
    var sk=document.getElementById('mg-skip'); if(sk) sk.classList.add('hidden');
  }

  /* 是否该用高空视角 */
  function isHigh(){
    if(!S||S.mode!=='full') return false;
    if(S.phase==='cruise'||S.phase==='desc') return true;
    return (S.phase==='climb'&&S.alt>ALT_3D);
  }

  function touch(){
    var rate=Math.abs(S.vy);
    if(S.bounces<1&&rate>2.1&&S.v>72){
      S.bounces++;
      S.alt=1.8;S.vy=1.3;S.v*=0.97;
      warn('弹跳！收油门，稳住姿态','#E0C48A');
      return;
    }
    S.touched=true;
    S.td=S.x-THR;
    land(rate);
  }

  function land(rate){
    var dev=S.devN?S.devSum/S.devN:0;
    var td=S.td;
    var ang=S.pitch;
    var refV=S.refV;

    // 预计刹停距离（减速约 2.2 m/s²，含 15% 余量）
    var stop=S.v*S.v/4.4+3.2*S.v*1.15;
    var overrun=(td+stop)>END*0.96;
    var hard=(rate>4.2);

    var scRate=Math.round(clamp(400-rate*110,0,400));
    var scTd=Math.round(clamp(240-Math.abs(td-TDZ_AIM)*0.30,0,240));
    var scDev=Math.round(clamp(200-dev*7,0,200));
    var scSpd=Math.round(clamp(100-Math.abs(S.v-refV)*5.5,0,100));
    var scAtt=Math.round(clamp(60-Math.abs(ang-4)*10,0,60));
    var raw=scRate+scTd+scDev+scSpd+scAtt;

    var grade='ok',label='接地偏重',rep=0.3;
    if(overrun){grade='crash';label='冲出跑道 · 起落架与机身受损';rep=-1.8;}
    else if(hard){grade='crash';label='重着陆 · 起落架受损';rep=-1.5;}
    else if(S.bounces) {grade='ok';label='弹跳后接地';rep=0.1;}
    else if(raw>=920){grade='perfect';label='完美接地';rep=1.5;}
    else if(raw>=820){grade='good';label='优秀落地';rep=1.1;}
    else if(raw>=700){grade='good';label='平稳落地';rep=0.8;}
    else if(raw>=560){grade='ok';label='合格落地';rep=0.35;}
    else {grade='ok';label='接地偏重';rep=0.1;}

    /* 全程飞行：起飞与巡航的分加到总分上，但不参与落地等级判定 */
    var extra=(S.mode==='full')?((S.takeoffScore||0)+(S.cruiseScore||0)):0;
    if(grade==='crash') raw=Math.round(raw*0.12);

    S.score=Math.round(clamp((raw+extra)*W().mult,0,9999));
    S.land={grade:grade,label:label,rep:rep,rate:rate,dev:dev,td:td,stop:stop,
      /* 接地瞬间的速度/姿态要留档：滑跑结束后 S.v 已经归零，
         结算面板必须显示"接地那一刻"的数据，不是停稳后的 */
      tdV:S.v,tdPitch:S.pitch,
      sc:{rate:scRate,td:scTd,dev:scDev,spd:scSpd,att:scAtt},raw:raw,bonus:0,
      full:(S.mode==='full')?{tk:S.takeoffScore||0,cr:S.cruiseScore||0}:null};
    /* 接地 → 滑跑：不再一触地就冻结。飞机会在跑道上真实减速滑行，
       前轮落下、减震支柱坐到静态压缩量、轮胎冒烟，滑停后才弹结算。 */
    S.phase='roll';
    S.rollT=0;
    S.rollV0=Math.max(8,S.v);
    S.rolled=false;
    S.hold=0;
    S.pending=(grade!=='crash');
    S.gearComp=0;
    S.gearVel=Math.min(2.0,0.6+rate*0.6);
    spawnSmoke(Math.max(8,Math.round(7+rate*3)));
    spawnDust(12,1.0);
  }

  function crash(msg){
    S.phase='done';
    S.touched=true;
    S.land={grade:'crash',label:msg||'坠毁',rep:-1.7,rate:Math.abs(S.vy),dev:0,
      td:S.x-THR,stop:0,sc:{rate:0,td:0,dev:0,spd:0,att:0},raw:0,bonus:0,
      full:(S.mode==='full')?{tk:S.takeoffScore||0,cr:(S.cruiseScore||0)}:null};
    S.score=0;
    S.hold=1.0;
    S.pending=false;
    spawnSmoke(12);
    spawnDust(16,1.3);
  }

  /* ---------- 接地后的滑跑 ----------
     玩家要"看到自己怎么落下来的"，而不是一触地画面就定格。
     这里给 2.4~3 秒：刹车+反推减速、机头放下前轮接地、支柱压缩、
     轮胎继续冒烟、镜头随速度收近，滑停后再结算。 */
  var ROLL_MAX=2.8;

  function rollStep(dt){
    S.t+=dt;
    S.rollT+=dt;

    /* 减速率：接地瞬间刹车+反推一起上，随后扰流板全开逐渐加大，
       速度掉得看得见（HUD 的空速会一路往下走），又不是瞬间刹停 */
    var decel=2.6+2.4*Math.exp(-S.rollT*1.2)+Math.max(0,S.rollT-1.0)*5.0;
    S.v=Math.max(0,S.v-decel*dt);
    S.gs=S.v;
    S.x+=S.v*dt;
    S.alt=0;
    S.vy=0;
    S.thr=0;          // 收油门 + 反推，HUD 上不该还显示有推力

    /* 姿态：主轮先接地 → 约 0.45 秒后前轮落下 → 机头压到略低头 */
    var noseDown=S.rollT>0.45;
    var target=noseDown?-0.9:Math.max(0,S.pitch)*(1-Math.min(1,S.rollT/0.45));
    S.pitch+=(target-S.pitch)*Math.min(1,5*dt);

    /* 轮胎尘烟：速度还在 12 m/s 以上就一直有 */
    if(S.v>10){
      S.dustAcc+=dt;
      while(S.dustAcc>0.022){ S.dustAcc-=0.022; spawnDust(1,0.6); }
    }

    /* 滑到跑道尽头 / 停住 / 超时 → 收尾 */
    if(S.v<=0.8||S.x>END-26||S.rollT>ROLL_MAX) endRoll();
  }

  function endRoll(){
    if(S.rolled) return;
    S.rolled=true;
    S.phase='done';
    S.pitch=0;
    S.v=0;S.gs=0;
    /* 停稳后留 0.5 秒给烟散掉，再弹成绩 */
    S.hold=0.5;
  }

  /* ---------- 轮胎尘烟（主视角，世界坐标） ---------- */
  function spawnDust(n,power){
    if(!S.dust) S.dust=[];
    var md=model(AC_BY_ID[C.type]);
    for(var i=0;i<n;i++){
      var side=U.rand(0,1)<0.5?-1:1;
      S.dust.push({
        x:S.x-U.rand(0,3.2),
        z:md.mainZ*side+U.rand(-0.6,0.6),
        r:U.rand(0.5,1.5),
        vx:-U.rand(2,10)*power,
        vz:U.rand(-3.4,3.4)*power,
        h:U.rand(0.15,0.45),
        vy:U.rand(0.4,1.6)*power,
        a:U.rand(.30,.58)*power,
        age:0,life:U.rand(.45,1.05)
      });
    }
    if(S.dust.length>180) S.dust.splice(0,S.dust.length-180);
  }

  function updateDust(dt){
    if(!S.dust) return;
    for(var i=S.dust.length-1;i>=0;i--){
      var p=S.dust[i];
      p.age+=dt;
      if(p.age>p.life){S.dust.splice(i,1);continue;}
      p.x+=p.vx*dt;
      p.z+=p.vz*dt;
      p.h=Math.max(0.02,p.h+p.vy*dt);
      p.vy-=1.5*dt;
      p.r+=1.9*dt;
    }
  }

  /* ---------- 结算 ---------- */
  function finish(ok){
    running=false;
    if(raf) cancelAnimationFrame(raf);
    var gv=document.getElementById('mg-gear');
    if(gv) gv.classList.add('hidden');
    var g=State.G;
    var a=State.fleetById(C.uid);
    var t=AC_BY_ID[C.type];
    var bonus=0,rep=0,flightRev=0;

    if(ok){
      rep=Math.max(-0.2,S.land.rep);
      var gm={perfect:1.5,good:1.15,ok:0.7}[S.land.grade]||0.6;
      bonus=Math.round(Math.min(t.lease*0.5,15000)*gm*(W().bonus||1));
      if(S.mode==='full') bonus=Math.round(bonus*1.25);
      if(C.takeover){
        flightRev=C.rev;
        Sim.complete(g,a);
      }else{
        if(a){a.hours+=0.4;a.cond=Math.max(0,a.cond-0.12);}
      }
      g.cash+=bonus;
      g.rep=clamp(g.rep+rep,0,100);
      g.stats.manual=(g.stats.manual||0)+1;
      var r2=+S.land.rate.toFixed(2);
      if(g.stats.bestRate==null||r2<g.stats.bestRate) g.stats.bestRate=r2;
      if(window.Pass) Pass.addXp(C.takeover?16:7);
      g.stats.manualScore=Math.max(g.stats.manualScore||0,S.score);

      State.log((C.takeover?'接管 '+t.short:'训练降落 '+t.short)+'：'+S.land.label+
        '（接地率 '+r2.toFixed(1)+' m/s，得分 '+S.score+'）'+(bonus?('，奖金 '+U.money(bonus)):''),
        C.takeover?'flight':'info');
      if(window.Toy){
        /* 随分数带一份航司资料：排行榜要显示航司名 + 徽标 + 称号 */
        var pf=window.Profile?Profile.card():null;
        var ex=pf?{u:pf.uid,a:pf.n,c:pf.c,ta:pf.t,l:pf.l,lc:pf.k,ti:pf.ti,tt:pf.tt,rs:pf.rs}:null;
        Toy.submit(1,S.score,ex);
        Toy.submit(2,Math.round(g.rep),ex);
        Toy.submit(3,Math.round(State.netWorth()/10000),ex);
      }
    }else{
      var fix=Math.round(t.lease*(C.takeover?0.40:0.22));
      g.cash-=fix;
      rep=S.land.rep;
      g.rep=clamp(g.rep+rep,0,100);
      g.stats.cancelled+=(C.takeover?1:0);
      if(a) a.cond=Math.max(4,a.cond-(C.takeover?12:6));
      if(C.takeover&&a){
        a.flight=null;
        a.status='maint';
        /* 已经预约过检修的，按预约时长算，别把 pendingMaint 留在身上
           （留着会让这架飞机之后既不能一键检修、也不能单架检修） */
        var pmh=a.pendingMaint?(+a.pendingMaint.hours||8):8;
        a.maintEnd=g.hour+Math.max(8,pmh);
        a.pendingMaint=null;
        a.nextDep=Math.max(a.nextDep,g.hour+9);
      }
      State.log((C.takeover?'接管失败：':'训练失败：')+t.short+' '+S.land.label+'，维修 '+U.money(fix),'bad');
    }

    State.emit('fleet');State.emit('cash');State.emit('rep');
    showResult(ok,bonus,rep,flightRev);
  }

  function showResult(ok,bonus,rep,flightRev){
    var box=document.getElementById('mg-result');
    if(!box) return;
    box.classList.remove('hidden');
    var L=S.land;
    var rows='<div><span>接地率</span><b>'+L.rate.toFixed(1)+' m/s<i>'+L.sc.rate+' 分</i></b></div>'+
      '<div><span>接地点</span><b>入口后 '+Math.round(L.td)+' m<i>'+L.sc.td+' 分</i></b></div>'+
      '<div><span>下滑道偏差</span><b>±'+L.dev.toFixed(0)+' m<i>'+L.sc.dev+' 分</i></b></div>'+
      '<div><span>接地速度</span><b>'+Math.round((L.tdV!=null?L.tdV:S.v)*1.944)+' kt<i>'+L.sc.spd+' 分</i></b></div>'+
      '<div><span>接地姿态</span><b>'+((L.tdPitch!=null?L.tdPitch:S.pitch)).toFixed(1)+'°<i>'+L.sc.att+' 分</i></b></div>'+
      '<div><span>刹停距离</span><b>'+Math.round(L.stop)+' m</b></div>';
    if(L.full) rows+='<div><span>起飞 / 巡航</span><b>'+L.full.tk+' + '+L.full.cr+'<i>分</i></b></div>';
    if(C.takeover&&ok) rows+='<div><span>本段航班收入</span><b class="win">+'+U.money(flightRev)+'</b></div>';
    rows+='<div><span>落地奖金</span><b class="'+(bonus>=0?'win':'loss')+'">'+(bonus?'+'+U.money(bonus):'—')+'</b></div>'+
      '<div><span>声望</span><b class="'+(rep>=0?'win':'loss')+'">'+(rep>=0?'+':'')+rep.toFixed(1)+'</b></div>';

    box.innerHTML=
      '<div class="mg-r-in">'+
        '<div class="mg-r-grade '+(L.grade)+'">'+
          ({perfect:'完美',good:'优秀',ok:'合格',crash:'失败'}[L.grade]||'落地')+'</div>'+
        '<h3>'+U.esc(L.label)+'</h3>'+
        '<div class="mg-r-score"><b>'+S.score+'</b><span>综合得分 · '+W().name+' ×'+W().mult.toFixed(2)+'</span></div>'+
        '<div class="mg-r-rows">'+rows+'</div>'+
        '<div class="mg-r-act"><button class="btn btn-ghost" data-mg="quit">返回</button>'+
        '<button class="btn btn-primary" data-mg="again">再落一次</button></div>'+
      '</div>';
    box.querySelector('[data-mg="again"]').onclick=function(){
      var u=C.uid,r=C.route?C.route.id:null;
      MG.close();MG.open(u,r,S.mode);
    };
    box.querySelector('[data-mg="quit"]').onclick=quit;
    if(window.UI) UI.toast(ok?(C.takeover?'航班已落地':'训练完成'):'落地失败',
      L.label+(bonus?' · 奖金 '+U.money(bonus):''),ok?'good':'bad');
  }

  function quit(){
    document.body.classList.remove('mg-on');
    if(running&&C&&C.takeover){
      if(window.UI) UI.toast('已交还自动飞行','航班继续按计划飞行','');
    }
    running=false;
    if(raf) cancelAnimationFrame(raf);
    MG.close();
  }

  MG.close=function(){
    running=false;
    document.body.classList.remove('mg-on');
    if(raf) cancelAnimationFrame(raf);
    window.removeEventListener('resize',resize);
    var r=document.getElementById('mg-root');
    if(r){r.classList.add('hidden');r.innerHTML='';}
    keys.up=false;keys.down=false;keys.thrUp=false;keys.thrDn=false;
  };

  /* ---------- 投影 ---------- */
  function updateCam(){
    /* 滑跑阶段：贴地低机位跟拍，飞机更大、轮子与尘烟都看得清 */
    var chase=66, lift=15, basePitch=7.0;
    if(S.phase==='roll'||(S.phase==='done'&&S.touched)){
      chase=54; lift=9.5; basePitch=4.6;
    }else if(S.mode==='full'&&S.phase==='climb'&&S.alt<ALT_3D){
      /* 离地段把机位收近：起落架收起的动作要看得见 */
      chase=48; lift=8.5; basePitch=5.4;
    }
    cam.x=S.x-chase;
    cam.y=S.alt+lift;
    cam.pitch=(-(basePitch+S.alt*0.058)+(S.pitch-2.2)*0.40)*RAD;
    cam.cp=Math.cos(cam.pitch);
    cam.sp=Math.sin(cam.pitch);
  }

  function proj(x,y,z){
    var dx=x-cam.x, dy=y-cam.y, dz=z;
    var fwd=dx*cam.cp+dy*cam.sp;
    var up=-dx*cam.sp+dy*cam.cp;
    if(fwd<3) return null;
    var k=FOCAL/fwd;
    return {x:VW*0.5+dz*k,y:VH*0.5-up*k,fwd:fwd,k:k};
  }

  /* 地面上的矩形（x1..x2, z1..z2） */
  function gp(x1,z1,x2,z2,fill){
    var a=proj(x1,0,z1),b=proj(x1,0,z2),c=proj(x2,0,z2),d=proj(x2,0,z1);
    if(!a||!b||!c||!d) return;
    ctx.beginPath();
    ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.lineTo(c.x,c.y);ctx.lineTo(d.x,d.y);
    ctx.closePath();ctx.fillStyle=fill;ctx.fill();
  }

  /* 沿 x 方向切片的贴地长条：单个巨大四边形一旦有顶点落到相机后面就会整块消失 */
  function gpx(x1,z1,x2,z2,fill){
    var near=cam.x+7;
    if(x2<=near) return;
    var x=Math.max(x1,near);
    while(x<x2){
      var step=Math.max(36,(x-cam.x)*0.42);
      var xb=Math.min(x2,x+step);
      gp(x,z1,xb,z2,fill);
      x=xb;
    }
  }

  /* 任意 3D 四边形 */
  function q3(p1,p2,p3,p4,fill){
    var a=proj(p1[0],p1[1],p1[2]),b=proj(p2[0],p2[1],p2[2]);
    var c=proj(p3[0],p3[1],p3[2]),d=proj(p4[0],p4[1],p4[2]);
    if(!a||!b||!c||!d) return;
    ctx.beginPath();
    ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.lineTo(c.x,c.y);ctx.lineTo(d.x,d.y);
    ctx.closePath();ctx.fillStyle=fill;ctx.fill();
  }

  function horizonY(){
    return VH*0.5+Math.tan(cam.pitch)*FOCAL;
  }

  /* ============================================================
     高空视角：爬升 / 巡航 / 下降
     ------------------------------------------------------------
     3D 追尾视角的地表细节只铺在跑道附近，飞到几千米就只能换一套画法：
     天空 + 大气透视的大地 + 云层 + 俯视的飞机。全部用 canvas 现画，
     不依赖任何贴图，开销比 3D 那套还小。
     ============================================================ */
  function hiLivery(){
    try{
      var lv=State.G&&State.G.airline&&State.G.airline.livery;
      if(lv&&lv.body) return lv;
    }catch(e){}
    return {body:'#FFFFFF',tail:'#102A45',stripe:'#B08A48',wing:'#D8DDE0',engine:'#FFFFFF'};
  }
  function hp(pts,fill){
    ctx.beginPath();
    for(var i=0;i<pts.length;i++){
      if(i) ctx.lineTo(pts[i][0],pts[i][1]); else ctx.moveTo(pts[i][0],pts[i][1]);
    }
    ctx.closePath();ctx.fillStyle=fill;ctx.fill();
  }

  function drawHiClouds(hz,scale,alpha){
    for(var i=0;i<9;i++){
      var x=((i*173+S.x*(0.010*scale))%(VW*2.4))-VW*0.7;
      var y=hz-VH*0.05+((hash2(i,3)-0.5)*VH*0.36);
      var w=VH*(0.085+hash2(i,5)*0.085)*scale;
      ctx.beginPath();
      ctx.ellipse(x,y,w,w*0.30,0,0,6.283);
      ctx.ellipse(x+w*0.6,y+w*0.10,w*0.66,w*0.24,0,0,6.283);
      ctx.ellipse(x-w*0.62,y+w*0.08,w*0.58,w*0.22,0,0,6.283);
      ctx.fillStyle='rgba(255,255,255,'+(alpha*(0.6+hash2(i,9)*0.4)).toFixed(2)+')';
      ctx.fill();
    }
  }

  /* 巡航段的飞机用现成的侧视涂装图（ACRender），转成位图画进 canvas。
     自己用 canvas 拼一架"从后面看"的剪影，怎么调都像个纸飞机；
     侧视涂装的机翼、发动机、尾翼、航司文字都是画好的，直接用最好看。 */
  var hiSp={key:'',ready:false,img:null};
  function hiSprite(){
    var lv=hiLivery();
    var key=[C.type,lv.body,lv.tail,lv.stripe,lv.style,lv.tailPattern,lv.logo,lv.title,
      lv.showTitle,lv.winglet].join('|');
    if(hiSp.key===key) return hiSp;
    hiSp={key:key,ready:false,img:null};
    try{
      var svg=ACRender.render(C.type,lv,{shadow:false,noGear:true});
      var im=new Image();
      im.onload=function(){ hiSp.ready=true; };
      im.onerror=function(){ hiSp.ready=false; };
      im.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);
      hiSp.img=im;
    }catch(e){}
    return hiSp;
  }

  /* 图还没解码好时的降级：一条简笔侧影，不至于画面空着 */
  function drawHiPlaneLite(cx,cy,w){
    ctx.save();
    ctx.translate(cx,cy);
    ctx.fillStyle='rgba(255,255,255,.92)';
    ctx.beginPath();ctx.ellipse(0,0,w*0.5,w*0.075,0,0,6.283);ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-w*0.10,0);ctx.lineTo(w*0.16,0);ctx.lineTo(w*0.02,w*0.20);ctx.lineTo(-w*0.16,w*0.20);
    ctx.closePath();ctx.fill();
    ctx.fillStyle='#102A45';
    ctx.beginPath();
    ctx.moveTo(-w*0.40,-w*0.02);ctx.lineTo(-w*0.47,-w*0.02);ctx.lineTo(-w*0.50,-w*0.24);ctx.lineTo(-w*0.40,-w*0.24);
    ctx.closePath();ctx.fill();
    ctx.restore();
  }

  function drawHiPlane(cy){
    var w=clamp(VW*0.52,300,760);
    var sp=hiSprite();
    var bob=Math.sin(S.t*1.6)*0.006*w;
    var tilt=clamp(-S.pitch*0.22,-4,5);
    if(sp&&sp.ready&&sp.img&&sp.img.width){
      var ih=w*sp.img.height/sp.img.width;
      ctx.save();
      ctx.translate(VW*0.5,(cy||VH*0.5)+bob);
      ctx.rotate(tilt*RAD*0.35);
      ctx.scale(-1,1);           /* 原图机头朝左，翻过来朝右飞 */
      ctx.globalAlpha=0.98;
      ctx.drawImage(sp.img,-w/2,-ih*0.55,w,ih);
      ctx.restore();
    }else{
      drawHiPlaneLite(VW*0.5,(cy||VH*0.5)+bob,w);
    }
    /* 速度感：几条细风线 */
    ctx.strokeStyle='rgba(255,255,255,.22)';
    ctx.lineWidth=1.2;
    for(var i=0;i<5;i++){
      var y=(cy||VH*0.5)-w*0.12+i*w*0.055;
      var x0=((S.x*0.9+i*217)%(VW*1.2))-VW*0.1;
      ctx.beginPath();ctx.moveTo(x0,y);ctx.lineTo(x0+w*0.16,y);ctx.stroke();
    }
  }

  function drawHigh(){
    var w=W();
    var altF=clamp(S.alt/FULL_ALT,0,1);
    var hz=clamp(VH*0.50-S.pitch*2.2+VH*0.05*(1-altF),VH*0.16,VH*0.86);

    var sky=ctx.createLinearGradient(0,0,0,Math.max(2,hz));
    sky.addColorStop(0,w.sky[0]);sky.addColorStop(0.62,w.sky[1]);sky.addColorStop(1,w.sky[2]);
    ctx.fillStyle=sky;ctx.fillRect(0,0,VW,Math.max(1,hz));

    var sx=VW*0.74, sy=hz-VH*0.26;
    var g2=ctx.createRadialGradient(sx,sy,0,sx,sy,VH*0.36);
    g2.addColorStop(0,w.moon?'rgba(198,214,232,.40)':'rgba(255,244,214,.48)');
    g2.addColorStop(1,'rgba(255,244,214,0)');
    ctx.fillStyle=g2;ctx.fillRect(sx-VH*0.4,sy-VH*0.4,VH*0.8,VH*0.8);
    ctx.beginPath();ctx.arc(sx,sy,VH*0.028,0,6.283);
    ctx.fillStyle=w.moon?'#DCE7F2':'rgba(255,250,232,.92)';ctx.fill();

    /* 大地 */
    var gnd=ctx.createLinearGradient(0,hz,0,VH);
    gnd.addColorStop(0,w.moon?'#12222E':'#AFC0B4');
    gnd.addColorStop(0.32,w.moon?'#0E1B25':'#82977F');
    gnd.addColorStop(1,w.moon?'#080E15':'#5D7357');
    ctx.fillStyle=gnd;ctx.fillRect(0,hz,VW,VH-hz+2);

    /* 农田拼贴：越靠下越近、越大 */
    if(!w.moon){
      for(var r=0;r<13;r++){
        var t=Math.pow((r+1)/13,1.9);
        var y0=hz+(VH-hz)*t;
        var hh=(VH-hz)/13*(0.9+t*1.8);
        var off=(S.x*0.010*(0.5+t))%230;
        for(var c=-1;c<7;c++){
          var cw=VW/5.4*(0.5+t*0.9);
          var x0=c*cw-off*(0.6+t);
          var h2=hash2(r,c);
          var col=Math.round(96+h2*30);
          ctx.fillStyle='rgba('+(col+14)+','+(col+30)+','+(col-14)+','+(0.10+t*0.14).toFixed(2)+')';
          ctx.fillRect(x0,y0,cw*0.9,hh*0.72);
        }
      }
    }

    /* 地平线大气雾 */
    var hzG=ctx.createLinearGradient(0,hz-42,0,hz+58);
    hzG.addColorStop(0,'rgba(255,255,255,0)');
    hzG.addColorStop(0.46,w.moon?'rgba(92,124,156,.30)':'rgba(255,255,255,.56)');
    hzG.addColorStop(1,'rgba(255,255,255,0)');
    ctx.fillStyle=hzG;ctx.fillRect(0,hz-42,VW,100);

    var gv=document.getElementById('mg-gear');
    if(gv&&!gv.classList.contains('hidden')) gv.classList.add('hidden');

    drawHiClouds(hz,0.62,0.55);
    drawHiPlane(hz-VH*0.05);
    drawHiClouds(hz,1.35,0.30);
  }

  /* ---------- 绘制 ---------- */
  function draw(){
    if(!ctx) return;
    if(isHigh()){ drawHigh(); return; }
    updateCam();
    var w=W();
    var hz=clamp(horizonY(),-VH,VH*2);

    // 天空
    var sky=ctx.createLinearGradient(0,0,0,Math.max(2,hz));
    sky.addColorStop(0,w.sky[0]);sky.addColorStop(0.62,w.sky[1]);sky.addColorStop(1,w.sky[2]);
    ctx.fillStyle=sky;ctx.fillRect(0,0,VW,Math.max(1,hz));

    // 太阳 / 月亮
    var sx=VW*0.72, sy=hz-VH*0.22;
    var g2=ctx.createRadialGradient(sx,sy,0,sx,sy,VH*0.34);
    if(w.moon){
      g2.addColorStop(0,'rgba(198,214,232,.55)');g2.addColorStop(1,'rgba(198,214,232,0)');
      ctx.fillStyle=g2;ctx.fillRect(sx-VH*0.4,sy-VH*0.4,VH*0.8,VH*0.8);
      ctx.beginPath();ctx.arc(sx,sy,VH*0.028,0,6.283);ctx.fillStyle='#DCE7F2';ctx.fill();
    }else{
      g2.addColorStop(0,'rgba(255,244,214,.62)');g2.addColorStop(1,'rgba(255,244,214,0)');
      ctx.fillStyle=g2;ctx.fillRect(sx-VH*0.4,sy-VH*0.4,VH*0.8,VH*0.8);
      ctx.beginPath();ctx.arc(sx,sy,VH*0.03,0,6.283);ctx.fillStyle='rgba(255,250,232,.9)';ctx.fill();
    }

    // 地面
    ctx.fillStyle=w.ground;
    ctx.fillRect(0,hz,VW,VH-hz+2);

    drawGround(hz);
    drawHills(hz);
    drawTaxiways();
    drawTerminal();
    drawRunway();
    drawApproach();
    drawPlane();
    drawGearView();
    drawOverlay();
  }

  /* 地表细节：田块 + 树丛，给高度与速度一个参照 */
  function hash2(i,j){
    var n=(i*374761393+j*668265263)|0;
    n=(n^(n>>13))*1274126177|0;
    return ((n^(n>>16))>>>0)/4294967296;
  }

  function drawGround(hz){
    var night=W().moon;
    // 地平线薄雾
    var hzG=ctx.createLinearGradient(0,hz-26,0,hz+16);
    hzG.addColorStop(0,'rgba(255,255,255,0)');
    hzG.addColorStop(0.62,night?'rgba(70,100,130,.22)':'rgba(255,255,255,.42)');
    hzG.addColorStop(1,'rgba(255,255,255,0)');
    ctx.fillStyle=hzG;ctx.fillRect(0,hz-26,VW,42);

    if(night) return;   // 夜里看不清地表，省点性能

    // 田块
    for(var ix=-9;ix<8;ix++){
      for(var k=0;k<8;k++){
        var zc=[-520,-390,-270,-160,160,270,390,520][k];
        var x1=ix*210, x2=x1+210;
        var z1=zc-52, z2=zc+52;
        var hh=hash2(ix,k);
        var g=Math.round(118+hh*16);
        var r=Math.round(88+hh*12);
        var b=Math.round(76+hh*10);
        gp(x1,z1,x2,z2,'rgba('+r+','+g+','+b+',.20)');
      }
    }
    // 树丛
    for(var i=0;i<46;i++){
      var tx=-2500+i*62+hash2(i,7)*40;
      var tz=(hash2(i,3)>0.5?1:-1)*(64+hash2(i,11)*190);
      var p=proj(tx,0,tz);
      if(!p||p.fwd<90) continue;
      var rr=clamp(p.k*2.6,0.8,8);
      ctx.beginPath();
      ctx.ellipse(p.x,p.y-rr*0.9,rr,rr*0.8,0,0,6.283);
      ctx.fillStyle='rgba(46,70,44,.42)';ctx.fill();
    }
  }

  function drawHills(hz){
    var base=hz+1;
    ctx.beginPath();
    ctx.moveTo(-10,base+2);
    for(var x=-10;x<=VW+10;x+=18){
      var n=Math.sin((x+S.x*0.05)*0.006)*1+
            Math.sin((x*1.7+S.x*0.05)*0.011+1.3)*0.6+
            Math.sin((x*3.1)*0.017+2.1)*0.32;
      ctx.lineTo(x,base-6-n*7);
    }
    ctx.lineTo(VW+10,base+2);ctx.closePath();
    ctx.fillStyle=W().moon?'rgba(14,24,34,.92)':'rgba(96,116,110,.55)';
    ctx.fill();
    ctx.strokeStyle=W().moon?'rgba(70,96,124,.35)':'rgba(255,255,255,.18)';
    ctx.lineWidth=1;ctx.stroke();
  }

  function drawTaxiways(){
    var dark=W().moon;
    var pav=dark?'#242C33':'#6B7379';
    var line=dark?'rgba(196,204,214,.30)':'rgba(238,242,246,.55)';
    // 平行滑行道（跑道右侧）
    gpx(150,72,1560,98,pav);
    // 两条联络道
    gpx(690,RWY_W/2,716,72,pav);
    gpx(1180,RWY_W/2,1206,72,pav);
    // 滑行道中线
    gpx(150,84,1560,86.5,line);
    gpx(701.5,RWY_W/2,704,72,line);
    gpx(1191.5,RWY_W/2,1194,72,line);
    // 停机坪
    gpx(800,100,1580,140,dark?'#222A31':'#71797F');
    // 机位线
    for(var x=860;x<1560;x+=90){
      gp(x,104,x+2,134,dark?'rgba(196,204,214,.22)':'rgba(240,244,247,.42)');
    }
  }

  function drawTerminal(){
    // 航站楼 + 塔台，放在跑道右侧，做一点透视参照
    var c1='#79858F',c2='#626E79',c3='#4E5964';
    if(W().moon){c1='#243141';c2='#1B2634';c3='#131C27';}
    // 顶面
    q3([820,17,120],[1560,17,120],[1560,17,300],[820,17,300],c1);
    // 正面（朝相机）
    q3([820,0,120],[1560,0,120],[1560,17,120],[820,17,120],c2);
    // 侧面
    q3([820,0,120],[820,0,300],[820,17,300],[820,17,120],c3);
    // 窗带
    var wc=W().moon?'rgba(226,200,138,.55)':'rgba(226,236,244,.45)';
    q3([830,8,119],[1550,8,119],[1550,11.5,119],[830,11.5,119],wc);
    // 女儿墙（屋顶收边），让体块有厚度
    q3([820,17,118],[1560,17,118],[1560,19,118],[820,19,118],c1);
    q3([820,19,118],[1560,19,118],[1560,19,300],[820,19,300],c1);
    // 屋脊分缝
    for(var sx=900;sx<1560;sx+=160){
      q3([sx,17.2,120],[sx+3,17.2,120],[sx+3,17.2,300],[sx,17.2,300],c3);
    }

    // 塔台
    var tx=1180,tz=-165;
    q3([tx-7,0,tz],[tx+7,0,tz],[tx+7,26,tz],[tx-7,26,tz],c2);
    q3([tx-9,26,tz-9],[tx+9,26,tz-9],[tx+9,31,tz-9],[tx-9,31,tz-9],c1);
    q3([tx-9,26,tz-9],[tx-9,26,tz+9],[tx-9,31,tz+9],[tx-9,31,tz-9],c3);
    var tp=proj(tx,29,tz-9);
    if(tp){
      ctx.beginPath();ctx.arc(tp.x,tp.y,Math.max(1.2,tp.k*2.4),0,6.283);
      ctx.fillStyle='rgba(255,236,170,.85)';ctx.fill();
    }
  }

  function drawRunway(){
    var dark=W().moon;
    // 道肩
    gpx(THR,-27,END,-RWY_W/2,dark?'#232B30':'#5A6259');
    gpx(THR,RWY_W/2,END,27,dark?'#232B30':'#5A6259');
    // 道面
    gpx(THR,-RWY_W/2,END,RWY_W/2,dark?'#2A3238':'#41484F');
    // 入口横带
    gpx(THR-1,-RWY_W/2,THR+1,RWY_W/2,'#E9EDF0');

    var white=dark?'rgba(226,232,238,.86)':'rgba(238,242,246,.88)';
    // 中线
    for(var x=46;x<END-70;x+=66) gpx(x,-1.1,x+34,1.1,white);
    // 入口斑马线
    for(var i=0;i<8;i++){
      var z1=-20.5+i*5.4;
      gp(8,z1,27,z1+3.2,white);
    }
    // 接地区块（每 150m 一组，两侧对称）
    [150,300,450,600,750].forEach(function(x0){
      for(var k=0;k<3;k++){
        var zz=-12.6+k*4.0;
        gpx(x0,zz,x0+22,zz+1.9,white);
        gpx(x0,-zz-1.9,x0+22,-zz,white);
      }
    });
    // 瞄准点标块
    gpx(300,-8.4,362,-3.4,white);
    gpx(300,3.4,362,8.4,white);
    // 末端横带
    gpx(END-30,-RWY_W/2,END-14,RWY_W/2,dark?'rgba(226,232,238,.62)':'rgba(240,244,247,.72)');

    drawRwyNumber(96,'18');
    drawRwyNumber(END-120,'36');

    // 边灯
    var step=52;
    for(var lx=THR;lx<=END;lx+=step){
      lightDot(proj(lx,0.4,-RWY_W/2-2.2),dark?[255,222,150]:[248,246,236],1.5);
      lightDot(proj(lx,0.4,RWY_W/2+2.2),dark?[255,222,150]:[248,246,236],1.5);
    }
    // 入口灯（绿色）
    for(var i2=-8;i2<=8;i2++){
      lightDot(proj(THR-1.5,0.5,i2*2.7),[104,232,158],0.85);
    }
  }

  function drawRwyNumber(x,txt){
    var p=proj(x,0,0);
    if(!p||p.fwd<40) return;
    var px=Math.min(120,Math.max(2.4,9*p.k));
    if(px<3) return;
    ctx.save();
    ctx.translate(p.x,p.y);
    ctx.scale(1,0.46);
    ctx.font='bold '+px+'px ui-sans-serif,system-ui,sans-serif';
    ctx.textAlign='center';ctx.textBaseline='middle';
    ctx.fillStyle=W().moon?'rgba(210,220,232,.72)':'rgba(240,244,247,.9)';
    ctx.fillText(txt,0,0);
    ctx.restore();
  }

  function lightDot(p,rgb,size){
    if(!p) return;
    var r=clamp(p.k*(size||1)*0.9,0.7,2.2);
    var a=clamp(1500/p.fwd,0.28,0.96);
    ctx.beginPath();ctx.arc(p.x,p.y,r*2.8,0,6.283);
    ctx.fillStyle='rgba('+rgb[0]+','+rgb[1]+','+rgb[2]+','+(a*0.2)+')';ctx.fill();
    ctx.beginPath();ctx.arc(p.x,p.y,r,0,6.283);
    ctx.fillStyle='rgba('+rgb[0]+','+rgb[1]+','+rgb[2]+','+a+')';ctx.fill();
  }

  function drawApproach(){
    // 进近灯排 + 横排灯
    for(var x=THR-1000;x<THR-30;x+=50){
      lightDot(proj(x,0.6,0),[236,242,248],1.1);
    }
    [-1000,-760,-520,-280].forEach(function(x0){
      for(var z=-9;z<=9;z+=4.5) lightDot(proj(x0,0.6,z),[228,240,250],1.0);
    });
    // 顺序闪光灯（"兔子"）
    var fx=THR-1000+((S.t*320)%980);
    var fp=proj(fx,0.9,0);
    if(fp){
      ctx.beginPath();ctx.arc(fp.x,fp.y,clamp(fp.k*4.2,1.4,7),0,6.283);
      ctx.fillStyle='rgba(255,251,232,.92)';ctx.fill();
    }

    // PAPI：左侧四灯
    var ang=Math.atan2(S.alt,Math.max(1,THR-S.x))*180/Math.PI;
    var d=(ang-3.0)/0.55;
    var whites=clamp(Math.round(2+d*2),0,4);
    var bx=proj(THR-62,0,-40);
    if(bx){
      ctx.fillStyle='rgba(10,18,24,.55)';
      var bw=clamp(bx.k*17,10,54),bh=clamp(bx.k*3.4,2.5,9);
      ctx.fillRect(bx.x-bw*0.5,bx.y-bh*0.5,bw,bh);
    }
    for(var i=0;i<4;i++){
      var p=proj(THR-62,1.2,-40+i*4.6);
      if(!p) continue;
      var white=i<whites;
      lightDot(p,white?[250,251,253]:[232,92,72],1.15);
    }

    // 风向袋
    var b=proj(THR-150,0,-56), tp=proj(THR-150,8.5,-56);
    if(b&&tp){
      ctx.strokeStyle=W().moon?'rgba(150,164,178,.8)':'rgba(88,98,104,.9)';
      ctx.lineWidth=Math.max(1,tp.k*0.35);
      ctx.beginPath();ctx.moveTo(b.x,b.y);ctx.lineTo(tp.x,tp.y);ctx.stroke();
      var len=clamp(tp.k*11,7,44);
      var dir=W().wind>4?-1:1;
      ctx.beginPath();
      ctx.moveTo(tp.x,tp.y);
      ctx.lineTo(tp.x+len*dir,tp.y+len*0.16);
      ctx.lineTo(tp.x+len*dir*0.94,tp.y+len*0.34);
      ctx.closePath();
      ctx.fillStyle=W().wind>6?'#D9683F':'#DDD6C4';
      ctx.fill();
    }
  }

  /* ============================================================
     机体渲染：低多边形模型 + 真 3D 投影
     ------------------------------------------------------------
     旧版是把"俯视剪影"平贴到追尾机位上 —— 从后上方看等于把飞机
     摊平在了地上，所以怎么改都诡异。现在按机型真实尺寸搭一个由几十
     个面组成的机体，逐顶点走 proj() 投影，再按面法线做朗伯光照：
     透视、上反角、发动机朝向、垂尾厚度全部自动正确。
     ============================================================ */
  function hex2(h){
    var c=String(h||'#CCCCCC').replace('#','');
    if(c.length===3) c=c.split('').map(function(x){return x+x;}).join('');
    var v=parseInt(c,16)||0;
    return [v>>16,v>>8&255,v&255];
  }
  function hexs(a,b,t){
    return '#'+((1<<24)+(Math.round(a[0]+(b[0]-a[0])*t)<<16)+
      (Math.round(a[1]+(b[1]-a[1])*t)<<8)+Math.round(a[2]+(b[2]-a[2])*t)).toString(16).slice(1);
  }
  /* 白色涂装直接乘系数会一路削顶变成死白，所以往高光色/阴影色里混：
     亮面往暖白提，暗面往冷灰压，任何底色都能读出体积 */
  var HIC=[255,255,255], SHAC=[88,102,120];
  function lit(col,f){
    var c=hex2(col);
    if(f>=1) return hexs(c,HIC,Math.min(.50,(f-1)*0.62));
    return hexs(c,SHAC,Math.min(.60,(1-f)*1.02));
  }

  /* 光来自左上前方：机身上表面被点亮、侧壁与腹部压暗，才有体积 */
  var LGT=(function(){var x=-0.36,y=0.87,z=-0.34,l=Math.sqrt(x*x+y*y+z*z);return [x/l,y/l,z/l];})();

  function gearH(t){
    var H=t.dia;
    return H*(t.cat==='jumbo'?0.56:(H>=4.6?0.60:0.65));
  }

  function gearKind(t){
    try{ if(window.ACRender&&ACRender.geo) return ACRender.geo(t).gear||'n2'; }catch(e){}
    return t.dia>=4.6?'w4':'n2';
  }

  var MC={};
  function model(t){
    if(MC[t.id]) return MC[t.id];
    var L=t.len,H=t.dia,SP=spanOf(t),half=SP/2;
    var finH=clamp(t.fin*0.62,H*1.7,H*3.5);
    var P=[],add=function(k,pts){P.push({k:k,p:pts});};

    /* 机身：7 个截面 × 8 边 */
    var secs=[[-0.500,0.24],[-0.452,0.62],[-0.330,0.95],[-0.050,1.000],
              [0.300,0.950],[0.428,0.700],[0.500,0.160]];
    var NA=8,rings=[];
    secs.forEach(function(sc){
      var xs=sc[0]*L,rr=sc[1]*H*0.5,arr=[];
      for(var a=0;a<NA;a++){
        var ang=(a/NA)*Math.PI*2+Math.PI/NA;
        arr.push([xs,Math.sin(ang)*rr,Math.cos(ang)*rr]);
      }
      rings.push(arr);
    });
    for(var i=0;i<rings.length-1;i++){
      for(var a2=0;a2<NA;a2++){
        var b=(a2+1)%NA;
        add('body',[rings[i][a2],rings[i][b],rings[i+1][b],rings[i+1][a2]]);
      }
    }
    add('apu',rings[0].slice());

    /* 机翼：带上反角，这是后视最直观的立体线索 */
    var rootY=-H*0.30, rise=half*0.086;
    var rLE=0.120*L, rTE=-0.178*L, tLE=-0.058*L, tTE=-0.182*L;
    var tr=H*0.070+0.05, tt=H*0.022+0.02;
    [-1,1].forEach(function(s){
      var zr=0.42*H*s, zt=half*s, yt=rootY+rise;
      add('wingT',[[rLE,rootY+tr,zr],[tLE,yt+tt,zt],[tTE,yt+tt,zt],[rTE,rootY+tr,zr]]);
      add('wingB',[[rLE,rootY-tr,zr],[tLE,yt-tt,zt],[tTE,yt-tt,zt],[rTE,rootY-tr,zr]]);
      add('wingB',[[tLE,yt+tt,zt],[tLE,yt-tt,zt],[tTE,yt-tt,zt],[tTE,yt+tt,zt]]);
      add('wingT',[[tLE,yt+tt,zt],[tLE,yt+tt+H*0.17,zt],[tTE,yt+tt+H*0.15,zt],[tTE,yt+tt,zt]]);
    });

    /* 平尾 */
    var sLE=-0.392*L, sTE=-0.505*L, sY=H*0.10, shalf=half*0.32, sr=H*0.040+0.03;
    [-1,1].forEach(function(s){
      add('wingT',[[sLE,sY+sr,0],[sLE-0.030*L,sY+sr*0.6,shalf*s],[sTE,sY+sr*0.6,shalf*s],[sTE,sY+sr,0]]);
      add('wingB',[[sLE,sY-sr,0],[sLE-0.030*L,sY-sr*0.6,shalf*s],[sTE,sY-sr*0.6,shalf*s],[sTE,sY-sr,0]]);
    });

    /* 垂尾：必须给厚度，否则从背后看只剩一条竖线 */
    var fb=H*0.40, ftop=fb+finH, fth=Math.max(0.12,H*0.052);
    var fLEb=-0.392*L, fTEb=-0.494*L, fLEt=-0.458*L, fTEt=-0.500*L;
    var ft2=fth*0.52;
    add('tail',[[fLEb,fb,fth],[fLEt,ftop,ft2],[fTEt,ftop,ft2],[fTEb,fb,fth]]);
    add('tail',[[fLEb,fb,-fth],[fLEt,ftop,-ft2],[fTEt,ftop,-ft2],[fTEb,fb,-fth]]);
    add('tailD',[[fLEb,fb,fth],[fLEb,fb,-fth],[fTEb,fb,-fth],[fTEb,fb,fth]]);
    add('tail',[[fLEt,ftop,ft2],[fLEt,ftop,-ft2],[fTEt,ftop,-ft2],[fTEt,ftop,ft2]]);

    /* 发动机短舱 */
    var nE=t.eng||0,st=[];
    if(nE>=4) st=[0.30,0.58]; else if(nE>0) st=[0.38];
    st.forEach(function(fz){
      [-1,1].forEach(function(s){
        var z=half*fz*s, yw=rootY+rise*fz, cy=yw-H*0.46, rn=H*0.30;
        var xf=0.115*L, xb=-0.055*L, z1=z-rn*0.92, z2=z+rn*0.92;
        add('nac',[[xf,cy+rn,z1],[xf,cy-rn,z1],[xb,cy-rn*0.94,z1],[xb,cy+rn*0.94,z1]]);
        add('nac',[[xf,cy+rn,z2],[xf,cy-rn,z2],[xb,cy-rn*0.94,z2],[xb,cy+rn*0.94,z2]]);
        add('nacD',[[xf,cy-rn,z1],[xf,cy-rn,z2],[xb,cy-rn*0.94,z2],[xb,cy-rn*0.94,z1]]);
        add('nacD',[[xf,cy+rn,z1],[xf,cy+rn,z2],[xb,cy+rn*0.94,z2],[xb,cy+rn*0.94,z1]]);
        add('exh',[[xb,cy+rn*0.94,z1],[xb,cy-rn*0.94,z1],[xb,cy-rn*0.94,z2],[xb,cy+rn*0.94,z2]]);
      });
    });

    MC[t.id]={P:P,L:L,H:H,finH:finH,gh:gearH(t),half:half,
      mainZ:half*0.215,wheelR:H*0.150,tLE:tLE,rootY:rootY,rise:rise};
    return MC[t.id];
  }

  function polyColor(k,lv){
    switch(k){
      case 'tail':  return lv.tail;
      case 'tailD': return U.shade(lv.tail,-26);
      case 'wingT': return lv.wing||'#D7DCE0';
      case 'wingB': return U.shade(lv.wing||'#D7DCE0',-36);
      case 'nac':   return lv.engine||'#E2E6E9';
      case 'nacD':  return U.shade(lv.engine||'#E2E6E9',-42);
      case 'exh':   return '#2B333B';
      case 'apu':   return '#39424A';
      default:      return lv.body;
    }
  }

  function drawPlane(){
    var t=AC_BY_ID[C.type];
    var lv=State.G.airline.livery;
    var md=model(t);
    var night=!!W().moon;
    var GH=md.gh;

    /* 地面阴影：离地越近越实、越小，是判断离地高度最直接的线索 */
    var gpj=proj(S.x,0,0);
    if(gpj){
      var sh=clamp(1-S.alt/200,0.12,1);
      var sw=Math.max(6,spanOf(t)*gpj.k*0.46*(0.60+0.40*sh));
      var grd=ctx.createRadialGradient(gpj.x,gpj.y,0,gpj.x,gpj.y,sw);
      grd.addColorStop(0,'rgba(10,20,14,'+(0.42*sh)+')');
      grd.addColorStop(0.58,'rgba(10,20,14,'+(0.18*sh)+')');
      grd.addColorStop(1,'rgba(10,20,14,0)');
      ctx.fillStyle=grd;
      ctx.beginPath();
      ctx.ellipse(gpj.x,gpj.y,sw,Math.max(3,sw*0.33),0,0,6.283);
      ctx.fill();
    }

    /* 逐面投影 → 按深度排序 → 逐面填色（画家算法） */
    var list=[],i,j;
    var camX=cam.x,camY=cam.y;
    var nf=night?0.40:1;
    for(i=0;i<md.P.length;i++){
      var poly=md.P[i],wp=[],sp=[],dep=0,bad=false;
      for(j=0;j<poly.p.length;j++){
        var q=poly.p[j];
        var wx=S.x+q[0], wy=S.alt+GH+q[1], wz=q[2];
        var pr=proj(wx,wy,wz);
        if(!pr){bad=true;break;}
        wp.push([wx,wy,wz]);sp.push(pr);dep+=pr.fwd;
      }
      if(bad||sp.length<3) continue;

      var ax=wp[1][0]-wp[0][0], ay=wp[1][1]-wp[0][1], az=wp[1][2]-wp[0][2];
      var bx=wp[2][0]-wp[0][0], by=wp[2][1]-wp[0][1], bz=wp[2][2]-wp[0][2];
      var nx=ay*bz-az*by, ny=az*bx-ax*bz, nz=ax*by-ay*bx;
      var nl=Math.sqrt(nx*nx+ny*ny+nz*nz)||1;
      nx/=nl;ny/=nl;nz/=nl;
      var mx=0,my=0,mz=0;
      for(j=0;j<wp.length;j++){mx+=wp[j][0];my+=wp[j][1];mz+=wp[j][2];}
      mx/=wp.length;my/=wp.length;mz/=wp.length;
      if(nx*(camX-mx)+ny*(camY-my)+nz*(0-mz)<0){nx=-nx;ny=-ny;nz=-nz;}

      var lam=nx*LGT[0]+ny*LGT[1]+nz*LGT[2];
      var f=(0.56+0.68*Math.max(0,lam))*nf;
      list.push({sp:sp,d:dep/sp.length,c:lit(polyColor(poly.k,lv),f)});
    }
    list.sort(function(a,b){return b.d-a.d;});
    ctx.lineJoin='round';
    for(i=0;i<list.length;i++){
      var o=list[i];
      ctx.beginPath();
      ctx.moveTo(o.sp[0].x,o.sp[0].y);
      for(j=1;j<o.sp.length;j++) ctx.lineTo(o.sp[j].x,o.sp[j].y);
      ctx.closePath();
      ctx.fillStyle=o.c;ctx.strokeStyle=o.c;ctx.lineWidth=0.7;
      ctx.fill();ctx.stroke();
    }

    /* 起落架（轮子按 k 换算，落地时正好压在阴影里）
       全程飞行抬轮后按 S.gearAnim 收起：支柱缩短、轮子缩进机腹、
       后半程淡出；落地模式 gearAnim 恒为 0，与以前完全一致 */
    var wr=md.wheelR, strut='#7E8892';
    var gr=clamp(S.gearAnim||0,0,1);
    var ge=gr*gr*(3-2*gr);
    var gAlpha=clamp(1-(gr-0.5)/0.5,0,1);
    var bellyY=S.alt+GH*0.52;
    var axleY=S.alt+wr+(bellyY-(S.alt+wr))*ge;
    var nAxleY=S.alt+wr*0.9+(bellyY-(S.alt+wr*0.9))*ge;
    var wS=1-0.55*ge;
    if(gAlpha>0.02){
      ctx.globalAlpha=gAlpha;
      [-1,1].forEach(function(s){
        var zz=md.mainZ*s;
        var a=proj(S.x-0.02*md.L,axleY,zz), b=proj(S.x-0.02*md.L,S.alt+GH*0.62,zz);
        if(a&&b){
          ctx.strokeStyle=night?'#1D242A':strut;
          ctx.lineWidth=clamp(a.k*0.30,1,4);
          ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();
          ctx.beginPath();ctx.arc(a.x,a.y,Math.max(1,wr*wS*a.k),0,6.283);
          ctx.fillStyle='#171C21';ctx.fill();
          ctx.beginPath();ctx.arc(a.x,a.y,Math.max(0.6,wr*wS*a.k*0.42),0,6.283);
          ctx.fillStyle='#9AA4AE';ctx.fill();
        }
      });
      var na=proj(S.x+0.34*md.L,nAxleY,0), nb=proj(S.x+0.34*md.L,S.alt+GH*0.55,0);
      if(na&&nb){
        ctx.strokeStyle=night?'#1D242A':strut;
        ctx.lineWidth=clamp(na.k*0.22,1,3);
        ctx.beginPath();ctx.moveTo(na.x,na.y);ctx.lineTo(nb.x,nb.y);ctx.stroke();
        ctx.beginPath();ctx.arc(na.x,na.y,Math.max(1,wr*wS*na.k*0.72),0,6.283);
        ctx.fillStyle='#171C21';ctx.fill();
      }
      ctx.globalAlpha=1;
    }

    /* 轮胎尘烟（滑跑）：世界坐标投影，才会随距离自然缩小 */
    if(S.dust&&S.dust.length){
      for(var di=0;di<S.dust.length;di++){
        var dd=S.dust[di];
        var pp=proj(dd.x,dd.h,dd.z);
        if(!pp) continue;
        var da=dd.a*(1-dd.age/dd.life);
        if(da<=0.01) continue;
        var rr2=Math.max(1.4,dd.r*pp.k*0.95);
        ctx.beginPath();ctx.arc(pp.x,pp.y,rr2,0,6.283);
        ctx.fillStyle='rgba(228,224,214,'+da.toFixed(3)+')';
        ctx.fill();
      }
    }

    /* 航行灯 */
    var blink=(Math.sin(S.t*4.2)>0.7);
    var tips=[proj(S.x+md.tLE,S.alt+GH+md.rootY+md.rise,md.half),
              proj(S.x+md.tLE,S.alt+GH+md.rootY+md.rise,-md.half)];
    var nr=night?2.2:1.4;
    tips.forEach(function(p,idx){
      if(!p) return;
      var lx=p.x, ly=p.y, col=idx===0?'#4FE08A':'#E4553F';
      if(night){
        var lg=ctx.createRadialGradient(lx,ly,0,lx,ly,nr*7);
        lg.addColorStop(0,(idx===0?'rgba(79,224,138,.6)':'rgba(228,85,63,.6)'));
        lg.addColorStop(1,'rgba(0,0,0,0)');
        ctx.fillStyle=lg;ctx.beginPath();ctx.arc(lx,ly,nr*7,0,6.283);ctx.fill();
      }
      ctx.beginPath();ctx.arc(lx,ly,nr,0,6.283);
      ctx.fillStyle=col;ctx.fill();
    });
    if(blink){
      var ty=proj(S.x-0.49*md.L,S.alt+GH+md.H*0.40+md.finH,0);
      if(ty){
        if(night){
          var wg=ctx.createRadialGradient(ty.x,ty.y,0,ty.x,ty.y,nr*8);
          wg.addColorStop(0,'rgba(255,255,255,.62)');wg.addColorStop(1,'rgba(255,255,255,0)');
          ctx.fillStyle=wg;ctx.beginPath();ctx.arc(ty.x,ty.y,nr*8,0,6.283);ctx.fill();
        }
        ctx.beginPath();ctx.arc(ty.x,ty.y,night?nr*1.2:1.2,0,6.283);
        ctx.fillStyle='rgba(255,255,255,.95)';ctx.fill();
      }
    }
  }

  /* ---------- 接地瞬间：减震支柱压缩 + 轮胎擦烟 ---------- */
  function spawnSmoke(n){
    if(!S.smoke) S.smoke=[];
    for(var i=0;i<n;i++){
      S.smoke.push({x:116+U.rand(-10,10),y:98,r:U.rand(4,9),
        vx:U.rand(-42,-12),vy:U.rand(-9,1),
        a:U.rand(.55,.86),age:0,life:U.rand(1.2,2.1)});
    }
  }

  function updateSmoke(dt){
    if(!S.smoke) return;
    for(var i=S.smoke.length-1;i>=0;i--){
      var p=S.smoke[i];
      p.age+=dt;
      if(p.age>p.life){S.smoke.splice(i,1);continue;}
      p.x+=p.vx*dt*(1+p.age*1.6);
      p.y+=p.vy*dt;
      p.vx*=0.985;
      p.vy-=11*dt;          // 烟往上浮（画布 y 向下，所以是负方向）
      p.r+=22*dt;
    }
  }

  function settleGear(dt){
    /* 接地后机身在减震支柱上'坐'到静态压缩量，而不是回弹到零 */
    var target=0.20;
    S.gearVel+=((target-S.gearComp)*72-11*S.gearVel)*dt;
    S.gearComp+=S.gearVel*dt;
    if(S.gearComp<0){S.gearComp=0;if(S.gearVel<0)S.gearVel*=-0.3;}
    if(S.gearComp>0.50)S.gearComp=0.50;
  }

  /* ============================================================
     起落架局部侧视图（离地 3.4 m 内浮出）
     ------------------------------------------------------------
     主视图是追尾视角，天生分不清"还有多高"。这里给一个只含
     机腹、发动机、起落架和跑道的侧向特写：轮胎悬空、离地间隙
     看得见，接地那一刻支柱下沉、轮胎擦烟。
     ============================================================ */
  var GSPEC={
    n2  :{n:1,r:0.56,sep:0.00,hub:0.44,twin:3.6},
    w4  :{n:2,r:0.60,sep:0.80,hub:0.40,twin:0},
    w6  :{n:3,r:0.62,sep:0.70,hub:0.38,twin:0},
    a380:{n:2,r:0.66,sep:0.74,hub:0.42,twin:0}
  };

  function bellyPath(g){
    g.beginPath();
    g.moveTo(-3,-2);g.lineTo(289,-2);g.lineTo(289,42);
    g.bezierCurveTo(254,46,226,40,198,35);
    g.lineTo(86,33);
    g.bezierCurveTo(48,33,20,29,-3,24);
    g.closePath();
  }

  /* 面板内统一用 286×158 的设计坐标，再整体缩放到实际尺寸
     PXM 26 px/m；机腹 0–36、起落架 36–98、地面线 98+间隙 */
  var GX=116, GTY=98, PXM=26;

  function drawGearView(){
    var cvs=document.getElementById('mg-gear');
    if(!cvs) return;
    if(!running||(S.gearAnim||0)>0.04||!(S.alt<3.4||S.phase==='roll'||S.phase==='done')){ if(!cvs.classList.contains('hidden')) cvs.classList.add('hidden'); return; }
    cvs.classList.remove('hidden');

    var dpr=Math.min(2,window.devicePixelRatio||1);
    var cw=cvs.clientWidth||286, ch=cvs.clientHeight||158;
    if(cvs.width!==Math.round(cw*dpr)||cvs.height!==Math.round(ch*dpr)){
      cvs.width=Math.round(cw*dpr);cvs.height=Math.round(ch*dpr);
    }
    var g=cvs.getContext('2d');
    g.setTransform(dpr*(cw/286),0,0,dpr*(ch/158),0,0);
    g.clearRect(0,0,286,158);

    var night=!!W().moon;
    var livery=State.G.airline.livery;
    var gapM=clamp(S.alt,0,3.4);
    if(S.touched) gapM=0;
    /* 间隙做非线性压缩：最后 1 米放大，玩家才分得清 0.4 和 0.1 */
    var gap=Math.min(44,45*Math.pow(gapM/3.4,0.55));
    var GY=GTY+gap;

    function drop0(){ return (S.gearComp||0)*PXM*3.2; }

    /* ---- 天空与道面 ---- */
    var sg=g.createLinearGradient(0,0,0,Math.max(4,GY));
    sg.addColorStop(0,night?'#0A1420':'#A8C6DA');
    sg.addColorStop(0.72,night?'#132030':'#D8E6EE');
    sg.addColorStop(1,night?'#1A2733':'#EDF3F6');
    g.fillStyle=sg;g.fillRect(0,0,286,Math.max(1,GY));

    var ag=g.createLinearGradient(0,GY,0,158);
    ag.addColorStop(0,night?'#39434B':'#7C848B');
    ag.addColorStop(0.10,night?'#252E35':'#5B646B');
    ag.addColorStop(0.55,night?'#171E24':'#474F56');
    ag.addColorStop(1,night?'#0C1116':'#363D43');
    g.fillStyle=ag;g.fillRect(0,GY,286,158-GY);
    /* 道面受光的一条亮边：侧视时跑道就是一条会发亮的水平面 */
    g.fillStyle=night?'rgba(150,175,196,.5)':'rgba(246,250,253,.85)';
    g.fillRect(0,GY,286,1.6);
    /* 轮胎胶迹，横向拖影，暗示这是一条跑道而不是一堵墙 */
    var off=(S.x*PXM)%300;
    g.fillStyle=night?'rgba(0,0,0,.30)':'rgba(18,22,26,.18)';
    for(var k=-1;k<3;k++) g.fillRect(k*300-off,GY+5,148,2.2);
    g.fillStyle=night?'rgba(255,255,255,.05)':'rgba(255,255,255,.10)';
    for(var k2=-1;k2<3;k2++) g.fillRect(k2*300-off+156,GY+13,120,1.4);

    /* 机体在道面上的投影，让机体与跑道'贴'在一起 */
    var sd=g.createLinearGradient(0,GY,0,GY+34);
    sd.addColorStop(0,'rgba(0,0,0,.38)');
    sd.addColorStop(1,'rgba(0,0,0,0)');
    g.fillStyle=sd;g.fillRect(0,GY,286,Math.max(0,Math.min(34,158-GY)));

    /* ---- 机体随减震支柱下沉 ---- */
    var drop=drop0();
    g.save();
    g.translate(0,drop);

    /* 发动机短舱：真实离地只有半米，是最直观的高度参照 */
    var eg=g.createLinearGradient(0,24,0,78);
    eg.addColorStop(0,night?'#39434C':U.shade(livery.engine||'#C9D1D7',6));
    eg.addColorStop(0.5,night?'#28323A':U.shade(livery.engine||'#C9D1D7',-10));
    eg.addColorStop(1,night?'#151B21':U.shade(livery.engine||'#C9D1D7',-44));
    g.beginPath();
    g.moveTo(206,26);g.lineTo(279,26);
    g.quadraticCurveTo(288,30,287,52);
    g.quadraticCurveTo(286,78,262,79);
    g.lineTo(218,79);
    g.quadraticCurveTo(205,77,205,52);
    g.closePath();
    g.fillStyle=eg;g.fill();
    g.strokeStyle=night?'rgba(0,0,0,.55)':'rgba(52,62,72,.34)';g.lineWidth=1;g.stroke();
    /* 尾喷口（朝向机尾=画面左侧） */
    g.beginPath();g.ellipse(207,52,4.8,19,0,0,6.283);
    g.fillStyle='#232B33';g.fill();
    g.beginPath();g.ellipse(206.6,52,3.0,12,0,0,6.283);
    g.fillStyle='#0F1418';g.fill();
    g.beginPath();g.ellipse(207,52,4.8,19,0,0,Math.PI*2);
    g.strokeStyle='rgba(255,255,255,.16)';g.lineWidth=1;g.stroke();
    /* 进气口高光 */
    g.beginPath();g.ellipse(281,52,3.4,22,0,0,6.283);
    g.fillStyle=night?'rgba(120,140,158,.3)':'rgba(255,255,255,.5)';g.fill();
    /* 挂架 */
    g.beginPath();g.moveTo(222,27);g.lineTo(252,27);g.lineTo(246,16);g.lineTo(226,16);g.closePath();
    g.fillStyle=night?'#1B2229':U.shade(livery.wing||'#C2C9CE',-30);g.fill();

    /* ---- 机腹 ---- */
    bellyPath(g);
    var bg=g.createLinearGradient(0,0,0,46);
    bg.addColorStop(0,night?'#2C363F':U.shade(livery.body||'#E8ECEF',4));
    bg.addColorStop(0.55,night?'#212A32':U.shade(livery.body||'#E8ECEF',-8));
    bg.addColorStop(1,night?'#151C22':U.shade(livery.body||'#E8ECEF',-44));
    g.fillStyle=bg;g.fill();
    g.strokeStyle=night?'rgba(0,0,0,.4)':'rgba(60,70,80,.22)';g.lineWidth=1;g.stroke();
    g.save();
    bellyPath(g);g.clip();
    /* 腰线 */
    g.fillStyle=night?'rgba(255,255,255,.10)':(livery.stripe||'#B08A48');
    g.fillRect(0,17,286,3.2);
    /* 蒙皮分缝 */
    g.strokeStyle=night?'rgba(255,255,255,.05)':'rgba(0,0,0,.09)';
    g.lineWidth=1;
    [40,74,150,186,232].forEach(function(px){
      g.beginPath();g.moveTo(px,0);g.lineTo(px-3,44);g.stroke();
    });
    g.restore();

    /* 起落架舱门 */
    g.beginPath();g.moveTo(102,31);g.lineTo(134,31);g.lineTo(129,42);g.lineTo(106,42);g.closePath();
    g.fillStyle=night?'#0F151A':U.shade(livery.body||'#E8ECEF',-34);g.fill();

    /* ---- 主起落架 ---- */
    var spec=GSPEC[gearKind(AC_BY_ID[C.type])]||GSPEC.n2;
    var rp=spec.r*PXM;
    var axleY=GTY-rp-drop;
    var topY=33;
    var col=night?'#3A444D':'#78838D';
    var colHi=night?'#5C6874':'#B4BEC7';

    /* 支柱：上段粗筒 + 下段镀铬活塞 + 扭力臂 + 收放作动筒 */
    g.beginPath();
    g.moveTo(GX-6.5,topY);g.lineTo(GX+6.5,topY);
    g.lineTo(GX+5,axleY-15);g.lineTo(GX-5,axleY-15);
    g.closePath();g.fillStyle=col;g.fill();
    g.fillStyle=colHi;g.fillRect(GX-3.4,axleY-17,6.8,13);
    g.strokeStyle=col;g.lineWidth=2.4;g.lineCap='round';
    g.beginPath();g.moveTo(GX-5,axleY-10);g.lineTo(GX-11.5,axleY-2);g.stroke();
    g.beginPath();g.moveTo(GX+5,axleY-10);g.lineTo(GX+11,axleY-3);g.stroke();
    g.lineWidth=2.8;
    g.beginPath();g.moveTo(GX+5,axleY-20);g.lineTo(GX+21,topY+3);g.stroke();
    g.strokeStyle=night?'rgba(120,132,144,.45)':'rgba(48,58,68,.35)';
    g.lineWidth=1;
    g.beginPath();g.moveTo(GX+6.5,topY+5);g.quadraticCurveTo(GX+17,axleY-22,GX+9,axleY-7);g.stroke();

    /* 轮组：n2 左右双轮(侧视微错开)、w4 两轴、w6 三轴、A380 两轴大轮 */
    var wxs=[];
    if(spec.n===1) wxs=[GX,GX+spec.twin];
    else if(spec.n===2) wxs=[GX-spec.sep*PXM*0.5,GX+spec.sep*PXM*0.5];
    else wxs=[GX-spec.sep*PXM,GX,GX+spec.sep*PXM];
    if(spec.n>1){
      g.beginPath();
      g.moveTo(wxs[0]-rp*0.85,axleY-3);g.lineTo(wxs[wxs.length-1]+rp*0.85,axleY-3);
      g.lineWidth=5.5;g.strokeStyle=col;g.stroke();
    }
    function wheel(cx,cy,r){
      g.beginPath();g.arc(cx,cy,r,0,6.283);
      g.fillStyle=night?'#0E1317':'#181E24';g.fill();
      g.beginPath();g.arc(cx,cy,r*0.56,0,6.283);
      g.fillStyle=night?'#333C45':'#8B96A0';g.fill();
      g.beginPath();g.arc(cx,cy,r*0.22,0,6.283);
      g.fillStyle=night?'#1D242A':'#59636C';g.fill();
      g.beginPath();g.arc(cx,cy,r*0.98,Math.PI*1.06,Math.PI*1.94);
      g.strokeStyle='rgba(255,255,255,.16)';g.lineWidth=1.4;g.stroke();
      /* 接地：轮子下方一道压痕 */
      if(gap<3){
        g.beginPath();g.ellipse(cx,cy+r*0.95,r*1.1,r*0.20,0,0,6.283);
        g.fillStyle='rgba(0,0,0,.35)';g.fill();
      }
    }
    for(var wi=0;wi<wxs.length;wi++) wheel(wxs[wi],axleY,rp);

    g.restore();

    /* ---- 擦烟 ---- */
    if(S.smoke){
      for(var si=0;si<S.smoke.length;si++){
        var sp=S.smoke[si];
        var a0=sp.a*(1-sp.age/sp.life);
        if(a0<=0) continue;
        var rg=g.createRadialGradient(sp.x,sp.y,0,sp.x,sp.y,sp.r);
        rg.addColorStop(0,'rgba(240,243,246,'+(a0*0.96)+')');
        rg.addColorStop(0.5,'rgba(214,220,226,'+(a0*0.52)+')');
        rg.addColorStop(1,'rgba(200,206,212,0)');
        g.fillStyle=rg;
        g.beginPath();g.arc(sp.x,sp.y,sp.r,0,6.283);g.fill();
      }
    }

    /* ---- 离地间隙标注 ---- */
    var gy=GTY+gap;
    if(gap>5){
      var lx=GX+rp+15;
      g.strokeStyle='rgba(255,255,255,.5)';g.lineWidth=1;
      g.setLineDash([3,3]);
      g.beginPath();g.moveTo(lx,GTY);g.lineTo(lx,gy);g.stroke();
      g.setLineDash([]);
      var ty=(GTY+gy)/2;
      g.fillStyle='rgba(10,17,24,.7)';
      g.fillRect(lx+5,ty-7,40,14);
      g.fillStyle='#EAF3F8';
      g.font='700 9.5px ui-monospace,Menlo,monospace';
      g.textAlign='left';g.textBaseline='middle';
      g.fillText(gapM.toFixed(1)+' m',lx+8,ty+0.5);
    }

    /* ---- 标题 ---- */
    g.fillStyle='rgba(10,17,24,.66)';
    g.fillRect(0,0,146,15);
    g.fillStyle='#9FC0D4';
    g.font='700 9px ui-monospace,Menlo,monospace';
    g.textAlign='left';g.textBaseline='middle';
    g.fillText('起落架 · 侧视',8,8);

    if(S.touched){
      var okL=S.land&&S.land.grade!=='crash';
      g.fillStyle=okL?'#8EDCB6':'#F0836B';
      g.font='800 11px ui-monospace,Menlo,monospace';
      g.textAlign='right';
      g.fillText(okL?(S.phase==='roll'?'滑跑 '+Math.round(S.v*1.944)+'kt':'接地'):'重着陆',276,8);
    }
  }

  function drawOverlay(){
    // 暗角 + 雨/夜颗粒
    var vg=ctx.createRadialGradient(VW*0.5,VH*0.48,VH*0.25,VW*0.5,VH*0.5,VH*0.95);
    vg.addColorStop(0,'rgba(0,0,0,0)');
    vg.addColorStop(1,W().moon?'rgba(0,6,14,.55)':'rgba(4,12,20,.22)');
    ctx.fillStyle=vg;ctx.fillRect(0,0,VW,VH);

    if(W().key==='gust'){
      ctx.strokeStyle='rgba(210,226,238,.20)';
      ctx.lineWidth=1;
      for(var i=0;i<70;i++){
        var x=((i*137+S.t*820)%(VW+120))-60;
        var y=((i*211+S.t*1400)%(VH+80))-40;
        ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x-6,y+16);ctx.stroke();
      }
    }
  }

  /* ---------- 提示 / 语音喊话 ---------- */
  function warn(txt,color){
    S.warn=txt;S.warnT=S.t;
    var el=document.getElementById('mg-tip');
    if(el){el.textContent=txt;el.style.color=color||'#C0453C';}
  }

  function call(txt){
    S.call=txt;S.callT=S.t;
    var el=document.getElementById('mg-call');
    if(el){
      el.textContent=txt;
      el.classList.remove('show');
      void el.offsetWidth;
      el.classList.add('show');
    }
  }

  function callouts(){
    var ra=Math.round(S.alt);
    var marks=[100,50,40,30,20,10];
    for(var i=0;i<marks.length;i++){
      var m=marks[i];
      if(ra<=m&&!S.called[m]&&S.x>-4000){
        S.called[m]=1;
        call(String(m));
      }
    }
    if(S.stall){warn('失速警告 · 加油门！','#E4553F');return;}
    if(S.alt<160&&S.vy<-6.8){warn('下沉率过大 · 拉起来','#E4553F');return;}
    if(S.alt<80&&S.v>S.refV+16){warn('速度偏大 · 收油门','#E0C48A');return;}
  }

  /* ---------- HUD ---------- */
  function progPct(){
    if(S.phase==='tk') return clamp(S.v/Math.max(1,S.vr)*12,0,12);
    if(S.phase==='climb') return 12+clamp(S.alt/FULL_ALT,0,1)*28;
    if(S.phase==='cruise') return 40+clamp(S.crT/CRUISE_SEC,0,1)*35;
    if(S.phase==='desc') return 75+clamp(1-S.alt/FULL_ALT,0,1)*17;
    return 92;
  }

  function hudFull(el){
    var alt=Math.max(0,Math.round(S.alt));
    var kts=Math.round(S.v*1.944);
    var fpm=Math.round(S.vy*196.85);
    var pit=S.pitch, thr=Math.round(S.thr*100);
    var pitCls=(pit>9?'warn':(pit>=1?'ok':''));
    var tgt=(S.phase==='tk')?(S.vr+'<i>m/s</i>'):(S.cruiseAlt.toLocaleString()+'<i>m</i>');
    var tsNow=Math.round((S.ts||FULL_TS)*10)/10;
    var tsTxt=(tsNow%1===0?tsNow.toFixed(0):tsNow.toFixed(1));
    var ganim=clamp(S.gearAnim||0,0,1);
    var gearTxt=ganim>=0.995?'收起':(ganim>0.02?('收起中 '+Math.round(ganim*100)+'%'):'放下');
    var gearCls=ganim>=0.995?'ok':(ganim>0.02?'warn':'');
    el.innerHTML=
      '<div class="hud-row">'+
        '<div class="hg"><span>空速</span><b>'+kts+'<i>kt</i></b></div>'+
        '<div class="hg"><span>高度</span><b>'+alt.toLocaleString()+'<i>m</i></b></div>'+
        '<div class="hg"><span>升降</span><b class="'+(fpm<-600?'bad':fpm>0?'up':'')+'">'+(fpm>0?'+':'')+fpm+'<i>fpm</i></b></div>'+
        '<div class="hg"><span>俯仰</span><b class="'+pitCls+'">'+(pit>0?'+':'')+pit.toFixed(1)+'<i>°</i></b></div>'+
        '<div class="hg hg-thr"><span>油门</span><b>'+thr+'<i>%</i></b><div class="hud-thr"><i style="width:'+thr+'%"></i></div></div>'+
        '<div class="hg hg-gear"><span>起落架</span><b class="'+gearCls+'">'+gearTxt+'</b></div>'+
        '<div class="hg"><span>'+(S.phase==='tk'?'抬轮':'目标高度')+'</span><b>'+tgt+'</b></div>'+
        '<div class="hg"><span>时间</span><b class="hud-ts">×'+tsTxt+'</b></div>'+
      '</div>'+
      '<div class="hud-prog"><i style="width:'+progPct().toFixed(1)+'%"></i></div>';

    var mk=document.getElementById('pt-mark');
    if(mk){ mk.style.top=(clamp((15-pit)/25,0,1)*100).toFixed(1)+'%'; mk.className='pt-mark'+(pitCls?' '+pitCls:''); }
    var pvw=document.getElementById('pt-val');
    if(pvw){ pvw.textContent=(pit>0?'+':'')+pit.toFixed(1)+'°'; pvw.className='pt-val'+(pitCls?' '+pitCls:''); }

    var ph=document.getElementById('mg-phase');
    if(ph) ph.textContent=({tk:'起飞滑跑',climb:'爬升',cruise:'巡航',desc:'下降'})[S.phase]||'进近';

    var tip=document.getElementById('mg-tip');
    if(tip&&S.t-S.warnT>2.2){
      tip.style.color='';
      var t2='';
      if(S.phase==='tk') t2=(S.v<S.vr-6?'推满油门 · 速度到 '+S.vr+' m/s 再拉杆':'到 Vr 了 · 拉杆抬轮');
      else if(S.phase==='climb') t2='保持正上升率，爬到 '+S.cruiseAlt.toLocaleString()+' m';
      else if(S.phase==='cruise') t2='高度带 ±200 m 内算保持 · 可以点「跳过巡航」直接进近';
      else if(S.phase==='desc') t2='下高到 '+DESC_IN+' m 后自动切入五边';
      tip.textContent=t2;
    }
  }

  function hud(){
    var el=document.getElementById('mg-hud');
    if(!el) return;
    if(S.mode==='full'&&(S.phase==='tk'||S.phase==='climb'||S.phase==='cruise'||S.phase==='desc'))
      return hudFull(el);
    var alt=Math.max(0,Math.round(S.alt));
    var kts=Math.round(S.v*1.944);
    var fpm=Math.round(S.vy*196.85);
    var dev=Math.round(S.alt-ideal(S.x));
    var toGo=Math.round(THR-S.x);
    var thr=Math.round(S.thr*100);
    var devOk=Math.abs(dev)<=22;
    var pit=S.pitch;
    /* 姿态判定：进近阶段 2~5° 是"正常带杆"，贴地时为负才是危险 */
    var pitCls=(S.alt<26&&pit<0.4)?'bad':(pit>8?'warn':(pit>=1&&pit<=5?'ok':''));

    el.innerHTML=
      '<div class="hud-row">'+
        '<div class="hg"><span>空速</span><b class="'+(S.v<S.refV-6?'bad':'')+'">'+kts+'<i>kt</i></b></div>'+
        '<div class="hg"><span>高度</span><b>'+alt+'<i>m</i></b></div>'+
        '<div class="hg"><span>升降</span><b class="'+(fpm<-900?'bad':fpm>0?'up':'')+'">'+(fpm>0?'+':'')+fpm+'<i>fpm</i></b></div>'+
        '<div class="hg"><span>俯仰</span><b class="'+pitCls+'">'+(pit>0?'+':'')+pit.toFixed(1)+'<i>°</i></b></div>'+
        '<div class="hg hg-thr"><span>油门</span><b>'+thr+'<i>%</i></b><div class="hud-thr"><i style="width:'+thr+'%"></i></div></div>'+
        '<div class="hg"><span>下滑道</span><b class="'+(devOk?'ok':'bad')+'">'+(dev>0?'+':'')+dev+'<i>m</i></b></div>'+
        '<div class="hg"><span>'+(toGo>0?'距入口':'过入口')+'</span><b>'+Math.abs(toGo)+'<i>m</i></b></div>'+
      '</div>'+
      '<div class="hud-prog"><i style="width:'+
        clamp((S.x-START)/(THR+TDZ_AIM-START)*100,0,100)+'%"></i></div>';

    /* 左侧俯仰刻度尺：指针位置 + 数字读数 */
    var mk=document.getElementById('pt-mark');
    if(mk){
      mk.style.top=(clamp((15-pit)/25,0,1)*100).toFixed(1)+'%';
      mk.className='pt-mark'+(pitCls?' '+pitCls:'');
    }
    var pvw=document.getElementById('pt-val');
    if(pvw){
      pvw.textContent=(pit>0?'+':'')+pit.toFixed(1)+'°';
      pvw.className='pt-val'+(pitCls?' '+pitCls:'');
    }


    var ph=document.getElementById('mg-phase');
    if(ph) ph.textContent=(S.phase==='roll'?'接地滑跑':S.phase==='flare'?'拉平':S.phase==='done'?'完成':'进近');

    var tip=document.getElementById('mg-tip');
    if(tip&&S.t-S.warnT>2.2){
      tip.style.color='';
      var t2;
      if(S.phase==='roll') t2='已接地 · 刹车减速中，别松手让机头抬起来';
      else if(S.phase==='done') t2='';
      else if(S.alt<3) t2='接地在即 · 保持姿态，别再拉杆';
      else if(S.phase==='flare') t2='拉平！把下沉率压到 1 m/s 以内';
      else if(dev>22) t2='高于下滑道 · 低头或收油门';
      else if(dev<-22) t2='低于下滑道 · 抬头或加油门';
      else if(S.v>S.refV+10) t2='速度偏大 · 收一点油门';
      else if(S.v<S.refV-4) t2='速度偏低 · 补油门';
      else t2='下滑道正常 · 保持到接地区';
      tip.textContent=t2;
    }
  }

  function loop(ts){
    if(!running) return;
    if(!lastT) lastT=ts||0;
    var dt=Math.min(0.05,((ts||0)-lastT)/1000||0.016);
    lastT=ts||0;
    if(autoStep&&S.phase!=='done') step(dt);
    if(S.phase==='roll'||S.phase==='done'){
      settleGear(dt);
      updateSmoke(dt);
      updateDust(dt);
    }
    if(S.phase==='done'){
      S.doneT+=dt;
      if(S.pending!==null&&S.pending!==undefined&&S.hold>0){
        S.hold-=dt;
        if(S.hold<=0){var ok=S.pending;S.pending=null;finish(!!ok);}
      }
    }
    draw();
    hud();
    raf=requestAnimationFrame(loop);
  }

  function onKey(e){
    var tg=e.target;
    if(tg&&(tg.tagName==='INPUT'||tg.tagName==='SELECT'||tg.tagName==='TEXTAREA')) return;
    if(e.type==='keydown'){
      if(e.key==='ArrowUp'||e.key==='w'||e.key==='W'){keys.up=true;e.preventDefault();}
      if(e.key==='ArrowDown'||e.key==='s'||e.key==='S'){keys.down=true;e.preventDefault();}
      if(e.key==='ArrowLeft'||e.key==='a'||e.key==='A'){keys.thrDn=true;e.preventDefault();}
      if(e.key==='ArrowRight'||e.key==='d'||e.key==='D'){keys.thrUp=true;e.preventDefault();}
      if(e.key==='Escape') quit();
    } else {
      if(e.key==='ArrowUp'||e.key==='w'||e.key==='W') keys.up=false;
      if(e.key==='ArrowDown'||e.key==='s'||e.key==='S') keys.down=false;
      if(e.key==='ArrowLeft'||e.key==='a'||e.key==='A') keys.thrDn=false;
      if(e.key==='ArrowRight'||e.key==='d'||e.key==='D') keys.thrUp=false;
    }
  }
  document.addEventListener('keydown',onKey);
  document.addEventListener('keyup',onKey);

  wxIndex=U.store.get('wx',0)||0;
  window.MG=MG;
  MG.__dbg={step:step,draw:draw,hud:hud,S:function(){return S;},keys:keys,ideal:ideal,land:land,
    proj:proj,cam:cam,reset:reset,
    /* 拍摄用：直接结算（loop 里的 hold 倒计时依赖真实时间，逐帧渲染时等不到） */
    finish:function(ok){finish(!!ok);},
    // 录制/自动化用：关掉自动步进，由外部逐帧推进（循环仍负责绘制与 HUD）
    auto:function(v){autoStep=!!v;}};
  Object.defineProperty(MG,'isOpen',{get:function(){return !!running;}});
})();
