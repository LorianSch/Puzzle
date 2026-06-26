'use strict';

/* ===================================================================
   STROMKREIS
   Ein Schiebe-Puzzle. Reihen/Spalten rollen zyklisch.
   Verbinde jede Quelle mit ihrem gleichfarbigen Ziel.
   Level werden rückwärts erzeugt (erst gelöst, dann gemischt)
   => garantiert lösbar, Par = Anzahl Mischzüge.
   =================================================================== */

/* ---------- Persistenz ---------- */
var SAVE_KEY = 'stromkreis.save.v1';
function loadSave() {
  try { return JSON.parse(localStorage.getItem(SAVE_KEY)) || {}; }
  catch (e) { return {}; }
}
function persist() {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (e) {}
}
var save = loadSave();
if (typeof save.level !== 'number') save.level = 1;
if (typeof save.bestStreak !== 'number') save.bestStreak = 0;
if (typeof save.streak !== 'number') save.streak = 0;

/* ---------- Leitungs-Bits (Kanten einer Kachel) ---------- */
var N = 1, E = 2, S = 4, W = 8;
var DIRV = { 1: [0,-1], 2: [1,0], 4: [0,1], 8: [-1,0] };
var OPP  = { 1: 4, 2: 8, 4: 1, 8: 2 };

/* ---------- Farben der Stromkreise ---------- */
var WIRE_COLORS = [
  { core: '#4dd2ff', glow: 'rgba(77,210,255,.55)', dim: '#27617d' },
  { core: '#ffb347', glow: 'rgba(255,179,71,.55)', dim: '#7d5a27' }
];

/* ---------- Spielzustand ---------- */
var G = {
  size: 4,
  tiles: [],          // tiles[y][x] = { bits, color }  (color -1 = neutral)
  endpoints: [],      // { color, sx,sy, tx,ty }
  movesUsed: 0,
  par: 0,
  solved: false,
  anim: null
};

/* ---------- Canvas ---------- */
var canvas = document.getElementById('board');
var ctx = canvas.getContext('2d');
var DPR = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
var cell = 0, pad = 0, origin = 0;

function layout() {
  var wrap = canvas.parentElement;
  var avail = Math.min(wrap.clientWidth, wrap.clientHeight);
  if (avail < 60) avail = Math.min(window.innerWidth - 40, 420);
  var px = Math.floor(avail);
  canvas.style.width = px + 'px';
  canvas.style.height = px + 'px';
  canvas.width = Math.floor(px * DPR);
  canvas.height = Math.floor(px * DPR);
  pad = Math.floor(px * 0.04 * DPR);
  origin = pad;
  cell = (canvas.width - pad * 2) / G.size;
  draw();
}

/* ===================================================================
   LEVEL-ERZEUGUNG
   =================================================================== */

function tileFromPath(prev, next) {
  // prev/next sind Richtungs-Bits, die in diese Kachel zeigen/verlassen
  return (prev || 0) | (next || 0);
}

function inBounds(x, y) { return x >= 0 && y >= 0 && x < G.size && y < G.size; }

/* Erzeugt einen einfachen, sich nicht selbst kreuzenden Pfad per Random-Walk. */
function carvePath(occupied, color) {
  var size = G.size;
  var attempts = 0;
  while (attempts++ < 240) {
    var free = [];
    for (var y = 0; y < size; y++)
      for (var x = 0; x < size; x++)
        if (!occupied[y][x]) free.push([x, y]);
    if (free.length < 2) return null;

    var start = free[(Math.random() * free.length) | 0];
    var path = [start];
    var used = {};
    used[start[0] + ',' + start[1]] = true;
    var targetLen = 3 + ((Math.random() * (size + 1)) | 0);

    var cx = start[0], cy = start[1], ok = true;
    for (var step = 0; step < targetLen; step++) {
      var dirs = [N, E, S, W].sort(function () { return Math.random() - 0.5; });
      var moved = false;
      for (var d = 0; d < 4; d++) {
        var dir = dirs[d];
        var nx = cx + DIRV[dir][0], ny = cy + DIRV[dir][1];
        if (!inBounds(nx, ny)) continue;
        if (occupied[ny][nx]) continue;
        if (used[nx + ',' + ny]) continue;
        cx = nx; cy = ny;
        used[cx + ',' + cy] = true;
        path.push([cx, cy]);
        moved = true;
        break;
      }
      if (!moved) break;
    }

    if (path.length < 3) continue;

    // Pfad in Kachel-Bits übersetzen + belegen
    for (var i = 0; i < path.length; i++) {
      var p = path[i];
      var bits = 0;
      if (i > 0) {
        var pr = path[i - 1];
        var dx = pr[0] - p[0], dy = pr[1] - p[1];
        bits |= dirBit(dx, dy);
      }
      if (i < path.length - 1) {
        var nx2 = path[i + 1];
        var dx2 = nx2[0] - p[0], dy2 = nx2[1] - p[1];
        bits |= dirBit(dx2, dy2);
      }
      G.tiles[p[1]][p[0]] = { bits: bits, color: color };
      occupied[p[1]][p[0]] = true;
    }
    var s = path[0], t = path[path.length - 1];
    G.endpoints.push({ color: color, sx: s[0], sy: s[1], tx: t[0], ty: t[1] });
    return true;
  }
  return null;
}

function dirBit(dx, dy) {
  if (dx === 1) return E;
  if (dx === -1) return W;
  if (dy === 1) return S;
  if (dy === -1) return N;
  return 0;
}

function buildSolved(size, circuits) {
  G.size = size;
  G.tiles = [];
  G.endpoints = [];
  var occupied = [];
  for (var y = 0; y < size; y++) {
    G.tiles.push([]);
    occupied.push([]);
    for (var x = 0; x < size; x++) {
      G.tiles[y].push({ bits: 0, color: -1 });
      occupied[y].push(false);
    }
  }
  for (var c = 0; c < circuits; c++) {
    if (!carvePath(occupied, c)) return false;
  }
  return true;
}

/* ---------- Roll-Operationen (zyklisch) ---------- */
function rollRow(row, dir) { // dir +1 nach rechts, -1 nach links
  var arr = G.tiles[row];
  if (dir > 0) arr.unshift(arr.pop());
  else arr.push(arr.shift());
}
function rollCol(col, dir) { // dir +1 nach unten, -1 nach oben
  var colArr = [];
  for (var y = 0; y < G.size; y++) colArr.push(G.tiles[y][col]);
  if (dir > 0) colArr.unshift(colArr.pop());
  else colArr.push(colArr.shift());
  for (var y2 = 0; y2 < G.size; y2++) G.tiles[y2][col] = colArr[y2];
}

/* Endpunkte folgen den Rollbewegungen mit. */
function shiftEndpoints(kind, index, dir) {
  for (var i = 0; i < G.endpoints.length; i++) {
    var ep = G.endpoints[i];
    if (kind === 'row') {
      if (ep.sy === index) ep.sx = (ep.sx + dir + G.size) % G.size;
      if (ep.ty === index) ep.tx = (ep.tx + dir + G.size) % G.size;
    } else {
      if (ep.sx === index) ep.sy = (ep.sy + dir + G.size) % G.size;
      if (ep.tx === index) ep.ty = (ep.ty + dir + G.size) % G.size;
    }
  }
}

function applyMove(kind, index, dir, countMove) {
  if (kind === 'row') rollRow(index, dir);
  else rollCol(index, dir);
  shiftEndpoints(kind, index, dir);
  if (countMove) {
    G.movesUsed++;
    updateMoves();
    checkSolved();
  }
}

/* ---------- Mischen => Aufgabe erzeugen ---------- */
function scramble(moves) {
  var last = null;
  for (var m = 0; m < moves; m++) {
    var kind = Math.random() < 0.5 ? 'row' : 'col';
    var index = (Math.random() * G.size) | 0;
    var dir = Math.random() < 0.5 ? 1 : -1;
    // Vermeide direkte Rücknahme des letzten Zuges (sonst sinkt echte Par)
    if (last && last.kind === kind && last.index === index && last.dir === -dir) {
      dir = -dir;
    }
    applyMove(kind, index, dir, false);
    last = { kind: kind, index: index, dir: dir };
  }
}

/* ---------- Schwierigkeitskurve ---------- */
function levelConfig(level) {
  var size, circuits, scrambleMoves;
  if (level <= 2) { size = 3; circuits = 1; scrambleMoves = 2 + level; }
  else if (level <= 6) { size = 4; circuits = 1; scrambleMoves = 3 + level; }
  else if (level <= 12) { size = 4; circuits = 2; scrambleMoves = 4 + level; }
  else if (level <= 20) { size = 5; circuits = 2; scrambleMoves = 5 + Math.floor(level * 0.8); }
  else { size = 5; circuits = 2; scrambleMoves = 6 + Math.floor(level * 0.9); }
  scrambleMoves = Math.min(scrambleMoves, size * 4); // Deckel
  return { size: size, circuits: circuits, scrambleMoves: scrambleMoves };
}

function newLevel(level) {
  var cfg = levelConfig(level);
  var tries = 0;
  while (tries++ < 60) {
    if (buildSolved(cfg.size, cfg.circuits)) break;
    if (tries === 60 && cfg.circuits > 1) { cfg.circuits = 1; tries = 0; }
  }
  // Sicherheits-Snapshot der gelösten Lage (für „neu mischen falls Zufall = gelöst")
  var solvedSnapshot = snapshot();
  var attempts = 0;
  do {
    restore(solvedSnapshot);
    scramble(cfg.scrambleMoves);
    attempts++;
  } while (isSolved() && attempts < 8);

  G.par = cfg.scrambleMoves;
  G.movesUsed = 0;
  G.solved = false;
  document.getElementById('game-level').textContent = level;
  document.getElementById('moves-par').textContent = G.par;
  updateMoves();
  layout();
}

function snapshot() {
  return {
    tiles: G.tiles.map(function (row) {
      return row.map(function (t) { return { bits: t.bits, color: t.color }; });
    }),
    endpoints: G.endpoints.map(function (e) {
      return { color: e.color, sx: e.sx, sy: e.sy, tx: e.tx, ty: e.ty };
    }),
    size: G.size
  };
}
function restore(s) {
  G.size = s.size;
  G.tiles = s.tiles.map(function (row) {
    return row.map(function (t) { return { bits: t.bits, color: t.color }; });
  });
  G.endpoints = s.endpoints.map(function (e) {
    return { color: e.color, sx: e.sx, sy: e.sy, tx: e.tx, ty: e.ty };
  });
}

/* ===================================================================
   LÖSUNGS-PRÜFUNG
   Für jede Farbe: existiert ein durchgehender Leitungspfad von
   Quelle zu Ziel, bei dem alle Kanten beidseitig verbunden sind?
   =================================================================== */
function isSolved() {
  for (var i = 0; i < G.endpoints.length; i++) {
    if (!circuitConnected(G.endpoints[i])) return false;
  }
  return true;
}

function circuitConnected(ep) {
  var color = ep.color;
  var startKey = ep.sx + ',' + ep.sy;
  var goalKey = ep.tx + ',' + ep.ty;
  var seen = {};
  var stack = [[ep.sx, ep.sy]];
  seen[startKey] = true;
  while (stack.length) {
    var cur = stack.pop();
    var cx = cur[0], cy = cur[1];
    if (cx === ep.tx && cy === ep.ty) return true;
    var t = G.tiles[cy][cx];
    if (t.color !== color) continue;
    var dirs = [N, E, S, W];
    for (var d = 0; d < 4; d++) {
      var dir = dirs[d];
      if (!(t.bits & dir)) continue;
      var nx = cx + DIRV[dir][0], ny = cy + DIRV[dir][1];
      if (!inBounds(nx, ny)) continue;
      var nt = G.tiles[ny][nx];
      if (nt.color !== color) continue;
      if (!(nt.bits & OPP[dir])) continue; // muss zurückverbinden
      var k = nx + ',' + ny;
      if (seen[k]) continue;
      seen[k] = true;
      stack.push([nx, ny]);
    }
  }
  return false;
}

/* Liefert Set verbundener Kacheln je Farbe (für Glow-Rendering). */
function connectedSets() {
  var sets = {};
  for (var i = 0; i < G.endpoints.length; i++) {
    var ep = G.endpoints[i];
    if (!circuitConnected(ep)) continue;
    var color = ep.color;
    sets[color] = sets[color] || {};
    var seen = {};
    var stack = [[ep.sx, ep.sy]];
    while (stack.length) {
      var c = stack.pop();
      var k = c[0] + ',' + c[1];
      if (seen[k]) continue;
      seen[k] = true;
      var t = G.tiles[c[1]][c[0]];
      if (t.color !== color) continue;
      sets[color][k] = true;
      var dirs = [N, E, S, W];
      for (var d = 0; d < 4; d++) {
        var dir = dirs[d];
        if (!(t.bits & dir)) continue;
        var nx = c[0] + DIRV[dir][0], ny = c[1] + DIRV[dir][1];
        if (!inBounds(nx, ny)) continue;
        var nt = G.tiles[ny][nx];
        if (nt.color === color && (nt.bits & OPP[dir])) stack.push([nx, ny]);
      }
    }
  }
  return sets;
}

/* ===================================================================
   RENDERING
   =================================================================== */
function draw() {
  if (!cell) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // Brett-Hintergrund
  roundRect(origin, origin, cell * G.size, cell * G.size, 14 * DPR);
  ctx.fillStyle = '#0f1f33';
  ctx.fill();

  var sets = connectedSets();

  // Gitterlinien
  ctx.strokeStyle = 'rgba(255,255,255,.05)';
  ctx.lineWidth = 1 * DPR;
  for (var i = 1; i < G.size; i++) {
    line(origin + i * cell, origin, origin + i * cell, origin + cell * G.size);
    line(origin, origin + i * cell, origin + cell * G.size, origin + i * cell);
  }

  // Kacheln (Leitungen)
  for (var y = 0; y < G.size; y++) {
    for (var x = 0; x < G.size; x++) {
      var t = G.tiles[y][x];
      if (t.color < 0 || t.bits === 0) continue;
      var lit = sets[t.color] && sets[t.color][x + ',' + y];
      drawWire(x, y, t, lit);
    }
  }

  // Endpunkte
  for (var e = 0; e < G.endpoints.length; e++) {
    drawEndpoints(G.endpoints[e], sets);
  }
}

function tileCenter(x, y) {
  return [origin + x * cell + cell / 2, origin + y * cell + cell / 2];
}

function drawWire(x, y, t, lit) {
  var c = WIRE_COLORS[t.color] || WIRE_COLORS[0];
  var ctr = tileCenter(x, y);
  var cxp = ctr[0], cyp = ctr[1];
  var w = Math.max(5 * DPR, cell * 0.14);

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = lit ? c.core : c.dim;
  ctx.lineWidth = w;
  if (lit) { ctx.shadowColor = c.glow; ctx.shadowBlur = 14 * DPR; }
  else { ctx.shadowBlur = 0; }

  var half = cell / 2;
  var dirs = [N, E, S, W];
  for (var d = 0; d < 4; d++) {
    var dir = dirs[d];
    if (!(t.bits & dir)) continue;
    ctx.beginPath();
    ctx.moveTo(cxp, cyp);
    ctx.lineTo(cxp + DIRV[dir][0] * half, cyp + DIRV[dir][1] * half);
    ctx.stroke();
  }
  ctx.shadowBlur = 0;

  // Knoten in der Mitte
  ctx.beginPath();
  ctx.arc(cxp, cyp, w * 0.62, 0, Math.PI * 2);
  ctx.fillStyle = lit ? c.core : c.dim;
  ctx.fill();
}

function drawEndpoints(ep, sets) {
  var c = WIRE_COLORS[ep.color] || WIRE_COLORS[0];
  var done = sets[ep.color] &&
             sets[ep.color][ep.sx + ',' + ep.sy] &&
             sets[ep.color][ep.tx + ',' + ep.ty];

  // Quelle = Ring
  var s = tileCenter(ep.sx, ep.sy);
  ring(s[0], s[1], cell * 0.30, c, done);

  // Ziel = Stern
  var t = tileCenter(ep.tx, ep.ty);
  star(t[0], t[1], cell * 0.26, c, done);
}

function ring(x, y, r, c, done) {
  ctx.lineWidth = Math.max(3 * DPR, r * 0.32);
  ctx.strokeStyle = done ? c.core : c.dim;
  if (done) { ctx.shadowColor = c.glow; ctx.shadowBlur = 16 * DPR; }
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.beginPath();
  ctx.arc(x, y, r * 0.34, 0, Math.PI * 2);
  ctx.fillStyle = done ? c.core : c.dim;
  ctx.fill();
}

function star(x, y, r, c, done) {
  ctx.beginPath();
  for (var i = 0; i < 10; i++) {
    var ang = (Math.PI / 5) * i - Math.PI / 2;
    var rad = (i % 2 === 0) ? r : r * 0.45;
    var px = x + Math.cos(ang) * rad;
    var py = y + Math.sin(ang) * rad;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.closePath();
  if (done) { ctx.shadowColor = c.glow; ctx.shadowBlur = 16 * DPR; }
  ctx.fillStyle = done ? c.core : c.dim;
  ctx.fill();
  ctx.shadowBlur = 0;
}

function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function line(x1, y1, x2, y2) {
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
}

/* ===================================================================
   EINGABE (Wischen)
   =================================================================== */
var drag = null;
function pointerXY(e) {
  var r = canvas.getBoundingClientRect();
  var p = (e.touches && e.touches[0]) || (e.changedTouches && e.changedTouches[0]) || e;
  return { x: (p.clientX - r.left) / r.width * canvas.width,
           y: (p.clientY - r.top) / r.height * canvas.height };
}
function cellAt(px, py) {
  var x = Math.floor((px - origin) / cell);
  var y = Math.floor((py - origin) / cell);
  if (!inBounds(x, y)) return null;
  return { x: x, y: y };
}

function onDown(e) {
  if (G.solved) return;
  var p = pointerXY(e);
  var c = cellAt(p.x, p.y);
  if (!c) return;
  drag = { startX: p.x, startY: p.y, cell: c, fired: false };
  e.preventDefault();
}
function onMove(e) {
  if (!drag || drag.fired) return;
  var p = pointerXY(e);
  var dx = p.x - drag.startX, dy = p.y - drag.startY;
  var thresh = cell * 0.45;
  if (Math.abs(dx) < thresh && Math.abs(dy) < thresh) { e.preventDefault(); return; }
  drag.fired = true;
  if (Math.abs(dx) > Math.abs(dy)) {
    applyMove('row', drag.cell.y, dx > 0 ? 1 : -1, true);
  } else {
    applyMove('col', drag.cell.x, dy > 0 ? 1 : -1, true);
  }
  draw();
  e.preventDefault();
}
function onUp(e) { drag = null; }

canvas.addEventListener('touchstart', onDown, { passive: false });
canvas.addEventListener('touchmove', onMove, { passive: false });
canvas.addEventListener('touchend', onUp, { passive: false });
canvas.addEventListener('mousedown', onDown);
window.addEventListener('mousemove', function (e) { if (drag) onMove(e); });
window.addEventListener('mouseup', onUp);

/* ===================================================================
   UI-GLUE
   =================================================================== */
function updateMoves() {
  document.getElementById('moves-used').textContent = G.movesUsed;
  var track = document.getElementById('par-track');
  var fill = track.querySelector('i') || document.createElement('i');
  if (!fill.parentNode) track.appendChild(fill);
  var ratio = G.par ? Math.min(1, G.movesUsed / G.par) : 0;
  fill.style.transform = 'scaleX(' + ratio + ')';
  track.classList.toggle('over', G.movesUsed > G.par);
}

function checkSolved() {
  if (G.solved) return;
  if (!isSolved()) return;
  G.solved = true;
  draw();
  setTimeout(showWin, 320);
}

function rating() {
  if (G.movesUsed <= G.par) return 3;
  if (G.movesUsed <= G.par + 2) return 2;
  return 1;
}

function showWin() {
  var stars = rating();
  if (stars === 3) { save.streak += 1; }
  else { save.streak = 0; }
  if (save.streak > save.bestStreak) save.bestStreak = save.streak;

  document.getElementById('win-sub').textContent =
    G.movesUsed + ' Züge · Par ' + G.par;
  var r = document.getElementById('win-rating');
  r.innerHTML = '';
  for (var i = 0; i < 3; i++) {
    var s = document.createElement('span');
    s.className = i < stars ? 'on' : 'off';
    s.textContent = '★';
    r.appendChild(s);
  }
  var titles = ['', 'Geschafft', 'Stark', 'Perfekt'];
  document.getElementById('win-title').textContent = titles[stars] || 'Geschafft';
  document.getElementById('win-overlay').classList.add('is-on');
  persist();
}

function nextLevel() {
  save.level += 1;
  persist();
  document.getElementById('win-overlay').classList.remove('is-on');
  newLevel(save.level);
}

/* ---------- Navigation ---------- */
var screens = {
  start: document.getElementById('screen-start'),
  game: document.getElementById('screen-game'),
  howto: document.getElementById('screen-howto')
};
function show(name) {
  for (var k in screens) screens[k].classList.toggle('is-active', k === name);
  if (name === 'start') refreshStart();
  if (name === 'game') requestAnimationFrame(layout);
}
function refreshStart() {
  document.getElementById('start-level').textContent = save.level;
  document.getElementById('start-streak').textContent = save.bestStreak;
  document.getElementById('btn-continue').textContent =
    save.level > 1 ? 'Weiter · Level ' + save.level : 'Spielen';
}

document.getElementById('btn-continue').onclick = function () {
  show('game'); newLevel(save.level);
};
document.getElementById('btn-newgame').onclick = function () {
  save.level = 1; save.streak = 0; persist();
  show('game'); newLevel(1);
};
document.getElementById('btn-howto').onclick = function () { show('howto'); };
document.getElementById('btn-howto-back').onclick = function () { show('start'); };
document.getElementById('btn-howto-play').onclick = function () {
  show('game'); newLevel(save.level);
};
document.getElementById('btn-back').onclick = function () { show('start'); };
document.getElementById('btn-restart').onclick = function () { newLevel(save.level); };
document.getElementById('btn-next').onclick = nextLevel;

window.addEventListener('resize', function () { if (screens.game.classList.contains('is-active')) layout(); });
window.addEventListener('orientationchange', function () { setTimeout(layout, 200); });

refreshStart();
