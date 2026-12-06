/* ============================================================
   官方交流群 —— 群号只在这里维护一份
   ------------------------------------------------------------
   启动页 / 新建航司 / 加载页 / 菜单 / 关于本作 / 通行证页脚
   都从这里取，加群 / 改群号只改 GROUPS 这一处。
   ============================================================ */
(function(){
  /* 按顺序展示：① 为主群 */
  var GROUPS=[
    {no:'1108860663',tag:'1 群'},
    {no:'965840157', tag:'2 群'}
  ];
  var QQ=GROUPS[0].no, QQ2=GROUPS[1].no;
  var NAME='官方交流群';
  var SLOGAN='讨论游戏内容，获取前沿资讯，欢迎加入！';
  /* v5.0.0：这句要出现在游戏内与宣传片里，文案只维护这一处 */
  var TIP='一群若人满请加二群';

  /* 复制群号：B 站 Toy 容器里 navigator.clipboard 可能被禁，
     所以先试 Clipboard API，失败就走 textarea + execCommand 的老路。 */
  function copy(qq){
    var no=String(qq||QQ).replace(/[^\d]/g,'')||QQ;
    var done=function(ok){
      if(!window.UI||!UI.toast) return;
      if(ok) UI.toast('群号已复制',no+' · 打开 QQ 粘贴即可加群','good');
      else UI.toast('群号：'+no,'手动在 QQ 里搜索这个号码','gold');
    };
    function legacy(){
      var ok=false;
      try{
        var ta=document.createElement('textarea');
        ta.value=no;
        ta.setAttribute('readonly','');
        ta.style.cssText='position:fixed;left:-9999px;top:0;opacity:0';
        document.body.appendChild(ta);
        ta.select();
        ta.setSelectionRange(0,no.length);
        ok=document.execCommand('copy');
        document.body.removeChild(ta);
      }catch(e){ ok=false; }
      done(ok);
    }
    try{
      if(navigator.clipboard&&navigator.clipboard.writeText){
        navigator.clipboard.writeText(no).then(function(){done(true);},legacy);
      }else legacy();
    }catch(e){ legacy(); }
  }

  function cps(cls){
    var h='';
    for(var i=0;i<GROUPS.length;i++){
      h+='<button class="'+(cls||'qq-cp')+'" data-act="qq-copy" data-qq="'+GROUPS[i].no+'" '+
        'title="复制 '+GROUPS[i].tag+' 群号">'+(cls?'<b>'+GROUPS[i].no+'</b><i>复制</i>':'复制 '+GROUPS[i].tag)+'</button>';
    }
    return h;
  }

  /* 启动页：一条常驻的群信息条（两个群各一个复制按钮） */
  function bar(){
    return '<div class="qq-bar">'+
      '<span class="qq-ic">QQ</span>'+
      '<span class="qq-tx"><b>'+NAME+
        '<span class="qq-nos"><span class="qq-no">'+QQ+'</span>'+
        '<span class="qq-sep">·</span><span class="qq-no">'+QQ2+'</span></span></b>'+
        '<i>讨论游戏内容 · 获取前沿资讯 · 欢迎加入</i><em class="qq-tip">'+TIP+'</em></span>'+
      '<span class="qq-cps">'+cps()+'</span>'+
    '</div>';
  }

  /* 关于页 / 菜单：带说明的卡片 */
  function card(){
    var rows='';
    for(var i=0;i<GROUPS.length;i++){
      rows+='<div class="qq-grp">'+
        '<span class="qq-grp-tag">'+GROUPS[i].tag+'</span>'+
        '<em>'+GROUPS[i].no+'</em>'+
        '<button class="qq-grp-cp" data-act="qq-copy" data-qq="'+GROUPS[i].no+'" '+
          'title="复制 '+GROUPS[i].tag+' 群号">复制</button>'+
      '</div>';
    }
    return '<div class="qq-card">'+
      '<div class="qq-card-ic"><span class="qq-ic">QQ</span></div>'+
      '<div class="qq-card-bd">'+
        '<b>'+NAME+'</b>'+
        '<div class="qq-grps">'+rows+'</div>'+
        '<p>'+SLOGAN+'</p>'+
        '<p class="qq-card-sub">版本更新的第一手消息、玩法讨论、报 bug、机型与涂装许愿都在群里；'+
          '遇到存档问题也可以在群里直接找人看。<b>'+TIP+'</b>。</p>'+
      '</div>'+
    '</div>';
  }

  /* 新建航司 / 页脚：一行小字，不抢戏 */
  function mini(){
    return '<span class="qq-mini-wrap">'+
      '<button class="qq-mini" data-act="qq-copy" data-qq="'+QQ+'" title="点击复制群号">'+
      '<span class="qq-ic sm">QQ</span>'+NAME+' <b>'+QQ+'</b><i>复制</i></button>'+
      '<button class="qq-mini" data-act="qq-copy" data-qq="'+QQ2+'" title="点击复制群号">'+
      '<b>'+QQ2+'</b><i>复制</i></button>'+
      '<em class="qq-tip sm">'+TIP+'</em></span>';
  }

  /* 通行证 / 安全中心：页脚一条 */
  function foot(){
    return '<div class="qq-foot">'+
      '<span class="qq-ic sm">QQ</span>'+
      '<span>'+NAME+'</span>'+
      '<span class="qq-cp" data-act="qq-copy" data-qq="'+QQ+'">'+QQ+'</span>'+
      '<span class="qq-cp" data-act="qq-copy" data-qq="'+QQ2+'">'+QQ2+'</span>'+
      '<span class="qq-foot-tx">讨论游戏内容 · 获取前沿资讯</span>'+
      '<em class="qq-tip sm">'+TIP+'</em>'+
    '</div>';
  }

  window.Community={QQ:QQ,QQ2:QQ2,GROUPS:GROUPS,NAME:NAME,SLOGAN:SLOGAN,TIP:TIP,
    copy:copy,bar:bar,card:card,mini:mini,foot:foot};

  /* 静态页脚：脚本在 body 末尾，DOM 已经就绪 */
  function mount(){
    var b=document.getElementById('boot-qq');
    if(b) b.innerHTML=bar();
    var n=document.getElementById('new-qq');
    if(n) n.innerHTML=mini();
    var l=document.getElementById('ld-qq');
    if(l) l.innerHTML='<span class="qq-ic sm">QQ</span>'+NAME+' '+QQ+' · '+QQ2+' <em class="qq-tip sm">'+TIP+'</em>';
  }
  if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',mount);
  else mount();
})();
