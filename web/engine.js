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
// Agent API contract: see the header comment in the generated HTML (web/shell.html).
// Native flow: agent.describe() -> agent.inspect() -> agent.preview(steps) -> agent.apply(steps,{ifRevision}) -> agent.inspect().
// Compact observations/receipts by default; detail:'full' explicitly requests debug state. No mouse simulation.
// Relative geometry and the shared action registry. Frames use column vectors.
const PI = Math.PI, TAU = 2 * PI, EPS = 1e-12, ANGLE = 1e-11;
// Literal identities are shared by construction, equations and normal forms.
// No tolerance snapping: a nearby angle is still evaluated as that nearby angle.
const cosine = angle => {
  const a=Math.abs(angle);
  return a===0 || a===TAU ? 1 : a===PI ? -1 : a===PI/2 || a===3*PI/2 ? 0 :
    a===PI/3 ? .5 : a===2*PI/3 || a===PI-PI/3 ? -.5 : Math.cos(angle);
};
// Only exact round-trips carry a declared microdegree. A fold and a
// directed pair must retain the same grid label across complementation.
const HALF_TURN=180e6;
const tickAngle=t=>t/1e6*PI/180;
const angleTicks=a=>{const t=Math.round(a/PI*HALF_TURN);return tickAngle(t)===a || a===PI-PI/3?t:undefined;};
const supplement=a=>{
  const t=angleTicks(a);
  return t===undefined ? PI-a : tickAngle(HALF_TURN-t);
};
const sine = a => a===0 || Math.abs(a)===PI || Math.abs(a)===TAU ? 0 :
  Math.abs(a)===PI/2 ? Math.sign(a) : Math.abs(a)===3*PI/2 ? -Math.sign(a) : Math.sin(a);
const X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1], O = [0, 0, 0], I = [X, Y, Z];
const add = (a, b) => a.map((v, i) => v + b[i]);
const sub = (a, b) => a.map((v, i) => v - b[i]);
const mul = (a, s) => a.map(v => v * s);
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const cross = ([x, y, z], [a, b, c]) => [y*c-z*b, z*a-x*c, x*b-y*a];
const norm = a => Math.hypot(...a);
const positionChanged = (a,b) => a.some((v,i)=>v!==b[i]);
const unit = a => mul(a, 1 / norm(a));
const world = (f, v) => add(add(mul(f[0], v[0]), mul(f[1], v[1])), mul(f[2], v[2]));
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const wrap = v => v < 0 ? (v % TAU + TAU) % TAU : v % TAU || 0;
const rotate = (v, axis, a) => add(add(mul(v, cosine(a)), mul(cross(axis, v), sine(a))), mul(axis, dot(axis, v) * (1 - cosine(a))));
const slots = ['r', 'a', 'b'];
const finite = Number.isFinite;
const vector = (v, size) => Array.isArray(v) && v.length === size && v.every(finite);
const assert = (condition, code, params = {}) => { if (!condition) throw { code, params }; };
const serialize = JSON.stringify;
const failure = (error, context = {}) => {
  let params;
  try { params = structuredClone({...context,...error?.params}); }
  catch { params = {reason:'non-serializable-parameters'}; }
  return {ok:false,code:error?.code ?? 'E-INTERNAL',params};
};
const point = ref => ({ t: 'point', ref });
const inside = (ref, branch) => branch.path.every((part, i) => ref.path[i] === part);
const selectionRoots = items => items.filter(item => !items.some(other => other !== item && inside(item.ref, other.ref)));
const guide = ref => ({ t: 'guide', ref });
const controls = () => ({ keys: { draw: 'l', muscle: 'm', select: 'v', fit: 'f', remove: 'delete', undo: 'ctrl+z', redo: 'ctrl+y' },
  hit: { point: 7, touch: 14, segment: 6, marker: 5, drag: 4 } });
const root = () => ({ id: 0, parent: null, name: 'O', label: 'O', issued: 0 });
const FORMAT = 'Poge3D.skeleton/5', V4 = 'Poge3D.skeleton/4', V3 = 'Poge3D.skeleton/3', V2 = 'Poge3D.skeleton/2', LEGACY = 'Poge3D.skeleton/1';
const AGENT_PROTOCOL = 'Poge3D.agent/2';
const empty = () => ({ format: FORMAT, nextId: 1, nodes: [] });
const front = () => ({ mode: '3d', frame: [X, Z, mul(Y, -1)], center: O, scale: 4, target: null });
const param = (value, kind = 'free') => ({ kind, value });

function relative(frame, a, b) {
  const c = cosine(a), s = sine(a), cb = cosine(b), sb = sine(b);
  return [[cb*c, sb*c, -s], [-sb, cb, 0], [cb*s, sb*s, c]].map(v => world(frame, v));
}

function inverse(parent, p, previousB = 0) {
  assert(vector(p, 3), 'E-RANGE', { slot: 'end' });
  const [x, y, z] = parent.f.map(axis => dot(axis, sub(p, parent.p)));
  const r = Math.hypot(x, y, z);
  assert(finite(r) && r >= EPS, 'E-RANGE', { slot: 'r' });
  return [r, ...anglesOf([x,y,z], previousB)];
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
// A chart pole has no transverse component, not merely a small one.
// Absolute geometric tolerances must not rotate a representable direction.
const azimuth = (x, y, fallback) => x===0 && y===0 ? fallback : wrap(Math.atan2(y, x));
const anglesOf = ([x, y, z], b) => [Math.atan2(Math.hypot(x, y), z), azimuth(x, y, b)];
const siblingAngle = (u, v) => Math.atan2(norm(cross(u, v)), dot(u, v));
const local = (f, v) => f.map(axis => dot(axis, v));
const TOL = 2e-9;

// Polar interval of unit directions at angle gamma to a direction at polar a.
function polarRange(a, gamma) {
  const z = cosine(a) * cosine(gamma), dz = sine(a) * sine(gamma);
  return [Math.acos(clamp(z + dz, -1, 1)), Math.acos(clamp(z - dz, -1, 1))];
}

// All directional equations are in the common parent's frame. Intersect
// the unit sphere with the affine planes, leaving a sphere, circle, or point(s).
function angularSpace(n, rows, frames, uncertain, hemisphere = null, metric = null) {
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
  for (const [i, {angle, arm, value}] of rows.entries()) {
    if(metric && !metric.pivots.includes(i)){dependentRows.push(i);continue;}
    const axis = frames[i][2], target = value??cosine(angle);
    if (!arm) {
      if (!plane(axis,target,sine(angle))) dependentRows.push(i);
      continue;
    }
    // Rz(b)Ry(a) carries the entire locked arm. With one angle fixed the dot
    // product is a single sinusoid in the other: another plane on the same sphere.
    const [x,y,z] = arm, [tx,ty,tz] = axis;
    if (n.b.kind==='dim') {
      const c=cosine(n.b.value), s=sine(n.b.value), h=tx*c+ty*s, B=h*z-tz*x;
      plane([B*c,B*s,h*x+tz*z],target-y*(-tx*s+ty*c));
    } else {
      assert(n.a.kind==='dim' && sine(n.a.value)>EPS,'E-SOLVE',{node:n.id,reason:'rigid-arm-chart',related:rows[i].lines});
      const c=cosine(n.a.value), s=sine(n.a.value), h=c*x+s*z;
      plane([tx*h+ty*y,ty*h-tx*y,0],s*(target-tz*(c*z-s*x)));
    }
  }
  if (n.a.kind === 'dim') plane(Z, cosine(n.a.value), sine(n.a.value));
  if (n.b.kind === 'dim') {
    const b = n.b.value;
    forward = [cosine(b), sine(b), 0];
    plane(cross(Z, forward), 0);
  }
  conflict(normals.length < 3 || Math.abs(norm(center)-1) <= TOL, 'no-unit-direction', { residual: Math.abs(norm(center)-1) });
  if(metric)radius=Math.sqrt(Number(metric.residual[0])/Number(metric.residual[1]));
  const isolated = metric ? metric.residual[0]===0n : radius <= EPS || normals.length === 3;
  const flatten = v => normals.reduce((out, u) => sub(out, mul(u, dot(u, out))), v);
  const pick = (hint, fallback) => {
    if (isolated) {
      conflict(!forward || dot(center, forward) >= -TOL, 'opposite-zero-ray');
      return unit(center);
    }
    // Two planes leave a one-dimensional nullspace. Use its cross product
    // directly: normalizing a nearly-zero projected hint amplifies cancellation.
    let tangent = normals.length===2 ? cross(...normals) : flatten(hint);
    if(normals.length===2) {
      const side=dot(tangent,hint),preferred=Math.abs(side)>=EPS?side:dot(tangent,fallback);
      if(preferred<0)tangent=mul(tangent,-1);
    } else if (norm(tangent) < EPS) tangent = flatten(fallback);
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
  let branches=isolated?1:normals.length===2?2:null;
  if (branches===2 && forward) {
    const delta=mul(unit(cross(...normals)),radius);
    branches=Number(dot(add(center,delta),forward)>=-TOL)+Number(dot(sub(center,delta),forward)>=-TOL);
    conflict(branches>0,'opposite-zero-ray');
  }
  return { pick, center, normal: normals[0], dof: isolated ? 0 : Math.max(0, 2 - normals.length), branches, dependentRows };
}

const phaseDirection = (basis, phase) => world(basis, [cosine(phase), sine(phase), 0]);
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

// Equality is a signed quotient of angle quantities, not a list of copied values.
// sign=-1 means supplementary direction angles (mother/child labels use pi-a).
const angleKey = lines => pairIds(...lines).join(':');
function setAngleGroups(doc, groups) {
  const graph=new Map(), terms=new Map(), zeros=new Set();
  const put=t=>{const k=angleKey(t.lines);terms.set(k,{lines:pairIds(...t.lines)});if(!graph.has(k))graph.set(k,[]);return k;};
  for(const g of groups) {
    const first=g.terms[0]; if(!first) continue;
    const a=put(first); if(g.zero) zeros.add(a);
    for(const t of g.terms.slice(1)) {
      const b=put(t), sign=first.sign*t.sign;
      graph.get(a).push({key:b,sign});graph.get(b).push({key:a,sign});
    }
  }
  const seen=new Map(), result=[];
  for(const start of [...terms.keys()].sort((a,b)=>orderPairs(terms.get(a),terms.get(b)))) if(!seen.has(start)) {
    const keys=[start]; seen.set(start,1); let zero=false;
    for(const a of keys) {
      zero ||= zeros.has(a);
      for(const {key:b,sign} of graph.get(a)) {
        const value=seen.get(a)*sign;
        if(!seen.has(b)) {seen.set(b,value);keys.push(b);}
        else if(seen.get(b)!==value) zero=true; // q=-q fixes the cosine to zero.
      }
    }
    const entries=keys.map(k=>({...terms.get(k),sign:seen.get(k)})).sort(orderPairs);
    const reference=groups.findLast(g=>g.reference && keys.includes(angleKey(g.reference)))?.reference;
    if(entries.length>1 || zero) result.push({terms:entries,...(zero?{zero:true}:{}),...(reference?{reference}:{})});
  }
  if(result.length) doc.equalAngles=result; else delete doc.equalAngles;
}

// A complete signed block has unit Gram I+qS. Switching rows and columns
// does not change its spectrum. This certificate uses only the relation graph.
function completeAngleDomain(ids,graph) {
  const [a,b,c]=ids, n=ids.length, edge=(i,j)=>graph.get(i).get(j);
  const sign=edge(a,b)*edge(a,c)*edge(b,c);
  if(ids.every(i=>i===a || [...graph.get(i)].every(([j,s])=>j===a || s===sign*edge(a,i)*edge(a,j)))) {
    // Switched S=sign*(J-I). Only q=sign or q=-sign/(n-1) can lower rank.
    return n===4?[sign,-sign/(n-1)]:[sign];
  }
  // A nonuniform triangle product forces a mixed four-clique somewhere,
  // with spectral endpoints ±1/sqrt(5). For integer S, the conjugate pair
  // ±sqrt(5) must each occur at least n-3 times: n <= 6.
  if(n>6) return [];
  if(n>4) {
    // At n=5 or 6 the remaining spectrum is zero (trace S=0). Conversely,
    // S^3=5S and trace S²=n(n-1) force exactly the required multiplicities.
    const S=ids.map(i=>ids.map(j=>edge(i,j)??0));
    const product=(A,B)=>A.map(row=>ids.map((_,j)=>row.reduce((sum,x,k)=>sum+x*B[k][j],0)));
    if(!product(product(S,S),S).every((row,i)=>row.every((x,j)=>x===5*S[i][j]))) return [];
  }
  return [-1/Math.sqrt(5),1/Math.sqrt(5)];
}

function sharedAngleDomain(group,axes) {
  const graph=new Map();
  let boundary=null, low=-1, high=1;
  const intersect=values=>{boundary=boundary===null?values:boundary.filter(q=>values.includes(q));};
  for(const {lines,sign} of group.terms) {
    const [u,v]=lines.map(id=>axes?.get(id)??{axis:id,sign:1});
    const a=u.axis,b=v.axis,s=sign*u.sign*v.sign;
    // Quotient fixed parallel/antiparallel directions BEFORE choosing q.
    // A self-edge fixes a pole; opposite signs on one edge force q=0.
    if(a===b) {intersect([s]);continue;}
    if(!graph.has(a)) graph.set(a,new Map());
    if(!graph.has(b)) graph.set(b,new Map());
    if(graph.get(a).has(b) && graph.get(a).get(b)!==s) intersect([0]);
    graph.get(a).set(b,s); graph.get(b).set(a,s);
  }
  const remaining=new Set(graph.keys()), edge=(a,b)=>graph.get(a).get(b);
  while(remaining.size) {
    const component=new Set([remaining.values().next().value]);
    for(const a of component) {
      remaining.delete(a);
      for(const b of graph.get(a).keys()) component.add(b);
    }
    if(component.size>=4 && [...component].every(id=>graph.get(id).size===component.size-1)) {
      intersect(completeAngleDomain([...component],graph)); continue;
    }
    // In a partial block, clique bounds are necessary, not a completion proof.
    for(const a of component) {
      const links=graph.get(a);
      for(const [b,ab] of links) if(a<b) for(const [c,ac] of links) if(b<c && edge(b,c)) {
        const abc=ab*ac*edge(b,c);
        if(abc===1) low=-.5; else high=.5;
        for(const [d,ad] of links) if(c<d && edge(b,d) && edge(c,d)) {
          const abd=ab*ad*edge(b,d), acd=ac*ad*edge(c,d);
          intersect(abc===abd && abd===acd?[abc,-abc/3]:[-1/Math.sqrt(5),1/Math.sqrt(5)]);
        }
      }
    }
  }
  return {low,high,boundary:boundary?.filter(q=>q>=low && q<=high)??null};
}

// One compiler feeds reconstruction, definition and diagnostics. Derived angular
// targets are an evaluation of expressions, NEVER dimensions written to the file.
function inputFrames(doc) {
  const frames=new Map([[0,doc.seedFrame ?? I]]);
  for(const n of doc.nodes) if(n.id) frames.set(n.id,relative(frames.get(n.parent),n.a.value,n.b.value));
  return frames;
}
const chordCos=(a,b,d)=>clamp((a*a+b*b-d*d)/(2*a*b),-1,1);
function compileConstraints(doc, lengths=lengthGroups(doc,new Map(doc.nodes.map(n=>[n.id,n]))), targets, angleReference) {
  const nodes=new Map(doc.nodes.map(n=>[n.id,n])), rows=new Map(), freeAngles=[], finiteAngles=new Set(), redundant=[], couplings=[];
  redundant.push(...(lengths.radial?.redundant??[]));
  const length=id=>id===0?1:lengths.get(id)?.value ?? (targets && nodes.get(id).r.kind==='free'?
    norm(sub(targets.get(id),targets.get(nodes.get(id).parent)??O)):nodes.get(id).r.value);
  const fixedLength=id=>id===0 || (lengths.get(id)?.fixed ?? nodes.get(id).r.kind==='dim');
  const put=(lines,angle,source,provisional=false)=>{
    const key=angleKey(lines), old=rows.get(key);
    assert(!old || Math.abs(old.angle-angle)<=TOL, old?.provisional || provisional?'E-SOLVE':'E-CONFLICT',
      {reason:old?.provisional || provisional?'coupled-length-angle-block':'inconsistent-equations',related:lines,sources:[old?.source,source],required:angle,available:old?.angle});
    // Two defining equations collapsing to one angular target can still
    // constrain free radial quantities. Never discard that remaining equation.
    if(old && source==='sibling-distance' && (old.provisional || provisional))
      couplings.push({reason:'coupled-length-angle-block',lines:pairIds(...lines)});
    if(old && source==='sibling-distance' && !old.provisional && !provisional)
      redundant.push({reason:'distance-implied-by-lengths-and-angle',lines:pairIds(...lines),excess:1});
    if(!old) rows.set(key,{lines:pairIds(...lines),angle,source,provisional,...(source.startsWith('endpoint-')?{derived:true}:{})});
  };
  for(const row of directionEquations(doc)) put(row.lines,row.angle,'angle');
  const endpointRows=[];
  for(const row of doc.distances ?? []) {
    const {points,value}=row;
    if(lengths.radial?.covered.has(angleKey(points))) continue;
    if(!points.every(id=>id && nodes.get(id).parent===nodes.get(points[0]).parent)) {endpointRows.push(row);continue;}
    const [a,b]=points.map(length), lo=Math.abs(a-b), hi=a+b, provisional=!points.every(fixedLength);
    assert(value>=lo-TOL && value<=hi+TOL,provisional?'E-SOLVE':'E-CONFLICT',
      {reason:provisional?'coupled-length-distance-block':'triangle-inequality',related:points,required:value,range:[lo,hi]});
    put(points,Math.acos(chordCos(a,b,value)),'sibling-distance',provisional);
  }
  function addDirections(entries,source) {
    for(const [key,q] of entries) {
      const [,a,b]=key.split(':').map(Number);if(a===b || rows.has(angleKey([a,b])))continue;
      const value=Number(q[0])/Number(q[1]);if(!finite(value) || value< -1 || value>1)continue;
      const angle=Math.acos(value);if(pole(angle) && q[0]!==q[1] && q[0]!==-q[1])continue;
      rows.set(angleKey([a,b]),{lines:pairIds(a,b),angle,value,source,derived:true,provisional:false});
    }
  }
  if(lengths.radial)addDirections(lengths.radial.sectionAngles,'endpoint-section');
  const frames=doc.equalAngles?.length?inputFrames(doc):null;
  const fixedAxes=()=>{
    const poles=[...rows.values()].filter(r=>!r.provisional && r.source!=='equal-angle' && pole(r.angle));
    return poles.length?directionRelations(nodes.keys(),poles).signed:null;
  };
  const inputAxes=doc.equalAngles?.length?fixedAxes():null;
  const selectGroupValue=(group, derived=false)=>{
    const pins=group.terms.flatMap(t=>{
      const row=rows.get(angleKey(t.lines));return row?[{...row,value:t.sign===1?row.angle:supplement(row.angle)}]:[];
    });
    // With k independently fixed angle quantities, k-1 equality rows
    // follow from their values. A signed odd cycle adds q=0 as one more row.
    // Free/provisional targets are witnesses, never redundancy certificates.
    if(pins.length>1 && pins.some(p=>p.provisional))
      couplings.push({reason:'coupled-length-angle-block',lines:group.terms.flatMap(t=>t.lines)});
    const fixed=pins.filter(p=>!p.provisional);
    // A chord evaluated from its own projected radius is a valid target,
    // not independent evidence that its angle equality was redundant.
    const independent=fixed.filter(p=>!p.derived && (p.source!=='sibling-distance' || !p.lines.some(i=>lengths.radial?.sectionDriven.has(i))));
    const excess=Math.max(0,independent.length-1+(group.zero?1:0));
    if(excess && !derived) redundant.push({reason:'equal-angle-fixed-values',lines:group.terms.flatMap(t=>t.lines),excess});
    const reference=angleReference && group.terms.find(t=>angleKey(t.lines)===angleKey(angleReference.lines));
    const signedAngle=(angle,sign)=>sign===1?angle:supplement(angle);
    const first=group.terms.find(t=>group.reference && angleKey(t.lines)===angleKey(group.reference))??group.terms[0];
    const preferred=signedAngle(siblingAngle(...first.lines.map(id=>frames.get(id)[2])),first.sign);
    const hard=group.zero?PI/2:fixed[0]?.value;
    const value=hard ?? pins[0]?.value ?? preferred;
    const {boundary:domain,low,high}=sharedAngleDomain(group,derived?fixedAxes():inputAxes), isFree=hard===undefined && !pins.length;
    if(!derived && reference && hard===undefined && !domain)
      assert(!pins.some(p=>p.provisional) || Math.abs(value-preferred)<=TOL,'E-SOLVE',{reason:'coupled-length-angle-block',related:group.terms.flatMap(t=>t.lines),required:preferred,available:value});
    let coefficient;
    if(domain!==null) {
      const related=[...new Set(group.terms.flatMap(t=>t.lines))];
      assert(domain.length,'E-CONFLICT',{reason:'shared-angle-incompatible-closures',related});
      const allowed=domain.map(q=>signedAngle(Math.acos(q),reference?.sign??1));
      coefficient=domain.find(q=>Math.abs(Math.acos(q)-value)<=TOL);
      // A free reference at a pole is not permission to collapse other bones.
      if(isFree && Math.abs(coefficient)===1 && !group.terms.every(t=>
        Math.abs(siblingAngle(...t.lines.map(id=>frames.get(id)[2]))-Math.acos(t.sign*coefficient))<=TOL)) coefficient=undefined;
      if(coefficient===undefined) {
        assert(isFree,hard===undefined?'E-SOLVE':'E-CONFLICT',{reason:'shared-angle-closure-target',related,allowed});
        const spatial=domain.filter(q=>Math.abs(q)<1);
        assert(spatial.length,'E-SOLVE',{reason:'shared-angle-collapse-required',related,allowed});
        coefficient=spatial.reduce((a,b)=>Math.abs(Math.acos(a)-value)<=Math.abs(Math.acos(b)-value)?a:b);
      }
      if(isFree && domain.length>1) finiteAngles.add(group);
    } else if(value<Math.acos(high)-TOL || value>Math.acos(low)+TOL) {
      assert(isFree,hard===undefined?'E-SOLVE':'E-CONFLICT',
        {reason:'shared-angle-closure-target',related:group.terms.flatMap(t=>t.lines)});
      coefficient=clamp(cosine(value),low,high);
    }
    for(const t of group.terms) {
      const angle=coefficient===undefined?signedAngle(value,t.sign):Math.acos(t.sign*coefficient);
      const key=angleKey(t.lines);
      put(t.lines,angle,'equal-angle',hard===undefined && pins.some(p=>p.provisional));
      if(coefficient!==undefined && rows.get(key).source==='equal-angle') rows.get(key).value=t.sign*coefficient;
    }
    if(isFree && domain?.length!==1) freeAngles.push(group);
  };
  for(const group of doc.equalAngles??[]) selectGroupValue(group);
  // General endpoint equations live in the same bone-vector Gram coordinates.
  // Exact affine elimination extracts fixed dot products jointly, never tests
  // candidate poses or counts cycle edges as independent constraints.
  if(endpointRows.length) {
    const floating=new Set(freeAngles.flatMap(g=>g.terms.map(t=>angleKey(t.lines))));
    const fixedRows=[...rows.values()].filter(r=>!floating.has(angleKey(r.lines)));
    const base=[{terms:[[gramKey(0,0),1]],value:1}], pending=[], paths=new Map(), boundaries=new Map();
    const metric=radialMetric(lengths), {square,weight,ratio}=metric, owner=id=>lengths.get(id)?.group?.[0]??id;
    // A measured radius or acos of a chord is not a rational Gram coefficient.
    const addDot=(lines,cos)=>{
      const equation=directionGram(lines,cos,metric,owner);
      if(equation)base.push(equation);
    };
    for(const n of doc.nodes) if(n.id && square(n.id))
      base.push({terms:[[gramKey(n.id,n.id),1]],value:square(n.id)});
    for(const group of doc.equalLengths??[])for(const id of group.slice(1))
      base.push({terms:[[gramKey(group[0],group[0]),1],[gramKey(id,id),-1]],value:0});
    for(const {points,value} of doc.distances??[]) if(rows.get(angleKey(points))?.source==='sibling-distance' && points.every(square))
      base.push({terms:distanceGram(pathBetween(id=>nodes.get(id),points)),value:qSquare(value)});
    for(const row of fixedRows) if(row.source==='angle')addDot(row.lines,cosine(row.angle));
    for(const group of doc.equalAngles??[]) {
      const first=group.terms.find(t=>t.lines.every(square));
      if(group.zero) for(const t of group.terms) addDot(t.lines,0);
      else if(first) for(const t of group.terms) if(t!==first) {
        const q=ratio(t.lines,first.lines);
        if(q)base.push({terms:[[gramKey(...t.lines),1],[gramKey(...first.lines),qMul(q,rational(-t.sign*first.sign))]],value:0});
      }
    }
    const gramIds=doc.nodes.map(n=>n.id);
    const frameDots=new Map(frameRelations(doc).map(r=>[gramKey(...r.lines),r.value]));
    const anchorKeys=new Set();
    for(const row of endpointRows) {
      const path=pathBetween(id=>nodes.get(id),row.points);paths.set(row,path);
      if(path.every(t=>fixedLength(t.id))) {
        const radii=path.map(t=>length(t.id)), total=radii.reduce((a,b)=>a+b,0), low=Math.max(0,2*radii.reduce((a,b)=>Math.max(a,b),0)-total);
        assert(row.value>=low-TOL*Math.max(1,total) && row.value<=total+TOL*Math.max(1,total),
          'E-CONFLICT',{reason:'path-length-bounds',related:row.points,required:row.value,range:[low,total]});
        const boundary=pathBoundary(path,id=>qRoot(square(id)),row.value);
        if(boundary)boundaries.set(row,boundary);
      }
      const terms=distanceGram(path);pending.push({terms,value:qSquare(row.value)});
      for(const [key] of terms) {
        const [,a,b]=key.split(':').map(Number);
        if(a===b || !frameDots.has(key) || anchorKeys.has(key)) continue;
        anchorKeys.add(key);addDot([a,b],frameDots.get(key));
      }
    }
    const identities=radialConsequences(lengths.radial,gramIds);
    const baseReduced=gramReduce(base,gramIds), basis=baseReduced.rows.slice(0,baseReduced.rank).map(r=>new Map([...r].filter(([k,v])=>k && v[0])));
    // A tensor consequence can use the very endpoint we are checking.
    // Use it for elimination, not as an independently driven equation.
    const reduced=gramReduce([...base,...identities,...pending],gramIds), representedBase=[...base,...baseReduced.consequences];
    for(const row of reduced.rows.slice(0,reduced.rank)) {
      const equation=[...row].filter(([key,v])=>key && v[0]);if(equation.length>2)continue;
      const terms=equation.map(([key,v])=>[...key.slice(2).split(':').map(Number),v]);
      const cross=terms.find(([a,b])=>a!==b);if(!cross)continue;
      const [a,b,coefficient]=cross,keyAngle=angleKey([a,b]),rhs=row.get('');
      if(rows.has(keyAngle) && !floating.has(keyAngle))continue;
      let dot,q;
      if(terms.length===1) {
        const w=weight([a,b]);if(rhs[0] && !w)continue;
        dot=qDiv(rhs,coefficient);q=w?qDiv(qSquare(dot),w):rational(0);
      } else {
        // On one positive radius class a cross term divided by its
        // diagonal is already a cosine, even with no observed radius.
        const [i,j,scale]=terms.find(t=>t!==cross);
        if(rhs[0] || i!==j || owner(i)!==owner(a) || owner(i)!==owner(b))continue;
        dot=qDiv(qNeg(scale),coefficient);q=qSquare(dot);
      }
      if(!extendAffineBasis(basis,equation) && !floating.has(keyAngle))continue;
      const value=(dot[0]<0n?-1:1)*Math.sqrt(Number(q[0])/Number(q[1]));
      assert(finite(value),'E-SOLVE',{reason:'gram-coefficient-range',related:[a,b]});
      assert(value>=-1-TOL && value<=1+TOL,'E-CONFLICT',{reason:'gram-dot-outside-unit-interval',related:[a,b],value});
      const angle=Math.acos(clamp(value,-1,1));
      assert(!pole(angle) || q[0]===q[1],'E-SOLVE',
        {reason:'unresolved-gram-pole',related:[a,b]});
      if(floating.has(keyAngle)) rows.delete(keyAngle);
      put([a,b],angle,'endpoint-distance');rows.get(keyAngle).value=value;
      representedBase.push({terms:equation,value:rhs});
    }
    const affinePending=affineReduce([...base,...baseReduced.consequences,...pending]);
    // Derived section pins can depend on these endpoint inputs.
    const excess=lengths.radial?.sectionDriven.size?0:pending.length-(affinePending.rank-baseReduced.rank);
    if(excess>0) redundant.push({reason:'dependent-endpoint-distance',lines:endpointRows.flatMap(r=>r.points),excess});
    // Only actual angular targets, not arbitrary tensor consequences,
    // participate in the check that every endpoint will be reconstructed.
    for(const {source,lines} of fixedRows)if(source==='endpoint-section') {
      const equation=directionGram(lines,lengths.radial.sectionAngles.get(gramKey(...lines)),metric,owner);
      if(equation)representedBase.push(equation);
    }
    const representedSpace=gramReduce(representedBase,gramIds);
    for(const row of endpointRows) {
      const path=paths.get(row);
      const represented=affineDetermines(representedSpace,{terms:distanceGram(path),value:qSquare(row.value)});
      if(!represented && !boundaries.has(row)) couplings.push({reason:'unreduced-endpoint-distance-block',lines:path.map(t=>t.id),points:row.points});
    }
    // One boundary input can imply many parallel rows. Count dependent INPUTS,
    // not cycles made solely by their consequences. Larger paths precede their
    // subpaths so an entailed endpoint dimension has one source-level report.
    const boundaryForest=components();
    for(const row of fixedRows) if(pole(row.angle)) boundaryForest.join(...row.lines);
    let dependent=0;
    for(const boundary of [...boundaries.values()].sort((a,b)=>b.length-a.length)) {
      let extendsGraph=false;
      for(const row of boundary) extendsGraph=boundaryForest.join(...row.lines) || extendsGraph;
      if(!extendsGraph) dependent++;
      for(const row of boundary) {
        const key=angleKey(row.lines);
        if(floating.has(key) && rows.get(key)?.source==='equal-angle') rows.delete(key);
        put(row.lines,row.angle,'endpoint-boundary');
      }
    }
    // One proved member fixes the shared scalar, including members whose
    // radii were not available to the endpoint Gram equations.
    for(let i=freeAngles.length-1;i>=0;i--) {
      const group=freeAngles[i];
      if(!group.terms.some(t=>rows.get(angleKey(t.lines))?.source!=='equal-angle')) continue;
      for(const t of group.terms) {
        const key=angleKey(t.lines);
        if(rows.get(key)?.source==='equal-angle') rows.delete(key);
      }
      freeAngles.splice(i,1);finiteAngles.delete(group);selectGroupValue(group,true);
    }
    if(!lengths.radial?.sectionDriven.size && dependent>excess) redundant.push({reason:'dependent-endpoint-distance',
      lines:[...boundaries.keys()].flatMap(r=>r.points),excess:dependent-excess});
  }
  // Direction identities do not require fixed radii. Use unit-vector Gram
  // coordinates here; raw bone-vector normal forms use the SAME gramReduce.
  const floating=new Set(freeAngles.flatMap(g=>g.terms.map(t=>angleKey(t.lines))));
  const fixedRows=[...rows.values()].filter(r=>!r.provisional && !floating.has(angleKey(r.lines)));
  if(fixedRows.length) {
    const ids=doc.nodes.map(n=>n.id),equations=ids.map(id=>({terms:[[gramKey(id,id),1]],value:1}));
    for(const row of fixedRows)equations.push({terms:[[gramKey(...row.lines),1]],value:row.value??cosine(row.angle)});
    addDirections(fixedGramEntries(gramReduce(equations,ids)),'gram-span');
  }
  // For fixed radii a distance supplies an angle. It stays a free radial
  // product only if these angles lift along strict bridges (§4).
  const moving=[...rows.values()].filter(r=>r.source==='sibling-distance' && r.provisional);
  if(moving.length) {
    const forest=components(),tied=new Set(doc.equalAngles?.flatMap(g=>g.terms.map(t=>angleKey(t.lines))));
    for(const row of rows.values())if(!row.provisional)forest.join(...row.lines);
    if(couplings.length || endpointRows.length || doc.nodes.some(n=>n.id && n.b.kind==='dim') ||
      moving.some(r=>tied.has(angleKey(r.lines)) || Math.abs(sine(r.angle))<=branchGuard || !forest.join(...r.lines)))
      for(const {lines} of moving)couplings.push({reason:'coupled-length-distance-block',lines});
  }
  const compiledNodes=doc.nodes.map(n=>{
    const row=n.id && rows.get(angleKey([n.parent,n.id]));
    return row?{...n,a:param(row.angle,'dim')}:n;
  });
  const pairs=[...rows.values()].filter(r=>{
    const [a,b]=r.lines;return nodes.get(a)?.parent!==b && nodes.get(b)?.parent!==a;
  }).map(({lines,angle})=>({lines,angle})).sort(orderPairs);
  return {document:{...doc,nodes:compiledNodes,pairs},rows:[...rows.values()].sort(orderPairs),freeAngles,finiteAngles,redundant,couplings,
    // These rows preserve the defining equations independently of the witness.
    radial:lengths.radial, equations:[
      ...doc.nodes.filter(n=>n.id && n.r.kind==='dim').map(n=>({kind:'length',line:n.id,value:n.r.value})),
      ...(doc.equalLengths??[]).map(lines=>({kind:'equal-length',lines})),
      ...directionEquations(doc).map(({lines,angle})=>({kind:'dot',lines,value:cosine(angle)})),
      ...doc.nodes.filter(n=>n.id && n.b.kind==='dim').map(n=>({kind:'meridian',line:n.id,parent:n.parent,value:n.b.value})),
      ...(doc.distances??[]).map(({points,value})=>({kind:'distance',points,value,
        path:pathBetween(id=>nodes.get(id),points).map(({id,sign})=>({line:id,sign})),
        expression:'norm(sum(sign*boneVector))^2=value^2'})),
      ...(doc.equalAngles??[]).map(g=>({kind:'equal-angle',...g}))]};
}

// Compile a coordinate-free direction block by exact graph elimination.
// Parallel edges are signed equalities; a simplicial vertex sees a fully known
// neighbour shape. Its unit sphere meets affine dot-product planes. No search
// over poses, mirror-sign combinations, or trial solve orders occurs here.
// A single first-child meridian fixes the assembly's clock, not its shape.
// With free root directions and a fixed nonpolar fold, every dot-product
// realization has exactly one roll about that root arm satisfying the meridian.
// All other moving-frame meridians retain their original unsupported boundary.
function clockGauge(doc) {
  const bones=doc.nodes.filter(n=>n.id), meridians=bones.filter(n=>n.b.kind==='dim');
  if(meridians.length!==1 || bones.some(n=>!n.parent && n.a.kind!=='free')) return null;
  const n=meridians[0], parent=bones.find(p=>p.id===n.parent);
  return parent && !parent.parent && n.a.kind==='dim' && sine(n.a.value)>ANGLE ? n : null;
}
// Meridian dimensions in moving frames require a different algebraic domain;
// an uneliminated graph is explicitly not a certificate of conflict or rigidity.
// Shared relation graph: signed parallel quotient and labelled inner products.
// No frame, position, seed, solve plan or coordinate witness is read here.
function directionRelations(ids, equations) {
  equations=[...equations].sort((a,b)=>Number(!!a.derived)-Number(!!b.derived));
  const adj=new Map(ids.map(id=>[id,[]])), signed=new Map(), groups=new Map(), redundant=[], forest=components();
  for (const row of equations) if (pole(row.angle)) {
    if (!row.derived && !forest.join(...row.lines)) redundant.push(row.lines);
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
  const graph=new Map([...groups.keys()].map(id=>[id,new Map()])), inputs=new Set();
  for (const row of equations) if (!pole(row.angle)) {
    const [a,b]=row.lines.map(id=>signed.get(id)), angle=a.sign===b.sign?row.angle:supplement(row.angle);
    const previous=graph.get(a.axis).get(b.axis);
    assert(a.axis!==b.axis,'E-CONFLICT',{reason:'inconsistent-equations',related:row.lines});
    assert(!previous || Math.abs(previous.angle-angle)<=TOL,'E-CONFLICT',{reason:'inconsistent-equations',related:row.lines});
    // Quotient all proved axes for solving, but only independent input
    // poles for this redundancy test: a derived pole may need both rows.
    if(!row.derived) {
      const key=angleKey(row.lines.map(forest.find));
      if(inputs.has(key))redundant.push(row.lines);else inputs.add(key);
    }
    if(previous)continue;
    const edge={lines:pairIds(a.axis,b.axis),angle,value:(a.sign===b.sign?1:-1)*(row.value??cosine(row.angle)),source:row.lines,derived:!!row.derived,input:!row.derived && (!row.source || row.source==='angle')};
    // Recover the declared unit BEFORE taking a signed complement. A derived
    // angle (e.g. acos from a distance) cannot certify a grid equality.
    const arc=edge.input?angleTicks(row.angle):undefined;
    if(arc!==undefined)edge.ticks=a.sign===b.sign?arc:HALF_TURN-arc;
    graph.get(a.axis).set(b.axis,edge); graph.get(b.axis).set(a.axis,edge);
  }
  return {signed,groups,graph,redundant};
}

function sphereProgram(doc, prefer, equations=directionEquations(doc)) {
  if (doc.format!==FORMAT || !doc.nodes.length) return null;
  const nodes=new Map(doc.nodes.map(n=>[n.id,n])), gauge=clockGauge(doc);
  const frames=new Map([[0,doc.seedFrame ?? I]]), pins=new Map([[0,(doc.seedFrame ?? I)[2]]]), pinnedFrames=new Set([0]), meridians=[];
  for (const n of doc.nodes) if (n.id) {
    frames.set(n.id,relative(frames.get(n.parent),n.a.value,n.b.value));
    if (n.b.kind==='dim' && n.id!==gauge?.id) {
      if (!pinnedFrames.has(n.parent)) return null;
      if (n.a.kind==='dim') { pins.set(n.id,frames.get(n.id)[2]); pinnedFrames.add(n.id); }
      else meridians.push({id:n.id,normal:frames.get(n.id)[1],forward:phaseDirection(frames.get(n.parent),n.b.value)});
    }
  }
  const {signed,groups,graph,redundant}=directionRelations(doc.nodes.map(n=>n.id),equations);
  const anchors=new Map();
  for (const [id,v] of pins) {
    const {axis,sign}=signed.get(id), d=mul(v,sign), old=anchors.get(axis);
    assert(!old || norm(sub(old,d))<=TOL,'E-CONFLICT',{reason:'inconsistent-equations',related:groups.get(axis)});
    anchors.set(axis,d);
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
  const first=signed.get(prefer?.first)?.axis;
  const rank=new Map((doc.drives??[]).map((id,i)=>[signed.get(id).axis,i+1]).reverse());
  if(prefer?.drive)rank.set(signed.get(prefer.drive).axis,0);
  // Retain the reference edge as late as the graph permits. This is placement
  // preference, not a pair of world-direction locks.
  const reference=new Set(prefer?.angleReference?.lines.map(id=>signed.get(id).axis));
  const depth=id=>{let d=0; for(let n=nodes.get(id);n?.id;n=nodes.get(n.parent)) d++;return d;};
  const queue=[...groups.keys()].filter(id=>!anchors.has(id)).sort((a,b)=>
    (rank.get(b)??Infinity)-(rank.get(a)??Infinity) || Number(reference.has(a))-Number(reference.has(b)) || Number(b===first)-Number(a===first) || depth(b)-depth(a) || b-a);
  for (let i=0;i<queue.length;i++) {
    const id=queue[i], links=live.get(id); if (!links) continue;
    const peers=[...links.keys()];
    if (peers.some((a,i)=>peers.some((b,j)=>j>i && !connected(a,b)))) continue;
    plan.push({id,rows:[...links].map(([base,row])=>({base,angle:row.angle,value:row.value,lines:row.source})).sort((a,b)=>a.base-b.base)});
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
  return {equations,frames,signed,groups,anchors,pins,graph,plan:plan.reverse(),unresolved,blocks,redundant,hemispheres,gauge};
}

// Direction reconstruction precedes parent-frame/endpoint reconstruction.
function solveSpheres(program, doc, prefer) {
  const {plan,anchors,signed,groups,frames,equations}=program;
  const axes=new Map(anchors), spaces=new Map(), fixed=new Map([...anchors.keys()].map(id=>[id,true]));
  const nodes=new Map(doc.nodes.map(n=>[n.id,n]));
  const raw=id=>frames.get(id)[2];
  for(const block of program.blocks) {
    const members=new Set(block),graph=new Map();let floating=!program.gauge;
    for(const id of block) {
      const links=new Map();graph.set(id,links);
      if(program.hemispheres.has(id))floating=false;
      for(const [peer,row] of program.graph.get(id))if(members.has(peer) || anchors.has(peer)) {
        if(anchors.has(peer))floating=false;
        links.set(peer,row);
      }
    }
    let witness=new Map([...anchors,...block.map(id=>[id,raw(id)])]);
    const handle=[prefer?.drive,...doc.drives??[]].find(id=>members.has(signed.get(id)?.axis));
    const input=nodes.get(handle), aim=input?.aim?
      world(frames.get(input.parent),direction(...input.aim)):null;
    if(aim || !satisfiesDirections(graph,witness)) {
      const pending={reason:'uneliminated-direction-block',related:block.flatMap(id=>groups.get(id))};
      assert(floating,'E-SOLVE',pending);
      const driver=signed.get(handle), drive=driver?.axis??null;
      const reference=prefer?.angleReference?.lines.map(id=>signed.get(id).axis).find(id=>members.has(id));
      const previous=new Map(block.map(id=>[id,raw(id)]));
      const fallback=id=>frames.get(id)[0];
      const parts=directionBlocks(graph,drive??reference??block[0]);
      witness=new Map();
      if(drive!=null)witness.set(drive,mul(aim??raw(handle),driver.sign));
      for(const {graph:part,root} of parts) {
        // When only one relation changes, retain the shared direction rather
        // than dragging the unedited branch along with the selected edge.
        const pivot=!witness.size && reference==null ? parts[1]?.root??root : root;
        const target=witness.get(pivot)??previous.get(pivot);
        const valid=satisfiesDirections(part,previous);
        if(valid && target===previous.get(pivot)) {
          for(const id of part.keys())witness.set(id,previous.get(id));
          continue;
        }
        const plan=sphereNetwork(part,pivot);
        if(plan) {
          const directions=realizeSphereNetwork(plan,id=>id===pivot?target:previous.get(id),fallback);
          for(const [id,d] of directions)witness.set(id,d);
        } else if(valid) {
          // A common rotation preserves every old dot. This is a witness
          // transport, not a rigidity proof, and cannot hide a changed row.
          const from=previous.get(pivot),v=cross(from,target),s=norm(v),c=dot(from,target);
          const axis=s>EPS?mul(v,1/s):fallback(pivot),angle=s>EPS?Math.atan2(s,c):c<0?PI:0;
          for(const id of part.keys())witness.set(id,id===pivot?target:rotate(previous.get(id),axis,angle));
        } else {
          const directions=realizeDirectionAtoms(part,pivot,witness.get(pivot),previous,fallback);
          if(!directions)break;
          for(const [id,d] of directions)witness.set(id,d);
        }
      }
      assert(satisfiesDirections(graph,witness),'E-SOLVE',pending);
    }
    for(const id of block){axes.set(id,witness.get(id));fixed.set(id,false);}
  }
  for (const [id,links] of program.graph) if (anchors.has(id)) for (const [base,row] of links) if (anchors.has(base))
    assert(Math.abs(siblingAngle(anchors.get(id),anchors.get(base))-row.angle)<=TOL,'E-CONFLICT',{reason:'invariant-angle',related:row.source});
  for (const [id,forward] of program.hemispheres) if (anchors.has(id))
    assert(dot(anchors.get(id),forward)>=-TOL,'E-CONFLICT',{reason:'opposite-zero-ray',related:groups.get(id)});
  const freeNode=id=>({id,a:param(0),b:param(0)});
  for (const {id,rows} of plan) {
    const members=groups.get(id), chosen=members.includes(prefer?.drive)?prefer.drive:
      members.find(k=>nodes.get(k).a.kind==='dim' || doc.nodes.some(n=>n.parent===k)) ?? members[0];
    const source=rows.map(r=>[X,Y,axes.get(r.base)]), metric=sphericalMetric(program,id,rows);
    const space=angularSpace(freeNode(id),rows,source,false,program.hemispheres.get(id),metric);
    const sign=signed.get(chosen).sign;
    let hint=mul(raw(chosen),sign);
    // A released annotation can orient a free circle/sphere, never a discrete branch.
    if(space.dof)for(const row of doc.placement??[]) {
      const [a,b]=row.lines.map(k=>signed.get(k));
      if(a.axis!==id && b.axis!==id)continue;
      const peer=axes.get(a.axis===id?b.axis:a.axis);
      if(!peer)continue;
      const target=a.sign*b.sign*(row.sides?chordCos(...row.sides):cosine(row.angle));
      if(Math.abs(dot(hint,peer)-target)<=32*Number.EPSILON)break;
      if(space.dof===2) {
        hint=angularSpace(freeNode(id),[{angle:Math.acos(target)}],[[X,Y,peer]],false).pick(hint,frames.get(chosen)[0]);
      } else {
        const {normal,center}=space, lateral=sub(peer,mul(normal,dot(normal,peer))), w=norm(lateral);
        if(w<=EPS)continue;
        const u=mul(lateral,1/w), v=cross(normal,u), r=Math.sqrt(Math.max(0,1-dot(center,center)));
        const x=clamp((target-dot(center,peer))/w,-r,r);
        hint=add(center,add(mul(u,x),mul(v,Math.sign(dot(hint,v)||1)*Math.sqrt(Math.max(0,r*r-x*x)))));
      }
      break;
    }
    // At an equal-distance tie, retain the segment's own zero-plane phase,
    // rather than selecting an unrelated global axis (which can hide a line).
    const fallback=frames.get(chosen)[0];
    // Projecting an already satisfied tangent intersection can turn a rounding
    // error of order epsilon into a spurious displacement of order sqrt(epsilon).
    // Reuse the witness only for placement, never as a proof of dependence.
    const keep=rows.length && (!program.hemispheres.has(id) || dot(hint,program.hemispheres.get(id))>=0) &&
      rows.every(({base,angle})=>Math.abs(siblingAngle(hint,axes.get(base))-angle)<=64*Number.EPSILON*Math.min(1,8*angle,8*(PI-angle)));
    axes.set(id,keep?hint:space.pick(hint,mul(fallback,sign))); spaces.set(id,space);
    fixed.set(id,space.dof===0 && rows.every(r=>fixed.get(r.base)));
  }
  const directions=new Map([...anchors].filter(([id])=>id<0));
  for (const [id,{axis,sign}] of signed) directions.set(id,mul(axes.get(axis),sign));
  if(program.gauge) {
    // Lift the same spherical realization back to its oriented parent chart.
    // One common block rotation preserves EVERY structural dot, including remote
    // parallel quotients; it is not a search over poses or another solver.
    const n=program.gauge, parent=nodes.get(n.parent), axis=directions.get(parent.id);
    const [a,b]=anglesOf(local(doc.seedFrame ?? I,axis),parent.b.value);
    const frame=relative(doc.seedFrame ?? I,a,b), wanted=world(frame,direction(n.a.value,n.b.value));
    const current=directions.get(n.id);
    if(norm(sub(current,wanted))>EPS) {
      const from=sub(current,mul(axis,dot(axis,current))), to=sub(wanted,mul(axis,dot(axis,wanted)));
      assert(norm(from)>EPS && norm(to)>EPS,'E-SOLVE',{reason:'clock-gauge-resolution',related:[parent.id,n.id]});
      const roll=Math.atan2(dot(axis,cross(from,to)),dot(from,to));
      const block=new Set([signed.get(parent.id).axis]);
      for(const id of block) for(const peer of program.graph.get(id).keys()) block.add(peer);
      for(const [id,v] of directions) if(id>0 && id!==parent.id && block.has(signed.get(id).axis))
        directions.set(id,rotate(v,axis,roll));
    }
    assert(norm(sub(directions.get(n.id),wanted))<=TOL,'E-SOLVE',{reason:'clock-gauge-resolution',related:[parent.id,n.id]});
  }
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
      else assert(signed.get(peer).sign===sign,'E-CONFLICT',{reason:'inconsistent-equations',related:ids,required:r.angle,available:supplement(r.angle)});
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
    seen.set(axisKey(a,b),{value:a.sign===b.sign?n.a.value:supplement(n.a.value),lines:[n.parent,n.id]});
  }
  for (const r of pairs) {
    if (pole(r.angle)) {
      if (!redundantEdges.has(r.lines) && !r.lines.some(id=>aliases.has(id))) rows.push(r);
      continue;
    }
    const [a,b]=r.lines.map(axisOf);
    const key=axisKey(a,b), value=a.sign===b.sign?r.angle:supplement(r.angle), previous=seen.get(key);
    const required=a.axis===b.axis?0:previous?.value;
    if (required!==undefined) {
      assert(Math.abs(required-value)<=TOL,'E-CONFLICT',{reason:'inconsistent-equations',related:[...r.lines,...(previous?.lines ?? [])],required,available:value});
      redundant.push(r.lines); continue;
    }
    seen.set(key,{value,lines:r.lines});
    const [l,h]=r.lines.map(id=>aliases.get(id));
    rows.push({lines:pairIds(l?.base ?? r.lines[0],h?.base ?? r.lines[1]),angle:(l?.angle===PI)!==(h?.angle===PI)?supplement(r.angle):r.angle,source:r.lines});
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
  // A satisfied mother-chain witness needs no pivot graph. Retain it and run
  // the SAME final equation checks below; this is admission/reconstruction,
  // never a structural-rigidity certificate or a reason to discard a relation.
  if(doc.pairs.every(({lines,angle})=>Math.abs(siblingAngle(...lines.map(id=>frames.get(id)[2]))-angle)<=TOL))
    return {rows,bounds};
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
        const movableA=movingA && (!fixedRef || movingB || Math.hypot(tx*cosine(n.b.value)+ty*sine(n.b.value),tz)>EPS);
        const free=Number(movableA)+Number(movingB && (!fixedRef || Math.hypot(tx,ty)>EPS));
        if (free) {
          // When choosing the yielding side of this edit, exclude slots whose
          // entire reachable arc misses the requested value (not just its current tangent).
          let reachable = true;
          if (prefer && (source ?? row.lines).every((id,k)=>id===prefer.lines?.[k]) && free===1) {
            const target=cosine(angle), c=cosine(n.b.value), s=sine(n.b.value);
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
    const value=!bent && pivot.arm[2]<0 ? supplement(angle) : angle;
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
const radiusDrives=doc=>doc.radiusDrives??doc.drives??[];
function lengthGroups(doc, nodes, targets) {
  const result = new Map();
  for (const group of doc.equalLengths ?? []) {
    const members=group.map(id=>nodes.get(id)), fixed=members.filter(n=>n.r.kind==='dim');
    const driver=radiusDrives(doc).find(id=>group.includes(id));
    const value=(fixed[0] ?? nodes.get(driver) ?? members[0]).r.value;
    assert(fixed.every(n=>n.r.value===value),'E-CONFLICT',{reason:'unequal-fixed-lengths',related:group,
      values:fixed.map(n=>({node:n.id,value:n.r.value}))});
    let target;
    if (targets) for (const n of members) {
      const p=targets.get(n.id), parent=targets.get(n.parent) ?? O;
      const v=norm(sub(p,parent));
      assert(target===undefined || Math.abs(v-target)<=TOL*Math.max(1,v),'E-CONFLICT',{reason:'unequal-target-lengths',related:group});
      target=v;
    }
    for (const n of members) result.set(n.id,{value:fixed.length ? value : target ?? value, operand:value, fixed:!!fixed.length, group});
  }
  return result;
}
function setGroups(doc, groups) {
  groups=groups.filter(g=>g.length>1).map(g=>g.sort((a,b)=>a-b)).sort((a,b)=>a[0]-b[0]);
  if (groups.length) doc.equalLengths=groups; else delete doc.equalLengths;
}
function evaluate(model, targets, prefer) {
  const cache = new Map(), pending = new Map(), wait = new Map(), ready = [];
  if(!prefer && model.drives)prefer={drive:model.drives[0]};
  const nodes = new Map(model.nodes.map(n => [n.id, n]));
  const lengths = lengthGroups(model,nodes,targets);
  const legacy = model.format !== FORMAT;
  if(!legacy) squaredLengthSpace(model,lengths,prefer?.requiredRadius);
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
    for (const {lines,angle} of directionEquations(compileConstraints(model,lengths,targets).document))
      assert(Math.abs(siblingAngle(...lines.map(id=>proposed.get(id)[2]))-angle)<=TOL,
        'E-CONFLICT',{reason:'incompatible-targets',related:lines});
  }
  const compiled=compileConstraints(model,lengths,targets,prefer?.angleReference), solveDoc=compiled.document;
  if(prefer?.angleReference) prefer.conditionalAngle=compiled.freeAngles.length>0 || compiled.rows.some(r=>r.provisional);
  const solveNodes=new Map(solveDoc.nodes.map(n=>[n.id,n]));
  const program=sphereProgram(solveDoc,prefer,compiled.rows), spheres=program && solveSpheres(program,solveDoc,prefer);
  const {rows,bounds} = spheres ? {rows:new Map(),bounds:new Map()} : directionalRows(solveDoc,solveNodes,prefer);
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
      // Only materialize an implicit radius for coordinate output, after
      // compilation. It supplies no square or coefficient to any equation.
      let rValue=length?.read?.() ?? length?.value ?? n.r.value;
      const basis = frames[0];
      const uncertain = !legacy && sources.some(e => e.n.parent===n.parent ? !e.axisFixed : !e.oriented || !parent.oriented);
      const axis=program?.signed.get(n.id), stage=spheres && program.plan.find(step=>step.id===axis.axis);
      const worldRows=spheres ? stage ? stage.rows.map(row=>({...row,angle:axis.sign===1?row.angle:supplement(row.angle)})) :
        spheres.fixed.get(axis.axis) ? [{base:n.id,angle:0}] : [] : null;
      const worldFrames=worldRows?.map(row=>[X,Y,local(parent.f,spheres.directions.get(row.base))]);
      const gate=program?.hemispheres.get(axis?.axis);
      const space = spheres ? angularSpace({...n,a:param(0),b:param(0)},worldRows,worldFrames,false,
        gate?mul(local(parent.f,gate),axis.sign):null) : angularSpace(solveNodes.get(n.id),rels,frames,uncertain);
      const range = bounds.get(n.id);
      assert(!range || range[0]<=range[1]+TOL,'E-CONFLICT',{node:n.id,reason:'disjoint-polar-bands',range});
      const polar = range ? clamp(n.a.value,...range) : n.a.value;
      let hint = direction(polar,n.b.value);
      if (legacy && basis) hint=phaseDirection(basis,n.phase);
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
        if (!fixedR) rValue=r;
        const want = mul(delta, 1/r);
        if (norm(sub(want, d)) > EPS) {
          d = space.pick(want, d);
          conflict(norm(sub(want, d)) <= TOL, 'fixed-direction', { required: want, available: d });
        }
      }
      // Already-satisfying directions keep their exact chart values. Repeated
      // normalize/project/atan2 conversions must not drift an unrelated support.
      const own=direction(n.a.value,n.b.value), unchanged=norm(sub(d,own))<=4*Number.EPSILON;
      if(unchanged) d=own;
      const [a,b]=unchanged?[n.a.value,n.b.value]:anglesOf(d,n.b.value);
      const values = [rValue, n.a.kind === 'dim' ? n.a.value : a, n.b.kind === 'dim' ? n.b.value : b];
      const localFrame = relative(I, values[1], values[2]);
      assert(norm(sub(localFrame[2], d)) <= TOL && frames.every((f, i) =>
        Math.abs(siblingAngle(f[2], rels[i].arm ? world(localFrame,rels[i].arm) : localFrame[2]) - rels[i].angle) <= TOL), 'E-SOLVE', { node: n.id, reason: 'direction-check-failed' });
      const f = localFrame.map(v => world(parent.f, v)), p = add(parent.p, mul(f[2], values[0]));
      assert(vector(p, 3), 'E-RANGE', { slot: 'position' });
      const axisFixed = spheres ? spheres.fixed.get(axis.axis) : space.dof === 0 && sources.every(e => e.n.parent===n.parent ? e.axisFixed : e.oriented && parent.oriented);
      const oriented = parent.oriented && axisFixed && (sine(a) > EPS || n.b.kind === 'dim');
      cache.set(n.id, { n, p, f, ref: { path: [...parent.ref.path, n.name] }, values, localFrame,
        axisFixed, oriented, fixedR, square:length?.square, lengthGroup:length?.group, ...space, rels:worldRows ?? rels });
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
  for (const {lines,angle} of directionEquations(solveDoc)) {
    const [a,b]=lines.map(id => cache.get(id));
    const measured=siblingAngle(a.f[2],b.f[2]);
    assert(Math.abs(measured-angle)<=TOL,'E-SOLVE',{reason:'direction-check-failed',related:lines,required:angle,available:measured});
  }
  // Acceptance always checks the defining equations, not just their evaluated
  // angle targets. A stale compilation must never commit an invalid model.
  for(const {points,value} of model.distances??[]) {
    const actual=norm(sub(...points.map(id=>cache.get(id).p)));
    if(Math.abs(actual-value)<=TOL*Math.max(1,value))continue;
    const unresolved=compiled.couplings.some(r=>r.points && angleKey(r.points)===angleKey(points));
    const general=!points.every(id=>id && nodes.get(id).parent===nodes.get(points[0]).parent);
    const implicit=general && pathBetween(id=>nodes.get(id),points).some(t=>lengths.get(t.id)?.read);
    assert(false,general&&!unresolved&&!implicit?'E-CONFLICT':'E-SOLVE',
      {reason:implicit?'implicit-radial-readout':unresolved?'unreduced-endpoint-distance-block':general?'inconsistent-endpoint-distance':'distance-equation-residual',related:points,required:value,available:actual});
  }
  for(const group of model.equalAngles??[]) {
    const cosine=t=>t.sign*dot(...t.lines.map(id=>cache.get(id).f[2]));
    const value=group.zero?0:cosine(group.terms[0]);
    for(const term of group.terms) assert(Math.abs(cosine(term)-value)<=TOL,'E-SOLVE',
      {reason:'equal-angle-equation-residual',related:group.terms.flatMap(t=>t.lines)});
  }
  const solved=new Map(model.nodes.map(n => [n.id, cache.get(n.id)]));
  solved.compiled=compiled;
  if (spheres) {
    solved.sphere={program,...spheres};
    for (const e of solved.values()) if (e.n.id) {
      const incident=program.equations.filter(r=>r.lines.includes(e.n.id)).map(r=>({base:r.lines.find(id=>id!==e.n.id),angle:r.angle}));
      // Conditional handle only: acceptance has already verified this point.
      // Re-intersecting rounded planes here can reject a valid tangent contact.
      const axes=incident.map(r=>local(solved.get(e.n.parent).f,spheres.directions.get(r.base)));
      e.localDof=!incident.length?2:incident.some(r=>pole(r.angle)) ||
        axes.some(axis=>norm(cross(axes[0],axis))>ANGLE)?0:1;
      e.related=incident.length>0;
    }
  }
  return solved;
}

function validateDocument(input) {
  let doc;
  try { doc = typeof input === 'string' ? JSON.parse(input) : input; }
  catch { assert(false, 'E-FORMAT'); }
  if ([V3,V4].includes(doc?.format)) doc={...doc,format:FORMAT};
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
    if(n.aim!==undefined) {
      assert(vector(n.aim,2) && n.aim[0]>=0 && n.aim[0]<=PI && n.aim[1]>=0 && n.aim[1]<TAU,'E-FORMAT',{slot:'aim'});
      clean.aim=[...n.aim];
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
  for(const slot of ['drives','radiusDrives']) if(doc[slot]!==undefined) {
    const ids=doc[slot];
    assert(Array.isArray(ids) && new Set(ids).size===ids.length && (slot==='drives'?
      ids.length && ids.every(id=>id && parents.has(id)):clean.drives && ids.every(id=>clean.drives.includes(id))),
      'E-FORMAT',{slot});
    clean[slot]=[...ids];
  }
  if(doc.placement!==undefined) {
    assert(Array.isArray(doc.placement),'E-FORMAT',{slot:'placement'});
    clean.placement=doc.placement.map(row=>{
      const {lines,angle,sides}=row??{};
      assert(Array.isArray(lines) && lines.length===2 && lines.every(id=>id && parents.has(id)) && lines[0]!==lines[1] &&
        (sides===undefined?finite(angle) && angle>=0 && angle<=PI:vector(sides,3) && sides.every(r=>r>=EPS) && finite(chordCos(...sides))),
        'E-FORMAT',{slot:'placement'});
      return {lines:[...lines],...(sides?{sides:[...sides]}:{angle})};
    });
  }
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
  assert(doc.distances===undefined || doc.siblingDistances===undefined,'E-FORMAT',{slot:'distances',reason:'duplicate-distance-stores'});
  const distances=doc.distances!==undefined?doc.distances:doc.siblingDistances;
  if(distances!==undefined) {
    assert(Array.isArray(distances),'E-FORMAT',{slot:'distances'});
    const seen=new Set();
    clean.distances=Array.from(distances).map(r=>{
      assert(Array.isArray(r?.points) && r.points.length===2 && Array.from(r.points).every(id=>Number.isSafeInteger(id) && parents.has(id)) &&
        r.points[0]!==r.points[1] &&
        finite(r.value) && r.value>=EPS && !seen.has(angleKey(r.points)),'E-FORMAT',{slot:'distances'});
      seen.add(angleKey(r.points));return {points:pairIds(...r.points),value:r.value};
    }).sort((a,b)=>orderPairs({lines:a.points},{lines:b.points}));
    if(!clean.distances.length) delete clean.distances;
  }
  if(doc.equalAngles!==undefined) {
    assert(Array.isArray(doc.equalAngles),'E-FORMAT',{slot:'equalAngles'});
    const groups=doc.equalAngles.map(g=>{
      assert(Array.isArray(g?.terms) && g.terms.length>0 && (g.zero===undefined || g.zero===true),'E-FORMAT',{slot:'equalAngles'});
      for(const t of g.terms) assert(Array.isArray(t?.lines) && t.lines.length===2 && t.lines.every(id=>id && parents.has(id)) &&
        t.lines[0]!==t.lines[1] && (t.sign===1 || t.sign===-1),'E-FORMAT',{slot:'equalAngles'});
      if(g.reference!==undefined)assert(Array.isArray(g.reference) && g.reference.length===2 &&
        g.terms.some(t=>serialize(t.lines)===serialize(g.reference)),'E-FORMAT',{slot:'angle-reference'});
      return {terms:g.terms.map(t=>({lines:pairIds(...t.lines),sign:t.sign})),...(g.zero?{zero:true}:{}),
        ...(g.reference?{reference:pairIds(...g.reference)}:{})};
    });
    setAngleGroups(clean,groups);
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
  if(doc.curves!==undefined || doc.nextCurve!==undefined) {
    assert(Array.isArray(doc.curves) && Number.isSafeInteger(doc.nextCurve) && doc.nextCurve>0,'E-FORMAT',{slot:'curves'});
    let lastCurve=0; const prior=new Map(),hasEdge=ids=>clean.muscles?.some(e=>e[0]===ids[0] && e[1]===ids[1]);
    const anchor=a=>Number.isSafeInteger(a) ? parents.has(a) : Array.isArray(a?.mid) ? a.mid.length===2 && hasEdge(a.mid) : prior.get(a?.mid)?.kind==='line';
    clean.curves=doc.curves.map(c=>{
      assert(Number.isSafeInteger(c?.id) && c.id>(lastCurve) && c.id<doc.nextCurve,'E-FORMAT',{slot:'curve-id'});
      const circle=c.kind==='circle';
      assert(circle ? anchor(c.center) && c.axis>0 && parents.has(c.axis) && finite(c.radius) && c.radius>=EPS :
        c.kind==='line' && Array.isArray(c.ends) && c.ends.length===2 && c.ends.every(anchor) && serialize(c.ends[0])!==serialize(c.ends[1]),'E-FORMAT',{slot:'curve-definition'});
      const row=circle?{id:c.id,kind:c.kind,center:c.center,axis:c.axis,radius:c.radius}:{id:c.id,kind:c.kind,ends:c.ends};lastCurve=c.id;prior.set(c.id,row);return row;
    });clean.nextCurve=doc.nextCurve;
  }
  if(doc.midpoints!==undefined){assert(Array.isArray(doc.midpoints),'E-FORMAT',{slot:'midpoints'});const seen=new Set();clean.midpoints=doc.midpoints.map(edge=>{const k=serialize(edge);assert((Array.isArray(edge)?clean.muscles?.some(e=>serialize(e)===k):clean.curves?.some(c=>c.kind==='line' && c.id===edge)) && !seen.has(k),'E-FORMAT',{slot:'midpoints'});seen.add(k);return edge;});}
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
// Identical single-valued transitions from equal inputs imply equal outputs.
// Join smaller transition tables into larger ones, including new collisions.
function functionalQuotient(visit) {
  const eq=components(),out=new Map(),pending=[];
  function arc(a,key,b) {
    if(!out.has(a))out.set(a,new Map());
    const row=out.get(a);
    if(row.has(key))pending.push([row.get(key),b]);else row.set(key,b);
  }
  visit(arc);
  let changed=false;
  for(const [x,y] of pending) {
    let a=eq.find(x),b=eq.find(y);if(a===b)continue;
    if((out.get(a)?.size??0)<(out.get(b)?.size??0))[a,b]=[b,a];
    eq.join(a,b);changed=true;
    for(const [key,id] of out.get(b)??[])arc(a,key,id);
    out.delete(b);
  }
  return changed?eq:null;
}
// Finite exact row reduction is algebraic elimination, not a pose/Jacobian
// rank test. Decimal coefficients denote their finite input values. Trigonometric
// coefficients remain floating evaluations; no transcendental equality is claimed.
function rational(value, denominator = 1n) {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'bigint') {
    assert(finite(value),'E-RANGE',{reason:'normal-form-nonfinite-coefficient'});
    const [mantissa, power = '0'] = String(value).toLowerCase().split('e');
    const [whole, fraction = ''] = mantissa.split('.');
    value = BigInt(whole + fraction); const exponent = Number(power) - fraction.length;
    if (exponent < 0) denominator *= 10n ** BigInt(-exponent); else value *= 10n ** BigInt(exponent);
  }
  if (!value) return [0n, 1n];
  if (denominator < 0n) {value = -value; denominator = -denominator;}
  let a = value < 0n ? -value : value, b = denominator;
  while (b) [a,b] = [b,a%b];
  return [value/a, denominator/a];
}
const qAdd = (a,b) => rational(a[0]*b[1]+b[0]*a[1],a[1]*b[1]);
const qMul = (a,b) => rational(a[0]*b[0],a[1]*b[1]);
const qNeg = a => [-a[0],a[1]];
const qSquare = value => {const q=rational(value);return qMul(q,q);};
const qDiv = (a,b) => {assert(b[0]!==0n,'E-INTERNAL',{reason:'zero-algebraic-pivot'});return rational(a[0]*b[1],a[1]*b[0]);};
const qText = a => a[1]===1n ? String(a[0]) : `${a[0]}/${a[1]}`;
// sqrt(n/d) is rational iff n*d is a square. Long division consumes
// one base-4 digit per bit; no root search or tolerance.
function integerRoot(n) {
  let r=0n,rest=0n;
  for(const digit of n.toString(4)) {
    rest=4n*rest+BigInt(digit);r*=2n;
    const step=2n*r+1n;
    if(rest>=step){rest-=step;r++;}
  }
  return r;
}
function qRoot(q) {
  if(!q)return null;
  const [n,d]=q,r=integerRoot(n*d);
  return r*r===n*d?rational(r,d):null;
}
// Two irrational factors can cancel in an equal-angle ratio even
// when neither product alone is rational.
function radialMetric(source) {
  const square=id=>id===0?rational(1):source.get(id)?.square;
  const weight=([a,b])=>{const x=square(a),y=square(b);return x && y?qMul(x,y):null;};
  const ratio=(lines,base)=>{
    const p=weight(lines),q=weight(base);if(p && q)return qRoot(qDiv(p,q));
    // A derived product ray may simplify the normal form, never its own input rank.
    const rays=source.compiled?.radial?.lift?.rays,a=rays?.get(gramKey(...lines)),b=rays?.get(gramKey(...base));
    return a && b && a[0]===b[0]?qDiv(a[1],b[1]):null;
  };
  return {square,weight,product:lines=>ratio(lines,[0,0]),ratio};
}
// One raw Gram compiler for angles, whether solving or exposing the formula.
function directionGram(lines,cos,metric,owner) {
  const [a,b]=lines,key=gramKey(a,b);
  cos=rational(cos);
  if(!cos[0])return {terms:[[key,1]],value:0};
  const p=metric.product(lines);
  if(p!==null)return {terms:[[key,1]],value:qMul(p,cos)};
  const gain=a && b && owner(a)===owner(b)?rational(1):metric.ratio(lines,[a,a]);
  if(gain)return {terms:[[key,1],[gramKey(a,a),qMul(gain,qNeg(cos))]],value:0};
  return null;
}
function affineReduce(equations,compare) {
  const rows=equations.map(({terms,value})=>{
    const row=new Map();
    for(const [key,v] of terms) row.set(key,qAdd(row.get(key)??rational(0),rational(v)));
    row.set('',rational(value)); return row;
  });
  const columns=[...new Set(rows.flatMap(row=>[...row].filter(([k,q])=>k && q[0]).map(([k])=>k)))].sort(compare);
  const pivots=[];
  let rank=0;
  for(const column of columns) {
    const pivot=rows.findIndex((r,i)=>i>=rank && r.get(column)?.[0]); if(pivot<0) continue;
    [rows[rank],rows[pivot]]=[rows[pivot],rows[rank]];
    const base=rows[rank], scale=base.get(column);
    for(const [key,v] of base) base.set(key,qDiv(v,scale));
    for(let i=0;i<rows.length;i++) if(i!==rank && rows[i].get(column)?.[0]) {
      const row=rows[i], factor=row.get(column);
      for(const [key,v] of base) row.set(key,qAdd(row.get(key)??rational(0),qNeg(qMul(factor,v))));
    }
    pivots.push(column);rank++;
  }
  return {rows,columns,pivots,rank};
}
const affineInconsistent=({rows,rank})=>rows.slice(rank).some(row=>row.get('')[0]!==0n);
function affineCoordinates({rows,pivots}) {
  const bases=new Map(pivots.map((key,i)=>[key,rows[i]]));
  return key=>{
    const row=bases.get(key);
    return row?[...row].flatMap(([k,q])=>k!==key && q[0]?[[k,k?qNeg(q):q]]:[]):[[key,rational(1)]];
  };
}
function affineKernel({rows,pivots},labels) {
  const leading=new Set(pivots);
  return labels.filter(k=>!leading.has(k)).map(k=>({terms:[[k,1],...pivots.flatMap((p,i)=>{
    const q=rows[i].get(k);return q?.[0]?[[p,qNeg(q)]]:[];
  })],value:0}));
}
// Exact congruence of a CONSTANT Gram block. Zero Schur pivots supply
// vector identities, not numerical rank at a displayed pose. A missing entry,
// negative pivot or excessive rank is not certified. Geometric blocks default
// to rank <=3; a dual exposing form can have any rank.
function gramBlock(matrix,maxRank=3) {
  const n=matrix.length,a=matrix.map(row=>row.map(q=>rational(q))),basis=Array.from({length:n},(_,i)=>
    Array.from({length:n},(_,j)=>rational(Number(i===j)))),pivots=[],kernel=[],schur=[];
  for(let k=0;k<n;k++) {
    const p=a[k][k];schur.push(p);
    if(p[0]<0n)return null;
    if(!p[0]) {
      if(a[k].slice(k).some(q=>q[0]))return null;
      kernel.push(basis[k]);continue;
    }
    pivots.push(k);if(pivots.length>maxRank)return null;
    for(let i=k+1;i<n;i++) {
      const factor=qDiv(a[i][k],p);
      basis[i]=basis[i].map((q,j)=>qAdd(q,qNeg(qMul(factor,basis[k][j]))));
      for(let j=i;j<n;j++) {a[i][j]=qAdd(a[i][j],qNeg(qDiv(qMul(a[i][k],a[k][j]),p)));a[j][i]=a[i][j];}
    }
  }
  return {rank:pivots.length,pivots,kernel,schur};
}
function fixedGramEntries(reduced) {
  const entries=new Map();
  for(const row of reduced.rows.slice(0,reduced.rank)) {
    const terms=[...row].filter(([k,v])=>k && v[0]);
    if(terms.length===1)entries.set(terms[0][0],qDiv(row.get(''),terms[0][1]));
  }
  return entries;
}
// A chart records G[bag,bag] = scale * H, not fixed metric entries.
// Compare the exact affine coordinate functions modulo the input equations.
function gramChartEntries(reduced,ids) {
  const fixed=fixedGramEntries(reduced), charts=new Map(), entries=new Map();
  const coordinates=affineCoordinates(reduced);
  const form=key=>{
    const terms=coordinates(key).sort(([a],[b])=>a<b?-1:1);
    const scale=terms[0][1]; // fixed, including zero, was already separated
    return [terms.map(([k,q])=>`${k}=${qText(qDiv(q,scale))}`).join(';'),scale];
  };
  for(const id of ids) {
    const key=gramKey(id,id);if(fixed.has(key))continue;
    const [ray,weight]=form(key);
    if(!charts.has(ray))charts.set(ray,[]);
    charts.get(ray).push([id,weight]);
  }
  for(const [key,q] of fixed) {
    const [,a,b]=key.split(':').map(Number);
    if(fixed.has(gramKey(a,a)) && fixed.has(gramKey(b,b)))entries.set(key,q);
  }
  const labels=new Map();
  for(const [ray,members] of charts) if(members.length>1) {
    const scale=members[0][1];
    for(const [id,weight] of members) {
      entries.set(gramKey(id,id),qDiv(weight,scale));labels.set(id,{ray,scale});
    }
  }
  if(labels.size)for(const key of reduced.columns) {
    const [,a,b]=key.split(':').map(Number), chart=labels.get(a);
    if(a===b || !chart || chart.ray!==labels.get(b)?.ray)continue;
    const q=fixed.get(key);
    if(q) {if(!q[0])entries.set(key,q);continue;}
    const [ray,weight]=form(key);
    if(ray===chart.ray)entries.set(key,qDiv(weight,chart.scale));
  }
  return {entries,fixed};
}
// Pull back a cross Gram in both directions. A spanning reference sees
// dependencies of the samples; the variable part alone annihilates exactly
// those reference combinations whose pairing with one sample is fixed.
function gramProjectionKernel(reduced,fixed,refs,ids) {
  const active=new Set(reduced.columns),read=affineCoordinates(reduced),rows=[],images=[];
  const metric=refs.every(a=>refs.every(b=>fixed.has(gramKey(a,b))));
  for(const id of ids) {
    const keys=refs.map(r=>gramKey(r,id));
    if(!keys.some(k=>active.has(k) && !fixed.has(k)))continue;
    const cross=keys.map(read);
    if(refs.length>=3 && keys.every(k=>active.has(k)))images.push([String(id),
      cross.flatMap((u,i)=>u.map(([k,q])=>[i+'/'+k,q]))]);
    const norm=fixed.get(gramKey(id,id));if(!norm || !metric || refs.length>3)continue;
    const space=radialPullback(cross.map((u,i)=>[String(refs[i]),u.filter(([k])=>k)]));
    if(!space.length)continue;
    const offset=new Map(refs.map((r,i)=>[r,new Map(cross[i]).get('')??rational(0)]));
    const basis=[...space,[[String(id),rational(1)]]];
    const dot=(a,b)=>a===id && b===id?norm:a===id || b===id?offset.get(a===id?b:a):fixed.get(gramKey(a,b));
    const matrix=basis.map(u=>basis.map(v=>u.reduce((sum,[a,p])=>v.reduce((t,[b,q])=>
      qAdd(t,qMul(qMul(p,q),dot(Number(a),Number(b)))),sum),rational(0))));
    const block=gramBlock(matrix);
    if(block)for(const v of block.kernel)rows.push({terms:radialSum(basis.flatMap((u,i)=>u.map(([k,q])=>[k,qMul(v[i],q)]))),value:0});
  }
  if(images.length>1)for(const terms of radialPullback(images))rows.push({terms,value:0});
  return rows;
}
function affineDetermines(reduced,{terms,value}) {
  const row=new Map([['',rational(value)]]);
  for(const [k,v] of terms)row.set(k,qAdd(row.get(k)??rational(0),rational(v)));
  for(const [i,base] of reduced.rows.slice(0,reduced.rank).entries()) {
    const factor=row.get(reduced.pivots[i]);
    if(!factor?.[0])continue;
    for(const [k,v] of base)row.set(k,qAdd(row.get(k)??rational(0),qNeg(qMul(factor,v))));
  }
  // Determines the LHS, not whether the requested RHS matches. The original
  // distance equation is still measured by evaluate, with the public Number tolerance.
  return [...row].every(([k,q])=>!k || !q[0]);
}
// PSD zero energy <S,G>=0 implies GS=0, hence WHOLE-column equations.
// Scan constant or scaled edges and simplicial bags, then reference frontiers; never fill an
// unknown dot from the current witness. Each saturation pass increases the
// exact vector-kernel dimension (at most ids.length), not a convergence loop.
const gramColumns=(kernels,ids)=>kernels.flatMap(({terms})=>ids.map(id=>({
  terms:terms.map(([k,q])=>[gramKey(Number(k),id),q]),value:0})));
function gramReduce(equations,ids) {
  ids=[...ids].sort((a,b)=>a-b);
  const domain=new Set(ids);
  let reduced=affineReduce(equations),kernels=[],kernelRank=0,consequences=[];
  const close=basis=>{
    const kernels=basis.rows.slice(0,basis.rank).map(row=>({terms:basis.columns.filter(k=>row.get(k)?.[0]).map(k=>[k,row.get(k)]),value:0}));
    const consequences=gramColumns(kernels,ids);
    return {kernels,consequences,reduced:affineReduce([...equations,...consequences])};
  };
  for(;;) {
    const {entries,fixed}=gramChartEntries(reduced,ids), graph=new Map(ids.filter(id=>entries.has(gramKey(id,id))).map(id=>[id,new Set()]));
    for(const key of entries.keys()) {
      const [,a,b]=key.split(':').map(Number);
      if(a!==b && graph.has(a) && graph.has(b)) {graph.get(a).add(b);graph.get(b).add(a);}
    }
    const candidates=[],references=new Map(),variable=reduced.columns.length>fixed.size;
    const remember=refs=>{
      if(variable && refs.every(id=>fixed.has(gramKey(id,id)))) {
        const sorted=[...refs].sort((a,b)=>a-b);references.set(sorted.join(':'),sorted);
      }
    };
    // Canonical zero-RHS rows can expose a PSD face before any radius is fixed.
    // Off-diagonal coefficients are halved because trace(SG) counts them twice.
    // This is a sufficient certificate; PSD combinations of several RREF rows
    // are not searched. Reuse the same column closure as fixed-block kernels.
    for(const row of reduced.rows.slice(0,reduced.rank)) {
      if(row.get('')[0])continue;
      const terms=[...row].filter(([key,q])=>key && q[0]);
      if(terms.some(([key])=>!/^g:\d+:\d+$/.test(key)))continue;
      const support=[...new Set(terms.flatMap(([key])=>key.slice(2).split(':').map(Number)))].sort((a,b)=>a-b);
      if(support.some(id=>!domain.has(id) || !(row.get(gramKey(id,id))?.[0]>0n)))continue;
      const matrix=support.map(a=>support.map(b=>{
        const q=row.get(gramKey(a,b))??rational(0);return a===b?q:qDiv(q,rational(2));
      })),face=gramBlock(matrix,support.length);
      if(face)for(const j of face.pivots)candidates.push({terms:support.map((id,i)=>[String(id),matrix[i][j]]),value:0});
    }
    const record=bag=>{
      const block=gramBlock(bag.map(a=>bag.map(b=>entries.get(gramKey(a,b)))));
      if(block) {
        for(const q of block.kernel)candidates.push({terms:bag.map((id,i)=>[String(id),q[i]]),value:0});
        if(block.rank>=2)remember(block.pivots.map(i=>bag[i]));
      }
      return block;
    };
    // A fixed principal edge is valid in ANY graph. Non-simplicial neighbours
    // cannot hide its zero-energy identity; this is not pose/clique enumeration.
    for(const [id,peers] of graph)for(const peer of peers)if(id<peer)record([id,peer]);
    const queue=[...graph.keys()];
    for(let k=0;k<queue.length;k++) {
      const id=queue[k],peers=graph.get(id);if(!peers)continue;
      const bag=[...peers,id];
      if([...peers].some(a=>[...peers].some(b=>a!==b && !graph.get(a).has(b))))continue;
      if(!record(bag))continue;
      graph.delete(id);for(const a of peers){graph.get(a).delete(id);queue.push(a);}
    }
    // Extra cycle edges cannot invalidate a fixed reference subspace. Traverse
    // residual triangle incidences and their common-neighbour frontier. In R3
    // a minimal vector dependency has support <=4; larger pose sets are never
    // constructed. Dense/simplicial components above need no frontier scan.
    const supports=new Set();
    for(const [a,peers] of graph)for(const b of peers)if(a<b)for(const c of peers)
      if(b<c && graph.get(b).has(c)) {
        record([a,b,c]);
        for(const d of peers)if(d!==b && d!==c && graph.get(b).has(d) && graph.get(c).has(d)) {
          const bag=[a,b,c,d].sort((x,y)=>x-y),key=bag.join(':');
          if(!supports.has(key)){supports.add(key);record(bag);}
        }
      }
    let basis=affineReduce([...kernels,...candidates]);
    if(basis.rank===kernelRank) {
      // If C=R' U has rank three, R spans space and ker(C)=ker(U).
      // Equal neighbourhoods share one cross-Gram; no candidate poses or triples.
      const frontiers=new Set(),start=candidates.length;
      for(const links of graph.values()) {
        if(links.size<3)continue;
        const refs=[...links].sort((a,b)=>a-b),key=refs.join(':');
        if(frontiers.has(key))continue;frontiers.add(key);
        const samples=[...graph.get(refs[0])].filter(i=>refs.every(r=>graph.get(r).has(i)));
        if(samples.length<(variable?3:4))continue;
        const cross=affineReduce(refs.map(r=>({terms:samples.map(i=>[String(i),entries.get(gramKey(r,i))]),value:0})));
        if(cross.rank!==3)continue;
        remember(refs);
        // Even at scale zero the local kernel holds (the samples vanish).
        candidates.push(...affineKernel(cross,samples.map(String)));
      }
      if(candidates.length>start)basis=affineReduce([...kernels,...candidates]);
      const projected=[...references.values()].flatMap(refs=>gramProjectionKernel(reduced,fixed,refs,ids));
      if(projected.length) {
        const expanded=affineReduce([...kernels,...candidates,...projected]);
        if(expanded.rank>basis.rank) {
          const next=close(expanded);
          // A finite-coefficient contradiction is not a geometry conflict:
          // inputs can include rounded trig. Keep the original obligations.
          if(!affineInconsistent(next.reduced)) {
            ({reduced,consequences,kernels}=next);kernelRank=expanded.rank;continue;
          }
        }
      }
    }
    if(basis.rank===kernelRank)return {...reduced,consequences,kernels};
    ({reduced,consequences,kernels}=close(basis));kernelRank=basis.rank;
  }
}
// A kernel supported on an explicitly fixed input clique is proved without
// any external cross row. Its column equation therefore certifies dependencies
// among those external INPUT rows. Never count a consequence as a fresh input.
function directionDependencies(program,id,peers) {
  const equations=peers.map(a=>({terms:[[gramKey(a,a),1]],value:1}));
  for(const a of peers)for(const b of peers)if(a<b) {
    const row=program.graph.get(a)?.get(b);
    if(row?.input)equations.push({terms:[[gramKey(a,b),1]],value:row.value??cosine(row.angle)});
  }
  const {kernels}=gramReduce(equations,peers),rows=kernels.filter(({terms})=>{
    const support=terms.map(([key])=>Number(key));
    return support.every(a=>program.graph.get(id).get(a)?.input) &&
      support.every((a,i)=>support.every((b,j)=>j<=i || program.graph.get(a).get(b)?.input));
  });
  return rows.length?[{reason:'dependent-reference-directions',
    lines:[id,...new Set(rows.flatMap(r=>r.terms.map(([key])=>Number(key))).sort((a,b)=>a-b))],excess:affineReduce(rows).rank}]:[];
}

// A fixed reference Gram, not their approximate rendered axes, chooses the
// independent planes and the exact squared residual sphere radius.
function sphericalMetric(program,id,rows) {
  const labels=[...rows.map(r=>r.base),id],matrix=labels.map((a,i)=>labels.map((b,j)=>{
    if(i===j)return rational(1);
    const row=i===rows.length?rows[j]:j===rows.length?rows[i]:program.graph.get(a)?.get(b);
    return row?rational(row.value??cosine(row.angle)):null;
  }));
  if(matrix.some(row=>row.some(q=>q===null)))return null;
  const block=gramBlock(matrix);if(!block)return null;
  return {rank:block.rank,pivots:block.pivots.filter(i=>i<rows.length),residual:block.schur.at(-1)};
}

// Incremental coefficient-row independence. Reuse the rational affine basis;
// do not emit an implied angular row as a new user constraint or overdefinition.
function extendAffineBasis(basis, terms) {
  const row=new Map(terms);
  const pivot=r=>[...r.keys()].filter(k=>r.get(k)[0]).sort()[0];
  for(const base of basis) {
    const p=pivot(base), value=row.get(p);if(!value?.[0]) continue;
    const factor=qDiv(value,base.get(p));
    for(const [k,v] of base) row.set(k,qAdd(row.get(k)??rational(0),qNeg(qMul(factor,v))));
  }
  const p=pivot(row);if(!p) return false;
  for(const [k,v] of row) if(!v[0]) row.delete(k);
  const at=basis.findIndex(r=>pivot(r)>p);basis.splice(at<0?basis.length:at,0,row);
  return true;
}
function affineNormalForm(equations) {
  const reduced=affineReduce(equations),{rows,columns,rank}=reduced,inconsistent=affineInconsistent(reduced);
  return {arithmetic:'rational-finite-coefficients',scope:'affine-row-space-only',rank,inconsistent,
    columns,rows:inconsistent?[{terms:[],value:'1'}]:rows.slice(0,rank).map(row=>({
      terms:columns.filter(k=>row.get(k)?.[0]).map(k=>[k,qText(row.get(k))]),value:qText(row.get(''))}))};
}

// Canonical affine consequences in the edge-vector Gram coordinates G_ij.
// Distance and angle descriptions share the SAME row space when their radial
// factors are fixed (or equal). No current-position Gram/Jacobian rank is used.
// PSD/rank<=3 realization, signed moving-frame charts and nonlinear products
// remain explicit obligations, NOT a claim of arbitrary-geometry completeness.
function constraintNormalForm(doc, cache) {
  const bones=doc.nodes.filter(n=>n.id), nodes=new Map(doc.nodes.map(n=>[n.id,n]));
  const equations=[], residuals=[], g=gramKey, metric=radialMetric(cache), {square,ratio}=metric;
  const owner=id=>cache.get(id)?.lengthGroup?.[0]??id;
  const add=(terms,value=0)=>equations.push({terms,value});
  add([[g(0,0),1]],1);
  for(const n of bones) if(square(n.id)) add([[g(n.id,n.id),1]],square(n.id));
  for(const ids of doc.equalLengths??[]) for(const id of ids.slice(1)) add([[g(ids[0],ids[0]),1],[g(id,id),-1]]);
  for(const {points,value} of doc.distances??[]) add(distanceGram(pathBetween(id=>nodes.get(id),points)),qSquare(value));
  for(const row of directionEquations(doc)) {
    const equation=directionGram(row.lines,cosine(row.angle),metric,owner);
    if(equation)equations.push(equation);
    else residuals.push({kind:'angle-product',lines:row.lines,value:row.angle,
      expression:'G[a,b]=sqrt(G[a,a]*G[b,b])*cos(angle); G[0,0]=1'});
  }
  const freeAngles=new Set(cache.compiled.freeAngles.flatMap(g=>g.terms.map(t=>angleKey(t.lines))));
  const rightAngles=new Set(cache.compiled.rows.filter(r=>!r.provisional && cosine(r.angle)===0 &&
    !freeAngles.has(angleKey(r.lines))).map(r=>angleKey(r.lines)));
  for(const group of doc.equalAngles??[]) {
    const first=group.terms[0];
    if(group.zero || group.terms.every(t=>rightAngles.has(angleKey(t.lines)))) for(const t of group.terms) add([[g(...t.lines),1]]);
    else for(const t of group.terms.slice(1)) {
      const q=ratio(t.lines,first.lines), sign=t.sign*first.sign;
      if(q) add([[g(...t.lines),1],[g(...first.lines),qMul(q,rational(-sign))]]);
      else if(first.lines.map(owner).sort().join(':')===t.lines.map(owner).sort().join(':'))
        add([[g(...t.lines),1],[g(...first.lines),-sign]]);
      else residuals.push({kind:'equal-angle-product',terms:[first,t],
        expression:'sign*G[a,b]/sqrt(G[a,a]*G[b,b]) equal across terms; G[0,0]=1'});
    }
  }
  for(const n of bones) if(n.b.kind==='dim') residuals.push({kind:'moving-frame-meridian',line:n.id,parent:n.parent,value:n.b.value});
  residuals.sort((a,b)=>serialize(a).localeCompare(serialize(b)));
  equations.push(...radialConsequences(cache.compiled.radial,doc.nodes.map(n=>n.id)));
  return {coordinates:'bone-vector-gram',equivalenceScope:'identical-labelled-psd-kernel-closed-affine-row-space',
    affine:affineNormalForm([...equations,...gramReduce(equations,doc.nodes.map(n=>n.id)).consequences]),residuals,
    realization:{positiveLengths:true,gram:'positive-semidefinite-rank-at-most-3',worldAxis:'G[0,0]=1',
      charts:'oriented-parent-frame-and-branch-conditions-retained-in-model'},
    radial:cache.compiled.radial?structuredClone({kind:cache.compiled.radial.kind,dof:cache.compiled.radial.dof,blocks:cache.compiled.radial.blocks}):null,
    complete:false};
}

// A radial quadratic is a linear form in r_i*r_j, with r_0=1.
function radialMultiply(a,b) {
  return radialSum(a.flatMap(([i,u])=>b.map(([j,v])=>[i || j?gramKey(i,j):'',qMul(u,v)])));
}
// Substitute affine readouts; the empty key denotes a constant.
function radialQuadratics(equations,coordinates) {
  return equations.map(({terms,value})=>{
    const products=new Map();
    for(const [key,q] of terms) if(q[0]) {
      const [a,b]=key.slice(2).split(':');
      for(const [k,v] of radialMultiply(coordinates(a),coordinates(b)))
        products.set(k,qAdd(products.get(k)??rational(0),qMul(q,v)));
    }
    return {terms:radialTerms(products),value:qAdd(value,qNeg(products.get('')??rational(0)))};
  });
}
const radialFactor=id=>[[id==='0'?'':id,rational(1)]];
const radialTerms=row=>[...row].filter(([k,q])=>k && q[0]);
const radialLinear=k=>k.startsWith('g:0:');
const radialRows=({rows,rank})=>rows.slice(0,rank).map(row=>({terms:radialTerms(row),value:row.get('')}));

const matrixRows=(matrix,keys)=>affineReduce(matrix.map(row=>({terms:row.map((q,i)=>[keys[i],q]),value:0})));

// Pull the second compound back to the section coefficients. It transforms
// by congruence, so the coefficient row space does not depend on the chart.
// For a pencil or ternary section it has at most six columns.
function radialCompound(section,symmetric) {
  const basis=[],ids=section.map((_,i)=>String(i+1));
  const pairs=k=>Array.from({length:k},(_,i)=>Array.from({length:k-i-1},(_,j)=>[i,i+j+1])).flat();
  const minors=pairs(section[0].length),columns=symmetric?minors:pairs(section[0][0].length);
  const slots=[...ids.map((_,i)=>[i,i]),...pairs(ids.length)],keys=slots.map(([a,b])=>gramKey(a+1,b+1));
  scan: for(const [u,[i,j]] of minors.entries())for(let v=symmetric?u:0;v<columns.length;v++) {
    const [k,l]=columns[v];
    const term=(A,B)=>qAdd(qMul(A[i][k],B[j][l]),qNeg(qMul(A[i][l],B[j][k])));
    extendAffineBasis(basis,slots.map(([a,b],c)=>{
      const A=section[a],B=section[b],q=term(A,B);
      return [keys[c],a===b?q:qAdd(q,term(B,A))];
    }));
    // With one lift direction left, verify the final image directly.
    if(basis.length===slots.length-1)break scan;
  }
  return {basis,ids,keys};
}
function radialParameterSpan(section) {
  const {basis,ids}=radialCompound(section,true);
  const rows=radialHomogeneousRows(basis.map(row=>({terms:[...row],value:rational(0)})),ids.length);
  return affineKernel(affineReduce(rows),ids).map(({terms})=>section[0].map((row,i)=>row.map((_,j)=>
    terms.reduce((sum,[k,q])=>qAdd(sum,qMul(rational(q),section[Number(k)-1][i][j])),rational(0)))));
}

// Missing cross products force a rank-one vector to live in just one
// connected support. Intersect the section with each support, rather than
// projecting the dual space: equations can still tie the diagonal blocks.
function radialSupportRows(space,labels,width) {
  const rows=radialRows(space),zero=new Set(rows.filter(r=>r.terms.length===1).map(r=>r.terms[0][0]));
  if(!zero.size)return;
  const forest=components();
  for(const [i,a] of labels.entries())for(const b of labels.slice(i+1))
    if(!zero.has(gramKey(Number(a),Number(b))))forest.join(a,b);
  const groups=new Map();
  for(const a of labels)groups.set(forest.find(a),[]);
  if(groups.size===1)return;
  for(const {terms} of rows) {
    const restricted=new Map();
    for(const [k,q] of terms) {
      const [a,b]=k.slice(2).split(':'),root=forest.find(a);
      if(root!==forest.find(b))continue;
      if(!restricted.has(root))restricted.set(root,[]);
      restricted.get(root).push([k,q]);
    }
    for(const [root,terms] of restricted)groups.get(root).push({terms,value:rational(0)});
  }
  return [...groups.values()].flatMap(rows=>radialHomogeneousRows(radialRows(affineReduce(rows)),width));
}

// If CM is symmetric throughout the section, any rank-one pp^T in
// it has Cp proportional to p. Thus requiring CM to stay in the section
// preserves every rank-one member. With a congruence-diagonal section the
// available multipliers include all single-coordinate projections (in the
// unknown diagonal basis), so the surviving space is exactly their span.
function radialMultiplierSpan(section,space,labels) {
  const n=labels.length,slot=(i,j)=>String(i*n+j);
  const key=(i,j)=>gramKey(Number(labels[i]),Number(labels[j]));
  const equations=section.flatMap(A=>labels.flatMap((_,i)=>labels.slice(i+1).map((_,r)=>{
    const j=i+r+1;
    return {terms:labels.flatMap((_,k)=>[[slot(i,k),A[k][j]],[slot(j,k),qNeg(A[k][i])]]),value:0};
  })));
  const slots=labels.flatMap((_,i)=>labels.map((_,j)=>slot(i,j)));
  const constraints=radialRows(space).map(({terms})=>{
    const weights=new Map(terms);
    return labels.flatMap((_,i)=>labels.slice(i).flatMap((_,r)=>{
      const j=i+r,q=weights.get(key(i,j));return q?.[0]?[[i,j,q]]:[];
    }));
  });
  const names=section.map((_,i)=>String(i));
  const multipliers=affineKernel(affineReduce(equations),slots);
  if(multipliers.length===1)return section; // only scalar multiples of I
  const reduced=affineReduce(multipliers.flatMap(({terms})=>{
    const C=new Map(terms),product=(A,i,j)=>A.reduce((sum,row,k)=>{
      const q=C.get(slot(i,k));return q===undefined?sum:qAdd(sum,qMul(rational(q),row[j]));
    },rational(0));
    return constraints.map(row=>({terms:section.map((A,u)=>[names[u],row.reduce((sum,[i,j,q])=>
      qAdd(sum,qMul(q,product(A,i,j))),rational(0))]),value:0}));
  }));
  return affineKernel(reduced,names).map(({terms})=>section[0].map((row,i)=>row.map((_,j)=>
    terms.reduce((sum,[u,q])=>qAdd(sum,qMul(rational(q),section[Number(u)][i][j])),rational(0)))));
}

const radialGradient=({terms})=>{
  const rows=new Map(),add=(i,j,q)=>{
    if(!rows.has(i))rows.set(i,{terms:[],value:rational(0)});
    if(j==='0')rows.get(i).value=qNeg(q);else rows.get(i).terms.push([j,q]);
  };
  for(const [k,q] of terms) {
    const [i,j]=k.slice(2).split(':');
    if(i==='0')add(j,i,q);
    else if(i===j)add(i,j,qMul(q,rational(2)));
    else {add(i,j,q);add(j,i,q);}
  }
  return [...rows.values()];
};

// Work on the quotient by the common radical. Each lift acts on fewer
// coefficient variables than the previous lift; no root search is needed.
function radialHomogeneousRows(homogeneous,width=Infinity) {
  if(!homogeneous.length)return [];
  const quotient=affineReduce(homogeneous.flatMap(radialGradient));
  const {pivots}=quotient,n=pivots.length;
  const matrix=entry=>pivots.map(i=>pivots.map(j=>entry(gramKey(Number(i),Number(j)),i===j)));
  let relations;
  if(homogeneous.length===1) {
    const row=new Map(homogeneous[0].terms),Q=matrix((k,diag)=>qDiv(row.get(k)??rational(0),rational(diag?1:2)));
    if(!gramBlock(Q,Infinity) && !gramBlock(Q.map(r=>r.map(qNeg)),Infinity))return [];
  } else {
    const keys=new Set(pivots.flatMap((i,k)=>pivots.slice(k).map(j=>gramKey(Number(i),Number(j)))));
    const space=affineReduce(homogeneous.map(({terms})=>({terms:terms.filter(([k])=>keys.has(k)),value:0})));
    relations=radialSupportRows(space,pivots,width);
    if(!relations) {
      const dimension=keys.size-space.rank;
      // Congruence-diagonal sections have at most n independent readings.
      if(dimension>Math.max(n,2))return [];
      let section=affineKernel(space,[...keys]).map(({terms})=>{
        const row=new Map(terms.map(([k,q])=>[k,rational(q)]));
        return matrix(k=>row.get(k)??rational(0));
      });
      if(dimension>3 || dimension>=width)section=radialMultiplierSpan(section,space,pivots);
      if(section.length>=2 && section.length<=3 && section.length<width)section=radialParameterSpan(section);
      if(section.length===1 && matrixRows(section[0],pivots).rank!==1)section=[];
      if(section.length)relations=affineKernel(matrixRows(section.flat(),pivots),pivots);
    }
  }
  relations??=pivots.map(k=>({terms:[[k,1]]}));
  return relations.map(({terms})=>({terms:terms.flatMap(([k,c])=>
    radialTerms(quotient.rows[pivots.indexOf(k)]).map(([i,q])=>[i,qMul(rational(c),q)])),value:0}));
}

function radialSectionRows(equations) {
  const centre=affineReduce(equations.flatMap(radialGradient)),centred=!affineInconsistent(centre);
  // With no common centre, keep the affine marker when its full section
  // is narrow. A linear row in (h,x) restricts to the same row at h=1.
  if(!centred) {
    const count=new Set(['0',...equations.flatMap(({terms})=>terms.flatMap(([k])=>k.slice(2).split(':')))]).size;
    if(count*(count+1)/2-equations.length<=3) {
      const marked=equations.map(({terms,value})=>({terms:[['g:1:1',qNeg(value)],...terms.map(([k,q])=>{
        const [i,j]=k.slice(2).split(':').map(Number);return [gramKey(i+1,j+1),q];
      })],value:0}));
      const rows=radialHomogeneousRows(marked).map(({terms})=>({
        terms:terms.filter(([k])=>k!=='1').map(([k,q])=>[String(Number(k)-1),q]),
        value:qNeg(terms.find(([k])=>k==='1')?.[1]??rational(0))}));
      if(rows.length)return rows;
    }
  }
  const read=affineCoordinates(centre),origin=i=>centred?read(i).find(([k])=>!k)?.[1]??rational(0):rational(0);
  const translated=centred?radialQuadratics(equations,i=>i==='0'?radialFactor(i):[...radialFactor(i),['',origin(i)]]):equations;
  // Even without a common centre the whole row space can contain a
  // homogeneous subspace. Eliminate constant and linear columns first.
  const low=k=>k==='!' || radialLinear(k);
  const slice=affineReduce(translated.map(({terms,value})=>({terms:[['!',value],...terms],value:0})),
    (a,b)=>Number(low(b))-Number(low(a)) || a.localeCompare(b));
  const homogeneous=radialRows(slice).slice(slice.pivots.filter(low).length);
  return radialHomogeneousRows(homogeneous).map(({terms})=>({terms,
    value:terms.reduce((v,[i,q])=>qAdd(v,qMul(q,origin(i))),rational(0))}));
}

// Multipliers whose whole action is read from the input: s*x_j has no
// free quadratic coordinate for any j. Close the orbit of 1 by rank.
// The same words give either the entire product table or a module action.
function radialCyclicTable(slots,read,combine,positive) {
  const zero=rational(0),one=rational(1),ids=['0',...slots],obstructions=[];
  const key=(i,j)=>gramKey(Number(i),Number(j));
  const expansions=new Map();
  for(const j of slots) {
    const rows=new Map();
    for(const i of slots) {
      const k=key(i,j);
      if(!expansions.has(k))expansions.set(k,read(k));
      for(const [l,q] of expansions.get(k))if(l && !radialLinear(l)) {
        if(!rows.has(l))rows.set(l,[]);
        rows.get(l).push([i,q]);
      }
    }
    for(const row of rows.values()) {
      extendAffineBasis(obstructions,row);
      if(obstructions.length===slots.length)return;
    }
  }
  const generators=affineKernel(matrixRows(obstructions.map(row=>slots.map(i=>row.get(i)??zero)),slots),slots);
  const unit=i=>[[i,one]],scale=(q,u)=>u.map(([i,p])=>[i,qMul(q,p)]);
  const operators=generators.map(({terms})=>{
    const form=terms.map(([i,q])=>[i,rational(q)]);
    const columns=new Map([['0',form],...slots.map(j=>[j,
      combine(form.flatMap(([i,q])=>scale(q,expansions.get(key(i,j)))))
        .map(([k,p])=>[k?k.slice(4):'0',p])])]);
    return u=>combine(u.flatMap(([i,q])=>scale(q,columns.get(i))));
  });
  const basis=[new Map(unit('0'))],words=[{terms:unit('0')}];
  for(let parent=0;parent<words.length && words.length<ids.length;parent++)for(const apply of operators) {
    const terms=apply(words[parent].terms);
    if(extendAffineBasis(basis,terms))words.push({terms,parent,apply});
    if(words.length===ids.length)break;
  }
  const marker=k=>k.startsWith('@');
  const chart=affineCoordinates(affineReduce(words.map(({terms},i)=>({terms:[...terms,['@'+i,qNeg(one)]],value:0})),
    (a,b)=>Number(marker(a))-Number(marker(b)) || a.localeCompare(b)));
  const values=j=>{
    const columns=[unit(j)];
    for(const {parent,apply} of words.slice(1))columns.push(apply(columns[parent]));
    return columns;
  };
  const express=u=>combine(u.flatMap(([i,q])=>scale(q,chart(i))));
  if(words.length!==ids.length) {
    const columns=new Map(ids.map(i=>[i,values(i)]));
    const transitions=operators.map(apply=>words.map(({terms})=>express(apply(terms))));
    const coordinate=k=>Number(k.slice(1));
    const names=words.map((_,i)=>'@'+i);
    const action=(k,u)=>combine(u.flatMap(([i,q])=>scale(q,columns.get(i)[coordinate(k)])));
    const relations=[],queue=[];
    const add=u=>{if(extendAffineBasis(relations,u))queue.push(u);};
    // A word relation at 1 holds on every column. The transitions already
    // include commutation: T_s T_t 1 = T_t T_s 1 by symmetric products.
    for(const i of slots)for(const [a,apply] of operators.entries())
      for(const [j,u] of transitions[a].entries())
        add(combine([...apply(columns.get(i)[j]),...u.flatMap(([k,q])=>action(k,[[i,qNeg(q)]]))]));
    for(let i=0;i<queue.length && relations.length<ids.length;i++)for(const apply of operators)add(apply(queue[i]));
    radialObservedBasis(ids,names,combine,action,
      (k,l)=>express(action(k,words[coordinate(l)].terms)),relations,
      radialGuards(ids,positive));
    return {rows:relations.map(row=>({terms:[...row].filter(([i])=>i!=='0'),value:qNeg(row.get('0')??zero)}))};
  }
  const table=new Map();
  for(const [a,j] of slots.entries()) {
    const columns=values(j);
    for(const i of slots.slice(a))table.set(key(i,j),combine(chart(i).flatMap(([k,q])=>scale(q,columns[Number(k.slice(1))]))));
  }
  return {table};
}

function radialGuards(ids,extra) {
  const keys=new Set(ids);
  return [...ids.map(i=>[[i,rational(1)]]),...extra.map(u=>u.map(([i,q])=>[i||'0',q]))
    .filter(u=>u.every(([i])=>keys.has(i)))];
}

// The action is finite even when the readout module has open fibres.
// Remove nilpotent action, then discard characters blind to a guard.
function radialObservedBasis(ids,names,combine,action,product,basis,guards,regular=false) {
  const zero=rational(0),one=rational(1);
  const quotient=()=>affineReduce(basis.map(r=>({terms:[...r],value:0})));
  const reducing=form=>{
    const read=affineCoordinates(form);
    return u=>combine(u.flatMap(([i,q])=>read(i).map(([j,p])=>[j,qMul(q,p)])));
  };
  const form=quotient(),reduce=reducing(form),free=ids.filter(i=>!form.pivots.includes(i));
  let trace=new Map(names.map(k=>[k,free.reduce((s,j)=>
    qAdd(s,reduce(action(k,[[j,one]])).find(([l])=>l===j)?.[1]??zero),zero)]));
  const pair=(k,l)=>product(k,l).reduce((s,[i,q])=>qAdd(s,qMul(q,trace.get(i))),zero);
  // In the regular representation the guards are algebra elements.
  // Contract them into the trace instead of building their action kernels.
  if(regular)for(const u of guards)trace=new Map(ids.map(j=>[j,
    u.reduce((s,[i,q])=>qAdd(s,qMul(q,pair(i,j))),zero)]));
  const H=matrixRows(names.map(k=>names.map(l=>pair(k,l))),names);
  if(regular) {
    for(const {terms} of affineKernel(H,ids))extendAffineBasis(basis,terms.map(([i,q])=>[i,rational(q)]));
    return;
  }
  const kill=kernel=>{for(const terms of kernel) {
    const scalars=terms.map(([k,q])=>[k,rational(q)]);
    for(const i of ids)extendAffineBasis(basis,combine(scalars.flatMap(([k,q])=>action(k,[[i,q]]))));
  }};
  kill(affineKernel(H,names).map(r=>r.terms));
  const reduceClean=reducing(quotient()),discard=[];
  for(const guard of guards) {
    const actions=names.map(k=>new Map(reduceClean(action(k,guard))));
    for(const {terms} of affineKernel(matrixRows(ids.map(i=>actions.map(col=>col.get(i)??zero)),names),names))
      extendAffineBasis(discard,terms.map(([i,q])=>[i,rational(q)]));
    if(discard.length===names.length)break;
  }
  kill(discard.map(r=>[...r]));
}

// A linear row on the lift restricts, rather than projects, its span.
function radialRestrictLift(lift,relations,combine) {
  const indices=lift.map((_,i)=>String(i));
  const kernel=affineKernel(affineReduce(relations),indices);
  if(kernel.length===lift.length)return lift;
  return kernel.map(({terms})=>new Map(combine(terms.flatMap(([i,q])=>
    [...lift[Number(i)]].map(([k,p])=>[k,qMul(rational(p),rational(q))])))));
}

// Extend the shared products from a known domain by commutation, keeping
// a complement only for columns that are not read by existing coordinates.
function radialBorderStep(generators,domain,frame,product,combine,budget=Infinity) {
  const one=rational(1),zero=rational(0),unit=k=>[[k,one]],known=new Set(domain);
  const scale=(u,q)=>u.map(([i,p])=>[i,qMul(p,q)]);
  const border=k=>k.startsWith('!');
  const compare=(i,j)=>Number(border(j))-Number(border(i))||Number(i==='0')-Number(j==='0')||i.localeCompare(j);
  const column=(u,w)=>known.has(w)?product(u,w):unit('!'+u+'/'+w);
  const apply=(u,v)=>combine(v.flatMap(([w,q])=>scale(column(u,w),q)));
  const basis=new Map(),pure=[];
  let fill=0;
  const add=terms=>{
    const row=new Map(terms);
    while(row.size) {
      let p;
      for(const k of row.keys())if(p===undefined || compare(k,p)<0)p=k;
      const q=row.get(p),base=basis.get(p);
      row.delete(p);
      if(!base) {
        const normalized=scale([...row],qDiv(one,q));
        basis.set(p,normalized);
        if(!border(p))pure.push([...normalized,[p,one]]);
        fill+=row.size+1;
        return;
      }
      for(const [k,v] of base) {
        const c=qAdd(row.get(k)??zero,qNeg(qMul(q,v)));
        if(c[0])row.set(k,c);else row.delete(k);
      }
    }
  };
  if(frame.length!==domain.length)for(const [i,u] of generators.entries())
    for(const v of generators.slice(i+1))for(const w of domain) {
      add(combine([...apply(u,product(v,w)),...scale(apply(v,product(u,w)),qNeg(one))]));
      if(fill>budget)return null;
    }
  // Only relations already inside the frame have a defined next product.
  // Each added generator of that intersection is propagated exactly once.
  for(let i=0;i<pure.length;i++) {
    if(pure.length===frame.length)return;
    for(const u of generators) {
      add(apply(u,pure[i]));
      if(fill>budget)return null;
    }
  }
  const reduced=new Map(),read=k=>reduced.get(k)??unit(k);
  for(const p of [...basis.keys()].sort(compare).reverse()) {
    const row=combine(basis.get(p).flatMap(([k,q])=>scale(read(k),qNeg(q))));
    fill+=row.length;
    if(fill>budget)return null;
    reduced.set(p,row);
  }
  const space=frame.filter(i=>!basis.has(i)),spill=new Map();
  let next=frame.reduce((n,k)=>Math.max(n,Number(k)+1),0);
  const label=k=>{
    if(!border(k))return k;
    if(!spill.has(k))spill.set(k,String(next++));
    return spill.get(k);
  };
  const columns=new Map(generators.map(u=>[u,new Map(space.map(w=>[w,
    combine(column(u,w).flatMap(([k,q])=>scale(read(k),q))).map(([k,q])=>[label(k),q])]))]));
  return {space,tail:[...spill.values()],columns};
}

function radialBorderAction(names,frame,product,combine) {
  const generators=names.slice(1);
  let chart=radialBorderStep(generators,names,frame,product,combine);
  if(!chart)return;
  const {space,tail,columns}=chart;
  // The size of the formal tensor border is not its elimination cost.
  // Allow one sparse extension, bounding retained coefficients, not degree.
  if(tail.length) {
    const wide=tail.length*generators.length>space.length;
    const next=radialBorderStep(generators,space,[...space,...tail],(u,w)=>columns.get(u).get(w),combine,
      wide?2*space.length*space.length:Infinity);
    if(next===undefined)return;
    if(next)chart=next;
  }
  return radialReadableCore(chart.space,chart.columns,combine);
}
function radialReadableCore(free,columns,combine) {
  const zero=rational(0),known=new Set(free),actions=new Map(),annihilator=[],queue=[];
  const scale=(u,q)=>u.map(([i,p])=>[i,qMul(p,q)]);
  const add=u=>{if(extendAffineBasis(annihilator,u))queue.push(new Map(u));};
  for(const [u,C] of columns) {
    const outside=new Map();
    actions.set(u,new Map(free.map(w=>{
      const col=C.get(w);
      for(const [k,q] of col)if(!known.has(k)) {
        if(!outside.has(k))outside.set(k,[]);
        outside.get(k).push([w,q]);
      }
      return [w,col.filter(([k])=>known.has(k))];
    })));
    for(const row of outside.values())add(row);
  }
  // Descending common invariant subspace, computed on its ascending
  // annihilator. The arbitrary zero extension never acts on an unreadable column.
  for(let i=0;i<queue.length && annihilator.length<free.length;i++)for(const C of actions.values())
    add(free.map(w=>[w,C.get(w).reduce((s,[k,q])=>qAdd(s,qMul(q,queue[i].get(k)??zero)),zero)]));
  const core=affineKernel(affineReduce(annihilator.map(r=>({terms:[...r],value:0}))),free);
  if(!core.length)return;
  const ids=core.map(({terms})=>terms[0][0]),keep=new Set(ids);
  const action=new Map([...actions].map(([u,C])=>[u,new Map(core.map(({terms},i)=>[ids[i],
    combine(terms.flatMap(([w,q])=>scale(C.get(w),rational(q)))).filter(([k])=>keep.has(k))]))]));
  return {ids,action,cyclic:core.length===free.length,lift:new Map(core.map(({terms},i)=>
    [ids[i],terms.map(([k,q])=>[k,rational(q)])]))};
}

// Chord transport and finite actions use the same square-free support.
function radialTrim(p) {while(p.length && !p.at(-1)[0])p.pop();return p;}
function radialDivide(p,q) {
  const r=p.slice(),out=Array(Math.max(0,p.length-q.length+1)).fill(rational(0));
  while(r.length>=q.length) {
    const i=r.length-q.length,f=out[i]=qDiv(r.at(-1),q.at(-1));
    for(let j=0;j<q.length;j++)r[i+j]=qAdd(r[i+j],qNeg(qMul(f,q[j])));
    radialTrim(r);
  }
  return [out,r];
}
function radialGcd(p,q) {
  const monic=u=>u.map(a=>qDiv(a,u.at(-1)));
  while(q.length)[p,q]=[q,monic(radialDivide(p,q)[1])];
  return monic(p);
}
function radialSquareFree(p) {
  const gcd=radialGcd(p,p.slice(1).map((q,i)=>qMul(rational(i+1),q)));
  return gcd.length>1?radialDivide(p,gcd)[0]:p;
}
// A cyclic span needs just one relation at its head. Never truncate the
// local orbit at an intersection with another span: it may hide a Jordan link.
function radialSpectralRows(ids,C,apply,guard,add) {
  const covered=[];
  for(const i of ids) {
    if(covered.length===ids.length)break;
    let u=[[i,rational(1)]];
    if(!extendAffineBasis(covered,u))continue;
    const local=[],orbit=[];
    let growing=true;
    while(extendAffineBasis(local,u)) {
      if(orbit.length && growing)growing=extendAffineBasis(covered,u);
      orbit.push([String(orbit.length),u]);u=apply(C,u);
    }
    orbit.push([String(orbit.length),u]);
    const relation=new Map(radialPullback(orbit)[0]);
    const p=radialSquareFree(orbit.map(([j])=>relation.get(j)??rational(0)));
    if(guard && !p[0][0])p.shift();
    if(p.length<orbit.length)add(radialSum(p.flatMap((q,j)=>orbit[j][1].map(([k,t])=>[k,qMul(q,t)]))));
  }
}
// Quotient by the defining identities and by the radical of each generator.
// Commuting semisimple generators need no mixed trace table.
function radialOperatorSpan({ids,action,cyclic,cycles=[],guarded=false},Q,combine) {
  const one=rational(1),unit=k=>[[k,one]],generators=[...action.keys()];
  const scale=(u,q)=>u.map(([k,p])=>[k,qMul(p,q)]);
  const difference=(u,v)=>combine([...u,...scale(v,qNeg(one))]);
  const linear=(C,v)=>combine(v.flatMap(([k,q])=>scale(C.get(k),q)));
  const apply=(k,u)=>k==='0'?u:linear(action.get(k),u);
  const evaluate=(u,v)=>combine(u.flatMap(([k,q])=>scale(apply(k,v),q)));
  const relations=[],close=radialActionClosure(relations,generators,apply,combine,ids.length);
  close.commute((j,k)=>apply(j,unit(k)),ids);
  for(const [a,b] of cycles)for(const k of ids) {
    const run=path=>path.reduce((u,g)=>apply(g,u),unit(k));
    close.add(difference(run(a),run(b)));
  }
  // On each true coefficient direction Q[Q|lambda]=[Q|lambda]. Kill precisely
  // the images of these residuals, not the whole algebra if a factor fails.
  for(const [i,row] of Q.entries())for(const [j,u] of row.entries()) {
    const products=row.slice(0,Q.length).flatMap((v,k)=>v.length && Q[k][j].length?[[v,Q[k][j]]]:[]);
    if(!u.length && !products.length)continue;
    for(const k of ids)close.add(difference(combine(products.flatMap(([a,b])=>evaluate(a,evaluate(b,unit(k))))),evaluate(u,unit(k))));
  }
  for(const C of action.values()) {
    if(relations.length===ids.length)break;
    radialSpectralRows(ids,C,linear,guarded,close.add);
  }
  close.finish();
  if(!Q.length)return {relations};
  const form=affineReduce(relations.map(r=>({terms:[...r],value:0})),
    (i,j)=>Number(i==='0')-Number(j==='0')||i.localeCompare(j));
  const read=affineCoordinates(form),reduce=u=>combine(u.flatMap(([k,q])=>scale(read(k),q)));
  const free=ids.filter(i=>!form.pivots.includes(i));
  if(!free.length)return {relations};
  const probes=cyclic?['0']:free,pack=(j,u)=>u.map(([k,q])=>[j+'/'+k,q]);
  const induced=new Map(generators.map(g=>[g,new Map(free.map(k=>[k,reduce(apply(g,unit(k)))]))]));
  const step=(g,u)=>combine(u.flatMap(([jk,q])=>{
    const [j,k]=jk.split('/');return pack(j,scale(induced.get(g).get(k),q));
  }));
  const identity=probes.flatMap(j=>pack(j,unit(j))),basis=[new Map(identity)],words=[{u:identity}];
  for(let i=0;i<words.length;i++)for(const g of generators) {
    const u=step(g,words[i].u);
    if(extendAffineBasis(basis,u))words.push({u,g,i});
  }
  const names=words.map((_,i)=>String(i));
  return {names,words,step,identity,generators,linear,unit,scale};
}
// Pad to degree two. The incidence kernel gives all log-linear cycles;
// a basic dependence of an unsigned graph has coefficients 1 or 2.
function radialFactorCycles(factors) {
  const ends=factors.map(m=>!m?['0','0']:/^g:\d+:\d+$/.test(m)?radialEnds(m):['0',':'+m]);
  const kernel=radialPullback(ends.map((pair,i)=>['m'+i,pair.map(k=>[k,rational(1)])]));
  return kernel.map(u=>{
    const paths=[[],[]],d=u.some(([,q])=>q[1]===2n)?2n:1n;
    for(const [g,[n,b]] of u) {
      const count=(n<0n?-n:n)*d;
      assert(count%b===0n,'E-INTERNAL',{reason:'incidence-cycle'});
      for(let j=0n;j<count;j+=b)paths[Number(n<0n)].push(g);
    }
    return paths;
  });
}
function radialModuleRelations(ids,action,factors) {
  const cycles=factors?radialFactorCycles(factors):[];
  return radialOperatorSpan({ids,action,cycles,guarded:!!factors},[],radialSum).relations;
}
function radialReadoutAlgebra(module,Q,combine) {
  const {names,words,step,identity,generators,linear,unit,scale}=radialOperatorSpan(module,Q,combine);
  if(!words)return;
  const one=rational(1);
  const readWord=affineCoordinates(affineReduce(words.map(({u},i)=>
    ({terms:[...u,['@'+i,qNeg(one)]],value:0}))));
  const express=u=>combine(u.flatMap(([k,q])=>scale(readWord(k),q))).map(([k,q])=>[k.slice(1),q]);
  const transitions=new Map(generators.map(g=>[g,new Map(words.map(({u},i)=>[names[i],express(step(g,u))]))]));
  const table=new Map(names.map(j=>{
    const col=[unit(j)];
    for(const {g,i} of words.slice(1))col.push(linear(transitions.get(g),col[i]));
    return [j,col];
  }));
  const product=(i,j)=>table.get(j)[Number(i)];
  const multiply=(u,v)=>combine(u.flatMap(([i,q])=>v.flatMap(([j,p])=>scale(product(i,j),qMul(q,p)))));
  const coords=new Map([['0',unit('0')],...generators.map(g=>[g,express(step(g,identity))])]);
  return {names,times:multiply,form:u=>linear(coords,u)};
}

// The trace-one slice of the rectangular rank-one lift.
function radialAnchorAlgebra(input,ids,combine) {
  const n=ids.length,zero=rational(0),one=rational(1),unit=[['0',one]];
  if(!input.length || input.length>n)return;
  const section=input.map(({terms})=>{
    const row=new Map(terms),coefficient=(i,j)=>row.get(gramKey(Number(i),Number(j)))??zero;
    return ids.map(i=>[...ids.map(j=>i===j?coefficient(i,j):qDiv(coefficient(i,j),rational(2))),coefficient('0',i)]);
  });
  const sum=(u,v)=>combine([...u,...v]),scale=(u,q)=>u.map(([k,p])=>[k,qMul(p,q)]);
  const gram=(i,j)=>gramKey(i+1,j+1);
  const {basis,keys}=radialCompound(section,false);
  let lift=affineKernel(affineReduce(basis.map(row=>({terms:[...row],value:0}))),keys)
    .map(({terms})=>new Map(terms));
  const entries=key=>lift.flatMap((row,j)=>row.has(key)?[[String(j),rational(row.get(key))]]:[]);
  const traces=section.map(M=>M.reduce((z,row,i)=>qAdd(z,row[i]),zero));
  const liftChart=()=>{
    const contraction=section.map((_,i)=>combine(traces.flatMap((q,j)=>scale(entries(gram(i,j)),q))));
    const trace=combine(contraction.flatMap((u,i)=>scale(u,traces[i])));
    if(!trace.length)return;
    const span=[new Map(trace)],chosen=[];
    for(const [i,u] of contraction.entries())if(extendAffineBasis(span,u))chosen.push(i);
    const raw=['0',...chosen.map((_,i)=>String(i+1))];
    return {contraction,trace,chosen,span};
  };
  let chart=liftChart();
  // If c·p=0 at unit trace, the whole moment column C p vanishes.
  // This also makes products of contracted readouts independent of their representatives.
  const labels=section.map((_,i)=>String(i));
  while(chart && chart.chosen.length+1<labels.length) {
    const columns=chart.contraction.map(u=>new Map(u));
    const linear=affineKernel(matrixRows(lift.map((_,j)=>columns.map(u=>u.get(String(j))??zero)),labels),labels);
    const lifted=linear.flatMap(({terms})=>labels.map(i=>({terms:terms.flatMap(([j,q])=>
      scale(entries(gram(Number(i),Number(j))),rational(q))),value:0})));
    const next=radialRestrictLift(lift,lifted,combine);
    if(next===lift)break;
    lift=next;chart=liftChart();
  }
  if(!chart)return;
  const {chosen,contraction,trace,span}=chart;
  const vectors=[trace,...chosen.map(i=>contraction[i])];
  for(const k of keys)if(span.length<lift.length) {
    const u=entries(k);if(extendAffineBasis(span,u))vectors.push(u);
  }
  const frame=vectors.map((_,i)=>String(i)),raw=frame.slice(0,chosen.length+1);
  const coordinates=affineCoordinates(affineReduce(vectors.map((u,i)=>
    ({terms:[...u,['@'+i,qNeg(one)]],value:0}))));
  const read=u=>combine(u.flatMap(([k,q])=>scale(coordinates(k),q))).map(([k,q])=>[k.slice(1),q]);
  const table=new Map(chosen.flatMap((i,a)=>chosen.slice(a).map((j,r)=>[gram(a,r+a),read(entries(gram(i,j)))])));
  const product=(i,j)=>i==='0'||j==='0'?[[i==='0'?j:i,one]]:table.get(gram(Number(i)-1,Number(j)-1));
  const action=radialBorderAction(raw,frame,product,combine);
  if(!action)return;
  const coeff=contraction.map(read);
  const readForm=f=>combine(coeff.flatMap((u,i)=>scale(u,f(i))));
  const rectangular=ids.map((_,i)=>Array.from({length:n+1},(_,j)=>readForm(k=>section[k][i][j])));
  const algebra=radialReadoutAlgebra(action,rectangular,combine);
  if(!algebra)return;
  const {names,times,form}=algebra,Q=rectangular.map(row=>row.map(form));
  const value=form(readForm(i=>input[i].value)),scalar=ids.map(()=>[]);
  let rest=unit,a=[],b=[];
  for(const [i,row] of Q.entries()) {
    const q=times(rest,row[i]);if(!q.length)continue;
    // q*b*q=q gives its support idempotent without splitting the algebra.
    const q2=times(q,q),columns=names.map(k=>new Map(times(q2,[[k,one]]))),target=new Map(q);
    const solve=affineReduce(names.map(k=>({terms:names.map((j,l)=>[j,columns[l].get(k)??zero]),value:target.get(k)??zero})));
    if(affineInconsistent(solve))return;
    const e=times(q,solve.pivots.map((k,j)=>[k,solve.rows[j].get('')]));
    rest=sum(rest,scale(e,qNeg(one)));
    a=sum(a,scale(times(e,row[n]),qNeg(one)));b=sum(b,times(q,value));
    for(const j of ids.keys())scalar[j]=sum(scalar[j],times(e,row[j]));
    if(!rest.length)break;
  }
  if(!rest.length)return {names,times,scalar,a,b};
}

// One partial module over A[T]/(T²-aT-b), whether A is a single named
// anchor or a finite family. Discard unrepresented quadratic columns.
function radialAnchorModule(input,ids,combine,guards,{names,times,scalar,a,b}) {
  const one=rational(1),tag=k=>'@'+k,marked=k=>k.startsWith('@'),keys=[...names,...names.map(tag)];
  const label=(i,j)=>i+'/'+j,unit=i=>[[i,one]];
  const lift=(u,j)=>u.map(([k,q])=>[label(k,j),q]);
  const term=(i,k)=>radialLinear(k)?label(i,k.slice(4)):'q'+label(i,k);
  const compare=(i,j)=>Number(!i.startsWith('q'))-Number(!j.startsWith('q'))||i.localeCompare(j);
  const table=new Map(keys.flatMap((i,k)=>keys.slice(k).map(j=>{
    const u=times(unit(marked(i)?i.slice(1):i),unit(marked(j)?j.slice(1):j));
    const raised=v=>v.map(([l,q])=>[tag(l),q]);
    return [label(i,j),marked(i)&&marked(j)?[...times(u,b),...raised(times(u,a))]:marked(i)||marked(j)?raised(u):u];
  })));
  const product=(i,j)=>table.get(label(i,j))??table.get(label(j,i));
  const action=(i,u)=>combine(u.flatMap(([k,q])=>{
    const [j,l]=k.split('/');return lift(product(i,j),l).map(([m,p])=>[m,qMul(p,q)]);
  }));
  const columns=keys.flatMap(k=>ids.map(i=>label(k,i)));
  const scope=keys.flatMap(k=>input.map(({terms,value})=>({terms:[
    ...terms.map(([j,q])=>[term(k,j),q]),[label(k,'0'),qNeg(value)]],value:0})));
  const guardRows=guards.map(u=>u.map(([i,q])=>[label('0',i),q]));
  const relations=[],basis=[],square=k=>k.startsWith('q');
  const include=u=>{
    u=combine(u);
    if(!extendAffineBasis(relations,u))return;
    scope.push({terms:u,value:0});
    for(const j of ids.slice(1))scope.push({terms:u.map(([k,q])=>{
      const [a,i]=k.split('/');return [term(a,gramKey(Number(i),Number(j))),q];
    }),value:0});
  };
  const t=scalar.flatMap((u,i)=>lift(u,ids[i+1]));
  const anchor=[...t,[label(tag('0'),'0'),qNeg(one)]];
  for(const k of keys)include(action(k,anchor));
  // Conditional affine relations may reduce a quadratic even when no
  // rational affine row survived projection yet. Lift each new independent
  // relation once; the loop is bounded by the size of the readout module.
  for(;;) {
    const chart=affineReduce(scope,compare);
    for(const {terms} of radialRows(chart).slice(chart.pivots.filter(square).length))extendAffineBasis(basis,terms);
    radialObservedBasis(columns,keys,combine,action,product,basis,guardRows);
    const rank=relations.length;
    for(const row of basis)include([...row]);
    if(relations.length===rank || relations.length===columns.length)break;
  }
  const reduced=affineReduce(basis.map(r=>({terms:[...r],value:0})),
    (i,j)=>Number(marked(j))-Number(marked(i))||i.localeCompare(j));
  return radialRows(reduced).slice(reduced.pivots.filter(marked).length).flatMap(({terms})=>{
    const result=new Map();
    for(const [k,q] of terms) {
      const [a,i]=k.split('/');
      if(!result.has(a))result.set(a,{terms:[],value:0});
      const row=result.get(a);if(i==='0')row.value=qNeg(q);else row.terms.push([i,q]);
    }
    return [...result.values()];
  });
}

// A rank-one Q is supported in one block of the common off-diagonal
// support graph; its linear column is in the same image. Intersect the
// affine input row space with that support (never project away other terms).
function radialAnchorSections(input,slots) {
  const forest=components(),pairs=new Map();
  for(const {terms} of input)for(const [k] of terms)if(!pairs.has(k)) {
    const [i,j]=k.slice(2).split(':');pairs.set(k,[i,j]);
    if(i!=='0' && i!==j)forest.join(i,j);
  }
  const supports=new Map();
  for(const i of slots) {
    const root=forest.find(i);
    if(!supports.has(root))supports.set(root,[]);
    supports.get(root).push(i);
  }
  if(supports.size===1)return [{input,slots}];
  return [...supports].flatMap(([root,slots])=>{
    const inside=k=>forest.find(pairs.get(k)[1])===root;
    const form=affineReduce(input,(i,j)=>Number(inside(i))-Number(inside(j))||i.localeCompare(j));
    const rows=radialRows(form).slice(form.pivots.filter(k=>!inside(k)).length);
    return rows.length?[{input:rows,slots}]:[];
  });
}

function radialAnchoredRows(reduced,slots,read,combine,positive) {
  const ids=['0',...slots],one=rational(1),input=radialRows(reduced);
  const guards=radialGuards(ids,positive),solve=algebra=>radialAnchorModule(input,ids,combine,guards,algebra);
  const times=(u,v)=>combine(u.flatMap(([,q])=>v.map(([i,p])=>[i,qMul(q,p)])));
  const named=slots.flatMap((t,i)=>{
    const linear=gramKey(0,Number(t)),square=read(gramKey(Number(t),Number(t)));
    if(square.some(([k])=>k && k!==linear))return [];
    const parts=new Map(square),constant=q=>q?.[0]?[['0',q]]:[];
    return solve({names:['0'],times,scalar:slots.map((_,j)=>i===j?[['0',one]]:[]),
      a:constant(parts.get(linear)),b:constant(parts.get(''))});
  });
  if(named.some(row=>row.terms.length || rational(row.value)[0]))return named;
  return radialAnchorSections(input,slots).flatMap(({input,slots:local})=>{
    const algebra=radialAnchorAlgebra(input,local,combine);
    if(!algebra)return [];
    const index=new Map(local.map((k,i)=>[k,i]));
    return solve({...algebra,scalar:slots.map(k=>algebra.scalar[index.get(k)]??[])});
  });
}

// Close a finite table by its input residuals and the operator commutators.
function radialActionClosure(basis,names,action,combine,dimension=names.length+1) {
  const queue=[],add=u=>{if(extendAffineBasis(basis,u))queue.push(u);};
  const commute=(product,space=names)=>{
    for(const [a,i] of names.entries())for(const j of names.slice(a+1))for(const k of space) {
      if(basis.length>=dimension)return;
      add(combine([...action(i,product(j,k)),...action(j,product(i,k)).map(([l,q])=>[l,qNeg(q)])]));
    }
  };
  const finish=()=>{for(let a=0;a<queue.length && basis.length<dimension;a++)for(const i of names)add(action(i,queue[a]));};
  return {add,commute,finish};
}
function radialSum(terms) {
  const sum=new Map(),zero=rational(0);
  for(const [i,q] of terms)sum.set(i,qAdd(sum.get(i)??zero,q));
  return [...sum].filter(([,q])=>q[0]);
}
function radialFiniteRows(reduced,positive) {
  const slots=[...new Set(reduced.columns
    .flatMap(k=>k.slice(2).split(':')))].filter(k=>k!=='0').sort();
  if(!slots.length)return [];
  const ids=['0',...slots],one=rational(1),readout=affineCoordinates(reduced);
  const combine=radialSum;
  const complete=reduced.rank===slots.length*(slots.length+1)/2;
  // A global multiplier needs one independent leading row per readout.
  const built=complete?{table:new Map(reduced.pivots.map(k=>[k,readout(k).map(([i,q])=>[i?i.slice(4):'0',q])]))}:
    reduced.rank>=slots.length?radialCyclicTable(slots,readout,combine,positive):undefined;
  if(!built?.table)return [...(built?.rows??[]),...radialAnchoredRows(reduced,slots,readout,combine,positive)];
  const {table}=built;
  const product=(i,j)=>i==='0'||j==='0'?[[i==='0'?j:i,one]]:table.get(gramKey(Number(i),Number(j)));
  const times=(i,u)=>combine(u.flatMap(([j,q])=>product(i,j).map(([k,p])=>[k,qMul(q,p)])));
  const basis=[],close=radialActionClosure(basis,slots,times,combine);
  // Synthesized products are consequences, not a substitute for input.
  if(!complete)for(const {terms,value} of radialRows(reduced)) {
    close.add(combine([['0',qNeg(value)],...terms.flatMap(([k,q])=>{
      const [a,b]=k.slice(2).split(':');return product(a,b).map(([i,p])=>[i,qMul(q,p)]);
    })]));
    if(basis.length===ids.length)return [{terms:[],value:1}];
  }
  close.commute(product);
  close.finish();
  if(basis.length===ids.length)return [{terms:[],value:1}];
  radialObservedBasis(ids,ids,combine,times,product,basis,radialGuards(ids,positive),true);
  return basis.map(row=>radialDehomogenize([...row],'0'));
}

// Split only common factors of the supplied bases. Each split lowers their
// product and preserves every formal product; no prime factors are sought.
function radialLogColumns(constants) {
  const parts=new Map(),add=(base,col,sign=1n)=>{
    if(base===1n)return;
    if(!parts.has(base))parts.set(base,new Map());
    const row=parts.get(base);
    for(const [i,n] of col) {
      const p=(row.get(i)??0n)+sign*n;if(p)row.set(i,p);else row.delete(i);
    }
    if(!row.size)parts.delete(base);
  };
  for(const [i,[n,d]] of constants.entries()) {
    add(n,[[i,1n]]);add(d,[[i,-1n]]);
  }
  for(;;) {
    let split=false;
    const keys=[...parts.keys()];
    pairs:for(const [i,a] of keys.entries())for(const b of keys.slice(i+1)) {
      let x=a,y=b;while(y)[x,y]=[y,x%y];
      if(x===1n)continue;
      const u=parts.get(a),v=parts.get(b);parts.delete(a);parts.delete(b);
      add(a/x,u);add(b/x,v);add(x,u);add(x,v);split=true;break pairs;
    }
    if(!split)return [...parts];
  }
}

// Read a rational ratio only after cancelling formal powers. Fractional
// powers are tested as exact integer powers, never evaluated as real roots.
function radialExactRatio(terms,bases) {
  let n=1n,d=1n,bits=0n;
  for(const [k,[p,q]] of terms) {
    const base=bases[Number(k.slice(1))],width=BigInt(base.toString(2).length-1);
    let r=base;
    if(q>1n) {
      if(q>width)return;
      if(q===2n)r=integerRoot(base);
      else {
        r=0n;
        for(let bit=1n<<(width/q);bit;bit>>=1n)if((r+bit)**q<=base)r+=bit;
      }
      if(r**q!==base)return;
    }
    const exponent=p<0n?-p:p;
    bits+=BigInt(r.toString(2).length)*exponent;
    if(bits>16384n)return; // Do not materialize oversized derived coefficients.
    if(p<0n)d*=r**exponent;else n*=r**exponent;
  }
  return rational(n,d);
}

// Projective key for both quotient readings and coefficient functionals.
function radialRay(u) {
  const c=u[0][1];
  return [JSON.stringify(u.map(([i,q])=>[i,qText(qDiv(q,c))])),c];
}
function radialOrientedRays(columns) {
  const rays=new Map();
  for(const [i,col] of columns) {
    const [label,c]=radialRay(col),ray=(c[0]<0n?'-':'+')+label;
    if(!rays.has(ray))rays.set(ray,[]);
    rays.get(ray).push([i,c]);
  }
  return rays.values();
}
// A reduced family splits along the supports of its fundamental circuits.
// The same direct sum works for a row space and for its quotient columns.
function radialComponents(family,coordinates) {
  const forest=components(),groups=new Map();
  for(const item of family)for(const [i] of coordinates(item))forest.join(item,i);
  for(const item of family) {
    const root=forest.find(item);
    if(!groups.has(root))groups.set(root,[]);
    groups.get(root).push(item);
  }
  return groups.values();
}
// Every existing monomial on one ray contributes one exponent relation.
// Such relations are simultaneous, including those hidden by row mixing.
function radialProductRows(reduced,extra,substituted) {
  const read=affineCoordinates(reduced),one=rational(1),rays=new Map(),relations=[],constants=[];
  const slots=[...new Set(reduced.columns.flatMap(k=>k.slice(2).split(':')))].filter(i=>i!=='0').sort();
  const unit='g:0:0',monomials=[...new Set([unit,...reduced.columns,
    ...slots.flatMap(i=>[gramKey(0,Number(i)),gramKey(Number(i),Number(i))])])];
  const ordered=u=>u.sort(([a],[b])=>a.localeCompare(b));
  const key=u=>JSON.stringify(u.map(([k,q])=>[k,qText(q)]));
  const factorsOf=k=>k.slice(2).split(':').filter(i=>i!=='0');
  const exponent=(k,q)=>factorsOf(k).map(i=>[i,q]);
  const rayOf=new Map();
  for(const k of monomials) {
    const u=k===unit?[['',one]]:ordered(read(k));
    if(!u.length)return;
    const [label,c]=radialRay(u);
    rayOf.set(k,label);
    const prior=rays.get(label);
    if(!prior){rays.set(label,{k,c,u});continue;}
    const ratio=qDiv(c,prior.c);if(ratio[0]<0n)return;
    relations.push([...exponent(k,one),...exponent(prior.k,qNeg(one))]);constants.push(ratio);
  }
  const pure=reduced.rank===relations.length;
  for(const [terms,c] of extra){relations.push([...terms]);constants.push(c);}
  if(!relations.length && pure)return [];
  const factors=radialLogColumns(constants),marker=k=>k.startsWith('@');
  for(const [j,[,terms]] of factors.entries())for(const [i,p] of terms)relations[i].push(['@'+j,-p]);
  const form=affineReduce(relations.map(terms=>({terms,value:0})),
    (a,b)=>Number(marker(a))-Number(marker(b))||a.localeCompare(b));
  if(form.pivots.some(marker))return;
  const chart=affineCoordinates(form),bases=factors.map(([n])=>n),groups=new Map(),rows=[];
  const zero=rational(0),summed=terms=>ordered(radialSum(terms));
  // Index a Laurent character modulo rational gain. The same index serves
  // both the input monomials and their translations by affine targets.
  const locate=(terms,create=true)=>{
    const u=summed(terms),label=key(u.filter(([k])=>!marker(k)));
    const group=groups.get(label)??[],offset=new Map(u.filter(([k])=>marker(k)));
    for(const entry of group) {
      const other=entry.offset,difference=[...new Set([...offset.keys(),...other.keys()])].map(k=>[k,
        qAdd(offset.get(k)??zero,qNeg(other.get(k)??zero))]).filter(([,q])=>q[0]);
      const gain=radialExactRatio(difference,bases);if(gain)return [entry,gain];
    }
    if(!create)return [];
    const entry={offset};group.push(entry);groups.set(label,group);return [entry,one];
  };
  for(const i of monomials) {
    const [entry,gain]=locate(factorsOf(i).flatMap(chart)),j=entry.first;
    if(!j){entry.first=i;continue;}
    if(rayOf.get(i)!==rayOf.get(j))rows.push(j===unit?{terms:[[i,one]],value:gain}:
      {terms:[[i,one],[j,qNeg(gain)]],value:zero});
  }
  if(rows.length || pure)return rows;
  const blocks=radialComponents([...rays.values()],port=>port.u),minus=qNeg(one);
  groups.clear();
  const initial=extra.length,ratios=[],joins=[],powers=terms=>terms.flatMap(([i,p])=>chart(i).map(([k,q])=>[k,qMul(p,q)]));
  for(const block of blocks)if(block.length>=3)
    for(const {k:d} of block)for(const {k,u} of block) {
      const diff=[...exponent(k,one),...exponent(d,minus)];
      const [entry,gain]=locate(powers(diff));
      const image=u.map(([i,q])=>[d+'/'+i,qDiv(q,gain)]);
      if(!entry.image){entry.image=image;entry.diff=diff;ratios.push(entry);}
      else joins.push({terms:[...image,...entry.image.map(([i,q])=>[i,qNeg(q)])],value:0});
    }
  // The local rows are already reduced. Only equal ratios in different
  // charts need a new equation; unshared coordinates stay independent.
  const project=affineCoordinates(affineReduce(joins)),lines=new Map();
  for(const entry of ratios) {
    const {diff,image}=entry;
    const u=entry.image=summed(image.flatMap(([i,p])=>project(i).map(([k,q])=>[k,qMul(p,q)])));
    if(!u.length)return;
    const [label,c]=radialRay(u),prior=lines.get(label);
    if(!prior){lines.set(label,{diff,c});continue;}
    const gain=qDiv(c,prior.c);if(gain[0]<0n)return;
    const terms=[...diff,...prior.diff.map(([i,q])=>[i,qNeg(q)])];
    if(summed(powers(terms)).some(([i])=>!marker(i)))extra.push([terms,gain]);
  }
  const targets=['0',...slots];
  for(const d of targets) {
    const images=[];
    for(const i of targets) {
      const [entry,gain]=locate(powers([[i,one],[d,minus]].filter(([j])=>j!=='0')),false);
      if(entry)images.push([i,entry.image.map(([k,q])=>[k,qMul(q,gain)])]);
    }
    if(images.length>2)for(const {terms,value} of radialPullback(images).map(radialAffineRow))
      rows.push({terms:terms.map(([i,q])=>[gramKey(0,Number(i)),q]),value});
  }
  if(rows.length || extra.length>initial || reduced.pivots.some(radialLinear))return rows;
  return radialUnitRows(reduced,substituted);
}
const radialEnds=k=>k.slice(2).split(':');
function radialStars(columns) {
  const stars=new Map();
  const connect=(i,j)=>{if(!stars.has(i))stars.set(i,new Set());stars.get(i).add(j);};
  for(const k of columns) {
    const [i,j]=radialEnds(k);connect(i,j);connect(j,i);
  }
  return stars;
}
// Intersect a homogeneous relation space with a coordinate support.
function radialInterior(rows,inside) {
  const chart=affineReduce(rows,(a,b)=>Number(inside(a))-Number(inside(b)) || a.localeCompare(b));
  return chart.pivots.flatMap((p,t)=>inside(p)?[radialTerms(chart.rows[t])]:[]);
}
function radialDehomogenize(u,unit) {
  return {terms:u.filter(([j])=>j!==unit),value:qNeg(u.find(([j])=>j===unit)?.[1]??rational(0))};
}
// Intersect V R with d Sym² for each positive coordinate d, including
// the unit. Only leading collisions and their descendants can contribute.
function radialOverlapRows(input,d) {
  const unit='g:0:0',rows=[];
  input=input.map(r=>r.value[0]?{terms:[...r.terms,[unit,qNeg(r.value)]],value:0}:r);
  const ends=new Map(input.flatMap(r=>r.terms.map(([k])=>[k,radialEnds(k)])));
  const has=k=>ends.get(k).includes(d);
  // Lex on sorted numeric pairs is multiplicative away from d.
  const chart=affineReduce(input,(a,b)=>Number(has(a))-Number(has(b)) ||
    ends.get(a)[0]-ends.get(b)[0] || ends.get(a)[1]-ends.get(b)[1]);
  const rules=new Map(chart.pivots.map((p,t)=>[p,radialTerms(chart.rows[t])]));
  const queue=new Set(),multiples=[];
  const enqueue=(a,b,c)=>{
    const key=[a,b,c].sort().join(':');queue.add(key);return '!'+key;
  };
  for(const [a,adj] of radialStars(chart.pivots))if(a!==d && adj.size>1)
    for(const b of adj)for(const c of adj)if(b<c && b!==d && c!==d)enqueue(a,b,c);
  // A Set iterator visits newly reached lower monomials once.
  for(const key of queue) {
    const triple=key.split(':');
    for(const m of new Set(triple)) {
      const pair=triple.slice();pair.splice(pair.indexOf(m),1);
      const rule=rules.get(gramKey(...pair.map(Number)));if(!rule)continue;
      multiples.push({terms:rule.map(([k,q])=>{
        const [a,b]=ends.get(k);
        if(has(k))return [gramKey(Number(a===d?b:a),Number(m)),q];
        return [enqueue(a,b,m),q];
      }),value:0});
    }
  }
  for(const block of radialComponents(multiples,r=>r.terms)) {
    if(!block.some(r=>r.terms.some(([k])=>k[0]!=='!')))continue;
    for(const u of radialInterior(block,k=>k[0]!=='!'))rows.push(radialDehomogenize(u,unit));
  }
  return rows;
}
// Close the quadratic space on the original slots, never the cubic lift.
function radialPositiveClosure(reduced,compare,substituted) {
  const extra=[];
  for(;;) {
    const count=extra.length,rows=radialProductRows(reduced,extra,substituted);
    if(!rows)return;
    if(extra.length>count)continue;
    if(!rows.length)return reduced;
    const next=affineReduce([...radialRows(reduced),...rows],compare);
    if(affineInconsistent(next))return;
    if(next.rank===reduced.rank)return reduced;
    reduced=next;
  }
}
// Orthogonality here means a product vanishes in the quadratic quotient.
// S -> S^perp -> S^perp-perp gives the largest equivalent guard space.
function radialUnitRows(reduced,substituted) {
  const read=affineCoordinates(reduced),stars=radialStars(reduced.columns);
  const pivotEnds=new Set(reduced.pivots.flatMap(radialEnds));
  const key=(i,j)=>i==='0'&&j==='0'?'':gramKey(Number(i),Number(j));
  const basis=reduced.rows.slice(0,reduced.rank),guards=new Map();
  const add=(space,safe)=>{
    if(!space.length)return;
    const id=JSON.stringify(space.map(u=>radialRay(u)[0]));
    if(safe || !guards.has(id))guards.set(id,{space,safe});
  };
  for(const u of substituted)if(u.length>1)add([u.map(([i,q])=>[i||'0',q])],true);
  for(const [i,adj] of stars) {
    if(adj.size<2)continue;
    // Polarize the whole row space along i. A square contributes twice.
    const cols=new Map();
    for(const j of adj) {
      const k=key(i,j);
      cols.set(j,basis.flatMap((row,t)=>{
        const q=row.get(k);return q?.[0]?[[t,i===j?qAdd(q,q):q]]:[];
      }));
    }
    const slice=basis.map(()=>({terms:[],value:0}));
    for(const [j,col] of cols)for(const [t,q] of col)slice[t].terms.push([j,q]);
    const space=radialRows(affineReduce(slice)).map(r=>r.terms);
    if(space.length===adj.size)continue; // individual radii already handled
    const seed=part=>add(part,part.some(u=>u.every(([,q])=>q[0]>0n)));
    seed(space);
    for(const part of radialComponents(space,u=>u))if(part.length<space.length && part[0].length>1)seed(part);
    // Positive dual rays are safe subspaces even if the star is larger.
    for(const u of radialOrientedRays(cols))if(u.length>1)add([u],true);
  }
  // Two flattenings of the same product tensor: common kernel and span.
  const polar=space=>{
    const support=new Set(space.flatMap(u=>u.map(([i])=>i)));
    const targets=new Set([...support].flatMap(i=>[i,...stars.get(i)??[]]));
    const {products,kernel}=radialProductMap(space,targets,(i,j)=>read(key(i,j)));
    // If S vanished, every original monomial would still be strictly
    // positive in U/[SV]. Check pivot images too, not only free ones.
    const nonzero=()=>{
      const quotient=affineReduce(products),project=affineCoordinates(quotient);
      if(radialRows(quotient).some(r=>r.terms.every(([,q])=>q[0]>0n)))return true;
      return reduced.pivots.some(k=>{
        const terms=read(k).flatMap(([i,q])=>project(i||'#').map(([j,p])=>[j,qMul(q,p)]));
        return radialSum(terms).every(([,q])=>q[0]<0n);
      });
    };
    return {kernel,nonzero,products};
  };
  const directions=[];
  const affine=[...guards.values()].flatMap(({space,safe})=>{
    const line=space.length===1 && space[0].length>1;
    const active=space.some(u=>u.some(([i])=>pivotEnds.has(i)));
    if(!active && !line)return [];
    const side=polar(space);
    if(line && !safe)safe=side.nonzero();
    if(line)directions.push({u:space[0],safe,products:side.products});
    if(!active)return [];
    const kernel=side.kernel();
    if(!kernel.length || safe)return kernel;
    const opposite=polar(kernel),dual=opposite.kernel();
    if(opposite.nonzero())return dual;
    if(polar(dual).nonzero())return kernel;
    // Even without a guard, the intersection squares to zero.
    return polar([...kernel,...dual]).kernel();
  }).map(radialAffineRow);
  if(affine.length)return affine.map(({terms,value})=>({terms:terms.map(([i,q])=>[gramKey(0,Number(i)),q]),value}));
  if(reduced.rank<2)return [];
  const input=radialRows(reduced),ids=new Set(stars.keys());
  if(input.some(r=>r.value[0]))ids.add('0');
  const rows=[...ids].flatMap(d=>radialOverlapRows(input,d)),conditional=[];
  // A certified linear guard is just another coordinate. Change basis
  // for the projection only, and pull every resulting equation back.
  for(const {u,safe,products} of directions) {
    if(!u.every(([i])=>ids.has(i) || i==='0'))continue;
    const [d,c]=u.find(([i])=>i!=='0');
    // d -> -u/c is its own inverse, including an affine offset.
    const reflected=u.map(([i,q])=>[i==='0'?'':i,qNeg(qDiv(q,c))]);
    const change=i=>i===d?reflected:radialFactor(i);
    const projected=radialQuadratics(radialOverlapRows(radialQuadratics(input,change),d),change);
    if(safe){rows.push(...projected);continue;}
    // Keep g F = 0 conditional. Reduce both [g V] and [F] in the same
    // quotient before combining projections from unrelated directions.
    for(const {terms,value} of projected) {
      const residual=radialSum([['#',qNeg(value)],...terms.flatMap(([i,p])=>
        read(i).map(([k,q])=>[k||'#',qMul(p,q)]))]);
      if(residual.length)conditional.push({residual,products});
    }
  }
  return rows.concat(radialTensorRows(conditional,reduced.pivots.map(read)));
}
// Independent residuals cannot cooperate: projecting to their dual
// coordinate would already give a positive guard in a single [g V].
function radialTensorRows(conditional,pivots=[]) {
  if(conditional.length<2)return [];
  const images=conditional.map(({residual},i)=>[String(i),residual]);
  const active=new Set(radialPullback(images).flatMap(u=>u.map(([i])=>i)));
  const tensor=[];
  for(const i of active) {
    const {residual,products}=conditional[i];
    for(const {terms} of products)tensor.push({value:0,terms:terms.flatMap(([i,p])=>
      residual.map(([j,q])=>[i+'/'+j,qMul(p,q)]))});
  }
  if(!tensor.length)return [];
  // m may itself be a pivot. Take the kernel of F -> [m tensor F]
  // across all blocks; m need not be supported in just one of them.
  const support=new Map(),charts=new Map();
  for(const block of radialComponents(tensor,r=>r.terms)) {
    const reduced=affineReduce(block),read=affineCoordinates(reduced);
    for(const k of reduced.columns) {
      const [i,j]=k.split('/');
      if(!support.has(i))support.set(i,new Set());
      support.get(i).add(j);charts.set(k,read);
    }
  }
  const product=(i,j)=>{const k=i+'/'+j;return charts.get(k)(k);};
  const guards=[...support.keys()].map(i=>[[i,rational(1)]]);
  for(const u of pivots)if(u.length>1)guards.push(u.map(([k,q])=>[k||'#',q]));
  return guards.flatMap(u=>{
    const targets=[...support.get(u[0][0])??[]].filter(j=>u.every(([i])=>support.get(i)?.has(j)));
    return radialProductMap([u],targets,product).kernel().map(v=>radialDehomogenize(v,'#'));
  });
}
// Both ordinary and conditional annihilators are kernels of a product map.
function radialProductMap(space,targets,read) {
  const products=[];
  const images=[...targets].map(j=>[j,space.flatMap((u,t)=>{
    const terms=radialSum(u.flatMap(([i,p])=>read(i,j).map(([k,q])=>[k||'#',qMul(p,q)])));
    if(terms.length)products.push({terms,value:0});
    return terms.map(([k,q])=>[t+'/'+k,q]);
  })]);
  return {products,kernel:()=>radialPullback(images)};
}
function radialAffineRow(u) {
  return radialDehomogenize(u,'0');
}
function radialPullback(images) {
  const transposed=new Map();
  for(const [j,u] of images)for(const [column,q] of u) {
    if(!transposed.has(column))transposed.set(column,[]);
    transposed.get(column).push([j,q]);
  }
  const image=affineReduce([...transposed.values()].map(terms=>({terms,value:0})));
  return affineKernel(image,images.map(([j])=>j)).map(({terms})=>terms.map(([i,q])=>[i,rational(q)]));
}
function radialSection(equations,positiveRadii=false) {
  const compare=(a,b)=>Number(radialLinear(a))-Number(radialLinear(b)) || a.localeCompare(b);
  let linear=affineReduce([]);
  for(;;) {
    const read=affineCoordinates(linear);
    let reduced=affineReduce(radialQuadratics(equations,i=>i==='0'?radialFactor(i):read(i)),compare);
    if(affineInconsistent(reduced))return;
    const substituted=linear.pivots.map(read);
    if(positiveRadii)reduced=radialPositiveClosure(reduced,compare,substituted);
    if(!reduced)return;
    const basis=radialRows(reduced),added=[];
    for(const {terms,value} of basis) {
      if(terms.every(([k])=>radialLinear(k)))added.push({terms:terms.map(([k,q])=>[k.slice(4),q]),value});
      else if(!positiveRadii && terms.length===1) {
        const [k,q]=terms[0],[i,j]=k.slice(2).split(':');if(i!==j)continue;
        const square=qDiv(value,q);if(square[0]<=0n)return;
        const root=qRoot(square);if(root)added.push({terms:[[i,1]],value:root});
      }
    }
    if(!added.length)added.push(...radialFiniteRows(reduced,substituted));
    if(!added.length)added.push(...radialSectionRows(basis));
    if(!added.length)return {...linear,products:basis};
    const next=affineReduce([...radialRows(linear),...added]);
    if(affineInconsistent(next))return;
    if(next.rank===linear.rank)return {...linear,products:basis};
    linear=next;
  }
}


// Positive square roots of affine chart entries share one rational line
// exactly when their square classes agree. Never use the selected parameter.
function radialChartRows(charts) {
  const rows=[],fixed=[],seen=new Map(),one=rational(1);
  function join(key,id,x) {
    const prior=seen.get(key);
    if(!prior)seen.set(key,{id,x});
    else rows.push({terms:[[id,one],[prior.id,qNeg(qRoot(qDiv(x,prior.x)))]],value:0});
  }
  for(const chart of new Set(charts.values()))if(chart.certified) {
    seen.clear();
    for(const [id,{sign,offset}] of chart.values) {
      if(!chart.fixed)join(sign+':'+qText(offset),String(id),one);
      else {
        const x=qAdd(offset,sign===1?chart.fixed:qNeg(chart.fixed));
        if(x[0]<=0n)continue;
        const root=qRoot(x);
        if(root)rows.push({terms:[[String(id),one]],value:root});
        else fixed.push({id:String(id),x,label:[]});
      }
    }
  }
  seen.clear();
  for(const [base,col] of radialLogColumns(fixed.map(r=>r.x)))if(integerRoot(base)**2n!==base)
    for(const [i,p] of col)if(p%2n)fixed[i].label.push(base);
  for(const {id,x,label} of fixed)join(label.join(':'),id,x);
  return rows;
}

// The same diagonal tensor reads vectors and scalar products. Only reduce
// columns joined by an image coordinate, never a dense Cartesian product.
function radialDiagonal(keys,left,right,mixed=[],monomial) {
  const tensor=(u,v)=>u.flatMap(([i,q])=>v.map(([j,p])=>[(j?'!'+j+'/':'')+i,qMul(q,p)]));
  const images=keys.map(k=>[k,tensor(left(k),right(k))]);
  if(mixed.length) {
    const unit=radialFactor('0');
    const rows=radialSubstitute(mixed,(a,m)=>tensor(m?monomial(...radialEnds(m)):unit,a?right(a.slice(1,-1)):unit));
    const chart=radialMixedChart(rows,images.flatMap(([,u])=>u.map(([k])=>k)));
    if(!affineInconsistent(chart)) {
      const read=affineCoordinates(chart);
      for(const item of images)item[1]=radialSum(item[1].flatMap(([k,p])=>read(k).map(([j,q])=>[j,qMul(p,q)])));
    }
  }
  const rows=[];
  for(const block of radialComponents(images,u=>u[1]))if(block.length>1 || !block[0][1].length)
    for(const terms of radialPullback(block))rows.push({terms,value:0});
  return rows;
}
function radialAngular(exact,groups,sections=[],support=[]) {
  const keys=new Set([0,...support,...exact.flatMap(r=>r.lines)]),unit=[...sections];
  for(const row of sections)for(const [k] of row.terms)for(const id of radialEnds(k))keys.add(Number(id));
  for(const r of exact)unit.push({terms:[[gramKey(...r.lines),1]],value:cosine(r.source)*(r.reflected?-1:1)});
  for(const {terms,zero} of groups)if(!zero) {
    const first=terms[0];
    for(const t of terms) {
      for(const i of t.lines)keys.add(i);
      if(t!==first)unit.push({terms:[[gramKey(...t.lines),1],[gramKey(...first.lines),-t.sign*first.sign]],value:0});
    }
  }
  const ids=[...keys];
  for(const id of ids)unit.push({terms:[[gramKey(id,id),1]],value:1});
  return {ids,angular:gramReduce(unit,ids)};
}
// Use the same quotient for path coefficients and for metric readout.
function radialProductRead(read,products) {
  const factor=i=>i==='0'?radialFactor(i):read(i);
  const quadratic=affineReduce(radialQuadratics(products,factor));
  if(affineInconsistent(quadratic))return;
  const reduce=affineCoordinates(quadratic);
  return (a,b)=>radialSum(radialMultiply(factor(a),factor(b)).flatMap(([k,q])=>
    k?reduce(k).map(([t,r])=>[t,qMul(r,q)]):[['',q]]));
}
// Contract the orthogonal projector onto the mixed row space with the
// all-ones radial functional. Rational orthogonal rows avoid a dense inverse.
function radialPencilRows(family) {
  const rows=[],zero=rational(0),angle=k=>k.slice(0,k.indexOf('/')+1)||'#';
  const split=u=>u.map(([k,q])=>[angle(k),q,k.slice(k.indexOf('/')+1)]);
  const dot=(u,v)=>u.reduce((s,[k,q])=>v.has(k)?qAdd(s,qMul(q,v.get(k))):s,zero);
  for(const block of radialComponents(family,split)) {
    if(block.length<2)continue;
    const basis=[],forms=new Map(),sums=[];
    for(let u of block) {
      for(const {v,norm} of basis) {
        const p=dot(u,v);if(!p[0])continue;
        const scale=qNeg(qDiv(p,norm));
        u=radialSum([...u,...[...v].map(([k,q])=>[k,qMul(scale,q)])]);
      }
      const v=new Map(u),norm=dot(u,v),terms=split(u),sum=radialSum(terms);
      basis.push({v,norm});if(!sum.length)continue;
      sums.push(radialDehomogenize(sum,'#'));
      for(const [a,p,m] of terms) {
        if(!forms.has(m))forms.set(m,new Map());
        const form=forms.get(m);
        for(const [b,q] of sum) {
          const weight=qDiv(qMul(p,q),norm);
          for(const [j,k] of [[a,b],[b,a]]) {
            if(!form.has(j))form.set(j,new Map());
            const row=form.get(j);row.set(k,qAdd(row.get(k)??zero,weight));
          }
        }
      }
    }
    const positive=form=>{
      const keys=[...form.keys()];
      return gramBlock(keys.map(a=>keys.map(b=>form.get(a).get(b)??zero)),keys.length);
    };
    if(sums.length && [...forms.values()].every(positive))rows.push(...sums);
    else rows.push(...radialMixedActions(block,false));
  }
  return rows;
}
// Pull back all p with Q(p D) inside Q(h D). Normalize a radial scalar
// by the positive sum, or an angular scalar by the angular unit.
function radialMixedActions(family,transpose) {
  const labels=new Set(),count=new Map(),one=rational(1),tag=k=>k.startsWith('@');
  const split=k=>{
    const i=k.indexOf('/')+1,a=k.slice(0,i),m=k.slice(i);
    return transpose?[m,a]:[a,m];
  };
  for(const u of family)for(const [k] of u) {
    const [a,m]=split(k);labels.add(a);count.set(m,(count.get(m)??0)+1);
  }
  if(count.size<2 || transpose && !count.has(''))return [];
  // Eliminate the least frequent factor against h. Its expansion adds
  // at most one input's worth of terms, not a dense tensor rectangle.
  const omit=transpose?'':[...count.keys()].reduce((a,b)=>count.get(a)<=count.get(b)?a:b);
  count.delete(omit);
  const factors=[...count.keys()],target=[...labels],index=new Map(target.map((a,i)=>[a,String(i)]));
  const key=(m,i)=>(transpose?m+target[i]:target[i]+m)||'#';
  const form=affineReduce(family.map(u=>({value:0,terms:u.flatMap(([k,q])=>{
    const [a,m]=split(k),i=index.get(a);
    if(m!==omit)return [[k||'#',q]];
    return [['@'+i,q],...(transpose?[]:factors.map(p=>[key(p,i),qNeg(q)]))];
  })})),(i,j)=>Number(tag(i))-Number(tag(j))||i.localeCompare(j));
  const decode=u=>radialDehomogenize(u.map(([k,q])=>[target[k]||'#',q]),'#');
  const lost=radialRows(form).slice(form.pivots.filter(k=>!tag(k)).length);
  if(lost.length)return lost.map(r=>decode(r.terms.map(([k,q])=>[k.slice(1),q])));
  // A missing cell forces either its multiplier or its reading to vanish
  // in a complete strip. Only construct the two supported strips.
  const width=new Map(),height=new Map(),read=affineCoordinates(form);
  for(const k of form.columns)if(!tag(k)) {
    const [a,m]=split(k==='#'?'':k);width.set(a,(width.get(a)??0)+1);height.set(m,(height.get(m)??0)+1);
  }
  const full=factors.filter(m=>height.get(m)===labels.size),ids=[...index.values()];
  if(full.length && labels.size<=family.length && family.length<ids.length*factors.length) {
    const columns=full.map(m=>ids.map(i=>read(key(m,i))));
    const kernel=radialPullback(columns.map((col,j)=>[String(j),col.flatMap((u,i)=>
      u.filter(([k])=>!tag(k)).map(([k,q])=>[i+':'+k,q]))]));
    const action=new Map(kernel.map((u,t)=>['m'+t,new Map(ids.map(i=>[i,radialSum(u.flatMap(([j,p])=>
      columns[j][i].filter(([k])=>tag(k)).map(([k,q])=>[k.slice(1),qMul(p,q)])))]))]));
    if(action.size) {
      const rows=radialModuleRelations(ids,action);
      if(rows.length)return rows.map(r=>decode([...r]));
    }
  }
  const free=ids.filter(i=>width.get(target[i])===factors.length);
  if(!free.length)return [];
  const partial=new Map(factors.map((m,j)=>['m'+j,new Map(free.map(i=>[i,
    read(key(m,i)).map(([k,q])=>[tag(k)?k.slice(1):'!'+k,q])]))]));
  const core=radialReadableCore(free,partial,radialSum);
  if(!core)return [];
  if(!transpose) {
    core.action.set('m'+factors.length,new Map(core.ids.map(i=>[i,radialSum([[i,one],
      ...[...core.action.values()].flatMap(C=>C.get(i).map(([k,q])=>[k,qNeg(q)]))])])));
    factors.push(omit);
  }
  return radialModuleRelations(core.ids,core.action,transpose?null:factors).map(r=>decode(radialSum([...r].flatMap(([i,p])=>
    core.lift.get(i).map(([k,q])=>[k,qMul(p,q)])))));
}
// On the divisor closure of the requested support, multiplication by a
// positive radius preserves AND reflects all linear dependencies.
function radialMixedChart(mixed,support=[]) {
  let chart=affineReduce(mixed);
  const keys=new Set([...chart.columns,...support]),stars=new Map();
  for(const k of keys) {
    const split=k.indexOf('/')+1,ids=radialEnds(k.slice(split)).filter(i=>i && i!=='0');
    for(const x of new Set(ids)) {
      const y=ids.find(i=>i!==x)??ids[1],base=k.slice(0,split)+(y?gramKey(0,y):'');
      keys.add(base);
      if(!stars.has(x))stars.set(x,[]);
      stars.get(x).push([base,k]);
    }
  }
  while(!affineInconsistent(chart)) {
    const read=affineCoordinates(chart),added=[],pivots=new Set(chart.pivots);
    for(const star of stars.values())for(const side of [0,1]) {
      if(!star.some(pair=>pivots.has(pair[side])))continue;
      const kernel=radialPullback(star.map((pair,i)=>[String(i),read(pair[side])]));
      for(const u of kernel) {
        const row=radialSum(u.flatMap(([i,p])=>read(star[i][1-side]).map(([k,q])=>[k,qMul(p,q)])));
        if(row.length)added.push(radialDehomogenize(row,''));
      }
    }
    if(!added.length)break;
    chart=affineReduce([...radialRows(chart),...added]);
  }
  return chart;
}
// Intersect the same quotient with each positive monomial times the
// angular space, and with the radial space times the angular unit.
function radialMixedSlices(mixed) {
  const chart=radialMixedChart(mixed);if(affineInconsistent(chart))return;
  const read=affineCoordinates(chart),signatures=new Map();
  // Flatten the whole relation space along each radial coordinate. Equal
  // oriented rays act as one positive sum, never as a signed difference.
  const family=radialRows(chart).map(({terms,value})=>value[0]?[...terms,['',qNeg(value)]]:terms);
  for(const [i,row] of family.entries())for(const [k,q] of row) {
    const split=k.indexOf('/')+1,m=k.slice(split);
    if(!signatures.has(m))signatures.set(m,[]);
    signatures.get(m).push([i+':'+k.slice(0,split),q]);
  }
  for(const u of signatures.values())u.sort(([a],[b])=>a.localeCompare(b));
  const pure=[...signatures.keys()].map(m=>[m||'#',read(m)]);
  const slice=images=>radialPullback(images).map(u=>radialDehomogenize(u,'#'));
  const rows=[];
  for(const fibre of radialOrientedRays(signatures)) {
    if(fibre.length===1 && fibre[0][0])continue; // Already divided down to the unit.
    const labels=new Set(signatures.get(fibre[0][0]).map(([k])=>k.slice(k.indexOf(':')+1)));
    rows.push(...slice([...labels].map(a=>[a||'#',radialSum(fibre.flatMap(([m,c])=>
      read(a+m).map(([k,q])=>[k,qMul(q,c)])))])));
  }
  const added=slice(pure);
  if(!rows.length && !added.length && chart.rank>1)rows.push(...radialPencilRows(family));
  if(!rows.length && !added.length && chart.rank>1)
    for(const block of radialComponents(family,u=>u.map(([k])=>[k.slice(k.indexOf('/')+1)])))
      if(block.length>1)added.push(...radialMixedActions(block,true));
  const angles=affineReduce(rows);
  if(!affineInconsistent(angles))return {angles,added};
}
// A tensor column is either a radial monomial or !angle/monomial.
// The absent factor is the unit, including in the affine constant.
function radialSubstitute(rows,map) {
  return rows.map(({terms,value})=>radialDehomogenize(radialSum([
    ['',qNeg(value)],...terms.flatMap(([k,q])=>{
      const split=k.indexOf('/')+1;
      return map(k.slice(0,split),k.slice(split)).map(([t,p])=>[t,qMul(q,p)]);
    })]),''));
}
function radialMixedSection(equations,mixed,angularRows) {
  const projected=[];
  while(mixed.length) {
    if(equations.length) {
      const section=radialSection(equations,true);if(!section)break;
      const product=radialProductRead(affineCoordinates(section),section.products);if(!product)break;
      mixed=radialSubstitute(mixed,(a,m)=>m?product(...radialEnds(m)).map(([i,p])=>[a+i,p]):[[a,rational(1)]]);
    }
    const slices=radialMixedSlices(mixed);if(!slices)break;
    const {angles,added}=slices;
    if(!added.length && !angles.rank)break;
    projected.push(...added);
    if(angles.rank) {
      angularRows.push(...radialRows(angles).map(({terms,value})=>({value,terms:terms.map(([k,q])=>[k.slice(1,-1),q])})));
      break; // Rebuild the entire direction quotient before the next projection.
    }
    equations=equations.concat(added);
  }
  return projected;
}
function radialLift(reads,products,owner,{ids,angular},mixed) {
  const scalars=affineReduce(reads);if(affineInconsistent(scalars) || affineInconsistent(angular))return;
  const read=affineCoordinates(scalars),radius=i=>Number(i)?read(String(owner.get(Number(i)))):radialFactor('0');
  const vectors=angular.kernels.length?radialDiagonal(ids.map(String),radius,affineCoordinates(affineReduce(angular.kernels))):[];
  const map=radialProductRead(read,products);if(!map)return;
  const id=i=>Number(i)?String(owner.get(Number(i))):'0';
  const rays=new Map(),product=k=>{
    const u=map(...radialEnds(k).map(id));
    if(u.length)rays.set(k,radialRay(u.sort(([a],[b])=>a.localeCompare(b))));
    return u;
  };
  const keys=new Set(angular.columns);
  for(const row of mixed)for(const [k] of row.terms)if(k.startsWith('!'))keys.add(k.slice(1,k.indexOf('/')));
  const dots=radialDiagonal([...keys],product,affineCoordinates(angular),mixed,map);
  // Only the angular factor can vanish in a positive-radius model.
  if(rays.size===keys.size)return {vectors,dots,rays};
}
const radialConsequences=(program,ids)=>program?.lift?
  [...program.lift.dots,...gramColumns(program.lift.vectors,ids)]:[];

// x_i = r_i^2. Fixed right angles give x_i+x_j=d_ij^2; equal
// radii at a fixed angle give 2(1-cos(a))*x_i=d_ij^2. An arbitrary
// connected graph in this domain has x_i=s_i*t+c_i, s_i=+/-1.
// Signed cycle parity, pins and positivity determine its ENTIRE solution set.
// No shape candidates, convergence, or current-pose differential rank is used.
function squaredLengthSpace(doc, lengths, requiredRadius) {
  const square=value=>{assert(finite(value*value),'E-RANGE',{reason:'squared-length-arithmetic-range',value});return qSquare(value);};
  const signed=(sign,q)=>sign===1?q:qNeg(q), minus=(a,b)=>qAdd(a,qNeg(b));
  const less=(a,b)=>a[0]*b[1]<b[0]*a[1], minimum=qSquare(EPS);
  // Convert only at a Number interface. A large numerator can overflow even
  // when the quotient is a representable squared length.
  const number=q=>{
    if(!q)return null;
    const [n,d]=q, value=finite(Number(n))?Number(n)/Number(d):Number(n/d);
    assert(finite(value),'E-RANGE',{reason:'squared-length-arithmetic-range'});return value;
  };
  const nodes=new Map(doc.nodes.map(n=>[n.id,n])), bones=doc.nodes.filter(n=>n.id), classes=new Map(), owner=new Map(), angles=new Map();
  for(const n of bones) {
    const id=lengths.get(n.id)?.group?.[0]??n.id;
    owner.set(n.id,id); if(!classes.has(id)) classes.set(id,[]); classes.get(id).push(n);
  }
  const acuteTicks=angle=>{const t=angleTicks(angle);return Math.min(t,HALF_TURN-t);};
  const exactCos=a=>pole(a) || a===PI/2 || a===PI/3 || a===2*PI/3 || a===PI-PI/3;
  const exactFactor=a=>exactCos(a) || [30e6,45e6].includes(acuteTicks(a));
  const labelled=angle=>({angle,source:angle,reflected:false,side:Math.sign(angle-PI/2),exact:exactFactor(angle)});
  // A rounded complement is a readout, not a literal identity. Reversing
  // the reflection recovers the input label, not another subtraction.
  const orient=(row,sign)=>sign===1?row:{...row,angle:row.reflected?row.source:supplement(row.source),
    reflected:!row.reflected,side:-row.side};
  for(const {lines,angle} of directionEquations(doc)) angles.set(angleKey(lines),{lines,...labelled(angle)});
  for(const g of doc.equalAngles??[]) {
    const pin=g.terms.find(t=>angles.has(angleKey(t.lines)));
    const value=g.zero?labelled(PI/2):pin && angles.get(angleKey(pin.lines));
    if(value)for(const {lines,sign} of g.terms)angles.set(angleKey(lines),{...orient(value,g.zero?1:pin.sign*sign),lines});
  }
  // Pull fixed products back through the signed quotient, never through a measured pose.
  let axes;
  function fixedAngle(points,key) {
    if(angles.has(key))return angles.get(key);
    if(axes===undefined) {
      const rows=[...angles.values()].filter(r=>r.exact || !pole(r.angle));
      axes=rows.some(r=>pole(r.angle))?directionRelations([...nodes.keys()],rows):null;
    }
    if(!axes)return;
    const [a,b]=points.map(id=>axes.signed.get(id));
    if(a.axis===b.axis)return labelled(a.sign===b.sign?0:PI);
    const edge=axes.graph.get(a.axis).get(b.axis);
    if(edge) {
      const [u,v]=edge.source.map(id=>axes.signed.get(id));
      return orient(angles.get(angleKey(edge.source)),a.sign*b.sign*u.sign*v.sign);
    }
  }
  const graph=new Map([...classes.keys()].map(id=>[id,[]])), pins=new Map(), dimensions=new Map(), covered=new Set(), chords=[];
  for(const [id,members] of classes) {
    const fixed=members.find(n=>n.r.kind==='dim');
    if(fixed) {dimensions.set(id,fixed.r.value);pins.set(id,[square(fixed.r.value)]);}
  }
  const exactAngles=[...angles.values()].filter(r=>exactCos(r.source)),groups=doc.equalAngles??[];
  let directions,dot;
  const directionSpace=()=>directions??=radialAngular(exactAngles,groups);
  const polynomials=[],mixed=[],sectionAngles=new Map(),angularRows=[],uses=new Map();
  const radius=k=>{
    const id=owner.get(k);
    return dimensions.has(id)?[['',rational(dimensions.get(id))]]:radialFactor(String(id));
  };
  function record(equation,key,long) {
    const ids=[...new Set(equation.terms.flatMap(([k])=>radialEnds(k)).filter(k=>k!=='0'))];
    if(ids.length)polynomials.push({equation,ids,long,key});
  }
  function recordProducts(path,key,value) {
    for(const {id} of path) {
      const k=String(owner.get(id));if(!uses.has(k))uses.set(k,new Set());uses.get(k).add(key);
    }
    if(dimensions.size===classes.size)return;
    const terms=[['',qNeg(square(value))]];
    for(const [a,b,c] of pathProducts(path)) {
      const angle=a===b?null:fixedAngle([a,b],angleKey([a,b]));
      let cos;
      if(a===b)cos=radialFactor('0');
      else if(angle && exactCos(angle.source))cos=[['',rational(cosine(angle.source)*(angle.reflected?-1:1))]];
      else {
        dot??=affineCoordinates(directionSpace().angular);
        cos=dot(gramKey(a,b));
      }
      for(const [j,p] of cos)if(p[0])for(const [i,q] of radialMultiply(radius(a),radius(b)))
        terms.push([j?'!'+j+'/'+i:i,qMul(rational(c),qMul(p,q))]);
    }
    const equation=radialDehomogenize(radialSum(terms),'');
    if(equation.terms.some(([k])=>k[0]==='!'))mixed.push(equation);
    else record(equation,key,path.length>2);
  }
  // Every two-term path has the same chord equation. A folded mother path
  // adds its two vectors, so use the supplementary included angle.
  const residualPaths=[],roundedPins=new Set(),metricRows=[];
  for(const row of doc.distances??[]) {
    const path=pathBetween(id=>nodes.get(id),row.points), key=angleKey(row.points);
    recordProducts(path,key,row.value);
    if(path.length<=2)metricRows.push({ids:path.map(p=>owner.get(p.id)),points:row.points,d:rational(row.value)});
    if(path.length===1) {
      const id=owner.get(path[0].id);if(!pins.has(id)) pins.set(id,[]);pins.get(id).push(square(row.value));
      covered.add(key);continue;
    }
    const lines=path.map(t=>t.id), fixed=path.length===2?fixedAngle(lines,angleKey(lines)):undefined;
    if(fixed===undefined){residualPaths.push(lines);continue;}
    const {angle,side,exact,reflected,source}=orient(fixed,path[0].sign===path[1].sign?-1:1);
    const [a,b]=lines.map(id=>owner.get(id)), value=square(row.value);
    if(a!==b && side) {
      const faithful=!reflected || exact || angleTicks(source)!==undefined;
      chords.push({a,b,key,angle,side,exact,faithful,d:row.value});continue;
    }
    covered.add(key);
    if(a===b) {
      const cos=cosine(angle), coefficient=2*(1-cos);
      // A rounded cosine of one does not prove that a nonzero angle is zero.
      // Keep the unsupported construction distinct from an exact contradiction.
      assert(angle===0 && exact || coefficient>0,'E-SOLVE',{reason:'unresolved-chord-coefficient',angle,related:row.points});
      assert(coefficient>0,'E-CONFLICT',{reason:'positive-distance-on-equal-parallel-rays',related:row.points});
      if(!exact || !exactCos(angle))roundedPins.add(a);
      if(!pins.has(a)) pins.set(a,[]); pins.get(a).push(qDiv(value,qMul(rational(2),minus(rational(1),rational(cos)))));
    } else {
      const edge={a,b,value,angle,exact,d:row.value}; graph.get(a).push(edge); graph.get(b).push(edge);
    }
  }
  // Eliminate the entire angular complement. A projection is not the
  // original path: it cannot discharge any endpoint or its angular guard.
  if(mixed.length) {
    const support=r=>r.ids?r.ids.map(i=>[i]):r.terms.flatMap(([k])=>{
      const [a,m]=k.split('/'),p=m??a;
      return [...(m===undefined?[]:[[a]]),...(p?radialEnds(p).filter(i=>i!=='0').map(i=>[i]):[])];
    });
    const ids=new Set(mixed.flatMap(r=>r.terms.flatMap(([k])=>k.startsWith('!')?radialEnds(k.slice(1,k.indexOf('/'))).map(Number):[])));
    const original=directionSpace(),initial=fixedGramEntries(original.angular);
    if(original.angular.kernels.length && [...ids].some(id=>!original.ids.includes(id)))
      directions=radialAngular(exactAngles,groups,[],ids);
    while(!affineInconsistent(directions.angular)) {
      const rank=angularRows.length,read=affineCoordinates(directions.angular);
      const pending=directions===original?mixed:radialSubstitute(mixed,(a,m)=>a?
        read(a.slice(1,-1)).map(([j,p])=>[(j?'!'+j+'/':'')+m,p]):[[m,rational(1)]]);
      for(const block of radialComponents([...polynomials,...pending],support)) {
        const coupled=block.filter(r=>!r.ids);if(!coupled.length)continue;
        const pure=block.filter(r=>r.ids).map(r=>r.equation);
        for(const row of radialMixedSection(pure,coupled,angularRows))record(row,null,true);
      }
      if(angularRows.length===rank)break;
      // Nonzero slices in free coordinates strictly shrink the angular quotient.
      const next=radialAngular(exactAngles,groups,angularRows,ids);
      if(affineInconsistent(next.angular))break;
      directions=next;
    }
    if(directions!==original)for(const [k,q] of fixedGramEntries(directions.angular))
      if(!initial.has(k) && new Set(radialEnds(k)).size===2)sectionAngles.set(k,q);
  }
  const sectionPins=new Map(),reads=[],products=[],lines=[];
  if(polynomials.length) {
    for(const group of radialComponents(polynomials,r=>r.ids.map(i=>[i]))) {
      const equations=group.map(r=>r.equation);
      // Short chords already have their own exact parameterization. Keep
      // their quadratic information without running a second solver.
      if(!group.some(r=>r.long)){products.push(...equations);continue;}
      const section=radialSection(equations,true);
      if(!section)continue;
      const read=affineCoordinates(section),ids=new Set(group.flatMap(r=>r.ids));
      const fixed=[...ids].flatMap(id=>{
        const row=read(id);return row.every(([k])=>!k)?[[Number(id),row[0]?.[1]??rational(0)]]:[];
      });
      if(fixed.some(([,q])=>q[0]<=0n || less(qSquare(q),minimum)))continue;
      for(const [id,q] of fixed)sectionPins.set(id,qSquare(q));
      const constants=new Map(fixed.map(([i,q])=>[String(i),q]));
      const keys=new Set(group.map(r=>r.key)),free=[...ids].filter(i=>!constants.has(i));
      if(free.length>1 && free.length+constants.size-section.rank===1 &&
        free.every(i=>[...uses.get(i)].every(key=>keys.has(key)))) {
        const root=free.find(i=>!section.pivots.includes(i));
        // Every original equation must vanish on the entire affine line.
        if(radialQuadratics(equations,i=>i==='0'?radialFactor(i):read(i)).every(r=>!r.terms.length && !r.value[0]))
          lines.push({root:Number(root),read:new Map(free.map(i=>{
            const r=new Map(read(i));return [Number(i),{gain:r.get(root),offset:r.get('')??rational(0)}];
          })),keys});
      }
      reads.push(...radialRows(section));products.push(...section.products);
      // A fixed square is a chart pin even when its root is irrational.
      for(const {terms,value} of section.products)if(terms.length===1) {
        const [[key,q]]=terms,[a,b]=radialEnds(key);
        if(a===b && a!=='0')sectionPins.set(Number(a),qDiv(value,q));
      }
      const checked=radialQuadratics(equations,i=>constants.has(i)?[['',constants.get(i)]]:radialFactor(i));
      checked.forEach(({terms,value},i)=>{
        if(group[i].key && group[i].long && !terms.length && !value[0])covered.add(group[i].key);
      });
    }
  }

  // Rows sharing a product need no anchor. Keep one original guard and
  // replace the other row by the exact sum of the two squared radii.
  const pairs=new Map();
  const rationalChord=e=>e.exact && exactCos(e.angle), exactChord=e=>e.exact && exactFactor(e.angle);
  for(const e of chords)if(rationalChord(e)) {
    const key=angleKey([e.a,e.b]);
    if(!pairs.has(key))pairs.set(key,[]);pairs.get(key).push(e);
  }
  for(const group of pairs.values())if(group.length>1) {
    group.sort((a,b)=>a.angle-b.angle || a.key.localeCompare(b.key));
    const first=group[0],last=group.at(-1), {a,b}=first;
    const c=rational(cosine(first.angle)),f=rational(cosine(last.angle));
    if(!minus(c,f)[0] || graph.get(a).some(e=>e.a===b || e.b===b))continue;
    const value=qDiv(minus(qMul(c,qSquare(last.d)),qMul(f,qSquare(first.d))),minus(c,f));
    const edge={a,b,value,angle:PI/2,exact:true};
    graph.get(a).push(edge);graph.get(b).push(edge);covered.add(last.key);
  }
  const visited=new Set(), blocks=[], charts=new Map(), redundant=[];
  const program={kind:'signed-affine-squared-lengths',dof:0,covered,redundant,blocks,sectionDriven:new Set(),sectionAngles};
  const priority=new Map(radiusDrives(doc).map((id,i)=>[owner.get(id),i+1]).reverse());
  const order=id=>priority.get(id)??Infinity, required=owner.get(requiredRadius);
  const input=id=>lengths.get(id)?.operand??classes.get(id)[0].r.value;
  const neighbour=(chart,e)=>charts.get(charts.get(e.a)===chart?e.b:e.a);
  // The chart belongs to the labelled equations, not to the last handle.
  // Only after proving a free interval may we read a drawing/drag operand.
  for(const start of [...classes.keys()].sort((a,b)=>a-b)) if(!visited.has(start)) {
    const values=new Map([[start,{sign:1,offset:rational(0)}]]), ids=[start], edges=new Set(); visited.add(start);
    let fixed=null, pinCount=0, low=null, high=null, certified=true;
    const related=()=>ids.flatMap(id=>classes.get(id).map(n=>n.id));
    const pin=value=>{
      if(!fixed){fixed=value;return;}
      if(!minus(fixed,value)[0])return;
      certified=false;
      const a=number(value),b=number(fixed);
      assert(Math.abs(a-b)<=TOL*Math.max(1,Math.abs(a),Math.abs(b)),
        'E-CONFLICT',{reason:'inconsistent-squared-length-block',related:related(),required:a,available:b});
    };
    for(const id of ids) {
      certified &&= !roundedPins.has(id);
      const {sign,offset}=values.get(id), bound=signed(sign,minus(minimum,offset));
      if(sign===1){if(!low || less(low,bound))low=bound;}
      else if(!high || less(bound,high))high=bound;
      for(const value of pins.get(id)??[]) {pin(signed(sign,minus(value,offset)));pinCount++;}
      for(const edge of graph.get(id)) {
        if(edges.has(edge)) continue; edges.add(edge);
        certified &&= edge.exact;
        const peer=edge.a===id?edge.b:edge.a, known=values.get(peer), next=minus(edge.value,offset);
        if(!known) {values.set(peer,{sign:-sign,offset:next});ids.push(peer);visited.add(peer);}
        else if(sign===known.sign) pin(qDiv(minus(next,known.offset),rational(2*sign)));
        else {
          const residual=minus(next,known.offset);
          if(residual[0]) {
            certified=false;
            assert(Math.abs(number(residual))<=TOL*Math.max(1,number(edge.value)),
              'E-CONFLICT',{reason:'inconsistent-squared-length-cycle',related:related()});
          }
        }
      }
    }
    const excess=edges.size+pinCount-ids.length+Number(!fixed);
    if(!fixed && ids.some(id=>sectionPins.has(id)))for(const id of related())program.sectionDriven.add(id);
    for(const [id,{sign,offset}] of values)if(sectionPins.has(id))pin(signed(sign,minus(sectionPins.get(id),offset)));
    const interval=[number(low),number(high)], inside=t=>!less(t,low) && (!high || !less(high,t));
    assert(fixed?inside(fixed):!high || !less(high,low),'E-CONFLICT',{reason:'no-positive-lengths',related:related()});
    if(excess>0) redundant.push({reason:'distance-implied-by-lengths-and-angle',lines:related(),excess});
    ids.sort((a,b)=>a-b);
    const block={variables:ids,dimension:Number(!fixed),parameter:number(fixed),interval,expressions:[],excess};
    blocks.push(block);
    const chart={block,values,inside,low,high,fixed,related,links:new Set(),certified};
    for(const id of ids)charts.set(id,chart);
  }
  const external=new Set(residualPaths.flatMap(ids=>ids.map(id=>owner.get(id))));
  const image=(row,t)=>qAdd(signed(row.sign,t),row.offset);
  // Substitute an entire chart, not a particular drawing. Each remaining
  // edge with just one unknown chart is a polynomial and a sign guard.
  const scale=(n,q)=>qMul(rational(n),q);
  function cosineFactor(angle) {
    const c=cosine(angle);
    if(!c || Math.abs(c)===1 && !pole(angle))return;
    const acute=acuteTicks(angle);
    return acute===30e6?rational(3):acute===45e6?rational(2):scale(4,qSquare(c));
  }
  function equation({a,b,d,angle},known) {
    const row=id=>{
      if(known?.has(id))return {sign:0,offset:known.get(id)};
      const {values,fixed}=charts.get(id), r=values.get(id);
      return fixed?{sign:0,offset:dimensions.has(id)?pins.get(id)[0]:image(r,fixed)}:r;
    };
    const {sign:i,offset:x}=row(a),{sign:j,offset:y}=row(b),k=cosineFactor(angle);
    if(!k)return;
    const m=i+j,l=minus(qAdd(x,y),qSquare(d));
    return {A:minus(rational(m*m),scale(i*j,k)),
      B:minus(scale(2*m,l),qMul(k,qAdd(scale(i,y),scale(j,x)))),
      C:minus(qSquare(l),qMul(k,qMul(x,y))),m:rational(m),l,sign:Math.sign(cosine(angle))};
  }
  // Signs at both roots in Q[z]/(z²-k). Bit 1: lower, bit 2: upper.
  function rootMask(k,u,v,accept) {
    const sign=q=>q[0]<0n?-1:q[0]>0n?1:0;
    if(!k[0])return accept(sign(u))?2:0;
    const cmp=sign(minus(qSquare(u),qMul(qSquare(v),k)));
    const dominant=cmp>0?sign(u):cmp<0?sign(v):0;
    const lo=cmp?dominant*(cmp<0?-1:1):Math.sign(sign(u)-sign(v));
    const hi=cmp?dominant:Math.sign(sign(u)+sign(v));
    return (accept(lo)?1:0)|(accept(hi)?2:0);
  }
  function bounds(chart,h,k) {
    const one=rational(1);
    let mask=rootMask(k,minus(h,chart.low),one,s=>s>=0);
    if(chart.high)mask&=rootMask(k,minus(h,chart.high),one,s=>s<=0);
    return mask;
  }
  function intersect(chart,rows,polynomial) {
    const [C,B,A=rational(0)]=polynomial??[rows[0].C,rows[0].B,rows[0].A];
    const h=A[0]?qDiv(qNeg(B),qAdd(A,A)):qDiv(qNeg(C),B);
    const k=A[0]?minus(qSquare(h),qDiv(C,A)):rational(0);
    if(k[0]<0n)return;
    let mask=bounds(chart,h,k);
    for(const {A,B,C,m,l,sign} of rows) {
      mask&=rootMask(k,qAdd(qMul(m,h),l),m,s=>s===sign);
      mask&=rootMask(k,qAdd(C,qAdd(qMul(A,qAdd(qSquare(h),k)),qMul(B,h))),qAdd(B,qMul(A,qAdd(h,h))),s=>!s);
    }
    if(mask)return {h,k,mask,root:qRoot(k)};
  }
  // Lift a quadratic support across a single-valued radial translation.
  // This is only a containing domain: keep the original edge in the graph.
  function transport(chart,peer,e) {
    const {h,k,mask}=chart.support,from=charts.get(e.a)===chart?e.a:e.b;
    const a=chart.values.get(from),b=peer.values.get(from===e.a?e.b:e.a);
    const x=image(a,h),gap=minus(qSquare(x),k),sign=e.angle===0?1:-1;
    if(x[0]<=0n || gap[0]<0n || (sign>0 && (mask & rootMask(k,minus(x,qSquare(e.d)),rational(a.sign),s=>s>0))))return;
    const product=qRoot(gap);if(!product)return;
    const centre=qRoot(qDiv(qAdd(x,product),rational(2)));if(!centre)return;
    const v=minus(x,qSquare(centre)),u=qSquare(qAdd(rational(e.d),signed(sign,centre)));
    const H=signed(b.sign,minus(qAdd(u,v),b.offset)),K=scale(4,qMul(u,v)),valid=bounds(peer,H,K);
    if(valid)return {h:H,k:K,mask:valid,root:qRoot(K)};
  }
  // |r_a-r_b| <= d <= r_a+r_b also holds on folded paths. Shortest
  // upper bounds use input lengths only, never a current placement.
  const upper=new Map();
  const bounded=(id,d)=>upper.has(id) && !less(rational(d),upper.get(id));
  // Given r, s has at most one positive root if c<=0 or r<=d.
  // An oriented parallel difference also has a unique inverse.
  const functional=(e,id)=>e.side>=0 || !!e.difference || bounded(id,e.d);
  function radialBounds() {
    const front=new Set(),links=new Map(),tight=new Set();
    function offer(id,value) {
      if(!upper.has(id) || less(value,upper.get(id))){upper.set(id,value);front.add(id);}
    }
    for(const {ids:[a,b],d} of metricRows) {
      if(b===undefined){offer(a,d);continue;}
      for(const id of [a,b]) {
        if(!links.has(id))links.set(id,[]);
        links.get(id).push([id===a?b:a,d]);
      }
    }
    for(const [id,value] of dimensions)if(links.has(id))offer(id,rational(value));
    // Nonacute chords bound both radii even without a dimension anchor.
    for(const {a,b,d,side} of chords)if(side>=0){offer(a,rational(d));offer(b,rational(d));}
    for(const [a,edges] of graph)for(const {d,exact} of edges)if(exact && d!==undefined)offer(a,rational(d));
    while(front.size) {
      let a;for(const id of front)if(a===undefined || less(upper.get(id),upper.get(a)))a=id;
      front.delete(a);
      for(const [b,d] of links.get(a)??[])offer(b,qAdd(upper.get(a),d));
    }
    for(const {ids:[a,b],d,points} of metricRows)if(upper.has(a) && upper.has(b)) {
      const limit=qAdd(upper.get(a),upper.get(b));
      const slack=qMul(rational(TOL),less(d,rational(1))?rational(1):d);
      assert(!less(qAdd(limit,slack),d),'E-CONFLICT',{
        reason:'radial-path-bound',related:points,required:number(d),range:[0,number(limit)]});
      if(!minus(limit,d)[0]){tight.add(a);tight.add(b);}
    }
    // Equality propagates back along EVERY shortest path. A tight bound
    // is a unary consequence, not an additional user pin or a covered edge.
    for(const a of tight)for(const [b,d] of links.get(a))
      if(!minus(minus(upper.get(a),d),upper.get(b))[0])tight.add(b);
    // |a-b|=d: a<=d rules out a=b+d because b is strictly positive.
    // No sign is ever borrowed from the current drawing.
    for(const e of chords)if(e.exact && e.angle===0) {
      const a=bounded(e.a,e.d),b=bounded(e.b,e.d);
      if(a!==b)e.difference=a?-1:1;
    }
    const arcs=[];
    function inequality(u,v,w,seeds,open=false) {
      arcs.push({u,v,w,seeds,open});
      if(u!==-v)arcs.push({u:-v,v:-u,w,seeds,open,mirror:true});
    }
    function port(id) {
      const chart=charts.get(id);if(chart.fixed || !chart.certified || !chart.links.size)return;
      const {sign,offset}=chart.values.get(id);
      return {axis:sign*chart.block.variables[0],offset};
    }
    function bound(id,x,side,seeds=[[id,x]],open=false) {
      const p=port(id);if(!p)return;
      const v=side*p.axis;
      inequality(-v,v,scale(2,signed(side,minus(x,p.offset))),seeds,open);
    }
    function pair(a,b,i,j,value,seeds,open=false) {
      const u=port(a),v=port(b);if(!u || !v)return;
      inequality(-i*u.axis,j*v.axis,minus(value,qAdd(signed(i,u.offset),signed(j,v.offset))),seeds,open);
    }
    const zero=rational(0),one=rational(1),four=rational(4);
    for(const id of charts.keys())bound(id,zero,-1,[[id]],true);
    for(const [id,r] of upper) {
      const x=qSquare(r);bound(id,x,1);if(tight.has(id))bound(id,x,-1);
    }
    for(const e of chords) {
      const {a,b,d,angle,side}=e,D=qSquare(d);
      // x+y-D has the sign of c, and cannot vanish at positive radii.
      pair(a,b,side,side,signed(side,D),[[a],[b]],true);
      if(angle && side<0 && exactChord(e)) {
        // Projection: D=(s-cr)^2+(1-c^2)x.
        const k=qDiv(cosineFactor(angle),four),h=minus(one,k),cap=qDiv(D,h),peer=qMul(k,cap);
        bound(a,cap,1,[[a,cap],[b,peer]]);bound(b,cap,1,[[b,cap],[a,peer]]);
        // Whole chord in S=x+y, B=x-y: h(S-D/h)^2+c^2 B^2=c^2 D^2/h.
        const sine=qRoot(h);
        if(sine) {
          const gap=qDiv(D,sine),hi=qDiv(qAdd(cap,gap),rational(2)),lo=minus(cap,hi);
          pair(a,b,1,-1,gap,[[a,hi],[b,lo]]);pair(b,a,1,-1,gap,[[b,hi],[a,lo]]);
        }
      }
      // D-(1-c)(x+y)=c(r-s)^2. Tightness determines BOTH squares.
      if(angle && rationalChord(e)) {
        const sum=qDiv(D,minus(one,rational(cosine(angle)))),x=qDiv(sum,rational(2));
        pair(a,b,-side,-side,signed(-side,sum),[[a,x],[b,x]]);
      }
    }
    const {active,cycle}=radialBudgetFace(arcs);
    if(cycle) {
      const budget=cycle.reduce((sum,e)=>qAdd(sum,e.w),zero);
      assert(false,'E-CONFLICT',{reason:'empty-radial-projection',
        related:[...new Set(cycle.flatMap(e=>e.seeds.flatMap(([id])=>charts.get(id).related())))],
        budget:qText(budget),...(!budget[0]?{strict:true}:{})});
    }
    const forced=new Map();
    for(const {seeds} of active)for(const [id,x] of seeds) {
      const chart=charts.get(id);if(!chart.certified)continue;
      const row=chart.values.get(id),t=signed(row.sign,minus(x,row.offset)),old=forced.get(chart)??chart.fixed;
      assert(!old || !minus(t,old)[0],'E-CONFLICT',{reason:'incompatible-radial-projection-contact',
        related:chart.related(),required:number(t),available:number(old)});
      if(chart.fixed)continue;
      forced.set(chart,t);
    }
    for(const [chart,t] of forced)if(!chart.inside(t)) {
      assert([...chart.values.values()].every(row=>image(row,t)[0]>0n),'E-CONFLICT',{
        reason:'nonpositive-radial-projection-contact',related:chart.related()});
      forced.delete(chart); // The numerical length floor is not a geometric pin.
    }
    return forced;
  }
  // Absolute radii: only globally single-valued transitions may merge.
  function radialQuotient(group,edges) {
    return functionalQuotient(arc=>{
      for(const chart of group)for(const id of chart.values.keys())for(const e of graph.get(id))if(e.exact)
        arc(id,'R'+qText(e.value),e.a===id?e.b:e.a);
      for(const e of edges)for(const id of [e.a,e.b])if(e.faithful && functional(e,id)) {
        const sign=(e.difference??0)*(id===e.a?1:-1);
        arc(id,[rationalChord(e)?cosine(e.angle):'angle'+e.angle,e.d,sign].join(':'),id===e.a?e.b:e.a);
      }
    });
  }
  // Work in radii BEFORE squaring away dependencies. Reduce products first:
  // every remaining linear pivot removes one free radius from all products.
  // A projection is only a support; the original signed edges still decide it.
  function radialClosure(group,edges,changed,eq) {
    const zero=rational(0),one=rational(1),forms=new Map();
    for(const chart of group)for(const id of chart.values.keys())forms.set(id,new Map([[String(eq?eq.find(id):id),one]]));
    const product=(a,b)=>!a?b:!b?a:a<b?a+':'+b:b+':'+a;
    const quadratic=k=>k.includes(':');
    function add(row,key,q) {
      const v=qAdd(row.get(key)??zero,q);
      if(v[0])row.set(key,v);else row.delete(key);
    }
    function multiply(row,a,b,c=one) {
      for(const [i,x] of forms.get(a))for(const [j,y] of forms.get(b))add(row,product(i,j),qMul(c,qMul(x,y)));
    }
    function substitute(row,rules) {
      const out=new Map();
      for(const [key,q] of row) {
        const rule=rules.get(key);
        if(rule)for(const [i,v] of rule)add(out,i,qMul(q,v));
        else add(out,key,q);
      }
      return out;
    }
    let rules;
    for(;;) {
      const equations=[];
      function emit(row,d) {
        const value=minus(d,row.get('')??zero);row.delete('');
        if(row.size || value[0])equations.push({terms:row,value});
      }
      for(const {a,b,d,angle,difference} of edges) {
        if(angle===PI || difference) {
          const row=new Map(forms.get(a));
          for(const [i,q] of forms.get(b))add(row,i,difference?qNeg(q):q);
          emit(row,signed(difference??1,rational(d)));
        } else {
          const row=new Map();multiply(row,a,a);multiply(row,b,b);
          multiply(row,a,b,rational(-2*cosine(angle)));emit(row,qSquare(d));
        }
      }
      for(const chart of group)for(const [id,{sign,offset}] of chart.values)if(id!==label(chart)) {
        const row=new Map();multiply(row,id,id);multiply(row,label(chart),label(chart),rational(-sign));emit(row,offset);
      }
      const {rows,rank,columns}=affineReduce(equations,(a,b)=>quadratic(b)-quadratic(a) || a.localeCompare(b));
      // Inconsistent exact rows are not a tolerance-aware conflict proof.
      if(rows.slice(rank).some(row=>row.get('')[0]))return;
      rules=new Map();let linear=false;
      for(const row of rows.slice(0,rank)) {
        const key=columns.find(k=>row.get(k)?.[0]),rhs=new Map();
        for(const [k,v] of row)if(k!==key && v[0])rhs.set(k,k?qNeg(v):v);
        rules.set(key,rhs);if(!quadratic(key))linear=true;
      }
      if(!linear)break;
      for(const [id,row] of forms)forms.set(id,substitute(row,rules));
    }
    // In the quotient, r² = u*r + w iff the nonconstant parts are
    // proportional. The sign of x-w=u*r is essential for positive r.
    for(const chart of group) {
      const rows=[];
      for(const [id,{sign,offset}] of chart.values) {
        const r=forms.get(id),sq=new Map();multiply(sq,id,id);
        const rem=substitute(sq,rules),key=[...r.keys()].find(Boolean);
        if(!key && (r.get('')??zero)[0]<=0n)continue;
        const u=key?qDiv(rem.get(key)??zero,r.get(key)):zero;
        for(const [i,q] of r)add(rem,i,qNeg(qMul(u,q)));
        const l=minus(offset,rem.get('')??zero);rem.delete('');if(rem.size)continue;
        const k=qSquare(u);
        rows.push({A:one,B:signed(sign,minus(scale(2,l),k)),C:minus(qSquare(l),qMul(k,offset)),
          m:rational(sign),l,sign:u[0]<0n?-1:u[0]>0n?1:0});
      }
      const domain=rows.length && intersect(chart,rows);
      if(domain){chart.support=domain;changed.add(chart);}
    }
  }
  // A polynomial is a necessary relation in a chart parameter, low degree
  // first. Send at most quartics, intersect the images before taking roots.
  function relay(changed) {
    const zero=rational(0),one=rational(1),relations=new Map(),work=new Set(changed);
    const sub=(p,q)=>radialTrim(Array.from({length:Math.max(p.length,q.length)},(_,i)=>minus(p[i]??zero,q[i]??zero)));
    function mul(p,q) {
      if(!p.length || !q.length)return [];
      const out=Array(p.length+q.length-1).fill(zero);
      for(let i=0;i<p.length;i++)for(let j=0;j<q.length;j++)out[i+j]=qAdd(out[i+j],qMul(p[i],q[j]));
      return radialTrim(out);
    }
    function project(source,a,b,e) {
      // F=x²+Lx+M, t=sign*(x-offset). Horner reduction in the
      // original chart absorbs the affine substitution at every step.
      const y=[b.offset,rational(b.sign)],D=qSquare(e.d),m=cosineFactor(e.angle);
      const L=sub(mul([minus(rational(2),m)],y),[scale(2,D)]),delta=sub(y,[D]),M=mul(delta,delta);
      const sign=[rational(a.sign)],offset=[signed(a.sign,a.offset)],shift=sub(L,[qNeg(a.offset)]);
      let p=[],q=[];
      for(let i=source.length-1;i>=0;i--) {
        const r=sub(sub([source[i]],mul(offset,p)),mul(sign,mul(M,q)));
        q=mul(sign,sub(p,mul(shift,q)));p=r;
      }
      const H=sub(mul(p,p),mul(q,sub(mul(L,p),mul(M,q))));
      return radialSquareFree(H);
    }
    for(const chart of work) {
      work.delete(chart);if(chart.domain)continue;
      const domain=chart.support;
      let source=relations.get(chart);
      if(domain) {
        const {h,k,mask,root}=domain;
        source=root && mask!==3?[qNeg(qAdd(h,signed(mask===1?-1:1,root))),one]:[minus(qSquare(h),k),scale(-2,h),one];
      }
      if(!source || source.length<2 || source.length>5)continue;
      for(const e of chart.pending) {
        const peer=neighbour(chart,e);
        if(peer.domain || peer.support || peer.ready.length || !chart.certified || !peer.certified || !exactChord(e))continue;
        if(domain && pole(e.angle))peer.support=transport(chart,peer,e);
        if(!peer.support) {
          const from=charts.get(e.a)===chart?e.a:e.b,to=from===e.a?e.b:e.a;
          const projected=project(source,chart.values.get(from),peer.values.get(to),e);
          const prev=relations.get(peer),next=prev?radialGcd(prev,projected):projected;
          if(prev && next.length===prev.length)continue;
          relations.set(peer,next);
          if(next.length<2 || next.length>5)continue;
          if(next.length<=3)peer.support=intersect(peer,[],next);
        }
        if(peer.support)changed.add(peer);
        work.add(peer);
      }
    }
  }
  const handleOf=ids=>ids.reduce((a,b)=>order(a)<=order(b)?a:b);
  function drawnSide(chart,id) {
    const {sign,offset}=chart.values.get(id),seed=lengths.get(id)?.value??classes.get(id)[0].r.value;
    return less(signed(sign,minus(square(seed),offset)),chart.support.h)?-1:1;
  }
  const label=chart=>chart.block.variables[0];
  // Compare directly with the unsquared chord. For S=sign(c)(x+y-D),
  // sign(c)(d_actual²-D) = S-sqrt(mxy). Only S>0 needs squaring.
  function connect(e,allow,relaxed) {
    const left=charts.get(e.a),right=charts.get(e.b),j=left.support.k,k=right.support.k;
    const a=left.values.get(e.a),b=right.values.get(e.b),m=cosineFactor(e.angle);
    const x=image(a,left.support.h),y=image(b,right.support.h),c=Math.sign(cosine(e.angle));
    const mask=(r,t,test)=>rootMask(j,r,signed(a.sign,t),test);
    const constant=(a,b)=>qAdd(qSquare(a),qMul(j,qSquare(b)));
    // For each sign of w, return the z-mask where P+Qw is positive.
    // With opposite signs the norm selects the dominant term, including ties.
    function signs(p,u,q,v) {
      const r=minus(constant(p,u),qMul(k,constant(q,v))),t=scale(2,minus(qMul(p,u),qMul(k,qMul(q,v))));
      const gt=mask(r,t,s=>s>0),lt=mask(r,t,s=>s<0);
      return (i,h)=>{
        const A=mask(p,u,s=>s===i),B=mask(q,v,s=>s===i*h);
        return (A & B) | (A & gt) | (B & lt);
      };
    }
    function compare(D) {
      const l=minus(qAdd(x,y),D),two=scale(2,l);
      const S=signs(l,rational(1),rational(1),rational(0));
      const F=signs(minus(qAdd(qSquare(l),qAdd(j,k)),qMul(m,qMul(x,y))),minus(two,qMul(m,y)),
        minus(two,qMul(m,x)),minus(rational(2),m));
      return (i,h)=>i===c?S(c,h)&F(1,h):S(-c,h)|F(-1,h);
    }
    const d=qSquare(e.d),low=compare(relaxed?qMul(d,qSquare(1-TOL)):d);
    const high=relaxed?compare(qMul(d,qSquare(1+TOL))):low;
    const allowed=h=>3 & ~(low(-1,h)|high(1,h)),w=b.sign*label(right);
    allow(w,label(left),allowed(1));allow(-w,label(left),allowed(-1));
  }
  function implications(group,edges,relaxed=false) {
    const graph=new Map(),masks=new Map();
    const imply=(p,q)=>{if(!graph.has(p))graph.set(p,[]);graph.get(p).push(q);};
    function allow(p,id,mask) {
      if(!mask)imply(p,-p);
      else if(mask!==3){const q=mask===1?-id:id;imply(p,q);imply(-q,-p);}
    }
    for(const chart of group) {
      const id=label(chart),{mask}=chart.support;
      if(mask!==3)imply(mask===1?id:-id,mask===1?-id:id);
    }
    for(const e of edges)connect(e,allow,relaxed);
    function reach(p,set=new Set()) {
      const stack=[p];
      while(stack.length) {
        const x=stack.pop();if(set.has(x))continue;set.add(x);
        for(const y of graph.get(x)??[])stack.push(y);
      }
      return set;
    }
    for(const chart of group) {
      const id=label(chart);if(masks.has(id))continue;
      const lo=reach(-id),hi=reach(id),mask=(lo.has(id)?0:1)|(hi.has(-id)?0:2);
      if(!mask)return;
      // By contraposition R(id) intersect -R(-id) is exactly its SCC.
      for(const p of hi)if(lo.has(-p))masks.set(Math.abs(p),p>0 || mask===3?mask:3-mask);
    }
    return {masks,reach};
  }
  function commitDomain(chart,mask,proof) {
    const {block,support}=chart,{root,h}=support;
    chart.domain={...support,mask};
    chart.fixed=mask!==3 && root?qAdd(h,signed(mask===1?-1:1,root)):null;
    Object.assign(block,{proof,roots:mask===3?2:1,dimension:0,parameter:number(chart.fixed)});
    if(mask===3)program.branch=program.multiple=true;
    for(const e of chart.ready)covered.add(e.key);
  }
  const queue=new Set();
  for(const e of chords)if(!covered.has(e.key))for(const id of [e.a,e.b]) {
    const chart=charts.get(id);if(!chart.fixed){chart.links.add(e);queue.add(chart);}
  }
  const forced=queue.size?radialBounds():null;
  // A new rational singleton removes an unknown. Only its neighbours
  // need new unary rows; open components never choose an assembly.
  while(queue.size) {
    const changed=new Set(),unseeded=new Set();
    for(const chart of queue) {
      queue.delete(chart);if(chart.domain)continue;
      const ready=[],pending=[];let internal=false;
      for(const e of chart.links) {
        const peer=neighbour(chart,e);if(peer===chart)internal=true;
        (peer===chart || peer.fixed?ready:pending).push(e);
      }
      chart.ready=ready;chart.pending=pending;
      const certified=chart.certified && ready.every(e=>exactChord(e) && neighbour(chart,e).certified);
      const seed=certified?forced.get(chart):undefined;
      if(!ready.length && !seed){unseeded.add(chart);continue;}
      const rows=ready.map(e=>equation(e));
      const domain=chart.support=rows.every(Boolean)?intersect(chart,rows,seed && [qNeg(seed),rational(1)]):null;
      if(!domain) {
        if(seed)assert(false,'E-CONFLICT',{reason:'incompatible-radial-projection-contact',
          related:[...new Set([...chart.related(),...ready.flatMap(e=>neighbour(chart,e).related())])]});
        if(certified && internal && !pending.length && rows.length===1 && rationalChord(ready[0]))
          assert(false,'E-CONFLICT',{reason:'empty-signed-chord-domain',related:chart.related()});
        continue;
      }
      chart.certified=certified;
      if(domain.root && domain.mask!==3) {
        commitDomain(chart,domain.mask,seed?'radial-projection-contact':'signed-chord-intersection');
        for(const e of pending)queue.add(neighbour(chart,e));
      } else if(pending.length)changed.add(chart);
      else if((internal || ready.length>1) && !chart.block.variables.some(id=>external.has(id)))
        commitDomain(chart,domain.mask,'signed-chord-intersection');
    }
    // A linear seed or a functional identification can collapse products.
    // Trees already have an analytic lift.
    for(const start of unseeded) {
      if(!start.certified)continue;
      const group=new Set([start]),edges=new Set();let linear=false;
      for(const chart of group)for(const e of chart.pending) {
        const peer=neighbour(chart,e);if(!unseeded.has(peer) || !peer.certified || !rationalChord(e))continue;
        group.add(peer);edges.add(e);if(e.angle===PI || e.difference)linear=true;
      }
      for(const chart of group)unseeded.delete(chart);
      if(edges.size<group.size)continue;
      const eq=radialQuotient(group,edges);
      if(linear || eq)radialClosure(group,edges,changed,eq);
    }
    if(changed.size)relay(changed);
    const seen=new Set();
    for(const start of changed) {
      if(start.domain || !start.support || !start.pending.length || seen.has(start))continue;
      const group=new Set([start]),edges=new Set();let closed=true;
      for(const chart of group) {
        seen.add(chart);
        if(chart.block.variables.some(id=>external.has(id)))closed=false;
        for(const e of chart.pending) {
          const peer=neighbour(chart,e);
          if(!peer.support || peer.domain || !exactChord(e)){closed=false;continue;}
          edges.add(e);group.add(peer);
        }
      }
      if(!edges.size)continue;
      const certified=[...group].every(c=>c.certified),result=implications(group,edges);
      if(!result) {
        // A rounded input may miss the identity while passing the existing
        // distance contract. A tolerance band may veto conflict, never pin.
        if(certified && !implications(group,edges,true))assert(false,'E-CONFLICT',{
          reason:'inconsistent-signed-chord-implications',related:[...group].flatMap(c=>c.related())});
        continue;
      }
      const {masks,reach}=result,chosen=new Set();
      const handles=[...group].map(c=>handleOf(c.block.variables)).sort((a,b)=>order(a)-order(b) || a-b);
      for(const handle of handles) {
        const chart=charts.get(handle),id=label(chart),mask=masks.get(id);
        if(!closed && (mask===3 || !chart.support.root))continue;
        if(mask===3) {
          if(!chosen.has(id) && !chosen.has(-id))reach(drawnSide(chart,handle)*id,chosen);
          chart.side=chosen.has(id)?1:-1;
        }
        chart.certified=certified;
        commitDomain(chart,mask,'signed-chord-implications');
        if(!closed)for(const e of chart.pending)queue.add(neighbour(chart,e));
      }
      for(const e of edges)if(charts.get(e.a).domain && charts.get(e.b).domain)covered.add(e.key);
    }
  }
  for(const block of blocks) {
    const ids=block.variables,chart=charts.get(ids[0]),{fixed,values,low,high,inside,related,domain,certified}=chart;
    let t=fixed,handle,seed,side;
    if(domain && !fixed) {
      side=domain.mask===1?-1:1;
      if(domain.mask===3)side=chart.side??drawnSide(chart,handleOf(ids));
      if(domain.root)chart.branchPoint=qAdd(domain.h,signed(side,domain.root));
    } else if(!fixed) {
      assert(!high || less(low,high),'E-SOLVE',{reason:'squared-length-positive-boundary',related:related()});
      program.dof++;
      handle=handleOf(ids);
      const {sign,offset}=values.get(handle);
      const candidate=signed(sign,minus(square(input(handle)),offset));
      if(inside(candidate))chart.operand=candidate;
      seed=lengths.get(handle)?.value??input(handle);
      t=signed(sign,minus(square(seed),offset));
      if(!inside(t)) {
        if(handle===required) {
          const range=[low,high].map(q=>number(qAdd(signed(sign,q),offset))).sort((a,b)=>a-b);
          assert(false,'E-CONFLICT',{reason:'radial-driver-outside-positive-interval',related:related(),required:number(square(seed)),range});
        }
        t=qDiv(qAdd(low,high),rational(2));handle=null;
      }
    }
    block.expressions=ids.map(id=>{
      const row=values.get(id),{sign,offset}=row, dim=dimensions.get(id);
      const x=image(row,t??domain.h);
      let value;
      if(side) {
        const span=Math.sqrt(number(domain.k)), center=number(x);
        // Rationalize cancellation at the evaluation boundary only.
        value=Math.sqrt(side*sign<0?number(minus(qSquare(x),domain.k))/(center+span):center+span);
        assert(value>=EPS && finite(value),'E-SOLVE',{reason:'chord-evaluation-range',related:related()});
      } else value=dim??(id===handle?seed:Math.sqrt(number(x)));
      const metric=dim!==undefined?pins.get(id)[0]:fixed && certified?x:undefined;
      for(const n of classes.get(id))lengths.set(n.id,{...lengths.get(n.id),value,fixed:!block.dimension,square:metric});
      return {variable:id,sign,offset:number(offset)};
    });
  }
  // Start from authored operands or exact chart consequences. A displayed
  // radius may veto the selected assembly, but never provides a coefficient.
  function witness(pieces,edges,radius,steps=[],choices=[]) {
    const squares=new Map(),checks=new Set(edges),bounds=new Map();
    const fill=(chart,t)=>{
      if(!chart.certified || !t || !chart.inside(t))return false;
      for(const [id,row] of chart.values)squares.set(id,image(row,t));
      return true;
    };
    const starts=new Set(pieces.map(b=>charts.get(b.variables[0]))),dependent=new Set(steps.map(s=>charts.get(s.to)));
    for(const {a,b} of edges){starts.add(charts.get(a));starts.add(charts.get(b));}
    for(const chart of starts)if(!dependent.has(chart) && !fill(chart,chart.fixed??chart.branchPoint??chart.operand))return null;
    for(const [i,{e,from,to}] of steps.entries()) {
      const chart=charts.get(to),x=squares.get(from),d=rational(e.d);
      if(x && exactChord(e)) {
        const row=equation(e,squares),support=intersect(chart,[row]);
        if(!support)return null;
        const {mask,h,root}=support;
        if(root) {
          let side=mask===1?-1:1;
          if(mask===3) {
            const delta=minus(square(input(to)),qMul(qDiv(cosineFactor(e.angle),rational(4)),x))[0];
            const selected=choices[i]?.side??(delta>0n?1:delta<0n?-1:0);
            if(!selected)return null;
            side=chart.values.get(to).sign*selected;
          }
          if(!fill(chart,qAdd(h,signed(side,root))))return null;
          continue;
        }
      }
      // An unambiguous pendant can extend a proved bound without turning
      // its irrational root into a decimal coefficient.
      const cap=minus(d,rational(EPS));
      const bound=bounds.get(from)??(x && qRoot(x))??
        (x && cap[0]>0n && !less(qSquare(cap),x)?cap:null);
      if(!bound || less(cap,bound) || !chart.certified || chart.values.size!==1 || graph.get(to).length)return null;
      bounds.set(to,e.side>=0?d:qAdd(d,bound));checks.delete(e);
    }
    const seen=new Set();
    for(const [id,x] of squares) {
      const r=Math.sqrt(number(x));
      if(!(Math.abs(radius(id)-r)<=TOL*r) || (pins.get(id)??[]).some(p=>minus(p,x)[0]))return null;
      for(const edge of graph.get(id))if(!seen.has(edge)) {
        seen.add(edge);const y=squares.get(id===edge.a?edge.b:edge.a);
        if(!y || minus(qAdd(x,y),edge.value)[0])return null;
        if(edge.d===undefined)for(const e of pairs.get(angleKey([edge.a,edge.b])))checks.add(e);
      }
    }
    for(const e of checks) {
      const {a,b,d,angle}=e,x=squares.get(a),y=squares.get(b);
      if(!x || !y || !exactChord(e))return null;
      const l=minus(qAdd(x,y),qSquare(d));
      if(!l[0] || (l[0]>0n)!==(e.side<0) || minus(qSquare(l),qMul(cosineFactor(angle),qMul(x,y)))[0])return null;
    }
    return {squares,checks,kind:bounds.size?'analytic-tree':'rational'};
  }
  function contactProof(pieces,edges,parts,radius,plan,closed) {
    if(![...edges].some(e=>e.side<0 && !pole(e.angle) && exactChord(e)))return;
    const exact=witness(pieces,edges,radius,plan);
    if(exact?.kind!=='rational' || [...exact.squares.values()].some(x=>!less(minimum,x)))return;
    const proof=radialContactGraph(exact.checks,parts,exact.squares,cosineFactor,closed);
    if(proof)return {proof,read:id=>Math.sqrt(number(exact.squares.get(id)))};
  }
  // A cut is a statement about the input graph, not the rendered radii.
  // Restore original right-angle rows; a synthetic pair row is not a chord.
  function cutProof(pieces,edges,free) {
    for(const e of edges)if(!e.faithful || !functional(e,e.a) || !functional(e,e.b) || (!e.angle && !e.difference))return;
    const group=pieces.map(b=>charts.get(b.variables[0])),rows=new Set(edges);
    for(const chart of group)for(const id of chart.values.keys())for(const e of graph.get(id)) {
      if(e.d===undefined || !e.exact)return;
      rows.add(e);
    }
    const eq=radialQuotient(group,edges)??components(),labels=new Map();
    for(const c of group)for(const id of c.values.keys()) {
      const rep=eq.find(id);labels.set(rep,Math.min(labels.get(rep)??id,id));
    }
    const label=id=>labels.get(eq.find(id)),input=[];
    for(const row of rows) {
      const {a,b,d,angle,difference}=row;
      let u=label(a),v=label(b);
      if(difference?difference>0:u>v)[u,v]=[v,u]; // oriented differences: smaller radius first
      const k=angle===PI/2?0n:exactChord(row)?cosineFactor(angle)[0]:null;
      input.push({u,v,angle,d,value:qSquare(d),
        factor:k===null?chordFactorBounds(angle):[k,k,1n]});
    }
    const driver=free && handleOf(pieces[0].variables);
    const cut=monotoneCut(input.sort((a,b)=>a.u-b.u || a.v-b.v || a.angle-b.angle || a.d-b.d),free && label(driver));
    if(cut===false)assert(false,'E-CONFLICT',{reason:'empty-monotone-radial-cut',related:pieces.flatMap(b=>b.variables)});
    // Exact input rows can disprove a whole block even when the legacy
    // chart accepted a small residual. That chart cannot witness existence.
    if(!cut || group.some(c=>!c.certified))return;
    if(cut.two || cut.upperOnly)return cut;
    if(cut.read)return {proof:cut.proof,read:id=>cut.read(label(id))};
    // A free drawing preference is not an extra pin. Change it only when
    // even the outer projection excludes it, never during an exact move.
    const seed=square(lengths.get(driver).value);
    if(!less(seed,cut.low) && !less(cut.high,seed))return;
    if(driver===required)assert(false,'E-CONFLICT',{reason:'radial-driver-outside-positive-interval',
      related:pieces.flatMap(b=>b.variables),required:number(seed),range:[number(cut.low),number(cut.high)]});
    const chart=charts.get(driver),{sign,offset}=chart.values.get(driver),t=signed(sign,minus(cut.middle,offset));
    for(const [id,row] of chart.values)free.set(id,Math.sqrt(number(image(row,t))));
  }
  const remaining=chords.filter(e=>!covered.has(e.key));
  if(remaining.length)linkRadialBlocks(program,remaining,graph,classes,lengths,order,external,functional,witness,cutProof,contactProof);
  const byVariable=new Map(program.blocks.filter(b=>b.variables.length===1).map(b=>[b.variables[0],b]));
  const replaced=new Set();
  for(const {root,read,keys} of lines) {
    const ids=[...read.keys()].sort((a,b)=>a-b),old=ids.map(id=>byVariable.get(id));
    if(!old.every(b=>b?.dimension===1))continue;
    const handle=ids.reduce((a,b)=>order(b)<order(a)?b:a,ids[0]),driver=read.get(handle);
    const seed=qDiv(minus(rational(lengths.get(handle).value),driver.offset),driver.gain);
    let low=rational(EPS),high=null;
    for(const {gain,offset} of read.values()) {
      const bound=qDiv(minus(rational(EPS),offset),gain);
      if(gain[0]>0n){if(less(low,bound))low=bound;}
      else if(!high || less(bound,high))high=bound;
    }
    assert(!high || !less(high,low),'E-CONFLICT',{reason:'affine-length-empty-domain',related:ids});
    const parameter=less(seed,low)?low:high && less(high,seed)?high:seed;
    if(handle===required)assert(parameter===seed,'E-CONFLICT',{reason:'affine-length-driver-outside-domain',related:ids});
    const values=ids.map(id=>{const {gain,offset}=read.get(id);return number(qAdd(qMul(gain,parameter),offset));});
    if(values.some(v=>v<EPS || !finite(v)))continue;
    for(const [i,id] of ids.entries())for(const n of classes.get(id))lengths.set(n.id,{...lengths.get(n.id),value:values[i]});
    for(const b of old)replaced.add(b);
    for(const key of keys)covered.add(key);
    const dimension=Number(!high || less(low,high));
    program.dof+=dimension-ids.length;
    program.blocks.push({kind:'affine-length-line',variables:ids,dimension,root,
      interval:[number(low),number(high)],expressions:ids.map(variable=>{
        const {gain,offset}=read.get(variable);return {variable,gain:qText(gain),...(offset[0]?{offset:qText(offset)}:{})};
      })});
  }
  if(replaced.size)program.blocks=program.blocks.filter(b=>!replaced.has(b));
  if(classes.size<bones.length || doc.distances?.length) {
    if(mixed.length || angularRows.length || groups.length || exactAngles.some(r=>cosine(r.source))) {
      reads.push(...radialChartRows(charts));
      if(mixed.length || angularRows.length || reads.length || products.length || classes.size<bones.length)program.lift=radialLift(reads,products,owner,directionSpace(),mixed);
    }
  }
  lengths.radial=program; return program;
}

// Coherent signed differences, with exact open edges. The weights (q,k)
// denote q-kε in lexicographic order, not a numerical ε. Discard the
// potential after extracting the forced tight edges; it is not a pose.
function radialBudgetFace(arcs) {
  const p=new Map(),parent=new Map(),zero=rational(0);
  for(const {u,v} of arcs){p.set(u,[zero,0]);p.set(v,[zero,0]);}
  for(let pass=0;pass<p.size;pass++) {
    let last;
    for(const e of arcs) {
      const {u,v,w,open}=e,[x,k]=p.get(u),[y,j]=p.get(v),t=qAdd(x,w),h=k+Number(open);
      const cmp=t[0]*y[1]-y[0]*t[1];
      if(cmp<0n || !cmp && h>j){p.set(v,[t,h]);parent.set(v,e);last=v;}
    }
    if(last===undefined)break;
    if(pass===p.size-1) {
      for(let i=0;i<p.size;i++)last=parent.get(last).u;
      const cycle=[];
      for(let v=last;;) {const e=parent.get(v);cycle.push(e);v=e.u;if(v===last)break;}
      return {cycle};
    }
  }
  const out=new Map(),incoming=new Map(),tight=[];
  for(const v of p.keys()){out.set(v,[]);incoming.set(v,[]);}
  for(const e of arcs)if(!e.open && !qAdd(qAdd(p.get(e.u)[0],e.w),qNeg(p.get(e.v)[0]))[0]) {
    out.get(e.u).push(e.v);incoming.get(e.v).push(e.u);tight.push(e);
  }
  const seen=new Set(),order=[],component=new Map();
  for(const v of out.keys())if(!seen.has(v)) {
    const stack=[{v,i:0}];seen.add(v);
    while(stack.length) {
      const f=stack.at(-1),next=out.get(f.v);
      if(f.i===next.length){order.push(f.v);stack.pop();continue;}
      const u=next[f.i++];if(!seen.has(u)){seen.add(u);stack.push({v:u,i:0});}
    }
  }
  for(const v of order.reverse())if(!component.has(v)) {
    const queue=[v];component.set(v,v);
    for(const w of queue)for(const u of incoming.get(w))if(!component.has(u)){component.set(u,v);queue.push(u);}
  }
  return {active:tight.filter(({u,v,mirror})=>!mirror && component.get(u)===component.get(v))};
}

// Enclose 4 cos² with a fixed polynomial, not a rounded cosine. The
// degree-64 remainder, Horner truncations and declared-angle convention
// are bounded separately in the monotone-cut proof.
function chordFactorBounds(angle) {
  const p=10n**48n,pi=3141592653589793238462643383279502884197169399375n,t=angleTicks(angle);
  const [n,d]=t===undefined?rational(angle):[BigInt(t)*pi,BigInt(HALF_TURN)*p];
  let c=p;
  for(let i=64n;i;i-=2n)c=p-c*n*n/(d*d*i*(i-1n));
  const k=4n*c*c/p,margin=1024n;
  return [k<margin?0n:k-margin,k+margin>4n*p?4n*p:k+margin,p];
}

// Squared readings on a decimal lattice. D and EPS² are exact; only
// message endpoints round. Each edge is invertible on its certified domain.
function monotoneCut(rows,driver) {
  const digits=60n,unit=10n**digits,scaled=([n,d])=>unit%d?null:n*(unit/d),floor=scaled(qSquare(EPS));
  const nodes=new Map(),tree=[],extra=new Map(),seen=new Set(),pool=new Map();
  function vertex(id,d) {
    if(!nodes.has(id))nodes.set(id,{links:[],cap:d,min:floor,safe:floor});
    const v=nodes.get(id);if(d<v.cap)v.cap=d;return v;
  }
  // Equal input functions cannot disagree at their common output, even
  // when each individual return has a zero. Compare sorted labels once.
  let last;
  for(const row of rows) {
    if(last && last.u===row.u && last.v===row.v && last.angle===row.angle) {
      if(last.d!==row.d)return false;
      continue;
    }
    last=row;
    const d=scaled(row.value);if(d===null)return;
    const shift=!row.angle,acute=!shift && row.angle<PI/2;
    const a=vertex(row.u,d),b=vertex(row.v,shift?4n*d:d),e={a,b,d,shift,acute,row};
    // On r,s <= d an acute chord exchanges [K D,D]. A directed
    // difference maps [0,d] onto [d,2d] in unsquared radii.
    if(acute || shift) {
      const [l,h,p]=shift?[1n,1n,1n]:row.factor;
      if(l>p)return false;
      if(h>p)return;
      const low=l*d/p,high=(h*d+p-1n)/p;
      for(const v of shift?[b]:[a,b]) {
        if(low>v.min)v.min=low;
        if(high>v.safe)v.safe=high;
      }
    }
    a.links.push(e);b.links.push(e);
  }
  const root=nodes.get(driver)??nodes.values().next().value,order=[root];root.even=true;root.word={id:0};
  // Pull both terminal actions back to the edge chart. Different cuts
  // can be the same affine row on two common path prefixes.
  function close(e,u,v,{chart,sign,offset}) {
    if(u.chart===chart) {
      offset=qAdd(offset,sign===1?u.offset:qNeg(u.offset));sign*=u.sign;u=u.prev;
    }
    if(v.chart===chart) {
      offset=qAdd(offset,qNeg(v.offset));if(v.sign<0)offset=qNeg(offset);
      sign*=v.sign;v=v.prev;
    }
    // z(v) = sign*z(u) + offset. Inverting changes offset by -sign.
    if(u===v && sign===1)return !offset[0];
    if(u.id>v.id && sign===1)offset=qNeg(offset);
    const key=chart+'|'+angleKey([u.id,v.id])+'|'+sign;
    if(extra.has(key))return !qAdd(extra.get(key).offset,qNeg(offset))[0];
    extra.set(key,{e,offset});return true;
  }
  // A path word is valid on the whole projected interval, not just a germ.
  for(const a of order)for(const e of a.links)if(!seen.has(e)) {
    seen.add(e);
    const b=e.a===a?e.b:e.a,side=e.shift?(a===e.a?[-1,1]:[1,-1]):[1,1];
    if(b.word) {
      if(!close(e,a.word,b.word,radialAction(e.row,side)))return false;
      continue;
    }
    b.word=radialStep(pool,a.word,e.row,side);b.even=e.shift===a.even;
    order.push(b);tree.push({a,b,e});
  }
  if(order.length!==nodes.size)return;
  const cuts=[...extra.values()].map(r=>r.e).filter(({a,b,shift})=>(a.even===b.even)!==shift);
  function image({a,d,shift,acute,row},from,x,up) {
    if(shift) {
      const plus=from===a;
      if(!plus && x<=d)return 0n;
      const z=4n*x*d,s=integerRoot(z),delta=s+BigInt(up===plus && s*s!==z);
      return x+d+(plus?delta:-delta);
    }
    const [lo,hi,p]=row.factor,k=up===acute?hi:lo;
    if(x>d)x=d;
    if(acute && p*x<=k*d)return d;
    if(!k)return d-x;
    const h=2n*p*(d-x)+k*x,z=k*x*(4n*p*(d-x)+k*x),s=integerRoot(z);
    const delta=s+BigInt(up===acute && s*s!==z);
    return (h+(acute?delta:-delta)+(up?2n*p-1n:0n))/(2n*p);
  }
  // Inward messages prove every point extends. Outward messages contain
  // every solution. Intersections include all pendants, even off the cycle.
  function project(inner) {
    for(const v of order){v.lo=inner?v.safe:v.min;v.hi=v.cap;if(v.hi<v.lo)return false;}
    for(let i=tree.length-1;i>=0;i--) {
      const {a,b,e}=tree[i],lo=image(e,b,e.shift?b.lo:b.hi,inner),hi=image(e,b,e.shift?b.hi:b.lo,!inner);
      if(lo>a.lo)a.lo=lo;
      if(hi<a.hi)a.hi=hi;
      if(a.lo>a.hi)return false;
    }
    return true;
  }
  if(driver!==undefined && !extra.size) {
    if(!project(false))return false;
    const low=rational(root.lo,unit),high=rational(root.hi,unit);
    if(project(true) && root.lo<root.hi)return {low,high,middle:rational(root.lo+root.hi,2n*unit)};
    return;
  }
  // Compare two oppositely ordered functions, b and F(a). An inward
  // test uses their worst separation; an outward test their best.
  function trace(x,lowerEven,path=tree) {
    root.x=x;
    for(const {a,b,e} of path)b.x=image(e,a,a.x,b.even!==lowerEven);
  }
  function fits(e,left,inner) {
    const {a,b}=e,below=b.even===left,y=image(e,a,a.x,below!==inner);
    return below?b.x<=y:b.x>=y;
  }
  function signs(inner) {
    trace(root.lo,!inner);if(!cuts.every(e=>fits(e,true,inner)))return false;
    trace(root.hi,inner);return cuts.every(e=>fits(e,false,inner));
  }
  const cut=cuts[0]??extra.values().next().value?.e;
  if(!cut)return;
  // Bound b-F(a) on a whole interval. For co-oriented paths the two
  // extreme readings come from opposite ends, not a single trace.
  function residual(lo,hi,upper,path) {
    const {a,b}=cut;
    const high=b.even===upper;
    trace(high?hi:lo,!high,path);
    const x=b.x;
    if(!cuts.length)trace(high?lo:hi,high,path);
    return x-image(cut,a,a.x,!upper);
  }
  // Two distinct assemblies must transport the same squared difference
  // around the cycle. Bound the exact secant gain, including its diagonal.
  function separatedReturn() {
    for(const left of [true,false]) {
      trace(left?root.lo:root.hi,left);
      for(const v of order) {
        if(left===v.even){if(v.x>v.lo)v.lo=v.x;}
        else if(v.x<v.hi)v.hi=v.x;
      }
    }
    const arcs=[];
    function gain(a,b,e) {
      if(e.row.angle===PI/2){arcs.push([a,b,1n,1n],[b,a,1n,1n]);return;}
      if(a.lo<=0n || b.lo<=0n || a.lo>a.hi || b.lo>b.hi)return false;
      const [l,h,p]=e.shift?[4n,4n,1n]:e.row.factor;
      function factor(u,v) {
        const lo=integerRoot(unit*unit*l*v.lo/(4n*p*u.hi));
        const hi=integerRoot(unit*unit*h*v.hi/(4n*p*u.lo))+1n;
        return e.shift?[lo,hi]:e.acute?[unit-hi,unit-lo]:[unit+lo,unit+hi];
      }
      const [n,N]=factor(a,b),[d,D]=e.shift?[unit,unit]:factor(b,a);
      if(n<=0n || d<=0n)return false;
      arcs.push([a,b,n,D],[b,a,d,N]);
    }
    for(const e of seen)gain(e.a,e.b,e);
    return radialGainConflict(order,arcs);
  }
  let increasing=cut.b.even,proof=cuts.length?'monotone-cut':'curvature-cut';
  if(cuts.length) {
    const shared=extra.size===1 || commonRadialRoot(cut,extra);
    if(shared===false)return false;
    if(!shared || !project(true) || !signs(true)) {
      if(!project(false) || !signs(false))return false;
      return;
    }
  } else {
    const bends=extra.size===1?radialCurvature(tree,cut):[];
    if(!project(false))return false;
    if(!bends.length) {
      if(!separatedReturn())return;
      if(extra.size>1)return {upperOnly:true};
      proof='secant-cut';
    }
    const {lo,hi}=root;
    if(!project(true))return;
    const sign=(l,h)=>residual(l,h,true)<0n?-1:residual(l,h,false)>0n?1:0;
    const left=sign(lo,root.lo),right=sign(root.hi,hi);
    if(!left || !right)return;
    if(left===right) {
      if(!bends.length || bends.includes(-left))return false;
      // A single interior separator gives two disjoint sign changes.
      // Lack of separation is inconclusive, never a request to sample.
      const mid=(root.lo+root.hi)/2n;
      if(sign(mid,mid)===-left)return {two:true,proof:'curvature-cut'};
      return;
    }
    increasing=left<0;
  }
  // Existence and uniqueness are settled. A request for a coordinate is
  // the only consumer of the order oracle; never feed its digits back.
  let output;
  function read(id) {
    if(!output) {
      const needed=new Set([cut.a,cut.b]);
      for(let i=tree.length-1;i>=0;i--)if(needed.has(tree[i].b))needed.add(tree[i].a);
      const path=tree.filter(({b})=>needed.has(b));
      const compare=x=>increasing?residual(x,x,true,path)<=0n:residual(x,x,false,path)>=0n;
      const x=displayReading(root.lo,root.hi,compare),next=x+1n+(x>>55n);
      const check=ok=>assert(ok,'E-SOLVE',{reason:'implicit-radial-readout',radialCardinality:'one'});
      const end=next<root.hi?next:root.hi;
      check(increasing?residual(end,end,false,path)>=0n:residual(end,end,true,path)<=0n);
      trace(x,true);for(const v of order)v.left=v.x;
      trace(end,false);output=new Map();
      for(const [key,v] of nodes) {
        const [lo,hi]=v.even?[v.left,v.x]:[v.x,v.left];
        check(lo>0n && hi>=lo && (hi-lo)*10000000000n<=lo);
        const r=Math.sqrt(Number(`${(lo+hi)/2n}e-${digits}`));
        check(finite(r) && r>=EPS);output.set(key,r);
      }
    }
    return output.get(id);
  }
  return {read,proof};
}

// Max-times closure by path length. Only a strict gain on layer |V|
// rules out a positive difference vector; equality never certifies a pose.
function radialGainConflict(vertices,arcs) {
  let best=new Map(vertices.map(v=>[v,[1n,1n]]));
  for(const _ of vertices) {
    const next=new Map(best);let changed=false;
    for(const [a,b,n,d] of arcs) {
      const [x,y]=best.get(a),[u,v]=next.get(b);
      if(x*n*v>y*d*u){next.set(b,rational(x*n,y*d));changed=true;}
    }
    if(!changed)return false;
    best=next;
  }
  return vertices.length>0;
}

// Signed composition in r and r². Opposite weights cancel at the last
// common ancestor: the shared prefix only reparametrizes the interval.
function radialCurvature(tree,cut) {
  const weights=new Map([[cut.b,1]]),r=new Set(),x=new Set();
  function pull({a,e},w) {
    if(!w)return;
    if(!pole(e.row.angle))r.add(-w);
    if(e.row.angle!==PI/2)x.add(e.shift?(a===e.a?-w:w):e.acute?-w:w);
    weights.set(a,(weights.get(a)??0)+(e.shift?w:-w));
  }
  pull({a:cut.a,e:cut},-1);
  for(let i=tree.length-1;i>=0;i--)pull(tree[i],weights.get(tree[i].b));
  return [r,x].flatMap(b=>b.size===1?[...b]:[]);
}

// Coordinate conversion only: emit a binary fixed-point prefix from order
// comparisons. No pose, residual tolerance or trial geometry is involved.
function displayReading(lo,hi,atMost) {
  let x=lo;
  for(let bit=1n<<BigInt(hi.toString(2).length-1);bit && (bit<<64n)>=x;bit>>=1n) {
    const y=x+bit;if(y<=hi && atMost(y))x=y;
  }
  return x;
}

function radialSides(r,s,angle) {
  const c=cosine(angle),x=r-c*s,y=s-c*r;
  if(Math.min(Math.abs(x),Math.abs(y))<=branchGuard*Math.max(r,s))return null;
  return [Math.sign(x),Math.sign(y)];
}

// Write each centred chord as U²+C UV+V²+L U+M V=0.
function radialOrient(e,from) {
  return from===e.from?e:{from,to:e.from,mix:e.mix,L:e.M,M:e.L};
}
function radialProjection({mix,L,M},reverse=false) {
  const A=qAdd(qSquare(mix),[-4n,1n]);
  const B=qAdd(qMul([2n,1n],qMul(mix,M)),qMul([-4n,1n],L)),D=qSquare(M);
  const signed=x=>reverse?qNeg(x):x;
  return A[0]?'q:'+qText(qDiv(signed(B),A))+':'+qText(qDiv(D,A)):'l:'+qText(qDiv(signed(D),B));
}

// Matching profiles identify the quadratic field of two edges at a port,
// even at a fold. The equality transports through an entire phase group.
function radialPhaseBlock(edges) {
  const ports=new Map(),phase=components();
  let common=true,ellipse=true;
  for(const [i,[u,v,e]] of edges.entries())for(const id of [u,v]) {
    const row=radialOrient(e,id),key=radialProjection(row);
    if(!ports.has(id))ports.set(id,new Map());
    const at=ports.get(id);
    if(at.has(key))phase.join(i,at.get(key).i);
    else {
      common &&= !at.size;ellipse &&= key[0]==='q';
      at.set(key,{i,row});
    }
  }
  if(common)return ellipse?'fibre':null;
  // Distinct quadratic fields over a shared port intersect only in its
  // rational field. A second shared port must be the same reading up to
  // sign, so the two profiles must match under a *common* reversal.
  const overlaps=new Map();
  for(const at of ports.values())if(at.size>1) {
    const groups=[...at].map(([key,{i,row}])=>[phase.find(i),key,radialProjection(row,true)]).sort((a,b)=>a[0]-b[0]);
    for(const [i,[a,p,r]] of groups.entries())for(let j=i+1;j<groups.length;j++) {
      const [b,q,s]=groups[j];
      if(a===b)return 'lock';
      const pair=a+':'+b, direct=p+'|'+q, reverse=r+'|'+s, key=direct<reverse?direct:reverse;
      if(overlaps.has(pair) && overlaps.get(pair)!==key)return 'lock';
      overlaps.set(pair,key);
    }
  }
}

// At a strict seam the signed radical at zero is M. If the discriminants
// are proportional, W = r V + t U is forced without choosing another branch.
function radialSeam(a,b) {
  if(radialProjection(a)!==radialProjection(b))return false;
  if(!a.M[0])return; // common projection, but no distinguished branch at the fold
  const r=qDiv(b.M,a.M),minus=(x,y)=>qAdd(x,qNeg(y));
  const t=qMul([1n,2n],minus(qMul(r,a.mix),b.mix));
  if(!t[0])return {sign:r[0]>0n?1:-1}; // proportionality forces r²=1
  const Lt=qMul(a.L,t);
  return {from:a.to,to:b.to,mix:minus(qMul(a.mix,t),qMul([2n,1n],r)),
    L:minus(qMul(a.M,qSquare(t)),qMul(r,Lt)),M:Lt};
}

// On a fixed interface the neighbouring parameters have only finite choices.
// A lock on any subset therefore isolates this whole local radial component.
function radialContactGraph(edges,parts,squares,factor,closed) {
  const two=rational(2),label=({mix,L,M})=>[mix,L,M].map(qText).join(':'),rows=[];
  const lock='local-conic-lock';
  for(const {a,b,d,angle} of edges) {
    const A=parts.get(a),B=parts.get(b),x=squares.get(a),y=squares.get(b),k=factor(angle);
    const from=A.block.variables[0],to=B.block.variables[0];
    if(from===to)return lock;
    const twice=qMul(two,qAdd(qAdd(x,y),qNeg(qSquare(d))));
    const mix=qMul(rational(A.sign*B.sign),qAdd(two,qNeg(k)));
    const L=qMul(rational(A.sign),qAdd(twice,qNeg(qMul(k,y))));
    const M=qMul(rational(B.sign),qAdd(twice,qNeg(qMul(k,x))));
    rows.push({from,to,mix,L,M});
  }
  // Equal local functions imply equal increments, not equal radii.
  const eq=functionalQuotient(arc=>{
    for(const e of rows)for(const id of [e.from,e.to]) {
      const row=radialOrient(e,id);if(row.M[0])arc(id,label(row),row.to);
    }
  });
  const graph=new Map(),leaves=new Set(),seams=new Set();
  function touch(id) {
    const size=graph.get(id).size;
    if(size===1)leaves.add(id);
    if(size===2)seams.add(id);
  }
  function put(e) {
    const {from,to}=e;if(from===to)return false;
    const old=graph.get(from)?.get(to);
    if(old)return label(radialOrient(old,from))===label(e);
    if(!e.M[0])e=radialOrient(e,to);
    for(const [a,b] of [[from,to],[to,from]]) {
      if(!graph.has(a))graph.set(a,new Map());
      graph.get(a).set(b,e);touch(a);
    }
    return true;
  }
  for(const e of rows)if(!put(eq?{...e,from:eq.find(e.from),to:eq.find(e.to)}:e))return lock;
  const proof=radialConicProof(graph);
  if(proof || !closed)return proof;

  // Existential projection at a one-scalar interface. Absent guard = both
  // sides; an empty intersection isolates the component. Zero always lifts.
  const guards=new Map(),contactLock='local-contact-lock';let changed=false;
  function guard(id,sign) {
    if(guards.has(id))return guards.get(id)===sign;
    guards.set(id,sign);return true;
  }
  function project(parent,e) {
    const {to,L,M}=radialOrient(e,parent),side=guards.get(to);
    if(!M[0])return guard(parent,L[0]>0n?-1:1);
    if(!L[0])return !side || side===(M[0]>0n?-1:1);
    return !side || guard(parent,(L[0]>0n)===(M[0]>0n)?-side:side);
  }
  function drop(id) {
    for(const peer of graph.get(id).keys()){graph.get(peer).delete(id);touch(peer);}
    graph.delete(id);guards.delete(id);changed=true;
  }
  while(leaves.size || seams.size) {
    const queue=leaves.size?leaves:seams;
    const pivot=queue.values().next().value,peers=graph.get(pivot);queue.delete(pivot);
    if(queue===leaves) {
      if(peers?.size!==1)continue;
      const [parent,e]=peers.entries().next().value;
      if(!project(parent,e))return contactLock;
      drop(pivot);continue;
    }
    if(peers?.size!==2)continue;
    const [a,b]=[...peers.values()].map(e=>radialOrient(e,pivot)), joined=radialSeam(a,b);
    let u=a.to,v=b.to;
    // Two independent quadratic covers have no third monic conic between
    // their outputs: mixed radicals cannot cancel, nor can the two squares.
    if(joined===false && graph.get(u).has(v))return lock;
    if(!joined)continue;
    // A non-alias seam has at least one regular output. If both fold,
    // the alias keeps the common image side, not either inverse branch.
    const control=a.L[0]?a:b;
    if(!project(control.to,control))return contactLock;
    drop(pivot);
    if(!joined.sign){if(!put(joined))return lock;continue;}
    if(graph.get(u).size<graph.get(v).size)[u,v]=[v,u];
    const {sign}=joined,signed=x=>sign>0?x:qNeg(x);
    if(guards.has(v) && !guard(u,sign*guards.get(v)))return contactLock;
    const incident=graph.get(v);drop(v);
    for(const [id,e] of incident) {
      const {mix,L,M}=radialOrient(e,v);
      if(!put({from:u,to:id,mix:signed(mix),L:signed(L),M}))return lock;
    }
  }
  if(changed)return radialConicProof(graph,guards);
}

// At any pole of a hypothetical motion, all readings have the same pole
// order. Detect incompatible equality classes in its leading coefficient,
// principal part, and centred constant term without choosing a pole sheet.
function radialPoleConflict(edges) {
  const fourth=components(),principal=components(),centres=components(),ports=new Map(),cuts=[];
  function port(id,h) {
    if(!ports.has(id))ports.set(id,new Map());
    const at=ports.get(id),key=qText(h);
    if(!at.has(key))at.set(key,{});
    return at.get(key);
  }
  for(const [,,{from:u,to:v,mix:C,L,M}] of edges) {
    const [c,d]=C,s=c===2n*d?1n:c===-2n*d?-1n:0n;
    if(!c || s)fourth.join(u,v);else cuts.push([fourth,u,v]);
    if(s && L[0]*M[1]!==s*M[0]*L[1])cuts.push([principal,u,v]);
    else principal.join(u,v);
    if(!s) {
      const D=qAdd([4n,1n],qNeg(qSquare(C)));
      const h=(a,b)=>qDiv(qAdd(qMul(C,b),qMul([-2n,1n],a)),D);
      centres.join(port(u,h(L,M)),port(v,h(M,L)));
    }
  }
  if(cuts.some(([eq,u,v])=>eq.find(u)===eq.find(v)))return true;
  for(const at of ports.values()) {
    const seen=new Set();
    for(const id of at.values()) {
      const k=centres.find(id);
      if(seen.has(k))return true;
      seen.add(k);
    }
  }
  return false;
}

// Strict separable conics are affine/power germs (Panazzolo, Thm 1.7).
// Normalize the tree derivative at each port. A letter (a,b) represents
// 1+b*y = (1+a*x)^(b/a); only matching scales join, without expanding powers.
function radialPowerBlock(edges) {
  const graph=new Map(),pool=new Map(),two=rational(2),identity={id:0};
  let complete=true;
  for(const [,,{from,to,mix,L,M}] of edges) {
    const c=mix[0],d=2n*mix[1];
    if(c && c!==d && c!==-d) {complete=false;continue;}
    const sign=c>0n?1:c<0n?-1:0;
    if(!L[0] || !M[0] || sign && L[0]*M[1]===BigInt(sign)*M[0]*L[1]) {complete=false;continue;}
    for(const [u,v,l,m] of [[from,to,L,M],[to,from,M,L]]) {
      if(!graph.has(u))graph.set(u,[]);
      graph.get(u).push({to:v,l,m,sign});
    }
  }
  function append(word,a,b) {
    if(word.b===a){a=word.a;word=word.prev;}
    if(a===b)return word;
    const key=word.id+'|'+a+'|'+b;
    if(!pool.has(key))pool.set(key,{id:pool.size+1,prev:word,a,b});
    return pool.get(key);
  }
  const seen=new Map();
  for(const root of graph.keys())if(!seen.has(root)) {
    const queue=[root];seen.set(root,{gain:rational(1),word:identity});
    for(const u of queue) {
      const {gain,word}=seen.get(u);
      for(const {to,l,m,sign} of graph.get(u)) {
        const g=qNeg(qDiv(qMul(l,gain),m)),old=seen.get(to);
        if(old && (old.gain[0]!==g[0] || old.gain[1]!==g[1]))return 'lock';
        const w=sign?qAdd(gain,sign===1?g:qNeg(g)):null;
        const a=qDiv(qMul(two,w??gain),sign===-1?qNeg(m):sign===1?m:l);
        const b=qDiv(qMul(two,w??g),sign?l:m);
        const [x,y,xx,yy]=[a,b,qMul(two,a),qMul(two,b)].map(qText);
        const next=sign?append(append(word,xx,x),y,yy):append(append(word,x,xx),yy,y);
        if(old){if(old.word!==next)return 'lock';}
        else {seen.set(to,{gain:g,word:next});queue.push(to);}
      }
    }
  }
  if(complete)return 'fibre';
}

function radialConicProof(graph,guards) {
  const sides=components(),positive=Infinity,one=rational(1),lock='local-contact-lock';
  const link=(u,v)=>{sides.join(u,v);sides.join(-u,-v);return sides.find(u)===sides.find(-u);};
  let contact=!!guards;
  for(const [id,sign] of guards??[])if(link(sign*id,positive))return lock;
  for(const [id,peers] of graph)for(const e of peers.values())if(e.from===id) {
    const {from:u,to:v,L,M}=e,step=Number(!L[0]),sign=M[0]>0n?-1:1;
    if(step) {
      contact=true;
      if(link(sign*v,positive))return lock;
    } else if(link(u,sign*(L[0]>0n?1:-1)*v))return lock;
    const g=qDiv(step?one:L,M);
    e.step=step;e.gain=g[0]<0n?qNeg(g):g;
  }
  const first=graph.keys().next().value,tree=new Map([[first,{height:0,depth:0}]]);
  for(const [u,{height,depth}] of tree)for(const [v,e] of graph.get(u)) {
    const h=height+(u===e.from?e.step:-e.step);
    if(!tree.has(v))tree.set(v,{height:h,depth:depth+1,prev:u,edge:e});
    else if(tree.get(v).height!==h)return lock;
  }
  let liftable=true,proved=contact;
  for(const {edges} of edgeBlocks(graph,first))if(edges.length>1) {
    const phase=radialPhaseBlock(edges);
    if(phase==='lock')return 'local-conic-lock';
    if(phase==='fibre')continue;
    const power=radialPowerBlock(edges);
    if(power==='lock')return 'local-power-lock';
    if(power==='fibre'){proved=true;continue;}
    if(radialPoleConflict(edges))return 'local-conic-lock';
    liftable=false;
    if(contact)for(const [, ,e] of edges)if(tree.get(e.from).edge!==e && tree.get(e.to).edge!==e && contactGainConflict(e,tree))return lock;
  }
  if(liftable && proved)return !contact || guards?'local-phase-fibre':'local-contact-fibre';
}

// The tree paths give a cycle basis, not a search over pose branches. At
// level h, the leading amplitude equation has log weight log(gain)/2^h.
// Cancel the dyadic powers by exact square roots from highest level down.
function contactGainConflict(edge,tree) {
  const products=new Map(),one=rational(1);
  function add(e,forward) {
    const {height}=tree.get(e.to),g=forward?e.gain:qDiv(one,e.gain);
    products.set(height,qMul(products.get(height)??one,g));
  }
  function up(id,forward) {
    const {edge,prev}=tree.get(id);
    add(edge,(prev===edge.from)===forward);return prev;
  }
  let u=edge.from,v=edge.to;add(edge,true);
  while(u!==v) {
    if(tree.get(u).depth>=tree.get(v).depth)u=up(u,true);
    else v=up(v,false);
  }
  const levels=[...products.keys()],bottom=Math.min(...levels);let gain=one;
  for(let h=Math.max(...levels);h>=bottom;h--) {
    gain=qMul(gain,products.get(h)??one);
    if(h===bottom)return gain[0]!==gain[1];
    gain=qRoot(gain);if(!gain)return true;
  }
}

// Compare two actual solutions of a chord: (r+r'-c(s+s'))Δr +
// (s+s'-c(r+r'))Δs = 0. Strict signs persist on a neighbourhood.
// A negative cycle forces zero change. A balanced graph proves nothing.
function radialSignLock(edges,parts,radius,functional) {
  const parity=components(),arcs=new Map();
  function link(e,sign) {
    const u=parts.get(e.a),v=parts.get(e.b),i=u.block.variables[0],j=v.block.variables[0];
    sign*=u.sign*v.sign;
    parity.join(i,sign*j);parity.join(-i,-sign*j);
    return parity.find(i)===parity.find(-i);
  }
  // Global secants first. A one-way function transports equality but
  // not a sign. A two-root edge transports only finiteness.
  for(const e of edges) {
    const a=parts.get(e.a).block.variables[0],b=parts.get(e.b).block.variables[0];
    if(!arcs.has(a))arcs.set(a,[]);
    if(!arcs.has(b))arcs.set(b,[]);
    const x=functional(e,e.a),y=functional(e,e.b);
    if(x)arcs.get(a).push(b);
    if(y)arcs.get(b).push(a);
    if(e.faithful && x && y && (e.angle || e.difference))link(e,e.angle===0?1:-1);
  }
  const fixed=new Set();
  for(const i of arcs.keys())if(parity.find(i)===parity.find(-i))fixed.add(i);
  if(fixed.size) {
    for(const i of fixed)for(const j of arcs.get(i))fixed.add(j);
    return fixed.size===arcs.size?'global-sign-lock':'finite-sign-lock';
  }
  for(const e of edges)if(e.faithful) {
    const sides=radialSides(radius(e.a),radius(e.b),e.angle);
    if(sides && link(e,-sides[0]*sides[1]))return 'local-sign-lock';
  }
  return null;
}

// A strict chord acts by z' = sign*z + offset in a scalar chart. For an
// oblique chord z=acos(r sin(angle)/d), z'=x*(angle-y*z). Compare exact
// angle labels, never computed phases, sines or rounded block offsets.
function radialAction({angle,d,value},[x,y]) {
  let chart,offset,sign=-x*y;
  if(pole(angle)) {chart=1;offset=rational(y*d);}
  else if(angle===PI/2) {chart=2;offset=value;}
  else {
    const t=angleTicks(angle);
    chart=d+':'+(t===undefined?'raw:'+angle:Math.min(t,HALF_TURN-t));
    offset=rational(x*(t??1));
  }
  return {chart,offset,sign};
}
function radialAppend(prev,{chart,offset,sign}) {
  if(prev.chart===chart) {
    offset=qAdd(offset,sign===1?prev.offset:qNeg(prev.offset));
    sign*=prev.sign;prev=prev.prev;
    if(sign===1 && !offset[0])return prev;
  }
  return {prev,chart,sign,offset};
}
function radialStep(pool,prev,edge,side) {
  const word=radialAppend(prev,radialAction(edge,side));
  if(word.id!==undefined)return word;
  const key=word.prev.id+'|'+word.chart+'|'+word.sign+'|'+qText(word.offset);
  if(!pool.has(key)){word.id=pool.size+1;pool.set(key,word);}
  return pool.get(key);
}

// A decreasing return H has at most one fixed point. Each commuting G
// must preserve it. A strict order between HG and GH rules it out.
function commonRadialRoot(first,extra) {
  function loop({a,b,row,shift}) {
    let w=radialAppend(a.word,radialAction(row,shift?[-1,1]:[1,1]));
    for(let v=b.word;v.prev;v=v.prev)
      w=radialAppend(w,{chart:v.chart,sign:v.sign,offset:v.sign===1?qNeg(v.offset):v.offset});
    return w;
  }
  function product(u,v) {
    const stack=[];
    for(;v.prev;v=v.prev)stack.push(v);
    while(stack.length)u=radialAppend(u,stack.pop());
    return u;
  }
  function compare(u,v) {
    let sign=1,order=0;
    while(u.prev || v.prev) {
      // Unmatched translations compare to the identity in their own chart.
      const both=u.chart===v.chart && u.sign===v.sign;
      const left=both || u.sign===1,right=both || (!left && v.sign===1);
      if(!left && !right)return;
      const term=left?u:v;
      const d=both?qAdd(u.offset,qNeg(v.offset))[0]:left?u.offset[0]:-v.offset[0];
      if(d) {
        const side=sign*(typeof term.chart==='string'?-1:1)*(d>0n?1:-1);
        if(order && order!==side)return;
        order=side;
      }
      sign*=term.sign;
      if(left)u=u.prev;
      if(right)v=v.prev;
    }
    return order;
  }
  const h=loop(first);let shared=true;
  for(const {e} of extra.values())if(e!==first) {
    const g=loop(e),order=compare(product(h,g),product(g,h));
    if(order || compare(h,g))return false;
    if(order===undefined)shared=undefined;
  }
  return shared;
}

// Strip trees by incidence, never by endpoint pairs (parallel edges count).
// Reverse deletion order is an outward analytic evaluation plan.
function radialLeaves(edges,owner) {
  const links=new Map(),leaves=[],steps=[];
  for(const e of edges)for(const id of [e.a,e.b]) {
    const b=owner(id);
    if(!links.has(b))links.set(b,[]);
    links.get(b).push({e,to:id,from:id===e.a?e.b:e.a});
  }
  const degree=new Map();
  for(const [b,list] of links){degree.set(b,list.length);if(list.length===1)leaves.push(b);}
  for(const b of leaves) {
    if(!degree.get(b))continue;
    const step=links.get(b).find(s=>degree.get(owner(s.from)));
    steps.push(step);degree.set(b,0);
    const next=owner(step.from),n=degree.get(next)-1;
    degree.set(next,n);if(n===1)leaves.push(next);
  }
  return steps.reverse();
}

function radialPathProof(edges,graph,radius) {
  const links=new Map(), pool=new Map(), seen=new Set();
  const incident=id=>{
    if(!links.has(id))links.set(id,new Set(graph.get(id)));
    return links.get(id);
  };
  for(const e of edges){incident(e.a).add(e);incident(e.b).add(e);}
  const words=new Map([[links.keys().next().value,{id:0}]]);
  let same=true;
  for(const [a,u] of words)for(const e of incident(a)) {
    if(seen.has(e))continue;seen.add(e);
    const b=e.a===a?e.b:e.a, r=radius(a), s=radius(b), sides=radialSides(r,s,e.angle);
    if(!sides || r<=EPS || s<=EPS || e.faithful===false || e.angle===PI/2 && !e.exact)return null;
    const v=radialStep(pool,u,e,sides);
    if(!words.has(b))words.set(b,v);
    else if(words.get(b)!==v)same=false;
  }
  if(same)return 'local-path-identity';
  // Strict pendant maps extend both ways; only the 2-core needs a converse.
  for(const {e} of radialLeaves(seen,id=>id))seen.delete(e);
  // Only affine/power germs have the converse here (Panazzolo, Thm 1.7).
  // Nonidentity isolates an EXISTING solution; a small residual is not one.
  for(const {a,b,angle,d,value} of seen) {
    const r=radius(a),s=radius(b);
    if(!pole(angle) && angle!==PI/2)return null;
    const sum=angle===PI/2?qAdd(qSquare(r),qSquare(s)):qSquare(qAdd(rational(r),rational(angle===PI?s:-s)));
    if(qAdd(sum,qNeg(value??qSquare(d)))[0])return null;
  }
  return 'local-power-lock';
}

// Contracted blocks expose one signed-affine parameter each. In a rooted
// tree a strict chord lifts it analytically, not by searching assemblies.
// Keep each whole substitution local until every positive interval checks.
function linkRadialBlocks(program,chords,graph,classes,lengths,order,external,functional,witness,cutProof,contactProof) {
  const parts=new Map(), links=new Map(), anchors=new Map();
  for(const block of program.blocks) {
    links.set(block,[]);
    for(const x of block.expressions) parts.set(x.variable,{block,...x});
  }
  // Fixed pieces are boundaries, not bridges between unrelated subtrees.
  for(const e of chords) for(const to of [e.a,e.b]) {
    const {block}=parts.get(to);if(!block.dimension)continue;
    const from=to===e.a?e.b:e.a;
    links.get(block).push(e);
    if(!parts.get(from).block.dimension)anchors.set(block,{e,from,to});
  }
  const seen=new Set(), replaced=new Set(), merged=[];
  // Anchor first; otherwise use the driver, then canonical variable order.
  // Start a closed chain on a junction, not on a dangling, possibly irrational lift.
  const priority=b=>b.variables.reduce((best,id)=>Math.min(best,order(id)),Infinity);
  const roots=program.blocks.toSorted((a,b)=>priority(a)-priority(b) || links.get(b).length-links.get(a).length);
  for(const start of [...anchors.keys(),...roots]) if(links.get(start).length && !seen.has(start)) {
    const fixed=anchors.has(start), pieces=[start], edges=new Set(), plan=fixed?[anchors.get(start)]:[];
    seen.add(start);
    for(const block of pieces)for(const e of links.get(block))if(!edges.has(e)) {
      edges.add(e);
      const from=parts.get(e.a).block===block?e.a:e.b, to=e.a===from?e.b:e.a, next=parts.get(to).block;
      if(next.dimension && !seen.has(next)){seen.add(next);pieces.push(next);plan.push({e,from,to});}
    }
    const values=new Map(), joins=[], radius=id=>values.get(id)??lengths.get(id).value;
    const closed=edges.size!==plan.length;
    const variables=pieces.flatMap(b=>b.variables).sort((a,b)=>a-b),coupled=variables.some(id=>external.has(id));
    let proof=fixed?'finite-propagation':closed?radialSignLock(edges,parts,radius,functional):null;
    const cut=proof==='global-sign-lock'?cutProof(pieces,edges):
      !proof && !coupled?cutProof(pieces,edges,values):null;
    if(cut?.proof==='curvature-cut')proof='global-curvature-lock';
    if(cut?.upperOnly || cut?.proof==='secant-cut')proof='global-secant-lock';
    const one=proof==='global-sign-lock' || proof==='global-secant-lock' || (proof==='global-curvature-lock' && !cut.two);
    const global=one || cut?.two || proof==='finite-sign-lock';
    const contact=!fixed && !global && !coupled?contactProof(pieces,edges,parts,radius,plan,closed):null;
    if(contact) {
      proof=contact.proof;
      for(const id of variables)values.set(id,contact.read(id));
    }
    let locked=!!proof && !['local-contact-fibre','local-phase-fibre'].includes(proof);
    const satisfied=()=>[...edges].every(({a,b,d,angle})=>Math.abs(Math.hypot(radius(a)-radius(b)*cosine(angle),
      radius(b)*sine(angle))-d)<=TOL*d);
    // All fixed boundaries must pass the same edge and path checks below.
    const lift=!contact && (!closed || !locked || (fixed && !satisfied()));
    // An unanchored circuit can still be a source for its dependent trees.
    // Grow outwards only; no pendant may set the locked core's radius.
    const steps=lift?plan:global?radialLeaves(edges,id=>parts.get(id).block):[];
    let branch=closed || !!contact && locked, multiple=false;
    for(const {e:{angle,d,key},from,to} of steps) {
      const {block,sign,offset}=parts.get(to);
      const r=radius(from), c=cosine(angle), h=r*c, p=r*sine(angle);
      const gap=angle===PI/3 || angle===2*PI/3 || angle===PI-PI/3?d*d-.75*r*r:(d-p)*(d+p), minimum=h<=0?r:p;
      if(fixed && !branch)assert(d>=minimum-TOL*Math.max(d,r),'E-CONFLICT',
        {reason:'radial-chord-domain',related:key.split(':').map(Number),required:d,minimum});
      if(!(gap>TOL*Math.max(r,d)**2))break; // tangency is not a strict chart
      const far=h+(h<0?-1:1)*Math.sqrt(gap), other=(r-d)*(r+d)/far;
      const parameter=s=>sign*(s*s-offset), [lo,hi]=block.interval;
      // The domain includes EPS. A root on (or rounded across) a boundary
      // is not proof that the OTHER root is the only legal assembly.
      const valid=s=>{
        const guard=64*Number.EPSILON;
        if(!finite(s*s) || Math.abs(s-EPS)<=guard*Math.max(r,d,EPS))return null;
        if(s<EPS)return false;
        const t=parameter(s);
        for(const bound of block.interval)if(bound!==null &&
          Math.abs(t-bound)<=guard*Math.max(s*s,Math.abs(offset),Math.abs(bound)))return null;
        return (lo===null || t>lo) && (hi===null || t<hi);
      };
      const a=valid(far), b=valid(other);if(a===null || b===null || (!a && !b))break;
      let s=a?far:other;
      if(a && b) {
        // Only the originally drawn side selects a discrete assembly.
        const side=lengths.get(to).value-h;
        if(!side)break;
        s=side>0?far:other;branch=true;
        if(links.get(block).length===1) {
          if(fixed)multiple=true;
          else if(global && block.variables.length===1 && !external.has(to)) {
            // Only an isolated leaf can change independently. Vieta's other
            // root is exact once the whole rational witness checks below.
            const y=rational(s),alt=qDiv(qAdd(qSquare(r),qNeg(qSquare(d))),y);
            multiple ||= qAdd(alt,rational(-EPS))[0]>=0n && !!qAdd(y,qNeg(alt))[0];
          }
        }
      }
      const t=parameter(s);
      for(const x of block.expressions)values.set(x.variable,Math.sqrt(x.sign*t+x.offset));
      if(!block.variables.every(id=>values.get(id)>EPS && finite(values.get(id))) || Math.abs(values.get(to)-s)>TOL*s)break;
      joins.push({key,from,to,angle,d,side:Math.sign(s-h),...(a && b?{twoRoots:true}:{})});
    }
    if(joins.length!==steps.length) {
      if(!global)continue;
      // At a non-strict lift keep only an independently verified placement.
      values.clear();multiple=false;
    }
    const placed=(closed || contact) && satisfied();
    const exact=global && placed?witness(pieces,edges,radius,steps.slice(0,joins.length===steps.length?steps.length:0),joins)?.kind??null:null;
    if(cut?.upperOnly && !exact)continue;
    if(cut?.two && !exact)assert(false,'E-SOLVE',{
      reason:'ambiguous-radial-cut',radialCardinality:'two',related:variables});
    const implicit=!!cut?.read && !exact && !coupled;
    if(closed || contact) {
      if(!implicit && !placed)continue;
      if(lift) {
        const path=radialPathProof(edges,graph,radius);
        if(!path || (fixed && path!=='local-path-identity'))continue;
        if(!fixed){proof=path;locked=path==='local-power-lock';}
      }
      if(locked)for(const id of variables)values.set(id,implicit?undefined:radius(id));
    }
    if((exact || implicit) && one)branch=false;
    // A merely local pin cannot enter a reduction assuming global constants.
    if(locked && branch && coupled)continue;
    for(const [id,value] of values)for(const n of classes.get(id))
      lengths.set(n.id,{...lengths.get(n.id),fixed:locked,value,...(implicit?{read:()=>cut.read(id)}:{})});
    for(const e of edges)program.covered.add(e.key);
    for(const b of pieces)replaced.add(b);
    program.dof-=pieces.length-Number(!locked);
    if(locked && branch)program.branch=true;
    if(locked && !fixed && !global)program.local=true;
    if(cut?.two || ((fixed || exact==='rational') && multiple))program.multiple=true;
    const bound=global?{upperBound:one?'one':cut?.two?'two':'finite',exactWitness:!!exact,witness:exact,
      ...(cut?.proof?{existenceProof:cut.proof}:{})}:{};
    merged.push({variables,dimension:locked?0:1,pieces,...bound,
      ...(closed || contact?{proof,closure:[...edges]}:{joins})});
  }
  if(merged.length) {
    program.kind='chord-linked-squared-lengths';
    program.blocks=program.blocks.filter(b=>!replaced.has(b)).concat(merged);
  }
}

function lengthDefinition(doc, cache) {
  return relationLengths(doc,cache.compiled,
    new Map([...cache].map(([id,e])=>[id,e.ref])));
}

// A graph-elimination certificate counts continuous direction freedoms from
// sphere (2), nonpolar circle (1), or a finite intersection (0). This is not
// a Jacobian rank at the current pose. Fixedness propagates along the SAME plan.
function analyzeSpheres(doc, cache) {
  const {program,fixed}=cache.sphere, {plan,anchors,graph,groups,signed}=program;
  const refs=ids=>[...new Set(ids.map(id=>Math.abs(id)))].map(id=>cache.get(id).ref), redundant=[], issues=program.blocks.map(ids=>
    ({reason:'unreduced-angle-block',refs:refs(ids.flatMap(id=>groups.get(id)))}));
  const length=lengthDefinition(doc,cache), lengthDof=length.dof;
  redundant.push(...length.redundant); let angular=0;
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
  for (const ids of groups.values()) if (ids.length>1 && ids.some(id=>id && sine(cache.get(id).values[1])<=ANGLE && cache.get(id).n.b.kind!=='dim'))
    issues.push({reason:'polar-boundary',refs:refs(ids)});
  const poses=new Map([[0,{fixed:true,frame:true}]]);
  for (const e of cache.values()) if (e.n.id) {
    const axisFixed=!!fixed.get(signed.get(e.n.id).axis), parent=poses.get(e.n.parent);
    poses.set(e.n.id,{fixed:parent.fixed && axisFixed && e.fixedR,
      frame:parent.frame && axisFixed && (sine(e.values[1])>ANGLE || e.n.b.kind==='dim')});
  }
  // The omitted clock row cuts one common rotation, never an internal DOF.
  if(program.gauge && !issues.length) angular--;
  const exact=!issues.length, dof=exact?lengthDof+angular:null, mobility=lengthDof+angular?'under':exact?'full':'undetermined';
  return {result:{state:redundant.length?'over':issues.length?'undetermined':mobility,mobility,dof,lengthDof,angularDof:exact?angular:null,redundant,issues},poses};
}

// World placement does not define structural rigidity. The frame-tree domain
// has independent coordinate charts; a coupled moving-frame block has no such
// product certificate and must not be counted by hand-written case branches.
function analyzePlacement(doc, cache) {
  if(cache.sphere) {
    const analysis=analyzeSpheres(doc,cache);
    if(cache.compiled.freeAngles.length) {
      analysis.result.dof=null;analysis.result.angularDof=null;
      analysis.result.mobility=analysis.result.lengthDof?'under':'undetermined';
      analysis.result.state=analysis.result.redundant.length?'over':'undetermined';
      analysis.result.issues.push({reason:'shared-angle-placement-domain',refs:[]});
      for(const [id,pose] of analysis.poses) if(id) {pose.fixed=false;pose.frame=false;}
    }
    return analysis;
  }
  const length=lengthDefinition(doc,cache), issues=[], poses=new Map([[0,{fixed:true,frame:true}]]);
  const coupled=!!(doc.pairs?.length || doc.equalAngles?.length || doc.distances?.length);
  const nonpolar=doc.nodes.every(n=>!n.id || n.a.kind==='free' || !pole(n.a.value));
  const chart=!coupled && nonpolar;
  const angularDof=chart?doc.nodes.filter(n=>n.id).reduce((sum,n)=>sum+Number(n.a.kind==='free')+Number(n.b.kind==='free'),0):null;
  if(!chart) issues.push({reason:coupled?'moving-frame-coupled-block':'polar-frame-domain',refs:doc.nodes.filter(n=>n.id).map(n=>cache.get(n.id).ref)});
  for(const e of cache.values()) if(e.n.id) {
    const parent=poses.get(e.n.parent), frame=parent.frame && e.n.a.kind==='dim' && e.n.b.kind==='dim';
    poses.set(e.n.id,{frame,fixed:parent.fixed && frame && e.fixedR});
  }
  const dof=angularDof===null?null:length.dof+angularDof;
  const mobility=dof===0?'full':dof>0 || length.dof?'under':'undetermined';
  return {result:{state:length.redundant.length?'over':mobility,mobility,dof,lengthDof:length.dof,angularDof,
    redundant:length.redundant,issues},poses};
}

function satisfiesDirections(graph,witness) {
  for(const [a,links] of graph)for(const [b,row] of links) {
    if(!witness.has(a) || !witness.has(b) ||
      !(Math.abs(siblingAngle(witness.get(a),witness.get(b))-row.angle)<=TOL))return false;
  }
  return true;
}

// Low-link DFS partitions an undirected edge graph. Skip only the incoming
// edge, not all edges to the parent. Callers handle unary rows separately.
function edgeBlocks(graph,first) {
  const order=new Map(),low=new Map(),stack=[],trail=[],parts=[];
  const enter=(id,parent,via)=>{
    low.set(id,order.size);order.set(id,order.size);
    stack.push({id,parent,via,peers:graph.get(id)[Symbol.iterator]()});
  };
  for(const start of [first,...graph.keys()])if(graph.has(start) && !order.has(start)) {
    enter(start,null);
    while(stack.length) {
      const {id,parent,via,peers}=stack.at(-1),{value,done}=peers.next();
      if(!done) {
        const [peer,edge]=value;
        if(peer===parent && edge===via || order.has(peer) && order.get(peer)>order.get(id))continue;
        trail.push([id,peer,edge]);
        if(!order.has(peer))enter(peer,id,edge);
        else low.set(id,Math.min(low.get(id),order.get(peer)));
        continue;
      }
      stack.pop();if(parent===null)continue;
      low.set(parent,Math.min(low.get(parent),low.get(id)));
      if(low.get(id)<order.get(parent))continue;
      const edges=[];
      for(;;) {
        const row=trail.pop();edges.push(row);
        if(row[0]===parent && row[1]===id && row[2]===via)break;
      }
      parts.push({root:parent,edges});
    }
  }
  return parts.reverse();
}
function directionBlocks(graph,first=graph.keys().next().value) {
  return edgeBlocks(graph,first).map(({root,edges})=>{
    const graph=new Map();
    const put=(a,b,row)=>{if(!graph.has(a))graph.set(a,new Map());graph.get(a).set(b,row);};
    for(const [a,b,row] of edges){put(a,b,row);put(b,a,row);}
    return {root,graph};
  });
}

const directionClique=(graph,ids)=>ids.every((a,i)=>ids.every((b,j)=>j<=i || graph.get(a).has(b)));

// MCS-M+ and Atoms (Berry et al.). Each label lists higher neighbours
// in a minimal triangulation. Fill edges are search metadata, NEVER angles.
// Called on biconnected blocks only, after the linear width-two pass fails.
function directionAtoms(graph,first) {
  const labels=new Map([...graph.keys()].map(id=>[id,[]])),cuts=[],atoms=[];
  let last=-1;
  while(labels.size) {
    let x=last<0?first:labels.keys().next().value;
    for(const [id,label] of labels)if(label.length>labels.get(x).length)x=id;
    const shared=labels.get(x);labels.delete(x);
    if(shared.length<=last && shared.length>=2 && directionClique(graph,shared))cuts.push({x,shared});
    last=shared.length;
    // Flood in order of the smallest possible maximum interior label.
    const seen=new Set(),buckets=[];
    const reach=(id,level)=>{
      for(const y of graph.get(id).keys())if(labels.has(y) && !seen.has(y)) {
        seen.add(y);const label=labels.get(y),weight=label.length;
        (buckets[Math.max(level,weight)]??=[]).push(y);
        if(weight>level)label.push(x);
      }
    };
    reach(x,-1);
    for(let i=0;i<buckets.length;i++)for(const id of buckets[i]??[])reach(id,i);
  }
  if(!cuts.length)return [{graph,shared:[]}];
  const live=new Set(graph.keys());
  const induced=ids=>new Map([...ids].map(id=>[id,new Map([...graph.get(id)].filter(([p])=>ids.has(p)))]));
  for(const {x,shared} of cuts.reverse()) {
    const border=new Set(shared),side=new Set([x]);
    for(const id of side)for(const p of graph.get(id).keys())if(live.has(p) && !border.has(p))side.add(p);
    for(const id of side)live.delete(id);
    for(const id of shared)side.add(id);
    atoms.push({graph:induced(side),shared});
  }
  atoms.push({graph:induced(live),shared:[]});return atoms.reverse();
}

// Bit 1: same projection possible; bit 2: opposite possible. Only on
// the declared grid is a surviving bit also a proof of equality.
function projectionSigns(e,f) {
  if(e.ticks!==undefined && f.ticks!==undefined)
    return (e.ticks===f.ticks?1:0) | (e.ticks+f.ticks===HALF_TURN?2:0);
  return (Math.abs(e.angle-f.angle)<=8*TOL?1:0) | (Math.abs(e.angle+f.angle-PI)<=8*TOL?2:0);
}

// Proof H: the two exclusions may come from different witnesses.
function separatedAxes(graph,a,b) {
  const left=graph.get(a),right=graph.get(b);
  if(left.has(b))return true;
  let signs=3;
  for(const [id,e] of left) {
    const f=right.get(id);
    if(f && !(signs&=projectionSigns(e,f)))return true;
  }
  return false;
}

// J-L use the same four oriented minors. The first two give -A, the
// last two -B; swapping axes inside a pair preserves both products.
const branchGuard=8*Math.sqrt(TOL);
const pairMinors=(triple,a,b,c,d)=>[triple(a,c,d),triple(b,c,d),triple(c,a,b),triple(d,a,b)];

// On a sign-consistent circuit the finite secant ratios must telescope.
// Strict support can exclude motion even when the two products coincide.
function secantLoop(pairs,triple) {
  const scale=2**20,pad=Math.ceil(branchGuard*scale),edges=[];
  for(const [i,pair] of pairs.entries())edges.push(pairMinors(triple,...pair,...pairs[(i+1)%pairs.length]));
  if(edges.every(([a,b],i)=>{
    const [,,c,d]=edges.at(i-1);return a*b*c*d<0;
  }))return {proof:'support',pairs};
  // Outward dyadic enclosures. Equal denominators cancel exactly.
  const lo=[1n,1n],hi=[1n,1n];
  for(const edge of edges)for(let j=0;j<4;j++) {
    const v=Math.floor(Math.abs(edge[j])*scale);
    lo[j>>1]*=BigInt(Math.max(0,v-pad));hi[j>>1]*=BigInt(v+1+pad);
  }
  if(hi[0]<lo[1] || hi[1]<lo[0])return {proof:'secant',pairs,defect:hi[0]<lo[1]?-1:1};
}

// Proofs I-L: transport log2 degrees or strict order on the same forest.
// Inspect each non-tree edge once; no search through simple cycles.
function* pairLoops(graph,separate,covered,triple) {
  const tested=new Set();
  const shift=(a,b,c,d)=>{
    if(triple) {
      const [p,q,r,s]=pairMinors(triple,a,b,c,d),sign=p*q*r*s;
      return sign?Number(sign>0):null;
    }
    const u=graph.get(a),v=graph.get(b),ac=u.get(c),ad=u.get(d),bc=v.get(c),bd=v.get(d);
    const r=projectionSigns(ac,bc) & projectionSigns(ad,bd);
    const s=projectionSigns(ac,ad) & projectionSigns(bc,bd);
    if(r===3 || ((r || s) && [ac,ad,bc,bd].some(e=>e.ticks===undefined)))return null;
    return Number(!!s)-Number(!!r);
  };
  const walk=(key,pair)=>{
    const queue=[{pair,power:0,index:0}],visited=new Map([[key,queue[0]]]);
    for(const node of queue) {
      const [a,b]=node.pair,common=[];
      for(const d of graph.get(a).keys())if(graph.get(b).has(d)) {
        for(const c of common)if(!graph.get(c).has(d)) {
          const delta=shift(a,b,c,d);if(delta===null)continue;
          const pair=pairIds(c,d),key=pair.join(':'),other=visited.get(key);
          const power=triple?node.power^delta:node.power+delta;
          if(!other) {
            if(tested.has(key) || (!triple && !separate(c,d)))continue; // J witnessed all triples
            const next={pair,power,parent:node,index:queue.length};visited.set(key,next);tested.add(key);queue.push(next);
          } else if(node.index<other.index && (triple || other.power!==power)) {
            const left=[],right=[];let x=node,y=other;
            while(x!==y) {
              if(x.index>y.index){left.push(x.pair);x=x.parent;}
              else {right.push(y.pair);y=y.parent;}
            }
            const pairs=[x.pair,...left.reverse(),...right];
            if(other.power!==power)return {proof:triple?'order':'degree',pairs,defect:triple?1:power-other.power};
            const proof=secantLoop(pairs,triple);if(proof)return proof;
          }
        }
        common.push(d);
      }
    }
  };
  // A nonzero degree shift requires a repeated absolute grid projection.
  // On the local branch all contacts with four strict minors are eligible.
  for(const links of graph.values()) {
    const buckets=new Map();
    for(const [b,e] of links) {
      if(!triple && (e.ticks===undefined || e.ticks===HALF_TURN/2))continue;
      const label=triple?0:Math.abs(e.ticks-HALF_TURN/2);
      if(!buckets.has(label))buckets.set(label,[]);
      const peers=buckets.get(label);
      for(const a of peers)if(!graph.get(a).has(b)) {
        const pair=pairIds(a,b),key=pair.join(':');
        if(tested.has(key))continue;
        tested.add(key);
        if(covered(a,b) || !separate(a,b))continue;
        const loop=walk(key,pair);if(loop)yield loop;
      }
      peers.push(b);
    }
  }
}

// Grow each finite seed once. A new vertex notifies only its neighbours and
// the closed blocks containing it. Two independent contacts are sufficient
// in both cases; neither an unmarked diagonal nor a pose becomes an input.
function directionClosure(graph,{independent,triple}={}) {
  const owners=new Map([...graph.keys()].map(id=>[id,new Set()])),seeds=[],joins=[],crosses=[],loops=[];
  const separate=(a,b)=>separatedAxes(graph,a,b) || independent?.([a,b]);
  const covered=(a,b)=>{for(const block of owners.get(a))if(block.has(b))return true;return false;};
  const grow=seed=>{
    const block=new Set(seed),waiting=new Map(),steps=[];
    const touch=(target,id)=>{
      const contacts=waiting.get(target);
      if(!contacts){waiting.set(target,[id]);return;}
      const peer=contacts.find(p=>separate(p,id));
      if(peer===undefined){contacts.push(id);return;}
      waiting.delete(target);
      const shared=[peer,id];
      if(typeof target==='number') {
        block.add(target);steps.push({axis:target,shared});
      } else {
        for(const x of target){owners.get(x).delete(target);block.add(x);}
        steps.push({shared,right:[...target]});
      }
    };
    for(const id of block) {
      for(const p of graph.get(id).keys())if(!block.has(p))touch(p,id);
      for(const other of owners.get(id))touch(other,id);
    }
    // Store the result once per growth, not a quadratic series of snapshots.
    if(steps.length)joins.push({seed,...steps.pop(),steps,result:[...block]});
    if(block.size===graph.size)return {kind:'finite-fibre-direction-closure',seeds,joins,
      ...(crosses.length?{crosses}:{}),...(loops.length?{loops}:{}),vertices:[...block].sort((a,b)=>a-b),complete:false};
    for(const id of block)owners.get(id).add(block);
  };
  for(const [a,links] of graph)for(const b of links.keys())if(a<b && !covered(a,b)) {
    for(const c of links.keys())if(c>b && graph.get(b).has(c)) {
      const seed=[a,b,c];seeds.push(seed);
      const cert=grow(seed);if(cert)return cert;break;
    }
  }
  // One maximal cross per distinct neighbourhood, not a biclique search.
  const seen=new Set();
  for(const [v,links] of graph)if(links.size>=3) {
    const left=[...links.keys()].sort((a,b)=>a-b),key=left.join(':');
    if(seen.has(key))continue;seen.add(key);
    const start=left.reduce((a,b)=>graph.get(a).size<=graph.get(b).size?a:b);
    if(graph.get(start).size<3)continue;
    const cols=[...graph.get(start).keys()].filter(j=>left.every(i=>graph.get(i).has(j)));
    if(cols.length<3)continue;
    // Only an exact bipartition can be deferred to G. A spanning cross
    // with extra same-side constraints is not the entire graph.
    if(left.length+cols.length===graph.size && left.every(i=>graph.get(i).size===cols.length) &&
      cols.every(j=>graph.get(j).size===left.length)) {
      if(!triple)return null;
      break; // G was inconclusive globally; the open branch may still decide.
    }
    const seed=[...left,...cols];
    if([...owners.get(v)].some(block=>seed.every(i=>block.has(i))))continue;
    const cross=crossFibre(graph,left,cols);
    if(cross?.dimension!==0)continue;
    crosses.push(cross);const cert=grow(seed);if(cert)return cert;
  }
  for(const mode of triple?[null,triple]:[null])for(const loop of pairLoops(graph,separate,covered,mode)) {
    loops.push(loop);const cert=grow(loop.pairs[0]);if(cert)return cert;
  }
  return null;
}

// Fixed local transforms propagate within their parent-frame component. A
// component's identity is only a gauge; pair dots cancel that gauge. An edge
// with either free angle starts a new component, never borrows its live pose.
function frameRelations(doc) {
  const frames=new Map([[0,{component:0,frame:I}]]), blocks=new Map([[0,[]]]), rows=[];
  for(const n of doc.nodes) if(n.id) {
    const parent=frames.get(n.parent), fixed=n.a.kind==='dim' && n.b.kind==='dim';
    const entry=fixed?{component:parent.component,frame:relative(parent.frame,n.a.value,n.b.value)}:
      {component:n.id,frame:I};
    frames.set(n.id,entry);
    if(!blocks.has(entry.component)) blocks.set(entry.component,[]);
    blocks.get(entry.component).push(n.id);
  }
  for(const members of blocks.values()) for(let i=0;i<members.length;i++) for(const b of members.slice(i+1)) {
    const a=members[i],value=dot(frames.get(a).frame[2],frames.get(b).frame[2]);
    // Rounded endpoint dots cannot establish an exact parallel identity.
    if(value>-1 && value<1) rows.push({lines:[a,b],angle:Math.acos(value),value,derived:true});
  }
  return rows;
}

// Sphere triangle projection, in radians for placement or integer millionths
// of a degree for exact boundary proofs. All intermediate ticks fit in 2H.
function sphereSpan([l,h],[a,b],half=PI) {
  return [Math.max(0,l-b,a-h),Math.min(half,h+b,2*half-l-a)];
}
// Eliminate a vertex with at most two boundary directions. Its entire
// feasible boundary relation is ONE angular interval, so series projection
// and parallel intersection lose no information. This is complete for free
// direction graphs of treewidth <=2; higher-width cores return null.
function sphereNetwork(graph,root,proof=false,boundary=null) {
  const grid=proof && [...graph.values()].every(links=>[...links.values()].every(r=>r.ticks!==undefined));
  const half=grid?HALF_TURN:PI;
  const live=new Map(),steps=[],related=[...graph.keys()];
  for(const [id,links] of graph) {
    if([...links.values()].some(row=>!finite(row.angle) || row.parameter!==undefined))return null;
    live.set(id,new Map([...links].map(([peer,row])=>{
      const a=grid?row.ticks:row.angle;return [peer,[a,a]];
    })));
  }
  const removable=id=>id!==root && !boundary?.has(id) && live.get(id).size<=2;
  const queue=related.filter(removable);
  if(live.size===1 && !boundary)queue.push(root);
  for(let k=0;k<queue.length;k++) {
    const id=queue[k],links=live.get(id);if(!links || links.size>2)continue;
    const peers=[...links.keys()],spans=[...links.values()];
    steps.push({id,peers,spans});
    if(peers.length===2) {
      const [a,b]=peers,projected=sphereSpan(...spans,half),old=live.get(a).get(b)??[0,half];
      const l=Math.max(old[0],projected[0]),h=Math.min(old[1],projected[1]);
      if(proof && l>h)return null;
      assert(l<=h+TOL,'E-CONFLICT',{reason:'spherical-network-closure',related,available:old,required:projected});
      const span=l>h?[(l+h)/2,(l+h)/2]:[l,h];
      live.get(a).set(b,span);live.get(b).set(a,span);
    }
    live.delete(id);
    for(const peer of peers) {live.get(peer).delete(id);if(removable(peer))queue.push(peer);}
    if(!boundary && live.size===1 && live.has(root))queue.push(root);
  }
  if(live.size!==(boundary?.size??0))return null;
  steps.reverse();return proof?{steps,half}:steps;
}
// See Poge3D_相对刚性证明.md. A missing diagonal is fixed iff its GLOBAL
// interval is a singleton. Any variable diagonal proves motion even at a
// pole (rotate one attached branch); only the exact count may be ambiguous.
function networkFibre(graph,root) {
  const plan=sphereNetwork(graph,root,true);if(!plan)return null;
  const {steps,half}=plan,margin=half===PI?64*Number.EPSILON*PI*graph.size:0;
  const edges=new Map(),diagonals=[],locked=[],polarJoins=[];
  for(const [i,{id,peers,spans}] of steps.entries()) {
    if(peers.length!==Math.min(i,2))return null;
    const base=i>=2?edges.get(angleKey(peers)):null;
    if(base) {
      if(margin && base.fixed) {
        const [lo,hi]=sphereSpan(...spans);
        if(!(base.l>lo+margin && base.l<hi-margin))return null;
      }
      if(++base.faces===3 && !base.fixed && (base.l<=margin || base.h>=half-margin))
        polarJoins.push(pairIds(...peers));
    }
    for(const [j,peer] of peers.entries()) {
      let [l,h]=spans[j];
      if(!graph.get(id).has(peer)) {
        if(base) {
          const [lo,hi]=sphereSpan([base.l,base.h],spans[1-j],half);
          l=Math.max(l,lo);h=Math.min(h,hi);
        }
        if(h<l || margin && h-l<=margin)return null;
        (h===l?locked:diagonals).push(pairIds(id,peer));
      }
      edges.set(angleKey([id,peer]),{l,h,fixed:l===h,faces:i===1?0:1});
    }
  }
  return {vertices:[...graph.keys()],diagonals,dimension:polarJoins.length?null:diagonals.length,
    ...(locked.length?{locked}:{}),...(polarJoins.length?{polarJoins}:{})};
}
function realizeSphereNetwork(plan,hint,fallback,directions=new Map()) {
  for(const {id,peers,spans} of plan) {
    if(!peers.length){directions.set(id,hint(id));continue;}
    const old=hint(id),angles=[],choose=(span,range,peer)=>{
      const l=Math.max(span[0],range[0]),h=Math.min(span[1],range[1]);
      assert(l<=h+TOL,'E-SOLVE',{reason:'spherical-network-roundoff',related:[id,...peers]});
      return l>h?(l+h)/2:clamp(siblingAngle(old,directions.get(peer)),l,h);
    };
    if(peers.length===2) {
      const c=siblingAngle(...peers.map(peer=>directions.get(peer)));
      angles.push(choose(spans[0],sphereSpan(spans[1],[c,c]),peers[0]));
      angles.push(choose(spans[1],sphereSpan([angles[0],angles[0]],[c,c]),peers[1]));
    } else angles.push(choose(spans[0],[0,PI],peers[0]));
    const rows=peers.map((base,i)=>({base,angle:angles[i]})),frames=peers.map(peer=>[X,Y,directions.get(peer)]);
    const space=angularSpace({id,a:param(0),b:param(0)},rows,frames,true);
    directions.set(id,space.pick(old,fallback(id)));
  }
  return directions;
}
// Rebuild only changed factors. A valid neighbour follows a moved separator
// by one proper rotation. The caller verifies ALL original rows afterwards.
function realizeDirectionAtoms(graph,pivot,target,previous,fallback) {
  const atoms=directionAtoms(graph,pivot);if(atoms.length===1)return null;
  const out=new Map();
  if(target)out.set(pivot,target);
  else {
    // Root at the largest unchanged factor, not the first numbered axis.
    // Reverse only the path to the old root. The other atoms retain their
    // running intersection, so no unrelated boundary is pinned by accident.
    let anchor=-1;
    for(const [i,atom] of atoms.entries())if(atom.graph.size>(atoms[anchor]?.graph.size??0) &&
      satisfiesDirections(atom.graph,previous))anchor=i;
    if(anchor>0) {
      const path=[];
      while(anchor>=0) {
        const [atom]=atoms.splice(anchor,1);path.push(atom);
        if(!atom.shared.length)break;
        anchor=atoms.findLastIndex(({graph},i)=>i<anchor && atom.shared.every(id=>graph.has(id)));
      }
      atoms.unshift(...path);
    }
  }
  for(const {graph:atom} of atoms) {
    const boundary=new Map([...atom.keys()].filter(id=>out.has(id)).map(id=>[id,out.get(id)]));
    const [a,b]=boundary.keys(),valid=satisfiesDirections(atom,previous);
    if(valid && [...boundary].every(([id,v])=>v===previous.get(id))) {
      for(const id of atom.keys())out.set(id,previous.get(id));
    } else if(valid && b!==undefined) {
      const frame=m=>{const u=m.get(a),n=unit(cross(u,m.get(b)));return [u,cross(n,u),n];};
      const from=frame(previous),to=frame(boundary);
      for(const id of atom.keys())if(!boundary.has(id))out.set(id,world(to,local(from,previous.get(id))));
    } else {
      if(!boundary.size)boundary.set(pivot,previous.get(pivot));
      const plan=sphereNetwork(atom,boundary.keys().next().value,false,boundary);if(!plan)return null;
      for(const [id,d] of realizeSphereNetwork(plan,id=>previous.get(id),fallback,boundary))out.set(id,d);
    }
  }
  return out;
}
// Two distances per pair: shortest walk to the same or opposite sign.
// An antipodal walk costs at least H in any realization. Thus a path shorter
// than H never uses both copies of a vertex, and one Floyd pass on the paired
// labels suffices. Only exact INPUT labels may start a path.
function tightDirectionGraph(graph) {
  const ids=[...graph.keys()],n=ids.length,H=HALF_TURN;
  const index=new Map(ids.map((id,i)=>[id,i])),links=[];
  for(const [id,rows] of graph)for(const [peer,row] of rows)
    if(id<peer && row.ticks!==undefined)links.push([index.get(id),index.get(peer),row.ticks]);
  if(links.length<4 || links.every(([,,t])=>t===H/2))return null;
  const dist=ids.map(()=>new Int32Array(2*n).fill(H));
  for(const [i,j,t] of links) {
    dist[i][j]=dist[j][i]=t;dist[i][j+n]=dist[j][i+n]=H-t;
  }
  for(let k=0;k<n;k++)for(let i=0;i<n;i++) {
    const a=dist[i],b=dist[k],p=a[k],q=a[k+n];if(i===k || p===H && q===H)continue;
    for(let j=0;j<n;j++)if(j!==i && j!==k) {
      a[j]=Math.min(a[j],p+b[j],q+b[j+n]);
      a[j+n]=Math.min(a[j+n],p+b[j+n],q+b[j]);
    }
  }
  const forced=[],redundant=[];
  for(let i=0;i<n;i++)for(let j=0;j<i;j++) {
    const ticks=dist[i][j],sum=ticks+dist[i][j+n];
    if(sum<H)return null; // Not a verified witness: never infer from inconsistent bounds.
    if(sum===H && !graph.get(ids[i]).has(ids[j]))forced.push({lines:pairIds(ids[i],ids[j]),ticks});
  }
  if(!forced.length)return null;
  // Both bounds must also be attained via an interior vertex. Such a
  // shortest path cannot traverse the direct edge (strictly positive costs).
  for(const [i,j,t] of links) {
    const a=dist[i],b=dist[j];let upper=false,lower=false;
    for(let k=0;k<n && !(upper && lower);k++)if(k!==i && k!==j) {
      upper ||= a[k]+b[k]===t || a[k+n]+b[k+n]===t;
      lower ||= a[k]+b[k+n]===H-t || a[k+n]+b[k]===H-t;
    }
    if(upper && lower && graph.get(ids[i]).get(ids[j]).input)redundant.push({reason:'metric-implied-angle',lines:pairIds(ids[i],ids[j])});
  }
  redundant.sort(orderPairs); // component traversal must not reorder existing diagnostics
  const completed=new Map(ids.map(id=>[id,new Map(graph.get(id))]));
  for(const {lines,ticks} of forced) {
    const [a,b]=lines,edge={lines,ticks,angle:tickAngle(ticks),derived:true};
    completed.get(a).set(b,edge);completed.get(b).set(a,edge);
  }
  return {graph:completed,forced,redundant};
}

// Exact vanishing of a four-cosine sum on the declared microdegree grid.
// For z a primitive 360e6-th root, Phi(z)=Phi_30(z^12e6). Reduce the eight
// monomials by residue, never allocate a polynomial of degree 96 million.
function zeroCosSum(angles) {
  const stride=HALF_TURN/15,groups=new Map();
  const add=k=>{
    k=(k+4*HALF_TURN)%(2*HALF_TURN);
    const r=k%stride;
    if(!groups.has(r))groups.set(r,new Int32Array(15));
    groups.get(r)[Math.floor(k/stride)%15]+=k<HALF_TURN?1:-1;
  };
  for(const x of angles){add(x);add(-x);}
  for(const p of groups.values()) {
    for(let k=14;k>=8;k--) {
      const v=p[k];p[k-1]-=v;p[k-3]+=v;p[k-4]+=v;p[k-5]+=v;p[k-7]-=v;p[k-8]-=v;
    }
    for(let k=0;k<8;k++)if(p[k])return false;
  }
  return true;
}

// Proof G: the absolute projections of the half sums of the rows must
// be constant. With three rows test the remaining pair, not a guessed fourth.
function rectangleFibre(rows) {
  const zero=(...v)=>zeroCosSum(v.map(x=>HALF_TURN/2-x));
  const constant=(a,b,s)=>a.every((x,j)=>!j || zero(a[0],s*b[0],x,s*b[j]) || zero(a[0],s*b[0],-x,-s*b[j]));
  const [a,...rest]=rows,aligned=[a];
  for(const b of rest) {
    const plus=constant(a,b,1);
    if(plus===constant(a,b,-1))return false;
    aligned.push(plus?b:b.map(x=>-x));
  }
  return rows.length===3?constant(aligned[1],aligned[2],1):a.every((_,j)=>zero(...aligned.map(r=>r[j])));
}

// CDA: four exact right angles isolate the diagonal. Its magnitude is a
// consequence of the other eight labels on a feasible input, not a grid test.
function diagonalFibre(cells) {
  const zero=HALF_TURN/2,corner=cells.find(r=>r.filter(e=>e.ticks===zero).length===2);
  if(!corner)return false;
  const j=corner.findIndex(e=>e.ticks!==zero),values=[];
  for(const row of cells)if(row!==corner) {
    if(row[j].ticks!==zero)return false;
    for(let k=0;k<3;k++)if(k!==j)values.push(zero-row[k].ticks);
  }
  return values.every(x=>Math.abs(x)===Math.abs(values[0])) && values.filter(x=>x<0).length%2===1;
}

// Compare sin(a)sin(d) = sin(b)sin(c) exactly on the input grid.
const zeroMinor=(a,b,c,d)=>zeroCosSum([HALF_TURN-a-d,a-d,b+c,HALF_TURN+b-c]);

// Proof M. A strict rank-one square fixes two orthogonal planes. For
// each independent pair, one known neighbour carries its plane to all
// other transverse neighbours with proportional marked projections.
function scaleFibre(graph,triple) {
  const color=new Map([[graph.keys().next().value,0]]),parts=[[],[]],half=HALF_TURN/2;
  let marked=0;
  for(const [v,k] of color) {
    parts[k].push(v);
    for(const [w,e] of graph.get(v)) {
      if(e.ticks===half || color.get(w)===k)return null;
      if(v<w && e.ticks!==undefined)marked++;
      color.set(w,1-k);
    }
  }
  // Only the spanning support needs exact grid labels. An extra cross
  // edge is invariant under rescaling, even for an off-grid target.
  if(marked<2*graph.size-4)return null;
  const groups=new Map(),events=new Map([...color.keys()].map(v=>[v,[]]));let seed;
  for(const [v,links] of graph) {
    const peers=[];
    for(const [b,e] of links) {
      if(e.ticks===undefined)continue;
      for(const a of peers)if(triple(v,a,b)) {
        const key=pairIds(a,b).join(':'),group=groups.get(key);
        if(!group){groups.set(key,{a,b,targets:[v]});continue;}
        const w=group.targets[0],p=graph.get(w);
        if(!zeroMinor(half-links.get(a).ticks,half-links.get(b).ticks,half-p.get(a).ticks,half-p.get(b).ticks))return null;
        if(!seed && triple(a,v,w) && triple(b,v,w))seed=[a,b,v,w];
        group.targets.push(v);
      }
      peers.push(b);
    }
  }
  if(!seed)return null;
  for(const group of groups.values())if(group.targets.length>1)
    for(const id of [group.a,group.b,...group.targets])events.get(id).push(group);
  const known=new Set(seed),steps=[];
  for(const id of known)for(const group of events.get(id)) {
    const {a,b,targets}=group;if(group.done)continue;
    if(id!==a && id!==b)group.witness=id;
    if(group.witness===undefined || !known.has(a) || !known.has(b))continue;
    group.done=true;
    for(const v of targets)if(!known.has(v)){known.add(v);steps.push([a,b,group.witness,v]);}
  }
  return known.size===graph.size?{vertices:[...known],parts,dimension:1,proof:'plane-scale',seed,steps}:null;
}

// Spherical bipartite classification (Kovalev & Orevkov, Thm 3).
// A row profile is known up to simultaneous negation. Distinct profiles
// guarantee distinct projective points, not the converse. See proof G.
function crossFibre(graph,left,cols) {
  if(!left) {
    const right=graph.values().next().value;
    left=[...graph.keys()].filter(i=>!right.has(i));cols=[...right.keys()];
    if(Math.min(left.length,cols.length)<3 || left.some(i=>graph.get(i).size!==cols.length) ||
      cols.some(j=>graph.get(j).size!==left.length))return null;
  }
  const cells=left.map(i=>cols.map(j=>graph.get(i).get(j)));
  if(cells.some(row=>row.some(e=>!e?.input)))return null;
  const grid=cells.every(row=>row.every(e=>e.ticks!==undefined));
  // Off-grid only a strict separation can rule out an identity. Never
  // infer exact dependence from a small or vanishing floating difference.
  const gap=grid?0:8*TOL;
  const rows=cells.map(row=>row.map(e=>grid?HALF_TURN/2-e.ticks:e.value));
  const distinct=list=>{
    const reps=[];
    for(const a of list)if(reps.every(b=>a.some((x,k)=>Math.abs(x-b[k])>gap) && a.some((x,k)=>Math.abs(x+b[k])>gap))) {
      reps.push(a);if(reps.length===5)break;
    }
    return reps;
  };
  const a=distinct(rows),b=distinct(cols.map((_,k)=>rows.map(r=>r[k])));
  const large=a.length>=b.length?a:b,small=Math.min(a.length,b.length);
  if(small<2)return null;
  const i=rows.findIndex(r=>r.some(x=>Math.abs(x)>gap));if(i<0)return null;
  const base=rows[i],j=base.findIndex(x=>Math.abs(x)>gap);
  // One nonzero pivot suffices. Grid values represent sin(H/2-angle);
  // 2 sin(a)sin(b) = cos(a-b) + cos(H-a-b).
  const split=rows.some((r,k)=>k!==i && r.some((x,l)=>l!==j && (grid?
    !zeroMinor(base[j],base[l],r[j],x):
    Math.abs(x*base[j]-r[j]*base[l])>gap)));
  if(!split && !grid)return null;
  let proof=split?'cross-finite':'cross-scale';
  if(split) {
    if(small<3)return null;
    if(left.length===3 && cols.length===3 && diagonalFibre(cells))proof='cross-diagonal';
    else if(grid && large.length<=4) {
      if(rectangleFibre(large))proof='cross-rectangle';
    } else if(large.length<5) {
      // Strict exclusions only. A rectangle has one constant absolute sum
      // or difference for every pair. Every CDA row and column has a zero.
      const spread=(u,v,s)=>u.some((x,j)=>Math.abs(Math.abs(x+s*v[j])-Math.abs(u[0]+s*v[0]))>gap);
      const excludes=side=>side.some((u,i)=>side.some((v,j)=>j<i && spread(u,v,1) && spread(u,v,-1)));
      const values=[];
      for(const row of rows)for(const x of row)if(values.length<5 && values.every(y=>Math.abs(Math.abs(x)-y)>gap))values.push(Math.abs(x));
      if(values.length<5 && ((!excludes(a) && !excludes(b)) ||
        (large.length===3 && ![...a,...b].some(r=>r.every(x=>Math.abs(x)>gap)))))return null;
    }
  }
  return {vertices:[...left,...cols],parts:[left,cols],dimension:Number(proof!=='cross-finite'),
    proof,arithmetic:proof==='cross-diagonal'?'signed-grid':grid?'cyclotomic':'separated'};
}

// Free equal-angle targets are symbolic edge labels, not the current display
// angle. Their values never enter the signed parallel quotient or a proof.
function directionFamily(program, groups) {
  const graph=new Map([...program.graph].map(([id,links])=>[id,new Map(links)]));
  for(const [parameter,group] of groups.entries()) for(const term of group.terms) {
    const [a,b]=term.lines.map(id=>program.signed.get(id));
    const sign=term.sign*a.sign*b.sign,previous=graph.get(a.axis).get(b.axis);
    if(previous?.parameter===parameter && previous.sign===sign)continue;
    if(a.axis===b.axis || previous)return null;
    const row={lines:[a.axis,b.axis],parameter,sign};
    graph.get(a.axis).set(b.axis,row);graph.get(b.axis).set(a.axis,row);
  }
  return {...program,graph};
}

// Zero products cut out a union of coordinate subspaces of the PORTS.
// A minimum cover must pass through the witness. See §4 for the alternating
// path test: no enumeration of covers, zero patterns or assembly branches.
function zeroProductCodimension(products,knownZero) {
  const edges=[],graph=new Map(),left=new Set(),right=new Set(),mate=new Map();
  for(const e of products.sort((a,b)=>a.size-b.size))
    if(!edges.some(f=>[...f].every(v=>e.has(v))))edges.push(e);
  let count=0;
  for(const e of edges) {
    if(!edges.some(f=>f!==e && [...e].some(v=>f.has(v)))){count++;continue;}
    if(e.size!==2)return null;
    for(const v of e) {
      if(!graph.has(v))graph.set(v,new Set());
      for(const w of e)if(v!==w)graph.get(v).add(w);
    }
  }
  for(const v of graph.keys())if(!left.has(v) && !right.has(v)) {
    const queue=[v];left.add(v);
    for(const u of queue)for(const w of graph.get(u)) {
      const side=left.has(u)?right:left;
      if(side.has(w))continue;
      if(left.has(w) || right.has(w))return null;
      side.add(w);queue.push(w);
    }
  }
  function augment(u,seen) {
    for(const v of graph.get(u))if(!seen.has(v)) {
      seen.add(v);
      if(!mate.has(v) || augment(mate.get(v),seen)) {
        mate.set(u,v);mate.set(v,u);return true;
      }
    }
    return false;
  }
  for(const u of left)if(augment(u,new Set()))count++;
  // Unmatched vertices cannot enter a cover of matching size. For matched
  // endpoints an original edge itself excludes simultaneous nonzero values.
  const permitted=v=>mate.has(v) && knownZero(v);
  for(const source of left)if(!permitted(source)) {
    const reached=new Set([source]);
    for(const u of reached)for(const v of graph.get(u)) {
      if(!permitted(v) && !(mate.has(source) && mate.has(v) && graph.get(source).has(v)))return null;
      if(mate.has(v))reached.add(mate.get(v));
    }
  }
  return count;
}

// A strict monomial scales independently iff its unit row belongs to
// the row space of the exponent table restricted to strict ports (§4).
// Find ALL such columns at once before choosing equation pivots.
function portDimension(equations,ports,active,knownZero,exact) {
  if(!equations.length)return exact?{dimension:ports.length}:null;
  const keys=[...new Set(equations.flatMap(e=>e.terms.map(([key])=>key)))];
  if(equations.length>64 || keys.length>128)return null;
  const exponents=new Map([...active].map(v=>[v,{value:0,terms:[]}]));
  for(const key of keys)for(const v of key)exponents.get(v)?.terms.push([key,1]);
  const table=affineReduce([...exponents.values()]);
  const support=(row,columns)=>columns.filter(c=>row.get(c)?.[0]);
  const scales=new Set();
  for(const row of table.rows) {
    const terms=support(row,table.columns);
    if(terms.length===1 && [...terms[0]].every(v=>active.has(v)))scales.add(terms[0]);
  }
  const {columns,rows,rank}=affineReduce(equations,(a,b)=>Number(scales.has(b))-Number(scales.has(a)));
  if(rows.slice(rank).some(row=>row.get('')[0]))return null;
  // Split off scalable pivots first. On the remaining strict binomials
  // it is the exponent differences, not the number of rows, that count.
  const products=[],ratios=[],strict=new Set(active);let cuts=0;
  for(const row of rows.slice(0,rank)) {
    const terms=support(row,columns),[a,b='']=terms,constant=row.get('')[0];
    if(terms.length===1 && !constant){products.push(a);continue;}
    if(scales.has(a)){cuts++;continue;}
    if(terms.length+(constant?1:0)!==2)return null;
    if(constant)for(const v of a)strict.add(v);
    ratios.push({terms:[...a+b].map((v,i)=>[v,i<a.length?1:-1]),value:0});
  }
  if(ratios.some(r=>r.terms.some(([v])=>!strict.has(v))))return null;
  cuts+=affineReduce(ratios).rank;
  const supports=products.map(key=>new Set([...key].filter(v=>!strict.has(v))));
  if(supports.some(e=>!e.size))return null;
  const zeros=zeroProductCodimension(supports,knownZero);
  // Overlap after deleting supersets leaves a genuine motion even when
  // the particular stratum is unknown. Never turn this into a count.
  if(zeros===null)return exact?{dimension:null,variableCover:true}:null;
  const dimension=ports.length-cuts-zeros;
  return exact || dimension===0?{dimension}:null;
}

// One symbol per observable cosine, one generator per height. Sparse Z[x]
// leaves use sorted words for monomials; higher levels are a+b*h, h²=r.
function heightRing(limit,ports,active,knownZero) {
  const multi=ports.length>1,strict=key=>[...key].every(v=>active.has(v));
  const term=(n,key='')=>new Map([[key,n]]),zero=new Map(),one=term(1n),two=term(2n),roots=[null],signs=new WeakMap();
  const pair=(k,a,b)=>b===zero?a:{k,a,b};
  let work=120000;
  function op(x,y,product) {
    if(--work<0)throw limit;
    if(x===zero)return product?zero:y;
    if(y===zero)return product?zero:x;
    if(product && (x===one || y===one))return x===one?y:x;
    if((x.k||0)<(y.k||0))return op(y,x,product);
    if(x.k) {
      const {k,a,b}=x;
      if(k!==y.k)return pair(k,op(a,y,product),product?times(b,y):b);
      if(!product)return pair(k,plus(a,y.a),plus(b,y.b));
      return pair(k,plus(times(a,y.a),times(roots[k].r,times(b,y.b))),plus(times(a,y.b),times(b,y.a)));
    }
    if((work-=product?x.size*y.size:x.size+y.size)<0)throw limit;
    const p=product?new Map():new Map(x);
    const add=(key,n)=>{const c=(p.get(key)??0n)+n;if(c)p.set(key,c);else p.delete(key);};
    if(product)for(const [i,a] of x)for(const [j,b] of y) {
      if(i.length+j.length>128)throw limit;
      add(multi && i && j?[...i+j].sort().join(''):i+j,a*b);
    } else for(const [j,b] of y)add(j,b);
    for(const c of p.values())if((c<0n?-c:c)>>4096n)throw limit;
    return p.size?p:zero;
  }
  const plus=(x,y)=>op(x,y,false),times=(x,y)=>op(x,y,true),minus=(x,y)=>plus(x,times(term(-1n),y)),sq=x=>times(x,x);
  // The punctured-interval sign argument below is univariate ONLY.
  function coefficients(x) {
    const p=[];for(const [key,c] of x)p[key.length]=c;return p;
  }
  function leading(a,b,r) {
    const x=coefficients(a),y=coefficients(b),z=coefficients(r);
    return 2*x.length!==2*y.length+z.length-1 || x.at(-1)**2n!==z.at(-1)*y.at(-1)**2n;
  }
  // Signs on punctured feasible port germs: ±1 strict, 0 identical,
  // 2 nonzero of unknown sign, null undecided. A nonzero base polynomial
  // has isolated roots, even when the current port is one of them.
  function sign(x) {
    if(!x.k) {
      const p=coefficients(x);
      return !p.length?0:p.some((c,i)=>i%2 && c)?2:p.every(c=>c>=0n)?1:p.every(c=>c<=0n)?-1:2;
    }
    if(signs.has(x))return signs.get(x);
    const {a,b,k}=x,{r,side}=roots[k],s=sign(a),u=sign(b);
    const h=side || (sign(r)===null?null:sign(r)===0?0:2);
    const t=u===0 || h===0?0:u===null || h===null?null:u===2 || h===2?2:u*h;
    let value;
    if(s===0)value=t;
    else if(t===0 || (s===t && Math.abs(s)===1))value=s;
    // If both signs are unknown, only nonvanishing matters. A surviving
    // highest term proves it before forming a possibly much larger norm.
    else if(s===2 && t===2 && !a.k && !b.k && !r.k &&
      leading(a,b,r))value=2;
    else {
      const d=sign(minus(sq(a),times(r,sq(b))));
      value=d===1?(s??2):d===-1?(t??2):d===2?2:d===0 && Math.abs(s)===1 && s===-t?0:null;
    }
    signs.set(x,value);return value;
  }
  // A contact retains an inward/outward lift if on BOTH rays ±|x|
  // there is at most one switch of coefficient sign (Descartes). At x=0
  // a strict positive constant leaves a whole neighbourhood available.
  const sheets=new Map();let lifts=3;
  function root(r,side) {
    if(r===zero)return zero;
    // Equal radicands on strict sheets differ only by the known sign.
    // At a contact either side may open; never merge those heights.
    if(side && !r.k) {
      const key=[...r.keys()].sort().map(v=>v+':'+r.get(v)).join(',');
      const k=sheets.get(key);
      if(k)return pair(k,zero,roots[k].side===side?one:term(-1n));
      sheets.set(key,roots.length);
    }
    if(roots.length>64)throw limit;
    if(!multi && !side) {
      const s=sign(r);
      if(s===0)return zero;
      if(s!==1) {
        const p=r.k?[]:coefficients(r);
        if(s===-1 || r.k || !p[0])lifts=0;
        else for(const ray of [1,-1]) {
          let last=p[0]>0n?1:-1,changes=0;
          for(let i=1;i<p.length;i++)if(p[i]) {
            const next=(p[i]>0n?1:-1)*(i%2?ray:1);
            if(next!==last){last=next;changes++;}
          }
          if(changes)lifts&=changes>1?0:last>0?2:1;
        }
      }
    }
    return pair(roots.push({r,side})-1,zero,one);
  }
  // A nonzero conjugate makes a norm reversible near the witness. Otherwise
  // the norm is necessary only: enough to prove isolation, never motion.
  const equations=[],forced=new Set();let exact=true,isolated=false,unknown=false;
  const unit=x=>x.k?x.a===zero && !!roots[x.k].side && unit(x.b):x.size===1 && strict(x.keys().next().value);
  function close(e) {
    if(!multi) {
      const s=sign(e);if(s===null)unknown=true;else if(s!==0)isolated=true;
      return;
    }
    while(e.k) {
      const {a,b,k}=e,{r,side}=roots[k];
      if(a===zero && side)e=b;
      else if(a===zero && unit(b)){forced.add(k);e=r;}
      else {
        if(!unit(a) && !(side && unit(b)))exact=false;
        e=minus(sq(a),times(r,sq(b)));
      }
    }
    if(e!==zero)equations.push({terms:[...e].filter(([key])=>key),value:-(e.get('')??0n)});
  }
  function dimension() {
    if(!multi)return !isolated && (unknown || !lifts)?null:{dimension:isolated?0:1};
    // With no closure left, one common inward scaling lifts every contact
    // whose radicand is a positive constant plus a homogeneous polynomial.
    const inward=r=>!equations.length && !r.k && r.get('')>0n && new Set([...r.keys()].map(v=>v.length)).size<=2;
    const liftsAll=roots.every((h,k)=>!k || h.side || forced.has(k) || inward(h.r));
    return portDimension(equations,ports,active,knownZero,exact && liftsAll);
  }
  return {zero,one,two,plus,minus,times,sq,root,term,close,dimension};
}

// Cut axes separate rotations; shared scalars can still couple distant blocks.
// The incidence components, not individual blocks or the whole drawing, are
// the independent factors of the local relation (§4).
function directionPortProduct(network,witness,shared) {
  const incidence=components(),blocks=directionBlocks(network),factors=new Map(),unresolved=[],redundant=[];
  let offset=2*network.size-3;
  for(const {graph} of blocks) {
    offset-=2*graph.size-3;
    let regular=false;
    for(const [i,links] of graph)for(const [j,row] of links)if(i<j) {
      if(row.parameter!==undefined)incidence.join(graph,row.parameter);
      // Fixed poles were already quotiented. A purely variable block must
      // also exhibit a nonparallel pair before we count a relative twist.
      regular ||= row.parameter===undefined || witness.independent([i,j]);
    }
    if(!regular)return null;
  }
  for(let p=0;p<shared;p++) {
    const key=incidence.find(p);
    if(key===p)return null; // no observable edge for this parameter
    if(!factors.has(key))factors.set(key,{graphs:[],parameters:[]});
    factors.get(key).parameters.push(p);
  }
  for(const {graph} of blocks) {
    const factor=factors.get(incidence.find(graph));
    if(!factor && graph.size===2)continue;
    const block=graph.size===network.size?network:new Map([...graph].sort(([a],[b])=>a-b));
    if(factor)factor.graphs.push(block);
    else {
      const fixed=directionFibres({...witness,graph:block,groups:block});
      if(fixed)redundant.push(...fixed.redundant);
      if(fixed?.dimension==null)unresolved.push([...graph.keys()]);
      else offset+=fixed.dimension;
    }
  }
  const cert={proof:'joint-height-fibre',shared:true,portCount:shared,steps:[],checks:0};
  let dimension=offset;
  for(const {graphs,parameters} of factors.values()) {
    const d=jointDirectionFibre(graphs,witness,parameters);
    if(!d){for(const g of graphs)unresolved.push([...g.keys()]);continue;}
    cert.port??=d.port;cert.portCount+=d.portCount-parameters.length;
    cert.steps.push(...d.steps);cert.checks+=d.checks;
    if(d.variableCover)cert.variableCover=true;
    dimension+=d.dimension??0;
  }
  if(unresolved.length) {
    if(!dimension && !cert.variableCover)return null;
    cert.unresolved=unresolved;
  }
  if(redundant.length)cert.redundant=redundant;
  if(offset)cert.blockOffset=offset;
  cert.dimension=unresolved.length || cert.variableCover?null:dimension;
  return cert;
}

// Construct a single two-reference order, not a search over assemblies.
// Ports are shared angle groups, or a missing Gram entry for a fixed network.
function jointDirectionFibre(graphs,witness,parameters=[]) {
  const {triple,independent,nonzero,zeroInner}=witness,limit={},shared=parameters.length;
  if(shared>64 || !graphs.length)return null;
  try {
    const symbol=i=>String.fromCharCode(65+i),ports=Array.from({length:shared||1},(_,i)=>symbol(i)),active=new Set();
    const labels=new Map(parameters.map((p,i)=>[p,ports[i]]));
    const marked=row=>row.parameter!==undefined,readings=new Map();
    function observe(key,a,b) {
      if(nonzero(a,b))active.add(key);
      else {
        if(!readings.has(key))readings.set(key,[]);
        readings.get(key).push([a,b]);
      }
    }
    const knownZero=v=>readings.get(v)?.every(([a,b])=>zeroInner(a,2,b));
    const plans=[];let checks=0,interior=true,encodable=true;
    for(const graph of graphs) {
      let seed,port,best=0;
      for(const [i,links] of graph)for(const [j,row] of links)if(i<j) {
        checks++;
        if(marked(row)) {
          observe(labels.get(row.parameter),i,j);
          if(!port || !independent(port))port=[i,j];
        }
        else {
          // Doubling modulo 180° reaches 0° or ±60° exactly iff the
          // microdegree label is divisible by the odd part of 60,000,000.
          if(row.ticks===undefined || row.ticks%(60e6/256))encodable=false;
          if(shared && independent([i,j])) {
            const score=Number(row.ticks===90e6)+(shared>1?2*(links.size+graph.get(j).size):0);
            if(!seed || score>=best){seed=[i,j];best=score;}
          }
        }
      }
      if(!shared)for(const [i,links] of graph)for(const j of graph.keys())if(i<j && !links.has(j)) {
        let count=0;for(const id of links.keys())if(graph.get(j).has(id))count++;
        if(count>best && independent([i,j])){best=count;port=[i,j];}
      }
      if(!port || !seed && !independent(port))return null;
      const [i,j]=seed??port,steps=[];
      if(!shared)observe(ports[0],i,j);
      const known=new Set([i,j]),extra=new Map();
      while(known.size<graph.size) {
        let next,bridge;
        for(const [id,links] of graph)if(!known.has(id)) {
          const refs=[...known].filter(k=>links.has(k));
          if(ports.length===1)refs.sort((a,b)=>Number(marked(links.get(a)))-Number(marked(links.get(b))));
          // Prefer a transverse pair without branching on possible assemblies.
          const u=refs.find(k=>independent([id,k]));
          const v=u!==undefined?refs.find(k=>k!==u && triple(id,u,k)):undefined;
          const pair=v!==undefined?[u,v]:independent(refs);
          if(!pair) {
            if(!bridge && u!==undefined) {
              const other=[...known].find(k=>!links.has(k) && triple(id,u,k));
              if(other!==undefined)bridge={id,pair:[u,other]};
            }
            continue;
          }
          const cost=pair.filter(k=>marked(links.get(k))).length;
          if(!next || cost<next.cost)next={id,pair,cost};
          if(!cost)break;
        }
        if(!next) {
          if(!bridge || ports.length>=64)return null;
          // A missing Gram entry is an observable port, never a captured value.
          next=bridge;
          const {id,pair:[,v]}=next;
          const key=symbol(ports.length);
          ports.push(key);observe(key,id,v);extra.set(id,key);
        }
        const {id,pair}=next,side=Math.sign(triple(id,...pair));
        if(interior && !side) {
          // A contact can open by a common inward motion if its local Gram
          // is affine in the ports and positive definite at zero (§4).
          const [u,v]=pair,base=graph.get(u).get(v);
          if(!base)interior=false;
          else {
            const fixed=[base,graph.get(id).get(u),graph.get(id).get(v)].filter(r=>!marked(r));
            interior=fixed.length===3 || fixed.reduce((s,r)=>s+Math.abs(r.angle-PI/2),0)<PI/2-branchGuard;
          }
        }
        steps.push({axis:id,references:pair,side});known.add(id);
      }
      // Only actual edges used by the seed and the two projections are spent.
      checks-=Number(!!shared)+2*steps.length-extra.size;
      plans.push({graph,seed,port,steps,extra});
    }
    const cert={proof:'joint-height-fibre',port:plans[0].port,shared:!!shared,portCount:ports.length,
      steps:plans.flatMap(p=>p.steps),checks};
    if(!checks && interior)return {...cert,dimension:ports.length};
    if(!encodable)return null;
    const {zero,one,two,plus,minus,times,sq,root,term,close,dimension}=heightRing(limit,ports,active,knownZero);
    const targets=new Map([[0,two],[90e6,zero],[60e6,one]]);
    function twice(t) {
      if(t>HALF_TURN/2)return minus(zero,twice(HALF_TURN-t));
      if(!targets.has(t))targets.set(t,root(plus(two,twice(2*t)),1));
      return targets.get(t);
    }
    const target=row=>marked(row)?term(BigInt(2*row.sign),labels.get(row.parameter)):twice(row.ticks);
    // Only scaled Gram entries G and oriented volumes T cross a step.
    // T(P,R,S) uses the mixed Gram minor, not coordinates of P,R,S.
    const axes=new Map(),put=(id,m,data)=>axes.set(id,{order:axes.size,m,dots:new Map(),volumes:new Map(),...data});
    const combine=(p,A,B,N)=>plus(plus(times(p.f,A),times(p.g,B)),times(p.h,N));
    function G(a,b) {
      const p=axes.get(a);
      if(a===b)return sq(p.m);
      if(p.order<axes.get(b).order)return G(b,a);
      if(!p.dots.has(b))p.dots.set(b,combine(p,G(p.u,b),G(p.v,b),T(p.u,p.v,b)));
      return p.dots.get(b);
    }
    function T(a,b,c) {
      if(a===b || b===c || c===a)return zero;
      const p=axes.get(a),{u,v,order,volumes}=p;
      if(order<axes.get(b).order || order<axes.get(c).order)return T(b,c,a);
      if(b>c)return minus(zero,T(a,c,b));
      const key=gramKey(b,c);
      if(!volumes.has(key))volumes.set(key,combine(p,T(u,b,c),T(v,b,c),minus(times(G(u,b),G(v,c)),times(G(u,c),G(v,b)))));
      return volumes.get(key);
    }
    for(const {graph,seed,port,steps,extra} of plans) {
      const [i,j]=seed??port,edge=graph.get(i).get(j);
      axes.clear();
      put(i,one);put(j,seed?two:one);
      axes.get(j).dots.set(i,seed?target(edge):term(BigInt(edge?.sign??1),edge?labels.get(edge.parameter):ports[0]));
      for(const {axis:id,references:[u,v],side} of steps) {
        const links=graph.get(id),m=axes.get(u).m,n=axes.get(v).m;
        const A=times(m,target(links.get(u))),B=times(n,extra.has(id)?term(2n,extra.get(id)):target(links.get(v)));
        const aa=sq(m),bb=sq(n),c=G(u,v),k=minus(times(aa,bb),sq(c));
        const f=minus(times(bb,A),times(c,B)),g=minus(times(aa,B),times(c,A));
        const h=root(minus(times(term(4n),k),plus(times(A,f),times(B,g))),side);
        const w=times(two,k);
        put(id,w,{u,v,f,g,h,dots:new Map([[u,times(k,A)],[v,times(k,B)]])});
        for(const other of links.keys())if(other!==u && other!==v && axes.has(other)) {
          const e=minus(times(two,G(id,other)),times(times(w,axes.get(other).m),target(links.get(other))));
          close(e);
        }
      }
    }
    const d=dimension();
    return d && {...cert,...d};
  } catch(error) {if(error!==limit)throw error;return null;}
}

// Simplicial sphere fibres depend only on fixed neighbour inner products.
// A transverse two-neighbour step has a continuous local inverse even if
// the two references move independently (proof E). Never fill in their angle.
function directionFibres(program, variableTargets=false, shared=false) {
  const ids=[...program.groups.keys()];
  const graph=new Map(ids.map(id=>[id,new Map(program.graph.get(id))]));
  const steps=[],redundant=[];let dimensions=0,parameterRegular=true;
  while(graph.size) {
    let chosen=null;
    for(const [id,links] of graph) {
      const peers=[...links.keys()];
      const lift=!directionClique(graph,peers);
      if(lift && !(peers.length===2 && program.triple?.(id,...peers)))continue;
      const dependencies=variableTargets || lift?[]:directionDependencies(program,id,peers);
      // Remove a proved dependent cross family before its independent support.
      // This is graph elimination, not a choice among possible poses.
      if(!chosen || dependencies.length && !chosen.dependencies.length)chosen={id,links,peers,dependencies,lift};
      if(dependencies.length)break;
    }
    if(!chosen)break;
    const {id,links,peers,dependencies,lift}=chosen;
    // Removed input edges belong to exactly one step; overlapping certificates
    // are alternative reasons, never additive redundancy.
    redundant.push(...dependencies);
    const rows=[...links].map(([base,row])=>({...row,base}));
    const metric=variableTargets || lift?null:sphericalMetric(program,id,rows);
    const orbit=r=>[0,2,3,3][r];
    const fibre=metric?orbit(metric.rank)-orbit(metric.pivots.length):Math.max(0,2-peers.length);
    if(peers.length>(shared?2:1)) parameterRegular=false;
    steps.push({axis:id,references:peers.sort((a,b)=>a-b),dimension:fibre,
      proof:lift?'transverse-sphere-lift':peers.length<2?'sphere-fibre':'fixed-neighbour-gram'});
    dimensions+=fibre;graph.delete(id);
    for(const peer of peers)graph.get(peer).delete(id);
  }
  if(variableTargets && (!parameterRegular || graph.size))return null;
  const reached=new Set(),cycles=[],networks=[],closures=[],hinges=[],separators=[],unresolved=[],metric=[];
  const account=(part,fibre,allowMetric=true)=>{
    if(!fibre && program.triple)fibre=scaleFibre(part,program.triple);
    if(!fibre) {
      const closure=directionClosure(part,program);
      if(closure){closures.push(closure);return;}
      const tight=allowMetric && tightDirectionGraph(part);
      if(tight) {
        metric.push(...tight.forced);redundant.push(...tight.redundant);
        if(directionClique(tight.graph,[...part.keys()]))return; // complete Gram
      }
      // Keep the original incidence for the cross proof. A derived same-side
      // diagonal is not a new restriction and must not hide the bipartition.
      fibre=crossFibre(part);
      if(!fibre && program.triple)fibre=jointDirectionFibre([part],program);
      if(!fibre) {
        if(tight)factor(tight.graph,part.keys().next().value,false);
        else unresolved.push([...part.keys()]);
        return;
      }
    }
    const simple=[...part.values()].every(links=>links.size===2);
    if(simple && fibre.dimension===0)fibre.boundary='shortest-semicircle';
    dimensions+=fibre.dimension??0;
    (simple?cycles:networks).push(fibre);
  };
  const factor=(part,root,allowMetric=true)=>{
    for(const {graph:atom,shared} of directionAtoms(part,root)) {
      if(shared.length)separators.push(shared);
      account(atom,atom===part?null:networkFibre(atom,atom.keys().next().value),allowMetric);
    }
  };
  for(const {graph:part,root} of directionBlocks(graph)) {
    // Every nonpolar block has a 3D rotation orbit (including a bridge).
    // By rotation equivariance evaluation at one shared axis is onto S²
    // with congruent fibres. Gluing subtracts 2, not 3: one twist remains.
    if(reached.has(root)){dimensions-=2;hinges.push(root);}
    for(const id of part.keys())reached.add(id);
    dimensions+=3;
    if(part.size===2)continue;
    const fibre=networkFibre(part,root);
    if(fibre){account(part,fibre);continue;}
    // A labelled clique fixes a local frame. The relative spaces form a
    // product: add internal dimensions, never an extra orbit or twist.
    factor(part,root);
  }
  const orbit=ids.length>1?3:ids.length?2:0;
  const variableCover=networks.some(n=>n.variableCover) || cycles.some(n=>n.variableCover);
  const varying=variableCover || networks.some(n=>n.dimension===null);
  // An unresolved factor can be held still while another factor moves.
  if(unresolved.length && !varying && dimensions<=orbit)return null;
  const dimension=varying || unresolved.length?null:Math.max(0,dimensions-orbit);
  return {kind:'spherical-fibre-certificate',dimension,...(variableCover?{variableCover}:{}),
    rotationOrbit:orbit,parameterRegular,steps,redundant,...(cycles.length?{cycles}:{}),
    ...(closures.length?{closures}:{}),...(hinges.length?{hinges}:{}),...(networks.length?{networks}:{}),
    ...(separators.length?{separators}:{}),...(unresolved.length?{unresolved}:{}),...(metric.length?{metric}:{}),
    vertices:ids,domain:'relation-labelled-spherical-fibres'};
}

// An open bone tree is a product of polar/meridian charts. With a single root
// arm its orientation is common motion; the phases of its first children have
// one shared clock gauge. Deeper phases are intrinsic. A fixed first-child
// meridian removes that clock gauge, NOT an additional internal shape freedom.
function frameTreeFibres(doc) {
  if(doc.pairs?.length || doc.distances?.length || doc.equalAngles?.length) return null;
  const bones=doc.nodes.filter(n=>n.id), roots=bones.filter(n=>!n.parent);
  if(roots.length!==1 || bones.some(n=>n.parent && n.a.kind==='dim' && pole(n.a.value))) return null;
  const root=roots[0], first=bones.filter(n=>n.parent===root.id);
  const clock=first.length && first.every(n=>n.b.kind==='free')?1:0;
  const dimensions=bones.filter(n=>n.parent).reduce((sum,n)=>sum+Number(n.a.kind==='free')+Number(n.b.kind==='free'),0)-clock;
  return {kind:'relative-frame-tree',dimension:dimensions,clockGauge:clock,root:root.id,
    vertices:bones.map(n=>n.id),domain:'nonpolar-tree-charts'};
}

// Strict supporting triangles of the verified metric witness are open branch
// predicates, NOT extra equations. A 3D hull on V points has <=2V-4 facets;
// attaining this bound with fixed triangles proves Cauchy rigidity locally.
function convexMetricBranch(doc,compiled,solved) {
  // This certificate reads numerical lengths; never promote implicit digits.
  if(compiled.radial?.blocks.some(b=>b.existenceProof && !b.exactWitness))return null;
  const adj=new Map(doc.nodes.map(n=>[n.id,new Set()]));let edges=0;
  const connect=(a,b)=>{if(!adj.get(a).has(b)){adj.get(a).add(b);adj.get(b).add(a);edges++;}};
  // Use proved radial fixity, not dimension syntax or the witness length.
  for(const n of doc.nodes)if(n.id && solved.get(n.id).fixedR)connect(n.id,n.parent);
  for(const row of compiled.equations)if(row.kind==='distance')connect(...row.points);
  const count=adj.size;
  if(count<4 || edges<3*count-6 || [...adj.values()].some(s=>s.size<3))return null;
  // Compare endpoints in their lowest common ancestor frame. Read only solved
  // local transforms; neither world coordinates nor free input hints are used.
  const metric=new Map(),scale=doc.nodes.reduce((s,n)=>s+(n.id?solved.get(n.id).values[0]:0),0);
  if(!(scale>0 && finite(scale)))return null;
  const squared=(a,b)=>{
    if(a===b)return 0;
    const key=angleKey([a,b]);if(metric.has(key))return metric.get(key);
    let l=solved.get(a),r=solved.get(b),u=O,v=O;
    const up=(e,d)=>world(e.localFrame,add(d,mul(Z,e.values[0]/scale)));
    while(l!==r) {
      if(l.ref.path.length>=r.ref.path.length){u=up(l,u);l=solved.get(l.n.parent);}
      else {v=up(r,v);r=solved.get(r.n.parent);}
    }
    const delta=sub(u,v),value=dot(delta,delta);metric.set(key,value);return value;
  };
  let faces=0;
  for(const [a,neighbors] of adj)for(const b of neighbors)if(a<b)for(const c of adj.get(b))if(b<c && neighbors.has(c)) {
    // Mixed Gram determinant = squared face area times signed height product.
    const g=(i,j)=>(squared(a,i)+squared(a,j)-squared(i,j))/2;
    const bb=g(b,b),cc=g(c,c),bc=g(b,c),area=bb*cc-bc*bc;
    const rest=[...adj.keys()].filter(i=>i!==a && i!==b && i!==c),h=rest[0],bh=g(b,h),ch=g(c,h);
    const guard=64*Number.EPSILON*count+TOL;
    if(area>guard && rest.every(i=>area*g(h,i)-(cc*bh-bc*ch)*g(b,i)-(bb*ch-bc*bh)*g(c,i)>guard))faces++;
  }
  return faces===2*count-4?{kind:'strict-convex-metric-shell',vertexCount:count,faces,domain:'current-open-branch'}:null;
}

// A strict interval selects a local sheet, never a new global equation. Use
// solved parent transforms: translations, seedFrame and view cancel entirely.
function branchFibres(program,rows,solved,shared=0) {
  // Contract parent-frame incidences only up to the common mother. Each
  // entry is a scalar product between two local axes, never a world pose.
  const entries=new Map();
  function inner(a,i,b,j=2) {
    if(a===b)return Number(i===j);
    if(a<b)return inner(b,j,a,i);
    const key=gramKey(a,b),index=3*i+j;
    if(!entries.has(key))entries.set(key,[]);
    const cache=entries.get(key),e=solved.get(a);
    return cache[index]??=e.localFrame[i].reduce((s,c,k)=>s+c*inner(e.n.parent,k,b,j),0);
  }
  const triple=(id,a,b)=>{
    const t=inner(a,0,b)*inner(a,1,id)-inner(a,1,b)*inner(a,0,id);
    return Math.abs(t)>branchGuard?t:0;
  };
  const independent=peers=>{
    for(let i=0;i<peers.length;i++)for(let j=i+1;j<peers.length;j++) {
      const a=peers[i],b=peers[j];
      if(Math.hypot(inner(a,0,b),inner(a,1,b))>branchGuard)return [a,b];
    }
  };
  const nonzero=(a,b)=>Math.abs(inner(a,2,b))>branchGuard;
  // Certify vanishing by structural zeros only, not floating cancellation
  // or the branch guard. The other entries of a local frame are products
  // of the four literal sine/cosine factors in its last column and middle row.
  const vanished=new Map();
  function zeroInner(a,i,b,j=2) {
    if(a===b)return i!==j;
    if(a<b)return zeroInner(b,j,a,i);
    if(inner(a,i,b,j)!==0)return false;
    const key=gramKey(a,b),index=3*i+j;
    if(!vanished.has(key))vanished.set(key,[]);
    const {localFrame:f,n}=solved.get(a);
    return vanished.get(key)[index]??=f[i].every((c,k)=>{
      const zero=i===1 || k===2 ? c===0 : f[2-i][2]===0 || f[1][1-k]===0;
      return zero || zeroInner(n.parent,k,b,j);
    });
  }
  const witness={independent,triple,nonzero,zeroInner};
  if(shared) {
    const joint=directionPortProduct(program.graph,witness,shared);
    return joint && {...joint,kind:joint.proof,branch:{domain:'current-open-branch'}};
  }
  const identities=[],forest=components(),profiles=new Map();
  for(const [id,links] of program.graph) {
    const peers=[...links.keys()].filter(a=>links.get(a).ticks!==undefined).sort((a,b)=>a-b);
    for(let i=0;i<peers.length;i++)for(let j=i+1;j<peers.length;j++) {
      const a=peers[i],b=peers[j],sign=Math.sign(triple(id,a,b));if(!sign)continue;
      // Same signed side and same two marked projections imply equality
      // throughout a neighbourhood, even if the two references can move.
      const arc=p=>sign>0?links.get(p).ticks:HALF_TURN-links.get(p).ticks;
      const key=[a,b,arc(a),arc(b)].join(':'),other=profiles.get(key);
      if(!other)profiles.set(key,{id,sign});
      else if(forest.join(id,other.id))identities.push({lines:pairIds(id,other.id),
        angle:sign===other.sign?0:PI,derived:true,references:[a,b]});
    }
  }
  // Never turn a failed inference on rounded data into a model conflict.
  let local={...program};
  if(identities.length)try {
    local=directionRelations([...program.signed.keys()],[...rows,...identities]);
  } catch(error) {if(error.code==='E-CONFLICT')return null;throw error;}
  Object.assign(local,witness);
  const cert=directionFibres(local);
  if(!cert)return null;
  // A quotient true only on this sheet cannot certify global redundancy.
  if(identities.length)cert.redundant=[];
  cert.branch={domain:'current-open-branch',identities};return cert;
}

function relativeDefinition(doc, compiled, solved) {
  const bones=doc.nodes.filter(n=>n.id),refs=new Map([[0,{path:[]}]]);
  for(const n of bones)refs.set(n.id,{path:[...refs.get(n.parent).path,n.name]});
  const lengthInfo=relationLengths(doc,compiled,refs),lengthDof=lengthInfo.dof;
  const redundant=[...lengthInfo.redundant,...compiled.redundant.map(({lines,...proof})=>
    ({...proof,refs:[...new Set(lines)].map(id=>refs.get(id))}))];
  const floating=new Set(compiled.freeAngles.flatMap(g=>g.terms.map(t=>angleKey(t.lines))));
  const pending=compiled.couplings.length>0 && compiled.rows.some(r=>r.provisional);
  const rows=compiled.rows.filter(r=>!(pending && r.provisional) && !floating.has(angleKey(r.lines)));
  const meridians=bones.filter(n=>n.b.kind==='dim'),gauge=clockGauge(doc);
  let angularDof=null,proof='relative-domain-not-certified',certificate,mobile=false;
  if(!bones.length)angularDof=0;
  else if((certificate=frameTreeFibres(doc))) {
    angularDof=certificate.dimension;proof='intrinsic-frame-tree';
  } else {
    const invariant=bones.every(n=>n.parent || n.a.kind==='free' && n.b.kind==='free');
    const shapeRows=[...rows.filter(r=>!r.lines.includes(0)),...frameRelations(doc)];
    const program=directionRelations(bones.map(n=>n.id),shapeRows);
    const variable=compiled.freeAngles.length || pending;
    // An oriented meridian not discharged as a common clock can constrain
    // shape. Dropping it proves only a superset: zero survives, positive DOF not.
    const pinnedRoots=bones.every(n=>n.parent || n.a.kind==='free' && n.b.kind==='free' || n.a.kind==='dim' && n.b.kind==='dim');
    const exact=invariant && (!meridians.length || gauge) || pinnedRoots &&
      meridians.every(n=>!n.parent && n.a.kind==='dim');
    // Finite domains for the whole labelled Gram prove zero continuous
    // angular DOF on every branch, not global uniqueness of the witness.
    if(compiled.finiteAngles.size) {
      const axisKey=lines=>angleKey(lines.map(id=>program.signed.get(id).axis));
      const finitePairs=new Set([...compiled.finiteAngles].flatMap(g=>g.terms.filter(t=>!t.lines.includes(0)).map(t=>axisKey(t.lines))));
      for(const {lines} of shapeRows) finitePairs.add(axisKey(lines));
      const axes=[...program.groups.keys()];
      if(axes.every((a,i)=>axes.slice(i+1).every(b=>finitePairs.has(angleKey([a,b]))))) {
        angularDof=0;proof='intrinsic-finite-direction-gram';
      }
    }
    if(angularDof===null && exact && !compiled.finiteAngles.size && !pending) {
      const family=variable?directionFamily(program,compiled.freeAngles):program;
      // A connected, purely one-parameter chordal graph with maximal
      // triangles has the same continuous fibres throughout its PSD interval:
      // two nonparallel neighbours leave at most two points, not a rotation.
      // At a pole all directions in the connected graph collapse together.
      let shared=false;
      if(family && invariant && !meridians.length && !shapeRows.length && compiled.freeAngles.length===1) {
        const reached=new Set([bones[0].id]);
        for(const id of reached) for(const peer of family.graph.get(id).keys()) reached.add(peer);
        shared=reached.size===bones.length;
      }
      certificate=family && directionFibres(family,!!variable,shared);
      const joint=variable && !certificate?compiled.freeAngles.length:0;
      if(certificate?.dimension==null && family && solved && (!variable || joint) && invariant && !meridians.length)
        certificate=branchFibres(family,shapeRows,solved,joint)??certificate;
      if(certificate) {
        mobile=certificate.dimension===null;
        if(!mobile)angularDof=certificate.dimension+(joint?0:compiled.freeAngles.length);
        proof='intrinsic-spherical-fibres';
      }
    }
    if(angularDof===null && !mobile && !variable) {
      // The unrestricted family above has already tested this same graph.
      certificate=(!exact || compiled.finiteAngles.size?directionFibres(program):null)??directionClosure(program.graph);
      if(certificate && (certificate.dimension===0 || certificate.kind==='finite-fibre-direction-closure')) {
        angularDof=0;proof='intrinsic-gram-rigidity';
      }
    }
    // Legacy root latitude relations share one abstract carrier axis, not the
    // rendering Z direction. Forgetting that auxiliary axis projects its fibre.
    if(angularDof===null && !mobile && !variable && !meridians.length && rows.some(r=>r.lines.includes(0))) {
      const carrier=directionRelations([0,...bones.map(n=>n.id)],[...rows,...frameRelations(doc)]);
      const axis=carrier.signed.get(0).axis,physical=carrier.groups.get(axis).some(id=>id>0);
      const neighbours=carrier.graph.get(axis).size,projection=physical?0:Math.max(0,2-neighbours);
      certificate=directionFibres(carrier);
      if(certificate?.dimension!=null){angularDof=Math.max(0,certificate.dimension-projection);proof='intrinsic-carrier-projection';}
    }
    for(const ids of program.redundant) redundant.push({reason:'implied-angle',refs:ids.map(id=>refs.get(id))});
  }
  for(const {lines,...item} of certificate?.redundant??[])redundant.push({...item,refs:lines.map(id=>refs.get(id))});
  const issues=[];
  if(angularDof===null) {
    const reason=certificate?.variableCover?'variable-zero-cover':certificate?.unresolved?'partial-direction-product':mobile?'polar-join-dimension':proof;
    const ids=reason==='partial-direction-product'?[...new Set(certificate.unresolved.flat())]:bones.map(n=>n.id);
    issues.push({reason,refs:ids.map(id=>refs.get(id))});
  }
  const dof=angularDof===null?null:lengthDof+angularDof;
  const continuous=mobile || dof>0 || lengthDof>0;
  const mobility=dof===0?'full':continuous?'under':'undetermined';
  const state=!bones.length?'empty':redundant.length?'over':mobility;
  // Two labelled unit axes with a fixed dot product have one SO(3) orbit,
  // however many signed copies of either axis occur in the mother tree.
  const pairOrbit=certificate?.kind==='spherical-fibre-certificate' && certificate.vertices?.length===2 &&
    !pending && !compiled.freeAngles.length && !compiled.finiteAngles.size && !compiled.radial?.local;
  const unique=dof===0 && !certificate?.branch && !compiled.radial?.branch &&
    (pairOrbit || bones.length<=2 || certificate?.kind==='relative-frame-tree' || certificate?.vertices?.length===1);
  const solution={existence:'satisfied',consistency:'consistent',uniqueness:unique?'unique':continuous || compiled.radial?.multiple?'multiple':'undetermined',
    cardinality:unique?'one':continuous?'continuous':dof===0 && !certificate?.branch && !compiled.radial?.local?'finite':'undetermined',
    proof:angularDof===null && !mobile && continuous?'free-parameter':proof,
    equivalence:'common-rigid-motion',...(certificate?{certificate}:{})};
  return {state,mobility,dof,lengthDof,angularDof,redundant,issues,solution,equation:'consistent',scope:'relative-structure'};
}

// A residual can restrict a block only if its path uses a length in that
// block. Equal lengths share one variable, including across distant branches.
function independentRadius(doc,compiled) {
  if(!compiled.radial?.dof)return false;
  const nodes=new Map(doc.nodes.map(n=>[n.id,n])),used=new Set();
  for(const {points} of doc.distances??[])if(!compiled.radial.covered.has(angleKey(points)))
    for(const {id} of pathBetween(i=>nodes.get(i),points))used.add(id);
  for(const g of doc.equalLengths??[])if(g.some(id=>used.has(id)))used.add(g[0]);
  return compiled.radial.blocks.some(b=>b.dimension && !b.variables.some(id=>used.has(id)));
}

function relationLengths(doc,compiled,refs) {
  const nodes=new Map(doc.nodes.map(n=>[n.id,n])),redundant=[];
  let dof=doc.nodes.filter(n=>n.id && n.r.kind!=='dim').length;
  for(const group of doc.equalLengths??[]) {
    const dims=group.filter(id=>nodes.get(id).r.kind==='dim');
    // Canonical equality classes contribute one free radius, or none if pinned.
    // Their current representative VALUE is irrelevant and must not be read.
    dof-=group.length-dims.length-Number(!dims.length);
    if(dims.length>1)redundant.push({reason:'shared-length-dimensions',refs:dims.map(id=>refs.get(id)),excess:dims.length-1});
  }
  return {dof:compiled.radial?.dof??dof,redundant};
}

// Solution-set information is separate from local mobility and redundant input.
// Only a verified model reaches this function. No Jacobian or branch enumeration.
function solutionCertificate(doc, cache, definition) {
  let uniqueness='undetermined', cardinality='undetermined', proof='verified-witness';
  const sphere=cache.sphere;
  if (definition.lengthDof>0 || definition.dof>0) {
    uniqueness='multiple'; cardinality='continuous'; proof='free-parameter';
  } else if (cache.compiled.radial?.branch) {
    if(cache.compiled.radial.multiple)uniqueness='multiple';
    proof='radial-branch';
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
  for(const r of doc.distances??[]) {
    const ids=[...r.points,...pathBetween(id=>nodes.get(id),r.points).map(t=>t.id)];
    if(ids.some(id=>related.has(id))) ids.forEach(id=>related.add(id));
  }
  for(const g of doc.equalAngles??[]) if(g.terms.some(t=>t.lines.some(id=>related.has(id))))
    g.terms.forEach(t=>t.lines.forEach(id=>related.add(id)));
  const groups=(doc.equalLengths ?? []).filter(g=>g.some(id=>related.has(id)));
  for (const g of groups) g.forEach(id=>related.add(id));
  const constraints = [...related].flatMap(id => {
    const n = nodes.get(id), point = ref(id);
    if (!n?.id) return [];
    return [
      ...slots.filter(slot => n[slot].kind === 'dim').map(slot => ({ kind: { r: 'length', a: 'fold', b: 'zero' }[slot],
        ref: point, value: slot === 'a' ? supplement(n.a.value) : n[slot].value })),
      ...(n.angles ?? []).map(rel => ({ kind: 'sibling', ref: point, base: ref(rel.base), value: rel.angle })),
    ];
  });
  for (const {lines:[a,b],angle} of doc.pairs ?? []) if (related.has(a) && related.has(b))
    constraints.push({kind:nodes.get(a).parent===nodes.get(b).parent?'sibling':'space',ref:ref(a),base:ref(b),value:angle});
  for (const g of groups) constraints.push({kind:"equalLength",refs:g.map(ref)});
  for(const r of doc.distances??[]) if(r.points.some(id=>related.has(id)))
    constraints.push({kind:r.points.every(id=>id && nodes.get(id).parent===nodes.get(r.points[0]).parent)?'siblingDistance':'endpointDistance',refs:r.points.map(ref),value:r.value});
  for(const g of doc.equalAngles??[]) if(g.terms.some(t=>t.lines.some(id=>related.has(id))))
    constraints.push({kind:'equalAngle',terms:g.terms.map(t=>({refs:t.lines.map(ref),sign:t.sign})),...(g.zero?{zero:true}:{})});
  return { ...source, ...(node ? { ref: ref(node.id) } : {}), ...(source.cycle ? { cycle: source.cycle.map(ref) } : {}), constraints };
}

// An edge is a difference of two tree paths, not a new pose variable.
// Remove the common prefix by climbing to the lowest common ancestor. The
// resulting signed sum is valid for every geometry, including singular poses.
function pathBetween(node, [a,b]) {
  const ancestors=new Set();
  for(let id=a;id!==null;id=node(id).parent) ancestors.add(id);
  const terms=[];
  while(!ancestors.has(b)) {terms.push({id:b,sign:1});b=node(b).parent;}
  while(a!==b) {terms.push({id:a,sign:-1});a=node(a).parent;}
  return terms.sort((a,b)=>a.id-b.id);
}
// Equality in either sharp path-length bound makes all directed terms
// collinear. Exact finite-input comparison prevents a nearby distance from
// becoming an equality through Number addition/rounding.
function pathBoundary(path,length,value) {
  const values=path.map(t=>length(t.id));if(values.includes(null))return null;
  const radii=values.map(v=>rational(v)),total=radii.reduce(qAdd,rational(0)),d=rational(value);
  let largest=0;for(let i=1;i<radii.length;i++)if(qAdd(radii[i],qNeg(radii[largest]))[0]>0n)largest=i;
  const lower=qAdd(qMul(radii[largest],rational(2)),qNeg(total));
  const upper=qAdd(d,qNeg(total))[0]===0n,dominant=lower[0]>0n && qAdd(d,qNeg(lower))[0]===0n;
  if(!upper && !dominant)return null;
  const signs=path.map((t,i)=>t.sign*(upper || i===largest?1:-1));
  return path.slice(1).map((t,i)=>({lines:[path[0].id,t.id],angle:signs[0]===signs[i+1]?0:PI}));
}
const gramKey=(a,b)=>`g:${Math.min(a,b)}:${Math.max(a,b)}`;
function* pathProducts(path) {
  for(const [i,a] of path.entries())for(let j=i;j<path.length;j++) {
    const b=path[j];yield [a.id,b.id,(i===j?1:2)*a.sign*b.sign];
  }
}
const distanceGram=path=>Array.from(pathProducts(path),([a,b,c])=>[gramKey(a,b),c]);

function createWorkbench(initial) {
  let model = initial ? structuredClone(initial.model) : empty(), cache = evaluate(model);
  let index = new Map([...cache.values()].map(e => [serialize(e.ref.path), e]));
  let view = initial ? structuredClone(initial.view) : front();
  let tool = initial?.tool ?? 'draw', selection = structuredClone(initial?.selection ?? []);
  let viewport = structuredClone(initial?.viewport ?? [1, 1]);
  let display = structuredClone(initial?.display ?? { zeroLine: true, rightAngle: true });
  let settings = structuredClone(initial?.settings ?? controls()), selectionScope = initial?.selectionScope ?? 'exact';
  let calibration = 1;
  const undo = [], redo = [], listeners = new Set(), actions = new Map(), journal=[];
  let sequence=0, revision=0;
  const context = () => serialize({view,tool,selection,selectionScope,display,settings,viewport});
  const notify = effects => {
    const failures=[];
    for (const listener of listeners) {
      try { listener([...effects]); }
      catch (error) { failures.push({code:'W-LISTENER',message:String(error?.message ?? error)}); }
    }
    return failures;
  };
  const analyses=new WeakMap();
  const definition=(doc=model, solved=cache)=>{
    if (!analyses.has(solved)) {
      const analysis=analyzePlacement(doc,solved);
      for(const {lines,...proof} of solved.compiled.redundant)
        analysis.result.redundant.push({...proof,refs:[...new Set(lines)].map(id=>solved.get(id).ref)});
      if(analysis.result.redundant.length) analysis.result.state='over';
      analysis.result.solution=solutionCertificate(doc,solved,analysis.result);
      analysis.result.equation='consistent'; // only verified accepted models reach this query
      analysis.result={...relativeDefinition(doc,solved.compiled,solved),placement:analysis.result};
      if(solved.compiled.couplings.length) {
        // Unreduced equations restrict a verified feasible set. They cannot
        // restore mobility to a subset already certified rigid. A positive
        // subset dimension, however, is not the restricted set's dimension.
        const issues=solved.compiled.couplings.map(({lines,reason})=>({reason,
          refs:[...new Set(lines)].map(id=>solved.get(id).ref)}));
        const relative=analysis.result,free=independentRadius(doc,solved.compiled);
        if(!free && relative.dof!==0 && solved.compiled.couplings.some(r=>r.reason==='unreduced-endpoint-distance-block')) {
          const certificate=convexMetricBranch(doc,solved.compiled,solved);
          if(certificate) {
            Object.assign(relative,{dof:0,lengthDof:0,angularDof:0,mobility:'full',state:relative.redundant.length?'over':'full',issues:[]});
            Object.assign(relative.solution,{proof:certificate.kind,certificate,uniqueness:'undetermined',cardinality:'undetermined'});
          }
        }
        for(const result of [analysis.result,analysis.result.placement]) {
          if(result.dof===0) continue;
          const mobility=free?'under':'undetermined';
          Object.assign(result,{dof:null,lengthDof:null,angularDof:null,mobility,
            state:result.redundant.length?'over':mobility,issues:[...result.issues,...issues]});
          Object.assign(result.solution,free?{uniqueness:'multiple',cardinality:'continuous',proof:'free-parameter'}:
            {uniqueness:'undetermined',cardinality:'undetermined',proof:'coupled-relation-domain-not-certified'});
          delete result.solution.certificate;
        }
      }
      analyses.set(solved,analysis);
    }
    return analyses.get(solved);
  };
  // One registry drives execution, capability discovery and Agent signatures.
  const bind = (name, type, inputs, output, run) => actions.set(name, { type, run, output,
    batchable: type === 'model' && !['file.new', 'file.open'].includes(name),
    inputs: inputs.map(spec => {
      const [key, type] = spec.split(':');
      return { name: key.replace(/[?.]+$/, ''), type, optional: key.endsWith('?') || key.endsWith('...'),
        ...(key.endsWith('...') ? {rest:true} : {}) };
    }) });
  const command = (name, inputs, output, run) => bind(name, 'model', inputs, output, run);
  const session = (name, inputs, run) => bind(name, 'session', inputs, 'null', run);
  const camera = (name, inputs, run) => bind(name, 'view', inputs, 'null', run);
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
  const refValue = object => {
    if (object?.t === 'point') return point(get(object.ref).ref);
    if (object?.t === 'curve') {assert(model.curves?.some(c=>c.id===object.id),'E-NOTFOUND');return {t:'curve',id:object.id};}
    if (object?.t === 'support') {
      const edge=readAnchor({mid:object.mid}).mid, parent=get(object.parent).n.id;
      assert(Array.isArray(edge) && model.midpoints?.some(e=>serialize(e)===serialize(edge)) && edge.some(id=>cache.get(id).n.parent===parent),'E-NOTFOUND');
      return {t:'support',mid:publicAnchor({mid:edge}).mid,parent:cache.get(parent).ref};
    }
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
  function drawStart(draft, end) {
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
  command('draw.start', ['end:Position|ScreenStroke'], 'PointRef', drawStart);
  command('draw.extend', ['parent:PointRef', 'end:Position|ScreenPoint', 'mode?:DrawPlane'], 'PointRef', (draft, parentRef, end, mode = 'screen') => {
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
      values[2] = dot(parent.f[0], delta) < 0 ? PI : 0;
    }
    const data = addPoint(draft, parent, values);
    if (inBase) draft.nodes.at(-1).a = param(PI/2, 'dim');
    return { data };
  });
  // Construction anchors are read downstream of the bone solver. No sampled position is persisted.
  const midpoint=(a,b)=>add(mul(a,.5),mul(b,.5));
  const anchorIds=a=>typeof a==='number'?[a]:Array.isArray(a.mid)?a.mid:[];
  const anchorsOf=c=>c.kind==='circle'?[c.center,c.axis]:c.ends;
  const publicAnchor=a=>typeof a==='number'?cache.get(a).ref:{mid:Array.isArray(a.mid)?a.mid.map(id=>cache.get(id).ref):a.mid};
  const readAnchor=a=>{
    if(Array.isArray(a?.path))return get(a).n.id;
    if(Array.isArray(a?.mid))return {mid:muscle(a.mid).map(r=>get(r).n.id)};
    assert(model.curves?.some(c=>c.id===a?.mid && c.kind==='line'),'E-NOTFOUND',{need:'open-muscle-midpoint'});return {mid:a.mid};
  };
  function curveGeometry(){
    const geometry=new Map(),at=a=>typeof a==='number'?cache.get(a).p:Array.isArray(a.mid)?midpoint(...a.mid.map(id=>cache.get(id).p)):geometry.get(a.mid).middle;
    for(const c of model.curves??[]) {
      if(c.kind==='circle')geometry.set(c.id,{id:c.id,kind:c.kind,center:at(c.center),axes:cache.get(c.axis).f.slice(0,2),radius:c.radius});
      else {const ends=c.ends.map(at);geometry.set(c.id,{id:c.id,kind:c.kind,ends,middle:midpoint(...ends)});}
    }
    return geometry;
  }
  function materializeAnchor(draft,a){if(a?.mid!==undefined && !(draft.midpoints??=[]).some(e=>serialize(e)===serialize(a.mid)))draft.midpoints.push(a.mid);}
  function appendCurve(draft,shape){for(const a of anchorsOf(shape))materializeAnchor(draft,a);const id=draft.nextCurve??1;assert(Number.isSafeInteger(id+1),'E-RANGE');draft.nextCurve=id+1;(draft.curves??=[]).push({id,...shape});return {data:id,overlay:true};}
  function pruneCurves(draft,drop){const gone=new Set();if(draft.curves)draft.curves=draft.curves.filter(c=>{
    if(!drop(c) && !anchorsOf(c).some(a=>gone.has(a?.mid)))return true;gone.add(c.id);return false;
  });if(draft.midpoints)draft.midpoints=draft.midpoints.filter(m=>!gone.has(m));}
  // An incidence belongs to the downstream construction, not to the source skeleton's single-parent tree.
  const midpointFeature=(edge,geometry)=>{if(!Array.isArray(edge))return {mid:edge,parents:[],position:geometry.get(edge).middle};const parents=[...new Set(edge.map(id=>cache.get(id).n.parent).filter(id=>id!==null))];
    return {mid:edge.map(id=>cache.get(id).ref),parents:parents.map(id=>cache.get(id).ref),position:midpoint(...edge.map(id=>cache.get(id).p))};};
  command('muscle.takeMidpoint',['line:LineRef|CurveId'],'MuscleAnchor',(draft,line)=>{
    const a=readAnchor({mid:line});materializeAnchor(draft,a);
    return {data:publicAnchor(a),overlay:true};
  });
  command('muscle.circle',['center:MuscleAnchor','normal:BoneRef','radius:Length'],'CurveId',(draft,center,normal,radius)=>{
    assert(finite(radius) && radius>=EPS,'E-RANGE',{slot:'radius'});return appendCurve(draft,{kind:'circle',center:readAnchor(center),axis:segment(normal).n.id,radius});
  });
  command('muscle.link',['first:MuscleAnchor','second:MuscleAnchor'],'MuscleLinkResult',(draft,first,second)=>{
    const ends=[first,second].map(readAnchor);if(ends.every(Number.isInteger))return actions.get('muscle.add').run(draft,first,second);
    assert(serialize(ends[0])!==serialize(ends[1]),'E-PRECOND',{need:'distinct-anchors'});return appendCurve(draft,{kind:'line',ends});
  });
  command('muscle.removeCurve',['id:CurveId'],'null',(draft,id)=>{assert(draft.curves?.some(c=>c.id===id),'E-NOTFOUND');pruneCurves(draft,c=>c.id===id);return {overlay:true};});
  command('muscle.add', ['a:PointRef', 'b:PointRef'], 'MuscleResult', (draft, aRef, bRef) => {
    const a=get(aRef), b=get(bRef);
    assert(a.n.id!==b.n.id, 'E-PRECOND', {need:'two-existing-points'});
    assert(a.n.parent!==b.n.id && b.n.parent!==a.n.id, 'E-PRECOND', {need:'muscle-not-bone'});
    const edge=[a.n.id,b.n.id].sort((x,y)=>x-y);
    assert(!(draft.muscles??[]).some(row=>row[0]===edge[0] && row[1]===edge[1]), 'E-PRECOND', {need:'unique-muscle'});
    draft.muscles=[...(draft.muscles??[]),edge].sort((x,y)=>x[0]-y[0] || x[1]-y[1]);
    return {data:{points:[a.ref,b.ref]},overlay:true};
  });
  command('muscle.remove', ['a:PointRef', 'b:PointRef'], 'MuscleResult', (draft, aRef, bRef) => {
    const a=get(aRef), b=get(bRef), edge=[a.n.id,b.n.id].sort((x,y)=>x-y);
    const before=draft.muscles??[];
    draft.muscles=before.filter(row=>row[0]!==edge[0] || row[1]!==edge[1]);
    assert(draft.muscles.length<before.length, 'E-NOTFOUND', {need:'muscle-edge'});
    if (!draft.muscles.length) delete draft.muscles;
    if(draft.midpoints)draft.midpoints=draft.midpoints.filter(e=>serialize(e)!==serialize(edge));
    pruneCurves(draft,c=>anchorsOf(c).some(a=>serialize(a?.mid)===serialize(edge)));
    return {data:{points:[a.ref,b.ref]},overlay:true};
  });
  function dimension(draft, entry, slot, value) {
    assert(finite(value) && (slot === 'r' ? value >= EPS : slot === 'a' ? value >= 0 && value <= PI : true), 'E-RANGE', { slot, got: value });
    withDraft(draft, entry)[slot] = param(slot === 'b' ? wrap(value) : value, 'dim');
    return { data: { ref: segRef(entry), slot } };
  }
  command('dim.setLength', ['line:BoneRef', 'value:Length'], 'DimensionResult', (draft, ref, v) => {
    const entry = segment(ref), change = dimension(draft, entry, 'r', v);
    if (entry.n.id === 1 && entry.n.r.kind === 'free') {
      // Calibrate the first segment without shifting its screen endpoints.
      const ratio = v / entry.values[0];
      const scale = view.scale / ratio, center = mul(view.center, ratio);
      if (finite(scale) && scale > 0 && vector(center, 3)) { change.nextView = { ...view, scale, center }; change.calibration=ratio; }
    }
    return change;
  });
  command('rel.equalLength', ['first:BoneRef', 'second:BoneRef'], 'null', (draft,first,second)=>{
    const a=segment(first), b=segment(second);
    assert(a!==b,'E-PRECOND',{need:'distinct-segments'});
    if (a.lengthGroup?.includes(b.n.id)) return {};
    const group=[...(a.lengthGroup ?? [a.n.id]),...(b.lengthGroup ?? [b.n.id])];
    const groups=(draft.equalLengths ?? []).filter(g=>!g.includes(a.n.id) && !g.includes(b.n.id));
    setGroups(draft,[...groups,group]);
    return {};
  });
  command('rel.detachLength', ['line:BoneRef'], 'null', (draft,line)=>{
    const e=segment(line);
    assert(e.lengthGroup,'E-PRECOND',{need:'equal-length-group'});
    setGroups(draft,draft.equalLengths.map(g=>g.filter(id=>id!==e.n.id)));
    return {};
  });
  command('dim.setDihedral', ['line:BoneRef', 'value:Radians'], 'DimensionResult', (draft, ref, v) => {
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
    if (child) return { kind: 'fold', child, slot: 'a', value: supplement(child.values[1]), constrained: child.n.a.kind === 'dim' };
    assert(a!==b,'E-PRECOND',{need:'distinct-segments'});
    const lines=pairIds(a.n.id,b.n.id), relation=model.pairs?.find(r=>r.lines[0]===lines[0] && r.lines[1]===lines[1]);
    return {kind:a.n.parent===b.n.parent?'sibling':'space', a,b,lines,relation,value:siblingAngle(a.f[2],b.f[2]),constrained:!!relation};
  }
  bind('dim.angleInfo', 'query', ['first:AngleRef', 'second:AngleRef'], 'AngleInfo', (a, b) => {
    const {kind, value, constrained} = anglePair(a, b);
    return {kind, value, constrained};
  });
  function clearPlacement(draft,affected) {
    if(!draft.placement)return;
    draft.placement=draft.placement.filter(row=>!row.lines.some(affected));
    if(!draft.placement.length)delete draft.placement;
  }
  function releasePlacement(draft,lines,input) {
    // Keep only explicit user operands, not a measured angle or a solved pose.
    const frames=inputFrames(draft), angle=input.sides?Math.acos(chordCos(...input.sides)):input.angle;
    if(Math.abs(siblingAngle(...lines.map(id=>frames.get(id)[2]))-angle)<=64*Number.EPSILON)return;
    clearPlacement(draft,id=>lines.includes(id));
    draft.placement=[{lines,...input},...draft.placement??[]];
  }
  function setAngle(draft, first, second, v) {
    const {kind, child, slot, a, lines, relation} = anglePair(first,second);
    assert(finite(v) && (kind==='zero' || v>=0 && v<=PI),'E-RANGE',{slot:'angle'});
    if (child) {
      const value=kind==='fold'?supplement(v):v;
      assert(kind!=='fold' || angleTicks(v)!==undefined || angleTicks(value)===undefined,
        'E-SOLVE',{reason:'unresolved-fold-label',related:[child.n.parent,child.n.id],required:v});
      return dimension(draft,child,slot,value);
    }
    if (relation?.angle===v) return {data:{kind}};
    clearPlacement(draft,id=>lines.includes(id));
    setPairs(draft,[...(draft.pairs ?? []).filter(r=>r.lines[0]!==lines[0] || r.lines[1]!==lines[1]),{lines,angle:v}]);
    return {prefer:{first:a.n.id,lines},data:{kind}};
  }
  const setDistance=(draft,aRef,bRef,value)=>{
    const [a,b]=[aRef,bRef].map(get);
    assert(a!==b,'E-PRECOND',{need:'distinct-points'});
    assert(finite(value) && value>=EPS,'E-RANGE',{slot:'distance'});
    const points=pairIds(a.n.id,b.n.id), key=angleKey(points);
    clearPlacement(draft,id=>points.includes(id));
    draft.distances=[...(draft.distances??[]).filter(r=>angleKey(r.points)!==key),{points,value}]
      .sort((a,b)=>orderPairs({lines:a.points},{lines:b.points}));
    return {prefer:{first:a.n.id,lines:points},data:{points:points.map(id=>cache.get(id).ref),value}};
  };
  const removeDistance=(draft,aRef,bRef)=>{
    const ids=[aRef,bRef].map(r=>get(r).n.id), key=angleKey(ids);
    assert(draft.distances?.some(r=>angleKey(r.points)===key),'E-PRECOND',{need:'endpoint-distance'});
    const {points,value}=draft.distances.find(r=>angleKey(r.points)===key), [a,b]=points.map(id=>cache.get(id).n);
    if(a.parent===b.parent && a.r.kind==='dim' && b.r.kind==='dim')releasePlacement(draft,points,{sides:[a.r.value,b.r.value,value]});
    draft.distances=draft.distances.filter(r=>angleKey(r.points)!==key);
    if(!draft.distances.length) delete draft.distances;
    return {};
  };
  command('dim.setDistance', ['a:PointRef', 'b:PointRef', 'value:Length'], 'DistanceResult',setDistance);
  command('dim.removeDistance', ['a:PointRef', 'b:PointRef'], 'null',removeDistance);
  command('dim.setSibDist', ['a:PointRef', 'b:PointRef', 'value:Length'], 'DistanceResult',(draft,a,b,value)=>{
    const [u,v]=[a,b].map(get);
    assert(u!==v && u.n.id && v.n.id && u.n.parent===v.n.parent,'E-PRECOND',{need:'same-mother-points'});
    return setDistance(draft,a,b,value);
  });
  command('dim.removeSibDist', ['a:PointRef', 'b:PointRef'], 'null',removeDistance);
  const angleTerm=(first,second)=>{
    const pair=anglePair(first,second);
    assert(pair.kind!=='zero','E-UNSUPPORTED',{reason:'meridian-angle-equality-domain'});
    return {lines:pair.child?pairIds(pair.child.n.parent,pair.child.n.id):pair.lines,sign:pair.kind==='fold'?-1:1};
  };
  function equalAngles(draft, angles, referencePair) {
    assert(Array.isArray(angles),'E-PRECOND',{need:'bone-angle-pairs'});
    const unique=new Map();
    for(const [index,pair] of angles.entries()) {
      assert(Array.isArray(pair) && pair.length===2,'E-PRECOND',{need:'bone-angle-pair',index});
      const term=angleTerm(...pair);
      unique.set(angleKey(term.lines),term);
    }
    const terms=[...unique.values()];
    assert(terms.length>=2,'E-PRECOND',{need:'two-distinct-bone-angles',received:terms.length});
    let angleReference;
    if(referencePair!==undefined) {
      assert(Array.isArray(referencePair) && referencePair.length===2,'E-PRECOND',{need:'bone-angle-pair'});
      const {lines,sign}=angleTerm(...referencePair);
      assert(unique.has(angleKey(lines)),'E-PRECOND',{need:'reference-angle-in-group'});
      const angle=siblingAngle(...lines.map(id=>cache.get(id).f[2]));
      angleReference={lines,sign,public:{lines:lines.map(id=>segRef(cache.get(id))),before:sign===1?angle:supplement(angle)}};
    }
    setAngleGroups(draft,[...(draft.equalAngles??[]),{terms,reference:angleReference?.lines}]);
    return {data:{terms:terms.map(({lines,sign})=>({lines:lines.map(id=>segRef(cache.get(id))),sign})),
      ...(angleReference?{reference:angleReference.public}:{})},...(angleReference?{prefer:{angleReference}}:{})};
  }
  command('rel.equalAngles',['angles:BoneAngles','reference?:BoneAngle'],'AngleEqualityResult',equalAngles);
  command('rel.equalAngle',['a:BoneRef','b:BoneRef','c:BoneRef','d:BoneRef'],'AngleEqualityResult',
    (draft,a,b,c,d)=>equalAngles(draft,[[a,b],[c,d]]));
  command('rel.detachAngle', ['a:BoneRef', 'b:BoneRef'], 'null', (draft,a,b)=>{
    const term=angleTerm(a,b), key=angleKey(term.lines);
    assert(draft.equalAngles?.some(g=>g.terms.some(t=>angleKey(t.lines)===key)),'E-PRECOND',{need:'equal-angle-group'});
    setAngleGroups(draft,draft.equalAngles.map(g=>({...g,terms:g.terms.filter(t=>angleKey(t.lines)!==key)})));
    return {};
  });
  command('dim.setAngle', ['first:AngleRef', 'second:AngleRef', 'value:Radians'], 'DimensionResult|AngleResult', setAngle);
  function orient(draft, first, second, angle) {
    const a=segment(first), b=segment(second), pair=anglePair(first,second);
    const value=pair.kind==='fold' ? supplement(angle) : angle;
    // Adding a relation is not permission to replace an existing dimension.
    assert(!pair.constrained || Math.abs(pair.value-value)<=TOL,'E-CONFLICT',{
      reason:'existing-angle',related:[a.n.id,b.n.id],available:pair.value,required:value});
    return setAngle(draft,first,second,value);
  }
  command('rel.perpendicular', ['first:BoneRef', 'second:BoneRef'], 'DimensionResult|AngleResult', (draft,a,b)=>orient(draft,a,b,PI/2));
  command('rel.parallel', ['first:BoneRef', 'second:BoneRef', 'side:ParallelSide'], 'DimensionResult|AngleResult', (draft,a,b,side)=>{
    assert(side==='same' || side==='opposite','E-PRECOND',{need:'parallel-branch'});
    return orient(draft,a,b,side==='same'?0:PI);
  });
  function releaseDimension(draft, entry, slot) {
    assert(slots.includes(slot) && entry.n[slot].kind === 'dim', 'E-PRECOND', { need: 'dimension' });
    const n = withDraft(draft, entry);
    n[slot] = param(entry.n[slot].value);
    return { data: { ref: segRef(entry), slot } };
  }
  command('dim.remove', ['line:BoneRef', 'slot:Slot'], 'DimensionResult', (draft, ref, slot) => releaseDimension(draft, segment(ref), slot));
  command('dim.removeAngle', ['first:AngleRef', 'second:AngleRef'], 'DimensionResult|RemovedAngleResult', (draft, first, second) => {
    const {child,slot,lines,relation}=anglePair(first,second);
    if (child) return releaseDimension(draft,child,slot);
    assert(relation,'E-PRECOND',{need:'angle-constraint'});
    releasePlacement(draft,lines,{angle:relation.angle});
    setPairs(draft,draft.pairs.filter(r=>r.lines[0]!==lines[0] || r.lines[1]!==lines[1]));
    return {data:{lines:lines.map(id=>segRef(cache.get(id)))}};
  });
  command('rel.remove', ['relation:Selectable'], 'DimensionResult', (draft, ref) => {
    const valid = refValue(ref);
    assert(valid.t === 'marker', 'E-UNSUPPORTED', { reason: 'relation-kind' });
    const entry = [...cache.values()].find(e => marker(e).id === valid.id);
    return releaseDimension(draft, entry, 'a');
  });
  command('edit.delete', ['object:Selectable'], 'PointRef', (draft, object) => {
    const ref = refValue(object);
    if (ref.t==='curve') return actions.get('muscle.removeCurve').run(draft,ref.id);
    assert(ref.t!=='support','E-LOCKED',{reason:'derived-from-midpoint'});
    if (ref.t==='muscle') return actions.get('muscle.remove').run(draft,...ref.ref);
    assert(ref.t === 'point' || ref.t === 'segment', 'E-PRECOND', { need: 'point-or-segment' });
    const target = ref.t === 'point' ? get(ref.ref) : segment(ref.ref);
    assert(target.n.id !== 0, 'E-ROOT');
    const deleted = new Set(draft.nodes.filter(n => inside(cache.get(n.id).ref, target.ref)).map(n => n.id));
    draft.nodes = draft.nodes.filter(n => !deleted.has(n.id));
    if(draft.drives) {
      for(const key of ['drives','radiusDrives'])if(draft[key])draft[key]=draft[key].filter(id=>!deleted.has(id));
      if(!draft.drives.length){delete draft.drives;delete draft.radiusDrives;}
    }
    clearPlacement(draft,id=>deleted.has(id));
    setPairs(draft,(draft.pairs ?? []).filter(r=>!r.lines.some(id=>deleted.has(id))));
    setGroups(draft,(draft.equalLengths ?? []).map(g=>g.filter(id=>!deleted.has(id))));
    setAngleGroups(draft,(draft.equalAngles??[]).map(g=>({...g,terms:g.terms.filter(t=>!t.lines.some(id=>deleted.has(id)))})));
    if(draft.distances) {
      draft.distances=draft.distances.filter(r=>!r.points.some(id=>deleted.has(id)));
      if(!draft.distances.length) delete draft.distances;
    }
    if (draft.muscles) {
      draft.muscles=draft.muscles.filter(edge=>edge.every(id=>!deleted.has(id)));
      if (!draft.muscles.length) delete draft.muscles;
    }
    if(draft.midpoints)draft.midpoints=draft.midpoints.filter(e=>!Array.isArray(e) || e.every(id=>!deleted.has(id)));
    pruneCurves(draft,c=>anchorsOf(c).some(a=>anchorIds(a).some(id=>deleted.has(id))));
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
      hint = r >= entry.values[0] ? planar : add(planar, mul(eye, Math.sqrt((entry.values[0]-r)*(entry.values[0]+r)) * Math.sign(dot(eye, previous) || 1)));
    }
    let d = entry.dof ? entry.pick(hint, previous) : previous;
    if (eye && entry.dof === 1) {
      // Match the cursor on the projected circle/arc, preserving depth on ties.
      // AUDIT-S1: compare 24 phase samples; the winner seeds the committed move.
      const offset = sub(previous, entry.center), target = mul(hint, 1 / entry.values[0]);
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
    if (!entry.fixedR && Math.abs(entry.values[0]-r)>EPS) n.r=param(r);
    if (!entry.dof) return;
    n.a = before.a; n.b = before.b;
    if (norm(sub(d, entry.localFrame[2])) > EPS) { delete n.aim;writeDirection(n,d); }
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
    if(delta.every(x=>x===0))return {solved:cache,data:{targets:[...ids].map(id=>cache.get(id).ref),delta}};
    const proposed=evaluate(structuredClone(draft),targets), rotated=new Set();
    // Only crossing edges change length. An unchanged child may need a new
    // local direction if its mother frame turned, but never a new radius.
    for(const n of draft.nodes) if(n.id) {
      const boundary=ids.has(n.id)!==ids.has(n.parent);
      if(!boundary && !rotated.has(n.parent))continue;
      const before=cache.get(n.id), after=proposed.get(n.id);
      if(boundary && !before.fixedR)n.r=param(norm(sub(targets.get(n.id),targets.get(n.parent)??O)));
      n.a=after.n.a;n.b=after.n.b;
      delete n.aim;clearPlacement(draft,id=>id===n.id);
      if(after.f.some((v,i)=>v.some((x,j)=>x!==before.f[i][j])))rotated.add(n.id);
    }
    const solved=evaluate(draft);
    for(const [id,p] of targets)assert(norm(sub(solved.get(id).p,p))<=TOL*Math.max(1,norm(p)),
      'E-SOLVE',{reason:'unreproducible-target',node:id});
    return { solved, data: { targets: [...ids].map(id => solved.get(id).ref), delta } };
  }
  function moveEntries(targets) {
    assert(Array.isArray(targets) && targets.length, 'E-PRECOND', { need: 'move-targets' });
    return [...new Set(targets.map(get))];
  }
  command('edit.translate', ['targets:PointRefs', 'delta:Position', 'scope?:TranslateScope'], 'TranslationResult', (draft, targets, delta, scope = 'exact') => translateExact(draft, moveEntries(targets), delta, scope));
  function planMove(draft, targets, to, options = {}) {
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
    const relational=!!(model.pairs?.length || model.distances?.length || model.equalAngles?.length);
    const poses=relational?evaluate(model,null,prefer):cache;
    const { entry, d, rAt, parent } = moveTarget(entries, to, poses), start = entry.localFrame[2];
    const positionOf = v => {
      const p = add(parent.p, world(parent.f, mul(v, rAt(v))));
      assert(vector(p, 3), 'E-RANGE', { slot: 'position' });
      return p;
    };

    const resize=!entry.fixedR && Math.abs(rAt(d)-entry.values[0])>EPS;
    const linked=!!entry.lengthGroup || relational && (norm(sub(d,start))>EPS || resize);
    if (!linked && !model.placement?.some(row=>row.lines.includes(drive))) {
      if (draft) writeMove(withDraft(draft, entry), entry, d, rAt(d));
      return { entry, position: positionOf(d) };
    }
    draft ??= structuredClone(model);
    const n = withDraft(draft, entry);
    // One algebraic solve. A failed requested target is not evidence that a
    // binary-searched prefix is the nearest feasible move. Leave the model intact.
    writeMove(n, entry, d, rAt(d));
    // A floating residual block uses the original drawing as a shape witness.
    // Only the explicitly dragged local direction is an additional input.
    if(poses.sphere?.program.blocks.some(block=>block.includes(drive)) && entry.dof===2) {
      n.aim=[n.a.value,n.b.value];n.a=entry.n.a;n.b=entry.n.b;
    }
    // Turning a different handle does not transfer control of the radius.
    // Store a separate ID order only when the two intentions diverge.
    const promote=ids=>[drive,...ids.filter(id=>id!==drive)], previous=radiusDrives(draft);
    const radial=resize?promote(previous):previous;
    draft.drives=promote(draft.drives??[]);
    if(radial.length===draft.drives.length && radial.every((id,i)=>id===draft.drives[i]))delete draft.radiusDrives;
    else draft.radiusDrives=radial;
    clearPlacement(draft,id=>id===drive);
    const solved = evaluate(draft,null,{drive,requiredRadius:resize?drive:null});
    return { entry, position: solved.get(entry.n.id).p, solved };
  }
  // Certified least-squares rotation on the entire same-shape SO(3) fibre.
  // Objective is explicit: this does NOT silently redefine "move as little as possible".
  command('edit.moveRigid', ['point:PointRef', 'to:Position', 'options:RigidMoveOptions'], 'RigidMoveResult', (draft, ref, to, options) => {
    assert(options && !Array.isArray(options) && Object.keys(options).length===1 && options.objective==='sum-squared-displacement','E-PRECOND',{need:'explicit-rigid-movement-objective'});
    assert(vector(to,3),'E-RANGE',{slot:'end'});
    const entry=get(ref), d=definition().result;
    assert(entry.n.id,'E-PRECOND',{need:'non-origin-point'});
    assert(d.mobility==='full','E-SOLVE',{reason:'rigid-movement-needs-relative-rigidity',definition:d});
    assert(model.nodes.every(n=>!n.id || n.b.kind!=='dim') &&
      directionEquations(model).every(row=>!row.lines.includes(0)) &&
      (model.equalAngles??[]).every(g=>g.terms.every(t=>!t.lines.includes(0))),
      'E-SOLVE',{reason:'rigid-movement-world-frame-restriction'});
    const r=norm(entry.p), radius=norm(to);
    assert(r>EPS && radius>EPS && Math.abs(radius-r)<=TOL*Math.max(1,r),
      'E-CONFLICT',{reason:'rigid-target-radius',required:radius,available:r});
    const u=unit(entry.p), v=unit(to), c=cross(u,v), sine=norm(c), cosine=dot(u,v);
    const axis=sine>EPS?mul(c,1/sine):unit(cross(u,I.reduce((a,b)=>Math.abs(dot(u,a))<=Math.abs(dot(u,b))?a:b)));
    const angle=Math.atan2(sine,cosine), entries=[...cache.values()].filter(e=>e.n.id);
    const base=entries.map(e=>rotate(e.p,axis,angle));
    let A=0,B=0,C=0;
    entries.forEach((e,i)=>{
      const q=base[i], p=e.p, qp=sub(q,mul(v,dot(v,q))), pp=sub(p,mul(v,dot(v,p)));
      A+=dot(qp,pp); B+=dot(cross(v,q),p);
      C+=dot(qp,qp)+dot(pp,pp)+(dot(v,q)-dot(v,p))**2;
    });
    const phase=Math.atan2(B,A), amplitude=Math.hypot(A,B);
    draft.seedFrame=(draft.seedFrame??I).map(e=>rotate(rotate(e,axis,angle),v,phase));
    const solved=evaluate(draft);
    const achieved=entries.reduce((sum,e)=>sum+norm(sub(solved.get(e.n.id).p,e.p))**2,0);
    const lowerBound=Math.max(0,C-2*amplitude);
    assert(Math.abs(achieved-lowerBound)<=TOL*Math.max(1,C,achieved) && norm(sub(solved.get(entry.n.id).p,to))<=TOL*Math.max(1,r),
      'E-SOLVE',{reason:'rigid-minimum-verification',achieved,lowerBound});
    return {solved,data:{point:entry.ref,position:solved.get(entry.n.id).p,
      certificate:{scope:'proper-rotations-about-origin-with-driver-target',objective:options.objective,
        objectiveValue:achieved,lowerBound,phase,amplitude,
        rotationUniqueness:amplitude>EPS*Math.max(1,C)?'unique-on-fibre':'unresolved-or-flat',
        excludes:['other-discrete-shapes','deformable-blocks','world-frame-restricted-motion']}}};
  });
  bind('edit.movePreview', 'query', ['targets:PointRefs', 'to:Position|ScreenPoint', 'options?:MoveOptions'], 'Position', (targets, to, options) => {
    try { return planMove(null, targets, to, options).position; }
    catch (error) { throw withConflict(model, error); }
  });
  command('edit.move', ['targets:PointRefs', 'to:Position|ScreenPoint', 'options?:MoveOptions'], 'PointRef', (draft, targets, to, options) => {
    const {entry, solved} = planMove(draft, targets, to, options);
    return { data: entry.ref, solved };
  });
  command('label.rename', ['point:PointRef', 'label:Label'], 'PointRef', (draft, ref, label) => {
    const entry = get(ref);
    assert(entry.n.id && typeof label === 'string' && label.trim(), 'E-PRECOND', { need: 'point-and-label' });
    assert(!draft.nodes.some(n => n.parent === entry.n.parent && n.id !== entry.n.id && n.label === label.trim()), 'E-LABEL-DUP', { label });
    withDraft(draft, entry).label = label.trim();
    return { data: entry.ref };
  });
  actions.set('edit.relabel', actions.get('label.rename'));
  command('file.open', ['document:Document|string'], 'null', (_, input) => ({ document: validateDocument(input), reset: true }));
  command('file.new', [], 'null', () => ({ document: empty(), reset: true }));
  bind('file.save', 'query', [], 'string', () => serialize(Object.fromEntries(
    ['format','nextId','nodes','seedFrame','drives','radiusDrives','placement','pairs','equalLengths','distances','equalAngles','muscles','nextCurve','curves','midpoints']
      .filter(key=>model[key]!==undefined).map(key=>[key,model[key]])),null,2));
  // The embedding is a numerical carrier, NOT the user's line-defined world frame.
  // Do not feed this derived chart back into its own evaluation or reinterpret saved zero angles.
  let coordinateCache;
  function coordinates() {
    if (coordinateCache?.cache === cache) return coordinateCache.value;
    let first, root = {status:'undetermined',reason:'no-noncollinear-bones',frame:null};
    // Reuse explicit direction rows and literal polar constructions. Do not
    // infer a natural plane from the display residue of a parallel relation.
    const axes=components();
    for (const {lines,angle} of directionEquations(model)) if (pole(angle)) axes.join(...lines);
    for (const e of cache.values()) if (e.n.id && pole(e.values[1])) axes.join(e.n.parent,e.n.id);
    for (const n of model.nodes.filter(n=>n.id).sort((a,b)=>a.id-b.id)) {
      const e=cache.get(n.id);
      if (!first) { first=e; continue; }
      if (axes.find(first.n.id)===axes.find(n.id)) continue;
      const u=unit(first.f[2]), v=unit(e.f[2]);
      if (u.every((x,i)=>x===v[i]) || u.every((x,i)=>x===-v[i])) continue;
      const normal=cross(u,v), sine=norm(normal);
      // This is an evaluation-resolution guard, NOT an exact predicate on the
      // original relations. Include accumulated frame construction depth. Below
      // it, retain uncertainty; never assert collinearity or skip an earlier plane.
      const resolution=8*Number.EPSILON*(first.ref.path.length+e.ref.path.length+1);
      const source=[first.ref,e.ref], zeroLine=[cache.get(0).ref,first.ref];
      if (sine<=resolution) {
        root={status:'undetermined',reason:'plane-below-evaluation-resolution',frame:null,zeroLine,source,resolution};
        break;
      }
      const z=unit(normal), y=unit(cross(z,u));
      root={status:'ready',frame:[u,y,z],zeroLine,source,
        conditioning:sine<=Math.sqrt(Number.EPSILON)?'sensitive':'regular'};
      break;
    }
    const value={positionSpace:'embedding',root};
    coordinateCache={cache,value};
    return value;
  }
  bind('model.coordinates','query', [], 'Coordinates', coordinates);
  bind('model.rootFrame', 'query', [], 'Frame', () => {
    const {root}=coordinates();
    assert(root.status==='ready',root.reason==='plane-below-evaluation-resolution'?'E-SOLVE':'E-DEGENERATE',
      {kind:'root-pose',reason:root.reason,...(root.source?{source:root.source,resolution:root.resolution}:{})});
    return root.frame;
  });
  session('tool.set', ['tool:Tool'], value => {
    assert(['bone', 'muscle', 'draw', 'select'].includes(value), 'E-PRECOND', { need: 'tool' });
    tool = value==='bone' ? 'draw' : value;
  });
  session('settings.set', ['patch:SettingsPatch'], patch => {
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
  session('select.set', ['object:Selectable'], ref => { selection = [refValue(ref)]; selectionScope = 'exact'; });
  session('select.toggle', ['object:Selectable'], ref => {
    const valid = refValue(ref), i = selection.findIndex(item => serialize(item) === serialize(valid));
    if (i < 0) selection.push(valid); else selection.splice(i, 1);
    selectionScope = 'exact';
  });
  session('select.clear', [], () => { selection = []; selectionScope = 'exact'; });
  session('select.subtree', ['point:PointRef'], ref => {
    const entry = get(ref);
    selection = [...cache.values()].filter(e => inside(e.ref, entry.ref)).map(e => point(e.ref));
    selectionScope = 'follow';
  });
  session('select.box', ['rect:ScreenRect'], rect => {
    const { x0, y0, x1, y1 } = rect ?? {};
    assert([x0, y0, x1, y1].every(finite), 'E-RANGE', { slot: 'box' });
    selection = [...cache.values()].filter(e => {
      const [x, y] = project(e.p);
      return x >= Math.min(x0, x1) && x <= Math.max(x0, x1) && y >= Math.min(y0, y1) && y <= Math.max(y0, y1);
    }).map(e => point(e.ref));
    selectionScope = 'exact';
  });
  for (const name of Object.keys(display)) session(`display.${name}`, ['on:boolean'], on => {
    assert(typeof on === 'boolean', 'E-PRECOND', { need: 'boolean' });
    display[name] = on;
    if (!on) selection = selection.filter(ref => ref.t !== (name === 'rightAngle' ? 'marker' : 'guide'));
  });
  camera('view.toBase', ['point:PointRef'], ref => { view = base(get(ref)); });
  camera('view.toZero', ['line:BoneRef'], ref => {
    const entry = segment(ref);
    if (!entry.n.parent) return { info: 'I-NOOP-ROOT-SEGMENT' };
    view = zero(entry);
  });
  camera('view.orbit', ['delta:OrbitDelta'], d => {
    assert(finite(d?.dyaw) && finite(d?.dpitch), 'E-RANGE', { slot: 'orbit' });
    const [x, y] = view.frame;
    const yaw = v => rotate(v, y, d.dyaw);
    view = { ...view, mode: '3d', frame: view.frame.map(v => rotate(yaw(v), yaw(x), d.dpitch)) };
  });
  camera('view.pan', ['delta:PanDelta'], d => {
    assert(finite(d?.dx) && finite(d?.dy), 'E-RANGE', { slot: 'pan' });
    view = { ...view, center: onScreenPlane([viewport[0]/2 - d.dx, viewport[1]/2 - d.dy], view.center) };
  });
  camera('view.zoom', ['factor:PositiveNumber', 'at?:Pixel'], (factor, at = viewport.map(v => v/2)) => {
    assert(finite(factor) && factor > 0 && vector(at, 2), 'E-RANGE', { slot: 'zoom' });
    const next = { ...view, scale: clamp(view.scale * factor, .00001, 100000) };
    next.center = add(view.center, sub(onScreenPlane(at, view.center), onScreenPlane(at, view.center, next)));
    view = next;
  });
  camera('view.fit', [], () => {
    if (!cache.size) { view = front(); return; }
    const low = [Infinity, Infinity, Infinity], high = low.map(v => -v);
    const include=(p,circle)=>view.frame.forEach((axis,i)=>{
      const value=dot(p,axis);
      // Extrema of the projected sinusoid, including a circle seen edge-on.
      const extent=circle?circle.radius*Math.hypot(...circle.axes.map(v=>dot(v,axis))):0;
      low[i]=Math.min(low[i],value-extent);high[i]=Math.max(high[i],value+extent);
    });
    for(const e of cache.values())include(e.p);
    // Line and midpoint anchors lie in the convex hull of their endpoints.
    for(const c of curveGeometry().values())if(c.kind==='circle')include(c.center,c);
    const span = sub(high, low), scale = Math.min(...viewport.map((v, i) => .75 * v / (span[i] || EPS)));
    view = { ...view, center: world(view.frame, mul(add(low, high), .5)), scale: clamp(scale, .00001, 100000) };
  });
  actions.set('draw.connect', actions.get('muscle.add'));
  actions.set('edit.disconnect', actions.get('muscle.remove'));
  unsupported('rel.add merge.do merge.undo fix.set fix.clear edit.reparent edit.mirror edit.rotateCopy', 'constraint-or-structure-not-implemented');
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
    revision++;
    if (ratio!==1) view={...view,scale:camera.scale/ratio,center:mul(camera.center,ratio)};
  }
  bind('history.undo', 'history', [], 'null', () => restore(undo, redo));
  bind('history.redo', 'history', [], 'null', () => restore(redo, undo));

  function withConflict(document, error) {
    if (!['E-CONFLICT', 'E-CYCLE', 'E-SOLVE', 'E-LOCKED'].includes(error?.code) || error.params?.constraints) return error;
    return { code: error.code, params: describeConflict(document, error) };
  }
  function prepareModel(name, action, args) {
    const draft = structuredClone(model);
    let next = draft, prefer;
    try {
      const change = action.run(draft, ...args);
      next = change.document ?? draft;
      prefer=change.prefer;
      const angleReference=prefer?.angleReference;
      if (!change.reset && !change.solved && serialize(next)===serialize(model)) {
        if(angleReference) change.data.reference.value=angleReference.public.before;
        return {change,next:model,changed:false,solved:cache};
      }
      if(change.overlay)return {change,next,changed:true,solved:cache};
      // A commit must be reproducible from authored inputs, including after
      // undo, agent preview and reload. Never persist the evaluated witness.
      if(angleReference)evaluate(next,null,prefer);
      const solved=change.solved??evaluate(next);
      if(angleReference) {
        const actual=siblingAngle(...angleReference.lines.map(id=>solved.get(id).f[2]));
        change.data.reference.value=angleReference.sign===1?actual:supplement(actual);
      }
      const changed = serialize(next) !== serialize(model);
      return { change, next, changed, solved };
    } catch (error) {
      if(prefer?.angleReference && ['E-CONFLICT','E-SOLVE','E-LOCKED'].includes(error?.code))
        error={...error,code:prefer.conditionalAngle && error.code==='E-CONFLICT'?'E-SOLVE':error.code,
          params:{...error.params,reference:prefer.angleReference.public}};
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
  bind('line.info','query', ['line:LineRef'], 'LineInfo', refs=>{
    assert(Array.isArray(refs) && refs.length===2,'E-PRECOND',{need:'line'});
    const [a,b]=refs.map(get), bone=b.n.parent===a.n.id || a.n.parent===b.n.id;
    if (!bone) muscle(refs);
    const terms=pathBetween(id=>cache.get(id).n,[a.n.id,b.n.id]);
    return {kind:bone?'bone':'muscle',points:refs,vector:sub(b.p,a.p),length:norm(sub(b.p,a.p)),
      drivingConstraints:bone,expression:{operation:'sum-signed-bone-vectors',
        terms:terms.map(({id,sign})=>({line:segRef(cache.get(id)),sign}))}};
  });
  bind('model.graph','query', [], 'Graph', ()=>{
    const links=model.nodes.filter(n=>n.id).map(n=>({kind:'bone',ids:[n.parent,n.id]}));
    const cycles=(model.muscles??[]).map(ids=>{
      const terms=pathBetween(id=>cache.get(id).n,ids).map(({id,sign})=>({line:segRef(cache.get(id)),sign}));
      links.push({kind:'muscle',ids});
      return {points:ids.map(id=>cache.get(id).ref),vector:{operation:'sum-signed-bone-vectors',terms}};
    });
    // Valid documents have one rooted bone tree. Each added chord contributes
    // exactly one independent fundamental cycle, not one geometric constraint.
    return {vertices:cache.size,edges:links.length,components:cache.size?1:0,cycleRank:cycles.length,cycles,
      links:links.map(({kind,ids})=>({kind,points:ids.map(id=>cache.get(id).ref)}))};
  });
  bind('model.definition','query', [], 'Definition', ()=>definition().result);
  bind('model.constraints','query', [], 'Constraint[]', ()=>structuredClone(cache.compiled.equations));
  bind('model.normalForm','query', [], 'ConstraintNormalForm', ()=>constraintNormalForm(model,cache));
  bind('model.diagnostics','query', [], 'Diagnostics', ()=>{
    const program=cache.sphere?.program ?? sphereProgram(model);
    return {equationScope:'compiled-relations',equations:directionEquations(cache.compiled.document),system:cache.compiled.equations,definition:definition().result,
      normalForm:constraintNormalForm(model,cache),
      solver:{domain:program?'world-dot-products':'relative-frame',complete:false,
        unresolved:program?.unresolved ?? null, blocks:program?.blocks ?? null,
        elimination:program?.plan.map(({id,rows})=>({axis:id,references:rows.map(r=>r.base)})) ?? null},
      events:journal};
  });
  bind('model.preview', 'query', ['action:string', 'args...:unknown'], 'ModelPreview', (name, ...args) => {
    const action = actions.get(name);
    assert(action, 'E-NOTFOUND', { action: name });
    assert(action.type !== 'unsupported', 'E-UNSUPPORTED', { action: name, reason: action.reason });
    assert(action.type === 'model', 'E-PRECOND', { need: 'model-action', action: name });
    const { change, next, changed, solved } = prepareModel(name, action, args);
    const moved = [...solved.values()].flatMap(e => {
      const old = cache.get(e.n.id);
      return old && serialize(old.ref) === serialize(e.ref) && positionChanged(e.p,old.p) ? [{ref:e.ref, from:old.p, to:e.p}] : [];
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
      const previousContext = ['view','session'].includes(action.type) ? context() : null;
      let data, info, warning, effects = [action.type];
      if (action.type === 'model') {
        const { change, next, changed, solved } = prepareModel(name, action, args);
        ({ data, info, warning } = change);
        effects = [];
        if (changed || change.reset) {
          if (changed) { undo.push({next:model,ratio:1/(change.calibration ?? 1)}); redo.length = 0; }
          if (change.reset) { selection = []; selectionScope = 'exact'; view = front(); tool = 'draw'; }
          install(next, solved);
          revision++; calibration *= change.calibration ?? 1;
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
      if (previousContext !== null && previousContext !== context()) revision++;
      result = { ok: true, data: structuredClone(data ?? null), effects, ...(info ? { info } : {}),
        ...(warning ? { warning: structuredClone(warning) } : {}) };
    } catch (error) {
      if (!error?.code) console.error(error);
      result = failure(error, {action:name});
    }
    if (actions.get(name)?.type!=='query' || !result.ok) {
      // Retain actions and structured failures, not full successful model exports.
      let input; try { input=structuredClone(name==='file.open'?['<document>']:args); } catch { input=['<unserializable>']; }
      journal.push({sequence:++sequence,action:name,args:input,ok:result.ok,...(!result.ok?{code:result.code,params:structuredClone(result.params)}:{})});
      if (journal.length>64) journal.shift();
    }
    if (result.effects?.length) {
      const failures=notify(result.effects);
      if (failures.length) result.notifications=failures;
    }
    return result;
  }
  // The fork uses the same action/solver path and the observed screen context.
  // Only the fork is mutated until every step has succeeded.
  function agentDiagnostics(workbench, phase, source = 'isolated-sandbox') {
    const result = workbench.api.run('model.diagnostics');
    assert(result.ok, 'E-INTERNAL', { reason: 'agent-diagnostics' });
    return { ...result.data, source, phase };
  }
  const observations = new Map();
  function agentOptions(options, allowed) {
    assert(options && typeof options==='object' && !Array.isArray(options) &&
      Object.keys(options).every(key=>allowed.includes(key)) &&
      (options.detail===undefined || ['compact','full'].includes(options.detail)),
      'E-PRECOND',{need:'agent-options'});
    return options.detail==='full';
  }
  function definitionSummary(d) {
    const {scope,state,mobility,dof,issues,redundant,solution,placement}=d;
    const summarize=s=>s && {existence:s.existence,uniqueness:s.uniqueness};
    return {scope,state,mobility,dof,issues,redundant,solution:summarize(solution),
      placement:placement && {state:placement.state,mobility:placement.mobility,dof:placement.dof}};
  }
  function agentFailure(phase, code, params = {}, workbench, steps = [], full = false) {
    const live = !workbench, target = workbench ?? { api };
    return { ...failure({code,params}, {phase}), effects: [],
      data: { protocol: AGENT_PROTOCOL, phase, baseRevision: revision, currentRevision: revision,
        changed: false, committed: false, steps, ...(code === 'E-STALE' ? { retry: 'observe' } : {}),
        ...(full ? {document:target.api.run('file.save').data,snapshot:target.api.snapshot(),
          diagnostics:agentDiagnostics(target,phase,live?'live':'isolated-sandbox')} : {
          diagnostics:{source:live?'live':'isolated-sandbox',phase,solver:{complete:false},
            definition:definitionSummary(target.api.run('model.definition').data)}}) } };
  }
  function resolveAgentValue(value, outputs) {
    if (Array.isArray(value)) return value.map(item => resolveAgentValue(item, outputs));
    if (!value || typeof value !== 'object') return value;
    if (Object.hasOwn(value, '$from')) {
      assert(Object.keys(value).every(key => key === '$from' || key === 'path') &&
        (value.path === undefined || Array.isArray(value.path)), 'E-PRECOND', { need: 'agent-result-reference' });
      const index = value.$from === 'last' ? outputs.length - 1 : value.$from;
      assert(Number.isInteger(index) && index >= 0 && index < outputs.length, 'E-PRECOND',
        { need: 'previous-agent-result', result: value.$from });
      let result = outputs[index];
      for (const key of value.path ?? []) {
        assert((typeof key === 'string' || Number.isInteger(key)) && result != null &&
          Object.hasOwn(Object(result), key), 'E-PRECOND',
          { need: 'agent-result-path', result: value.$from, path: value.path });
        result = result[key];
      }
      return structuredClone(result);
    }
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, resolveAgentValue(item, outputs)]));
  }
  function prepareAgent(steps, phase, full) {
    assert(Array.isArray(steps), 'E-PRECOND', { need: 'agent-steps' });
    const fork = createWorkbench({ model, view, viewport, tool, selection, selectionScope, display, settings });
    const outputs = [], results = [];
    for (const [index, step] of steps.entries()) {
      let result;
      try {
        assert(step && typeof step === 'object' && !Array.isArray(step) &&
          Object.keys(step).every(key=>key==='action' || key==='args') &&
          typeof step.action === 'string' && Array.isArray(step.args ?? []), 'E-PRECOND', { need: 'agent-step' });
        const action = actions.get(step.action);
        assert(action, 'E-NOTFOUND', { action: step.action });
        assert(action.type !== 'unsupported', 'E-UNSUPPORTED', { action: step.action, reason: action.reason });
        assert(action.batchable,
          'E-PRECOND', { need: 'agent-model-action', action: step.action });
        const args = (step.args ?? []).map(value => resolveAgentValue(value, outputs));
        assert(args.length >= action.inputs.filter(input=>!input.optional).length && args.length <= action.inputs.length,
          'E-PRECOND', {need:'action-arguments',action:step.action,inputs:action.inputs,received:args.length});
        result = fork.api.run(step.action, ...args);
      } catch (error) { result = failure(error); }
      results.push({ index, action: step?.action ?? null, ...result });
      if (!result.ok) return { result: agentFailure(phase, result.code,
        { ...result.params, failedAt: index }, fork, results, full) };
      outputs.push(result.data);
    }
    const prepared = fork.checkpoint();
    return { ...prepared, result: { ok: true, effects: [], data: {
      protocol: AGENT_PROTOCOL, phase, baseRevision: revision, changed: serialize(prepared.model) !== serialize(model),
      committed: false, steps: results, changes: structuredClone({
        added: [...prepared.cache.values()].filter(e=>!index.has(serialize(e.ref.path))).map(e=>e.ref),
        removed: [...cache.values()].filter(e=>!prepared.cache.has(e.n.id)).map(e=>e.ref),
        moved: [...prepared.cache.values()].flatMap(e=>{
          const old=index.get(serialize(e.ref.path));
          return old && positionChanged(e.p,old.p) ? [{ref:e.ref,from:old.p,to:e.p}] : [];
        })}), definition:definitionSummary(fork.api.run('model.definition').data),
      ...(full && phase==='preview' ? {document:fork.api.run('file.save').data,snapshot:fork.api.snapshot(),
        diagnostics:agentDiagnostics(fork,phase)} : {}) } } };
  }
  function compactState(refs) {
    const chosen=refs && new Set(refs.map(ref=>serialize(ref.path)));
    const selected=new Set([...cache.values()].filter(e=>!chosen || chosen.has(serialize(e.ref.path))).map(e=>e.n.id));
    const included=new Set(selected);
    const line=id=>id ? [cache.get(cache.get(id).n.parent).ref,cache.get(id).ref] : {t:'embedding-axis',axis:'z'};
    // Project the SAME compiled equations; no separate AI constraint compiler.
    const projectEquation=value=>Array.isArray(value) ? value.map(projectEquation) :
      value && typeof value==='object' ? Object.fromEntries(Object.entries(value).map(([key,v])=>
        [key,key==='line'?line(v):key==='lines'?v.map(line):key==='points'?v.map(id=>cache.get(id).ref):key==='parent'?cache.get(v).ref:projectEquation(v)])) : value;
    const idsOf=value=>Array.isArray(value) ? value.flatMap(idsOf) : value && typeof value==='object' ?
      Object.entries(value).flatMap(([key,v])=>key==='line'?[v]:key==='lines'||key==='points'?v:idsOf(v)) : [];
    const constraints=cache.compiled.equations.filter(row=>!chosen || idsOf(row).some(id=>selected.has(id)));
    const muscles=(model.muscles??[]).filter(ids=>!chosen || ids.some(id=>selected.has(id)));
    const affected=new Set(), curves=(model.curves??[]).filter(c=>{
      const keep=!chosen || anchorsOf(c).some(a=>anchorIds(a).some(id=>selected.has(id)) || affected.has(a?.mid));if(keep)affected.add(c.id);return keep;
    }).map(c=>c.kind==='circle'?{id:c.id,kind:c.kind,center:publicAnchor(c.center),normal:segRef(cache.get(c.axis)),radius:c.radius}:{id:c.id,kind:c.kind,ends:c.ends.map(publicAnchor)});
    for(const id of [...constraints.flatMap(idsOf),...muscles.flat()]) included.add(id);
    for(const id of [...included]) if(id) included.add(cache.get(id).n.parent);
    const {result,poses}=definition();
    const geometry=curveGeometry();
    const midpoints=(model.midpoints??[]).filter(e=>!chosen || (Array.isArray(e)?e.some(id=>selected.has(id) || selected.has(cache.get(id).n.parent)):affected.has(e))).map(e=>midpointFeature(e,geometry));
    return {...(midpoints.length?{midpoints}:{}),points:[...cache.values()].filter(e=>included.has(e.n.id)).map(e=>({ref:e.ref,label:e.n.label,
        parent:e.n.parent===null?null:cache.get(e.n.parent).ref,position:e.p,
        fixed:poses.get(e.n.id).fixed || result.mobility==='full',worldFixed:poses.get(e.n.id).fixed})),
      ...(curves.length?{curves}:{}),constraints:constraints.map(projectEquation),muscles:muscles.map(ids=>({refs:ids.map(id=>cache.get(id).ref)})),
      definition:definitionSummary(result),coordinates:coordinates(),solver:{complete:false},
      missing:refs?.filter(ref=>!index.has(serialize(ref.path))) ?? [],
      context:{view:{...view,target:cache.get(view.target)?.ref ?? null},viewport,selection,tool}};
  }
  function observationDelta(before,after) {
    const diff=(old,now,key)=>{
      const a=new Map(old.map(v=>[key(v),v])), b=new Map(now.map(v=>[key(v),v]));
      return {upsert:now.filter(v=>serialize(a.get(key(v)))!==serialize(v)),
        remove:old.filter(v=>!b.has(key(v)))};
    };
    const points=diff(before.points,after.points,p=>serialize(p.ref.path));
    points.remove=points.remove.map(p=>p.ref);
    return {points,constraints:diff(before.constraints,after.constraints,serialize),
      ...(before.midpoints || after.midpoints?{midpoints:diff(before.midpoints??[],after.midpoints??[],v=>serialize(v.mid))}:{}),
      ...(before.curves || after.curves?{curves:diff(before.curves??[],after.curves??[],c=>c.id)}:{}),
      muscles:diff(before.muscles,after.muscles,serialize),
      ...Object.fromEntries(['definition','coordinates','solver','missing','context']
        .filter(key=>serialize(before[key])!==serialize(after[key])).map(key=>[key,after[key]]))};
  }
  function agentInspect(options = {}) {
    try {
      const full=agentOptions(options,['detail','refs','since']);
      assert(!full || (options.refs===undefined && options.since===undefined),'E-PRECOND',{need:'compact-scope-or-delta'});
      if(full) {
        const snap=snapshot(), diagnostics=actions.get('model.diagnostics').run();
        return structuredClone({protocol:AGENT_PROTOCOL,revision,phase:'observe',mode:'full',capabilities:api.actions(),
          state:{...snap,graph:actions.get('model.graph').run(),constraints:diagnostics.system,
            normalForm:diagnostics.normalForm,solver:diagnostics.solver,events:diagnostics.events}});
      }
      let refs=options.refs;
      assert(refs===undefined || (Array.isArray(refs) && refs.every(ref=>ref && Array.isArray(ref.path) &&
        Object.keys(ref).every(key=>key==='path') && ref.path.every(part=>typeof part==='string'))),
        'E-PRECOND',{need:'point-refs'});
      assert(options.since===undefined || (Number.isInteger(options.since) && options.since>=0),
        'E-PRECOND',{need:'observed-revision'});
      if(refs) refs=[...new Set(refs.map(ref=>serialize(ref.path)))].sort().map(path=>({path:JSON.parse(path)}));
      const scope=refs===undefined ? '*' : serialize(refs);
      const key=serialize([revision,scope]), previous=observations.get(serialize([options.since,scope]));
      const current=observations.get(key) ?? structuredClone(compactState(refs));
      observations.delete(key); observations.set(key,current);
      while(observations.size>8) observations.delete(observations.keys().next().value);
      const base={protocol:AGENT_PROTOCOL,revision,phase:'observe'};
      if(previous && options.since===revision) return {...base,mode:'unchanged'};
      return structuredClone(previous ? {...base,mode:'delta',baseRevision:options.since,delta:observationDelta(previous,current)} :
        {...base,mode:'snapshot',...(options.since!==undefined?{reset:'baseline-unavailable'}:{}),state:current});
    } catch(error) { return failure(error,{phase:'observe'}); }
  }
  function agentPreview(steps, options = {}) {
    let full=false;
    try { full=agentOptions(options,['detail']); return prepareAgent(steps,'preview',full).result; }
    catch(error) { return agentFailure('preview',error.code ?? 'E-INTERNAL',error.params ?? {},undefined,[],full); }
  }
  function agentApply(steps, options = {}) {
    let prepared, full=false;
    try {
      full=agentOptions(options,['ifRevision','detail']);
      if (options.ifRevision !== undefined) assert(options.ifRevision === revision, 'E-STALE',
        { expected: revision, received: options.ifRevision });
      prepared = prepareAgent(steps, 'apply', full);
    } catch (error) { return agentFailure('apply', error.code ?? 'E-INTERNAL', error.params ?? {},undefined,[],full); }
    const { result } = prepared;
    if (!result.ok) return result;
    const changed = result.data.changed;
    if (changed) {
      undo.push({ next: model, ratio: 1 / prepared.calibration }); redo.length = 0;
      install(prepared.model, prepared.cache); view = prepared.view; revision++;
    }
    journal.push({ sequence: ++sequence, action: 'agent.apply', args: [{ count: steps.length }], ok: true });
    if (journal.length > 64) journal.shift();
    const response = { ok: true, effects: changed ? ['model', 'cache'] : [], data: {
      ...result.data, phase:'commit', revision, changed, committed:true,
      ...(full ? {document:actions.get('file.save').run(),snapshot:snapshot(),diagnostics:agentDiagnostics({api},'commit','live-commit')} : {}) } };
    if (changed) {
      const failures=notify(response.effects);
      if (failures.length) response.notifications=failures;
    }
    return response;
  }
  function agentDescribe(options = {}) {
    try {
      assert(options && typeof options==='object' && !Array.isArray(options) &&
        Object.keys(options).every(key=>['actions','detail'].includes(key)) &&
        (options.detail===undefined || ['index','full'].includes(options.detail)) && (options.actions===undefined ||
        (Array.isArray(options.actions) && Array.from(options.actions).every(name=>typeof name==='string' && actions.has(name)))),
        'E-PRECOND',{need:'registered-action-names'});
      const description={
        protocol: AGENT_PROTOCOL, workflow: ['describe','inspect','preview','apply','inspect'],
        revision: 'Opaque token covering model, history, view, viewport, selection, tool, settings and display. Read; never predict.',
        units: {angle:'radian',position:'model-unit',screen:'CSS-pixel, canvas top-left'},
        transaction: {steps:'[{action,args}]',reference:'{$from: previous step index | "last", path?: [own keys]}',
          options:'{ifRevision: observed.revision, detail?:"compact"|"full"}',atomic:true,undo:'one point per changed batch',tool:'bone drawing independent of UI tool',
          feedback:'Compact by default: steps + changes + definition; detail:full adds document/snapshot/diagnostics',
          observation:'inspect({refs?,since?}); snapshot | delta | unchanged; keep the same refs scope; reset means replace cached state',
          retrieval:'describe once; filter actions by exact names; retrieve live geometry by refs, never from historical vectors',
          failure:'Live unchanged; diagnostics.source identifies last valid isolated/live facts. Full state only on detail:full, never the rejected candidate.'},
        types: {
          PointRef:'{path: string[]}; origin: {path:[]}; use returned paths, not display labels or IDs',
          BoneRef:'[parent PointRef, child PointRef]; existing directed bone only',
          CurveId:'positive integer identifier of a construction curve',MuscleAnchor:'PointRef | {mid:LineRef | CurveId}; midpoint only on open straight muscles',MuscleLinkResult:'MuscleResult | CurveId',
          LineRef:'[PointRef, PointRef]; existing bone or muscle (query only for muscles)',
          AngleRef:'BoneRef | {t:"guide",ref:PointRef}; guide must be visible in current base view',
          Position:'[finite x, finite y, finite z] in the same embedding as points.position; not root-chart coordinates',Pixel:'[finite x, finite y]',
          ScreenPoint:'{at:Pixel}; plane through parent, parallel to screen',ScreenStroke:'{from:Pixel,at:Pixel}; first bone on empty model',
          PointRefs:'PointRef[]; non-empty',Selectable:'{t:"point"|"guide",ref:PointRef} | {t:"segment",ref:BoneRef} | {t:"muscle",ref:LineRef} | {t:"curve",id:CurveId} | {t:"support",mid:LineRef,parent:PointRef} | {t:"marker",id:string}',
          Length:'finite number >= 1e-12',Radians:'finite radians; two-line included angle 0..PI; zero/dihedral wraps modulo 2PI',
          DrawPlane:'"screen" (default) | "base" | "zero"; explicit base/zero require endpoint on that plane',
          ParallelSide:'"same" | "opposite"; explicit choice required',Slot:'"r" (length) | "a" (parent direction) | "b" (zero angle)',
          TranslationResult:'{targets:PointRef[],delta:Position}',TranslateScope:'"exact" (default) | "subtree"',
          MoveScope:'"exact" | "follow" | "subtree"; translate defaults exact; move defaults follow for one root, otherwise exact',
          RigidMoveOptions:'{objective:"sum-squared-displacement"}; explicit opt-in; only certified unrestricted rigid rotation fibre',
          MoveOptions:'{scope?:MoveScope,anchor?:PointRef}; anchor must be in targets',Tool:'"bone" | "muscle" | "select"; "draw" is bone alias',
          ScreenRect:'{x0:number,y0:number,x1:number,y1:number}',OrbitDelta:'{dyaw:Radians,dpitch:Radians}',PanDelta:'{dx:number,dy:number}',
          PositiveNumber:'finite number > 0',Label:'non-empty sibling-unique string, trimmed; cannot rename origin',
          SettingsPatch:'{keys?:partial snapshot.settings.keys,hit?:partial snapshot.settings.hit}',
          Coordinates:'{positionSpace:embedding,root:{status,frame,zeroLine?,source?}}; derived root chart, not a replacement solver root',
          Frame:'[Position,Position,Position]; column vectors',Document:'Poge3D.skeleton/5 JSON document from file.save; /1 through /4 accepted on import',
          DimensionResult:'{ref:BoneRef,slot:Slot}',AngleResult:'{kind:string}',RemovedAngleResult:'{lines:AngleRef[]}',
          MuscleResult:'{points:PointRef[]}',DistanceResult:'{points:PointRef[],value:Length}',
          BoneAngle:'[BoneRef,BoneRef]; bone pair defining a fold, sibling or space angle',
          BoneAngles:'BoneAngle[]; at least two distinct pairs; a bone may appear in multiple pairs',
          AngleEqualityResult:'{terms:[{lines:BoneRef[],sign:1|-1}],reference?:{lines:BoneAngle,before:Radians,value:Radians}}; reference is a placement preference; before is the old angle, value the final angle',
          AngleInfo:'{kind:string,value:Radians,constrained:boolean}',ModelPreview:'{data,changed,moved,nodeCount,definition,warning?}',
          Definition:'snapshot.definition; relative-structure separate from placement; dof:null is not zero',
          Graph:'model.graph; bone tree + muscle chords, cycleRank is not rigidity',
          RigidMoveResult:'{point,position,certificate}; analytic lower bound on the explicitly certified rotation fibre',
          ConstraintNormalForm:'model.normalForm; exact finite-coefficient affine Gram row space plus explicit residual/realization obligations, not universal equivalence',
          Constraint:'typed original relation, not temporary evaluated angle',Diagnostics:'model.diagnostics; system/equations/solver/events',
          LineInfo:'{kind:"bone"|"muscle",points:PointRef[],vector:Position,length:number,drivingConstraints:boolean,expression:{operation:"sum-signed-bone-vectors",terms:{line:BoneRef,sign:1|-1}[]}}; measured length may be zero; drivingConstraints means direct BoneRef action support, not absence of endpoint relations'
        }, actions: api.actions()
      };
      if(options.actions) description.actions=Object.fromEntries(options.actions.map(name=>[name,description.actions[name]]));
      if(options.detail==='index') return {
        protocol:AGENT_PROTOCOL,workflow:description.workflow,
        discovery:'Catalog only; call describe({actions:[exact names]}) for signatures, units and rules. Cache per loaded page.',
        actions:Object.fromEntries(Object.entries(description.actions).map(([name,{type,batchable,reason}])=>
          [name,{type,batchable,...(reason?{reason}:{})}]))
      };
      if(options.actions) {
        // Descriptive type names are resolved from the same dictionary, never a
        // second capability/dependency table. Scan each reachable definition once.
        const needed=new Set(),include=text=>{
          for(const name of text?.match(/\b[A-Z][A-Za-z0-9]*\b/g)??[]) if(Object.hasOwn(description.types,name) && !needed.has(name)) {
            needed.add(name);include(description.types[name]);
          }
        };
        for(const action of Object.values(description.actions)) {
          for(const input of action.inputs??[]) include(input.type);
          include(action.output);
        }
        description.types=Object.fromEntries(Object.entries(description.types).filter(([name])=>needed.has(name)));
      }
      return description;
    } catch(error) { return failure(error,{phase:'describe'}); }
  }
  const agent=Object.freeze({describe:agentDescribe,inspect:agentInspect,preview:agentPreview,apply:agentApply});

  function snapshot() {
    const {result,poses}=definition();
    const relations=[], owned=new Map();
    const angleRelation=(lines,value,worldAngle,kind)=>{
      const type=pole(worldAngle)?'parallel':worldAngle===PI/2?'perpendicular':'angle';
      relations.push({kind,type,lines,value,...(type==='parallel'?{side:worldAngle===0?'same':'opposite'}:{}),
        remove:{action:'dim.removeAngle',args:lines}});
    };
    for (const e of cache.values()) if (e.n.parent && e.n.a.kind==='dim')
      angleRelation([segRef(cache.get(e.n.parent)),segRef(e)],supplement(e.values[1]),e.values[1],'fold');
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
    const distances=(model.distances??[]).map(r=>({points:r.points.map(id=>cache.get(id).ref),value:r.value,
      path:pathBetween(id=>cache.get(id).n,r.points).map(({id,sign})=>({line:segRef(cache.get(id)),sign})),
      remove:{action:'dim.removeDistance',args:r.points.map(id=>cache.get(id).ref)}}));
    const angleEqualities=(model.equalAngles??[]).map(g=>({terms:g.terms.map(t=>{
      const lines=t.lines.map(id=>segRef(cache.get(id)));
      return {lines,sign:t.sign,remove:{action:'rel.detachAngle',args:lines}};
    }),...(g.zero?{zero:true}:{})}));
    const geometry=curveGeometry();
    return structuredClone({ points, relations, muscles, curves:[...geometry.values()],midpoints:(model.midpoints??[]).map(e=>midpointFeature(e,geometry)), distances, angleEqualities, coordinates:coordinates(), definition:result, baseLength: cache.get(1)?.n.r.kind === 'dim' ? cache.get(1).n.r.value : null,
      view: { ...view, target: cache.get(view.target)?.ref ?? null }, display, selection, selectionScope, tool, settings,
      history: { undo: undo.length, redo: redo.length }, viewport });
  }
  const api = Object.freeze({ run, snapshot, actions: () => structuredClone(Object.fromEntries(
    [...actions].map(([name, {type, reason, batchable, inputs, output}]) => [name,
      {type,batchable:!!batchable,...(reason ? {reason} : {inputs,output})}]))), agent });
  return { api, subscribe: listener => listeners.add(listener), resize: size => {
    assert(vector(size,2) && size.every(v=>v>0),'E-RANGE',{slot:'viewport'});
    if (serialize(size)!==serialize(viewport)) { viewport=[...size]; revision++; }
  }, project,
    checkpoint: () => ({ model, cache, view, calibration }) };
}
