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
const {gramBlock,rational}=new Function(readFileSync(new URL('./engine.js',import.meta.url),'utf8')+';return {gramBlock,rational};')();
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
