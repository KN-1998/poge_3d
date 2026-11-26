const app = createWorkbench();
window.Poge3D = app.api;
const $ = id => document.getElementById(id);
const canvas = $('canvas'), ctx = canvas.getContext('2d'), stage = $('stage');
const menu = $('menu'), editor = $('editor'), editValue = $('editValue');
const number = new Intl.NumberFormat('zh-CN', { maximumSignificantDigits: 7, useGrouping: false });
const format = value => number.format(value);
const key = ref => serialize(ref?.path ?? null);
const same = (a, b) => key(a) === key(b);
const refPath = ref => ref.path.join('.') || 'O';
let state, byPath, selectionKeys, picks, gesture, hover, formAction, multi = false, dpr = 1;
let scheduled = false, treeKey, lastClick;

const errors = {
  'E-LOCKED': '目标受约束，拖动须保持现有尺寸。', 'E-ROOT': '原点不能删除。',
  'E-NO-BASEPLANE': '原点没有可切换的基面。', 'E-RANGE': '数值或落点超出允许范围。',
  'E-NOTFOUND': '找不到目标，或标记已隐藏。', 'E-PRECOND': '当前状态无法执行此操作。',
  'E-NO-PARENT': '请从已有点开始画线。', 'E-FORMAT': '无法读取此骨架 JSON 文件。',
  'E-LABEL-DUP': '同一母点下已使用该名称。', 'E-UNSUPPORTED': '本版尚未实现这个动作。',
  'E-CONFLICT': '当前求解未找到满足这些约束的结果。', 'E-CYCLE': '这会让算式互相依赖，无法闭合。',
  'E-INTERNAL': '执行出错。'
};
const constraintNames = { length: '长度', fold: '母子折角', zero: '零位线角', sibling: '兄弟夹角' };
const conflictReasons = {
  'fixed-length': '目标距离与固定长度不同', 'fixed-direction': '目标方向不满足角度约束',
  'coincident-parent': '目标会与母点重合', 'no-local-freedom': '目标没有可用自由度',
  'inconsistent-equations': '已有方程对同一方向给出不同结果',
  'direction-outside-domain': '要求的方向超出已有约束的可行范围',
  'no-unit-direction': '现有方程无法同时得到单位方向',
  'opposite-zero-ray': '解落在零位方向的反向半平面',
  'chain-target-outside-domain': '这一阶到不了目标', 'chain-no-candidate': '这一阶没有符合槽约束的解析解',
  'chain-nonpositive-length': '需要零长或负长线段', 'chain-linked-joint': '方向由兄弟方程驱动，当前不联立反解',
  'chain-endpoint-mismatch': '重算后末端没有到达目标',
  'direction-check-failed': '求得的方向未通过尺寸复核', 'dependency-cycle': '求值依赖成环',
};
function conflictText(result) {
  const head = errors[result.code] ?? result.code, params = result.params ?? {};
  const describe = p => {
    const notes = [];
    if (p.cycle?.length) notes.push([...p.cycle, p.cycle[0]].map(refPath).join(' → '));
    else if (p.ref || conflictReasons[p.reason]) notes.push([p.ref && refPath(p.ref), conflictReasons[p.reason]].filter(Boolean).join('：'));
    if (p.reason === 'fixed-length') notes.push(`所需长度 ${format(p.required)}，固定长度 ${format(p.available)}`);
    if (p.reorder?.tried) notes.push(`尝试重排 ${p.reorder.tried} 种${p.reorder.limited ? '（已达试算上限）' : ''}` +
      (p.reorder.last ? '；末次：' + describe(p.reorder.last) : ''));
    const constraints = p.constraints?.filter(c => c.kind !== 'length' || ['fixed-length', 'no-local-freedom'].includes(p.reason));
    if (constraints?.length) notes.push('相关尺寸：' + constraints.map(c => {
      const refs = c.base ? `${refPath(c.ref)}–${refPath(c.base)}` : refPath(c.ref);
      return `${refs} ${constraintNames[c.kind]} ${c.kind === 'length' ? format(c.value) : degrees(c.value)}`;
    }).join('；'));
    return notes.join('。');
  };
  if (params.chain) return [head, ...params.chain.map(a => `${refPath(a.ref)} ${a.slot}：${describe(a)}` +
    (a.blocker ? `；复核：${describe(a.blocker)}` : ''))].join('\n');
  if (params.attempts) return [head, ...params.attempts.map((a, i) => `尝试 ${i+1}（以 ${refPath(a.base[1])} 为基准）：${describe(a)}`)].join('\n');
  return [head, describe(params)].filter(Boolean).join('\n');
}
function report(text, failed = false) {
  $('status').textContent = text;
  $('status').title = text;
  $('status').classList.toggle('error', failed);
}
function act(name, ...args) {
  const result = app.api.run(name, ...args);
  if (!result.ok) report(conflictText(result), true);
  else if (result.info === 'I-NOOP-ROOT-SEGMENT') report('首层线段没有可双击切换的零位面视图。');
  else if (result.warning) report('已停在可达边界：' + conflictText(result.warning));
  else if (result.data?.adjusted?.length) report('已更新骨架；联动 ' + result.data.adjusted.map(a =>
    `${refPath(a.ref)} 自由${constraintNames[a.kind]} → ${a.kind === 'length' ? format(a.to) : degrees(a.to)}`).join('；'));
  else if (result.data?.reordered?.length) report('已保留尺寸并重排依赖：' + result.data.reordered.map(a =>
    `${refPath(a.from[1])} → ${refPath(a.to[1])}`).join('；'));
  else if (result.effects.includes('model')) report('已更新骨架');
  else if ($('status').classList.contains('error')) report('就绪');
  return result;
}
const selected = ref => selectionKeys.has(serialize(ref));
const project = p => app.project(p);
const stroke = (points, color, width = 1, dash = []) => {
  ctx.beginPath();
  points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.strokeStyle = color; ctx.lineWidth = width; ctx.setLineDash(dash); ctx.stroke(); ctx.setLineDash([]);
};
function dotAt([x, y], radius, color, border) {
  ctx.beginPath(); ctx.arc(x, y, radius, 0, TAU); ctx.fillStyle = color; ctx.fill();
  if (border) { ctx.strokeStyle = border; ctx.lineWidth = 1.3; ctx.stroke(); }
}
function textAt(text, [x, y], color, size = 12) {
  ctx.font = `${size}px "Segoe UI", "Microsoft YaHei", sans-serif`;
  ctx.fillStyle = color; ctx.fillText(text, x, y);
  return ctx.measureText(text).width;
}
const getPoint = ref => byPath.get(key(ref));
const segOf = p => [p.parent, p.ref];
function safeSegment(pointData) {
  if (!pointData?.parent) return null;
  return { t: 'segment', ref: segOf(pointData) };
}
function markerShape(a, b) {
  const origin = project(a.position), incoming = a.frame[2], outgoing = b.frame[2];
  const size = Math.min(14, a.params.r.value * state.view.scale * .28, b.params.r.value * state.view.scale * .35);
  const projected = axis => sub(project(add(a.position, axis)), origin).slice(0, 2);
  const edge = projected(outgoing), back = projected(mul(incoming, -1));
  if (norm(edge) < EPS || size < 2) return null;
  const u = mul(unit(edge), size);
  const v = norm(back) > state.view.scale * .3 ? mul(unit(back), size) : mul([-u[1], u[0]], .75);
  return [add(origin.slice(0, 2), u), add(add(origin.slice(0, 2), u), v), add(origin.slice(0, 2), v)];
}

const degrees = v => format(v * 180 / PI) + '°';
function drawDimensions(ordered) {
  let ink = '#50626c';
  const relation = (a, b) => state.selectionScope === 'exact' && [a, b].every(ref => selected({ t: 'point', ref }));
  const accents = (a, b) => relation(a, b) ? '#07677d' : '#50626c';
  const label = (text, [x, y]) => {
    ctx.font = '11px "Segoe UI", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center'; ctx.lineWidth = 3; ctx.strokeStyle = '#f8fcfd';
    ctx.strokeText(text, x, y); ctx.fillStyle = ink; ctx.fillText(text, x, y); ctx.textAlign = 'start';
  };
  function arc(parent, u, v, angle, size) {
    const normal = cross(u, v);
    const axis = norm(normal) > ANGLE ? unit(normal) : unit(cross(u, parent.frame.find(w => Math.abs(dot(u, w)) < .8)));
    const sample = t => project(add(parent.position, mul(rotate(u, axis, t * angle), size / state.view.scale)));
    stroke(Array.from({length: 13}, (_, i) => sample(i / 12)), ink, .85);
    const [x, y] = sample(.5); label(degrees(angle), [x, y - 4]);
  }
  for (const p of ordered) {
    if (!p.parent) continue;
    const parent = getPoint(p.parent), {r, a, b} = p.params;
    ink = accents(p.ref, parent.ref);
    if (r.kind === 'dim') {
      const from = project(parent.position), to = project(p.position), mid = mul(add(from, to), .5);
      const [x, y] = sub(to, from), length = Math.hypot(x, y);
      label(format(r.value), length < EPS ? [mid[0] + 14, mid[1] + 13] : [mid[0] + 10*y/length, mid[1] - 10*x/length]);
    }
    if (a.kind === 'dim') arc(parent, mul(parent.frame[2], -1), p.frame[2], PI - a.value, 23);
    if (b.kind === 'dim') {
      const [x, y] = parent.frame;
      const at = project(add(parent.position, mul(add(mul(x, Math.cos(b.value/2)), mul(y, Math.sin(b.value/2))), 39/state.view.scale)));
      label(`零 ${degrees(b.value)}`, at);
    }
    p.angles.forEach((rel, i) => {
      ink = accents(p.ref, rel.ref[1]);
      arc(parent, getPoint(rel.ref[1]).frame[2], p.frame[2], rel.value, 31 + 13*i);
    });
  }
}

function drawScene() {
  scheduled = false;
  const [w, h] = state.viewport;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const grid = 24;
  ctx.fillStyle = '#cbdde4';
  for (let x = grid; x < w; x += grid) for (let y = grid; y < h; y += grid) ctx.fillRect(x, y, 1, 1);
  picks = { points: [], segments: [], markers: [], labels: [], guide: null };
  const current = getPoint(state.view.target), hit = hover?.ref;
  const hovered = hit?.t === 'point' ? getPoint(hit.ref) : hit?.t === 'segment' ? getPoint(hit.ref[1]) : null;
  function plane(p, r) {
    const [x, y] = p.frame;
    const circle = Array.from({ length: 49 }, (_, i) => {
      const a = i * TAU / 48;
      return project(add(p.position, add(mul(x, r*Math.cos(a)), mul(y, r*Math.sin(a)))));
    });
    ctx.beginPath(); circle.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.fillStyle = '#79bece33'; ctx.fill(); stroke(circle, '#9ebcc5');
  }
  if (!gesture && hovered?.parent && (!current || !same(hovered.ref, current.ref) || state.view.mode !== '3d'))
    plane(hovered, 75/state.view.scale);
  if (current && state.view.mode !== 'zero') {
    const { position: p, frame: [x] } = current;
    const r = 75 / state.view.scale;
    if (state.view.mode === '3d') {
      plane(current, r);
      const [px, py] = project(add(p, mul(x, r))); textAt('0 / 2π', [px+5, py-3], '#526a75', 11);
    }
    if (state.display.zeroLine) {
      const ref = guide(current.ref), line = [project(add(p, mul(x, -r))), project(add(p, mul(x, r)))];
      stroke(line, selected(ref) ? '#07677d' : '#669ca9', selected(ref) ? 2 : 1, [4, 4]);
      picks.guide = { ref, line };
    }
  }
  const ordered = [...state.points].sort((a, b) => project(a.position)[2] - project(b.position)[2]);
  for (const p of ordered) {
    if (!p.parent) continue;
    const parent = getPoint(p.parent), ref = safeSegment(p);
    const line = [project(parent.position), project(p.position)];
    const active = selected(ref) || (selected({ t: 'point', ref: p.ref }) && selected({ t: 'point', ref: p.parent }));
    const over = serialize(hover?.ref) === serialize(ref);
    stroke(line, p.fixed ? '#000' : active ? '#07677d' : over ? '#20889a' : '#527b8a', active || over ? 3 : 1.7);
    picks.segments.push({ ref, line, point: p });
    if (p.marker && parent.params) {
      const line = markerShape(parent, p);
      if (line) {
        stroke(line, selected(p.marker) || serialize(hover?.ref) === serialize(p.marker) ? '#a25810' : '#548591', 1.55);
        picks.markers.push({ ref: p.marker, line, point: p });
      }
    }
  }
  drawDimensions(ordered);
  for (const p of ordered) {
    const at = project(p.position), ref = { t: 'point', ref: p.ref };
    const [x, y] = at, active = selected(ref), over = hover?.ref?.t === 'point' && same(hover.ref.ref, p.ref);
    if (active || over) dotAt(at, 8, active ? '#a9d8e2' : '#cce7ec');
    dotAt(at, active ? 4.3 : p.parent ? 3.8 : 4.7, active ? '#07596d' : '#fff', '#335b68');
    if (x < -12 || x > w + 12 || y < -12 || y > h + 12) continue;
    picks.points.push({ ref, at, point: p });
    const width = textAt(p.label, [x+9, y-7], active ? '#07596d' : '#3b5663');
    const auto = p.ref.path.at(-1) ?? 'O';
    const extra = p.label !== auto ? textAt(` ${auto}`, [x+9+width, y-7], '#526d78', 10) : 0;
    picks.labels.push({ active, point: p, box: [x+8, y-19, x+11+width+extra, y-3] });
  }
  if (gesture?.preview) stroke(gesture.preview, '#278496', 1.65, [5, 3]);
  if (gesture?.box) {
    const [a, b] = gesture.box;
    ctx.fillStyle = '#6eb7c12e'; ctx.fillRect(a[0], a[1], b[0] - a[0], b[1] - a[1]);
    stroke([a, [b[0], a[1]], b, [a[0], b[1]], a], '#298298', 1, [4, 2]);
  }
  // Orientation cue uses the same projection as the geometry.
  const anchor = [34, h-32], origin = project(O);
  for (const [label, axis, color] of [['X', X, '#a45a51'], ['Y', Y, '#4e7757'], ['Z', Z, '#5176a2']]) {
    const d = sub(project(axis), origin).slice(0, 2);
    if (norm(d) < state.view.scale * .15) continue;
    const end = add(anchor, mul(d, 19 / state.view.scale));
    stroke([anchor, end], color, 1.5); textAt(label, add(end, [3, -1]), color, 10);
  }
}
const scheduleDraw = () => {
  if (!scheduled) {
    scheduled = true;
    requestAnimationFrame(() => { if (scheduled) drawScene(); });
  }
};
function nearLine(at, a, b) {
  a = a.slice(0, 2); b = b.slice(0, 2);
  const v = sub(b, a), length = dot(v, v);
  return length < EPS ? Infinity : norm(sub(at, add(a, mul(v, clamp(dot(sub(at, a), v)/length, 0, 1)))));
}
function hit(at, tolerance, forContext) {
  if (scheduled && state) drawScene();
  if (!picks) return null;
  const [x, y] = at;
  const label = picks.labels.findLast(({box: [x0, y0, x1, y1]}) => x >= x0 && x <= x1 && y >= y0 && y <= y1);
  const labelHit = label && (label.active ? { ref: { t: 'label', ref: label.point.ref }, point: label.point } : { ref: { t: 'passive-label' } });
  if (forContext && label?.active) return labelHit;
  let best = tolerance, found = null;
  for (const p of picks.points) {
    const distance = norm(sub(at, p.at));
    if (distance <= best) { best = distance; found = p; }
  }
  if (found) return found;
  best = Infinity;
  const find = (items, limit) => {
    for (const p of items) for (let i = 1; i < p.line.length; i++) {
      const distance = nearLine(at, p.line[i-1], p.line[i]);
      if (distance <= limit && distance <= best) { best = distance; found = p; }
    }
  };
  const {marker, segment} = state.settings.hit;
  if (state.display.rightAngle) find(picks.markers, marker);
  find(picks.segments, segment);
  if (found || labelHit) return found || labelHit;
  if (picks.guide) find([picks.guide], segment);
  return found;
}

function button(label, click, title) {
  const b = document.createElement('button');
  b.type = 'button'; b.textContent = label; b.onclick = click;
  if (title) b.title = title;
  return b;
}
function chosenSegment() {
  const one = state.selection.length === 1 ? state.selection[0] : null;
  if (one?.t === 'segment') return one;
  if (one?.t === 'point') return safeSegment(getPoint(one.ref));
  return null;
}
function renderPanels() {
  const tree = $('tree'), dims = $('dimensions');
  $('count').textContent = `${state.points.length} 点`;
  $('draw').setAttribute('aria-pressed', state.tool === 'draw');
  $('select').setAttribute('aria-pressed', state.tool === 'select');
  canvas.dataset.tool = state.tool;
  for (const [id, label] of [['draw', '画线'], ['select', '选择'], ['fit', '适合窗口'], ['undo', '撤销'], ['redo', '重做']]) {
    $(id).title = `${label} (${state.settings.keys[id].toUpperCase()})`;
  }
  $('undo').disabled = !state.history.undo; $('redo').disabled = !state.history.redo;
  const first = state.selection.find(ref => ref.t === 'point' && ref.ref.path.length);
  const seg = chosenSegment();
  $('base').disabled = !first; $('zero').disabled = !seg;
  $('viewName').textContent = ({ '3d': '三维视图', base: '基面视图', zero: '零位面视图' })[state.view.mode];
  for (const [name, on] of Object.entries(state.display)) $(name).checked = on;
  $('measurement').textContent = state.baseLength === null ? '未设基准长度' : `基准长度  ${format(state.baseLength)}`;
  // Keep rows attached across selection, so both clicks reach the same DOM target.
  const nextTreeKey = serialize(state.points.map(p => [p.ref, p.label]));
  if (treeKey !== nextTreeKey) {
    treeKey = nextTreeKey;
    tree.replaceChildren();
    if (!state.points.length) {
      const empty = document.createElement('p'); empty.className = 'empty'; empty.textContent = '尚无点'; tree.append(empty);
    }
    for (const p of state.points) {
      const ref = { t: 'point', ref: p.ref };
      const level = p.ref.path.length;
      const row = button(`${level ? '∙' : '⊙'}  ${p.label}`, e => selectHit(ref, e.ctrlKey), refPath(p.ref));
      row.className = 'tree-row'; row.style.paddingLeft = `${8 + Math.min(level, 8) * 11}px`;
      const auto = p.ref.path.at(-1);
      if (auto && p.label !== auto) { const id = document.createElement('small'); id.textContent = auto; row.append(id); }
      row.ondblclick = e => { if (level && !e.ctrlKey) act('view.toBase', p.ref); };
      row.oncontextmenu = e => {
        e.preventDefault();
        const rect = stage.getBoundingClientRect();
        context({ ref, point: getPoint(ref.ref) }, [Math.max(12, e.clientX-rect.left), Math.max(12, e.clientY-rect.top)]);
      };
      tree.append(row);
    }
  }
  state.points.forEach((p, i) => tree.children[i].setAttribute('aria-pressed', selected({ t: 'point', ref: p.ref })));
  dims.replaceChildren();
  if (!seg) { dims.textContent = '选中线段后右键标注'; return; }
  const p = getPoint(seg.ref[1]), {r, a, b} = p.params;
  const parts = [`长度 ${format(r.value)}`];
  if (p.parent.path.length) parts.push(`折角 ${degrees(PI - a.value)}`, `零位线角 ${degrees(b.value)}`);
  dims.textContent = parts.join(' · ') + '（右键标注）';
}
function update(panels = true) {
  state = app.api.snapshot();
  byPath = new Map(state.points.map(p => [key(p.ref), p]));
  selectionKeys = new Set(state.selection.map(serialize));
  if (panels) renderPanels();
  else {
    $('viewName').textContent = ({ '3d': '三维视图', base: '基面视图', zero: '零位面视图' })[state.view.mode];
    $('intro').hidden = !!state.points.length || !!gesture?.moved;
  }
  scheduleDraw();
}
app.subscribe(effects => {
  if (effects.includes('model')) lastClick = null;
  update(!gesture && effects.some(effect => effect === 'model' || effect === 'session'));
});
new ResizeObserver(() => {
  const { clientWidth: w, clientHeight: h } = canvas;
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(w*dpr); canvas.height = Math.round(h*dpr);
  app.resize([w, h]);
  update(false);
}).observe(canvas);

function show(popup, at) {
  popup.hidden = false;
  popup.style.left = `${clamp(at[0], 6, Math.max(6, stage.clientWidth-popup.offsetWidth-6))}px`;
  popup.style.top = `${clamp(at[1], 6, Math.max(6, stage.clientHeight-popup.offsetHeight-6))}px`;
}
const closePopups = () => { menu.hidden = true; editor.hidden = true; };
function editForm(label, value, numeric, at, action) {
  menu.hidden = true; formAction = action; $('editLabel').textContent = label;
  editValue.type = numeric ? 'number' : 'text';
  if (numeric) editValue.step = 'any';
  editValue.value = value; $('editMessage').textContent = '';
  show(editor, at); editValue.focus(); editValue.select();
}
const angleNames = {fold: '折角', sibling: '兄弟夹角', zero: '零位线角'};
function context(hit, at) {
  closePopups();
  const ref = hit?.ref;
  if (ref?.t === 'label') {
    if (ref.ref.path.length) editForm('点名', hit.point.label, false, at, v => act('label.rename', ref.ref, v));
    return;
  }
  menu.replaceChildren();
  const item = (label, fn) => menu.append(button(label, () => { closePopups(); fn(); }));
  const segments = state.selection.filter(r => r.t === 'segment');
  const guides = state.selection.filter(r => r.t === 'guide');
  const angle = (first, second) => {
    const {data} = app.api.run('dim.angleInfo', first, second);
    if (!data) return false;
    const label = angleNames[data.kind];
    item(`标注${label}`, () => editForm(`${label}（度）`, data.value * 180 / PI, true, at,
      v => act('dim.setAngle', first, second, v * PI / 180)));
    if (data.constrained) item(`解除${label}约束`, () => act('dim.removeAngle', first, second));
    return true;
  };
  if (segments.length === 2 && !guides.length) {
    if (!angle(...segments.map(s => s.ref))) report('这两条线不是母子线段，也不共用母点。', true);
  } else if (segments.length === 1 && guides.length === 1) {
    if (!angle(segments[0].ref, guides[0])) report('请选择该线段母点的零位线。', true);
  } else if (segments.length === 1 && !guides.length && (!ref || selected(ref))) {
    const seg = segments[0].ref, p = getPoint(seg[1]), {r, b} = p.params;
    item('标注长度', () => editForm('线段长度', r.value, true, at, v => act('dim.setLength', seg, v)));
    if (r.kind === 'dim') item('解除长度约束', () => act('dim.remove', seg, 'r'));
    if (p.parent.path.length) {
      angle(segOf(getPoint(p.parent)), seg);
      item('标注零位线角', () => editForm('零位线角（度）', b.value * 180 / PI, true, at,
        v => act('dim.setDihedral', seg, v * PI / 180)));
      if (b.kind === 'dim') item('解除零位线角约束', () => act('dim.remove', seg, 'b'));
    }
  } else if (!segments.length && ref?.t === 'point' && (!multi || !state.selection.length)) {
    multi = false;
    act('select.set', ref);
    if (state.tool === 'select' && ref.ref.path.length) item('沿母链移动', () => {
      if (act('select.set', ref, 'chain').ok) report('拖动该点以沿母链移动；单击重新选取可退出。');
    });
  }
  if (ref?.t === 'marker') item('解除直角约束', () => remove(ref));
  if (multi && state.selection.length === 1 && ['point', 'segment'].includes(state.selection[0].t)) {
    const chosen = state.selection[0];
    if (chosen.t !== 'point' || chosen.ref.path.length) item('删除所选分支', () => remove(chosen));
  }
  if (!state.display.zeroLine) item('恢复零度线', () => act('display.zeroLine', true));
  if (!state.display.rightAngle) item('恢复直角标记', () => act('display.rightAngle', true));
  if (menu.childElementCount) show(menu, at);
}
function remove(ref) {
  if (ref && ref.t !== 'guide') act(ref.t === 'marker' ? 'rel.remove' : 'edit.delete', ref);
}
function selectHit(ref, toggle) {
  if (['label', 'passive-label'].includes(ref?.t)) return;
  multi = toggle || false;
  if (toggle && ref) act('select.toggle', ref);
  else if (ref?.t === 'point') act('select.subtree', ref.ref);
  else if (ref) act('select.set', ref);
  else act('select.clear');
}
const locationInCanvas = e => {
  const r = canvas.getBoundingClientRect();
  return [e.clientX-r.left, e.clientY-r.top];
};
const pointerHit = (e, at) => hit(at, state.settings.hit[e.pointerType === 'touch' ? 'touch' : 'point'], e.type === 'contextmenu');
canvas.onpointerdown = e => {
  const previous = lastClick;
  lastClick = null;
  if (e.button !== 0 && e.button !== 1) return;
  e.preventDefault(); closePopups();
  const at = locationInCanvas(e);
  if (gesture) return;
  const target = pointerHit(e, at);
  gesture = { id: e.pointerId, button: e.button, at, last: at, target, ctrl: e.ctrlKey, previous };
  canvas.setPointerCapture(e.pointerId);
  canvas.dataset.navigation = e.button === 1;
};
canvas.onpointermove = e => {
  const at = locationInCanvas(e), g = gesture;
  if (!g) {
    const target = pointerHit(e, at);
    if (serialize(target?.ref) !== serialize(hover?.ref)) { hover = target; scheduleDraw(); }
    return;
  }
  if (g.id !== e.pointerId || (!g.moved && norm(sub(at, g.at)) < state.settings.hit.drag)) return;
  const first = !g.moved;
  g.moved = true;
  if (g.button === 1) {
    const [dx, dy] = sub(at, g.last);
    if (e.ctrlKey) act('view.pan', { dx, dy });
    else act('view.orbit', { dyaw: -dx * .008, dpitch: -dy * .008 });
  } else if (!g.ctrl) {
    const p = g.target?.ref.t === 'point' ? g.target.point : null;
    if (state.tool === 'draw') {
      if (!state.points.length) g.preview = [g.at, at];
      else if (p) g.preview = [project(p.position), at];
    } else if (!g.target) g.box = [g.at, at];
    else if (p) {
      if (first && !selected({ t: 'point', ref: p.ref })) selectHit({ t: 'point', ref: p.ref }, false);
      if (first) {
        const targets = state.selection.filter(ref => ref.t === 'point');
        const scope = state.selectionScope;
        const anchor = scope !== 'follow' ? p : getPoint(selectionRoots(targets).find(candidate => inside(p.ref, candidate.ref))?.ref);
        g.move = { refs: targets.map(p => p.ref), anchor, options: scope === 'chain' ? { scope } : { scope, anchor: anchor?.ref } };
      }
      if (g.move?.anchor) {
        const start = project(g.move.anchor.position).slice(0, 2);
        g.end = add(start, sub(at, g.at));
        const {data} = app.api.run('edit.movePreview', g.move.refs, { at: g.end }, g.move.options);
        g.preview = data ? [start, project(data)] : null;
      }
    }
  }
  if (first && !state.points.length) $('intro').hidden = true;
  g.last = at; scheduleDraw();
};
canvas.onpointerup = e => {
  const g = gesture;
  if (!g || g.id !== e.pointerId) return;
  gesture = null; canvas.dataset.navigation = false;
  if (!g.button) {
    const at = locationInCanvas(e);
    if (!g.moved) {
      const ref = g.target?.ref;
      if (ref && !g.ctrl && !e.ctrlKey) lastClick = { ref, repeated: serialize(ref) === serialize(g.previous?.ref) };
      selectHit(ref, g.ctrl);
    } else if (!g.ctrl && state.tool === 'draw') {
      if (!state.points.length) act('draw.start', { from: g.at, at });
      else if (g.target?.ref.t === 'point') act('draw.extend', g.target.ref.ref, { at });
      else if (!g.target) report(errors['E-NO-PARENT'], true);
    } else if (g.box) act('select.box', { x0: g.at[0], y0: g.at[1], x1: at[0], y1: at[1] });
    else if (g.move?.anchor && g.end) act('edit.move', g.move.refs, { at: add(g.end, sub(at, g.last)) }, g.move.options);
  }
  update();
};
canvas.onpointercancel = canvas.onlostpointercapture = () => {
  if (!gesture) return;
  gesture = null; canvas.dataset.navigation = false; update();
};
canvas.onpointerleave = () => { if (!gesture) { hover = null; scheduleDraw(); } };
canvas.oncontextmenu = e => { e.preventDefault(); const at = locationInCanvas(e); context(pointerHit(e, at), at); };
canvas.ondblclick = e => {
  const click = lastClick;
  lastClick = null;
  if (!click?.repeated || e.ctrlKey) return;
  const {t, ref} = click.ref;
  if (t === 'point' && ref.path.length) act('view.toBase', ref);
  if (t === 'segment') act('view.toZero', ref);
};
canvas.addEventListener('wheel', e => {
  e.preventDefault(); lastClick = null;
  const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? state.viewport[1] : 1);
  act('view.zoom', Math.exp(clamp(-delta*.0013, -2, 2)), locationInCanvas(e));
}, { passive: false });

$('draw').onclick = () => act('tool.set', 'draw');
$('select').onclick = () => act('tool.set', 'select');
$('undo').onclick = () => act('history.undo'); $('redo').onclick = () => act('history.redo');
$('fit').onclick = () => act('view.fit');
$('base').onclick = () => { const ref = state.selection.find(ref => ref.t === 'point' && ref.ref.path.length); if (ref) act('view.toBase', ref.ref); };
$('zero').onclick = () => { const ref = chosenSegment(); if (ref) act('view.toZero', ref.ref); };
for (const name of ['zeroLine', 'rightAngle']) $(name).onchange = e => act(`display.${name}`, e.target.checked);
$('new').onclick = () => { closePopups(); multi = false; act('file.new'); };
$('open').onclick = () => $('file').click();
$('file').onchange = async e => {
  const file = e.target.files[0]; e.target.value = '';
  if (!file) return;
  try { const result = act('file.open', await file.text()); if (result.ok) { closePopups(); multi = false; } }
  catch { report('读取文件失败。', true); }
};
$('save').onclick = () => {
  const result = act('file.save'); if (!result.ok) return;
  const url = URL.createObjectURL(new Blob([result.data], { type: 'application/json' }));
  const link = document.createElement('a'); link.href = url; link.download = 'Poge3D.skeleton.json'; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
$('cancel').onclick = closePopups;
editor.onsubmit = e => {
  e.preventDefault();
  const result = formAction(editValue.type === 'number' ? editValue.valueAsNumber : editValue.value);
  if (result.ok) closePopups(); else $('editMessage').textContent = conflictText(result);
};
window.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    lastClick = null;
    if (gesture) {
      const id = gesture.id;
      gesture = null; canvas.dataset.navigation = false;
      if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
      update();
    } else if (!menu.hidden || !editor.hidden) closePopups();
    else if (state.tool === 'draw') act('tool.set', 'select');
    else { multi = false; act('select.clear'); }
    return;
  }
  if (e.target.matches?.('input,textarea,select,[contenteditable]')) return;
  const combo = [e.ctrlKey && 'ctrl', e.altKey && 'alt', e.shiftKey && 'shift', e.metaKey && 'meta', e.key.toLowerCase()].filter(Boolean).join('+');
  const shortcut = Object.keys(state.settings.keys).find(name => state.settings.keys[name] === combo);
  if (!shortcut) return;
  e.preventDefault();
  if (shortcut === 'remove') { if (state.selection.length === 1) remove(state.selection[0]); }
  else $(shortcut).onclick();
});
update();