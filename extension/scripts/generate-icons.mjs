#!/usr/bin/env node
/**
 * Heyang Relay MV3 (禾杨星桥插件) - Procedural Geometric Star-Bridge Icon Generator
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 * License: MIT (100% Clean-Room Original Code, Zero External Dependencies)
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ASSETS_DIR = path.resolve(__dirname, '..', 'assets');

// Standard IEEE 802.3 CRC-32 table for valid PNG chunk checksums
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buffer) {
  let c = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    c = CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePngRgba(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type: RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter type 0 (None)
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', compressed),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function mix(a, b, t) {
  return a + (b - a) * t;
}

function blendOver(dst, src) {
  const sa = src[3];
  const da = dst[3];
  const outA = sa + da * (1 - sa);
  if (outA <= 0) return [0, 0, 0, 0];
  return [
    (src[0] * sa + dst[0] * da * (1 - sa)) / outA,
    (src[1] * sa + dst[1] * da * (1 - sa)) / outA,
    (src[2] * sa + dst[2] * da * (1 - sa)) / outA,
    outA,
  ];
}

// Signed distance to rounded rectangle centered at (0, 0)
function sdRoundedBox(px, py, bx, by, r) {
  const qx = Math.abs(px) - bx + r;
  const qy = Math.abs(py) - by + r;
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inside = Math.min(Math.max(qx, qy), 0);
  return outside + inside - r;
}

// Signed distance to a 4-point star / astroid diamond centered at (cx, cy)
function sdStarDiamond(px, py, cx, cy, radius) {
  const dx = Math.abs(px - cx) / radius;
  const dy = Math.abs(py - cy) / radius;
  return (Math.pow(dx, 0.72) + Math.pow(dy, 0.72) - 1.0) * radius;
}

// Evaluate one normalized pixel coordinate (u, v) in [-1, 1] x [-1, 1]
function sampleStarBridge(u, v, pixelSpan) {
  const aa = pixelSpan * 1.15;
  let color = [0, 0, 0, 0];

  // 1. Deep-sea obsidian-indigo rounded square tile
  const boxDist = sdRoundedBox(u, v, 0.90, 0.90, 0.30);
  const boxAlpha = 1 - smoothstep(-aa, aa, boxDist);
  if (boxAlpha <= 0) {
    return color;
  }

  // Background vertical + radial gradient
  const gradT = clamp((v + 1) * 0.5, 0, 1);
  const rad = Math.hypot(u, v + 0.12);
  const radialGlow = Math.exp(-rad * rad * 2.1);

  let bgR = mix(14, 7, gradT) + radialGlow * 16;
  let bgG = mix(26, 13, gradT) + radialGlow * 38;
  let bgB = mix(52, 28, gradT) + radialGlow * 54;
  color = [clamp(bgR, 0, 255), clamp(bgG, 0, 255), clamp(bgB, 0, 255), boxAlpha];

  // 2. Subtle precision metallic-cyan inner bezel ring
  const ringDist = Math.abs(boxDist + 0.055) - 0.022;
  const ringAlpha = (1 - smoothstep(-aa, aa, ringDist)) * boxAlpha;
  if (ringAlpha > 0) {
    const sweep = clamp((u - v + 1.6) / 3.2, 0, 1);
    const rim = [
      mix(46, 125, sweep),
      mix(230, 211, sweep),
      mix(214, 252, sweep),
      ringAlpha * 0.82,
    ];
    color = blendOver(color, rim);
  }

  // 3. Lower orbital bridge arc: y = 0.28 - 0.44 * (1 - (u / 0.62)^2) for |u| <= 0.62
  const arcHalfWidth = 0.60;
  const clampedU = clamp(u, -arcHalfWidth, arcHalfWidth);
  const arcY = 0.30 - 0.54 * (1 - Math.pow(clampedU / arcHalfWidth, 2));
  const arcDist = Math.hypot(u - clampedU, v - arcY);
  const strokeHalf = 0.075;
  const arcGlow = Math.exp(-Math.pow(arcDist / 0.17, 2)) * 0.42 * boxAlpha;
  if (arcGlow > 0.01) {
    color = blendOver(color, [46, 230, 214, arcGlow]);
  }
  const arcAlpha = (1 - smoothstep(strokeHalf - aa, strokeHalf + aa, arcDist)) * boxAlpha;
  if (arcAlpha > 0) {
    const t = clamp((u + arcHalfWidth) / (2 * arcHalfWidth), 0, 1);
    const arcCol = [
      mix(46, 245, t * 0.72),
      mix(230, 198, t * 0.72),
      mix(214, 110, t * 0.72),
      arcAlpha,
    ];
    color = blendOver(color, arcCol);
  }

  // 4. Secondary delicate lower horizon deck line (bridge pier chord)
  const deckHalf = 0.48;
  const deckClampedU = clamp(u, -deckHalf, deckHalf);
  const deckDist = Math.hypot(u - deckClampedU, v - 0.36);
  const deckAlpha = (1 - smoothstep(0.032 - aa, 0.032 + aa, deckDist)) * boxAlpha;
  if (deckAlpha > 0) {
    color = blendOver(color, [148, 226, 255, deckAlpha * 0.78]);
  }

  // 5. Twin bridge anchor nodes (left cyan, right warm gold)
  const anchors = [
    { x: -0.58, y: 0.30, col: [46, 230, 214] },
    { x: 0.58, y: 0.30, col: [246, 189, 96] },
  ];
  for (const a of anchors) {
    const d = Math.hypot(u - a.x, v - a.y);
    const alpha = (1 - smoothstep(0.115 - aa, 0.115 + aa, d)) * boxAlpha;
    if (alpha > 0) {
      color = blendOver(color, [a.col[0], a.col[1], a.col[2], alpha]);
    }
    const core = (1 - smoothstep(0.048 - aa, 0.048 + aa, d)) * boxAlpha;
    if (core > 0) {
      color = blendOver(color, [245, 252, 255, core]);
    }
  }

  // 6. Apex star-relay diamond beacon at (0, -0.32)
  const starDist = sdStarDiamond(u, v, 0, -0.30, 0.30);
  const starHalo = Math.exp(-Math.pow(Math.hypot(u, v + 0.30) / 0.34, 2)) * 0.45 * boxAlpha;
  if (starHalo > 0.01) {
    color = blendOver(color, [120, 245, 255, starHalo]);
  }
  const starAlpha = (1 - smoothstep(-aa, aa, starDist)) * boxAlpha;
  if (starAlpha > 0) {
    color = blendOver(color, [238, 252, 255, starAlpha]);
  }

  return color;
}

function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const supersample = size <= 24 ? 6 : 4;
  const pixelSpan = 2 / size;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;

      for (let sy = 0; sy < supersample; sy += 1) {
        for (let sx = 0; sx < supersample; sx += 1) {
          const u = ((x + (sx + 0.5) / supersample) / size) * 2 - 1;
          const v = ((y + (sy + 0.5) / supersample) / size) * 2 - 1;
          const sample = sampleStarBridge(u, v, pixelSpan);
          r += sample[0] * sample[3];
          g += sample[1] * sample[3];
          b += sample[2] * sample[3];
          a += sample[3];
        }
      }

      const samples = supersample * supersample;
      const outA = a / samples;
      const idx = (y * size + x) * 4;
      if (outA > 0) {
        rgba[idx] = Math.round(clamp(r / a, 0, 255));
        rgba[idx + 1] = Math.round(clamp(g / a, 0, 255));
        rgba[idx + 2] = Math.round(clamp(b / a, 0, 255));
        rgba[idx + 3] = Math.round(clamp(outA * 255, 0, 255));
      } else {
        rgba[idx] = 0;
        rgba[idx + 1] = 0;
        rgba[idx + 2] = 0;
        rgba[idx + 3] = 0;
      }
    }
  }

  return encodePngRgba(size, size, rgba);
}

fs.mkdirSync(ASSETS_DIR, { recursive: true });
for (const size of [16, 48, 128]) {
  const png = renderIcon(size);
  const outPath = path.join(ASSETS_DIR, `icon-${size}.png`);
  fs.writeFileSync(outPath, png);
  console.log(`[heyang-relay] generated ${outPath} (${png.length} bytes)`);
}
