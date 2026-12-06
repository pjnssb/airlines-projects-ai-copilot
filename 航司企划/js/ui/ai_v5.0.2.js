/* ============================================================
   AI 运营副驾（v5.1.0）
   ------------------------------------------------------------
   纯前端实现：用户填入任意 OpenAI 兼容端点的 Base URL + API Key，
   自动拉取 /models 列出可用模型，然后在右侧对话面板里和大模型对话。
   模型通过「工具调用」直接操作整个航司（开线、购机、定价、服务、
   研究、子公司、贷款……驾驶飞机仍然由玩家自己飞）。

   兼容性：
   · Base URL 填到 /v1 为止（也接受直接填完整 /chat/completions）
   · 同时兼容 OpenAI 的 function 工具与部分国产网关的 tools 工具
   · 流式（SSE）与非流式都支持；不支持流式就自动退回一次性返回
   · 工具调用循环：assistant → tool_calls → tool 结果 → assistant，
     最多 8 轮，防止模型自己跟自己绕圈

   密钥只存在本机 localStorage（ap_ai_cfg），不会发给第三方。
   ============================================================ */
(function(){
  var AI = {};
  var CFG_KEY = 'ai_cfg';
  var HIST_KEY = 'ai_hist';

  /* ================= 配置 ================= */
  function cfg(){
    var d=U.store.get(CFG_KEY,null)||{};
    return {
      base:String(d.base||'').trim(),
      key:String(d.key||'').trim(),
      model:String(d.model||'').trim(),
      models:Array.isArray(d.models)?d.models:[],
      temp:(typeof d.temp==='number')?d.temp:0.4,
      maxRounds:(typeof d.maxRounds==='number')?d.maxRounds:8,
      autoApprove:!!d.autoApprove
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

  function req(url,opt,timeoutMs){
    var ctrl=typeof AbortController!=='undefined'?new AbortController():null;
    var timer=setTimeout(function(){ if(ctrl) ctrl.abort(); },timeoutMs||60000);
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
      function:{name:'list_fleet',description:'列出机队。返回每架飞机的 uid、机型、归属公司、状态（idle 待命 / flying 执飞 / maint 检修）、机况、机龄、所在航线。购机、派机、处置前先查这个拿 uid。',
        parameters:{type:'object',properties:{
          op:{type:'integer',description:OPA+' 不传=全部公司'},
          status:{type:'string',enum:['all','idle','flying','maint'],description:'按状态筛选，默认 all'}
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
      function:{name:'list_aircraft_types',description:'列出可引进的机型，含座位/载重、航程、售价、月租、所需声望等级、是否需要研究解锁。',
        parameters:{type:'object',properties:{
          max_range_km:{type:'integer',description:'只看航程≥该值的机型，可选'},
          kind:{type:'string',enum:['all','pax','cargo'],description:'客运 / 货运筛选，默认 all'}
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
      var out=g.fleet.filter(function(a){
        if(op!=null&&(+a.op||0)!==op) return false;
        if(st==='idle') return a.status!=='flying'&&a.status!=='maint'&&!a.pendingMaint;
        return st==='all'||a.status===st;
      }).map(function(a){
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
      return {count:out.length,fleet:out};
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
      var k=args.kind||'all';
      var minR=+args.max_range_km||0;
      var out=(window.AIRCRAFT||[]).filter(function(t){
        if(k==='pax'&&t.cat==='cargo') return false;
        if(k==='cargo'&&t.cat!=='cargo') return false;
        if(minR&&t.range<minR) return false;
        return true;
      }).map(function(t){
        var gate=window.State?State.researchGate(t.id):null;
        var lic=window.State?State.licensed(t.id):true;
        return {
          type:t.id, model:t.short, mfr:t.mfr, category:t.cat,
          seats:t.seats||0, payloadT:t.payload||null, rangeKm:t.range, speedKmh:t.speed,
          price:Math.round(t.price), priceText:money(t.price),
          monthlyLease:Math.round(t.lease), monthlyLeaseText:money(t.lease),
          requiredRep:window.TIER_REP?TIER_REP[t.tier]:t.tier,
          needsResearch:gate||null,
          needsLicense:!lic,
          onAuctionOnly:!!t.market
        };
      });
      return {count:out.length,types:out};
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
      return {ok:true,serviced:r.n||0,queued:r.queued||0,cost:r.cost||0,costText:money(r.cost||0),
        skippedForCash:r.short||0};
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
    }
  };
  AI.IMPL=IMPL;

  function apBrief(a){
    return {code:a.c, city:a.city, airport:a.name, en:a.en,
      tier:a.t, tierName:a.t===1?'枢纽':(a.t===2?'干线':'支线'),
      paxMillion:a.pax, region:window.REGION_NAME?a.r+' '+REGION_NAME[a.r]:a.r,
      inChinaCustoms:!!a.cn, runwayClass:a.cls};
  }

  /* ================= 工具执行（含审批） =================
     读操作直接执行；写操作如果没开「自动批准」，弹一次确认，
     把模型打算做的事和参数摆给玩家看——避免 AI 一上来就把现金花光。 */
  var READ_ONLY = ['get_overview','list_fleet','list_routes','search_airports','list_aircraft_types',
    'preview_route','list_bases','list_research','list_companies','list_services','get_finance',
    'list_auctions','list_company_offers'];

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
    var brief={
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
      set_speed:'设置倍速 '+(args.speed)
    };
    return brief[name]||(name+' '+JSON.stringify(args||{}));
  }

  /* 写操作默认逐条审批：把模型打算做的事和参数摆给玩家看，
     避免 AI 一上来就把现金花光。开启「写操作自动批准」后不再弹窗。 */
  function needApproval(name){
    if(READ_ONLY.indexOf(name)>=0) return false;
    if(cfg().autoApprove) return false;
    return true;
  }

  function approve(name,args){
    return new Promise(function(resolve){
      var settled=false, iv=null;
      function done(v){
        if(settled) return;
        settled=true;
        clearInterval(iv);
        try{ UI.closeModal(); }catch(e){}
        resolve(v);
      }
      UI.modal({
        title:'AI 想执行：'+describeCall(name,args),
        sub:'确认后与你自己点按钮完全等价',
        body:'<div class="ai-approve">'+
          '<div class="ai-approve-desc">'+U.esc(describeCall(name,args))+'</div>'+
          '<pre class="ai-approve-args">'+U.esc(JSON.stringify(args||{},null,2))+'</pre>'+
          '<div class="small muted">工具名：<code>'+U.esc(name)+'</code></div>'+
        '</div>',
        footer:'<button class="btn btn-ghost" id="ai-deny">拒绝</button>'+
          '<button class="btn btn-primary" id="ai-allow">允许执行</button>'});
      var allow=document.getElementById('ai-allow'), deny=document.getElementById('ai-deny');
      if(allow) allow.onclick=function(){ done(true); };
      if(deny) deny.onclick=function(){ done(false); };
      /* 玩家点 × 或背景关掉弹窗时也要给出回答，否则对话会一直挂着 */
      iv=setInterval(function(){
        var root=document.getElementById('modal-root');
        if(!root||root.classList.contains('hidden')) done(false);
      },250);
    });
  }

  /* ================= 会话消息 =================
     只保存「给模型看的」精简历史，避免几十轮工具调用把上下文越滚越大。
     保存到 localStorage，关掉网页再回来还能续上。 */
  var messages=[];      // 完整对话（含 tool 消息），用于 API
  var rendered=[];      // 给界面看的记录 [{role:'user'|'ai'|'tool'|'note'|'error',text}]

  function persist(){
    try{
      var tail=messages.slice(-40);
      U.store.set(HIST_KEY,{m:tail,r:rendered.slice(-80)});
    }catch(e){}
  }
  function restore(){
    var s=U.store.get(HIST_KEY,null);
    if(s&&Array.isArray(s.m)) messages=s.m;
    if(s&&Array.isArray(s.r)) rendered=s.r;
  }
  AI.messages=function(){return messages;};
  AI.clear=function(){
    messages=[]; rendered=[]; persist();
    refreshPanel(true);
    UI.toast('已清空对话','AI 的记忆与上下文已经重置','');
  };

  /* ================= OpenAI 兼容调用 ================= */
  var CONFIG_PROMPT =
    '你是「航司企划」这款航空经营游戏里的运营副总，直接帮玩家经营航空公司。'+
    '你可以通过工具调用管理航线、机队、票价、服务、研究、子公司、贷款等一切地面经营事务；'+
    '飞行操纵（手动降落）仍然由玩家自己完成，不要尝试。\n\n'+
    '工作方式：\n'+
    '1. 任何花钱或改结构的决策前，先用 get_overview / list_fleet / list_routes / preview_route 之类只读工具把现状读清楚，不要凭猜测。\n'+
    '2. 开新航线必须先 preview_route 试算，确认日利润为正或确有战略价值再开；开之前用 list_bases 确认起飞机场有基地和余量时刻。\n'+
    '3. 保持现金安全：现金低于一个月固定开销时，优先考虑调票价、停亏线、卖旧机，而不是继续扩张。\n'+
    '4. 每次工具返回 ok:false 时，把失败原因读给玩家听并给出替代方案，不要反复用同样参数重试。\n'+
    '5. 一次可以连续调用多个工具完成一件事（例如买机 → 开线 → 派机），但每一步都要基于上一步的真实返回。\n'+
    '6. 回答用简体中文，简洁、具体，多用数字（金额、利润率、可用时刻）。不要长篇空谈。\n'+
    '7. 不要编造工具没有返回的数据。不确定就先查。\n';

  function apiMessages(){
    var sys={role:'system',content:CONFIG_PROMPT};
    return [sys].concat(messages);
  }

  /* 把工具定义加进请求体。部分国产网关同时接受 tools / functions，这里统一发 tools。 */
  function bodyFor(stream){
    var c=cfg();
    var body={
      model:c.model,
      messages:apiMessages(),
      tools:TOOLS,
      tool_choice:'auto',
      temperature:c.temp,
      stream:!!stream
    };
    return body;
  }

  /* 非流式调用：简单、稳定，也方便处理工具调用 */
  function chatOnce(){
    var c=cfg();
    var ep=endpoints(c.base);
    if(!ep) return Promise.reject(new Error('还没有配置 API 地址'));
    if(!c.model) return Promise.reject(new Error('还没有选择模型'));
    return req(ep.chat,{method:'POST',
      headers:authHeaders({'Content-Type':'application/json'}),
      body:JSON.stringify(bodyFor(false))},120000).then(function(r){
      if(!r.ok) throw new Error(errText(r.status,r.text));
      var j;
      try{ j=JSON.parse(r.text); }catch(e){ throw new Error('返回格式无法解析：'+r.text.slice(0,300)); }
      if(j.error) throw new Error((j.error&&j.error.message)||'接口返回错误');
      var ch=j.choices&&j.choices[0];
      if(!ch) throw new Error('接口没有返回 choices');
      return ch.message||{role:'assistant',content:''};
    });
  }

  /* ================= 一轮对话（含工具循环） =================
     返回 Promise，完成后把结果写进 rendered 并刷新面板。 */
  var busy=false;
  AI.isBusy=function(){return busy;};

  function ensureCfg(){
    var c=cfg();
    if(!c.base) throw new Error('请先在 AI 设置里填写 API 地址');
    if(!c.key) throw new Error('请先在 AI 设置里填写 API 密钥');
    if(!c.model) throw new Error('请先选择模型');
  }

  function normalizeToolCalls(msg){
    return (msg&&Array.isArray(msg.tool_calls))?msg.tool_calls.filter(function(t){
      return t&&t.function&&t.function.name;
    }):[];
  }

  function parseArgs(s){
    if(s==null) return {};
    if(typeof s==='object') return s;
    try{ return JSON.parse(s)||{}; }catch(e){ return {__parseError:'参数不是合法 JSON：'+String(s).slice(0,200)}; }
  }

  AI.send=function(text){
    text=String(text||'').trim();
    if(!text||busy) return;
    if(!G()){ UI.toast('还没有进入游戏','请先读取或新建一个存档再使用 AI 副驾','bad'); return; }
    try{ ensureCfg(); }catch(e){ UI.toast('AI 未配置',e.message,'bad'); openSettings(); return; }

    busy=true;
    rendered.push({role:'user',text:text});
    messages.push({role:'user',content:text});
    persist(); refreshPanel(true);

    var rounds=0,maxRounds=cfg().maxRounds||8;

    function step(){
      if(rounds>=maxRounds){
        rendered.push({role:'note',text:'已达到本轮工具调用上限（'+maxRounds+' 轮），先停在这里。可以再发一句「继续」。'});
        finish();
        return;
      }
      rounds++;
      setStatus('AI 正在思考…');
      return chatOnce().then(function(msg){
        var content=(msg.content||'').trim();
        var calls=normalizeToolCalls(msg);

        /* 把 assistant 的这一条按接口原样塞回历史（tool_calls 必须保留） */
        var hist={role:'assistant',content:content||null};
        if(calls.length){
          hist.tool_calls=calls.map(function(t){
            return {id:t.id,type:'function',function:{name:t.function.name,arguments:t.function.arguments}};
          });
        }
        messages.push(hist);

        if(content) rendered.push({role:'ai',text:content});
        if(!calls.length){ finish(); return; }

        var i=0;
        function next(){
          if(i>=calls.length) return Promise.resolve().then(step);
          var tc=calls[i++];
          var name=tc.function.name;
          var args=parseArgs(tc.function.arguments);

          return Promise.resolve().then(function(){
            if(args.__parseError) return {__parseError:args.__parseError};
            if(!IMPL[name]) return {error:'模型调用了不存在的工具 '+name};
            if(needApproval(name)) return approve(name,args).then(function(ok){
              if(!ok) return {ok:false,declined:true,msg:'玩家拒绝了这个操作'};
              return runTool(name,args);
            });
            return runTool(name,args);
          }).then(function(result){
            var outStr=JSON.stringify(result);
            if(outStr.length>6000) outStr=outStr.slice(0,6000)+'…（已截断）';
            messages.push({role:'tool',tool_call_id:tc.id,name:name,content:outStr});
            rendered.push({role:'tool',name:name,desc:describeCall(name,args),
              ok:!(result&&result.ok===false),
              text:result&&result.ok===false?('失败：'+(result.msg||JSON.stringify(result))):
                (result&&result.error?('出错：'+result.error):'完成')});
            persist(); refreshPanel(true);
            return next();
          });
        }
        return next();
      },function(err){
        rendered.push({role:'error',text:(err&&err.message)||'请求失败'});
        finish();
      });
    }

    function finish(){
      busy=false;
      setStatus('');
      persist();
      refreshPanel(true);
    }

    return step();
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

    var cfgOpen=false;
  function refreshPanel(scrollBottom){
    if(!panelEl) return;
    /* 设置区 */
    var cfgBox=panelEl.querySelector('#ai-cfg');
    if(cfgBox) cfgBox.classList.toggle('hidden',!cfgOpen);

    if(!msgsEl) return;
    msgsEl.innerHTML='';
    if(!rendered.length){
      msgsEl.appendChild(el('div','ai-empty',
        '<b>说出你的经营目标</b>'+
        '<p>例如：「看看现在哪个航线最赔钱，把它的票价调高 10%」「用现金买两架最便宜的支线机，开 3 条成都出发的短途线」。</p>'+
        '<div class="ai-chips">'+
          '<button class="ai-chip" data-ai-q="帮我做一次全面体检：机队、航线、现金、服务，指出最该动的三件事">全面体检</button>'+
          '<button class="ai-chip" data-ai-q="找出每天亏钱的航线并处理：先试着调价，还亏就停机">处理亏损线</button>'+
          '<button class="ai-chip" data-ai-q="在现有基地周边找 3 条还没开的、日利润为正的航线，试算后开通并派机">开拓新航线</button>'+
          '<button class="ai-chip" data-ai-q="检查所有飞机机况，安排需要检修的">检修机队</button>'+
        '</div>'));
    }
    rendered.forEach(function(m){
      if(m.role==='user'){
        msgsEl.appendChild(el('div','ai-msg ai-me','<div class="ai-bubble">'+U.esc(m.text).replace(/\n/g,'<br>')+'</div>'));
      }else if(m.role==='ai'){
        msgsEl.appendChild(el('div','ai-msg ai-bot','<div class="ai-bubble md">'+miniMd(m.text)+'</div>'));
      }else if(m.role==='tool'){
        msgsEl.appendChild(el('div','ai-msg ai-tool'+
          (m.ok?'':' bad'),
          '<div class="ai-tool-line"><span class="ai-tool-ic">'+(m.ok?'✓':'✕')+'</span>'+
          '<b>'+U.esc(m.desc||m.name)+'</b><span class="ai-tool-r">'+U.esc(m.text||'')+'</span></div>'));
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

  /* ---------- 设置面板 ---------- */
  function cfgHtml(){
    var c=cfg();
    var opts=c.models.length?
      '<option value="">选择模型</option>'+c.models.map(function(m){
        return '<option'+(m===c.model?' selected':'')+' value="'+U.esc(m)+'">'+U.esc(m)+'</option>';
      }).join('')
      :'<option value="">'+(c.model?U.esc(c.model):'先「获取模型」')+'</option>';
    return '<div class="ai-cfg-inner">'+
      '<label class="ai-field"><span>API 地址 <i class="ai-hint">OpenAI 兼容，通常填到 /v1 为止</i></span>'+
        '<input id="ai-base" placeholder="https://api.openai.com/v1" value="'+U.esc(c.base)+'" autocomplete="off"></label>'+
      '<label class="ai-field"><span>API 密钥</span>'+
        '<input id="ai-key" type="password" placeholder="sk-..." value="'+U.esc(c.key)+'" autocomplete="off"></label>'+
      '<div class="ai-field-row">'+
        '<button class="btn btn-sm" id="ai-fetch-models">获取模型</button>'+
        c.models.length?('<span class="ai-model-n">'+c.models.length+' 个可用模型</span>'):'<span class="ai-model-n muted">地址与密钥填好点左侧</span>'+
      '</div>'+
      '<label class="ai-field"><span>模型</span>'+
        '<select id="ai-model">'+opts+'</select></label>'+
      '<label class="ai-field"><span>手动输入模型 id（网关没有 /models 时用）</span>'+
        '<input id="ai-model-manual" placeholder="例如 gpt-4o-mini / deepseek-chat" value="'+U.esc(c.model)+'"></label>'+
      '<div class="ai-cfg-foot">'+
        '<label class="ai-check"><input type="checkbox" id="ai-auto"'+(c.autoApprove?' checked':'')+'> 写操作自动批准（不再逐条弹窗）</label>'+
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
    return {base:base.trim(),key:key.trim(),model:(manual.trim()||sel.trim()),autoApprove:auto};
  }

  function bindCfg(){
    var f=document.getElementById('ai-fetch-models');
    if(!f) return;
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
      saveCfg({base:iv.base,key:iv.key,model:iv.model,autoApprove:iv.autoApprove});
      UI.toast('已保存 AI 配置', iv.model?('使用模型 '+iv.model):'还没选模型','good');
      cfgOpen=false; renderCfgBox(); refreshPanel(false);
    };
    document.getElementById('ai-test').onclick=function(){
      var iv=readCfgInputs();
      saveCfg({base:iv.base,key:iv.key,model:iv.model});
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

  /* ---------- 面板骨架 ---------- */
  function buildPanel(){
    if(panelEl) return panelEl;
    panelEl=el('aside','ai-panel hidden','');
    panelEl.id='ai-panel';
    panelEl.innerHTML=
      '<div class="ai-hd">'+
        '<div class="ai-hd-l">'+
          '<div class="ai-dot" id="ai-dot"></div>'+
          '<div><b>AI 运营副驾</b><span id="ai-model-tag" class="ai-model-tag">未配置</span></div>'+
        '</div>'+
        '<div class="ai-hd-r">'+
          '<button class="ai-x" id="ai-cfg-btn" title="AI 设置">设置</button>'+
          '<button class="ai-x" id="ai-clear" title="清空对话">清空</button>'+
          '<button class="ai-x ai-close" id="ai-close" title="收起">×</button>'+
        '</div>'+
      '</div>'+
      '<div class="ai-cfg hidden" id="ai-cfg"></div>'+
      '<div class="ai-msgs" id="ai-msgs"></div>'+
      '<div class="ai-status" id="ai-status"></div>'+
      '<div class="ai-input">'+
        '<textarea id="ai-text" rows="1" placeholder="例如：把 PEK-CTU 的票价调高 5%，再看看别的线该不该动"></textarea>'+
        '<button class="ai-send" id="ai-send" title="发送（Enter）">'+
          '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M3 11.5 21 3l-8.5 18-2.2-7.3z" fill="currentColor"/></svg>'+
        '</button>'+
      '</div>';
    document.getElementById('screen-game').appendChild(panelEl);

    msgsEl=document.getElementById('ai-msgs');
    inputEl=document.getElementById('ai-text');
    statusEl=document.getElementById('ai-status');
    renderCfgBox();
    updateModelTag();

    document.getElementById('ai-close').onclick=function(){ closePanel(); };
    document.getElementById('ai-cfg-btn').onclick=function(){
      cfgOpen=!cfgOpen;
      var box=document.getElementById('ai-cfg');
      if(box) box.classList.toggle('hidden',!cfgOpen);
    };
    document.getElementById('ai-clear').onclick=function(){
      if(!rendered.length&&!messages.length){ refreshPanel(true); return; }
      UI.confirm('清空 AI 对话','会删除本机保存的对话记录与模型上下文。AI 已经执行过的经营操作不受影响。','清空',
        function(){ AI.clear(); },{danger:true});
    };
    document.getElementById('ai-send').onclick=function(){ sendFromInput(); };
    inputEl.addEventListener('keydown',function(e){
      if(e.key==='Enter'&&!e.shiftKey&&!e.ctrlKey&&!e.altKey){
        e.preventDefault();
        sendFromInput();
      }
    });
    msgsEl.addEventListener('click',function(e){
      var q=e.target.closest('[data-ai-q]');
      if(!q) return;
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
      dot.className='ai-dot'+(c.base&&c.key&&c.model?' on':'');
    }
  }

  function openPanel(){
    buildPanel();
    panelEl.classList.remove('hidden');
    document.body.classList.add('ai-open');
    refreshPanel(true);
    if(!cfg().model) cfgOpen=true;
    renderCfgBox();
    updateModelTag();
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

  /* 设置弹窗（从菜单/顶栏进入） */
  function openSettings(){
    buildPanel();
    openPanel();
    cfgOpen=true; renderCfgBox();
  }
  AI.openSettings=openSettings;

  AI.mount=function(){
    restore();
    buildPanel();
    refreshPanel(true);
    updateModelTag();
    /* 回放历史里的工具调用：只画一行结果，不重放请求 */
    State.on(function(type){
      if(type==='cash'||type==='fleet'||type==='routes'||type==='company'){
        updateModelTag();
      }
    });
  };

  /* Enter 快捷键：Ctrl+J 打开/收起副驾 */
  document.addEventListener('keydown',function(e){
    if(e.ctrlKey&&e.key.toLowerCase()==='j'){
      var game=document.getElementById('screen-game');
      if(game&&!game.classList.contains('hidden')){ e.preventDefault(); togglePanel(); }
    }
  });

  window.AI=AI;
})();
