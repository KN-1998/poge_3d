// SPDX-License-Identifier: GPL-3.0-or-later
// Poge3D — lightweight 3D skeleton modeling
// Copyright (C) 2026 KN-1998
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
// GNU General Public License for more details.
//
// You should have received a copy of the GNU General Public License
// along with this program. If not, see <https://www.gnu.org/licenses/>.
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
let state, byPath, byLine, selectionKeys, picks, gesture, hover, formAction, multi = false, muscleAnchor = null, dpr = 1;
let scheduled = false, treeKey, lastClick, stagedAngles = [], existingAngles = [], lengthReference;

const errors = {
  'E-LOCKED': '目标受约束，拖动须保持现有尺寸。', 'E-ROOT': '原点不能删除。',
  'E-NO-BASEPLANE': '原点没有可切换的基面。', 'E-RANGE': '数值或落点超出允许范围。',
  'E-NOTFOUND': '找不到目标，或标记已隐藏。', 'E-PRECOND': '当前状态无法执行此操作。',
  'E-NO-PARENT': '请从已有点开始画线。', 'E-FORMAT': '无法读取此骨架 JSON 文件。',
  'E-LABEL-DUP': '同一母点下已使用该名称。', 'E-UNSUPPORTED': '本版尚未实现这个动作。',
  'E-CONFLICT': '已证明这些约束或目标不相容，此次操作未提交。', 'E-CYCLE': '这会让算式互相依赖，无法闭合。',
  'E-SOLVE': '当前闭式求解未覆盖该组合；不是已证明的几何冲突。', 'E-INTERNAL': '执行出错。'
};
const constraintNames = { length: '长度', fold: '母子折角', zero: '零位线角', sibling: '兄弟夹角', space: '空间夹角' };
const definitionNames = {empty:'空骨架', under:'不完全约束', full:'全约束', over:'过定义（冗余）', undetermined:'约束待判'};
const conflictReasons = {
  'inconsistent-endpoint-distance':'端点距离与已确定的骨路径方程矛盾',
  'path-length-bounds':'端点距离超出骨路径总长度允许的范围',
  'unreduced-endpoint-distance-block':'端点距离块尚不能归约到已支持的解析求解域',
  'dependent-endpoint-distance':'端点距离与已有方程线性相关',
  'gram-dot-outside-unit-interval':'端点距离要求的方向内积超出可实现范围',
  'unresolved-gram-pole':'近共线系数的精度不足以证明平行或反向',
  'distance-implied-by-lengths-and-angle':'距离已由定长和夹角确定',
  'equal-angle-fixed-values':'等角关系已由相同的定值角确定',
  'triangle-inequality':'距离不满足两臂长度的三角不等式',
  'coupled-length-distance-block':'自由臂长与距离的耦合尚未覆盖',
  'coupled-length-angle-block':'自由长度与角度的耦合尚未覆盖',
  'shared-angle-incompatible-closures':'等角组的方向关系在三维中无法同时成立',
  'shared-angle-closure-target':'固定角值不在整个等角关系块的可行域内',
  'shared-angle-placement-domain':'共享自由角的世界姿态维数尚未证明',
  'moving-frame-coupled-block':'移动坐标架的耦合块尚未覆盖',
  'clock-gauge-resolution':'整体时钟相位暂不能在当前精度下可靠还原，未判为几何无解',
  'polar-frame-domain':'极点处的坐标架自由度尚未证明',
  'uncertified-reference-shape':'参考方向间的形状尚未获得独立性证明',
  'distance-equation-residual':'重建坐标未满足原始距离方程',
  'equal-angle-equation-residual':'重建坐标未满足原始等角方程',
  'dependent-reference-directions':'参考方向线性相关，部分夹角已由其余关系确定',
  'metric-implied-angle':'其余角度路径已同时确定此夹角的上下界',
  'partial-direction-product':'已证明部分结构可动；另有独立约束块的自由度尚未确定',
  'variable-zero-cover':'已证明结构可动；零乘积关系在不同分支上的自由度可能不同，当前数量待判',
  'polar-join-dimension':'已证明可动；共享轴合并时扭转自由度会改变，不能给出统一数量',
  'relative-domain-not-certified':'此类坐标架约束的相对刚性尚未获得证明',
  'shared-length-dimensions':'等长组有多个相同的定长标注', 'implied-angle':'夹角已由同轴关系确定',
  'invariant-angle':'已有约束已确定该夹角', 'dependent-branch':'角度条件在当前解支不独立',
  'unreduced-angle-block':'此组角度尚无已验证的拓扑归约规则', 'polar-boundary':'自由折角处于极点边界',
  'unequal-fixed-lengths': '等长组里已有不同的固定长度', 'unequal-target-lengths': '目标位置不能同时保持等长',
  'disjoint-polar-bands': '已有极角的可行区间不相交',
  'existing-angle': '已有角度标注与所选关系不同；如要修改请编辑标注',
  'rigid-arm-chart': '刚性折链需要联立两个自由角', 'coupled-directions': '多条方向关系需要同时求解',
  'fixed-length': '目标距离与固定长度不同', 'fixed-direction': '目标方向不满足角度约束',
  'coincident-parent': '目标会与母点重合', 'no-local-freedom': '目标没有可用自由度',
  'inconsistent-equations': '已有方程对同一方向给出不同结果',
  'direction-outside-domain': '要求的方向超出已有约束的可行范围',
  'no-unit-direction': '现有方程无法同时得到单位方向',
  'opposite-zero-ray': '解落在零位方向的反向半平面',
  'direction-check-failed': '求得的方向未通过尺寸复核', 'dependency-cycle': '求值依赖成环',
};
function conflictText(result) {
  const params = result.params ?? {};
  if (params.reason==='muscle-constraints-not-implemented') return '肌线驱动约束尚未完成，此次操作未提交。';
  if (params.reason==='shared-angle-collapse-required') return '此组等角只能使相关方向共线；未自动改变骨架。';
  const head = errors[result.code] ?? result.code;
  const describe = p => {
    const notes = [];
    if (p.cycle?.length) notes.push([...p.cycle, p.cycle[0]].map(refPath).join(' → '));
    else if (p.ref || conflictReasons[p.reason]) notes.push([p.ref && refPath(p.ref), conflictReasons[p.reason]].filter(Boolean).join('：'));
    if (['existing-angle','invariant-angle'].includes(p.reason)) notes.push(`要求 ${degrees(p.required)}，已有 ${degrees(p.available)}`);
    if (p.allowed?.length && p.reason==='shared-angle-closure-target') notes.push(`允许角值：${p.allowed.map(degrees).join('、')}`);
    if (p.reason === 'fixed-length') notes.push(`目标距离 ${format(p.required)}，固定长度 ${format(p.available)}`);
    const constraints = p.constraints?.filter(c => c.kind !== 'length' || ['fixed-length', 'no-local-freedom','unequal-fixed-lengths','unequal-target-lengths'].includes(p.reason));
    if (constraints?.length) notes.push('相关尺寸：' + constraints.map(c => {
      if (c.kind==='siblingDistance' || c.kind==='endpointDistance') return `端点距离（${c.refs.map(refPath).join('、')}） ${format(c.value)}`;
      if (c.kind==='equalAngle') return `等角（${c.terms.map(t=>t.refs.map(refPath).join('–')).join(' = ')}）`;
      if (c.kind==='equalLength') return `等长（${c.refs.map(refPath).join('、')}）`;
      const refs = c.base ? `${refPath(c.ref)}–${refPath(c.base)}` : refPath(c.ref);
      return `${refs} ${constraintNames[c.kind]} ${c.kind === 'length' ? format(c.value) : degrees(c.value)}`;
    }).join('；'));
    return notes.join('。');
  };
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
  else if (result.effects.includes('model')) report('已更新骨架');
  else if ($('status').classList.contains('error')) report('就绪');
  return result;
}
// Staging stores references only; model writes use the shared native actions.
const angleLabel = lines => lines.map(line=>refPath(line[1])).join(' ∠ ');
const angleSelectionKey = lines => serialize(lines.map(serialize).sort());
function applyLengths(reference, lines) {
  const agent=app.api.agent, revision=agent.inspect().revision;
  const steps=lines.map(line=>({action:'rel.equalLength',args:[reference,line]}));
  const preview=agent.preview(steps), result=preview.ok?agent.apply(steps,{ifRevision:revision}):preview;
  report(result.ok?'已更新等长组':conflictText(result),!result.ok);
}
function clearGroupEdit() { stagedAngles=[]; existingAngles=[]; lengthReference=null; }
function relationControls(add, segments) {
  const lines=segments.map(s=>s.ref), [a]=lines;
  if(lengthReference) {
    if(lines.length && lines.every(line=>!getPoint(line[1]).equalLengths.length))
      add('将所选骨线加入等长组',()=>applyLengths(lengthReference,lines));
    return;
  }
  if (lines.length < 2) return;
  if(!stagedAngles.length) add('等长',()=>applyLengths(a,lines.slice(1)));
  if (lines.length!==2) return; // Do not guess angle pairing from four selected lines.
  const k=angleSelectionKey(lines);
  if (stagedAngles.some(pair=>angleSelectionKey(pair)===k)) return;
  if (existingAngles.length && state.angleEqualities.some(g=>g.terms.some(t=>angleSelectionKey(t.lines)===k))) return;
  add(stagedAngles.length?'将此夹角加入等角组':'将此夹角设为等角基准',()=>{
    stagedAngles.push(lines);
    act('tool.set','select'); act('select.clear');
    report('等角基准：'+angleLabel(stagedAngles[0])+'；已选 '+stagedAngles.length+' 个角。');
  });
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

const distanceFor=refs=>state.distances.find(r=>r.points.every(p=>refs.some(q=>same(p,q))));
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
    if (r.kind === 'dim' || p.equalLengths.length) {
      const from = project(parent.position), to = project(p.position), mid = mul(add(from, to), .5);
      const [x, y] = sub(to, from), length = Math.hypot(x, y);
      label((p.equalLengths.length ? '= ' : '') + format(r.value), length < EPS ? [mid[0] + 14, mid[1] + 13] : [mid[0] + 10*y/length, mid[1] - 10*x/length]);
    }
    if (a.kind === 'dim') arc(parent, mul(parent.frame[2], -1), p.frame[2], PI - a.value, 23);
    if (b.kind === 'dim') {
      const [x, y] = parent.frame;
      const at = project(add(parent.position, mul(add(mul(x, Math.cos(b.value/2)), mul(y, Math.sin(b.value/2))), 39/state.view.scale)));
      label(`零 ${degrees(b.value)}`, at);
    }
  }
  for(const r of state.distances) {
    const [a,b]=r.points.map(getPoint), from=project(a.position), to=project(b.position), mid=mul(add(from,to),.5);
    ink=accents(a.ref,b.ref);stroke([from,to],ink,.7,[3,4]);label(`距 ${format(r.value)}`,[mid[0]+10,mid[1]-10]);
  }
  const offsets=new Map(), badges=new Map();
  for (const rel of state.relations) {
    const [a,b]=rel.lines.map(line=>getPoint(line[1]));
    ink=accents(a.ref,b.ref);
    if (rel.type==='angle' && rel.kind==='sibling') {
      const i=offsets.get(key(a.parent)) ?? 0; offsets.set(key(a.parent),i+1);
      arc(getPoint(a.parent),a.frame[2],b.frame[2],rel.value,31+13*i);
    } else if (rel.kind!=='fold' || rel.type==='parallel') {
      if (rel.type==='perpendicular' && !state.display.rightAngle) continue;
      const symbol=relationSymbol(rel);
      for (const p of [a,b]) {
        const [x,y]=project(p.position), [px,py]=project(getPoint(p.parent).position);
        const k=key(p.ref), i=badges.get(k) ?? 0; badges.set(k,i+1);
        label(symbol,[.64*x+.36*px+8,.64*y+.36*py+12+12*i]);
      }
    }
  }
}

// Orthographic projection cannot increase chord error. Bound the sagitta
// by r*pi²/(2*n²) in CSS pixels; draw and pick the same projected path.
function projectCircle(c) {
  const [x,y]=project(c.center),r=c.radius*state.view.scale,[u,v]=state.view.frame;
  const [[ax,ay],[bx,by]]=c.axes.map(a=>[dot(a,u)*r,-dot(a,v)*r]);
  const count=clamp(4*Math.ceil(Math.PI*Math.sqrt(r/.4)/4),16,2048);
  return Array.from({length:count+1},(_,i)=>{
    const t=(i%count)*TAU/count,cos=Math.cos(t),sin=Math.sin(t);
    return [x+ax*cos+bx*sin,y+ay*cos+by*sin];
  });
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
  const drawingMuscle=state.tool==='muscle', foreground='#527b8a', background='#a9cbd2';
  const ink=(primary,active,over)=>primary?(active?'#07677d':over?'#20889a':foreground):(active?'#71a9b5':over?'#88b7c2':background);
  const ordered = [...state.points].sort((a, b) => project(a.position)[2] - project(b.position)[2]);
  const midpointPicks=[];
  const addMid=(anchor,pos)=>midpointPicks.push({ref:{t:'mid',ref:anchor},at:project(pos),position:pos});
  for (const edge of state.muscles ?? []) {
    const [a,b] = edge.refs.map(getPoint);
    const ref={t:'muscle',ref:edge.refs}, line=[project(a.position),project(b.position)];
    const active=selected(ref), over=serialize(hover?.ref)===serialize(ref);
    stroke(line,ink(drawingMuscle,active,over),active||over?3:1.7);
    picks.segments.push({ref,line});addMid({mid:edge.refs},add(mul(a.position,.5),mul(b.position,.5)));
  }
  for (const p of ordered) {
    if (!p.parent) continue;
    const parent = getPoint(p.parent), ref = safeSegment(p);
    const line = [project(parent.position), project(p.position)];
    const active = selected(ref) || (selected({ t: 'point', ref: p.ref }) && selected({ t: 'point', ref: p.parent }));
    const over = serialize(hover?.ref) === serialize(ref);
    stroke(line, !drawingMuscle && p.fixed ? '#000' : ink(!drawingMuscle,active,over), active || over ? 3 : 1.7);
    picks.segments.push({ ref, line, point: p });
    if (p.marker && parent.params) {
      const line = markerShape(parent, p);
      if (line) {
        stroke(line, selected(p.marker) || serialize(hover?.ref) === serialize(p.marker) ? '#a25810' : '#548591', 1.55);
        picks.markers.push({ ref: p.marker, line, point: p });
      }
    }
  }
  for(const c of state.curves){
    const ref={t:'curve',id:c.id},line=c.kind==='line'?c.ends.map(project):projectCircle(c);
    const active=selected(ref),over=hover?.ref?.t==='curve' && hover.ref.id===c.id;
    stroke(line,ink(drawingMuscle,active,over),active||over?3:1.7);
    picks.segments.push({ref,line});if(c.middle)addMid({mid:c.id},c.middle);
  }
  for(const f of state.midpoints){const at=project(f.position);for(const parent of f.parents){const ref={t:'support',mid:f.mid,parent},line=[project(getPoint(parent).position),at];stroke(line,ink(!drawingMuscle,selected(ref),serialize(hover?.ref)===serialize(ref)),1.7);picks.segments.unshift({ref,line});}dotAt(at,3.8,'#fff','#335b68');}
  picks.midpoints=midpointPicks;
  const midHit=(gesture?.snap??hover);if(drawingMuscle && midHit?.ref?.t==='mid')dotAt(midHit.at,7,'#cce7ec','#07677d');
  drawDimensions(ordered);
  for (const p of ordered) {
    const at = project(p.position), ref = { t: 'point', ref: p.ref };
    const [x, y] = at, active = selected(ref), over = (gesture?.snap ?? hover)?.ref?.t === 'point' && same((gesture?.snap ?? hover).ref.ref, p.ref);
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
  // Only show the line-derived world chart. Before its first natural plane, no invented XYZ.
  const anchor = [34, h-32], origin = project(O);
  for (const [i, [label, color]] of (state.coordinates.root.frame ? [['X','#a45a51'],['Y','#4e7757'],['Z','#5176a2']] : []).entries()) {
    const axis=state.coordinates.root.frame[i];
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
  const dx=b[0]-a[0],dy=b[1]-a[1],length=dx*dx+dy*dy;
  if(length<EPS)return Infinity;
  const x=at[0]-a[0],y=at[1]-a[1],t=clamp((x*dx+y*dy)/length,0,1);
  return Math.hypot(x-t*dx,y-t*dy);
}
function hit(at, tolerance, forContext) {
  if (!picks && state) drawScene();
  if (!picks) return null;
  const [x, y] = at;
  const label = picks.labels.findLast(({box: [x0, y0, x1, y1]}) => x >= x0 && x <= x1 && y >= y0 && y <= y1);
  const labelHit = label && (label.active ? { ref: { t: 'label', ref: label.point.ref }, point: label.point } : { ref: { t: 'passive-label' } });
  if (forContext && label?.active) return labelHit;
  // AUDIT-B3: scan visible hit candidates to choose the interaction target, not a pose.
  let best = tolerance, found = null;
  for (const p of picks.points) {
    const distance = norm(sub(at, p.at));
    if (distance <= best) { best = distance; found = p; }
  }
  if (found) return found;
  if(state.tool==='muscle' && !forContext){for(const m of picks.midpoints){const d=norm(sub(at,m.at));if(d<=best){best=d;found=m;}}if(found)return found;}
  best = Infinity;
  const find = (items, limit) => {
    for (const p of items) for (let i = 1; i < p.line.length; i++) {
      const distance = nearLine(at, p.line[i-1], p.line[i]);
      if (distance > limit) continue;
      // At a midpoint the ink of the muscle and its derived support overlaps.
      // A fractional pixel of rounding must not select the locked support.
      if (distance <= best || (distance <= 1 && found?.ref.t==='support' &&
          p.ref.t==='muscle' && serialize(p.ref.ref)===serialize(found.ref.mid))) {
        best = distance; found = p;
      }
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
  $('muscle').setAttribute('aria-pressed', state.tool === 'muscle');
  $('select').setAttribute('aria-pressed', state.tool === 'select');
  canvas.dataset.tool = state.tool;
  for (const [id, label] of [['draw', '画骨线'], ['muscle', '画肌线'], ['select', '选择'], ['fit', '适合窗口'], ['undo', '撤销'], ['redo', '重做']]) {
    $(id).title = `${label} (${state.settings.keys[id].toUpperCase()})`;
  }
  $('undo').disabled = !state.history.undo; $('redo').disabled = !state.history.redo;
  const first = state.selection.find(ref => ref.t === 'point' && ref.ref.path.length);
  const seg = chosenSegment();
  $('base').disabled = !first; $('zero').disabled = !seg;
  $('viewName').textContent = ({ '3d': '三维视图', base: '基面视图', zero: '零位面视图' })[state.view.mode];
  for (const [name, on] of Object.entries(state.display)) $(name).checked = on;
  const {state:definition,mobility,dof,redundant,issues,solution}=state.definition;
  $('definition').textContent = definitionNames[definition] + (definition==='empty' ? '' :
    dof!==null ? ` · ${dof} 个内部自由度` : mobility==='under' ? ' · 自由度待判' : '');
  const solutionText={one:'构型唯一',finite:'内部形状仅有离散可能；不据此宣称全局唯一',continuous:'存在连续可动范围',undetermined:'解集结构尚待判定'};
  $('definition').title = [`相对结构：${definitionNames[mobility]}`, `世界位姿自由度：${state.definition.placement.dof ?? "未判定"}（不等于内部变形）`, `方程：当前构型满足约束；${solutionText[solution.cardinality]}`, ...[...redundant,...issues].map(item=>
    `${item.refs.map(refPath).join('、')}：${conflictReasons[item.reason] ?? item.reason}`)].join('\n');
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
  if(lengthReference) dims.append(document.createTextNode(`正在扩充 ${refPath(lengthReference[1])} 的等长组；请选择未入组的骨线。\n`),
    button('取消扩充等长组',()=>{clearGroupEdit();renderPanels();}));
  if (stagedAngles.length) {
    dims.append(document.createTextNode('待应用等角组（'+stagedAngles.length+' 个角）\n'));
    const [reference,...targets]=stagedAngles, info=app.api.run('dim.angleInfo',...reference).data;
    dims.append(document.createTextNode('基准角：'+angleLabel(reference)+' '+degrees(info.value)+'\n'));
    for (const pair of targets) dims.append(
      button(angleLabel(pair)+' · 改为基准',()=>{stagedAngles=[pair,...stagedAngles.filter(item=>item!==pair)];renderPanels();}),
      button(angleLabel(pair)+' · 移出待选',()=>{stagedAngles=stagedAngles.filter(item=>item!==pair);renderPanels();}));
    const apply=button('应用等角组',()=>{
      const result=act('rel.equalAngles',stagedAngles,reference);
      if (result.ok) {
        clearGroupEdit();renderPanels();
        const {before,value}=result.data.reference;
        if(Math.abs(value-before)>EPS) report(`等角组已更新，基准角 ${degrees(before)} → ${degrees(value)}`);
      }
    });
    apply.disabled=existingAngles.length?!stagedAngles.some(pair=>!existingAngles.includes(pair)):stagedAngles.length<2;
    dims.append(apply,button('取消等角组',()=>{clearGroupEdit();renderPanels();}));
  }
  const bones=state.selection.filter(r=>r.t==='segment');
  if(lengthReference && bones.length===1 && state.selection.length===1) relationControls((label,fn)=>dims.append(button(label,fn)),bones);
  if (bones.length>=2 && bones.length===state.selection.length) {
    dims.append(document.createTextNode('已选 '+bones.length+' 条骨线\n'));
    relationControls((label,fn)=>dims.append(button(label,fn)),bones);
    return;
  }
  const muscle=state.selection.length===1 && state.selection[0].t==='muscle' && state.muscles.find(e=>serialize(e.refs)===serialize(state.selection[0].ref));
  const one=state.selection.length===1 && state.selection[0];
  if(one?.t==='support'){dims.append('派生骨线：'+refPath(one.parent)+' → 肌线中点。随上游更新，不驱动原骨架。');return;}
  if(one?.t==='curve'){const c=state.curves.find(c=>c.id===one.id);dims.append(c.kind==='circle'?'圆肌线 · 半径 '+format(c.radius):'直肌线 · 长度 '+format(norm(sub(...c.ends))));dims.append(button('删除肌线及依赖构造',()=>remove(one)));return;}
  if (muscle) {
    const rel=distanceFor(muscle.refs);
    dims.append(`肌线 ${muscle.refs.map(refPath).join(' - ')}\n测量长度 ${format(muscle.length)}\n${rel?'端点距离驱动 '+format(rel.value):'仅测量；尚无端点距离驱动'}`);
    dims.append(button('删除肌线',()=>act('muscle.remove',...muscle.refs)));
    return;
  }
  if (!seg) { dims.append(document.createTextNode('单击线段查看约束；在线上右键编辑长度。')); return; }
  const p = getPoint(seg.ref[1]), {r, a, b} = p.params;
  const parts = [`长度 ${format(r.value)}`];
  if (p.parent.path.length) parts.push(`折角 ${degrees(PI - a.value)}`, `零位线角 ${degrees(b.value)}`);
  dims.append(document.createTextNode(`${refPath(p.ref)}：${parts.join(' · ')}`));
  const row=(label,action,args)=>dims.append(button(label,()=>act(action,...args)));
  if (p.parent.path.length) {
    const edit=(label,value,action,args)=>dims.append(button(`标注${label}`,()=>editForm(`${label}（度）`,value*180/PI,true,[12,12],v=>act(action,...args,v*PI/180))));
    edit('折角',PI-a.value,'dim.setAngle',[segOf(getPoint(p.parent)),seg.ref]);
    edit('零位线角',b.value,'dim.setDihedral',[seg.ref]);
  }
  if (r.kind==='dim') row('解除长度约束','dim.remove',[seg.ref,'r']);
  if (b.kind==='dim' && p.parent.path.length) row('解除零位线角约束','dim.remove',[seg.ref,'b']);
  for (const rel of byLine.get(key(p.ref)) ?? []) {
    const peer=rel.lines.find(line=>!same(line[1],p.ref))[1];
    row(`与 ${refPath(peer)}：${relationName(rel)} · 解除`,rel.remove.action,rel.remove.args);
  }
  for(const rel of state.distances.filter(r=>r.path.some(t=>same(t.line[1],p.ref))))
    row(`端点距离（${rel.points.map(refPath).join('–')}） ${format(rel.value)} · 解除`,rel.remove.action,rel.remove.args);
  for (const group of state.angleEqualities) {
    if (!group.terms.some(term=>term.lines.some(line=>same(line[1],p.ref)))) continue;
    const label=group.terms.map(term=>{
      const info=app.api.run('dim.angleInfo',...term.lines).data;
      const name=angleLabel(term.lines);
      return term.sign===(info?.kind==='fold'?-1:1)?name:'补角('+name+')';
    }).join(' = ');
    dims.append(document.createTextNode('\n等角关系：'+label+(group.zero?'（均为直角）':'')));
    for (const term of group.terms.filter(term=>term.lines.some(line=>same(line[1],p.ref)))) {
      row(angleLabel(term.lines)+' · 退出等角组',term.remove.action,term.remove.args);
      if(!stagedAngles.length && !lengthReference) dims.append(button(angleLabel(term.lines)+' · 扩充等角组',()=>{
        existingAngles=group.terms.map(t=>t.lines);
        stagedAngles=[term.lines];act('tool.set','select');act('select.clear');renderPanels();
      }));
    }
  }
  if (p.equalLengths.length) {
    row(`与 ${p.equalLengths.map(line=>refPath(line[1])).join('、')} 等长 · 退出等长组`,'rel.detachLength',[seg.ref]);
    if(!stagedAngles.length && !lengthReference) dims.append(button('扩充等长组',()=>{
      lengthReference=seg.ref;act('tool.set','select');act('select.clear');renderPanels();
    }));
  }
}
function update(panels = true) {
  picks=null; // hover and gesture-only repaints do not invalidate hit geometry
  const previousTool=state?.tool;
  state = app.api.snapshot();
  if(previousTool!==state.tool){hover=null;muscleAnchor=null;}
  byPath = new Map(state.points.map(p => [key(p.ref), p]));
  byLine=new Map();
  for (const rel of state.relations) for (const [,ref] of rel.lines) {
    const k=key(ref); if (!byLine.has(k)) byLine.set(k,[]); byLine.get(k).push(rel);
  }
  selectionKeys = new Set(state.selection.map(serialize));
  if (state.tool!=='muscle') muscleAnchor=null;
  if (panels) renderPanels();
  else {
    $('viewName').textContent = ({ '3d': '三维视图', base: '基面视图', zero: '零位面视图' })[state.view.mode];
    $('intro').hidden = !!state.points.length || !!gesture?.moved;
  }
  scheduleDraw();
}
app.subscribe(effects => {
  if (effects.includes('view')) hover=null;
  if (effects.includes('model')) { hover=null; lastClick = null; muscleAnchor = null; clearGroupEdit(); closePopups(); }
  update(!gesture && effects.some(effect => effect === 'model' || effect === 'session'));
});
new ResizeObserver(() => {
  const { clientWidth: w, clientHeight: h } = canvas;
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(w*dpr); canvas.height = Math.round(h*dpr);
  hover=null;
  app.resize([w, h]);
  update(false);
}).observe(canvas);

function show(popup, at) {
  popup.hidden = false;
  popup.style.left = `${clamp(at[0], 6, Math.max(6, stage.clientWidth-popup.offsetWidth-6))}px`;
  popup.style.top = `${clamp(at[1], 6, Math.max(6, stage.clientHeight-popup.offsetHeight-6))}px`;
}
const closePopups = () => { menu.hidden = true; editor.hidden = true; formAction = null; };
function editForm(label, value, numeric, at, action) {
  menu.hidden = true; formAction = action; $('editLabel').textContent = label;
  editValue.type = numeric ? 'number' : 'text';
  if (numeric) editValue.step = 'any';
  editValue.value = value; $('editMessage').textContent = '';
  show(editor, at); editValue.focus(); editValue.select();
}
const angleNames = {fold: '折角', sibling: '兄弟夹角', space: '空间夹角', zero: '零位线角'};
const relationSymbol = r => r.type==='parallel'?'∥':r.type==='perpendicular'?'⊥':degrees(r.value);
const relationName = r => r.type==='parallel'?`平行（${r.side==='same'?'同向':'反向'}）`:r.type==='perpendicular'?'垂直':`${angleNames[r.kind]} ${degrees(r.value)}`;
function context(hit, at) {
  closePopups();
  const ref = hit?.ref;
  if (ref?.t === 'label') {
    if (ref.ref.path.length) editForm('点名', hit.point.label, false, at, v => act('label.rename', ref.ref, v));
    return;
  }
  menu.replaceChildren();
  const item = (label, fn) => menu.append(button(label, () => { closePopups(); fn(); }));
  const distanceItems=refs=>{
    const rel=distanceFor(refs),[a,b]=refs.map(getPoint), value=rel?.value??norm(sub(b.position,a.position));
    item('标注端点距离',()=>editForm('端点距离',value,true,at,v=>act('dim.setDistance',...refs,v)));
    if(rel) item('解除端点距离',()=>act(rel.remove.action,...rel.remove.args));
  };
  if(ref?.t==='support'){act('select.set',ref);return;}
  if(ref?.t==='curve'){act('select.set',ref);item('删除肌线及依赖构造',()=>act('muscle.removeCurve',ref.id));show(menu,at);return;}
  if(state.tool==='muscle' && ref?.t==='segment'){item('以子端为圆心、垂直此骨线画圆',()=>editForm('圆肌线半径',getPoint(ref.ref[1]).params.r.value,true,at,v=>act('muscle.circle',ref.ref[1],ref.ref,v)));show(menu,at);return;}
  if (ref?.t==='muscle') {
    act('select.set',ref);
    item('删除肌线',()=>act('muscle.remove',...ref.ref));
    show(menu,at); return;
  }
  const segments = state.selection.filter(r => r.t === 'segment');
  const guides = state.selection.filter(r => r.t === 'guide');
  const angle = (first, second) => {
    const {data} = app.api.run('dim.angleInfo', first, second);
    if (!data) return false;
    const label = angleNames[data.kind];
    item(`标注${label}`, () => editForm(`${label}（度）`, data.value * 180 / PI, true, at,
      v => act('dim.setAngle', first, second, v * PI / 180)));
    if (data.constrained) {
      const rel=Array.isArray(first) && Array.isArray(second) && byLine.get(key(first[1]))?.find(r=>r.lines.some(line=>same(line[1],second[1])));
      item(`解除${rel?relationName(rel):label}约束`, () => act('dim.removeAngle', first, second));
    }
    return true;
  };
  const onSelection=!ref || selected(ref);
  const points=state.selection.filter(r=>r.t==='point');
  if(onSelection && points.length===2 && state.selection.length===2) {
    distanceItems(points.map(r=>r.ref));
  } else if (onSelection && segments.length >= 2 && segments.length+points.length===state.selection.length) {
    const [a,b]=segments.map(s=>s.ref);
    relationControls(item,segments);
    if (segments.length===2) {
      angle(a,b);
      item('垂直',()=>act('rel.perpendicular',a,b));
      item('平行（同向）',()=>act('rel.parallel',a,b,'same'));
      item('平行（反向）',()=>act('rel.parallel',a,b,'opposite'));
    }
  } else if (onSelection && segments.length === 1 && guides.length === 1) {
    if (!angle(segments[0].ref, guides[0])) report('请选择该线段母点的零位线。', true);
  } else if (ref?.t==='segment') {
    const seg=ref.ref;
    editForm(`线段长度 · ${refPath(seg[1])}`,getPoint(seg[1]).params.r.value,true,at,v=>act('dim.setLength',seg,v));
    return;
  } else if (segments.length === 1 && !guides.length && (!ref || selected(ref))) {
    const seg = segments[0].ref, p = getPoint(seg[1]), {r, b} = p.params;
    if (p.equalLengths.length) item('此线退出等长组',()=>act('rel.detachLength',seg));
    item('标注长度', () => editForm('线段长度', r.value, true, at, v => act('dim.setLength', seg, v)));
    if (r.kind === 'dim') item('解除长度约束', () => act('dim.remove', seg, 'r'));
    if (p.parent.path.length) {
      angle(segOf(getPoint(p.parent)), seg);
      item('标注零位线角', () => editForm('零位线角（度）', b.value * 180 / PI, true, at,
        v => act('dim.setDihedral', seg, v * PI / 180)));
      if (b.kind === 'dim') item('解除零位线角约束', () => act('dim.remove', seg, 'b'));
    }
  } else if (ref?.t === 'point' && (!multi || !state.selection.length)) {
    multi = false;
    act('select.set', ref);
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
  if (['mid','label', 'passive-label'].includes(ref?.t)) return;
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
// One hit policy drives preview, highlight and commit; never snap to the start.
const muscleTarget=(e,at,start)=>{
  const hit=pointerHit(e,at);
  return ['point','mid'].includes(hit?.ref.t) && serialize(hit.ref.ref)!==serialize(start) ? hit : null;
};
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
    } else if (state.tool === 'muscle') {
      if (p || g.target?.ref.t==='mid') {
        g.snap=muscleTarget(e,at,g.target.ref.ref); hover=null;
        g.preview=[g.target.at,g.snap ? g.snap.at : at];
      }
    } else if (!g.target) g.box = [g.at, at];
    else if (p) {
      if (first && !selected({ t: 'point', ref: p.ref })) selectHit({ t: 'point', ref: p.ref }, false);
      if (first) {
        const targets = state.selection.filter(ref => ref.t === 'point');
        const scope = state.selectionScope;
        const anchor = scope === 'exact' ? p : getPoint(selectionRoots(targets).find(candidate => inside(p.ref, candidate.ref))?.ref);
        g.move = { refs: targets.map(p => p.ref), anchor, options: { scope, anchor: anchor?.ref } };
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
      if (state.tool === 'muscle' && !g.ctrl && ['point','mid'].includes(ref?.t)) {
        if (!muscleAnchor && ref.t==='mid' && !act('muscle.takeMidpoint',ref.ref.mid).ok)return;
        if (!muscleAnchor) { muscleAnchor=ref.ref; if(ref.t==='mid')act('select.clear');else selectHit(ref, false); report('已选起点；再点一个骨点或肌线中点完成肌线。'); }
        else if (serialize(muscleAnchor)!==serialize(ref.ref)) {
          const result=act('muscle.link', muscleAnchor, ref.ref);
          if (result.ok) { muscleAnchor=null; act('select.clear'); }
        }
      } else selectHit(ref, g.ctrl);
    } else if (!g.ctrl && state.tool === 'muscle') {
      const start=g.target?.ref, end=muscleTarget(e,at,start?.ref)?.ref;
      if (['point','mid'].includes(start?.t) && ['point','mid'].includes(end?.t)) {
        if (act('muscle.link',start.ref,end.ref).ok) muscleAnchor=null;
      } else report('肌线必须连接两个已有点。',true);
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

$('draw').onclick = () => { muscleAnchor=null; act('tool.set', 'bone'); };
$('muscle').onclick = () => { muscleAnchor=null; act('tool.set', 'muscle'); };
$('select').onclick = () => { muscleAnchor=null; act('tool.set', 'select'); };
$('undo').onclick = () => act('history.undo'); $('redo').onclick = () => act('history.redo');
$('fit').onclick = () => act('view.fit');
$('base').onclick = () => { const ref = state.selection.find(ref => ref.t === 'point' && ref.ref.path.length); if (ref) act('view.toBase', ref.ref); };
$('zero').onclick = () => { const ref = chosenSegment(); if (ref) act('view.toZero', ref.ref); };
for (const name of ['zeroLine', 'rightAngle']) $(name).onchange = e => act(`display.${name}`, e.target.checked);
$('new').onclick = () => { closePopups(); multi = false; muscleAnchor=null; act('file.new'); };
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
  if (!formAction) return;
  const result = formAction(editValue.type === 'number' ? editValue.valueAsNumber : editValue.value);
  if (result.ok) closePopups(); else $('editMessage').textContent = conflictText(result);
};
window.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    lastClick = null; muscleAnchor=null;
    if (stagedAngles.length || lengthReference) { clearGroupEdit(); closePopups(); renderPanels(); report('已取消组编辑'); return; }
    if (gesture) {
      const id = gesture.id;
      gesture = null; canvas.dataset.navigation = false;
      if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
      update();
    } else if (!menu.hidden || !editor.hidden) closePopups();
    else if (state.tool === 'draw' || state.tool === 'muscle') act('tool.set', 'select');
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