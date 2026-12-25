// Original Doodle Relay app icon generator (supersampled pure-Node PNG encoder).
// Depicts a cream sketchbook card with a fluid vermilion/ink continuous stroke and minimalist pen nib.
import { deflateSync, crc32 } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n >>> 0);
  return b;
}

function chunk(type, data) {
  const input = Buffer.concat([Buffer.from(type), data]);
  return Buffer.concat([u32(data.length), input, u32(crc32(input))]);
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function blend(bg, fg, a) {
  const t = clamp(a, 0, 1);
  return [
    bg[0] * (1 - t) + fg[0] * t,
    bg[1] * (1 - t) + fg[1] * t,
    bg[2] * (1 - t) + fg[2] * t
  ];
}

function sdRoundBox(px, py, cx, cy, bx, by, r) {
  const qx = Math.abs(px - cx) - bx + r;
  const qy = Math.abs(py - cy) - by + r;
  const ox = Math.max(qx, 0);
  const oy = Math.max(qy, 0);
  return Math.hypot(ox, oy) + Math.min(Math.max(qx, qy), 0) - r;
}

function sdSegment(px, py, ax, ay, bx, by) {
  const pax = px - ax, pay = py - ay;
  const bax = bx - ax, bay = by - ay;
  const h = clamp((pax * bax + pay * bay) / (bax * bax + bay * bay), 0, 1);
  return Math.hypot(pax - bax * h, pay - bay * h);
}

function rotatePoint(px, py, cx, cy, angle) {
  const c = Math.cos(angle), s = Math.sin(angle);
  const dx = px - cx, dy = py - cy;
  return [cx + dx * c - dy * s, cy + dx * s + dy * c];
}

// Pre-sample a graceful S-loop stroke on the card (normalized 0..1 coordinates).
function buildStrokePoints(samples = 96) {
  const pts = [];
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    // Cubic Bezier forming an expressive relay ribbon loop.
    const u = 1 - t;
    const x = u * u * u * 0.25 + 3 * u * u * t * 0.38 + 3 * u * t * t * 0.50 + t * t * t * 0.69;
    const y = u * u * u * 0.64 + 3 * u * u * t * 0.30 + 3 * u * t * t * 0.72 + t * t * t * 0.36;
    pts.push([x, y]);
  }
  return pts;
}

const STROKE_PTS = buildStrokePoints(96);

const BG_FOREST = [0x2f, 0x52, 0x43];
const CARD_SHADOW = [0x1c, 0x33, 0x29];
const CARD_BACK = [0xe4, 0xdf, 0xd0];
const CARD_PAPER = [0xf8, 0xf6, 0xef];
const RULE_LINE = [0xe6, 0xe1, 0xd3];
const INK_DARK = [0x24, 0x2b, 0x25];
const VERMILION = [0xc2, 0x4c, 0x38];
const PENCIL_WOOD = [0xd9, 0xa8, 0x62];
const PENCIL_BODY = [0x2f, 0x52, 0x43];

function sampleColor(u, v) {
  let col = BG_FOREST;

  // Back relay card rotated slightly left for stacked paper depth.
  const [bx, by] = rotatePoint(u, v, 0.50, 0.51, -0.14);
  const dBack = sdRoundBox(bx, by, 0.50, 0.51, 0.30, 0.26, 0.055);
  col = blend(col, CARD_SHADOW, smoothEdge(dBack - 0.025, 0.03) * 0.25);
  col = blend(col, CARD_BACK, smoothEdge(dBack, 0.008));

  // Front cream sketchbook card tilted slightly right.
  const [fx, fy] = rotatePoint(u, v, 0.50, 0.50, 0.045);
  const dShadow = sdRoundBox(fx, fy - 0.024, 0.50, 0.50, 0.31, 0.26, 0.058);
  col = blend(col, CARD_SHADOW, smoothEdge(dShadow, 0.022) * 0.34);

  const dCard = sdRoundBox(fx, fy, 0.50, 0.50, 0.31, 0.26, 0.058);
  col = blend(col, CARD_PAPER, smoothEdge(dCard, 0.006));

  if (dCard < 0.01) {
    // Subtle sketchbook dot grid inside card.
    const gx = ((fx - 0.25) / 0.085);
    const gy = ((fy - 0.30) / 0.085);
    if (fx > 0.23 && fx < 0.77 && fy > 0.29 && fy < 0.71) {
      const rx = gx - Math.round(gx);
      const ry = gy - Math.round(gy);
      const dd = Math.hypot(rx, ry);
      col = blend(col, RULE_LINE, smoothEdge(dd - 0.08, 0.06) * 0.85 * smoothEdge(dCard + 0.02, 0.005));
    }

    // Continuous doodle stroke (vermilion tail transitioning into dark ink head).
    let minD = 99;
    let bestT = 0;
    for (let i = 0; i < STROKE_PTS.length - 1; i++) {
      const a = STROKE_PTS[i], b = STROKE_PTS[i + 1];
      const d = sdSegment(fx, fy, a[0], a[1], b[0], b[1]);
      if (d < minD) {
        minD = d;
        bestT = i / (STROKE_PTS.length - 1);
      }
    }
    const strokeCol = bestT < 0.45 ? VERMILION : INK_DARK;
    const width = 0.025 + 0.005 * Math.sin(bestT * Math.PI);
    const alpha = smoothEdge(minD - width, 0.006) * smoothEdge(dCard + 0.005, 0.004);
    col = blend(col, strokeCol, alpha);
  }

  // Minimalist diagonal pen touching the end of the stroke (0.69, 0.36).
  const [px, py] = rotatePoint(u, v, 0.69, 0.36, -0.78);
  const dShaft = sdRoundBox(px, py, 0.69, 0.21, 0.032, 0.10, 0.012);
  const dFerrule = sdRoundBox(px, py, 0.69, 0.12, 0.032, 0.022, 0.006);
  // Cone tip from y=0.31 to y=0.36
  let dTip = 1;
  if (py >= 0.30 && py <= 0.37) {
    const t = clamp((0.36 - py) / 0.058, 0, 1);
    dTip = Math.abs(px - 0.69) - 0.032 * t;
  }
  const dNib = Math.hypot(px - 0.69, py - 0.352) - 0.013;

  // Soft shadow under pen
  const dPenShadow = sdRoundBox(px + 0.015, py + 0.012, 0.69, 0.22, 0.034, 0.115, 0.015);
  col = blend(col, CARD_SHADOW, smoothEdge(dPenShadow, 0.025) * 0.22);

  col = blend(col, PENCIL_WOOD, smoothEdge(dTip, 0.006));
  col = blend(col, INK_DARK, smoothEdge(dNib, 0.005));
  col = blend(col, PENCIL_BODY, smoothEdge(dShaft, 0.005));
  col = blend(col, VERMILION, smoothEdge(dFerrule, 0.005));

  return col;
}

function smoothEdge(d, aa) {
  return clamp(0.5 - d / Math.max(aa, 1e-5), 0, 1);
}

mkdirSync('icons', { recursive: true });
for (const n of [180, 192, 512]) {
  const rowBytes = n * 3 + 1;
  const data = Buffer.alloc(rowBytes * n);
  const ss = n <= 200 ? 2 : 1; // 2x supersampling for crisp small icons
  for (let y = 0; y < n; y++) {
    const rowOff = y * rowBytes;
    data[rowOff] = 0; // PNG filter none
    for (let x = 0; x < n; x++) {
      let r = 0, g = 0, b = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = (x + (sx + 0.5) / ss) / n;
          const v = (y + (sy + 0.5) / ss) / n;
          const c = sampleColor(u, v);
          r += c[0];
          g += c[1];
          b += c[2];
        }
      }
      const inv = 1 / (ss * ss);
      const idx = rowOff + 1 + x * 3;
      data[idx] = Math.round(clamp(r * inv, 0, 255));
      data[idx + 1] = Math.round(clamp(g * inv, 0, 255));
      data[idx + 2] = Math.round(clamp(b * inv, 0, 255));
    }
  }
  const png = Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([u32(n), u32(n), Buffer.from([8, 2, 0, 0, 0])])),
    chunk('IDAT', deflateSync(data, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
  writeFileSync('icons/app-' + n + '.png', png);
}
console.log('Generated icons/app-180.png, app-192.png, app-512.png');
