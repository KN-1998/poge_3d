// SPDX-License-Identifier: GPL-3.0-or-later
// Public-action acceptance; no import of the production solver/proofs.
import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,star,O,geometry,near,pairCosine,expectDefinition} from './test-support.mjs';
function cycle(count=4,{lengths=true,rotate=p=>p}={}) {
  const f=fixture(),vectors=Array.from({length:count},(_,i)=>rotate([Math.cos(2*Math.PI*i/count),Math.sin(2*Math.PI*i/count),0]));
  const lines=star(f,vectors,{lengths});
  for(let i=0;i<count;i++)f.ok('dim.setAngle',lines[i],lines[(i+1)%count],2*Math.PI/count);
  return {f,lines};
}
for(const count of [4,5,8,17])test('[Sphere network/new-target-'+count+'] any cycle size reconstructs a changed feasible relation',()=>{
  const {f,lines}=cycle(count),before=f.api.run('file.save').data;
  f.ok('dim.setAngle',lines[0],lines[1],Math.PI/count);
  near(pairCosine(f,lines[0],lines[1]),Math.cos(Math.PI/count));
  expectDefinition(f,{dof:count-3});
  f.ok('history.undo');assert.equal(f.api.run('file.save').data,before);
  f.ok('history.redo');geometry(f.api);
});
test('[Sphere network/drive] a flexible residual cycle reaches its driver while keeping all equations',()=>{
  const {f,lines}=cycle(5),target=[.6,0,.8];f.ok('edit.move',[lines[2][1]],target);
  const p=f.api.snapshot().points.find(p=>JSON.stringify(p.ref)===JSON.stringify(lines[2][1])).position;
  p.forEach((v,i)=>near(v,target[i]));expectDefinition(f,{dof:2});
});
test('[Sphere network/no-solution] interval infeasibility rejects atomically rather than claiming solver failure',()=>{
  const {f,lines}=cycle(4);
  for(let i=0;i<3;i++)f.ok('dim.setAngle',lines[i],lines[i+1],Math.PI/4);
  f.reject('E-CONFLICT','dim.setAngle',lines[3],lines[0],7*Math.PI/8);
});
test('[Sphere network/free-radii] directional reconstruction does not invent length locks',()=>{
  const {f,lines}=cycle(5,{lengths:false});f.ok('dim.setAngle',lines[0],lines[1],Math.PI/5);
  const d=f.ok('model.definition');assert.equal(d.lengthDof,5);assert.equal(d.dof,7);
  for(const n of JSON.parse(f.api.run('file.save').data).nodes.filter(n=>n.id))assert.equal(n.r.kind,'free');
});

// Different topology, not just longer cycles: multiple paths share one separator.
function network(vectors,edges) {
  const f=fixture(),lines=star(f,vectors),angle=(a,b)=>Math.acos(Math.max(-1,Math.min(1,vectors[a].reduce((s,x,k)=>s+x*vectors[b][k],0)/Math.hypot(...vectors[a])/Math.hypot(...vectors[b]))));
  for(const [a,b] of edges)f.ok('dim.setAngle',lines[a],lines[b],angle(a,b));
  return {f,lines};
}
function bipartite(count=4) {
  const vectors=[[1,0,0],[-1,0,0],...Array.from({length:count},(_,i)=>[0,Math.cos(i*.7),Math.sin(i*.7)])],edges=[];
  for(let i=2;i<vectors.length;i++)edges.push([0,i],[1,i]);
  return network(vectors,edges);
}
for(const count of [3,7])test('[Sphere network/shared-separator-'+count+'] parallel branches intersect before reconstruction',()=>{
  const {f,lines}=bipartite(count);f.ok('dim.setAngle',lines[0],lines[2],Math.PI/3);
  near(pairCosine(f,lines[0],lines[2]),.5);
  assert.notEqual(f.ok('model.definition').mobility,'full','a flexible hub angle must not become rigid');
  const saved=f.ok('file.save'),restored=fixture();restored.ok('file.open',saved);
  assert.equal(restored.ok('file.save'),saved);geometry(restored.api);
  f.ok('dim.removeAngle',lines[0],lines[2]);f.ok('dim.setAngle',lines[0],lines[2],Math.PI/3);
});
test('[Sphere network/separator-conflict] incompatible path intervals reject without corrupting the last feasible state',()=>{
  const {f,lines}=bipartite();
  f.ok('dim.setAngle',lines[0],lines[2],Math.PI/6);f.ok('dim.setAngle',lines[1],lines[2],2*Math.PI/9);
  f.ok('dim.setAngle',lines[0],lines[3],5*Math.PI/9);
  f.reject('E-CONFLICT','dim.setAngle',lines[1],lines[3],Math.PI/9);
});
for(const columns of [3,6])test('[Sphere network/ladder-'+columns+'] noncoplanar overlapping cycles rebuild using the same boundary rule',()=>{
  const vectors=Array.from({length:columns*2},(_,i)=>[Math.cos(i*.81),Math.sin(i*.81),.35+Math.sin(i*.27)]),edges=[];
  for(let i=0;i<columns;i++){edges.push([i,columns+i]);if(i+1<columns)edges.push([i,i+1],[columns+i,columns+i+1]);}
  const {f,lines}=network(vectors,edges),a=0,b=columns;
  const old=Math.acos(pairCosine(f,lines[a],lines[b]));f.ok('dim.setAngle',lines[a],lines[b],old+.025);
  near(pairCosine(f,lines[a],lines[b]),Math.cos(old+.025));
  const radius=Math.hypot(...vectors.at(-1)),target=[.3,.4,Math.sqrt(.75)].map(x=>x*radius);f.ok('edit.move',[lines.at(-1)[1]],target);
  const moved=f.api.snapshot().points.find(p=>JSON.stringify(p.ref)===JSON.stringify(lines.at(-1)[1])).position;
  moved.forEach((x,k)=>near(x,target[k]));
});
test('[Sphere network/isolation] new-target reconstruction cannot move an unrelated rigid structure',()=>{
  const {f,lines}=bipartite(),other=[[2,0,0],[0,2,0],[0,0,2]].map(p=>{const line=[O,f.ok('draw.extend',O,p)];f.ok('dim.setLength',line,2);return line;});
  f.ok('rel.perpendicular',other[0],other[1]);f.ok('rel.perpendicular',other[1],other[2]);f.ok('rel.perpendicular',other[0],other[2]);
  const points=()=>f.api.snapshot().points.filter(p=>other.some(l=>JSON.stringify(l[1])===JSON.stringify(p.ref))).map(p=>p.position),before=points();
  f.ok('dim.setAngle',lines[0],lines[2],Math.PI/3);assert.deepEqual(points(),before);
});
// Independent exact integer oracle: odd-cycle metric inequalities, maximizing
// the odd subset weight by parity DP. No production interval helper imported.
function cycleFeasible(sides,K) {
  let even=0,odd=-Infinity;
  for(const a of sides){const w=2*a-K;[even,odd]=[Math.max(even,odd+w),Math.max(odd,even+w)];}
  return K-sides.reduce((s,a)=>s+a,0)+odd<=0;
}
test('[Sphere network/exact-oracle] integer odd-cycle inequalities agree with public acceptance across varied angle labels',()=>{
  let seed=7151,accepted=0,rejected=0;
  const next=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed;};
  for(let sample=0;sample<48;sample++){
    const count=3+sample%7,K=16,sides=Array.from({length:count},()=>1+next()%15),f=fixture();
    const lines=star(f,Array.from({length:count},(_,i)=>[Math.cos(i*.63),Math.sin(i*.63),.2+i*.08]));
    for(let i=0;i<count-1;i++)f.ok('dim.setAngle',lines[i],lines[i+1],sides[i]*Math.PI/K);
    if(cycleFeasible(sides,K)){f.ok('dim.setAngle',lines.at(-1),lines[0],sides.at(-1)*Math.PI/K);accepted++;}
    else {f.reject('E-CONFLICT','dim.setAngle',lines.at(-1),lines[0],sides.at(-1)*Math.PI/K);rejected++;}
  }
  assert.ok(accepted>0 && rejected>0,'oracle corpus must contain feasible and infeasible systems');
});

// Third round: quotient/polar boundaries, input order, and transactional Agent use.
test('[Sphere network/boundaries] zero and pi relations pass through the signed quotient without false feasibility',()=>{
  const K=8,cases=[[0,2,2,0],[0,1,2,1],[8,4,4,0],[0,0,0,4],[8,8,8],[8,8,8,8],[1,1,1,3],[7,7,7,5]];
  for(const sides of cases){
    const f=fixture(),lines=star(f,sides.map((_,i)=>[Math.cos(i*.91),Math.sin(i*.91),.4]));
    for(let i=0;i<sides.length-1;i++)f.ok('dim.setAngle',lines[i],lines[i+1],sides[i]*Math.PI/K);
    if(cycleFeasible(sides,K))f.ok('dim.setAngle',lines.at(-1),lines[0],sides.at(-1)*Math.PI/K);
    else f.reject('E-CONFLICT','dim.setAngle',lines.at(-1),lines[0],sides.at(-1)*Math.PI/K);
  }
});
test('[Sphere network/order] reversed input and vertex naming orders preserve feasibility and every original relation',()=>{
  const vectors=[[1,0,0],[-1,0,0],[0,1,0],[0,.6,.8],[0,-.8,.6],[0,-1,0]],edges=[[0,2],[1,2],[0,3],[1,3],[0,4],[1,4],[0,5],[1,5]];
  for(const order of [[0,1,2,3,4,5],[5,3,1,4,0,2]]){
    const label=new Map(order.map((id,k)=>[id,k])),relabel=edges.map(pair=>pair.map(id=>label.get(id))).reverse();
    const {f,lines}=network(order.map(id=>vectors[id]),relabel);
    f.ok('dim.setAngle',lines[label.get(0)],lines[label.get(2)],Math.PI/3);geometry(f.api);
  }
});
test('[Sphere network/agent] preview, commit, stale feedback and undo share the same interval reconstruction',()=>{
  const {f,lines}=bipartite(),A=f.api.agent;
  const signature=A.describe({actions:['dim.setAngle']});assert.ok(signature.actions['dim.setAngle'].batchable);
  const observed=A.inspect(),saved=f.ok('file.save'),steps=[{action:'dim.setAngle',args:[lines[0],lines[2],Math.PI/3]}];
  const preview=A.preview(steps);assert.equal(preview.ok,true,JSON.stringify(preview));assert.equal(f.ok('file.save'),saved);
  const committed=A.apply(steps,{ifRevision:observed.revision});assert.equal(committed.ok,true,JSON.stringify(committed));
  const after=A.inspect({since:observed.revision});assert.equal(after.mode,'delta');geometry(f.api);
  assert.equal(A.apply(steps,{ifRevision:observed.revision}).code,'E-STALE');
  f.ok('history.undo');assert.equal(f.ok('file.save'),saved);f.ok('history.redo');near(pairCosine(f,lines[0],lines[2]),.5);
});

test('[Sphere network/higher-boundary] feasible triangle faces cannot falsely accept four orthogonal directions',()=>{
  const f=fixture(),lines=star(f,[[1,0,0],[0,1,0],[0,0,1],[.6,.8,0]]);
  for(const [a,b] of [[0,1],[1,2],[0,2],[0,3],[1,3]])f.ok('rel.perpendicular',lines[a],lines[b]);
  f.reject('E-CONFLICT','rel.perpendicular',lines[2],lines[3]);geometry(f.api);
});
