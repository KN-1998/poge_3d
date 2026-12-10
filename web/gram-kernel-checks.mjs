// SPDX-License-Identifier: GPL-3.0-or-later
import test from 'node:test';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {fixture,O,expectDefinition,star,pairCosine,near} from './test-support.mjs';
function foldedChain({scale=1,reverse=false,rotate=p=>p}={}) {
  const position=p=>rotate(p.map(x=>x*scale));
  const f=fixture(),a=f.ok('draw.start',position([2,0,0])),b=f.ok('draw.extend',a,position([1.5,Math.sqrt(3)/2,0])),c=f.ok('draw.extend',b,position([1,0,0])),d=f.ok('draw.extend',c,position([.5,0,Math.sqrt(3)/2]));
  const lines=[[O,a],[a,b],[b,c],[c,d]];
  for(let i=0;i<4;i++)f.ok('dim.setLength',lines[i],(i?1:2)*scale);
  for(const [i,j] of (reverse?[[0,3],[1,2],[0,2],[0,1]]:[[0,1],[0,2],[1,2],[0,3]]))f.ok('dim.setAngle',lines[i],lines[j],j===i+1?Math.PI/3:2*Math.PI/3);
  return {f,lines,d};
}
test('[Gram kernel/endpoint] a PSD-implied endpoint sum is represented even with undetermined individual cross dots',()=>{
  const {f,d}=foldedChain();expectDefinition(f,{dof:1});const normal=f.ok('model.normalForm').affine;
  f.ok('dim.setDistance',O,d,1);expectDefinition(f,{dof:1,over:true});
  assert.deepEqual(f.ok('model.normalForm').affine,normal,'equivalent equations share the PSD-closed row space');
});
test('[Gram kernel/independent] adding a real cross relation removes the remaining hinge',()=>{
  const {f,lines:l}=foldedChain();f.ok('rel.perpendicular',l[1],l[3]);expectDefinition(f,{dof:0});
  const normal=f.ok('model.normalForm').affine;f.ok('dim.setAngle',l[2],l[3],2*Math.PI/3);
  expectDefinition(f,{dof:0,over:true});assert.deepEqual(f.ok('model.normalForm').affine,normal);
  assert.ok(f.api.snapshot().points.slice(1).every(p=>p.fixed));
  f.ok('dim.removeAngle',l[2],l[3]);expectDefinition(f,{dof:0});
});

// Round two: change scale, signs, clock, input order and constraint lifecycle.
for(const [scale,reverse,rotate] of [[.01,true,([x,y,z])=>[z,x,-y]],[3,false,([x,y,z])=>[-y,z,x]],[1000,true,([x,y,z])=>[-x,y,z]]]) {
  test('[Gram kernel/round2-transform-'+scale+'] the same intrinsic proof survives different charts and input order',()=>{
    const {f,lines:l,d}=foldedChain({scale,reverse,rotate});const normal=f.ok('model.normalForm').affine;
    const before=f.api.snapshot().points.map(p=>p.position);
    f.ok('dim.setDistance',O,d,scale);expectDefinition(f,{dof:1,over:true});
    assert.deepEqual(f.ok('model.normalForm').affine,normal);
    assert.deepEqual(f.api.snapshot().points.map(p=>p.position),before,'adding an implied relation must not move the model');
    f.ok('rel.perpendicular',l[1],l[3]);expectDefinition(f,{dof:0,over:true});
    assert.ok(f.api.snapshot().points.slice(1).every(p=>p.fixed));
    f.ok('dim.removeDistance',O,d);expectDefinition(f,{dof:0});
    f.ok('history.undo');expectDefinition(f,{dof:0,over:true});
    f.ok('dim.removeAngle',l[0],l[2]);assert.notEqual(f.ok('model.definition').mobility,'full');
  });
}
test('[Gram kernel/round2-weighted] arbitrary rational vector dependencies use the same whole-column rule',()=>{
  const f=fixture(),l=star(f,[[1,0,0],[0,1,0],[.6,.8,0],[0,0,1]]);
  f.ok('rel.perpendicular',l[0],l[1]);f.ok('dim.setAngle',l[0],l[2],Math.acos(.6));f.ok('dim.setAngle',l[1],l[2],Math.acos(.8));
  f.ok('rel.perpendicular',l[0],l[3]);f.ok('rel.perpendicular',l[1],l[3]);expectDefinition(f,{dof:0});
  const normal=f.ok('model.normalForm').affine;f.ok('rel.perpendicular',l[2],l[3]);
  expectDefinition(f,{dof:0,over:true});assert.deepEqual(f.ok('model.normalForm').affine,normal);
  f.ok('dim.removeAngle',l[1],l[3]);expectDefinition(f,{dof:0});near(pairCosine(f,l[1],l[3]),0);
  f.ok('dim.removeAngle',l[2],l[3]);expectDefinition(f,{dof:1});
});
test('[Gram kernel/round2-contradiction] a PSD-implied distance still rejects a different constant atomically',()=>{
  const {f,d}=foldedChain();f.reject('E-CONFLICT','dim.setDistance',O,d,1.1);expectDefinition(f,{dof:1});
  f.ok('dim.setDistance',O,d,1);f.reject('E-CONFLICT','dim.setDistance',O,d,1.1);expectDefinition(f,{dof:1,over:true});
});
test('[Gram kernel/round2-free-arm] a redundant cross relationship never freezes a disconnected open arm',()=>{
  const {f,lines:l}=foldedChain();f.ok('rel.perpendicular',l[1],l[3]);const e=f.ok('draw.extend',O,[2,3,4]);
  f.ok('dim.setLength',[O,e],Math.sqrt(29));const prior=f.ok('model.definition');assert.equal(prior.dof,2);
  f.ok('dim.setAngle',l[2],l[3],2*Math.PI/3);expectDefinition(f,{dof:2,over:true});
  assert.equal(f.api.snapshot().points.find(p=>JSON.stringify(p.ref)===JSON.stringify(e)).fixed,false);
});
test('[Gram kernel/round2-not-a-matroid] a triangle with three independent targets must not be called overdefined',()=>{
  const f=fixture(),l=star(f,[[1,0,0],[-.5,Math.sqrt(3)/2,0],[-.5,-Math.sqrt(3)/2,0]],{lengths:false});
  for(const [i,j] of [[0,1],[1,2],[0,2]])f.ok('dim.setAngle',l[i],l[j],2*Math.PI/3);
  // Direction vectors have rank 2 but all three targets are needed here.
  expectDefinition(f,{dof:3});assert.equal(f.ok('model.definition').angularDof,0);
});

test('[Gram kernel/recheck-overlap] overlapping reference certificates cannot count the same redundant equation twice',()=>{
 const f=fixture(),l=star(f,[[1,0,0],[0,1,0],[.6,.8,0],[-.8,.6,0]]);
 for(const [a,b,c] of [[0,1,0],[0,2,.6],[0,3,-.8],[1,2,.8],[1,3,.6],[2,3,0]])f.ok('dim.setAngle',l[a],l[b],Math.acos(c));
 const d=expectDefinition(f,{dof:0,over:true}); assert.equal(d.redundant.reduce((n,r)=>n+(r.excess??1),0),1);
});

// Unit checks execute the actual production primitives; no second solver.
const {gramBlock,rational,gramReduce,affineDetermines}=new Function(readFileSync(new URL('./engine.js',import.meta.url),'utf8')+';return {gramBlock,rational,gramReduce,affineDetermines};')();
test('[Gram kernel/recheck-reject] indefinite, zero-pivot nonzero-row and rank-four blocks cannot issue a certificate',()=>{
  for(const matrix of [[[1,2],[2,1]],[[0,1],[1,1]],[[1,0,0,0],[0,1,0,0],[0,0,1,0],[0,0,0,1]]])assert.equal(gramBlock(matrix),null);
});
test('[Gram kernel/recheck-exact] an arbitrarily small positive pivot is not a zero kernel',()=>{
  const near=rational(10n**100n-1n,10n**100n),almost=gramBlock([[1,near],[near,1]]),exact=gramBlock([[1,1],[1,1]]);
  assert.equal(almost.rank,2);assert.equal(almost.kernel.length,0);assert.ok(almost.schur[1][0]>0n);
  assert.equal(exact.rank,1);assert.equal(exact.kernel.length,1);
});
for(const order of [[0,1,2,3],[3,1,0,2],[2,0,3,1]])test('[Gram kernel/recheck-labels-'+order.join('')+'] equivalent input labels never inflate redundancy',()=>{
  const points=[[1,0,0],[0,1,0],[.6,.8,0],[-.8,.6,0]],f=fixture(),ordered=star(f,order.map(i=>points[i])),lines=[];
  order.forEach((id,i)=>lines[id]=ordered[i]);
  for(const [a,b,c] of [[2,3,0],[1,3,.6],[1,2,.8],[0,3,-.8],[0,2,.6],[0,1,0]])f.ok('dim.setAngle',lines[a],lines[b],Math.acos(c));
  const d=expectDefinition(f,{dof:0,over:true});assert.equal(d.redundant.reduce((n,r)=>n+(r.excess??1),0),1);
});

// A fixed singular edge remains a valid PSD certificate inside ANY graph.
// Extra non-chordal neighbours must not hide its whole-column consequences.
for(const [order,sign,scale] of [[[0,1,2,3],1,1],[[3,1,0,2],-1,.1],[[2,0,3,1],1,1000]]) {
  test('[Gram kernel/nonchordal-equivalence-'+order.join('')+'] implied inputs preserve the same formula and geometry',()=>{
    const f=fixture(),points=[[2,0,0],[3*sign,0,0],[0,4,0],[0,0,5]].map(p=>p.map(x=>x*scale));
    const drawn=star(f,order.map(i=>points[i])),l=[];order.forEach((id,i)=>l[id]=drawn[i]);
    for(const [a,b,angle] of [[0,1,sign>0?0:Math.PI],[1,2,Math.PI/2],[2,3,Math.PI/2],[3,0,Math.PI/2]])f.ok('dim.setAngle',l[a],l[b],angle);
    expectDefinition(f,{dof:0});const before=f.ok('model.normalForm').affine,positions=f.api.snapshot().points.map(p=>p.position);
    f.ok('rel.perpendicular',l[0],l[2]);expectDefinition(f,{dof:0,over:true});
    assert.deepEqual(f.ok('model.normalForm').affine,before,'adding an implied edge must not reveal previously hidden formula rows');
    assert.deepEqual(f.api.snapshot().points.map(p=>p.position),positions,'implied input cannot move the model');
    f.ok('history.undo');assert.deepEqual(f.ok('model.normalForm').affine,before);
    f.ok('history.redo');assert.deepEqual(f.ok('model.normalForm').affine,before);
  });
}
for(const size of [4,7,15])test('[Gram kernel/nonchordal-cycle-'+size+'] exact dependencies cross arbitrary signed cycles without freezing an open arm',()=>{
  const key=(a,b)=>'g:'+Math.min(a,b)+':'+Math.max(a,b),ids=Array.from({length:size+2},(_,i)=>i);
  const radii=ids.map(i=>i+1),signs=ids.map(i=>i%2?-1:1),eq=ids.map(i=>({terms:[[key(i,i),1]],value:radii[i]**2}));
  for(let i=1;i<=size;i++){const j=i===size?1:i+1;eq.push({terms:[[key(i,j),1]],value:signs[i]*signs[j]*radii[i]*radii[j]});}
  const reduced=gramReduce(eq,ids);assert.equal(reduced.kernels.length,size-1);
  for(let i=1;i<=size;i++)for(let j=i+1;j<=size;j++)assert.ok(affineDetermines(reduced,{terms:[[key(i,j),1]],value:0}));
  assert.equal(affineDetermines(reduced,{terms:[[key(1,size+1),1]],value:0}),false,'an open arm remains free');
  assert.equal(affineDetermines(reduced,{terms:[[key(0,1),1]],value:0}),false,'common world orientation remains free');
  assert.deepEqual(gramReduce([...eq].reverse(),ids).kernels,reduced.kernels,'row order must not select a different kernel');
});
test('[Gram kernel/nonchordal-boundary] neither a tiny positive pivot nor a missing radius is an equality certificate',()=>{
  const eq=[1,2,3,4].map(i=>({terms:[['g:'+i+':'+i,1]],value:1}));
  const near=rational(10n**100n-1n,10n**100n);
  const edges=[{terms:[['g:1:2',1]],value:near},...['g:2:3','g:3:4','g:1:4'].map(key=>({terms:[[key,1]],value:0}))];
  assert.equal(gramReduce([...eq,...edges],[1,2,3,4]).kernels.length,0);
  edges[0].value=1;
  assert.equal(gramReduce([...eq.filter((_,i)=>i!==0),...edges],[1,2,3,4]).kernels.length,0);
});

// Independent analytic motion: all 12 K(2,2,2) cross distances equal one.
// Rotate only A' around BC; A, B=B', C=C' stay fixed. Five bone lengths
// and EVERY driving distance are preserved while |AA'| changes continuously.
for(const theta of [0,.37,Math.PI/2])test('[Gram kernel/paired-frame-counterexample-'+theta+'] positive half-squared constants do not prove nonzero pair differences',()=>{
  const c=Math.cos(theta),s=Math.sin(theta),h=Math.sqrt(3)/2;
  const tip=[.75*(1-c),h*(1-c)/2,h*s],f=fixture(),refs=[O,f.ok('draw.start',[1,0,0])];
  for(const p of [[.5,h,0],tip,[1,0,0],[.5,h,0]])refs.push(f.ok('draw.extend',refs.at(-1),p));
  for(let i=1;i<refs.length;i++)f.ok('dim.setLength',[refs[i-1],refs[i]],1);
  const groups=[[0,3],[1,4],[2,5]];
  for(let i=0;i<3;i++)for(let j=i+1;j<3;j++)for(const a of groups[i])for(const b of groups[j])f.ok('dim.setDistance',refs[a],refs[b],1);
  const points=f.api.snapshot().points.map(p=>p.position);
  const dist=(a,b)=>Math.hypot(...points[a].map((v,i)=>v-points[b][i]));
  for(let i=0;i<3;i++)for(let j=i+1;j<3;j++)for(const a of groups[i])for(const b of groups[j])near(dist(a,b),1,'analytic family preserves every input');
  near(dist(0,3),Math.sqrt(3)*Math.abs(Math.sin(theta/2)),'a free internal distance really changes');
  assert.notEqual(f.ok('model.definition').mobility,'full','a real continuous motion must never become a black finite-fibre success');
  assert.ok(f.api.snapshot().points.slice(1).some(p=>!p.fixed));
});

test('[Gram kernel/round2-zero-column] algebraically cancelled coefficients cannot change a canonical formula',()=>{
  const {affineNormalForm}=new Function(readFileSync(new URL('./engine.js',import.meta.url),'utf8')+';return {affineNormalForm};')();
  const base=[{terms:[['g:1:1',1]],value:1}];
  assert.deepEqual(affineNormalForm([...base,{terms:[['g:2:3',1],['g:2:3',-1]],value:0}]),affineNormalForm(base));
  assert.deepEqual(affineNormalForm([...base,{terms:[['g:2:3',0]],value:0}]),affineNormalForm(base));
});

test('[Gram kernel/round3-row-space] invertible row combinations and ordering preserve the same closed formula',()=>{
  const {affineNormalForm}=new Function(readFileSync(new URL('./engine.js',import.meta.url),'utf8')+';return {affineNormalForm};')();
  const ids=[0,1,2,3,4,5],base=ids.map(i=>({terms:[['g:'+i+':'+i,1]],value:1}));
  for(const [key,value] of [['g:1:2',1],['g:2:3',0],['g:3:4',0],['g:1:4',0]])base.push({terms:[[key,1]],value});
  const mixed=base.map((r,i)=>i?{terms:[...r.terms,...base[i-1].terms],value:r.value+base[i-1].value}:r);
  const closed=(eq,vertices)=>affineNormalForm([...eq,...gramReduce(eq,vertices).consequences]);
  assert.deepEqual(closed(mixed,ids),closed(base,ids));
  assert.deepEqual(closed([...mixed].reverse(),[...ids].reverse()),closed(base,ids));
  assert.deepEqual(closed([...base,...base],ids),closed(base,ids));
});
