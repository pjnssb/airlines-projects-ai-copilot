/* ============================================================
   AI 运营副驾 & 长期托管 Agent（v5.1.0）
   ------------------------------------------------------------
   纯前端实现：用户填入任意 OpenAI 兼容端点的 Base URL + API Key，
   自动拉取 /models 列出可用模型，然后在右侧对话面板里和大模型对话，
   或启动「长期托管 Agent」持续按目标自主经营整个航司。
   模型通过「工具调用」直接操作航司（开线、购机、定价、服务、
   研究、子公司、贷款……驾驶飞机仍然由玩家自己飞）。

   核心能力：
   · 审批模式 / 无审批模式一键切换（支持在审批弹窗中直接切无审批）
   · 长期 Agent 引擎：持久目标、任务清单（Plan）、长期记忆（Memory）、
     休眠等待（按游戏天数或目标现金自动唤醒）、多轮续跑、一键中止
   · Base URL 填到 /v1 为止（也接受直接填完整 /chat/completions）
   · 工具调用循环支持配置轮数上限（默认 16 轮，最高 40 轮）

   密钥只存在本机 localStorage（ap_ai_cfg），不会发给第三方。
   ============================================================ */
(function(){
  var AI = {};
  var CFG_KEY = 'ai_cfg';
  var HIST_KEY = 'ai_hist';

  var EFFORT_OPTS = [
    {v:'',l:'默认',full:'默认（由模型决定）'},
    {v:'none',l:'关闭',full:'关闭思考（最快最省）'},
    {v:'low',l:'轻度',full:'轻度思考（日常巡检）'},
    {v:'medium',l:'均衡',full:'均衡思考（推荐）'},
    {v:'high',l:'深度',full:'深度思考（复杂规划）'},
    {v:'xhigh',l:'极致',full:'极致思考（最高推理预算）'}
  ];
  var EFFORT_VALID = EFFORT_OPTS.map(function(x){return x.v;});

  /* ================= 配置 ================= */
  function cfg(){
    var d=U.store.get(CFG_KEY,null)||{};
    var mr=(typeof d.maxRounds==='number'&&isFinite(d.maxRounds))?Math.max(4,Math.min(40,Math.round(d.maxRounds))):16;
    var id=(typeof d.agentIntervalDays==='number'&&isFinite(d.agentIntervalDays))?Math.max(1,Math.min(30,Math.round(d.agentIntervalDays))):3;
    var cd=(typeof d.agentCooldownSec==='number'&&isFinite(d.agentCooldownSec))?Math.max(5,Math.min(120,Math.round(d.agentCooldownSec))):15;
    var ch=(typeof d.compactHigh==='number'&&isFinite(d.compactHigh))?Math.max(32,Math.min(160,Math.round(d.compactHigh))):72;
    var re=String(d.reasoningEffort||'');
    if(EFFORT_VALID.indexOf(re)<0) re='';
    return {
      base:String(d.base||'').trim(),
      key:String(d.key||'').trim(),
      model:String(d.model||'').trim(),
      models:Array.isArray(d.models)?d.models:[],
      temp:(typeof d.temp==='number')?d.temp:0.4,
      maxRounds:mr,
      autoApprove:!!d.autoApprove,
      agentIntervalDays:id,
      agentCooldownSec:cd,
      compactHigh:ch,
      explicitCache:!!d.explicitCache,
      reasoningEffort:re
    };
  }
  function saveCfg(patch){
    var c=cfg();
    Object.keys(patch||{}).forEach(function(k){ c[k]=patch[k]; });
    U.store.set(CFG_KEY,c);
    return c;
  }
  AI.cfg=cfg; AI.saveCfg=saveCfg;

  /* ================= 端点拼接 =================
     玩家常见的几种填法都要能用：
       https://api.openai.com/v1
       https://api.openai.com/v1/chat/completions
       https://xxx.com/v1/ （结尾斜杠）
       https://xxx.com（没有 /v1，少数网关）
     统一成 {root:'…/v1', chat:'…/v1/chat/completions', models:'…/v1/models'} */
  function endpoints(base){
    var b=String(base||'').trim().replace(/\s+/g,'');
    if(!b) return null;
    b=b.replace(/\/+$/,'');
    if(/\/chat\/completions$/i.test(b)){
      return {root:b.replace(/\/chat\/completions$/i,''),chat:b,models:b.replace(/\/chat\/completions$/i,'')+'/models'};
    }
    if(/\/models$/i.test(b)){
      var r=b.replace(/\/models$/i,'');
      return {root:r,chat:r+'/chat/completions',models:b};
    }
    return {root:b,chat:b+'/chat/completions',models:b+'/models'};
  }
  AI.endpoints=endpoints;

  function authHeaders(extra){
    var c=cfg();
    var h={'Authorization':'Bearer '+c.key};
    return Object.assign(h,extra||{});
  }

  /* 统一的错误翻译：把网关返回的 JSON 错误原话摊出来，而不是「请求失败」 */
  function errText(status,body){
    var msg='';
    try{
      var j=typeof body==='string'?JSON.parse(body):body;
      msg=(j&&j.error&&(j.error.message||j.error.type))||(j&&j.message)||
        (j&&j.error&&JSON.stringify(j.error))||'';
    }catch(e){ msg=String(body||'').slice(0,400); }
    var hint='';
    if(status===401) hint='API Key 无效或没有模型权限';
    else if(status===403) hint='Key 被限制（地区 / 用量 / 权限）';
    else if(status===404) hint='Base URL 路径不对：检查是否以 /v1 结尾';
    else if(status===429) hint='请求太频繁或额度不足';
    else if(status>=500) hint='服务端错误，稍后重试';
    return 'HTTP '+status+(hint?(' · '+hint):'')+(msg?(' · '+msg):'');
  }

  function req(url,opt,timeoutMs,extCtrl){
    var ctrl=extCtrl||(typeof AbortController!=='undefined'?new AbortController():null);
    var timedOut=false;
    var timer=setTimeout(function(){ timedOut=true; if(ctrl) ctrl.abort(); },timeoutMs||60000);
    var o=Object.assign({},opt||{});
    if(ctrl) o.signal=ctrl.signal;
    return fetch(url,o).then(function(r){
      var text=r.text();
      return text.then(function(t){
        clearTimeout(timer);
        return {ok:r.ok,status:r.status,text:t,res:r};
      });
    },function(e){
      clearTimeout(timer);
      if(timedOut){
        var te=new Error('请求超时（超过 '+Math.round((timeoutMs||60000)/1000)+' 秒），请检查网络或模型响应速度');
        te.code='TIMEOUT';
        throw te;
      }
      if(e&&e.name==='AbortError'){
        var ae=new Error('已中止本次请求');
        ae.code='ABORTED';
        throw ae;
      }
      throw e;
    });
  }

  /* ================= 拉取模型列表 ================= */
  AI.listModels=function(){
    var c=cfg();
    var ep=endpoints(c.base);
    if(!ep) return Promise.reject(new Error('请先填写 API 地址'));
    if(!c.key) return Promise.reject(new Error('请先填写 API 密钥'));
    return req(ep.models,{method:'GET',headers:authHeaders()},30000).then(function(r){
      if(!r.ok){
        /* 有些网关给 /models 返回 404，但 /chat/completions 能用：
           这时候不报死，让玩家手填模型名即可 */
        var e=new Error(errText(r.status,r.text));
        e.soft=true;
        throw e;
      }
      var j;
      try{ j=JSON.parse(r.text); }catch(e){ throw new Error('返回的不是 JSON：'+r.text.slice(0,200)); }
      var arr=(j&&(j.data||j.models))||[];
      var out=[];
      arr.forEach(function(m){
        var id=m&&(m.id||m.name||m.model);
        if(!id) return;
        /* 兼容 /models 里也混着 embedding、image 之类：只留看起来能聊天的 */
        if(/embedding|rerank|moderation|image|tts|audio|transcription/i.test(id)) return;
        out.push(id);
      });
      out.sort();
      return out;
    });
  };
  AI.testConnection=function(){
    var c=cfg();
    if(!c.model) return Promise.reject(new Error('请先选择模型'));
    var ep=endpoints(c.base);
    var body={
      model:c.model,
      messages:[{role:'user',content:'ping'}],
      max_tokens:8,
      stream:false
    };
    return req(ep.chat,{method:'POST',headers:authHeaders({'Content-Type':'application/json'}),
      body:JSON.stringify(body)},30000).then(function(r){
      if(!r.ok) throw new Error(errText(r.status,r.text));
      return true;
    });
  };

  /* ================= 工具定义 =================
     说明写得尽量「给模型看」：每个参数都带上取值范围与真实含义，
     否则模型很容易把 op 之类写成字符串、或把 uid 和机型 id 搞混。 */
    var OPA='经营主体：0=集团总部，1..N=子公司序号。不传就是当前正在经营的那一家。';

  var TOOLS = [
    /* ---------- 只读 ---------- */
    {
      type:'function',
      function:{name:'get_overview',description:'读取航司总览：现金、净资产、声望、日期、机队与航线规模、月度固定开销、最近经营日志。任何操作前先调它了解现状。',
        parameters:{type:'object',properties:{},required:[]}}
    },
    {
      type:'function',
      function:{name:'list_fleet',description:'列出机队。返回每架飞机的 uid、机型、归属公司、状态（idle 待命 / flying 执飞 / maint 检修）、机况、机龄、所在航线，以及机队摘要。大机队支持 offset/limit 分页。',
        parameters:{type:'object',properties:{
          op:{type:'integer',description:OPA+' 不传=全部公司'},
          status:{type:'string',enum:['all','idle','flying','maint'],description:'按状态筛选，默认 all'},
          offset:{type:'integer',description:'分页起始下标，默认 0'},
          limit:{type:'integer',description:'每页返回数量，默认 40，最大 80'}
        },required:[]}}
    },
    {
      type:'function',
      function:{name:'list_routes',description:'列出航线。返回航线 id、起降机场、距离、票价指数、产品档次、已派飞机数、每日利润。',
        parameters:{type:'object',properties:{
          op:{type:'integer',description:OPA+' 不传=全部公司'},
          kind:{type:'string',enum:['all','pax','cargo'],description:'客运 / 货运筛选，默认 all'}
        },required:[]}}
    },
    {
      type:'function',
      function:{name:'search_airports',description:'按城市名、机场名或三字码搜索机场，返回三字码、城市、等级、旅客吞吐、地理分区、是否在中国关境内（决定国内/国际航线）。',
        parameters:{type:'object',properties:{
          q:{type:'string',description:'搜索关键词，如「成都」「CTU」「Tokyo」；留空则返回当前有基地/时刻的机场'},
          limit:{type:'integer',description:'返回条数上限，默认 12'}
        },required:[]}}
    },
    {
      type:'function',
      function:{name:'list_aircraft_types',description:'列出可引进的机型，含座位数/载重、航程、售价、月租、租赁押金、所需航班/声望，以及当前能否直接租赁/购买。默认只返回当前已解锁且非拍卖限定的机型（按押金从低到高排序），避免结果过长。',
        parameters:{type:'object',properties:{
          max_range_km:{type:'integer',description:'只看航程≥该值的机型，可选'},
          kind:{type:'string',enum:['all','pax','cargo'],description:'客运 / 货运筛选，默认 all'},
          available_only:{type:'boolean',description:'是否只看当前已解锁、非拍卖限定的机型，默认 true'},
          limit:{type:'integer',description:'返回条数上限，默认 24，最大 64'}
        },required:[]}}
    },
    {
      type:'function',
      function:{name:'preview_route',description:'在真正开线之前试算：给定起降机场与（可选）参考机型，返回预计客流、上座率、单班利润、每日利润、航权许可费与回本天数。强烈建议开线前先试算。',
        parameters:{type:'object',properties:{
          from:{type:'string',description:'起飞机场三字码（必须是已有基地或有时刻的机场）'},
          to:{type:'string',description:'目的机场三字码'},
          kind:{type:'string',enum:['pax','cargo'],description:'默认 pax'},
          via:{type:'string',description:'经停机场三字码，可选'},
          price:{type:'number',description:'票价指数：0.6~1.6，1=标价'},
          svc:{type:'integer',description:'产品档次 1=经济 2=标准 3=精品 4=尊享，默认 2'},
          ref_type:{type:'string',description:'参考机型 id（如 C909），不传按机队自动挑'}
        },required:['from','to']}}
    },
    {
      type:'function',
      function:{name:'list_bases',description:'列出各经营主体的基地机场与时刻余量（own 已有时刻 / used 已用于航线 / free 剩余）。开线前用它确认起飞机场有基地和余量时刻。',
        parameters:{type:'object',properties:{op:{type:'integer',description:OPA+' 不传=全部'}},required:[]}}
    },
    {
      type:'function',
      function:{name:'list_research',description:'列出研究树：每项的名称、是否已完成、研究点需求、前置条件，以及当前研究点余额与日产。',
        parameters:{type:'object',properties:{},required:[]}}
    },
    {
      type:'function',
      function:{name:'list_companies',description:'列出集团结构：总部与各子公司的名称、二字码、基地、机队与航线数量、资产估值、日利润。',
        parameters:{type:'object',properties:{},required:[]}}
    },
    {
      type:'function',
      function:{name:'list_services',description:'读取各项服务设施等级与升级价格（客舱内饰、机上餐饮、贵宾休息室、机上娱乐、乘务培训、机上 Wi-Fi），以及安全培训等级与事故率。',
        parameters:{type:'object',properties:{},required:[]}}
    },
    {
      type:'function',
      function:{name:'get_finance',description:'读取财务：最近 N 天的收入/成本/利润曲线、月度报表、现有贷款（本金、余额、利率、月供）。',
        parameters:{type:'object',properties:{days:{type:'integer',description:'最近多少天，默认 14'}},required:[]}}
    },
    {
      type:'function',
      function:{name:'list_auctions',description:'列出飞机市场的拍品（二手/稀有市场机型）与一口价，以及我在拍卖行挂售的飞机。',
        parameters:{type:'object',properties:{},required:[]}}
    },
    {
      type:'function',
      function:{name:'list_company_offers',description:'列出可收购的电脑航司（报价、基地、机队规模、航线数、估值），以及资本市场里在拍的子公司。',
        parameters:{type:'object',properties:{},required:[]}}
    },

    /* ---------- 购机 / 机队 ---------- */
    {
      type:'function',
      function:{name:'lease_aircraft',description:'租赁一架飞机。需要现金足够押金（约 3 个月租金）、声望达到机型等级、且飞行记录达标。货运/宽体机型还需要对应研究。',
        parameters:{type:'object',properties:{
          type:{type:'string',description:'机型 id，见 list_aircraft_types，如 C909 / A320neo / B738'},
          op:{type:'integer',description:OPA}
        },required:['type']}}
    },
    {
      type:'function',
      function:{name:'buy_aircraft',description:'直接购买一架飞机（自有资产，月租为 0），比租赁贵但长期更划算。条件与租赁类似。',
        parameters:{type:'object',properties:{
          type:{type:'string',description:'机型 id'},
          op:{type:'integer',description:OPA}
        },required:['type']}}
    },
    {
      type:'function',
      function:{name:'buyout_aircraft',description:'把一架正在租赁的飞机买断为自有资产。',
        parameters:{type:'object',properties:{uid:{type:'string',description:'飞机 uid'}},required:['uid']}}
    },
    {
      type:'function',
      function:{name:'sell_aircraft',description:'出售自有飞机或退租租赁机（地面状态可用，飞行中不行）。',
        parameters:{type:'object',properties:{uid:{type:'string',description:'飞机 uid'}},required:['uid']}}
    },
    {
      type:'function',
      function:{name:'maintain_aircraft',description:'给指定飞机安排检修（机况 100% 时会被拒绝）。飞行中的飞机会被召回，本段航班取消。',
        parameters:{type:'object',properties:{uid:{type:'string',description:'飞机 uid'}},required:['uid']}}
    },
    {
      type:'function',
      function:{name:'maintain_all',description:'一键检修：把所有机况不满的飞机批量送厂，机况最差的优先，现金不够时只修最危险的几架。',
        parameters:{type:'object',properties:{},required:[]}}
    },
    {
      type:'function',
      function:{name:'move_aircraft',description:'把飞机划到另一家经营主体（总部↔子公司）。飞行中不能调机。',
        parameters:{type:'object',properties:{
          uid:{type:'string',description:'飞机 uid'},
          to_op:{type:'integer',description:'目标经营主体序号，0=总部'}
        },required:['uid','to_op']}}
    },
    {
      type:'function',
      function:{name:'convert_to_cargo',description:'把一架自有客机改装成同系列货机（需先有货运运营研究）。改装后原航线自动解除。',
        parameters:{type:'object',properties:{uid:{type:'string',description:'飞机 uid'}},required:['uid']}}
    },

    /* ---------- 航线 / 定价 ---------- */
    {
      type:'function',
      function:{name:'open_route',description:'开通一条航线（客运或货运），会扣除航权许可费。要求起飞机场是基地且有余量时刻。可选地一步派出飞机。',
        parameters:{type:'object',properties:{
          from:{type:'string',description:'起飞机场三字码'},
          to:{type:'string',description:'目的机场三字码'},
          kind:{type:'string',enum:['pax','cargo'],description:'默认 pax'},
          via:{type:'string',description:'经停机场三字码，可选'},
          price:{type:'number',description:'票价指数 0.6~1.6，默认 1'},
          svc:{type:'integer',description:'产品档次 1~4，默认 2'},
          op:{type:'integer',description:OPA},
          auto_assign:{type:'boolean',description:'开通后自动从机队挑最合适的一架空闲飞机派上去，默认 true'},
          aircraft_uid:{type:'string',description:'指定派哪架飞机（优先于 auto_assign），可选'}
        },required:['from','to']}}
    },
    {
      type:'function',
      function:{name:'close_route',description:'关停一条航线（需先把飞机调离）。许可费不退。',
        parameters:{type:'object',properties:{route_id:{type:'string',description:'航线 id'}},required:['route_id']}}
    },
    {
      type:'function',
      function:{name:'assign_aircraft',description:'把一架空闲飞机派到某条航线。会自动从原航线撤下。',
        parameters:{type:'object',properties:{
          uid:{type:'string',description:'飞机 uid'},
          route_id:{type:'string',description:'航线 id'}
        },required:['uid','route_id']}}
    },
    {
      type:'function',
      function:{name:'unassign_aircraft',description:'把飞机从航线上撤下、回到待命。飞行中不能撤。',
        parameters:{type:'object',properties:{uid:{type:'string',description:'飞机 uid'}},required:['uid']}}
    },
    {
      type:'function',
      function:{name:'set_route_price',description:'调整航线票价指数（0.6~1.6）。价格高则利润高但上座率下降。',
        parameters:{type:'object',properties:{
          route_id:{type:'string',description:'航线 id'},
          price:{type:'number',description:'票价指数 0.6~1.6'}
        },required:['route_id','price']}}
    },
    {
      type:'function',
      function:{name:'set_route_service',description:'调整航线产品档次（1 经济 / 2 标准 / 3 精品 / 4 尊享）。档次越高票价溢价与吸引力越大，但每客成本也更高。',
        parameters:{type:'object',properties:{
          route_id:{type:'string',description:'航线 id'},
          svc:{type:'integer',description:'1~4'}
        },required:['route_id','svc']}}
    },

    /* ---------- 基地 / 时刻 / 投资 ---------- */
    {
      type:'function',
      function:{name:'buy_slot',description:'在某机场购买一个时刻；如果那里还不是基地，会同时设立为该公司的基地。',
        parameters:{type:'object',properties:{
          code:{type:'string',description:'机场三字码'},
          op:{type:'integer',description:OPA}
        },required:['code']}}
    },
    {
      type:'function',
      function:{name:'upgrade_service',description:'升级一项公司级服务设施（客舱内饰 / 机上餐饮 / 贵宾休息室 / 机上娱乐 / 乘务培训 / 机上 Wi-Fi），每级提高吸引力和声望。',
        parameters:{type:'object',properties:{
          key:{type:'string',enum:['cabin','catering','lounge','ife','crew','wifi'],description:'设施键名'}
        },required:['key']}}
    },
    {
      type:'function',
      function:{name:'upgrade_safety_training',description:'升级飞行员培训等级，直接降低单班事故率。',
        parameters:{type:'object',properties:{},required:[]}}
    },
    {
      type:'function',
      function:{name:'start_research',description:'点亮一项研究（需要足够研究点且前置已完成）。研究解锁货运/宽体/彩绘，并提供收益、油耗、时刻费等加成。',
        parameters:{type:'object',properties:{id:{type:'string',description:'研究 id，见 list_research'}},required:['id']}}
    },
    {
      type:'function',
      function:{name:'build_lab',description:'在一座已有基地的机场建设研究室，按天产出研究点。',
        parameters:{type:'object',properties:{
          code:{type:'string',description:'机场三字码'},
          op:{type:'integer',description:OPA}
        },required:['code']}}
    },
    {
      type:'function',
      function:{name:'upgrade_lab',description:'升级某座机场的研究室等级，提高日产量。',
        parameters:{type:'object',properties:{
          code:{type:'string',description:'机场三字码'},
          op:{type:'integer',description:OPA}
        },required:['code']}}
    },
    {
      type:'function',
      function:{name:'set_auto_maint',description:'设置自动检修：机况低于阈值时自动送厂。',
        parameters:{type:'object',properties:{
          on:{type:'boolean',description:'是否开启'},
          threshold:{type:'integer',description:'机况阈值 20~95，默认 60'}
        },required:['on']}}
    },

    /* ---------- 集团 / 金融 ---------- */
    {
      type:'function',
      function:{name:'create_subsidiary',description:'设立一家子公司：需要现金、空闲名额，且基地机场未被其他公司占用。',
        parameters:{type:'object',properties:{
          name:{type:'string',description:'公司名称'},
          code:{type:'string',description:'二字代码'},
          hq:{type:'string',description:'基地机场三字码'}
        },required:['name','hq']}}
    },
    {
      type:'function',
      function:{name:'set_active_company',description:'切换当前经营主体：之后的购机、开线都会记在这家公司名下。',
        parameters:{type:'object',properties:{op:{type:'integer',description:'0=总部，1..N=子公司'}},required:['op']}}
    },
    {
      type:'function',
      function:{name:'take_loan',description:'申请银行贷款，现金立刻到账，之后按月还本息。金额上限与净资产挂钩。',
        parameters:{type:'object',properties:{
          amount:{type:'number',description:'金额（元）'},
          term:{type:'integer',description:'期限（月）：24 / 36 / 48 / 60'}
        },required:['amount','term']}}
    },
    {
      type:'function',
      function:{name:'repay_loan',description:'提前结清一笔贷款（需付 2% 的提前还款费）。',
        parameters:{type:'object',properties:{loan_id:{type:'string',description:'贷款 id'}},required:['loan_id']}}
    },
    {
      type:'function',
      function:{name:'claim_pass_rewards',description:'领取航司通行证里所有可领取的奖励（现金 / 研究点 / 声望 / 机型购买权）。',
        parameters:{type:'object',properties:{track:{type:'string',enum:['free','p','s'],description:'奖励档位：free 基础 / p 高级 / s 至尊，默认全部领'}},required:[]}}
    },
    {
      type:'function',
      function:{name:'buy_aircraft_auction',description:'在飞机市场出一口价或竞价买下一架二手飞机。',
        parameters:{type:'object',properties:{
          listing_id:{type:'string',description:'拍品 id，见 list_auctions'},
          mode:{type:'string',enum:['buynow','bid'],description:'buynow=一口价（必得），bid=竞价（可能被别人抢）'}
        },required:['listing_id']}}
    },
    {
      type:'function',
      function:{name:'acquire_airline',description:'收购一家电脑航司或拍卖行在拍的子公司：整支机队与航线网络并入集团，成为新的子公司。需要空闲子公司名额。',
        parameters:{type:'object',properties:{
          offer_id:{type:'string',description:'标的 id，见 list_company_offers'}
        },required:['offer_id']}}
    },
    {
      type:'function',
      function:{name:'rename_airline',description:'修改总部航司的名称、二字代码与呼号。',
        parameters:{type:'object',properties:{
          name:{type:'string',description:'名称'},
          code:{type:'string',description:'二字代码'},
          callsign:{type:'string',description:'呼号，可选'}
        },required:['name']}}
    },
    {
      type:'function',
      function:{name:'set_speed',description:'设置游戏时间流速。0=暂停，1/2/4/8 倍速。长时间规划时建议先暂停。',
        parameters:{type:'object',properties:{
          speed:{type:'integer',description:'0 / 1 / 2 / 4 / 8'}
        },required:['speed']}}
    },

    /* ---------- 长期 Agent 任务编排（无需写操作审批） ---------- */
    {
      type:'function',
      function:{name:'agent_update_plan',description:'更新长期 Agent 的阶段性任务清单与当前进度总结。接到长期任务后应先制定清晰步骤，并在推进过程中随时把已完成的步骤标为 done。',
        parameters:{type:'object',properties:{
          summary:{type:'string',description:'一句话概括当前阶段进展'},
          steps:{
            type:'array',
            description:'任务步骤列表（建议 3~8 步）',
            items:{
              type:'object',
              properties:{
                title:{type:'string',description:'步骤标题'},
                status:{type:'string',enum:['pending','doing','done','blocked'],description:'状态'},
                note:{type:'string',description:'简短备注（如缺现金、等待研究等）'}
              },
              required:['title','status']
            }
          }
        },required:['steps']}}
    },
    {
      type:'function',
      function:{name:'agent_save_memory',description:'读写 Agent 的长期工作记忆（跨周期、跨刷新保留）。用于记录关键战略约定、正在观察的航线、攒钱目标等，避免上下文滚动后遗忘。',
        parameters:{type:'object',properties:{
          action:{type:'string',enum:['add','replace','clear'],description:'add=追加一条；replace=用 notes 整表替换精简；clear=清空'},
          note:{type:'string',description:'action=add 时要记住的内容（尽量精炼带数字）'},
          notes:{type:'array',items:{type:'string'},description:'action=replace 时的新记忆数组'}
        },required:['action']}}
    },
    {
      type:'function',
      function:{name:'agent_wait',description:'在长期 Agent 模式中声明「本周期能做的事已做完，先休眠等待游戏推进再自动唤醒」。可按游戏天数等待，也可设置目标现金提前唤醒。',
        parameters:{type:'object',properties:{
          game_days:{type:'integer',description:'等待推进的游戏天数（1~30），默认按配置间隔'},
          target_cash:{type:'number',description:'可选：现金达到该数额（元）时立即提前唤醒'},
          reason:{type:'string',description:'等待原因，会展示给玩家看（如「攒够 1500 万租 A320neo」）'},
          speed:{type:'integer',description:'可选：若希望等待期间游戏按 1/2/4/8 倍速推进，可填目标倍速（无审批模式下自动生效）'}
        },required:['reason']}}
    },
    {
      type:'function',
      function:{name:'agent_finish_task',description:'宣布当前长期 Agent 任务目标已全部达成，结束长期托管并向玩家汇报最终成果。',
        parameters:{type:'object',properties:{
          summary:{type:'string',description:'最终成果总结（包含关键指标变化）'}
        },required:['summary']}}
    }
  ];
  AI.TOOLS=TOOLS;

  /* ================= 工具实现 =================
     全部直接调用游戏自己的业务函数（State / Company / Research / Capital / Pass / AcMarket），
     不复制任何经营逻辑——这样 AI 做的每一件事和玩家点按钮完全等价。 */
  function G(){ return window.State?State.G:null; }
  function acOf(t){ return (window.AC_BY_ID||{})[t]||{id:t,short:String(t),seats:0,range:0,price:0,lease:0}; }
  function apOf(c){ return (window.AIRPORT_BY_CODE||{})[c]||null; }
  function opOf(v){ return v==null?State.activeOp():Math.max(0,Math.min((G().subs||[]).length,+v||0)); }
  function money(v){ return U.money(v); }

  var IMPL = {
    get_overview:function(){
      var g=G();
      var flying=g.fleet.filter(function(a){return a.status==='flying';}).length;
      var maint=g.fleet.filter(function(a){return a.status==='maint'||a.pendingMaint;}).length;
      var idle=g.fleet.length-flying-maint;
      var routes=g.routes.length;
      return {
        airline:g.airline.name, code:g.airline.code, callsign:g.airline.callsign,
        day:State.day(), clock:Math.floor(State.hourOfDay())+':00',
        cash:Math.round(g.cash), cashText:money(g.cash),
        netWorth:Math.round(State.netWorth()), netWorthText:money(State.netWorth()),
        rep:Math.round(g.rep*10)/10,
        fleet:{total:g.fleet.length,flying:flying,maint:maint,idle:idle},
        routes:{total:routes,pax:g.routes.filter(function(r){return r.kind!=='cargo';}).length,cargo:g.routes.filter(function(r){return r.kind==='cargo';}).length},
        subsidiaries:(g.subs||[]).length,
        hq:g.airline.hq+
          (apOf(g.airline.hq)?(' · '+apOf(g.airline.hq).city+' '+apOf(g.airline.hq).name):''),
        monthlyFixed:money(State.monthlyLease()+State.monthlyUpkeep()+State.monthlyStaff()+State.monthlyHQ()+State.routeRent()),
        fuelPrice:Math.round(State.fuelPrice()*100)/100,
        serviceScore:Math.round(State.serviceScore()*100)/100,
        loans:g.loans.length,
        researchPoints:window.Research?Research.points():0,
        recentLog:(g.log||[]).slice(0,10).map(function(x){return '第'+x.t+'天 '+x.msg;})
      };
    },

    list_fleet:function(args){
      var g=G();
      var op=args.op==null?null:opOf(args.op);
      var st=args.status||'all';
      var filtered=g.fleet.filter(function(a){
        if(op!=null&&(+a.op||0)!==op) return false;
        if(st==='idle') return a.status!=='flying'&&a.status!=='maint'&&!a.pendingMaint;
        return st==='all'||a.status===st;
      });
      var off=Math.max(0,Math.floor(+args.offset||0));
      var lim=Math.max(1,Math.min(80,Math.floor(+args.limit||40)));
      var lowCond=filtered.filter(function(a){ return (a.cond==null?100:a.cond)<70; }).length;
      var out=filtered.slice(off,off+lim).map(function(a){
        var t=acOf(a.type);
        var r=a.routeId?State.routeById(a.routeId):null;
        return {
          uid:a.uid, type:a.type, model:t.short,
          op:+a.op||0, company:State.opName(+a.op||0),
          status:a.status||'idle',
          statusCn:{idle:'待命',flying:'执飞中',maint:'检修中'}[a.status]||a.status,
          pendingMaint:!!a.pendingMaint,
          cond:Math.round((a.cond==null?100:a.cond)),
          ageYears:Math.round((State.ageOf?State.ageOf(a):(a.age||0))*10)/10,
          mode:a.mode, seats:t.seats||0, payloadT:t.payload||null, rangeKm:t.range,
          route:r?(apOf(r.from).city+' ⇄ '+apOf(r.to).city+' ('+r.id+')'):null,
          routeId:a.routeId||null,
          nextDepHour:Math.round(a.nextDep*10)/10
        };
      });
      return {total:filtered.length,offset:off,returned:out.length,hasMore:(off+out.length)<filtered.length,
        lowCondCount:lowCond,fleet:out};
    },

    list_routes:function(args){
      var g=G();
      var op=args.op==null?null:opOf(args.op);
      var k=args.kind||'all';
      var out=g.routes.filter(function(r){
        if(op!=null&&(+r.op||0)!==op) return false;
        if(k!=='all'&&(r.kind||'pax')!==k) return false;
        return true;
      }).map(function(r){
        var A=apOf(r.from),B=apOf(r.to);
        var tot=State.routeTotal(r.id);
        return {
          route_id:r.id,
          from:r.from, to:r.to,
          fromCity:A?A.city:r.from, toCity:B?B.city:r.to,
          via:r.via||null,
          label:A?U.apLabel(A)+' ⇄ '+U.apLabel(B):(r.from+'-'+r.to),
          distKm:Math.round(r.dist),
          kind:r.kind||'pax', intl:!!r.intl,
          op:+r.op||0, company:State.opName(+r.op||0),
          price:Math.round(r.price*100)/100,
          svc:r.svc, svcName:State.svcOf(r.svc).name,
          aircraft:r.aircraft.length,
          dailyProfit:Math.round(tot.perDay),
          dailyProfitText:money(tot.perDay),
          avgLoadFactor:Math.round(tot.lf*100),
          mature:Math.round(r.mature*100)
        };
      });
      return {count:out.length,routes:out};
    },

    search_airports:function(args){
      var q=String(args.q||'').trim().toLowerCase();
      var lim=Math.max(1,Math.min(40,+args.limit||12));
      if(!q){
        var g=G(), out=[];
        Object.keys(g.bases||{}).forEach(function(c){ if(apOf(c)) out.push(apOf(c)); });
        (g.subs||[]).forEach(function(s){
          Object.keys(s.bases||{}).forEach(function(c){ if(apOf(c)&&out.indexOf(apOf(c))<0) out.push(apOf(c)); });
        });
        return {count:out.length,airports:out.slice(0,lim).map(apBrief)};
      }
      var hit=(window.AIRPORTS||[]).filter(function(a){
        return (a.c||'').toLowerCase()===q||
          (a.c||'').toLowerCase().indexOf(q)===0&&q.length>=2||
          (a.city||'').toLowerCase().indexOf(q)>=0||
          (a.name||'').toLowerCase().indexOf(q)>=0||
          (a.en||'').toLowerCase().indexOf(q)>=0;
      });
      hit.sort(function(a,b){ return (b.pax||0)-(a.pax||0); });
      return {count:hit.length,airports:hit.slice(0,lim).map(apBrief)};
    },

    list_aircraft_types:function(args){
      var g=G();
      var k=args.kind||'all';
      var minR=+args.max_range_km||0;
      var availOnly=args.available_only!==false;
      var lim=Math.max(1,Math.min(64,Math.floor(+args.limit||24)));
      var flights=(g&&g.stats&&g.stats.flights)||0;
      var rep=(g&&g.rep)||0;
      var cash=(g&&g.cash)||0;
      var all=(window.AIRCRAFT||[]).filter(function(t){
        if(k==='pax'&&t.cat==='cargo') return false;
        if(k==='cargo'&&t.cat!=='cargo') return false;
        if(minR&&t.range<minR) return false;
        return true;
      }).map(function(t){
        var gate=window.State?State.researchGate(t.id):null;
        var lic=window.State?State.licensed(t.id):true;
        var need=(window.State&&State.leaseNeed)?State.leaseNeed(t.id):{deposit:Math.round((t.lease||0)*3),flights:0};
        var reqRep=(window.State&&State.unlockTier&&window.TIER_REP)?TIER_REP[State.unlockTier(t.id)]:(window.TIER_REP?TIER_REP[t.tier]:0);
        var unlocked=!gate&&lic&&!t.market&&rep>=reqRep;
        var canLeaseNow=unlocked&&flights>=(need.flights||0)&&cash>=(need.deposit||0);
        var canBuyNow=unlocked&&cash>=(t.price||0);
        var item={
          type:t.id, model:t.short, cat:t.cat,
          seats:t.seats||0, rangeKm:t.range,
          price:Math.round(t.price),
          lease:Math.round(t.lease),
          leaseDeposit:Math.round(need.deposit||0),
          needFlights:need.flights||0,
          reqRep:reqRep||0,
          canLeaseNow:canLeaseNow,
          canBuyNow:canBuyNow
        };
        if(t.payload) item.payloadT=t.payload;
        if(gate) item.needsResearch=gate;
        if(!lic) item.needsLicense=true;
        if(t.market) item.onAuctionOnly=true;
        item._unlocked=unlocked;
        return item;
      });
      all.sort(function(a,b){ return (a.leaseDeposit||a.price)-(b.leaseDeposit||b.price); });
      var list=availOnly?all.filter(function(x){return x._unlocked;}):all;
      if(availOnly&&!list.length) list=all.filter(function(x){return !x.onAuctionOnly;});
      var total=list.length;
      var out=list.slice(0,lim).map(function(x){ delete x._unlocked; return x; });
      return {total:total,returned:out.length,cash:Math.round(cash),rep:Math.round(rep*10)/10,flights:flights,types:out};
    },

    preview_route:function(args){
      var from=String(args.from||'').toUpperCase(),to=String(args.to||'').toUpperCase();
      if(!apOf(from)) return {error:'找不到起飞机场 '+from};
      if(!apOf(to)) return {error:'找不到目的机场 '+to};
      var opv=State.activeOp();
      if(!State.baseOf(from,opv)) return {error:from+' 还不是'+State.opName(opv)+'的基地。请先用 list_bases 查，或 buy_slot 在那里设立基地'};
      var kind=args.kind==='cargo'?'cargo':'pax';
      var m=State.routePreview(from,to,args.price==null?1:+args.price,args.svc==null?2:+args.svc,
        kind,opv,args.via?String(args.via).toUpperCase():null,args.ref_type||null);
      if(!m) return {error:'无法试算（可能没有能飞该距离的机型）'};
      return {
        from:from, to:to, via:args.via||null,
        distKm:Math.round(m.dist),
        demandPerDay:m.demand,
        intl:!!m.intl,
        referenceAircraft:m.ac.type+(m.ac.ghost?'（幽灵参考，机队暂无同型）':'（'+m.ac.uid+'）'),
        seats:m.seats, expectedLoadFactor:Math.round((m.lf||0)*100),
        unitFare:m.unitFare, perFlightProfit:Math.round(m.profit),
        dailyProfit:Math.round(m.perDay), dailyProfitText:money(m.perDay),
        permitFee:m.permit, permitFeeText:money(m.permit),
        paybackDays:m.payback,
        verdict:m.perDay>0?'这条线日子能赚钱':'这条线每天在亏钱，建议换机场或调票价'
      };
    },

    list_bases:function(args){
      var g=G();
      var ops=args.op==null?null:opOf(args.op);
      var out=[];
      Company.list().forEach(function(co){
        if(!co) return;
        if(ops!=null&&co.op!==ops) return;
        var bases=State.basesOf(co.op), slots=State.slotsOf(co.op);
        Object.keys(slots).forEach(function(c){
          var si=State.slotInfo(c,co.op);
          if(!bases[c]&&!si.own) return;
          var ap=apOf(c);
          out.push({
            op:co.op, company:co.name, code:c,
            city:ap?ap.city:c, airport:ap?ap.name:'',
            tier:ap?ap.t:null, isHq:!!(bases[c]&&bases[c].hq),
            slotsOwned:si.own, slotsUsed:si.used, slotsFree:si.free,
            slotPrice:State.slotPrice(c,co.op), slotPriceText:money(State.slotPrice(c,co.op))
          });
        });
      });
      return {count:out.length,bases:out};
    },

    list_research:function(){
      var R=window.Research; if(!R) return {error:'研究系统未加载'};
      var lg=G().research||{};
      var out=(window.RESEARCH||[]).map(function(r){
        var done=!!(lg.done&&lg.done[r.id]);
        var can=done?null:R.can(r.id);
        return {
          id:r.id, name:r.name, category:r.cat, cost:r.cost, done:done,
          requirements:(r.req||[]).map(function(x){return ((window.RESEARCH_BY_ID||{})[x]||{}).name||x;}),
          canStart:can?can.ok:false, blockReason:can&&!can.ok?can.msg:null,
          effect:r.eff||null,
          desc:r.desc
        };
      });
      return {points:R.points(), dailyRate:R.dayRate(), labs:R.labCount(),
        buildCost:R.buildCost(), buildCostText:money(R.buildCost()),
        items:out};
    },

    list_companies:function(){
      var out=Company.list().map(function(co){
        if(!co) return null;
        var fleetN=(G().fleet||[]).filter(function(a){return (+a.op||0)===(+co.op||0);}).length;
        var routeN=(G().routes||[]).filter(function(r){return (+r.op||0)===(+co.op||0);}).length;
        return {
          op:co.op, name:co.name, code:co.code, hq:co.hq,
          isHq:co.op===0, active:(+G().op||0)===co.op,
          fleet:fleetN, routes:routeN,
          value:Math.round(Company.valueOf(co.op)),
          valueText:money(Company.valueOf(co.op)),
          dailyProfit:Company.dayProfit(co.op),
          dailyProfitText:money(Company.dayProfit(co.op))
        };
      }).filter(Boolean);
      return {count:out.length,maxSlots:Company.maxSlots(),
        room:Company.room(),createCost:Company.createCost(),createCostText:money(Company.createCost()),
        companies:out};
    },

    list_services:function(){
      var g=G();
      var out=Object.keys(State.SVC_DEF).map(function(k){
        var d=State.SVC_DEF[k];
        return {key:k, name:d.name, level:g.service[k]||0, maxLevel:5,
          upgradeCost:State.svcCost(k,g.service[k]||1),
          upgradeCostText:money(State.svcCost(k,g.service[k]||1))};
      });
      var acc=window.Accident&&Accident.rateInfo?Accident.rateInfo(g):null;
      return {services:out, serviceScore:Math.round(State.serviceScore()*100)/100,
        safety:acc?{trainingLevel:acc.lv,name:acc.name,accidentRate1In:acc.oneIn,
          nextLevel:Accident.nextTrain(g)?{name:Accident.nextTrain(g).name,cost:Accident.nextTrain(g).cost,costText:money(Accident.nextTrain(g).cost)}:null}:null};
    },

    get_finance:function(args){
      var g=G();
      var n=Math.max(1,Math.min(60,+args.days||14));
      var daily=(g.finance.daily||[]).slice(-n).map(function(d){
        return {day:d.d,rev:d.rev,cost:d.cost,profit:d.rev-d.cost};
      });
      return {
        cash:Math.round(g.cash), cashText:money(g.cash),
        netWorth:Math.round(State.netWorth()), netWorthText:money(State.netWorth()),
        today:g.finance.today,
        daily:daily,
        months:(g.finance.months||[]).slice(-6).map(function(m){
          return {month:m.month,year:m.year,rev:m.rev,cost:m.cost,profit:m.profit};
        }),
        loans:(g.loans||[]).map(function(l){
          return {loan_id:l.id,principal:l.principal,remaining:Math.round(l.remain),
            rate:Math.round(l.rate*1000)/10,termMonths:l.term,monthly:l.monthly,
            monthlyText:money(l.monthly),monthsLeft:l.left};
        }),
        loanLimit:Math.round(Math.max(3000000,State.netWorth()*0.9))
      };
    },

    list_auctions:function(){
      var M=window.AcMarket; if(!M) return {error:'飞机市场未加载'};
      var list=M.listings().map(function(l){
        var t=acOf(l.type);
        return {listing_id:l.id, type:l.type, model:t.short, cond:Math.round(l.cond||80),
          currentPrice:Math.round(l.cur), currentPriceText:money(l.cur),
          buyNowPrice:Math.round(M.buyNowPrice(l)), buyNowText:money(M.buyNowPrice(l)),
          top:l.top==='you'?'你':(l.top==='ai'?'其他买家':'无'),
          endsInHours:Math.round((l.ends-G().hour)*10)/10};
      });
      return {listings:list,
        myListings:M.mine().map(function(l){
          return {id:l.id,type:l.type,price:l.price,currentBid:l.bid||0,endsInHours:Math.round((l.ends-G().hour)*10)/10};
        })};
    },

    list_company_offers:function(){
      var out={};
      if(window.Company){
        out.acquisitionOffers=Company.market().map(function(o){
          var sub=o.hq?apOf(o.hq):null;
          return {offer_id:o.id,name:o.name,code:o.code,
            hq:o.hq, hqCity:sub?sub.city:o.hq,
            price:Math.round(o.price), priceText:money(o.price),
            fleet:(o.fleet||[]).map(function(f){
              var t=acOf(f.type);
              return f.n+'× '+t.short;
            }).join('、'),
            routes:o.routes, rep:o.rep
          };
        });
      }
      if(window.Capital){
        out.subsidiaryAuctions=Capital.listings().map(function(l){
          return {offer_id:'cap:'+l.id, name:l.name, code:l.code,
            hq:l.hq, currentBid:Math.round(l.cur), buyNow:Math.round(l.ask*1.08),
            buyNowText:money(l.ask*1.08),
            fairValue:Capital.fairValue(l),
            fleet:(l.fleet||[]).map(function(f){var t=acOf(f.type);return f.n+'× '+t.short;}).join('、'),
            routes:l.routes, endsInHours:Math.round((l.ends-G().hour)*10)/10,
            note:'拍卖行的子公司需要用「资本市场」页里的竞拍/一口价按钮成交；AI 只能收购列表里的 offer_id'
          };
        });
      }
      out.companyRoom=window.Company?Company.room():0;
      return out;
    },

    /* ---------- 写操作 ---------- */
    lease_aircraft:function(args){
      if(!args.type) return {error:'缺少机型 type'};
      var r=State.leaseAircraft(String(args.type).toUpperCase(),args.op==null?undefined:opOf(args.op));
      return r.ok?{ok:true,uid:r.ac.uid,model:acOf(r.ac.type).short,deposit:r.deposit,depositText:money(r.deposit)}
        :{ok:false,msg:r.msg};
    },
    buy_aircraft:function(args){
      if(!args.type) return {error:'缺少机型 type'};
      var r=State.buyAircraft(String(args.type).toUpperCase(),args.op==null?undefined:opOf(args.op));
      return r.ok?{ok:true,uid:r.ac.uid,model:acOf(r.ac.type).short,price:acOf(r.ac.type).price,priceText:money(acOf(r.ac.type).price)}
        :{ok:false,msg:r.msg};
    },
    buyout_aircraft:function(args){
      var r=State.buyoutAircraft(String(args.uid));
      return r.ok?{ok:true,uid:args.uid,price:r.price,priceText:money(r.price)}:{ok:false,msg:r.msg};
    },
    sell_aircraft:function(args){
      var r=State.sellAircraft(String(args.uid));
      return r.ok?{ok:true,uid:args.uid,recovered:r.val,recoveredText:money(r.val)}:{ok:false,msg:r.msg};
    },
    maintain_aircraft:function(args){
      var r=State.maintain(String(args.uid));
      if(!r.ok) return {ok:false,msg:r.msg};
      return {ok:true,cost:r.cost||0,costText:money(r.cost||0),recalled:!!r.recalled,queued:!!r.queued,
        canceledFlights:r.recalled?1:0, rebookedPax:r.pax||0};
    },
    maintain_all:function(){
      var r=State.maintainAll();
      if(!r||!r.ok) return {ok:false,msg:(r&&r.msg)||'当前没有需要检修的飞机',yard:(r&&r.yard)||0};
      return {ok:true,serviced:r.n||0,recalled:r.recalled||0,lostRev:Math.round(r.lost||0),
        rebookedPax:r.pax||0,cost:Math.round(r.cost||0),costText:money(r.cost||0),
        skippedForCash:r.skipped||0,totalNeed:Math.round(r.need||0),cashAfter:Math.round(r.cash||0)};
    },
    move_aircraft:function(args){
      var r=State.moveAircraft(String(args.uid),+args.to_op||0);
      return r.ok?{ok:true,uid:args.uid,toCompany:State.opName(+args.to_op||0)}:{ok:false,msg:r.msg};
    },
    convert_to_cargo:function(args){
      var r=State.convertCargo(String(args.uid));
      return r.ok?{ok:true,uid:args.uid,newType:r.type,cost:r.cost,costText:money(r.cost)}:{ok:false,msg:r.msg};
    },

    open_route:function(args){
      var from=String(args.from||'').toUpperCase(),to=String(args.to||'').toUpperCase();
      var opt={price:args.price==null?1:+args.price,svc:args.svc==null?2:+args.svc,
        kind:args.kind==='cargo'?'cargo':'pax',
        via:args.via?String(args.via).toUpperCase():null,op:args.op==null?undefined:opOf(args.op)};
      var r=State.openRoute(from,to,opt);
      if(!r.ok) return {ok:false,msg:r.msg};
      var out={ok:true,route_id:r.route.id,from:from,to:to,kind:opt.kind,
        permitFee:State.permitCost(from,to)};
      var uid=args.aircraft_uid?String(args.aircraft_uid):null;
      if(!uid&&args.auto_assign!==false){
        var pick=State.pickAcForRoute(r.route);
        if(pick) uid=pick.uid;
      }
      if(uid){
        var ar=State.assign(uid,r.route.id);
        if(ar&&ar.ok){ out.assignedAircraft=uid; }
        else out.assignError=(ar&&ar.msg)||'无法派机，请手动 assign_aircraft';
      }else{
        out.note='航线已开通，但机队里没有空闲且合适的飞机。请先购机再 assign_aircraft';
      }
      if(window.UI&&UI.setRouteKind) UI.setRouteKind(opt.kind);
      App.switchView('routes');
      return out;
    },
    close_route:function(args){
      var r=State.closeRoute(String(args.route_id));
      return r&&r.ok?{ok:true,route_id:args.route_id}:(r?{ok:false,msg:r.msg}:{ok:false,msg:'没有这条航线'});
    },
    assign_aircraft:function(args){
      var r=State.assign(String(args.uid),String(args.route_id));
      return r.ok?{ok:true,uid:args.uid,route_id:args.route_id}:{ok:false,msg:r.msg};
    },
    unassign_aircraft:function(args){
      var r=State.unassign(String(args.uid));
      return r.ok?{ok:true,uid:args.uid}:{ok:false,msg:r.msg};
    },
    set_route_price:function(args){
      var r=State.routeById(String(args.route_id));
      if(!r) return {ok:false,msg:'没有这条航线'};
      State.setPrice(r.id,+args.price);
      return {ok:true,route_id:r.id,price:r.price};
    },
    set_route_service:function(args){
      var r=State.setRouteSvc(String(args.route_id),+args.svc);
      return r.ok?{ok:true,route_id:args.route_id,svc:+args.svc}:{ok:false,msg:r.msg};
    },

    buy_slot:function(args){
      var code=String(args.code||'').toUpperCase();
      var r=State.buySlot(code,args.op==null?undefined:opOf(args.op));
      return r.ok?{ok:true,code:code,price:r.price,priceText:money(r.price),slots:State.slotInfo(code,args.op==null?undefined:opOf(args.op))}
        :{ok:false,msg:r.msg};
    },
    upgrade_service:function(args){
      var r=State.upgradeService(String(args.key));
      return r.ok?{ok:true,key:args.key,newLevel:G().service[args.key]}:{ok:false,msg:r.msg};
    },
    upgrade_safety_training:function(){
      if(!window.Accident) return {error:'安全系统未加载'};
      var r=Accident.upgradeTrain();
      return r.ok?{ok:true,level:r.level.lv,name:r.level.name,cost:r.level.cost,costText:money(r.level.cost)}
        :{ok:false,msg:r.msg};
    },
    start_research:function(args){
      if(!window.Research) return {error:'研究系统未加载'};
      var r=Research.start(String(args.id));
      return r.ok?{ok:true,id:args.id,name:r.item.name}:{ok:false,msg:r.msg};
    },
    build_lab:function(args){
      if(!window.Research) return {error:'研究系统未加载'};
      var r=Research.build(args.op==null?undefined:opOf(args.op),String(args.code||'').toUpperCase());
      return r.ok?{ok:true,code:args.code,cost:r.cost,costText:money(r.cost)}:{ok:false,msg:r.msg};
    },
    upgrade_lab:function(args){
      if(!window.Research) return {error:'研究系统未加载'};
      var r=Research.upgrade(args.op==null?undefined:opOf(args.op),String(args.code||'').toUpperCase());
      return r.ok?{ok:true,code:args.code,level:r.lv,cost:r.cost,costText:money(r.cost)}:{ok:false,msg:r.msg};
    },
    set_auto_maint:function(args){
      var c=State.setAutoMaint(!!args.on,args.threshold==null?undefined:+args.threshold);
      if(!window.Research||!Research.has('maint')){
        return {ok:true,on:c.on,threshold:c.threshold,
          warning:'自动检修需要先完成「定期检修体系」研究，否则日结时不会自动执行'};
      }
      return {ok:true,on:c.on,threshold:c.threshold};
    },

    create_subsidiary:function(args){
      if(!window.Company) return {error:'集团系统未加载'};
      var r=Company.create({name:String(args.name||'').slice(0,14),
        code:String(args.code||'').toUpperCase().slice(0,2),
        hq:String(args.hq||'').toUpperCase()});
      return r.ok?{ok:true,op:r.op,name:r.sub.name,cost:r.cost,costText:money(r.cost)}:{ok:false,msg:r.msg};
    },
    set_active_company:function(args){
      if(!window.Company) return {error:'集团系统未加载'};
      Company.setActive(+args.op||0);
      var co=Company.get(+args.op||0);
      UI.renderAll();
      return {ok:true,op:+args.op||0,company:co?co.name:'总部'};
    },
    take_loan:function(args){
      var r=State.takeLoan(Math.round(+args.amount||0),+args.term||36);
      return r.ok?{ok:true,amount:r.offer.amount,rate:Math.round(r.offer.rate*1000)/10,
        monthly:r.offer.monthly,monthlyText:money(r.offer.monthly),total:r.offer.total,termMonths:r.offer.term}
        :{ok:false,msg:r.msg};
    },
    repay_loan:function(args){
      var r=State.repayLoan(String(args.loan_id));
      return r.ok?{ok:true,loan_id:args.loan_id}:{ok:false,msg:r.msg};
    },
    claim_pass_rewards:function(args){
      if(!window.Pass) return {error:'通行证系统未加载'};
      var tracks=args.track?[args.track]:['free','p','s'];
      var out={};
      tracks.forEach(function(t){
        var r=Pass.claimAll(t);
        out[t==='free'?'free':(t==='p'?'premium':'supreme')]=
          {claimed:r.n,cash:r.cash,cashText:money(r.cash),rep:r.rep,researchPoints:r.rp};
      });
      return {ok:true,tiers:out};
    },
    buy_aircraft_auction:function(args){
      var M=window.AcMarket; if(!M) return {error:'飞机市场未加载'};
      var fn=args.mode==='bid'?'bid':'buyNow';
      var r=M[fn](String(args.listing_id));
      return r.ok?{ok:true,listing_id:args.listing_id,mode:fn,price:r.price,priceText:money(r.price)}:{ok:false,msg:r.msg};
    },
    acquire_airline:function(args){
      if(!window.Company) return {error:'集团系统未加载'};
      var id=String(args.offer_id||'');
      if(!id) return {ok:false,msg:'缺少 offer_id'};
      /* 拍卖行在拍的子公司和「电脑航司收购市场」是两套接口，
         这里按 id 前缀分流，避免模型拿错 id 时静默失败 */
      if(id.indexOf('cap:')===0){
        if(!window.Capital) return {error:'资本市场未加载'};
        var cr=Capital.buyNow(id.slice(4));
        if(cr.ok){
          State.emit('company'); State.emit('fleet'); State.emit('routes'); State.emit('cash');
          UI.renderAll();
        }
        return cr.ok?{ok:true,op:cr.op,name:cr.name,price:cr.price,priceText:money(cr.price),
          aircraft:cr.fleet,note:'已从拍卖行买下子公司'}:{ok:false,msg:cr.msg};
      }
      var r=Company.acquire(id);
      if(r.ok){
        State.emit('company'); State.emit('fleet'); State.emit('routes'); State.emit('cash');
        UI.renderAll();
      }
      return r.ok?{ok:true,name:r.name,price:r.price,priceText:money(r.price),aircraft:r.fleet}
        :{ok:false,msg:r.msg};
    },
    rename_airline:function(args){
      var g=G();
      var n=String(args.name||'').trim().slice(0,14);
      if(!n) return {ok:false,msg:'名称不能为空'};
      g.airline.name=n;
      if(args.code!=null) g.airline.code=String(args.code).toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,2)||g.airline.code;
      if(args.callsign!=null) g.airline.callsign=String(args.callsign).toUpperCase().slice(0,12)||g.airline.callsign;
      if(g.airline.livery) g.airline.livery.title=n;
      State.emit('rename');
      return {ok:true,name:g.airline.name,code:g.airline.code,callsign:g.airline.callsign};
    },
    set_speed:function(args){
      var s=+args.speed;
      if([0,1,2,4,8].indexOf(s)<0) return {error:'speed 只能是 0/1/2/4/8'};
      App.setSpeed(s);
      return {ok:true,speed:s,note:s===0?'游戏已暂停':('游戏以 '+s+'× 速运行')};
    },

    /* ---------- 长期 Agent 任务编排 ---------- */
    agent_update_plan:function(args){
      var steps=Array.isArray(args.steps)?args.steps:[];
      agent.plan=steps.slice(0,12).map(function(s,idx){
        var st=String((s&&s.status)||'pending');
        if(['pending','doing','done','blocked'].indexOf(st)<0) st='pending';
        return {
          id:idx+1,
          title:String((s&&s.title)||('步骤 '+(idx+1))).slice(0,80),
          status:st,
          note:s&&s.note?String(s.note).slice(0,120):''
        };
      });
      if(args.summary) agent.lastSummary=String(args.summary).slice(0,200);
      persistAgent();
      renderAgentBox();
      return {ok:true,stepsCount:agent.plan.length,summary:agent.lastSummary};
    },
    agent_save_memory:function(args){
      var act=String(args.action||'add');
      if(act==='clear'){
        agent.memory=[];
      }else if(act==='replace'){
        var arr=Array.isArray(args.notes)?args.notes:[];
        agent.memory=arr.map(function(x){return String(x||'').trim().slice(0,160);}).filter(Boolean).slice(-20);
      }else{
        var n=String(args.note||'').trim().slice(0,160);
        if(!n) return {ok:false,msg:'note 不能为空'};
        if(agent.memory.indexOf(n)<0) agent.memory.push(n);
        if(agent.memory.length>20) agent.memory=agent.memory.slice(-20);
      }
      persistAgent();
      renderAgentBox();
      return {ok:true,count:agent.memory.length,memory:agent.memory};
    },
    agent_wait:function(args){
      var days=args.game_days!=null?Math.max(1,Math.min(30,Math.round(+args.game_days||1))):(agent.intervalDays||cfg().agentIntervalDays||3);
      var curDay=State.day();
      var tc=args.target_cash!=null&&isFinite(+args.target_cash)&&+args.target_cash>0?Math.round(+args.target_cash):null;
      var reason=String(args.reason||('等待推进 '+days+' 天后再巡检')).slice(0,140);
      cycleSignal={type:'wait',days:days,nextRunDay:curDay+days,targetCash:tc,reason:reason};
      var speedNote='';
      var curSp=(window.App&&App.getSpeed)?App.getSpeed():1;
      var wantSp=args.speed!=null?+args.speed:(curSp===0?2:null);
      if(wantSp!=null&&[1,2,4,8].indexOf(wantSp)>=0){
        if(cfg().autoApprove){
          App.setSpeed(wantSp);
          speedNote='（无审批模式已自动切至 '+wantSp+'× 速以推进游戏时间）';
        }else if(curSp===0){
          speedNote='（当前处于审批模式且游戏已暂停，请玩家手动调速以推进时间）';
        }
      }
      return {ok:true,currentDay:curDay,wakeAtDay:curDay+days,targetCash:tc,targetCashText:tc?money(tc):null,
        reason:reason,note:'已登记休眠计划'+speedNote};
    },
    agent_finish_task:function(args){
      var sum=String(args.summary||'长期目标已完成').slice(0,300);
      cycleSignal={type:'finish',summary:sum};
      return {ok:true,status:'done',summary:sum};
    }
  };
  AI.IMPL=IMPL;

  function apBrief(a){
    return {code:a.c, city:a.city, airport:a.name, en:a.en,
      tier:a.t, tierName:a.t===1?'枢纽':(a.t===2?'干线':'支线'),
      paxMillion:a.pax, region:window.REGION_NAME?a.r+' '+REGION_NAME[a.r]:a.r,
      inChinaCustoms:!!a.cn, runwayClass:a.cls};
  }

  /* ================= 工具执行（含审批 / 无审批模式） =================
     读操作与 Agent 任务编排工具直接执行；
     写操作在「审批模式」下逐条弹窗确认，在「无审批模式」下直接执行。 */
  var READ_ONLY = ['get_overview','list_fleet','list_routes','search_airports','list_aircraft_types',
    'preview_route','list_bases','list_research','list_companies','list_services','get_finance',
    'list_auctions','list_company_offers',
    'agent_update_plan','agent_save_memory','agent_wait','agent_finish_task'];

  function runTool(name,args){
    var fn=IMPL[name];
    if(!fn) return Promise.resolve({error:'未知工具 '+name});
    try{
      var out=fn(args||{});
      return Promise.resolve(out);
    }catch(e){
      return Promise.resolve({error:(e&&e.message)||'工具执行出错'});
    }
  }
  AI.runTool=runTool;

  function describeCall(name,args){
    args=args||{};
    var brief={
      get_overview:'读取航司总览',
      list_fleet:'查看机队'+(args.status&&args.status!=='all'?('（'+args.status+'）'):''),
      list_routes:'查看航线网络',
      search_airports:'搜索机场'+(args.q?('「'+args.q+'」'):'（基地列表）'),
      list_aircraft_types:'查看可引进机型',
      preview_route:'试算航线 '+(args.from||'')+' ⇄ '+(args.to||''),
      list_bases:'查看基地与时刻',
      list_research:'查看研究树',
      list_companies:'查看集团结构',
      list_services:'查看服务与安全培训',
      get_finance:'查看财务报表',
      list_auctions:'查看飞机拍卖市场',
      list_company_offers:'查看航司收购市场',
      lease_aircraft:'租赁 '+ (args.type||''),
      buy_aircraft:'购买 '+ (args.type||''),
      buyout_aircraft:'买断 '+ (args.uid||''),
      sell_aircraft:'出售 '+ (args.uid||''),
      maintain_aircraft:'检修 '+ (args.uid||''),
      maintain_all:'一键检修全部机况不足的飞机',
      move_aircraft:'调机 '+(args.uid||'')+' → '+(args.to_op==null?0:args.to_op)+' 号公司',
      convert_to_cargo:'客改货 '+(args.uid||''),
      open_route:'开通航线 '+(args.from||'')+' ⇄ '+(args.to||'')+(args.via?(' 经停 '+args.via):''),
      close_route:'关停航线 '+(args.route_id||''),
      assign_aircraft:'派机 '+(args.uid||'')+' → '+(args.route_id||''),
      unassign_aircraft:'撤机 '+(args.uid||''),
      set_route_price:'调价 '+(args.route_id||'')+' → '+(args.price||''),
      set_route_service:'改产品档次 '+(args.route_id||'')+' → '+(args.svc||''),
      buy_slot:'买时刻 '+(args.code||''),
      upgrade_service:'升级服务 '+(args.key||''),
      upgrade_safety_training:'升级飞行员培训',
      start_research:'研究 '+(args.id||''),
      build_lab:'建研究室 '+(args.code||''),
      upgrade_lab:'升级研究室 '+(args.code||''),
      set_auto_maint:'自动检修 '+(args.on?'开启':'关闭'),
      create_subsidiary:'设立子公司 '+(args.name||''),
      set_active_company:'切换经营主体 → '+(args.op||0),
      take_loan:'贷款 '+U.money(+args.amount||0)+' / '+(args.term||'')+' 期',
      repay_loan:'结清贷款 '+(args.loan_id||''),
      claim_pass_rewards:'领取通行证奖励',
      buy_aircraft_auction:'拍卖购机 '+(args.listing_id||''),
      acquire_airline:'收购航司 '+(args.offer_id||''),
      rename_airline:'改名 '+ (args.name||''),
      set_speed:'设置倍速 '+(args.speed),
      agent_update_plan:'更新 Agent 任务计划（'+((args.steps&&args.steps.length)||0)+' 步）',
      agent_save_memory:'记录长期记忆',
      agent_wait:'休眠等待（'+(args.reason||((args.game_days||3)+' 天'))+'）',
      agent_finish_task:'标记长期任务完成'
    };
    return brief[name]||(name+' '+JSON.stringify(args||{}));
  }

  function isAutoApprove(){ return !!cfg().autoApprove; }
  function setAutoApprove(on,silent){
    on=!!on;
    saveCfg({autoApprove:on});
    updateModeUI();
    renderCfgBox();
    if(!silent){
      UI.toast(on?'已开启无审批模式':'已切回审批模式',
        on?'AI 将直接执行所有经营写操作，不再逐条弹窗':'AI 执行花钱或改结构操作前会先弹窗请您确认',
        on?'gold':'');
    }
    return on;
  }
  AI.isAutoApprove=isAutoApprove;
  AI.setAutoApprove=setAutoApprove;

  /* 写操作默认逐条审批；开启「无审批模式」后不再弹窗。 */
  function needApproval(name){
    if(READ_ONLY.indexOf(name)>=0) return false;
    if(cfg().autoApprove) return false;
    return true;
  }

  var cancelPendingApproval=null;

  function approve(name,args){
    return new Promise(function(resolve){
      var settled=false, iv=null;
      function done(v){
        if(settled) return;
        settled=true;
        clearInterval(iv);
        if(cancelPendingApproval===cancelMe) cancelPendingApproval=null;
        try{ UI.closeModal(); }catch(e){}
        resolve(v);
      }
      function cancelMe(){ done(false); }
      cancelPendingApproval=cancelMe;

      UI.modal({
        title:'AI 想执行：'+describeCall(name,args),
        sub:'确认后与你自己点按钮完全等价（也可一键切到无审批模式）',
        body:'<div class="ai-approve">'+
          '<div class="ai-approve-desc">'+U.esc(describeCall(name,args))+'</div>'+
          '<pre class="ai-approve-args">'+U.esc(JSON.stringify(args||{},null,2))+'</pre>'+
          '<div class="small muted">工具名：<code>'+U.esc(name)+'</code></div>'+
        '</div>',
        footer:'<button class="btn btn-ghost" id="ai-deny">拒绝</button>'+
          '<button class="btn btn-gold" id="ai-allow-auto" title="允许本次操作并开启无审批模式，后续操作不再弹窗">允许并开无审批</button>'+
          '<button class="btn btn-primary" id="ai-allow">允许执行</button>'});
      var allow=document.getElementById('ai-allow');
      var deny=document.getElementById('ai-deny');
      var allowAuto=document.getElementById('ai-allow-auto');
      if(allow) allow.onclick=function(){ done(true); };
      if(deny) deny.onclick=function(){ done(false); };
      if(allowAuto) allowAuto.onclick=function(){ setAutoApprove(true); done(true); };
      /* 玩家点 × 或背景关掉弹窗时也要给出回答，否则对话会一直挂着 */
      iv=setInterval(function(){
        var root=document.getElementById('modal-root');
        if(!root||root.classList.contains('hidden')) done(false);
      },250);
    });
  }

  /* ================= 会话消息与前缀缓存控制 =================
     高缓存命中率（KV / Prompt Cache）四大铁律：
     1. tools 定义 + system 提示词 100% 静态不变（绝不把动态状态塞进 system）；
     2. 历史消息严格「只追加、不改写」，绝不做每轮裁一条的滑动窗口（那会导致每轮 0% 缓存命中）；
     3. 采用「高水位批量压缩」（默认达到 72 条才在轮次间隙一次性压缩到 ~28 条，之后几十轮继续 95%+ 命中）；
     4. 动态上下文（审批模式、Agent 计划/记忆、实时快照）只追加在最新一条 user 消息末尾。 */
  var messages=[];      // 完整对话（含 tool 消息），用于 API，严格只追加
  var rendered=[];      // 给界面看的记录 [{role:'user'|'ai'|'tool'|'note'|'error'|'agent',text}]
  var COMPACT_MAX_CHARS = 160000;
  var cacheStats = {
    requests:0,
    promptTokens:0,
    cachedTokens:0,
    lastPrompt:0,
    lastCached:0,
    lastRate:null,
    avgRate:null,
    compactions:0
  };

  /* 仅修复残缺的 assistant(tool_calls)/tool 配对，绝不主动裁剪前缀 */
  function sanitizeMessages(arr){
    var out=Array.isArray(arr)?arr.slice():[];
    while(out.length&&out[0].role==='tool') out.shift();
    while(out.length){
      var last=out[out.length-1];
      if(last.role==='assistant'&&Array.isArray(last.tool_calls)&&last.tool_calls.length){
        out.pop();
        continue;
      }
      break;
    }
    var validIds={}, cleaned=[];
    for(var i=0;i<out.length;i++){
      var m=out[i];
      if(m.role==='assistant'&&Array.isArray(m.tool_calls)&&m.tool_calls.length){
        var ids=m.tool_calls.map(function(t){return t.id;});
        var matched=0;
        for(var j=i+1;j<out.length&&out[j].role==='tool';j++){
          if(ids.indexOf(out[j].tool_call_id)>=0) matched++;
        }
        if(matched===ids.length){
          ids.forEach(function(id){ validIds[id]=true; });
          cleaned.push(m);
        }else{
          if(m.content) cleaned.push({role:'assistant',content:m.content});
          while(i+1<out.length&&out[i+1].role==='tool') i++;
        }
      }else if(m.role==='tool'){
        if(validIds[m.tool_call_id]) cleaned.push(m);
      }else{
        cleaned.push(m);
      }
    }
    return cleaned;
  }

  function msgChars(arr){
    var n=0;
    for(var i=0;i<arr.length;i++){
      var m=arr[i];
      if(typeof m.content==='string') n+=m.content.length;
      if(m.tool_calls) n+=JSON.stringify(m.tool_calls).length;
    }
    return n;
  }

  /* 构造被压缩历史段的精简摘要，保证模型不断片 */
  function summarizeDropped(dropped){
    var toolsDone=[], userPoints=[];
    for(var i=0;i<dropped.length;i++){
      var m=dropped[i];
      if(m.role==='user'&&typeof m.content==='string'){
        var line=m.content.split('\n')[0].trim().slice(0,80);
        if(line&&line.indexOf('[历史上下文压缩摘要]')!==0) userPoints.push(line);
      }else if(m.role==='tool'&&m.name&&READ_ONLY.indexOf(m.name)<0){
        toolsDone.push(m.name);
      }
    }
    var parts=['[历史上下文压缩摘要] 为保持高缓存命中率，已将较早的 '+dropped.length+' 条对话批量压缩。'];
    if(userPoints.length) parts.push('较早话题：'+userPoints.slice(-4).join('；'));
    if(toolsDone.length) parts.push('较早执行过的写操作：'+toolsDone.slice(-12).join('、'));
    if(agent.goal&&agent.status!=='idle'){
      parts.push('当前长期目标：'+agent.goal);
      if(agent.memory&&agent.memory.length) parts.push('长期记忆：'+agent.memory.join('；'));
    }
    return parts.join('\n');
  }

  /* 高水位批量压缩：只在轮次间隙调用，绝不在多轮工具循环中途破坏前缀缓存 */
  function compactHistory(force){
    var high=cfg().compactHigh||72;
    var keep=Math.max(12,Math.floor(high*0.4));
    var chars=msgChars(messages);
    if(!force&&messages.length<high&&chars<COMPACT_MAX_CHARS) return false;
    if(messages.length<=keep+2) return false;

    /* 找一个干净的切分点（必须落在 role==='user' 的消息上，绝不截断工具调用对） */
    var targetCut=Math.max(1,messages.length-keep);
    var cut=targetCut;
    while(cut<messages.length&&messages[cut].role!=='user') cut++;
    if(cut>=messages.length){
      cut=targetCut;
      while(cut>1&&messages[cut].role!=='user') cut--;
    }
    if(cut<=0||cut>=messages.length) return false;

    var beforeN=messages.length;
    var dropped=messages.slice(0,cut);
    var kept=sanitizeMessages(messages.slice(cut));
    var summaryMsg={role:'user',content:summarizeDropped(dropped)};
    var ackMsg={role:'assistant',content:'已了解前情摘要，将继续基于最新游戏数据开展经营。'};
    messages=[summaryMsg,ackMsg].concat(kept);
    cacheStats.compactions++;
    rendered.push({role:'note',text:'已执行批量上下文压缩（'+beforeN+' → '+messages.length+' 条），后续多轮将继续保持高前缀缓存命中率。'});
    persist();
    updateCacheUI();
    return true;
  }

  function persist(){
    try{
      /* 关键：执行多并发 tool_calls 途中（busy===true），绝不能对内存里的 messages 跑 sanitizeMessages，
         否则第 1 个工具执行完落盘时会因为还缺第 2..N 个工具回复而把整批 tool_calls 与结果全部清掉！ */
      var toSave;
      if(busy){
        toSave=sanitizeMessages(messages);
      }else{
        var clean=sanitizeMessages(messages);
        if(clean.length!==messages.length) messages=clean;
        toSave=messages;
      }
      U.store.set(HIST_KEY,{m:toSave,r:rendered.slice(-120)});
    }catch(e){
      if(!busy){
        try{
          compactHistory(true);
          U.store.set(HIST_KEY,{m:messages,r:rendered.slice(-80)});
        }catch(e2){}
      }
    }
  }
  function restore(){
    var s=U.store.get(HIST_KEY,null);
    if(s&&Array.isArray(s.m)) messages=sanitizeMessages(s.m);
    if(s&&Array.isArray(s.r)) rendered=s.r;
  }
  AI.messages=function(){return messages;};
  AI.cacheStats=function(){ return Object.assign({msgCount:messages.length,compactHigh:cfg().compactHigh||72},cacheStats); };
  AI.compactNow=function(){
    if(busy){ UI.toast('AI 正在执行中','请等本轮完成后再压缩',''); return false; }
    var ok=compactHistory(true);
    if(ok){ refreshPanel(true); renderCfgBox(); UI.toast('已压缩上下文','当前保留 '+messages.length+' 条消息，后续对话将保持稳定前缀缓存','good'); }
    else UI.toast('无需压缩','当前上下文仅 '+messages.length+' 条，已很精简','');
    return ok;
  };
  AI.clear=function(){
    messages=[]; rendered=[];
    cacheStats={requests:0,promptTokens:0,cachedTokens:0,lastPrompt:0,lastCached:0,lastRate:null,avgRate:null,compactions:0};
    persist();
    updateCacheUI();
    refreshPanel(true);
    UI.toast('已清空对话','AI 的对话上下文与缓存统计已重置（长期 Agent 计划与记忆保留）','');
  };

  /* ================= 长期 Agent 引擎 =================
     支持：持久经营目标、结构化任务清单（Plan）、跨周期长期记忆（Memory）、
     休眠与按游戏天数/目标现金自动唤醒、多轮续跑、错误熔断、一键中止。 */
  var AGENT_PRESETS = [
    {
      label:'稳健滚雪球扩张',
      goal:'长期稳健扩张：保持至少 1.2 个月现金安全垫；定期巡检机队机况与亏损航线，把闲置机派往高盈利航线；现金充裕时租购性价比高的客机并开通新航线，逐步扩大机队与日利润。'
    },
    {
      label:'盈利优化与止损',
      goal:'专注提升盈利质量：全面排查所有航线上座率与日利润，优化票价与产品档次，停掉持续亏损线并重配飞机；确保全机队保持良好机况，领取通行证奖励，稳步拉升现金流与净资产。'
    },
    {
      label:'科研与机队升级',
      goal:'兼顾盈利与科技攀升：在有现金余量时建研究室并升级，持续点亮高价值研究（如自动检修、油耗/收益加成、货运与宽体机），同时维持航线稳健盈利，为中后期宽体机扩张打好基础。'
    },
    {
      label:'集团化与收购扩张',
      goal:'推动航司集团化发展：保持总部高现金流，监控公司收购市场与二手飞机拍卖，在现金与声望条件合适时设立子公司或收购优质航司、扩大航线网络版图。'
    }
  ];

  function defaultAgent(){
    var c=cfg();
    return {
      status:'idle',         // 'idle' | 'running' | 'waiting' | 'paused' | 'done'
      goal:'',
      plan:[],
      memory:[],
      cycle:0,
      maxCycles:0,           // 0 = 不限周期
      intervalDays:c.agentIntervalDays||3,
      cooldownSec:c.agentCooldownSec||15,
      nextRunDay:null,
      waitTargetCash:null,
      waitReason:'',
      lastRunAt:0,
      lastRunDay:0,
      lastSummary:'',
      consecutiveErrors:0
    };
  }

  var agent=defaultAgent();
  var agentExpanded=false;
  var agentFormOpen=false;
  var agentTimer=null;
  var cycleSignal=null;      // 单周期内 agent_wait / agent_finish_task 写入的调度信号
  var lastAnnouncedAuto=null;

  function agentStoreKey(){
    var g=G();
    if(!g) return 'ai_agent_default';
    return 'ai_agent_s'+(g.slot||1)+'_'+(g.createdAt||0);
  }
  function persistAgent(){
    try{ U.store.set(agentStoreKey(),agent); }catch(e){}
  }
  function restoreAgent(){
    var saved=U.store.get(agentStoreKey(),null);
    agent=Object.assign(defaultAgent(),saved||{});
    /* 刷新页面回来时，若之前是 running/waiting，自动设为 paused 防止一进游戏就在玩家没注意时乱花钱；
       用户点一下「继续」即可立刻续跑，计划和记忆完整保留 */
    if(agent.status==='running'||agent.status==='waiting'){
      agent.status='paused';
      agent.waitReason='上次会话已保存，点「继续」恢复长期执行';
      persistAgent();
    }
  }

  function gameSnapshotText(){
    var g=G();
    if(!g) return '';
    var flying=g.fleet.filter(function(a){return a.status==='flying';}).length;
    var maint=g.fleet.filter(function(a){return a.status==='maint'||a.pendingMaint;}).length;
    var idle=g.fleet.length-flying-maint;
    var fixed=State.monthlyLease()+State.monthlyUpkeep()+State.monthlyStaff()+State.monthlyHQ()+State.routeRent();
    var sp=(window.App&&App.getSpeed)?App.getSpeed():1;
    return [
      '当前日期：第 '+State.day()+' 天 '+Math.floor(State.hourOfDay())+':00（时间流速 '+sp+'×）',
      '现金：'+money(g.cash)+'（约 '+Math.round(g.cash)+' 元） | 月固定开销：'+money(fixed)+' | 净资产：'+money(State.netWorth()),
      '声望：'+(Math.round(g.rep*10)/10)+' | 机队：共 '+g.fleet.length+' 架（执飞 '+flying+' / 待命 '+idle+' / 检修 '+maint+'） | 航线：'+g.routes.length+' 条 | 子公司：'+(g.subs||[]).length+' 家 | 研究点：'+(window.Research?Research.points():0)
    ].join('\n');
  }

  function agentContextBlock(){
    if(!agent.goal||agent.status==='idle') return '';
    var lines=['【长期 Agent 状态】',
      '总目标：'+agent.goal,
      '执行模式：'+(isAutoApprove()?'无审批模式（写操作自动生效，请严守现金安全垫）':'审批模式（写操作需玩家弹窗确认）')];
    if(agent.plan&&agent.plan.length){
      lines.push('任务清单：\n'+agent.plan.map(function(s,idx){
        return (idx+1)+'. ['+s.status+'] '+s.title+(s.note?(' — '+s.note):'');
      }).join('\n'));
    }else{
      lines.push('任务清单：尚未制定（请先调研现状后用 agent_update_plan 建立步骤）');
    }
    if(agent.memory&&agent.memory.length){
      lines.push('长期记忆：\n'+agent.memory.map(function(m){return '- '+m;}).join('\n'));
    }
    return lines.join('\n');
  }

  /* ================= OpenAI 兼容调用（100% 静态系统提示词） =================
     系统提示词全程严格恒定，不拼接任何时间/现金/计划/轮次变量，
     使 tools + system + 历史前缀在 OpenAI / DeepSeek / Claude / Gemini / Qwen 等
     所有支持 Prefix Cache 的后端上天然获得最高缓存命中率。 */
  var CONFIG_PROMPT =
    '你是「航司企划」这款航空经营游戏里的运营副总兼自主经营 Agent，直接帮玩家经营航空公司。'+
    '你可以通过工具调用管理航线、机队、票价、服务、研究、子公司、贷款、拍卖等一切地面经营事务；'+
    '飞行操纵（手动降落）仍然由玩家自己完成，不要尝试。\n\n'+
    '工作方式：\n'+
    '1. 任何花钱或改结构的决策前，先用 get_overview / list_fleet / list_routes / preview_route 之类只读工具把现状读清楚，不要凭猜测。\n'+
    '2. 开新航线必须先 preview_route 试算，确认日利润为正或确有战略价值再开；开之前用 list_bases 确认起飞机场有基地和余量时刻。\n'+
    '3. 保持现金安全：现金低于一个月固定开销时，优先考虑调票价、停亏线、卖旧机或领通行证奖励，而不是盲目扩张。\n'+
    '4. 每次工具返回 ok:false 时，把失败原因读懂并调整策略，不要反复用同样参数重试。\n'+
    '5. 一次可以连续调用多个工具完成一件事（例如买机 → 开线 → 派机），但每一步都要基于上一步的真实返回。\n'+
    '6. 回答用简体中文，简洁、具体，多用数字（金额、利润率、可用时刻）。不要长篇空谈。\n'+
    '7. 不要编造工具没有返回的数据。不确定就先查。\n\n'+
    '执行权限与长期 Agent 规则：\n'+
    'A. 审批模式与无审批模式会在用户消息中标明：无审批模式下写操作会直接生效，请格外注意现金流安全；审批模式下若玩家拒绝操作，请尊重意图并调整方案。\n'+
    'B. 【禁止半途停顿】处于长期 Agent 托管周期时，严禁只输出「我先摸清现状/接下来我将制定计划」之类的预告文字而不发工具调用！拿到调研结果后必须在当前周期内立刻连续调用工具推进落地（如 agent_update_plan → search_airports / preview_route → lease_aircraft / open_route / set_route_price → agent_save_memory）。\n'+
    'C. 【显式交棒】只有当本周期所有当下能落地的经营操作都已执行完、确实需要等游戏时间推进/攒钱/检修出厂/研究点积累时，才调用 agent_wait 声明休眠条件（game_days 和/或 target_cash 及 reason），系统会在条件满足后自动唤醒你继续推进。\n'+
    'D. 只有当玩家的长期目标彻底达成时才调用 agent_finish_task 结束任务；若目标是持续滚雪球托管，每周期落地操作后调用 agent_wait 即可。\n';

  function cloneMsgWithCacheBreakpoint(msg){
    if(!msg) return msg;
    var copy=Object.assign({},msg);
    if(typeof copy.content==='string'){
      copy.content=[{type:'text',text:copy.content,cache_control:{type:'ephemeral'}}];
    }else if(Array.isArray(copy.content)&&copy.content.length){
      copy.content=copy.content.slice();
      var lastIdx=copy.content.length-1;
      copy.content[lastIdx]=Object.assign({},copy.content[lastIdx],{cache_control:{type:'ephemeral'}});
    }
    return copy;
  }

  function buildPayload(opts){
    opts=opts||{};
    var useExplicitCache=!!opts.useExplicitCache;
    var c=cfg();
    var sysMsg=useExplicitCache
      ?{role:'system',content:[{type:'text',text:CONFIG_PROMPT,cache_control:{type:'ephemeral'}}]}
      :{role:'system',content:CONFIG_PROMPT};
    var hist=messages.slice();
    if(useExplicitCache&&hist.length>=2){
      /* 在倒数第二条消息上打滑动缓存断点，兼容 Anthropic / Claude 代理的多轮增量缓存 */
      var bpIdx=hist.length-2;
      if(hist[bpIdx].role==='user'||hist[bpIdx].role==='tool'||(hist[bpIdx].role==='assistant'&&typeof hist[bpIdx].content==='string')){
        hist[bpIdx]=cloneMsgWithCacheBreakpoint(hist[bpIdx]);
      }
    }
    var toolsOut=TOOLS;
    if(useExplicitCache&&TOOLS.length){
      toolsOut=TOOLS.slice();
      toolsOut[toolsOut.length-1]=Object.assign({},TOOLS[TOOLS.length-1],{cache_control:{type:'ephemeral'}});
    }
    var payload={
      model:c.model,
      messages:[sysMsg].concat(hist),
      tools:toolsOut,
      tool_choice:'auto',
      stream:false
    };
    if(!opts.noTemp) payload.temperature=c.temp;
    var effort=opts.effortOverride!==undefined?opts.effortOverride:c.reasoningEffort;
    if(!opts.noReasoning&&effort) payload.reasoning_effort=effort;
    return payload;
  }

  function recordUsage(usage){
    if(!usage||typeof usage!=='object') return;
    var pt=+(usage.prompt_tokens||usage.input_tokens||0);
    if(!(pt>0)) return;
    var ct=0;
    if(usage.prompt_tokens_details&&typeof usage.prompt_tokens_details.cached_tokens==='number'){
      ct=usage.prompt_tokens_details.cached_tokens;
    }else if(typeof usage.prompt_cache_hit_tokens==='number'){
      ct=usage.prompt_cache_hit_tokens;
    }else if(typeof usage.cache_read_input_tokens==='number'){
      ct=usage.cache_read_input_tokens;
    }else if(typeof usage.cached_tokens==='number'){
      ct=usage.cached_tokens;
    }
    ct=Math.max(0,Math.min(pt,Math.round(ct||0)));
    cacheStats.requests++;
    cacheStats.promptTokens+=pt;
    cacheStats.cachedTokens+=ct;
    cacheStats.lastPrompt=pt;
    cacheStats.lastCached=ct;
    cacheStats.lastRate=Math.round((ct/pt)*100);
    cacheStats.avgRate=Math.round((cacheStats.cachedTokens/cacheStats.promptTokens)*100);
    updateCacheUI();
  }

  var busy=false;
  var activeCtrl=null;
  var aborted=false;
  AI.isBusy=function(){return busy;};

  function sleepAbortable(ms){
    return new Promise(function(resolve){
      var stepMs=200, left=ms;
      function tick(){
        if(aborted||left<=0){ resolve(); return; }
        var d=Math.min(stepMs,left);
        left-=d;
        setTimeout(tick,d);
      }
      tick();
    });
  }

  function isTransientErr(err){
    if(!err||err.code==='ABORTED') return false;
    if(err.code==='TIMEOUT') return true;
    if(err.status===429||err.status===408||err.status===502||err.status===503||err.status===504||err.status>=500) return true;
    if(err.status===401||err.status===403||err.status===404) return false;
    var msg=String(err.message||'');
    return /failed to fetch|network|timeout|econnreset|load failed|socket|502|503|504|429/i.test(msg);
  }

  /* 非流式调用：简单、稳定，也方便处理工具调用；支持 abort 中止、显式缓存断点与思考强度自动降级 */
  function chatOnce(callOpts){
    callOpts=callOpts||{};
    var c=cfg();
    var ep=endpoints(c.base);
    if(!ep) return Promise.reject(new Error('还没有配置 API 地址'));
    if(!c.model) return Promise.reject(new Error('还没有选择模型'));
    var useExp=!callOpts.noExplicitCache&&!!c.explicitCache;
    var effort=callOpts.effortOverride!==undefined?callOpts.effortOverride:c.reasoningEffort;
    var hasReasoning=!callOpts.noReasoning&&!!effort;
    var payload=buildPayload({
      useExplicitCache:useExp,
      noReasoning:!!callOpts.noReasoning,
      noTemp:!!callOpts.noTemp,
      effortOverride:callOpts.effortOverride
    });
    activeCtrl=typeof AbortController!=='undefined'?new AbortController():null;
    return req(ep.chat,{method:'POST',
      headers:authHeaders({'Content-Type':'application/json'}),
      body:JSON.stringify(payload)},120000,activeCtrl).then(function(r){
      activeCtrl=null;
      if(!r.ok){
        var bodyTxt=r.text||'';
        /* 1) 若网关不接受 cache_control 字段，自动关闭显式断点并无感重试 */
        if(useExp&&r.status===400&&/cache_control|unknown|extra|invalid/i.test(bodyTxt)){
          saveCfg({explicitCache:false});
          renderCfgBox();
          return chatOnce(Object.assign({},callOpts,{noExplicitCache:true}));
        }
        /* 2) 部分推理模型（如 o3/gpt-5）在开启 reasoning_effort 时不接受自定义 temperature，自动去掉 temperature 重试 */
        if(!callOpts.noTemp&&r.status===400&&/temperature/i.test(bodyTxt)){
          return chatOnce(Object.assign({},callOpts,{noTemp:true}));
        }
        /* 3) 若模型/网关不支持 xhigh 或 reasoning_effort 字段，自动降级重试（xhigh→high→省略） */
        if(hasReasoning&&r.status===400&&/reasoning_effort|reasoning|effort|xhigh|none/i.test(bodyTxt)){
          if(effort==='xhigh'&&callOpts.effortOverride!=='high'){
            return chatOnce(Object.assign({},callOpts,{effortOverride:'high'}));
          }
          UI.toast('当前模型不支持思考强度参数','已自动按模型默认方式继续请求','');
          return chatOnce(Object.assign({},callOpts,{noReasoning:true}));
        }
        var httpErr=new Error(errText(r.status,r.text));
        httpErr.status=r.status;
        throw httpErr;
      }
      var j;
      try{ j=JSON.parse(r.text); }catch(e){
        var pe=new Error('返回格式无法解析：'+r.text.slice(0,300));
        pe.status=502;
        throw pe;
      }
      if(j.error){
        var ge=new Error((j.error&&j.error.message)||'接口返回错误');
        if(j.error.code===429||/rate|overloaded|busy/i.test(ge.message)) ge.status=429;
        throw ge;
      }
      if(j.usage) recordUsage(j.usage);
      var ch=j.choices&&j.choices[0];
      if(!ch) throw new Error('接口没有返回 choices');
      return {msg:ch.message||{role:'assistant',content:''},finishReason:ch.finish_reason||''};
    },function(err){
      activeCtrl=null;
      throw err;
    });
  }

  function ensureCfg(){
    var c=cfg();
    if(!c.base) throw new Error('请先在 AI 设置里填写 API 地址');
    if(!c.key) throw new Error('请先在 AI 设置里填写 API 密钥');
    if(!c.model) throw new Error('请先选择模型');
  }

  function normalizeToolCalls(msg){
    if(msg&&Array.isArray(msg.tool_calls)&&msg.tool_calls.length){
      return msg.tool_calls.filter(function(t){
        return t&&t.function&&t.function.name;
      }).map(function(t,idx){
        return {
          id:t.id||('call_'+Date.now()+'_'+idx),
          type:'function',
          function:{
            name:t.function.name,
            arguments:typeof t.function.arguments==='string'?t.function.arguments:JSON.stringify(t.function.arguments||{})
          }
        };
      });
    }
    /* 兼容老式 OpenAI function_call 字段 */
    if(msg&&msg.function_call&&msg.function_call.name){
      return [{
        id:'call_fc_'+Date.now(),
        type:'function',
        function:{
          name:msg.function_call.name,
          arguments:typeof msg.function_call.arguments==='string'?msg.function_call.arguments:JSON.stringify(msg.function_call.arguments||{})
        }
      }];
    }
    return [];
  }

  function parseArgs(s){
    if(s==null) return {};
    if(typeof s==='object') return s;
    try{ return JSON.parse(s)||{}; }catch(e){ return {__parseError:'参数不是合法 JSON：'+String(s).slice(0,200)}; }
  }

  function updateBusyUI(){
    var btn=document.getElementById('ai-send');
    if(btn){
      btn.classList.toggle('stop',busy);
      btn.title=busy?'停止当前执行':'发送（Enter）';
      btn.innerHTML=busy
        ?'<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor"/></svg>'
        :'<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M3 11.5 21 3l-8.5 18-2.2-7.3z" fill="currentColor"/></svg>';
    }
    updateModelTag();
    updateTopBtnIndicator();
  }

  AI.abort=function(silent){
    aborted=true;
    if(activeCtrl){ try{ activeCtrl.abort(); }catch(e){} activeCtrl=null; }
    if(cancelPendingApproval){ try{ cancelPendingApproval(); }catch(e){} }
    if(agent.status==='running'||agent.status==='waiting'){
      agent.status='paused';
      agent.waitReason='已被玩家手动中止';
      persistAgent();
      renderAgentBox();
    }
    updateBusyUI();
    if(!silent) UI.toast('已停止 AI 执行','当前请求已中止','');
  };

  /* 核心多轮执行引擎：同时服务于普通对话与长期 Agent 周期
     稳定性保障：
     1. 自动续推（Auto-Nudge）：Agent 输出纯文字预告而未调工具、也未显式 agent_wait/agent_finish_task 时自动催促继续执行，绝不半路停顿；
     2. 截断续写：finish_reason==='length' 时自动要求继续；
     3. 瞬态故障重试：429/5xx/网络超时自动退避重试最多 2 次，且不破坏前缀缓存；
     4. 思考模型兼容：保留 reasoning_content 字段，兼容 DeepSeek-R1/Qwen3/GLM/Kimi 等推理模型多轮工具调用。 */
  function runTurn(userContent,opt){
    opt=opt||{};
    if(busy) return Promise.resolve({skipped:true});
    if(!G()){
      if(!opt.isAgent) UI.toast('还没有进入游戏','请先读取或新建一个存档再使用 AI 副驾','bad');
      return Promise.resolve({error:'no_game'});
    }
    try{ ensureCfg(); }catch(e){
      if(!opt.isAgent){ UI.toast('AI 未配置',e.message,'bad'); openSettings(); }
      else{
        agent.status='paused'; agent.waitReason=e.message; persistAgent(); renderAgentBox();
        UI.toast('Agent 已暂停',e.message,'bad');
      }
      return Promise.resolve({error:e.message});
    }

    /* 只在两轮对话间隙按高水位批量压缩，多轮工具调用中途绝不改动前缀 */
    compactHistory(false);

    busy=true;
    aborted=false;
    cycleSignal=null;
    updateBusyUI();

    if(opt.isAgent){
      rendered.push({role:'agent',text:opt.banner||('Agent 第 '+agent.cycle+' 轮巡检')});
    }else{
      rendered.push({role:'user',text:opt.displayText||userContent});
    }
    messages.push({role:'user',content:userContent});
    persist(); refreshPanel(true);

    var rounds=0, maxRounds=cfg().maxRounds||16;
    var nudges=0, maxNudges=4;
    var writeActions=0, totalTools=0;
    var hitMaxRounds=false, hadError=null;

    function callWithRetry(attempt){
      return chatOnce().catch(function(err){
        if(aborted||!isTransientErr(err)||attempt>=2) throw err;
        var waitSec=attempt===0?3:6;
        setStatus('接口暂时波动（'+(err.status||'网络')+'），'+waitSec+' 秒后自动重试（第 '+(attempt+1)+'/2 次）…');
        return sleepAbortable(waitSec*1000).then(function(){
          if(aborted){
            var ae=new Error('已中止本次请求'); ae.code='ABORTED'; throw ae;
          }
          setStatus((opt.isAgent?('Agent 周期 #'+agent.cycle+' · '):'')+'重试思考中（第 '+rounds+'/'+maxRounds+' 轮）…');
          return callWithRetry(attempt+1);
        });
      });
    }

    function step(){
      if(aborted){
        rendered.push({role:'note',text:'已中止本轮执行。'});
        return finish();
      }
      if(rounds>=maxRounds){
        hitMaxRounds=true;
        if(opt.isAgent){
          rendered.push({role:'note',text:'本周期已执行 '+maxRounds+' 轮，冷却后将自动续跑下一周期…'});
        }else{
          rendered.push({role:'note',text:'已达到本轮工具调用上限（'+maxRounds+' 轮），先停在这里。可以发一句「继续」，或在设置里调大轮数上限。'});
        }
        return finish();
      }
      rounds++;
      setStatus((opt.isAgent?('Agent 周期 #'+agent.cycle+' · '):'')+'思考中（第 '+rounds+'/'+maxRounds+' 轮）…');
      return callWithRetry(0).then(function(resp){
        if(aborted){
          rendered.push({role:'note',text:'已中止本轮执行。'});
          return finish();
        }
        var msg=resp.msg||{role:'assistant',content:''};
        var finishReason=resp.finishReason||'';
        var content=(msg.content||'').trim();
        var calls=normalizeToolCalls(msg);

        /* 把 assistant 的这一条按接口原样塞回历史（tool_calls 与 reasoning_content 必须保留） */
        var hist={role:'assistant',content:content||null};
        if(typeof msg.reasoning_content==='string'&&msg.reasoning_content){
          hist.reasoning_content=msg.reasoning_content;
        }
        if(calls.length){
          hist.tool_calls=calls.map(function(t){
            return {id:t.id,type:'function',function:{name:t.function.name,arguments:t.function.arguments}};
          });
        }
        messages.push(hist);

        if(content) rendered.push({role:'ai',text:content});

        /* 没有工具调用时的连续执行守卫：
           1) 若输出因 max_tokens 被截断，自动续推继续；
           2) 若处于 Agent 模式且尚未显式调用 agent_wait / agent_finish_task，自动催促继续调工具，防止说出「我先看看…」后就停机！ */
        if(!calls.length){
          if(finishReason==='length'&&nudges<maxNudges&&rounds<maxRounds){
            nudges++;
            messages.push({role:'user',content:'刚才输出因长度被截断，请直接调用下一步工具继续执行（不要重复前面内容）。'});
            persist(); refreshPanel(true);
            return Promise.resolve().then(step);
          }
          if(opt.isAgent&&!cycleSignal&&nudges<maxNudges&&rounds<maxRounds){
            nudges++;
            var nudgeTxt=writeActions===0
              ?'你刚才只输出了说明文字，还没有继续调用工具落地操作，也没有调用 agent_wait 或 agent_finish_task。请立即调用具体工具推进目标（例如 agent_update_plan / search_airports / preview_route / lease_aircraft / open_route / set_route_price）；如果本周期确实已经没有可执行的操作，请显式调用 agent_wait 说明休眠条件。'
              :'请继续调用下一步工具完成本周期工作；如果本周期所有能做的事都已做完、需要等待游戏时间推进或攒钱，请调用 agent_wait；如果长期目标已彻底达成，请调用 agent_finish_task。';
            messages.push({role:'user',content:nudgeTxt});
            persist(); refreshPanel(true);
            setStatus('Agent 自动续推中（第 '+nudges+'/'+maxNudges+' 次）…');
            return Promise.resolve().then(step);
          }
          return finish();
        }

        /* 只要模型发出了工具调用，说明恢复推进了 */
        var i=0;
        function next(){
          if(aborted){
            /* 给尚未执行的 tool_calls 补上中止占位，防止破坏工具消息协议 */
            while(i<calls.length){
              var rem=calls[i++];
              messages.push({role:'tool',tool_call_id:rem.id,name:rem.function.name,
                content:JSON.stringify({ok:false,aborted:true,msg:'玩家中止了本次执行'})});
            }
            rendered.push({role:'note',text:'已中止本轮执行。'});
            return finish();
          }
          if(i>=calls.length) return Promise.resolve().then(step);
          var tc=calls[i++];
          var name=tc.function.name;
          var args=parseArgs(tc.function.arguments);

          setStatus('正在执行：'+describeCall(name,args)+'…');
          return Promise.resolve().then(function(){
            if(args.__parseError) return {__parseError:args.__parseError};
            if(!IMPL[name]) return {error:'模型调用了不存在的工具 '+name};
            if(needApproval(name)){
              setStatus('等待审批：'+describeCall(name,args));
              return approve(name,args).then(function(ok){
                if(!ok) return {ok:false,declined:true,msg:aborted?'玩家中止了执行':'玩家拒绝了这个操作'};
                return runTool(name,args);
              });
            }
            return runTool(name,args);
          }).then(function(result){
            totalTools++;
            if(READ_ONLY.indexOf(name)<0&&result&&result.ok!==false&&!result.error&&!result.__parseError){
              writeActions++;
            }
            var outStr=JSON.stringify(result);
            if(outStr.length>12000) outStr=outStr.slice(0,12000)+'…（已截断）';
            messages.push({role:'tool',tool_call_id:tc.id,name:name,content:outStr});
            rendered.push({role:'tool',name:name,desc:describeCall(name,args),
              ok:!(result&&(result.ok===false||result.error||result.__parseError)),
              text:result&&result.ok===false?('失败：'+(result.msg||JSON.stringify(result))):
                (result&&(result.error||result.__parseError)?('出错：'+(result.error||result.__parseError)):'完成')});
            persist(); refreshPanel(true);
            return next();
          });
        }
        return next();
      },function(err){
        hadError=err;
        if(err&&err.code==='ABORTED'){
          rendered.push({role:'note',text:'已中止本次请求。'});
        }else{
          rendered.push({role:'error',text:(err&&err.message)||'请求失败'});
        }
        return finish();
      });
    }

    function finish(){
      busy=false;
      setStatus('');
      persist();
      updateBusyUI();
      updateCacheUI();
      refreshPanel(true);
      renderAgentBox();
      return {
        hitMaxRounds:hitMaxRounds,error:hadError,aborted:aborted,signal:cycleSignal,
        writeActions:writeActions,totalTools:totalTools
      };
    }

    return step();
  }

  AI.send=function(text){
    text=String(text||'').trim();
    if(!text||busy) return;
    /* 动态状态只拼在最新 user 消息末尾，保证 system 与历史前缀 100% 命中缓存 */
    var auto=isAutoApprove();
    var tail=[];
    if(lastAnnouncedAuto!==auto){
      lastAnnouncedAuto=auto;
      tail.push('[当前执行模式：'+(auto?'无审批模式（写操作自动生效）':'审批模式（写操作弹窗确认）')+']');
    }
    var agCtx=agentContextBlock();
    if(agCtx) tail.push(agCtx);
    var payloadText=tail.length?(text+'\n\n'+tail.join('\n')):text;
    return runTurn(payloadText,{isAgent:false,displayText:text});
  };

  /* ---------- Agent 周期调度 ---------- */
  function runAgentCycle(triggerReason){
    if(busy||!G()) return Promise.resolve();
    if(agent.status!=='running'&&agent.status!=='waiting') return Promise.resolve();
    if(agent.maxCycles>0&&agent.cycle>=agent.maxCycles){
      agent.status='done';
      agent.lastSummary='已达到设定的最大周期数（'+agent.maxCycles+' 轮），自动结束托管。';
      persistAgent(); renderAgentBox(); updateTopBtnIndicator();
      UI.toast('Agent 已完成','已达到设定周期上限','good');
      return Promise.resolve();
    }

    agent.cycle++;
    agent.status='running';
    agent.lastRunDay=State.day();
    agent.nextRunDay=null;
    agent.waitTargetCash=null;
    agent.waitReason='';
    agent.retryAfter=0;
    persistAgent();
    renderAgentBox();
    updateTopBtnIndicator();

    lastAnnouncedAuto=isAutoApprove();
    var prompt=[
      '[Agent 自动调度 · 第 '+agent.cycle+' 周期]',
      '唤醒原因：'+(triggerReason||'开始执行'),
      '',
      agentContextBlock(),
      '',
      '【当前航司实时快照】',
      gameSnapshotText(),
      '',
      '请直接调用工具开始工作：不要只发口头预告。先查必要数据，并在本周期内连续落地可执行的高价值经营动作（如规划、试算、购/租机、开线、调价、检修、科研等），用 agent_update_plan 更新计划；全部处理完需要等时间推进或攒钱时调用 agent_wait，目标彻底达成时调用 agent_finish_task。'
    ].join('\n');

    return runTurn(prompt,{
      isAgent:true,
      banner:'🤖 Agent 周期 #'+agent.cycle+' · '+(triggerReason||'巡检中')
    }).then(function(res){
      agent.lastRunAt=Date.now();
      if(!res||res.skipped) return;
      if(res.aborted){
        agent.status='paused';
        agent.waitReason='已手动停止，点「继续」恢复';
        persistAgent(); renderAgentBox(); updateTopBtnIndicator();
        return;
      }
      if(res.error){
        var st=res.error.status;
        /* 配置类致命错误（401/403/404）直接暂停并提示，不白等 */
        if(st===401||st===403||st===404){
          agent.status='paused';
          agent.waitReason='配置或权限错误已暂停：'+(res.error.message||'请检查 API 设置');
          UI.toast('Agent 已暂停',res.error.message,'bad',false,6000);
          persistAgent(); renderAgentBox(); updateTopBtnIndicator();
          return;
        }
        agent.consecutiveErrors=(agent.consecutiveErrors||0)+1;
        if(agent.consecutiveErrors>=4){
          agent.status='paused';
          agent.waitReason='连续 4 次请求失败已自动暂停：'+((res.error&&res.error.message)||'网络或接口错误');
          UI.toast('Agent 已自动暂停','连续请求失败 4 次，请检查网络或 API 额度','bad',false,6000);
        }else{
          /* 瞬态故障保持 running 状态按指数退避自动重试，而不是死等游戏日期推进 */
          var backoffSec=Math.min(60,Math.max(agent.cooldownSec||15,15*agent.consecutiveErrors));
          agent.status='running';
          agent.retryAfter=Date.now()+backoffSec*1000;
          agent.waitReason='请求暂时失败（第 '+agent.consecutiveErrors+'/4 次），'+backoffSec+' 秒后自动重试';
        }
        persistAgent(); renderAgentBox(); updateTopBtnIndicator();
        return;
      }
      agent.consecutiveErrors=0;
      agent.retryAfter=0;

      /* 根据工具发出的显式调度信号决定下一状态 */
      if(res.signal&&res.signal.type==='finish'){
        agent.status='done';
        agent.lastSummary=res.signal.summary;
        agent.waitReason='';
        persistAgent(); renderAgentBox(); updateTopBtnIndicator();
        UI.toast('Agent 长期任务已完成',res.signal.summary,'good',false,7000);
        return;
      }
      if(res.signal&&res.signal.type==='wait'){
        agent.status='waiting';
        agent.nextRunDay=res.signal.nextRunDay;
        agent.waitTargetCash=res.signal.targetCash;
        agent.waitReason=res.signal.reason;
        persistAgent(); renderAgentBox(); updateTopBtnIndicator();
        return;
      }
      /* 未显式调用 wait/finish：
         1) 若触达工具轮数上限，保持 running 冷却后自动续跑；
         2) 若本周期没做任何写操作且还没有制定计划或仍有进行中步骤，也保持 running 冷却后继续，而不是莫名休眠 3 天！ */
      var hasOpenWork=!(agent.plan&&agent.plan.length)||agent.plan.some(function(s){return s.status==='doing';});
      if(res.hitMaxRounds||(res.writeActions===0&&hasOpenWork)){
        agent.status='running';
        agent.waitReason=res.hitMaxRounds
          ?('上轮已满 '+((cfg().maxRounds)||16)+' 轮，冷却 '+(agent.cooldownSec||15)+' 秒后自动续跑')
          :('上周期未完成落地，冷却 '+(agent.cooldownSec||15)+' 秒后继续推进');
      }else{
        var gap=agent.intervalDays||cfg().agentIntervalDays||3;
        agent.status='waiting';
        agent.nextRunDay=State.day()+gap;
        agent.waitTargetCash=null;
        agent.waitReason='本周期完成，第 '+agent.nextRunDay+' 天再次巡检';
        /* 无审批模式下若游戏处于暂停状态，自动恢复 2× 速让时间推进 */
        if(cfg().autoApprove&&window.App&&App.getSpeed&&App.getSpeed()===0){
          App.setSpeed(2);
        }
      }
      persistAgent(); renderAgentBox(); updateTopBtnIndicator();
    });
  }

  function tickAgent(){
    if(!G()) return;
    var game=document.getElementById('screen-game');
    if(!game||game.classList.contains('hidden')) return;
    if(busy) return;
    if(agent.status!=='running'&&agent.status!=='waiting') return;

    var nowMs=Date.now();
    if(agent.retryAfter&&nowMs<agent.retryAfter){
      updateAgentLiveMeta();
      return;
    }

    var cdMs=Math.max(5,(agent.cooldownSec||15))*1000;
    var elapsed=nowMs-(agent.lastRunAt||0);
    if(elapsed<cdMs){
      updateAgentLiveMeta();
      return;
    }

    if(agent.status==='running'){
      runAgentCycle('自动续跑未完成任务');
      return;
    }

    /* waiting 状态：检查现金目标或目标游戏日是否达成 */
    var curDay=State.day();
    var curCash=G().cash||0;
    if(agent.waitTargetCash&&curCash>=agent.waitTargetCash){
      runAgentCycle('现金已达标 '+money(agent.waitTargetCash));
      return;
    }
    if(agent.nextRunDay&&curDay>=agent.nextRunDay){
      runAgentCycle('第 '+curDay+' 天定期巡检');
      return;
    }
    updateAgentLiveMeta();
  }

  function startAgentTimer(){
    if(agentTimer) return;
    agentTimer=setInterval(tickAgent,1000);
    document.addEventListener('visibilitychange',function(){
      if(!document.hidden) tickAgent();
    });
  }

  AI.agent={
    state:function(){ return agent; },
    presets:AGENT_PRESETS,
    start:function(goal,opt){
      opt=opt||{};
      goal=String(goal||'').trim();
      if(!goal){ UI.toast('请填写长期经营目标','','bad'); return false; }
      if(!G()){ UI.toast('还没有进入游戏','请先读取或新建一个存档','bad'); return false; }
      try{ ensureCfg(); }catch(e){ UI.toast('AI 未配置',e.message,'bad'); openSettings(); return false; }
      if(opt.autoApprove!=null) setAutoApprove(!!opt.autoApprove,true);

      var c=cfg();
      agent=defaultAgent();
      agent.goal=goal;
      agent.status='running';
      agent.intervalDays=Math.max(1,Math.min(30,Math.round(+opt.intervalDays||c.agentIntervalDays||3)));
      agent.cooldownSec=Math.max(5,Math.min(120,Math.round(+opt.cooldownSec||c.agentCooldownSec||15)));
      agent.maxCycles=Math.max(0,Math.round(+opt.maxCycles||0));
      agentFormOpen=false;
      agentExpanded=true;
      persistAgent();
      renderAgentBox();
      updateTopBtnIndicator();
      UI.toast('已启动长期 Agent',isAutoApprove()?'当前为无审批模式，AI 将自动持续经营':'当前为审批模式，写操作会弹窗确认','good');
      runAgentCycle('启动长期任务');
      return true;
    },
    pause:function(reason){
      if(agent.status==='running'||agent.status==='waiting'){
        agent.status='paused';
        agent.waitReason=reason||'已暂停，点「继续」恢复';
        persistAgent(); renderAgentBox(); updateTopBtnIndicator();
      }
      if(busy) AI.abort(true);
    },
    resume:function(){
      if(!agent.goal){ agentFormOpen=true; renderAgentBox(); return; }
      try{ ensureCfg(); }catch(e){ UI.toast('AI 未配置',e.message,'bad'); openSettings(); return; }
      agent.consecutiveErrors=0;
      agent.status='running';
      agent.waitReason='';
      persistAgent(); renderAgentBox(); updateTopBtnIndicator();
      if(!busy) runAgentCycle('恢复长期任务');
    },
    runNow:function(){
      if(!agent.goal) return;
      if(busy){ UI.toast('AI 正在执行中','请等待本轮结束或先点停止',''); return; }
      try{ ensureCfg(); }catch(e){ UI.toast('AI 未配置',e.message,'bad'); openSettings(); return; }
      agent.consecutiveErrors=0;
      agent.status='running';
      persistAgent(); renderAgentBox(); updateTopBtnIndicator();
      runAgentCycle('玩家触发立即执行');
    },
    stop:function(){
      if(busy) AI.abort(true);
      agent=defaultAgent();
      agentExpanded=false;
      agentFormOpen=false;
      persistAgent(); renderAgentBox(); updateTopBtnIndicator();
      UI.toast('已结束长期 Agent 任务','','');
    }
  };

  /* ================= 面板 UI ================= */
  var panelEl=null, msgsEl=null, inputEl=null, statusEl=null;

  function el(tag,cls,html){
    var e=document.createElement(tag);
    if(cls) e.className=cls;
    if(html!=null) e.innerHTML=html;
    return e;
  }
  function setStatus(t){
    if(!statusEl) return;
    statusEl.textContent=t||'';
    statusEl.classList.toggle('show',!!t);
  }

  function updateModeUI(){
    var btn=document.getElementById('ai-mode-btn');
    if(!btn) return;
    var auto=isAutoApprove();
    btn.classList.toggle('auto',auto);
    btn.textContent=auto?'⚡ 无审批':'🛡 审批';
    btn.title=auto
      ?'当前：无审批模式（写操作自动直接执行）。点击切回审批模式'
      :'当前：审批模式（写操作逐条弹窗确认）。点击切换为无审批模式';
  }

  function updateTopBtnIndicator(){
    var dot=document.getElementById('ai-btn-dot');
    var btn=document.getElementById('btn-ai');
    var active=agent.status==='running'||agent.status==='waiting';
    if(dot){
      dot.className='ai-btn-dot'+(busy?' busy':(active?' active':''));
    }
    if(btn){
      btn.classList.toggle('ai-running',active||busy);
    }
  }

  function agentStatusMeta(){
    var st=agent.status;
    if(st==='running') return {cls:'run',txt:busy?'执行中':'准备续跑'};
    if(st==='waiting') return {cls:'wait',txt:'待机监控'};
    if(st==='paused') return {cls:'pause',txt:'已暂停'};
    if(st==='done') return {cls:'done',txt:'已完成'};
    return {cls:'idle',txt:'未启动'};
  }

  function agentWaitDetailText(){
    if(agent.status==='running'){
      if(busy) return '正在思考并执行经营决策…';
      var until=Math.max((agent.lastRunAt||0)+(agent.cooldownSec||15)*1000,agent.retryAfter||0);
      var left=Math.max(0,Math.ceil((until-Date.now())/1000));
      var prefix=agent.waitReason?(agent.waitReason+' · '):'';
      return left>0?(prefix+'约 '+left+' 秒后自动续跑…'):'即将开始下一周期…';
    }
    if(agent.status==='waiting'){
      var parts=[];
      if(agent.nextRunDay&&G()) parts.push('第 '+agent.nextRunDay+' 天唤醒（现第 '+State.day()+' 天）');
      if(agent.waitTargetCash&&G()) parts.push('或现金达 '+money(agent.waitTargetCash)+'（现 '+money(G().cash)+'）');
      if(window.App&&App.getSpeed&&App.getSpeed()===0) parts.push('⚠ 游戏已暂停');
      return (agent.waitReason?(agent.waitReason+' · '):'')+(parts.join(' '));
    }
    if(agent.status==='paused') return agent.waitReason||'已暂停';
    if(agent.status==='done') return agent.lastSummary||'任务已完成';
    return '';
  }

  function updateAgentLiveMeta(){
    var m=document.getElementById('ai-ag-meta');
    if(m) m.textContent=agentWaitDetailText();
  }

  function renderAgentBox(){
    var box=document.getElementById('ai-agent');
    if(!box) return;
    updateTopBtnIndicator();

    /* 启动 / 编辑表单 */
    if(agentFormOpen){
      var c=cfg();
      box.innerHTML=
        '<div class="ai-ag-form">'+
          '<div class="ai-ag-fhd"><b>启动长期托管 Agent</b><button class="ai-x" id="ai-ag-cancel">取消</button></div>'+
          '<textarea id="ai-ag-goal" rows="3" placeholder="输入长期经营目标，例如：稳健扩张机队到 15 架，持续优化亏损航线，攒钱研究并开通国际干线">'+U.esc(agent.goal||'')+'</textarea>'+
          '<div class="ai-ag-presets">'+
            AGENT_PRESETS.map(function(p,i){
              return '<button class="ai-ag-pre" data-pre="'+i+'">'+U.esc(p.label)+'</button>';
            }).join('')+
          '</div>'+
          '<div class="ai-ag-opts">'+
            '<label><span>巡检间隔(游戏天)</span><input id="ai-ag-days" type="number" min="1" max="30" value="'+(agent.intervalDays||c.agentIntervalDays||3)+'"></label>'+
            '<label><span>最小冷却(秒)</span><input id="ai-ag-cd" type="number" min="5" max="120" value="'+(agent.cooldownSec||c.agentCooldownSec||15)+'"></label>'+
            '<label><span>最大周期(0=无限)</span><input id="ai-ag-maxc" type="number" min="0" max="500" value="'+(agent.maxCycles||0)+'"></label>'+
          '</div>'+
          '<label class="ai-check"><input type="checkbox" id="ai-ag-auto"'+(isAutoApprove()?' checked':'')+'> 启动时开启「无审批模式」（推荐，后台全自动执行）</label>'+
          '<div class="ai-field-row">'+
            '<button class="btn btn-sm btn-primary" id="ai-ag-go">启动长期执行</button>'+
          '</div>'+
        '</div>';
      document.getElementById('ai-ag-cancel').onclick=function(){ agentFormOpen=false; renderAgentBox(); };
      box.querySelectorAll('[data-pre]').forEach(function(b){
        b.onclick=function(){
          var idx=+b.getAttribute('data-pre');
          var gEl=document.getElementById('ai-ag-goal');
          if(gEl&&AGENT_PRESETS[idx]) gEl.value=AGENT_PRESETS[idx].goal;
        };
      });
      document.getElementById('ai-ag-go').onclick=function(){
        var gVal=(document.getElementById('ai-ag-goal')||{}).value||'';
        var dVal=+(document.getElementById('ai-ag-days')||{}).value||3;
        var cdVal=+(document.getElementById('ai-ag-cd')||{}).value||15;
        var mcVal=+(document.getElementById('ai-ag-maxc')||{}).value||0;
        var autoVal=!!(document.getElementById('ai-ag-auto')||{}).checked;
        AI.agent.start(gVal,{intervalDays:dVal,cooldownSec:cdVal,maxCycles:mcVal,autoApprove:autoVal});
      };
      return;
    }

    /* 空闲状态：单行精简条 */
    if(agent.status==='idle'||!agent.goal){
      box.innerHTML=
        '<div class="ai-ag-bar idle">'+
          '<div class="ai-ag-bl"><span class="ai-ag-badge idle">Agent</span><span class="ai-ag-hint">设定长期目标，自主持续经营航司</span></div>'+
          '<button class="btn btn-sm btn-primary ai-ag-new" id="ai-ag-open">新建长期任务</button>'+
        '</div>';
      document.getElementById('ai-ag-open').onclick=function(){ agentFormOpen=true; renderAgentBox(); };
      return;
    }

    /* 活跃 / 等待 / 暂停 / 已完成状态 */
    var sm=agentStatusMeta();
    var doneN=(agent.plan||[]).filter(function(s){return s.status==='done';}).length;
    var planBadge=(agent.plan&&agent.plan.length)?(' · 进度 '+doneN+'/'+agent.plan.length):'';
    var detailHtml='';
    if(agentExpanded){
      var stepsHtml=(agent.plan&&agent.plan.length)
        ?'<div class="ai-ag-sec"><b>任务清单</b><ul class="ai-ag-plan">'+
          agent.plan.map(function(s){
            var ic=s.status==='done'?'✓':(s.status==='doing'?'▶':(s.status==='blocked'?'!':'○'));
            return '<li class="st-'+s.status+'"><i>'+ic+'</i><span>'+U.esc(s.title)+
              (s.note?('<em>'+U.esc(s.note)+'</em>'):'')+'</span></li>';
          }).join('')+'</ul></div>'
        :'<div class="ai-ag-sec muted small">尚未生成任务清单，首轮思考后将自动创建。</div>';
      var memHtml=(agent.memory&&agent.memory.length)
        ?'<div class="ai-ag-sec"><b>长期记忆（'+agent.memory.length+'）</b><ul class="ai-ag-mem">'+
          agent.memory.map(function(m){return '<li>'+U.esc(m)+'</li>';}).join('')+'</ul></div>'
        :'';
      detailHtml=
        '<div class="ai-ag-detail">'+
          '<div class="ai-ag-goal-full"><b>目标：</b>'+U.esc(agent.goal)+'</div>'+
          stepsHtml+memHtml+
        '</div>';
    }

    var btns='';
    if(agent.status==='running'||agent.status==='waiting'){
      if(agent.status==='waiting'&&window.App&&App.getSpeed&&App.getSpeed()===0){
        btns+='<button class="ai-x ai-x-pri" id="ai-ag-unpause" title="游戏已暂停，点此切到 2× 速推进时间">恢复2×</button>';
      }
      btns+='<button class="ai-x" id="ai-ag-now" title="跳过等待，立刻执行下一轮">立即执行</button>'+
        '<button class="ai-x" id="ai-ag-pause">暂停</button>';
    }else if(agent.status==='paused'){
      btns='<button class="ai-x ai-x-pri" id="ai-ag-resume">继续</button>'+
        '<button class="ai-x" id="ai-ag-edit">改目标</button>';
    }else if(agent.status==='done'){
      btns='<button class="ai-x ai-x-pri" id="ai-ag-edit">新任务</button>';
    }
    btns+='<button class="ai-x" id="ai-ag-stop" title="结束并清空当前长期任务">结束</button>';

    box.innerHTML=
      '<div class="ai-ag-card st-'+sm.cls+'">'+
        '<div class="ai-ag-top">'+
          '<div class="ai-ag-tl" id="ai-ag-toggle" title="点击展开/收起计划与记忆">'+
            '<span class="ai-ag-badge '+sm.cls+'">'+sm.txt+'</span>'+
            '<span class="ai-ag-cyc">第 '+agent.cycle+' 轮'+planBadge+'</span>'+
            '<span class="ai-ag-chev">'+(agentExpanded?'▲':'▼')+'</span>'+
          '</div>'+
          '<div class="ai-ag-acts">'+btns+'</div>'+
        '</div>'+
        '<div class="ai-ag-goal-line" id="ai-ag-toggle2">'+U.esc(agent.goal)+'</div>'+
        '<div class="ai-ag-meta" id="ai-ag-meta">'+U.esc(agentWaitDetailText())+'</div>'+
        detailHtml+
      '</div>';

    var tg1=document.getElementById('ai-ag-toggle'), tg2=document.getElementById('ai-ag-toggle2');
    var onTg=function(){ agentExpanded=!agentExpanded; renderAgentBox(); };
    if(tg1) tg1.onclick=onTg;
    if(tg2) tg2.onclick=onTg;
    var bUnp=document.getElementById('ai-ag-unpause');
    if(bUnp) bUnp.onclick=function(){ App.setSpeed(2); renderAgentBox(); };
    var bNow=document.getElementById('ai-ag-now');
    if(bNow) bNow.onclick=function(){ AI.agent.runNow(); };
    var bPause=document.getElementById('ai-ag-pause');
    if(bPause) bPause.onclick=function(){ AI.agent.pause(); };
    var bRes=document.getElementById('ai-ag-resume');
    if(bRes) bRes.onclick=function(){ AI.agent.resume(); };
    var bEdit=document.getElementById('ai-ag-edit');
    if(bEdit) bEdit.onclick=function(){ agentFormOpen=true; renderAgentBox(); };
    var bStop=document.getElementById('ai-ag-stop');
    if(bStop) bStop.onclick=function(){
      UI.confirm('结束长期 Agent 任务','将停止自动巡检并清空本次任务的计划与记忆（已执行的经营操作不受影响）。','结束任务',
        function(){ AI.agent.stop(); },{danger:true});
    };
  }

  var cfgOpen=false;
  function refreshPanel(scrollBottom){
    if(!panelEl) return;
    var cfgBox=panelEl.querySelector('#ai-cfg');
    if(cfgBox) cfgBox.classList.toggle('hidden',!cfgOpen);

    if(!msgsEl) return;
    msgsEl.innerHTML='';
    if(!rendered.length){
      msgsEl.appendChild(el('div','ai-empty',
        '<b>说出你的经营指令，或启动长期 Agent 托管</b>'+
        '<p>单次指令示例：「看看哪条线最赔钱并调价」「租两架支线机开成都周边航线」。上方点「新建长期任务」可让 AI 自主规划并持续经营。</p>'+
        '<div class="ai-chips">'+
          '<button class="ai-chip" data-ai-q="帮我做一次全面体检：机队、航线、现金、服务，指出最该动的三件事">全面体检</button>'+
          '<button class="ai-chip" data-ai-q="找出每天亏钱的航线并处理：先试着调价，还亏就停机">处理亏损线</button>'+
          '<button class="ai-chip" data-ai-q="在现有基地周边找 3 条还没开的、日利润为正的航线，试算后开通并派机">开拓新航线</button>'+
          '<button class="ai-chip" data-ai-q="检查所有飞机机况，安排需要检修的">检修机队</button>'+
          '<button class="ai-chip ai-chip-ag" data-ai-ag="0">🤖 长期托管：稳健滚雪球扩张</button>'+
        '</div>'));
    }
    rendered.forEach(function(m){
      if(m.role==='user'){
        msgsEl.appendChild(el('div','ai-msg ai-me','<div class="ai-bubble">'+U.esc(m.text).replace(/\n/g,'<br>')+'</div>'));
      }else if(m.role==='ai'){
        msgsEl.appendChild(el('div','ai-msg ai-bot','<div class="ai-bubble md">'+miniMd(m.text)+'</div>'));
      }else if(m.role==='tool'){
        msgsEl.appendChild(el('div','ai-msg ai-tool'+(m.ok?'':' bad'),
          '<div class="ai-tool-line"><span class="ai-tool-ic">'+(m.ok?'✓':'✕')+'</span>'+
          '<b>'+U.esc(m.desc||m.name)+'</b><span class="ai-tool-r">'+U.esc(m.text||'')+'</span></div>'));
      }else if(m.role==='agent'){
        msgsEl.appendChild(el('div','ai-msg ai-ag-sep','<span>'+U.esc(m.text)+'</span>'));
      }else if(m.role==='note'){
        msgsEl.appendChild(el('div','ai-msg ai-note','<div class="ai-bubble">'+U.esc(m.text)+'</div>'));
      }else if(m.role==='error'){
        msgsEl.appendChild(el('div','ai-msg ai-err','<div class="ai-bubble">⚠ '+U.esc(m.text)+'</div>'));
      }
    });
    if(scrollBottom) msgsEl.scrollTop=msgsEl.scrollHeight;
  }

  /* 极简 markdown：只处理 **粗体**、`代码`、换行、- 列表。
     走先转义再替换，不会让模型输出变成活 HTML。 */
  function miniMd(s){
    var esc=U.esc(s||'');
    esc=esc.replace(/```([\s\S]*?)```/g,function(_,c){return '<pre class="ai-code">'+c+'</pre>';});
    esc=esc.replace(/`([^`\n]+)`/g,'<code>$1</code>');
    esc=esc.replace(/\*\*([^*]+)\*\*/g,'<b>$1</b>');
    esc=esc.replace(/^(?:- |\* )/gm,'· ');
    esc=esc.replace(/\n/g,'<br>');
    return esc;
  }

  function effortLabel(v){
    var hit=EFFORT_OPTS.filter(function(x){return x.v===v;})[0];
    return hit?hit.l:'默认';
  }
  function setReasoningEffort(val,silent){
    val=String(val||'');
    if(EFFORT_VALID.indexOf(val)<0) val='';
    saveCfg({reasoningEffort:val});
    updateEffortUI();
    renderCfgBox();
    if(!silent){
      UI.toast('已切换思考强度：'+effortLabel(val),
        val?('请求将携带 reasoning_effort='+val+'（不支持的模型自动降级）'):'将由模型/网关使用默认思考强度','');
    }
    return val;
  }
  AI.reasoningEffort=function(){ return cfg().reasoningEffort; };
  AI.setReasoningEffort=setReasoningEffort;

  function updateEffortUI(){
    var sel=document.getElementById('ai-effort-quick');
    var v=cfg().reasoningEffort||'';
    if(sel){
      sel.value=v;
      sel.classList.toggle('on',!!v);
    }
  }

  /* ---------- 设置面板 ---------- */
  function cfgHtml(){
    var c=cfg();
    var opts=c.models.length?
      '<option value="">选择模型</option>'+c.models.map(function(m){
        return '<option'+(m===c.model?' selected':'')+' value="'+U.esc(m)+'">'+U.esc(m)+'</option>';
      }).join('')
      :'<option value="">'+(c.model?U.esc(c.model):'先「获取模型」')+'</option>';
    var effOpts=EFFORT_OPTS.map(function(o){
      return '<option'+(o.v===c.reasoningEffort?' selected':'')+' value="'+U.esc(o.v)+'">'+U.esc(o.full)+'</option>';
    }).join('');
    var cacheLine=cacheStats.requests
      ?('累计缓存命中 <b>'+cacheStats.avgRate+'%</b>（'+cacheStats.cachedTokens.toLocaleString()+' / '+cacheStats.promptTokens.toLocaleString()+' tokens，最近一次 '+cacheStats.lastRate+'%）')
      :'前缀已锁定静态缓存（Tools + System 恒定，历史只追加不滑窗）';
    return '<div class="ai-cfg-inner">'+
      '<label class="ai-field"><span>API 地址 <i class="ai-hint">OpenAI 兼容，通常填到 /v1 为止</i></span>'+
        '<input id="ai-base" placeholder="https://api.openai.com/v1" value="'+U.esc(c.base)+'" autocomplete="off"></label>'+
      '<label class="ai-field"><span>API 密钥</span>'+
        '<input id="ai-key" type="password" placeholder="sk-..." value="'+U.esc(c.key)+'" autocomplete="off"></label>'+
      '<div class="ai-field-row">'+
        '<button class="btn btn-sm" id="ai-fetch-models">获取模型</button>'+
        (c.models.length?('<span class="ai-model-n">'+c.models.length+' 个可用模型</span>'):'<span class="ai-model-n muted">地址与密钥填好点左侧</span>')+
      '</div>'+
      '<label class="ai-field"><span>模型</span>'+
        '<select id="ai-model">'+opts+'</select></label>'+
      '<label class="ai-field"><span>手动输入模型 id（网关没有 /models 时用）</span>'+
        '<input id="ai-model-manual" placeholder="例如 gpt-4o-mini / deepseek-chat" value="'+U.esc(c.model)+'"></label>'+
      '<label class="ai-field"><span>思考强度 <i class="ai-hint">reasoning_effort，不支持的模型会自动降级</i></span>'+
        '<select id="ai-effort">'+effOpts+'</select></label>'+
      '<div class="ai-cfg-grid3">'+
        '<label class="ai-field"><span>单次工具轮数</span>'+
          '<input id="ai-max-rounds" type="number" min="4" max="40" value="'+c.maxRounds+'"></label>'+
        '<label class="ai-field"><span>Agent 间隔天</span>'+
          '<input id="ai-ag-int" type="number" min="1" max="30" value="'+c.agentIntervalDays+'"></label>'+
        '<label class="ai-field"><span>冷却(秒)</span>'+
          '<input id="ai-ag-cool" type="number" min="5" max="120" value="'+c.agentCooldownSec+'"></label>'+
      '</div>'+
      '<div class="ai-cache-box">'+
        '<div class="ai-cache-hd"><b>前缀缓存控制</b><span>上下文 '+messages.length+' / '+c.compactHigh+' 条</span></div>'+
        '<div class="ai-cache-stat">'+cacheLine+'</div>'+
        '<div class="ai-field-row">'+
          '<label class="ai-cache-wl"><span>批量压缩水位</span><input id="ai-compact-high" type="number" min="32" max="160" value="'+c.compactHigh+'"></label>'+
          '<button class="btn btn-sm" id="ai-compact-now" type="button">立即压缩</button>'+
        '</div>'+
        '<label class="ai-check"><input type="checkbox" id="ai-exp-cache"'+(c.explicitCache?' checked':'')+'> 显式缓存断点（Anthropic / Claude 代理专用，不兼容网关会自动降级）</label>'+
      '</div>'+
      '<div class="ai-cfg-foot">'+
        '<label class="ai-check"><input type="checkbox" id="ai-auto"'+(c.autoApprove?' checked':'')+'> 无审批模式（写操作自动批准，不再逐条弹窗）</label>'+
        '<div class="ai-field-row">'+
          '<button class="btn btn-sm" id="ai-test">测试连接</button>'+
          '<button class="btn btn-sm btn-primary" id="ai-save">保存</button>'+
          '<button class="btn btn-sm btn-ghost" id="ai-close-cfg">收起</button>'+
        '</div>'+
      '</div>'+
      '<div class="small muted ai-priv">密钥只保存在本机浏览器存储里，直接发给你填的这个 API 地址；本游戏不经过任何中转服务器。</div>'+
    '</div>';
  }

  function readCfgInputs(){
    var base=(document.getElementById('ai-base')||{}).value||'';
    var key=(document.getElementById('ai-key')||{}).value||'';
    var manual=(document.getElementById('ai-model-manual')||{}).value||'';
    var sel=(document.getElementById('ai-model')||{}).value||'';
    var auto=!!(document.getElementById('ai-auto')||{}).checked;
    var mr=+(document.getElementById('ai-max-rounds')||{}).value||16;
    var id=+(document.getElementById('ai-ag-int')||{}).value||3;
    var cd=+(document.getElementById('ai-ag-cool')||{}).value||15;
    var ch=+(document.getElementById('ai-compact-high')||{}).value||72;
    var ec=!!(document.getElementById('ai-exp-cache')||{}).checked;
    var re=(document.getElementById('ai-effort')||{}).value||'';
    return {
      base:base.trim(),key:key.trim(),model:(manual.trim()||sel.trim()),
      autoApprove:auto,maxRounds:mr,agentIntervalDays:id,agentCooldownSec:cd,
      compactHigh:ch,explicitCache:ec,reasoningEffort:re
    };
  }

  function bindCfg(){
    var f=document.getElementById('ai-fetch-models');
    if(!f) return;
    /* 下拉框选模型时同步更新手动输入框，避免旧手填值盖住新选择 */
    var selEl=document.getElementById('ai-model');
    var manEl=document.getElementById('ai-model-manual');
    if(selEl&&manEl){
      selEl.onchange=function(){ if(selEl.value) manEl.value=selEl.value; };
    }
    var cmp=document.getElementById('ai-compact-now');
    if(cmp) cmp.onclick=function(){ AI.compactNow(); };
    f.onclick=function(){
      var iv=readCfgInputs();
      saveCfg({base:iv.base,key:iv.key});
      if(!iv.base){ UI.toast('请填 API 地址','','bad'); return; }
      if(!iv.key){ UI.toast('请填 API 密钥','','bad'); return; }
      f.disabled=true; f.textContent='获取中…';
      AI.listModels().then(function(list){
        saveCfg({models:list});
        cfgOpen=true;
        renderCfgBox();
        UI.toast('已获取模型','共 '+list.length+' 个可用模型','good');
      },function(e){
        UI.toast('获取模型失败',(e&&e.message)||'未知错误','bad');
        f.disabled=false; f.textContent='获取模型';
      }).then(function(){
        var ff=document.getElementById('ai-fetch-models');
        if(ff){ ff.disabled=false; ff.textContent='获取模型'; }
      });
    };
    document.getElementById('ai-save').onclick=function(){
      var iv=readCfgInputs();
      saveCfg({
        base:iv.base,key:iv.key,model:iv.model,autoApprove:iv.autoApprove,
        maxRounds:iv.maxRounds,agentIntervalDays:iv.agentIntervalDays,agentCooldownSec:iv.agentCooldownSec,
        compactHigh:iv.compactHigh,explicitCache:iv.explicitCache,reasoningEffort:iv.reasoningEffort
      });
      updateModeUI();
      updateModelTag();
      updateCacheUI();
      updateEffortUI();
      UI.toast('已保存 AI 配置', iv.model?('使用模型 '+iv.model):'还没选模型','good');
      cfgOpen=false; renderCfgBox(); refreshPanel(false);
    };
    document.getElementById('ai-test').onclick=function(){
      var iv=readCfgInputs();
      saveCfg({base:iv.base,key:iv.key,model:iv.model});
      updateModelTag();
      if(!iv.model){ UI.toast('请先选模型','','bad'); return; }
      var b=document.getElementById('ai-test');
      b.disabled=true; b.textContent='测试中…';
      AI.testConnection().then(function(){
        UI.toast('连接正常','模型 '+iv.model+' 可用','good');
      },function(e){
        UI.toast('连接失败',(e&&e.message)||'未知错误','bad',false,6000);
      }).then(function(){ b.disabled=false; b.textContent='测试连接'; });
    };
    document.getElementById('ai-close-cfg').onclick=function(){ cfgOpen=false; renderCfgBox(); };
  }
  function renderCfgBox(){
    var box=document.getElementById('ai-cfg');
    if(box){ box.innerHTML=cfgHtml(); bindCfg(); box.classList.toggle('hidden',!cfgOpen); }
  }

  function updateCacheUI(){
    var tag=document.getElementById('ai-cache-tag');
    if(!tag) return;
    if(!cacheStats.requests){
      tag.textContent='';
      tag.className='ai-cache-tag hidden';
      return;
    }
    var rate=cacheStats.lastRate!=null?cacheStats.lastRate:cacheStats.avgRate;
    tag.textContent='缓存 '+rate+'%';
    tag.className='ai-cache-tag'+(rate>=70?' hi':(rate>=30?' mid':' lo'));
    tag.title='最近命中 '+cacheStats.lastRate+'%（'+cacheStats.lastCached.toLocaleString()+'/'+cacheStats.lastPrompt.toLocaleString()+
      '）· 累计命中 '+cacheStats.avgRate+'%（'+cacheStats.cachedTokens.toLocaleString()+'/'+cacheStats.promptTokens.toLocaleString()+
      ' tokens）· 上下文 '+messages.length+'/'+(cfg().compactHigh||72)+' 条';
  }

  /* ---------- 面板骨架 ---------- */
  function buildPanel(){
    if(panelEl) return panelEl;
    panelEl=el('aside','ai-panel hidden','');
    panelEl.id='ai-panel';
    var quickEffOpts=EFFORT_OPTS.map(function(o){
      return '<option value="'+U.esc(o.v)+'">'+U.esc(o.l)+'</option>';
    }).join('');
    panelEl.innerHTML=
      '<div class="ai-hd">'+
        '<div class="ai-hd-l">'+
          '<div class="ai-dot" id="ai-dot"></div>'+
          '<div class="ai-hd-t">'+
            '<div class="ai-hd-row"><b>AI 运营副驾</b><span id="ai-cache-tag" class="ai-cache-tag hidden"></span></div>'+
            '<span id="ai-model-tag" class="ai-model-tag">未配置</span>'+
          '</div>'+
        '</div>'+
        '<div class="ai-hd-r">'+
          '<button class="ai-mode-pill" id="ai-mode-btn" title="切换审批/无审批模式">🛡 审批</button>'+
          '<button class="ai-x" id="ai-cfg-btn" title="AI 设置">设置</button>'+
          '<button class="ai-x" id="ai-clear" title="清空对话">清空</button>'+
          '<button class="ai-x ai-close" id="ai-close" title="收起">×</button>'+
        '</div>'+
      '</div>'+
      '<div class="ai-cfg hidden" id="ai-cfg"></div>'+
      '<div class="ai-agent" id="ai-agent"></div>'+
      '<div class="ai-msgs" id="ai-msgs"></div>'+
      '<div class="ai-status" id="ai-status"></div>'+
      '<div class="ai-quickbar">'+
        '<label class="ai-effort-wrap" title="调节推理模型的思考深度（reasoning_effort），不支持的模型会自动降级"><span>思考强度</span>'+
          '<select id="ai-effort-quick" class="ai-effort-sel">'+quickEffOpts+'</select>'+
        '</label>'+
        '<span class="ai-qb-hint">Enter 发送 · Shift+Enter 换行</span>'+
      '</div>'+
      '<div class="ai-input">'+
        '<textarea id="ai-text" rows="1" placeholder="输入经营指令，或在上方启动长期 Agent 托管…"></textarea>'+
        '<button class="ai-send" id="ai-send" title="发送（Enter）">'+
          '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M3 11.5 21 3l-8.5 18-2.2-7.3z" fill="currentColor"/></svg>'+
        '</button>'+
      '</div>';
    document.getElementById('screen-game').appendChild(panelEl);

    msgsEl=document.getElementById('ai-msgs');
    inputEl=document.getElementById('ai-text');
    statusEl=document.getElementById('ai-status');
    renderCfgBox();
    renderAgentBox();
    updateModeUI();
    updateModelTag();
    updateCacheUI();
    updateEffortUI();
    updateBusyUI();

    document.getElementById('ai-close').onclick=function(){ closePanel(); };
    document.getElementById('ai-mode-btn').onclick=function(){ setAutoApprove(!isAutoApprove()); };
    document.getElementById('ai-effort-quick').onchange=function(){ setReasoningEffort(this.value); };
    document.getElementById('ai-cfg-btn').onclick=function(){
      cfgOpen=!cfgOpen;
      renderCfgBox();
    };
    document.getElementById('ai-clear').onclick=function(){
      if(!rendered.length&&!messages.length){ refreshPanel(true); return; }
      UI.confirm('清空 AI 对话','会删除本机保存的对话记录与模型上下文。长期 Agent 的目标/记忆以及已执行的经营操作不受影响。','清空',
        function(){ AI.clear(); },{danger:true});
    };
    document.getElementById('ai-send').onclick=function(){
      if(busy){ AI.abort(); return; }
      sendFromInput();
    };
    inputEl.addEventListener('input',function(){ autoGrow(inputEl); });
    inputEl.addEventListener('keydown',function(e){
      if(e.key==='Enter'&&!e.shiftKey&&!e.ctrlKey&&!e.altKey){
        e.preventDefault();
        if(!busy) sendFromInput();
      }
    });
    msgsEl.addEventListener('click',function(e){
      var ag=e.target.closest('[data-ai-ag]');
      if(ag){
        var idx=+ag.getAttribute('data-ai-ag')||0;
        var pre=AGENT_PRESETS[idx];
        if(pre){
          agent.goal=pre.goal;
          agentFormOpen=true;
          renderAgentBox();
        }
        return;
      }
      var q=e.target.closest('[data-ai-q]');
      if(!q) return;
      if(busy) return;
      inputEl.value=q.getAttribute('data-ai-q');
      sendFromInput();
    });
    return panelEl;
  }

  function sendFromInput(){
    var t=inputEl?inputEl.value:'';
    if(!t.trim()) return;
    if(busy) return;
    inputEl.value='';
    autoGrow(inputEl);
    AI.send(t);
  }
  function autoGrow(t){
    t.style.height='auto';
    t.style.height=Math.min(120,t.scrollHeight+2)+'px';
  }
  function updateModelTag(){
    var tag=document.getElementById('ai-model-tag');
    var dot=document.getElementById('ai-dot');
    var c=cfg();
    if(tag) tag.textContent=c.model||'未配置';
    if(dot){
      var agActive=agent.status==='running'||agent.status==='waiting';
      dot.className='ai-dot'+(busy?' busy':(agActive?' agent':(c.base&&c.key&&c.model?' on':'')));
    }
  }

  function openPanel(){
    buildPanel();
    panelEl.classList.remove('hidden');
    document.body.classList.add('ai-open');
    refreshPanel(true);
    if(!cfg().model) cfgOpen=true;
    renderCfgBox();
    renderAgentBox();
    updateModeUI();
    updateModelTag();
    updateCacheUI();
    updateEffortUI();
    updateBusyUI();
    if(inputEl) setTimeout(function(){ inputEl.focus(); },30);
  }
  function closePanel(){
    if(panelEl) panelEl.classList.add('hidden');
    document.body.classList.remove('ai-open');
  }
  function togglePanel(){
    if(panelEl&&!panelEl.classList.contains('hidden')) closePanel();
    else openPanel();
  }
  AI.openPanel=openPanel; AI.closePanel=closePanel; AI.togglePanel=togglePanel;

  /* 设置面板（从菜单/顶栏进入） */
  function openSettings(){
    buildPanel();
    openPanel();
    cfgOpen=true; renderCfgBox();
  }
  AI.openSettings=openSettings;

  AI.onExitGame=function(){
    if(busy) AI.abort(true);
    else if(agent.status==='running'||agent.status==='waiting'){
      agent.status='paused';
      agent.waitReason='返回标题已自动暂停，重进存档可继续';
      persistAgent();
    }
    closePanel();
    updateTopBtnIndicator();
  };

  var mountedOnce=false;
  AI.mount=function(){
    restore();
    restoreAgent();
    buildPanel();
    refreshPanel(true);
    renderAgentBox();
    updateModeUI();
    updateModelTag();
    updateCacheUI();
    updateEffortUI();
    updateTopBtnIndicator();
    startAgentTimer();
    if(mountedOnce) return;
    mountedOnce=true;
    State.on(function(type){
      if(type==='cash'||type==='fleet'||type==='routes'||type==='company'){
        updateModelTag();
        if(agent.status==='waiting') updateAgentLiveMeta();
      }
    });
  };

  /* 快捷键：Ctrl+J 打开/收起副驾 */
  document.addEventListener('keydown',function(e){
    if(e.ctrlKey&&e.key.toLowerCase()==='j'){
      var game=document.getElementById('screen-game');
      if(game&&!game.classList.contains('hidden')){ e.preventDefault(); togglePanel(); }
    }
  });

  window.AI=AI;
})();
