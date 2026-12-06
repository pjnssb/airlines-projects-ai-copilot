/* ============================================================
   飞行事故与安全
   —— 三档事故、飞行员培训、报纸与调查报告的数据生成
   ============================================================ */
(function(){
  function G(){return State.G;}
  function rnd(a,b){return a+Math.random()*(b-a);}
  function irnd(a,b){return Math.floor(rnd(a,b+1));}
  function pick(a){return a[Math.floor(Math.random()*a.length)];}
  function clamp(v,a,b){return v<a?a:(v>b?b:v);}

  /* 每班基础事故率：约 1 / 1176 班。培训拉满仍保留 38%，即约 1 / 3100 班 */
  var BASE_RATE=0.00085;

  var TRAIN=[
    {lv:0,name:'基础带飞',mult:1.00,cost:0,
      desc:'航校刚毕业的学员，靠机长带飞积累小时数，处置裕度最窄。'},
    {lv:1,name:'标准训练',mult:0.84,cost:900000,
      desc:'完整机型改装与年度复训，标准操作程序开始稳定下来。'},
    {lv:2,name:'模拟机强化',mult:0.70,cost:2400000,
      desc:'每季度全动模拟机科目，发动机失效、风切变、复飞都反复练过。'},
    {lv:3,name:'全天候资质',mult:0.58,cost:5200000,
      desc:'低能见度与侧风起降专项，坏天气不再靠运气硬撑。'},
    {lv:4,name:'LOFT 进阶',mult:0.47,cost:10000000,
      desc:'航线飞行训练配合机组资源管理，把「人的失误」压到最低。'},
    {lv:5,name:'教员级标准',mult:0.38,cost:18000000,
      desc:'全员教员级带飞，检查单与交叉监控成为本能反应。'}
  ];

  var TIERS={
    minor:{
      key:'minor',name:'轻微事故',short:'轻微',fine:[30000,90000],rep:[0.8,1.6],news:false,
      phases:['滑行','推出','起飞滑跑','着陆滑跑'],
      /* 每条原因自带 ph（发生阶段）/ k（短语标签）/ dmg（损伤描述），
         避免「阶段」与「原因」各自随机抽导致报纸自相矛盾 */
      causes:[
        {c:'滑行中翼尖与廊桥剐蹭',k:'翼尖剐蹭',ph:'滑行',
         d:'机组在窄滑行道上转弯偏晚，右侧翼尖与廊桥雨棚发生接触，翼尖小翼蒙皮出现凹痕，无人员受伤。',
         f:['未按规定呼叫地面引导','转弯地速高于公司标准 6 节'],
         r:['窄滑行道强制地面引导','复训滑行速度限制']},
        {c:'起飞构型警告处置不当',k:'中断起飞',ph:'起飞滑跑',
         d:'起飞滑跑中构型警告响起，机组中断起飞后停在跑道末端，轮胎与刹车温度超限，需更换两个主轮。',
         f:['起飞前检查单执行被打断','中断起飞决策延迟 4 秒'],
         r:['落实"静默驾驶舱"规则','加强中断起飞决断训练']},
        {c:'未获许可穿越跑道',k:'跑道侵入',ph:'滑行',
         d:'机组在未取得塔台许可的情况下穿越跑道，与正在短五边的航班发生冲突，管制要求立即复飞，未造成接触。',
         f:['对管制指令复诵不完整','塔台频率拥堵时未二次确认'],
         r:['强化复诵与交叉检查','繁忙机场增设地面引导']},
        {c:'着陆后偏离中线',k:'偏出中线',ph:'着陆滑跑',
         d:'着陆滑跑中方向控制不稳，飞机偏出跑道中线约 9 米后修正，跑道边灯一座损坏。',
         f:['侧风修正量偏小','前轮接地偏晚'],
         r:['侧风着陆专项复训','跑道末端增设中线灯']}
      ]
    },
    moderate:{
      key:'moderate',name:'中度事故',short:'中度',fine:[280000,760000],rep:[2.6,4.2],news:true,
      phases:['着陆','进近','下降','起飞','巡航'],
      causes:[
        {c:'重着陆导致主起落架结构损伤',k:'重着陆',ph:'着陆',
         d:'接地垂直加速度达 3.4G，右侧主起落架缓冲支柱压缩超限，机身框段出现裂纹，飞机需立即停场检修。',
         dmg:'机身 41 框段出现裂纹，右侧主起落架缓冲支柱压缩超限，需更换支柱并做结构检查。',
         f:['进近速度偏大 12 节','拉平预判偏晚，接地前未有效减速'],
         r:['强化拉平与油门管理训练','重着陆后强制结构检查']},
        {c:'襟翼超速导致后缘结构变形',k:'襟翼超速',ph:'下降',
         d:'下降过程中空速超过襟翼标牌速度 22 节，襟翼导轨与后缘蒙皮变形，飞机操纵性下降但安全落地。',
         dmg:'襟翼导轨与后缘蒙皮变形，需更换导轨组件并做操纵面检查。',
         f:['下降计划未考虑颠簸','超速警告后处置不及时'],
         r:['下降剖面预先计算','超速警告处置复训']},
        {c:'鸟击后单发失效，着陆偏出跑道',k:'鸟击单发失效',ph:'起飞',
         d:'起飞爬升阶段右侧发动机吸入鸟群失效，机组返场着陆时偏出跑道约 15 米，前起落架与发动机需大修。',
         dmg:'右侧发动机风扇叶片与进气道受损，前起落架与机身下腹蒙皮需大修。',
         f:['单发返场进近偏高偏快','着陆后刹车使用不当'],
         r:['机场周边鸟情监测','单发进近专项训练']},
        {c:'雷雨绕飞判断失误，遭遇严重颠簸',k:'严重颠簸',ph:'巡航',
         d:'绕飞雷雨时进入积雨云边缘，遭遇严重颠簸，两名乘务员受伤，客舱顶板与部分座椅损坏。',
         dmg:'客舱顶板与部分座椅损坏，机身蒙皮未见裂纹，需做增压与结构检查。',
         f:['气象雷达使用不充分','绕飞距离小于公司标准 20 公里'],
         r:['雷雨绕飞标准复训','客舱固定检查']}
      ]
    },
    severe:{
      key:'severe',name:'严重事故',short:'严重',fine:[2600000,6200000],rep:[8,14],news:true,
      phases:['进近','复飞','巡航','起飞爬升'],
      causes:[
        {c:'进近阶段失去控制撞地',k:'失控撞地',ph:'进近',
         d:'进近过程中飞机姿态失控，机组未能及时改出，航空器在跑道外接地并解体。',
         dmg:'航空器在跑道外接地后解体，主要结构断裂，残骸散布范围约 90 米，已无修复价值。',
         f:['低空遭遇风切变后未执行复飞','机组资源管理失效，喊话未被回应'],
         r:['低空风切变探测与复飞训练','强化标准喊话与复飞文化']},
        {c:'复飞过程中失速',k:'复飞失速',ph:'复飞',
         d:'着陆拉平过高后执行复飞，抬轮过量导致失速警告，飞机在低高度失去升力。',
         dmg:'航空器在低高度失速坠地，机身断裂为两段，残骸散布范围约 120 米，已无修复价值。',
         f:['复飞推力的使用顺序错误','失速警告后未立即减迎角'],
         r:['复飞科目全动模拟机复训','推杆优先原则再宣贯']},
        {c:'发动机非包容性失效',k:'发动机非包容失效',ph:'巡航',
         d:'巡航中左侧发动机非包容性失效，碎片击穿机翼与机身，飞机失去部分操纵能力。',
         dmg:'左侧发动机非包容性失效，碎片击穿机翼与机身，航空器结构严重受损，已无修复价值。',
         f:['该发动机高压涡轮叶片存在疲劳裂纹','孔探检查间隔偏长'],
         r:['缩短该型号孔探间隔','扩大机队发动机监控范围']}
      ]
    }
  };

  /* ---------- 基础查询 ---------- */
  function trainLv(g){
    g=g||G();
    var lv=Math.round((g&&g.safety&&g.safety.training)||0);
    return clamp(lv,0,5);
  }
  function trainOf(g){ return TRAIN[trainLv(g)]; }

  function condMul(a){
    var c=(a&&typeof a.cond==='number')?a.cond:100;
    if(c<35) return 2.6;
    if(c<60) return 1.7;
    if(c<85) return 1.25;
    return 1;
  }
  function rate(g,a){
    g=g||G();
    var t=trainOf(g);
    return BASE_RATE*t.mult*(a?condMul(a):1);
  }
  function rateInfo(g){
    g=g||G();
    var t=trainOf(g);
    var p=rate(g,null);
    return {p:p,oneIn:p>0?Math.round(1/p):0,mult:t.mult,lv:t.lv,name:t.name};
  }

  /* ---------- 日期 ---------- */
  var WD=['星期日','星期一','星期二','星期三','星期四','星期五','星期六'];
  function gameDate(dayIdx){
    var d=new Date(2026,10,29);
    d.setDate(d.getDate()+(Math.max(1,dayIdx||1)-1));
    return {y:d.getFullYear(),m:d.getMonth()+1,d:d.getDate(),w:WD[d.getDay()],
      text:d.getFullYear()+'年'+(d.getMonth()+1)+'月'+d.getDate()+'日'};
  }
  function shortDate(dayIdx){
    var x=gameDate(dayIdx);
    return x.m+' 月 '+x.d+' 日';
  }

  /* ---------- 抽取 ---------- */
  var forced=null, forcedCount=0;
  function forceNext(tier,n){ forced=tier||null; forcedCount=n||1; }
  function clearForce(){ forced=null; forcedCount=0; }

  function drawTier(g){
    var rookie=((g.stats&&g.stats.flights)||0)<260 || ((State.day&&State.day())||1)<15;
    var accs=(g.accidents||[]);
    var lastSev=accs.filter(function(x){return x.tier==='severe';})[0];
    var recentSev=lastSev&&(State.day()-lastSev.day)<12;
    var r=Math.random();
    var t=r<0.80?'minor':(r<0.96?'moderate':'severe');
    if(rookie) return 'minor';          /* 新手保护：中度 / 严重不出现在前 260 班或前 15 天 */
    if(recentSev&&t==='severe') return 'moderate';  /* 12 天内不连着来两次空难 */
    return t;
  }

  function flightNo(code){
    return (code||'AL').toUpperCase()+irnd(1000,9899);
  }

  /* ---------- 阶段措辞（报纸/报告共用，保证标题与正文口径一致） ---------- */
  function isGroundPh(ph){ return /滑行|推出|停机坪|机位/.test(ph||''); }
  function isRollPh(ph){ return /滑跑/.test(ph||''); }
  function isAirPh(ph){ return /巡航|下降|爬升|航路/.test(ph||''); }
  function isTouchPh(ph){ return /着陆|接地/.test(ph||''); }

  /* 事故后的人员处置描述：滑行/滑跑/空中/落地 四种口径 */
  function afterLine(ph){
    if(isGroundPh(ph)) return '事发后机组按塔台指令停止滑行，旅客由摆渡车撤回航站楼';
    if(isRollPh(ph)) return '事发后航空器停在跑道上，机组按检查单组织旅客撤离';
    if(isAirPh(ph)) return '事发后机组操纵航空器返场落地，旅客在廊桥有序下机';
    if(isTouchPh(ph)) return '落地后机组按检查单完成撤离程序';
    return '事发后机组按检查单完成后续处置，旅客安全下机';
  }
  function pullQuote(ph){
    if(isGroundPh(ph)) return pick([
      '「飞机突然一顿就停住了，往窗外看就是廊桥。」——机上旅客回忆',
      '「听到很轻的一声刮擦，乘务员马上广播让大家坐好。」——机上旅客回忆'
    ]);
    if(isRollPh(ph)) return pick([
      '「跑到一半突然急刹，整个人往前冲了一下。」——机上旅客回忆',
      '「停稳以后机长广播说要滑回机位，我们才知道出事了。」——机上旅客回忆'
    ]);
    if(isAirPh(ph)) return pick([
      '「先是听到一声闷响，随后机长广播说我们要返航。」——机上旅客回忆',
      '「安全带灯亮了很久，落地比平时稳。」——机上旅客回忆'
    ]);
    return '「落地那一下很重，机身明显抖了一下。」——机上旅客回忆';
  }
  function captionText(ph){
    if(isGroundPh(ph)) return '机务人员在滑行道旁对受损部位做临时覆盖。';
    if(isAirPh(ph)) return '事故飞机返场落地后停放在远机位，机务人员开始现场检查。';
    return '事故飞机被拖离跑道，机务人员对受损部位进行临时覆盖。';
  }

  /* ---------- 报纸 ---------- */
  var MAST='民航观察';
  function issueNo(g){ return 1200+(g.seq.news=((g.seq.news||0)+1)); }

  function newsHead(tier,g,acc){
    var nm=acc.opName||g.airline.name;
    var ph=acc.phase||'飞行';
    var k=acc.causeTag||acc.causeShort||'机械故障';
    if(tier==='moderate'){
      return pick([
        '「'+nm+'」一架'+acc.typeShort+ph+'时'+k+' 机体受损 无人遇难',
        nm+'航班'+ph+'发生事故 飞机停场检修 民航部门已介入',
        '「'+acc.flight+'」航班'+ph+'出现异常 机体结构受损'
      ]);
    }
    if(!acc.fatalities){
      return pick([
        '「'+nm+'」一架'+acc.typeShort+'货机'+ph+'失事 机组 '+acc.crew+' 人失联',
        '突发：'+nm+' '+acc.routeText+' 货运航班'+ph+'失联 搜救已展开',
        nm+'航空一货机'+ph+'坠毁 未造成地面伤亡'
      ]);
    }
    return pick([
      '「'+nm+'」航班'+ph+'失事 机上 '+acc.fatalities+' 人遇难',
      '突发：'+nm+' '+acc.routeText+' 航班失联后确认失事',
      nm+'航空一客机'+ph+'坠毁 已启动事故调查'
    ]);
  }

  function makeNews(g,tier,acc){
    var severe=tier==='severe';
    var nm=acc.opName||g.airline.name;
    var date=gameDate(State.day());
    var no=issueNo(g);
    var head=newsHead(tier,g,acc);
    var kicker=severe?'重大飞行事故 · 头版':'飞行安全 · 头版';
    var k=acc.causeTag||acc.causeShort||'机械故障';
    var injTxt=acc.injuries>0?(acc.injuries+' 人受轻伤送医'):'无人员受伤';
    var sub=severe
      ? ('事故发生于'+acc.phase+'阶段，机型 '+acc.typeShort+'，机号 '+acc.uidA+'。'+
         (acc.fatalities?('机上 '+acc.fatalities+' 人遇难、'+acc.injuries+' 人受伤。'):
           ('机上 '+acc.crew+' 名机组失联，地面无人员伤亡。'))+
         '民航事故调查中心已成立调查组。')
      : ('事发航班为 '+acc.flight+'，机型 '+acc.typeShort+'，'+acc.phase+'阶段出现'+k+'。'+
         '机上 '+(acc.pax+acc.crew)+' 人已全部安全撤离，'+injTxt+'，机体结构受损需停场检修。');
    var lead=severe
      ? ('本报讯　'+date.text+'，'+nm+'一架'+acc.typeShort+'在执行'+acc.routeText+'航班任务时，于'+acc.phase+'阶段失事。'+
         '据民航事故调查中心通报，机上共有旅客 '+acc.pax+' 人、机组 '+acc.crew+' 人，其中 '+acc.fatalities+' 人遇难。'+
         '事发机场已暂时关闭相关跑道，调查组于当日抵达现场。')
      : ('本报讯　'+date.text+'，'+nm+'一架'+acc.typeShort+'在'+acc.phase+'阶段'+k+'，机体结构受损，无人遇难。'+
         '航班 '+acc.flight+' '+afterLine(acc.phase)+'，机场救援车辆在两分钟内到位。'+
         '民航地区管理局已要求该航司对同型机队开展专项检查。');
    var body=[];
    if(severe){
      body.push('据现场救援人员介绍，事发时当地天气为'+acc.wx+'，能见度'+acc.vis+'。'+
        '机场消防与医疗力量在接到警报后迅速出动，现场明火于二十分钟内扑灭。');
      body.push(nm+'在事发后发布声明称，公司已启动应急响应，配合调查组开展取证，'+
        '并对遇难者家属设立专门接待点。公司股价与后续航班计划尚未对外说明。');
      body.push('民航事故调查中心表示，飞行数据记录器与驾驶舱语音记录器已找到，'+
        '初步信息显示事故与'+acc.causeShort+'有关，最终结论以正式调查报告为准。');
      body.push('业内人士指出，'+nm+'近年的机队扩张速度较快，飞行员培训与运行监控能否同步跟上，'+
        '将成为调查关注的重点之一。');
    }else{
      body.push('记者从'+nm+'了解到，事发后公司已将该架飞机调离航班计划，安排旅客改签或退票，'+
        '并按程序向民航地区管理局报告。');
      body.push('初步检查显示，飞机'+String(acc.damageText||'').replace(/。$/,'')+'。维修方案需经厂家评估后执行，预计停场时间不少于两日。');
      body.push('民航地区管理局要求该航司在完成维修后提交恢复运行申请，并对同机型开展一次专项检查。'+
        '截至目前，公司其他航班运行正常。');
    }
    return {
      id:'N'+(g.seq.news),
      accId:acc.id,
      day:State.day(),
      dateText:date.text,
      weekday:date.w,
      no:no,
      mast:MAST,
      kind:'issue',
      tier:tier,
      kicker:kicker,
      headline:head,
      sub:sub,
      byline:'本报记者　'+pick(['林澈','周叙','陈默','许知远'])+'　报道',
      lead:lead,
      body:body,
      pull:severe
        ? '「能见度尚可，但低空风切变来得很快。」——现场目击的机场地勤'
        : pullQuote(acc.phase),
      stats:severe
        ? [['遇难',acc.fatalities+' 人'],['受伤',acc.injuries+' 人'],['机上人员',(acc.pax+acc.crew)+' 人'],['机型',acc.typeShort]]
        : [['受伤',acc.injuries+' 人'],['机上人员',(acc.pax+acc.crew)+' 人'],['机型',acc.typeShort],['停场','≥ 2 天']],
      caption:severe
        ? '救援车辆在事发跑道外集结，机场当晚关闭两条跑道。'
        : captionText(acc.phase),
      artSeed:irnd(1,9)
    };
  }

  function makeProtestNews(g,acc){
    var date=gameDate(State.day());
    var no=issueNo(g);
    var nm=acc.opName||g.airline.name;
    var head=pick([
      '事故善后方案引家属不满 「'+nm+'」总部外有人举牌',
      '「连一句道歉都没有」：'+nm+'事故家属要求重新协商赔偿',
      nm+'事故赔偿被指敷衍 家属在总部楼下列出诉求清单'
    ]);
    return {
      id:'N'+(g.seq.news), accId:acc.id, day:State.day(), dateText:date.text, weekday:date.w,
      no:no, mast:MAST, kind:'protest', tier:'protest',
      kicker:'事故善后 · 社会',
      headline:head,
      sub:'家属表示赔偿方案「没有解释、没有时间表」，要求公司高层当面沟通。公司回应称将重新评估。',
      byline:'本报记者　周叙　报道',
      lead:'本报讯　'+date.text+'上午，十余名事故家属来到'+g.airline.name+'总部所在办公楼外，'+
        '举着写有「公开调查」「合理赔偿」的纸牌，要求公司就善后方案作出说明。'+
        '现场未发生冲突，物业与公司代表在楼内与家属进行了两轮沟通。',
      body:[
        '一名家属对记者表示，公司此前的方案只给出一次性赔付金额，未说明计算依据，'+
        '也没有约定后续医疗与心理援助的安排。「我们不是要闹，我们只是想知道为什么。」',
        '公司法务负责人回应称，已注意到家属诉求，将在三日内提出补充方案，'+
        '并配合调查组向家属通报进展。民航地区管理局表示已督促公司做好善后。',
        '有律师指出，运输合同下的赔偿与事故责任认定是两条线，'+
        '在正式调查报告出炉前，家属有权要求公司先行垫付医疗与丧葬费用。'
      ],
      pull:'「赔偿不是封口费，我们要的是调查结论。」——家属代表',
      stats:[['到场家属','十余人'],['沟通轮次','2 轮'],['公司回应','三日内补充方案'],['调查状态','进行中']],
      caption:'家属在办公楼外举牌，要求公司公开事故调查进展。',
      artSeed:irnd(1,9)
    };
  }

  /* ---------- 调查报告 ---------- */
  function buildReport(g,tier,acc){
    var T=TIERS[tier];
    var date=gameDate(acc.day);
    var concl=tier==='severe'?'调查中':(tier==='moderate'?'已结案':'已结案');
    var pages=[];

    pages.push({title:'封面',blocks:[
      {t:'doc',text:'民 航 事 故 调 查 中 心'},
      {t:'docsub',text:'CIVIL AVIATION ACCIDENT INVESTIGATION CENTER'},
      {t:'bigtitle',text:(tier==='severe'?'事 故 调 查 报 告':'事 件 调 查 报 告')},
      {t:'kv',rows:[
        ['报告编号',acc.reportNo],
        ['事故等级',T.name+'（'+({minor:'一般事件',moderate:'一般事故',severe:'重大事故'})[tier]+'）'],
        ['运营人',(acc.opName||g.airline.name)+'（'+g.airline.code+'）'],
        ['航空器',acc.typeShort+' / '+acc.uidA],
        ['发生时间',date.text+' '+acc.timeText],
        ['发生地点',acc.placeText],
        ['报告状态',concl]
      ]},
      {t:'p',text:'本报告依据《民用航空器事件调查规定》编写，所引飞行数据来自机载记录设备与空管二次雷达记录，机体损伤情况由现场勘查与厂家技术代表共同确认。'},
      {t:'stamp',text:concl}
    ]});

    pages.push({title:'一、事故经过',blocks:[
      {t:'h',text:'1.1 航班基本情况'},
      {t:'p',text:'该航班为'+acc.flight+'，由'+acc.routeText+'，计划起飞 '+acc.depText+'，机型 '+acc.typeShort+'，机号 '+acc.uidA+'，'+
        '机上旅客 '+acc.pax+' 人、机组 '+acc.crew+' 人，起飞重量 '+acc.weight+' 吨，载油 '+acc.fuel+' 吨。'},
      {t:'h',text:'1.2 事件时间线'},
      {t:'tl',rows:acc.timeline},
      {t:'p',text:acc.narrative}
    ]});

    pages.push({title:'二、飞行数据与损伤',blocks:[
      {t:'h',text:'2.1 关键飞行参数'},
      {t:'table',head:['参数','记录值','参考范围'],rows:acc.params},
      {t:'h',text:'2.2 气象与现场条件'},
      {t:'kv',rows:[['天气现象',acc.wx],['能见度',acc.vis],['风向风速',acc.wind],['跑道',acc.runway]]},
      {t:'h',text:'2.3 航空器损伤'},
      {t:'p',text:acc.damageText},
      {t:'kv',rows:[
        ['损伤等级',tier==='severe'?'航空器损毁':(tier==='moderate'?'结构损伤，可修复':'轻微损伤')],
        ['维修估算',tier==='severe'?'—':U.money(acc.repair||0)],
        ['人员伤亡','旅客 '+acc.fatalities+' 人遇难、'+acc.injuries+' 人受伤；机组 '+(acc.crewDead||0)+' 人遇难']
      ]}
    ]});

    pages.push({title:'三、原因分析',blocks:[
      {t:'h',text:'3.1 调查发现'},
      {t:'ol',items:acc.findings},
      {t:'h',text:'3.2 可能原因'},
      {t:'p',text:acc.probable},
      {t:'note',text:'注：本页结论基于现有证据，若后续发现新的证据，调查组将补充或修订。'}
    ]});

    pages.push({title:'四、处理决定与建议',blocks:[
      {t:'h',text:'4.1 处理决定'},
      {t:'kv',rows:[
        ['行政处罚',U.money(acc.fine)],
        ['机队措施',tier==='severe'?'同型机队停飞检查 24 小时':(tier==='moderate'?'该机停场检修至放行':'该机完成检查后放行')],
        ['人员措施',tier==='severe'?'涉事机组暂停飞行资格，配合调查':'涉事机组接受专项复训'],
        ['家属善后',tier==='severe'?(acc.handled==='full'?'已按最高标准先行赔付':'待公司提出补充方案'):'—']
      ]},
      {t:'h',text:'4.2 安全建议'},
      {t:'ul',items:acc.recs},
      {t:'sign',text:'主任调查员　（签字）　　　　　　　　　　'+date.text},
      {t:'stamp',text:concl==='已结案'?'已 结 案':'调 查 中'}
    ]});

    return {no:acc.reportNo,concl:concl,pages:pages,dateText:date.text};
  }

  /* ---------- 时间线 / 参数表：按阶段生成 ---------- */
  function buildTimeline(acc,tier,ctag,pickFn){
    var ph=acc.phase||'进近';
    var k=ctag||acc.causeTag||acc.causeShort||'机械故障';
    if(isGroundPh(ph)){
      return [
        ['T-04:00','机组申请'+ph+'许可，沿机场引导线滑行，直线段地速不超过 10 节。'],
        ['T-01:30','塔台提示前方道口有交叉活动，机组减速观察并复诵。'],
        ['T-00:20','机组报告'+k+'，立即停止滑行并通报管制。'],
        ['T-00:00','航空器在滑行道上停稳，消防与机务车辆到场。'],
        ['T+02:00','旅客由摆渡车撤回航站楼，事件移交机务与安监部门。'],
        ['T+06:00','现场勘查结束，滑行道部分路段恢复使用。']
      ];
    }
    if(isRollPh(ph)){
      return [
        ['T-03:00','机组获得'+acc.runway+'跑道许可，进入跑道并对正跑道中线。'],
        ['T-00:40','航空器速度约 '+(ph.indexOf('起飞')>=0?'V1':'60')+' 附近，出现'+k+'。'],
        ['T-00:00','机组按检查单处置，航空器在跑道范围内停住。'],
        ['T+00:40','机场消防与医疗力量到达，跑道临时关闭。'],
        ['T+04:00','旅客在跑道端完成撤离，由摆渡车转运至航站楼。'],
        ['T+09:00','航空器被拖离跑道，跑道恢复单向运行。']
      ];
    }
    if(isAirPh(ph)){
      return [
        ['T-40:00','航空器进入'+ph+'飞行，机组按计划航路执行，自动驾驶接通。'],
        ['T-06:00','机组报告'+k+'，向管制申请改变高度并优先着陆。'],
        ['T-03:00','管制给予优先着陆许可，机场启动应急救援待命。'],
        ['T-00:00',tier==='severe'
          ? '航空器在紧急下降与返场过程中失事，机体严重损毁。'
          : '航空器落地后停止，机务检查发现结构损伤。'],
        ['T+00:50','消防与医疗力量到达，旅客开始有序下机。'],
        ['T+05:00','航空器被拖至远机位，现场移交调查组。']
      ];
    }
    return [
      ['T-06:00','机组完成进近简令，选择'+acc.runway+'跑道，气象条件'+acc.wx+'。'],
      ['T-02:10','管制指令下降高度，机组报告建立'+pickFn(['盲降','目视'])+'进近。'],
      ['T-00:40','出现'+k+'相关告警，机组开始修正。'],
      ['T-00:00','航空器'+(tier==='severe'?'在跑道外接地并解体':'接地，垂直加速度超限')+'。'],
      ['T+00:30','机场消防与医疗力量出动，跑道关闭。'],
      ['T+03:00','机组完成撤离清点，现场移交调查组。']
    ];
  }

  function buildParams(acc,tier,irndFn){
    if(isGroundPh(acc.phase)||isRollPh(acc.phase)){
      return [
        ['滑行地速',irndFn(8,32)+' kt','≤ 10 kt（直线段）'],
        ['偏离中线距离',irndFn(2,9)+' m','0 m'],
        ['跑道 / 滑行道',acc.runway,'—'],
        ['风向风速',acc.wind,'—'],
        ['能见度',acc.vis,'≥ 2 km'],
        ['机组飞行小时',irndFn(1800,9200)+' h','—'],
        ['最近 30 天休息',irndFn(4,9)+' 天','≥ 4 天'],
        ['刹车温度',irndFn(120,420)+' ℃','≤ 300 ℃']
      ];
    }
    return [
      ['接地垂直加速度',(tier==='severe'?'记录中断':'3.4 G'),'≤ 2.0 G'],
      ['进近速度',(irndFn(148,168))+' kt','Vref + 5 kt'],
      ['下降率',(irndFn(780,1250))+' ft/min','≤ 800 ft/min'],
      ['跑道入口高度',(function(){return ['52 ft','68 ft','81 ft'][irndFn(0,2)];})(),'50 ft'],
      ['风向风速',acc.wind,'—'],
      ['能见度',acc.vis,'≥ 2 km'],
      ['机组飞行小时',irndFn(1800,9200)+' h','—'],
      ['最近 30 天休息',irndFn(4,9)+' 天','≥ 4 天']
    ];
  }

  /* ---------- 生成一起事故 ---------- */
  function make(g,a,f,r,tier){
    var T=TIERS[tier];
    var t=AC_BY_ID[a.type]||{short:a.type,price:1e8,seats:180};
    var cause=pick(T.causes);
    var day=State.day();
    var code=g.airline.code;
    var dist=(f&&f.dist)||(r&&r.dist)||300;
    var pax=(f&&f.pax)||0;
    var cargo=(f&&f.cargo)||0;
    var crew=t.seats===0?2:irnd(5,9);
    var fatalities=0, injuries=0, crewDead=0;
    if(tier==='severe'){
      fatalities=t.seats===0?0:Math.round(pax*rnd(0.28,0.62));
      injuries=Math.max(0,Math.round((pax-fatalities)*rnd(0.1,0.3)));
      crewDead=irnd(0,2);
      injuries+=irnd(0,2);
    }else if(tier==='moderate'){
      injuries=irnd(0,6);
    }

    var scale=1+Math.min(1.6,((g.fleet||[]).length)/45);
    var fine=Math.round(rnd(T.fine[0],T.fine[1])*scale/1000)*1000;
    var repLoss=+rnd(T.rep[0],T.rep[1]).toFixed(2);
    var repair=tier==='moderate'?Math.round(rnd(0.018,0.042)*(t.price||1e8)/1000)*1000:0;

    var A=AIRPORT_BY_CODE[r?r.from:g.airline.hq]||{city:'',name:''};
    var B=AIRPORT_BY_CODE[r?r.to:g.airline.hq]||{city:'',name:''};
    var routeText=(A.city||'')+'—'+(B.city||'');
    /* 阶段跟随原因，不再与原因独立随机（#48 报纸标题与内容对不上） */
    var phase=cause.ph||pick(T.phases);
    var ctag=cause.k||cause.c;
    var apBase=(r?((U.apLabel&&U.apLabel(AIRPORT_BY_CODE[r.to]))||B.city):'基地机场');
    var placeText=isGroundPh(phase)
      ? apBase+' 滑行道'
      : (isAirPh(phase)
        ? (A.city||'')+'—'+(B.city||'')+' 航路中段'
        : apBase+' 跑道'+(isTouchPh(phase)?'入口外 300 米':'外 300 米'));

    var seq=(g.safety.accSeq=(g.safety.accSeq||0)+1);
    var acc={
      id:'C'+day+'-'+seq,
      day:day, hour:Math.floor(State.hourOfDay()), timeText:U.clockStr(State.hourOfDay()),
      tier:tier, tierName:T.name,
      uidA:a.uid, type:a.type, typeShort:t.short,
      op:(+a.op||0), opName:State.opName(a.op),
      routeId:r?r.id:null, routeText:routeText,
      from:r?r.from:null, to:r?r.to:null, dist:dist,
      flight:flightNo(code), phase:phase,
      pax:pax, cargo:cargo, crew:crew,
      fatalities:fatalities, injuries:injuries, crewDead:crewDead,
      fine:fine, repLoss:repLoss, repair:repair,
      cause:cause.c, causeShort:cause.c, causeDetail:cause.d,
      causeTag:ctag, causeShortText:ctag,
      handled:tier==='severe'?'open':'none',
      handledDay:null, extraCost:0, protested:false, protestDue:null,
      reportNo:'CAIC-'+gameDate(day).y+'-'+String(day).padStart(3,'0')+'-'+String(seq).padStart(2,'0'),
      wx:pick(['小雨','阴','多云','晴间多云']),
      vis:pick(['1.8 公里','3 公里','5 公里','8 公里']),
      wind:pick(['侧风 8 m/s','侧风 11 m/s','顺风 3 m/s','北风 6 m/s']),
      runway:pick(['06/24','18L','27R','09']),
      weight:(t.seats===0?'—':irnd(52,78))+ (t.seats===0?'':' 吨'),
      fuel:irnd(8,22),
      depText:U.clockStr(clamp(State.hourOfDay()-1.4,0,23.9)),
      placeText:placeText,
      findings:cause.f.concat(tier==='severe'?['该机最近一次 C 检记录完整，未发现直接影响适航的缺陷']:[]),
      probable:'调查组认为，'+cause.c+'是本次事件的主要直接原因；'+
        (tier==='severe'
          ? (isAirPh(phase)||isGroundPh(phase)
            ? '航空器在'+phase+'阶段失去正常操纵能力，机组未能控制住飞行状态，构成了事故链的关键一环。'
            : '机组在低高度未能及时建立稳定进近，构成了事故链的关键一环。')
          : '机组的处置时机与公司运行标准存在偏差，放大了事件后果。'),
      recs:cause.r.concat(tier==='severe'
        ? ['对同型机队开展 24 小时停飞检查','将本次案例纳入全员年度复训教材']
        : ['将该事件纳入季度安全通报']),
      narrative:cause.d,
      damageText:cause.dmg||(tier==='severe'
        ? '航空器在跑道外接地后解体，主要结构断裂，残骸散布范围约 90 米，已无修复价值。'
        : '翼尖小翼蒙皮凹痕、跑道边灯损坏一座，机体主结构未见异常。'),
      timeline:[]
    };

    /* 时间线：按阶段分四种口径，避免「巡航事故」写成「进近简令」 */
    acc.timeline=buildTimeline(acc,tier,ctag,pick);
    acc.params=buildParams(acc,tier,irnd);

    /* 经济与声望 */
    var totalCost=fine+repair;
    g.cash=Math.round(g.cash-totalCost);
    if(g.stats){ g.stats.cost=(g.stats.cost||0)+totalCost; }
    if(g.finance&&g.finance.today){ g.finance.today.cost+=totalCost; }
    g.rep=Math.max(0,g.rep-repLoss);
    if(g.stats){ g.stats.accidents=(g.stats.accidents||0)+1; if(tier==='severe') g.stats.crashed=(g.stats.crashed||0)+1; }

    /* 报纸与报告 */
    acc.report=buildReport(g,tier,acc);
    if(T.news){
      var nw=makeNews(g,tier,acc);
      acc.newsId=nw.id;
      g.news.unshift(nw);
      if(g.news.length>12) g.news.length=12;
    }
    g.accidents.unshift(acc);
    if(g.accidents.length>14) g.accidents.length=14;
    g.safety.lastAt=g.hour;

    if(tier==='severe'){
      g.safety.pending={accId:acc.id,day:day,deadline:day+2,stage:'open'};
    }

    State.log((tier==='severe'?'严重事故':tier==='moderate'?'中度事故':'轻微事故')+'：'+t.short+' '+a.uid+
      ' · '+cause.c+' · 罚款 '+U.money(fine)+(repair?' · 维修 '+U.money(repair):''),'bad');
    if(window.Toast) Toast.show(T.name,t.short+' '+a.uid+' · '+cause.c,'bad');
    if(window.Sound) Sound.play('alarm');

    /* 自动弹窗：轻微只提示，中度 / 严重推到队列里 */
    if(tier!=='minor'&&acc.newsId) push({kind:'paper',id:acc.newsId});
    if(tier==='severe') push({kind:'aftermath',id:acc.id});

    State.emit('safety',acc);
    State.emit('cash');
    return acc;
  }

  /* ---------- 对外：每班抽一次 ---------- */
  function roll(g,a,f,r){
    g=g||G();
    if(!g||!a) return null;
    var tier=null, isForced=false;
    if(forced&&forcedCount>0){
      tier=forced; forcedCount--; isForced=true; if(forcedCount<=0) forced=null;
    }else{
      var p=rate(g,a);
      if(Math.random()>=p) return null;
      tier=drawTier(g);
    }
    if(!TIERS[tier]) return null;
    /* 6 小时内不叠加第二起（测试强制触发时不受此限） */
    if(!isForced&&g.safety.lastAt&&g.hour-g.safety.lastAt<6) return null;
    return make(g,a,f,r,tier);
  }

  /* 后果：中度损坏停场 / 严重毁机（由 sim 调用，保证状态改动集中） */
  function damage(g,a){
    if(!a) return;
    var hours=irnd(20,34);
    a.cond=Math.min(a.cond,irnd(28,44));
    a.status='maint';
    a.maintEnd=g.hour+hours;
    a.flight=null;
    a.damageNote='事故维修';
    State.emit('fleet');
  }
  function wreck(g,a,acc){
    if(!a) return;
    var r=a.routeId?State.routeById(a.routeId):null;
    if(r) r.aircraft=r.aircraft.filter(function(x){return x!==a.uid;});
    g.fleet=g.fleet.filter(function(x){return x.uid!==a.uid;});
    if(acc&&!acc.wrecked){ acc.wrecked=true; }
    State.emit('fleet'); State.emit('routes');
  }

  /* ---------- 善后 ---------- */
  var AFTER={
    full:{key:'full',name:'全额赔付并公开致歉',extra:0.55,rep:0,protest:0,
      desc:'按高于法定标准先行赔付，公司高层出席说明会。家属情绪缓和，舆论压力最小。'},
    standard:{key:'standard',name:'按法定标准赔付',extra:0.2,rep:-0.8,protest:0.3,
      desc:'走标准流程，赔付周期较长。部分家属可能认为公司缺乏诚意。'},
    cold:{key:'cold',name:'等待责任认定后再谈',extra:0,rep:-2.4,protest:0.72,
      desc:'在调查报告出炉前不作额外承诺。省钱，但极可能引发家属抗议与二次舆情。'}
  };
  function aftermathOf(id){
    var g=G();
    var a=(g.accidents||[]).filter(function(x){return x.id===id;})[0];
    if(!a||a.tier!=='severe') return null;
    return a;
  }
  function choose(id,opt){
    var g=G();
    var a=aftermathOf(id);
    if(!a) return {ok:false,msg:'没有这起事故'};
    if(a.handled!=='open') return {ok:false,msg:'这起事故的善后已经处理过了'};
    var o=AFTER[opt]||AFTER.standard;
    var cost=Math.round(a.fine*o.extra);
    if(g.cash<cost) return {ok:false,msg:'现金不足：这个方案需要先支出 '+U.money(cost)};
    g.cash-=cost;
    if(g.stats) g.stats.cost=(g.stats.cost||0)+cost;
    if(g.finance&&g.finance.today) g.finance.today.cost+=cost;
    a.extraCost=cost;
    a.handled=o.key;
    a.handledDay=State.day();
    if(o.rep) g.rep=Math.max(0,g.rep+o.rep);
    if(o.key==='full') g.rep=Math.min(100,g.rep+a.repLoss*0.35);
    if(g.safety.pending&&g.safety.pending.accId===a.id) g.safety.pending=null;
    if(Math.random()<o.protest){ a.protestDue=State.day()+1; }
    if(a.report){
      var p4=a.report.pages[4];
      if(p4&&p4.blocks){ p4.blocks.forEach(function(b){
        if(b.t==='kv') b.rows.forEach(function(row){ if(row[0]==='家属善后') row[1]=(o.key==='full'?'已按最高标准先行赔付':(o.key==='standard'?'按法定标准赔付':'待调查结论后处理')); });
      }); }
    }
    State.log('事故善后：'+a.typeShort+' '+a.uidA+' · '+o.name+(cost?'（'+U.money(cost)+'）':''),'safety');
    if(window.Toast) Toast.show('善后方案已定',o.name,'');
    State.emit('safety',a); State.emit('cash');
    return {ok:true,opt:o,cost:cost,protest:!!a.protestDue};
  }

  /* 每日推进：超期未处理自动按最冷方案，到期触发家属抗议 */
  function tickDay(g,dayIdx){
    g=g||G();
    var d=dayIdx||State.day();
    var pend=g.safety&&g.safety.pending;
    if(pend&&pend.stage==='open'&&d>pend.deadline){
      var a=(g.accidents||[]).filter(function(x){return x.id===pend.accId;})[0];
      if(a&&a.handled==='open'){
        a.handled='cold'; a.handledDay=d;
        g.rep=Math.max(0,g.rep-2.4);
        if(g.safety.pending) g.safety.pending=null;
        State.log('事故善后超期未处理，家属情绪激化','bad');
        if(Math.random()<0.8) a.protestDue=d+1;
      }else if(g.safety.pending){ g.safety.pending=null; }
    }
    (g.accidents||[]).forEach(function(a){
      if(a.tier!=='severe') return;
      if(a.protested||!a.protestDue) return;
      if(d<a.protestDue) return;
      a.protested=true;
      var nw=makeProtestNews(g,a);
      g.news.unshift(nw);
      if(g.news.length>12) g.news.length=12;
      g.rep=Math.max(0,g.rep-rnd(2.4,4.6));
      State.log('家属在 '+(a.opName||g.airline.name)+' 总部外抗议，声望进一步受损','bad');
      if(window.Toast) Toast.show('家属抗议','事故善后引发舆情，声望下降','bad');
      push({kind:'paper',id:nw.id});
      State.emit('safety',a);
    });
    if(g.safety) g.safety.lastTick=d;
  }

  /* ---------- 培训 ---------- */
  function nextTrain(g){
    var lv=trainLv(g);
    return lv>=5?null:TRAIN[lv+1];
  }
  function upgradeTrain(){
    var g=G();
    var nx=nextTrain(g);
    if(!nx) return {ok:false,msg:'飞行员培训已是最高等级'};
    if(g.cash<nx.cost) return {ok:false,msg:'现金不足：升级需 '+U.money(nx.cost)};
    g.cash-=nx.cost;
    if(g.stats) g.stats.cost=(g.stats.cost||0)+nx.cost;
    if(g.finance&&g.finance.today) g.finance.today.cost+=nx.cost;
    g.safety.training=nx.lv;
    State.log('飞行员培训升级至「'+nx.name+'」，单班事故率 ×'+nx.mult.toFixed(2),'safety');
    State.emit('safety'); State.emit('cash');
    return {ok:true,level:nx};
  }

  /* ---------- 档案查询 ---------- */
  function accidents(){ return (G().accidents||[]).slice(); }
  function news(){ return (G().news||[]).slice(); }
  function accById(id){ return (G().accidents||[]).filter(function(x){return x.id===id;})[0]||null; }
  function newsById(id){ return (G().news||[]).filter(function(x){return x.id===id;})[0]||null; }
  function statsOf(g){
    g=g||G();
    var out={minor:0,moderate:0,severe:0,fatalities:0,fines:0};
    (g.accidents||[]).forEach(function(a){
      out[a.tier]=(out[a.tier]||0)+1;
      out.fatalities+=(a.fatalities||0);
      out.fines+=(a.fine||0)+(a.repair||0)+(a.extraCost||0);
    });
    return out;
  }

  /* ---------- 事件队列（自动弹报纸 / 善后） ---------- */
  var queue=[];
  function push(item){ queue.push(item); if(queue.length>8) queue.shift(); }
  function hasQueue(){ return queue.length>0; }
  function shift(){ return queue.shift()||null; }
  function clearQueue(){ queue=[]; }

  window.Accident={
    BASE_RATE:BASE_RATE, TRAIN:TRAIN, TIERS:TIERS, AFTER:AFTER,
    trainLv:trainLv, trainOf:trainOf, nextTrain:nextTrain, upgradeTrain:upgradeTrain,
    rate:rate, rateInfo:rateInfo, condMul:condMul,
    roll:roll, damage:damage, wreck:wreck, tickDay:tickDay,
    choose:choose, aftermathOf:aftermathOf,
    accidents:accidents, news:news, accById:accById, newsById:newsById, statsOf:statsOf,
    aftermathTiers:function(){return ['severe'];},
    forceNext:forceNext, clearForce:clearForce, _drawTier:drawTier,
    hasQueue:hasQueue, shift:shift, clearQueue:clearQueue, push:push,
    gameDate:gameDate, shortDate:shortDate
  };
})();
