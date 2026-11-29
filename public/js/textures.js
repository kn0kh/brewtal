// Procedural 64x64 textures for walls / floors / ceilings (the Espresso drawings go on top as posters).
import { TEX, makeCanvas, canvasToTex } from './engine.js';

function rnd(seed) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

function noise(ctx, R, amt, alpha = 0.18) {
  for (let i = 0; i < amt; i++) {
    const v = R() < 0.5 ? 0 : 255;
    ctx.fillStyle = `rgba(${v},${v},${v},${R() * alpha})`;
    ctx.fillRect((R() * TEX) | 0, (R() * TEX) | 0, 1 + ((R() * 2) | 0), 1);
  }
}

const painters = {
  brick(ctx, R, c1 = '#8a5a3c', c2 = '#5d3a26', mortar = '#3a2f28') {
    ctx.fillStyle = mortar;
    ctx.fillRect(0, 0, TEX, TEX);
    const bh = 8, bw = 16;
    for (let row = 0; row < TEX / bh; row++) {
      const off = row % 2 ? bw / 2 : 0;
      for (let x = -bw; x < TEX + bw; x += bw) {
        const t = R();
        ctx.fillStyle = t < 0.5 ? c1 : c2;
        ctx.globalAlpha = 0.75 + R() * 0.25;
        ctx.fillRect(x + off + 1, row * bh + 1, bw - 2, bh - 2);
      }
    }
    ctx.globalAlpha = 1;
    noise(ctx, R, 500);
  },
  redbrick(ctx, R) { painters.brick(ctx, R, '#9c3b2a', '#7a2c20', '#4a3a33'); },
  graffiti(ctx, R) {
    painters.brick(ctx, R, '#7d7d7d', '#666', '#3c3c3c');
    const cols = ['#ff3ea5', '#20e3b2', '#ffd400', '#3d8bff', '#ff6a00'];
    ctx.lineCap = 'round';
    for (let i = 0; i < 4; i++) {
      ctx.strokeStyle = cols[(R() * cols.length) | 0];
      ctx.lineWidth = 2 + R() * 3;
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      ctx.moveTo(R() * TEX, 20 + R() * 30);
      for (let k = 0; k < 4; k++) ctx.quadraticCurveTo(R() * TEX, R() * TEX, R() * TEX, 15 + R() * 40);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  },
  tile(ctx, R) {
    ctx.fillStyle = '#2b2b2b';
    ctx.fillRect(0, 0, TEX, TEX);
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      const b = 200 + R() * 30;
      ctx.fillStyle = y === 5 ? `rgb(${b * 0.95},${b * 0.8},${b * 0.2})` : `rgb(${b},${b},${b - 8})`;
      ctx.fillRect(x * 8 + 0.5, y * 8 + 0.5, 7, 7);
    }
    noise(ctx, R, 250, 0.12);
  },
  metal(ctx, R) {
    const g = ctx.createLinearGradient(0, 0, TEX, TEX);
    g.addColorStop(0, '#6e7378'); g.addColorStop(1, '#4b4f53');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, TEX, TEX);
    ctx.strokeStyle = '#2c2f33';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, TEX - 2, TEX - 2);
    ctx.beginPath(); ctx.moveTo(0, 32); ctx.lineTo(64, 32); ctx.stroke();
    ctx.fillStyle = '#9aa0a6';
    for (const [x, y] of [[5, 5], [59, 5], [5, 27], [59, 27], [5, 37], [59, 37], [5, 59], [59, 59]]) { ctx.beginPath(); ctx.arc(x, y, 1.6, 0, 7); ctx.fill(); }
    for (let i = 0; i < 6; i++) { ctx.fillStyle = `rgba(120,70,30,${R() * 0.35})`; ctx.fillRect(R() * 60, R() * 60, 2 + R() * 6, 1 + R() * 10); }
    noise(ctx, R, 300, 0.1);
  },
  tech(ctx, R) {
    ctx.fillStyle = '#23272d';
    ctx.fillRect(0, 0, TEX, TEX);
    ctx.fillStyle = '#343a42';
    ctx.fillRect(4, 4, 56, 24); ctx.fillRect(4, 36, 26, 24); ctx.fillRect(34, 36, 26, 24);
    for (let i = 0; i < 9; i++) { ctx.fillStyle = ['#36ff8b', '#ff4040', '#ffd23f', '#3ad0ff'][(R() * 4) | 0]; ctx.fillRect(8 + i * 5.5, 10, 3, 3); }
    ctx.fillStyle = '#0e3b2a'; ctx.fillRect(8, 16, 48, 8);
    ctx.strokeStyle = '#36ff8b'; ctx.lineWidth = 1; ctx.beginPath();
    for (let x = 8; x < 56; x += 2) ctx.lineTo(x, 20 + Math.sin(x * 0.7) * 3 * R());
    ctx.stroke();
    ctx.fillStyle = '#556'; for (let y = 40; y < 58; y += 4) ctx.fillRect(38, y, 18, 2);
    noise(ctx, R, 200, 0.1);
  },
  wood(ctx, R) {
    ctx.fillStyle = '#6b4626';
    ctx.fillRect(0, 0, TEX, TEX);
    for (let x = 0; x < TEX; x += 16) {
      ctx.fillStyle = `hsl(28, 45%, ${24 + R() * 10}%)`;
      ctx.fillRect(x + 1, 0, 15, TEX);
      ctx.strokeStyle = 'rgba(30,15,5,0.35)';
      for (let k = 0; k < 4; k++) { ctx.beginPath(); ctx.moveTo(x + 3 + R() * 10, 0); ctx.bezierCurveTo(x + R() * 16, 20, x + R() * 16, 44, x + 3 + R() * 10, 64); ctx.stroke(); }
    }
    noise(ctx, R, 200, 0.1);
  },
  concrete(ctx, R) {
    ctx.fillStyle = '#7b7b78';
    ctx.fillRect(0, 0, TEX, TEX);
    noise(ctx, R, 1600, 0.2);
    ctx.strokeStyle = 'rgba(40,40,40,0.5)';
    ctx.strokeRect(0.5, 0.5, 63, 31);
    ctx.strokeRect(0.5, 32.5, 63, 31);
    ctx.fillStyle = 'rgba(60,40,20,0.2)'; ctx.fillRect(R() * 50, 0, 4, 64);
  },
  stone(ctx, R) {
    ctx.fillStyle = '#3d3a36';
    ctx.fillRect(0, 0, TEX, TEX);
    for (let i = 0; i < 14; i++) {
      ctx.fillStyle = `hsl(30, 6%, ${30 + R() * 18}%)`;
      ctx.beginPath();
      const x = R() * 64, y = R() * 64, r = 8 + R() * 10;
      ctx.ellipse(x, y, r, r * 0.7, R() * 3, 0, 7);
      ctx.fill();
    }
    noise(ctx, R, 600, 0.15);
  },
  marble(ctx, R) {
    ctx.fillStyle = '#d9d4cc';
    ctx.fillRect(0, 0, TEX, TEX);
    ctx.strokeStyle = 'rgba(90,90,100,0.4)';
    for (let i = 0; i < 6; i++) { ctx.beginPath(); ctx.moveTo(R() * 64, 0); ctx.bezierCurveTo(R() * 64, 20, R() * 64, 40, R() * 64, 64); ctx.stroke(); }
    ctx.strokeStyle = 'rgba(0,0,0,0.25)'; ctx.strokeRect(0.5, 0.5, 63, 63);
  },
  // flats
  checker(ctx) {
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { ctx.fillStyle = (x + y) % 2 ? '#2a2a2a' : '#cfcac0'; ctx.fillRect(x * 8, y * 8, 8, 8); }
  },
  grate(ctx, R) {
    ctx.fillStyle = '#1b1d1f'; ctx.fillRect(0, 0, TEX, TEX);
    ctx.fillStyle = '#5a5f63';
    for (let i = 0; i < TEX; i += 8) { ctx.fillRect(i, 0, 3, TEX); ctx.fillRect(0, i, TEX, 3); }
    noise(ctx, R, 300, 0.15);
  },
  carpet(ctx, R) {
    ctx.fillStyle = '#5b1a1f'; ctx.fillRect(0, 0, TEX, TEX);
    ctx.strokeStyle = '#a8842c'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(32, 4); ctx.lineTo(60, 32); ctx.lineTo(32, 60); ctx.lineTo(4, 32); ctx.closePath(); ctx.stroke();
    noise(ctx, R, 900, 0.12);
  },
  dirt(ctx, R) {
    ctx.fillStyle = '#4a3b2a'; ctx.fillRect(0, 0, TEX, TEX);
    noise(ctx, R, 1800, 0.25);
    for (let i = 0; i < 10; i++) { ctx.fillStyle = `rgba(30,20,10,${R() * 0.5})`; ctx.beginPath(); ctx.arc(R() * 64, R() * 64, 1 + R() * 3, 0, 7); ctx.fill(); }
  },
  panel(ctx, R) {
    ctx.fillStyle = '#4c4f52'; ctx.fillRect(0, 0, TEX, TEX);
    ctx.strokeStyle = '#2d2f31'; ctx.lineWidth = 2; ctx.strokeRect(1, 1, 62, 62);
    ctx.fillStyle = '#5c6064'; ctx.fillRect(6, 6, 52, 52);
    noise(ctx, R, 300, 0.1);
  },
  lamp(ctx, R) {
    painters.panel(ctx, R);
    ctx.fillStyle = '#fff6d0'; ctx.fillRect(16, 26, 32, 12);
    ctx.fillStyle = 'rgba(255,240,180,0.25)'; ctx.fillRect(10, 20, 44, 24);
  },
  door(ctx, R) {
    painters.metal(ctx, R);
    ctx.fillStyle = '#7a1f1f'; ctx.fillRect(4, 4, 56, 56);
    ctx.fillStyle = '#b8b8b8'; ctx.fillRect(28, 4, 8, 56);
    ctx.fillStyle = '#ffcc00';
    for (let y = 8; y < 60; y += 12) { ctx.save(); ctx.translate(16, y); ctx.rotate(-0.5); ctx.fillRect(-10, 0, 20, 4); ctx.restore(); }
    ctx.fillStyle = '#111'; ctx.fillRect(30, 28, 4, 8);
  },
  bluedoor(ctx, R) {
    painters.door(ctx, R);
    ctx.fillStyle = '#1f4fd6'; ctx.fillRect(4, 4, 24, 56); ctx.fillRect(36, 4, 24, 56);
    ctx.fillStyle = '#9cc0ff'; ctx.font = 'bold 14px monospace'; ctx.fillText('B', 10, 38); ctx.fillText('B', 42, 38);
  },
  secdoor(ctx, R, ok = false) {
    painters.metal(ctx, R);
    ctx.fillStyle = '#2a2d31'; ctx.fillRect(3, 3, 58, 58);
    ctx.fillStyle = '#5b2a86'; ctx.fillRect(6, 6, 52, 10);
    ctx.fillStyle = '#f2e6ff'; ctx.font = 'bold 9px monospace'; ctx.fillText('SECURE 2FA', 7, 14);
    // keypad
    ctx.fillStyle = '#111'; ctx.fillRect(36, 22, 20, 26);
    for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) { ctx.fillStyle = '#9aa0a6'; ctx.fillRect(38 + c * 6, 24 + r * 6, 4, 4); }
    // phone glyph
    ctx.fillStyle = '#ddd'; ctx.fillRect(12, 22, 14, 24); ctx.fillStyle = '#3ad0ff'; ctx.fillRect(14, 25, 10, 15);
    ctx.fillStyle = '#111'; ctx.fillRect(17, 42, 4, 2);
    // status led
    ctx.fillStyle = ok ? '#2ecc71' : '#ff3030'; ctx.beginPath(); ctx.arc(32, 55, 3.5, 0, 7); ctx.fill();
    ctx.fillStyle = '#ffcc00';
    for (let x = 4; x < 60; x += 8) ctx.fillRect(x, 50, 4, 2);
  },
  secdoorOk(ctx, R) { painters.secdoor(ctx, R, true); },
  jamb(ctx, R) {
    ctx.fillStyle = '#3a3d40'; ctx.fillRect(0, 0, TEX, TEX);
    ctx.fillStyle = '#ffcc00';
    for (let y = 0; y < 64; y += 16) { ctx.fillRect(0, y, 64, 8); }
    ctx.fillStyle = '#222'; for (let y = 8; y < 64; y += 16) ctx.fillRect(0, y, 64, 8);
    noise(ctx, R, 200, 0.15);
  },
  exit(ctx, R) {
    painters.tech(ctx, R);
    ctx.fillStyle = '#111'; ctx.fillRect(14, 12, 36, 40);
    ctx.fillStyle = '#c0392b'; ctx.fillRect(18, 16, 28, 14);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 10px monospace'; ctx.fillText('EXIT', 20, 27);
    ctx.fillStyle = '#888'; ctx.fillRect(28, 34, 8, 14);
    ctx.fillStyle = '#ddd'; ctx.fillRect(26, 34, 12, 5);
  },
  exitOn(ctx, R) {
    painters.exit(ctx, R);
    ctx.fillStyle = '#2ecc71'; ctx.fillRect(18, 16, 28, 14);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 10px monospace'; ctx.fillText('EXIT', 20, 27);
    ctx.fillStyle = '#ddd'; ctx.fillRect(26, 43, 12, 5);
  },
};

export const TEXTURE_NAMES = Object.keys(painters);

const cache = new Map();
export function proceduralTexture(name, seed = 7) {
  const k = name + ':' + seed;
  if (cache.has(k)) return cache.get(k);
  const cv = makeCanvas(TEX, TEX);
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  (painters[name] || painters.brick)(ctx, rnd(seed + name.length * 97));
  const tex = canvasToTex(cv);
  cache.set(k, tex);
  return tex;
}

/** Hang a picture (an Espresso drawing, already a canvas) onto a base wall texture. */
export function posterTexture(baseName, pictureCanvas, seed = 3) {
  const S = 128; // posters get double resolution so the drawings read well
  const cv = makeCanvas(S, S);
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(proceduralTexture(baseName, seed).canvas, 0, 0, S, S);
  // frame
  const fx = 14, fy = 12, fw = S - 28, fh = S - 34;
  ctx.fillStyle = '#2a1b0e';
  ctx.fillRect(fx - 5, fy - 5, fw + 10, fh + 10);
  ctx.fillStyle = '#b08d57';
  ctx.fillRect(fx - 3, fy - 3, fw + 6, fh + 6);
  ctx.fillStyle = '#f4efe4';
  ctx.fillRect(fx, fy, fw, fh);
  if (pictureCanvas) {
    ctx.imageSmoothingEnabled = true;
    const r = Math.min((fw - 6) / pictureCanvas.width, (fh - 6) / pictureCanvas.height);
    const w = pictureCanvas.width * r, h = pictureCanvas.height * r;
    ctx.drawImage(pictureCanvas, fx + (fw - w) / 2, fy + (fh - h) / 2, w, h);
  } else {
    ctx.fillStyle = '#cfc6b4';
    ctx.font = 'bold 12px monospace';
    ctx.fillText('drawing…', fx + 22, fy + fh / 2);
  }
  // light glare
  ctx.fillStyle = 'rgba(255,255,255,0.07)';
  ctx.beginPath(); ctx.moveTo(fx, fy); ctx.lineTo(fx + fw * 0.5, fy); ctx.lineTo(fx, fy + fh * 0.6); ctx.fill();
  return canvasToTex(cv);
}
