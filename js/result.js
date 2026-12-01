/*
 * 結果画像をキャンバスに描く。画面表示と画像保存は同じ絵を使う。
 */
(function (global) {
  'use strict';

  const W = 1080;
  const PAD = 48;
  const FONTS = {
    maru: { family: '"Zen Maru Gothic"', weight: 900 },
    bold: { family: '"Dela Gothic One"', weight: 400 },
    hand: { family: '"Yomogi"', weight: 400 },
  };
  const FALLBACK = ', "Hiragino Maru Gothic ProN", "Hiragino Sans", sans-serif';

  const imgCache = new Map();
  function loadImage(src) {
    if (!imgCache.has(src)) {
      imgCache.set(src, new Promise((resolve) => {
        const im = new Image();
        im.onload = () => resolve(im);
        im.onerror = () => resolve(null);
        im.src = src;
      }));
    }
    return imgCache.get(src);
  }

  // ---------------------------------------------------------------- 色
  function hexToRgb(hex) {
    const n = parseInt(hex.replace('#', ''), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function mix(hex, toHex, t) {
    const a = hexToRgb(hex), b = hexToRgb(toHex);
    const c = a.map((v, i) => Math.round(v + (b[i] - v) * t));
    return `rgb(${c[0]},${c[1]},${c[2]})`;
  }

  function palette(bg, theme) {
    if (bg === 'dark') return {
      bg: '#1d1a22', card: '#2a2630', ink: '#f6f2ee', muted: '#a49cab', accent: mix(theme, '#ffffff', .15),
      tint: (c) => mix(c, '#2a2630', .55),
    };
    if (bg === 'theme') return {
      bg: mix(theme, '#ffffff', .15), card: '#ffffff', ink: '#2a2530', muted: '#7a7480', accent: theme,
      tint: (c) => mix(c, '#ffffff', .78), headInk: '#ffffff',
    };
    return {
      bg: '#fbf8f3', card: '#ffffff', ink: '#2a2530', muted: '#7a7480', accent: theme,
      tint: (c) => mix(c, '#ffffff', .8),
    };
  }

  // ---------------------------------------------------------------- 描画ユーティリティ
  function rr(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h);
  }

  function font(f, size) {
    return `${f.weight} ${size}px ${f.family}${FALLBACK}`;
  }

  /** 幅に収まるまで文字を小さくして描く */
  function fitText(ctx, text, x, y, maxW, size, f, minSize = 14) {
    let s = size;
    ctx.font = font(f, s);
    while (ctx.measureText(text).width > maxW && s > minSize) {
      s -= 2;
      ctx.font = font(f, s);
    }
    if (ctx.measureText(text).width > maxW) {
      let t = text;
      while (t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
      text = t + '…';
    }
    ctx.fillText(text, x, y);
    return s;
  }

  /** 画像を枠内に収める(contain) */
  function drawContain(ctx, im, x, y, w, h) {
    if (!im) return;
    const s = Math.min(w / im.width, h / im.height);
    const dw = im.width * s, dh = im.height * s;
    ctx.drawImage(im, x + (w - dw) / 2, y + (h - dh), dw, dh);
  }

  /** 画像で枠を埋める(cover)。顔が切れないよう上寄せ */
  function drawCover(ctx, im, x, y, w, h) {
    if (!im) return;
    const s = Math.max(w / im.width, h / im.height);
    const sw = w / s, sh = h / s;
    const sx = (im.width - sw) / 2;
    const sy = Math.min(im.height - sh, im.height * 0.02);
    ctx.drawImage(im, sx, Math.max(0, sy), sw, sh, x, y, w, h);
  }

  function rankLabel(r) {
    return `${r}位`;
  }

  // ---------------------------------------------------------------- ヘッダー/フッター
  function drawHeader(ctx, o, pal, f) {
    const title = o.name ? `${o.name}の推し${o.data.short}` : `わたしの推し${o.data.short}`;
    ctx.fillStyle = pal.accent;
    rr(ctx, PAD, PAD, 12, 84, 6); ctx.fill();
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.fillStyle = pal.headInk ? 'rgba(255,255,255,.85)' : pal.muted;
    ctx.font = font(FONTS.maru, 26);
    ctx.fillText(`${o.data.short} BEST ${o.topN}`, PAD + 32, PAD + 30);
    ctx.fillStyle = pal.headInk || pal.ink;
    fitText(ctx, title, PAD + 32, PAD + 82, W - PAD * 2 - 32, 50, f, 26);
    return PAD + 120;
  }

  function drawFooter(ctx, h, pal) {
    ctx.fillStyle = pal.headInk || pal.muted;
    ctx.globalAlpha = .8;
    ctx.font = font(FONTS.maru, 22);
    ctx.textAlign = 'right';
    ctx.fillText(`#${o_tag}`, W - PAD, h - 30);
    ctx.textAlign = 'left';
    const d = new Date();
    ctx.fillText(`${d.getFullYear()}.${d.getMonth() + 1}.${d.getDate()}`, PAD, h - 30);
    ctx.globalAlpha = 1;
  }
  let o_tag = 'マスコットソート';

  // ---------------------------------------------------------------- ランキング表示
  function rankingLayout(entries) {
    // 位置(並び順)で段を分ける: 1人目=大, 2〜3人目=中, 4人目以降=小
    const big = entries.slice(0, 1);
    const mid = entries.slice(1, 3);
    const small = entries.slice(3);
    const cols = 4;
    const smallRows = Math.ceil(small.length / cols);
    const h = PAD + 136 + 600 + (mid.length ? 24 + 470 : 0) + (smallRows ? 24 + smallRows * 318 - 18 : 0) + 96;
    return { big, mid, small, cols, h };
  }

  async function drawRanking(ctx, o, pal, f, entries, top) {
    const L = rankingLayout(entries);
    const inner = W - PAD * 2;
    let y = top;

    // 1位
    for (const e of L.big) {
      const h = 600;
      ctx.fillStyle = pal.tint(e.c.color);
      rr(ctx, PAD, y, inner, h, 28); ctx.fill();
      const im = await loadImage(e.c.image);
      ctx.save();
      rr(ctx, PAD, y, inner, h, 28); ctx.clip();
      drawContain(ctx, im, PAD + 20, y + 24, inner * 0.56, h - 24);
      ctx.restore();
      const tx = PAD + inner * 0.6;
      const tw = inner * 0.38;
      ctx.fillStyle = pal.accent;
      ctx.font = font(FONTS.bold, 140);
      ctx.textAlign = 'left';
      ctx.fillText(String(e.rank), tx, y + 230);
      ctx.font = font(f, 52);
      const nw = ctx.measureText(String(e.rank)).width;
      ctx.font = font(FONTS.bold, 140);
      const rw = ctx.measureText(String(e.rank)).width;
      ctx.font = font(f, 52);
      ctx.fillText('位', tx + rw + 8, y + 230);
      void nw;
      ctx.fillStyle = pal.ink;
      fitText(ctx, e.c.name, tx, y + 330, tw, 64, f, 28);
      ctx.fillStyle = e.c.color;
      rr(ctx, tx, y + 360, 80, 10, 5); ctx.fill();
      y += h;
    }

    // 2〜3位
    if (L.mid.length) {
      y += 24;
      const gap = 24;
      const cw = (inner - gap) / 2;
      const h = 470;
      for (let i = 0; i < L.mid.length; i++) {
        const e = L.mid[i];
        const x = PAD + i * (cw + gap);
        ctx.fillStyle = pal.tint(e.c.color);
        rr(ctx, x, y, cw, h, 24); ctx.fill();
        const im = await loadImage(e.c.image);
        ctx.save();
        rr(ctx, x, y, cw, h, 24); ctx.clip();
        drawContain(ctx, im, x + 16, y + 20, cw - 32, h - 110);
        ctx.restore();
        drawBadge(ctx, x + 18, y + 18, e.rank, pal, 64);
        ctx.fillStyle = pal.ink;
        ctx.textAlign = 'center';
        fitText(ctx, e.c.name, x + cw / 2, y + h - 34, cw - 40, 40, f, 20);
        ctx.textAlign = 'left';
      }
      y += h;
    }

    // 4位以降
    if (L.small.length) {
      y += 24;
      const gap = 18;
      const cw = (inner - gap * (L.cols - 1)) / L.cols;
      const ch = 300;
      for (let i = 0; i < L.small.length; i++) {
        const e = L.small[i];
        const x = PAD + (i % L.cols) * (cw + gap);
        const yy = y + Math.floor(i / L.cols) * (ch + gap);
        ctx.fillStyle = pal.card;
        rr(ctx, x, yy, cw, ch, 20); ctx.fill();
        const im = await loadImage(e.c.icon || e.c.image);
        const s = cw - 36;
        ctx.save();
        rr(ctx, x + 18, yy + 18, s, s, 16); ctx.clip();
        ctx.fillStyle = pal.tint(e.c.color);
        ctx.fillRect(x + 18, yy + 18, s, s);
        drawCover(ctx, im, x + 18, yy + 18, s, s);
        ctx.restore();
        drawBadge(ctx, x + 8, yy + 8, e.rank, pal, 52);
        ctx.fillStyle = pal.ink;
        ctx.textAlign = 'center';
        fitText(ctx, e.c.name, x + cw / 2, yy + ch - 28, cw - 20, 28, f, 14);
        ctx.textAlign = 'left';
      }
    }
  }

  function drawBadge(ctx, x, y, rank, pal, size) {
    ctx.fillStyle = pal.accent;
    ctx.beginPath();
    ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = font(FONTS.bold, size * (rank >= 10 ? .42 : .5));
    ctx.fillText(String(rank), x + size / 2, y + size / 2 + 2);
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
  }

  // ---------------------------------------------------------------- ツリーマップ
  /** 面積に比例した大胆な配置（squarified treemap）。上位ほど大きく左上に来る */
  function squarify(items, x, y, w, h) {
    const total = items.reduce((s, it) => s + it.value, 0);
    const scale = (w * h) / total;
    const nodes = items.map((it) => ({ it, area: it.value * scale }));
    const out = [];
    let rect = { x, y, w, h };
    let row = [];
    const worst = (row, side) => {
      const s = row.reduce((a, n) => a + n.area, 0);
      let mx = 0, mn = Infinity;
      for (const n of row) { mx = Math.max(mx, n.area); mn = Math.min(mn, n.area); }
      return Math.max((side * side * mx) / (s * s), (s * s) / (side * side * mn));
    };
    const place = (row) => {
      const s = row.reduce((a, n) => a + n.area, 0);
      if (rect.w >= rect.h) {
        const cw = s / rect.h;
        let yy = rect.y;
        for (const n of row) {
          const hh = n.area / cw;
          out.push({ it: n.it, x: rect.x, y: yy, w: cw, h: hh });
          yy += hh;
        }
        rect = { x: rect.x + cw, y: rect.y, w: rect.w - cw, h: rect.h };
      } else {
        const rh = s / rect.w;
        let xx = rect.x;
        for (const n of row) {
          const ww = n.area / rh;
          out.push({ it: n.it, x: xx, y: rect.y, w: ww, h: rh });
          xx += ww;
        }
        rect = { x: rect.x, y: rect.y + rh, w: rect.w, h: rect.h - rh };
      }
    };
    for (const n of nodes) {
      const side = Math.min(rect.w, rect.h);
      if (!row.length || worst(row.concat(n), side) <= worst(row, side)) row.push(n);
      else { place(row); row = [n]; }
    }
    if (row.length) place(row);
    return out;
  }

  /** 画像の一部 (sx,sy,sw,sh) を枠 (dx,dy,dw,dh) に描く。画像の外にはみ出す部分は描かない */
  function drawRegion(ctx, im, sx, sy, sw, sh, dx, dy, dw, dh) {
    const kx = dw / sw, ky = dh / sh;
    const x0 = Math.max(0, sx), y0 = Math.max(0, sy);
    const x1 = Math.min(im.width, sx + sw), y1 = Math.min(im.height, sy + sh);
    if (x1 <= x0 || y1 <= y0) return;
    ctx.drawImage(im, x0, y0, x1 - x0, y1 - y0,
      dx + (x0 - sx) * kx, dy + (y0 - sy) * ky, (x1 - x0) * kx, (y1 - y0) * ky);
  }

  /**
   * 顔アップで描く。face = [中心x, 中心y, 顔の大きさ]（立ち絵画像に対する割合）
   * 顔の大きさが枠の短い辺の FACE_ZOOM 倍になるように拡大し、顔は枠のやや上に置く
   */
  const FACE_ZOOM = 0.7;
  async function drawFace(ctx, c, face, x, y, w, h) {
    const main = await loadImage(c.image);
    if (!main) return;
    const Wm = main.width, Hm = main.height;
    const [cx, cy, size] = face;
    const scale = (FACE_ZOOM * Math.min(w, h)) / (size * Wm);
    const cw = w / scale, ch = h / scale;
    const sx = cx * Wm - cw / 2;
    const sy = cy * Hm - ch * 0.42;
    // 高解像度の顔画像の範囲に収まるなら、そちらを使う（ぼやけない）
    const r = c.faceRect;
    if (c.faceImage && r) {
      const fx = r.x * Wm, fy = r.y * Hm, fw = r.w * Wm, fh = r.h * Hm;
      if (sx >= fx - 0.5 && sy >= fy - 0.5 && sx + cw <= fx + fw + 0.5 && sy + ch <= fy + fh + 0.5) {
        const fi = await loadImage(c.faceImage);
        if (fi) {
          const k = fi.width / fw;
          drawRegion(ctx, fi, (sx - fx) * k, (sy - fy) * k, cw * k, ch * k, x, y, w, h);
          return;
        }
      }
    }
    drawRegion(ctx, main, sx, sy, cw, ch, x, y, w, h);
  }

  async function drawTreemap(ctx, o, pal, f, entries, top, height) {
    // 順位の差をはっきり出す（1位と10位で面積がおよそ5倍）
    const items = entries.map((e) => ({ e, value: Math.pow(o.topN + 2 - Math.min(e.rank, o.topN), 1.3) }));
    const rects = squarify(items, PAD, top, W - PAD * 2, height);
    const gap = 6;
    for (const r of rects) {
      const e = r.it.e;
      const x = r.x + gap / 2, y = r.y + gap / 2, w = r.w - gap, h = r.h - gap;
      ctx.save();
      rr(ctx, x, y, w, h, 16); ctx.clip();
      ctx.fillStyle = pal.tint(e.c.color);
      ctx.fillRect(x, y, w, h);

      const face = global.FACES && global.FACES[e.c.id];
      if (face) {
        // 顔の中心に合わせてアップにする（細い枠でも顔が中央に来る）
        await drawFace(ctx, e.c, face, x, y, w, h);
      } else {
        drawCover(ctx, await loadImage(e.c.image), x, y, w, h);
      }

      // 下部を暗くして、大きな白文字で順位と名前
      const gh = Math.min(170, h * 0.5);
      const g = ctx.createLinearGradient(0, y + h - gh, 0, y + h);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(1, 'rgba(0,0,0,.6)');
      ctx.fillStyle = g;
      ctx.fillRect(x, y + h - gh, w, gh);
      const fs = Math.max(15, Math.min(56, Math.min(w, h) * 0.14));
      ctx.fillStyle = '#fff';
      ctx.textAlign = 'left';
      ctx.shadowColor = 'rgba(0,0,0,.35)';
      ctx.shadowBlur = fs * 0.25;
      ctx.font = font(FONTS.bold, fs * 0.9);
      ctx.fillText(rankLabel(e.rank), x + fs * 0.35, y + h - fs * 0.45 - fs * 1.12);
      fitText(ctx, e.c.name, x + fs * 0.35, y + h - fs * 0.4, w - fs * 0.6, fs, f, 11);
      ctx.restore();
    }
  }

  // ---------------------------------------------------------------- エントリ
  async function draw(canvas, o) {
    const f = FONTS[o.font] || FONTS.maru;
    try {
      await Promise.all([
        document.fonts.load(font(f, 40), o.data.short + 'の推し位'),
        document.fonts.load(font(FONTS.bold, 40), '0123456789位'),
        document.fonts.load(font(FONTS.maru, 26), 'BEST'),
      ]);
    } catch (_) { /* オフラインでも代替フォントで描く */ }

    const entries = [];
    for (const r of o.ranking) for (const id of r.ids) entries.push({ rank: r.rank, c: o.chars.get(id) });
    await Promise.all(entries.flatMap((e) => [loadImage(e.c.image), loadImage(e.c.icon || e.c.image)]));

    const pal = palette(o.bg, o.data.theme);
    let H;
    if (o.layout === 'treemap') H = 1350;
    else H = rankingLayout(entries).h;

    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, W, H);
    if (o.bg === 'theme') {
      ctx.fillStyle = o.data.theme;
      ctx.fillRect(0, 0, W, 200);
    }
    o_tag = o.tag || 'マスコットソート';
    const top = drawHeader(ctx, o, pal, f) + 16;
    if (o.layout === 'treemap') await drawTreemap(ctx, o, pal, f, entries, top, H - top - 90);
    else await drawRanking(ctx, o, pal, f, entries, top);
    drawFooter(ctx, H, pal);
  }

  global.ResultRenderer = { draw, loadImage, drawFace };
})(window);
