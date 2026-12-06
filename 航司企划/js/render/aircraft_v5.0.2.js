/* ============================================================
   2D 侧视飞机渲染器 v5（v2a 美术重做）
   ------------------------------------------------------------
   目标：不同机型能"一眼看出来"。做法不是加更多零件，而是把
   真实机型的关键识别特征做成参数：
     · 机头形状/长度（空客圆头、波音尖头、巴航尖头、787 长椭圆、
       协和针状、A380 钝头）
     · 机身长径比 + 圆柱光照（顶部高光 / 腹部阴影 / 边缘反光）
     · 机翼后掠量、翼根弦长、下垂量、翼梢装置（小翼/鲨鳍/斜削）
     · 发动机短舱规格（CFM / LEAP / Trent / GE90 / 尾吊 / 涡桨）
     · 起落架规格（窄体两轮、宽体四轮小车、777 六轮、A380 四轮）
     · 背鳍、APU 尾锥、T 尾、三发、双层客舱
   涂装系统（机身样式 / 尾翼图案 / 航徽 / 文字）完全保留。
   ============================================================ */
(function(){
  var uid=0;
  function n(v){return Math.round(v*100)/100;}
  function num(v,d){return (v==null||isNaN(v))?d:v;}
  function art(t){return (window.AC_ART&&window.AC_ART[t.id])||{};}
  function rgb(h){
    h=String(h||'#888').replace('#','');
    if(h.length===3) h=h.split('').map(function(x){return x+x;}).join('');
    var v=parseInt(h,16);
    return [v>>16,v>>8&255,v&255];
  }
  function mix(a,b,tt){
    var A=rgb(a),B=rgb(b);
    return '#'+((1<<24)+(Math.round(A[0]+(B[0]-A[0])*tt)<<16)+(Math.round(A[1]+(B[1]-A[1])*tt)<<8)+Math.round(A[2]+(B[2]-A[2])*tt)).toString(16).slice(1);
  }

  /* ================= 机头剖面 =================
     p/pb：上/下轮廓的幂次，越大越尖；len：机头长度（机径倍数）；
     cap：鼻尖圆角半径（机径比例） */
  var NOSE={
    airbus :{p:0.82,pb:0.92,len:0.98,cap:0.148,win:'airbus'},
    boeing :{p:0.96,pb:1.04,len:1.00,cap:0.122,win:'boeing'},
    ejet   :{p:1.14,pb:1.22,len:1.06,cap:0.098,win:'ejet'},
    crj    :{p:1.34,pb:1.42,len:1.16,cap:0.076,win:'ejet'},
    ogive  :{p:0.86,pb:0.94,len:1.30,cap:0.104,win:'wide'},
    wide   :{p:0.84,pb:0.94,len:1.22,cap:0.112,win:'wide'},
    jumbo  :{p:0.72,pb:0.80,len:1.00,cap:0.158,win:'wide'},
    blunt  :{p:0.52,pb:0.60,len:0.94,cap:0.170,win:'jumbo'},
    needle :{p:2.10,pb:2.20,len:3.10,cap:0.030,win:'conc'},
    prop   :{p:0.70,pb:0.80,len:0.98,cap:0.132,win:'prop'},
    md     :{p:0.80,pb:0.90,len:1.05,cap:0.124,win:'wide'}
  };

  /* ================= 机型参数 =================
     fam 只用于注释；真正生效的是下面这些几何参数 */
  var MODEL={
    /* ---- 支线 ---- */
    C909  :{nose:'md',    sweepK:2.55,dropK:0.46,chordK:2.60,tip:'winglet',eng:'cfm',cockpit:'wide',tailK:2.25,gear:'n2'},
    E190  :{nose:'ejet',  sweepK:2.65,dropK:0.46,chordK:2.55,tip:'winglet',eng:'cfm',cockpit:'ejet',tailK:2.35,gear:'n2'},
    E175  :{nose:'ejet',  sweepK:2.60,dropK:0.46,chordK:2.50,tip:'winglet',eng:'cfm',cockpit:'ejet',tailK:2.30,gear:'n2'},
    E190E2:{nose:'ejet',  sweepK:2.70,dropK:0.46,chordK:2.60,tip:'shark', eng:'leap',cockpit:'ejet',tailK:2.40,gear:'n2'},
    E195E2:{nose:'ejet',  sweepK:2.75,dropK:0.46,chordK:2.65,tip:'shark', eng:'leap',cockpit:'ejet',tailK:2.40,gear:'n2'},
    CRJ900:{nose:'crj',   sweepK:2.60,dropK:0.44,chordK:2.45,tip:'none',  eng:'small',cockpit:'ejet',tailK:2.55,ttail:true,gear:'n2'},
    ATR72 :{nose:'prop',  sweepK:2.40,dropK:0.00,chordK:2.30,tip:'none',  eng:'prop',cockpit:'prop',tailK:2.20,high:true,gear:'n2'},
    Q400  :{nose:'prop',  sweepK:2.45,dropK:0.00,chordK:2.30,tip:'none',  eng:'prop',cockpit:'prop',tailK:2.25,high:true,ttail:true,gear:'n2'},
    MA60  :{nose:'prop',  sweepK:2.30,dropK:0.00,chordK:2.20,tip:'none',  eng:'prop',cockpit:'prop',tailK:2.15,high:true,gear:'n2'},
    SSJ100:{nose:'boeing',sweepK:2.60,dropK:0.46,chordK:2.50,tip:'winglet',eng:'cfm',cockpit:'wide',tailK:2.30,gear:'n2'},
    /* ---- v3.0.9 新增支线 ---- */
    ATR42 :{nose:'prop',  sweepK:2.35,dropK:0.00,chordK:2.25,tip:'none',  eng:'prop',cockpit:'prop',tailK:2.10,high:true,gear:'n2'},
    MA700 :{nose:'prop',  sweepK:2.42,dropK:0.00,chordK:2.30,tip:'none',  eng:'prop',cockpit:'prop',tailK:2.15,high:true,gear:'n2'},
    E145  :{nose:'crj',   sweepK:2.50,dropK:0.42,chordK:2.40,tip:'none',  eng:'small',cockpit:'ejet',tailK:2.60,ttail:true,gear:'n2'},
    CRJ700:{nose:'crj',   sweepK:2.55,dropK:0.44,chordK:2.45,tip:'none',  eng:'small',cockpit:'ejet',tailK:2.55,ttail:true,gear:'n2'},
    F100  :{nose:'airbus',sweepK:2.50,dropK:0.44,chordK:2.45,tip:'none',  eng:'small',cockpit:'ejet',tailK:2.45,ttail:true,gear:'n2'},
    RJ100 :{nose:'airbus',sweepK:2.55,dropK:0.00,chordK:2.50,tip:'none',  eng:'small',cockpit:'wide',tailK:2.20,high:true,ttail:true,gear:'n2'},

    /* ---- 窄体 ---- */
    C919  :{nose:'airbus',sweepK:2.80,dropK:0.48,chordK:2.85,tip:'shark', eng:'leap',cockpit:'airbus',tailK:2.35,gear:'n2'},
    A319neo:{nose:'airbus',sweepK:2.75,dropK:0.48,chordK:2.80,tip:'shark',eng:'leap',cockpit:'airbus',tailK:2.40,gear:'n2'},
    A320neo:{nose:'airbus',sweepK:2.85,dropK:0.48,chordK:2.90,tip:'shark',eng:'leap',cockpit:'airbus',tailK:2.40,gear:'n2'},
    A321neo:{nose:'airbus',sweepK:2.90,dropK:0.48,chordK:2.95,tip:'shark',eng:'leap',cockpit:'airbus',tailK:2.30,gear:'n2'},
    A321XLR:{nose:'airbus',sweepK:2.90,dropK:0.48,chordK:2.95,tip:'shark',eng:'leap',cockpit:'airbus',tailK:2.28,gear:'n2'},
    B738  :{nose:'boeing',sweepK:2.80,dropK:0.46,chordK:2.95,tip:'winglet',eng:'cfm',cockpit:'boeing',tailK:2.25,dorsal:0.55,gear:'n2',brow:true},
    B38M  :{nose:'boeing',sweepK:2.85,dropK:0.46,chordK:3.00,tip:'shark', eng:'leap',cockpit:'boeing',tailK:2.25,dorsal:0.60,gear:'n2'},
    B752  :{nose:'boeing',sweepK:2.95,dropK:0.46,chordK:3.00,tip:'winglet',eng:'cfm',cockpit:'boeing',tailK:2.20,dorsal:0.75,gear:'n2'},
    A223  :{nose:'airbus',sweepK:2.75,dropK:0.48,chordK:2.75,tip:'shark', eng:'leap',cockpit:'airbus',tailK:2.45,gear:'n2'},
    MC21  :{nose:'boeing',sweepK:2.85,dropK:0.47,chordK:2.90,tip:'shark', eng:'leap',cockpit:'wide',tailK:2.35,gear:'n2'},
    /* ---- v3.0.9 新增窄体 ---- */
    A320ceo:{nose:'airbus',sweepK:2.80,dropK:0.48,chordK:2.85,tip:'winglet',eng:'cfm',cockpit:'airbus',tailK:2.40,gear:'n2'},
    A321ceo:{nose:'airbus',sweepK:2.85,dropK:0.48,chordK:2.90,tip:'winglet',eng:'cfm',cockpit:'airbus',tailK:2.30,gear:'n2'},
    B73G  :{nose:'boeing',sweepK:2.78,dropK:0.46,chordK:2.90,tip:'winglet',eng:'cfm',cockpit:'boeing',tailK:2.30,dorsal:0.55,gear:'n2',brow:true},
    B739  :{nose:'boeing',sweepK:2.82,dropK:0.46,chordK:2.98,tip:'winglet',eng:'cfm',cockpit:'boeing',tailK:2.22,dorsal:0.55,gear:'n2',brow:true},
    TU204 :{nose:'airbus',sweepK:2.88,dropK:0.48,chordK:2.95,tip:'winglet',eng:'cfm',cockpit:'wide',tailK:2.50,gear:'n2'},
    MD82  :{nose:'md',    sweepK:2.70,dropK:0.46,chordK:2.90,tip:'none',   eng:'cfm',cockpit:'wide',tailK:2.55,gear:'n2'},

    /* ---- 宽体 ---- */
    B788  :{nose:'ogive', sweepK:3.05,dropK:0.50,chordK:3.10,tip:'raked',eng:'genx', cockpit:'wide',tailK:3.10,gear:'w4'},
    B789  :{nose:'ogive', sweepK:3.05,dropK:0.50,chordK:3.15,tip:'raked',eng:'genx', cockpit:'wide',tailK:3.00,gear:'w4'},
    A333  :{nose:'airbus',sweepK:2.90,dropK:0.50,chordK:3.05,tip:'winglet',eng:'trent',cockpit:'airbus',tailK:2.85,gear:'w4'},
    A339  :{nose:'airbus',sweepK:2.95,dropK:0.50,chordK:3.10,tip:'shark', eng:'trent',cockpit:'airbus',tailK:2.85,gear:'w4'},
    A359  :{nose:'ogive', sweepK:3.10,dropK:0.50,chordK:3.15,tip:'raked',eng:'trentx',cockpit:'wide',tailK:2.95,gear:'w4'},
    A35K  :{nose:'ogive', sweepK:3.10,dropK:0.50,chordK:3.20,tip:'raked',eng:'trentx',cockpit:'wide',tailK:2.85,gear:'w6'},
    B77W  :{nose:'boeing',sweepK:3.00,dropK:0.48,chordK:3.20,tip:'raked',eng:'ge90', cockpit:'boeing',tailK:2.75,gear:'w6'},
    B77L  :{nose:'boeing',sweepK:3.00,dropK:0.48,chordK:3.20,tip:'raked',eng:'ge90', cockpit:'boeing',tailK:3.00,gear:'w6'},
    B748  :{nose:'jumbo', sweepK:2.95,dropK:0.48,chordK:3.15,tip:'winglet',eng:'trent',cockpit:'jumbo',tailK:2.70,gear:'w4'},
    A388  :{nose:'blunt', sweepK:2.95,dropK:0.48,chordK:3.20,tip:'winglet',eng:'trent',cockpit:'jumbo',tailK:2.80,gear:'a380'},
    B763  :{nose:'boeing',sweepK:2.85,dropK:0.50,chordK:3.00,tip:'none',  eng:'cfm',  cockpit:'boeing',tailK:2.80,gear:'w4'},
    /* ---- v3.0.9 新增宽体 ---- */
    A332  :{nose:'airbus',sweepK:2.90,dropK:0.50,chordK:3.05,tip:'winglet',eng:'trent',cockpit:'airbus',tailK:2.85,gear:'w4'},
    B772  :{nose:'boeing',sweepK:3.00,dropK:0.48,chordK:3.20,tip:'raked', eng:'ge90', cockpit:'boeing',tailK:3.00,gear:'w6'},
    B78X  :{nose:'ogive', sweepK:3.05,dropK:0.50,chordK:3.15,tip:'raked', eng:'genx', cockpit:'wide',  tailK:3.05,gear:'w4'},
    A346  :{nose:'airbus',sweepK:3.00,dropK:0.50,chordK:3.15,tip:'winglet',eng:'trent',cockpit:'airbus',tailK:2.80,gear:'w6'},
    IL96  :{nose:'airbus',sweepK:2.95,dropK:0.50,chordK:3.10,tip:'winglet',eng:'trent',cockpit:'il96',  tailK:2.90,gear:'w6'},

    /* ---- 货机 ---- */
    B777F :{nose:'boeing',sweepK:3.00,dropK:0.48,chordK:3.20,tip:'raked',eng:'ge90', cockpit:'boeing',tailK:2.75,gear:'w6'},
    A332F :{nose:'airbus',sweepK:2.90,dropK:0.50,chordK:3.05,tip:'winglet',eng:'trent',cockpit:'airbus',tailK:2.85,gear:'w4'},
    B738F :{nose:'boeing',sweepK:2.80,dropK:0.46,chordK:2.95,tip:'winglet',eng:'cfm',  cockpit:'boeing',tailK:2.25,dorsal:0.55,gear:'n2',brow:true},
    /* ---- v3.0.9 新增货机 / 747-400 ---- */
    B763F :{nose:'boeing',sweepK:2.85,dropK:0.50,chordK:3.00,tip:'none',  eng:'cfm',cockpit:'boeing',tailK:2.80,gear:'w4'},
    B744F :{nose:'jumbo', sweepK:2.95,dropK:0.48,chordK:3.15,tip:'winglet',eng:'trent',cockpit:'boeing',tailK:2.70,gear:'w4',humpLen:0.52,humpK:0.86},
    B744  :{nose:'jumbo', sweepK:2.95,dropK:0.48,chordK:3.15,tip:'winglet',eng:'trent',cockpit:'jumbo',tailK:2.70,gear:'w4'},

    /* ---- 重型军用 / 安东诺夫运输机（v4.1.2 起有专属造型） ----
       An-225 / An-124 都是上单翼：机翼整块搭在机身顶上，翼下吊 4~6 台发动机。
       以前它们走默认的下单翼 + 单垂尾 + 双发，侧视看着像一架拉长的窄体客机。
       An-225 还多两样：六发（每侧三台，近侧一路排到翼根）和双垂尾。 */
    AN225 :{nose:'round', sweepK:3.10,dropK:0.50,chordK:3.20,tip:'none',eng:'d18',
            cockpit:'jumbo',tailK:2.55,gear:'w6',high:true,twin:true},
    AN124 :{nose:'round', sweepK:3.05,dropK:0.50,chordK:3.15,tip:'none',eng:'d18',
            cockpit:'jumbo',tailK:2.60,gear:'w6',high:true},

    /* ---- 三发 ---- */
    MD11  :{nose:'md',    sweepK:2.90,dropK:0.46,chordK:3.05,tip:'winglet',eng:'cfm',cockpit:'wide',tailK:2.55,gear:'w4'},
    DC10  :{nose:'md',    sweepK:2.85,dropK:0.46,chordK:3.00,tip:'none',   eng:'cfm',cockpit:'wide',tailK:2.50,gear:'w4'},

    /* ---- 超音速 ---- */
    CONC  :{nose:'needle',sweepK:4.60,dropK:0.30,chordK:3.60,tip:'none',eng:'conc',cockpit:'conc',tailK:2.20,delta:true,gear:'n2'},
    OVERTURE:{nose:'needle',sweepK:4.20,dropK:0.32,chordK:3.40,tip:'none',eng:'conc',cockpit:'conc',tailK:2.30,delta:true,gear:'n2'}
  };
  function M(id){ return MODEL[id]||{}; }

  /* ================= 几何 ================= */
  function geo(t){
    var A=art(t), m=M(t.id);
    var L=t.len, H=t.dia;
    var needle=(m.nose==='needle');
    var high=!!m.high;
    var N=NOSE[m.nose||'wide']||NOSE.wide;

    var nl=Math.min(H*N.len, L*(needle?0.34:0.20));
    var tl=Math.min(H*num(m.tailK,2.40), L*(needle?0.22:0.34));
    var chord=Math.min(L*0.195, H*num(m.chordK,2.9));
    var sweep=Math.min(L*0.190, H*num(m.sweepK,2.85));
    var drop=H*num(m.dropK,0.48);
    var yW=high?-H*0.55:H*0.44;
    var wx=L*(A.wingPos||(high?0.345:0.395))-chord*0.06;

    var big=(H>=4.5);
    var jb=(t.cat==='jumbo');
    var gearH=H*(jb?0.50:(big?0.55:0.62));
    var groundY=H*0.5+gearH;
    var finH=Math.max(t.fin-groundY, t.fin*0.55);

    /* 发动机规格：按真实短舱大小给 */
    var ER={
      small:{r:0.230,l:3.6}, cfm:{r:0.262,l:3.7}, leap:{r:0.288,l:3.8},
      genx:{r:0.330,l:3.6}, trent:{r:0.312,l:3.5}, trentx:{r:0.338,l:3.7},
      ge90:{r:0.382,l:3.7}, conc:{r:0.205,l:5.2}, prop:{r:0.245,l:2.7},
      /* 安-225 的 D-18T：短舱不大（直径约 2.3 m），六台一字排开，别画成 GE90 */
      d18:{r:0.215,l:3.25}
    }[m.eng||'cfm']||{r:0.262,l:3.7};

    var eRad=H*ER.r*(needle?1.0:1);
    var eLen=eRad*ER.l;

    return {
      id:t.id,m:m,L:L,H:H,noseLen:nl,tailLen:tl,chord:chord,sweep:sweep,drop:drop,
      wingX:wx,wingY:yW,wingThick:Math.max(chord*0.055,H*0.05),
      finH:finH,gearH:gearH,groundY:groundY,eRad:eRad,eLen:eLen,
      hump:t.deck==='upper',full:t.deck==='full',
      hh:(t.deck==='upper'?H*0.44*num(m.humpK,1):0),
      humpLen:num(m.humpLen,1),
      noseN:N,noseKind:m.nose||'wide',cap:Math.max(0.04,H*N.cap),
      delta:!!m.delta,high:high,ttail:!!m.ttail,twin:!!m.twin,
      tip:m.tip||'none', eng:m.eng||'cfm', cockpit:m.cockpit||'wide',
      gear:m.gear||'n2', dorsal:num(m.dorsal,0), noseDoor:!!A.noseDoor,
      tailTip:0.048*H, belly:high?-H*0.30:0
    };
  }

  function wingUnderY(g,x){
    var f=Math.max(0,Math.min(1,(x-g.wingX)/g.sweep));
    return g.wingY+g.drop*f+g.chord*0.03;
  }

  /* ---------- 机身轮廓 ---------- */
  function noseTopY(g,tt){return -g.cap+(-g.H/2+g.cap)*Math.pow(Math.max(0,tt),g.noseN.p);}
  function noseBotY(g,tt){return g.cap+(g.H/2-g.cap)*Math.pow(Math.max(0,tt),g.noseN.pb);}
  function tailTopY(g,u){return -g.H/2+(-g.tailTip+g.H/2)*Math.pow(Math.max(0,u),1.9)-g.H*0.055*u;}
  function tailBotY(g,u){return g.H/2+(g.tailTip-g.H/2)*Math.pow(Math.max(0,u),1.55)-g.H*0.055*u;}

  function fusePath(g){
    var H=g.H,nl=g.noseLen,tl=g.tailLen,L=g.L;
    var s='',first=true,NP=26,NT=18;
    function P(x,y){s+=(first?'M':' L')+n(x)+' '+n(y);first=false;}
    for(var i=0;i<=NP;i++){var tt=i/NP;P(nl*tt,noseTopY(g,tt));}
    if(g.hump){
      /* 747 驼峰：起飞甲板在机翼前就结束，前端陡起、后端陡落，这是它最好认的地方 */
      var h0=nl*0.92,h1=L*0.235*(g.humpLen||1),r0=H*1.05,r1=H*1.55,hh=g.hh;
      var HB=9,HC=9;
      for(var a=1;a<=HB;a++){var u=a/HB;P(h0+r0*u,-H/2-hh*(u*u*(3-2*u)));}
      for(var b=1;b<=HC;b++){var v=b/HC;P(h1+r1*v,-H/2-hh*(1-(v*v*(3-2*v))));}
    }
    P(L-tl,-H/2);
    for(var j=1;j<=NT;j++){var u2=j/NT;P(L-tl+tl*u2,tailTopY(g,u2));}
    for(var k=NT;k>=0;k--){var u3=k/NT;P(L-tl+tl*u3,tailBotY(g,u3));}
    P(nl,H/2);
    for(var q=NP;q>=0;q--){var t4=q/NP;P(nl*t4,noseBotY(g,t4));}
    s+=' Q'+n(-g.cap*1.2)+' '+n(g.cap*0.66)+' 0 '+n(-g.cap);
    return s+' Z';
  }

  /* ---------- 机翼 ---------- */
  function wingPath(g){
    var H=g.H,c=g.chord,sw=g.sweep,d=g.drop,yW=g.wingY,wx=g.wingX;
    if(g.delta){
      /* 三角翼在纯侧视里只露出腹部那一块楔形，翼根深、翼尖薄，
         尾缘再拖一块升降副翼，配合针状机头就是协和的剪影。 */
      var L2=g.L,tl2=g.tailLen,yb=H*0.42;
      return 'M'+n(L2*0.33)+' '+n(yb)+
        ' L'+n(L2*0.70)+' '+n(yb+H*0.30)+
        ' L'+n(L2-tl2*0.26)+' '+n(yb+H*0.35)+
        ' L'+n(L2-tl2*0.52)+' '+n(yb+H*0.21)+
        ' L'+n(L2*0.35)+' '+n(yb+H*0.12)+' Z';
    }
    var tipC=c*0.34;
    return 'M'+n(wx)+' '+n(yW)+
      ' L'+n(wx+sw-tipC*0.22)+' '+n(yW+d*0.94)+
      ' Q'+n(wx+sw)+' '+n(yW+d)+' '+n(wx+sw+tipC*0.48)+' '+n(yW+d)+
      ' L'+n(wx+sw+tipC)+' '+n(yW+d)+
      ' L'+n(wx+c)+' '+n(yW)+' Z';
  }

  /* 翼根整流包：窄体机这条"肚子"是识别特征 */
  function wingFairing(g){
    var c=g.chord,yW=g.wingY,H=g.H;
    if(g.delta||g.high) return '';
    return 'M'+n(g.wingX+c*0.18)+' '+n(yW-H*0.07)+
      ' Q'+n(g.wingX+c*0.60)+' '+n(yW+H*0.20)+' '+n(g.wingX+c*1.10)+' '+n(yW-H*0.02)+
      ' L'+n(g.wingX+c*1.10)+' '+n(yW+H*0.03)+
      ' L'+n(g.wingX+c*0.18)+' '+n(yW+H*0.03)+' Z';
  }

  /* 平尾：侧视时只能看到一条"从尾锥根部长出来、往后上方收"的薄片。
     位置贴住尾锥，避免出现悬空的尖刺。 */
  function stabPath(g){
    var L=g.L,tl=g.tailLen,H=g.H;
    var x0=L-tl*1.18, x1=L-tl*0.05;
    var a=topYAt(g,x0), b=topYAt(g,x1);
    return 'M'+n(x0)+' '+n(a-H*0.012)+
      ' L'+n(x1)+' '+n(b-H*0.070)+
      ' L'+n(x1)+' '+n(b+H*0.105)+
      ' L'+n(x0+tl*0.44)+' '+n(a+H*0.072)+' Z';
  }

  /* 上单翼：纯侧视里机翼是"搭"在机身顶上的一块翼板，
     用 low-wing 那条楔形会被压成一根线，所以单独画。 */
  function highWingPath(g){
    /* 楔形，不是圆罩：上单翼在侧视里是「从机背驼峰向后下方掠出去的一块翼面」，
       前缘长直、后缘收窄，跟下单翼同一个剪影，只是整体抬高到机背以上 */
    var yW=g.wingY,x0=g.wingX,c=g.chord,t=g.H*0.095,x1=x0+c*0.97;
    return 'M'+n(x0+c*0.01)+' '+n(yW+t*2.35)+
      ' Q'+n(x0+c*0.05)+' '+n(yW-t*1.10)+' '+n(x0+c*0.22)+' '+n(yW-t*1.28)+
      ' L'+n(x0+c*0.70)+' '+n(yW-t*0.92)+
      ' L'+n(x1)+' '+n(yW-t*0.40)+
      ' L'+n(x1)+' '+n(yW+t*0.70)+
      ' L'+n(x0+c*0.44)+' '+n(yW+t*1.52)+
      ' Z';
  }
  /* 翼根整流：上单翼翼板直接贴机身顶会像「浮着一块板」，
     在翼根垫一个隆起的鼓包，翼板才像从机背长出来的 */
  function highWingRoot(g){
    var yW=g.wingY,x0=g.wingX,c=g.chord,H=g.H;
    return 'M'+n(x0-c*0.16)+' '+n(yW+H*0.56)+
      ' Q'+n(x0-c*0.01)+' '+n(yW-H*0.20)+' '+n(x0+c*0.22)+' '+n(yW-H*0.19)+
      ' L'+n(x0+c*0.74)+' '+n(yW+H*0.03)+
      ' L'+n(x0+c*1.00)+' '+n(yW+H*0.48)+' Z';
  }
  /* 上单翼的翼下阴影：从翼板后缘向机身压一道，补出「翼面向前掠出去」的厚度 */
  function highWingUnderShade(g){
    var yW=g.wingY,x0=g.wingX,c=g.chord,H=g.H;
    return 'M'+n(x0+c*0.20)+' '+n(yW+H*0.12)+
      ' Q'+n(x0+c*0.55)+' '+n(yW+H*0.26)+' '+n(x0+c*0.98)+' '+n(yW+H*0.10)+
      ' L'+n(x0+c*0.98)+' '+n(yW+H*0.22)+
      ' Q'+n(x0+c*0.55)+' '+n(yW+H*0.36)+' '+n(x0+c*0.20)+' '+n(yW+H*0.22)+' Z';
  }
  /* 翼板顶面描边（整块描边会在机身里留一条黑线，看着像悬空） */
  function highWingTopLine(g){
    var yW=g.wingY,x0=g.wingX,t=g.H*0.095;
    return 'M'+n(x0)+' '+n(yW+t*0.9)+
      ' Q'+n(x0+g.chord*0.06)+' '+n(yW-t*0.98)+' '+n(x0+g.chord*0.26)+' '+n(yW-t*0.96)+
      ' L'+n(x0+g.chord*0.82)+' '+n(yW-t*0.66)+
      ' L'+n(g.wingX+g.chord*0.97)+' '+n(yW-t*0.10);
  }

  /* ---------- 涂装 ---------- */
  var STYLES=[['cheatline','腰线'],['belly','双色'],['swoosh','切角'],['wave','波浪'],
    ['twotone','斜分'],['gradient','渐变'],['retro','复古'],['plain','纯色'],
    ['stripe2','双线'],['tailband','尾带'],['dip','机头浸色'],['arc','弧形']];

  function paint(id,t,g,lv){
    var H=g.H,L=g.L;
    var style=lv.style||'cheatline';
    var fuse=fusePath(g);
    /* 涂装层按完整机身轮廓裁剪（老样子）：花纹会顺着尾锥收窄，
       视觉上更自然。曾经试过在尾锥起点垂直截断，但那样机尾会显得被切断。 */
    var defs='<clipPath id="'+id+'fc"><path d="'+fuse+'"/></clipPath>';
    var body='';
    var clip='url(#'+id+'fc)';
    var lineY=H*(lv.linePos!=null?lv.linePos:0.30);
    var lineW=H*(lv.lineWeight!=null?lv.lineWeight:0.055);

    if(style==='gradient'){
      defs+='<linearGradient id="'+id+'bg" x1="0" y1="0" x2="0" y2="1">'+
        '<stop offset="0" stop-color="'+U.shade(lv.body,12)+'"/>'+
        '<stop offset="1" stop-color="'+U.shade(lv.body,-18)+'"/></linearGradient>';
      body+='<path d="'+fuse+'" fill="url(#'+id+'bg)"/>';
    } else {
      body+='<path d="'+fuse+'" fill="'+lv.body+'"/>';
      if(style==='belly'){
        body+='<rect x="0" y="'+n(H*0.26)+'" width="'+n(L)+'" height="'+n(H*1.3)+'" fill="'+lv.belly+'" clip-path="'+clip+'"/>';
        body+='<rect x="0" y="'+n(H*0.26)+'" width="'+n(L)+'" height="'+n(lineW*0.8)+'" fill="'+lv.stripe+'" clip-path="'+clip+'"/>';
      } else if(style==='wave'){
        var y0=H*0.16;
        body+='<path d="M0 '+n(y0+H*0.28)+' C'+n(L*0.28)+' '+n(y0-H*0.26)+' '+n(L*0.64)+' '+n(y0+H*0.38)+' '+n(L)+' '+n(y0-H*0.04)+
          ' L'+n(L)+' '+n(H*1.7)+' L0 '+n(H*1.7)+' Z" fill="'+lv.belly+'" clip-path="'+clip+'"/>';
        body+='<path d="M0 '+n(y0+H*0.28)+' C'+n(L*0.28)+' '+n(y0-H*0.26)+' '+n(L*0.64)+' '+n(y0+H*0.38)+' '+n(L)+' '+n(y0-H*0.04)+
          '" fill="none" stroke="'+lv.stripe+'" stroke-width="'+n(H*0.06)+'" clip-path="'+clip+'"/>';
      } else if(style==='swoosh'){
        body+='<path d="M0 '+n(H*0.46)+' L'+n(L*0.38)+' '+n(H*0.46)+' L'+n(L*0.72)+' '+n(-H*0.5)+' L'+n(L)+' '+n(-H*0.5)+
          ' L'+n(L)+' '+n(H*1.7)+' L0 '+n(H*1.7)+' Z" fill="'+lv.belly+'" clip-path="'+clip+'"/>';
        body+='<path d="M0 '+n(H*0.42)+' L'+n(L*0.36)+' '+n(H*0.42)+' L'+n(L*0.68)+' '+n(-H*0.54)+' L'+n(L*0.80)+' '+n(-H*0.54)+
          ' L'+n(L*0.46)+' '+n(H*0.42)+' L0 '+n(H*0.48)+' Z" fill="'+lv.stripe+'" clip-path="'+clip+'"/>';
      } else if(style==='cheatline'||style==='retro'){
        body+='<rect x="0" y="'+n(lineY)+'" width="'+n(L)+'" height="'+n(lineW*(style==='retro'?2.1:1))+'" fill="'+lv.stripe+'" clip-path="'+clip+'"/>';
        if(style==='retro'){
          body+='<rect x="0" y="'+n(lineY+H*0.17)+'" width="'+n(L)+'" height="'+n(H*0.026)+'" fill="'+lv.stripe+'" clip-path="'+clip+'" opacity=".9"/>';
        }
      } else if(style==='twotone'){
        body+='<path d="M0 '+n(H*0.28)+' L'+n(L*0.56)+' '+n(H*0.28)+' L'+n(L*0.94)+' '+n(-H*0.22)+' L'+n(L)+' '+n(-H*0.22)+
          ' L'+n(L)+' '+n(H*1.7)+' L0 '+n(H*1.7)+' Z" fill="'+lv.belly+'" clip-path="'+clip+'"/>';
      } else if(style==='stripe2'){
        body+='<rect x="0" y="'+n(lineY)+'" width="'+n(L)+'" height="'+n(lineW*0.55)+'" fill="'+lv.stripe+'" clip-path="'+clip+'"/>';
        body+='<rect x="0" y="'+n(lineY+lineW*1.5)+'" width="'+n(L)+'" height="'+n(lineW*0.55)+'" fill="'+lv.belly+'" clip-path="'+clip+'"/>';
      } else if(style==='tailband'){
        var tb=0.60;
        body+='<path d="M'+n(L*tb)+' 0 L'+n(L)+' 0 L'+n(L)+' '+n(H*1.7)+' L'+n(L*tb+H*0.6)+' '+n(H*1.7)+' Z" fill="'+lv.belly+'" clip-path="'+clip+'"/>';
        body+='<rect x="'+n(L*tb-H*0.10)+'" y="0" width="'+n(H*0.10)+'" height="'+n(H*1.7)+'" fill="'+lv.stripe+'" clip-path="'+clip+'"/>';
      } else if(style==='dip'){
        var dbx=L*0.132, dbl=L*0.052;
        body+='<path d="M0 '+n(-H*0.95)+' L'+n(dbx)+' '+n(-H*0.95)+' Q'+n(dbx+dbl)+' 0 '+n(dbx)+' '+n(H*0.95)+' L0 '+n(H*0.95)+' Z" fill="'+lv.belly+'" clip-path="'+clip+'"/>';
        body+='<rect x="0" y="'+n(lineY+lineW*2)+'" width="'+n(L*0.55)+'" height="'+n(lineW*0.7)+'" fill="'+lv.stripe+'" clip-path="'+clip+'"/>';
      } else if(style==='arc'){
        body+='<path d="M0 '+n(H*0.52)+' Q'+n(L*0.45)+' '+n(-H*0.36)+' '+n(L)+' '+n(H*0.10)+
          ' L'+n(L)+' '+n(H*1.7)+' L0 '+n(H*1.7)+' Z" fill="'+lv.belly+'" clip-path="'+clip+'"/>';
        body+='<path d="M0 '+n(H*0.46)+' Q'+n(L*0.45)+' '+n(-H*0.42)+' '+n(L)+' '+n(H*0.04)+
          '" fill="none" stroke="'+lv.stripe+'" stroke-width="'+n(H*0.055)+'" clip-path="'+clip+'"/>';
      }
    }
    /* clip = bc（圆柱段，给花纹用）
       fclip = fc（完整机身轮廓，含尾锥，给机身底色/明暗/整体分组用）
       两者不能混：整组用 bc 会把尾锥一起裁掉，机尾就"没了"。 */
    return {defs:defs,body:body,fuse:fuse,clip:clip,fclip:'url(#'+id+'fc)'};
  }

  /* ---------- 单机彩绘（v3.1.0） ----------
     只画在机身裁剪区内，叠在底色之上、舷窗之下，
     所以彩绘再花也不会吃掉舱门、风挡和机身文字。 */
  function specialPaint(id,t,g,lv){
    var pid=lv&&lv.paint;
    if(!pid) return {defs:'',body:''};
    var P=(window.PAINT_BY_ID||{})[pid];
    if(!P) return {defs:'',body:''};
    var H=g.H,L=g.L,nl=g.noseLen,tl=g.tailLen;
    var c1=P.tone[0], c2=P.tone[1]||P.tone[0];
    var clip='url(#'+id+'fc)';
    var rnd=U.rng(pid+':'+(t.id||''));
    var defs='', b='';
    var gid=id+'pa';

    /* 机身纵向范围：y ∈ [-H/2, +H/2]（H = 机身直径，单位与模型一致） */
    var TOP=-H*0.50, BOT=H*0.50, MID=0;

    if(pid==='ribbon'){
      /* 晨光缎带：从机头下沿一路飘到尾翼的宽缎带 + 一条细金线 */
      defs+='<linearGradient id="'+gid+'" x1="0" y1="1" x2="1" y2="0">'+
        '<stop offset="0" stop-color="'+c1+'" stop-opacity=".18"/>'+
        '<stop offset=".34" stop-color="'+c1+'" stop-opacity=".96"/>'+
        '<stop offset="1" stop-color="'+c2+'" stop-opacity=".98"/></linearGradient>';
      b+='<path d="M'+n(nl*0.15)+' '+n(BOT*1.02)+
        ' C'+n(L*0.30)+' '+n(H*0.30)+' '+n(L*0.66)+' '+n(H*0.02)+' '+n(L*1.02)+' '+n(-H*0.20)+
        ' L'+n(L*1.02)+' '+n(H*0.12)+
        ' C'+n(L*0.62)+' '+n(H*0.36)+' '+n(L*0.26)+' '+n(H*0.56)+' '+n(nl*0.15)+' '+n(BOT*1.10)+' Z"'+
        ' fill="url(#'+gid+')" clip-path="'+clip+'"/>';
      b+='<path d="M'+n(nl*0.5)+' '+n(H*0.26)+' C'+n(L*0.40)+' '+n(H*0.08)+' '+n(L*0.72)+' '+n(-H*0.14)+' '+n(L*1.0)+' '+n(-H*0.28)+
        '" fill="none" stroke="'+c2+'" stroke-width="'+n(H*0.04)+'" opacity=".8" clip-path="'+clip+'"/>';
      b+='<path d="M'+n(nl*0.9)+' '+n(H*0.16)+' C'+n(L*0.42)+' '+n(-H*0.02)+' '+n(L*0.74)+' '+n(-H*0.24)+' '+n(L*1.0)+' '+n(-H*0.38)+
        '" fill="none" stroke="#FFFFFF" stroke-width="'+n(H*0.014)+'" opacity=".45" clip-path="'+clip+'"/>';
    }
    else if(pid==='wave'){
      /* 碧海白浪：三段递进的海浪填满机腹 */
      for(var w=0; w<3; w++){
        var yy=H*(0.00+w*0.155), amp=H*0.105, col=(w%2)?c2:c1;
        b+='<path d="M0 '+n(yy)+' Q'+n(L*0.17)+' '+n(yy-amp)+' '+n(L*0.36)+' '+n(yy)+
          ' T'+n(L*0.74)+' '+n(yy)+' T'+n(L*1.02)+' '+n(yy-amp*0.55)+
          ' L'+n(L*1.02)+' '+n(yy+H*0.22)+' Q'+n(L*0.58)+' '+n(yy+H*0.32)+' 0 '+n(yy+H*0.24)+' Z"'+
          ' fill="'+col+'" opacity="'+(0.40+w*0.17).toFixed(2)+'" clip-path="'+clip+'"/>';
      }
      b+='<path d="M0 '+n(-H*0.02)+' Q'+n(L*0.17)+' '+n(-H*0.12)+' '+n(L*0.36)+' '+n(-H*0.02)+
        ' T'+n(L*0.74)+' '+n(-H*0.02)+' T'+n(L*1.02)+' '+n(-H*0.12)+
        '" fill="none" stroke="#FFFFFF" stroke-width="'+n(H*0.035)+'" opacity=".7" clip-path="'+clip+'"/>';
    }
    else if(pid==='star'){
      /* 星河：上半机身压深蓝夜空 + 银河 + 星点 + 几颗四角星 */
      defs+='<linearGradient id="'+gid+'" x1="0" y1="0" x2="0" y2="1">'+
        '<stop offset="0" stop-color="#141A3E" stop-opacity=".97"/>'+
        '<stop offset=".58" stop-color="'+c1+'" stop-opacity=".92"/>'+
        '<stop offset="1" stop-color="#0B0F24" stop-opacity=".58"/></linearGradient>';
      b+='<path d="M0 '+n(TOP*1.06)+' L'+n(L*1.02)+' '+n(TOP*1.06)+' L'+n(L*1.02)+' '+n(H*0.04)+
        ' Q'+n(L*0.64)+' '+n(H*0.26)+' '+n(L*0.38)+' '+n(H*0.04)+
        ' Q'+n(L*0.14)+' '+n(-H*0.16)+' 0 '+n(H*0.12)+' Z" fill="url(#'+gid+')" clip-path="'+clip+'"/>';
      defs+='<linearGradient id="'+gid+'mw" x1="0" y1="1" x2="1" y2="0">'+
        '<stop offset="0" stop-color="'+c2+'" stop-opacity="0"/>'+
        '<stop offset=".45" stop-color="'+c2+'" stop-opacity=".42"/>'+
        '<stop offset="1" stop-color="'+c2+'" stop-opacity="0"/></linearGradient>';
      b+='<path d="M'+n(nl*0.8)+' '+n(H*0.14)+' L'+n(L-tl*0.6)+' '+n(-H*0.46)+
        ' L'+n(L-tl*0.6)+' '+n(-H*0.22)+' L'+n(nl*0.8)+' '+n(H*0.34)+' Z" fill="url(#'+gid+'mw)" clip-path="'+clip+'"/>';
      for(var s1=0;s1<70;s1++){
        var sx=nl*1.0+rnd()*(L-nl*1.1-tl*0.5), sy=TOP*0.94+rnd()*H*0.62;
        var sr=H*(0.012+rnd()*0.026);
        b+='<circle cx="'+n(sx)+'" cy="'+n(sy)+'" r="'+n(sr)+'" fill="#FFFFFF" opacity="'+(0.45+rnd()*0.55).toFixed(2)+'" clip-path="'+clip+'"/>';
      }
      for(var s2=0;s2<7;s2++){
        var qx=nl*1.3+rnd()*(L-nl*1.4-tl*0.6), qy=TOP*0.9+rnd()*H*0.5, qr=H*(0.10+rnd()*0.08);
        b+='<path d="M'+n(qx)+' '+n(qy-qr)+
          ' Q'+n(qx+qr*0.16)+' '+n(qy-qr*0.16)+' '+n(qx+qr)+' '+n(qy)+
          ' Q'+n(qx+qr*0.16)+' '+n(qy+qr*0.16)+' '+n(qx)+' '+n(qy+qr)+
          ' Q'+n(qx-qr*0.16)+' '+n(qy+qr*0.16)+' '+n(qx-qr)+' '+n(qy)+
          ' Q'+n(qx-qr*0.16)+' '+n(qy-qr*0.16)+' '+n(qx)+' '+n(qy-qr)+' Z"'+
          ' fill="#FFF6DC" opacity=".92" clip-path="'+clip+'"/>';
      }
    }
    else if(pid==='gold'){
      /* 鎏金纹：一条腰封 + 一串相扣金环 + 尾部收束的高光 */
      defs+='<linearGradient id="'+gid+'" x1="0" y1="0" x2="1" y2="0">'+
        '<stop offset="0" stop-color="'+c1+'" stop-opacity=".35"/>'+
        '<stop offset=".35" stop-color="'+c1+'" stop-opacity=".95"/>'+
        '<stop offset="1" stop-color="'+c2+'" stop-opacity=".98"/></linearGradient>';
      b+='<path d="M'+n(nl*0.2)+' '+n(H*0.44)+
        ' C'+n(L*0.32)+' '+n(H*0.34)+' '+n(L*0.62)+' '+n(H*0.14)+' '+n(L*1.02)+' '+n(-H*0.06)+
        ' L'+n(L*1.02)+' '+n(-H*0.36)+
        ' C'+n(L*0.62)+' '+n(-H*0.08)+' '+n(L*0.32)+' '+n(H*0.12)+' '+n(nl*0.2)+' '+n(H*0.22)+' Z"'+
        ' fill="url(#'+gid+')" opacity=".92" clip-path="'+clip+'"/>';
      for(var g1=0;g1<9;g1++){
        var gx=L*(0.10+g1*0.098), gy=H*(0.315-g1*0.058);
        b+='<circle cx="'+n(gx)+'" cy="'+n(gy)+'" r="'+n(H*0.115)+'" fill="none" stroke="'+c1+
          '" stroke-width="'+n(H*0.042)+'" opacity=".9" clip-path="'+clip+'"/>';
        b+='<circle cx="'+n(gx)+'" cy="'+n(gy)+'" r="'+n(H*0.048)+'" fill="'+c2+'" opacity=".65" clip-path="'+clip+'"/>';
      }
      b+='<path d="M'+n(nl*0.2)+' '+n(H*0.60)+' C'+n(L*0.34)+' '+n(H*0.48)+' '+n(L*0.64)+' '+n(H*0.30)+' '+n(L*1.02)+' '+n(H*0.10)+
        '" fill="none" stroke="#FFFFFF" stroke-width="'+n(H*0.016)+'" opacity=".45" clip-path="'+clip+'"/>';
    }
    else if(pid==='carbon'){
      /* 碳纤：斜向织纹，足够密才看得出是碳布 */
      defs+='<pattern id="'+id+'cf" width="1.05" height="1.05" patternUnits="userSpaceOnUse" patternTransform="rotate(38)">'+
        '<rect width="1.05" height="1.05" fill="'+c1+'" opacity=".17"/>'+
        '<rect width=".52" height="1.05" fill="'+c2+'" opacity=".23"/>'+
        '<path d="M0 1.05 L1.05 0" stroke="#000000" stroke-width=".10" opacity=".22"/></pattern>';
      b+='<rect x="0" y="'+n(TOP*1.2)+'" width="'+n(L*1.02)+'" height="'+n(H*2.2)+'" fill="url(#'+id+'cf)" clip-path="'+clip+'"/>';
      b+='<path d="M0 '+n(H*0.30)+' L'+n(L*1.02)+' '+n(-H*0.30)+'" stroke="'+c2+'" stroke-width="'+n(H*0.02)+'" opacity=".5" clip-path="'+clip+'"/>';
    }
    else if(pid==='sakura'){
      /* 樱吹雪：花瓣从机头向后飘散，越往后越疏 */
      for(var k1=0;k1<38;k1++){
        var px=nl*1.0+rnd()*(L-nl*1.1-tl*0.5);
        var py=TOP*0.92+rnd()*H*0.84;
        var rr=H*(0.070+rnd()*0.105), rot=rnd()*360;
        b+='<g transform="translate('+n(px)+','+n(py)+') rotate('+n(rot)+')" clip-path="'+clip+'">'+
          '<ellipse rx="'+n(rr)+'" ry="'+n(rr*0.50)+'" fill="'+(k1%3?c1:c2)+'" opacity="'+(0.62+rnd()*0.33).toFixed(2)+'"/>'+
          '<ellipse cx="'+n(rr*0.58)+'" cy="'+n(rr*0.10)+'" rx="'+n(rr*0.64)+'" ry="'+n(rr*0.30)+'" fill="'+c2+'" opacity=".42"/></g>';
      }
      for(var k2=0;k2<10;k2++){
        var tx=nl*1.1+rnd()*(L-nl*1.2-tl*0.6), ty=TOP*0.86+rnd()*H*0.7;
        var tr=H*(0.030+rnd()*0.030);
        b+='<circle cx="'+n(tx)+'" cy="'+n(ty)+'" r="'+n(tr)+'" fill="'+c2+'" opacity=".55" clip-path="'+clip+'"/>';
      }
    }
    else if(pid==='sunset'){
      /* 赤道落日：下半身暖色渐层 + 一轮压在水线上的落日 */
      defs+='<linearGradient id="'+gid+'" x1="0" y1="1" x2="0" y2="0">'+
        '<stop offset="0" stop-color="'+c2+'" stop-opacity=".92"/>'+
        '<stop offset=".48" stop-color="'+c1+'" stop-opacity=".72"/>'+
        '<stop offset="1" stop-color="'+c1+'" stop-opacity="0"/></linearGradient>';
      b+='<rect x="0" y="'+n(-H*0.06)+'" width="'+n(L*1.02)+'" height="'+n(H*0.70)+'" fill="url(#'+gid+')" clip-path="'+clip+'"/>';
      b+='<circle cx="'+n(L*0.74)+'" cy="'+n(H*0.26)+'" r="'+n(H*0.32)+'" fill="#FFD9A0" opacity=".95" clip-path="'+clip+'"/>';
      b+='<circle cx="'+n(L*0.74)+'" cy="'+n(H*0.26)+'" r="'+n(H*0.42)+'" fill="'+c1+'" opacity=".30" clip-path="'+clip+'"/>';
      for(var u1=0;u1<4;u1++){
        b+='<rect x="0" y="'+n(H*(0.26+u1*0.075))+'" width="'+n(L*1.02)+'" height="'+n(H*(0.030-u1*0.005))+'" fill="'+c2+'" opacity="'+(0.55-u1*0.10).toFixed(2)+'" clip-path="'+clip+'"/>';
      }
    }
    else if(pid==='aurora'){
      /* 极光：两条流动光带 + 细星点 */
      defs+='<linearGradient id="'+gid+'" x1="0" y1="0" x2="1" y2=".2">'+
        '<stop offset="0" stop-color="'+c1+'" stop-opacity="0"/>'+
        '<stop offset=".28" stop-color="'+c1+'" stop-opacity=".88"/>'+
        '<stop offset=".64" stop-color="'+c2+'" stop-opacity=".92"/>'+
        '<stop offset="1" stop-color="'+c2+'" stop-opacity="0"/></linearGradient>';
      b+='<path d="M0 '+n(H*0.40)+' C'+n(L*0.28)+' '+n(-H*0.10)+' '+n(L*0.56)+' '+n(H*0.36)+' '+n(L*1.02)+' '+n(-H*0.16)+
        ' L'+n(L*1.02)+' '+n(H*0.06)+' C'+n(L*0.58)+' '+n(H*0.52)+' '+n(L*0.30)+' '+n(H*0.10)+' 0 '+n(H*0.60)+' Z"'+
        ' fill="url(#'+gid+')" opacity=".80" clip-path="'+clip+'"/>';
      b+='<path d="M0 '+n(H*0.20)+' C'+n(L*0.30)+' '+n(-H*0.26)+' '+n(L*0.62)+' '+n(H*0.14)+' '+n(L*1.02)+' '+n(-H*0.34)+
        '" fill="none" stroke="'+c1+'" stroke-width="'+n(H*0.075)+'" opacity=".55" stroke-linecap="round" clip-path="'+clip+'"/>';
      b+='<path d="M0 '+n(H*0.56)+' C'+n(L*0.34)+' '+n(H*0.20)+' '+n(L*0.64)+' '+n(H*0.48)+' '+n(L*1.02)+' '+n(H*0.10)+
        '" fill="none" stroke="'+c2+'" stroke-width="'+n(H*0.040)+'" opacity=".60" stroke-linecap="round" clip-path="'+clip+'"/>';
      for(var a1=0;a1<22;a1++){
        var ax=nl+rnd()*(L-nl-tl), ay=TOP*0.9+rnd()*H*0.8;
        b+='<circle cx="'+n(ax)+'" cy="'+n(ay)+'" r="'+n(H*0.018)+'" fill="#EAFBFA" opacity="'+(0.35+rnd()*0.55).toFixed(2)+'" clip-path="'+clip+'"/>';
      }
    }
    else if(P.custom){
      /* 自定义彩绘（v4.0）：玩家在「彩绘工坊」里挑图案 / 配色 / 位置 / 角度。
         图案沿机身横向铺开（约 58% 机长），「厚度」控制纵向高度，
         「密度」控制重复数量，和预设彩绘一样按完整机身轮廓裁剪。 */
      var cpos=Math.max(0,Math.min(1,P.pos==null?0.5:+P.pos));
      var chh=Math.max(0.06,Math.min(0.92,P.h==null?0.30:+P.h));
      var cang=(+P.angle||0)*Math.PI/180;
      var cden=Math.max(1,Math.min(7,Math.round(+P.density||3)));
      var nc=nl+(L-nl-tl)*cpos;
      var cband=H*chh;
      var span=Math.min(L-nl*0.5,Math.max(cband*2.6,(L-nl-tl)*0.58));
      var x0=Math.max(nl*0.10,Math.min(nc-span/2,L-span));
      var x1=x0+span;
      var sw=x1-x0;
      var tilt=Math.tan(cang)*sw;
      var sh=P.shape||'stripe';
      var bar=function(yTop,thick,fill,op){
        return '<path d="M'+n(x0)+' '+n(yTop)+' L'+n(x1)+' '+n(yTop+tilt)+
          ' L'+n(x1)+' '+n(yTop+tilt+thick)+' L'+n(x0)+' '+n(yTop+thick)+' Z"'+
          ' fill="'+fill+'"'+(op!=null?' opacity="'+op+'"':'')+' clip-path="'+clip+'"/>';
      };
      if(sh==='stripe'){
        var gap=cband/cden;
        for(var k1=0;k1<cden;k1++){
          b+=bar(-cband/2+k1*gap,gap*0.62,(k1%2)?c2:c1,k1%2?0.90:0.96);
        }
      }
      else if(sh==='chevron'){
        var ah=cband*0.50, aw=Math.min(sw/cden*0.92,Math.max(cband*1.05,sw/cden*0.60));
        for(var k2=0;k2<cden;k2++){
          var cx2=x0+sw*(k2+0.12)/cden;
          b+='<path d="M'+n(cx2)+' '+n(-ah)+' L'+n(cx2+aw)+' 0 L'+n(cx2)+' '+n(ah)+
            ' L'+n(cx2+aw*0.36)+' '+n(ah)+' L'+n(cx2+aw*1.36)+' 0 L'+n(cx2+aw*0.36)+' '+n(-ah)+' Z"'+
            ' fill="'+((k2%2)?c2:c1)+'" opacity=".94" clip-path="'+clip+'"/>';
        }
      }
      else if(sh==='dots'){
        b+=bar(-cband*0.5,cband,c1,0.13);
        var dn=cden*11;
        for(var k3=0;k3<dn;k3++){
          var dx=x0+rnd()*sw, dy=(rnd()-0.5)*cband*0.98;
          var dr=cband*(0.045+rnd()*0.085);
          b+='<circle cx="'+n(dx)+'" cy="'+n(dy)+'" r="'+n(dr)+'" fill="'+((k3%3)?c1:c2)+'" opacity="'+(0.55+rnd()*0.45).toFixed(2)+'" clip-path="'+clip+'"/>';
        }
      }
      else if(sh==='checker'){
        var cols=Math.max(3,cden*2), cw=sw/cols;
        var rows=Math.max(2,Math.round(cband/cw));
        for(var r1=0;r1<rows;r1++){
          for(var c4=0;c4<cols;c4++){
            if((r1+c4)%2) continue;
            var bx0=x0+c4*cw, by0=-cband/2+r1*cw;
            b+='<path d="M'+n(bx0)+' '+n(by0)+' L'+n(bx0+cw)+' '+n(by0+tilt/cols)+
              ' L'+n(bx0+cw)+' '+n(by0+tilt/cols+cw)+' L'+n(bx0)+' '+n(by0+cw)+' Z"'+
              ' fill="'+c1+'" opacity=".88" clip-path="'+clip+'"/>';
          }
        }
      }
      else if(sh==='gradient'){
        defs+='<linearGradient id="'+gid+'" x1="0" y1="0" x2="1" y2="0">'+
          '<stop offset="0" stop-color="'+c1+'" stop-opacity=".10"/>'+
          '<stop offset=".28" stop-color="'+c1+'" stop-opacity=".96"/>'+
          '<stop offset="1" stop-color="'+c2+'" stop-opacity=".55"/></linearGradient>';
        b+='<path d="M'+n(x0)+' '+n(-cband*0.78)+' L'+n(x1)+' '+n(-cband*0.78+tilt)+
          ' L'+n(x1)+' '+n(cband*0.78+tilt)+' L'+n(x0)+' '+n(cband*0.78)+' Z"'+
          ' fill="url(#'+gid+')" clip-path="'+clip+'"/>';
      }
      else { /* brush：手绘笔触 */
        for(var k4=0;k4<cden+1;k4++){
          var by1=(k4-cden/2)*(cband/(cden+1))*1.15;
          var wgt=cband*(0.08+rnd()*0.13);
          b+='<path d="M'+n(x0)+' '+n(by1)+
            ' C'+n(x0+sw*0.32)+' '+n(by1-cband*0.34)+' '+n(x0+sw*0.62)+' '+n(by1+cband*0.38)+' '+n(x1)+' '+n(by1+tilt)+
            '" fill="none" stroke="'+((k4%2)?c2:c1)+'" stroke-width="'+n(wgt)+
            '" stroke-linecap="round" opacity="'+(0.6+rnd()*0.38).toFixed(2)+'" clip-path="'+clip+'"/>';
        }
      }
    }

    return {defs:defs,body:b};
  }

  /* ---------- 航徽 ---------- */
  var LOGOS=[['wing','翼'],['star','星'],['circle','环'],['tri','三角'],['chev','双箭'],
    ['bird','飞鸟'],['globe','地球'],['letter','字母'],['crescent','新月'],['flower','花瓣'],
    ['kite','风筝'],['hex','六边']];

  function logoMark(kind,color,o){
    o=o||{}; var s=o.size||10, x=o.x||0, y=o.y||0, c=color||'#fff';
    var open='<g transform="translate('+n(x-s/2)+','+n(y-s/2)+') scale('+n(s/24)+')" fill="'+c+'">';
    switch(kind){
      case 'star': return open+'<path d="M12 1l3.1 6.6 7.1.9-5.2 4.9 1.4 7L12 17l-6.4 3.4 1.4-7L1.8 8.5l7.1-.9z"/></g>';
      case 'circle': return open+'<circle cx="12" cy="12" r="9.2" fill="none" stroke="'+c+'" stroke-width="3"/><circle cx="12" cy="12" r="3.4"/></g>';
      case 'tri': return open+'<path d="M12 2l10 19H2z"/></g>';
      case 'chev': return open+'<path d="M3 3h7l5 6-5 6H3l5-6z"/><path d="M11 3h7l5 6-5 6h-7l5-6z" opacity=".65"/></g>';
      case 'bird': return open+'<path d="M2 14c4.6.4 7.2-2 9-5.4C13 5 16 3 20 3c-1.6 4-2.6 7-1.6 11.2-2.8-.4-4.6 1-6.4 3.4L8 21l1.4-4.6C6.4 16.6 4 16.2 2 14z"/></g>';
      case 'globe': return open+'<circle cx="12" cy="12" r="9.2" fill="none" stroke="'+c+'" stroke-width="2"/><path d="M2.8 12h18.4M12 2.8c3.4 3.4 3.4 15 0 18.4M12 2.8c-3.4 3.4-3.4 15 0 18.4" fill="none" stroke="'+c+'" stroke-width="1.5"/></g>';
      case 'crescent': return open+'<path d="M15 2a10 10 0 1 0 0 20 8 8 0 1 1 0-20z"/></g>';
      case 'flower': return open+'<path d="M12 2c2.4 0 4 2.6 3.2 4.8C17.4 5.2 20.6 6 21.4 8.4c.8 2.4-1.4 4.6-3.9 4.4 2.3 1.4 2.3 4.9 0 6.3-2.2 1.3-4.8-.3-5.5-2.6-.7 2.3-3.3 3.9-5.5 2.6-2.3-1.4-2.3-4.9 0-6.3-2.5.2-4.7-2-3.9-4.4C3.4 6 6.6 5.2 8.8 6.8 8 4.6 9.6 2 12 2z"/></g>';
      case 'kite': return open+'<path d="M12 1l8 9-8 13-8-13z"/><path d="M12 3.5v17M6.2 10h11.6" stroke="'+(o.hole||'#fff')+'" stroke-width="1.3" opacity=".55"/></g>';
      case 'hex': return open+'<path d="M12 2l8.7 5v10L12 22l-8.7-5V7z" fill="none" stroke="'+c+'" stroke-width="2.6"/><circle cx="12" cy="12" r="3"/></g>';
      case 'letter': return open+'<text x="12" y="18.4" text-anchor="middle" font-family="Inter,Arial" font-size="19" font-weight="800" fill="'+c+'">'+U.esc(o.letter||'A')+'</text></g>';
      case 'wing': return open+'<path d="M1 17c5-1 8-4 10.4-8.2L14 5l2.6 3.6L23 6l-2.2 5.2L15 14l1.6 6-4.4-3.4-4.6 2.2 1-4.4C6 16 3.6 17.4 1 17z"/></g>';
      default: return open+'<path d="M12 2l9 5v10l-9 5-9-5V7z"/></g>';
    }
  }

  /* ---------- 垂尾 ---------- */
  function topYAt(g,x){
    if(x<=g.noseLen) return noseTopY(g,Math.max(0,x)/g.noseLen);
    if(x<=g.L-g.tailLen) return -g.H/2;
    return tailTopY(g,Math.min(1,(x-(g.L-g.tailLen))/g.tailLen));
  }
  function finBase(g){
    var L=g.L,tl=g.tailLen,finH=g.finH;
    var le=L-tl*(g.twin?0.74:0.94);
    var te=Math.min(L-0.3, le+finH*(g.twin?0.44:0.70)+tl*(g.twin?0.14:0.30));
    var tipLE=Math.min(te-finH*0.28, le+finH*0.52);
    var tipTE=Math.min(L-0.2, tipLE+finH*0.34);
    return {le:le,te:te,tipLE:Math.max(le+finH*0.16,tipLE),tipTE:tipTE};
  }
  function finPath(g){
    var f=finBase(g), finH=g.finH;
    var s='M'+n(f.le)+' '+n(topYAt(g,f.le)+0.05);
    /* 背鳍：波音 737/757 那条明显的背脊 */
    if(g.dorsal>0){
      var dl=finH*g.dorsal*1.15;
      s+=' Q'+n(f.le-dl*0.55)+' '+n(topYAt(g,f.le-dl*0.5)+0.05)+' '+n(f.le-dl)+' '+n(topYAt(g,Math.max(g.noseLen,f.le-dl))+0.05);
      s+=' L'+n(f.le-dl*0.98)+' '+n(topYAt(g,Math.max(g.noseLen,f.le-dl))+0.05);
      s+=' Q'+n(f.le-dl*0.24)+' '+n(topYAt(g,f.le-dl*0.3)+0.05)+' '+n(f.le)+' '+n(topYAt(g,f.le)+0.05);
    }
    if(g.twin) s+=' L'+n(f.tipLE)+' '+n(-finH);
    else s+=' C'+n(f.le+finH*0.06)+' '+n(topYAt(g,f.le)-finH*0.28)+' '+n(f.tipLE-finH*0.04)+' '+n(-finH*0.60)+' '+n(f.tipLE)+' '+n(-finH);
    s+=' L'+n(f.tipTE)+' '+n(-finH);
    s+=' L'+n(f.tipTE)+' '+n(topYAt(g,f.tipTE)+0.6);
    for(var i=6;i>=0;i--){
      var x=f.tipTE+(f.le-f.tipTE)*i/6;
      s+=' L'+n(x)+' '+n(topYAt(g,x)+0.05);
    }
    return s+' Z';
  }

  var TAILS=[['solid','纯色'],['split','斜切'],['sash','斜带'],['chevron','人字'],['wave','波浪'],
    ['sunburst','放射'],['dots','圆点'],['flag','条纹'],['grad','渐变'],['stripes3','三线'],
    ['diamond','菱形'],['checker','棋盘'],['bolt','闪电']];

  function tailPattern(id,pat,lv,g,t){
    var fin=finPath(g);
    var L=g.L,H=g.H,finH=g.finH,tl=g.tailLen;
    var fb=finBase(g);
    var bx=L-tl*0.94, top=-finH, ry=tailTopY(g,(bx-(L-tl))/tl);
    var w=finH*0.80, h=finH+ry;
    var yb=topYAt(g,(fb.le+fb.tipTE)/2);
    function fyV(f){return yb+(-finH-yb)*f;}
    function fxLE(f){return fb.le+(fb.tipLE-fb.le)*f;}
    function band(f1,f2,uA,uB,color,op){
      function X(f,u){var l=fxLE(f);return l+(fb.tipTE-l)*u;}
      return '<path d="M'+n(X(f1,uA))+' '+n(fyV(f1))+' L'+n(X(f1,uB))+' '+n(fyV(f1))+
        ' L'+n(X(f2,uB))+' '+n(fyV(f2))+' L'+n(X(f2,uA))+' '+n(fyV(f2))+' Z" fill="'+color+'"'+(op?' opacity="'+op+'"':'')+'/>';
    }
    var s='<clipPath id="'+id+'tc"><path d="'+fin+'"/></clipPath>';
    s+='<path d="'+fin+'" fill="'+lv.tail+'"/>';
    s+='<g clip-path="url(#'+id+'tc)">';
    switch(pat){
      case 'split':
        s+=band(0,1,0.58,1.05,U.shade(lv.tail,24));
        break;
      case 'chevron':
        for(var i=0;i<2;i++){
          var yy=top+h*(0.22+i*0.24);
          s+='<path d="M'+n(bx-6)+' '+n(yy+h*0.12)+' L'+n(bx+w*0.42)+' '+n(yy-h*0.04)+' L'+n(bx+w*1.5)+' '+n(yy+h*0.12)+
            ' L'+n(bx+w*1.5)+' '+n(yy+h*0.20)+' L'+n(bx+w*0.42)+' '+n(yy+h*0.04)+' L'+n(bx-6)+' '+n(yy+h*0.20)+' Z" fill="'+lv.stripe+'"/>';
        }
        break;
      case 'wave':
        s+='<path d="M'+n(bx-6)+' '+n(ry)+' C'+n(bx+w*0.28)+' '+n(top+h*0.5)+' '+n(bx+w*0.62)+' '+n(top+h*0.7)+' '+n(bx+w*1.6)+' '+n(top+h*0.3)+
          ' L'+n(bx+w*1.6)+' '+n(top+h*0.7)+' C'+n(bx+w*0.62)+' '+n(top+h*1.05)+' '+n(bx+w*0.28)+' '+n(top+h*0.86)+' '+n(bx-6)+' '+n(ry+H*0.14)+' Z" fill="'+lv.stripe+'"/>';
        break;
      case 'sunburst':
        var spx=fxLE(0.05)+(fb.tipTE-fxLE(0.05))*0.10, spy=fyV(0.04);
        for(var a=0;a<6;a++){
          var tt2=a/5;
          var tx=fxLE(1)+(fb.tipTE-fxLE(1))*tt2;
          var ty=-finH+(yb+finH)*tt2*0.92;
          var ww=(fb.tipTE-fxLE(1))*0.06+finH*0.01;
          s+='<path d="M'+n(spx)+' '+n(spy)+' L'+n(tx-ww)+' '+n(ty-ww*0.4)+' L'+n(tx+ww*0.6)+' '+n(ty+ww*0.6)+' Z" fill="'+lv.stripe+'" opacity="'+(0.5+a*0.08)+'"/>';
        }
        break;
      case 'dots':
        for(var r=0;r<4;r++)for(var c2=0;c2<4;c2++){
          s+='<circle cx="'+n(bx+w*(0.22+c2*0.24))+'" cy="'+n(top+h*(0.18+r*0.20))+'" r="'+n(H*0.05)+'" fill="'+lv.stripe+'" opacity="'+(0.9-r*0.12)+'"/>';
        }
        break;
      case 'flag':
        s+=band(0.50,0.60,0,1.05,lv.stripe);
        s+=band(0.62,0.68,0,1.05,lv.belly);
        break;
      case 'sash':
        s+='<path d="M'+n(bx-8)+' '+n(ry)+' L'+n(bx+w*1.7)+' '+n(top)+' L'+n(bx+w*1.7)+' '+n(top+h*0.22)+' L'+n(bx-8)+' '+n(ry-H*0.22)+' Z" fill="'+lv.stripe+'"/>';
        break;
      case 'grad':
        s+='<linearGradient id="'+id+'tg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="'+U.shade(lv.tail,32)+'"/><stop offset="1" stop-color="'+U.shade(lv.tail,-30)+'"/></linearGradient>';
        s+='<rect x="'+n(bx-10)+'" y="'+n(top-10)+'" width="'+n(w*2.6)+'" height="'+n(h*2.4)+'" fill="url(#'+id+'tg)"/>';
        break;
      case 'stripes3':
        s+=band(0.42,0.48,0,1.05,lv.stripe,0.95);
        s+=band(0.54,0.60,0,1.05,lv.stripe,0.78);
        s+=band(0.66,0.72,0,1.05,lv.stripe,0.6);
        break;
      case 'diamond':
        s+='<path d="M'+n(bx+w*0.55)+' '+n(top+h*0.10)+' L'+n(bx+w*0.95)+' '+n(top+h*0.42)+' L'+n(bx+w*0.55)+' '+n(top+h*0.74)+' L'+n(bx+w*0.15)+' '+n(top+h*0.42)+' Z" fill="'+lv.stripe+'" opacity=".92"/>';
        break;
      case 'checker':
        for(var cr=0;cr<5;cr++)for(var cc=0;cc<4;cc++){
          if((cr+cc)%2) continue;
          s+='<rect x="'+n(bx+w*(0.14+cc*0.26))+'" y="'+n(top+h*(0.14+cr*0.17))+'" width="'+n(w*0.26)+'" height="'+n(h*0.17)+'" fill="'+lv.stripe+'" opacity=".9"/>';
        }
        break;
      case 'bolt':
        s+='<path d="M'+n(bx+w*0.42)+' '+n(top-4)+' L'+n(bx+w*0.86)+' '+n(top-4)+' L'+n(bx+w*0.52)+' '+n(top+h*0.46)+
          ' L'+n(bx+w*0.78)+' '+n(top+h*0.46)+' L'+n(bx+w*0.20)+' '+n(ry+4)+' L'+n(bx+w*0.40)+' '+n(top+h*0.54)+
          ' L'+n(bx+w*0.14)+' '+n(top+h*0.54)+' Z" fill="'+lv.stripe+'"/>';
        break;
    }
    s+='</g>';
    /* 尾翼光照：左上亮、右下暗 */
    s+='<g clip-path="url(#'+id+'tc)">'+
      '<path d="M'+n(fb.le-finH*0.3)+' '+n(-finH)+' L'+n(fb.tipTE)+' '+n(-finH)+' L'+n(fb.tipTE)+' '+n(yb)+' L'+n(fb.le-finH*0.1)+' '+n(yb)+' Z" fill="#fff" opacity=".10"/>'+
      '<path d="M'+n(fb.tipTE-finH*0.55)+' '+n(-finH)+' L'+n(fb.tipTE+2)+' '+n(-finH)+' L'+n(fb.tipTE+2)+' '+n(yb)+' L'+n(fb.tipTE-finH*0.75)+' '+n(yb)+' Z" fill="#000" opacity=".10"/>'+
      '</g>';
    s+='<g clip-path="url(#'+id+'tc)">'+logoMark(lv.logo,lv.logoColor||'#FFFFFF',{
      x:bx+w*0.48,y:top+h*0.46,size:h*0.27,letter:lv.logoLetter
    })+'</g>';
    s+='<path d="'+fin+'" fill="none" stroke="'+U.shade(lv.tail,-42)+'" stroke-width=".06" opacity=".34"/>';
    return s;
  }

  /* ---------- 发动机 ---------- */
  function engine(x,y,el,er,lv,opt){
    opt=opt||{};
    var base=opt.far?mix(lv.engine||lv.body,'#5A6169',0.5):(lv.engine||mix(lv.body,'#8A9096',0.22));
    if(opt.tail) base=mix(base,U.shade(base,-30),0.42);
    var hi=U.shade(base,26), lo=U.shade(base,-32), edge=U.shade(base,-58);
    var r=er, back=x+el;
    var s='';
    /* 短舱主体 */
    s+='<path d="M'+n(x+r*0.30)+' '+n(y-r*0.99)+
      ' Q'+n(back-el*0.26)+' '+n(y-r*1.00)+' '+n(back-el*0.06)+' '+n(y-r*0.62)+
      ' Q'+n(back)+' '+n(y-r*0.36)+' '+n(back)+' '+n(y)+
      ' Q'+n(back)+' '+n(y+r*0.36)+' '+n(back-el*0.06)+' '+n(y+r*0.62)+
      ' Q'+n(back-el*0.26)+' '+n(y+r*1.00)+' '+n(x+r*0.30)+' '+n(y+r*0.99)+
      ' Q'+n(x+r*0.01)+' '+n(y+r*0.92)+' '+n(x+r*0.01)+' '+n(y)+
      ' Q'+n(x+r*0.01)+' '+n(y-r*0.92)+' '+n(x+r*0.30)+' '+n(y-r*0.99)+' Z" fill="'+base+'" stroke="'+edge+'" stroke-width="'+n(Math.max(.05,r*(opt.tail?0.11:0.07)))+'"/>';
    /* 进气口 */
    s+='<ellipse cx="'+n(x+r*0.10)+'" cy="'+n(y)+'" rx="'+n(r*0.24)+'" ry="'+n(r*0.95)+'" fill="'+U.shade(base,10)+'" stroke="'+edge+'" stroke-width=".07"/>';
    s+='<ellipse cx="'+n(x+r*0.14)+'" cy="'+n(y)+'" rx="'+n(r*0.15)+'" ry="'+n(r*0.76)+'" fill="#161E25"/>';
    /* 风扇叶片暗示 */
    s+='<ellipse cx="'+n(x+r*0.17)+'" cy="'+n(y-r*0.08)+'" rx="'+n(r*0.055)+'" ry="'+n(r*0.34)+'" fill="#5A6772" opacity=".5"/>';
    /* 唇口高光 */
    s+='<path d="M'+n(x+r*0.10)+' '+n(y-r*0.95)+' A'+n(r*0.24)+' '+n(r*0.95)+' 0 0 1 '+n(x+r*0.10)+' '+n(y+r*0.95)+
      '" fill="none" stroke="#FFFFFF" stroke-width=".085" opacity=".5"/>';
    /* 短舱分缝（风扇罩 / 反推） */
    s+='<path d="M'+n(x+el*0.34)+' '+n(y-r*0.90)+' L'+n(x+el*0.34)+' '+n(y+r*0.86)+'" stroke="'+edge+'" stroke-width=".045" opacity=".55"/>';
    s+='<path d="M'+n(x+el*0.72)+' '+n(y-r*0.72)+' L'+n(x+el*0.72)+' '+n(y+r*0.70)+'" stroke="'+edge+'" stroke-width=".04" opacity=".4"/>';
    /* 顶部高光 / 腹部阴影 */
    s+='<path d="M'+n(x+r*0.70)+' '+n(y-r*0.82)+' L'+n(back-el*0.20)+' '+n(y-r*0.50)+'" stroke="'+hi+'" stroke-width="'+n(r*0.19)+'" opacity=".45" fill="none" stroke-linecap="round"/>';
    s+='<path d="M'+n(x+r*0.70)+' '+n(y+r*0.84)+' L'+n(back-el*0.24)+' '+n(y+r*0.56)+'" stroke="'+lo+'" stroke-width="'+n(r*0.17)+'" opacity=".42" fill="none" stroke-linecap="round"/>';
    /* 尾喷口 + 尾锥 */
    s+='<path d="M'+n(back-el*0.10)+' '+n(y-r*0.46)+' L'+n(back+el*0.04)+' '+n(y-r*0.30)+' L'+n(back+el*0.04)+' '+n(y+r*0.30)+' L'+n(back-el*0.10)+' '+n(y+r*0.46)+' Z" fill="#39424B"/>';
    s+='<ellipse cx="'+n(back+el*0.03)+'" cy="'+n(y)+'" rx="'+n(el*0.04)+'" ry="'+n(r*0.28)+'" fill="#20272E"/>';
    s+='<path d="M'+n(back+el*0.03)+' '+n(y-r*0.20)+' Q'+n(back+el*0.14)+' '+n(y)+' '+n(back+el*0.03)+' '+n(y+r*0.20)+'" fill="none" stroke="#4C565F" stroke-width=".05"/>';
    if(opt.prop){
      /* 涡桨：桨毂 + 四叶 + 桨盘 */
      s+='<ellipse cx="'+n(x-r*0.02)+'" cy="'+n(y)+'" rx="'+n(r*0.18)+'" ry="'+n(r*2.05)+'" fill="#2E3740" opacity=".09"/>';
      s+='<ellipse cx="'+n(x-r*0.02)+'" cy="'+n(y)+'" rx="'+n(r*0.17)+'" ry="'+n(r*1.88)+'" fill="none" stroke="#5A656E" stroke-width=".05" opacity=".22"/>';
      s+='<path d="M'+n(x-r*0.06)+' '+n(y-r*0.19)+' L'+n(x-r*0.10)+' '+n(y-r*1.70)+'" stroke="#3F4952" stroke-width="'+n(r*0.115)+'" stroke-linecap="round"/>';
      s+='<path d="M'+n(x-r*0.06)+' '+n(y+r*0.19)+' L'+n(x-r*0.10)+' '+n(y+r*1.70)+'" stroke="#3F4952" stroke-width="'+n(r*0.115)+'" stroke-linecap="round"/>';
      s+='<circle cx="'+n(x-r*0.04)+'" cy="'+n(y)+'" r="'+n(r*0.21)+'" fill="#39434B" stroke="#242B31" stroke-width=".04"/>';
    }
    return s;
  }

  function pylon(g,x,er,lv,far,dy){
    var y=engineYAt(g,x,er)+(dy||0);
    var top=Math.min(wingUnderY(g,x+er*0.9), y-er*0.62);
    var col=mix(lv.wing||lv.body,far?'#3C4248':'#454C52',far?0.85:0.72);
    return '<path d="M'+n(x+er*0.46)+' '+n(y-er*0.64)+
      ' L'+n(x+er*0.58)+' '+n(top+0.02)+
      ' L'+n(x+er*1.22)+' '+n(top+0.02)+
      ' L'+n(x+er*1.04)+' '+n(y-er*0.42)+' Z" fill="'+col+'" opacity="'+(far?0.88:1)+'" stroke="'+U.shade(col,-30)+'" stroke-width=".035"/>';
  }
  function engineYAt(g,x,er){
    var wy=wingUnderY(g,x+er*0.7);
    /* 上单翼的短舱挂在长挂架下、贴近机身中线；下单翼离翼下缘很近 */
    return Math.min(wy+er*(g.high?1.35:1.05), g.groundY-er-g.H*0.16);
  }

  function farEngines(g,t,lv){
    /* 纯侧视里，只有四发机的远侧短舱会从近侧机翼上方露出来；
       双发/三发机的远侧发动机被机身完全挡住，画了反而像吊在机身上。 */
    if(!t.eng||t.eng<4||t.mount!=='wing') return '';
    var s='', H=g.H, six=t.eng>=6, quad=t.eng>=4;
    var el=six?g.eLen*0.82:(quad?g.eLen*0.84:g.eLen);
    /* 六发（An-225）：每侧三台，从翼根一路排到外侧，侧视里三台要能数得出来 */
    var pts=six?[0.17,0.50,0.83]:(quad?[0.32,0.82]:[0.72]);
    /* 下单翼靠上反角把远侧短舱抬到近侧机翼上方；上单翼（RJ100）两侧几乎等高，
       远侧那对直接和近侧排在同一水平线上才像四发。 */
    var dy=g.high?H*0.05:-H*0.22;
    pts.forEach(function(f){
      var x=g.wingX+g.sweep*f;
      /* 远侧发动机略高（上反角），侧视时从近侧机翼上方探出来，两对短舱叠在一起才像四发。
         挂架在远侧看不见，不画，免得在机翼上留一根悬空的棍子。 */
      var y=engineYAt(g,x,g.eRad*0.90)+dy;
      s+=engine(x,y,el,g.eRad*0.90,lv,{far:true,prop:t.prop});
    });
    return s;
  }
  function nearEngines(g,t,lv){
    if(!t.eng) return '';
    var s='', six=t.eng>=6, quad=t.eng>=4;
    if(t.mount==='wing'||t.mount==='tri'){
      var el=six?g.eLen*0.86:(quad?g.eLen*0.92:g.eLen);
      /* 六发：近侧三台，最内侧一台贴着机身（An-225 的 2 号发动机就在翼根） */
      var pts=g.delta?[0.28,0.60]:(six?[-0.06,0.27,0.61]:(quad?[0.02,0.64]:[-0.14]));
      pts.forEach(function(f){
        var x=g.wingX+g.sweep*f;
        var y=engineYAt(g,x,g.eRad);
        /* 上单翼短舱压在机身旁边，垫一层淡影把它从机身上剥出来 */
        if(g.high) s+='<ellipse cx="'+n(x+el*0.52)+'" cy="'+n(y+g.eRad*0.22)+'" rx="'+n(el*0.50)+'" ry="'+n(g.eRad*1.10)+'" fill="#0F2438" opacity=".10"/>';
        s+=pylon(g,x,g.eRad,lv,false);
        s+=engine(x,y,el,g.eRad,lv,{prop:t.prop});
      });
    }
    if(t.mount==='tail'){
      /* 尾吊短舱贴在机身上：先垫一层接触阴影，否则白色短舱会跟白机身糊在一起 */
      var teX=g.L-g.tailLen*1.25-g.eLen*0.20, teY=-g.H*0.12;
      s+='<ellipse cx="'+n(teX+g.eLen*0.52)+'" cy="'+n(teY+g.eRad*0.16)+'" rx="'+n(g.eLen*0.54)+'" ry="'+n(g.eRad*1.16)+'" fill="#0F2438" opacity=".13"/>';
      s+='<path d="M'+n(teX+g.eLen*0.44)+' '+n(teY-g.eRad*0.86)+' L'+n(teX+g.eLen*0.52)+' '+n(-g.H*0.48)+
        ' L'+n(teX+g.eLen*0.84)+' '+n(-g.H*0.46)+' L'+n(teX+g.eLen*0.76)+' '+n(teY-g.eRad*0.56)+' Z" fill="'+mix(lv.body,'#6E7A84',0.42)+'" opacity=".95"/>';
      s+=engine(teX,teY,g.eLen*0.94,g.eRad*0.88,lv,{tail:true});
    }
    return s;
  }
  function finEngine(g,t,lv){
    if(t.mount!=='tri') return '';
    var t2r=g.H*0.205, t2l=g.tailLen*0.60;
    var t2x=g.L-g.tailLen*1.30, t2y=-g.H*0.5-t2r*0.50;
    var s='';
    s+='<path d="M'+n(t2x+t2l*0.60)+' '+n(t2y-t2r*0.74)+
      ' L'+n(t2x+t2l*0.94)+' '+n(t2y-t2r*0.18)+
      ' L'+n(t2x+t2l*0.98)+' '+n(t2y+t2r*0.64)+
      ' L'+n(t2x+t2l*0.53)+' '+n(t2y+t2r*0.74)+' Z" fill="'+mix(lv.engine||lv.body,'#7A838B',0.35)+'" stroke="'+U.shade(lv.body,-40)+'" stroke-width=".04"/>';
    s+='<path d="M'+n(t2x+t2l*0.28)+' '+n(t2y+t2r*0.94)+' L'+n(t2x+t2l*0.28)+' '+n(-g.H*0.5+0.2)+
      ' L'+n(t2x+t2l*0.86)+' '+n(-g.H*0.5+0.2)+' L'+n(t2x+t2l*0.80)+' '+n(t2y+t2r*0.88)+' Z" fill="'+U.shade(lv.body,-14)+'" opacity=".96"/>';
    s+=engine(t2x,t2y,t2l,t2r,lv,{});
    return s;
  }

  /* 双垂尾（An-225）：两片垂尾装在平尾两端，纯侧视里几乎完全重叠。
     远侧那片先画、略微向前错开一点点压暗，近侧那片再盖上去 ——
     这样能看出是两片，而不是一根独垂尾。偏移量按机径给，任何尺寸都不会走形。 */
  function twinTail(g,lv){
    var fin=finPath(g);
    /* 向后、向上各错开一点点：近侧那片盖住大半，只在后缘与顶端露出第二片，
       这是侧视里唯一能读出「双垂尾」的角度 */
    var dx=g.H*0.20, dy=-g.H*0.20;
    return '<g transform="translate('+n(dx)+','+n(dy)+')">'+
      '<path d="'+fin+'" fill="'+U.shade(lv.tail,-26)+'" stroke="'+U.shade(lv.tail,-52)+'" stroke-width=".035" stroke-linejoin="round"/>'+
      '</g>';
  }
  /* 双垂尾机型的平尾：架在两片垂尾上的高平尾（An-225 的典型剪影）。
     画在垂尾之前，根部被垂尾盖住，只露出前缘与后缘，不会变成悬空的棍子。 */
  function twinStab(g){
    var L=g.L,tl=g.tailLen,H=g.H;
    var x0=L-tl*1.22, x1=L-tl*0.02, dx=x1-x0;
    var y=-H*0.5-H*0.30, h=H*0.46;
    /* 后掠翼形，不是一块方板：前缘从翼根向上收，后缘跟着斜，
       伸到垂尾前缘前面的那一段才有"水平安定面"的样子 */
    return 'M'+n(x0)+' '+n(y+h*0.64)+
      ' L'+n(x0+dx*0.13)+' '+n(y+h*0.02)+
      ' L'+n(x1)+' '+n(y-h*0.12)+
      ' L'+n(x1)+' '+n(y+h*0.26)+
      ' L'+n(x0+dx*0.08)+' '+n(y+h*0.92)+' Z';
  }

  /* ---------- 起落架 ---------- */
  function wheel(cx,cy,r,dark,hub){
    return '<circle cx="'+n(cx)+'" cy="'+n(cy)+'" r="'+n(r)+'" fill="'+dark+'"/>'+
      '<circle cx="'+n(cx)+'" cy="'+n(cy)+'" r="'+n(r*0.42)+'" fill="'+hub+'"/>'+
      '<circle cx="'+n(cx)+'" cy="'+n(cy)+'" r="'+n(r*0.16)+'" fill="'+U.shade(hub,-40)+'"/>';
  }

  function gear(g,t){
    var H=g.H,gY=g.groundY;
    var col='#7B8690', dark='#1C2329', hub='#B9C2CA';
    var r=H*0.135;
    var s='<g>';

    /* ---- 前起落架 ---- */
    var nx=g.noseLen*0.88;
    var strutTop=H*0.24;
    s+='<rect x="'+n(nx-H*0.034)+'" y="'+n(strutTop)+'" width="'+n(H*0.068)+'" height="'+n(gY-r*0.72-strutTop)+'" fill="'+col+'" rx="'+n(H*0.022)+'"/>';
    s+='<rect x="'+n(nx-H*0.034)+'" y="'+n(strutTop)+'" width="'+n(H*0.020)+'" height="'+n(gY-r*0.72-strutTop)+'" fill="'+U.shade(col,16)+'" opacity=".8"/>';
    s+='<rect x="'+n(nx-H*0.072)+'" y="'+n(H*0.30)+'" width="'+n(H*0.144)+'" height="'+n(H*0.048)+'" fill="'+U.shade(col,-16)+'" rx=".06"/>';
    /* 前起舱门 */
    s+='<path d="M'+n(nx-H*0.030)+' '+n(H*0.22)+' l'+n(-H*0.075)+' '+n(H*0.03)+' l0 '+n(H*0.10)+' l'+n(H*0.075)+' '+n(-H*0.02)+' Z" fill="'+U.shade(col,-28)+'" opacity=".9"/>';
    s+='<circle cx="'+n(nx)+'" cy="'+n(gY-r*0.98)+'" r="'+n(r*0.42)+'" fill="'+U.shade(col,-24)+'"/>';
    s+=wheel(nx-r*0.52,gY-r,r*0.92,dark,hub);
    s+=wheel(nx+r*0.52,gY-r,r*0.92,dark,hub);

    /* ---- 主起落架 ---- */
    var kind=g.gear;
    var mx=g.wingX+g.chord*0.92;
    var my=g.high?H*0.18:(g.wingY+g.chord*0.02);
    var wr=(kind==='w6'||kind==='a380')?r*1.02:(kind==='w4'?r*1.0:r);
    var legW=(kind==='w6')?H*0.075:H*0.11;

    /* 支柱 */
    s+='<rect x="'+n(mx-legW*0.5)+'" y="'+n(my)+'" width="'+n(legW)+'" height="'+n(gY-wr*(kind==='w6'?1.55:1.05)-my)+'" fill="'+col+'" rx="'+n(H*0.022)+'" stroke="'+U.shade(col,-30)+'" stroke-width=".04"/>';
    s+='<rect x="'+n(mx-legW*0.5)+'" y="'+n(my)+'" width="'+n(legW*0.3)+'" height="'+n(gY-wr*1.2-my)+'" fill="'+U.shade(col,18)+'" opacity=".8"/>';
    /* 收放作动筒 */
    s+='<path d="M'+n(mx+legW*0.6)+' '+n(gY-wr*1.9)+' L'+n(mx-legW*2.4)+' '+n(my+H*0.10)+'" stroke="'+U.shade(col,-26)+'" stroke-width="'+n(H*0.030)+'" opacity=".9"/>';
    /* 扭力臂 */
    s+='<path d="M'+n(mx-legW*0.5)+' '+n(gY-wr*2.0)+' L'+n(mx-legW*1.5)+' '+n(gY-wr*1.25)+'" stroke="'+col+'" stroke-width="'+n(H*0.026)+'"/>';

    if(kind==='w6'){
      /* 777：三轴六轮小车 */
      s+='<rect x="'+n(mx-wr*2.5)+'" y="'+n(gY-wr*2.0)+'" width="'+n(wr*5.0)+'" height="'+n(wr*0.36)+'" fill="'+col+'" rx=".08"/>';
      s+=wheel(mx-wr*1.85,gY-wr*0.92,wr*0.78,dark,hub);
      s+=wheel(mx-wr*0.62,gY-wr*0.92,wr*0.78,dark,hub);
      s+=wheel(mx+wr*0.62,gY-wr*0.92,wr*0.78,dark,hub);
      s+=wheel(mx+wr*1.85,gY-wr*0.92,wr*0.78,dark,hub);
      s+='<path d="M'+n(mx-wr*1.85)+' '+n(gY-wr*1.9)+' l0 '+n(wr*0.95)+' M'+n(mx+wr*1.85)+' '+n(gY-wr*1.9)+' l0 '+n(wr*0.95)+'" stroke="'+col+'" stroke-width="'+n(H*0.026)+'"/>';
    } else if(kind==='a380'){
      /* A380：前后两组四轮 */
      s+='<rect x="'+n(mx-wr*2.2)+'" y="'+n(gY-wr*1.95)+'" width="'+n(wr*4.4)+'" height="'+n(wr*0.34)+'" fill="'+col+'" rx=".08"/>';
      s+=wheel(mx-wr*1.52,gY-wr*0.88,wr*0.82,dark,hub);
      s+=wheel(mx-wr*0.48,gY-wr*0.88,wr*0.82,dark,hub);
      s+=wheel(mx+wr*0.48,gY-wr*0.88,wr*0.82,dark,hub);
      s+=wheel(mx+wr*1.52,gY-wr*0.88,wr*0.82,dark,hub);
    } else if(kind==='w4'){
      /* 宽体：四轮小车 */
      s+='<rect x="'+n(mx-wr*1.95)+'" y="'+n(gY-wr*1.92)+'" width="'+n(wr*3.9)+'" height="'+n(wr*0.36)+'" fill="'+col+'" rx=".08"/>';
      s+=wheel(mx-wr*1.44,gY-wr*0.88,wr*0.84,dark,hub);
      s+=wheel(mx-wr*0.50,gY-wr*0.88,wr*0.84,dark,hub);
      s+=wheel(mx+wr*0.50,gY-wr*0.88,wr*0.84,dark,hub);
      s+=wheel(mx+wr*1.44,gY-wr*0.88,wr*0.84,dark,hub);
    } else {
      s+=wheel(mx-wr*0.54,gY-wr,wr,dark,hub);
      s+=wheel(mx+wr*0.54,gY-wr,wr,dark,hub);
    }
    /* 主起舱门 */
    s+='<path d="M'+n(mx-legW*1.0)+' '+n(my-H*0.02)+' l'+n(H*0.10)+' '+n(H*0.035)+' l0 '+n(H*0.13)+' l'+n(-H*0.10)+' '+n(-H*0.02)+' Z" fill="'+U.shade(col,-22)+'" opacity=".85"/>';
    s+='</g>';
    return s;
  }

  /* ================= 风挡 + 机头细节（v3.0.9 重做） =================
     v2 的风挡只是一个平涂色块：机身一深就糊成一片，也看不出是几片玻璃。
     这一版把它拆成「前风挡 / 侧窗 / 眉毛窗」三种构件，各片都有深色框架、
     斜向高光和底缘反光；机头再补上雷达罩分缝、空速管与上缘高光。
     参数全部按机径 H 与机头长 nl 归一，任何机型都不会画飞。 */
  function cockpitPanes(g,t){
    var H=g.H,nl=g.noseLen,ky=g.cockpit;
    function pt(q){return n(nl*q[0])+' '+n(-H*q[1]);}
    function P(pts){return 'M'+pts.map(pt).join(' L')+' Z';}
    /* 前风挡：顶边用二次曲线，跟着机身拱顶走，不是一个斜方块 */
    function Q5(a,b,c,d,e){
      return 'M'+pt(a)+' L'+pt(b)+' Q'+pt(c)+' '+pt(d)+' L'+pt(e)+' Z';
    }
    function D(x1,y1,x2,y2){return 'M'+n(nl*x1)+' '+n(-H*y1)+' L'+n(nl*x2)+' '+n(-H*y2);}
    var o={main:'',side:'',brow:'',nav:'',divs:[],browOn:!!M(t.id).brow};
    if(ky==='conc'){
      o.main=Q5([0.610,0.118],[0.800,0.308],[0.950,0.312],[1.104,0.278],[1.024,0.102]);
      o.divs.push(D(0.912,0.298,0.992,0.108));
    } else if(ky==='jumbo'){
      o.main=Q5([0.686,0.170],[0.828,0.376],[0.985,0.380],[1.182,0.346],[1.108,0.164]);
      o.side=P([[1.196,0.344],[1.306,0.324],[1.250,0.160],[1.118,0.158]]);
      o.divs.push(D(0.852,0.348,0.992,0.170),D(1.132,0.338,1.192,0.162));
      o.browOn=true;
    } else if(ky==='boeing'){
      o.main=Q5([0.688,0.130],[0.868,0.314],[0.985,0.318],[1.072,0.288],[0.998,0.120]);
      o.side=P([[1.086,0.290],[1.234,0.264],[1.174,0.106],[1.008,0.104]]);
      o.divs.push(D(0.866,0.312,0.992,0.124),D(1.140,0.280,1.180,0.110));
    } else if(ky==='ejet'){
      o.main=Q5([0.706,0.124],[0.876,0.304],[0.962,0.308],[1.048,0.282],[0.980,0.114]);
      o.side=P([[1.058,0.282],[1.192,0.260],[1.136,0.102],[0.994,0.100]]);
      o.divs.push(D(0.874,0.302,0.978,0.120),D(1.114,0.272,1.148,0.106));
    } else if(ky==='prop'){
      o.main=Q5([0.684,0.126],[0.858,0.294],[0.960,0.298],[1.064,0.260],[0.998,0.114]);
      o.divs.push(D(0.854,0.292,0.972,0.120));
    } else if(ky==='wide'){
      /* 787 / A350 那一整条深色"浣熊眼"：连成一片，只有两道内部框线 */
      o.main=Q5([0.644,0.102],[0.856,0.332],[1.030,0.338],[1.254,0.290],[1.162,0.084]);
      o.divs.push(D(0.912,0.330,1.004,0.108),D(1.078,0.322,1.144,0.102));
    } else if(ky==='il96'){
      /* 伊尔-96：风挡下方还有一排领航员舷窗，全世界独一份 */
      o.main=Q5([0.658,0.124],[0.842,0.320],[0.958,0.326],[1.056,0.296],[0.984,0.114]);
      o.side=P([[1.064,0.294],[1.216,0.270],[1.158,0.104],[0.992,0.102]]);
      o.divs.push(D(0.846,0.316,0.980,0.118),D(1.132,0.286,1.178,0.108));
      o.nav=P([[0.632,0.268],[0.694,0.268],[0.694,0.216],[0.632,0.216]])+
        P([[0.710,0.268],[0.772,0.268],[0.772,0.216],[0.710,0.216]])+
        P([[0.788,0.266],[0.848,0.266],[0.848,0.216],[0.788,0.216]]);
    } else {
      /* airbus */
      o.main=Q5([0.658,0.122],[0.842,0.320],[0.958,0.326],[1.056,0.296],[0.984,0.112]);
      o.side=P([[1.064,0.294],[1.216,0.270],[1.158,0.106],[0.992,0.104]]);
      o.divs.push(D(0.846,0.316,0.980,0.116),D(1.132,0.286,1.178,0.110));
    }
    if(o.browOn){
      /* 眉毛窗：737 经典型 / 757 / 767 / 747 顶上那两小片，MAX 与 787 已经取消 */
      o.brow=P([[0.876,0.350],[0.934,0.386],[0.982,0.378],[0.928,0.342]])+
        P([[0.996,0.340],[1.048,0.374],[1.092,0.364],[1.042,0.330]]);
    }
    return o;
  }

  function windshield(g,t,lv,id){
    var H=g.H,nl=g.noseLen;
    var base=lv.winColor||'#28343F';
    if(U.lum(base)>0.58) base=mix(base,'#8FA6BA',0.42);
    var gTop=mix(U.shade(base,34),'#9FC0D8',0.20), gMid=base, gBot=U.shade(base,-38);
    /* 框架不能跟着机身走：白色机身 + 白框架等于没画。统一压到石墨色 */
    var frame=mix(U.shade(lv.body,-24),'#2B333B',0.60);
    var gid=id+'wsh', sw=Math.max(0.048,H*0.017);   /* 别和机翼的 wg 撞 id */
    var s='<linearGradient id="'+gid+'" x1="0.12" y1="0" x2="0.62" y2="1">'+
      '<stop offset="0" stop-color="'+gTop+'"/>'+
      '<stop offset=".38" stop-color="'+gMid+'"/>'+
      '<stop offset="1" stop-color="'+gBot+'"/></linearGradient>';
    /* 斜向高光带 + 一道细反光，剪进玻璃里才不会溢到机身 */
    var gloss='M'+n(nl*0.60)+' '+n(-H*0.44)+' L'+n(nl*0.86)+' '+n(-H*0.44)+
      ' L'+n(nl*0.74)+' '+n(-H*0.02)+' L'+n(nl*0.52)+' '+n(-H*0.02)+' Z';
    var glossLine='M'+n(nl*0.705)+' '+n(-H*0.355)+' L'+n(nl*0.792)+' '+n(-H*0.075);
    var o=cockpitPanes(g,t), idx=0;
    function pane(d){
      if(!d) return '';
      var cid=id+'wc'+(++idx);
      return '<path d="'+d+'" fill="url(#'+gid+')"/>'+
        '<clipPath id="'+cid+'"><path d="'+d+'"/></clipPath>'+
        '<g clip-path="url(#'+cid+')">'+
          '<path d="'+gloss+'" fill="#FFFFFF" opacity=".11"/>'+
          '<path d="'+glossLine+'" stroke="#FFFFFF" stroke-width="'+n(H*0.011)+'" opacity=".30" fill="none"/>'+
          '<path d="'+d+'" fill="none" stroke="'+U.shade(base,30)+'" stroke-width="'+n(sw*0.55)+'" opacity=".30"/>'+
        '</g>'+
        '<path d="'+d+'" fill="none" stroke="'+frame+'" stroke-width="'+n(sw)+'" stroke-linejoin="round" opacity=".92"/>';
    }
    s+=pane(o.main)+pane(o.side)+pane(o.nav);
    if(o.brow) s+=pane(o.brow);
    /* 中央立柱：两片前风挡之间那道框 */
    s+='<g stroke="'+frame+'" stroke-width="'+n(sw*1.1)+'" opacity=".88" fill="none" stroke-linecap="round">';
    o.divs.forEach(function(d){ s+='<path d="'+d+'"/>'; });
    s+='</g>';
    /* 风挡下沿的金属压条 */
    s+='<path d="M'+n(nl*0.700)+' '+n(-H*0.100)+' L'+n(nl*1.150)+' '+n(-H*0.082)+
      '" stroke="'+U.shade(lv.body,-14)+'" stroke-width="'+n(H*0.016)+'" opacity=".55" fill="none"/>';
    s+='<path d="M'+n(nl*0.700)+' '+n(-H*0.108)+' L'+n(nl*1.150)+' '+n(-H*0.090)+
      '" stroke="#FFFFFF" stroke-width="'+n(H*0.009)+'" opacity=".34" fill="none"/>';
    return s;
  }

  /* 机头细节：雷达罩分缝 + 空速管 + 上缘高光 + 下缘阴影 */
  function noseDetail(g,lv){
    var H=g.H,nl=g.noseLen;
    var seam=U.lum(lv.body)>0.30?U.shade(lv.body,-46):U.shade(lv.body,26);
    var s='';
    /* 雷达罩分缝：机头前段那道弧形接缝，是老飞机最好认的一笔 */
    var sx=nl*0.54;
    s+='<path d="M'+n(sx)+' '+n(noseTopY(g,0.54)+H*0.02)+' Q'+n(sx+H*0.075)+' 0 '+
      n(sx)+' '+n(noseBotY(g,0.54)-H*0.02)+'" fill="none" stroke="'+seam+'" stroke-width=".045" opacity=".30"/>';
    /* 上缘高光：沿机头上轮廓走一条柔光，机头立刻圆起来 */
    var hp='',bp='';
    for(var i=1;i<=10;i++){
      var tt=i/10;
      hp+=(i===1?'M':' L')+n(nl*tt)+' '+n(noseTopY(g,tt)+H*0.042);
      bp+=(i===1?'M':' L')+n(nl*tt)+' '+n(noseBotY(g,tt)-H*0.052);
    }
    s+='<path d="'+hp+'" fill="none" stroke="#FFFFFF" stroke-width=".05" opacity=".26" stroke-linecap="round"/>';
    s+='<path d="'+bp+'" fill="none" stroke="'+U.shade(lv.body,-64)+'" stroke-width=".055" opacity=".18" stroke-linecap="round"/>';
    /* 机头上翻货舱门（An-124 / An-225）：整块机头向上掀起装货，
       侧视就是「机头后一道竖缝 + 沿机背向后一条横缝」，这是它最标志性的一笔 */
    if(g.noseDoor){
      var dx0=nl*1.58;
      s+='<path d="M'+n(dx0)+' '+n(-H*0.5+0.10)+' Q'+n(dx0+H*0.11)+' 0 '+n(dx0)+' '+n(H*0.5-0.10)+'" fill="none" stroke="'+U.shade(lv.body,-70)+'" stroke-width=".12" opacity=".80"/>';
      s+='<path d="M'+n(dx0+H*0.22)+' '+n(-H*0.5+0.11)+' Q'+n(dx0+H*0.33)+' 0 '+n(dx0+H*0.22)+' '+n(H*0.5-0.11)+'" fill="none" stroke="'+seam+'" stroke-width=".05" opacity=".30"/>';
      s+='<path d="M'+n(dx0)+' '+n(-H*0.5+0.10)+' L'+n(dx0+H*1.35)+' '+n(-H*0.5+0.10)+'" fill="none" stroke="'+seam+'" stroke-width=".05" opacity=".38"/>';
    }
    /* 空速管 / 迎角传感器：机头两侧那几根小刺 */
    s+='<g stroke="'+U.shade(lv.body,-52)+'" stroke-width=".028" opacity=".55" stroke-linecap="round">'+
      '<path d="M'+n(nl*0.40)+' '+n(noseBotY(g,0.40)-H*0.014)+' l'+n(-H*0.085)+' '+n(-H*0.008)+'"/>'+
      '<path d="M'+n(nl*0.30)+' '+n(noseBotY(g,0.30)-H*0.010)+' l'+n(-H*0.062)+' '+n(-H*0.006)+'"/>'+
      '</g>';
    return s;
  }

  /* ---------- 客舱细节 ---------- */
  function cabin(g,t,lv,id){
    var H=g.H,L=g.L,nl=g.noseLen,tl=g.tailLen;
    var neck=U.shade(lv.body,-44);
    var dark=lv.winColor||'#28343F';
    var s='<g clip-path="url(#'+id+'fc)">';
    var winC=U.lum(dark)>0.55?dark:mix(dark,'#8FA6BA',0.30);

    /* ---- 风挡（v3.0.9：分片玻璃 + 框架 + 反光） ---- */
    s+=windshield(g,t,lv,id);
    /* ---- 机头细节：雷达罩分缝 / 空速管 / 上缘高光 ---- */
    s+=noseDetail(g,lv);

    var cargo=(t.seats===0);
    var x1=nl*1.38, x2=g.full?L-tl*1.40:L-tl*0.92;
    if(t.mount==='tail') x2=L-tl*1.80;

    if(!cargo){
      /* 客舱窗：按机身长度排布，宽体双排 */
      var rows=g.full?[-H*0.31,H*0.05]:[-H*0.09];
      var gap=Math.max(0.50,H*0.150);
      var cnt=Math.max(3,Math.floor((x2-x1)/gap));
      var ww=Math.min(H*0.090,gap*0.54), wh=Math.min(H*0.078,gap*0.48);
      rows.forEach(function(yy){
        s+='<g fill="'+dark+'" opacity=".85">';
        for(var i=1;i<cnt;i++){
          var wx=x1+(x2-x1)*i/cnt;
          s+='<rect x="'+n(wx)+'" y="'+n(yy-wh*0.5)+'" width="'+n(ww)+'" height="'+n(wh)+'" rx="'+n(wh*0.46)+'"/>';
        }
        s+='</g>';
      });
      /* 舱门 */
      var dH=g.full?H*0.58:H*0.48;
      var dY=g.full?-H*0.40:-H*0.27;
      [0.14,0.47,0.79].forEach(function(f){
        var dx=x1+(x2-x1)*f;
        s+='<rect x="'+n(dx)+'" y="'+n(dY)+'" width="'+n(H*0.155)+'" height="'+n(dH)+'" rx="'+n(H*0.052)+'" fill="none" stroke="'+neck+'" stroke-width=".05" opacity=".42"/>';
      });
      /* 应急出口（窄体机识别点） */
      if(!g.full&&H<5){
        [0.34,0.62].forEach(function(f){
          var dx=x1+(x2-x1)*f;
          s+='<rect x="'+n(dx)+'" y="'+n(dY+H*0.09)+'" width="'+n(H*0.085)+'" height="'+n(dH*0.52)+'" rx=".05" fill="none" stroke="'+neck+'" stroke-width=".04" opacity=".3"/>';
        });
      }
      /* 货舱门 */
      s+='<rect x="'+n(x1+(x2-x1)*0.20)+'" y="'+n(H*0.26)+'" width="'+n(H*0.34)+'" height="'+n(H*0.15)+'" rx=".04" fill="none" stroke="'+neck+'" stroke-width=".045" opacity=".3"/>';
      s+='<rect x="'+n(x1+(x2-x1)*0.64)+'" y="'+n(H*0.26)+'" width="'+n(H*0.34)+'" height="'+n(H*0.15)+'" rx=".04" fill="none" stroke="'+neck+'" stroke-width=".045" opacity=".3"/>';

      if(g.full){
        s+='<line x1="'+n(nl*1.15)+'" y1="'+n(-H*0.10)+'" x2="'+n(L-tl*1.40)+'" y2="'+n(-H*0.10)+'" stroke="'+U.shade(lv.body,-26)+'" stroke-width=".045" opacity=".28"/>';
        s+='<rect x="'+n(x1+(x2-x1)*0.31)+'" y="'+n(-H*0.46)+'" width="'+n(H*0.14)+'" height="'+n(H*0.24)+'" rx="'+n(H*0.05)+'" fill="none" stroke="'+neck+'" stroke-width=".045" opacity=".3"/>';
      }
      if(g.hump){
        /* 上层甲板舷窗：必须落在驼峰范围内，否则会被机身轮廓裁掉 */
        s+='<g fill="'+dark+'" opacity=".8">';
        var hx0=nl*1.24, hx1=L*0.228;
        var hc=Math.max(2,Math.floor((hx1-hx0)/gap));
        for(var j=1;j<hc;j++){
          var hx=hx0+(hx1-hx0)*j/hc;
          s+='<rect x="'+n(hx)+'" y="'+n(-H*0.5-g.hh*0.52)+'" width="'+n(ww)+'" height="'+n(wh)+'" rx="'+n(wh*0.46)+'"/>';
        }
        s+='</g>';
        s+='<line x1="'+n(nl*0.98)+'" y1="'+n(-H*0.5)+'" x2="'+n(hx1+H*0.9)+'" y2="'+n(-H*0.5)+'" stroke="'+U.shade(lv.body,-26)+'" stroke-width=".045" opacity=".28"/>';
      }
    } else {
      /* 货机：大侧门 + 加强框 */
      s+='<rect x="'+n(nl*1.58)+'" y="'+n(-H*0.32)+'" width="'+n(H*1.10)+'" height="'+n(H*0.56)+'" rx=".06" fill="none" stroke="'+neck+'" stroke-width=".05" opacity=".38"/>';
      s+='<path d="M'+n(nl*1.58)+' '+n(-H*0.04)+' L'+n(nl*1.58+H*1.10)+' '+n(-H*0.04)+'" stroke="'+neck+'" stroke-width=".045" opacity=".26"/>';
      s+='<rect x="'+n(nl*1.42)+'" y="'+n(-H*0.36)+'" width="'+n(H*0.06)+'" height="'+n(H*0.64)+'" fill="'+U.shade(lv.body,-16)+'" opacity=".5"/>';
    }
    s+='</g>';
    return s;
  }

  /* ---------- 主渲染 ---------- */
  function render(typeId,lv,opt,idOverride){
    opt=opt||{};
    var t=AC_BY_ID[typeId]; if(!t) return '';
    var g=geo(t), id=idOverride||('ac'+(++uid)+'_');
    var H=g.H,L=g.L,tl=g.tailLen;

    var top=g.finH+H*0.18+1.6;
    var bottom=g.groundY+H*0.14+1.5;
    var vbW=L+10, vbH=top+bottom;
    var p=paint(id,t,g,lv);
    var sp=specialPaint(id,t,g,lv);
    var sz='';
    if(opt.px){ sz=' width="'+opt.px+'" height="'+Math.round(opt.px*vbH/vbW)+'"'; }
    else if(opt.w){ sz=' width="'+opt.w+'"'; }
    else sz=' width="100%"';

    var s='<svg viewBox="-5 '+n(-top)+' '+n(vbW)+' '+n(vbH)+'" xmlns="http://www.w3.org/2000/svg"'+sz+
      ' preserveAspectRatio="xMidYMid meet" role="img" aria-label="'+U.esc(t.name)+'">';

    /* 圆柱光照（用白色/黑色半透明叠层，不破坏涂装颜色） */
    var cyl='<linearGradient id="'+id+'cyl" x1="0" y1="'+n(-H*0.5)+'" x2="0" y2="'+n(H*0.5)+'" gradientUnits="userSpaceOnUse">'+
      '<stop offset="0" stop-color="#FFFFFF" stop-opacity=".30"/>'+
      '<stop offset=".16" stop-color="#FFFFFF" stop-opacity=".12"/>'+
      '<stop offset=".50" stop-color="#000000" stop-opacity="0"/>'+
      '<stop offset=".80" stop-color="#000000" stop-opacity=".15"/>'+
      '<stop offset="1" stop-color="#000000" stop-opacity=".30"/></linearGradient>';
    var wgId=id+'wg';

    s+='<defs>'+p.defs+sp.defs+cyl+
      '<linearGradient id="'+wgId+'" x1="0" y1="0" x2="0" y2="1">'+
        '<stop offset="0" stop-color="'+mix(lv.wing||lv.body,'#A6AFB6',0.60)+'"/>'+
        '<stop offset="0.55" stop-color="'+mix(lv.wing||lv.body,'#79838A',0.78)+'"/>'+
        '<stop offset="1" stop-color="'+mix(lv.wing||lv.body,'#565E64',0.88)+'"/></linearGradient>'+
      '</defs>';

    if(opt.shadow!==false){
      s+='<ellipse cx="'+n(L*0.50)+'" cy="'+n(g.groundY+H*0.05)+'" rx="'+n(L*0.33)+'" ry="'+n(H*0.045)+'" fill="#0F2438" opacity=".12"/>';
      s+='<ellipse cx="'+n(g.wingX+g.chord*0.9)+'" cy="'+n(g.groundY+H*0.03)+'" rx="'+n(L*0.10)+'" ry="'+n(H*0.028)+'" fill="#0F2438" opacity=".10"/>';
    }

    /* 平尾（常规布局在机身之后） */
    if(!g.delta&&!g.ttail){
      s+='<path d="'+(g.twin?twinStab(g):stabPath(g))+'" fill="'+(g.twin?mix(lv.body,'#5B6771',0.62):U.shade(lv.wing||lv.body,-30))+'" stroke="'+(g.twin?U.shade(lv.body,-62):U.shade(lv.wing||lv.body,-48))+'" stroke-width="'+(g.twin?'.09':'.05')+'"/>';
    }
    /* 高翼机的远侧短舱与近侧等高，统一放到机身之后画 */

    /* 机身 */
    /* 整组再裁一次：单个元素万一漏了 clip-path，也不会跑到机身外。
       这里必须用 fclip（完整轮廓，含尾锥）—— 用 bc 会把机尾整个裁掉。 */
    s+='<g clip-path="'+p.fclip+'">'+p.body+sp.body+'</g>';
    s+=cabin(g,t,lv,id);
    /* 圆柱明暗 + 顶缘反光 */
    s+='<rect x="0" y="'+n(-H*0.5)+'" width="'+n(L)+'" height="'+n(H)+'" fill="url(#'+id+'cyl)" clip-path="'+p.fclip+'"/>';
    s+='<path d="'+p.fuse+'" fill="none" stroke="#FFFFFF" stroke-width=".06" opacity=".16"/>';
    s+='<path d="'+p.fuse+'" fill="none" stroke="'+U.shade(lv.body,-56)+'" stroke-width=".055" opacity=".34"/>';

    /* 机翼（高翼也必须画在机身之后：画在前面会被机身整块吃掉，
       只剩发动机悬在半空——RJ100 / ATR 之前就是这个毛病） */
    {
      /* 远侧发动机先画，近侧机翼会压住它的挂架，只让短舱从翼上探出来 */
      s+=farEngines(g,t,lv);
      if(!g.high) s+='<path d="'+wingFairing(g)+'" fill="'+U.shade(lv.body,-6)+'"/>';
      /* 上单翼：先铺翼根整流鼓包，再画翼板，翼板才不是浮在机背上的贴片 */
      if(g.high){
        s+='<path d="'+highWingRoot(g)+'" fill="'+U.shade(lv.body,-12)+'"/>';
        s+='<path d="'+highWingPath(g)+'" fill="'+mix(lv.wing||lv.body,'#C9D0D6',0.32)+'"/>';
        s+='<path d="'+highWingPath(g)+'" fill="none" stroke="'+mix(lv.wing||lv.body,'#2F353A',0.78)+'" stroke-width=".07" stroke-linejoin="round"/>';
        /* 前缘高光：翼面靠这道亮线才立得起来 */
        s+='<path d="M'+n(g.wingX+g.chord*0.05)+' '+n(g.wingY-g.H*0.115)+
          ' L'+n(g.wingX+g.chord*0.70)+' '+n(g.wingY-g.H*0.088)+
          ' L'+n(g.wingX+g.chord*0.97)+' '+n(g.wingY-g.H*0.038)+'" stroke="#FFFFFF" stroke-width=".09" opacity=".55" fill="none" stroke-linecap="round"/>';
        s+='<path d="'+highWingUnderShade(g)+'" fill="#0F2438" opacity=".09"/>';
      } else {
        s+='<path d="'+wingPath(g)+'" fill="url(#'+wgId+')" stroke="'+mix(lv.wing||lv.body,'#2F353A',0.86)+'" stroke-width=".10" stroke-linejoin="round"/>';
      }
      if(g.high) s+='<path d="'+highWingTopLine(g)+'" fill="none" stroke="'+mix(lv.wing||lv.body,'#2F353A',0.86)+'" stroke-width=".09" stroke-linecap="round"/>';
      /* 上单翼：翼板下方给机身拱顶压一道淡影，机翼才像"搭"在机身上 */
      if(g.high) s+='<path d="M'+n(g.wingX+g.chord*0.12)+' '+n(g.wingY+g.H*0.10)+
        ' L'+n(g.wingX+g.chord*0.90)+' '+n(g.wingY+g.H*0.09)+'" stroke="#0F2438" stroke-width="'+n(H*0.05)+'" opacity=".10" fill="none" stroke-linecap="round"/>';
      /* 前缘高光 / 后缘阴影 */
      if(!g.high){
        s+='<path d="M'+n(g.wingX)+' '+n(g.wingY)+' L'+n(g.wingX+g.sweep)+' '+n(g.wingY+g.drop)+'" stroke="#FFFFFF" stroke-width=".07" opacity=".42" fill="none"/>';
        s+='<path d="M'+n(g.wingX+g.sweep)+' '+n(g.wingY+g.drop)+' L'+n(g.wingX+g.sweep+g.chord*0.34)+' '+n(g.wingY+g.drop)+'" stroke="'+mix(lv.wing||lv.body,'#2A3035',0.9)+'" stroke-width=".06" opacity=".5" fill="none"/>';
      } else {
        s+='<path d="M'+n(g.wingX+g.chord*0.10)+' '+n(g.wingY-g.H*0.10)+' L'+n(g.wingX+g.chord*0.94)+' '+n(g.wingY-g.H*0.075)+'" stroke="#FFFFFF" stroke-width=".06" opacity=".35" fill="none"/>';
      }
      /* 襟翼滑轨整流罩 */
      if(!g.high) for(var ft=0;ft<2;ft++){
        var fx=g.wingX+g.chord*(0.56+ft*0.21), fy=wingUnderY(g,fx)+g.wingThick*0.38;
        s+='<path d="M'+n(fx)+' '+n(fy-g.wingThick*0.2)+' q'+n(g.chord*0.048)+' '+n(g.wingThick*0.9)+' 0 '+n(g.wingThick*1.5)+
          ' l'+n(-g.chord*0.034)+' 0 Z" fill="'+mix(lv.wing||lv.body,'#5C6469',0.7)+'" opacity=".9"/>';
      }
      /* 翼梢装置 */
      var tip=g.tip;
      if(!g.delta&&tip!=='none'){
        var wlx=g.wingX+g.sweep+g.chord*0.05, wly=g.wingY+g.drop;
        var tipCol=mix(lv.wing||lv.body,'#4E565C',0.42);
        if(tip==='raked'){
          s+='<path d="M'+n(wlx)+' '+n(wly+g.wingThick*0.45)+' l'+n(H*0.13)+' '+n(-H*0.035)+' l0 '+n(H*0.028)+' l'+n(-H*0.13)+' '+n(H*0.018)+' Z" fill="'+tipCol+'"/>';
        } else if(tip==='shark'){
          s+='<path d="M'+n(wlx)+' '+n(wly+g.wingThick*0.5)+' q'+n(H*0.03)+' '+n(-H*0.10)+' '+n(H*0.045)+' '+n(-H*0.17)+
            ' l'+n(H*0.030)+' '+n(H*0.045)+' q'+n(-H*0.028)+' '+n(H*0.10)+' '+n(-H*0.045)+' '+n(H*0.15)+' Z" fill="'+tipCol+'"/>';
        } else {
          s+='<path d="M'+n(wlx)+' '+n(wly+g.wingThick*0.6)+' l'+n(H*0.030)+' '+n(-H*0.155)+' l'+n(H*0.032)+' '+n(H*0.028)+' l'+n(-H*0.012)+' '+n(H*0.145)+' Z" fill="'+tipCol+'"/>';
        }
      } else if(H>3.4&&!g.delta&&lv.winglet!==false){
        var wlx2=g.wingX+g.sweep+g.chord*0.05, wly2=g.wingY+g.drop;
        s+='<path d="M'+n(wlx2)+' '+n(wly2+g.wingThick*0.6)+' l'+n(H*0.028)+' '+n(-H*0.10)+' l'+n(H*0.028)+' '+n(H*0.026)+' l'+n(-H*0.010)+' '+n(H*0.092)+' Z" fill="'+mix(lv.wing||lv.body,'#4E565C',0.45)+'"/>';
      }
    }

    /* 近侧发动机 */
    s+=nearEngines(g,t,lv);
    /* 起落架（飞行中可收起） */
    if(!opt.noGear) s+=gear(g,t);
    /* 垂尾：双垂尾机型先垫一片远侧垂尾，否则侧视里看不出是两片 */
    if(g.twin&&!g.ttail) s+=twinTail(g,lv);
    s+=tailPattern(id,lv.tailPattern||'solid',lv,g,t);

    /* T 尾 */
    if(g.ttail&&!g.delta){
      var fb=finBase(g);
      s+='<path d="M'+n(fb.tipLE-0.15)+' '+n(-g.finH)+' L'+n(fb.tipTE+0.35)+' '+n(-g.finH-g.H*0.095)+
        ' L'+n(fb.tipTE+0.30)+' '+n(-g.finH+g.H*0.038)+' L'+n(fb.tipLE+0.05)+' '+n(-g.finH+g.H*0.058)+' Z" fill="'+U.shade(lv.wing||lv.body,-30)+'" stroke="'+U.shade(lv.wing||lv.body,-48)+'" stroke-width=".04"/>';
    }
    /* 三发 */
    s+=finEngine(g,t,lv);

    /* APU 尾锥排气 */
    s+='<ellipse cx="'+n(L-0.35)+'" cy="'+n(-g.H*0.055)+'" rx="'+n(g.H*0.055)+'" ry="'+n(g.H*0.075)+'" fill="#2A323A" opacity=".85"/>';

    /* 天线 */
    s+='<path d="M'+n(g.noseLen*1.9)+' '+n(-g.H*0.5)+' l'+n(-g.H*0.02)+' '+n(-g.H*0.055)+' l'+n(g.H*0.03)+' 0 Z" fill="'+U.shade(lv.body,-40)+'" opacity=".8"/>';
    s+='<path d="M'+n(g.L*0.62)+' '+n(-g.H*0.5)+' l'+n(-g.H*0.015)+' '+n(-g.H*0.04)+' l'+n(g.H*0.025)+' 0 Z" fill="'+U.shade(lv.body,-40)+'" opacity=".7"/>';

    /* 机身文字 */
    var textColor=lv.text||U.contrast(lv.body);
    if(lv.showTitle!==false&&lv.title){
      var tx1=g.noseLen*1.50, tw=(L-tl*1.55)-tx1;
      var chars=lv.title.length;
      var cjk=/[\u4e00-\u9fa5]/.test(lv.title);
      var per=cjk?0.98:0.62;
      var fs=Math.min(g.full?H*0.135:H*0.215,tw/Math.max(1,chars*per));
      var ty=g.full?-H*0.02:(g.hump?H*0.14:H*0.02+fs*0.5);
      s+='<text x="'+n(tx1)+'" y="'+n(ty)+'" font-family="Inter,Helvetica,Arial,\'PingFang SC\',\'Microsoft YaHei\',sans-serif" font-weight="700" '+
        'font-size="'+n(fs)+'" fill="'+textColor+'" letter-spacing="'+n(fs*0.02)+'">'+U.esc(lv.title)+'</text>';
      if(lv.sub&&H>4.0&&!g.full){
        var fs2=Math.min(fs*0.40,H*0.068);
        s+='<text x="'+n(tx1)+'" y="'+n(ty+fs2*2.0)+'" font-family="Inter,Helvetica,Arial,sans-serif" font-weight="600" '+
          'font-size="'+n(fs2)+'" fill="'+textColor+'" opacity=".5" letter-spacing="'+n(fs2*0.16)+'">'+U.esc(lv.sub)+'</text>';
      }
    }
    if(lv.showReg!==false){
      s+='<text x="'+n(L-tl*0.72)+'" y="'+n(g.full?H*0.30:H*0.22)+'" font-family="Inter,Arial" font-size="'+n(H*0.10)+'" fill="'+textColor+'" opacity=".42" text-anchor="middle">B-'+String(U.hash(typeId)%9000+1000)+'</text>';
    }

    s+='</svg>';
    return s;
  }

  /* 供画布使用 */
  function sprite(typeId,lv,pxw){
    var t=AC_BY_ID[typeId]; if(!t) return null;
    var g=geo(t);
    var top=g.finH+g.H*0.18+1.6;
    var bottom=g.groundY+g.H*0.14+1.5;
    var vbW=g.L+10, vbH=top+bottom;
    var h=Math.round(pxw*vbH/vbW);
    return {svg:renderCached(typeId,lv,{px:pxw,shadow:false}),w:pxw,h:h,
      cx:Math.round(pxw*((g.L/2+5)/vbW)),cy:Math.round(h*top/vbH)};
  }

  function mark(kind,color,size,letter){
    return '<svg viewBox="0 0 24 24" width="'+(size||24)+'" height="'+(size||24)+'" xmlns="http://www.w3.org/2000/svg">'+
      logoMark(kind,color||'#fff',{x:12,y:12,size:24,letter:letter})+'</svg>';
  }

  /* 俯视飞机图标：机头朝上（-y），用于地图 */
  function topPlane(color,size,stroke,sw){
    var s=size||1;
    var st=stroke||(color==='#FFFFFF'?'#8C99A5':'#FFFFFF');
    return '<g transform="scale('+n(s)+')">'+
      '<path d="M0 -1 L0.11 -0.86 L0.13 -0.42 L0.13 0.10 L1.00 0.42 L1.00 0.55 L0.13 0.40 L0.13 0.72 L0.34 0.90 L0.34 1.00 L0 0.92 L-0.34 1.00 L-0.34 0.90 L-0.13 0.72 L-0.13 0.40 L-1.00 0.55 L-1.00 0.42 L-0.13 0.10 L-0.13 -0.42 L-0.11 -0.86 Z" '+
      'fill="'+color+'" stroke="'+st+'" stroke-width="'+(sw||0.06)+'" stroke-linejoin="round"/>'+
      '<path d="M-0.30 -0.04 L-0.30 0.10 L-0.12 0.06 L-0.12 -0.02 Z M0.30 -0.04 L0.30 0.10 L0.12 0.06 L0.12 -0.02 Z" fill="#5C6874" opacity=".85"/>'+
    '</g>';
  }
  function glyph(color,size){
    return topPlane(color||'#102A45',(size||12)/2);
  }

  /* ---------- 渲染缓存 ----------
     一架飞机的 SVG 约 17 KB、生成一次 0.2–0.3 ms。机队 120 架时，
     光是拼字符串 + 让浏览器解析这 2 MB HTML 就要 70 ms 以上，
     切一次机队页就卡一下。但同一机型 + 同一套涂装画出来的东西一模一样，
     所以按「机型 + 涂装签名 + 尺寸选项」缓存成品字符串。
     缓存里的 id 是首次生成时的（如 ac17_），复用时同 id 同内容，
     url(#ac17_fc) 解析到同一份裁剪路径，视觉完全一致。 */
  var _rc={}, _rcN=0, _RC_MAX=80;
  function lvSig(lv){
    if(!lv) return '-';
    var s='';
    for(var k in lv){
      var v=lv[k];
      if(v===undefined) continue;
      if(typeof v==='object') continue;
      s+=k+':'+v+'|';
    }
    return s;
  }
  /* ---------- 渲染缓存 ----------
     缓存的是「把 id 换成占位符」的版本，返回前再把占位符换成一套全新的 id。
     ------------------------------------------------------------
     为什么必须这么做：同一个页面里会同时出现同机型、同涂装的多份 SVG
     （总部大图 + 涂装弹窗预览、机队卡片 + 降落小游戏……）。以前直接把同一份
     字符串返回两次，它们的 clipPath / linearGradient 用的是同一个 id。
     浏览器解析 url(#ac2_tc) 时只认文档里**第一个**同 id 的元素 —— 如果那一份
     正好在 display:none 的容器里（比如已经关掉的涂装弹窗），Chrome 会把这个
     裁剪直接当成「没有」，于是尾翼斜带、机腹色块、窗户遮罩全部跑到机身外面，
     看起来就是「涂装崩坏」。换 id 后每份 SVG 各裁各的，彻底不互相影响。 */
  var _PH='@@ACID@@';
  function materialize(raw){ return raw.split(_PH).join('ac'+(++uid)+'_'); }
  function renderCached(typeId,lv,opt){
    opt=opt||{};
    var key=typeId+'#'+lvSig(lv)+'#'+(opt.px||0)+','+(opt.w||0)+','+(opt.shadow===false?0:1)+','+(opt.noTitle?1:0)+','+(opt.noGear?1:0);
    var hit=_rc[key];
    if(!hit){
      hit=render(typeId,lv,opt,_PH);
      if(_rcN>_RC_MAX){ _rc={}; _rcN=0; }   /* 简单粗暴的整体淘汰，比 LRU 便宜 */
      _rc[key]=hit; _rcN++;
    }
    return materialize(hit);
  }
  window.ACRender={render:renderCached,mark:mark,glyph:glyph,geo:geo,sprite:sprite,topPlane:topPlane,
    clearCache:function(){ _rc={}; _rcN=0; },
    STYLES:STYLES,TAILS:TAILS,LOGOS:LOGOS,MODEL:MODEL};
})();
