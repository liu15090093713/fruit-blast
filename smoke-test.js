// 冒烟测试：用最小 DOM 桩驱动 game.js 跑若干帧，覆盖掉落/碰撞/合成/结算路径
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const src = fs.readFileSync(path.join(__dirname, 'game.js'), 'utf8');

// ---- 2D context 桩 ----
function makeCtx() {
  const gradient = { addColorStop() {} };
  return new Proxy({}, {
    get(t, key) {
      if (key === 'createLinearGradient' || key === 'createRadialGradient') return () => gradient;
      if (key === 'measureText') return () => ({ width: 10 });
      return typeof key === 'string' ? function () {} : undefined;
    },
    set() { return true; },
  });
}

// ---- canvas / DOM 桩 ----
function makeEl(id) {
  return {
    id,
    textContent: '',
    width: 0,
    height: 0,
    style: {},
    classList: { add() {}, remove() {} },
    getContext: () => makeCtx(),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 480, height: 720 }),
    addEventListener() {},
  };
}


const els = {};
const handlers = {};
const documentStub = {
  getElementById: (id) => (els[id] = els[id] || makeEl(id)),
  addEventListener() {},
};

let rafCb = null;
const windowStub = {
  devicePixelRatio: 1,
  addEventListener(type, fn) { handlers[type] = fn; },
  AudioContext: function () {
    return {
      state: 'running',
      currentTime: 0,
      resume() {},
      destination: {},
      createOscillator: () => ({ type: '', frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect: (n) => n, start() {}, stop() {} }),
      createGain: () => ({ gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect: (n) => n }),
    };
  },
};

const sandbox = {
  window: windowStub,
  document: documentStub,
  localStorage: {
    _d: {},
    getItem(k) { return this._d[k] || null; },
    setItem(k, v) { this._d[k] = String(v); },
  },
  performance: { now: () => 0 },
  requestAnimationFrame: (cb) => { rafCb = cb; },
  setTimeout: (fn) => { fn(); return 0; },
  Math, Number, Array, Object, JSON, console,
  now: 0,
};
sandbox.globalThis = sandbox;

vm.createContext(sandbox);
vm.runInContext(src, sandbox, { filename: 'game.js' });

const state = sandbox.window.__fruitBlast;
if (!state) throw new Error('state hook missing');

let t = 0;
function runFrames(n) {
  for (let i = 0; i < n; i++) {
    t += 16.7;
    const cb = rafCb;
    rafCb = null;
    cb(t);
  }
}

runFrames(10);

// 模拟：调用内部 drop 无法直接访问，改为通过键盘事件/直接注入水果验证物理与合成
// 注入两个同级樱桃在空中相撞 → 应合成草莓
const mk = (tier, x, y) => ({
  id: Math.random() * 1e9,
  tier,
  x,
  y,
  vx: 0,
  vy: 0,
  r: [17, 23, 29, 36, 44, 53, 63, 74, 86, 99, 112][tier],
  angle: 0,
  av: 0,
  pop: 0,
  dangerTime: 0,
  dead: false,
  merging: false,
});

state.fruits.push(mk(0, 200, 300), mk(0, 234, 300));
const before = state.fruits.length;
runFrames(30);
console.log('merge test: fruits before=%d after=%d', before, state.fruits.length);
if (state.fruits.length !== 1) throw new Error('同级水果未合成: ' + state.fruits.length);
if (state.fruits[0].tier !== 1) throw new Error('合成结果层级错误: ' + state.fruits[0].tier);
if (state.score <= 0) throw new Error('合成后分数未增加');

// 掉落一批随机水果，跑物理 200 帧
for (let i = 0; i < 12; i++) {
  state.fruits.push(mk(i % 3, 60 + i * 32, 100 + (i % 4) * 30));
}
runFrames(200);
console.log('physics ok, fruits=%d score=%d', state.fruits.length, state.score);

// 越界检查
for (const f of state.fruits) {
  if (!Number.isFinite(f.x) || !Number.isFinite(f.y)) throw new Error('坐标溢出');
  if (f.x < -5 || f.x > 485 || f.y > 730) throw new Error('水果出界: ' + JSON.stringify({ x: f.x, y: f.y }));
}

// 顶部堆叠触发游戏结束：稳定堆一柱大水果，最上面露出危险线
state.fruits.length = 0;
state.fruits.push(
  mk(10, 240, 598), // 底：西瓜，贴地
  mk(8, 240, 400),  // 中：椰子
  mk(9, 240, 215),  // 顶：哈密瓜，顶端 y-r=116 < 148
);
runFrames(220);
if (!state.over) throw new Error('堆叠超线未触发 game over');
console.log('gameover ok, final score =', state.score);

console.log('SMOKE TEST PASSED');
