// Requirement gate, not a safety test that treats unsupported output as success.
// Run: node web/completeness-audit.mjs. Nonzero means the requested complete
// rigidity/admission capability has NOT been delivered. Uses public actions only.
import assert from 'node:assert/strict';
import {fixture,O,geometry,near,dot,sub} from './test-support.mjs';

const results=[];
function check(name,body) {
  try {body();results.push({name,ok:true});console.log(`PASS ${name}`);}
  catch(error) {results.push({name,ok:false});console.log(`FAIL ${name}\n  ${error.message}`);}
}
function full(f) {
  const d=f.ok('model.definition');
  assert.equal(d.dof,0,`expected relative dof=0, received ${JSON.stringify({dof:d.dof,issues:d.issues})}`);
  assert.equal(d.mobility,'full');
  assert.ok(f.api.snapshot().points.filter(p=>p.parent).every(p=>p.fixed),'every bone must be marked fully constrained');
}

// Positive control: all six distances of this integer-coordinate tetrahedron.
check('control / tetrahedron with integer lengths',()=>{
  const f=fixture(),refs=[[44,0,0],[0,117,0],[0,0,240]].map((p,i)=>f.ok(i?'draw.extend':'draw.start',...(i?[O,p]:[p])));
  for(const [i,r] of refs.entries()) f.ok('dim.setLength',[O,r],[44,117,240][i]);
  for(const [i,j,value] of [[0,1,125],[0,2,244],[1,2,267]]) f.ok('dim.setDistance',refs[i],refs[j],value);
  full(f);
});

// Negative control: the SAME four unit side lengths admit different diagonal
// lengths in a continuous rhombus family. A blanket "full" patch must fail here.
check('control / flexible quadrilateral has noncongruent valid witnesses',()=>{
  const diagonals=[];
  for(const [cos,sin] of [[0,1],[.6,.8]]) {
    const f=fixture(),a=f.ok('draw.start',[1,0,0]),b=f.ok('draw.extend',a,[1+cos,sin,0]),c=f.ok('draw.extend',b,[cos,sin,0]);
    for(const line of [[O,a],[a,b],[b,c]]) f.ok('dim.setLength',line,1);
    f.ok('dim.setDistance',O,c,1);
    const d=f.ok('model.definition'),points=f.api.snapshot().points;
    assert.notEqual(d.dof,0);assert.notEqual(d.mobility,'full');
    assert.ok(points.some(p=>p.parent && !p.fixed),'a flexible assembly must not be entirely black');
    diagonals.push(Math.hypot(...points.find(p=>JSON.stringify(p.ref)===JSON.stringify(b)).position));
  }
  assert.ok(Math.abs(diagonals[0]-diagonals[1])>.3,'the unmarked diagonal really changes');
});

// Triangle inequality equality is a proof of rigidity even though the linear
// infinitesimal equations at this collinear configuration permit transverse motion.
// The second round changes both path size and individual lengths.
for(const lengths of [[1,1,1],[1,2,3,4]]) check(`required / straight closed path ${lengths.join('+')}`,()=>{
  const f=fixture();let parent=O,x=0;
  for(const length of lengths) {
    x+=length;
    const tip=f.ok(parent===O?'draw.start':'draw.extend',...(parent===O?[[x,0,0]]:[parent,[x,0,0]]));
    f.ok('dim.setLength',[parent,tip],length);parent=tip;
  }
  f.ok('dim.setDistance',O,parent,x);full(f);
});

// Convex triangulated octahedron. All twelve edge lengths are integers:
// 44^2+117^2=125^2, 44^2+240^2=244^2, 117^2+240^2=267^2.
// Its local rigidity has an elementary distance/orthogonality proof in the
// accompanying audit document, independent of the production compiler.
// Second round changes the spanning tree without changing geometric constraints.
for(const parentOfA of ['b','d']) check(`required / convex octahedron, A attached to ${parentOfA}`,()=>{
  const f=fixture(),positions={b:[-44,117,0],c:[-44,-117,0],d:[-44,0,240],e:[-44,0,-240],a:[-88,0,0]},refs={o:O};
  for(const [i,k] of ['b','c','d','e'].entries()) refs[k]=f.ok(i?'draw.extend':'draw.start',...(i?[O,positions[k]]:[positions[k]]));
  refs.a=f.ok('draw.extend',refs[parentOfA],positions.a);
  const edges=[['o','b',125],['o','c',125],['o','d',244],['o','e',244],
    ['a','b',125],['a','c',125],['a','d',244],['a','e',244],
    ['b','d',267],['b','e',267],['c','d',267],['c','e',267]];
  for(const [u,v,len] of edges) {
    if(u==='o' || u==='a' && v===parentOfA) f.ok('dim.setLength',u==='o'?[refs[u],refs[v]]:[refs[v],refs[u]],len);
    else f.ok('dim.setDistance',refs[u],refs[v],len);
  }
  full(f);
});

// Feasibility is witnessed BEFORE the request, directly from Cartesian positions
// and the parent frame. The requested clock already holds; rejection is not an
// acceptable proof that the candidate is inconsistent. Its intrinsic shape is
// independently fixed by three orthogonal unit directions and an opposite ray.
check('required / a satisfied second moving-frame clock on a rigid shape',()=>{
  const f=fixture(),a=f.ok('draw.start',[1,0,0]),b=f.ok('draw.extend',a,[1,1,0]),
    c=f.ok('draw.extend',O,[0,0,1]),d=f.ok('draw.extend',c,[0,-1,1]);
  const la=[O,a],lb=[a,b],lc=[O,c],ld=[c,d];
  for(const line of [la,lb,lc,ld]) f.ok('dim.setLength',line,1);
  f.ok('rel.perpendicular',la,lb);f.ok('rel.perpendicular',la,lc);
  f.ok('rel.perpendicular',lb,lc);f.ok('rel.parallel',lb,ld,'opposite');
  f.ok('dim.setDihedral',lb,Math.PI/2);full(f);
  const points=f.api.snapshot().points,point=r=>points.find(p=>JSON.stringify(p.ref)===JSON.stringify(r));
  const v=sub(point(d).position,point(c).position),x=dot(v,point(c).frame[0]),y=dot(v,point(c).frame[1]);
  near(x,0,'requested meridian cosine');near(y,-1,'requested meridian sine');
  const before=f.ok('file.save'),snapshot=f.api.snapshot(),r=f.api.run('dim.setDihedral',ld,3*Math.PI/2);
  geometry(f.api);
  if(!r.ok) {assert.equal(f.ok('file.save'),before);assert.deepEqual(f.api.snapshot(),snapshot);}
  assert.equal(r.ok,true,`a verified feasible request was rejected: ${JSON.stringify({code:r.code,reason:r.params?.reason})}`);
  full(f);
});

const passed=results.filter(r=>r.ok).length,failed=results.length-passed;
console.log(`\nCompleteness requirement: ${passed} passed, ${failed} failed, 0 skipped.`);
console.log(failed?'NOT DELIVERED: keep solver.complete=false.':'These examples pass; this is still not a general completeness proof.');
process.exitCode=failed?1:0;
