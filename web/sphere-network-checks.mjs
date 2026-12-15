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

// Equality in an odd-cycle inequality forces a shortest semicircle, even
// when no supplied angle is zero or pi. Compare with the adjacent open set.
for(const sides of [[30,30,30,90],[157.5,157.5,157.5,112.5],[10,15,20,25,30,100]])
  test('[Sphere blocks/taut '+sides.join('-')+'] equality is rigid, a nearby feasible label is not',()=>{
    for(const order of [sides,[...sides].reverse()]) {
      const f=fixture(),lines=star(f,order.map((_,i)=>[Math.cos(i*.61),Math.sin(i*.61),.3]));
      for(const [i,a] of order.entries())f.ok('dim.setAngle',lines[i],lines[(i+1)%lines.length],a*Math.PI/180);
      const d=expectDefinition(f,{dof:0});assert.equal(d.mobility,'full');
      assert.ok(f.api.snapshot().points.slice(1).every(p=>p.fixed));
      const k=order.indexOf(Math.max(...order)),a=lines[k],b=lines[(k+1)%lines.length];
      f.ok('dim.setAngle',a,b,(order[k]-1e-6)*Math.PI/180);
      expectDefinition(f,{dof:order.length-3});assert.ok(f.api.snapshot().points.slice(1).some(p=>!p.fixed));
      f.ok('history.undo');expectDefinition(f,{dof:0});
    }
  });

// A fixed direction shared by k otherwise independent blocks leaves k-1 twists.
// Only edge labels are constraints; the sample vectors are witnesses, not locks.
const loop=ids=>ids.map((a,i)=>[a,ids[(i+1)%ids.length]]);
const wheel=(hub,rim)=>[...loop(rim),...rim.map(i=>[hub,i])];
function hinged(edges,reverse=false,lengths=true) {
  const count=1+Math.max(...edges.flat()),vectors=Array.from({length:count},(_,i)=>[Math.cos(.87*i),Math.sin(.87*i),.4+.15*Math.cos(2*i)]);
  const f=fixture(),lines=star(f,reverse?vectors.reverse():vectors,{lengths});
  if(reverse) lines.reverse();
  for(const [a,b] of reverse?[...edges].reverse():edges)f.ok('dim.setAngle',lines[a],lines[b],Math.acos(Math.max(-1,Math.min(1,pairCosine(f,lines[a],lines[b])))));
  return {f,lines};
}
const left=loop([0,1,2,3]),right=loop([0,4,5,6]);
for(const [name,edges,dof] of [
  ['two rings',[...left,...right],3],
  ['fan',[...left,...right,...loop([0,7,8,9,10])],6],
  ['bridge',[...left,[3,4],...loop([4,5,6,7])],4],
  ['rigid and flexible',[...left,...wheel(0,[4,5,6,7])],2],
  ['two rigid blocks',[...wheel(0,[1,2,3,4]),...wheel(0,[5,6,7,8])],1]
])test('[Sphere blocks/'+name+'] relative mobility is independent of numbering and insertion order',()=>{
  for(const reverse of [false,true]) {
    const {f}=hinged(edges,reverse);expectDefinition(f,{dof});
    const d=f.ok('model.definition');assert.equal(d.angularDof,dof);assert.equal(d.mobility,'under');
    assert.ok(d.solution.certificate.hinges.length>0);
  }
});
test('[Sphere blocks/taut hinge] two locked rings retain one twist, and rounding cannot lock the hinge',()=>{
  const f=fixture(),lines=star(f,Array.from({length:7},(_,i)=>[Math.cos(.81*i),Math.sin(.81*i),.4]));
  for(const ring of [left,right])for(const [i,[a,b]] of ring.entries())
    f.ok('dim.setAngle',lines[a],lines[b],(i===3?135:45)*Math.PI/180);
  const d=expectDefinition(f,{dof:1});
  assert.equal(d.solution.certificate.cycles.filter(c=>c.boundary==='shortest-semicircle').length,2);
  const g=fixture();g.ok('file.open',f.ok('file.save'));expectDefinition(g,{dof:1});
  g.ok('dim.setAngle',lines[3],lines[0],135*Math.PI/180-1e-14);
  assert.equal(g.ok('model.definition').dof,null,'do not turn an off-grid near-equality into an exact one');
  g.ok('dim.setAngle',lines[3],lines[0],134*Math.PI/180);expectDefinition(g,{dof:2});
});
test('[Sphere blocks/edit] preserve an attached wheel, restore the changed ring and count free radii separately',()=>{
  const {f,lines}=hinged([...left,...wheel(0,[4,5,6,7])],true,false),[pivot,a,b]=lines;
  const before=f.ok('file.save'),old=geometry(f.api).snap.points;
  const target=Math.acos(pairCosine(f,a,b))+.02;f.ok('dim.setAngle',a,b,target);
  near(pairCosine(f,a,b),Math.cos(target));const d=expectDefinition(f,{dof:10});
  assert.equal(d.lengthDof,8);assert.equal(d.angularDof,2);
  const now=geometry(f.api).snap.points;
  for(const [,ref] of [pivot,...lines.slice(4)]) {
    const point=pts=>pts.find(p=>p.ref.path[0]===ref.path[0]).position;
    point(now).forEach((v,i)=>near(v,point(old)[i]));
  }
  const saved=f.ok('file.save');f.ok('history.undo');assert.equal(f.ok('file.save'),before);
  f.ok('history.redo');assert.equal(f.ok('file.save'),saved);
  const g=fixture();g.ok('file.open',saved);expectDefinition(g,{dof:10});
  g.ok('dim.removeAngle',a,b);expectDefinition(g,{dof:11});
});
test('[Sphere blocks/drive] a shared axis carries both rigid blocks, including an antipodal move',()=>{
  const {f,lines}=hinged([...wheel(0,[1,2,3,4]),...wheel(0,[5,6,7,8])]);
  const start=geometry(f.api).snap.points[1].position;
  for(const target of [start.map(v=>-v),[0,Math.hypot(...start),0]]) {
    f.ok('edit.move',[lines[0][1]],target);
    geometry(f.api).snap.points[1].position.forEach((v,i)=>near(v,target[i]));expectDefinition(f,{dof:1});
  }
});

test('[Sphere blocks/shared edge] two flexible rings share a nonpolar pair, not a twist',()=>{
  for(const reverse of [true,false]) {
    const {f,lines}=hinged([...left,[1,4],[4,5],[5,0]],reverse);
    const d=expectDefinition(f,{dof:2});assert.equal(d.solution.certificate.networks[0].diagonals.length,2);
    f.ok('dim.setAngle',lines[1],lines[0],Math.acos(pairCosine(f,lines[0],lines[1]))+.01);
    expectDefinition(f,{dof:2});
  }
});
test('[Sphere blocks/multiple joins] a folded separator is not silently counted as one free angle',()=>{
  const {f,lines}=bipartite(5);
  // All five rays can rotate independently around coincident hub directions.
  // An interior-only count of one would miss this higher dimensional stratum.
  const flexible=()=>{
    const d=expectDefinition(f,{dof:4});assert.equal(d.angularDof,4);
    assert.equal(d.mobility,'under');assert.equal(d.solution.cardinality,'continuous');
    assert.ok(d.solution.certificate.branch.identities.length);
    const summary=f.api.agent.inspect().state.definition;
    assert.equal(summary.mobility,'under');assert.equal(summary.dof,4);assert.equal(summary.state,'under');
  };
  flexible();
  f.ok('dim.setAngle',lines[0],lines[2],Math.PI/3);
  expectDefinition(f,{dof:1});
  f.ok('history.undo');flexible();
});
test('[Sphere blocks/mixed chain] separated polygon, shared edge and rigid block compose once',()=>{
  const edges=[...left,[1,4],[4,5],[5,0],...loop([4,6,7,8]),...wheel(8,[9,10,11,12])];
  for(const rev of [false,true]) {
    const {f,lines}=hinged(edges,rev);expectDefinition(f,{dof:5});
    const A=f.api.agent;A.describe({actions:['dim.setAngle']});const before=A.inspect();
    const target=Math.acos(pairCosine(f,lines[0],lines[1]))+.012;
    const steps=[{action:'dim.setAngle',args:[lines[0],lines[1],target]}];
    assert.ok(A.preview(steps).ok);assert.equal(A.inspect().revision,before.revision);
    assert.ok(A.apply(steps,{ifRevision:before.revision}).ok);assert.equal(A.inspect({since:before.revision}).mode,'delta');
    near(pairCosine(f,lines[0],lines[1]),Math.cos(target));expectDefinition(f,{dof:5});
  }
});
test('[Sphere blocks/root] a third path can exclude both poles outside the local projection',()=>{
  // Two right-angle paths alone allow a folded pair; the third cuts its
  // global interval to [pi/6,5pi/6], even when that path is processed last.
  for(const order of [[2,0,1,3,4],[4,3,2,1,0],[0,4,3,2,1]]) {
    const f=fixture(),vectors=[[1,0,0],[0,1,0],[0,0,1],[0,0,-1],[.5,0,Math.sqrt(.75)]];
    const list=star(f,order.map(i=>vectors[i])),line=i=>list[order.indexOf(i)];
    for(const i of order.filter(i=>i>=2))for(const j of [0,1])f.ok('dim.setAngle',line(i),line(j),i===4 && !j?Math.PI/3:Math.PI/2);
    expectDefinition(f,{dof:1});
  }
});
test('[Sphere blocks/conflict] an infeasible ring beside a rigid block is rejected atomically',()=>{
  const {f,lines}=hinged([...left,...wheel(0,[4,5,6,7])]);
  for(let i=0;i<3;i++)f.ok('dim.setAngle',lines[i],lines[i+1],Math.PI/4);
  const failure=f.reject('E-CONFLICT','dim.setAngle',lines[3],lines[0],7*Math.PI/8);
  assert.equal(failure.params.reason,'spherical-network-closure');expectDefinition(f,{dof:2});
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
  expectDefinition(f,{dof:1});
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
  near(pairCosine(f,lines[a],lines[b]),Math.cos(old+.025));expectDefinition(f,{dof:columns-1});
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

// Whole-block equality, separated from pose reconstruction and measured on
// Cartesian geometry. Complete-graph rejection must preserve the document.
const allAngles=lines=>lines.flatMap((a,i)=>lines.slice(i+1).map(b=>[a,b]));
const rays=n=>Array.from({length:n},(_,i)=>[Math.cos(i*1.9),Math.sin(i*1.9),.4+i*.11]);
for(const count of [4,5,6,24]) test(`[Sphere network/complete-equality-${count}] whole positive clique, not a four-direction guess`,()=>{
  const f=fixture(), lines=star(f,rays(count),{lengths:false}), angles=allAngles(lines), A=f.api.agent;
  const steps=[{action:'rel.equalAngles',args:[angles,angles[0]]}],rev=A.inspect().revision,before=f.ok('file.save');
  const p=A.preview(steps); assert.equal(f.ok('file.save'),before); assert.equal(A.inspect().revision,rev);
  const r=A.apply(steps,{ifRevision:rev}); assert.equal(r.ok,p.ok);
  if(count===4) {
    assert.ok(r.ok,JSON.stringify(r)); const d=expectDefinition(f,{dof:4});
    assert.equal(d.angularDof,0); assert.equal(d.lengthDof,4);
    for(const pair of angles) near(pairCosine(f,...pair),-1/3);
    f.ok('history.undo'); assert.equal(f.ok('file.save'),before);
  } else {
    for(const x of [p,r]) {
      assert.equal(x.code,'E-SOLVE'); assert.equal(x.params.reason,'shared-angle-collapse-required');
      assert.deepEqual(x.params.allowed,[0]); assert.notEqual(x.params.candidateState,'infeasible');
    }
    assert.equal(f.ok('file.save'),before); assert.equal(A.inspect().revision,rev);
    f.ok('dim.setAngle',...angles[0],Math.PI/2);
    assert.equal(f.reject('E-CONFLICT','rel.equalAngles',angles,angles[0]).params.reason,'shared-angle-closure-target');
  }
});
test('[Sphere network/explicit-collapse] 0 is valid when dimensioned, not chosen silently',()=>{
  const f=fixture(), lines=star(f,rays(5)), angles=allAngles(lines);
  f.ok('dim.setAngle',...angles[0],0);
  f.ok('rel.equalAngles',angles,angles[0]);
  for(const pair of angles) near(pairCosine(f,...pair),1);
  assert.equal(f.ok('model.definition').dof,0);
});
for(const count of [5,6,24]) test(`[Sphere network/shared-equality-${count}] signed axis quotient and an open equality fan have different freedoms`,()=>{
  const f=fixture(), lines=star(f,rays(count)), axis=i=>Math.floor(i/2)%3;
  const edges=lines.flatMap((a,i)=>lines.slice(i+1).flatMap((b,k)=>axis(i)!==axis(i+k+1)?[[a,b]]:[]));
  const fan=lines.slice(1).map(b=>[lines[0],b]);
  f.ok('rel.equalAngles',fan,fan[0]); expectDefinition(f,{dof:count-1}); f.ok('history.undo');
  for(let i=1;i<count;i++) if(i!==2*axis(i)) f.ok('dim.setAngle',lines[2*axis(i)],lines[i],i%2?Math.PI:0);
  const ref=edges[0], old=pairCosine(f,...ref); assert.ok(Math.abs(old)>1e-3);
  f.ok('rel.equalAngles',edges.toReversed(),ref);
  for(const pair of edges) near(pairCosine(f,...pair),0);
  assert.equal(f.ok('model.definition').dof,0);
  assert.ok(f.api.snapshot().points.slice(1).every(p=>p.fixed));
  const saved=f.ok('file.save'), restored=fixture(); restored.ok('file.open',saved);
  assert.equal(restored.ok('model.definition').dof,0);
  f.ok('history.undo'); assert.ok(f.ok('model.definition').dof>0);
});

// The icosahedron gives six lines with prescribed signs. Use antiparallel
// companions to express those signs through ordinary public angle selection.
function signedAxes(count, corrupt=false) {
  const g=(1+Math.sqrt(5))/2, source=[[0,1,g],[0,-1,g],[1,g,0],[-1,g,0],[g,0,1],[g,0,-1],[1,1,1]].slice(0,count);
  const f=fixture(), p=source.map((v,i)=>v.map((x,k)=>x+(i+1)*(k+1)*.009));
  const lines=star(f,[...p,...p.map(v=>v.map(x=>-x))]), canonical=allAngles(lines.slice(0,count)), angles=[];
  for(let i=0;i<count;i++) f.ok('dim.setAngle',lines[i],lines[i+count],Math.PI);
  for(let i=0;i<count;i++)for(let j=i+1;j<count;j++) {
    let negative=source[i].reduce((s,x,k)=>s+x*source[j][k],0)<0;
    if(corrupt && i===0 && j===1) negative=!negative;
    angles.push([lines[i],lines[j+(negative?count:0)]]);
  }
  return {f,canonical,angles};
}
for(const count of [5,6,7]) test(`[Sphere network/signed-equality-${count}] exact signed block spectral certificate`,()=>{
  const {f,canonical,angles}=signedAxes(count), ref=angles[0];
  if(count===7) {
    assert.equal(f.reject('E-CONFLICT','rel.equalAngles',angles,ref).params.reason,'shared-angle-incompatible-closures');
    return;
  }
  assert.ok(Math.abs(pairCosine(f,...ref)-1/Math.sqrt(5))>1e-3);
  f.ok('rel.equalAngles',angles,ref);
  for(const pair of angles) near(pairCosine(f,...pair),1/Math.sqrt(5));
  for(const pair of canonical) near(Math.abs(pairCosine(f,...pair)),1/Math.sqrt(5));
  assert.equal(f.ok('model.definition').dof,0);
});
test('[Sphere network/signed-invalid-five] line count alone does not certify sign assignments',()=>{
  const {f,angles}=signedAxes(5,true);
  assert.equal(f.reject('E-CONFLICT','rel.equalAngles',angles,angles[1]).params.reason,'shared-angle-incompatible-closures');
});
test('[Sphere network/orthogonal-normal-form] inferred zero cosine and explicit right angles compile identically',()=>{
  const build=explicit=>{
    const f=fixture(), lines=star(f,rays(6),{lengths:false});
    for(let i=0;i<6;i+=2) f.ok('dim.setAngle',lines[i],lines[i+1],Math.PI);
    const angles=allAngles(lines).filter(([a,b])=>Math.floor(lines.indexOf(a)/2)!==Math.floor(lines.indexOf(b)/2));
    if(explicit) for(const pair of angles) f.ok('rel.perpendicular',...pair);
    else f.ok('rel.equalAngles',angles,angles[0]);
    return f.ok('model.normalForm');
  };
  assert.deepEqual(build(false),build(true));
});
test('[Sphere network/signed-extension] incremental 5-to-6 and single submit have the same equations',()=>{
  const {f,angles}=signedAxes(6), {f:g,angles:other}=signedAxes(6);
  const first=[], extension=[];
  let k=0;
  for(let i=0;i<6;i++)for(let j=i+1;j<6;j++) (j===5?extension:first).push(angles[k++]);
  f.ok('rel.equalAngles',first,first[0]);
  assert.notEqual(f.ok('model.definition').angularDof,0,'five axes do not pin the unlinked sixth');
  for(const pair of extension.toReversed()) f.ok('rel.equalAngles',[first[0],pair],first[0]);
  g.ok('rel.equalAngles',other,other[0]);
  assert.deepEqual(f.ok('model.normalForm'),g.ok('model.normalForm'));
  assert.equal(f.ok('model.definition').dof,0);
  for(const pair of angles) near(pairCosine(f,...pair),1/Math.sqrt(5));
});
const cases=[[[0,2,30],[1,2,30],[0,3,90],[1,3,30],[0,4,60],[1,4,60]],[[0,1,90],[0,2,30],[2,3,30],[3,1,30],[0,4,60],[4,5,60],[5,1,60]]];
for(const [index,edges] of cases.entries())test('[Sphere proof/'+index+'] tight projection and independent continuations through the same separator',()=>{
  for(const reverse of [false,true]) {
    const f=fixture(),ids=Array.from({length:5+index},(_,i)=>i);
    if(reverse)ids.reverse();
    const lines=star(f,ids.map(i=>[Math.cos(i*.77),Math.sin(i*.77),.35])),bone=i=>lines[ids.indexOf(i)];
    for(const [a,b,t] of reverse?[...edges].reverse():edges)f.ok('dim.setAngle',bone(a),bone(b),t*Math.PI/180);
    const d=expectDefinition(f,{dof:index});
    assert.equal(d.solution.certificate.networks[0].dimension,index);
    assert.equal(f.api.snapshot().points.slice(1).every(p=>p.fixed),!index);
    const saved=f.ok('file.save'),g=fixture();g.ok('file.open',saved);expectDefinition(g,{dof:index});
    if(!index){
      g.ok('dim.setAngle',bone(0),bone(3),89.999999*Math.PI/180);expectDefinition(g,{dof:1});
      g.ok('history.undo');expectDefinition(g,{dof:0});
      g.reject('E-CONFLICT','dim.setAngle',bone(0),bone(3),91*Math.PI/180);
    }
  }
});

// A subdivided K4: identical labels and even the same fifth ray, yet the
// local dimension depends on which side of the first pair B occupies.
test('[Sphere branch] same equations, isolated and moving assemblies',()=>{
  for(const reversed of [false,true]) {
    let normal;
    for(const side of [1,-1]) {
      const f=fixture(),q=Math.SQRT1_2,v=[[1,0,0],[0,1,0],[.5,.5,q],[.5,.5,side*q],[q,-q,0]];
      const ids=reversed?[4,3,2,1,0]:[0,1,2,3,4],lines=star(f,ids.map(i=>v[i].map(x=>x*(i+1))));
      const line=i=>lines[ids.indexOf(i)],dof=side===1?1:0;
      const rows=[[0,1,90],[0,2,60],[1,2,60],[0,3,60],[1,3,60],[2,4,90],[3,4,90]];
      const A=f.api.agent;A.describe({actions:['dim.setAngle']});const before=A.inspect();
      const steps=(reversed?rows.toReversed():rows).map(([a,b,t])=>({action:'dim.setAngle',args:[line(a),line(b),t*Math.PI/180]}));
      assert.ok(A.preview(steps).ok);assert.equal(A.inspect().revision,before.revision);
      assert.ok(A.apply(steps,{ifRevision:before.revision}).ok);assert.equal(A.inspect().state.definition.dof,dof);
      near(pairCosine(f,line(2),line(3)),dof);const d=expectDefinition(f,{dof});
      if(!dof)assert.equal(d.solution.cardinality,'undetermined');
      assert.equal(f.api.snapshot().points.slice(1).every(p=>p.fixed),!dof);
      const form=f.ok('model.normalForm');if(normal)assert.deepEqual(form,normal);normal=form;
      const g=fixture();g.ok('file.open',f.ok('file.save'));expectDefinition(g,{dof});
      f.ok('history.undo');f.ok('history.redo');expectDefinition(f,{dof});
    }
  }
});
test('[Sphere branch] open and intersecting strata of the same orthogonal network',()=>{
  for(const open of [true,false]) {
    const f=fixture(),lines=star(f,[[1,0,0],open?[0,2,0]:[-2,0,0],[0,0,3],[0,0,-4],[0,0,5],[0,0,6]]);
    for(const a of lines.slice(0,2))for(const b of lines.slice(2))f.ok('rel.perpendicular',a,b);
    const d=f.ok('model.definition');assert.equal(d.mobility,'under');assert.equal(d.dof,open?1:null);
    assert.equal(d.solution.cardinality,'continuous');
    if(!open)assert.ok(d.solution.certificate.networks[0].polarJoins.length);
  }
});

test('[Sphere branch] opposite signs and three independent tips on different parent chains',()=>{
  for(const side of [1,-1]) {
    const f=fixture(),q=Math.SQRT1_2,lines=star(f,[[1,0,0],[0,2,0],[1.5,1.5,3*q],[-2,-2,-4*side*q]]);
    const rows=[[0,1,90],[0,2,60],[1,2,60],[0,3,120],[1,3,120]];
    for(let i=0;i<3;i++) {
      const p=lines[i%2][1],r=5+i,end=[r*q+(i%2?0:1),-r*q+(i%2?2:0),0];
      const tip=[p,f.ok('draw.extend',p,end)];lines.push(tip);f.ok('dim.setLength',tip,r);
      rows.push([2,i+4,90],[3,i+4,90]);
    }
    for(const [i,j,t] of rows)f.ok('dim.setAngle',lines[i],lines[j],t*Math.PI/180);
    const dof=side===1?3:0,original=f.ok('file.save');expectDefinition(f,{dof});
    assert.equal(f.ok('file.save'),original);const g=fixture();g.ok('file.open',original);expectDefinition(g,{dof});
    near(pairCosine(g,lines[2],lines[3]),side===1?-1:0);
  }
});

// A non-symmetric rigid wheel. Equal 90° rim labels would let the local
// signed quotient hide the loss of the fixed separator in this example.
function productFixture({reverse=false,chain=false,dof=0}={}) {
  const rad=d=>d*Math.PI/180,cp=d=>Math.cos(rad(d)),sp=d=>Math.sin(rad(d));
  const vectors=[[0,0,1],...[0,60,140,230].map(d=>[cp(d),sp(d),0])];
  const rows=[[0,1,90],[0,2,90],[0,3,90],[0,4,90],[1,2,60],[2,3,80],[3,4,90],[4,1,130]];
  let a=0,b=1;
  for(let i=0;i<Math.max(1,dof);i++) {
    const k=vectors.length,t=dof?[60,90,60]:[30,30,30];
    const [x,y]=[vectors[a],vectors[b]];
    if(!dof)vectors.push([sp(30),0,cp(30)],[sp(60),0,cp(60)]);
    else {
      const n=[x[1]*y[2]-x[2]*y[1],x[2]*y[0]-x[0]*y[2],x[0]*y[1]-x[1]*y[0]];
      vectors.push(...[1,-1].map(s=>x.map((v,j)=>(v+y[j])/2+s*Math.SQRT1_2*n[j])));
    }
    rows.push([a,k,t[0]],[k,k+1,t[1]],[k+1,b,t[2]]);a=k;b=k+1;
  }
  return angleFixture(vectors,rows,{reverse,chain});
}
function angleFixture(vectors,rows,{reverse=false,chain=false,flip=false}={}) {
  const f=fixture(),sign=i=>flip && i%3===1?-1:1;
  const ids=vectors.map((_,i)=>i);if(reverse){ids.reverse();rows.reverse();}
  const lines=[];let parent=O,pos=[0,0,0];
  for(const i of ids) {
    const p=vectors[i].map((v,j)=>sign(i)*v*(i+1)+pos[j]),ref=parent===O&&!lines.length?f.ok('draw.start',p):f.ok('draw.extend',parent,p);
    lines[i]=[parent,ref];f.ok('dim.setLength',lines[i],i+1);
    if(chain){parent=ref;pos=p;}
  }
  // A fold dimension measures the interior angle at the common endpoint.
  for(const [a,b,t] of rows) {
    const fold=chain && Math.abs(a-b)===1;
    f.ok('dim.setAngle',lines[a],lines[b],((sign(a)!==sign(b))!==fold?180-t:t)*Math.PI/180);
  }
  return {f,lines};
}
test('[Sphere product] isolated and moving factors, either input order and parent tree',()=>{
  for(const reverse of [false,true])for(const chain of [false,true])for(const dof of [0,1,3]) {
    const {f}=productFixture({reverse,chain,dof});
    const d=expectDefinition(f,{dof});assert.equal(d.solution.certificate.separators.length,dof||1);
    assert.equal(f.api.snapshot().points.slice(1).every(p=>p.fixed),!dof);
    const g=fixture();g.ok('file.open',f.ok('file.save'));expectDefinition(g,{dof});
  }
});
test('[Sphere product] edit to and from the exact boundary, no movement outside the edited factor',()=>{
  for(const reverse of [false,true]) {
    const {f,lines}=productFixture({reverse}),before=f.ok('file.save'),initial=geometry(f.api).snap.points;
    const check=()=>{
      const now=geometry(f.api).snap.points;
      for(const [,ref] of lines.slice(0,5)) {
        const point=pts=>pts.find(p=>p.ref.path[0]===ref.path[0]).position;
        point(now).forEach((v,i)=>near(v,point(initial)[i]));
      }
    };
    const edit=(d,expected)=>{f.ok('dim.setAngle',lines[5],lines[6],d*Math.PI/180);expectDefinition(f,{dof:expected});check();};
    edit(40,1);f.ok('history.undo');assert.equal(f.ok('file.save'),before);
    f.ok('history.redo');expectDefinition(f,{dof:1});edit(30,0);
    f.reject('E-CONFLICT','dim.setAngle',lines[5],lines[6],29*Math.PI/180);check();
  }
});
test('[Sphere product] a shared triangle fixes the whole frame; multiple rings add no extra twist',()=>{
  const edges=[...wheel(0,[1,2,3,4]),[2,5],[5,6],[6,1],[0,5],[0,6],[0,7],[7,8],[8,1],[0,9],[9,10],[10,1]];
  for(const reverse of [false,true]) {
    const {f,lines}=hinged(edges,reverse),d=expectDefinition(f,{dof:2});
    assert.deepEqual(d.solution.certificate.separators.map(s=>s.length).sort(),[2,2,3]);
    const old=geometry(f.api).snap.points;
    f.ok('dim.setAngle',lines[7],lines[8],Math.acos(pairCosine(f,lines[7],lines[8]))+.01);
    expectDefinition(f,{dof:2});const now=geometry(f.api).snap.points;
    for(const [i,[,ref]] of lines.entries())if(i!==7 && i!==8) {
      const p=pts=>pts.find(p=>p.ref.path[0]===ref.path[0]).position;
      p(now).forEach((v,j)=>near(v,p(old)[j]));
    }
  }
});
test('[Sphere product] a formerly unresolved cross now has a certified product dimension',()=>{
  const edges=[0,1,2].flatMap(i=>[3,4,5].map(j=>[i,j]));
  const {f,lines}=hinged([...edges,[0,6],[6,7],[7,3]]);
  const d=expectDefinition(f,{dof:1});assert.equal(d.solution.cardinality,'continuous');
  assert.ok(d.solution.certificate.networks.some(n=>n.proof==='cross-finite'));
  f.ok('dim.setAngle',lines[0],lines[7],Math.acos(pairCosine(f,lines[0],lines[7])));
  expectDefinition(f,{dof:0});
});
test('[Sphere product] independent motion survives an unresolved factor, not as a made-up count',()=>{
  // Unlike the complete cross above, this graph is K(4,4) minus a perfect matching.
  const edges=[0,1,2,3].flatMap(i=>[4,5,6,7].filter(j=>j!==i+4).map(j=>[i,j]));
  const {f,lines}=hinged([...edges,[0,8],[8,9],[9,5]]);
  const d=expectDefinition(f,{dof:null});assert.equal(d.solution.cardinality,'continuous');
  assert.equal(d.issues[0].reason,'partial-direction-product');
  assert.equal(d.solution.certificate.unresolved[0].length,8);
  f.ok('dim.setAngle',lines[0],lines[9],Math.acos(pairCosine(f,lines[0],lines[9])));
  const after=f.ok('model.definition');assert.equal(after.mobility,'undetermined');assert.equal(after.dof,null);
});

test('[Sphere lift] subdivisions of dense graphs preserve all original axes as local parameters',()=>{
  for(const n of [4,5,6])for(const reverse of [false,true]) {
    const edges=[];let p=n;
    for(let i=0;i<n;i++)for(let j=0;j<i;j++,p++)edges.push([i,p],[p,j]);
    const {f}=hinged(edges,reverse),d=expectDefinition(f,{dof:2*n-3});
    assert.ok(d.solution.certificate.steps.some(step=>step.proof==='transverse-sphere-lift'));
    const g=fixture();g.ok('file.open',f.ok('file.save'));expectDefinition(g,{dof:2*n-3});
  }
});
test('[Sphere lift] a moving grid is not a width-two triangulation',()=>{
  for(const n of [3,4]) {
    const edges=[];
    for(let i=0;i<n*n;i++){if(i%n)edges.push([i-1,i]);if(i>=n)edges.push([i-n,i]);}
    const {f}=hinged(edges);expectDefinition(f,{dof:2*n-3});
  }
});

test('[Sphere product] editing a nested interface preserves the preceding factors in either numbering',()=>{
  for(const reverse of [false,true])for(const k of [5,7,9]) {
    const {f,lines}=productFixture({reverse,dof:3}),old=geometry(f.api).snap.points;
    f.ok('dim.setAngle',lines[k],lines[k+1],85*Math.PI/180);
    expectDefinition(f,{dof:3});const now=geometry(f.api).snap.points;
    for(const [,ref] of lines.slice(0,k)) {
      const p=pts=>pts.find(p=>p.ref.path[0]===ref.path[0]).position;
      p(now).forEach((v,j)=>near(v,p(old)[j]));
    }
  }
});

// The alternating path and its endpoint angle force every pair without a
// single triangle. Interior chords are individually dispensable. Changing
// the sign of any vertex complements all its incident dimensions.
function alternatingNetwork(n,reverse,flip,step=10) {
  const f=fixture(),rad=a=>a*Math.PI/180,angles=Array.from({length:2*n},(_,i)=>step*i+(flip && i%3===1?180:0));
  if(reverse)angles.reverse();
  const lines=star(f,angles.map((v,i)=>[(i+1)*Math.cos(rad(v)),(i+1)*Math.sin(rad(v)),0]));
  const initial=geometry(f.api).snap.points;
  for(let i=0;i<2*n;i++)for(let j=0;j<i;j++)if((i+j)%2) {
    const delta=Math.abs(angles[i]-angles[j]);
    f.ok('dim.setAngle',lines[i],lines[j],rad(Math.min(delta,360-delta)));
  }
  return {f,initial};
}
test('[Sphere metric] signed shortest paths close a triangle-free graph without storing invented labels',()=>{
  for(const n of [3,6])for(const reverse of [false,true])for(const flip of [false,true]) {
    const {f,initial}=alternatingNetwork(n,reverse,flip),d=expectDefinition(f,{dof:0,over:true});
    assert.equal(d.solution.certificate.metric.length,n*(n-1));
    assert.equal(d.redundant.filter(r=>r.reason==='metric-implied-angle').length,n*(n-2));
    const {snap,doc}=geometry(f.api);assert.equal(doc.pairs.length,n*n);
    for(const [i,p] of snap.points.entries())if(i) {
      assert.ok(p.fixed);p.position.forEach((v,j)=>near(v,initial[i].position[j]));
    }
    const g=fixture();g.ok('file.open',f.ok('file.save'));expectDefinition(g,{dof:0,over:true});
  }
});
test('[Sphere metric] off-grid separated labels prove rigidity without invented integer equalities',()=>{
  const {f}=alternatingNetwork(3,false,false,10.00000004),d=expectDefinition(f,{dof:0});
  assert.equal(d.solution.certificate.networks[0].arithmetic,'separated');
  assert.equal(d.solution.certificate.metric,undefined);assert.deepEqual(d.redundant,[]);
});

// Cross labels, not measured poses, determine these tests. Multiplying by
// the bone index keeps coincident directions selectable at distinct tips.
function labelledCross(u,v,labels,opts) {
  const rows=labels.flatMap((row,i)=>row.map((t,j)=>[i,u.length+j,t]));
  return angleFixture([...u,...v],rows,opts);
}
const cosd=t=>Math.cos(t*Math.PI/180);
const variants=[{}, {reverse:true,flip:true}, {chain:true}, {chain:true,reverse:true,flip:true}];
test('[Sphere cross] cos36 cos72 = cos60 squared gives a moving scale; a same-side angle pins it',()=>{
  const table=[[90,90,90],[90,36,60],[90,60,72]];
  for(const opts of variants)for(const t of [.86,.94]) {
    const xs=[0,t,.5*t/cosd(36)],ys=[0,cosd(36)/t,.5/t];
    const {f,lines}=labelledCross(xs.map(x=>[x,Math.sqrt(1-x*x),0]),ys.map(y=>[y,0,Math.sqrt(1-y*y)]),table,opts);
    const d=expectDefinition(f,{dof:1});assert.equal(d.solution.certificate.networks[0].proof,'cross-scale');
    const angle=Math.acos(Math.sqrt(1-t*t));
    f.ok('dim.setAngle',lines[0],lines[1],!!opts.flip!==!!opts.chain?Math.PI-angle:angle);
    expectDefinition(f,{dof:0});f.ok('history.undo');expectDefinition(f,{dof:1});
  }
});
const tetraSigns=[[1,1,1],[1,-1,-1],[-1,1,-1],[-1,-1,1]];
function rectangleCross(n,branch,opts,m=4,arc=20) {
  const angles=[arc,120-arc,120+arc,90];
  const [x,y,z]=angles.slice(1).map(d=>(cosd(arc)+cosd(d))/2),k=1+x*x-(y+z)**2;
  const t=(k+branch*Math.sqrt(k*k-4*x*x))/2;
  const a=[Math.sqrt(t),Math.sqrt((1-t)*y/(y+z)),Math.sqrt((1-t)*z/(y+z))],b=a.map((e,j)=>[x,y,z][j]/e);
  const side=l=>tetraSigns.map(r=>r.map((s,j)=>s*l[j]));
  const labels=tetraSigns.map((_,i)=>tetraSigns.slice(0,n).map((_,j)=>angles[i^j]));
  return labelledCross(side(a).slice(0,m),side(b).slice(0,n),labels.slice(0,m),opts);
}
test('[Sphere cross] a moving rectangle has full cross rank, even with sixteen fixed angles',()=>{
  for(const n of [3,4])for(const opts of variants) {
    const witnesses=[1,-1].map(branch=>{
      const {f,lines}=rectangleCross(n,branch,opts),d=expectDefinition(f,{dof:1});
      assert.equal(d.solution.certificate.networks[0].proof,'cross-rectangle');
      assert.ok(f.api.snapshot().points.some(p=>!p.fixed));
      const g=fixture();g.ok('file.open',f.ok('file.save'));expectDefinition(g,{dof:1});
      return pairCosine(f,lines[0],lines[1]);
    });
    assert.ok(Math.abs(witnesses[0]-witnesses[1])>.1);
  }
});
test('[Sphere cross] same topology with only two unsigned labels is rigid, including sign and mother changes',()=>{
  const labels=[[60,60,45],[60,120,135],[120,60,135],[120,120,45]];
  for(const opts of variants) {
    const {f}=labelledCross(labels.map(r=>r.map(cosd)),[[1,0,0],[0,1,0],[0,0,1]],labels,opts);
    const d=expectDefinition(f,{dof:0});assert.equal(d.solution.certificate.networks[0].proof,'cross-finite');
    assert.equal(d.solution.cardinality,'finite');assert.ok(f.api.snapshot().points.slice(1).every(p=>p.fixed));
  }
});
test('[Sphere cross] three signed profiles suffice for a rectangle, including both assembly witnesses',()=>{
  for(const opts of variants)for(const branch of [-1,1]) {
    const {f}=rectangleCross(3,branch,opts,3),d=expectDefinition(f,{dof:1});
    assert.equal(d.solution.certificate.networks[0].proof,'cross-rectangle');
    const g=fixture();g.ok('file.open',f.ok('file.save'));expectDefinition(g,{dof:1});
  }
});
test('[Sphere cross] constant diagonal angle moves even at the ends of its interval',()=>{
  for(const opts of variants)for(const x of [-.5,0,.5]) {
    const p=Math.sqrt((1+x)/2),q=Math.sqrt((1-x)/2),r=.5/p,s=.5/q;
    const h=Math.sqrt(1-r*r),k=Math.sqrt(1-s*s),c=Math.acos(1/Math.sqrt(3))*180/Math.PI;
    const u=[[-h/r/Math.sqrt(3),-k/s/Math.sqrt(3),1/Math.sqrt(3)],[p,q,0],[p,-q,0]];
    const {f}=labelledCross(u,[[0,0,1],[r,0,h],[0,s,k]],[[c,90,90],[90,60,60],[90,60,120]],opts);
    const d=expectDefinition(f,{dof:1});assert.equal(d.solution.certificate.networks[0].proof,'cross-diagonal');
    geometry(f.api);
  }
});
const triProfiles=[[60,60,45],[60,120,135],[120,60,135]],axes3=[[1,0,0],[0,1,0],[0,0,1]];
test('[Sphere cross] two magnitudes do not imply a motion on a three by three graph',()=>{
  for(const opts of variants) {
    const {f}=labelledCross(triProfiles.map(r=>r.map(cosd)),axes3,triProfiles,opts);
    assert.equal(expectDefinition(f,{dof:0}).solution.certificate.networks[0].proof,'cross-finite');
    assert.ok(f.api.snapshot().points.slice(1).every(p=>p.fixed));
  }
});
test('[Sphere cross] remove and restore one edge without assuming a complete graph or a unique shape',()=>{
  for(const n of [3,5])for(const reverse of [false,true]) {
    const edges=[0,1,2].flatMap(i=>Array.from({length:n},(_,j)=>[i,3+j]));
    const {f,lines}=hinged(edges,reverse),d=expectDefinition(f,{dof:0});
    assert.equal(d.solution.uniqueness,'undetermined');
    f.ok('dim.removeAngle',lines[0],lines[4]);expectDefinition(f,{dof:n===3?1:0});
    f.ok('history.undo');expectDefinition(f,{dof:0});
  }
});

// A chain of complete crosses sharing only unannotated pairs. No triangles.
function joinedCrosses(n,reverse=false) {
  const edges=[];
  for(let i=0;i<n;i++)for(const a of [i,i+1,i+2])for(let j=0;j<3;j++)edges.push([a,n+2+i*3+j]);
  return hinged(edges,reverse);
}
test('[Sphere closure] unmarked interfaces propagate finite shapes without extra input angles',()=>{
  for(const n of [2,4])for(const reverse of [false,true]) {
    const {f,lines}=joinedCrosses(n,reverse),d=expectDefinition(f,{dof:0});
    assert.equal(d.solution.cardinality,'finite');assert.equal(geometry(f.api).doc.pairs.length,9*n);
    assert.equal(d.solution.certificate.closures[0].vertices.length,4*n+2);
    assert.ok(f.api.snapshot().points.slice(1).every(p=>p.fixed));
    f.ok('dim.removeAngle',lines[0],lines[n+2]);expectDefinition(f,{dof:0});
    f.ok('dim.removeAngle',lines[0],lines[n+3]);expectDefinition(f,{dof:1});
    f.ok('history.undo');expectDefinition(f,{dof:0});f.ok('history.redo');expectDefinition(f,{dof:1});
  }
});
test('[Sphere closure] two shared indices can still be a single hinge axis',()=>{
  const labels=[triProfiles[0],...triProfiles],u=labels.map(r=>r.map(cosd));
  const rows=[];
  for(const [i,r] of labels.entries())for(let j=0;j<3;j++)rows.push([i,6+j,r[j]],[i<2?i:i+2,9+j,r[j]]);
  for(const opts of variants) {
    const {f}=angleFixture([...u,...u.slice(2),...axes3,...axes3],rows.slice(),opts);
    const d=f.ok('model.definition');assert.notEqual(d.mobility,'full');assert.notEqual(d.dof,0);
    assert.ok(f.api.snapshot().points.slice(1).some(p=>!p.fixed));
  }
});

test('[Sphere cross] an off-grid rectangle is not rounded into a proof of rigidity or motion',()=>{
  for(const opts of variants) {
    const {f}=rectangleCross(3,1,opts,3,20.00000004),d=f.ok('model.definition');
    assert.equal(d.dof,null);assert.equal(d.mobility,'undetermined');assert.deepEqual(d.redundant,[]);
    geometry(f.api);
  }
});
test('[Sphere closure] wheel proof records each added direction once, without prefix snapshots',()=>{
  const {f}=hinged(wheel(0,Array.from({length:16},(_,i)=>i+1))),d=expectDefinition(f,{dof:0});
  const {seeds,joins}=d.solution.certificate.closures[0];
  assert.equal(seeds.length,1);assert.equal(joins.length,1);
  const [join]=joins,seen=new Set(seeds[0]);
  for(const {axis,shared} of [...join.steps,join]) {
    assert.equal(shared.length,2);assert.ok(shared.every(id=>seen.has(id)));assert.ok(!seen.has(axis));seen.add(axis);
  }
  assert.deepEqual([...seen],join.result);assert.equal(seen.size,17);
});

// No triangles or pre-rigid subblocks: successive unmarked direction pairs
// share all four cross angles. Angles are assembled before touching the API.
function contactCycle(u,opts,label) {
  const rows=[];
  for(let a=0;a<u.length;a++)for(let j=0;j<2;j++) {
    const b=(a-a%2+2+j)%u.length;
    rows.push([a,b,label(a,b)]);
  }
  return angleFixture(u,rows,opts);
}
function linkedPairs(n,order,opts,arc=60) {
  const v=order?[[2,1,3],[-1,2,4],[1,2,-3],[3,0,-1]]:[[1,1,0],[1,-1,0],[1,0,1],[0,0,1]];
  v.push([1,2,3],[4,2,1],[2,5,1],[3,-1,2],[3,4,2],[-1,3,4]);
  for(let i=5;i<n;i++)v.push(v[4+2*(i%2)],v[5+2*(i%2)]);
  const u=v.map(r=>r.map(x=>x/Math.hypot(...r)));
  if(!order && arc!==60) {
    const x=Math.SQRT2*cosd(arc);u[1]=[x,-Math.sqrt(1-x*x),0];
  }
  return contactCycle(u,opts,(a,b)=>!order && a<2?(b===3?90:a?arc:60):
    Math.acos(u[a].reduce((s,x,k)=>s+x*u[b][k],0))*180/Math.PI);
}
function movingPairs(t,opts,coincident) {
  const u=[],labels=[36,60,55];
  for(let i=0;i<labels.length;i++) {
    for(const s of [1,coincident && i===0?1:-1])u.push([t,s*Math.sqrt(1-t*t),0]);
    for(const d of [labels[i],labels[(i+1)%labels.length]]) {
      const x=cosd(d)/t;u.push([x,0,Math.sqrt(1-x*x)]);
    }
  }
  return contactCycle(u,opts,(a,b)=>{const k=a%4<2?b:a;return labels[((k>>2)+k%2)%labels.length];});
}
function turnPairs(n,opts) {
  const u=[];
  for(let i=0;i<n;i++) {
    const a=2*Math.PI*i/n,c=Math.cos(a),s=Math.sin(a);
    u.push([c,s,0],[-s,c,1].map(x=>x/Math.SQRT2));
  }
  return contactCycle(u,opts,(a,b)=>Math.acos(u[a].reduce((s,x,k)=>s+x*u[b][k],0))*180/Math.PI);
}
function sparseScale(t,opts,offset=0) {
  const labels=[60,55,50,60,55,50],u=[];
  for(const d of labels) {
    const y=Math.sqrt(1-t*t);
    for(const s of [1,-1])u.push(u.length%4<2?[t,s*y,0]:[t,0,s*y]);
    t=cosd(d)/t;
  }
  if(offset)u[0]=[u[0][0],u[0][1]*Math.cos(offset),u[0][1]*Math.sin(offset)];
  return contactCycle(u,opts,(a,b)=>offset && (a===0 || b===0)?Math.acos(u[a].reduce((s,x,k)=>s+x*u[b][k],0))*180/Math.PI:labels[a>>1]);
}
test('[Sphere invariants] degree transport pins a closed component with no rigid seed',()=>{
  for(const opts of variants)for(const n of [5,8]) {
    const {f,lines}=linkedPairs(n,false,opts),d=expectDefinition(f,{dof:0});
    const [loop]=d.solution.certificate.closures[0].loops;
    assert.equal(loop.proof,'degree');assert.equal(loop.pairs.length,n);assert.equal(Math.abs(loop.defect),1);
    assert.equal(d.solution.cardinality,'finite');assert.notEqual(d.solution.uniqueness,'unique');
    const {snap,doc}=geometry(f.api);assert.ok(snap.points.slice(1).every(p=>p.fixed));
    if(!opts.chain)assert.equal(doc.pairs.length,4*n,'no extra dimensions');
    const saved=f.ok('file.save');
    for(const a of [0,1])for(const b of [2,3])f.ok('dim.removeAngle',lines[a],lines[b]);
    expectDefinition(f,{dof:1});
    for(let i=0;i<4;i++)f.ok('history.undo');
    expectDefinition(f,{dof:0});assert.equal(f.ok('file.save'),saved);
  }
});
test('[Sphere invariants] strict order reversal is local; it cannot assert global finiteness',()=>{
  for(const opts of variants)for(const n of [5,7]) {
    const {f}=linkedPairs(n,true,opts),d=expectDefinition(f,{dof:0});
    const c=d.solution.certificate,[loop]=c.closures[0].loops;
    assert.equal(loop.proof,'order');assert.equal(loop.pairs.length,n);
    assert.equal(c.branch.domain,'current-open-branch');assert.equal(d.solution.cardinality,'undetermined');
    const g=fixture();g.ok('file.open',f.ok('file.save'));expectDefinition(g,{dof:0});
  }
});
test('[Sphere invariants] a near grid projection has a local secant proof, never a degree drop',()=>{
  for(const opts of variants) {
    const {f}=linkedPairs(5,false,opts,60.00000004),d=expectDefinition(f,{dof:0});
    const c=d.solution.certificate;
    assert.equal(c.branch.domain,'current-open-branch');assert.equal(d.solution.cardinality,'undetermined');
    assert.deepEqual(c.closures[0].loops.map(x=>x.proof),['secant']);assert.deepEqual(d.redundant,[]);
  }
});
test('[Sphere invariants] sign-balanced circuits close by finite secants, even at equal gain by support',()=>{
  for(const opts of variants)for(const [n,proof] of [[6,'secant'],[8,'secant'],[5,'support'],[7,'support']]) {
    const {f,lines}=proof==='secant'?linkedPairs(n,true,opts):turnPairs(n,opts);
    const d=expectDefinition(f,{dof:0}),c=d.solution.certificate,[loop]=c.closures[0].loops;
    assert.equal(loop.proof,proof);assert.equal(loop.pairs.length,n);
    assert.equal(c.branch.domain,'current-open-branch');assert.equal(d.solution.cardinality,'undetermined');
    const {snap,doc}=geometry(f.api);assert.ok(snap.points.slice(1).every(p=>p.fixed));
    if(!opts.chain)assert.equal(doc.pairs.length,4*n);
    const saved=f.ok('file.save');
    for(const a of [0,1])for(const b of [2,3])f.ok('dim.removeAngle',lines[a],lines[b]);
    expectDefinition(f,{dof:1});
    for(let i=0;i<4;i++)f.ok('history.undo');
    expectDefinition(f,{dof:0});assert.equal(f.ok('file.save'),saved);
  }
});
test('[Sphere invariants] sparse perpendicular planes carry one real motion through identical angles',()=>{
  for(const opts of variants) {
    const dots=[.72,.76].map(t=>{
      const {f}=sparseScale(t,opts),d=expectDefinition(f,{dof:1}),c=d.solution.certificate;
      const [net]=c.networks;assert.equal(net.proof,'plane-scale');assert.equal(net.steps.length,8);
      const known=new Set(net.seed);
      for(const [a,b,w,v] of net.steps){assert.ok([a,b,w].every(x=>known.has(x)));assert.ok(!known.has(v));known.add(v);}
      assert.equal(known.size,12);assert.equal(c.branch.domain,'current-open-branch');
      const {vectors,snap}=geometry(f.api),v=[...vectors.values()];if(opts.reverse)v.reverse();
      assert.ok(snap.points.slice(1).every(p=>!p.fixed));
      const dot=Math.abs(v[0].reduce((s,x,k)=>s+x*v[1][k],0));near(dot,2*t*t-1);
      const g=fixture();g.ok('file.open',f.ok('file.save'));expectDefinition(g,{dof:1});return dot;
    });
    assert.ok(dots[1]-dots[0]>.1);
  }
});
test('[Sphere invariants] one extra cross angle preserves scale, one same-plane angle locks it',()=>{
  for(const opts of variants) {
    const {f,lines}=sparseScale(.72,opts),saved=f.ok('file.save');
    for(const [j,dof] of [[6,1],[4,0]]) {
      const a=lines[0],b=lines[j];
      f.ok('dim.setAngle',a,b,Math.acos(pairCosine(f,a,b)));
      expectDefinition(f,{dof});
      f.ok('dim.removeAngle',a,b);expectDefinition(f,{dof:1});
    }
    assert.equal(f.ok('file.save'),saved);
  }
});
test('[Sphere invariants] a near rank-one contact proves neither motion nor rigidity by rounding',()=>{
  for(const opts of variants) {
    const {f}=sparseScale(.72,opts,1e-6),d=f.ok('model.definition');
    assert.equal(d.dof,null);assert.equal(d.mobility,'undetermined');assert.deepEqual(d.redundant,[]);
    geometry(f.api);expectDefinition(sparseScale(.72,opts,.2).f,{dof:0});
  }
});
test('[Sphere invariants] balanced transport preserves a real scale motion, even with a collapsed pair',()=>{
  for(const opts of variants)for(const coincident of [false,true]) {
    const dots=[.87,.94].map(t=>{
      const {f}=movingPairs(t,opts,coincident);expectDefinition(f,{dof:1});
      const {vectors}=geometry(f.api),v=[...vectors.values()];if(opts.reverse)v.reverse();
      const x=Math.abs(v[4].reduce((sum,a,i)=>sum+a*v[5][i],0));near(x,2*t*t-1);return x;
    });
    assert.ok(Math.abs(dots[0]-dots[1])>.2,'same driving angles, different relative shapes');
  }
});

// Independent oracles: orthogonality fixes the sum of squared projections,
// not a pose. Construct different assemblies before applying any equations.
const orthogonal=[[1,0,0],[0,1,0],[0,0,1]],rightAngles=[[0,1,90],[1,2,90],[0,2,90]];
function isolatedShape(f) {
  const d=expectDefinition(f,{dof:0});
  assert.equal(d.solution.cardinality,'undetermined','local isolation does not count other assemblies');
  assert.equal(d.solution.uniqueness,'undetermined');
  assert.ok(geometry(f.api).snap.points.slice(1).every(p=>p.fixed));
}
test('[Joint relations] a common projection is a parameter, not three captured dimensions',()=>{
  for(const {chain,reverse} of variants)for(const side of [1,-1]) {
    const p=[1,1,chain?-1:1].map(x=>side*x/Math.sqrt(3));
    const {f,lines}=angleFixture([...orthogonal,p],[...rightAngles],{chain,reverse});
    f.ok('rel.equalAngles',orthogonal.map((_,i)=>[lines[i],lines[3]]));
    // 3x²=1; either sign is isolated. A free length is still independent.
    isolatedShape(f);near(pairCosine(f,lines[0],lines[3]),side/Math.sqrt(3));
    f.ok('dim.remove',lines[3],'r');const d=expectDefinition(f,{dof:1});assert.equal(d.angularDof,0);
    f.ok('history.undo');isolatedShape(f);
    const g=fixture();g.ok('file.open',f.ok('file.save'));isolatedShape(g);
  }
});
test('[Joint relations] shared angle between different pairs closes through their mutual projection',()=>{
  const t=Math.SQRT1_2;
  for(const {chain,reverse} of variants) {
    const {f,lines}=angleFixture([...orthogonal,[t,0,t],[t,t,0]],
      [...rightAngles,[1,3,90],[2,4,90],[3,4,60]],{chain,reverse});
    f.ok('rel.equalAngles',[[lines[0],lines[3]],[lines[0],lines[4]]]);
    // P·Q=x²=1/2. The two off-axis heights are independent signs, not DOFs.
    isolatedShape(f);near(pairCosine(f,lines[3],lines[4]),.5);
  }
});
test('[Joint relations] both inward contact and transverse heights admit an actual common motion',()=>{
  for(const {reverse} of [{},{reverse:true}])for(const x of [-Math.SQRT1_2,-.5,.5,Math.SQRT1_2]) {
    const p=[x,x,Math.sqrt(Math.max(0,1-2*x*x))];
    const {f,lines}=angleFixture([...orthogonal.slice(0,2),p],[[0,1,90]],{reverse});
    f.ok('rel.equalAngles',[[lines[0],lines[2]],[lines[1],lines[2]]]);
    const d=expectDefinition(f,{dof:1});assert.equal(d.solution.cardinality,'continuous');
    near(pairCosine(f,lines[0],lines[2]),x);
  }
});
test('[Joint relations] half-angle labels are reduced algebraically, even at zero projection',()=>{
  for(const angle of [7.5,22.5,56.25,135]) {
    const a=angle*Math.PI/180;
    const {f,lines}=angleFixture([orthogonal[0],[Math.cos(a),Math.sin(a),0],orthogonal[2]],[[0,1,angle]]);
    f.ok('rel.equalAngles',[[lines[0],lines[2]],[lines[1],lines[2]]]);
    expectDefinition(f,{dof:1});near(pairCosine(f,lines[0],lines[2]),0);
  }
});
test('[Joint relations] a dependent closure preserves motion on a common height sheet',()=>{
  for(const {chain,reverse} of variants)for(const x of [-.4,.5]) {
    const h=Math.sqrt(.75-x*x),p=[x,.5,h],q=[x,-.5,h];
    const {f,lines}=angleFixture([...orthogonal.slice(0,2),p,q],
      [[0,1,90],[1,2,60],[1,3,120],[2,3,60]],{chain,reverse});
    f.ok('rel.equalAngles',[[lines[0],lines[2]],[lines[0],lines[3]]]);
    // P·Q=x²−1/4+h²=1/2 throughout the interval, not just at this sample.
    expectDefinition(f,{dof:1});near(pairCosine(f,lines[0],lines[3]),x);
  }
});
test('[Joint relations] opposite heights leave a nonconstant closing condition',()=>{
  for(const {chain,reverse} of variants)for(const [x,angle] of [[.5,120],[Math.SQRT1_2,90]]) {
    const h=Math.sqrt(.75-x*x),p=[x,.5,h],q=[x,-.5,-h];
    const {f,lines}=angleFixture([...orthogonal.slice(0,2),p,q],
      [[0,1,90],[1,2,60],[1,3,120],[2,3,angle]],{chain,reverse});
    f.ok('rel.equalAngles',[[lines[0],lines[2]],[lines[0],lines[3]]]);
    // P·Q=2x²−1. Equal projections alone cannot choose both heights independently.
    isolatedShape(f);near(pairCosine(f,lines[0],lines[3]),x);
  }
});
test('[Direction product] remote equal angles preserve fixed-factor redundancy and its support',()=>{
  for(const reverse of [false,true])for(const planar of [false,true]) {
    const fixed=planar?Array.from({length:6},(_,i)=>[Math.cos(i*Math.PI/18),Math.sin(i*Math.PI/18),0]):
      [[1,0,0],[-.5,Math.sqrt(.75),0],[-.5,-Math.sqrt(.75),0],[0,0,1]],n=fixed.length;
    const rows=planar?fixed.flatMap((_,i)=>Array.from({length:i},(_,j)=>[i,j,10*(i-j)]).filter(([i,j])=>(i+j)%2)):
      [[0,1,120],[0,2,120],[1,2,120],[0,3,90],[1,3,90],[2,3,90]];
    const {f,lines}=angleFixture([...fixed,...orthogonal,Array(3).fill(1/Math.sqrt(3))],
      [...rows,...rightAngles.map(([i,j,a])=>[n+i,n+j,a])],{reverse});
    const before=expectDefinition(f,{dof:5,over:true}).redundant;
    assert.equal(before.length,planar?3:1);
    f.ok('rel.equalAngles',[0,1,2].map(i=>[lines[n+i],lines[n+3]]));
    const verify=()=>assert.deepEqual(expectDefinition(f,{dof:3,over:true}).redundant,before);
    verify();f.ok('history.undo');expectDefinition(f,{dof:5,over:true});f.ok('history.redo');verify();
    f.ok('file.open',f.ok('file.save'));verify();
  }
});

function coupledFrames(angle,opts) {
  const d=Math.cos(angle*Math.PI/180),b=(1-d+Math.sqrt((1-d)*(1+3*d)))/2,c=1-d-b;
  return angleFixture([...orthogonal,[d,b,c],[c,d,b],[b,c,d]],
    [...rightAngles,...rightAngles.map(([i,j,a])=>[3+i,3+j,a]),[0,3,angle],[1,4,angle],[2,5,angle]],opts);
}
test('[Joint relations] two triads: fixed diagonal determines squared axis components, not handedness',()=>{
  for(const opts of variants)for(const angle of [45,60,75]) {
    const {f,lines}=coupledFrames(angle,opts);isolatedShape(f);
    const before=f.ok('file.save');f.ok('dim.removeAngle',lines[2],lines[5]);expectDefinition(f,{dof:1});
    assert.ok(geometry(f.api).snap.points.slice(1).some(p=>!p.fixed));
    f.ok('history.undo');isolatedShape(f);assert.equal(f.ok('file.save'),before);
    const g=fixture();g.ok('file.open',before);isolatedShape(g);
  }
});
test('[Joint relations] a near-grid target cannot silently acquire an exact certificate',()=>{
  const {f,lines}=coupledFrames(60.00000004,{}),d=f.ok('model.definition');
  assert.equal(d.dof,null);assert.equal(d.state,'undetermined');assert.equal(d.equation,'consistent');
  f.ok('dim.remove',lines[3],'r');
  const free=expectDefinition(f,{dof:null});
  assert.equal(free.lengthDof,1);assert.equal(free.solution.cardinality,'continuous');
  assert.equal(free.solution.uniqueness,'multiple');assert.ok(free.issues.length);
  f.ok('history.undo');assert.equal(f.ok('model.definition').solution.uniqueness,'undetermined');
});

// Equations are generated by the public equal-angle action. Digits denote
// shared cosines against an orthogonal triad; '-' is an unmarked projection.
function portFixture(pattern,values,{reverse,chain,flip}={}) {
  const groups=values.map(()=>[]),vectors=[...orthogonal];
  const sign=i=>flip && i%3===1?-1:1;
  for(const word of pattern) {
    const j=vectors.length;
    const p=[...word].map((k,i)=>{
      if(k==='-')return 0;
      groups[k].push([i,j]);
      return values[k]*sign(i)*sign(j)*(chain && j-i===1?-1:1);
    });
    const h=word.indexOf('-');if(h>=0)p[h]=Math.sqrt(Math.max(0,1-p.reduce((s,x)=>s+x*x,0)));
    vectors.push(p);
  }
  const {f,lines}=angleFixture(vectors,[...rightAngles],{reverse,chain,flip});
  if(reverse)groups.reverse();
  for(const group of groups)f.ok('rel.equalAngles',group.map(([i,j])=>[lines[i],lines[j]]));
  return {f,lines};
}
test('[Joint ports] two independent readings, a curve, and an isolated intersection',()=>{
  for(const opts of variants) {
    const t=1/Math.sqrt(3);
    // Same observed values throughout: x=y does not itself constitute an equation.
    for(const [pattern,dof] of [[['01-','01-'],2],[['011','01-'],1],[['011','001'],0]]) {
      const {f,lines}=portFixture(pattern,[t,t],opts);
      if(dof)expectDefinition(f,{dof});else {
        isolatedShape(f);
        const before=f.ok('file.save');f.ok('dim.remove',lines[0],'r');
        assert.equal(expectDefinition(f,{dof:1}).angularDof,0);
        f.ok('history.undo');isolatedShape(f);assert.equal(f.ok('file.save'),before);
        const g=fixture();g.ok('file.open',before);isolatedShape(g);
      }
    }
  }
});
test('[Joint ports] three coupled readings: dependent rows do not consume three freedoms',()=>{
  for(const opts of variants) {
    // Cyclic permutations all give x²+y²+z²=1. Repeated entries instead
    // give 2x²+y²=2y²+z²=2z²+x²=1, whose only squared solution is 1/3.
    for(const x of [.25,.5]) {
      const {f}=portFixture(['012','120','201'],[x,.5,Math.sqrt(.75-x*x)],opts);
      assert.equal(expectDefinition(f,{dof:2}).solution.cardinality,'continuous');
    }
    isolatedShape(portFixture(['001','112','220'],Array(3).fill(1/Math.sqrt(3)),opts).f);
  }
});
test('[Joint ports] zero reading and simultaneous contacts admit actual motions',()=>{
  for(const opts of variants) {
    for(const x of [0,1e-7,-.4])expectDefinition(portFixture(['011','01-'],[x,Math.sqrt((1-x*x)/2)],opts).f,{dof:1});
    for(const t of [.6,1])expectDefinition(portFixture(['01-','01-'],[.6*t,.8*t],opts).f,{dof:2});
  }
});
test('[Joint ports] opposite sheets cut a circle while coincident sheets leave two readings',()=>{
  for(const reverse of [false,true])for(const side of [1,-1]) {
    const h=Math.SQRT1_2;
    const {f,lines}=angleFixture([...orthogonal,[.5,.5,h],[.5,.5,side*h]],[...rightAngles],{reverse});
    for(let i=0;i<2;i++)f.ok('rel.equalAngles',[[lines[i],lines[3]],[lines[i],lines[4]]]);
    expectDefinition(f,{dof:2});
    f.ok('dim.setAngle',lines[3],lines[4],side===1?0:Math.PI/2);
    const d=f.ok('model.definition');assert.equal(d.dof,side===1?2:1);assert.equal(d.mobility,'under');
    f.ok('history.undo');expectDefinition(f,{dof:2});
  }
});
function productGraph(values,edges,{reverse,chain,turn=0}={}) {
  // Alternating planes: inner products on opposite shores are exactly xi*xj.
  const vectors=[...orthogonal],rows=[...rightAngles],id=i=>3+2*i;
  for(const [i,x] of values.entries())for(const s of [1,-1]) {
    const h=s*Math.sqrt(1-x*x);
    rows.push([i%2?2:1,vectors.length,90]);vectors.push(i%2?[x,h,0]:[x,0,h]);
  }
  for(const [i,j] of edges)rows.push([id(i),id(j),values[i]*values[j]===0?90:values[i]*values[j]>0?60:120]);
  const c=Math.cos(turn),s=Math.sin(turn);
  const {f,lines}=angleFixture(vectors.map(([x,y,z])=>[c*x+s*z,y,c*z-s*x]),rows,{reverse,chain});
  const groups=values.map((_,i)=>[id(i),id(i)+1]);if(reverse)groups.reverse();
  for(const group of groups)f.ok('rel.equalAngles',group.map(i=>[lines[0],lines[i]]));
  values.forEach((x,i)=>near(pairCosine(f,lines[0],lines[id(i)]),x));
  return {f,mirror:lines[4],lines:values.map((_,i)=>lines[id(i)])};
}
test('[Joint ports] product xy is one column, x² and xy together determine both readings',()=>{
  for(const reverse of [false,true])for(const x of [.8,Math.sqrt(.75)]) {
    const {f,lines:[a,b],mirror}=productGraph([x,.5/x],[[0,1]],{reverse});
    expectDefinition(f,{dof:1});near(pairCosine(f,a,b),.5);
    if(x>.85){f.ok('dim.setAngle',a,mirror,Math.PI/3);isolatedShape(f);}
  }
});
test('[Joint ports] an unmarked bridge remains an observable, never a saved lock',()=>{
  for(const reverse of [false,true])for(const b of [.3,.7]) {
    const {f,lines}=angleFixture(tetraSigns.map(([x,y,z])=>[.45*x,b*y,Math.sqrt(1-.45**2-b*b)*z]),[],{reverse});
    for(const [a,c] of [[0,1],[1,2]])f.ok('rel.equalAngles',[[lines[a],lines[c]],[lines[a+2],lines[(c+2)%4]]]);
    // 4 axes minus a common rotation and two independent opposite-edge equalities.
    const d=expectDefinition(f,{dof:3});assert.equal(d.solution.certificate.portCount,3);
    assert.equal(geometry(f.api).doc.pairs?.length??0,0);
  }
});

// A product at zero has intersecting real branches, not a double lock.
test('[Joint ports] xy=0 retains one dimension on either branch and at their crossing',()=>{
  for(const reverse of [false,true])for(const [x,y] of [[0,0],[0,.6],[-.4,0],[0,1e-7]]) {
    const {f,lines}=productGraph([x,y],[[0,1]],{reverse});
    expectDefinition(f,{dof:1});f.ok('dim.removeAngle',...lines);expectDefinition(f,{dof:2});
    f.ok('history.undo');expectDefinition(f,{dof:1});
  }
});
test('[Joint ports] a shared zero changes local dimension, a near-zero must not select the crossing',()=>{
  for(const opts of [{},{chain:true,reverse:true}])for(const [v,dof] of [
    [[0,0,0],2],[[.5,0,0],2],[[0,.4,0],1],[[0,1e-7,0],null]
  ]) {
    // xy=yz=0 has a whole plane at y=0, but only the y-axis at y≠0.
    const {f}=productGraph(v,[[0,1],[1,2]],opts);
    const d=expectDefinition(f,{dof});assert.equal(d.solution.cardinality,'continuous');
    if(dof===null)assert.equal(d.issues[0].reason,'variable-zero-cover');
  }
});
const ringEdges=n=>Array.from({length:n},(_,i)=>[i,(i+1)%n]);
test('[Joint ports] minimum cover must contain only current zeros, not every maximum matching works as a lock',()=>{
  for(const [values,dof] of [
    [[1e-7,0,0,0],2], // every minimal cover of K2,2 has size two
    [[0,0,0,0,0,0],3],[[.5,0,0,-.3,0,0],2], // opposite nonzero readings force four zeros
    [[1e-7,0,0,-1e-7,0,0],null],[[.8,.625,.8,.625,0,0],1]
  ]) {
    const {f}=productGraph(values,ringEdges(values.length),{reverse:true});
    expectDefinition(f,{dof});const g=fixture();g.ok('file.open',f.ok('file.save'));expectDefinition(g,{dof});
  }
});
test('[Joint ports] nonzero product loops have one alternating scaling until a square is pinned',()=>{
  for(const opts of [{},{reverse:true,turn:.64},{chain:true,reverse:true}])for(const n of [4,6]) {
    const x=Math.sqrt(.75),v=Array.from({length:n},(_,i)=>i%2?.5/x:i?-x:x);
    const {f,lines,mirror}=productGraph(v,ringEdges(n),opts);
    expectDefinition(f,{dof:1});const saved=f.ok('file.save');
    f.ok('dim.setAngle',lines[0],mirror,(opts.chain?120:60)*Math.PI/180);isolatedShape(f);
    f.ok('history.undo');expectDefinition(f,{dof:1});assert.equal(f.ok('file.save'),saved);
    f.ok('history.redo');isolatedShape(f);
  }
});

test('[Joint blocks] two projection relations share their reading, not their relative orientation',()=>{
  for(const hinge of [false,true])for(const shared of [false,true])for(const pin of [false,true]) {
    // 3x²=1 on a full triad pins the other reading only if the group crosses blocks.
    const x=pin?1/Math.sqrt(3):.42,p=[x,x,Math.sqrt(1-2*x*x)];
    const vectors=[...orthogonal,p,...orthogonal.slice(hinge?1:0),p];
    const [a,b,c,d]=hinge?[0,4,5,6]:[4,5,6,7];
    const {f,lines}=angleFixture(vectors,[...rightAngles,[a,b,90],[b,c,90],[a,c,90]],{reverse:pin});
    const groups=[(pin?[0,1,2]:[0,1]).map(i=>[lines[i],lines[3]]),[a,b].map(i=>[lines[i],lines[d]])];
    for(const g of shared?[groups.flat()]:groups)f.ok('rel.equalAngles',g);
    const dof=(hinge?1:3)+(shared?1:2)-Number(pin);
    const cert=expectDefinition(f,{dof}).solution.certificate;
    assert.equal(cert.portCount,shared?1:2);assert.equal(cert.blockOffset,hinge?1:3);
    if(hinge && shared && pin) {
      f.ok('dim.setAngle',lines[1],lines[c],Math.PI/2);isolatedShape(f);
      f.ok('history.undo');expectDefinition(f,{dof:1});
    }
  }
});
test('[Joint blocks] adding an unconnected arm, a bridge or a fixed block preserves the existing fibre',()=>{
  for(const opts of [{},{chain:true,reverse:true}]) {
    const {f,lines}=productGraph([.8,.625,.8,.625],ringEdges(4),opts);
    const arm=[O,f.ok('draw.extend',O,[3,1,4])];
    assert.equal(expectDefinition(f,{dof:4}).lengthDof,1);
    f.ok('dim.setLength',arm,Math.sqrt(26));expectDefinition(f,{dof:3});
    // A fixed bridge does not need to be on the algebraic angle grid.
    f.ok('dim.setAngle',arm,lines[0],Math.acos(pairCosine(f,arm,lines[0])));expectDefinition(f,{dof:2});
    const a=[O,f.ok('draw.extend',O,[1,-3,0])],b=[O,f.ok('draw.extend',O,[6,2,-5])];
    for(const line of [a,b])f.ok('dim.setLength',line,line===a?Math.sqrt(10):Math.sqrt(65));
    for(const pair of [[arm,a],[a,b],[b,arm]])f.ok('rel.perpendicular',...pair);
    // The attached triangle is rigid, but can still spin about the arm.
    expectDefinition(f,{dof:3});const g=fixture();g.ok('file.open',f.ok('file.save'));expectDefinition(g,{dof:3});
  }
});
test('[Joint blocks] a locked reading leaves independent contact motion, even about a common axis',()=>{
  for(const hinge of [false,true])for(const reverse of [false,true])for(const angle of [60,90,60.00000004]) {
    const p=Array(3).fill(1/Math.sqrt(3)),t=angle*Math.PI/180;
    const a=hinge?0:4,b=hinge?4:5;
    const vectors=[...orthogonal,p,...(hinge?[]:[orthogonal[0]]),[Math.cos(t),Math.sin(t),0],[Math.cos(t/2),Math.sin(t/2),0]];
    const {f,lines}=angleFixture(vectors,[...rightAngles,[a,b,angle]],{reverse});
    // 3x²=1 is isolated. y=cos(t/2) is at the end of an interval, not isolated.
    const groups=[[0,1,2].map(i=>[lines[i],lines[3]]),[a,b].map(i=>[lines[i],lines[b+1]])];
    if(reverse)groups.reverse();
    for(const group of groups)f.ok('rel.equalAngles',group);
    const dof=hinge?2:4;expectDefinition(f,{dof});
    const g=fixture();g.ok('file.open',f.ok('file.save'));expectDefinition(g,{dof});
  }
});
test('[Joint blocks] a mixed block links both remote readings transitively, not a third independent one',()=>{
  for(const reverse of [false,true]) {
    const p=Array(3).fill(1/Math.sqrt(3)),v=[...orthogonal,p,...orthogonal,p,...orthogonal.slice(0,2),p];
    const {f,lines}=angleFixture(v,[...rightAngles,[4,5,90],[4,6,90],[5,6,90],[8,9,90]],{reverse});
    // 3x²=1; x²+2y²=1. The last two projections see y or a separate z.
    const x=[[0,3],[1,3],[2,3],[4,7]],y=[[5,7],[6,7]],z=[[8,10],[9,10]];
    const mark=g=>f.ok('rel.equalAngles',g.map(([i,j])=>[lines[i],lines[j]]));
    for(const g of reverse?[z,y,x]:[x,y,z])mark(g);
    expectDefinition(f,{dof:7});mark([y[0],z[0]]);expectDefinition(f,{dof:6});
    f.ok('history.undo');expectDefinition(f,{dof:7});
  }
});
test('[Joint blocks] an unproved closure cannot suppress the motion of a separate axis',()=>{
  const {f,lines}=coupledFrames(60.00000004,{});
  const p=[O,f.ok('draw.extend',O,[1,1,1])];f.ok('dim.setLength',p,Math.sqrt(3));
  f.ok('rel.equalAngles',[[lines[0],p],[lines[1],p]]);
  const d=f.ok('model.definition');assert.equal(d.mobility,'undetermined');assert.equal(d.dof,null);
  const a=[O,f.ok('draw.extend',O,[3,1,4])];f.ok('dim.setLength',a,Math.sqrt(26));
  const under=expectDefinition(f,{dof:null});assert.equal(under.issues[0].reason,'partial-direction-product');
  assert.ok(!under.issues[0].refs.some(r=>r.path[0]===a[1].path[0]));
  assert.equal(under.solution.cardinality,'continuous');
});
