/* ============================================================
   迷你压缩（LZW + base64url）
   ------------------------------------------------------------
   用途：把存档 JSON 压小之后再往云端写。
   B 站 Toy 云存储是 KV 存储，单键值通常有字节上限（常见 4–64 KB），
   一份经营到中期的存档 JSON 大概 30–60 KB，直接写很可能被服务端拒掉，
   表现出来就是一句笼统的「云存储不可用」。压缩后一般能到 1/4 左右。

   实现：UTF-8 字节流 → LZW（码字 0..255 是字面字节，256 起是字典）→
   变长整数（每 7 位一字节，最高位续位）→ base64url。
   压缩率不够（结果比原文还长）时返回 null，调用方退回原文。
   ============================================================ */
(function(){
  var P={};
  var B64='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  var R64={};
  for(var i=0;i<B64.length;i++) R64[B64.charAt(i)]=i;

  /* ---------- UTF-8 ---------- */
  function utf8Bytes(s){
    var out=[],i,c;
    for(i=0;i<s.length;i++){
      c=s.charCodeAt(i);
      if(c<0x80) out.push(c);
      else if(c<0x800){ out.push(0xC0|(c>>6),0x80|(c&63)); }
      else if(c>=0xD800&&c<=0xDBFF&&i+1<s.length){
        var c2=s.charCodeAt(i+1);
        var cp=0x10000+((c-0xD800)<<10)+(c2-0xDC00);
        out.push(0xF0|(cp>>18),0x80|((cp>>12)&63),0x80|((cp>>6)&63),0x80|(cp&63));
        i++;
      }else{ out.push(0xE0|(c>>12),0x80|((c>>6)&63),0x80|(c&63)); }
    }
    return out;
  }
  function bytesToUtf8(a){
    var s='',i=0,c;
    while(i<a.length){
      c=a[i++];
      if(c<0x80) s+=String.fromCharCode(c);
      else if(c<0xE0) s+=String.fromCharCode(((c&31)<<6)|(a[i++]&63));
      else if(c<0xF0) s+=String.fromCharCode(((c&15)<<12)|((a[i++]&63)<<6)|(a[i++]&63));
      else{
        var cp=((c&7)<<18)|((a[i++]&63)<<12)|((a[i++]&63)<<6)|(a[i++]&63);
        cp-=0x10000;
        s+=String.fromCharCode(0xD800+(cp>>10),0xDC00+(cp&1023));
      }
    }
    return s;
  }

  /* ---------- LZW ---------- */
  function lzwEnc(bytes){
    var dict={},next=256,out=[],code=0;
    var w=bytes.length?bytes[0]:-1;
    if(w<0) return [];
    for(var i=1;i<bytes.length;i++){
      var k=bytes[i];
      var key=w*256+k;
      var found=dict[key];
      if(found!==undefined){ w=found; }
      else{
        out.push(w);
        dict[key]=next++;
        w=k;
        if(next>=65536){          /* 字典满了就清空重来，避免码字无限增长 */
          dict={};next=256;
        }
      }
    }
    out.push(w);
    return out;
  }
  /* 解码用「父指针」算法，O(n) 完成。
     旧版是 dict[i]=[i] 然后用 out=out.concat(entry) 累加：
     每个码字都要把已经解出的几万个字节整个复制一遍，34 KB 的存档
     要跑 60 ms 以上，而它每次保存要被调用两次（主档 + 备份）——
     这就是「保存的时候卡一下」的真正原因。
     现在词条只记录 {前缀码, 末字节, 长度}，输出时沿父链回溯写入，
     不再有任何大数组复制。 */
  var _dp=null,_db=null,_dl=null;
  function lzwDec(codes){
    var n=codes.length;
    if(!n) return [];
    var first=codes[0];
    if(first>255) return [];
    if(!_dp||_dp.length<(1<<16)){
      _dp=new Int32Array(1<<16); _db=new Uint8Array(1<<16); _dl=new Int32Array(1<<16);
    }
    var pre=_dp, byt=_db, len=_dl, i;
    for(i=0;i<256;i++){ pre[i]=-1; byt[i]=i; len[i]=1; }
    var next=256, prev=first, out=[first];
    var buf=new Uint8Array(1<<16);        /* 回溯缓冲，够放单个词条 */
    for(i=1;i<n;i++){
      var c=codes[i], cnt=0, p, firstByte;
      if(c<next){
        /* 常规词条：顺着父链从末端往前填，再反序输出 */
        p=c;
        while(p!==-1){ buf[cnt++]=byt[p]; p=pre[p]; if(cnt>=65536) return []; }
        firstByte=buf[cnt-1];
        while(cnt>0) out.push(buf[--cnt]);
        if(next<(1<<16)){ pre[next]=prev; byt[next]=firstByte; len[next]=len[prev]+1; next++; }
      }else if(c===next){
        /* KwKwK 特例：词条 = prev 的字节 + prev 的首字节 */
        p=prev;
        while(p!==-1){ buf[cnt++]=byt[p]; p=pre[p]; if(cnt>=65536) return []; }
        firstByte=buf[cnt-1];
        var total=cnt;
        for(var q=0;q<total;q++) out.push(buf[total-1-q]);
        out.push(firstByte);
        if(next<(1<<16)){ pre[next]=prev; byt[next]=firstByte; len[next]=len[prev]+1; next++; }
      }else{
        return [];
      }
      prev=c;
    }
    return out;
  }

  /* ---------- 变长整数 ---------- */
  function pushVar(out,n){
    while(n>=0x80){ out.push((n&0x7F)|0x80); n>>=7; }
    out.push(n);
  }
  function readVar(a,p){
    var n=0,sh=0,b;
    do{ b=a[p.i++]; n|=(b&0x7F)<<sh; sh+=7; }while(b&0x80);
    return n;
  }

  function toB64(bytes){
    var s='',i;
    for(i=0;i<bytes.length;i+=3){
      var b0=bytes[i],b1=bytes[i+1],b2=bytes[i+2];
      s+=B64.charAt(b0>>2);
      s+=B64.charAt(((b0&3)<<4)|((b1===undefined?0:b1)>>4));
      if(b1===undefined) break;
      s+=B64.charAt(((b1&15)<<2)|((b2===undefined?0:b2)>>6));
      if(b2===undefined) break;
      s+=B64.charAt(b2&63);
    }
    return s;
  }
  function fromB64(s){
    var out=[],i,buf=0,bits=0;
    for(i=0;i<s.length;i++){
      var v=R64[s.charAt(i)];
      if(v===undefined) continue;
      buf=(buf<<6)|v; bits+=6;
      if(bits>=8){ bits-=8; out.push((buf>>bits)&0xFF); }
    }
    return out;
  }

  /* 压缩：返回 base64url；不值得压（不比自己小）返回 null */
  P.zip=function(str){
    try{
      if(!str) return '';
      var bytes=utf8Bytes(String(str));
      var codes=lzwEnc(bytes);
      if(codes.length*2>=bytes.length) return null;   /* 压不动就别压 */
      var buf=[];
      for(var i=0;i<codes.length;i++) pushVar(buf,codes[i]);
      return toB64(buf);
    }catch(e){ return null; }
  };
  P.unzip=function(b64){
    try{
      var a=fromB64(String(b64||''));
      var p={i:0},codes=[];
      while(p.i<a.length) codes.push(readVar(a,p));
      var bytes=lzwDec(codes);
      return bytesToUtf8(bytes);
    }catch(e){ return null; }
  };

  /* ============================================================
     真·DEFLATE（浏览器原生 CompressionStream）
     ------------------------------------------------------------
     上面那套 LZW 是给「没有原生压缩」的老 WebView 兜底的：它只认
     连续重复字节，对 JSON 这种「键名反复出现但夹着数字」的文本很吃亏。
     实测一份 136 KB 的中后期存档：LZW → 49.9 KB（3.6×），
     deflate-raw → 11.4 KB（12×）。云端每个 Toy 只有 128 个 key、
     每 value ≤ 1024 字节，差这 4 倍就直接决定「存得下 / 存不下」。
     所以云端优先走这里，失败再退回 LZW（返回 null 让调用方降级）。
     ============================================================ */
  function hasStream(){
    return typeof window.CompressionStream==='function'&&typeof window.DecompressionStream==='function';
  }
  function b64Bytes(u8){
    var s='',CH=0x8000,i;
    for(i=0;i<u8.length;i+=CH) s+=String.fromCharCode.apply(null,u8.subarray(i,i+CH));
    return btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
  }
  function unb64(s){
    s=String(s||'').replace(/-/g,'+').replace(/_/g,'/');
    while(s.length%4) s+='=';
    var bin=atob(s),u8=new Uint8Array(bin.length),i;
    for(i=0;i<bin.length;i++) u8[i]=bin.charCodeAt(i);
    return u8;
  }
  P.canDeflate=hasStream;

  /* 返回 Promise<base64url|null>；压缩后不比原文小就返回 null */
  P.deflate=function(str){
    if(!hasStream()) return Promise.resolve(null);
    try{
      /* 注意：Blob 的 part 只能是 BufferSource/Blob/字符串。
         直接塞普通数组会被当成 "1,2,3" 这样的字符串（实测会把 10KB 原文
         压成 5KB、解出来却是 35KB 的乱码），必须先用 Uint8Array 包一层。 */
      var bytes=new Uint8Array(utf8Bytes(String(str||'')));
      var stream=new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
      return new Response(stream).arrayBuffer().then(function(ab){
        var z=b64Bytes(new Uint8Array(ab));
        return (z&&z.length<bytes.length)?z:null;
      }).catch(function(){ return null; });
    }catch(e){ return Promise.resolve(null); }
  };
  P.inflate=function(b64){
    if(!hasStream()) return Promise.resolve(null);
    try{
      var u8=unb64(b64);
      var stream=new Blob([u8]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return new Response(stream).text().catch(function(){ return null; });
    }catch(e){ return Promise.resolve(null); }
  };

  window.Pack=P;
})();
