/* ============================================================
   音频引擎  v3.1.0
   ------------------------------------------------------------
   全部用 WebAudio 实时合成，不加载任何音频文件：
   B 站 Toy 里外链音频容易被拦，包体也不想多几 MB，
   所以背景音乐与音效都是算出来的。

   BGM：72 BPM 的 chill 循环 —— Am7 / Fmaj7 / Cmaj7 / G6
        Pad 铺底 + Bass + 八分琶音 + 反馈延迟
   SFX：click / ok / bad / coin / pop / buy / lvl / notify

   音量与开关写在 localStorage，跨会话保留。
   ============================================================ */
window.Sound = (function () {
  'use strict';

  var KEY = 'audio';
  var ctx = null, master = null, bgmBus = null, sfxBus = null;
  var delayNode = null, delayWet = null, comp = null;
  var on = true, bgmVol = 0.38, sfxVol = 0.62;
  var bgmOn = false, schedTimer = null, nextBar = 0, barIdx = 0;
  var BPM = 72, BEAT = 60 / BPM, BAR = BEAT * 4;
  var unlocked = false;
  var lastClickAt = 0;

  /* ---------- 音高 ---------- */
  function hz(m) { return 440 * Math.pow(2, (m - 69) / 12); }

  /* ---------- 偏好读写 ---------- */
  function loadCfg() {
    var c = window.U && U.store ? U.store.get(KEY, null) : null;
    if (c && typeof c === 'object') {
      if (typeof c.on === 'boolean') on = c.on;
      if (typeof c.bgm === 'number') bgmVol = Math.max(0, Math.min(1, c.bgm));
      if (typeof c.sfx === 'number') sfxVol = Math.max(0, Math.min(1, c.sfx));
    }
  }
  function saveCfg() {
    if (window.U && U.store) U.store.set(KEY, { on: on, bgm: bgmVol, sfx: sfxVol });
  }

  /* ---------- 图的搭建 ---------- */
  function ensure() {
    if (ctx) return ctx;
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try { ctx = new AC(); } catch (e) { return null; }

    /* 轻压缩，防止琶音叠加时削顶 */
    comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.knee.value = 22;
    comp.ratio.value = 3.2;
    comp.attack.value = 0.004;
    comp.release.value = 0.22;

    master = ctx.createGain();
    master.gain.value = 1;

    bgmBus = ctx.createGain();
    bgmBus.gain.value = bgmVol * 0.55;

    sfxBus = ctx.createGain();
    sfxBus.gain.value = sfxVol;

    /* 一点空间感：延迟 + 湿声 */
    delayNode = ctx.createDelay(1.0);
    delayNode.delayTime.value = BEAT * 0.75;
    var fb = ctx.createGain(); fb.gain.value = 0.30;
    delayWet = ctx.createGain(); delayWet.gain.value = 0.20;
    delayNode.connect(fb); fb.connect(delayNode);
    delayNode.connect(delayWet); delayWet.connect(master);

    bgmBus.connect(comp);
    sfxBus.connect(comp);
    comp.connect(master);
    master.connect(ctx.destination);
    return ctx;
  }

  function resume() {
    if (!ctx) return;
    if (ctx.state === 'suspended') { try { ctx.resume(); } catch (e) {} }
  }

  /* ---------- 基础发声 ---------- */
  function tone(opt) {
    if (!ctx) return;
    var t0 = opt.when != null ? opt.when : ctx.currentTime;
    var dur = opt.dur || 0.2;
    var osc = ctx.createOscillator();
    var g = ctx.createGain();
    osc.type = opt.type || 'triangle';
    osc.frequency.setValueAtTime(opt.freq, t0);
    if (opt.to) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, opt.to), t0 + dur * (opt.glide || 1));
    }
    if (opt.detune) osc.detune.value = opt.detune;

    var peak = opt.gain != null ? opt.gain : 0.2;
    var atk = opt.atk != null ? opt.atk : 0.008;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t0 + atk);
    if (opt.hold) g.gain.setValueAtTime(Math.max(0.0002, peak), t0 + atk + opt.hold);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    var node = osc;
    if (opt.lp) {
      var f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.setValueAtTime(opt.lp, t0);
      if (opt.lpTo) f.frequency.linearRampToValueAtTime(opt.lpTo, t0 + dur);
      f.Q.value = opt.q != null ? opt.q : 0.8;
      osc.connect(f); node = f;
    }
    node.connect(g);
    g.connect(opt.bus || sfxBus);
    if (opt.send) { var s = ctx.createGain(); s.gain.value = opt.send; g.connect(s); s.connect(delayNode); }
    osc.start(t0);
    osc.stop(t0 + dur + 0.03);
  }

  function noise(opt) {
    if (!ctx) return;
    var t0 = opt.when != null ? opt.when : ctx.currentTime;
    var dur = opt.dur || 0.05;
    var n = Math.max(1, Math.floor(ctx.sampleRate * dur));
    var buf = ctx.createBuffer(1, n, ctx.sampleRate);
    var d = buf.getChannelData(0);
    for (var i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    var src = ctx.createBufferSource(); src.buffer = buf;
    var f = ctx.createBiquadFilter();
    f.type = opt.hp ? 'highpass' : 'bandpass';
    f.frequency.value = opt.freq || 1800;
    f.Q.value = opt.q != null ? opt.q : 0.9;
    var g = ctx.createGain(); g.gain.value = opt.gain != null ? opt.gain : 0.12;
    src.connect(f); f.connect(g); g.connect(opt.bus || sfxBus);
    src.start(t0);
  }

  /* ---------- 音效表 ---------- */
  var SFX = {
    click: function (t) {
      tone({ freq: 1180, to: 900, dur: 0.045, type: 'triangle', gain: 0.055, atk: 0.002, when: t });
      noise({ freq: 3200, dur: 0.03, gain: 0.030, when: t });
    },
    nav: function (t) {
      tone({ freq: 620, to: 880, dur: 0.10, type: 'sine', gain: 0.07, when: t });
    },
    pop: function (t) {
      tone({ freq: 420, to: 760, dur: 0.10, type: 'sine', gain: 0.085, when: t });
      noise({ freq: 2200, dur: 0.04, gain: 0.04, when: t });
    },
    ok: function (t) {
      tone({ freq: hz(76), dur: 0.16, type: 'triangle', gain: 0.11, when: t });
      tone({ freq: hz(83), dur: 0.26, type: 'triangle', gain: 0.095, when: t + 0.075, send: 0.25 });
    },
    bad: function (t) {
      tone({ freq: 300, to: 150, dur: 0.20, type: 'sawtooth', gain: 0.075, lp: 1400, lpTo: 620, when: t });
      tone({ freq: 148, to: 96, dur: 0.24, type: 'sine', gain: 0.07, when: t + 0.03 });
    },
    /* 事故：两声低沉的报警音，别做得太刺耳 */
    alarm: function (t) {
      tone({ freq: 430, to: 350, dur: 0.26, type: 'square', gain: 0.048, lp: 1100, when: t });
      tone({ freq: 430, to: 350, dur: 0.26, type: 'square', gain: 0.048, lp: 1100, when: t + 0.34 });
      tone({ freq: 96, dur: 0.5, type: 'sine', gain: 0.06, when: t + 0.02 });
      noise({ freq: 700, dur: 0.45, gain: 0.022, when: t + 0.1 });
    },
    coin: function (t) {
      tone({ freq: hz(88), dur: 0.085, type: 'triangle', gain: 0.10, when: t });
      tone({ freq: hz(95), dur: 0.20, type: 'triangle', gain: 0.085, when: t + 0.070, send: 0.3 });
    },
    buy: function (t) {
      [72, 76, 79, 84].forEach(function (m, i) {
        tone({ freq: hz(m), dur: 0.19, type: 'triangle', gain: 0.085, when: t + i * 0.055, send: 0.25 });
      });
    },
    lvl: function (t) {
      [60, 64, 67, 72, 76, 79].forEach(function (m, i) {
        tone({ freq: hz(m), dur: 0.34, type: 'triangle', gain: 0.080, when: t + i * 0.062, send: 0.35 });
      });
      noise({ freq: 5200, dur: 0.5, gain: 0.028, q: 0.6, when: t + 0.1 });
    },
    notify: function (t) {
      tone({ freq: hz(84), dur: 0.13, type: 'sine', gain: 0.085, when: t });
      tone({ freq: hz(79), dur: 0.22, type: 'sine', gain: 0.070, when: t + 0.11, send: 0.3 });
    }
  };

  var lastPlayAt = {};
  function play(name) {
    if (!on || sfxVol <= 0.001) return;
    if (!ensure()) return;
    /* 同名音效 130ms 内不重复，避免连点或连续 toast 叠成噪音 */
    var now = (window.performance && performance.now ? performance.now() : Date.now());
    if (lastPlayAt[name] && now - lastPlayAt[name] < 130) return;
    lastPlayAt[name] = now;
    resume();
    var f = SFX[name] || SFX.click;
    try { f(ctx.currentTime + 0.005); } catch (e) {}
  }

  /* ---------- BGM ---------- */
  var PROG = [
    { bass: 45, pad: [57, 60, 64, 67], arp: [69, 72, 76, 79] },  /* Am7  */
    { bass: 41, pad: [53, 57, 60, 64], arp: [65, 69, 72, 76] },  /* Fmaj7*/
    { bass: 36, pad: [48, 52, 55, 59], arp: [64, 67, 72, 76] },  /* Cmaj7*/
    { bass: 43, pad: [55, 59, 62, 64], arp: [67, 71, 74, 79] }   /* G6   */
  ];

  function scheduleBar(t0, ch, idx) {
    /* Pad：两个失谐三角波，慢起慢收 */
    ch.pad.forEach(function (m, i) {
      var start = t0 + i * 0.02;
      tone({ freq: hz(m), dur: BAR + 0.9, type: 'triangle', gain: 0.030,
        atk: 0.55, hold: BAR * 0.62, lp: 1050, detune: -6, bus: bgmBus, when: start });
      tone({ freq: hz(m), dur: BAR + 0.9, type: 'triangle', gain: 0.024,
        atk: 0.62, hold: BAR * 0.60, lp: 900, detune: 7, bus: bgmBus, when: start + 0.03 });
    });

    /* Bass：1、3 拍 */
    [0, 2].forEach(function (b, i) {
      tone({ freq: hz(ch.bass - (i ? 0 : 0)), dur: BEAT * 1.85, type: 'sine',
        gain: 0.115, atk: 0.02, hold: BEAT * 0.9, lp: 420,
        bus: bgmBus, when: t0 + b * BEAT });
      tone({ freq: hz(ch.bass + 12), dur: BEAT * 0.5, type: 'sine',
        gain: 0.032, atk: 0.01, bus: bgmBus, when: t0 + b * BEAT + 0.01 });
    });

    /* Arp：八分音符，音符在四音里绕 */
    for (var s = 0; s < 8; s++) {
      var m = ch.arp[(s + idx) % 4] + (s === 5 ? 12 : 0);
      tone({ freq: hz(m), dur: 0.42, type: 'triangle', gain: s % 2 ? 0.030 : 0.042,
        atk: 0.006, lp: 2400, bus: bgmBus, send: 0.30,
        when: t0 + s * BEAT * 0.5 });
    }

    /* 每两小节一次铃音点缀 */
    if (idx % 2 === 1) {
      tone({ freq: hz(ch.arp[0] + 24), dur: 1.5, type: 'sine', gain: 0.026,
        atk: 0.01, bus: bgmBus, send: 0.45, when: t0 + BEAT * 3.5 });
    }
  }

  function tick() {
    if (!ctx || !bgmOn) return;
    var now = ctx.currentTime;
    if (nextBar < now - 0.8) nextBar = now + 0.1;   /* 标签页被挂起后追平 */
    while (nextBar < now + 1.4) {
      try { scheduleBar(nextBar, PROG[barIdx % PROG.length], barIdx); } catch (e) {}
      barIdx++;
      nextBar += BAR;
    }
  }

  function startBgm() {
    if (bgmOn) return;
    if (!ensure()) return;
    resume();
    bgmOn = true;
    barIdx = 0;
    nextBar = ctx.currentTime + 0.12;
    /* 从静音/暂停回来时，把总线音量推回设定值 */
    try { bgmBus.gain.cancelScheduledValues(ctx.currentTime); } catch (e) {}
    bgmBus.gain.setTargetAtTime(bgmVol * 0.55, ctx.currentTime, 0.12);
    tick();
    if (schedTimer) clearInterval(schedTimer);
    schedTimer = setInterval(tick, 240);
  }

  function stopBgm() {
    bgmOn = false;
    if (schedTimer) { clearInterval(schedTimer); schedTimer = null; }
    /* 已排进队列的音自然收尾（最多一小节），不做硬切，避免爆音 */
    if (bgmBus && ctx) {
      try {
        bgmBus.gain.cancelScheduledValues(ctx.currentTime);
        bgmBus.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.25);
        setTimeout(function () {
          if (!bgmOn && bgmBus) bgmBus.gain.value = bgmVol * 0.55;
        }, 900);
      } catch (e) {}
    }
  }

  /* ---------- 对外 ---------- */
  var S = {
    /* 首次用户手势时调用：创建上下文、开 BGM */
    unlock: function () {
      if (unlocked) { resume(); return; }
      unlocked = true;
      if (!ensure()) return;
      resume();
      if (on) startBgm();
      S.syncIcon();
    },
    play: play,
    bgm: {
      start: function () { if (on) startBgm(); },
      stop: stopBgm,
      playing: function () { return bgmOn; }
    },
    enabled: function () { return on; },
    setEnabled: function (v) {
      on = !!v;
      if (!on) { stopBgm(); if (master) master.gain.value = 0; }
      else {
        if (master) master.gain.value = 1;
        S.unlock();
        startBgm();
      }
      saveCfg(); S.syncIcon();
    },
    toggle: function () { S.setEnabled(!on); },
    vol: function () { return { bgm: bgmVol, sfx: sfxVol }; },
    setBgmVol: function (v) {
      bgmVol = Math.max(0, Math.min(1, v));
      if (bgmBus && ctx) bgmBus.gain.setTargetAtTime(bgmVol * 0.55, ctx.currentTime, 0.05);
      saveCfg();
    },
    setSfxVol: function (v) {
      sfxVol = Math.max(0, Math.min(1, v));
      if (sfxBus && ctx) sfxBus.gain.setTargetAtTime(sfxVol, ctx.currentTime, 0.05);
      saveCfg();
    },
    /* 顶栏图标状态 */
    syncIcon: function () {
      var el = document.getElementById('ic-audio');
      if (!el) return;
      el.classList.toggle('off', !on);
      var b = document.getElementById('btn-audio');
      if (b) b.title = on ? '声音设置（已开启）' : '声音设置（已静音）';
    },
    /* 供调试/宣传片：一次性预听 */
    preview: function (name) { play(name || 'ok'); }
  };

  loadCfg();

  /* 切到后台就停 BGM，回来再续上（省电，也避免 B 站宿主自己暂停后不同步） */
  if (document.addEventListener) {
    document.addEventListener('visibilitychange', function () {
      if (!ctx) return;
      if (document.hidden) { if (bgmOn) { S.bgm.stop(); S._wasPlaying = true; } }
      else if (S._wasPlaying && on) { S._wasPlaying = false; S.unlock(); }
    });
  }

  window.Sound = S;
  return S;
})();
