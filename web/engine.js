// Agent API contract: see the header comment in the generated HTML (web/shell.html).
// Relative geometry and the shared action registry. Frames use column vectors.
const PI = Math.PI, TAU = 2 * PI, EPS = 1e-12, ANGLE = 1e-11;
const X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1], O = [0, 0, 0], I = [X, Y, Z];
const add = (a, b) => a.map((v, i) => v + b[i]);
const sub = (a, b) => a.map((v, i) => v - b[i]);
const mul = (a, s) => a.map(v => v * s);
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const cross = ([x, y, z], [a, b, c]) => [y*c-z*b, z*a-x*c, x*b-y*a];
const norm = a => Math.hypot(...a);
const unit = a => mul(a, 1 / norm(a));
const world = (f, v) => add(add(mul(f[0], v[0]), mul(f[1], v[1])), mul(f[2], v[2]));
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const wrap = v => v < 0 ? (v % TAU + TAU) % TAU : v % TAU || 0;
const rotate = (v, axis, a) => add(add(mul(v, Math.cos(a)), mul(cross(axis, v), Math.sin(a))), mul(axis, dot(axis, v) * (1 - Math.cos(a))));
const slots = ['r', 'a', 'b'];
const finite = Number.isFinite;
const vector = (v, size) => Array.isArray(v) && v.length === size && v.every(finite);
const assert = (condition, code, params = {}) => { if (!condition) throw { code, params }; };
const serialize = JSON.stringify;
const point = ref => ({ t: 'point', ref });
const inside = (ref, branch) => branch.path.every((part, i) => ref.path[i] === part);
const selectionRoots = items => items.filter(item => !items.some(other => other !== item && inside(item.ref, other.ref)));
const guide = ref => ({ t: 'guide', ref });
const controls = () => ({ keys: { draw: 'l', muscle: 'm', select: 'v', fit: 'f', remove: 'delete', undo: 'ctrl+z', redo: 'ctrl+y' },
  hit: { point: 7, touch: 14, segment: 6, marker: 5, drag: 4 } });
const root = () => ({ id: 0, parent: null, name: 'O', label: 'O', issued: 0 });
const FORMAT = 'Poge3D.skeleton/4', V3 = 'Poge3D.skeleton/3', V2 = 'Poge3D.skeleton/2', LEGACY = 'Poge3D.skeleton/1';
const empty = () => ({ format: FORMAT, nextId: 1, nodes: [] });
const front = () => ({ mode: '3d', frame: [X, Z, mul(Y, -1)], center: O, scale: 4, target: null });
const param = (value, kind = 'free') => ({ kind, value });

function relative(frame, a, b) {
  const c = Math.cos(a), s = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
  return [[cb*c, sb*c, -s], [-sb, cb, 0], [cb*s, sb*s, c]].map(v => world(frame, v));
}

function inverse(parent, p, previousB = 0) {
  assert(vector(p, 3), 'E-RANGE', { slot: 'end' });
  const [x, y, z] = parent.f.map(axis => dot(axis, sub(p, parent.p)));
  const rho = Math.hypot(x, y), r = Math.hypot(rho, z);
  assert(finite(r) && r >= EPS, 'E-RANGE', { slot: 'r' });
  return [r, Math.atan2(rho, z), rho > EPS ? wrap(Math.atan2(y, x)) : previousB];
}

function depthName(depth, number) {
  let letter = '';
  while (depth) {
    depth--;
    letter = String.fromCharCode(65 + depth % 26) + letter;
    depth = Math.floor(depth / 26);
  }
  return letter + number;
}

const direction = (a, b) => relative(I, a, b)[2];
const azimuth = (x, y, fallback) => Math.hypot(x, y) > EPS ? wrap(Math.atan2(y, x)) : fallback;
const anglesOf = ([x, y, z], b) => [Math.atan2(Math.hypot(x, y), z), azimuth(x, y, b)];
const siblingAngle = (u, v) => Math.atan2(norm(cross(u, v)), dot(u, v));
const local = (f, v) => f.map(axis => dot(axis, v));
const TOL = 2e-9;

// Polar interval of unit directions at angle gamma to a direction at polar a.
function polarRange(a, gamma) {
  const z = Math.cos(a) * Math.cos(gamma), dz = Math.sin(a) * Math.sin(gamma);
  return [Math.acos(clamp(z + dz, -1, 1)), Math.acos(clamp(z - dz, -1, 1))];
}

// All directional equations are in the common parent's frame. Intersect
// the unit sphere with the affine planes, leaving a sphere, circle, or point(s).
function angularSpace(n, rows, frames, uncertain, hemisphere = null) {
  const normals = [], dependentRows = [];
  let center = O, radius = 1, forward = hemisphere;
  const conflict = (condition, reason, details) => {
    if (!condition) assert(false, uncertain ? 'E-SOLVE' : 'E-CONFLICT', { node: n.id, related:rows.flatMap(r=>r.lines ?? [r.base]), reason, ...details });
  };
  const plane = (axis, offset, sine) => {
    const left = normals.reduce((v, u) => sub(v, mul(u, dot(u, v))), axis);
    const len = norm(left), gap = offset - dot(axis, center);
    if (len <= ANGLE) { conflict(Math.abs(gap) <= TOL, 'inconsistent-equations', { residual: Math.abs(gap) }); return false; }
    const u = mul(left, 1 / len), step = gap / len;
    conflict(Math.abs(step) <= radius + TOL, 'direction-outside-domain', { required: Math.abs(step), available: radius });
    center = add(center, mul(u, step));
    const abs = Math.min(radius, Math.abs(step));
    radius = !normals.length && sine !== undefined ? sine : Math.sqrt((radius - abs) * (radius + abs));
    normals.push(u); return true;
  };
  for (const [i, {angle, arm}] of rows.entries()) {
    const axis = frames[i][2], target = Math.cos(angle);
    if (!arm) {
      if (!plane(axis,target,angle===0 || angle===PI ? 0 : Math.sin(angle))) dependentRows.push(i);
      continue;
    }
    // Rz(b)Ry(a) carries the entire locked arm. With one angle fixed the dot
    // product is a single sinusoid in the other: another plane on the same sphere.
    const [x,y,z] = arm, [tx,ty,tz] = axis;
    if (n.b.kind==='dim') {
      const c=Math.cos(n.b.value), s=Math.sin(n.b.value), h=tx*c+ty*s, B=h*z-tz*x;
      plane([B*c,B*s,h*x+tz*z],target-y*(-tx*s+ty*c));
    } else {
      assert(n.a.kind==='dim' && Math.sin(n.a.value)>EPS,'E-SOLVE',{node:n.id,reason:'rigid-arm-chart',related:rows[i].lines});
      const c=Math.cos(n.a.value), s=Math.sin(n.a.value), h=c*x+s*z;
      plane([tx*h+ty*y,ty*h-tx*y,0],s*(target-tz*(c*z-s*x)));
    }
  }
  if (n.a.kind === 'dim') plane(Z, Math.cos(n.a.value), n.a.value === PI ? 0 : Math.sin(n.a.value));
  if (n.b.kind === 'dim') {
    const b = n.b.value;
    forward = [Math.cos(b), Math.sin(b), 0];
    plane(cross(Z, forward), 0);
  }
  conflict(normals.length < 3 || Math.abs(norm(center)-1) <= TOL, 'no-unit-direction', { residual: Math.abs(norm(center)-1) });
  const flatten = v => normals.reduce((out, u) => sub(out, mul(u, dot(u, out))), v);
  const pick = (hint, fallback) => {
    if (radius <= EPS || normals.length === 3) {
      conflict(!forward || dot(center, forward) >= -TOL, 'opposite-zero-ray');
      return unit(center);
    }
    let tangent = flatten(hint);
    if (norm(tangent) < EPS) tangent = flatten(fallback);
    // AUDIT-B1: degenerate tangent: compare three axes; below, test the mirror root. No refinement.
    if (norm(tangent) < EPS) tangent = I.map(flatten).sort((a, b) => norm(b) - norm(a))[0];
    const choice = add(center, mul(unit(tangent), radius));
    if (!forward || dot(choice, forward) >= -ANGLE) return choice;
    if (normals.length === 2) {
      const other = sub(mul(center, 2), choice);
      conflict(dot(other, forward) >= -TOL, 'opposite-zero-ray');
      return other;
    }
    // Fixed azimuth means a half plane, not two opposite rays. Clamp to a pole.
    const boundary = unit(cross(normals[0],forward));
    const side = dot(hint,boundary) || dot(fallback,boundary);
    return side < 0 ? mul(boundary,-1) : boundary;
  };
  // A zero-dimensional intersection can still contain two isolated mirrors.
  const isolated = radius <= EPS || normals.length === 3;
  let branches=isolated?1:normals.length===2?2:null;
  if (branches===2 && forward) {
    const delta=mul(unit(cross(...normals)),radius);
    branches=Number(dot(add(center,delta),forward)>=-TOL)+Number(dot(sub(center,delta),forward)>=-TOL);
    conflict(branches>0,'opposite-zero-ray');
  }
  return { pick, center, normal: normals[0], dof: isolated ? 0 : Math.max(0, 2 - normals.length), branches, dependentRows };
}

const phaseDirection = (basis, phase) => world(basis, [Math.cos(phase), Math.sin(phase), 0]);
function writeDirection(n, d) {
  const [a, b] = anglesOf(d, n.b.value);
  if (n.a.kind === 'free') n.a = param(a);
  if (n.b.kind === 'free') n.b = param(b);
}
const pairIds = (a, b) => a < b ? [a,b] : [b,a];
const orderPairs = (p,q) => p.lines[0]-q.lines[0] || p.lines[1]-q.lines[1];
const setPairs = (doc, pairs) => { if (pairs.length) doc.pairs = pairs.sort(orderPairs); else delete doc.pairs; };
// Canonical direction equations. A dimensioned polar slot and a two-line
// annotation have the same dot-product row; the parent tree is NOT a solve graph.
function directionEquations(doc) {
  return [...doc.nodes.filter(n=>n.id && n.a.kind==='dim').map(n=>({lines:pairIds(n.parent,n.id),angle:n.a.value})),
    ...(doc.pairs ?? [])].sort(orderPairs);
}

// Compile a coordinate-free direction block by exact graph elimination.
// Parallel edges are signed equalities; a simplicial vertex sees a fully known
// neighbour shape. Its unit sphere meets affine dot-product planes. No search
// over poses, mirror-sign combinations, or trial solve orders occurs here.
// Meridian dimensions in moving frames require a different algebraic domain;
// an uneliminated graph is explicitly not a certificate of conflict or rigidity.
function sphereProgram(doc, prefer) {
  if (doc.format!==FORMAT || !doc.nodes.length) return null;
  const equations=directionEquations(doc), nodes=new Map(doc.nodes.map(n=>[n.id,n]));
  const frames=new Map([[0,doc.seedFrame ?? I]]), pins=new Map([[0,(doc.seedFrame ?? I)[2]]]), pinnedFrames=new Set([0]), meridians=[];
  for (const n of doc.nodes) if (n.id) {
    frames.set(n.id,relative(frames.get(n.parent),n.a.value,n.b.value));
    if (n.b.kind==='dim') {
      if (!pinnedFrames.has(n.parent)) return null;
      if (n.a.kind==='dim') { pins.set(n.id,frames.get(n.id)[2]); pinnedFrames.add(n.id); }
      else meridians.push({id:n.id,normal:frames.get(n.id)[1],forward:phaseDirection(frames.get(n.parent),n.b.value)});
    }
  }
  const adj=new Map(doc.nodes.map(n=>[n.id,[]])), signed=new Map(), groups=new Map(), redundant=[], forest=components();
  for (const row of equations) if (pole(row.angle)) {
    if (!forest.join(...row.lines)) redundant.push(row.lines);
    for (const id of row.lines) adj.get(id).push(row);
  }
  for (const start of adj.keys()) if (!signed.has(start)) {
    const ids=[start]; signed.set(start,{axis:start,sign:1}); groups.set(start,ids);
    for (const id of ids) for (const row of adj.get(id)) {
      const peer=row.lines.find(k=>k!==id), sign=signed.get(id).sign*(row.angle===0?1:-1);
      if (!signed.has(peer)) { signed.set(peer,{axis:start,sign}); ids.push(peer); }
      else assert(signed.get(peer).sign===sign,'E-CONFLICT',{reason:'inconsistent-equations',related:ids});
    }
  }
  const anchors=new Map(), graph=new Map([...groups.keys()].map(id=>[id,new Map()]));
  for (const [id,v] of pins) {
    const {axis,sign}=signed.get(id), d=mul(v,sign), old=anchors.get(axis);
    assert(!old || norm(sub(old,d))<=TOL,'E-CONFLICT',{reason:'inconsistent-equations',related:groups.get(axis)});
    anchors.set(axis,d);
  }
  for (const row of equations) if (!pole(row.angle)) {
    const [a,b]=row.lines.map(id=>signed.get(id)), angle=a.sign===b.sign?row.angle:PI-row.angle;
    const previous=graph.get(a.axis).get(b.axis);
    assert(a.axis!==b.axis,'E-CONFLICT',{reason:'inconsistent-equations',related:row.lines});
    assert(!previous || Math.abs(previous.angle-angle)<=TOL,'E-CONFLICT',{reason:'inconsistent-equations',related:row.lines});
    if (previous) { if (doc.pairs?.includes(row)) redundant.push(row.lines); continue; }
    const edge={lines:pairIds(a.axis,b.axis),angle,source:row.lines};
    graph.get(a.axis).set(b.axis,edge); graph.get(b.axis).set(a.axis,edge);
  }
  // A zero angle is an oriented meridian, not an unoriented plane. Compile
  // its normal into the same sphere equations and keep the half-space guard.
  const hemispheres=new Map();
  for (const {id,normal,forward} of meridians) {
    const {axis,sign}=signed.get(id), gate=mul(forward,sign), old=hemispheres.get(axis);
    // Intersecting distinct meridian half-spaces needs a spherical region, not
    // the single hemisphere represented here. Leave that domain to its solver.
    if (old && norm(sub(old,gate))>TOL) return null;
    hemispheres.set(axis,gate);
    const base=-id, edge={lines:[base,axis],angle:PI/2,source:[id]};
    anchors.set(base,normal); graph.set(base,new Map([[axis,edge]]));
    graph.get(axis).set(base,edge);
  }
  // Fixed world directions have a known mutual shape without adding dimensions.
  const connected=(a,b)=>graph.get(a).has(b) || anchors.has(a) && anchors.has(b);
  const live=new Map([...graph].map(([id,links])=>[id,new Map(links)])), plan=[];
  const drive=signed.get(prefer?.drive)?.axis, first=signed.get(prefer?.first)?.axis;
  const depth=id=>{let d=0; for(let n=nodes.get(id);n?.id;n=nodes.get(n.parent)) d++;return d;};
  const queue=[...groups.keys()].filter(id=>!anchors.has(id)).sort((a,b)=>
    Number(a===drive)-Number(b===drive) || Number(b===first)-Number(a===first) || depth(b)-depth(a) || b-a);
  for (let i=0;i<queue.length;i++) {
    const id=queue[i], links=live.get(id); if (!links) continue;
    const peers=[...links.keys()];
    if (peers.some((a,i)=>peers.some((b,j)=>j>i && !connected(a,b)))) continue;
    plan.push({id,rows:[...links].map(([base,row])=>({base,angle:row.angle,lines:row.source})).sort((a,b)=>a.base-b.base)});
    live.delete(id);
    for (const peer of peers) { live.get(peer)?.delete(id); if (!anchors.has(peer)) queue.push(peer); }
  }
  const unresolved=[...live.keys()].filter(id=>!anchors.has(id)), blocks=[], remaining=new Set(unresolved);
  // Connected residual blocks are proof obligations, never conflicting equations.
  for (const start of unresolved) if (remaining.delete(start)) {
    const block=[start];
    for (const id of block) for (const peer of live.get(id).keys())
      if (remaining.delete(peer)) block.push(peer);
    blocks.push(block.sort((a,b)=>a-b));
  }
  return {equations,frames,signed,groups,anchors,pins,graph,plan:plan.reverse(),unresolved,blocks,redundant,hemispheres};
}

// Direction reconstruction precedes parent-frame/endpoint reconstruction.
function solveSpheres(program, doc, continuity, prefer) {
  const {plan,anchors,signed,groups,frames,equations,unresolved}=program;
  const axes=new Map(anchors), spaces=new Map(), fixed=new Map([...anchors.keys()].map(id=>[id,true]));
  const nodes=new Map(doc.nodes.map(n=>[n.id,n]));
  const raw=id=>frames.get(id)[2];
  if (unresolved.length) {
    // Keeping a satisfying stored witness is not solving a new closure.
    const valid=equations.every(r=>Math.abs(siblingAngle(raw(r.lines[0]),raw(r.lines[1]))-r.angle)<=TOL);
    assert(valid,'E-SOLVE',{reason:'uneliminated-direction-block',related:unresolved.flatMap(id=>groups.get(id))});
    // Reuse the verified witness instead of re-routing a closure through the
    // old directed dependency solver. It proves existence, NOT rigidity.
    for (const id of unresolved) { axes.set(id,raw(id)); fixed.set(id,false); }
  }
  for (const [id,links] of program.graph) if (anchors.has(id)) for (const [base,row] of links) if (anchors.has(base))
    assert(Math.abs(siblingAngle(anchors.get(id),anchors.get(base))-row.angle)<=TOL,'E-CONFLICT',{reason:'invariant-angle',related:row.source});
  for (const [id,forward] of program.hemispheres) if (anchors.has(id))
    assert(dot(anchors.get(id),forward)>=-TOL,'E-CONFLICT',{reason:'opposite-zero-ray',related:groups.get(id)});
  const freeNode=id=>({id,a:param(0),b:param(0)});
  for (const {id,rows} of plan) {
    const members=groups.get(id), chosen=members.includes(prefer?.drive)?prefer.drive:
      members.find(k=>nodes.get(k).a.kind==='dim' || doc.nodes.some(n=>n.parent===k)) ?? members[0];
    const source=rows.map(r=>[X,Y,axes.get(r.base)]), space=angularSpace(freeNode(id),rows,source,false,program.hemispheres.get(id));
    const n=nodes.get(chosen), prev=continuity?.cache.get(chosen), sign=signed.get(chosen).sign;
    const unchanged=prev && prev.n.a.value===n.a.value && prev.n.b.value===n.b.value;
    const hint=mul(unchanged?prev.f[2]:raw(chosen),sign);
    // At an equal-distance tie, retain the segment's own zero-plane phase,
    // rather than selecting an unrelated global axis (which can hide a line).
    const fallback=(unchanged?prev.f:frames.get(chosen))[0];
    axes.set(id,space.pick(hint,mul(fallback,sign))); spaces.set(id,space);
    fixed.set(id,space.dof===0 && rows.every(r=>fixed.get(r.base)));
  }
  const directions=new Map([...anchors].filter(([id])=>id<0));
  for (const [id,{axis,sign}] of signed) directions.set(id,mul(axes.get(axis),sign));
  for (const {lines,angle} of equations)
    assert(Math.abs(siblingAngle(...lines.map(id=>directions.get(id)))-angle)<=TOL,'E-SOLVE',{reason:'direction-check-failed',related:lines});
  return {directions,spaces,fixed};
}

// A parallel component has one world axis and a sign per member. Its spanning
// forest proves parity and redundancy independently of frames or solve pivots.
function directionGraph(doc,nodes,prefer) {
  const rows=[], aliases=new Map(), redundant=[], signed=new Map(), forest=components(), adj=new Map();
  const parents=new Set(doc.nodes.map(n=>n.parent)), pairs=doc.pairs ?? [];
  for (const r of pairs) if (pole(r.angle)) {
    const independent=forest.join(...r.lines);
    for (const id of r.lines) { if (!adj.has(id)) adj.set(id,[]); adj.get(id).push(r); }
    if (!independent) redundant.push(r.lines);
  }
  const redundantEdges=new Set(redundant);
  for (const start of adj.keys()) if (!signed.has(start)) {
    const ids=[start]; signed.set(start,{axis:start,sign:1});
    for (const id of ids) for (const r of adj.get(id)) {
      const peer=r.lines[0]===id?r.lines[1]:r.lines[0], sign=signed.get(id).sign*(r.angle===0?1:-1);
      if (!signed.has(peer)) { signed.set(peer,{axis:start,sign}); ids.push(peer); }
      else assert(signed.get(peer).sign===sign,'E-CONFLICT',{reason:'inconsistent-equations',related:ids,required:r.angle,available:PI-r.angle});
    }
    const anchors=ids.filter(id=>parents.has(id) || ['a','b'].some(k=>nodes.get(id)[k].kind==='dim'));
    // Do not erase a member's own angle slots or introduce a parent/frame cycle.
    // With multiple structural anchors keep their actual forest rows;
    // the signed component still proves implied and contradictory angles.
    if (anchors.length>1) continue;
    const movable=ids.length===2 && prefer?.lines?.every(id=>ids.includes(id)) ? prefer.first : null;
    const base=anchors[0] ?? (ids.includes(prefer?.drive) ? prefer.drive : null) ?? ids.reduce((a,b)=>a===movable?b:b===movable?a:Math.max(a,b));
    for (const id of ids) if (id!==base) aliases.set(id,{base,angle:signed.get(id).sign===signed.get(base).sign?0:PI});
  }
  const axisOf=id=>signed.get(id) ?? {axis:id,sign:1};
  const axisKey=(a,b)=>pairIds(a.axis,b.axis).join(':');
  // A dimensioned fold is already a dot product. Transport it across the
  // signed parallel components before allocating a pivot for a distant row.
  const seen=new Map();
  for (const n of nodes.values()) if (n.parent && n.a.kind==='dim') {
    const a=axisOf(n.parent), b=axisOf(n.id);
    seen.set(axisKey(a,b),{value:a.sign===b.sign?n.a.value:PI-n.a.value,lines:[n.parent,n.id]});
  }
  for (const r of pairs) {
    if (pole(r.angle)) {
      if (!redundantEdges.has(r.lines) && !r.lines.some(id=>aliases.has(id))) rows.push(r);
      continue;
    }
    const [a,b]=r.lines.map(axisOf);
    const key=axisKey(a,b), value=a.sign===b.sign?r.angle:PI-r.angle, previous=seen.get(key);
    const required=a.axis===b.axis?0:previous?.value;
    if (required!==undefined) {
      assert(Math.abs(required-value)<=TOL,'E-CONFLICT',{reason:'inconsistent-equations',related:[...r.lines,...(previous?.lines ?? [])],required,available:value});
      redundant.push(r.lines); continue;
    }
    seen.set(key,{value,lines:r.lines});
    const [l,h]=r.lines.map(id=>aliases.get(id));
    rows.push({lines:pairIds(l?.base ?? r.lines[0],h?.base ?? r.lines[1]),angle:(l?.angle===PI)!==(h?.angle===PI)?PI-r.angle:r.angle,source:r.lines});
  }
  return {aliases,rows,redundant};
}
// In one parent frame, fixed nonpolar latitudes leave signed phase offsets.
// Transport the current mirror branch on a spanning forest, then verify every
// original edge (including chords/pins). Never try combinations of signs.
function directionForest(rows,nodes,prefer) {
  const adj=new Map(), pivots=new Map(), visited=new Set(), parents=new Set([...nodes.values()].map(n=>n.parent));
  for (const r of rows) {
    const [a,b]=r.lines.map(id=>nodes.get(id));
    if (a.parent===b.parent && [a,b].every(n=>n.a.kind==='dim' && !pole(n.a.value))) {
      const lo=Math.abs(a.a.value-b.a.value), sum=a.a.value+b.a.value, hi=Math.min(sum,TAU-sum);
      assert(r.angle>=lo-TOL && r.angle<=hi+TOL,'E-CONFLICT',{reason:'direction-outside-domain',related:r.source ?? r.lines,required:r.angle,range:[lo,hi]});
    }
    for (const n of [a,b]) { if (!adj.has(n.id)) adj.set(n.id,[]); adj.get(n.id).push(r); }
  }
  for (const id of adj.keys()) if (!visited.has(id)) {
    const ids=[id], edges=new Set(); visited.add(id);
    for (const k of ids) for (const r of adj.get(k)) {
      edges.add(r); const peer=r.lines[0]===k?r.lines[1]:r.lines[0];
      if (!visited.has(peer)) { visited.add(peer); ids.push(peer); }
    }
    if (edges.size<2 && !ids.includes(prefer?.drive)) continue;
    const members=ids.map(k=>nodes.get(k)), same=members.every(n=>n.parent===members[0].parent);
    // Across unrelated leaf frames, a free direction is still a world sphere.
    // Never use this reduction when an endpoint also carries another endpoint's frame.
    if (!same && ids.some(k=>parents.has(k))) continue;
    const latitude=same && members.every(n=>n.a.kind==='dim' && !pole(n.a.value));
    const queue=ids.filter(k=>nodes.get(k).b.kind==='dim');
    // Peel leaves and triangles in a common free frame. Each peeled vertex has
    // one circle or a finite intersection about an already constrained edge.
    if (same && edges.size>=ids.length && members.every(n=>n.a.kind==='free' && n.b.kind==='free') && [...edges].every(r=>!pole(r.angle))) {
      const live=new Map(ids.map(k=>[k,new Map(adj.get(k).map(r=>[r.lines.find(j=>j!==k),r]))]));
      const order=ids.toSorted((a,b)=>Number(b===prefer?.first)-Number(a===prefer?.first) || Number(a===prefer?.drive)-Number(b===prefer?.drive) || b-a);
      const plan=new Map();
      for (let i=0;i<order.length;i++) {
        const k=order[i], links=live.get(k); if (!links) continue;
        const peers=[...links.keys()];
        // A complete neighbour set has a known shape; all of its planes can
        // be intersected together, without guessing an unmarked diagonal.
        if (peers.some((a,i)=>peers.some((b,j)=>j>i && !live.get(a).has(b)))) continue;
        live.delete(k);
        for (const [j,r] of links) { plan.set(r,k); live.get(j).delete(k); order.push(j); }
      }
      if (!live.size) { for (const [r,k] of plan) pivots.set(r,k); continue; }
    }
    // A free spherical child has a circle about its parent. One pinned root
    // suffices on a tree; a spherical chord is not a phase check.
    if (!latitude && (edges.size!==ids.length-1 || queue.length>1 ||
        members.some(n=>n.a.kind!==n.b.kind) || [...edges].some(r=>pole(r.angle)))) continue;
    if (!queue.length && prefer?.lines && edges.size===ids.length-1) {
      const edge=[...edges].find(r=>(r.source ?? r.lines).every((k,i)=>k===prefer.lines[i]));
      if (edge) {
        // Cutting the edited bridge leaves two already feasible sides. Keep
        // the larger side still; use the edit preference only to break a tie.
        const [a,b]=edge.lines, side=new Set([a]);
        for (const k of side) for (const r of adj.get(k)) if (r!==edge) side.add(r.lines.find(j=>j!==k));
        queue.push(2*side.size===ids.length ? (prefer.first===a?b:a) : 2*side.size>ids.length?a:b);
      }
    }
    if (!queue.length) queue.push(ids.includes(prefer?.drive) ? prefer.drive : ids.reduce((a,b)=>Math.min(a,b)));
    const reached=new Set(queue);
    for (const k of queue) for (const r of adj.get(k)) if (!pivots.has(r)) {
      const peer=r.lines[0]===k?r.lines[1]:r.lines[0];
      pivots.set(r,reached.has(peer)?null:peer);
      if (!reached.has(peer)) { reached.add(peer); queue.push(peer); }
    }
  }
  return pivots;
}
// A row is dot(u_i,u_j)=cos(angle). Pivot and reference exist only in this evaluation.
// Length and rotations above the common ancestor cancel from that row identically.
function directionalRows(doc, nodes, prefer) {
  const rows = new Map(), bounds = new Map();
  if (!doc.pairs?.length) return {rows,bounds};
  // Reference frames for testing whether each free rotation can change the dot
  // product at all. Use the sinusoid amplitude, not its derivative (zero at extrema).
  const frames = new Map([[0,doc.seedFrame ?? I]]);
  for (const n of nodes.values()) if (n.id) frames.set(n.id,relative(frames.get(n.parent),n.a.value,n.b.value));
  const chain = n => { const out = []; for (; n.id; n=nodes.get(n.parent)) out.push(n); return out; };
  const graph=directionGraph(doc,nodes,prefer), pivots=directionForest(graph.rows,nodes,prefer);
  for (const [id,{base,angle}] of graph.aliases) rows.set(id,[{base,angle,lines:pairIds(id,base)}]);
  for (const row of graph.rows) {
    const {lines:[i,j],angle,source}=row, follower=pivots.get(row);
    if (follower===null) continue; // chord: checked against final world directions
    if (follower!==undefined) {
      if (!rows.has(follower)) rows.set(follower,[]);
      rows.get(follower).push({base:follower===i?j:i,angle,lines:source ?? row.lines}); continue;
    }
    const paths = [i,j].map(id => chain(nodes.get(id)));
    while (paths[0].length && paths[0].at(-1) === paths[1].at(-1)) paths.forEach(p => p.pop());
    const arms = paths.map((path,side) => {
      let arm = Z;
      const fixedRef=paths[1-side].every(n=>n.a.kind==='dim' && n.b.kind==='dim');
      for (const n of path) {
        const movingA = n.a.kind==='free' && Math.hypot(arm[0],arm[2])>EPS;
        const v=world(relative(I,n.a.value,n.b.value),arm);
        const movingB = n.b.kind==='free' && (movingA || Math.hypot(v[0],v[1])>EPS);
        const [tx,ty,tz]=local(frames.get(n.parent),frames.get(side ? i : j)[2]);
        const movableA=movingA && (!fixedRef || movingB || Math.hypot(tx*Math.cos(n.b.value)+ty*Math.sin(n.b.value),tz)>EPS);
        const free=Number(movableA)+Number(movingB && (!fixedRef || Math.hypot(tx,ty)>EPS));
        if (free) {
          // When choosing the yielding side of this edit, exclude slots whose
          // entire reachable arc misses the requested value (not just its current tangent).
          let reachable = true;
          if (prefer && (source ?? row.lines).every((id,k)=>id===prefer.lines?.[k]) && free===1) {
            const target=Math.cos(angle), c=Math.cos(n.b.value), s=Math.sin(n.b.value);
            if (movingB && !movableA) {
              reachable=Math.abs(target-v[2]*tz)<=Math.hypot(v[0],v[1])*Math.hypot(tx,ty)+TOL;
            } else if (n.b.kind==='dim') {
              const h=tx*c+ty*s, A=h*arm[0]+tz*arm[2], B=h*arm[2]-tz*arm[0];
              const offset=arm[1]*(-tx*s+ty*c), radius=Math.hypot(A,B);
              reachable=target>=offset+(B<=0?-radius:-Math.abs(A))-TOL && target<=offset+(B>=0?radius:Math.abs(A))+TOL;
            }
          }
          return {n,arm,free,side,reachable};
        }
        arm=v;
      }
    });
    const preferred=graph.aliases.get(prefer?.first)?.base ?? prefer?.first;
    const weight = arm => arm.reachable && (arm.side ? j : i)===preferred;
    // AUDIT-B2: rank at most two pivots; evaluate only the selected one (no retry).
    const choices = arms.filter(Boolean).sort((a,b) => Number(b.reachable)-Number(a.reachable) || b.free-a.free ||
      Number(weight(b))-Number(weight(a)) || Number(a.n.b.kind==='dim')-Number(b.n.b.kind==='dim') || a.n.id-b.n.id);
    if (!choices.length && paths.flat().reduce((k,n)=>k+Number(n.a.kind==='free')+Number(n.b.kind==='free'),0)<=1) {
      const measured=siblingAngle(frames.get(i)[2],frames.get(j)[2]);
      assert(Math.abs(measured-angle)<=TOL,'E-CONFLICT',{node:i,related:[i,j],reason:'invariant-angle',required:angle,available:measured});
    }
    const pivot = choices[0] ?? {n:nodes.get(paths[0].length ? i : j),side:paths[0].length ? 0 : 1,arm:Z};
    const n=pivot.n, base=pivot.side ? i : j, bent=Math.hypot(pivot.arm[0],pivot.arm[1])>EPS;
    const value=!bent && pivot.arm[2]<0 ? PI-angle : angle;
    if (!rows.has(n.id)) rows.set(n.id,[]);
    rows.get(n.id).push({base, angle:value, lines:source ?? [i,j], ...(bent ? {arm:pivot.arm} : {})});
    // A fixed polar angle cuts out an exact admissible band on the other sphere.
    const ref=nodes.get(base);
    if (!bent && n.parent===ref.parent && n.a.kind==='dim' && ref.a.kind==='free') {
      const [lo,hi]=polarRange(n.a.value,value), [l,h]=bounds.get(base) ?? [0,PI];
      bounds.set(base,[Math.max(l,lo),Math.min(h,hi)]);
    }
  }
  return {rows,bounds};
}
// Equal radii are one scalar, not directed pairwise assignments. Group membership
// is the equation; one fixed member fixes the group. r never depends on an ancestor.
function lengthGroups(doc, nodes, targets) {
  const result = new Map();
  for (const group of doc.equalLengths ?? []) {
    const members=group.map(id=>nodes.get(id)), fixed=members.filter(n=>n.r.kind==='dim');
    const value=(fixed[0] ?? members[0]).r.value;
    assert(fixed.every(n=>n.r.value===value),'E-CONFLICT',{reason:'unequal-fixed-lengths',related:group,
      values:fixed.map(n=>({node:n.id,value:n.r.value}))});
    let target;
    if (targets) for (const n of members) {
      const p=targets.get(n.id), parent=targets.get(n.parent) ?? O;
      const v=norm(sub(p,parent));
      assert(target===undefined || Math.abs(v-target)<=TOL*Math.max(1,v),'E-CONFLICT',{reason:'unequal-target-lengths',related:group});
      target=v;
    }
    for (const n of members) result.set(n.id,{value:fixed.length ? value : target ?? value, fixed:!!fixed.length, group});
  }
  return result;
}
function setGroups(doc, groups) {
  groups=groups.filter(g=>g.length>1).map(g=>g.sort((a,b)=>a-b)).sort((a,b)=>a[0]-b[0]);
  if (groups.length) doc.equalLengths=groups; else delete doc.equalLengths;
}
function evaluate(model, continuity, targets, prefer) {
  const cache = new Map(), pending = new Map(), wait = new Map(), ready = [];
  const nodes = new Map(model.nodes.map(n => [n.id, n]));
  const lengths = lengthGroups(model,nodes,targets);
  const legacy = model.format !== FORMAT;
  if (targets && !legacy) {
    // Exact moves supply the entire proposed witness. Compile every direction
    // from that witness before checking relationships, never against old axes.
    const proposed=new Map([[0,model.seedFrame ?? I]]);
    for (const n of model.nodes) if (n.id) {
      const parent=proposed.get(n.parent), delta=sub(targets.get(n.id),n.parent?targets.get(n.parent):O), r=norm(delta);
      assert(r>=EPS,'E-CONFLICT',{node:n.id,reason:'coincident-parent'});
      const wanted=local(parent,mul(delta,1/r)); writeDirection(n,wanted);
      const frame=relative(parent,n.a.value,n.b.value);
      assert(norm(sub(frame[2],mul(delta,1/r)))<=TOL,'E-CONFLICT',{node:n.id,reason:'fixed-direction'});
      proposed.set(n.id,frame);
    }
    for (const {lines,angle} of directionEquations(model))
      assert(Math.abs(siblingAngle(...lines.map(id=>proposed.get(id)[2]))-angle)<=TOL,
        'E-CONFLICT',{reason:'incompatible-targets',related:lines});
  }
  const program=sphereProgram(model,prefer), spheres=program && solveSpheres(program,model,continuity,prefer);
  const {rows,bounds} = spheres ? {rows:new Map(),bounds:new Map()} : directionalRows(model,nodes,prefer);
  const equations = n => legacy ? n.angles ?? [] : rows.get(n.id) ?? [];
  for (const n of model.nodes) {
    const refs = equations(n).map(a => a.base);
    if (legacy) assert(refs.every(id => id !== n.id && nodes.get(id)?.parent === n.parent), 'E-FORMAT', { node: n.id });
    const deps = n.id ? [n.parent, ...refs] : [];
    for (const dep of deps) {
      if (!wait.has(dep)) wait.set(dep, []);
      wait.get(dep).push(n);
    }
    pending.set(n.id, deps.length);
    if (!deps.length) ready.push(n);
  }
  for (let i = 0; i < ready.length; i++) {
    const n = ready[i];
    if (!n.id) cache.set(0, { n, p: O, f: model.seedFrame ?? I, oriented: true, ref: { path: [] } });
    else {
      const parent = cache.get(n.parent), rels = equations(n), sources = rels.map(a => cache.get(a.base));
      const frames = sources.map(e => e.n.parent===n.parent ? e.localFrame : e.f.map(v => local(parent.f,v)));
      const length=lengths.get(n.id), fixedR=length?.fixed ?? (n.r.kind==='dim');
      let rValue=length?.value ?? n.r.value;
      const basis = frames[0];
      const uncertain = !legacy && sources.some(e => e.n.parent===n.parent ? !e.axisFixed : !e.oriented || !parent.oriented);
      const axis=program?.signed.get(n.id), stage=spheres && program.plan.find(step=>step.id===axis.axis);
      const worldRows=spheres ? stage ? stage.rows.map(row=>({...row,angle:axis.sign===1?row.angle:PI-row.angle})) :
        spheres.fixed.get(axis.axis) ? [{base:n.id,angle:0}] : [] : null;
      const worldFrames=worldRows?.map(row=>[X,Y,local(parent.f,spheres.directions.get(row.base))]);
      const gate=program?.hemispheres.get(axis?.axis);
      const space = spheres ? angularSpace({...n,a:param(0),b:param(0)},worldRows,worldFrames,false,
        gate?mul(local(parent.f,gate),axis.sign):null) : angularSpace(n,rels,frames,uncertain);
      const range = bounds.get(n.id);
      assert(!range || range[0]<=range[1]+TOL,'E-CONFLICT',{node:n.id,reason:'disjoint-polar-bands',range});
      const polar = range ? clamp(n.a.value,...range) : n.a.value;
      let hint = direction(polar,n.b.value);
      const previous = continuity?.cache.get(n.id);
      if (legacy && basis) hint=phaseDirection(basis,n.phase);
      else if (basis && previous &&
          previous.n.a.value===n.a.value && previous.n.b.value===n.b.value) {
        // Project the previous endpoint, not its old azimuth in a rotating basis.
        hint=local(parent.f,sub(previous.p,parent.p));
      }
      let d = spheres ? local(parent.f,spheres.directions.get(n.id)) : space.pick(hint, basis?.[0] ?? hint);
      const target = targets?.get(n.id);
      if (target) {
        const delta = local(parent.f, sub(target, parent.p)), r = norm(delta);
        const conflict = (condition, reason, details) => {
          if (!condition) assert(false, 'E-CONFLICT', { node: n.id, reason, target, ...details });
        };
        assert(finite(r), 'E-RANGE', { slot: 'position' });
        conflict(r >= EPS, 'coincident-parent');
        const lengthError = Math.abs(r-rValue);
        conflict(!fixedR || lengthError <= TOL * Math.max(1, r), 'fixed-length', { required: r, available:rValue });
        if (!fixedR && lengthError>EPS) { rValue=r; n.r=param(r); }
        const want = mul(delta, 1/r);
        if (norm(sub(want, d)) > EPS) {
          d = space.pick(want, d);
          conflict(norm(sub(want, d)) <= TOL, 'fixed-direction', { required: want, available: d });
          writeDirection(n,d);
        }
      }
      const [a, b] = anglesOf(d, n.b.value);
      const values = [rValue, n.a.kind === 'dim' ? n.a.value : a, n.b.kind === 'dim' ? n.b.value : b];
      const localFrame = relative(I, values[1], values[2]);
      assert(norm(sub(localFrame[2], d)) <= TOL && frames.every((f, i) =>
        Math.abs(siblingAngle(f[2], rels[i].arm ? world(localFrame,rels[i].arm) : localFrame[2]) - rels[i].angle) <= TOL), 'E-SOLVE', { node: n.id, reason: 'direction-check-failed' });
      const f = localFrame.map(v => world(parent.f, v)), p = add(parent.p, mul(f[2], values[0]));
      assert(vector(p, 3), 'E-RANGE', { slot: 'position' });
      const axisFixed = spheres ? spheres.fixed.get(axis.axis) : space.dof === 0 && sources.every(e => e.n.parent===n.parent ? e.axisFixed : e.oriented && parent.oriented);
      const oriented = parent.oriented && axisFixed && (Math.sin(a) > EPS || n.b.kind === 'dim');
      cache.set(n.id, { n, p, f, ref: { path: [...parent.ref.path, n.name] }, values, localFrame,
        axisFixed, oriented, fixedR, lengthGroup:length?.group, ...space, rels:worldRows ?? rels });
    }
    for (const next of wait.get(n.id) ?? []) {
      const count = pending.get(next.id) - 1;
      pending.set(next.id, count);
      if (!count) ready.push(next);
    }
  }
  if (cache.size !== nodes.size) {
    let n = model.nodes.find(n => !cache.has(n.id));
    const seen = new Map();
    while (!seen.has(n.id)) {
      seen.set(n.id, seen.size);
      n = nodes.get([n.parent, ...equations(n).map(rel => rel.base)].find(id => !cache.has(id)));
    }
    assert(false, legacy ? 'E-CYCLE' : 'E-SOLVE', { reason: legacy ? 'dependency-cycle' : 'coupled-directions', cycle: [...seen.keys()].slice(seen.get(n.id)) });
  }
  for (const {lines,angle} of model.pairs ?? []) {
    const [a,b]=lines.map(id => cache.get(id));
    const measured=siblingAngle(a.f[2],b.f[2]);
    assert(Math.abs(measured-angle)<=TOL,'E-SOLVE',{reason:'direction-check-failed',related:lines,required:angle,available:measured});
  }
  const solved=new Map(model.nodes.map(n => [n.id, cache.get(n.id)]));
  if (spheres) {
    solved.sphere={program,...spheres};
    for (const e of solved.values()) if (e.n.id) {
      const incident=program.equations.filter(r=>r.lines.includes(e.n.id)).map(r=>({base:r.lines.find(id=>id!==e.n.id),angle:r.angle}));
      const refs=incident.map(r=>[X,Y,local(solved.get(e.n.parent).f,spheres.directions.get(r.base))]);
      e.localDof=angularSpace({...e.n,a:param(0)},incident,refs,false).dof;
      e.related=incident.length>0;
    }
  }
  return solved;
}

function validateDocument(input) {
  let doc;
  try { doc = typeof input === 'string' ? JSON.parse(input) : input; }
  catch { assert(false, 'E-FORMAT'); }
  if (doc?.format===V3) doc={...doc,format:FORMAT};
  assert([LEGACY, V2, FORMAT].includes(doc?.format) && Array.isArray(doc.nodes) && Number.isSafeInteger(doc.nextId) && doc.nextId >= 1, 'E-FORMAT');
  const parents = new Map(), names = new Set();
  let last = -1;
  const nodes = doc.nodes.map(n => {
    assert(n && Number.isSafeInteger(n.id) && n.id > last && n.id < doc.nextId && Number.isSafeInteger(n.issued) && n.issued >= 0, 'E-FORMAT');
    last = n.id;
    if (n.id === 0) {
      assert(n.parent === null && n.name === 'O' && n.label === 'O', 'E-FORMAT');
      parents.set(0, { depth: 0, issued: n.issued });
      return { ...root(), issued: n.issued };
    }
    const parent = parents.get(n.parent);
    assert(parent && typeof n.name === 'string' && typeof n.label === 'string' && Boolean(n.label.trim()), 'E-FORMAT');
    const number = Number(n.name.match(/\d+$/)?.[0]);
    const key = serialize([n.parent, n.label]), autoKey = serialize([n.parent, n.name]);
    assert(Number.isSafeInteger(number) && number > 0 && number <= parent.issued && n.name === depthName(parent.depth + 1, number) && !names.has(key + ':label') && !names.has(autoKey + ':id'), 'E-FORMAT');
    names.add(key + ':label'); names.add(autoKey + ':id');
    parents.set(n.id, { depth: parent.depth + 1, issued: n.issued });
    const clean = { id: n.id, parent: n.parent, name: n.name, label: n.label, issued: n.issued };
    for (const slot of slots) {
      const value = n[slot]?.value, kind = n[slot]?.kind;
      assert(['free', 'dim'].includes(kind) && finite(value) && (slot === 'r' ? value >= EPS : value >= 0 && (slot === 'a' ? value <= PI : value < TAU)), 'E-FORMAT', { slot });
      clean[slot] = param(value, kind);
    }
    if (n.angles !== undefined) {
      assert(doc.format === V2 && Array.isArray(n.angles) && n.angles.length && finite(n.phase) && n.phase >= 0 && n.phase < TAU, 'E-FORMAT', { slot: 'angles' });
      const seen = new Set();
      clean.angles = n.angles.map(a => {
        assert(a && Number.isSafeInteger(a.base) && !seen.has(a.base) && finite(a.angle) && a.angle >= 0 && a.angle <= PI, 'E-FORMAT', { slot: 'angles' });
        seen.add(a.base);
        return { base: a.base, angle: a.angle };
      });
      clean.phase = n.phase;
    }
    return clean;
  });
  const {seedFrame} = doc;
  if (seedFrame !== undefined) {
    assert(nodes.length && Array.isArray(seedFrame) && seedFrame.length === 3 && seedFrame.every(axis => vector(axis, 3)), 'E-FORMAT', { slot: 'seedFrame' });
    const [x, y, z] = seedFrame;
    assert(Math.abs(norm(x) - 1) < ANGLE && Math.abs(norm(y) - 1) < ANGLE && Math.abs(dot(x, y)) < ANGLE &&
      norm(sub(z, cross(x, y))) < ANGLE, 'E-FORMAT', { slot: 'seedFrame' });
  }
  const clean = { format: doc.format, nextId: doc.nextId, nodes, ...(seedFrame ? { seedFrame: structuredClone(seedFrame) } : {}) };
  let pairs = doc.pairs ?? [];
  assert(Array.isArray(pairs) && (!pairs.length || doc.format===FORMAT),'E-FORMAT');
  if (doc.format!==FORMAT) {
    let old;
    try { old=evaluate(clean); }
    catch (error) { if (error.code==='E-CYCLE' || error.code==='E-CONFLICT') throw {code:error.code,params:describeConflict(clean,error)}; throw error; }
    pairs=[];
    for (const n of nodes) if (n.angles) {
      for (const {base,angle} of n.angles) pairs.push({lines:pairIds(base,n.id),angle});
      writeDirection(n,old.get(n.id).localFrame[2]); delete n.angles; delete n.phase;
    }
  }
  clean.format=FORMAT;
  const seen=new Set();
  setPairs(clean,pairs.map(row => {
    assert(Array.isArray(row?.lines) && row.lines.length===2,'E-FORMAT',{slot:'pairs'});
    const [a,b]=row.lines, key=pairIds(a,b).join(':');
    assert(a && b && a!==b && parents.has(a) && parents.has(b) && nodes.find(n=>n.id===a).parent!==b && nodes.find(n=>n.id===b).parent!==a &&
      !seen.has(key) && finite(row.angle) && row.angle>=0 && row.angle<=PI,'E-FORMAT',{slot:'pairs'});
    seen.add(key); return {lines:pairIds(a,b),angle:row.angle};
  }));
  if (doc.equalLengths!==undefined) {
    const used=new Set();
    assert(doc.format===FORMAT && Array.isArray(doc.equalLengths),'E-FORMAT',{slot:'equalLengths'});
    setGroups(clean,doc.equalLengths.map(g=>{
      assert(Array.isArray(g) && g.length>1,'E-FORMAT',{slot:'equalLengths'});
      for (const id of g) { assert(id && parents.has(id) && !used.has(id),'E-FORMAT',{slot:'equalLengths'}); used.add(id); }
      return [...g];
    }));
  }
  if (doc.muscles !== undefined) {
    assert(doc.format===FORMAT && Array.isArray(doc.muscles),'E-FORMAT',{slot:'muscles'});
    const edges=new Set();
    const nodeById=new Map(nodes.map(n=>[n.id,n]));
    clean.muscles=doc.muscles.map(edge=>{
      assert(Array.isArray(edge) && edge.length===2 && edge.every(id=>Number.isSafeInteger(id) && id>=0 && parents.has(id)), 'E-FORMAT',{slot:'muscles'});
      const [a,b]=[...edge].sort((x,y)=>x-y), key=`${a}:${b}`;
      assert(a!==b && nodeById.get(a).parent!==b && nodeById.get(b).parent!==a && !edges.has(key), 'E-FORMAT',{slot:'muscles',edge});
      edges.add(key); return [a,b];
    }).sort((a,b)=>a[0]-b[0] || a[1]-b[1]);
    if (!clean.muscles.length) delete clean.muscles;
  }
  return clean;
}

// World placement is separate from structural rigidity. Neither depends on the
// chosen solve pivot. Count position AND frame; lengths and angles are disjoint.
const pole = a => a === 0 || a === PI;
function components() {
  const parent = new Map();
  const find = k => {
    let root = k;
    while (parent.has(root)) root = parent.get(root);
    while (parent.has(k)) { const next = parent.get(k); parent.set(k, root); k = next; }
    return root;
  };
  return {find, join(a,b) { a=find(a); b=find(b); if (a===b) return false; parent.set(b,a); return true; }};
}
// A graph-elimination certificate counts continuous direction freedoms from
// sphere (2), nonpolar circle (1), or a finite intersection (0). This is not
// a Jacobian rank at the current pose. Fixedness propagates along the SAME plan.
function analyzeSpheres(doc, cache) {
  const {program,fixed}=cache.sphere, {plan,anchors,graph,groups,signed}=program;
  const refs=ids=>[...new Set(ids.map(id=>Math.abs(id)))].map(id=>cache.get(id).ref), redundant=[], issues=program.blocks.map(ids=>
    ({reason:'unreduced-angle-block',refs:refs(ids.flatMap(id=>groups.get(id)))}));
  let lengthDof=0, angular=0;
  for (const e of cache.values()) if (e.n.id && !e.fixedR && (!e.lengthGroup || e.lengthGroup[0]===e.n.id)) lengthDof++;
  for (const group of doc.equalLengths ?? []) {
    const dims=group.filter(id=>cache.get(id).n.r.kind==='dim');
    if (dims.length>1) redundant.push({reason:'shared-length-dimensions',refs:refs(dims),excess:dims.length-1});
  }
  for (const ids of program.redundant) redundant.push({reason:'implied-angle',refs:refs(ids)});
  for (const {id,rows} of plan) {
    const space=cache.sphere.spaces.get(id);
    // Only immutable references certify this affine dependency for the whole
    // solution set; never promote a coincidence of moving axes to redundancy.
    if (rows.every(r=>anchors.has(r.base))) for (const i of space.dependentRows) {
      const row=rows[i];
      if (row.base>=0) redundant.push({reason:'invariant-angle',refs:refs(row.lines)});
    }
  }
  for (const {lines} of doc.pairs ?? []) if (lines.every(id=>program.pins.has(id)) && !program.redundant.some(ids=>lines.every(id=>ids.includes(id))))
    redundant.push({reason:'invariant-angle',refs:refs(lines)});
  for (const {id,rows} of plan) {
    if (rows.length<2) angular+=2-rows.length;
    else if (cache.sphere.spaces.get(id).dof>0) angular+=cache.sphere.spaces.get(id).dof;
    else {
      // Distinct nonparallel neighbouring axes are certified by an edge angle,
      // or by two immutable world anchors. Parallel rows were already quotiented.
      const independent=rows.some((a,i)=>rows.some((b,j)=>j>i && (graph.get(a.base).has(b.base) ||
        anchors.has(a.base) && anchors.has(b.base) && norm(cross(anchors.get(a.base),anchors.get(b.base)))>ANGLE)));
      if (!independent) issues.push({reason:'uncertified-reference-shape',refs:refs(groups.get(id))});
    }
  }
  // A polar chart can carry an unobservable frame phase. Do not report a pose
  // dimension across that singular chart unless its downstream phase is pinned.
  for (const ids of groups.values()) if (ids.length>1 && ids.some(id=>id && Math.sin(cache.get(id).values[1])<=ANGLE && cache.get(id).n.b.kind!=='dim'))
    issues.push({reason:'polar-boundary',refs:refs(ids)});
  const poses=new Map([[0,{fixed:true,frame:true}]]);
  for (const e of cache.values()) if (e.n.id) {
    const axisFixed=!!fixed.get(signed.get(e.n.id).axis), parent=poses.get(e.n.parent);
    poses.set(e.n.id,{fixed:parent.fixed && axisFixed && e.fixedR,
      frame:parent.frame && axisFixed && (Math.sin(e.values[1])>ANGLE || e.n.b.kind==='dim')});
  }
  const exact=!issues.length, dof=exact?lengthDof+angular:null, mobility=lengthDof+angular?'under':exact?'full':'undetermined';
  return {result:{state:redundant.length?'over':issues.length?'undetermined':mobility,mobility,dof,lengthDof,angularDof:exact?angular:null,redundant,issues},poses};
}

function analyzePlacement(doc, cache) {
  if (cache.sphere) return analyzeSpheres(doc,cache);
  const issues=[], redundant=[], parallel=components(), blocks=components(), rows=[], locked=new Set();
  const key=(e,s)=>`${e.n.id}:${s}`, refs=ids=>ids.map(id=>cache.get(id).ref);
  const free=(e,s)=>e.n[s].kind==='free', fixedPolar=e=>!free(e,'a') && pole(e.n.a.value);
  let lengthDof=0, freeAngles=0;
  for (const e of cache.values()) if (e.n.id) {
    if (!e.fixedR && (!e.lengthGroup || e.lengthGroup[0]===e.n.id)) lengthDof++;
    freeAngles+=Number(free(e,'a'))+Number(free(e,'b'));
    if (fixedPolar(e)) parallel.join(e.n.id,e.n.parent);
  }
  for (const group of doc.equalLengths ?? []) {
    const dims=group.filter(id=>!free(cache.get(id),'r'));
    if (dims.length>1) redundant.push({reason:'shared-length-dimensions',refs:refs(dims),excess:dims.length-1});
  }
  // Each edge carries its equation type; a shared ancestor is never a variable of the angle.
  const graph=directionGraph(doc,new Map(doc.nodes.map(n=>[n.id,n])));
  let exact=true;
  for (const [id,{base}] of graph.aliases) {
    parallel.join(id,base);
    const a=cache.get(id).values[1];
    if (Math.min(a,PI-a)<=ANGLE) { exact=false; issues.push({reason:'polar-boundary',refs:refs([id,base])}); }
    freeAngles-=2;
  }
  for (const ids of graph.redundant) redundant.push({reason:'implied-angle',refs:refs(ids)});
  const seen=new Set(), pairs=graph.rows;
  for (const {lines,angle} of [...pairs.filter(r=>pole(r.angle)),...pairs.filter(r=>!pole(r.angle))]) {
    const ends=lines.map(id=>cache.get(id)), [l,r]=ends, same=l.n.parent===r.n.parent;
    const axisPair=pairIds(...lines.map(parallel.find)).join(':');
    if (pole(angle) ? !parallel.join(...lines) : seen.has(axisPair)) {
      redundant.push({reason:'implied-angle',refs:refs(lines)}); continue;
    }
    if (!pole(angle)) seen.add(axisPair);
    const vars=[];
    const slot=(e,s)=>{ if (free(e,s)) vars.push(key(e,s)); };
    let kind='space';
    if (same && ends.some(fixedPolar)) {
      kind='scalar'; slot(fixedPolar(l)?r:l,'a'); // angle to the parent's axis is a latitude
    } else if (same && ends.every(e=>!free(e,'a'))) {
      kind='scalar'; ends.forEach(e=>slot(e,'b')); // fixed nonpolar latitudes: finite phase differences
    } else if (same && ends.every(e=>!free(e,'b')) && ends.filter(e=>free(e,'a')).length===1) {
      const e=free(l,'a')?l:r, ref=e===l?r:l;
      const db=Math.abs(e.n.b.value-ref.n.b.value), equator=ref.n.a.value===PI/2;
      // A fixed meridian versus a fixed direction is one sinusoid in latitude.
      // At its normal the dot product is identically zero, not a lock on latitude.
      if (!equator || db!==PI/2 && db!==3*PI/2) {
        slot(e,'a');
        if (Math.abs(ref.n.a.value-PI/2)>ANGLE || Math.min(Math.abs(db-PI/2),Math.abs(db-3*PI/2))>ANGLE) kind='scalar';
      }
    } else {
      let a=l,b=r;
      while (a!==b) {
        const left=a.ref.path.length>=b.ref.path.length, e=left?a:b;
        slot(e,'a'); slot(e,'b'); if (left) a=cache.get(e.n.parent); else b=cache.get(e.n.parent);
      }
    }
    if (!vars.length) { redundant.push({reason:'invariant-angle',refs:refs(lines)}); continue; }
    for (const v of vars) blocks.join(vars[0],v);
    rows.push({vars,ends,angle,lines,kind,same});
  }
  const groups=new Map(), involved=new Set();
  for (const row of rows) {
    const id=blocks.find(row.vars[0]);
    if (!groups.has(id)) groups.set(id,[]);
    groups.get(id).push(row); row.vars.forEach(k=>involved.add(k));
  }
  const parents=new Set(doc.nodes.map(n=>n.parent));
  let angular=freeAngles-involved.size;
  for (const group of groups.values()) {
    const vertices=[...new Set(group.flatMap(r=>r.ends))], cols=new Set(group.flatMap(r=>r.vars));
    const issue=(reason,ids=vertices.map(e=>e.n.id))=>issues.push({reason,refs:refs(ids)});
    const bothFree=e=>free(e,'a') && free(e,'b'), sameParent=group.every(r=>r.same);
    const nearPole=e=>Math.min(e.values[1],PI-e.values[1])<=ANGLE; // veto only; never proves a lock
    let count=null, unknown='unreduced-angle-block';
    if (group.every(r=>r.kind==='scalar')) {
      // On the accepted branch a pin or phase difference has a finite set of roots.
      // Connected offsets share one scalar; a cycle can select a discrete branch,
      // so a cycle is not in itself proof of a redundant annotation.
      const pins=group.filter(r=>r.vars.length===1).length;
      count=pins?0:1;
      if (group.length>cols.size-count) issue('dependent-branch');
    } else if (sameParent && group.every(r=>pole(r.angle)) && vertices.every(bothFree)) {
      // One shared axis. At a pole each member retains its independent zero-plane phase.
      // Only the chart stratum is read here, never a tangent/rank. Avoid assigning a
      // single local dimension across meeting strata with different dimensions.
      if (vertices.some(nearPole)) unknown='polar-boundary'; else count=2;
    } else if (!sameParent && vertices.every(e=>bothFree(e) && !parents.has(e.n.id)) && group.every(r=>!pole(r.angle))) {
      // Independent nonpolar leaf charts can use world directions as coordinates.
      // Each tree edge leaves one circle, independent of the ancestors' motion.
      const forest=components();
      if (vertices.some(nearPole)) unknown='polar-boundary';
      else if (group.every(r=>forest.join(...r.lines))) count=cols.size-group.length;
    } else if (sameParent && vertices.every(bothFree) && vertices.length>=4 &&
        group.length===vertices.length*(vertices.length-1)/2 && group.every(r=>!pole(r.angle)) && !vertices.some(e=>nearPole(e) && parents.has(e.n.id))) {
      // evaluate() verified every pair. Their complete Gram matrix fixes the
      // shape up to O(3); two nonparallel axes leave three common rotations.
      count=3;
      // Extra dots can still distinguish mirror branches: not proof of redundancy.
    } else if (sameParent) {
      const loose=vertices.filter(e=>free(e,'a') || free(e,'b'));
      if (loose.length===1 && bothFree(loose[0])) {
        const e=loose[0], anchors=group.map(r=>r.ends.find(other=>other!==e));
        const pin=group.find(r=>pole(r.angle));
        // Fixed chart dimensions certify distinct unoriented axes without measuring
        // a cross product. Ambiguous antipodal cases are not certificates.
        const first=anchors[0].n, independent=anchors.some(({n})=>{
          const db=Math.abs(n.b.value-first.b.value);
          return Math.min(db,TAU-db,Math.abs(db-PI))>ANGLE ||
            Math.abs(n.a.value-first.a.value)>ANGLE && Math.abs(n.a.value+first.a.value-PI)>ANGLE;
        }); // polar anchors have already become scalar rows; don't use their azimuth
        if (group.length===1 && !pin) count=1;
        else if (pin || independent && !anchors.some(fixedPolar)) {
          // At a chart pole the direction is fixed but its zero plane can still rotate.
          if (!nearPole(e)) count=0;
          else unknown='polar-boundary';
          if (pin) for (const r of group) if (r!==pin) redundant.push({reason:'implied-angle',refs:refs(r.lines)});
          if (!pin && group.length>2) issue('dependent-branch');
        }
      } else if (group.every(r=>!pole(r.angle))) {
        // Peel a free direction: one neighbour gives a circle; two neighbours with
        // a fixed nonpolar edge give a finite intersection, even at tangency.
        const adj=new Map(vertices.map(e=>[e,new Set()])), queue=[...vertices];
        for (const {ends:[a,b]} of group) { adj.get(a).add(b); adj.get(b).add(a); }
        let extra=0;
        const spherical=loose.length===vertices.length && loose.every(bothFree);
        const polar=vertices.filter(nearPole).length;
        // Remove a leaf of a spherical tree: its angle to its sole neighbour
        // leaves one circle. One fixed root removes only the common axis DOFs.
        if (!polar && group.length===vertices.length-1 && loose.every(bothFree) && vertices.length-loose.length<=1)
          count=group.length+(spherical?2:0);
        for (let i=0;count===null && i<queue.length && adj.size>2;i++) {
          const e=queue[i], edges=adj.get(e);
          if (!edges || !bothFree(e) || nearPole(e) && !spherical) continue;
          const [a,b]=edges;
          if (edges.size>2 || (b && !adj.get(a).has(b))) continue;
          if (!b) extra++;
          adj.delete(e); for (const v of edges) { adj.get(v).delete(e); queue.push(v); }
        }
        if (adj.size===2) {
          const base=[...adj.keys()];
          if (spherical) { if (polar<=1) count=3+extra; else unknown='polar-boundary'; }
          else if (base.some(e=>free(e,'a') && !free(e,'b')) && base.some(e=>!free(e,'a') && !fixedPolar(e) && free(e,'b'))) count=1+extra;
        }
      }
    }
    if (count===null) {
      exact=false;
      issue(unknown);
    } else {
      angular+=count;
      if (!count) for (const v of cols) locked.add(v);
    }
  }
  const certainFree=lengthDof+angular;
  const dof=exact?lengthDof+angular:null;
  const mobility=certainFree?'under':exact?'full':'undetermined';
  const state=cache.size<=1?'empty':redundant.length?'over':issues.length?'undetermined':mobility;
  const result={state,mobility,dof,lengthDof,angularDof:exact?angular:null,redundant,issues};
  // A line needs both endpoints fixed; a descendant may additionally need its parent's twist.
  const poses=new Map(), children=new Map(), members=new Map(), axes=new Set(), queue=[];
  const fixed=(e,s)=>e.n[s].kind==='dim' || locked.has(key(e,s));
  const append=(map,k,e)=>{ if (!map.has(k)) map.set(k,[]); map.get(k).push(e); };
  for (const e of cache.values()) if (e.n.id) {
    if (fixed(e,'a') && pole(e.values[1])) parallel.join(e.n.id,e.n.parent);
    append(children,e.n.parent,e);
  }
  for (const e of cache.values()) {
    append(members,parallel.find(e.n.id),e);
    poses.set(e.n.id,{frame:!e.n.id,fixed:!e.n.id}); queue.push(e);
  }
  // AUDIT-D2: propagate fixed-axis/frame facts by revisiting nodes; no pose trials.
  for (let i=0;i<queue.length;i++) {
    const e=queue[i], n=e.n, axis=parallel.find(n.id), pose=poses.get(n.id);
    const base=!n.id || poses.get(n.parent).frame;
    if (!axes.has(axis) && base && (!n.id || fixed(e,'a') && fixed(e,'b'))) {
      axes.add(axis); for (const other of members.get(axis)) queue.push(other);
    }
    if (!pose.frame && base && axes.has(axis) && (Math.sin(e.values[1])>ANGLE || fixed(e,'b'))) {
      pose.frame=true; for (const child of children.get(n.id) ?? []) queue.push(child);
    }
  }
  for (const e of cache.values()) if (e.n.id)
    poses.get(e.n.id).fixed=poses.get(e.n.parent).fixed && axes.has(parallel.find(e.n.id)) && e.fixedR;
  return {result,poses};
}

// Finite-fibre certificates for non-chordal direction blocks. A single
// direction edge is only an incidence seed; it never starts a rigid block.
// A nonpolar triangle is the first certified finite-fibre block. Two certified
// blocks can merge only across a shared nonpolar direction edge. The closure
// uses graph incidence only; it never treats an unproved seed as a rigid body.
function directionClosure(program) {
  const ids=[...program.groups.keys()].filter(id=>program.groups.get(id).some(k=>k>0));
  const adj=new Map(ids.map(id=>[id,new Map()])), edges=[], seeds=[], joins=[];
  for (const a of ids) for (const [b,row] of program.graph.get(a)) if (a<b && adj.has(b)) {
    const index=edges.length; edges.push({pair:[a,b],row});
    adj.get(a).set(b,index); adj.get(b).set(a,index);
  }
  // A nonpolar triangle fixes its three unit directions up to a finite set
  // modulo common rotation: its pairwise dot products fix its Gram matrix.
  // Pole rows were removed by sphereProgram's signed quotient.
  let blocks=[];
  for (const [edge,{pair:[a,b]}] of edges.entries()) for (const [c] of adj.get(a))
    if (c>b && adj.get(b).has(c)) {
      seeds.push([a,b,c]);
      blocks.push(new Set([a,b,c]));
    }
  // Two finite-fibre blocks sharing two nonparallel directions have only a
  // finite relative placement: the shared pair removes their continuous twist.
  // This is a sufficient proof closure, not a complete rigidity test.
  let changed=true;
  while(changed){
    changed=false;
    blocks.sort((a,b)=>Math.min(...a)-Math.min(...b));
    outer: for(let i=0;i<blocks.length;i++) for(let j=i+1;j<blocks.length;j++) {
      const left=blocks[i],right=blocks[j];
      const shared=edges.find(({pair:[a,b]})=>left.has(a)&&left.has(b)&&right.has(a)&&right.has(b));
      if(!shared) continue;
      const merged=new Set([...left,...right]);
      joins.push({left:[...left].sort((a,b)=>a-b),right:[...right].sort((a,b)=>a-b),
        shared:shared.pair,result:[...merged].sort((a,b)=>a-b)});
      blocks.splice(j,1); blocks.splice(i,1,merged); changed=true; break outer;
    }
  }
  const result=blocks.find(block=>ids.every(id=>block.has(id)));
  return result ? {kind:'finite-fibre-direction-closure',seeds,joins,
    vertices:[...result].sort((a,b)=>a-b),complete:false} : null;
}

// Structural rigidity is defined modulo a common rigid motion, NOT by world
// endpoint coordinates. Analyze the intrinsic direction graph, with the same
// signed parallel quotient and simplicial elimination used by the solver.
// Removing frame dimensions is a relaxation: rigidity of that graph is a proof,
// but flexibility of the relaxation is not a proof for a frame-constrained model.
function relativeDefinition(doc, cache, placement) {
  const bones=doc.nodes.filter(n=>n.id), lengthDof=placement.lengthDof;
  let angularDof=null, proof='relative-domain-not-certified', issues=[], certificate;
  if (!bones.length) angularDof=0;
  else if (placement.dof===0) { angularDof=0; proof='world-rigidity-implies-relative-rigidity'; }
  else {
    const relaxed={...doc,nodes:doc.nodes.map(n=>!n.id || n.parent ? n :
      {...n,a:param(n.a.value),b:param(n.b.value)})};
    const program=sphereProgram(relaxed);
    if (program && !program.unresolved.length) {
      const axes=[...program.groups.values()].filter(ids=>ids.some(id=>id>0)).length;
      // One signed axis has an SO(2) stabilizer: its orbit is 2D, not 3D.
      // Distinct independent axes have a 3D generic orbit. A certified rigid
      // graph cannot reach rank one: its nonpolar edges prevent that collapse.
      const orbit=axes>1?3:axes?2:0;
      const relaxedDof=program.plan.reduce((n,p)=>n+Math.max(0,2-p.rows.length),0)-orbit;
      // Only exact elimination counts topology here. Internal a/b dimensions
      // remain in the document; moving-parent meridians stop this certificate.
      if (!program.unresolved.length && relaxedDof>=0) {
        angularDof=relaxedDof; proof='intrinsic-sphere-graph-quotient';
      }
    }
    if (angularDof===null && program && (certificate=directionClosure(program))) {
      angularDof=0; proof='intrinsic-rigid-block-closure';
    }
    if (angularDof===null) issues=[{reason:proof,refs:bones.map(n=>cache.get(n.id).ref)}];
  }
  const dof=angularDof===null?null:lengthDof+angularDof;
  const mobility=dof===0?'full':dof>0 || lengthDof>0?'under':'undetermined';
  const redundant=placement.redundant;
  const state=!bones.length?'empty':redundant.length?'over':mobility;
  // Full means no continuous internal deformation. It is NOT a declaration
  // that all disconnected mirror assemblies are the same global solution.
  const solution={existence:'satisfied',consistency:'consistent',
    uniqueness:placement.solution.uniqueness==='unique'?'unique':dof>0?'multiple':'undetermined',
    cardinality:placement.solution.uniqueness==='unique'?'one':dof===null?'undetermined':dof>0?'continuous':'finite',
    proof,equivalence:'common-rigid-motion',...(certificate?{certificate}:{})};
  return {state,mobility,dof,lengthDof,angularDof,redundant,issues,solution,
    equation:'consistent',scope:'relative-structure',placement};
}

// Solution-set information is separate from local mobility and redundant input.
// Only a verified model reaches this function. No Jacobian or branch enumeration.
function solutionCertificate(doc, cache, definition) {
  let uniqueness='undetermined', cardinality='undetermined', proof='verified-witness';
  const sphere=cache.sphere;
  if (definition.lengthDof>0 || definition.dof>0) {
    uniqueness='multiple'; cardinality='continuous'; proof='free-parameter';
  } else if (sphere && !definition.issues.length) {
    const fibers=[...sphere.spaces.values()];
    if (fibers.every(s=>s.dof===0 && s.branches!==null)) {
      const binaryChoices=fibers.filter(s=>s.branches===2).length;
      uniqueness=binaryChoices?'multiple':'unique'; cardinality=binaryChoices?'finite':'one';
      return {existence:'satisfied',consistency:'consistent',uniqueness,cardinality,proof:'sphere-elimination',binaryChoices};
    }
  } else if (doc.nodes.every(n=>!n.id || cache.get(n.id).fixedR && n.a.kind==='dim' && n.b.kind==='dim')) {
    uniqueness='unique'; cardinality='one'; proof='fixed-relative-frames';
  }
  return {existence:'satisfied',consistency:'consistent',uniqueness,cardinality,proof};
}

function describeConflict(doc, error) {
  const source = error.params ?? {}, nodes = new Map(doc.nodes.map(n => [n.id, n]));
  const ref = id => {
    const path = [], visited = new Set();
    for (let n = nodes.get(id); n?.id && !visited.has(n.id); n = nodes.get(n.parent)) {
      visited.add(n.id); path.push(n.name);
    }
    return { path: path.reverse() };
  };
  const related = new Set(source.cycle ?? []), node = nodes.get(source.node);
  if (node) { related.add(node.id); for (const rel of node.angles ?? []) related.add(rel.base); }
  for (const id of source.related ?? []) related.add(id);
  for (const row of doc.pairs ?? []) if (row.lines.some(id=>related.has(id))) row.lines.forEach(id=>related.add(id));
  const groups=(doc.equalLengths ?? []).filter(g=>g.some(id=>related.has(id)));
  for (const g of groups) g.forEach(id=>related.add(id));
  const constraints = [...related].flatMap(id => {
    const n = nodes.get(id), point = ref(id);
    if (!n?.id) return [];
    return [
      ...slots.filter(slot => n[slot].kind === 'dim').map(slot => ({ kind: { r: 'length', a: 'fold', b: 'zero' }[slot],
        ref: point, value: slot === 'a' ? PI - n.a.value : n[slot].value })),
      ...(n.angles ?? []).map(rel => ({ kind: 'sibling', ref: point, base: ref(rel.base), value: rel.angle })),
    ];
  });
  for (const {lines:[a,b],angle} of doc.pairs ?? []) if (related.has(a) && related.has(b))
    constraints.push({kind:nodes.get(a).parent===nodes.get(b).parent?'sibling':'space',ref:ref(a),base:ref(b),value:angle});
  for (const g of groups) constraints.push({kind:"equalLength",refs:g.map(ref)});
  return { ...source, ...(node ? { ref: ref(node.id) } : {}), ...(source.cycle ? { cycle: source.cycle.map(ref) } : {}), constraints };
}

// An edge is a difference of two tree paths, not a new pose variable.
// Remove the common prefix by climbing to the lowest common ancestor. The
// resulting signed sum is valid for every geometry, including singular poses.
function bonePath(cache, ids) {
  let [a,b]=ids.map(id=>cache.get(id));
  const terms=[];
  while(a.n.id!==b.n.id) {
    const left=a.ref.path.length>=b.ref.path.length, e=left?a:b;
    terms.push({id:e.n.id,sign:left?-1:1});
    if(left) a=cache.get(e.n.parent); else b=cache.get(e.n.parent);
  }
  return terms.sort((a,b)=>a.id-b.id);
}

function createWorkbench() {
  let model = empty(), cache = evaluate(model), index = new Map(), view = front();
  let tool = 'draw', selection = [], viewport = [1, 1], display = { zeroLine: true, rightAngle: true };
  let settings = controls(), selectionScope = 'exact';
  const undo = [], redo = [], listeners = new Set(), actions = new Map(), journal=[];
  let sequence=0;
  const analyses=new WeakMap();
  const definition=(doc=model, solved=cache)=>{
    if (!analyses.has(solved)) {
      const analysis=analyzePlacement(doc,solved);
      analysis.result.solution=solutionCertificate(doc,solved,analysis.result);
      analysis.result.equation='consistent'; // only verified accepted models reach this query
      analysis.result=relativeDefinition(doc,solved,analysis.result);
      analyses.set(solved,analysis);
    }
    return analyses.get(solved);
  };
  const bind = (name, type, run) => actions.set(name, { type, run });
  const command = (name, run) => bind(name, 'model', run);
  const session = (name, run) => bind(name, 'session', run);
  const camera = (name, run) => bind(name, 'view', run);
  const unsupported = (names, reason) => names.split(' ').forEach(name => actions.set(name, { type: 'unsupported', reason }));
  const get = ref => {
    const entry = Array.isArray(ref?.path) && index.get(serialize(ref.path));
    assert(entry, 'E-NOTFOUND', { ref });
    return entry;
  };
  const segment = ref => {
    assert(Array.isArray(ref) && ref.length === 2, 'E-PRECOND', { need: 'segment' });
    const [parent, child] = ref.map(get);
    const ids=[parent.n.id,child.n.id].sort((a,b)=>a-b);
    assert(!model.muscles?.some(e=>e[0]===ids[0] && e[1]===ids[1]),'E-UNSUPPORTED',{reason:'muscle-constraints-not-implemented'});
    assert(child.n.parent === parent.n.id, 'E-PRECOND', { need: 'parent-child' });
    return child;
  };
  const muscle = refs => {
    assert(Array.isArray(refs) && refs.length===2,'E-PRECOND',{need:'muscle'});
    const ids=refs.map(ref=>get(ref).n.id).sort((a,b)=>a-b);
    assert(model.muscles?.some(edge=>edge[0]===ids[0] && edge[1]===ids[1]),'E-NOTFOUND',{need:'muscle'});
    return ids.map(id=>cache.get(id).ref);
  };
  const segRef = entry => [cache.get(entry.n.parent).ref, entry.ref];
  const marker = entry => ({ t: 'marker', id: `${entry.n.id}:a` });
  const rightAngle = n => n.a?.kind === 'dim' && Math.abs(n.a.value - PI / 2) < ANGLE;
  const selectedPoint = ref => selection.some(item => item.t === 'point' && serialize(item.ref) === serialize(ref));
  const refValue = object => {
    if (object?.t === 'point') return point(get(object.ref).ref);
    if (object?.t === 'muscle') return {t:'muscle',ref:muscle(object.ref)};
    if (object?.t === 'segment') return { t: 'segment', ref: segRef(segment(object.ref)) };
    if (object?.t === 'guide') {
      const entry = get(object.ref);
      assert(display.zeroLine && view.mode !== 'zero' && view.target === entry.n.id, 'E-NOTFOUND', { ref: object });
      return guide(entry.ref);
    }
    if (object?.t === 'marker') {
      const entry = [...cache.values()].find(e => rightAngle(e.n) && marker(e).id === object.id);
      assert(entry && display.rightAngle, 'E-NOTFOUND', { ref: object });
      return marker(entry);
    }
    assert(false, 'E-PRECOND', { need: 'selectable-reference' });
  };
  const project = (p, cameraState = view) => {
    const delta = sub(p, cameraState.center), [x, y, z] = cameraState.frame;
    const [w, h] = viewport;
    return [w/2 + dot(x, delta)*cameraState.scale, h/2 - dot(y, delta)*cameraState.scale, dot(z, delta)];
  };
  const onScreenPlane = (at, p, cameraState = view) => {
    const [x, y] = cameraState.frame, [px, py] = project(p, cameraState);
    return add(p, add(mul(x, (at[0]-px)/cameraState.scale), mul(y, (py-at[1])/cameraState.scale)));
  };
  function base(entry) {
    assert(entry.n.id !== 0, 'E-NO-BASEPLANE');
    return { ...view, mode: 'base', frame: entry.f, center: entry.p, target: entry.n.id };
  }
  function zero(entry) {
    const [x, y, z] = entry.f;
    return { ...view, mode: 'zero', frame: [z, x, y], center: entry.p, target: entry.n.id };
  }
  function addPoint(draft, parent, values) {
    const storedParent = draft.nodes.find(n => n.id === parent.n.id);
    const taken = new Set(draft.nodes.filter(n => n.parent === storedParent.id).flatMap(n => [n.name, n.label]));
    let name;
    do { name = depthName(parent.ref.path.length + 1, ++storedParent.issued); } while (taken.has(name));
    const [r, a, b] = values;
    draft.nodes.push({ id: draft.nextId++, parent: parent.n.id, name, label: name, issued: 0, r: param(r), a: param(a), b: param(b) });
    return { path: [...parent.ref.path, name] };
  }
  const withDraft = (draft, entry) => draft.nodes.find(n => n.id === entry.n.id);
  const requireDraw = () => assert(tool === 'draw', 'E-PRECOND', { need: 'bone-tool' });
  function drawStart(draft, end) {
    requireDraw();
    assert(!draft.nodes.length, 'E-PRECOND', { need: 'empty-model' });
    let nextView;
    if (vector(end?.from, 2) && vector(end?.at, 2)) {
      // Anchor the origin at the cursor without rotating the view. Seed the first zero plane from the screen.
      nextView = { ...view, center: sub(view.center, onScreenPlane(end.from, O)) };
      if (serialize(view.frame) !== serialize(front().frame)) {
        const [right, up, normal] = view.frame;
        draft.seedFrame = [right, mul(normal, -1), up];
      }
      end = onScreenPlane(end.at, O, nextView);
    }
    const parent = { n: root(), p: O, f: draft.seedFrame ?? I, ref: { path: [] } };
    draft.nodes.push(parent.n);
    return { data: addPoint(draft, parent, inverse(parent, end)), nextView };
  }
  command('draw.start', drawStart);
  command('draw.extend', (draft, parentRef, end, mode = 'screen') => {
    requireDraw();
    assert(['screen', 'base', 'zero'].includes(mode), 'E-PRECOND', { need: 'draw-plane' });
    const parent = get(parentRef), pixels = vector(end?.at, 2);
    if (pixels) end = onScreenPlane(end.at, parent.p);
    const values = inverse(parent, end);
    const inBase = parent.n.id !== 0 && (mode === 'base' ||
      (mode === 'screen' && pixels && view.mode === 'base' && view.target === parent.n.id));
    if (inBase) {
      assert(Math.abs(values[1] - PI/2) <= ANGLE, 'E-PRECOND', { need: 'point-on-parent-base-plane' });
      values[1] = PI/2;
    } else if (parent.n.id && mode === 'zero') {
      const delta = sub(end, parent.p);
      assert(Math.abs(dot(parent.f[1], delta)) <= values[0] * ANGLE, 'E-PRECOND', { need: 'point-on-parent-zero-plane' });
      values[2] = dot(parent.f[0], delta) < -EPS ? PI : 0;
    }
    const data = addPoint(draft, parent, values);
    if (inBase) draft.nodes.at(-1).a = param(PI/2, 'dim');
    return { data };
  });
  command('muscle.add', (draft, aRef, bRef) => {
    const a=get(aRef), b=get(bRef);
    assert(a.n.id!==b.n.id, 'E-PRECOND', {need:'two-existing-points'});
    assert(a.n.parent!==b.n.id && b.n.parent!==a.n.id, 'E-PRECOND', {need:'muscle-not-bone'});
    const edge=[a.n.id,b.n.id].sort((x,y)=>x-y);
    assert(!(draft.muscles??[]).some(row=>row[0]===edge[0] && row[1]===edge[1]), 'E-PRECOND', {need:'unique-muscle'});
    draft.muscles=[...(draft.muscles??[]),edge].sort((x,y)=>x[0]-y[0] || x[1]-y[1]);
    return {data:{points:[a.ref,b.ref]}};
  });
  command('muscle.remove', (draft, aRef, bRef) => {
    const a=get(aRef), b=get(bRef), edge=[a.n.id,b.n.id].sort((x,y)=>x-y);
    const before=draft.muscles??[];
    draft.muscles=before.filter(row=>row[0]!==edge[0] || row[1]!==edge[1]);
    assert(draft.muscles.length<before.length, 'E-NOTFOUND', {need:'muscle-edge'});
    if (!draft.muscles.length) delete draft.muscles;
    return {data:{points:[a.ref,b.ref]}};
  });
  function dimension(draft, entry, slot, value) {
    assert(finite(value) && (slot === 'r' ? value >= EPS : slot === 'a' ? value >= 0 && value <= PI : true), 'E-RANGE', { slot, got: value });
    withDraft(draft, entry)[slot] = param(slot === 'b' ? wrap(value) : value, 'dim');
    return { data: { ref: segRef(entry), slot } };
  }
  command('dim.setLength', (draft, ref, v) => {
    const entry = segment(ref), change = dimension(draft, entry, 'r', v);
    if (entry.n.id === 1 && entry.n.r.kind === 'free') {
      // Calibrate the first segment without shifting its screen endpoints.
      const ratio = v / entry.n.r.value;
      const scale = view.scale / ratio, center = mul(view.center, ratio);
      if (finite(scale) && scale > 0 && vector(center, 3)) { change.nextView = { ...view, scale, center }; change.calibration=ratio; }
    }
    return change;
  });
  command('rel.equalLength',(draft,first,second)=>{
    const a=segment(first), b=segment(second);
    assert(a!==b,'E-PRECOND',{need:'distinct-segments'});
    if (a.lengthGroup?.includes(b.n.id)) return {};
    const group=[...(a.lengthGroup ?? [a.n.id]),...(b.lengthGroup ?? [b.n.id])];
    const groups=(draft.equalLengths ?? []).filter(g=>!g.includes(a.n.id) && !g.includes(b.n.id));
    setGroups(draft,[...groups,group]);
    const value=a.fixedR ? a.values[0] : b.values[0];
    for (const n of draft.nodes) if (group.includes(n.id) && n.r.kind==='free') n.r=param(value);
    return {};
  });
  command('rel.detachLength',(draft,line)=>{
    const e=segment(line);
    assert(e.lengthGroup,'E-PRECOND',{need:'equal-length-group'});
    setGroups(draft,draft.equalLengths.map(g=>g.filter(id=>id!==e.n.id)));
    return {};
  });
  command('dim.setDihedral', (draft, ref, v) => {
    const entry = segment(ref);
    assert(entry.n.parent !== 0, 'E-PRECOND', { need: 'parent-segment' });
    return dimension(draft, entry, 'b', v);
  });
  function anglePair(first, second) {
    if (first?.t === 'guide' || second?.t === 'guide') {
      const zero = refValue(first?.t === 'guide' ? first : second);
      const child = segment(first?.t === 'guide' ? second : first);
      assert(child.n.parent && child.n.parent === get(zero.ref).n.id, 'E-PRECOND', { need: 'zero-line-of-parent' });
      return { kind: 'zero', child, slot: 'b', value: child.values[2], constrained: child.n.b.kind === 'dim' };
    }
    const a = segment(first), b = segment(second);
    const child = b.n.parent === a.n.id ? b : a.n.parent === b.n.id ? a : null;
    if (child) return { kind: 'fold', child, slot: 'a', value: PI - child.values[1], constrained: child.n.a.kind === 'dim' };
    assert(a!==b,'E-PRECOND',{need:'distinct-segments'});
    const lines=pairIds(a.n.id,b.n.id), relation=model.pairs?.find(r=>r.lines[0]===lines[0] && r.lines[1]===lines[1]);
    return {kind:a.n.parent===b.n.parent?'sibling':'space', a,b,lines,relation,value:siblingAngle(a.f[2],b.f[2]),constrained:!!relation};
  }
  bind('dim.angleInfo', 'query', (a, b) => {
    const {kind, value, constrained} = anglePair(a, b);
    return {kind, value, constrained};
  });
  function setAngle(draft, first, second, v) {
    const {kind, child, slot, a, lines, relation} = anglePair(first,second);
    assert(finite(v) && (kind==='zero' || v>=0 && v<=PI),'E-RANGE',{slot:'angle'});
    if (child) return dimension(draft,child,slot,kind==='fold'? PI-v : v);
    if (relation?.angle===v) return {data:{kind}};
    setPairs(draft,[...(draft.pairs ?? []).filter(r=>r.lines[0]!==lines[0] || r.lines[1]!==lines[1]),{lines,angle:v}]);
    return {prefer:{first:a.n.id,lines},data:{kind}};
  }
  command('dim.setAngle',setAngle);
  function orient(draft, first, second, angle) {
    const a=segment(first), b=segment(second), pair=anglePair(first,second);
    const value=pair.kind==='fold' ? PI-angle : angle;
    // Adding a relation is not permission to replace an existing dimension.
    assert(!pair.constrained || Math.abs(pair.value-value)<=TOL,'E-CONFLICT',{
      reason:'existing-angle',related:[a.n.id,b.n.id],available:pair.value,required:value});
    return setAngle(draft,first,second,value);
  }
  command('rel.perpendicular',(draft,a,b)=>orient(draft,a,b,PI/2));
  command('rel.parallel',(draft,a,b,side)=>{
    assert(side==='same' || side==='opposite','E-PRECOND',{need:'parallel-branch'});
    return orient(draft,a,b,side==='same'?0:PI);
  });
  function releaseDimension(draft, entry, slot) {
    assert(slots.includes(slot) && entry.n[slot].kind === 'dim', 'E-PRECOND', { need: 'dimension' });
    const n = withDraft(draft, entry);
    n[slot] = param(entry.values[slots.indexOf(slot)]);
    return { data: { ref: segRef(entry), slot } };
  }
  command('dim.remove', (draft, ref, slot) => releaseDimension(draft, segment(ref), slot));
  command('dim.removeAngle', (draft, first, second) => {
    const {child,slot,lines,relation}=anglePair(first,second);
    if (child) return releaseDimension(draft,child,slot);
    assert(relation,'E-PRECOND',{need:'angle-constraint'});
    setPairs(draft,draft.pairs.filter(r=>r.lines[0]!==lines[0] || r.lines[1]!==lines[1]));
    return {data:{lines}};
  });
  command('rel.remove', (draft, ref) => {
    const valid = refValue(ref);
    assert(valid.t === 'marker', 'E-UNSUPPORTED', { reason: 'relation-kind' });
    const entry = [...cache.values()].find(e => marker(e).id === valid.id);
    return releaseDimension(draft, entry, 'a');
  });
  command('edit.delete', (draft, object) => {
    const ref = refValue(object);
    if (ref.t==='muscle') return actions.get('muscle.remove').run(draft,...ref.ref);
    assert(ref.t === 'point' || ref.t === 'segment', 'E-PRECOND', { need: 'point-or-segment' });
    const target = ref.t === 'point' ? get(ref.ref) : segment(ref.ref);
    assert(target.n.id !== 0, 'E-ROOT');
    const deleted = new Set(draft.nodes.filter(n => inside(cache.get(n.id).ref, target.ref)).map(n => n.id));
    draft.nodes = draft.nodes.filter(n => !deleted.has(n.id));
    setPairs(draft,(draft.pairs ?? []).filter(r=>!r.lines.some(id=>deleted.has(id))));
    setGroups(draft,(draft.equalLengths ?? []).map(g=>g.filter(id=>!deleted.has(id))));
    if (draft.muscles) {
      draft.muscles=draft.muscles.filter(edge=>edge.every(id=>!deleted.has(id)));
      if (!draft.muscles.length) delete draft.muscles;
    }
    return { data: target.ref };
  });
  function moveTarget(entries, to, poses=cache) {
    const roots = selectionRoots(entries);
    assert(roots.length === 1, 'E-UNSUPPORTED', { reason: 'multiple-selection-roots' });
    const entry = poses.get(roots[0].n.id), {n} = entry;
    assert(n.id && (entry.dof || !entry.fixedR), 'E-LOCKED', { node: n.id, reason: n.id ? 'no-local-freedom' : 'root' });
    const parent = cache.get(n.parent), screen = vector(to?.at, 2);
    if (screen) to = onScreenPlane(to.at, entry.p);
    assert(vector(to, 3), 'E-RANGE', { slot: 'end' });
    let hint = local(parent.f, sub(to, parent.p));
    const previous = entry.localFrame[2], fixedR = entry.fixedR;
    const eye = screen && fixedR ? local(parent.f, view.frame[2]) : null;
    if (eye && entry.dof === 2) {
      // Pick the visible point on the fixed-length sphere closest in screen space.
      const planar = sub(hint, mul(eye, dot(hint, eye))), r = norm(planar);
      hint = r >= n.r.value ? planar : add(planar, mul(eye, Math.sqrt((n.r.value-r)*(n.r.value+r)) * Math.sign(dot(eye, previous) || 1)));
    }
    let d = entry.dof ? entry.pick(hint, previous) : previous;
    if (eye && entry.dof === 1) {
      // Match the cursor on the projected circle/arc, preserving depth on ties.
      // AUDIT-S1: compare 24 phase samples; the winner seeds the committed move.
      const offset = sub(previous, entry.center), target = mul(hint, 1 / n.r.value);
      const at = t => entry.pick(rotate(offset, entry.normal, t), previous);
      const cost = v => {
        const delta = sub(v, target), z = dot(delta, eye);
        const planar = sub(delta, mul(eye, z));
        return dot(planar, planar) + 1e-8*z*z;
      };
      const step = TAU / 24;
      let angle = 0, best = cost(previous);
      d = previous;
      for (let i = 1; i < 24; i++) {
        const v = at(i*step), score = cost(v);
        if (score < best) { angle = i*step; best = score; d = v; }
      }
      // AUDIT-S2: 24 ternary refinements choose the model direction, not just a preview pixel.
      let lo = angle - step, hi = angle + step;
      for (let i = 0; i < 24; i++) {
        const a = (2*lo+hi)/3, b = (lo+2*hi)/3, u = at(a), v = at(b), ca = cost(u), cb = cost(v);
        if (ca < best) { d = u; best = ca; }
        if (cb < best) { d = v; best = cb; }
        if (ca < cb) hi = b; else lo = a;
      }
    }
    const rAt = v => fixedR ? entry.values[0] : Math.max(EPS, dot(hint, v));
    return { entry, d, rAt, parent };
  }
  function writeMove(n, entry, d, r) {
    const before = entry.n;
    if (before.r.kind === 'free') n.r = Math.abs(before.r.value - r) > EPS ? param(r) : before.r;
    if (!entry.dof) return;
    n.a = before.a; n.b = before.b;
    if (norm(sub(d, entry.localFrame[2])) > EPS) writeDirection(n,d);
  }
  function translateExact(draft, entries, delta, scope) {
    assert(scope === 'exact' || scope === 'subtree', 'E-PRECOND', { need: 'movement-scope' });
    assert(vector(delta, 3), 'E-RANGE', { slot: 'delta' });
    assert(entries.every(e => e.n.id), 'E-ROOT');
    const ids = new Set(entries.map(e => e.n.id)), targets = new Map();
    for (const e of cache.values()) if (e.n.id) {
      if (scope === 'subtree' && ids.has(e.n.parent)) ids.add(e.n.id);
      targets.set(e.n.id, ids.has(e.n.id) ? add(e.p, delta) : e.p);
    }
    const solved = evaluate(draft, null, targets);
    return { solved, data: { targets: [...ids].map(id => solved.get(id).ref), delta } };
  }
  function moveEntries(targets) {
    assert(Array.isArray(targets) && targets.length, 'E-PRECOND', { need: 'move-targets' });
    return [...new Set(targets.map(get))];
  }
  command('edit.translate', (draft, targets, delta, scope = 'exact') => translateExact(draft, moveEntries(targets), delta, scope));
  function planMove(draft, targets, to, options = {}) {
    const reportLimit = !!draft;
    const entries = moveEntries(targets);
    assert(options && typeof options === 'object', 'E-PRECOND', { need: 'movement-options' });
    const scope = options.scope ?? (selectionRoots(entries).length > 1 ? 'exact' : 'follow');
    assert(['follow', 'exact', 'subtree'].includes(scope), 'E-PRECOND', { need: 'movement-scope' });
    if (scope !== 'follow') {
      const entry = options.anchor ? get(options.anchor) : entries[0];
      assert(entries.includes(entry), 'E-PRECOND', { need: 'selected-move-anchor' });
      if (vector(to?.at, 2)) {
        if (scope === 'exact' && entries.length === 1) {
          const { d, rAt, parent } = moveTarget(entries, to);
          to = add(parent.p, world(parent.f, mul(d, rAt(d))));
        } else to = onScreenPlane(to.at, entry.p);
      }
      assert(vector(to, 3), 'E-RANGE', { slot: 'end' });
      const { solved } = translateExact(draft ?? structuredClone(model), entries, sub(to, entry.p), scope);
      return { entry, position: solved.get(entry.n.id).p, solved };
    }
    const drive=selectionRoots(entries)[0].n.id, prefer={drive};
    const poses=model.pairs?.length ? evaluate(model,null,null,prefer) : cache;
    const { entry, d, rAt, parent } = moveTarget(entries, to, poses), start = entry.localFrame[2];
    const positionOf = v => {
      const p = add(parent.p, world(parent.f, mul(v, rAt(v))));
      assert(vector(p, 3), 'E-RANGE', { slot: 'position' });
      return p;
    };
    if (entry.lengthGroup && !entry.fixedR) {
      draft ??= structuredClone(model);
      for (const n of draft.nodes) if (entry.lengthGroup.includes(n.id)) n.r=param(rAt(d));
    }
    const linked = !!entry.lengthGroup || (norm(sub(d, start))>EPS && !!model.pairs?.length);
    if (!linked) {
      if (draft) writeMove(withDraft(draft, entry), entry, d, rAt(d));
      return { entry, position: positionOf(d) };
    }
    draft ??= structuredClone(model);
    const n = withDraft(draft, entry), continuity = { cache };
    let blocker, warning;
    const solve = v => {
      writeMove(n, entry, v, rAt(v));
      try { return evaluate(draft, continuity,null,prefer); }
      catch (error) { if (!['E-CONFLICT','E-SOLVE'].includes(error.code)) throw error; blocker ??= error; return null; }
    };
    let solved = solve(d);
    if (!solved) {
      // AUDIT-S3: bisect using evaluate() success as feasibility. Back off on the arc, not a chord that
      // would violate its dimensions. Preview and commit use the same solve.
      const from = sub(start, entry.center), end = sub(d, entry.center);
      let axis = entry.dof === 1 ? entry.normal : cross(from, end);
      if (norm(axis) <= EPS) axis = cross(from, I.find(v => Math.abs(dot(from, v)) < .9));
      axis = unit(axis);
      const sweep = Math.atan2(dot(axis, cross(from, end)), dot(from, end));
      const meridian = entry.dof === 1 && n.b.kind === 'dim';
      const lastA = meridian ? anglesOf(d, n.b.value)[0] : 0;
      const along = t => !t ? start : meridian
        ? direction(entry.values[1] + (lastA-entry.values[1])*t, n.b.value)
        : entry.pick(rotate(from, axis, sweep*t), start);
      let lo = 0, hi = 1;
      for (let i = 0; i < 24; i++) {
        const mid = (lo + hi) / 2;
        if (solve(along(mid))) lo = mid;
        else hi = mid;
      }
      solved = solve(along(lo));
      if (!solved) throw blocker;
      if (reportLimit) warning = withConflict(draft, blocker);
    }
    return { entry, position: solved.get(entry.n.id).p, solved, warning };
  }
  bind('edit.movePreview', 'query', (targets, to, options) => {
    try { return planMove(null, targets, to, options).position; }
    catch (error) { throw withConflict(model, error); }
  });
  command('edit.move', (draft, targets, to, options) => {
    const {entry, solved, warning} = planMove(draft, targets, to, options);
    return { data: entry.ref, solved, warning };
  });
  command('label.rename', (draft, ref, label) => {
    const entry = get(ref);
    assert(entry.n.id && selectedPoint(entry.ref) && typeof label === 'string' && label.trim(), 'E-PRECOND', { need: 'selected-point-and-label' });
    assert(!draft.nodes.some(n => n.parent === entry.n.parent && n.id !== entry.n.id && n.label === label.trim()), 'E-LABEL-DUP', { label });
    withDraft(draft, entry).label = label.trim();
    return { data: entry.ref };
  });
  actions.set('edit.relabel', actions.get('label.rename'));
  command('file.open', (_, input) => ({ document: validateDocument(input), reset: true }));
  command('file.new', () => ({ document: empty(), reset: true }));
  bind('file.save', 'query', () => serialize(model, null, 2));
  bind('model.rootFrame', 'query', () => {
    function triad(first, second) {
      if (norm(first) < EPS || norm(second) < EPS) return null;
      const x = unit(first), normal = cross(x, unit(second));
      if (norm(normal) <= EPS) return null;
      const z = unit(normal);
      return [x, cross(z, x), z];
    }
    // Node IDs are creation order, independent of dependency evaluation order.
    let first;
    for (const n of model.nodes) if (n.id) {
      const e=cache.get(n.id), parent=cache.get(n.parent);
      if (!n.parent && !first) { first=e; continue; }
      const frame=triad(n.parent ? parent.f[2] : first.f[2], e.f[2]);
      if (frame) return frame;
    }
    assert(false, 'E-DEGENERATE', { kind: 'root-pose' });
  });
  session('tool.set', value => {
    assert(['bone', 'muscle', 'draw', 'select'].includes(value), 'E-PRECOND', { need: 'tool' });
    tool = value==='bone' ? 'draw' : value;
  });
  session('settings.set', patch => {
    assert(patch && typeof patch === 'object', 'E-PRECOND', { need: 'settings' });
    const next = structuredClone(settings);
    for (const [group, values] of Object.entries(patch)) {
      assert(Object.hasOwn(next, group) && values && typeof values === 'object', 'E-PRECOND', { group });
      for (const [name, value] of Object.entries(values)) {
        assert(Object.hasOwn(next[group], name), 'E-PRECOND', { group, name });
        if (group === 'keys') assert(typeof value === 'string' && /^(?:ctrl\+)?(?:alt\+)?(?:shift\+)?(?:meta\+)?(?:[a-z0-9]|delete|f(?:[1-9]|1[0-2]))$/.test(value), 'E-RANGE', { name });
        else assert(finite(value) && value >= 1 && value <= 100, 'E-RANGE', { name });
        next[group][name] = value;
      }
    }
    const keys = Object.values(next.keys);
    assert(new Set(keys).size === keys.length, 'E-PRECOND', { need: 'distinct-keys' });
    settings = next;
  });
  session('select.set', ref => { selection = [refValue(ref)]; selectionScope = 'exact'; });
  session('select.toggle', ref => {
    const valid = refValue(ref), i = selection.findIndex(item => serialize(item) === serialize(valid));
    if (i < 0) selection.push(valid); else selection.splice(i, 1);
    selectionScope = 'exact';
  });
  session('select.clear', () => { selection = []; selectionScope = 'exact'; });
  session('select.subtree', ref => {
    const entry = get(ref);
    selection = [...cache.values()].filter(e => inside(e.ref, entry.ref)).map(e => point(e.ref));
    selectionScope = 'follow';
  });
  session('select.box', rect => {
    const { x0, y0, x1, y1 } = rect ?? {};
    assert([x0, y0, x1, y1].every(finite), 'E-RANGE', { slot: 'box' });
    selection = [...cache.values()].filter(e => {
      const [x, y] = project(e.p);
      return x >= Math.min(x0, x1) && x <= Math.max(x0, x1) && y >= Math.min(y0, y1) && y <= Math.max(y0, y1);
    }).map(e => point(e.ref));
    selectionScope = 'exact';
  });
  for (const name of Object.keys(display)) session(`display.${name}`, on => {
    assert(typeof on === 'boolean', 'E-PRECOND', { need: 'boolean' });
    display[name] = on;
    if (!on) selection = selection.filter(ref => ref.t !== (name === 'rightAngle' ? 'marker' : 'guide'));
  });
  camera('view.toBase', ref => { view = base(get(ref)); });
  camera('view.toZero', ref => {
    const entry = segment(ref);
    if (!entry.n.parent) return { info: 'I-NOOP-ROOT-SEGMENT' };
    view = zero(entry);
  });
  camera('view.orbit', d => {
    assert(finite(d?.dyaw) && finite(d?.dpitch), 'E-RANGE', { slot: 'orbit' });
    const [x, y] = view.frame;
    const yaw = v => rotate(v, y, d.dyaw);
    view = { ...view, mode: '3d', frame: view.frame.map(v => rotate(yaw(v), yaw(x), d.dpitch)) };
  });
  camera('view.pan', d => {
    assert(finite(d?.dx) && finite(d?.dy), 'E-RANGE', { slot: 'pan' });
    view = { ...view, center: onScreenPlane([viewport[0]/2 - d.dx, viewport[1]/2 - d.dy], view.center) };
  });
  camera('view.zoom', (factor, at = viewport.map(v => v/2)) => {
    assert(finite(factor) && factor > 0 && vector(at, 2), 'E-RANGE', { slot: 'zoom' });
    const next = { ...view, scale: clamp(view.scale * factor, .00001, 100000) };
    next.center = add(view.center, sub(onScreenPlane(at, view.center), onScreenPlane(at, view.center, next)));
    view = next;
  });
  camera('view.fit', () => {
    if (!cache.size) { view = front(); return; }
    const low = [Infinity, Infinity, Infinity], high = low.map(v => -v);
    for (const e of cache.values()) view.frame.forEach((axis, i) => {
      const value = dot(e.p, axis);
      low[i] = Math.min(low[i], value); high[i] = Math.max(high[i], value);
    });
    const span = sub(high, low), scale = Math.min(...viewport.map((v, i) => .75 * v / (span[i] || EPS)));
    view = { ...view, center: world(view.frame, mul(add(low, high), .5)), scale: clamp(scale, .00001, 100000) };
  });
  actions.set('draw.connect', actions.get('muscle.add'));
  actions.set('edit.disconnect', actions.get('muscle.remove'));
  unsupported('rel.equalAngle', 'coupled-angle-equation-not-implemented');
  unsupported('dim.setSibDist rel.add merge.do merge.undo fix.set fix.clear edit.reparent edit.mirror edit.rotateCopy', 'constraint-or-structure-not-implemented');
  unsupported('prompt.accept prompt.dismiss', 'suggestions-not-implemented');
  unsupported('draw.arc face.create face.auto face.select edge.split point.materialize file.export', 'future-block');

  function pruneSelection() {
    selection = selection.filter(ref => { try { refValue(ref); return true; } catch { return false; } });
  }
  function install(next, solved) {
    const previousTarget = cache.get(view.target);
    model = next; cache = solved;
    index = new Map([...cache.values()].map(e => [serialize(e.ref.path), e]));
    const target = cache.get(view.target);
    if (view.target !== null && !target) view = { ...view, mode: '3d', target: null };
    if (target && view.mode !== '3d') {
      const center = previousTarget ? add(view.center, sub(target.p, previousTarget.p)) : target.p;
      view = { ...(view.mode === 'base' ? base(target) : zero(target)), center };
    }
    pruneSelection();
  }
  function restore(from, into) {
    assert(from.length, 'E-PRECOND', { need: 'history' });
    const {next,ratio}=from.at(-1), solved=evaluate(next);
    from.pop(); into.push({next:model,ratio:1/ratio});
    const camera=view;
    install(next, solved);
    if (ratio!==1) view={...view,scale:camera.scale/ratio,center:mul(camera.center,ratio)};
  }
  bind('history.undo', 'history', () => restore(undo, redo));
  bind('history.redo', 'history', () => restore(redo, undo));

  function withConflict(document, error) {
    if (!['E-CONFLICT', 'E-CYCLE', 'E-SOLVE', 'E-LOCKED'].includes(error?.code) || error.params?.constraints) return error;
    return { code: error.code, params: describeConflict(document, error) };
  }
  function prepareModel(name, action, args) {
    const draft = structuredClone(model);
    let next = draft;
    try {
      const change = action.run(draft, ...args);
      next = change.document ?? draft;
      if (!change.reset && !change.solved && serialize(next)===serialize(model)) return {change,next:model,changed:false,solved:cache};
      let solved = change.solved ?? evaluate(next, change.reset ? null : {cache}, null, change.prefer);
      if (next.pairs?.length && !change.reset) {
        // Only independent slot values / branch seeds survive the transaction; never a pivot graph.
        for (const e of solved.values()) if (e.n.id && norm(sub(e.localFrame[2],direction(e.n.a.value,e.n.b.value)))>EPS)
          writeDirection(e.n,e.localFrame[2]);
        solved=evaluate(next);
      }
      for (const e of solved.values()) if (e.lengthGroup && e.n.r.kind==='free' && e.n.r.value!==e.values[0]) e.n.r=param(e.values[0]);
      const changed = serialize(next) !== serialize(model);
      return { change, next, changed, solved };
    } catch (error) {
      const result = withConflict(next, error);
      if (['E-CONFLICT', 'E-CYCLE', 'E-SOLVE', 'E-LOCKED'].includes(result?.code)) {
        const requested = name.startsWith('dim.') && name !== 'dim.removeAngle' && name !== 'dim.remove'
          ? { kind: name, refs: args.slice(0, -1), value: args.at(-1) } : name.startsWith('rel.') ? {kind:name,args} : null;
        const constraintEdit=requested || name==='file.open';
        const candidateState=constraintEdit && result.code==='E-CONFLICT' ? 'infeasible' : result.code==='E-SOLVE' ? 'undetermined' : null;
        throw { code: result.code, params: { ...(candidateState ? {candidateState, candidateSolution:{existence:result.code==='E-CONFLICT'?'none':'undetermined',consistency:result.code==='E-CONFLICT'?'inconsistent':'undetermined',uniqueness:'undetermined'}} : {}), ...(requested ? { requested } : {}), ...result.params, action: name } };
      }
      throw result;
    }
  }
  bind('line.info','query',refs=>{
    assert(Array.isArray(refs) && refs.length===2,'E-PRECOND',{need:'line'});
    const [a,b]=refs.map(get), bone=b.n.parent===a.n.id || a.n.parent===b.n.id;
    if (!bone) muscle(refs);
    const terms=bonePath(cache,[a.n.id,b.n.id]);
    return {kind:bone?'bone':'muscle',points:refs,vector:sub(b.p,a.p),length:norm(sub(b.p,a.p)),
      drivingConstraints:bone,expression:{operation:'sum-signed-bone-vectors',
        terms:terms.map(({id,sign})=>({line:segRef(cache.get(id)),sign}))}};
  });
  bind('model.graph','query',()=>{
    const links=model.nodes.filter(n=>n.id).map(n=>({kind:'bone',ids:[n.parent,n.id]}));
    const cycles=(model.muscles??[]).map(ids=>{
      const terms=bonePath(cache,ids).map(({id,sign})=>({line:segRef(cache.get(id)),sign}));
      links.push({kind:'muscle',ids});
      return {points:ids.map(id=>cache.get(id).ref),vector:{operation:'sum-signed-bone-vectors',terms}};
    });
    // Valid documents have one rooted bone tree. Each added chord contributes
    // exactly one independent fundamental cycle, not one geometric constraint.
    return {vertices:cache.size,edges:links.length,components:cache.size?1:0,cycleRank:cycles.length,cycles,
      links:links.map(({kind,ids})=>({kind,points:ids.map(id=>cache.get(id).ref)}))};
  });
  bind('model.definition','query',()=>definition().result);
  bind('model.diagnostics','query',()=>{
    const program=cache.sphere?.program ?? sphereProgram(model);
    return {equationScope:'world-directions-only',equations:directionEquations(model),definition:definition().result,
      solver:{domain:program?'world-dot-products':'relative-frame',complete:false,
        unresolved:program?.unresolved ?? null, blocks:program?.blocks ?? null,
        elimination:program?.plan.map(({id,rows})=>({axis:id,references:rows.map(r=>r.base)})) ?? null},
      events:journal};
  });
  bind('model.preview', 'query', (name, ...args) => {
    const action = actions.get(name);
    assert(action, 'E-NOTFOUND', { action: name });
    assert(action.type !== 'unsupported', 'E-UNSUPPORTED', { action: name, reason: action.reason });
    assert(action.type === 'model', 'E-PRECOND', { need: 'model-action', action: name });
    const { change, next, changed, solved } = prepareModel(name, action, args);
    const moved = [...solved.values()].flatMap(e => {
      const old = cache.get(e.n.id);
      return old && serialize(old.ref) === serialize(e.ref) && norm(sub(e.p, old.p)) > EPS ? [{ref:e.ref, from:old.p, to:e.p}] : [];
    });
    return { data: change.data ?? null, changed: changed || !!change.reset, moved, nodeCount: next.nodes.length, definition:definition(next,solved).result,
      ...(change.warning ? { warning: change.warning } : {}) };
  });
  function run(name, ...args) {
    let result;
    try {
      const action = actions.get(name);
      assert(action, 'E-NOTFOUND', { action: name });
      assert(action.type !== 'unsupported', 'E-UNSUPPORTED', { action: name, reason: action.reason });
      let data, info, warning, effects = [action.type];
      if (action.type === 'model') {
        const { change, next, changed, solved } = prepareModel(name, action, args);
        ({ data, info, warning } = change);
        effects = [];
        if (changed || change.reset) {
          if (changed) { undo.push({next:model,ratio:1/(change.calibration ?? 1)}); redo.length = 0; }
          if (change.reset) { selection = []; selectionScope = 'exact'; view = front(); tool = 'draw'; }
          install(next, solved);
          if (change.nextView) view = change.nextView;
          effects = ['model', 'cache'];
          if (change.reset && cache.size) actions.get('view.fit').run();
        }
      } else if (action.type === 'query') { data = action.run(...args); effects = []; }
      else {
        const outcome = action.run(...args);
        info = outcome?.info;
        if (action.type === 'history') effects = ['model', 'cache'];
        if (action.type === 'view' && selection.some(ref => ref.t === 'guide')) {
          pruneSelection(); effects.push('session');
        }
      }
      result = { ok: true, data: structuredClone(data ?? null), effects, ...(info ? { info } : {}),
        ...(warning ? { warning: structuredClone(warning) } : {}) };
    } catch (error) {
      if (!error?.code) console.error(error);
      let params;
      try { params = structuredClone({ action: name, ...error?.params }); }
      catch { params = { reason: 'non-serializable-parameters' }; }
      result = { ok: false, code: error?.code ?? 'E-INTERNAL', params };
    }
    if (actions.get(name)?.type!=='query' || !result.ok) {
      // Retain actions and structured failures, not full successful model exports.
      let input; try { input=structuredClone(name==='file.open'?['<document>']:args); } catch { input=['<unserializable>']; }
      journal.push({sequence:++sequence,action:name,args:input,ok:result.ok,...(!result.ok?{code:result.code,params:structuredClone(result.params)}:{})});
      if (journal.length>64) journal.shift();
    }
    if (result.effects?.length) for (const listener of listeners) listener(result.effects);
    return result;
  }
  function snapshot() {
    const {result,poses}=definition();
    const relations=[], owned=new Map();
    const angleRelation=(lines,value,worldAngle,kind)=>{
      const type=pole(worldAngle)?'parallel':worldAngle===PI/2?'perpendicular':'angle';
      relations.push({kind,type,lines,value,...(type==='parallel'?{side:worldAngle===0?'same':'opposite'}:{}),
        remove:{action:'dim.removeAngle',args:lines}});
    };
    for (const e of cache.values()) if (e.n.parent && e.n.a.kind==='dim')
      angleRelation([segRef(cache.get(e.n.parent)),segRef(e)],PI-e.values[1],e.values[1],'fold');
    for (const r of model.pairs ?? []) {
      const [a,b]=r.lines.map(id=>cache.get(id)), lines=[segRef(a),segRef(b)];
      angleRelation(lines,r.angle,r.angle,a.n.parent===b.n.parent?'sibling':'space');
      if (!owned.has(a.n.id)) owned.set(a.n.id,[]);
      owned.get(a.n.id).push({ref:lines[1],value:r.angle}); // legacy snapshot view
    }
    const points = [...cache.values()].map(e => ({ ref: e.ref, label: e.n.label, position: e.p, frame: e.f,
      parent: e.n.parent === null ? null : cache.get(e.n.parent).ref,
      params: e.n.id ? Object.fromEntries(slots.map((slot, i) => [slot, param(e.values[i],
        e.n[slot].kind==='free' && (i ? e.related ?? e.rels.length : e.fixedR) ? 'derived' : e.n[slot].kind)])) : null,
      angles: owned.get(e.n.id) ?? [],
      equalLengths: e.lengthGroup?.filter(id=>id!==e.n.id).map(id=>segRef(cache.get(id))) ?? [],
      freedom: e.n.id ? { direction: e.localDof ?? e.dof, length: !e.fixedR } : null, fixed: poses.get(e.n.id).fixed || result.mobility==='full', worldFixed:poses.get(e.n.id).fixed, frameFixed:poses.get(e.n.id).frame,
      marker: display.rightAngle && rightAngle(e.n) ? marker(e) : null }));
    const muscles=(model.muscles??[]).map(ids=>({refs:ids.map(id=>cache.get(id).ref),length:norm(sub(cache.get(ids[0]).p,cache.get(ids[1]).p))}));
    return structuredClone({ points, relations, muscles, definition:result, baseLength: cache.get(1)?.n.r.kind === 'dim' ? cache.get(1).n.r.value : null,
      view: { ...view, target: cache.get(view.target)?.ref ?? null }, display, selection, selectionScope, tool, settings,
      history: { undo: undo.length, redo: redo.length }, viewport });
  }
  const api = Object.freeze({ run, snapshot, actions: () => Object.fromEntries([...actions].map(([name, {type, reason}]) => [name, { type, ...(reason ? { reason } : {}) }])) });
  return { api, subscribe: listener => listeners.add(listener), resize: size => { viewport = size; }, project };
}