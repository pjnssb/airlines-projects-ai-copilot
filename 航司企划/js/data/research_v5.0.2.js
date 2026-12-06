/* ============================================================
   研究树与彩绘方案（v3.1.0）
   ------------------------------------------------------------
   研究点来源：在各基地机场建设「研究室」，按天产出；升级提高日产。
   研究点的用途只有一个：解锁扩展功能与经营加成。
   所有效果都通过 Research.has(id) 读取，不直接散落在经济模型里。
   ============================================================ */
window.RESEARCH = [
  /* ---- 模块解锁（决定能不能买、能不能开） ---- */
  { id:'cargo', cat:'module', name:'货运运营', cost:90, req:[],
    icon:'box', tone:'amber',
    desc:'解锁货运航线与货机采购。货运航线与客运航线互不占用同一对机场的航权。',
    eff:{ cargo:1 } },
  { id:'wide', cat:'module', name:'宽体运营', cost:140, req:[],
    icon:'wide', tone:'blue',
    desc:'解锁宽体、巨无霸与超音速机型的引进。没有这项资质，只能飞窄体与支线。',
    eff:{ wide:1 } },
  { id:'paint', cat:'module', name:'彩绘工坊', cost:45, req:[],
    icon:'brush', tone:'violet',
    desc:'解锁彩绘设计室的大部分方案。彩绘按单机喷涂，不影响全机队标准涂装。',
    eff:{ paint:1 } },

  /* ---- 经营加成 ---- */
  { id:'yield', cat:'econ', name:'收益管理', cost:70, req:[],
    icon:'chart', tone:'teal',
    desc:'收益管理系统上线：所有客运与货运航线收入 +3%。',
    eff:{ rev:0.03 } },
  { id:'fuel', cat:'econ', name:'节油改装', cost:80, req:[],
    icon:'drop', tone:'teal',
    desc:'翼梢小翼优化与单发滑行程序：燃油成本 −5%。',
    eff:{ fuel:-0.05 } },
  { id:'slot', cat:'econ', name:'时刻议价', cost:75, req:[],
    icon:'clock', tone:'slate',
    desc:'与机场集团签长期协议：航权许可费与时刻价格 −12%。',
    eff:{ slot:-0.12 } },
  { id:'cabin', cat:'econ', name:'客舱供应链', cost:65, req:[],
    icon:'seat', tone:'slate',
    desc:'内饰与餐食集中采购：服务设施升级费用 −15%。',
    eff:{ svc:-0.15 } },

  /* ---- 技术 / 运维 ---- */
  { id:'maint', cat:'tech', name:'预测性维修', cost:60, req:[],
    icon:'wrench', tone:'amber',
    desc:'机载传感器提前预警：检修费 −15%，机况损耗 −10%。',
    eff:{ maint:-0.15, wear:-0.10 } },
  { id:'flow', cat:'tech', name:'智能排班', cost:120, req:['maint'],
    icon:'flow', tone:'blue',
    desc:'机组与机位协同排班：过站周转时间 −8%，同样一天能多飞一点。',
    eff:{ turn:-0.08 } },
  { id:'lab', cat:'tech', name:'科研体系', cost:110, req:[],
    icon:'flask', tone:'violet',
    desc:'把研究室升级为科研中心：所有研究室的研究点产出 +30%。',
    eff:{ rp:0.30 } },
  { id:'cargo2', cat:'tech', name:'冷链与特种货', cost:130, req:['cargo'],
    icon:'snow', tone:'ice',
    desc:'温控集装箱与特种货资质：货运收入 +8%。',
    eff:{ cargoRev:0.08 } },
  { id:'hq', cat:'tech', name:'集团管控', cost:160, req:['lab'],
    icon:'group', tone:'gold',
    desc:'子公司共享财务、机务与销售中台：子公司人员与管理开支 −30%。',
    eff:{ subCost:-0.30 } }
];

window.RESEARCH_BY_ID = {};
window.RESEARCH.forEach(function(r){ window.RESEARCH_BY_ID[r.id]=r; });

window.RESEARCH_CAT = [
  {k:'module', n:'扩展模块', d:'解锁新的玩法与机型类别'},
  {k:'econ', n:'经营效率', d:'直接改善收入与成本'},
  {k:'tech', n:'技术研发', d:'运维、科研与集团能力'}
];

/* ============================================================
   彩绘方案（单机喷涂）
   unlock: start 初始可用 / research 需彩绘工坊 / pass 需通行证奖励
   price: 单机喷涂费用（元）
   ============================================================ */
window.PAINTS = [
  { id:'ribbon', name:'晨光缎带', unlock:'start', price:1200000, tone:['#DFA23C','#C0453C'],
    desc:'机腹一抹暖金缎带，从机头一直飘到尾翼。' },
  { id:'wave', name:'碧海白浪', unlock:'start', price:1200000, tone:['#1D6FA8','#8FD3E8'],
    desc:'三层海浪叠在机身后段，适合海岛基地。' },
  { id:'star', name:'星河', unlock:'research', price:2400000, tone:['#2B2F6B','#9FB4FF'],
    desc:'深蓝底上的星点与银河，夜航时最上镜。' },
  { id:'gold', name:'鎏金纹', unlock:'research', price:2600000, tone:['#B08A48','#F2D79B'],
    desc:'机头与尾翼缠绕金色卷草纹，一眼贵气。' },
  { id:'carbon', name:'碳纤', unlock:'research', price:2000000, tone:['#2B3036','#6C757D'],
    desc:'斜向碳纤维织纹，工程感拉满。' },
  { id:'sakura', name:'樱吹雪', unlock:'pass', price:3200000, tone:['#EFC9D4','#C0453C'],
    desc:'花瓣沿机身向后飘散，通行证限定。' },
  { id:'sunset', name:'赤道落日', unlock:'pass', price:3200000, tone:['#E08A3C','#7B2F5E'],
    desc:'一轮落日压在腰线上，通行证限定。' },
  { id:'aurora', name:'极光', unlock:'pass', price:3600000, tone:['#26C6C0','#7B4B8F'],
    desc:'极光带在机身上流动，通行证限定。' }
];
window.PAINT_BY_ID = {};
window.PAINTS.forEach(function(p){ window.PAINT_BY_ID[p.id]=p; });
