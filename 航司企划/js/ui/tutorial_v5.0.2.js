/* ============================================================
   手拉手教程（底部常驻条版本，不遮挡任何界面）
   ============================================================ */
(function(){
  var steps=[
    {t:'欢迎登机',d:'这里是你的全球航线图，亮色弧线就是你的航线，上面的小飞机都是在飞的航班。左边一栏按七大地理分区选机场，点三字码就能看详情。',
      go:{view:'map'},btn:'看一下地图',check:function(g){return g.tutorial.flags&&g.tutorial.flags.go0;}},
    {t:'认识你的钱包',d:'开局 ¥800 万。一架支线客机的押金就会花掉近三分之一——现金是你最稀缺的资源。',
      go:{view:'market'},btn:'去购机市场',check:function(g){return (g.tutorial.flags&&g.tutorial.flags.go1)||g.fleet.length>=1;}},
    {t:'租下第一架飞机',d:'选一架支线客机：C909、ATR72 都很适合起步。点「租赁」，押金为 3 个月租金。',
      go:{view:'market'},btn:'打开购机市场',check:function(g){return g.fleet.length>=1;}},
    {t:'开通第一条航线',d:'从你的基地出发，挑一个 600–1200km 的目的地。点「配置」先定票价和客舱产品，看到单班利润再付许可费——也可以直接「开通并派机」一步到位。',
      go:{view:'routes'},btn:'开通航线',check:function(g){return g.routes.length>=1;}},
    {t:'把飞机派上去',d:'到「航线」页点「选择飞机」，会列出每架飞机在这条航线上的日均客流与日利润；也可以去「机队」点「指派航线」。注意航程匹配。',
      go:{view:'routes'},btn:'去航线页',check:function(g){return g.fleet.some(function(a){return !!a.routeId;});}},
    {t:'让时间跑起来',d:'右上角可以调 2×/4×/8× 加速。收入会随每个航班落地结算。',
      go:{view:'map'},btn:'看首飞',check:function(g){return g.stats.flights>=1;}},
    {t:'飞机也会老',d:'机况随飞行下降，低于 40% 上座率受损。到「机队」点一次「一键检修」，整队一起进厂，屏幕不会跳。机队还很新的时候，直接点右下角「下一步」继续。',
      go:{view:'fleet'},btn:'去一键检修',
      /* 机况都还很新时，检修按钮本来就该是灰的：把主按钮换成「下一步」，别让人卡在这一步 */
      alt:'机况还很新，下一步',
      altWhen:function(g){return !g.fleet.length||g.fleet.every(function(a){return a.cond>=95;});},
      check:function(g){return !!(g.tutorial.flags&&g.tutorial.flags.maint);}},
    {t:'卖出更好的体验',d:'同样的航线，服务更好的航司票价更高、上座更满。去「服务」升级一项。',
      go:{view:'service'},btn:'去服务',check:function(g){var s=g.service;return (s.cabin+s.catering+s.lounge+s.ife+s.crew)>5;}},
    {t:'通行证与扩张',d:'每飞一班都在攒航司通行证经验，升级能领现金、声望和限定涂装。够了就开新基地。',
      go:{view:'pass'},btn:'看通行证',check:function(){return true;}}
  ];

  var idx=0, active=false, el=null, altNow=false;

  function setOn(on){
    document.getElementById('screen-game').classList.toggle('coach-on',on);
  }

  function cur(){return steps[Math.min(idx,steps.length-1)];}

  /* 某一步在当前存档里没有可做的动作时，用它自带的备选动作代替 */
  function altOn(s){
    if(!s||!s.altWhen||!State.G) return false;
    try{return !!s.altWhen(State.G);}catch(e){return false;}
  }

  function init(){
    el=document.getElementById('coach');
    var g=State.G;
    if(!g) return;
    if(g.tutorial.skipped||g.tutorial.done){el.classList.add('hidden');setOn(false);active=false;return;}
    idx=g.tutorial.step||0;
    active=true;
    render();
  }

  function render(){
    var g=State.G;
    if(!active||!g) return;
    var s=cur();
    altNow=altOn(s);
    el.classList.remove('hidden');
    el.innerHTML=
      '<div class="coach-step">'+String(Math.min(idx+1,steps.length)).padStart(2,'0')+' / '+String(steps.length).padStart(2,'0')+'</div>'+
      '<div class="coach-main"><h4>'+s.t+'</h4><p>'+s.d+'</p></div>'+
      '<div class="coach-act">'+
        (altNow
          ? '<button class="btn" data-act="coach-next">'+U.esc(s.alt||'下一步')+'</button>'
          : '<button class="btn" data-act="coach-go">'+s.btn+'</button>'+
            '<button class="coach-next" data-act="coach-next">跳过这一步</button>')+
      '<button class="coach-skip" data-act="coach-skip">跳过教程</button></div>';
    setOn(true);
    highlight(s.go&&s.go.view);
  }

  function highlight(view){
    document.querySelectorAll('.rail button').forEach(function(b){
      b.classList.toggle('coach-hl', !!view && b.dataset.view===view);
    });
  }

  function go(){
    var s=steps[Math.min(idx,steps.length-1)];
    var g=State.G;
    if(g){g.tutorial.flags=g.tutorial.flags||{};g.tutorial.flags['go'+idx]=true;}
    if(s.go&&s.go.view&&window.App) App.switchView(s.go.view);
    if(idx===steps.length-1) finish();
  }

  function check(){
    var g=State.G; if(!g||!active) return;
    var s=cur();
    if(!s) return;
    // 备选状态翻转（比如机况掉到 95% 以下）时刷新按钮
    var a=altOn(s);
    if(a!==altNow){altNow=a;render();}
    if(idx>=steps.length-1) return;
    if(!s.check) return;
    if(s.check(g)) advance();
  }

  function advance(){
    var g=State.G;
    idx++;
    g.tutorial.step=Math.min(idx,steps.length-1);
    render();
    UI.toast('教程进度',steps[Math.min(idx,steps.length-1)].t,'good');
  }

  /* 只跳过当前这一步：某一步在玩家当前存档里没法完成时的兜底 */
  function next(){
    var g=State.G; if(!g||!active) return;
    if(idx>=steps.length-1){finish();return;}
    idx++;
    g.tutorial.step=Math.min(idx,steps.length-1);
    render();
    UI.toast('已跳过这一步','下一步：'+steps[Math.min(idx,steps.length-1)].t,'');
  }

  function finish(){
    var g=State.G;
    g.tutorial.done=true;
    active=false;
    el.classList.add('hidden');
    setOn(false);
    highlight(null);
    UI.toast('教程完成','自由经营吧，祝你好运','gold');
    State.emit('tutorial');
  }

  function skip(){
    var g=State.G;
    g.tutorial.skipped=true;
    active=false;
    el.classList.add('hidden');
    setOn(false);
    highlight(null);
    State.emit('tutorial');
  }

  function setFlag(k){
    var g=State.G; if(!g)return;
    g.tutorial.flags=g.tutorial.flags||{};
    g.tutorial.flags[k]=true;
  }

  window.Tutorial={init:init, check:check, go:go, skip:skip, next:next, finish:finish, setFlag:setFlag,
    get active(){return active;}};
})();
