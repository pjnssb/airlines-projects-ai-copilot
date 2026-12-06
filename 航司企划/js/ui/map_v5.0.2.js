/* ============================================================
   世界地图视图  v2b
   - 卫星底图：纬度带基色 + 区域气候标定 + 高度场光影，1800×900
   - 机场全量常显（338 座），圆点按屏幕像素定尺寸，命中给足 24px 容差
   - 点选：像素距离 + 航线 DOM 命中区，相近机场弹候选菜单
   - 左侧：按七大地理分区选机场的停靠栏
   - 点航线 → 右侧 Flightradar24 风格航线数据卡
   ============================================================ */
(function(){
  var svg,root,elLand,elGrid,elRoutes,elAirports,elPlanes,elOthers,hoverEl,tickerEl;
  var view={x:0,y:0,k:1};
  var filter='all';
  var showPlanes=U.store.get('showPlanes',true)!==false;
  var showOthers=U.store.get('showOthers',true)!==false;
  var dirty=true, planesTimer=null;
  var onAirport=null, onRoute=null, onPlane=null;
  var selectedAp=null, selectedRoute=null;
  var W=1000,H=500;
  var planeEls={}, builtK=0;

  /* 可视机场的屏幕坐标缓存，供命中判定使用 */
  var visAps=[];
  var hintText='', hintUntil=0;

  function G(){return State.G;}
  function n2(v){return Math.round(v*100)/100;}

  var inited=false;
  function init(){
    svg=document.getElementById('map-svg');
    root=document.getElementById('map-root');
    elLand=document.getElementById('layer-land');
    elGrid=document.getElementById('layer-grid');
    elRoutes=document.getElementById('layer-routes');
    elOthers=document.getElementById('layer-others');
    elAirports=document.getElementById('layer-airports');
    elPlanes=document.getElementById('layer-planes');
    hoverEl=document.getElementById('map-hover');
    tickerEl=document.getElementById('map-ticker');

    if(inited){ buildDock(); refresh(); return; }   // 二次进入只刷新，避免重复绑事件
    inited=true;

    syncAspect();
    drawBase();
    drawGrid();
    bindPanZoom();
    bindPick();
    buildDock();

    var btnOthers=document.getElementById('toggle-others');
    if(btnOthers){
      btnOthers.onclick=toggleOthers;
      btnOthers.classList.toggle('off',!showOthers);
      btnOthers.setAttribute('aria-pressed',showOthers?'true':'false');
    }
    applyTransform();
    startAnim();
    /* 首次初始化必须自己画一遍：以前只在这里绑事件，航线要等下一次
       routes/refesh 事件才会出现 —— 读档进来（已经有航线、又不会立刻触发事件）
       的玩家看到的就是"地图上没有我的航线"。 */
    if(G()) refresh();

    /* 窗口尺寸变了 => 1 个 viewBox 单位对应的屏幕像素变了，点的大小要重算 */
    var rz=null, lastW=0;
    window.addEventListener('resize',function(){
      var w=svg.getBoundingClientRect().width;
      if(Math.abs(w-lastW)<2) return;
      lastW=w;
      clearTimeout(rz);
      rz=setTimeout(function(){ syncAspect(); if(G()) drawAirports(); },140);
    });
  }

  /* ================= 卫星底图 ================= */
  var PX_LON=1000/360, PX_LAT=500/142;

  function ihash(x,y){
    var h=x*374761393+y*668265263;
    h=(h^(h>>13))*1274126177;
    return ((h^(h>>16))>>>0)/4294967295;
  }
  function vnoise(x,y){
    var xi=Math.floor(x), yi=Math.floor(y), xf=x-xi, yf=y-yi;
    var u=xf*xf*(3-2*xf), v=yf*yf*(3-2*yf);
    var a=ihash(xi,yi), b=ihash(xi+1,yi), c=ihash(xi,yi+1), d=ihash(xi+1,yi+1);
    return a+(b-a)*u+(c-a)*v+(a-b-c+d)*u*v;
  }
  var ROT=[[0.86,0.51],[-0.60,0.80],[0.20,0.98],[-0.97,-0.24],[0.62,-0.78]];
  function fbm(x,y,oct){
    var s=0,amp=0.5,f=1;
    for(var i=0;i<oct;i++){
      var r=ROT[i%ROT.length];
      s+=amp*vnoise((x*r[0]-y*r[1])*f+7.1*i,(x*r[1]+y*r[0])*f+3.7*i);
      f*=2.07; amp*=0.5;
    }
    return s;
  }
  function hex2rgb(h){ return [parseInt(h.substr(1,2),16),parseInt(h.substr(3,2),16),parseInt(h.substr(5,2),16)]; }

  /* 纬度带基色：先给地球一条"自然植被梯度"，再让区域气候去改它。
     原来只有区域色、没有纬度梯度，所以整块大陆容易糊成一片绿。 */
  var BANDS=[
    [92,[238,242,244]],[76,[232,236,237]],[68,[176,182,174]],
    [60,[86,108,84]],[52,[78,98,76]],[44,[96,112,74]],
    [37,[128,132,86]],[30,[172,156,112]],[23,[200,180,128]],
    [16,[168,152,104]],[9,[104,116,66]],[2,[58,92,52]],
    [-6,[56,94,52]],[-14,[128,128,80]],[-24,[164,148,102]],
    [-33,[150,142,100]],[-42,[104,116,78]],[-52,[92,110,88]],
    [-62,[170,180,178]],[-92,[236,240,242]]
  ];
  function bandColor(lat){
    for(var i=0;i<BANDS.length-1;i++){
      var a=BANDS[i], b=BANDS[i+1];
      if(lat<=a[0]&&lat>=b[0]){
        var t=(a[0]-lat)/(a[0]-b[0]||1);
        t=t*t*(3-2*t);
        return [a[1][0]+(b[1][0]-a[1][0])*t,
                a[1][1]+(b[1][1]-a[1][1])*t,
                a[1][2]+(b[1][2]-a[1][2])*t];
      }
    }
    return [120,130,110];
  }

  var BIOMES=[
    [8,22,22,9,'#C9AE80',1.0],      // 撒哈拉
    [46,22,9,7,'#C4A87E',1.0],      // 阿拉伯
    [56,31,9,5,'#A3916E',.95],      // 伊朗高原
    [82,39,7,3.4,'#D2B98A',1.0],    // 塔克拉玛干
    [104,43,10,4,'#C0AE86',.95],    // 戈壁
    [100,47,12,5,'#8E8E60',.9],     // 蒙古草原
    [88,33,15,5,'#8E7F68',1.0],     // 青藏高原
    [85,28.8,9,1.4,'#EDF2F1',.95],  // 喜马拉雅雪线
    [80,42.4,10,1.3,'#B6AA96',.9],  // 天山
    [88,36,9,1.2,'#A39788',.85],    // 昆仑
    [116,35,6,4,'#71804E',.95],     // 华北平原
    [112,30,7,3,'#5F7849',.9],      // 长江中下游
    [110,23,7,3,'#4F6F41',.9],      // 华南
    [128,47,7,5,'#35522F',1.0],     // 东北林区
    [100,60,55,9,'#2B4437',1.0],    // 西伯利亚针叶林
    [107,4,11,7,'#22502E',1.0],     // 东南亚雨林
    [78,19,8,6,'#8C7C50',.95],      // 印度德干
    [12,48,16,5.5,'#5E6D46',.9],    // 欧洲
    [20,62,11,4,'#2F4A3C',1.0],     // 北欧
    [-62,-4,16,8,'#1D4A29',1.0],    // 亚马逊
    [20,0,12,7,'#1E5030',1.0],      // 刚果
    [134,-25,14,8,'#BB9264',1.0],   // 澳洲内陆
    [140,-14,9,3.5,'#6E7C46',.9],   // 澳洲北部
    [-100,40,12,6,'#7D7C4F',.9],    // 北美大平原
    [-110,42,3.4,9,'#857A6A',.95],  // 落基山
    [-42,72,11,6,'#DEE5E7',1.0],    // 格陵兰冰盖
    [-150,63,8,5,'#C9D4D2',.8],     // 阿拉斯加
    [-100,57,26,9,'#3A5340',.95],   // 加拿大地盾
    [9,46,4.5,1.3,'#C9C6B9',.7],    // 阿尔卑斯
    [-70,-20,2,9,'#80725E',.95],    // 安第斯
    [138,36,2,5,'#3E5C3F',.9],      // 日本列岛
    [100,25,14,5,'#5A6B44',.7]      // 云贵高原
  ];
  function iceMix(lat){ return Math.max(0,(Math.abs(lat)-56)/28); }

  /* 纹理分辨率按屏幕挑：手机 1100×550 已经够（1 个 viewBox 单位 ≈ 1.1 texel），
     桌面才用 1800×900。原来不分设备一律 1800×900，手机要算 162 万像素。 */
  function pickRes(){
    var w=window.innerWidth||1200;
    /* 窄屏 900×450：手机宽度 390×2dpr=780，900 已经够看，
       比 1100 少 33% 像素——卫星图是整张 SVG 里最大的栅格化对象，
       缩小它对拖动/缩放的帧率提升最直接。 */
    if(w<760) return [900,450];
    if(w<1280) return [1400,700];
    return [1800,900];
  }
  var SAT_KEY='ap_sat_t2';
  var RS=pickRes();
  var TW=RS[0], TH=RS[1];
  SAT_KEY+='_'+TW;   /* 分辨率也进缓存键：窄屏缓存不能拿去糊在宽屏上 */

  function buildSat(){
    var t0=(window.performance&&performance.now)?performance.now():Date.now();
    var cv=document.createElement('canvas');
    cv.width=TW; cv.height=TH;
    var ctx=cv.getContext('2d');

    /* 1) 陆地掩膜 */
    var mc=document.createElement('canvas'); mc.width=TW; mc.height=TH;
    var mx=mc.getContext('2d');
    mx.setTransform(TW/1000,0,0,TH/500,0,0);
    mx.fillStyle='#fff';
    mx.fill(new Path2D(WORLD_PATH));
    var md=mx.getImageData(0,0,TW,TH).data;

    var N=TW*TH;
    var mask=new Float32Array(N);
    for(var i=0;i<N;i++) mask[i]=md[i*4+3]/255;

    /* 2) 高度场：噪声是全流程最贵的一步（每像素 12 次 vnoise），
       改为半分辨率计算 + 双线性采样，噪声开销直接降到 1/4。
       山体光影看的是低频起伏，半分辨率肉眼看不出差别。 */
    var HW=TW>>1, HH=TH>>1;
    var hgtH=new Float32Array(HW*HH);
    for(var hy0=0;hy0<HH;hy0++){
      var blat=84-((hy0+0.5)*2)/TH*142;
      var hrow=hy0*HW;
      for(var hx0=0;hx0<HW;hx0++){
        var blon=((hx0+0.5)*2)/TW*360-180;
        var e0=fbm(blon*0.055+13.7,blat*0.070+7.3,5);
        var d0=fbm(blon*0.55+3.1,blat*0.55+9.4,3);
        var f0=fbm(blon*2.4+21.5,blat*2.4+5.2,2);
        var g0=fbm(blon*6.1+41.2,blat*6.1+17.6,2);
        hgtH[hrow+hx0]=e0*0.56+d0*0.24+f0*0.13+g0*0.07;
      }
    }
    function hAt(px,py){
      var fx=px*0.5, fy=py*0.5;
      var x0=fx|0, y0=fy|0, tx=fx-x0, ty=fy-y0;
      var x1=x0<HW-1?x0+1:x0, y1=y0<HH-1?y0+1:y0;
      var a=hgtH[y0*HW+x0], b=hgtH[y0*HW+x1], c=hgtH[y1*HW+x0], d=hgtH[y1*HW+x1];
      return a+(b-a)*tx+(c-a)*ty+(a-b-c+d)*tx*ty;
    }

    /* 3) 近岸距离场 */
    function boxBlur(src,rad){
      var out=new Float32Array(N), tmp=new Float32Array(N), d=rad*2+1;
      for(var y0=0;y0<TH;y0++){
        var r0=y0*TW, sum=0;
        for(var x0=-rad;x0<=rad;x0++) sum+=src[r0+Math.min(TW-1,Math.max(0,x0))];
        for(var x1=0;x1<TW;x1++){
          tmp[r0+x1]=sum/d;
          sum-=src[r0+Math.min(TW-1,Math.max(0,x1-rad))];
          sum+=src[r0+Math.min(TW-1,Math.max(0,x1+rad+1))];
        }
      }
      for(var x2=0;x2<TW;x2++){
        var sum2=0;
        for(var y1=-rad;y1<=rad;y1++) sum2+=tmp[Math.min(TH-1,Math.max(0,y1))*TW+x2];
        for(var y2=0;y2<TH;y2++){
          out[y2*TW+x2]=sum2/d;
          sum2-=tmp[Math.min(TH-1,Math.max(0,y2-rad))*TW+x2];
          sum2+=tmp[Math.min(TH-1,Math.max(0,y2+rad+1))*TW+x2];
        }
      }
      return out;
    }
    var shNear=boxBlur(boxBlur(mask,8),8);
    var shFar=boxBlur(mask,26);

    /* 4) 低分辨率气候带取色 + 双线性插值 */
    var CW=180, CH=90, bc=new Float32Array(CW*CH*3);
    for(var cy=0;cy<CH;cy++){
      var blat=84-((cy+0.5)/CH)*142;
      var band=bandColor(blat);
      for(var cx=0;cx<CW;cx++){
        var blon=((cx+0.5)/CW)*360-180;
        var ar=0,ag=0,ab=0,wsum=0;
        for(var k=0;k<BIOMES.length;k++){
          var B=BIOMES[k];
          var dx=(blon-B[0])/B[2], dy=(blat-B[1])/B[3];
          var t=dx*dx+dy*dy;
          if(t>3.4) continue;
          var w=Math.exp(-1.7*t)*B[5];
          var c=hex2rgb(B[4]);
          ar+=c[0]*w; ag+=c[1]*w; ab+=c[2]*w; wsum+=w;
        }
        var o=(cy*CW+cx)*3;
        if(wsum<0.001){
          bc[o]=band[0]; bc[o+1]=band[1]; bc[o+2]=band[2];
        } else {
          /* 纬度带打底，区域气候调制，最多占七成 */
          var f2=Math.min(0.70,wsum*0.42);
          bc[o]  =band[0]*(1-f2)+(ar/wsum)*f2;
          bc[o+1]=band[1]*(1-f2)+(ag/wsum)*f2;
          bc[o+2]=band[2]*(1-f2)+(ab/wsum)*f2;
        }
      }
    }

    /* 5) 逐像素着色 */
    var img=ctx.createImageData(TW,TH), px=img.data;
    var sx=(CW-1)/TW, sy=(CH-1)/TH;
    for(var py=0;py<TH;py++){
      var fy=py*sy, cy0=fy|0, cy1=Math.min(CH-1,cy0+1), ty=fy-cy0;
      var lat2=84-(py+0.5)/TH*142, ice=iceMix(lat2);
      var rowP=py*TW;
      for(var px2=0;px2<TW;px2++){
        var idx=rowP+px2;
        var m=mask[idx];
        var h=hAt(px2,py);

        /* 山体光影：西北向光 + 坡度增强 */
        var hx=hAt(px2<TW-1?px2+1:px2,py)-hAt(px2>0?px2-1:px2,py);
        var hy=hAt(px2,py<TH-1?py+1:py)-hAt(px2,py>0?py-1:py);
        var lx=-hx*30, ly=-hy*30;
        var ll=Math.sqrt(lx*lx+ly*ly+1);
        var light=(lx*0.52+ly*0.58+1)/ll;
        var slope=Math.min(1,Math.sqrt(hx*hx+hy*hy)*14);

        /* 群系色（双线性） */
        var fx=px2*sx, cx0=fx|0, cx1=Math.min(CW-1,cx0+1), tx=fx-cx0;
        var o00=(cy0*CW+cx0)*3, o10=(cy0*CW+cx1)*3, o01=(cy1*CW+cx0)*3, o11=(cy1*CW+cx1)*3;
        var w00=(1-tx)*(1-ty), w10=tx*(1-ty), w01=(1-tx)*ty, w11=tx*ty;
        var lr=bc[o00]*w00+bc[o10]*w10+bc[o01]*w01+bc[o11]*w11;
        var lg=bc[o00+1]*w00+bc[o10+1]*w10+bc[o01+1]*w01+bc[o11+1]*w11;
        var lb=bc[o00+2]*w00+bc[o10+2]*w10+bc[o01+2]*w01+bc[o11+2]*w11;

        /* 去饱和一点，避免荧光绿 */
        var lum0=lr*0.30+lg*0.59+lb*0.11;
        lr=lr*0.84+lum0*0.16; lg=lg*0.84+lum0*0.16; lb=lb*0.84+lum0*0.16;

        /* 起伏与光照明暗 */
        var fleck=(h-0.5)*0.36+(light-1)*0.50;
        var mul=0.97+fleck;
        lr*=mul; lg*=mul; lb*=mul;

        /* 高处偏岩石灰 */
        var rock=Math.max(0,(h-0.655)/0.30)*0.40;
        lr=lr+(150-lr)*rock; lg=lg+(146-lg)*rock; lb=lb+(138-lb)*rock;

        /* 雪线 */
        var snow=Math.max(0,(h-0.60)/0.32)*0.66;
        var snow2=Math.min(1,ice*1.15)*0.92;
        var sn=Math.min(1,snow+snow2);
        lr=lr+(238-lr)*sn; lg=lg+(242-lg)*sn; lb=lb+(244-lb)*sn;

        /* 海洋：浅架 → 深海四段 */
        var shelfN=Math.min(1,shNear[idx]*1.45);
        var shelfF=Math.min(1,shFar[idx]*1.15);
        var dep=(1-shelfN);
        var polar=Math.max(0,(Math.abs(lat2)-62)/22)*0.55;
        var or_=8+20*shelfN+18*shelfF+h*14+polar*44;
        var og=28+66*shelfN+22*shelfF+h*12+polar*56;
        var ob=44+82*shelfN+18*shelfF+h*10+polar*62;
        /* 深海压暗，让大陆架有一条清楚的亮边 */
        or_-=dep*3; og-=dep*10; ob-=dep*12;

        var t2=Math.min(1,Math.max(0,(m-0.30)/0.34));
        var o=idx*4;
        px[o]  =or_+(lr-or_)*t2;
        px[o+1]=og+(lg-og)*t2;
        px[o+2]=ob+(lb-ob)*t2;
        px[o+3]=255;
      }
    }
    ctx.putImageData(img,0,0);
    var ms=((window.performance&&performance.now)?performance.now():Date.now())-t0;
    try{ console.log('[map] satellite texture '+TW+'x'+TH+' in '+Math.round(ms)+'ms'); }catch(e){}
    return cv.toDataURL('image/jpeg',0.9);
  }

  /* ---------- 纹理缓存：算一次就够，之后直接从 IndexedDB 取 ---------- */
  var CDB='ap_tex_v1', CSTORE='kv', _cdb=null;
  function cacheOpen(){
    if(_cdb) return _cdb;
    if(!window.indexedDB) return Promise.reject(new Error('no-idb'));
    _cdb=new Promise(function(res,rej){
      var r;
      try{ r=indexedDB.open(CDB,1); }catch(e){ rej(e); return; }
      r.onupgradeneeded=function(){
        if(!r.result.objectStoreNames.contains(CSTORE)) r.result.createObjectStore(CSTORE);
      };
      r.onsuccess=function(){ res(r.result); };
      r.onerror=function(){ rej(r.error||new Error('idb-error')); };
    });
    return _cdb;
  }
  function texGet(k){
    return cacheOpen().then(function(d){
      return new Promise(function(res){
        try{
          var q=d.transaction(CSTORE,'readonly').objectStore(CSTORE).get(k);
          q.onsuccess=function(){ res(q.result||null); };
          q.onerror=function(){ res(null); };
        }catch(e){ res(null); }
      });
    });
  }
  function texPut(k,v){
    cacheOpen().then(function(d){
      try{ d.transaction(CSTORE,'readwrite').objectStore(CSTORE).put(v,k); }catch(e){}
    }).catch(function(){});
  }

  var satUrl=null, warmP=null;
  function paintBase(){
    elLand.innerHTML=
      '<image x="0" y="0" width="1000" height="500" preserveAspectRatio="none" href="'+satUrl+'"/>'+
      /* 海岸线：外侧一圈暗描边 + 内侧亮描边，海岸立体感立刻出来 */
      '<path d="'+WORLD_PATH+'" fill="none" stroke="#04121B" stroke-width="0.9" opacity=".55" stroke-linejoin="round"/>'+
      '<path d="'+WORLD_PATH+'" fill="none" stroke="#CFE6E4" stroke-width="0.30" opacity=".34" stroke-linejoin="round"/>';
  }
  /* 纹理没就绪时的兜底：纯色陆地 + 海岸线。至少第一眼不是一块空白天。
     真正要做的是让"读档"别卡在这里 —— 见 warm()。 */
  function basePlaceholder(){
    elLand.innerHTML=
      '<rect x="0" y="0" width="1000" height="500" fill="#0A2233"/>'+
      '<path d="'+WORLD_PATH+'" fill="#47593F"/>'+
      '<path d="'+WORLD_PATH+'" fill="none" stroke="#04121B" stroke-width="0.9" opacity=".5" stroke-linejoin="round"/>'+
      '<path d="'+WORLD_PATH+'" fill="none" stroke="#CFE6E4" stroke-width="0.30" opacity=".3" stroke-linejoin="round"/>';
  }

  /* 保证纹理可用。命中缓存时几乎不花时间；没缓存才现算（放在加载页背后算，
     玩家看到的是"正在铺设跑道"，而不是卡住不动的画面）。 */
  function warm(){
    if(satUrl) return Promise.resolve();
    if(warmP) return warmP;
    var t0=(window.performance&&performance.now)?performance.now():Date.now();
    function done(u){
      if(u){ satUrl=u; if(elLand) paintBase(); }
      try{
        window.__satMs=Math.round(((window.performance&&performance.now)?performance.now():Date.now())-t0);
        window.__satRes=TW+'x'+TH;
        console.log('[map] satellite texture '+TW+'x'+TH+' ready in '+window.__satMs+'ms'+(window.__satFromCache?' (cache)':''));
      }catch(e){}
    }
    function buildNow(){
      var u=null;
      try{ u=buildSat(); }catch(e){ console.warn('[map] buildSat failed',e); }
      if(u) texPut(SAT_KEY,u);
      done(u);
    }
    warmP=texGet(SAT_KEY).then(function(v){
      if(v&&v.length>2000){ window.__satFromCache=true; done(v); return; }
      buildNow();
    },function(){ buildNow(); });
    return warmP;
  }

  function drawBase(){
    if(satUrl){ paintBase(); return; }
    basePlaceholder();
    warm();          /* 不阻塞：算好了自己换上去 */
  }


  function drawGrid(){
    var s='';
    for(var lon=-180;lon<=180;lon+=30){
      var x=U.projX(lon);
      s+='<line x1="'+x+'" y1="0" x2="'+x+'" y2="'+H+'" stroke="#DCEBF2" stroke-width="0.25" opacity="'+(lon===0?0.14:0.045)+'"/>';
    }
    for(var lat=-60;lat<=90;lat+=30){
      var y=U.projY(lat);
      s+='<line x1="0" y1="'+y+'" x2="'+W+'" y2="'+y+'" stroke="#DCEBF2" stroke-width="0.25" opacity="'+(lat===0?0.14:0.045)+'"/>';
    }
    elGrid.innerHTML=s;
  }

  /* ================= 投影与弧线 ================= */
  function coords(A,B){
    var flip=false;
    if(A.c>B.c){ var tmp=A;A=B;B=tmp;flip=true; }
    var x1=U.projX(A.lon),y1=U.projY(A.lat);
    var x2=U.projX(B.lon),y2=U.projY(B.lat);
    var wrap=0;
    if(x2-x1>W/2){x2-=W;wrap=W;}
    else if(x1-x2>W/2){x2+=W;wrap=-W;}
    return {x1:x1,y1:y1,x2:x2,y2:y2,wrap:wrap,flip:flip};
  }
  function qcurve(c){
    var dx=c.x2-c.x1,dy=c.y2-c.y1,len=Math.sqrt(dx*dx+dy*dy)||1;
    var off=Math.min(46,len*0.16);
    var cx=(c.x1+c.x2)/2+dy/len*off;
    var cy=(c.y1+c.y2)/2-dx/len*off;
    return {cx:cx,cy:cy,d:'M'+c.x1.toFixed(1)+' '+c.y1.toFixed(1)+' Q'+cx.toFixed(1)+' '+cy.toFixed(1)+' '+c.x2.toFixed(1)+' '+c.y2.toFixed(1)};
  }
  function qpoint(c,q,t){
    var mt=1-t;
    return {
      x:mt*mt*c.x1+2*mt*t*q.cx+t*t*c.x2,
      y:mt*mt*c.y1+2*mt*t*q.cy+t*t*c.y2,
      ang:Math.atan2(2*mt*(q.cy-c.y1)+2*t*(c.y2-q.cy),2*mt*(q.cx-c.x1)+2*t*(c.x2-q.cx))*180/Math.PI
    };
  }

  /* ================= 静态层 ================= */
  /* 航线层也做签名缓存：一天一刷的时候绝大多数时候航线根本没变，
     没必要重新拼上百个 <path> 再让浏览器解析一遍 */
  var lastRouteSig='';
  function drawRoutes(){
    var g=G(); if(!g) return;
    /* 地图整体用 CSS scale 缩放，所以半径要用 /K 换回「屏幕像素」 */
    var K=Math.max(0.2,view.k*scl());
    var sig=filter+'|'+selectedRoute+'|'+g.routes.map(function(r){
      return r.id+':'+r.kind+':'+r.aircraft.length+':'+(r.via||'');
    }).join(',');
    if(sig===lastRouteSig){ drawOthers(); refreshViaRadii(K); return; }
    lastRouteSig=sig;
    var out='';
    g.routes.forEach(function(r){
      var A=AIRPORT_BY_CODE[r.from],B=AIRPORT_BY_CODE[r.to];
      if(!A||!B) return;
      var active=r.aircraft.length>0;
      if(filter==='active'&&!active) return;
      var on=(selectedRoute===r.id);
      /* 货运航线：琥珀色虚线，和白色实线的客运航线一眼分开 */
      var cargo=r.kind==='cargo';
      /* 手机屏幕小、底图又偏亮，线太细会直接看不见；窄屏统一加粗一档 */
      var boost=(window.innerWidth<760)?1.3:1;
      var w=(on?2.9:(cargo?(active?2.3:2.0):(active?2.3:1.9)))*boost;
      var col=on?'#F2C66D':(cargo?'#E3A857':'#FFFFFF');
      var dash=cargo?'6 4':(active?'':'5 4');
      var dashAttr=dash?' stroke-dasharray="'+dash+'"':'';
      /* 经停航线拆成两段画：A→V、V→B，视觉上能看出中途落了地 */
      var V=(r.via&&AIRPORT_BY_CODE[r.via])?AIRPORT_BY_CODE[r.via]:null;
      var segs=V?[[A,V],[V,B]]:[[A,B]];
      var first=true;
      segs.forEach(function(sg){
        var c=coords(sg[0],sg[1]),q=qcurve(c);
        for(var i=0;i<(c.wrap?2:1);i++){
          var tr=c.wrap?(' transform="translate('+(i?c.wrap:0)+',0)"'):'';
          out+='<g'+tr+'>'+
            /* 描边加厚一点：浅色陆地上白线如果没有深色包边，会和底图糊在一起 */
            '<path d="'+q.d+'" stroke="#04121B" stroke-width="'+(w+2.6)+'" fill="none" opacity=".58" stroke-linecap="round" vector-effect="non-scaling-stroke"'+dashAttr+'/>'+
            '<path d="'+q.d+'" class="route" stroke="'+col+'" stroke-width="'+w+'" opacity="'+(active?0.98:0.8)+'"'+dashAttr+' vector-effect="non-scaling-stroke"/>'+
            (first?'<path d="'+q.d+'" class="route-hit" data-rt="'+r.id+'"/></g>':'</g>');
        }
        first=false;
      });
      if(V){
        /* 经停点：半径必须按屏幕像素换算，否则放大后机场点在缩小、
           它却一直不变大，看起来「比所有机场都大一圈」（反馈 #71）。 */
        var vx=U.projX(V.lon), vy=U.projY(V.lat);
        var vpx=2.8*boost;
        out+='<circle class="via-dot" data-px="'+vpx+'" cx="'+vx.toFixed(1)+'" cy="'+vy.toFixed(1)+
          '" r="'+(vpx/K).toFixed(2)+'" fill="'+col+'" stroke="#04121B" stroke-width="'+(1.2/K).toFixed(2)+
          '" opacity=".95"/>';
      }
    });
    elRoutes.innerHTML=out;
    drawOthers();
  }

  /* 其他玩家的航线：细灰虚线，不画飞机，不参与命中 */
  function drawOthers(){
    if(!elOthers) return;
    if(!showOthers){ elOthers.innerHTML=''; return; }
    var list=(window.Profile&&Profile.otherRoutes)?Profile.otherRoutes():[];
    if(!list.length){ elOthers.innerHTML=''; return; }
    var out='';
    list.forEach(function(o){
      var A=AIRPORT_BY_CODE[o.from],B=AIRPORT_BY_CODE[o.to];
      if(!A||!B) return;
      var c=coords(A,B),q=qcurve(c);
      for(var i=0;i<(c.wrap?2:1);i++){
        var tr=c.wrap?(' transform="translate('+(i?c.wrap:0)+',0)"'):'';
        out+='<g'+tr+'><path class="route-other" d="'+q.d+'" fill="none" stroke="#AEBECB" '+
          'stroke-width="0.9" opacity=".30" stroke-dasharray="4 4" stroke-linecap="round" '+
          'vector-effect="non-scaling-stroke"/></g>';
      }
    });
    elOthers.innerHTML=out;
  }

  /* 1 个 viewBox 单位实际占多少屏幕像素：点的粗细按"屏幕像素"给，
     这样不管窗口多宽、缩放到几级，圆点看上去都一样大 */
  function scl(){
    if(!svg) return 1;
    /* 用 CTM 而不是 rect.width/1000：手机端用 slice 铺满时，缩放比由高度决定 */
    var m=svg.getScreenCTM?svg.getScreenCTM():null;
    if(m&&m.a) return Math.abs(m.a);
    var r=svg.getBoundingClientRect();
    return r.width>0?(r.width/1000):1;
  }

  /* 窄屏（手机竖屏）如果继续 meet，上下会各留一大条空白，地图只剩中间一条。
     这里按容器宽高比切换成 slice：地图铺满，左右裁切，配合拖动/缩放浏览。 */
  function syncAspect(){
    if(!svg) return;
    var box=document.getElementById('map-canvas');
    if(!box) return;
    var r=box.getBoundingClientRect();
    if(!r.height||!r.width) return;
    var ar=r.width/r.height;
    svg.setAttribute('preserveAspectRatio', ar<1.55?'xMidYMid slice':'xMidYMid meet');
  }

  /* 机场层更贵（338 座机场 ≈ 上千个节点）。缩放、选中、基地、画布宽度都没变时直接跳过，
     省掉每天刷新一次的无谓重建。 */
  var lastApSig='';
  /* 机场层的节点索引：缩放时只改半径，不重建 DOM */
  var apNodes=null;
  /* 经停点圆圈的半径同样与缩放无关，缩放时只改 r，不重建航线层 */
  function refreshViaRadii(K){
    if(!elRoutes) return;
    var vs=elRoutes.querySelectorAll('circle.via-dot');
    for(var i=0;i<vs.length;i++){
      var px=+vs[i].getAttribute('data-px')||2.8;
      vs[i].setAttribute('r',(px/K).toFixed(2));
      vs[i].setAttribute('stroke-width',(1.2/K).toFixed(2));
    }
  }
  function refreshApRadii(){
    var K0=Math.max(0.2,view.k*scl());
    refreshViaRadii(K0);
    if(!apNodes) return;
    var K=K0;
    for(var i=0;i<visAps.length;i++){
      var v=visAps[i], nd=apNodes[v.c]; if(!nd) continue;
      var rr=v.px/K;
      if(nd.dot){ nd.dot.setAttribute('r',rr); nd.dot.setAttribute('stroke-width',1.5/K); }
      if(nd.ring){ nd.ring.setAttribute('r',rr*1.55); nd.ring.setAttribute('stroke-width',1.1/K); }
      if(nd.halo) nd.halo.setAttribute('r',rr*2.1);
      if(nd.hq) nd.hq.setAttribute('r',rr*0.34);
    }
  }
  function buildApIndex(){
    apNodes={};
    var gs=elAirports.querySelectorAll('g.ap');
    for(var i=0;i<gs.length;i++){
      var gg=gs[i], c=gg.getAttribute('data-ap');
      var nd={g:gg,dot:null,ring:null,halo:null,hq:null}, kids=gg.children;
      for(var j=0;j<kids.length;j++){
        var cl=kids[j].getAttribute('class')||'';
        if(cl.indexOf('ap-halo')>=0) nd.halo=kids[j];
        else if(cl.indexOf('ap-ring')>=0) nd.ring=kids[j];
        else if(cl.indexOf('ap-dot')>=0) nd.dot=kids[j];
        else if(kids[j].tagName.toLowerCase()==='circle') nd.hq=kids[j];
      }
      apNodes[c]=nd;
    }
  }

  function drawAirports(){
    var g=G(); if(!g) return;
    /* v2b：所有机场常显，不再按缩放隐藏；缩放到一定级别才补标注 */
    var k=view.k, K=Math.max(0.2,k*scl());
    var showT2=K>1.02, showT3=K>2.2;
    var s='';
    var list=[];
    /* 基地标记要把所有公司的基地都算上，否则子公司的基地在地图上没有底纹 */
    var allBases={};
    if(window.Company&&window.State&&State.basesOf){
      Company.list().forEach(function(co){
        var b=State.basesOf(co.op)||{};
        Object.keys(b).forEach(function(k){allBases[k]=1;});
      });
    }else{
      allBases=g.bases||{};
    }
    var sig=showT2+'|'+showT3+'|'+selectedAp+'|'+g.airline.hq+'|'+Object.keys(allBases).sort().join(',');
    /* 关键：sig 里不再带 K。机场点的屏幕半径 = (px/K)*K，与缩放无关，
       所以缩放时只需要改各圆点的 r，不需要把整层 300+ 个节点重建一遍。
       以前每个滚轮事件都重建，单次要 170ms 左右，就是「缩放卡死」的来源。 */
    if(sig===lastApSig && apNodes){ refreshApRadii(); if(hoverAp) markHover(hoverAp); return; }
    lastApSig=sig;
    AIRPORTS.forEach(function(a){
      var isBase=!!allBases[a.c];
      var isHQ=g.airline.hq===a.c;
      list.push({a:a,isBase:isBase,isHQ:isHQ,pr:isHQ?0:(isBase?1:a.t)});
    });
    list.sort(function(p,q){return p.pr-q.pr || (q.a.pax||0)-(p.a.pax||0);});

    /* 半径（屏幕像素）：支线 3.2 / 干线 4.0 / 枢纽 4.8 / 基地 5.6 / 总部 6.2 */
    function pxOf(it){
      var a=it.a;
      var base=a.t===1?4.8:(a.t===2?4.0:3.2);
      if(it.isBase) base=5.6;
      if(it.isHQ) base=6.2;
      return base;
    }
    function radOf(it){ return pxOf(it)/K; }

    visAps=[];
    list.forEach(function(it){
      var a=it.a;
      var x=U.projX(a.lon),y=U.projY(a.lat);
      var rr=radOf(it);
      var fill=it.isHQ?'#F2C66D':(it.isBase?'#FFFFFF':'#C7D3DB');
      var sel=(selectedAp===a.c);
      s+='<g class="ap'+(sel?' on':'')+'" data-ap="'+a.c+'">';
      /* 视觉：外发光 + 实心点 + 深色描边，陆地上、海面上都看得清。
         普通支线机场只画实心点——多一个装饰环就是多 200 个节点，
         拖动/缩放时全都要重新栅格化，收益远不如省下来的帧。 */
      if(it.isHQ||it.isBase||sel||a.t===1){
        s+='<circle class="ap-halo" cx="'+x+'" cy="'+y+'" r="'+(rr*2.1)+'" fill="'+(sel?'#F2C66D':(it.isHQ||it.isBase?'#FFFFFF':'#9FD8E6'))+'" opacity="'+(sel?0.30:0.16)+'"/>';
        s+='<circle class="ap-ring" cx="'+x+'" cy="'+y+'" r="'+(rr*1.55)+'" fill="none" stroke="'+(sel?'#F2C66D':fill)+'" stroke-width="'+(1.1/K)+'" opacity="'+(sel?0.95:0.32)+'"/>';
      }
      s+='<circle class="ap-dot" cx="'+x+'" cy="'+y+'" r="'+rr+'" fill="'+fill+'" stroke="#04101A" stroke-width="'+(1.5/K)+'"/>';
      if(it.isHQ) s+='<circle cx="'+x+'" cy="'+y+'" r="'+(rr*0.34)+'" fill="#0B1B26"/>';
      s+='</g>';
      visAps.push({c:a.c,x:x,y:y,r:rr,px:pxOf(it)});
    });

    /* 标注：固定屏幕字号 + 简单避让。
       枢纽/基地/总部用深色药丸底，在明亮陆地上也能一眼读出三字码；
       支线只用描边文字，避免整张图挂满色块 */
    var boxes=[];
    list.forEach(function(it){
      var a=it.a;
      var x=U.projX(a.lon),y=U.projY(a.lat);
      var rr=radOf(it);
      boxes.push({x1:x-rr-0.6/K,y1:y-rr-0.6/K,x2:x+rr+0.6/K,y2:y+rr+0.6/K});
    });
    list.forEach(function(it){
      var a=it.a;
      var must=(it.isBase||it.isHQ||selectedAp===a.c);
      if(!must){
        if(a.t===2&&!showT2) return;
        if(a.t===3&&!showT3) return;
      }
      var x=U.projX(a.lon),y=U.projY(a.lat);
      var rr=radOf(it);
      var pill=must||a.t===1;
      var fsPx=must?8.2:(a.t===1?7.6:6.9);
      var fs=fsPx/K;
      var tw=a.c.length*fs*0.64, th=fs*1.06;
      var padX=pill?fs*0.46:0, padY=pill?fs*0.34:0;
      var w=tw+padX*2, h=th+padY*2;
      var off=rr+2.8/K;
      var C=[
        {bx:x+off,by:y-h/2},
        {bx:x-off-w,by:y-h/2},
        {bx:x-w/2,by:y-off-h},
        {bx:x-w/2,by:y+off}
      ].map(function(c){
        return {x1:c.bx,y1:c.by,x2:c.bx+w,y2:c.by+h,bx:c.bx,by:c.by,w:w,h:h,
                tx:c.bx+w/2,ty:c.by+h/2+fs*0.36,an:'middle'};
      });
      var pick=null;
      for(var i=0;i<C.length;i++){
        if(!boxes.some(function(b){return hit(b,C[i]);})){pick=C[i];break;}
      }
      if(!pick){ if(!it.isHQ) return; pick=C[0]; }
      boxes.push({x1:pick.x1,y1:pick.y1,x2:pick.x2,y2:pick.y2});
      if(pill){
        s+='<rect class="ap-pill" x="'+pick.bx.toFixed(2)+'" y="'+pick.by.toFixed(2)+'" width="'+pick.w.toFixed(2)+'" height="'+pick.h.toFixed(2)+'" rx="'+(pick.h*0.34).toFixed(2)+'"/>';
      }
      s+='<text class="ap-label'+(pill?' on-pill':'')+'" x="'+pick.tx.toFixed(1)+'" y="'+pick.ty.toFixed(1)+'" text-anchor="middle" style="font-size:'+fs.toFixed(2)+'px">'+a.c+'</text>';
    });
    elAirports.innerHTML=s;
    buildApIndex();
    if(hoverAp) markHover(hoverAp);
  }
  function hit(a,b){return a.x1<b.x2&&b.x1<a.x2&&a.y1<b.y2&&b.y1<a.y2;}

  /* ================= 飞机 ================= */
  function iconHTML(sc){
    return '<line class="plane-trail" x1="0" y1="0" x2="0" y2="0" stroke="#FFFFFF" stroke-width="'+(1.5/Math.max(1,view.k*0.8)).toFixed(2)+'" opacity=".4" stroke-linecap="round"/>'+
      '<circle r="'+n2(1.7*sc)+'" fill="transparent"/>'+
      '<ellipse cx="0" cy="'+(0.55*sc).toFixed(2)+'" rx="'+(1.05*sc).toFixed(2)+'" ry="'+(1.2*sc).toFixed(2)+'" fill="#04121B" opacity=".22"/>'+
      ACRender.topPlane('#FFFFFF',sc,'#0A1B24',0.12);
  }

  function updatePlanes(){
    var g=G(); if(!g||!elPlanes) return;
    var hour=Sim.nowHour?Sim.nowHour():g.hour;
    var list=showPlanes?Sim.planePositions(g,hour):[];
    var k=view.k, sc=8.0/Math.max(1,k*0.80);
    if(Math.abs(k-builtK)>0.002){
      builtK=k;
      /* 以前这里对每架飞机重建一次 innerHTML（含 topPlane 的一整段 SVG），
         缩放时几十上百架一起重建，单帧能到 80ms。现在只改外层的 scale。 */
      Object.keys(planeEls).forEach(function(uid){
        var el=planeEls[uid];
        var sp=el.lastElementChild;
        if(sp) sp.setAttribute('transform','scale('+sc.toFixed(3)+')');
        var circ=el.children[1], sh=el.children[2];
        if(circ) circ.setAttribute('r',n2(1.7*sc));
        if(sh){
          sh.setAttribute('cy',(0.55*sc).toFixed(2));
          sh.setAttribute('rx',(1.05*sc).toFixed(2));
          sh.setAttribute('ry',(1.2*sc).toFixed(2));
        }
      });
    }
    var seen={};
    list.forEach(function(p){
      var c=coords(p.from,p.to), q=qcurve(c);
      var base=c.flip?1-p.prog:p.prog;
      var pt=qpoint(c,q,base);
      var ang=pt.ang+90+(c.flip?180:0);
      var t0=c.flip?Math.min(1,base+0.10):Math.max(0,base-0.10);
      var pa=qpoint(c,q,t0);
      var len=Math.sqrt((pt.x-pa.x)*(pt.x-pa.x)+(pt.y-pa.y)*(pt.y-pa.y));
      var slots=[{key:p.uid,x:pt.x,y:pt.y}];
      if(c.wrap) slots.push({key:p.uid+'#w',x:pt.x+c.wrap,y:pt.y});
      slots.forEach(function(sl){
        var el=planeEls[sl.key];
        if(!el){
          el=document.createElementNS('http://www.w3.org/2000/svg','g');
          el.setAttribute('class','plane-g');
          el.setAttribute('data-uid',p.uid);
          el.innerHTML=iconHTML(sc);
          elPlanes.appendChild(el);
          planeEls[sl.key]=el;
        }
        seen[sl.key]=1;
        el.setAttribute('transform','translate('+sl.x.toFixed(2)+','+sl.y.toFixed(2)+') rotate('+ang.toFixed(1)+')');
        var tr=el.firstChild;
        if(tr) tr.setAttribute('y2',len.toFixed(2));
      });
    });
    Object.keys(planeEls).forEach(function(uid){
      if(seen[uid]) return;
      if(planeEls[uid].parentNode) planeEls[uid].parentNode.removeChild(planeEls[uid]);
      delete planeEls[uid];
    });
    updateTicker(list);
  }

  var rafId=null, lastPaint=0;
  function startAnim(){
    if(rafId) return;
    /* 飞机每帧都要改 transform，60fps 在手机上纯属白烧。
       25fps 看起来一样顺，DOM 写入量少一半以上；
       暂停（speed=0）时飞机根本不动，直接不画。 */
    function loop(ts){
      rafId=requestAnimationFrame(loop);
      if(document.hidden) return;
      if(ts-lastPaint<40) return;
      lastPaint=ts;
      var vm=document.getElementById('view-map');
      if(!vm||vm.classList.contains('hidden')) return;
      var g=G(); if(!g) return;
      if(g.settings&&g.settings.speed===0) return;
      updatePlanes();
    }
    rafId=requestAnimationFrame(loop);
  }

  function updateTicker(list){
    var g=G();
    var active=g.fleet.filter(function(a){return a.status==='flying';}).length;
    var html;
    if(hintText&&Date.now()<hintUntil){
      html='<div>'+hintText+'</div>';
    } else {
      hintText='';
      html = showPlanes
        ? '<div><b>'+active+'</b> 架在空 · 今日航班 '+g.stats.flights+'</div>'+
          '<div class="muted">点航线看数据 · 点机场看详情 · 左侧按分区选机场 · 滚轮缩放</div>'
        : '<div>机队已隐藏 · 仍有 <b>'+active+'</b> 架在执行航班</div>'+
          '<div class="muted">点右侧眼睛按钮重新显示</div>';
    }
    if(tickerEl.__t!==html){ tickerEl.__t=html; tickerEl.innerHTML=html; }
    var chip=document.getElementById('net-chip');
    if(chip){
      var sp=chip.querySelector('span');
      if(sp) sp.textContent='执飞中 · '+active+' 架在空';
      chip.classList.toggle('paused',!showPlanes);
    }
    var lg=document.getElementById('lg-plane');
    if(lg) lg.classList.toggle('off',!showPlanes);
  }

  /* ================= 命中判定 ================= */
  /* 必须用 #map-root 的 CTM（含 translate/scale），不能用 <svg> 的：
     svg 的 CTM 只算 viewBox → 屏幕，完全不知道里面那层 pan/zoom，
     缩放后所有像素距离判定都会偏到几百公里外（hover 显示非洲机场就是这么来的）。 */
  function ctm(){
    var m=(root&&root.getScreenCTM)?root.getScreenCTM():null;
    if(!m&&svg) m=svg.getScreenCTM();
    return m||null;
  }
  function toScreen(x,y){
    var m=ctm();
    if(!m) return {x:0,y:0};
    return {x:m.a*x+m.c*y+m.e, y:m.b*x+m.d*y+m.f};
  }
  function clientToUser(cx,cy){
    var pt=svg.createSVGPoint();
    pt.x=cx;pt.y=cy;
    var m=ctm();
    if(!m) return {x:W/2,y:H/2};
    var p=pt.matrixTransform(m.inverse());
    return {x:p.x,y:p.y};
  }

  /* 机场全名：城市名已在机场名开头时不再重复（"喀土穆 · 喀土穆国际机场" → "喀土穆国际机场"） */
  function apName(a){ return U.apName(a); }

  /* 返回 {type:'ap'|'plane',...}，全部按屏幕像素距离判定 */
  function pickAt(clientX,clientY){
    var best=null,bestD=1e9;
    var AP_R=24, PL_R=16;
    /* 机场优先：命中半径按"手指/鼠标能稳定点中"给，而不是按圆点大小给 */
    visAps.forEach(function(a){
      var s=toScreen(a.x,a.y);
      var d=Math.hypot(s.x-clientX,s.y-clientY);
      /* 大机场给更大容差，小支线也别太苛刻 */
      var lim=AP_R+(a.px>=5?6:0);
      if(d<lim&&d<bestD){bestD=d;best={type:'ap',c:a.c,d:d};}
    });
    if(best) return best;
    /* 飞机 */
    if(showPlanes&&G()){
      var g=G(), hour=Sim.nowHour?Sim.nowHour():g.hour;
      Sim.planePositions(g,hour).forEach(function(p){
        var c=coords(p.from,p.to), q=qcurve(c);
        var base=c.flip?1-p.prog:p.prog;
        var pt=qpoint(c,q,base);
        var s=toScreen(pt.x,pt.y);
        var d=Math.hypot(s.x-clientX,s.y-clientY);
        if(d<PL_R&&d<bestD){bestD=d;best={type:'plane',uid:p.uid,d:d};}
      });
    }
    return best;
  }

  /* 相近机场：把命中半径内的所有机场都列出来，让玩家自己点 */
  function nearbyAirports(clientX,clientY,radius){
    var out=[];
    visAps.forEach(function(a){
      var s=toScreen(a.x,a.y);
      var d=Math.hypot(s.x-clientX,s.y-clientY);
      if(d<radius) out.push({c:a.c,d:d});
    });
    out.sort(function(p,q){return p.d-q.d;});
    return out;
  }

  /* hover 高亮：鼠标扫过时把对应的点放大一圈，明确告诉玩家"这里能点" */
  var hoverAp=null;
  function markHover(code){
    elAirports.querySelectorAll('g.ap.on-hover').forEach(function(g){g.classList.remove('on-hover');});
    if(!code) return;
    var g=elAirports.querySelector('g.ap[data-ap="'+code+'"]');
    if(g) g.classList.add('on-hover');
  }
  function setHoverAp(code){
    if(code===hoverAp) return;
    hoverAp=code;
    markHover(code);
  }

  var pickEl=null;
  function showChooser(clientX,clientY,cands){
    if(!pickEl) pickEl=document.getElementById('ap-pick');
    if(!pickEl) return;
    var g=G();
    var box=document.getElementById('view-map').getBoundingClientRect();
    var html=cands.map(function(o){
      var a=AIRPORT_BY_CODE[o.c];
      if(!a) return '';
      var isBase=g&&g.bases[a.c]||(g&&g.slots&&g.slots[a.c]>0);
      return '<button data-pick="'+a.c+'"><b>'+a.c+'</b>'+
        '<span>'+U.esc(apName(a))+'</span>'+
        '<em>'+a.cls+(isBase?' · 基地':'')+'</em></button>';
    }).join('');
    pickEl.innerHTML='<div class="ap-pick-hd">这里有 '+cands.length+' 个机场</div>'+html;
    pickEl.classList.remove('hidden');
    var w=pickEl.offsetWidth||190, h=pickEl.offsetHeight||60;
    var lx=clientX-box.left, ly=clientY-box.top;
    pickEl.style.left=Math.min(box.width-w-8,Math.max(8,lx-10))+'px';
    pickEl.style.top=Math.min(box.height-h-8,Math.max(8,ly+8))+'px';
  }
  function hideChooser(){
    if(pickEl) pickEl.classList.add('hidden');
  }

  /* ================= 航线数据卡（Flightradar24 风格） ================= */
  var rtCardEl=null, rtOpenId=null;

  function hm(h){
    var m=Math.max(0,Math.round(h*60)), H=Math.floor(m/60);
    m%=60;
    return H+'<i>h</i>'+(m<10?'0':'')+m+'<i>m</i>';
  }

  function showRoute(id){
    var g=G(), r=State.routeById(id);
    if(!g) return;
    /* 航线被关停后别留一张僵尸卡片 */
    if(!r){ hideRoute(); return; }
    rtCardEl=rtCardEl||document.getElementById('route-card');
    if(!rtCardEl) return;
    rtOpenId=id;

    var A=AIRPORT_BY_CODE[r.from], B=AIRPORT_BY_CODE[r.to];
    var tot=State.routeTotal(id);
    var svc=State.svcOf(r.svc);
    var list=r.aircraft.slice();
    var refType=list.length?(State.fleetById(list[0])||{}).type:null;
    var speed=refType&&AC_BY_ID[refType]?AC_BY_ID[refType].speed:840;
    var block=r.dist/speed+0.55;
    var fd=Math.max(1,Math.min(8,Math.floor(9.5/block)));
    var active=list.length>0;
    var code=g.airline.code||'AP';
    var fl=code+String(100+(g.routes.indexOf(r)+1)*2+(r.intl?1:0));
    var arcCol=active?'#7FD6E8':'#5E7688';

    var rows=list.map(function(uid){
      var a=State.fleetById(uid); if(!a) return '';
      var t=AC_BY_ID[a.type]||{short:a.type};
      var e=State.estimate(uid,r.id);
      var lf=e?Math.round(e.lf*100):0;
      return '<div class="rt-plane"><b>'+U.esc(t.short)+'</b>'+
        '<span class="muted" style="font-family:var(--f-num);color:#6E8698">'+U.esc(a.uid)+'</span>'+
        '<span class="rp-lf'+(lf<60?' warn':'')+'">'+(e?lf+'%':'—')+'</span>'+
        '<span class="rp-pp'+(e&&e.profit<0?' loss':'')+'">'+(e?U.money(e.profit):'—')+'</span></div>';
    }).join('');

    rtCardEl.innerHTML=
      '<div class="rt-hd">'+
        '<div class="rt-fl"><i>'+U.esc(code)+'</i>'+fl.substr(code.length)+'</div>'+
        '<span class="rt-st '+(active?'on':'off')+'">'+(active?'执飞中':'未派机')+'</span>'+
        '<button class="rt-x" data-act="rt-card-close" title="关闭">✕</button>'+
      '</div>'+
      '<div class="rt-body">'+
        '<div class="rt-legs">'+
          '<div class="rt-leg"><b>'+r.from+'</b><span>'+U.esc(A.city)+'</span><em>'+U.esc(A.name)+'</em></div>'+
          '<div class="rt-mid">'+
            '<svg viewBox="0 0 96 34" preserveAspectRatio="none">'+
              '<path d="M6 28 Q48 -2 90 28" fill="none" stroke="'+arcCol+'" stroke-width="1.4" '+
                'stroke-dasharray="'+(active?'0':'4 3')+'" opacity=".85"/>'+
              '<circle cx="6" cy="28" r="2.2" fill="'+arcCol+'"/>'+
              '<circle cx="90" cy="28" r="2.2" fill="'+arcCol+'"/>'+
            '</svg>'+
            '<svg viewBox="-6 -6 12 12" style="position:absolute;left:50%;top:0;width:14px;height:14px;transform:translateX(-50%) rotate(90deg)">'+
              '<path d="M0 -5 L0.9 -1.2 L5 0.8 L5 2 L0.9 1.1 L0.9 3.6 L2.6 4.7 L2.6 5.6 L0 4.8 L-2.6 5.6 L-2.6 4.7 L-0.9 3.6 L-0.9 1.1 L-5 2 L-5 0.8 L-0.9 -1.2 Z" '+
                'fill="'+arcCol+'"/></svg>'+
            '<small>'+r.dist.toLocaleString()+' km</small>'+
          '</div>'+
          '<div class="rt-leg r"><b>'+r.to+'</b><span>'+U.esc(B.city)+'</span><em>'+U.esc(B.name)+'</em></div>'+
        '</div>'+
        '<div class="rt-meta">'+
          '<span>轮挡 <b>'+hm(block)+'</b></span>'+
          '<span>每日 <b>'+fd+' 班</b></span>'+
          '<span><b>'+(r.intl?'国际':'国内')+'</b></span>'+
          '<span><b>'+B.cls+'</b></span>'+
        '</div>'+
        '<div class="rt-grid">'+
          '<div><span>需求</span><b>'+r.demand.toLocaleString()+'<i>/天</i></b></div>'+
          '<div><span>上座率</span><b>'+(active?Math.round(tot.lf*100)+'%':'—')+'</b></div>'+
          '<div><span>票价</span><b>'+Math.round(r.price*100)+'<i>%</i></b></div>'+
          '<div><span>产品</span><b style="font-size:12px">'+U.esc(svc.name)+'</b></div>'+
          '<div><span>培育</span><b>'+Math.round(r.mature*100)+'<i>%</i></b></div>'+
          '<div><span>累计航班</span><b>'+r.flights.toLocaleString()+'</b></div>'+
        '</div>'+
        '<div class="rt-pnl">'+
          '<div><span>单班利润</span><b class="'+(tot.profit>=0?'win':'loss')+'">'+(active?U.money(tot.profit):'—')+'</b></div>'+
          '<div><span>日利润</span><b class="'+(tot.perDay>=0?'win':'loss')+'">'+(active?U.money(tot.perDay):'—')+'</b></div>'+
        '</div>'+
        '<div class="rt-sec">执飞飞机 <i>'+list.length+' 架</i></div>'+
        '<div class="rt-planes">'+
          (list.length?rows:'<div class="rt-empty">这条航线还没有飞机执飞。派一架航程 ≥ '+r.dist.toLocaleString()+' km 的飞机，它就会开始排班。</div>')+
        '</div>'+
      '</div>'+
      '<div class="rt-act">'+
        '<button class="btn btn-gold" data-act="assign-route" data-id="'+r.id+'">'+(list.length?'加派飞机':'派飞机')+'</button>'+
        '<button class="btn btn-dark" data-act="route-detail" data-id="'+r.id+'">航线详情</button>'+
        '<button class="btn btn-dark" data-act="rt-card-close" title="关闭">收起</button>'+
      '</div>';
    rtCardEl.classList.remove('hidden');
  }

  function hideRoute(){
    rtOpenId=null;
    if(rtCardEl) rtCardEl.classList.add('hidden');
  }

  /* ================= 左侧分区选机场 ================= */
  var dockRegion='CN', dockQ='', dockCollapsed=false;
  var elDock,elRegions,elDockList,elDockSearch;

  function buildDock(){
    elDock=document.getElementById('ap-dock');
    elRegions=document.getElementById('dock-regions');
    elDockList=document.getElementById('dock-list');
    elDockSearch=document.getElementById('dock-search');
    if(!elDock) return;

    document.getElementById('dock-tab').onclick=function(){
      setDock(!dockCollapsed);
    };
    if(elDockSearch){
      elDockSearch.addEventListener('input',function(){
        dockQ=this.value.trim().toLowerCase();
        renderDockList();
      });
    }
    elRegions.addEventListener('click',function(e){
      var b=e.target.closest('[data-region]');
      if(!b) return;
      dockRegion=b.getAttribute('data-region');
      dockQ=''; if(elDockSearch) elDockSearch.value='';
      renderDock();
      setDock(true);
    });
    elDockList.addEventListener('click',function(e){
      var b=e.target.closest('[data-ap]');
      if(!b) return;
      var code=b.getAttribute('data-ap');
      if(onAirport) onAirport(code);
      setDock(false);   // 让出左侧空间给详情面板
    });
    setDock(!isNarrow());
    renderDock();
  }
  function isNarrow(){ return window.innerWidth<900; }
  function setDock(open){
    if(!elDock) return;
    dockCollapsed=!open;
    elDock.classList.toggle('collapsed',dockCollapsed);
  }

  function renderDock(){
    if(!elDock) return;
    var g=G();
    var counts={};
    AIRPORTS.forEach(function(a){counts[a.r]=(counts[a.r]||0)+1;});
    elRegions.innerHTML=REGIONS.map(function(R){
      var n=counts[R.k]||0;
      return '<button data-region="'+R.k+'" class="'+(dockRegion===R.k?'on':'')+'">'+
        '<span>'+U.esc(R.s||R.n)+'</span><i>'+n+'</i></button>';
    }).join('');
    renderDockList();
  }

  function renderDockList(){
    if(!elDockList) return;
    var g=G();
    if(!g) return;
    var list;
    if(dockQ){
      list=AIRPORTS.filter(function(a){
        return (a.c+a.city+a.name+a.en).toLowerCase().indexOf(dockQ)>=0;
      });
    } else {
      list=AIRPORTS.filter(function(a){return a.r===dockRegion;});
    }
    list=list.slice().sort(function(a,b){
      var ab=g.bases[a.c]?2:(a.t===1?1:0), bb=g.bases[b.c]?2:(b.t===1?1:0);
      if(ab!==bb) return bb-ab;
      return b.pax-a.pax;
    }).slice(0,90);

    if(!list.length){
      elDockList.innerHTML='<div class="dock-empty">没有匹配的机场</div>';
      return;
    }
    elDockList.innerHTML=list.map(function(a){
      var isHQ=g.airline.hq===a.c;
      var isBase=!!g.bases[a.c];
      var slots=g.slots[a.c]||0, used=g.routes.filter(function(r){return r.from===a.c;}).length;
      var badge=isHQ?'<em class="hq">总部</em>':isBase?'<em class="base">基地 '+used+'/'+slots+'</em>':(a.t===1?'<em>枢纽</em>':'');
      return '<button data-ap="'+a.c+'" class="'+(selectedAp===a.c?'on':'')+'">'+
        '<b>'+a.c+'</b><span>'+U.esc(apName(a))+'</span>'+
        '<i>'+a.cls+'</i>'+badge+'</button>';
    }).join('');
  }

  /* ================= 提示条 ================= */
  function hint(text,ms){
    hintText=text; hintUntil=Date.now()+(ms||3200);
    var el=document.getElementById('map-ticker');
    if(el){ el.innerHTML='<div>'+text+'</div>'; el.__t=el.innerHTML; }
  }

  /* ================= 机队可见性 ================= */
  function setShowPlanes(v){
    showPlanes=!!v;
    U.store.set('showPlanes',showPlanes);
    var b=document.getElementById('toggle-planes');
    if(b){
      b.classList.toggle('off',!showPlanes);
      b.title=showPlanes?'隐藏机队飞机':'显示机队飞机';
      b.setAttribute('aria-pressed',showPlanes?'true':'false');
    }
    updatePlanes();
  }
  function togglePlanes(){ setShowPlanes(!showPlanes); }

  /* ================= 其他玩家航线可见性 ================= */
  function setShowOthers(v){
    showOthers=!!v;
    U.store.set('showOthers',showOthers);
    var b=document.getElementById('toggle-others');
    if(b){
      b.classList.toggle('off',!showOthers);
      b.setAttribute('aria-pressed',showOthers?'true':'false');
      b.title=showOthers?'隐藏其他玩家航线':'显示其他玩家航线';
    }
    drawOthers();
  }
  function toggleOthers(){ setShowOthers(!showOthers); }

  /* ================= 变换 ================= */
  function applyTransform(){
    /* 用 CSS transform 代替 SVG transform 属性。
       改 transform 属性会让浏览器把整棵子树（卫星底图 + 几百个机场圆点与标签
       + 所有航线 + 飞机）重新栅格化一遍；拖动时每个 pointermove 都做一次，
       卫星图又大，手机上直接卡死。CSS transform 只移动已栅格化的纹理。 */
    if(!root.__cssT){
      root.__cssT=1;
      root.style.transformOrigin='0 0';
      root.style.willChange='transform';
      root.removeAttribute('transform');
    }
    root.style.transform='translate('+view.x+'px,'+view.y+'px) scale('+view.k+')';
  }
  /* 当前实际"看得见"的 viewBox 子矩形。
     slice（窄屏）时左右被裁掉，只有中间一条是真正可见的；
     平移边界必须按这条算，否则会把地图拖出画面、或者拖不到中国。 */
  function viewSub(){
    var slice=svg&&svg.getAttribute('preserveAspectRatio')==='xMidYMid slice';
    if(!slice) return {w:W,h:H};
    var r=svg.getBoundingClientRect();
    var ar=r.height>0?(r.width/r.height):(W/H);
    return {w:Math.min(W,H*ar),h:H};
  }
  function clampView(){
    view.k=U.clamp(view.k,1,9);
    var sub=viewSub();
    var left=(W-sub.w)/2, right=(W+sub.w)/2;
    var top=(H-sub.h)/2, bottom=(H+sub.h)/2;
    /* translate 在 scale 之前，所以 view.x 的单位是"视口单位"，
       地图内容在视口里占 [view.x, view.x+W*k] */
    var minX=right-W*view.k, maxX=left;
    var minY=bottom-H*view.k, maxY=top;
    view.x=U.clamp(view.x,minX,maxX);
    view.y=U.clamp(view.y,minY,maxY);
  }
  var apRaf=0;
  function scheduleAirports(){
    if(apRaf) return;
    apRaf=requestAnimationFrame(function(){apRaf=0;drawAirports();});
  }
  /* 以光标为中心缩放。
     参数 (ux,uy) 是 clientToUser 出来的「root 局部坐标」，而 view.x / view.y 是
     root 变换里的平移量 —— 两者差一个 view.k。以前直接把局部坐标当成平移量代入
     p-(p-t)*s，只有在 k=1 且没平移过的时候才成立，于是「缩放不跟手、光标下的点
     会往左上跑」。先把锚点换算到平移量所在的坐标系再算，就严格对得上。 */
  function zoomAt(ux,uy,f){
    var k2=U.clamp(view.k*Math.max(0.05,f||1),1,9);
    var real=view.k;
    if(k2===real) return;
    var ax=view.x+real*ux, ay=view.y+real*uy;   /* 锚点在平移坐标系里的位置 */
    var r=k2/real;
    view.x=ax-(ax-view.x)*r;
    view.y=ay-(ay-view.y)*r;
    view.k=k2;
    clampView();applyTransform();
    /* 滚轮/双指是连续事件，按帧合并，不要每个事件都重建一遍机场 */
    scheduleAirports();
  }
  /* 按钮缩放：锚点取「视口正中」，而不是设计坐标的 (W/2,H/2) —— 平移过以后
     设计中心早就不在屏幕中间了 */
  function zoomCenter(f){
    var r=svg.getBoundingClientRect();
    var c=clientToUser(r.left+r.width/2, r.top+r.height/2);
    zoomAt(c.x,c.y,f);
    updatePlanes();
  }

  /* ================= 交互 ================= */
  var downX=0,downY=0,moved=false,downT=0;

  function bindPanZoom(){
    var down=false,lx=0,ly=0;
    svg.addEventListener('pointerdown',function(e){
      down=true;moved=false;lx=e.clientX;ly=e.clientY;
      downX=e.clientX;downY=e.clientY;downT=Date.now();
      hideChooser();
      try{svg.setPointerCapture&&svg.setPointerCapture(e.pointerId);}catch(err){}
      document.getElementById('map-canvas').classList.add('dragging');
    });
    var panRaf=0;
    svg.addEventListener('pointermove',function(e){
      if(!down) return;
      var dx=e.clientX-lx,dy=e.clientY-ly;
      /* 阈值 6px：3~4 个像素的抖动不该把点击吃掉，这就是"点不动"的主因 */
      if(Math.abs(e.clientX-downX)+Math.abs(e.clientY-downY)>7) moved=true;
      var rect=svg.getBoundingClientRect();
      var scaleX=W/Math.max(1,rect.width);
      lx=e.clientX;ly=e.clientY;
      view.x+=dx*scaleX;view.y+=dy*scaleX;
      clampView();
      /* 一次事件一帧就够：pointermove 在高刷屏能到 120Hz，
         每个事件都写一次 transform 纯属浪费 */
      if(!panRaf) panRaf=requestAnimationFrame(function(){panRaf=0;applyTransform();});
    });
    window.addEventListener('pointerup',function(){down=false;document.getElementById('map-canvas').classList.remove('dragging');});
    svg.addEventListener('wheel',function(e){
      e.preventDefault();
      var p=clientToUser(e.clientX,e.clientY);
      /* v3.9.9：触摸板双指滑动会连发几十个 deltaY 很小的事件，
         以前每个事件都固定 0.86 / 1.16 —— 一次滑动要么只动一点点、
         要么一口气到底，手感非常怪（反馈 #74）。改成按 deltaY 连续缩放。 */
      var d=e.deltaY;
      if(e.deltaMode===1) d*=16;            // 行
      else if(e.deltaMode===2) d*=400;      // 页
      var f=U.clamp(Math.exp(-d*0.0018),0.70,1.42);
      zoomAt(p.x,p.y,f);
      updatePlanes();
    },{passive:false});
    /* 双击缩放（反馈 #74）：空白处双击放大，按住 Shift 双击缩小；
       双击机场/飞机仍然交给点选逻辑，不抢它的操作。 */
    svg.addEventListener('dblclick',function(e){
      var hit=null;
      try{ hit=pickAt(e.clientX,e.clientY); }catch(err){}
      if(hit&&hit.type!=='none') return;
      e.preventDefault();
      var p=clientToUser(e.clientX,e.clientY);
      zoomAt(p.x,p.y,e.shiftKey?(1/1.7):1.7);
      updatePlanes();
    });
    var pinch=null;
    svg.addEventListener('touchstart',function(e){
      if(e.touches.length===2){
        pinch={d:Math.hypot(e.touches[0].clientX-e.touches[1].clientX,e.touches[0].clientY-e.touches[1].clientY),k:view.k};
      }
    },{passive:true});
    svg.addEventListener('touchmove',function(e){
      if(pinch&&e.touches.length===2){
        var d=Math.hypot(e.touches[0].clientX-e.touches[1].clientX,e.touches[0].clientY-e.touches[1].clientY);
        var cx=(e.touches[0].clientX+e.touches[1].clientX)/2,cy=(e.touches[0].clientY+e.touches[1].clientY)/2;
        var p=clientToUser(cx,cy);
        var f=(pinch.k*d/pinch.d)/view.k;
        zoomAt(p.x,p.y,f);
        updatePlanes();
      }
    },{passive:true});
    svg.addEventListener('touchend',function(){pinch=null;},{passive:true});

    var tp=document.getElementById('toggle-planes');
    if(tp) tp.onclick=function(){togglePlanes();};
    setShowPlanes(showPlanes);
    document.getElementById('zoom-in').onclick=function(){zoomCenter(1.35);};
    document.getElementById('zoom-out').onclick=function(){zoomCenter(1/1.35);};
    document.getElementById('zoom-reset').onclick=function(){view={x:0,y:0,k:1};applyTransform();drawAirports();updatePlanes();};
    document.querySelectorAll('#map-filter button').forEach(function(b){
      b.onclick=function(){
        filter=this.dataset.f;
        document.querySelectorAll('#map-filter button').forEach(function(x){x.classList.remove('on');});
        this.classList.add('on');
        drawRoutes();updatePlanes();
      };
    });
  }

  /* 统一的点选。优先级刻意做成三层，解决"机场命中半径太大，把航线点击吃掉"：
     ① 落点就在圆点本体上（<12px）→ 机场
     ② 落点压在航线路径上        → 航线数据卡
     ③ 圆点外圈缓冲区 / 飞机     → 仍然给机场或飞机（手指点得不准也能中）
     ④ 什么都没有                → 收起航线卡 */
  function bindPick(){
    svg.addEventListener('pointerup',function(e){
      if(moved) return;
      if(Date.now()-downT>900) return;      // 长按不当作点击
      var hitOne=pickAt(e.clientX,e.clientY);
      var at=document.elementFromPoint?document.elementFromPoint(e.clientX,e.clientY):null;
      var rtEl=at&&at.closest?at.closest('[data-rt]'):null;

      function enterAirport(code){
        var near=nearbyAirports(e.clientX,e.clientY,30);
        if(near.length>1){
          showChooser(e.clientX,e.clientY,near.slice(0,6));
          return;
        }
        if(onAirport) onAirport(code);
      }

      /* ① 精确点在飞机/圆点本体上 */
      if(hitOne&&hitOne.type==='plane'&&hitOne.d<12){ if(onPlane) onPlane(hitOne.uid); return; }
      if(hitOne&&hitOne.type==='ap'&&hitOne.d<12){ enterAirport(hitOne.c); return; }
      /* ② 压在航线上：给航线卡 */
      if(rtEl){
        if(onRoute) onRoute(rtEl.getAttribute('data-rt'));
        return;
      }
      /* ③ 缓冲圈 */
      if(hitOne&&hitOne.type==='ap'){ enterAirport(hitOne.c); return; }
      if(hitOne&&hitOne.type==='plane'){ if(onPlane) onPlane(hitOne.uid); return; }
      /* ④ 空白 */
      hideRoute();
    });

    var pick=document.getElementById('ap-pick');
    if(pick){
      pick.addEventListener('click',function(e){
        var b=e.target.closest('[data-pick]');
        if(!b) return;
        var code=b.getAttribute('data-pick');
        hideChooser();
        if(onAirport) onAirport(code);
      });
    }
    document.addEventListener('pointerdown',function(e){
      var pick2=document.getElementById('ap-pick');
      if(!pick2||pick2.classList.contains('hidden')) return;
      if(e.target.closest&&(e.target.closest('#ap-pick')||e.target.closest('#map-svg'))) return;
      hideChooser();
    });

    /* hover 提示：机场/飞机都用距离判定，避免命中区互相遮挡 */
    svg.addEventListener('mousemove',function(e){
      if(!hoverEl) return;
      var h=pickAt(e.clientX,e.clientY);
      var rc=svg.getBoundingClientRect();
      if(h&&h.type==='ap'){
        var ap=AIRPORT_BY_CODE[h.c];
        var ownAp=G()&&(G().bases[h.c]||G().airline.hq===h.c);
        hoverEl.textContent=ap.c+' · '+apName(ap)+' · '+ap.cls+' · '+(REGION_NAME[ap.r]||'')+
          (ownAp?' · 基地':'');
        setHoverAp(h.c);
      } else if(h&&h.type==='plane'){
        setHoverAp(null);
        var a=State.fleetById(h.uid);
        if(!a||!a.flight){hoverEl.style.opacity=0;return;}
        var r=State.routeById(a.flight.routeId);
        if(!r){hoverEl.style.opacity=0;return;}
        var from=a.flight.dir==='return'?r.to:r.from, to=a.flight.dir==='return'?r.from:r.to;
        hoverEl.textContent=a.uid+' · '+U.apLabel(AIRPORT_BY_CODE[from])+' → '+U.apLabel(AIRPORT_BY_CODE[to])+' · '+
          Math.round((G().hour-a.flight.dep)/(a.flight.arr-a.flight.dep)*100)+'%';
      } else {
        setHoverAp(null);
        hoverEl.style.opacity=0;return;
      }
      hoverEl.style.left=(e.clientX-rc.left+12)+'px';
      hoverEl.style.top=(e.clientY-rc.top-8)+'px';
      hoverEl.style.opacity=1;
    });
    svg.addEventListener('mouseleave',function(){if(hoverEl) hoverEl.style.opacity=0;setHoverAp(null);});
  }

  function focus(code,zoom){
    var ap=AIRPORT_BY_CODE[code]; if(!ap) return;
    var k=U.clamp(zoom||3.2,1,9);
    var x=U.projX(ap.lon),y=U.projY(ap.lat);
    view.k=k;
    view.x=W/2-x*k; view.y=H/2-y*k;
    clampView();applyTransform();drawAirports();updatePlanes();
  }

  function refresh(){
    if(!G()) return;
    drawRoutes();drawAirports();updatePlanes();
    if(elDock) renderDockList();
    if(rtOpenId&&rtCardEl&&!rtCardEl.classList.contains('hidden')) showRoute(rtOpenId);
  }
  function select(code,rid){
    selectedAp=code;selectedRoute=rid;
    drawRoutes();drawAirports();
    if(elDock) renderDockList();
  }

  window.MapView={
    init:init, refresh:refresh, focus:focus, select:select, hint:hint,
    warm:warm, baseReady:function(){return !!satUrl;},
    showRoute:showRoute, hideRoute:hideRoute,
    set onAirport(f){onAirport=f;}, set onRoute(f){onRoute=f;}, set onPlane(f){onPlane=f;},
    updatePlanes:updatePlanes,
    togglePlanes:togglePlanes, setShowPlanes:setShowPlanes,
    drawOthers:drawOthers, toggleOthers:toggleOthers, setShowOthers:setShowOthers,
    openDock:function(){setDock(true);},
    closeDock:function(){setDock(false);},
    rebuildDock:function(){renderDock();},
    get planesVisible(){return showPlanes;},
    get othersVisible(){return showOthers;},
    get filter(){return filter;}
  };
})();
