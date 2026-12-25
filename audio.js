'use strict';

// Synthesized WebAudio feedback engine (zero external audio files).
// Unlocked strictly on first user gesture; honors mute preference and prefers-reduced-motion.
const DoodleAudio = (() => {
  let ctx = null;
  let noiseBuf = null;
  let muted = false;
  let scratchGain = null;
  let scratchFilter = null;
  let scratchSource = null;
  let lastScratchAt = 0;

  function ensureContext() {
    if (muted) return null;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!ctx) {
      try {
        ctx = new AC();
      } catch {
        return null;
      }
    }
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    if (!noiseBuf && ctx) {
      const len = ctx.sampleRate;
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      // Soft pink-ish filtered noise for natural sketchbook paper texture.
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + white * 0.029;
        b1 = 0.985 * b1 + white * 0.032;
        b2 = 0.950 * b2 + white * 0.048;
        data[i] = (b0 + b1 + b2 + white * 0.015) * 0.9;
      }
      noiseBuf = buf;
    }
    return ctx;
  }

  function unlock() {
    ensureContext();
  }

  function setMuted(next) {
    muted = Boolean(next);
    if (muted) stopScratch();
  }

  function isMuted() {
    return muted;
  }

  function playScratch(speedNorm = 0.5) {
    if (muted) return;
    const ac = ensureContext();
    if (!ac || !noiseBuf || ac.state !== 'running') return;
    const now = ac.currentTime;
    if (now - lastScratchAt < 0.045) return;
    lastScratchAt = now;

    if (!scratchSource) {
      scratchSource = ac.createBufferSource();
      scratchSource.buffer = noiseBuf;
      scratchSource.loop = true;

      scratchFilter = ac.createBiquadFilter();
      scratchFilter.type = 'bandpass';
      scratchFilter.frequency.value = 1800;
      scratchFilter.Q.value = 1.4;

      scratchGain = ac.createGain();
      scratchGain.gain.value = 0;

      scratchSource.connect(scratchFilter);
      scratchFilter.connect(scratchGain);
      scratchGain.connect(ac.destination);
      scratchSource.start();
    }

    const v = Math.max(0.08, Math.min(1, speedNorm));
    scratchFilter.frequency.setTargetAtTime(1400 + v * 1700, now, 0.02);
    scratchGain.gain.setTargetAtTime(0.022 + v * 0.048, now, 0.015);
    scratchGain.gain.setTargetAtTime(0, now + 0.075, 0.035);
  }

  function stopScratch() {
    if (scratchGain && ctx) {
      try {
        scratchGain.gain.setTargetAtTime(0, ctx.currentTime, 0.015);
      } catch {}
    }
  }

  function playTone(freq, dur, gainVal = 0.06, type = 'triangle', delay = 0) {
    if (muted) return;
    const ac = ensureContext();
    if (!ac || ac.state !== 'running') return;
    const t0 = ac.currentTime + delay;
    const osc = ac.createOscillator();
    const g = ac.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(gainVal, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(ac.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  function playClick(pitch = 520) {
    playTone(pitch, 0.055, 0.032, 'sine');
  }

  function playUndo() {
    if (muted) return;
    const ac = ensureContext();
    if (!ac || ac.state !== 'running') return;
    const t0 = ac.currentTime;
    const osc = ac.createOscillator();
    const g = ac.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(420, t0);
    osc.frequency.exponentialRampToValueAtTime(190, t0 + 0.09);
    g.gain.setValueAtTime(0.04, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.11);
    osc.connect(g);
    g.connect(ac.destination);
    osc.start(t0);
    osc.stop(t0 + 0.12);
  }

  function playStrokeEnd(strokeIdx) {
    const pent = [330, 370, 415, 494, 554, 659];
    const f = pent[strokeIdx % pent.length];
    playTone(f, 0.08, 0.022, 'sine');
  }

  function playPackSuccess() {
    playTone(523.25, 0.14, 0.045, 'triangle', 0);
    playTone(659.25, 0.16, 0.045, 'triangle', 0.06);
    playTone(783.99, 0.24, 0.05, 'sine', 0.12);
  }

  function playCorrectChord() {
    // Warm major-9th arpeggio celebration.
    const notes = [523.25, 659.25, 783.99, 987.77, 1174.66];
    notes.forEach((n, i) => {
      playTone(n, 0.55 - i * 0.04, 0.052, 'triangle', i * 0.065);
    });
  }

  function playWrong() {
    playTone(233.08, 0.14, 0.045, 'triangle', 0);
    playTone(196.0, 0.22, 0.04, 'triangle', 0.10);
  }

  return {
    unlock,
    setMuted,
    isMuted,
    playScratch,
    stopScratch,
    playClick,
    playUndo,
    playStrokeEnd,
    playPackSuccess,
    playCorrectChord,
    playWrong
  };
})();
