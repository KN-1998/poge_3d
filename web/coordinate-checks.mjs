import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,O,geometry} from './test-support.mjs';

// Read public Cartesian results independently of the solver's freedom report.
const dot=(a,b)=>a.reduce((sum,x,i)=>sum+x*b[i],0);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const unit=v=>v.map(x=>x/Math.hypot(...v));
const close=(a,b)=>assert.ok(Math.abs(a-b)<2e-12,`${a} != ${b}`);
const frame=f=>{
  const chart=f.ok('model.coordinates');assert.equal(chart.root.status,'ready');
  const basis=chart.root.frame;
  for(let i=0;i<3;i++)for(let j=0;j<3;j++)close(dot(basis[i],basis[j]),Number(i===j));
  close(dot(cross(basis[0],basis[1]),basis[2]),1);
  assert.deepEqual(f.ok('model.rootFrame'),basis);
  assert.deepEqual(f.api.snapshot().coordinates,chart);
  assert.deepEqual(f.api.agent.inspect().state.coordinates,chart);
  return chart.root;
};
const two=(u,v)=>{const f=fixture(),a=f.ok('draw.start',u),b=f.ok('draw.extend',O,v);return {f,a,b};};

test('[coordinates/resolution] distinguish a resolvable narrow plane from an absent plane',()=>{
  for(const y of [1e-8,1e-10,1e-12,1e-13,-1e-12]) {
    const {f,a,b}=two([1,0,0],[2,y,0]),root=frame(f);
    assert.deepEqual(root.source,[a,b]);assert.equal(root.conditioning,'sensitive');
    assert.deepEqual(root.frame[0],[1,0,0]);assert.deepEqual(root.frame[2],[0,0,Math.sign(y)]);
    // The actual nonzero coordinate must not have been snapped away.
    const position=f.api.snapshot().points.find(p=>JSON.stringify(p.ref)===JSON.stringify(b)).position;
    assert.equal(Math.sign(position[1]),Math.sign(y));
    // Azimuth wrapping near 2pi has binary64 absolute, not relative, accuracy.
    assert.ok(Math.abs(position[1]-y)<16*Number.EPSILON);geometry(f.api);
  }
});

test('[coordinates/unknown] unresolved evaluation is not degeneracy and cannot be bypassed by a later plane',()=>{
  const {f,a,b}=two([1,0,0],[2,1e-16,0]);
  const before=f.ok('file.save'),revision=f.api.agent.inspect().revision;
  let root=f.ok('model.coordinates').root;
  assert.equal(root.reason,'plane-below-evaluation-resolution');assert.equal(root.frame,null);
  assert.deepEqual(root.source,[a,b]);assert.ok(root.resolution>0);
  const rejected=f.api.run('model.rootFrame');assert.equal(rejected.code,'E-SOLVE');
  assert.equal(rejected.params.reason,root.reason);assert.deepEqual(rejected.params.source,[a,b]);
  assert.equal(f.ok('file.save'),before);assert.equal(f.api.agent.inspect().revision,revision);
  const c=f.ok('draw.extend',O,[0,1,0]);root=f.ok('model.coordinates').root;
  assert.equal(root.status,'undetermined');assert.deepEqual(root.source,[a,b]);
  f.ok('edit.delete',{t:'point',ref:b});assert.deepEqual(frame(f).source,[a,c]);
  f.ok('history.undo');assert.equal(f.ok('model.coordinates').root.reason,'plane-below-evaluation-resolution');
  f.ok('history.redo');assert.deepEqual(frame(f).source,[a,c]);
});

test('[coordinates/collinear] literal parallel and opposite strokes do not invent a plane',()=>{
  for(const endpoints of [[[1,0,0],[2,0,0]],[[1,0,0],[-2,0,0]],[[0,0,1],[0,0,-2]],[[0,1,0],[0,-2,0]]]) {
    const {f}=two(...endpoints),root=f.ok('model.coordinates').root;
    assert.equal(root.reason,'no-noncollinear-bones');assert.equal(root.frame,null);
    assert.equal(f.api.run('model.rootFrame').code,'E-DEGENERATE');
  }
});

test('[coordinates/identities] exact cardinal constructions are shared by angles, Cartesian frames and equations',()=>{
  const f=fixture(),a=f.ok('draw.start',[0,3,0]),b=f.ok('draw.extend',a,[0,5,0]),c=f.ok('draw.extend',b,[2,5,0]);
  assert.deepEqual(f.api.snapshot().points.map(p=>p.position),[[0,0,0],[0,3,0],[0,5,0],[2,5,0]]);
  assert.deepEqual(frame(f).source,[a,c]);
  f.ok('dim.setAngle',[O,a],[a,b],Math.PI); // mother/child annotation is supplementary
  f.ok('dim.setLength',[O,a],3);f.ok('dim.setLength',[a,b],2);geometry(f.api);
  assert.deepEqual(frame(f).source,[a,c]);
});

// Second round uses unrelated source orientations, graph relations, scales and
// transactions. Passing the initial tiny-angle reproduction is not sufficient.
test('[coordinates/round2-explicit-poles] transitive parallel relations preserve the first natural source',()=>{
  const {f,a,b}=two([1,2,3],[2,-1,1]),c=f.ok('draw.extend',O,[-1,2,0]);
  const d=f.ok('draw.extend',O,[0,1,0]);
  f.ok('rel.parallel',[O,a],[O,b],'same');f.ok('rel.parallel',[O,b],[O,c],'opposite');
  assert.deepEqual(frame(f).source,[a,d]);
  const saved=f.ok('file.save');f.ok('file.open',saved);assert.deepEqual(frame(f).source,[a,d]);
  geometry(f.api);
});

test('[coordinates/round2-rotation-scale] a regular frame follows the geometry, not global axes or length units',()=>{
  for(const scale of [1e-5,1,1e5])for(const [u,v] of [ [[1,2,3],[-2,1,0]], [[-3,1,2],[0,-2,1]] ]) {
    const {f,a,b}=two(u.map(x=>x*scale),v.map(x=>x*scale)),root=frame(f);
    const x=unit(u),z=unit(cross(u,v));
    root.frame[0].forEach((value,i)=>close(value,x[i]));root.frame[2].forEach((value,i)=>close(value,z[i]));
    assert.equal(root.conditioning,'regular');assert.deepEqual(root.source,[a,b]);
  }
});

test('[coordinates/round2-lifecycle] source survives load/undo/redo and read responses do not own cached arrays',()=>{
  const {f,a,b}=two([1,0,0],[2,1e-13,0]),saved=f.ok('file.save'),expected=frame(f);
  const copy=f.ok('model.coordinates');copy.root.frame[0][0]=99;copy.root.source[0].path.push('wrong');
  assert.deepEqual(frame(f),expected);
  f.ok('file.open',saved);assert.deepEqual(frame(f),expected);
  f.ok('edit.delete',{t:'point',ref:a});assert.equal(f.ok('model.coordinates').root.status,'undetermined');
  f.ok('history.undo');assert.deepEqual(frame(f),expected);
  f.ok('history.redo');assert.equal(f.ok('model.coordinates').root.status,'undetermined');
  f.ok('history.undo');assert.deepEqual(frame(f).source,[a,b]);
});

test('[coordinates/round2-agent] isolated preview, commit and delta expose the same unresolved source honestly',()=>{
  const f=fixture(),A=f.api.agent,description=A.describe();assert.ok(description.actions['model.coordinates']);
  const old=A.inspect(),steps=[{action:'draw.start',args:[[1,0,0]]},{action:'draw.extend',args:[O,[2,1e-16,0]]}];
  const planned=A.preview(steps,{detail:'full'});assert.equal(planned.ok,true);
  assert.equal(planned.data.snapshot.coordinates.root.reason,'plane-below-evaluation-resolution');
  assert.deepEqual(A.inspect().state,old.state,'preview cannot change the live root');
  const committed=A.apply(steps,{ifRevision:old.revision});assert.equal(committed.ok,true);
  const after=A.inspect({since:old.revision});assert.equal(after.mode,'delta');
  assert.deepEqual(after.delta.coordinates,planned.data.snapshot.coordinates);
  assert.equal(A.inspect({since:after.revision}).mode,'unchanged');
  assert.equal(A.inspect().state.solver.complete,false);geometry(f.api);
});
test('[coordinates/round2-no-snapping] literal right angles share zero but adjacent angles retain nonzero relations',()=>{
  for(const label of [Math.PI/2,Math.PI/2-1e-13,Math.PI/2+1e-13]) {
    const f=fixture(),a=f.ok('draw.start',[1,0,0]),b=f.ok('draw.extend',a,[1,1,0]);
    f.ok('dim.setAngle',[O,a],[a,b],label);
    const saved=JSON.parse(f.ok('file.save')),polar=saved.nodes[2].a.value;
    assert.equal(polar,Math.PI-label);
    const actual=f.api.snapshot().points[2].frame[2][0],normal=f.ok('model.normalForm');
    if(label===Math.PI/2) {
      assert.equal(actual,0);assert.ok(normal.affine.rows.some(r=>r.value==='0'));
    } else {
      assert.notEqual(actual,0);assert.equal(Math.sign(actual),Math.sign(label-Math.PI/2));
      assert.ok(normal.residuals.some(r=>r.kind==='angle-product' && r.value===polar));
    }
  }
});
