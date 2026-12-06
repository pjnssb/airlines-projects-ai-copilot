/* ============================================================
   工具函数
   ============================================================ */
(function(){
  var U = {};

  U.$ = function(sel,root){return (root||document).querySelector(sel);};
  U.$$ = function(sel,root){return Array.prototype.slice.call((root||document).querySelectorAll(sel));};
  U.el = function(tag,cls,html){
    var e=document.createElement(tag);
    if(cls) e.className=cls;
    if(html!=null) e.innerHTML=html;
    return e;
  };
  U.esc = function(s){
    return String(s==null?'':s).replace(/[&<>"']/g,function(c){
      return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];
    });
  };
  U.clamp = function(v,a,b){return v<a?a:(v>b?b:v);};
  /* 机场显示名：机场名已经以城市名开头时不再重复拼城市（香港 香港国际 → 香港国际） */
  U.apName = function(a){
    var n=(a&&a.name)||'',c=(a&&a.city)||'';
    if(!c) return n;
    if(n.indexOf(c)===0) return n;
    return c+' '+n;
  };
  /* 航线端显示名：同城只有一个机场就用城市名，同城多机场补上机场名（东京羽田 / 大阪关西），
     否则「东京 ⇄ 大阪」会出现两条一模一样的航线，只有小字代码不同 */
  U.apLabel = function(a){
    if(!a) return '';
    var c=a.city||'', n=a.name||'';
    if(!n) return c;
    var grp=(window.AP_CITY_GROUP||{})[c];
    if(!grp||grp.length<2) return c;
    var s=n.indexOf(c)===0?n.slice(c.length):n;
    var t=s.replace(/(国际机场|国际空港|机场|空港|国际)$/,'');
    if(!t) return c;
    return c+t;
  };
  U.lerp = function(a,b,t){return a+(b-a)*t;};
  U.round = function(v,n){var p=Math.pow(10,n||0);return Math.round(v*p)/p;};

  /* ---- 金额 ---- */
  U.money = function(v,opt){
    if(v==null||isNaN(v)) return '¥—';
    var neg = v<0, a=Math.abs(v), s;
    if(a>=1e8) s=(a/1e8).toFixed(a>=1e9?1:2)+'亿';
    else if(a>=1e4) s=Math.round(a/1e4).toLocaleString('en-US')+'万';
    else s=Math.round(a).toLocaleString('en-US');
    return (neg?'-¥':'¥')+s;
  };
  U.money2 = function(v){ // 更精细：¥12,345,678
    if(v==null||isNaN(v)) return '¥—';
    var neg=v<0;
    return (neg?'-¥':'¥')+Math.round(Math.abs(v)).toLocaleString('en-US');
  };
  U.pct = function(v,n){return (v*100).toFixed(n==null?0:n)+'%';};

  /* ---- 日期：第 1 天 = 2026-03-02 ---- */
  var START = new Date(Date.UTC(2026,2,2));
  var MONTHS=['1月','2月','3月','4月','5月','6月','7月','8月','9月','10月','11月','12月'];
  U.dateOf = function(day,hour){
    var d=new Date(START.getTime()+ (Math.floor(day)-1)*86400000);
    return {y:d.getUTCFullYear(),m:d.getUTCMonth(),d:d.getUTCDate(),hour:Math.floor(hour||0)};
  };
  U.dateStr = function(day,hour){
    var o=U.dateOf(day,hour);
    return o.y+'年'+MONTHS[o.m]+o.d+'日';
  };
  U.timeStr = function(day,hour){
    var o=U.dateOf(day,hour);
    var hh=String(o.hour).padStart(2,'0');
    return MONTHS[o.m]+o.d+'日 '+hh+':00';
  };
  U.clockStr = function(hour){
    var hh=Math.floor(hour)%24, mm=Math.floor((hour%1)*60);
    return String(hh).padStart(2,'0')+':'+String(mm).padStart(2,'0');
  };
  /* v5.0.0（#57）：顶栏与存档列表用「年月日 时:分」，不再写「第 N 天」 */
  U.dateFull = function(day,hour){
    return U.dateStr(day,hour)+' '+U.clockStr(hour||0);
  };
  U.yearOf = function(day){ return U.dateOf(day).y; };

  /* ---- 地理 ---- */
  var R = 6371;
  U.dist = function(a,b){
    var toR=Math.PI/180;
    var dLat=(b.lat-a.lat)*toR, dLon=(b.lon-a.lon)*toR;
    var la1=a.lat*toR, la2=b.lat*toR;
    var h=Math.sin(dLat/2)*Math.sin(dLat/2)+Math.cos(la1)*Math.cos(la2)*Math.sin(dLon/2)*Math.sin(dLon/2);
    return Math.round(2*R*Math.asin(Math.sqrt(h)));
  };
  U.projX = function(lon){return (lon+180)/360*1000;};
  U.projY = function(lat){return (84-Math.max(-58,Math.min(84,lat)))/142*500;};
  U.pt = function(ap){return {x:U.projX(ap.lon),y:U.projY(ap.lat)};};
  U.bearing = function(a,b){
    var p1=U.pt(a),p2=U.pt(b);
    return Math.atan2(p2.y-p1.y,p2.x-p1.x)*180/Math.PI;
  };

  /* ---- 随机 ---- */
  U.hash = function(str){
    var h=2166136261;
    for(var i=0;i<str.length;i++){h^=str.charCodeAt(i);h=Math.imul(h,16777619);}
    return h>>>0;
  };
  U.rng = function(seed){
    var a = typeof seed==='string'?U.hash(seed):(seed>>>0);
    return function(){
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  };
  U.pick = function(arr,rnd){return arr[Math.floor((rnd?rnd():Math.random())*arr.length)];};
  U.rand = function(a,b){return a+Math.random()*(b-a);};
  U.rint = function(a,b){return Math.floor(a+Math.random()*(b-a+1));};

  /* ---- 颜色 ---- */
  /* 存档里颜色字段被写坏（数字 / null / 空串）时不能让整页渲染崩掉，
     统一退到一个中性灰，页面照常显示，玩家还能进涂装页改回来。 */
  U.HEX_FALLBACK = '#808080';
  U.isHex = function(v){
    return typeof v === 'string' && /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(v);
  };
  U.shade = function(hex,amt){
    if(!U.isHex(hex)) hex=U.HEX_FALLBACK;
    var c=hex.replace('#','');
    if(c.length===3) c=c.split('').map(function(x){return x+x;}).join('');
    var n=parseInt(c,16);
    var r=(n>>16)+amt, g=(n>>8&255)+amt, b=(n&255)+amt;
    r=U.clamp(r,0,255);g=U.clamp(g,0,255);b=U.clamp(b,0,255);
    return '#'+((1<<24)+(r<<16)+(g<<8)+b).toString(16).slice(1);
  };
  U.lum = function(hex){
    if(!U.isHex(hex)) hex=U.HEX_FALLBACK;
    var c=hex.replace('#','');
    if(c.length===3) c=c.split('').map(function(x){return x+x;}).join('');
    var n=parseInt(c,16), r=n>>16, g=n>>8&255, b=n&255;
    return (0.299*r+0.587*g+0.114*b)/255;
  };
  U.contrast = function(bg){return U.lum(bg)>0.62?'#12202C':'#FFFFFF';};

  /* ---- 存储 ---- */
  U.store = {
    get:function(k,def){
      try{var v=localStorage.getItem('ap_'+k);return v==null?def:JSON.parse(v);}catch(e){return def;}
    },
    set:function(k,v){
      try{localStorage.setItem('ap_'+k,JSON.stringify(v));return true;}catch(e){return false;}
    },
    del:function(k){try{localStorage.removeItem('ap_'+k);}catch(e){}}
  };

  window.U = U;
})();
