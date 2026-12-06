/* ============================================================
   世界：航线需求模型  v3.1.0
   —— 客运 / 货运两套需求：货运按货邮吞吐单独估算，
      与客运航线互不占用同一对机场的航权（可以同时存在）
   —— 国内/国际按「中国关境」判定：内地与港澳台之间算国内航线
   ============================================================ */
(function(){
  /* 是否同属中国关境（内地 + 港澳台） */
  function sameCustoms(A,B){
    return !!(A && B && A.cn && B.cn);
  }
  function isIntl(A,B){
    return !sameCustoms(A,B);
  }

  function routeDemand(A,B){
    var dist=U.dist(A,B);
    var w=Math.sqrt(Math.max(1,A.pax))*Math.sqrt(Math.max(1,B.pax));
    var decay=Math.exp(-dist/9000)+0.05;
    var d=12*w*decay;
    if(dist<500) d*=1.18;
    else if(dist<900) d*=1.06;

    var intl=isIntl(A,B);
    if(intl) d*=0.92;                       /* 国际航线客流略低 */

    /* 同一城市多机场：分流，避免 PVG+SHA 双重叠加 */
    if(A.city===B.city) d*=0.34;

    return {demand:Math.max(24,Math.round(d)),intl:intl,dist:dist};
  }

  /* 货运需求（吨/天）：跟机场规模走，但对距离不敏感——
     货走干线、客走支线，这是航空货运的基本盘。 */
  function cargoDemand(A,B){
    var p=routeDemand(A,B);
    var w=Math.sqrt(Math.max(1,A.pax)*Math.max(1,B.pax));
    /* v4.0.4：原来 0.95 的系数把需求压得太小 —— 成都-北京一天只有 70 吨，
       777F 满载 102 吨两班都装不满，飞一趟亏一趟。真实干线货邮量
       是国内航线的 2~3 倍，这里按 1.16 放量，让宽体货机能吃到货。 */
    var tons=w*1.16*(Math.exp(-p.dist/13000)+0.10);
    if(p.dist<900) tons*=1.22;             /* 短途陆运替代弱，货反而密 */
    if(isIntl(A,B)) tons*=1.18;            /* 跨境货邮单价高、量也不小 */
    if(A.city===B.city) tons*=0.30;
    /* 下限 40 吨/天：小机场也有快递与中转货，避免「开一条亏一条」 */
    return {demand:Math.max(40,Math.round(tons)),intl:p.intl,dist:p.dist};
  }

  window.World = {
    routeDemand:routeDemand, cargoDemand:cargoDemand,
    isIntl:isIntl, sameCustoms:sameCustoms
  };
})();
