/* =========================================================
   水果大碰撞 · Fruit Blast
   融合「合成大西瓜」的物理合成玩法 + 「鱼了个鱼」的卡通视觉/连击消除感
   纯原生 Canvas，零依赖
   ========================================================= */
(() => {
  'use strict';

  // ---------- 基础常量 ----------
  const W = 480;
  const H = 720;
  const WALL = 10;
  const FLOOR = H - 10;
  const DANGER_Y = 148;
  const SPAWN_Y = 86;
  const GRAVITY = 2100;
  const MAX_TIER = 10;
  const TAU = Math.PI * 2;

  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');

  const DPR = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = W * DPR;
  canvas.height = H * DPR;
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);

  // ---------- 水果图鉴 ----------
  const FRUITS = [
    { name: '樱桃',   r: 17,  c: '#ff5f7e', c2: '#ffa8b8', score: 1,   face: 'stem' },
    { name: '草莓',   r: 23,  c: '#ff7043', c2: '#ffb199', score: 3,   face: 'berry' },
    { name: '葡萄',   r: 29,  c: '#ab47bc', c2: '#dca0e8', score: 6,   face: 'grape' },
    { name: '柠檬',   r: 36,  c: '#fbc02d', c2: '#fff3a0', score: 10,  face: 'citrus' },
    { name: '橙子',   r: 44,  c: '#ff9800', c2: '#ffd180', score: 15,  face: 'citrus' },
    { name: '苹果',   r: 53,  c: '#ef5350', c2: '#ff9e80', score: 21,  face: 'apple' },
    { name: '桃子',   r: 63,  c: '#f48fb1', c2: '#ffd3e3', score: 28,  face: 'apple' },
    { name: '菠萝',   r: 74,  c: '#f4b400', c2: '#ffe680', score: 36,  face: 'pineapple' },
    { name: '椰子',   r: 86,  c: '#9c7766', c2: '#d9b49f', score: 45,  face: 'coconut' },
    { name: '哈密瓜', r: 99,  c: '#8bc34a', c2: '#d6f3a2', score: 55,  face: 'melon' },
    { name: '西瓜',   r: 112, c: '#3fa34d', c2: '#a5e29b', score: 66,  face: 'watermelon' },
  ];

  // 前期只出小水果，手感更像原作
  const SPAWN_POOL = [0, 0, 0, 1, 1, 2, 2, 3, 4];

  // ---------- 游戏状态 ----------
  const state = {
    fruits: [],
    particles: [],
    popups: [],
    aimX: W / 2,
    currentTier: 0,
    nextTier: 1,
    dropCd: 0,
    score: 0,
    best: Number(localStorage.getItem('fruitBlastBest') || 0),
    combo: 0,
    comboTimer: 0,
    shake: 0,
    over: false,
    time: 0,
    uid: 1,
  };

  const els = {
    score: document.getElementById('score'),
    best: document.getElementById('best'),
    overlay: document.getElementById('overlay'),
    overlayTitle: document.getElementById('overlayTitle'),
    finalScore: document.getElementById('finalScore'),
    finalBest: document.getElementById('finalBest'),
    restartBtn: document.getElementById('restartBtn'),
    muteBtn: document.getElementById('muteBtn'),
  };

  els.best.textContent = String(state.best);

  // ---------- 音效（WebAudio，可静音） ----------
  const sound = {
    ctx: null,
    muted: false,
    init() {
      if (this.ctx) {
        if (this.ctx.state === 'suspended') this.ctx.resume();
        return;
      }
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) this.ctx = new AC();
    },
    tone(freq, dur, type = 'sine', gain = 0.05, slide = 0) {
      if (this.muted || !this.ctx) return;
      const t = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t);
      if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), t + dur);
      g.gain.setValueAtTime(gain, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(g).connect(this.ctx.destination);
      osc.start(t);
      osc.stop(t + dur + 0.02);
    },
    drop() { this.tone(180, 0.09, 'triangle', 0.05, -40); },
    merge(tier) {
      const base = 320 + tier * 42;
      this.tone(base, 0.14, 'triangle', 0.06, 120);
      this.tone(base * 1.5, 0.18, 'sine', 0.04, 90);
    },
    over() {
      [440, 370, 294, 220].forEach((f, i) => {
        setTimeout(() => this.tone(f, 0.22, 'sawtooth', 0.045, -30), i * 130);
      });
    },
    pop() { this.tone(520, 0.1, 'sine', 0.045, 260); },
  };

  // ---------- 工具 ----------
  const rand = (a, b) => a + Math.random() * (b - a);
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const pickTier = () => SPAWN_POOL[(Math.random() * SPAWN_POOL.length) | 0];

  function makeFruit(tier, x, y, vx = 0, vy = 0) {
    return {
      id: state.uid++,
      tier,
      x,
      y,
      vx,
      vy,
      r: FRUITS[tier].r,
      angle: rand(0, TAU),
      av: rand(-1, 1),
      pop: 0.34,
      dangerTime: 0,
      dead: false,
      merging: false,
    };
  }

  function addPopup(x, y, text, color = '#ff5f7e') {
    state.popups.push({ x, y, text, color, life: 1, vy: -46 });
  }

  function burst(x, y, color, count) {
    for (let i = 0; i < count; i++) {
      const a = rand(0, TAU);
      const sp = rand(60, 340);
      state.particles.push({
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 60,
        r: rand(3, 9),
        color,
        life: rand(0.4, 0.9),
        max: 1,
        star: Math.random() < 0.3,
        rot: rand(0, TAU),
      });
    }
    for (const p of state.particles) p.max = Math.max(p.max, p.life);
  }

  // ---------- 玩法 ----------
  function drop() {
    if (state.over || state.dropCd > 0) return;
    sound.init();

    const tier = state.currentTier;
    const r = FRUITS[tier].r;
    const x = clamp(state.aimX, WALL + r, W - WALL - r);
    state.fruits.push(makeFruit(tier, x, SPAWN_Y, 0, 60));

    state.currentTier = state.nextTier;
    state.nextTier = pickTier();
    state.dropCd = 0.34;
    sound.drop();
  }

  function tryMerge(a, b) {
    if (a.dead || b.dead || a.merging || b.merging) return false;
    if (a.tier !== b.tier) return false;

    a.merging = b.merging = true;
    a.dead = b.dead = true;

    const t = a.tier;
    const ma = a.r * a.r;
    const mb = b.r * b.r;
    const x = (a.x * ma + b.x * mb) / (ma + mb);
    const y = (a.y * ma + b.y * mb) / (ma + mb);
    const vx = (a.vx + b.vx) * 0.5;
    const vy = (a.vy + b.vy) * 0.5;

    // 连击（吸取 yulegeyu 的连续消除手感）
    state.combo = state.comboTimer > 0 ? state.combo + 1 : 1;
    state.comboTimer = 3;

    const base = FRUITS[t].score;
    const gain = base * state.combo;
    state.score += gain;

    addPopup(x, y - FRUITS[t].r * 0.6, `+${gain}${state.combo > 1 ? ` ×${state.combo}` : ''}`);
    burst(x, y, FRUITS[t].c2, 12 + t * 2);
    burst(x, y, '#ffffff', 6);
    state.shake = Math.min(16, 3 + t * 1.15);
    sound.merge(t);

    if (t < MAX_TIER) {
      const nf = makeFruit(t + 1, x, y, vx, vy * 0.4);
      state.fruits.push(nf);
      addPopup(x, y - nf.r * 0.9, FRUITS[t + 1].name + '!', FRUITS[t + 1].c);
    } else {
      // 两颗西瓜 → 消失 + 大庆祝
      state.score += 200;
      addPopup(x, y - 60, '大西瓜! +200', '#3fa34d');
      burst(x, y, '#fff3b0', 44);
      state.shake = 18;
      sound.pop();
    }
    return true;
  }

  function gameOver() {
    if (state.over) return;
    state.over = true;
    if (state.score > state.best) {
      state.best = state.score;
      localStorage.setItem('fruitBlastBest', String(state.best));
      els.overlayTitle.textContent = '新纪录！';
    } else {
      els.overlayTitle.textContent = '游戏结束';
    }
    els.finalScore.textContent = String(state.score);
    els.finalBest.textContent = String(state.best);
    els.best.textContent = String(state.best);
    els.overlay.classList.add('show');
    sound.over();
  }

  function reset() {
    state.fruits.length = 0;
    state.particles.length = 0;
    state.popups.length = 0;
    state.aimX = W / 2;
    state.currentTier = pickTier();
    state.nextTier = pickTier();
    state.dropCd = 0;
    state.score = 0;
    state.combo = 0;
    state.comboTimer = 0;
    state.shake = 0;
    state.over = false;
    els.score.textContent = '0';
    els.overlay.classList.remove('show');
  }

  // ---------- 物理 ----------
  function physicsStep(dt) {
    const fs = state.fruits;

    for (const f of fs) {
      if (f.dead) continue;
      f.vy += GRAVITY * dt;
      f.vx *= 1 - 0.6 * dt;
      f.av *= 1 - 0.8 * dt;
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      f.angle += f.av * dt;
      if (f.pop > 0) f.pop = Math.max(0, f.pop - dt);

      // 左右墙
      if (f.x - f.r < WALL) {
        f.x = WALL + f.r;
        if (f.vx < 0) f.vx *= -0.28;
        f.av += f.vy * 0.0008;
      } else if (f.x + f.r > W - WALL) {
        f.x = W - WALL - f.r;
        if (f.vx > 0) f.vx *= -0.28;
        f.av -= f.vy * 0.0008;
      }

      // 地板
      if (f.y + f.r > FLOOR) {
        f.y = FLOOR - f.r;
        if (f.vy > 0) f.vy *= -0.16;
        f.vx *= 0.88;
        // 贴地滚动
        f.av += (f.vx / f.r - f.av) * 0.18;
      }

      // 顶部保护（掉落中的水果不该飞出去）
      if (f.y - f.r < 4) {
        f.y = 4 + f.r;
        if (f.vy < 0) f.vy = 0;
      }
    }

    // 逐对碰撞：位置分离 + 冲量 + 合成判定
    for (let iter = 0; iter < 4; iter++) {
      for (let i = 0; i < fs.length; i++) {
        const a = fs[i];
        if (a.dead) continue;
        for (let j = i + 1; j < fs.length; j++) {
          const b = fs[j];
          if (b.dead) continue;

          let dx = b.x - a.x;
          let dy = b.y - a.y;
          let dist = Math.hypot(dx, dy);
          const minD = a.r + b.r;
          if (dist < 0.0001) {
            dx = 0.01;
            dy = 0.01;
            dist = 0.014;
          }

          // 同级只要接触（含相切）就合成，避免“刚好贴着永不合成”
          if (a.tier === b.tier && dist < minD + 0.6) {
            if (tryMerge(a, b)) continue;
          }

          if (dist >= minD) continue;

          const nx = dx / dist;
          const ny = dy / dist;
          const overlap = minD - dist;

          const invA = 1 / (a.r * a.r);
          const invB = 1 / (b.r * b.r);
          const invSum = invA + invB;

          // 位置修正
          const corr = (Math.max(overlap - 0.4, 0) / invSum) * 0.65;
          a.x -= nx * corr * invA;
          a.y -= ny * corr * invA;
          b.x += nx * corr * invB;
          b.y += ny * corr * invB;

          // 速度冲量
          const rvx = b.vx - a.vx;
          const rvy = b.vy - a.vy;
          const vn = rvx * nx + rvy * ny;
          if (vn < 0) {
            const e = 0.12;
            const jn = (-(1 + e) * vn) / invSum;
            a.vx -= jn * nx * invA;
            a.vy -= jn * ny * invA;
            b.vx += jn * nx * invB;
            b.vy += jn * ny * invB;

            // 切向摩擦
            const tx = -ny;
            const ty = nx;
            const vt = rvx * tx + rvy * ty;
            const jt = (-vt * 0.28) / invSum;
            a.vx -= jt * tx * invA;
            a.vy -= jt * ty * invA;
            b.vx += jt * tx * invB;
            b.vy += jt * ty * invB;

            a.av -= vn * 0.0016;
            b.av += vn * 0.0016;
          }

          // 同级碰撞 → 合成（daxigua 核心）
          if (a.tier === b.tier) tryMerge(a, b);
        }
      }
    }

    state.fruits = fs.filter((f) => !f.dead);
  }

  // ---------- 危险线判定 ----------
  function checkDanger(dt) {
    let maxT = 0;
    for (const f of state.fruits) {
      const speed = Math.hypot(f.vx, f.vy);
      if (f.y - f.r < DANGER_Y && speed < 70) {
        f.dangerTime += dt;
        if (f.dangerTime > maxT) maxT = f.dangerTime;
      } else {
        f.dangerTime = 0;
      }
    }
    return maxT > 1.35;
  }

  // ---------- 更新 ----------
  function update(dt) {
    state.time += dt;
    if (state.dropCd > 0) state.dropCd = Math.max(0, state.dropCd - dt);
    if (state.comboTimer > 0) {
      state.comboTimer -= dt;
      if (state.comboTimer <= 0) state.combo = 0;
    }
    if (state.shake > 0) state.shake = Math.max(0, state.shake - dt * 42);

    if (!state.over) {
      physicsStep(dt);
      if (checkDanger(dt)) gameOver();
      els.score.textContent = String(state.score);
    }

    // 粒子
    for (const p of state.particles) {
      p.life -= dt;
      p.vy += 900 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 1 - 1.2 * dt;
      p.rot += dt * 4;
    }
    state.particles = state.particles.filter((p) => p.life > 0);

    // 飘字
    for (const p of state.popups) {
      p.life -= dt * 1.15;
      p.y += p.vy * dt;
      p.vy *= 1 - 0.9 * dt;
    }
    state.popups = state.popups.filter((p) => p.life > 0);
  }

  // ---------- 绘制 ----------
  function drawBackground() {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#fff6e9');
    g.addColorStop(0.45, '#fef2f4');
    g.addColorStop(1, '#e8f6ee');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    // 柔和装饰圆
    const blobs = [
      [70, 120, 90, 'rgba(255, 183, 197, 0.22)'],
      [400, 220, 110, 'rgba(255, 224, 178, 0.24)'],
      [110, 560, 130, 'rgba(186, 230, 180, 0.22)'],
      [390, 640, 100, 'rgba(178, 216, 255, 0.24)'],
    ];
    for (const [x, y, r, col] of blobs) {
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, TAU);
      ctx.fill();
    }

    // 漂浮小气泡
    for (let i = 0; i < 14; i++) {
      const seed = i * 97.3;
      const bx = ((seed * 13.7) % W + W) % W;
      const by = ((seed * 5.1 + state.time * (12 + (i % 5) * 7)) % (H + 40)) - 20;
      const br = 3 + (i % 4) * 2.4;
      ctx.fillStyle = 'rgba(255,255,255,0.5)';
      ctx.beginPath();
      ctx.arc(bx, by, br, 0, TAU);
      ctx.fill();
    }
  }

  function drawDangerLine() {
    const urgent = state.fruits.some((f) => f.y - f.r < DANGER_Y);
    const pulse = urgent ? 0.55 + Math.sin(state.time * 8) * 0.35 : 0.4;

    ctx.save();
    ctx.setLineDash([10, 9]);
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = `rgba(255, 95, 110, ${pulse})`;
    ctx.beginPath();
    ctx.moveTo(18, DANGER_Y);
    ctx.lineTo(W - 18, DANGER_Y);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = `rgba(255, 95, 110, ${0.5 + pulse * 0.4})`;
    ctx.font = 'bold 13px "Trebuchet MS", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('危险线', 22, DANGER_Y - 9);
    ctx.restore();
  }

  function drawAimGuide() {
    if (state.over) return;
    const tier = state.currentTier;
    const r = FRUITS[tier].r;
    const x = clamp(state.aimX, WALL + r, W - WALL - r);

    ctx.save();
    ctx.setLineDash([6, 8]);
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(120, 100, 95, 0.28)';
    ctx.beginPath();
    ctx.moveTo(x, SPAWN_Y);
    ctx.lineTo(x, FLOOR - 6);
    ctx.stroke();
    ctx.restore();

    // 掉落预览
    ctx.save();
    ctx.globalAlpha = 0.82;
    drawFruitFace(tier, x, SPAWN_Y, r, 0, 1);
    ctx.restore();
  }

  function drawNextPreview() {
    const cx = 52;
    const cy = 62;
    ctx.save();
    ctx.fillStyle = 'rgba(255,255,255,0.72)';
    roundRect(ctx, cx - 42, cy - 40, 84, 82, 18);
    ctx.fill();
    ctx.fillStyle = '#b09a92';
    ctx.font = 'bold 11px "Trebuchet MS", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('下一个', cx, cy - 24);
    drawFruitFace(state.nextTier, cx, cy + 6, FRUITS[state.nextTier].r * 0.62, 0, 1);
    ctx.restore();
  }

  function drawCombo() {
    if (state.combo < 2 || state.comboTimer <= 0) return;
    ctx.save();
    const scale = 1 + Math.sin(state.time * 10) * 0.06;
    ctx.translate(W - 76, 78);
    ctx.scale(scale, scale);
    ctx.fillStyle = 'rgba(255, 95, 126, 0.92)';
    roundRect(ctx, -46, -22, 92, 44, 16);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 12px "Trebuchet MS", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('连击', 0, -4);
    ctx.font = 'bold 17px "Trebuchet MS", sans-serif';
    ctx.fillText(`×${state.combo}`, 0, 15);
    ctx.restore();
  }

  function roundRect(c, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    c.beginPath();
    c.moveTo(x + rr, y);
    c.arcTo(x + w, y, x + w, y + h, rr);
    c.arcTo(x + w, y + h, x, y + h, rr);
    c.arcTo(x, y + h, x, y, rr);
    c.arcTo(x, y, x + w, y, rr);
    c.closePath();
  }

  // 卡通水果本体
  function drawFruitFace(tier, x, y, r, angle, alpha = 1, popScale = 1) {
    const info = FRUITS[tier];
    const s = r / info.r;

    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.scale(popScale * s, popScale * s);
    const R = info.r;

    // 地面软阴影（世界坐标里另画，这里只画高光体）
    const g = ctx.createRadialGradient(-R * 0.34, -R * 0.42, R * 0.12, 0, 0, R * 1.06);
    g.addColorStop(0, info.c2);
    g.addColorStop(0.72, info.c);
    g.addColorStop(1, shade(info.c, -18));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, R, 0, TAU);
    ctx.fill();

    // 描边
    ctx.lineWidth = Math.max(1.6, R * 0.045);
    ctx.strokeStyle = shade(info.c, -30);
    ctx.stroke();

    // 各自的表皮装饰
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, R - 1, 0, TAU);
    ctx.clip();
    drawSkin(info.face, R);
    ctx.restore();

    // 高光
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.beginPath();
    ctx.ellipse(-R * 0.34, -R * 0.42, R * 0.21, R * 0.13, -0.55, 0, TAU);
    ctx.fill();

    // 可爱表情
    const eyeY = -R * 0.06;
    const eyeX = R * 0.3;
    const eyeR = Math.max(2.2, R * 0.105);
    ctx.fillStyle = '#43302b';
    ctx.beginPath();
    ctx.arc(-eyeX, eyeY, eyeR, 0, TAU);
    ctx.arc(eyeX, eyeY, eyeR, 0, TAU);
    ctx.fill();

    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(-eyeX + eyeR * 0.34, eyeY - eyeR * 0.36, eyeR * 0.38, 0, TAU);
    ctx.arc(eyeX + eyeR * 0.34, eyeY - eyeR * 0.36, eyeR * 0.38, 0, TAU);
    ctx.fill();

    // 腮红
    ctx.fillStyle = 'rgba(255, 130, 150, 0.42)';
    ctx.beginPath();
    ctx.ellipse(-R * 0.52, R * 0.16, R * 0.16, R * 0.1, 0, 0, TAU);
    ctx.ellipse(R * 0.52, R * 0.16, R * 0.16, R * 0.1, 0, 0, TAU);
    ctx.fill();

    // 微笑
    ctx.strokeStyle = '#5c4038';
    ctx.lineWidth = Math.max(1.4, R * 0.035);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(0, R * 0.14, R * 0.17, 0.18 * Math.PI, 0.82 * Math.PI);
    ctx.stroke();

    ctx.restore();
  }

  function drawSkin(face, R) {
    switch (face) {
      case 'stem': {
        // 樱桃梗 + 叶
        ctx.strokeStyle = '#7a5c3e';
        ctx.lineWidth = R * 0.16;
        ctx.beginPath();
        ctx.moveTo(R * 0.05, -R * 0.7);
        ctx.quadraticCurveTo(R * 0.35, -R * 1.35, R * 0.72, -R * 1.15);
        ctx.stroke();
        ctx.fillStyle = '#66bb6a';
        ctx.beginPath();
        ctx.ellipse(R * 0.86, -R * 1.12, R * 0.34, R * 0.18, -0.5, 0, TAU);
        ctx.fill();
        break;
      }
      case 'berry': {
        // 草莓籽
        ctx.fillStyle = 'rgba(255, 232, 170, 0.85)';
        for (let i = -2; i <= 2; i++) {
          for (let j = -1; j <= 2; j++) {
            const px = i * R * 0.3 + (j % 2) * R * 0.13;
            const py = j * R * 0.3 - R * 0.28;
            if (px * px + py * py < R * R * 0.82) {
              ctx.beginPath();
              ctx.ellipse(px, py, R * 0.06, R * 0.09, 0.4, 0, TAU);
              ctx.fill();
            }
          }
        }
        // 叶冠
        ctx.fillStyle = '#66bb6a';
        for (let i = -1; i <= 1; i++) {
          ctx.beginPath();
          ctx.ellipse(i * R * 0.32, -R * 0.82, R * 0.26, R * 0.14, i * 0.4, 0, TAU);
          ctx.fill();
        }
        break;
      }
      case 'grape': {
        ctx.fillStyle = 'rgba(255,255,255,0.16)';
        for (const [dx, dy, rr] of [
          [-R * 0.32, -R * 0.3, R * 0.2],
          [R * 0.3, -R * 0.22, R * 0.18],
          [-R * 0.1, R * 0.34, R * 0.19],
          [R * 0.34, R * 0.3, R * 0.15],
        ]) {
          ctx.beginPath();
          ctx.arc(dx, dy, rr, 0, TAU);
          ctx.fill();
        }
        ctx.fillStyle = '#7cb342';
        ctx.beginPath();
        ctx.ellipse(R * 0.1, -R * 0.88, R * 0.3, R * 0.15, -0.25, 0, TAU);
        ctx.fill();
        break;
      }
      case 'citrus': {
        ctx.fillStyle = 'rgba(255,255,255,0.14)';
        for (let i = 0; i < 10; i++) {
          const a = (i / 10) * TAU;
          ctx.beginPath();
          ctx.arc(Math.cos(a) * R * 0.55, Math.sin(a) * R * 0.55, R * 0.055, 0, TAU);
          ctx.fill();
        }
        ctx.fillStyle = '#8bc34a';
        ctx.beginPath();
        ctx.ellipse(R * 0.22, -R * 0.92, R * 0.28, R * 0.13, -0.5, 0, TAU);
        ctx.fill();
        break;
      }
      case 'apple': {
        // 果柄 + 叶
        ctx.strokeStyle = '#8d6e63';
        ctx.lineWidth = R * 0.1;
        ctx.beginPath();
        ctx.moveTo(0, -R * 0.78);
        ctx.quadraticCurveTo(R * 0.12, -R * 1.18, R * 0.34, -R * 1.2);
        ctx.stroke();
        ctx.fillStyle = '#66bb6a';
        ctx.beginPath();
        ctx.ellipse(R * 0.5, -R * 1.12, R * 0.28, R * 0.13, -0.55, 0, TAU);
        ctx.fill();
        break;
      }
      case 'pineapple': {
        // 网格纹
        ctx.strokeStyle = 'rgba(160, 110, 20, 0.32)';
        ctx.lineWidth = R * 0.05;
        for (let i = -3; i <= 3; i++) {
          ctx.beginPath();
          ctx.moveTo(-R, i * R * 0.34 - R * 0.2);
          ctx.lineTo(R, i * R * 0.34 + R * 0.5);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(-R, i * R * 0.34 + R * 0.5);
          ctx.lineTo(R, i * R * 0.34 - R * 0.2);
          ctx.stroke();
        }
        // 顶部叶
        ctx.fillStyle = '#558b2f';
        for (let i = -2; i <= 2; i++) {
          ctx.beginPath();
          ctx.ellipse(i * R * 0.16, -R * 1.02, R * 0.1, R * 0.36, i * 0.32, 0, TAU);
          ctx.fill();
        }
        break;
      }
      case 'coconut': {
        ctx.strokeStyle = 'rgba(255,255,255,0.22)';
        ctx.lineWidth = R * 0.045;
        for (let i = -2; i <= 2; i++) {
          ctx.beginPath();
          ctx.arc(i * R * 0.28, R * 0.15, R * 0.85, Math.PI * 0.15, Math.PI * 0.85);
          ctx.stroke();
        }
        // 三只"椰子眼"
        ctx.fillStyle = 'rgba(80, 55, 45, 0.5)';
        for (const dx of [-0.12, 0, 0.12]) {
          ctx.beginPath();
          ctx.arc(dx * R, -R * 0.62, R * 0.07, 0, TAU);
          ctx.fill();
        }
        break;
      }
      case 'melon': {
        ctx.strokeStyle = 'rgba(255,255,255,0.35)';
        ctx.lineWidth = R * 0.045;
        for (let i = -3; i <= 3; i++) {
          ctx.beginPath();
          ctx.moveTo(-R, i * R * 0.3);
          ctx.lineTo(R, i * R * 0.3 + R * 0.06);
          ctx.stroke();
        }
        for (let i = -3; i <= 3; i++) {
          ctx.beginPath();
          ctx.moveTo(i * R * 0.3, -R);
          ctx.lineTo(i * R * 0.3 + R * 0.06, R);
          ctx.stroke();
        }
        break;
      }
      case 'watermelon': {
        // 深色条纹
        ctx.strokeStyle = 'rgba(30, 110, 50, 0.5)';
        ctx.lineWidth = R * 0.12;
        for (let i = -2; i <= 2; i++) {
          ctx.beginPath();
          ctx.arc(i * R * 0.36, 0, R * 0.92, Math.PI * 0.28, Math.PI * 0.72);
          ctx.stroke();
        }
        break;
      }
    }
  }

  // 简易变亮/变暗
  function shade(hex, amt) {
    const n = parseInt(hex.slice(1), 16);
    const r = clamp(((n >> 16) & 255) + amt, 0, 255);
    const g = clamp(((n >> 8) & 255) + amt, 0, 255);
    const b = clamp((n & 255) + amt, 0, 255);
    return `rgb(${r | 0},${g | 0},${b | 0})`;
  }

  function render() {
    ctx.save();
    if (state.shake > 0) {
      ctx.translate(rand(-state.shake, state.shake) * 0.6, rand(-state.shake, state.shake) * 0.6);
    }

    drawBackground();
    drawDangerLine();

    // 水果阴影
    ctx.save();
    for (const f of state.fruits) {
      const depth = clamp((FLOOR - (f.y + f.r)) / 420, 0, 1);
      ctx.fillStyle = `rgba(90, 70, 60, ${0.16 * (1 - depth * 0.75)})`;
      ctx.beginPath();
      ctx.ellipse(f.x, FLOOR + 2, f.r * 0.92 * (1 - depth * 0.25), f.r * 0.2, 0, 0, TAU);
      ctx.fill();
    }
    ctx.restore();

    drawAimGuide();

    // 水果
    for (const f of state.fruits) {
      const popScale = f.pop > 0 ? 1 + Math.sin((1 - f.pop / 0.34) * Math.PI) * 0.22 : 1;
      drawFruitFace(f.tier, f.x, f.y, f.r, f.angle, 1, popScale);
    }

    // 粒子
    for (const p of state.particles) {
      const a = clamp(p.life / 0.6, 0, 1);
      ctx.save();
      ctx.globalAlpha = a;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      if (p.star) {
        drawStar(0, 0, p.r * 1.5, p.r * 0.65, 5);
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.arc(0, 0, p.r, 0, TAU);
        ctx.fill();
      }
      ctx.restore();
    }

    // 飘字
    for (const p of state.popups) {
      ctx.save();
      ctx.globalAlpha = clamp(p.life, 0, 1);
      ctx.font = 'bold 20px "Trebuchet MS", sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 5;
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.strokeText(p.text, p.x, p.y);
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, p.x, p.y);
      ctx.restore();
    }

    drawNextPreview();
    drawCombo();

    ctx.restore();
  }

  function drawStar(cx, cy, outer, inner, points) {
    ctx.beginPath();
    for (let i = 0; i < points * 2; i++) {
      const r = i % 2 === 0 ? outer : inner;
      const a = (i / (points * 2)) * TAU - Math.PI / 2;
      const x = cx + Math.cos(a) * r;
      const y = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
  }

  // ---------- 主循环 ----------
  let last = performance.now();
  function frame(now) {
    const dt = Math.min(1 / 30, Math.max(0, (now - last) / 1000));
    last = now;
    update(dt);
    render();
    requestAnimationFrame(frame);
  }

  // ---------- 交互 ----------
  function pointerX(clientX) {
    const rect = canvas.getBoundingClientRect();
    return ((clientX - rect.left) / rect.width) * W;
  }

  canvas.addEventListener('pointermove', (e) => {
    state.aimX = pointerX(e.clientX);
  });

  canvas.addEventListener('pointerdown', (e) => {
    sound.init();
    state.aimX = pointerX(e.clientX);
    if (state.over) {
      reset();
      return;
    }
    drop();
    e.preventDefault();
  });

  canvas.addEventListener('pointerup', (e) => {
    // 触屏：松手再补一次，保证手感
    if (e.pointerType === 'touch' && !state.over) {
      state.aimX = pointerX(e.clientX);
    }
  });

  window.addEventListener('keydown', (e) => {
    const k = e.key;
    if (k === 'ArrowLeft' || k === 'a' || k === 'A') {
      state.aimX = clamp(state.aimX - 26, WALL, W - WALL);
      e.preventDefault();
    } else if (k === 'ArrowRight' || k === 'd' || k === 'D') {
      state.aimX = clamp(state.aimX + 26, WALL, W - WALL);
      e.preventDefault();
    } else if (k === ' ' || k === 'ArrowDown' || k === 's' || k === 'S') {
      sound.init();
      if (state.over) reset();
      else drop();
      e.preventDefault();
    } else if (k === 'r' || k === 'R') {
      reset();
      e.preventDefault();
    }
  });

  els.restartBtn.addEventListener('click', () => {
    sound.init();
    reset();
  });

  els.muteBtn.addEventListener('click', () => {
    sound.init();
    sound.muted = !sound.muted;
    els.muteBtn.textContent = sound.muted ? '🔇' : '🔊';
  });

  document.addEventListener('visibilitychange', () => {
    last = performance.now();
  });

  // 调试钩子（无副作用）
  window.__fruitBlast = state;

  // ---------- 启动 ----------
  state.currentTier = pickTier();
  state.nextTier = pickTier();
  requestAnimationFrame(frame);
})();
