// BREWTAL software renderer: grid raycaster with textured walls, sliding doors,
// textured floor/ceiling, distance fog and z-buffered billboard sprites.
// Everything is written into one Uint32Array framebuffer.

export const TEX = 64; // wall / flat texture size (power of two)

export function shade(c, f) {
  // f: 0..256 brightness. c: ABGR uint32
  if (f >= 256) return c;
  if (f <= 0) return 0xff000000;
  const r = ((c & 0xff) * f) >> 8;
  const g = (((c >> 8) & 0xff) * f) >> 8;
  const b = (((c >> 16) & 0xff) * f) >> 8;
  return 0xff000000 | (b << 16) | (g << 8) | r;
}

function tint(c, tr, tg, tb, amt) {
  // blend colour towards (tr,tg,tb) by amt 0..256
  const r = c & 0xff, g = (c >> 8) & 0xff, b = (c >> 16) & 0xff;
  const nr = r + (((tr - r) * amt) >> 8);
  const ng = g + (((tg - g) * amt) >> 8);
  const nb = b + (((tb - b) * amt) >> 8);
  return 0xff000000 | (nb << 16) | (ng << 8) | nr;
}

export class Renderer {
  constructor(canvas, w, h) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.resize(w, h);
  }

  resize(w, h) {
    this.W = w;
    this.H = h;
    this.canvas.width = w;
    this.canvas.height = h;
    this.img = this.ctx.createImageData(w, h);
    this.px = new Uint32Array(this.img.data.buffer);
    this.zbuf = new Float32Array(w);
    this.fogTable = new Int16Array(4096);
  }

  /**
   * world: { w, h, cells:Uint8Array, doors:Map<idx,{open,orient}>, wallTex:Array<tex>, floorTex, ceilTex, sky, fog, light }
   * cam: { x, y, dirX, dirY, planeX, planeY, bob, flash }
   * sprites: [{ x, y, tex, scale, z, tint, flip, squash }]
   */
  render(world, cam, sprites) {
    const { W, H, px, zbuf } = this;
    const horizon = (H >> 1) + (cam.pitch | 0);
    const posZ = 0.5 * H + (cam.bob || 0);
    const light = world.light ?? 1;
    const fogDist = world.fog ?? 14;
    const flash = cam.flash || 0; // muzzle flash adds light
    const brightAt = (dist) => {
      let f = (1.15 - dist / fogDist) * light + flash * 0.35;
      if (f > 1) f = 1;
      if (f < 0.04) f = 0.04;
      return (f * 256) | 0;
    };

    // ---- floor & ceiling (horizontal scanlines) ----
    const rdx0 = cam.dirX - cam.planeX, rdy0 = cam.dirY - cam.planeY;
    const rdx1 = cam.dirX + cam.planeX, rdy1 = cam.dirY + cam.planeY;
    const ft = world.floorTex.px, ct = world.ceilTex ? world.ceilTex.px : null;
    const sky = world.sky; // optional {px,w,h}
    const mask = TEX - 1;
    for (let y = 0; y < H; y++) {
      const isFloor = y > horizon;
      const p = isFloor ? y - horizon : horizon - y;
      if (p === 0) {
        const row = y * W;
        for (let x = 0; x < W; x++) px[row + x] = 0xff000000;
        continue;
      }
      const camZ = isFloor ? posZ : H - posZ;
      const rowDist = camZ / p;
      const stepX = (rowDist * (rdx1 - rdx0)) / W;
      const stepY = (rowDist * (rdy1 - rdy0)) / W;
      let fx = cam.x + rowDist * rdx0;
      let fy = cam.y + rowDist * rdy0;
      const f = brightAt(rowDist);
      const row = y * W;
      if (isFloor) {
        for (let x = 0; x < W; x++) {
          const tx = ((fx * TEX) | 0) & mask;
          const ty = ((fy * TEX) | 0) & mask;
          px[row + x] = shade(ft[ty * TEX + tx], f);
          fx += stepX;
          fy += stepY;
        }
      } else if (sky) {
        // panoramic sky: column -> angle
        const sy = Math.min(sky.h - 1, Math.max(0, ((y / Math.max(1, horizon)) * sky.h) | 0));
        const base = Math.atan2(cam.dirY, cam.dirX);
        for (let x = 0; x < W; x++) {
          const a = base + Math.atan(((2 * x) / W - 1) * Math.hypot(cam.planeX, cam.planeY));
          let u = (a / (Math.PI * 2)) % 1;
          if (u < 0) u += 1;
          px[row + x] = sky.px[sy * sky.w + ((u * sky.w) | 0)];
        }
      } else {
        for (let x = 0; x < W; x++) {
          const tx = ((fx * TEX) | 0) & mask;
          const ty = ((fy * TEX) | 0) & mask;
          px[row + x] = shade(ct[ty * TEX + tx], f);
          fx += stepX;
          fy += stepY;
        }
      }
    }

    // ---- walls ----
    const cells = world.cells, mw = world.w, mh = world.h, doors = world.doors;
    for (let x = 0; x < W; x++) {
      const camX = (2 * x) / W - 1;
      const rdx = cam.dirX + cam.planeX * camX;
      const rdy = cam.dirY + cam.planeY * camX;
      let mx = cam.x | 0, my = cam.y | 0;
      const ddx = rdx === 0 ? 1e30 : Math.abs(1 / rdx);
      const ddy = rdy === 0 ? 1e30 : Math.abs(1 / rdy);
      let stepX, stepY, sdx, sdy;
      if (rdx < 0) { stepX = -1; sdx = (cam.x - mx) * ddx; } else { stepX = 1; sdx = (mx + 1 - cam.x) * ddx; }
      if (rdy < 0) { stepY = -1; sdy = (cam.y - my) * ddy; } else { stepY = 1; sdy = (my + 1 - cam.y) * ddy; }
      let side = 0, hit = 0, dist = 0, wallU = 0, texId = 0, prevDoor = false, guard = 0;
      while (!hit && guard++ < 256) {
        const wasDoor = mx >= 0 && my >= 0 && mx < mw && my < mh && doors.has(my * mw + mx);
        if (sdx < sdy) { sdx += ddx; mx += stepX; side = 0; } else { sdy += ddy; my += stepY; side = 1; }
        if (mx < 0 || my < 0 || mx >= mw || my >= mh) { hit = 1; dist = 1e9; texId = 1; break; }
        const idx = my * mw + mx;
        const c = cells[idx];
        if (c === 0) { prevDoor = false; continue; }
        const door = doors.get(idx);
        if (door) {
          // door plane sits in the middle of the cell
          let t, u;
          if (door.orient === 0) {
            // plane x = mx + .5 (passage runs east-west)
            if (rdx === 0) continue;
            t = (mx + 0.5 - cam.x) / rdx;
            const hy = cam.y + t * rdy;
            if ((hy | 0) !== my) { prevDoor = true; continue; }
            u = hy - my;
          } else {
            if (rdy === 0) continue;
            t = (my + 0.5 - cam.y) / rdy;
            const hx = cam.x + t * rdx;
            if ((hx | 0) !== mx) { prevDoor = true; continue; }
            u = hx - mx;
          }
          if (u < door.open) { prevDoor = true; continue; } // slid away
          hit = 1;
          dist = t;
          wallU = u - door.open;
          texId = c;
          side = door.orient === 0 ? 0 : 1;
          break;
        }
        hit = 1;
        texId = c;
        prevDoor = wasDoor;
        dist = side === 0 ? sdx - ddx : sdy - ddy;
        if (side === 0) wallU = cam.y + dist * rdy; else wallU = cam.x + dist * rdx;
        wallU -= Math.floor(wallU);
      }
      if (dist < 0.0001) dist = 0.0001;
      zbuf[x] = dist;
      const lineH = H / dist;
      const top = horizon - lineH / 2 + (posZ - H / 2) / dist;
      const bot = top + lineH;
      const y0 = Math.max(0, top | 0), y1 = Math.min(H, Math.ceil(bot));
      const tex = (prevDoor && world.jambTex) ? world.jambTex : (world.wallTex[texId] || world.wallTex[1]);
      const tp = tex.px, tw = tex.w || TEX, th = tex.h || TEX;
      let tu = (wallU * tw) | 0;
      // flip so textures read left-to-right from whichever side the face is seen
      // (camera plane is dir rotated +90°: looking +x, screen-right is +y)
      if ((side === 0 && rdx < 0) || (side === 1 && rdy > 0)) tu = tw - tu - 1;
      if (tu < 0) tu = 0; if (tu >= tw) tu = tw - 1;
      let f = brightAt(dist);
      if (side === 1) f = (f * 0.82) | 0; // fake directional light
      const step = th / lineH;
      let ty = (y0 - top) * step;
      for (let y = y0; y < y1; y++) {
        const tyi = ty | 0;
        px[y * W + x] = shade(tp[(tyi < th ? tyi : th - 1) * tw + tu], f);
        ty += step;
      }
    }

    // ---- sprites ----
    const inv = 1 / (cam.planeX * cam.dirY - cam.dirX * cam.planeY);
    const list = [];
    for (const s of sprites) {
      const sx = s.x - cam.x, sy = s.y - cam.y;
      const tX = inv * (cam.dirY * sx - cam.dirX * sy);
      const tY = inv * (-cam.planeY * sx + cam.planeX * sy);
      if (tY <= 0.1) continue;
      list.push({ s, tX, tY });
    }
    list.sort((a, b) => b.tY - a.tY);
    for (const { s, tX, tY } of list) {
      const tex = s.tex;
      if (!tex) continue;
      const screenX = (W / 2) * (1 + tX / tY);
      const worldH = s.scale || 0.8; // sprite height in world units (1 = wall height)
      const sH = (H / tY) * worldH * (s.squash ?? 1);
      const sW = (H / tY) * worldH * (tex.w / tex.h) * (s.squashW ?? 1);
      // floor contact point at this distance (bottom of sprite), lifted by z
      const floorY = horizon + (posZ / tY) - ((s.z || 0) * H) / tY;
      const y1f = floorY, y0f = floorY - sH;
      const x0f = screenX - sW / 2;
      const x0 = Math.max(0, x0f | 0), x1 = Math.min(W, Math.ceil(screenX + sW / 2));
      const y0 = Math.max(0, y0f | 0), y1 = Math.min(H, Math.ceil(y1f));
      if (x0 >= x1 || y0 >= y1) continue;
      let f = s.fullbright ? 256 : brightAt(tY);
      const tw = tex.w, th = tex.h, tp = tex.px;
      const tnt = s.tint; // {r,g,b,a}
      for (let x = x0; x < x1; x++) {
        if (tY >= zbuf[x]) continue;
        let u = (((x - x0f) / sW) * tw) | 0;
        if (s.flip) u = tw - 1 - u;
        if (u < 0 || u >= tw) continue;
        const vstep = th / (y1f - y0f);
        let v = (y0 - y0f) * vstep;
        for (let y = y0; y < y1; y++, v += vstep) {
          const vi = v | 0;
          if (vi >= th) break;
          const c = tp[vi * tw + u];
          if ((c >>> 24) < 128) continue;
          let o = shade(c, f);
          if (tnt) o = tint(o, tnt.r, tnt.g, tnt.b, tnt.a);
          px[y * W + x] = o;
        }
      }
    }

    // ---- damage / pickup screen tint ----
    if (cam.screenTint && cam.screenTint.a > 0) {
      const { r, g, b, a } = cam.screenTint;
      const n = px.length;
      for (let i = 0; i < n; i++) px[i] = tint(px[i], r, g, b, a);
    }
    this.ctx.putImageData(this.img, 0, 0);
  }
}

// ---------- texture helpers ----------

/** Convert a canvas (any size) into a texture {w,h,px} */
export function canvasToTex(cv) {
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  const data = ctx.getImageData(0, 0, cv.width, cv.height);
  return { w: cv.width, h: cv.height, px: new Uint32Array(data.data.buffer.slice(0)), canvas: cv };
}

export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}
