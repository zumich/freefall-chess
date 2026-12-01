/*
 * Freefall Chess: sound effects, synthesized with the Web Audio API.
 * Short wooden "thocks" for moves and captures, a ping for check,
 * a whoosh for drops and small chimes for the start and end of a game.
 * No audio files: everything is generated, so there is nothing to license.
 */
(function (root) {
  'use strict';
  var ctx = null, master = null, noise = null, enabled = true;

  function ensure() {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return ctx; }
    var AC = root.AudioContext || root.webkitAudioContext;
    if (!AC) return null;
    try { ctx = new AC(); } catch (e) { return null; }
    master = ctx.createGain();
    master.gain.value = 0.9;
    master.connect(ctx.destination);
    // one second of white noise, reused by every sound
    noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    var d = noise.getChannelData(0);
    for (var i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return ctx;
  }

  // browsers only allow audio after a user gesture, so unlock on the first tap or key
  function unlock() { ensure(); }
  ['pointerdown', 'keydown', 'touchstart'].forEach(function (ev) {
    root.addEventListener(ev, unlock, { once: false, passive: true });
  });

  function env(gainNode, t, peak, attack, decay) {
    var g = gainNode.gain;
    g.setValueAtTime(0.0001, t);
    g.exponentialRampToValueAtTime(peak, t + attack);
    g.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }

  /* A wooden piece hitting the board: filtered noise click plus a short low body. */
  function thock(t, opts) {
    opts = opts || {};
    var pitch = opts.pitch || 1, vol = opts.vol || 1;

    var src = ctx.createBufferSource();
    src.buffer = noise;
    var bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1500 * pitch;
    bp.Q.value = 1.4;
    var hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 400;
    var g = ctx.createGain();
    env(g, t, 0.55 * vol, 0.002, 0.055);
    src.connect(bp); bp.connect(hp); hp.connect(g); g.connect(master);
    src.start(t, Math.random() * 0.5, 0.09);

    var body = ctx.createOscillator();
    body.type = 'sine';
    body.frequency.setValueAtTime(240 * pitch, t);
    body.frequency.exponentialRampToValueAtTime(120 * pitch, t + 0.06);
    var bg = ctx.createGain();
    env(bg, t, 0.5 * vol, 0.003, 0.07);
    body.connect(bg); bg.connect(master);
    body.start(t);
    body.stop(t + 0.1);

    // a faint hollow knock, which gives the board its woody ring
    var knock = ctx.createOscillator();
    knock.type = 'triangle';
    knock.frequency.value = 620 * pitch;
    var kg = ctx.createGain();
    env(kg, t, 0.12 * vol, 0.002, 0.04);
    knock.connect(kg); kg.connect(master);
    knock.start(t);
    knock.stop(t + 0.06);
  }

  function tone(t, freq, dur, vol, type) {
    var o = ctx.createOscillator();
    o.type = type || 'sine';
    o.frequency.value = freq;
    var g = ctx.createGain();
    env(g, t, vol, 0.01, dur);
    o.connect(g); g.connect(master);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  /* Air rushing past a falling piece. */
  function whoosh(t, dur) {
    var src = ctx.createBufferSource();
    src.buffer = noise;
    var bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 0.9;
    bp.frequency.setValueAtTime(2600, t);
    bp.frequency.exponentialRampToValueAtTime(500, t + dur);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.16, t + dur * 0.6);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(bp); bp.connect(g); g.connect(master);
    src.start(t, Math.random() * 0.3, dur + 0.05);
  }

  var SOUNDS = {
    move: function (t) { thock(t); },
    capture: function (t) {
      // two pieces knocking together: a sharp crack then the landing
      thock(t, { pitch: 1.5, vol: 1.15 });
      thock(t + 0.045, { pitch: 1.0, vol: 0.9 });
    },
    drop: function (t, o) {
      var fall = o && o.fall ? o.fall / 1000 : 0;
      if (fall > 0.05) whoosh(t, fall);
      thock(t + fall, { pitch: 0.9, vol: 1.05 });
    },
    check: function (t) {
      thock(t);
      SOUNDS.ping(t);
    },
    ping: function (t) {
      tone(t + 0.02, 1046, 0.16, 0.14);
      tone(t + 0.09, 1568, 0.22, 0.12);
    },
    promote: function (t) {
      thock(t);
      tone(t + 0.05, 784, 0.1, 0.1, 'triangle');
      tone(t + 0.12, 1046, 0.1, 0.1, 'triangle');
      tone(t + 0.19, 1318, 0.2, 0.1, 'triangle');
    },
    illegal: function (t) {
      tone(t, 155, 0.12, 0.19, 'square');
      tone(t + 0.13, 130, 0.14, 0.16, 'square');
    },
    start: function (t) {
      tone(t, 523, 0.18, 0.19);
      tone(t + 0.12, 784, 0.3, 0.19);
    },
    win: function (t) {
      tone(t, 523, 0.16, 0.21); tone(t + 0.13, 659, 0.16, 0.21); tone(t + 0.26, 784, 0.45, 0.22);
      tone(t + 0.26, 1046, 0.45, 0.13);
    },
    lose: function (t) {
      tone(t, 392, 0.2, 0.21); tone(t + 0.16, 330, 0.2, 0.21); tone(t + 0.32, 262, 0.5, 0.21);
    },
    draw: function (t) {
      tone(t, 523, 0.2, 0.19); tone(t + 0.16, 523, 0.35, 0.19); tone(t + 0.16, 659, 0.35, 0.11);
    }
  };

  /* play(name, delayMs, opts) */
  function play(name, delayMs, opts) {
    if (!enabled || !SOUNDS[name] || !ensure()) return;
    try { SOUNDS[name](ctx.currentTime + 0.01 + (delayMs || 0) / 1000, opts); } catch (e) { /* ignore */ }
  }

  root.FFSound = {
    play: play,
    setEnabled: function (on) { enabled = !!on; if (on) ensure(); },
    isEnabled: function () { return enabled; }
  };
})(typeof self !== 'undefined' ? self : this);
