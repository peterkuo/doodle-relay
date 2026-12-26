'use strict';

// Pure-frontend URL compression codec for Doodle Relay.
// Pipeline: Ramer-Douglas-Peucker simplification -> 0..255 quantization ->
// ZigZag Delta Varint encoding -> XOR stream obfuscated prompt -> CRC16 -> Base64URL.
(function (root) {
  const CODEC_VERSION = 1;
  const MAX_STROKES = 10;
  const CANVAS_W = 480;
  const CANVAS_H = 360;
  const MAX_CUSTOM_LEN = 24;
  const MAX_CLUE_LEN = 28;
  const MAX_BYTES = 1600; // Guard against bloated/malicious hash payloads.

  const textEncoder = new TextEncoder();
  const textDecoder = new TextDecoder('utf-8', { fatal: true });

  // Truncate a string at UTF-8 code-point boundaries so encoded bytes never exceed maxBytes.
  function truncateUtf8Bytes(str, maxBytes) {
    let out = '';
    let used = 0;
    for (const ch of String(str || '')) {
      const len = textEncoder.encode(ch).length;
      if (used + len > maxBytes) break;
      out += ch;
      used += len;
    }
    return out;
  }

  function clampByte(n) {
    const r = Math.round(n);
    return r < 0 ? 0 : r > 255 ? 255 : r;
  }

  function zigzagEncode(n) {
    return (n << 1) ^ (n >> 31);
  }

  function zigzagDecode(n) {
    return (n >>> 1) ^ -(n & 1);
  }

  function writeVarint(out, val) {
    let v = val >>> 0;
    while (v >= 0x80) {
      out.push((v & 0x7f) | 0x80);
      v >>>= 7;
    }
    out.push(v);
  }

  function readVarint(bytes, state) {
    let result = 0;
    let shift = 0;
    while (state.i < bytes.length) {
      const b = bytes[state.i++];
      result |= (b & 0x7f) << shift;
      if ((b & 0x80) === 0) return result >>> 0;
      shift += 7;
      if (shift > 28) throw new Error('Invalid varint');
    }
    throw new Error('Unexpected end of data');
  }

  // Deterministic PRNG for stream XOR obfuscation and distractor choices.
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function keystreamByte(salt, round, idx) {
    // Simple non-invertible mix to keep prompt text unreadable in shared URLs.
    let h = ((salt * 0x9e37) ^ ((round + 17) * 0x85eb) ^ (idx * 0xc2b2)) >>> 0;
    h = Math.imul(h ^ (h >>> 13), 0x45d9f3b) >>> 0;
    h = (h ^ (h >>> 16)) >>> 0;
    return (h & 0xff) ^ 0x5a;
  }

  function crc16(bytes, start, end) {
    let crc = 0xffff;
    for (let i = start; i < end; i++) {
      crc ^= bytes[i] << 8;
      for (let j = 0; j < 8; j++) {
        crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
      }
    }
    return crc;
  }

  function perpDistance(p, a, b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    if (lenSq < 1e-6) return Math.hypot(p.x - a.x, p.y - a.y);
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
  }

  // Iterative Ramer-Douglas-Peucker simplification (no recursion stack overflow).
  function simplifyRDP(points, epsilon) {
    if (!points || points.length <= 2) return points ? points.slice() : [];
    const keep = new Uint8Array(points.length);
    keep[0] = 1;
    keep[points.length - 1] = 1;
    const stack = [[0, points.length - 1]];
    while (stack.length > 0) {
      const [lo, hi] = stack.pop();
      let maxDist = -1;
      let index = -1;
      for (let i = lo + 1; i < hi; i++) {
        const d = perpDistance(points[i], points[lo], points[hi]);
        if (d > maxDist) {
          maxDist = d;
          index = i;
        }
      }
      if (maxDist > epsilon && index !== -1) {
        keep[index] = 1;
        if (index - lo > 1) stack.push([lo, index]);
        if (hi - index > 1) stack.push([index, hi]);
      }
    }
    const out = [];
    for (let i = 0; i < points.length; i++) {
      if (keep[i]) out.push(points[i]);
    }
    return out;
  }

  // Quantize logical canvas coordinates to [0..255] and remove consecutive duplicates.
  function quantizeStroke(points) {
    const out = [];
    for (const p of points) {
      const qx = clampByte((p.x / CANVAS_W) * 255);
      const qy = clampByte((p.y / CANVAS_H) * 255);
      const prev = out[out.length - 1];
      if (!prev || prev.qx !== qx || prev.qy !== qy) {
        out.push({ qx, qy });
      }
    }
    if (out.length === 0 && points.length > 0) {
      out.push({
        qx: clampByte((points[0].x / CANVAS_W) * 255),
        qy: clampByte((points[0].y / CANVAS_H) * 255)
      });
    }
    return out;
  }

  function bytesToBase64Url(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) {
      bin += String.fromCharCode(bytes[i]);
    }
    return btoa(bin).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  }

  function base64UrlToBytes(str) {
    if (typeof str !== 'string' || !str || !/^[A-Za-z0-9_-]+$/.test(str)) {
      throw new Error('Invalid base64url string');
    }
    let padded = str.replaceAll('-', '+').replaceAll('_', '/');
    while (padded.length % 4) padded += '=';
    const bin = atob(padded);
    if (bin.length > MAX_BYTES) throw new Error('Payload too large');
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function pickEpsilonForBudget(strokes) {
    // Prefer crisp 1.6px simplification; gently increase epsilon if user scribbled heavily.
    const candidates = [1.6, 2.5, 3.8, 5.5, 8.0];
    for (const eps of candidates) {
      let total = 0;
      for (const s of strokes) {
        const simp = simplifyRDP(s.points, eps);
        total += quantizeStroke(simp).length;
      }
      if (total <= 380) return eps;
    }
    return 10.5;
  }

  function encodeRelay(payload) {
    const strokes = (payload.strokes || []).slice(0, MAX_STROKES).filter(s => s && s.points && s.points.length > 0);
    if (strokes.length === 0) throw new Error('At least one stroke is required');

    const isCustom = Boolean(payload.isCustom);
    const round = Math.max(1, Math.min(255, Math.floor(payload.round || 1)));
    const salt = (payload.salt !== undefined ? payload.salt : Math.floor(Math.random() * 65536)) & 0xffff;
    const langHint = payload.langHint === 'en' ? 1 : 0;
    const catIdx = Math.max(0, Math.min(3, Math.floor(payload.catIdx || 0)));
    const clueText = truncateUtf8Bytes((payload.clue || '').trim().slice(0, MAX_CLUE_LEN), 96);
    const hasClue = clueText.length > 0;

    let flags = (CODEC_VERSION & 0x07) << 5;
    if (isCustom) flags |= 0x10;
    flags |= (catIdx & 0x03) << 2;
    if (hasClue) flags |= 0x02;
    if (langHint) flags |= 0x01;

    const out = [flags, (salt >>> 8) & 0xff, salt & 0xff, round & 0xff];

    let streamIdx = 0;
    if (!isCustom) {
      const pid = Math.max(0, Math.min(255, Math.floor(payload.promptId || 0)));
      out.push(pid ^ keystreamByte(salt, round, streamIdx++));
    } else {
      const customClean = truncateUtf8Bytes((payload.customText || '').trim().slice(0, MAX_CUSTOM_LEN), 96);
      if (!customClean) throw new Error('Custom prompt cannot be empty');
      const utf8 = textEncoder.encode(customClean);
      out.push(utf8.length ^ keystreamByte(salt, round, streamIdx++));
      for (let i = 0; i < utf8.length; i++) {
        out.push(utf8[i] ^ keystreamByte(salt, round, streamIdx++));
      }
    }

    if (hasClue) {
      const clueBytes = textEncoder.encode(clueText);
      out.push(clueBytes.length ^ keystreamByte(salt, round, streamIdx++));
      for (let i = 0; i < clueBytes.length; i++) {
        out.push(clueBytes[i] ^ keystreamByte(salt, round, streamIdx++));
      }
    }

    const eps = payload.epsilon !== undefined ? payload.epsilon : pickEpsilonForBudget(strokes);
    let rawPoints = 0;
    let simplifiedPoints = 0;

    out.push(strokes.length);
    for (const s of strokes) {
      rawPoints += s.points.length;
      const qPts = quantizeStroke(simplifyRDP(s.points, eps));
      simplifiedPoints += qPts.length;
      const colorIdx = (s.colorIdx || 0) & 0x03;
      const widthIdx = (s.widthIdx !== undefined ? s.widthIdx : 1) & 0x03;
      out.push((colorIdx << 2) | widthIdx);
      writeVarint(out, qPts.length);
      out.push(qPts[0].qx, qPts[0].qy);
      let px = qPts[0].qx;
      let py = qPts[0].qy;
      for (let i = 1; i < qPts.length; i++) {
        const dx = qPts[i].qx - px;
        const dy = qPts[i].qy - py;
        writeVarint(out, zigzagEncode(dx));
        writeVarint(out, zigzagEncode(dy));
        px = qPts[i].qx;
        py = qPts[i].qy;
      }
    }

    const crc = crc16(out, 0, out.length);
    out.push((crc >>> 8) & 0xff, crc & 0xff);

    const hash = bytesToBase64Url(new Uint8Array(out));
    return {
      hash,
      bytes: out.length,
      chars: hash.length,
      strokeCount: strokes.length,
      rawPoints,
      simplifiedPoints,
      ratio: rawPoints > 0 ? Math.max(0, Math.round((1 - simplifiedPoints / rawPoints) * 100)) : 0,
      epsilon: eps
    };
  }

  function decodeRelay(encoded) {
    const clean = (encoded || '').replace(/^#/, '').replace(/^d=/, '').trim();
    const bytes = base64UrlToBytes(clean);
    if (bytes.length < 9) throw new Error('Payload too short');

    const expectedCrc = (bytes[bytes.length - 2] << 8) | bytes[bytes.length - 1];
    const actualCrc = crc16(bytes, 0, bytes.length - 2);
    if (expectedCrc !== actualCrc) throw new Error('Checksum mismatch');

    const flags = bytes[0];
    const version = (flags >>> 5) & 0x07;
    if (version !== CODEC_VERSION) throw new Error('Unsupported version');

    const isCustom = Boolean(flags & 0x10);
    const catIdx = (flags >>> 2) & 0x03;
    const hasClue = Boolean(flags & 0x02);
    const langHint = (flags & 0x01) ? 'en' : 'zh-TW';

    const salt = (bytes[1] << 8) | bytes[2];
    const round = Math.max(1, bytes[3]);

    const state = { i: 4 };
    const end = bytes.length - 2;
    let streamIdx = 0;

    let promptId = null;
    let customText = '';
    if (!isCustom) {
      if (state.i >= end) throw new Error('Missing prompt ID');
      promptId = bytes[state.i++] ^ keystreamByte(salt, round, streamIdx++);
    } else {
      if (state.i >= end) throw new Error('Missing custom length');
      const len = bytes[state.i++] ^ keystreamByte(salt, round, streamIdx++);
      if (len === 0 || len > 96 || state.i + len > end) throw new Error('Invalid custom length');
      const buf = new Uint8Array(len);
      for (let j = 0; j < len; j++) {
        buf[j] = bytes[state.i++] ^ keystreamByte(salt, round, streamIdx++);
      }
      customText = textDecoder.decode(buf);
    }

    let clue = '';
    if (hasClue) {
      if (state.i >= end) throw new Error('Missing clue length');
      const len = bytes[state.i++] ^ keystreamByte(salt, round, streamIdx++);
      if (len > 96 || state.i + len > end) throw new Error('Invalid clue length');
      const buf = new Uint8Array(len);
      for (let j = 0; j < len; j++) {
        buf[j] = bytes[state.i++] ^ keystreamByte(salt, round, streamIdx++);
      }
      clue = textDecoder.decode(buf);
    }

    if (state.i >= end) throw new Error('Missing strokes');
    const strokeCount = bytes[state.i++];
    if (strokeCount < 1 || strokeCount > MAX_STROKES) throw new Error('Invalid stroke count');

    const strokes = [];
    for (let s = 0; s < strokeCount; s++) {
      if (state.i >= end) throw new Error('Truncated stroke header');
      const styleByte = bytes[state.i++];
      const colorIdx = (styleByte >>> 2) & 0x03;
      const widthIdx = styleByte & 0x03;
      const count = readVarint(bytes, state);
      if (count < 1 || count > 2000 || state.i + 2 > end) throw new Error('Invalid point count');
      let qx = bytes[state.i++];
      let qy = bytes[state.i++];
      const points = [{
        x: (qx / 255) * CANVAS_W,
        y: (qy / 255) * CANVAS_H
      }];
      for (let p = 1; p < count; p++) {
        const dx = zigzagDecode(readVarint(bytes, state));
        const dy = zigzagDecode(readVarint(bytes, state));
        qx = Math.max(0, Math.min(255, qx + dx));
        qy = Math.max(0, Math.min(255, qy + dy));
        points.push({
          x: (qx / 255) * CANVAS_W,
          y: (qy / 255) * CANVAS_H
        });
      }
      if (state.i > end) throw new Error('Truncated stroke points');
      strokes.push({ colorIdx, widthIdx, points });
    }

    if (state.i !== end) throw new Error('Trailing bytes in payload');

    return {
      version,
      isCustom,
      catIdx,
      langHint,
      salt,
      round,
      promptId,
      customText,
      clue,
      strokes
    };
  }

  // Deterministic 4-choice option generator using salt + prompt index within category.
  function buildChoices(promptId, salt, prompts) {
    if (!Array.isArray(prompts) || promptId < 0 || promptId >= prompts.length) return [];
    const targetCat = prompts[promptId].cat;
    const pool = [];
    for (let i = 0; i < prompts.length; i++) {
      if (i !== promptId && prompts[i].cat === targetCat) pool.push(i);
    }
    const rng = mulberry32((salt << 8) ^ promptId ^ 0x4f1bbcdc);
    const chosen = [promptId];
    while (chosen.length < 4 && pool.length > 0) {
      const idx = Math.floor(rng() * pool.length);
      chosen.push(pool.splice(idx, 1)[0]);
    }
    // Fisher-Yates deterministic shuffle.
    for (let i = chosen.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = chosen[i];
      chosen[i] = chosen[j];
      chosen[j] = tmp;
    }
    return chosen;
  }

  function normalizeAnswer(str) {
    return String(str || '')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[\s\-_'".,!?;:()\[\]{}，。！？、；：「」『』（）]/g, '');
  }

  function answerHint(text, lang) {
    const clean = String(text || '').trim();
    if (!clean) return '';
    const hasCjk = /[\u3400-\u9fff]/.test(clean);
    if (hasCjk) {
      const n = [...clean.replace(/\s+/g, '')].length;
      return lang === 'zh-TW' ? n + ' 個字' : n + ' chars';
    }
    const words = clean.split(/\s+/).filter(Boolean);
    const letters = clean.replace(/\s+/g, '').length;
    if (lang === 'zh-TW') {
      return words.length > 1 ? words.length + ' 個英文單字（' + letters + ' 字母）' : letters + ' 個英文字母';
    }
    return words.length > 1
      ? words.length + ' words (' + letters + ' letters)'
      : letters + ' letters';
  }

  const api = {
    CODEC_VERSION,
    MAX_STROKES,
    CANVAS_W,
    CANVAS_H,
    MAX_CUSTOM_LEN,
    MAX_CLUE_LEN,
    simplifyRDP,
    quantizeStroke,
    encodeRelay,
    decodeRelay,
    buildChoices,
    normalizeAnswer,
    answerHint,
    crc16
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.DoodleCodec = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
