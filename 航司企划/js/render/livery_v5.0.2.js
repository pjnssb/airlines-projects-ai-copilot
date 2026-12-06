/* ============================================================
   涂装系统：预设、调色板、可视化编辑器
   ============================================================ */
(function(){
  var PALETTE = ['#FFFFFF','#F4F1E8','#D8DDE0','#102A45','#1D3E60','#166F6B','#C0453C','#DFA23C','#7B4B8F','#2F7D53','#17191B','#B08A48'];

  var PRESETS = [
    {name:'云端', lv:{body:'#FFFFFF',belly:'#102A45',stripe:'#B08A48',tail:'#102A45',engine:'#FFFFFF',wing:'#D8DDE0',text:'#102A45',style:'cheatline',tailPattern:'sash',logo:'wing',logoColor:'#B08A48'}},
    {name:'晨曦', lv:{body:'#F6EFE4',belly:'#C0453C',stripe:'#E08A3C',tail:'#C0453C',engine:'#F6EFE4',wing:'#DDD5C6',text:'#8C2F28',style:'belly',tailPattern:'sunburst',logo:'star',logoColor:'#FFFFFF'}},
    {name:'翡翠', lv:{body:'#FFFFFF',belly:'#166F6B',stripe:'#B08A48',tail:'#166F6B',engine:'#166F6B',wing:'#D9DEE0',text:'#16504D',style:'wave',tailPattern:'wave',logo:'bird',logoColor:'#FFFFFF'}},
    {name:'墨羽', lv:{body:'#1B1E22',belly:'#0E1013',stripe:'#B08A48',tail:'#B08A48',engine:'#1B1E22',wing:'#2A2E33',text:'#F0E6D2',style:'twotone',tailPattern:'chevron',logo:'star',logoColor:'#1B1E22'}},
    {name:'樱', lv:{body:'#FFFFFF',belly:'#EFC9D4',stripe:'#C0453C',tail:'#EFC9D4',engine:'#FFFFFF',wing:'#E6DFE0',text:'#A8495C',style:'swoosh',tailPattern:'dots',logo:'circle',logoColor:'#C0453C'}},
    {name:'复古', lv:{body:'#E8E4D8',belly:'#B9B4A4',stripe:'#C0453C',tail:'#C0453C',engine:'#C0453C',wing:'#CFCABA',text:'#3A3730',style:'retro',tailPattern:'flag',logo:'letter',logoColor:'#FFFFFF'}},
    {name:'极光', lv:{body:'#FFFFFF',belly:'#7B4B8F',stripe:'#1D3E60',tail:'#7B4B8F',engine:'#FFFFFF',wing:'#DDE0E3',text:'#1D3E60',style:'gradient',tailPattern:'grad',logo:'globe',logoColor:'#FFFFFF'}},
    {name:'沙漠', lv:{body:'#F2E7D5',belly:'#B08A48',stripe:'#8C5A2B',tail:'#8C5A2B',engine:'#F2E7D5',wing:'#E0D6C4',text:'#5C3A18',style:'cheatline',tailPattern:'split',logo:'tri',logoColor:'#F2E7D5'}},

    /* ---- 以下为通行证限定涂装（索引 8–14，需在通行证内领取） ---- */
    {name:'深空', premium:true, lv:{body:'#0E1620',belly:'#060A0F',stripe:'#3E6E9C',tail:'#0E1620',engine:'#0E1620',wing:'#1B242F',text:'#DCE7F2',style:'plain',tailPattern:'grad',logo:'star',logoColor:'#DCE7F2'}},
    {name:'赤道日落', premium:true, lv:{body:'#FFFFFF',belly:'#E08A3C',stripe:'#C0453C',tail:'#C0453C',engine:'#FFFFFF',wing:'#E4D9CE',text:'#8C2F28',style:'gradient',tailPattern:'sunburst',logo:'globe',logoColor:'#FFFFFF'}},
    {name:'青瓷', premium:true, lv:{body:'#F2F7F5',belly:'#166F6B',stripe:'#8FB3A6',tail:'#1D4B4F',engine:'#F2F7F5',wing:'#D9E2DE',text:'#16504D',style:'wave',tailPattern:'wave',logo:'bird',logoColor:'#F2F7F5'}},
    {name:'赛博', premium:true, lv:{body:'#14161C',belly:'#0A0C10',stripe:'#26C6C0',tail:'#26C6C0',engine:'#14161C',wing:'#242832',text:'#E8FBFA',style:'twotone',tailPattern:'chevron',logo:'chev',logoColor:'#0A0C10'}},
    {name:'象牙', premium:true, lv:{body:'#FBF9F3',belly:'#E2DACA',stripe:'#B08A48',tail:'#FBF9F3',engine:'#FBF9F3',wing:'#EAE4D6',text:'#8A7448',style:'cheatline',tailPattern:'solid',logo:'letter',logoColor:'#B08A48'}},
    {name:'雪岭', premium:true, lv:{body:'#FFFFFF',belly:'#C9D6DE',stripe:'#5B7F97',tail:'#5B7F97',engine:'#FFFFFF',wing:'#DEE5EA',text:'#2F4C5E',style:'swoosh',tailPattern:'split',logo:'tri',logoColor:'#FFFFFF'}},
    {name:'鎏金', premium:true, lv:{body:'#17191B',belly:'#0C0E10',stripe:'#DFA23C',tail:'#17191B',engine:'#17191B',wing:'#242830',text:'#F6E3B8',style:'retro',tailPattern:'flag',logo:'wing',logoColor:'#DFA23C'}},

    /* ---- v4.0 新增：墨梅 / 逐日（直接可用，不进通行证） ---- */
    {name:'墨梅', lv:{body:'#F7F4EC',belly:'#2A2A2E',stripe:'#8C2F28',tail:'#1B1B1F',engine:'#F7F4EC',wing:'#DCD6C8',text:'#3A3730',style:'cheatline',tailPattern:'dots',logo:'circle',logoColor:'#C0453C',
      linePos:0.34,lineWeight:0.05}},
    {name:'逐日', lv:{body:'#FFF8EA',belly:'#E08A3C',stripe:'#C0453C',tail:'#B23A2E',engine:'#FFF8EA',wing:'#E7DCC6',text:'#7A2C1E',style:'gradient',tailPattern:'sunburst',logo:'globe',logoColor:'#FFF3D6'}},
    {name:'青竹', lv:{body:'#F6F8F2',belly:'#3E6B4A',stripe:'#8FA96B',tail:'#2F5540',engine:'#F6F8F2',wing:'#DDE3D6',text:'#27452F',style:'wave',tailPattern:'split',logo:'bird',logoColor:'#F6F8F2'}},
    {name:'赤霞', lv:{body:'#FFF1EA',belly:'#8C2F28',stripe:'#D9703C',tail:'#6E211C',engine:'#FFF1EA',wing:'#E6D6CE',text:'#5C1A16',style:'swoosh',tailPattern:'chevron',logo:'tri',logoColor:'#FFF1EA'}}
  ];

  /* 限定涂装是否已通过通行证解锁 */
  function presetOpen(i){
    if(!PRESETS[i]||!PRESETS[i].premium) return true;
    var p = (window.Pass&&Pass.state);
    return !!(p&&p.unlocked&&p.unlocked.indexOf(i)>=0);
  }

  function base(){
    return {
      body:'#FFFFFF', belly:'#102A45', stripe:'#B08A48', tail:'#102A45', engine:'#FFFFFF',
      wing:'#D8DDE0', text:'#102A45', style:'cheatline', tailPattern:'sash',
      logo:'wing', logoColor:'#B08A48', logoLetter:'A', title:'云雀航空', sub:'SKYLARK AIRLINES',
      showTitle:true, winglet:true, showReg:true,
      linePos:0.30, lineWeight:0.055, winColor:'#2C3945'
    };
  }

  function clone(o){return JSON.parse(JSON.stringify(o));}

  /* 存档里的涂装字段可能被写坏（老版本字段含义不同、手改、跨版本合并），
     渲染前统一过一遍：颜色必须是 #hex、枚举必须在表里、滑杆必须有界。
     否则一个坏字段就能让整个机队页白屏。 */
  var COLOR_KEYS=['body','belly','stripe','tail','engine','wing','text','logoColor','winColor'];
  var NUM_RANGE={linePos:[0,1],lineWeight:[0.005,0.25]};
  function normalize(lv){
    var d=base(), out={}, k;
    if(!lv||typeof lv!=='object') return d;
    /* 先原样拷一份，保住引擎还不认识的新字段，再逐个修正已知字段 */
    for(k in lv){ if(Object.prototype.hasOwnProperty.call(lv,k)) out[k]=lv[k]; }
    for(k in d){ if(Object.prototype.hasOwnProperty.call(d,k) && out[k]===undefined) out[k]=d[k]; }
    COLOR_KEYS.forEach(function(c){ if(!U.isHex(out[c])) out[c]=d[c]; });
    if(!STYLES.some(function(s){return s[0]===out.style;})) out.style=d.style;
    if(!TAILS.some(function(s){return s[0]===out.tailPattern;})) out.tailPattern=d.tailPattern;
    if(!LOGOS.some(function(s){return s[0]===out.logo;})) out.logo=d.logo;
    if(typeof out.logoLetter!=='string'||!out.logoLetter) out.logoLetter='A';
    out.logoLetter=out.logoLetter.slice(0,2);
    ['linePos','lineWeight'].forEach(function(nk){
      var v=+out[nk], r=NUM_RANGE[nk];
      out[nk]=isFinite(v)?Math.max(r[0],Math.min(r[1],v)):d[nk];
    });
    ['showTitle','winglet','showReg'].forEach(function(bk){ out[bk]=!!out[bk]; });
    ['title','sub'].forEach(function(tk){ if(typeof out[tk]!=='string') out[tk]=d[tk]; });
    return out;
  }

  /* 样式/图案/航徽表统一从渲染器取，避免两边不同步 */
  var STYLES=(window.ACRender&&ACRender.STYLES)||[['cheatline','腰线'],['belly','双色'],['swoosh','切角'],['wave','波浪'],['twotone','斜分'],['gradient','渐变'],['retro','复古'],['plain','纯色']];
  var TAILS=(window.ACRender&&ACRender.TAILS)||[['solid','纯色'],['split','斜切'],['sash','斜带'],['chevron','人字'],['wave','波浪'],['sunburst','放射'],['dots','圆点'],['flag','条纹'],['grad','渐变']];
  var LOGOS=(window.ACRender&&ACRender.LOGOS)||[['wing','翼'],['star','星'],['circle','环'],['tri','三角'],['chev','双箭'],['bird','飞鸟'],['globe','地球'],['letter','字母']];

  var LBL2KEY={'机身':'body','机腹':'belly','腰线':'stripe','尾翼':'tail','发动机':'engine','文字':'text','机翼':'wing','舷窗':'winColor'};

  function colorRow(key,label,lv,rerender){
    var sw = PALETTE.map(function(c){
      return '<i class="sw'+(lv[key]===c?' on':'')+'" data-c="'+c+'" style="background:'+c+'"></i>';
    }).join('');
    return '<div class="lv-line" style="align-items:center">'+
      '<label style="width:52px">'+label+'</label>'+
      '<div class="swatches" style="flex:1">'+sw+
        '<span class="sw-custom"><input type="color" value="'+lv[key]+'" data-custom="'+key+'"></span>'+
      '</div></div>';
  }

  function sliderRow(key,label,lv,min,max,step,fmt){
    var v=(lv[key]!=null)?lv[key]:(key==='linePos'?0.30:0.055);
    return '<div class="lv-slider">'+
      '<div class="lv-slider-hd"><label>'+label+'</label><span class="val" data-val="'+key+'">'+fmt(v)+'</span></div>'+
      '<input type="range" class="lv-range" min="'+min+'" max="'+max+'" step="'+step+'" value="'+v+'" data-range="'+key+'">'+
      '</div>';
  }
  function pctFmt(v){return Math.round(v*100)+'%';}

  function editor(el, initial, opts){
    opts = opts||{};
    var lv = normalize(initial);
    var previewType = opts.type||'C909';
    var onChange = opts.onChange||function(){};

    el.innerHTML =
      '<div class="lv-col-left">'+
        '<div class="lv-stage">'+
          '<div class="lv-badge" id="lv-badge">LIVERY PREVIEW</div>'+
          '<div class="lv-preview" id="lv-preview"></div>'+
          '<div class="lv-caption" id="lv-caption"></div>'+
        '</div>'+
        '<div class="lv-group"><h4>预设方案</h4><div class="preset-row" id="lv-presets"></div>'+
          '<div class="lv-line mt12"><label>预览机型</label><div class="seg-sm" id="lv-type">'+
            '<button data-t="C909" class="on">C909</button><button data-t="A320neo">A320neo</button><button data-t="B789">B787-9</button><button data-t="A388">A380</button>'+
          '</div></div>'+
        '</div>'+
        '<div class="lv-group"><h4>涂装样式</h4><div class="seg-sm" id="lv-style">'+
          STYLES.map(function(s){return '<button data-s="'+s[0]+'"'+(lv.style===s[0]?' class="on"':'')+'>'+s[1]+'</button>';}).join('')+
        '</div></div>'+
        '<div class="lv-group"><h4>垂尾图案</h4><div class="seg-sm" id="lv-tail">'+
          TAILS.map(function(s){return '<button data-s="'+s[0]+'"'+(lv.tailPattern===s[0]?' class="on"':'')+'>'+s[1]+'</button>';}).join('')+
        '</div></div>'+
      '</div>'+
      '<div class="lv-controls">'+
        '<div class="lv-group"><h4>配色</h4>'+
          colorRow('body','机身',lv)+
          colorRow('belly','机腹',lv)+
          colorRow('stripe','腰线',lv)+
          colorRow('tail','尾翼',lv)+
          colorRow('engine','发动机',lv)+
          colorRow('wing','机翼',lv)+
          colorRow('winColor','舷窗',lv)+
          colorRow('text','文字',lv)+
        '</div>'+
        '<div class="lv-group"><h4>腰线与细节</h4>'+
          sliderRow('linePos','腰线高度',lv,0.14,0.52,0.01,pctFmt)+
          sliderRow('lineWeight','腰线粗细',lv,0.02,0.12,0.005,pctFmt)+
          '<div class="lv-line"><label>注册号</label><div class="seg-sm" id="lv-showreg">'+
            '<button data-v="1"'+(lv.showReg!==false?' class="on"':'')+'>显示</button>'+
            '<button data-v="0"'+(lv.showReg===false?' class="on"':'')+'>隐藏</button></div></div>'+
          '<div class="lv-line"><label>翼梢小翼</label><div class="seg-sm" id="lv-winglet2">'+
            '<button data-v="1"'+(lv.winglet!==false?' class="on"':'')+'>有</button>'+
            '<button data-v="0"'+(lv.winglet===false?' class="on"':'')+'>无</button></div></div>'+
        '</div>'+
        '<div class="lv-group"><h4>航徽</h4><div class="logo-grid" id="lv-logo">'+
          LOGOS.map(function(l){
            return '<div class="logo-opt'+(lv.logo===l[0]?' on':'')+'" data-l="'+l[0]+'" title="'+l[1]+'">'+ACRender.mark(l[0],'#16202B',16,lv.logoLetter)+'</div>';
          }).join('')+
        '</div><div class="lv-line mt8"><label>航徽颜色</label><div class="swatches">'+
          ['#FFFFFF','#B08A48','#C0453C','#102A45','#166F6B','#17191B'].map(function(c){
            return '<i class="sw'+(lv.logoColor===c?' on':'')+'" data-lc="'+c+'" style="background:'+c+'"></i>';
          }).join('')+
        '</div></div></div>'+
        '<div class="lv-group"><h4>机身文字</h4>'+
          '<div class="lv-line"><label>主标题</label><input class="lv-input" id="lv-title" maxlength="14" value="'+U.esc(lv.title)+'" style="width:170px;height:30px;border:1px solid #D2CCBC;border-radius:3px;padding:0 8px;font-size:12.5px;font-weight:600"></div>'+
          '<div class="lv-line"><label>副标题</label><input class="lv-input" id="lv-sub" maxlength="24" value="'+U.esc(lv.sub||'')+'" style="width:170px;height:30px;border:1px solid #D2CCBC;border-radius:3px;padding:0 8px;font-size:12px"></div>'+
          '<div class="lv-line"><label>显示文字</label><div class="seg-sm" id="lv-showtitle"><button data-v="1"'+(lv.showTitle?' class="on"':'')+'>显示</button><button data-v="0"'+(!lv.showTitle?' class="on"':'')+'>隐藏</button></div></div>'+
        '</div>'+
      '</div>';

    var stage = el.querySelector('#lv-preview');
    var badge = el.querySelector('#lv-badge');
    var caption = el.querySelector('#lv-caption');

    el.querySelector('#lv-presets').innerHTML = PRESETS.map(function(p,i){
      var open=presetOpen(i);
      return '<div class="preset'+(open?'':' locked')+'" data-p="'+i+'" title="'+p.name+(open?'':' · 通行证限定')+'" style="background:'+p.lv.body+'">'+
        '<span style="background:'+p.lv.tail+'"></span>'+(open?'':'<i class="preset-lock"></i>')+'</div>';
    }).join('');

    function draw(){
      stage.innerHTML = ACRender.render(previewType, lv);
      var t = AC_BY_ID[previewType];
      badge.textContent = (lv.title||'AIRLINE').toUpperCase()+' · '+t.short;
      caption.textContent = t.name+' · '+t.seats+' 座 · '+t.range.toLocaleString()+' km';
      onChange(lv);
    }

    el.querySelectorAll('.swatches .sw').forEach(function(sw){
      sw.onclick=function(){
        var row = sw.parentElement.parentElement;
        var label = row.querySelector('label').textContent;
        if(sw.dataset.lc){lv.logoColor=sw.dataset.lc;}
        else if(LBL2KEY[label]){lv[LBL2KEY[label]]=sw.dataset.c;}
        // 更新选中态
        sw.parentElement.querySelectorAll('.sw').forEach(function(x){x.classList.remove('on');});
        sw.classList.add('on');
        draw();
      };
    });
    el.querySelectorAll('input[data-custom]').forEach(function(inp){
      inp.oninput=function(){lv[this.dataset.custom]=this.value; draw();};
    });
    el.querySelectorAll('input[data-range]').forEach(function(inp){
      var key=inp.dataset.range;
      var out=el.querySelector('[data-val="'+key+'"]');
      inp.oninput=function(){
        lv[key]=parseFloat(this.value);
        if(out) out.textContent=pctFmt(lv[key]);
        draw();
      };
    });
    el.querySelectorAll('.preset').forEach(function(p){
      p.onclick=function(){
        if(this.classList.contains('locked')){
          if(window.UI) UI.toast('限定涂装未解锁','在「通行证」里领取后即可使用','bad');
          return;
        }
        var pr=PRESETS[+this.dataset.p];
        var keep={title:lv.title,sub:lv.sub,logoLetter:lv.logoLetter,showTitle:lv.showTitle,winglet:lv.winglet};
        lv=Object.assign(clone(pr.lv),keep);
        if(lv.linePos==null) lv.linePos=0.30;
        if(lv.lineWeight==null) lv.lineWeight=0.055;
        // 同步控件
        el.querySelectorAll('.seg-sm button').forEach(function(b){
          if(b.dataset.s) b.classList.toggle('on', (b.parentElement.id==='lv-style'?lv.style:lv.tailPattern)===b.dataset.s);
        });
        el.querySelectorAll('.logo-opt').forEach(function(o){o.classList.toggle('on',o.dataset.l===lv.logo);});
        paintSwatches();
        draw();
      };
    });
    el.querySelectorAll('#lv-style button').forEach(function(b){
      b.onclick=function(){
        lv.style=this.dataset.s;
        el.querySelectorAll('#lv-style button').forEach(function(x){x.classList.remove('on');});
        this.classList.add('on'); draw();
      };
    });
    el.querySelectorAll('#lv-tail button').forEach(function(b){
      b.onclick=function(){
        lv.tailPattern=this.dataset.s;
        el.querySelectorAll('#lv-tail button').forEach(function(x){x.classList.remove('on');});
        this.classList.add('on'); draw();
      };
    });
    el.querySelectorAll('.logo-opt').forEach(function(o){
      o.onclick=function(){
        lv.logo=this.dataset.l;
        el.querySelectorAll('.logo-opt').forEach(function(x){x.classList.remove('on');});
        this.classList.add('on');
        el.querySelectorAll('.logo-opt').forEach(function(x){
          x.innerHTML=ACRender.mark(x.dataset.l,'#16202B',16,lv.logoLetter);
        });
        draw();
      };
    });
    el.querySelectorAll('#lv-type button').forEach(function(b){
      b.onclick=function(){
        previewType=this.dataset.t;
        el.querySelectorAll('#lv-type button').forEach(function(x){x.classList.remove('on');});
        this.classList.add('on'); draw();
      };
    });
    var ti=el.querySelector('#lv-title'), si=el.querySelector('#lv-sub');
    ti.oninput=function(){lv.title=this.value; draw();};
    si.oninput=function(){lv.sub=this.value; draw();};
    el.querySelectorAll('#lv-showtitle button').forEach(function(b){
      b.onclick=function(){
        lv.showTitle=this.dataset.v==='1';
        el.querySelectorAll('#lv-showtitle button').forEach(function(x){x.classList.remove('on');});
        this.classList.add('on'); draw();
      };
    });
    el.querySelectorAll('#lv-winglet2 button').forEach(function(b){
      b.onclick=function(){
        lv.winglet=this.dataset.v==='1';
        el.querySelectorAll('#lv-winglet2 button').forEach(function(x){x.classList.remove('on');});
        this.classList.add('on'); draw();
      };
    });
    el.querySelectorAll('#lv-showreg button').forEach(function(b){
      b.onclick=function(){
        lv.showReg=this.dataset.v==='1';
        el.querySelectorAll('#lv-showreg button').forEach(function(x){x.classList.remove('on');});
        this.classList.add('on'); draw();
      };
    });

    function paintSwatches(){
      el.querySelectorAll('.swatches .sw').forEach(function(sw){
        var row=sw.parentElement.parentElement, label=row.querySelector('label').textContent;
        if(sw.dataset.lc) sw.classList.toggle('on', lv.logoColor===sw.dataset.lc);
        else if(LBL2KEY[label]) sw.classList.toggle('on', lv[LBL2KEY[label]]===sw.dataset.c);
      });
      el.querySelectorAll('input[data-custom]').forEach(function(inp){
        var v=lv[inp.dataset.custom];
        if(v) inp.value=v;
      });
      el.querySelectorAll('input[data-range]').forEach(function(inp){
        var key=inp.dataset.range;
        var v=(lv[key]!=null)?lv[key]:(key==='linePos'?0.30:0.055);
        inp.value=v;
        var out=el.querySelector('[data-val="'+key+'"]');
        if(out) out.textContent=pctFmt(v);
      });
      el.querySelectorAll('#lv-showreg button').forEach(function(b){b.classList.toggle('on',(lv.showReg!==false)=== (b.dataset.v==='1'));});
      el.querySelectorAll('#lv-winglet2 button').forEach(function(b){b.classList.toggle('on',(lv.winglet!==false)=== (b.dataset.v==='1'));});
      var t1=el.querySelector('#lv-title'), t2=el.querySelector('#lv-sub');
      if(t1) t1.value=lv.title; if(t2) t2.value=lv.sub||'';
      el.querySelectorAll('.logo-opt').forEach(function(x){
        x.innerHTML=ACRender.mark(x.dataset.l,'#16202B',16,lv.logoLetter);
        x.classList.toggle('on', x.dataset.l===lv.logo);
      });
      el.querySelectorAll('#lv-style button').forEach(function(b){b.classList.toggle('on',b.dataset.s===lv.style);});
      el.querySelectorAll('#lv-tail button').forEach(function(b){b.classList.toggle('on',b.dataset.s===lv.tailPattern);});
    }

    draw();

    return {
      get:function(){return lv;},
      apply:function(next,draw2){lv=Object.assign(lv,next);paintSwatches();if(draw2!==false)draw();},
      setType:function(t){previewType=t;draw();}
    };
  }

  function random(seedTitle){
    var r=U.rng('lv'+(seedTitle||'')+Math.random());
    var lv=base();
    lv.body=U.pick(['#FFFFFF','#F4F1E8','#102A45','#17191B','#F2E7D5','#E8E4D8'],r);
    lv.tail=U.pick(['#102A45','#C0453C','#166F6B','#B08A48','#7B4B8F','#1B1E22'],r);
    lv.stripe=U.pick(['#B08A48','#C0453C','#166F6B','#D8DDE0','#DFA23C'],r);
    lv.belly=U.pick(['#102A45','#C0453C','#166F6B','#D8DDE0','#1B1E22'],r);
    lv.engine=U.pick([lv.body,lv.tail,'#FFFFFF'],r);
    lv.text=U.lum(lv.body)>0.6?'#16202B':'#FFFFFF';
    lv.style=U.pick(STYLES.map(function(s){return s[0];}),r);
    lv.tailPattern=U.pick(TAILS.map(function(s){return s[0];}),r);
    lv.logo=U.pick(LOGOS.map(function(s){return s[0];}),r);
    lv.logoColor=U.lum(lv.tail)>0.6?'#16202B':'#FFFFFF';
    lv.winColor=U.pick(['#2C3945','#1B232B','#37474F','#243447'],r);
    lv.linePos=U.rand(0.22,0.42);
    lv.lineWeight=U.rand(0.035,0.085);
    lv.title=seedTitle||'云雀航空';
    return lv;
  }

  /* ---------- 单机彩绘（v3.1.0） ---------- */
  function canUsePaint(id){
    var p=(window.PAINT_BY_ID||{})[id];
    if(!p) return false;
    if(p.unlock==='start') return true;
    if(p.unlock==='research') return !!(window.Research&&Research.has('paint'));
    if(p.unlock==='pass'){
      var st=window.Pass&&Pass.state;
      return !!(st&&st.paints&&st.paints.indexOf(id)>=0);
    }
    return false;
  }
  function paints(){
    var all=(window.PAINTS||[]).slice();
    /* v4.0：把玩家自绘的方案接在预设后面一起列出 */
    if(window.State&&State.customPaints){
      try{
        State.customPaints().forEach(function(c){
          if(c&&c.id&&window.PAINT_BY_ID&&PAINT_BY_ID[c.id]) all.push(PAINT_BY_ID[c.id]);
        });
      }catch(e){}
    }
    return all.map(function(p){
      return {p:p,open:canUsePaint(p.id)};
    });
  }
  /* 渲染某架飞机时用哪套涂装：所属公司的标准涂装 + 这架飞机的彩绘 */
  function forAircraft(a,opLivery){
    var lv=normalize(opLivery);
    lv.paint=(a&&a.paint&&canUsePaint(a.paint))?a.paint:null;
    return lv;
  }

  window.Livery = {base:base, clone:clone, normalize:normalize, editor:editor, random:random, PRESETS:PRESETS, PALETTE:PALETTE, presetOpen:presetOpen,
    canUsePaint:canUsePaint, paints:paints, forAircraft:forAircraft};
})();
