'use strict';

// Doodle Relay v002 · Beta — Main Application Controller
const el = id => document.getElementById(id);

const STORAGE_LANG_KEY = 'doodle-relay.language';
const STORAGE_STATE_KEY = 'doodle-relay.state.v1';

const STROKE_COLORS = ['#242b25', '#b84a39', '#2d5478', '#b8872c'];
const STROKE_WIDTHS = [3, 6.5, 12];
const COLOR_IDS = ['color0', 'color1', 'color2', 'color3'];
const WIDTH_IDS = ['width0', 'width1', 'width2'];
const CHOICE_IDS = ['choice0', 'choice1', 'choice2', 'choice3'];
const MAX_STROKES = DoodleCodec.MAX_STROKES;
const CW = DoodleCodec.CANVAS_W;
const CH = DoodleCodec.CANVAS_H;
const MAX_ATTEMPTS_CHOICES = 2;
const MAX_ATTEMPTS_CUSTOM = 3;

// ---- Language setup ----
const languageSelect = el('language');
const helpDialog = document.querySelector('dialog');
let langChoice = matchLanguage(new URLSearchParams(location.search).get('lang'));
try { langChoice ||= matchLanguage(localStorage.getItem(STORAGE_LANG_KEY)); } catch {}

languageSelect.add(new Option('', 'auto'));
for (const [code, text] of Object.entries(messages)) {
  languageSelect.add(new Option(text.name, code));
}

function activeLang() {
  return langChoice || detectLanguage(navigator.languages, navigator.language);
}

function uiLangPair() {
  // Game prompt text supports zh-TW and en. zh-CN displays zh; all other locales fall back cleanly to en.
  const code = activeLang();
  return code === 'zh-TW' || code === 'zh-CN' ? 'zh-TW' : 'en';
}

function t(key) {
  const code = activeLang();
  return (messages[code] && messages[code][key]) || messages.en[key] || key;
}

el('version').textContent = RELEASE + ' · Beta';

// ---- Persistent state (safe against corrupted saved data) ----
function defaultState() {
  return {
    muted: false,
    drawnCount: 0,
    guessedCount: 0,
    winCount: 0,
    streak: 0,
    recent: []
  };
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_STATE_KEY);
    if (!raw) return defaultState();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return defaultState();
    return {
      muted: Boolean(parsed.muted),
      drawnCount: Number.isFinite(parsed.drawnCount) ? Math.max(0, Math.floor(parsed.drawnCount)) : 0,
      guessedCount: Number.isFinite(parsed.guessedCount) ? Math.max(0, Math.floor(parsed.guessedCount)) : 0,
      winCount: Number.isFinite(parsed.winCount) ? Math.max(0, Math.floor(parsed.winCount)) : 0,
      streak: Number.isFinite(parsed.streak) ? Math.max(0, Math.floor(parsed.streak)) : 0,
      recent: Array.isArray(parsed.recent)
        ? parsed.recent
            .filter(r => r && typeof r.hash === 'string' && typeof r.label === 'string')
            .slice(0, 6)
        : []
    };
  } catch {
    return defaultState();
  }
}

let appState = loadState();
DoodleAudio.setMuted(appState.muted);

function saveState() {
  try {
    localStorage.setItem(STORAGE_STATE_KEY, JSON.stringify(appState));
  } catch {}
}

// ---- Runtime state ----
let mode = 'draw'; // 'draw' | 'share' | 'guess'
let round = 1;
let category = 'all';
let promptId = 0;
let isCustom = false;
let strokes = [];
let activeStroke = null;
let drawingPointerId = null;
let colorIdx = 0;
let widthIdx = 1;
let clearConfirmTimer = null;
let lastClearArmed = false;
let lastEncoded = null;
let lastShareUrl = '';
let lastShareLabel = '';
let lastCountedHash = '';
let lastDrawTime = 0;
let lastPoint = null;
let toastTimer = null;

// Replay / Guess state
let replayData = null;
let replaySpeed = 2; // 1 | 2 | 4
let replayRaf = 0;
let replayRunning = false;
let replayPreviewingDraw = false;
let guessModeTab = 'choices'; // 'choices' | 'type'
let guessChoices = [];
let choicesRevealed = false;
let guessAttemptsLeft = MAX_ATTEMPTS_CHOICES;
let guessSolved = false;
let guessFailed = false;
let guessHintShown = false;
let guessStartMs = 0;
let guessElapsedSec = 0;
let guessResultHash = '';

const drawCanvas = el('drawCanvas');
const drawCtx = drawCanvas.getContext('2d');
const shareCanvas = el('shareCanvas');
const shareCtx = shareCanvas.getContext('2d');
const replayCanvas = el('replayCanvas');
const replayCtx = replayCanvas.getContext('2d');

// Expose update guard for site.js (prevent auto-reload while user has drawn strokes or active guess)
function isWorkInProgress() {
  if (mode === 'draw' && strokes.length > 0) return true;
  if (mode === 'guess' && !guessSolved && !guessFailed) return true;
  return false;
}

// ---- Subtle procedural sketchbook paper grain (no external image or CSS url) ----
const paperTile = (() => {
  const c = document.createElement('canvas');
  c.width = CW;
  c.height = CH;
  const g = c.getContext('2d');
  g.fillStyle = '#fdfbf4';
  g.fillRect(0, 0, CW, CH);

  // Delicate dot grid
  g.fillStyle = 'rgba(130, 126, 108, 0.16)';
  for (let y = 24; y < CH; y += 24) {
    for (let x = 24; x < CW; x += 24) {
      g.beginPath();
      g.arc(x, y, 0.9, 0, Math.PI * 2);
      g.fill();
    }
  }

  // Soft deterministic cotton fiber specks
  let seed = 1337;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 650; i++) {
    const x = rnd() * CW;
    const y = rnd() * CH;
    const a = 0.02 + rnd() * 0.03;
    g.fillStyle = i % 2 === 0 ? `rgba(120,108,82,${a})` : `rgba(255,255,255,${a})`;
    g.fillRect(x, y, 1.5, 1.5);
  }
  return c;
})();

function renderPaper(ctx) {
  ctx.drawImage(paperTile, 0, 0, CW, CH);
}

function drawSmoothStroke(ctx, stroke, limitCount = null, partialEnd = null) {
  const pts = stroke.points;
  if (!pts || pts.length === 0) return;
  const count = limitCount === null ? pts.length : Math.min(pts.length, limitCount);
  if (count <= 0) return;

  ctx.save();
  ctx.strokeStyle = STROKE_COLORS[stroke.colorIdx] || STROKE_COLORS[0];
  ctx.fillStyle = ctx.strokeStyle;
  const w = STROKE_WIDTHS[stroke.widthIdx] || STROKE_WIDTHS[1];
  ctx.lineWidth = w;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (count === 1 && !partialEnd) {
    ctx.beginPath();
    ctx.arc(pts[0].x, pts[0].y, w * 0.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < count - 1; i++) {
    const mx = (pts[i].x + pts[i + 1].x) * 0.5;
    const my = (pts[i].y + pts[i + 1].y) * 0.5;
    ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
  }
  if (count >= 2) {
    ctx.lineTo(pts[count - 1].x, pts[count - 1].y);
  }
  if (partialEnd) {
    ctx.lineTo(partialEnd.x, partialEnd.y);
  }
  ctx.stroke();
  ctx.restore();
}

function renderAllStrokes(ctx, list) {
  renderPaper(ctx);
  for (const s of list) drawSmoothStroke(ctx, s);
}

// ---- Toast feedback (R098 Top Layer popover when supported) ----
function showToast(msg) {
  const node = el('toast');
  node.textContent = msg;
  if (typeof node.showPopover === 'function') {
    try {
      if (!node.matches(':popover-open')) node.showPopover();
    } catch {}
  }
  node.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    node.classList.remove('show');
    if (typeof node.hidePopover === 'function') {
      try {
        if (node.matches(':popover-open')) node.hidePopover();
      } catch {}
    }
  }, 1850);
}

// ---- Stroke indicator pips ----
const pipsWrap = el('strokePips');
const pipNodes = [];
for (let i = 0; i < MAX_STROKES; i++) {
  const d = document.createElement('span');
  d.className = 'stroke-pip';
  pipsWrap.appendChild(d);
  pipNodes.push(d);
}

function updatePreviewButton() {
  const btn = el('previewBtn');
  const label = el('previewBtnLabel');
  btn.setAttribute('aria-pressed', String(replayPreviewingDraw));
  label.textContent = replayPreviewingDraw ? t('stopPreview') : t('previewReplay');
}

function updateDrawControls() {
  const used = strokes.length;
  const warn = used === MAX_STROKES - 1;
  const full = used >= MAX_STROKES;
  for (let i = 0; i < MAX_STROKES; i++) {
    const p = pipNodes[i];
    p.classList.toggle('used', i < used && !warn && !full);
    p.classList.toggle('warn', i < used && warn);
    p.classList.toggle('limit', i < used && full);
  }
  el('strokeCounter').textContent = used + ' / ' + MAX_STROKES;
  el('canvasOverlayMsg').hidden = used > 0 || activeStroke !== null;
  el('undoBtn').disabled = used === 0;
  el('clearBtn').disabled = used === 0;
  el('previewBtn').disabled = used === 0;
  el('shareBtn').disabled = used === 0;
  el('drawRoundBadge').textContent = '#' + round;
  updatePreviewButton();
  if (!lastClearArmed) {
    el('clearBtnLabel').textContent = t('clear');
    el('clearBtn').classList.remove('confirming');
  }
}

function disarmClear() {
  lastClearArmed = false;
  clearTimeout(clearConfirmTimer);
  el('clearBtnLabel').textContent = t('clear');
  el('clearBtn').classList.remove('confirming');
}

// ---- Prompt helpers ----
function promptTextFor(id, pair) {
  const item = DOODLE_PROMPTS[id];
  if (!item) return '';
  return pair === 'zh-TW' ? item.zh : item.en;
}

function pickRandomPrompt(avoidId = -1) {
  const pool = [];
  for (let i = 0; i < DOODLE_PROMPTS.length; i++) {
    if (category === 'all' || DOODLE_PROMPTS[i].cat === category) {
      if (i !== avoidId) pool.push(i);
    }
  }
  if (pool.length === 0) return 0;
  return pool[Math.floor(Math.random() * pool.length)];
}

function renderPrompt() {
  const pair = uiLangPair();
  el('promptText').textContent = promptTextFor(promptId, pair);
  el('builtinPromptRow').hidden = isCustom;
  el('customPromptRow').hidden = !isCustom;
  el('customToggleBtn').setAttribute('aria-pressed', String(isCustom));
  el('shuffleBtn').disabled = isCustom;
  el('categorySelect').disabled = isCustom;
}

function switchView(next) {
  stopReplay();
  mode = next;
  el('drawView').hidden = next !== 'draw';
  el('shareView').hidden = next !== 'share';
  el('guessView').hidden = next !== 'guess';
  if (next === 'draw') {
    el('bannerError').hidden = true;
    renderAllStrokes(drawCtx, strokes);
    updateDrawControls();
    renderPrompt();
  }
}

// ---- Drawing input (pointer events + touch-action: none) ----
function canvasPointFromEvent(e) {
  const rect = drawCanvas.getBoundingClientRect();
  const x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * CW;
  const y = ((e.clientY - rect.top) / Math.max(1, rect.height)) * CH;
  return {
    x: Math.max(0, Math.min(CW, x)),
    y: Math.max(0, Math.min(CH, y))
  };
}

function startDrawing(e) {
  if (mode !== 'draw') return;
  if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
  if (drawingPointerId !== null) return;
  DoodleAudio.unlock();
  if (replayPreviewingDraw || replayRunning) {
    stopReplay();
    renderAllStrokes(drawCtx, strokes);
    updatePreviewButton();
  }
  if (strokes.length >= MAX_STROKES) {
    showToast(t('strokeLimitReached'));
    DoodleAudio.playWrong();
    return;
  }
  disarmClear();
  e.preventDefault();
  drawingPointerId = e.pointerId;
  try { drawCanvas.setPointerCapture(e.pointerId); } catch {}
  const pt = canvasPointFromEvent(e);
  activeStroke = { colorIdx, widthIdx, points: [pt] };
  lastPoint = pt;
  lastDrawTime = performance.now();
  el('canvasOverlayMsg').hidden = true;
  renderAllStrokes(drawCtx, strokes);
  drawSmoothStroke(drawCtx, activeStroke);
  DoodleAudio.playScratch(0.35);
}

function moveDrawing(e) {
  if (drawingPointerId !== e.pointerId || !activeStroke) return;
  e.preventDefault();
  const pt = canvasPointFromEvent(e);
  const dx = pt.x - lastPoint.x;
  const dy = pt.y - lastPoint.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 1.8) return;
  const now = performance.now();
  const dt = Math.max(8, now - lastDrawTime);
  const speedNorm = Math.min(1, (dist / dt) * 1.4);
  activeStroke.points.push(pt);
  lastPoint = pt;
  lastDrawTime = now;

  // Keep memory bounded even for super long continuous scribbles
  if (activeStroke.points.length > 800) {
    let simplified = DoodleCodec.simplifyRDP(activeStroke.points, 1.2);
    if (simplified.length > 700) {
      simplified = DoodleCodec.simplifyRDP(activeStroke.points, 2.2);
    }
    activeStroke.points = simplified;
  }
  renderAllStrokes(drawCtx, strokes);
  drawSmoothStroke(drawCtx, activeStroke);
  DoodleAudio.playScratch(speedNorm);
}

function endDrawing(e) {
  if (drawingPointerId !== e.pointerId || !activeStroke) return;
  e.preventDefault();
  drawingPointerId = null;
  try { drawCanvas.releasePointerCapture(e.pointerId); } catch {}
  DoodleAudio.stopScratch();
  const finished = activeStroke;
  activeStroke = null;
  if (finished.points.length > 0 && strokes.length < MAX_STROKES) {
    strokes.push(finished);
    DoodleAudio.playStrokeEnd(strokes.length - 1);
    if (strokes.length === MAX_STROKES - 1) {
      showToast(t('lastStrokeWarn'));
    }
  }
  renderAllStrokes(drawCtx, strokes);
  updateDrawControls();
}

drawCanvas.addEventListener('pointerdown', startDrawing);
drawCanvas.addEventListener('pointermove', moveDrawing);
drawCanvas.addEventListener('pointerup', endDrawing);
drawCanvas.addEventListener('pointercancel', endDrawing);

// ---- Toolbar controls ----
COLOR_IDS.forEach((cid, i) => {
  el(cid).onclick = () => {
    DoodleAudio.unlock();
    DoodleAudio.playClick(460 + i * 55);
    colorIdx = i;
    COLOR_IDS.forEach((id, j) => {
      const btn = el(id);
      btn.classList.toggle('active', j === i);
      btn.setAttribute('aria-pressed', String(j === i));
    });
  };
});

WIDTH_IDS.forEach((wid, i) => {
  el(wid).onclick = () => {
    DoodleAudio.unlock();
    DoodleAudio.playClick(410 + i * 90);
    widthIdx = i;
    WIDTH_IDS.forEach((id, j) => {
      const btn = el(id);
      btn.classList.toggle('active', j === i);
      btn.setAttribute('aria-pressed', String(j === i));
    });
  };
});

el('undoBtn').onclick = () => {
  DoodleAudio.unlock();
  disarmClear();
  if (strokes.length === 0) return;
  strokes.pop();
  DoodleAudio.playUndo();
  renderAllStrokes(drawCtx, strokes);
  updateDrawControls();
};

el('clearBtn').onclick = () => {
  DoodleAudio.unlock();
  if (strokes.length === 0) return;
  if (!lastClearArmed) {
    lastClearArmed = true;
    el('clearBtnLabel').textContent = t('clearConfirm');
    el('clearBtn').classList.add('confirming');
    DoodleAudio.playClick(340);
    clearConfirmTimer = setTimeout(disarmClear, 3000);
    return;
  }
  disarmClear();
  strokes = [];
  DoodleAudio.playUndo();
  renderAllStrokes(drawCtx, strokes);
  updateDrawControls();
};

el('categorySelect').onchange = () => {
  DoodleAudio.unlock();
  category = el('categorySelect').value;
  promptId = pickRandomPrompt(promptId);
  renderPrompt();
  DoodleAudio.playClick(500);
};

el('shuffleBtn').onclick = () => {
  DoodleAudio.unlock();
  promptId = pickRandomPrompt(promptId);
  renderPrompt();
  DoodleAudio.playClick(580);
};

el('customToggleBtn').onclick = () => {
  DoodleAudio.unlock();
  isCustom = !isCustom;
  renderPrompt();
  DoodleAudio.playClick(520);
  if (isCustom) el('customPromptInput').focus();
};

// Preview 2x animation right on the draw canvas
el('previewBtn').onclick = () => {
  DoodleAudio.unlock();
  if (strokes.length === 0) return;
  if (replayPreviewingDraw) {
    stopReplay();
    renderAllStrokes(drawCtx, strokes);
    updatePreviewButton();
    return;
  }
  replayPreviewingDraw = true;
  updatePreviewButton();
  animateStrokes(drawCtx, strokes, () => 2, null, () => {
    replayPreviewingDraw = false;
    updatePreviewButton();
  });
};

// ---- Packing & Sharing ----
function canNativeShare() {
  return typeof navigator !== 'undefined' && typeof navigator.share === 'function';
}

function updateSharePrimaryButton() {
  const label = el('copyLinkBtnLabel');
  if (!label) return;
  label.textContent = canNativeShare() ? t('shareRelay') : t('copyInviteLink');
}

function buildInviteMessage(strokeCount, roundNum) {
  return t('inviteText')
    .replace('{strokes}', String(strokeCount))
    .replace('{round}', String(roundNum));
}

function buildShareUrl(hash) {
  const base = location.href.split('#')[0];
  return base + '#d=' + hash;
}

function addRecent(entry) {
  appState.recent = [entry, ...appState.recent.filter(r => r.hash !== entry.hash)].slice(0, 6);
  saveState();
  renderRecentList();
}

function recordDrawnIfNeeded() {
  if (!lastEncoded || lastEncoded.hash === lastCountedHash) return;
  lastCountedHash = lastEncoded.hash;
  appState.drawnCount += 1;
  addRecent({
    hash: lastEncoded.hash,
    label: lastShareLabel,
    round,
    strokes: lastEncoded.strokeCount,
    ts: Date.now()
  });
  updateHelpStats();
}

function renderCodecStats(meta) {
  const box = el('codecStats');
  box.textContent = '';
  const items = [
    `${meta.strokeCount} / ${MAX_STROKES} ${t('strokesUsed')}`,
    t('statNoServer').replace('{chars}', String(meta.chars))
  ];
  for (const label of items) {
    const span = document.createElement('span');
    span.className = 'codec-pill';
    span.textContent = label;
    box.appendChild(span);
  }
}

el('shareBtn').onclick = () => {
  DoodleAudio.unlock();
  if (strokes.length === 0) {
    showToast(t('emptyCanvas'));
    return;
  }
  const customText = el('customPromptInput').value.trim();
  const clue = el('customClueInput').value.trim();
  if (isCustom && !customText) {
    showToast(t('emptyCustom'));
    el('customPromptInput').focus();
    return;
  }

  const pair = uiLangPair();
  const catName = isCustom ? 'life' : DOODLE_PROMPTS[promptId].cat;
  const catIdx = Math.max(0, PROMPT_CATEGORIES.indexOf(catName));

  try {
    const encoded = DoodleCodec.encodeRelay({
      strokes,
      isCustom,
      promptId,
      customText,
      clue: isCustom ? clue : '',
      catIdx,
      langHint: pair,
      round
    });
    lastEncoded = encoded;
    lastShareUrl = buildShareUrl(encoded.hash);
    lastShareLabel = isCustom ? customText : promptTextFor(promptId, pair);
    el('shareRoundBadge').textContent = '#' + round;
    el('shareUrlInput').value = lastShareUrl;
    renderAllStrokes(shareCtx, strokes);
    renderCodecStats(encoded);
    updateSharePrimaryButton();
    DoodleAudio.playPackSuccess();
    switchView('share');
  } catch {
    showToast(t('invalidLink'));
  }
};

function copyText(str) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    try {
      navigator.clipboard.writeText(str)
        .then(() => showToast(t('copied')))
        .catch(() => fallbackCopy(str));
      return;
    } catch {
      fallbackCopy(str);
      return;
    }
  }
  fallbackCopy(str);
}

function fallbackCopy(str) {
  const input = el('shareUrlInput');
  if (mode === 'share') {
    input.focus();
    input.select();
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = str;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    showToast(ok ? t('copied') : t('copyFailed'));
  } catch {
    showToast(t('copyFailed'));
  }
}

el('copyLinkBtn').onclick = async () => {
  DoodleAudio.unlock();
  DoodleAudio.playClick(560);
  if (!lastShareUrl || !lastEncoded) return;
  const invite = buildInviteMessage(lastEncoded.strokeCount, round);
  if (canNativeShare()) {
    try {
      await navigator.share({
        title: t('appTitle'),
        text: invite,
        url: lastShareUrl
      });
      recordDrawnIfNeeded();
      return;
    } catch (err) {
      if (err && err.name === 'AbortError') return;
    }
  }
  recordDrawnIfNeeded();
  copyText(invite + '\n' + lastShareUrl);
};

el('backToEditBtn').onclick = () => {
  DoodleAudio.unlock();
  DoodleAudio.playClick(460);
  switchView('draw');
};

el('shareUrlInput').onclick = () => {
  el('shareUrlInput').select();
};

el('testGuessBtn').onclick = () => {
  DoodleAudio.unlock();
  if (!lastEncoded) return;
  openHashChallenge(lastEncoded.hash);
};

el('drawAnotherBtn').onclick = () => {
  DoodleAudio.unlock();
  startNewDraw(round + 1);
};

el('dismissErrorBtn').onclick = () => {
  el('bannerError').hidden = true;
  clearHashCleanly();
};

function startNewDraw(nextRound) {
  round = Math.max(1, Math.min(255, nextRound));
  strokes = [];
  isCustom = false;
  lastEncoded = null;
  lastShareUrl = '';
  el('customPromptInput').value = '';
  el('customClueInput').value = '';
  promptId = pickRandomPrompt(promptId);
  clearHashCleanly();
  switchView('draw');
}

function clearHashCleanly() {
  if (location.hash) {
    try {
      history.replaceState(null, '', location.href.split('#')[0]);
    } catch {}
  }
}

// ---- Animated arc-length stroke replay (2x default) ----
function buildStrokeLengths(stroke) {
  const pts = stroke.points;
  const cum = [0];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    cum.push(total);
  }
  return { cum, total };
}

function stopReplay() {
  if (replayRaf) cancelAnimationFrame(replayRaf);
  replayRaf = 0;
  replayRunning = false;
  replayPreviewingDraw = false;
  DoodleAudio.stopScratch();
}

function animateStrokes(ctx, list, speedOrGetter, progressEl, onDone) {
  stopReplay();
  if (!list || list.length === 0) {
    renderPaper(ctx);
    if (progressEl) progressEl.textContent = '0 / 0';
    if (onDone) onDone();
    return;
  }

  const reducedMotion = matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reducedMotion) {
    renderAllStrokes(ctx, list);
    if (progressEl) progressEl.textContent = list.length + ' / ' + list.length;
    if (onDone) onDone();
    return;
  }

  const getSpeed = typeof speedOrGetter === 'function' ? speedOrGetter : () => speedOrGetter;
  const meta = list.map(buildStrokeLengths);

  let sIdx = 0;
  let dist = 0;
  let pauseLeft = 0;
  let prevTs = performance.now();
  replayRunning = true;

  renderPaper(ctx);
  if (progressEl) progressEl.textContent = `1 / ${list.length}`;

  function step(ts) {
    if (!replayRunning) return;
    const dt = Math.min(64, Math.max(0, ts - prevTs));
    prevTs = ts;

    const currentSpeed = Math.max(0.5, getSpeed());
    const basePxPerSec = 360 * currentSpeed; // 1x ~ 360px/s, 2x ~ 720px/s, 4x ~ 1440px/s
    const gapMs = Math.max(45, 220 / currentSpeed);

    if (pauseLeft > 0) {
      pauseLeft -= dt;
      replayRaf = requestAnimationFrame(step);
      return;
    }

    const stroke = list[sIdx];
    const { cum, total } = meta[sIdx];
    if (progressEl) progressEl.textContent = `${sIdx + 1} / ${list.length}`;

    dist += (basePxPerSec * dt) / 1000;
    if (dist >= total || stroke.points.length <= 1) {
      // Finish current stroke
      renderPaper(ctx);
      for (let i = 0; i <= sIdx; i++) drawSmoothStroke(ctx, list[i]);
      DoodleAudio.playStrokeEnd(sIdx);
      sIdx += 1;
      dist = 0;
      pauseLeft = gapMs;
      if (sIdx >= list.length) {
        replayRunning = false;
        replayRaf = 0;
        if (progressEl) progressEl.textContent = `${list.length} / ${list.length}`;
        if (onDone) onDone();
        return;
      }
    } else {
      // Draw completed strokes + partial active stroke
      renderPaper(ctx);
      for (let i = 0; i < sIdx; i++) drawSmoothStroke(ctx, list[i]);
      let seg = 1;
      while (seg < cum.length - 1 && cum[seg] < dist) seg++;
      const segStart = cum[seg - 1];
      const segLen = Math.max(1e-5, cum[seg] - segStart);
      const frac = Math.max(0, Math.min(1, (dist - segStart) / segLen));
      const a = stroke.points[seg - 1];
      const b = stroke.points[seg];
      const partial = { x: a.x + (b.x - a.x) * frac, y: a.y + (b.y - a.y) * frac };
      drawSmoothStroke(ctx, stroke, seg, partial);
      DoodleAudio.playScratch(0.42);
    }
    replayRaf = requestAnimationFrame(step);
  }

  replayRaf = requestAnimationFrame(step);
}

// ---- Guess mode ----
function targetAnswerText() {
  if (!replayData) return '';
  if (replayData.isCustom) return replayData.customText;
  return promptTextFor(replayData.promptId, uiLangPair());
}

function catLabel(catIdx) {
  const code = PROMPT_CATEGORIES[catIdx] || 'life';
  if (code === 'food') return t('catFood');
  if (code === 'animal') return t('catAnimal');
  if (code === 'idiom') return t('catIdiom');
  return t('catLife');
}

function renderGuessUI() {
  if (!replayData) return;
  const pair = uiLangPair();
  const ansText = targetAnswerText();
  const hintStr = DoodleCodec.answerHint(ansText, pair);

  el('guessRoundBadge').textContent = '#' + replayData.round;
  el('speedBtn').textContent = replaySpeed + '×';

  let infoLine = replayData.isCustom
    ? t('guessCustomNote')
    : t('guessHint');

  let hasMoreHint = false;
  if (replayData.isCustom) {
    if (replayData.clue) {
      infoLine += ' · ' + replayData.clue;
      if (guessHintShown && hintStr) {
        infoLine += ' · ' + hintStr;
      } else if (hintStr) {
        hasMoreHint = true;
      }
    } else if (hintStr) {
      // Custom prompt without clue already shows length hint; no misleading category hint.
      infoLine += ' · ' + hintStr;
    }
  } else {
    if (guessHintShown) {
      infoLine += ' · ' + catLabel(replayData.catIdx) + (hintStr ? ' · ' + hintStr : '');
    } else {
      hasMoreHint = true;
    }
  }

  el('guessInfoText').textContent = infoLine;
  el('attemptsBadge').textContent = guessAttemptsLeft + ' ' + t('attemptsLeft');

  // Hide 4-choice tab for custom prompts (no distractor IDs in URL)
  el('guessModeTabs').hidden = replayData.isCustom;
  if (replayData.isCustom) guessModeTab = 'type';

  el('tabChoicesBtn').classList.toggle('active', guessModeTab === 'choices');
  el('tabChoicesBtn').setAttribute('aria-selected', String(guessModeTab === 'choices'));
  el('tabTypeBtn').classList.toggle('active', guessModeTab === 'type');
  el('tabTypeBtn').setAttribute('aria-selected', String(guessModeTab === 'type'));

  const showChoiceTab = !replayData.isCustom && guessModeTab === 'choices';
  const waitForReplay = showChoiceTab && !choicesRevealed;
  el('choicesCurtain').hidden = !waitForReplay;
  el('choicesGrid').hidden = !showChoiceTab || waitForReplay;
  el('typeGuessForm').hidden = !replayData.isCustom && guessModeTab !== 'type';

  if (!replayData.isCustom) {
    CHOICE_IDS.forEach((id, i) => {
      const btn = el(id);
      const pid = guessChoices[i];
      if (pid === undefined) {
        btn.hidden = true;
        return;
      }
      btn.hidden = false;
      btn.textContent = promptTextFor(pid, pair);
      btn.dataset.pid = String(pid);
    });
  }

  el('guessActiveBox').hidden = guessSolved || guessFailed;
  el('resultBox').hidden = !(guessSolved || guessFailed);
  el('hintBtn').hidden = !hasMoreHint;
}

function resetChoiceStyles() {
  CHOICE_IDS.forEach(id => {
    const btn = el(id);
    btn.classList.remove('wrong', 'correct');
    btn.disabled = false;
  });
}

function openHashChallenge(hash) {
  try {
    const decoded = DoodleCodec.decodeRelay(hash);
    if (!decoded.isCustom && (decoded.promptId < 0 || decoded.promptId >= DOODLE_PROMPTS.length)) {
      throw new Error('Out-of-range prompt ID');
    }
    replayData = decoded;
    guessResultHash = hash;
    guessModeTab = decoded.isCustom ? 'type' : 'choices';
    guessChoices = decoded.isCustom
      ? []
      : DoodleCodec.buildChoices(decoded.promptId, decoded.salt, DOODLE_PROMPTS);
    choicesRevealed = decoded.isCustom;
    guessAttemptsLeft = decoded.isCustom ? MAX_ATTEMPTS_CUSTOM : MAX_ATTEMPTS_CHOICES;
    guessSolved = false;
    guessFailed = false;
    guessHintShown = false;
    guessStartMs = Date.now();
    guessElapsedSec = 0;
    el('guessInput').value = '';
    el('guessFeedback').textContent = '';
    el('bannerError').hidden = true;
    resetChoiceStyles();
    switchView('guess');
    renderGuessUI();
    animateStrokes(replayCtx, decoded.strokes, () => replaySpeed, el('replayProgress'), () => {
      if (!choicesRevealed) {
        choicesRevealed = true;
        renderGuessUI();
      }
    });
  } catch {
    el('bannerError').hidden = false;
    switchView('draw');
  }
}

function finishGuess(won) {
  guessSolved = won;
  guessFailed = !won;
  choicesRevealed = true;
  guessElapsedSec = Math.max(1, Math.round((Date.now() - guessStartMs) / 1000));
  stopReplay();
  renderAllStrokes(replayCtx, replayData.strokes);
  el('replayProgress').textContent = `${replayData.strokes.length} / ${replayData.strokes.length}`;

  appState.guessedCount += 1;
  if (won) {
    appState.winCount += 1;
    appState.streak += 1;
    DoodleAudio.playCorrectChord();
  } else {
    appState.streak = 0;
    DoodleAudio.playWrong();
  }
  saveState();
  updateHelpStats();

  const ansText = targetAnswerText();
  const rBox = el('resultBox');
  rBox.classList.toggle('lost', !won);
  el('resultTitle').textContent = won ? t('winTitle') : t('loseTitle');
  el('resultAnswer').textContent = ansText;
  el('resultStats').textContent =
    `#${replayData.round} · ${replayData.strokes.length} ${t('strokesUsed')} · ${guessElapsedSec}s`;
  renderGuessUI();
}

function checkGuessChoice(pid, btn) {
  if (guessSolved || guessFailed || !replayData) return;
  DoodleAudio.unlock();
  if (pid === replayData.promptId) {
    btn.classList.add('correct');
    finishGuess(true);
  } else {
    btn.classList.add('wrong');
    btn.disabled = true;
    guessAttemptsLeft -= 1;
    DoodleAudio.playWrong();
    el('guessFeedback').textContent = t('tryAgain');
    if (guessAttemptsLeft <= 0) {
      finishGuess(false);
    } else {
      renderGuessUI();
    }
  }
}

CHOICE_IDS.forEach(id => {
  el(id).onclick = () => {
    const btn = el(id);
    checkGuessChoice(Number(btn.dataset.pid), btn);
  };
});

el('tabChoicesBtn').onclick = () => {
  DoodleAudio.unlock();
  guessModeTab = 'choices';
  el('guessFeedback').textContent = '';
  renderGuessUI();
  DoodleAudio.playClick(500);
};

el('tabTypeBtn').onclick = () => {
  DoodleAudio.unlock();
  guessModeTab = 'type';
  el('guessFeedback').textContent = '';
  renderGuessUI();
  el('guessInput').focus();
  DoodleAudio.playClick(500);
};

el('typeGuessForm').onsubmit = e => {
  e.preventDefault();
  if (guessSolved || guessFailed || !replayData) return;
  DoodleAudio.unlock();
  const raw = el('guessInput').value.trim();
  if (!raw) return;
  const guessNorm = DoodleCodec.normalizeAnswer(raw);

  let matched = false;
  if (replayData.isCustom) {
    matched = guessNorm === DoodleCodec.normalizeAnswer(replayData.customText);
  } else {
    const item = DOODLE_PROMPTS[replayData.promptId];
    matched =
      guessNorm === DoodleCodec.normalizeAnswer(item.zh) ||
      guessNorm === DoodleCodec.normalizeAnswer(item.en);
  }

  if (matched) {
    finishGuess(true);
  } else {
    guessAttemptsLeft -= 1;
    DoodleAudio.playWrong();
    el('guessFeedback').textContent = t('tryAgain');
    el('guessInput').select();
    if (guessAttemptsLeft <= 0) {
      finishGuess(false);
    } else {
      renderGuessUI();
    }
  }
};

el('revealChoicesBtn').onclick = () => {
  DoodleAudio.unlock();
  choicesRevealed = true;
  DoodleAudio.playClick(580);
  renderGuessUI();
};

el('hintBtn').onclick = () => {
  DoodleAudio.unlock();
  guessHintShown = true;
  DoodleAudio.playClick(620);
  renderGuessUI();
};

el('giveUpBtn').onclick = () => {
  DoodleAudio.unlock();
  finishGuess(false);
};

el('speedBtn').onclick = () => {
  DoodleAudio.unlock();
  replaySpeed = replaySpeed === 2 ? 4 : replaySpeed === 4 ? 1 : 2;
  el('speedBtn').textContent = replaySpeed + '×';
  DoodleAudio.playClick(480 + replaySpeed * 60);
  if (replayData && !replayRunning) {
    animateStrokes(replayCtx, replayData.strokes, () => replaySpeed, el('replayProgress'), () => {
      if (!choicesRevealed) {
        choicesRevealed = true;
        renderGuessUI();
      }
    });
  }
};

el('replayBtn').onclick = () => {
  DoodleAudio.unlock();
  DoodleAudio.playClick(540);
  if (replayData) {
    animateStrokes(replayCtx, replayData.strokes, () => replaySpeed, el('replayProgress'), () => {
      if (!choicesRevealed) {
        choicesRevealed = true;
        renderGuessUI();
      }
    });
  }
};

el('counterDrawBtn').onclick = () => {
  DoodleAudio.unlock();
  DoodleAudio.playClick(600);
  startNewDraw((replayData ? replayData.round : round) + 1);
};

// ---- PNG result card export (pure Canvas 2D, Polaroid/Gallery style) ----
function exportPngCard(strokeList, opts) {
  const W = 760;
  const H = 820;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');

  // Warm paper background
  g.fillStyle = '#f5f3ec';
  g.fillRect(0, 0, W, H);

  // Subtle card body with soft shadow
  g.fillStyle = 'rgba(36, 43, 37, 0.08)';
  g.fillRect(46, 50, W - 80, H - 86);
  g.fillStyle = '#fffef9';
  g.fillRect(40, 42, W - 80, H - 86);
  g.strokeStyle = '#dfdcd0';
  g.lineWidth = 2;
  g.strokeRect(40, 42, W - 80, H - 86);

  // Header
  g.fillStyle = '#2f5243';
  g.font = '700 28px system-ui, -apple-system, "PingFang TC", sans-serif';
  g.fillText('Doodle Relay', 72, 100);

  g.fillStyle = '#5c665d';
  g.font = '600 22px system-ui, -apple-system, monospace';
  g.textAlign = 'right';
  g.fillText('#' + opts.round + ' · ' + RELEASE, W - 72, 100);
  g.textAlign = 'left';

  // Canvas art frame (4:3 inside card)
  const artX = 72, artY = 132, artW = W - 144, artH = Math.round((W - 144) * 0.75);
  g.save();
  g.translate(artX, artY);
  g.scale(artW / CW, artH / CH);
  renderAllStrokes(g, strokeList);
  g.restore();
  g.strokeStyle = '#c8c4b4';
  g.lineWidth = 2;
  g.strokeRect(artX, artY, artW, artH);

  // Answer / Headline
  const baseY = artY + artH + 62;
  g.fillStyle = '#5c665d';
  g.font = '600 20px system-ui, -apple-system, "PingFang TC", sans-serif';
  g.fillText(opts.statusLabel, 72, baseY);

  g.fillStyle = '#242b25';
  g.font = '700 40px system-ui, -apple-system, "PingFang TC", sans-serif';
  g.fillText(opts.answer.slice(0, 26), 72, baseY + 48);

  // Meta stats
  g.fillStyle = '#5c665d';
  g.font = '500 20px system-ui, -apple-system, monospace';
  g.fillText(opts.metaLine, 72, baseY + 90);

  // Footer
  g.fillStyle = '#8b9288';
  g.font = '500 18px system-ui, -apple-system, sans-serif';
  g.fillText(new Date().toISOString().slice(0, 10), 72, H - 72);
  g.textAlign = 'right';
  g.fillText('by TaiOne', W - 72, H - 72);

  try {
    const link = document.createElement('a');
    link.setAttribute('download', 'doodle-relay-r' + opts.round + '.png');
    link.setAttribute('href', c.toDataURL('image/png'));
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  } catch {
    showToast(t('copyFailed'));
  }
}

el('shareCardBtn').onclick = () => {
  DoodleAudio.unlock();
  if (!lastEncoded || strokes.length === 0) return;
  recordDrawnIfNeeded();
  const label = isCustom ? el('customPromptInput').value.trim() : promptTextFor(promptId, uiLangPair());
  exportPngCard(strokes, {
    round,
    statusLabel: t('promptLabel'),
    answer: label,
    metaLine: `${strokes.length} / ${MAX_STROKES} ${t('strokesUsed')}`
  });
};

el('resultCardBtn').onclick = () => {
  DoodleAudio.unlock();
  if (!replayData) return;
  exportPngCard(replayData.strokes, {
    round: replayData.round,
    statusLabel: guessSolved ? t('winTitle') : t('loseTitle'),
    answer: targetAnswerText(),
    metaLine: `${replayData.strokes.length} / ${MAX_STROKES} ${t('strokesUsed')} · ${guessElapsedSec}s`
  });
};

// ---- Help stats & recent relays ----
function updateHelpStats() {
  el('helpStatsValue').textContent = appState.drawnCount + ' / ' + appState.winCount;
}

function renderRecentList() {
  const ul = el('recentList');
  ul.textContent = '';
  if (appState.recent.length === 0) {
    const li = document.createElement('li');
    li.className = 'recent-item';
    li.textContent = t('historyEmpty');
    ul.appendChild(li);
    return;
  }
  for (const item of appState.recent) {
    const li = document.createElement('li');
    li.className = 'recent-item';
    const info = document.createElement('div');
    info.className = 'recent-item-info';
    info.textContent = `#${item.round} ${item.label} (${item.strokes} · ${item.hash.length} ch)`;
    const actions = document.createElement('div');
    actions.className = 'recent-item-actions';

    const playBtn = document.createElement('button');
    playBtn.type = 'button';
    playBtn.textContent = t('historyPlay');
    playBtn.onclick = () => {
      helpDialog.close();
      openHashChallenge(item.hash);
    };

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.textContent = t('historyCopy');
    copyBtn.onclick = () => {
      copyText(buildShareUrl(item.hash));
    };

    actions.appendChild(playBtn);
    actions.appendChild(copyBtn);
    li.appendChild(info);
    li.appendChild(actions);
    ul.appendChild(li);
  }
}

// ---- Mute toggle ----
function updateMuteButton() {
  const m = DoodleAudio.isMuted();
  el('muteBtn').setAttribute('aria-pressed', String(m));
  el('muteBtn').setAttribute('aria-label', m ? t('soundOff') : t('soundOn'));
}

el('muteBtn').onclick = () => {
  const next = !DoodleAudio.isMuted();
  DoodleAudio.setMuted(next);
  appState.muted = next;
  saveState();
  updateMuteButton();
  if (!next) {
    DoodleAudio.unlock();
    DoodleAudio.playClick(560);
  }
};

// ---- Translation engine ----
function translate() {
  const code = activeLang();
  const dict = messages[code] || messages.en;
  document.documentElement.lang = code;
  document.documentElement.dir = code === 'ar' ? 'rtl' : 'ltr';
  document.title = dict.appTitle || 'Doodle Relay';
  languageSelect.options[0].textContent = dict.auto;
  languageSelect.value = langChoice || 'auto';
  for (const id of ['language', 'help', 'close']) {
    el(id).setAttribute('aria-label', dict[id]);
  }
  for (const node of document.querySelectorAll('[data-text]')) {
    const key = node.dataset.text;
    if (dict[key]) node.textContent = dict[key];
  }
  for (const node of document.querySelectorAll('[data-placeholder]')) {
    const key = node.dataset.placeholder;
    if (dict[key]) node.placeholder = dict[key];
  }
  // Color and brush aria-labels
  const colorKeys = ['colorInk', 'colorVermilion', 'colorCobalt', 'colorOchre'];
  colorKeys.forEach((k, i) => el(COLOR_IDS[i]).setAttribute('aria-label', dict[k] || k));
  const widthKeys = ['widthThin', 'widthMed', 'widthThick'];
  widthKeys.forEach((k, i) => el(WIDTH_IDS[i]).setAttribute('aria-label', dict[k] || k));
  updateMuteButton();
  updateHelpStats();
  renderPrompt();
  updateDrawControls();
  updateSharePrimaryButton();
  if (lastEncoded && mode === 'share') renderCodecStats(lastEncoded);
  if (replayData && mode === 'guess') renderGuessUI();
  renderRecentList();
}

languageSelect.onchange = () => {
  langChoice = matchLanguage(languageSelect.value);
  try {
    if (langChoice) localStorage.setItem(STORAGE_LANG_KEY, langChoice);
    else localStorage.removeItem(STORAGE_LANG_KEY);
  } catch {}
  if (location.protocol !== 'file:') {
    const url = new URL(location.href);
    url.searchParams.delete('lang');
    history.replaceState(null, '', url);
  }
  translate();
};

window.addEventListener('languagechange', () => {
  if (!langChoice) translate();
});

el('help').onclick = () => {
  DoodleAudio.unlock();
  renderRecentList();
  updateHelpStats();
  helpDialog.showModal();
};

window.addEventListener('hashchange', () => {
  const m = /^#d=(.+)$/.exec(location.hash);
  if (m) openHashChallenge(m[1]);
});

// Desktop keyboard shortcuts while drawing (Ctrl/⌘+Z undo, 1-4 ink colors)
document.addEventListener('keydown', e => {
  if (mode !== 'draw' || helpDialog.open) return;
  const tag = (document.activeElement && document.activeElement.tagName) || '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z') {
    if (strokes.length > 0) {
      e.preventDefault();
      el('undoBtn').click();
    }
    return;
  }
  if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key >= '1' && e.key <= '4') {
    const idx = Number(e.key) - 1;
    if (COLOR_IDS[idx]) el(COLOR_IDS[idx]).click();
  }
});

// ---- Initial Boot ----
promptId = pickRandomPrompt(-1);
translate();
renderPaper(drawCtx);
renderPaper(shareCtx);
renderPaper(replayCtx);

const initialHash = /^#d=(.+)$/.exec(location.hash);
if (initialHash) {
  openHashChallenge(initialHash[1]);
} else {
  switchView('draw');
}

;(() => {
  const b = typeof document !== 'undefined' && document.getElementById('helpShareApp');
  if (!b || b.dataset.boundShareApp) return;
  b.dataset.boundShareApp = '1';
  b.addEventListener('click', async () => {
    const u = (location.protocol === 'http:' || location.protocol === 'https:') ? (location.origin + location.pathname) : location.href;
    const title = document.title || '';
    try {
      if (navigator.share) { await navigator.share({ title, url: u }); return; }
    } catch (e) { if (e && e.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(u); } catch { window.prompt('URL', u); }
  });
})();
