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
const {gramBlock,rational,gramReduce,affineDetermines,affineReduce}=new Function(readFileSync(new URL('./engine.js',import.meta.url),'utf8')+';return {gramBlock,rational,gramReduce,affineDetermines,affineReduce};')();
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

// A fixed reference span must survive extra nonchordal links around it.
function spanWheel({scale=1,rotate=p=>p,chain=false,f=fixture()}={}) {
  const vectors=[[1,0,0],[0,1,0],[0,0,1],[.6,.8,0],[.48,-.36,.8],[-.6,-.8,0],[.48,-.36,-.8]];
  let parent=O,p=[0,0,0]; const l=[];
  vectors.forEach((v,i)=>{p=chain?p.map((x,k)=>x+v[k]*scale):v.map(x=>x*scale);const end=f.api.snapshot().points.length>1?f.ok('draw.extend',parent,rotate(p)):f.ok('draw.start',rotate(p));l.push([parent,end]);f.ok('dim.setLength',l[i],scale);if(chain)parent=end;});
  for(const [a,b] of [[0,1],[0,2],[1,2]])f.ok('rel.perpendicular',l[a],l[b]);
  for(let a=3;a<7;a++)for(let b=0;b<3;b++)f.ok('dim.setAngle',l[a],l[b],Math.acos(vectors[a][b]));
  for(const [a,b] of [[3,4],[4,5],[5,6],[6,3]])f.ok('rel.perpendicular',l[a],l[b]);
  return {f,l};
}
test('[Gram span/blocked-reference] a spatial reference fixes missing dots despite a nonchordal surrounding cycle',()=>{
  const vectors=[[1,0,0],[0,1,0],[0,0,1],[.6,.8,0],[.48,-.36,.8],[-.6,-.8,0],[.48,-.36,-.8]],g=(a,b)=>'g:'+Math.min(a,b)+':'+Math.max(a,b);
  const equations=vectors.map((_,i)=>({terms:[[g(i,i),1]],value:1}));
  for(let i=0;i<7;i++)for(let j=0;j<i;j++)if(i<3 || j<3 || [[3,4],[4,5],[5,6],[3,6]].some(p=>p[0]===j&&p[1]===i))equations.push({terms:[[g(i,j),1]],value:vectors[i].reduce((s,x,k)=>s+x*vectors[j][k],0)});
  // Explicit exact zero rows, not the floating arithmetic used by the witness above.
  for(const e of equations)if(Math.abs(e.value)<1e-14)e.value=0;
  const r=gramReduce(equations,vectors.map((_,i)=>i));assert.ok(affineDetermines(r,{terms:[[g(3,5),1]],value:-1}),'missing opposite dot must be determined');
});
for(const options of [{},{scale:100,rotate:([x,y,z])=>[z,-x,y],chain:true}])test('[Gram span/native-drive-'+(options.chain?'cross-parent':'star')+'] reference-complete cyclic structure remains drivable',()=>{
  const {f,l}=spanWheel(options);assert.equal(f.ok('model.definition').dof,0);
  const before=f.api.snapshot().points.map(p=>p.position),p=before[1],target=[-p[1],p[0],p[2]];
  f.ok('edit.move',[l[0][1]],target);assert.equal(f.ok('model.definition').dof,0);
  f.api.snapshot().points[1].position.forEach((x,k)=>near(x,target[k],'actual driven point'));
  assert.ok(f.api.snapshot().points.some((p,i)=>p.position.some((x,k)=>Math.abs(x-before[i][k])>1e-6)),'movement must not be silently ignored');
});

// Second round uses a different cyclic shape, exact input coefficients, lifecycle,
// an open component, antipodal driving and save/reopen. Never freeze the witness.
function exactSpanWheel({lengths=true}={}) {
  const f=fixture(),v=[[1,0,0],[0,1,0],[0,0,1],[.6,.8,0],[.8,.6,0],[.6,.8,0],[.8,.6,0]],l=star(f,v,{lengths});
  for(const [a,b] of [[0,1],[0,2],[1,2]])f.ok('rel.perpendicular',l[a],l[b]);
  for(let a=3;a<7;a++)for(let b=0;b<3;b++)f.ok('dim.setAngle',l[a],l[b],Math.acos(v[a][b]));
  for(const [a,b] of [[3,4],[4,5],[5,6],[6,3]])f.ok('dim.setAngle',l[a],l[b],Math.acos(.96));
  return {f,l};
}
test('[Gram span/round2-plan] exact reference propagation actually eliminates a formerly blocked production solve graph',()=>{
  const {f}=exactSpanWheel(),doc=JSON.parse(f.ok('file.save'));
  const {compileConstraints,sphereProgram}=new Function(readFileSync(new URL('./engine.js',import.meta.url),'utf8')+';return {compileConstraints,sphereProgram};')();
  const compiled=compileConstraints(doc);assert.ok(compiled.rows.some(r=>r.source==='gram-span'),'no span consequences');
  assert.deepEqual(sphereProgram(compiled.document,null,compiled.rows).unresolved,[],'not merely a rigidity label');
  assert.ok(!f.ok('file.save').includes('gram-span'),'derived equations must not become saved constraints');
});
test('[Gram span/round2-free-radii] direction propagation does not silently pin free lengths',()=>{
  const {f,l}=exactSpanWheel({lengths:false});assert.equal(f.ok('model.definition').lengthDof,7);
  const p=f.api.snapshot().points[1].position;f.ok('edit.move',[l[0][1]],[0,1,0]);
  assert.equal(f.ok('model.definition').lengthDof,7);assert.ok(f.api.snapshot().points.slice(1).some(p=>!p.fixed));
});
test('[Gram span/round2-release] removing all equations of one arm restores its two directional freedoms',()=>{
  const {f,l}=exactSpanWheel();for(let b=0;b<3;b++)f.ok('dim.removeAngle',l[3],l[b]);
  f.ok('dim.removeAngle',l[3],l[4]);f.ok('dim.removeAngle',l[3],l[6]);
  assert.equal(f.ok('model.definition').dof,2);assert.equal(f.api.snapshot().points[4].fixed,false);
  f.ok('history.undo');assert.equal(f.ok('model.definition').dof,1);f.ok('history.redo');assert.equal(f.ok('model.definition').dof,2);
});
test('[Gram span/round2-isolation] rotating a rigid residual block leaves an unrelated open arm unchanged',()=>{
  const {f,l}=spanWheel(),end=f.ok('draw.extend',O,[3,4,5]),before=f.api.snapshot().points.find(p=>JSON.stringify(p.ref)===JSON.stringify(end)).position;
  f.ok('edit.move',[l[0][1]],[0,1,0]);
  assert.deepEqual(f.api.snapshot().points.find(p=>JSON.stringify(p.ref)===JSON.stringify(end)).position,before);
});
test('[Gram span/round2-antipode-history] antipodal transport and undo/redo preserve every equation and reach the driver',()=>{
  const {f,l}=spanWheel(),before=f.ok('file.save');f.ok('edit.move',[l[0][1]],[-1,0,0]);
  f.api.snapshot().points[1].position.forEach((x,k)=>near(x,[-1,0,0][k],'antipodal target'));
  const moved=f.ok('file.save');f.ok('history.undo');assert.equal(f.ok('file.save'),before);f.ok('history.redo');assert.equal(f.ok('file.save'),moved);
  f.ok('file.open',JSON.parse(moved));assert.equal(f.ok('model.definition').dof,0);
  f.ok('edit.move',[l[0][1]],[0,-1,0]);f.api.snapshot().points[1].position.forEach((x,k)=>near(x,[0,-1,0][k],'reopened target'));
});
test('[Gram span/round2-new-target] cached rigid placement cannot hide a changed constraint target',()=>{
  const {f,l}=spanWheel();const saved=f.ok('file.save'),before=f.api.snapshot();
  const r=f.api.run('dim.setAngle',l[3],l[0],Math.PI/3);assert.equal(r.ok,false,'an incompatible target was replayed as the old shape');
  assert.ok(['E-CONFLICT','E-SOLVE'].includes(r.code));assert.equal(f.ok('file.save'),saved);assert.deepEqual(f.api.snapshot(),before);
});

// Third round: arbitrary (nonorthogonal) rational reference frames, relabelling,
// and a genuinely inconsistent complete bag containing a valid smaller kernel.
for(const order of [[0,1,2,3,4,5,6],[6,4,1,3,0,5,2],[2,0,5,1,6,3,4]])test('[Gram span/round3-general-frame-'+order.join('')+'] nonorthogonal reference closure recovers every missing cross dot',()=>{
  const vectors=[[2,1,0],[0,3,1],[1,0,4],[1,2,3],[-2,1,2],[3,4,1],[1,-2,5]],g=(a,b)=>'g:'+Math.min(a,b)+':'+Math.max(a,b),label=new Map(order.map((x,i)=>[x,i]));
  const value=(a,b)=>vectors[a].reduce((s,x,k)=>s+x*vectors[b][k],0),eq=[];
  for(let a=0;a<7;a++)for(let b=0;b<=a;b++)if(a===b || a<3 || b<3 || [[3,4],[4,5],[5,6],[3,6]].some(p=>p[0]===b&&p[1]===a))eq.push({terms:[[g(label.get(a),label.get(b)),1]],value:value(a,b)});
  const r=gramReduce(eq,[...label.values()]);
  for(let a=0;a<7;a++)for(let b=0;b<a;b++)assert.ok(affineDetermines(r,{terms:[[g(label.get(a),label.get(b)),1]],value:value(a,b)}),'missing cross dot '+a+':'+b);
});
test('[Gram span/round3-inconsistent-bag] an inconsistent larger bag cannot erase a valid smaller PSD identity',()=>{
  const g=(a,b)=>'g:'+a+':'+b,m=[[1,0,.6,0],[0,1,.8,0],[.6,.8,1,.1],[0,0,.1,1]],eq=[];
  for(let i=0;i<4;i++)for(let j=i;j<4;j++)eq.push({terms:[[g(i,j),1]],value:m[i][j]});
  const reduced=gramReduce(eq,[0,1,2,3]);
  assert.ok(reduced.rows.slice(reduced.rank).some(r=>r.get('')[0]!==0n),'PSD-implied 0=.1 contradiction was lost');
});
test('[Gram span/round3-equivalence] redundant cycle input and its removal preserve the exact canonical affine formula',()=>{
  const {f,l}=exactSpanWheel(),normal=f.ok('model.normalForm').affine;
  for(const [a,b] of [[3,4],[4,5],[5,6],[6,3]])f.ok('dim.removeAngle',l[a],l[b]);
  assert.deepEqual(f.ok('model.normalForm').affine,normal);assert.equal(f.ok('model.definition').dof,0);
});

// Fourth round: drive another axis and isolate a second independently rigid block.
test('[Gram span/round4-nonreference-drive] an outer ray can drive the same certified block',()=>{
  const {f,l}=spanWheel(),target=[0,0,1];f.ok('edit.move',[l[4][1]],target);
  f.api.snapshot().points[5].position.forEach((x,k)=>near(x,target[k],'outer ray target'));assert.equal(f.ok('model.definition').dof,0);
});
test('[Gram span/round4-rigid-isolation] driving one residual block preserves every point of a second rigid block',()=>{
  const {f,l}=spanWheel(),other=spanWheel({f,scale:2,rotate:([x,y,z])=>[z,x,y]}).l;
  const points=()=>f.api.snapshot().points.filter(p=>other.some(line=>JSON.stringify(line[1])===JSON.stringify(p.ref))).map(p=>p.position),before=points();
  f.ok('edit.move',[l[0][1]],[0,1,0]);assert.deepEqual(points(),before,'unrelated rigid block moved');
  assert.equal(f.ok('model.definition').dof,3,'the relative rotation between the two blocks must remain free');
});

test('[Gram span/round5-mixed-residuals] rigid, flexible-cycle and open components retain their independent freedoms',()=>{
  const {f}=spanWheel(),v=[[1,0,0],[0,1,0],[-1,0,0],[0,-1,0]],lines=v.map(p=>[O,f.ok('draw.extend',O,p)]);
  for(const line of lines)f.ok('dim.setLength',line,1);
  for(let i=0;i<4;i++)f.ok('rel.perpendicular',lines[i],lines[(i+1)%4]);
  assert.equal(f.ok('model.definition').dof,4,'one cycle hinge plus three relative rotations');
  const end=f.ok('draw.extend',O,[2,3,4]);f.ok('dim.setLength',[O,end],Math.hypot(2,3,4));
  assert.equal(f.ok('model.definition').dof,6,'an independent fixed-length ray adds two freedoms');
});

// No edge between reference rays: their three mutual angles are outputs.
function metricStar(f,reverse=false) {
  const axes=[[1,0,0],[0,1,0],[0,0,1]], samples=[[.6,.8,0],[.6,-.8,0],[.6,0,.8],[.6,0,-.8],[0,.6,.8],[0,.6,-.8]];
  const l=star(f,[...axes,...samples]);
  for(const j of (reverse?[5,4,3,2,1,0]:[0,1,2,3,4,5]))for(const i of [0,1,2])
    f.ok('dim.setAngle',l[i],l[j+3],Math.acos(samples[j][i]));
  return l;
}
test('[Gram dual/shared unknown metric] eighteen cross relations determine three unmarked angles jointly',()=>{
  const f=fixture(),l=metricStar(f);assert.equal(f.ok('model.definition').dof,0);
  assert.ok(f.api.snapshot().points.slice(1).every(p=>p.fixed));
  for(const [a,b] of [[0,1],[0,2],[1,2]])near(pairCosine(f,l[a],l[b]),0);
});

test('[Gram dual/round2] label order, incompatible projections, target edit and undo',()=>{
  const f=fixture(),l=metricStar(f,true),normal=f.ok('model.normalForm').affine;
  const k=[O,f.ok('draw.extend',O,[0,0,2])];f.ok('dim.setLength',k,2);
  f.ok('rel.perpendicular',l[0],k);f.ok('rel.perpendicular',l[1],k);
  f.reject('E-CONFLICT','rel.perpendicular',l[2],k);
  f.ok('dim.removeAngle',l[1],k);f.ok('dim.setAngle',l[0],k,Math.PI/3);
  near(pairCosine(f,l[0],k),.5);assert.equal(f.ok('model.definition').dof,1);
  f.ok('history.undo');near(pairCosine(f,l[0],k),0);
  assert.deepEqual(metricNormal(),normal);
  function metricNormal(){const g=fixture();metricStar(g);return g.ok('model.normalForm').affine;}
});

test('[Gram dual/new target] rebuild an observed column after changing its transverse sign',()=>{
  const f=fixture(),l=metricStar(f),k=[O,f.ok('draw.extend',O,[.6,.8,0])];
  f.ok('dim.setLength',k,1);
  for(const [j,v] of [.6,.8,0].entries())f.ok('dim.setAngle',k,l[j],Math.acos(v));
  f.ok('dim.setAngle',k,l[1],Math.acos(-.8));
  near(pairCosine(f,k,l[1]),-.8);assert.equal(f.ok('model.definition').dof,0);
  const g=fixture();g.ok('file.open',f.ok('file.save'));near(pairCosine(g,k,l[1]),-.8);
  f.ok('history.undo');near(pairCosine(f,k,l[1]),.8);
});
test('[Gram dual/degenerate] rank-two observations cannot kill the unobserved normal component',()=>{
  const ids=[1,2,3,4,5,6,7],g=(a,b)=>`g:${a}:${b}`,eq=ids.map(i=>({terms:[[g(i,i),1]],value:1}));
  // First and third references may coincide; samples with the same two
  // projections can sit on opposite sides of their plane.
  const columns=[[.6,0,.6],[0,.6,0],[.6,0,.6],[0,.6,0]];
  columns.forEach((c,j)=>c.forEach((v,i)=>eq.push({terms:[[g(i+1,j+4),1]],value:v})));
  assert.ok(!affineDetermines(gramReduce(eq,ids),{terms:[[g(4,6),1]],value:1}));
});


// Zero energy is a PSD-face identity even when no individual radius is fixed.
test('[Gram zero-energy/free-metric] one square of an arbitrary vector sum gives its whole Gram column',()=>{
  const ids=[1,2,3,4,5,6,7],q=[1,-2,3,-4,5,-6],terms=[];
  for(let i=0;i<q.length;i++)for(let j=i;j<q.length;j++)terms.push(['g:'+ids[i]+':'+ids[j],q[i]*q[j]*(i===j?1:2)]);
  const r=gramReduce([{terms,value:0}],ids);
  assert.equal(r.kernels.length,1);
  for(const id of ids)assert.ok(affineDetermines(r,{terms:q.map((v,i)=>['g:'+Math.min(ids[i],id)+':'+Math.max(ids[i],id),v]),value:0}),'missing column '+id);
  assert.equal(affineDetermines(r,{terms:[['g:7:7',1]],value:0}),false,'an unrelated radius stays free');
});
test('[Gram zero-energy/dual-rank] exposing forms have no geometric rank-three bound',()=>{
  const ids=[1,2,3,4,5],r=gramReduce([{terms:ids.slice(0,4).map(i=>['g:'+i+':'+i,1]),value:0}],ids);
  assert.equal(r.kernels.length,4);
  for(const i of ids.slice(0,4))assert.ok(affineDetermines(r,{terms:[['g:'+i+':5',1]],value:0}));
  assert.equal(affineDetermines(r,{terms:[['g:5:5',1]],value:0}),false);
  assert.equal(gramBlock(ids.slice(0,4).map(i=>ids.slice(0,4).map(j=>Number(i===j)))),null,'the geometric Gram rank bound still applies');
});
test('[Gram zero-energy/boundaries] positive energy and indefinite forms cannot issue zero-column identities',()=>{
  const energy=[['g:1:1',1],['g:1:2',2],['g:2:2',1]];
  for(const value of [1,rational(1n,10n**100n)])assert.equal(gramReduce([{terms:energy,value}],[1,2,3]).kernels.length,0);
  assert.equal(gramReduce([{terms:[['g:1:1',1],['g:2:2',-1]],value:0}],[1,2]).kernels.length,0);
  assert.equal(gramReduce([{terms:[['g:1:2',1]],value:0}],[1,2]).kernels.length,0);
});
test('[Gram zero-energy/row-space] invertible input-row changes preserve the canonical closure',()=>{
  const energy=[['g:1:1',1],['g:1:2',-4],['g:2:2',4]],pin=[['g:9:9',1]],ids=[1,2,9];
  const canonical=gramReduce([{terms:energy,value:0},{terms:pin,value:3}],ids);
  const mixed=gramReduce([{terms:[...energy,...pin],value:3},{terms:[...energy.map(([k,v])=>[k,2*v]),...pin.map(([k,v])=>[k,3*v])],value:9}],ids);
  assert.equal(canonical.kernels.length,1);
  assert.deepEqual(mixed.kernels,canonical.kernels);
  assert.deepEqual(mixed.consequences,canonical.consequences);
});
test('[Gram scale/row-space] a hidden shared-scale face yields all column equations',()=>{
  const g=(a,b)=>`g:${Math.min(a,b)}:${Math.max(a,b)}`,ids=[1,2,3,4];
  const eq=[{terms:[[g(1,1),1],[g(2,2),-1]],value:0},
    {terms:[[g(1,2),1],[g(2,2),1]],value:0}];
  const r=gramReduce(eq,ids);
  assert.deepEqual(r.kernels,[{terms:[['1',rational(1)],['2',rational(1)]],value:0}]);
  const total={terms:[[g(1,4),1],[g(2,4),1]],value:0};
  assert.ok(affineDetermines(r,total));
  assert.ok(!affineDetermines(r,{terms:[[g(1,1),1]],value:1}));
  const mixed=[{terms:[...eq[0].terms,...eq[1].terms],value:0},eq[1]];
  assert.deepEqual(gramReduce(mixed,[4,2,3,1]).kernels,r.kernels);
});
test('[Gram scale/gluing] overlapping charts give the full kernel with no fixed lengths',()=>{
  const g=(a,b)=>`g:${Math.min(a,b)}:${Math.max(a,b)}`,ids=[1,2,3,4,5,6];
  // Two planar vector blocks share only vector 3; no inter-block dots are set.
  const blocks=[[[1,2,3],[[1,0,1],[0,1,1],[1,1,2]],2],
    [[3,4,5],[[2,0,2],[0,2,2],[2,2,4]],2]];
  const eq=blocks.flatMap(([bag,H,base])=>bag.flatMap((a,i)=>bag.slice(i).flatMap((b,j)=>
    a===3 && b===3?[]:[{terms:[[g(a,b),base],[g(3,3),-H[i][i+j]]],value:0}])));
  const r=gramReduce(eq,ids);
  assert.equal(r.kernels.length,2);
  for(const [a,b,c] of [[1,2,3],[3,4,5]])assert.ok(affineDetermines(r,{terms:[[g(a,6),1],[g(b,6),1],[g(c,6),-1]],value:0}));
  assert.deepEqual(gramReduce([...eq].reverse(),[...ids].reverse()).kernels,r.kernels);
});
test('[Gram scale/guard] an independent length offset or cross readout does not share the scale',()=>{
  const eq=[{terms:[['g:1:1',1],['g:2:2',-1]],value:2},
    {terms:[['g:1:2',1],['g:2:2',-1]],value:0}];
  assert.equal(gramReduce(eq,[1,2]).kernels.length,0);
  eq[0].value=0;eq[1]={terms:[['g:1:2',1]],value:1};
  assert.equal(gramReduce(eq,[1,2]).kernels.length,0);
});

test('[Gram scale/native] a shared-radius direction block propagates through the raw bone Gram',()=>{
  const f=fixture(),l=star(f,[[1,0,0],[-.5,Math.sqrt(3)/2,0],[-.5,-Math.sqrt(3)/2,0],[0,0,1]],{lengths:false});
  for(const [a,b] of [[0,1],[1,2],[0,2]])f.ok('dim.setAngle',l[a],l[b],2*Math.PI/3);
  f.ok('rel.equalLength',l[0],l[1]);
  const projected=(a,b)=>a.rows.some(row=>row.value==='0' && row.terms.map(([k,v])=>`${k}=${v}`).join(';')===b);
  const partial=f.ok('model.normalForm').affine,key='g:1:4=1;g:2:4=1;g:3:4=1';
  assert.ok(!projected(partial,key));
  f.ok('rel.equalLength',l[1],l[2]);
  const full=f.ok('model.normalForm').affine;assert.ok(projected(full,key));
  const saved=f.ok('file.save');assert.ok(JSON.parse(saved).nodes.slice(1).every(n=>n.r.kind==='free'));
  f.ok('history.undo');assert.deepEqual(f.ok('model.normalForm').affine,partial);
  f.ok('history.redo');assert.deepEqual(f.ok('model.normalForm').affine,full);
});

test('[Gram zero-energy/native] endpoint cancellation closes the normal form without saving measured lengths',()=>{
  const f=fixture(),a=f.ok('draw.start',[1,0,0]),b=f.ok('draw.extend',a,[1,1,0]),c=f.ok('draw.extend',b,[1,0,0]);
  f.ok('dim.setLength',[O,a],1);f.ok('rel.perpendicular',[O,a],[a,b]);f.ok('rel.perpendicular',[O,a],[b,c]);
  const before=f.ok('model.normalForm').affine;f.ok('dim.setDistance',O,c,1);
  const normal=f.ok('model.normalForm').affine,saved=f.ok('file.save'),doc=JSON.parse(saved);
  assert.ok(normal.rows.some(row=>row.value==='0' && JSON.stringify(row.terms)===JSON.stringify([['g:2:2','1'],['g:3:3','-1']])),'the free radii must be algebraically equal');
  assert.ok(normal.rows.some(row=>row.value==='0' && JSON.stringify(row.terms)===JSON.stringify([['g:2:3','1'],['g:3:3','1']])),'the cancelling cross dot must be propagated');
  assert.equal(doc.nodes[2].r.kind,'free');assert.equal(doc.nodes[3].r.kind,'free');assert.deepEqual(doc.equalLengths??[],[]);
  assert.equal(f.ok('model.definition').dof,null,'general free-radius driving remains an explicit obligation');
  f.ok('file.open',saved);assert.deepEqual(f.ok('model.normalForm').affine,normal);
  f.ok('dim.removeDistance',O,c);assert.deepEqual(f.ok('model.normalForm').affine,before);
  f.ok('history.undo');assert.deepEqual(f.ok('model.normalForm').affine,normal);
  f.ok('history.redo');assert.deepEqual(f.ok('model.normalForm').affine,before);
});


test('[Gram zero-energy/drive] a free shared radius cancels through the ordinary angular solver',()=>{
  const f=fixture(),a=f.ok('draw.start',[1,0,0]),b=f.ok('draw.extend',a,[1,1,0]),c=f.ok('draw.extend',b,[1,1,1]);
  const axis=[O,a],u=[a,b],v=[b,c];
  f.ok('dim.setLength',axis,1);f.ok('rel.perpendicular',axis,u);f.ok('rel.perpendicular',axis,v);
  f.ok('rel.equalLength',u,v);f.ok('dim.setDistance',O,c,1);
  near(pairCosine(f,u,v),-1);expectDefinition(f,{dof:1});
  const saved=f.ok('file.save');
  assert.ok(JSON.parse(saved).nodes.slice(2).every(n=>n.r.kind==='free'));
  f.ok('file.open',saved);expectDefinition(f,{dof:1});
  f.ok('dim.removeDistance',O,c);expectDefinition(f,{dof:2});
  f.ok('history.undo');expectDefinition(f,{dof:1});near(pairCosine(f,u,v),-1);
});


test('[Gram zero-energy/round2-drive] signed cross-mother cancellation follows a free radius without moving the spine',()=>{
  const f=fixture(),a=f.ok('draw.start',[2,0,0]),b=f.ok('draw.extend',O,[0,1,0]),c=f.ok('draw.extend',a,[2,0,1]);
  const axis=[O,a],u=[O,b],v=[a,c];
  f.ok('dim.setLength',axis,2);f.ok('rel.perpendicular',axis,u);f.ok('rel.perpendicular',axis,v);
  f.ok('rel.equalLength',u,v);f.ok('dim.setDistance',b,c,2);near(pairCosine(f,u,v),1);
  const points=()=>f.api.snapshot().points.slice(1).map(p=>p.position);
  const spine=points()[0];f.ok('edit.move',[b],[0,3,0]);expectDefinition(f,{dof:1});
  assert.deepEqual(points()[0],spine);
  points()[1].forEach((x,k)=>near(x,[0,3,0][k],'driven endpoint'));
  points()[2].forEach((x,k)=>near(x,[2,3,0][k],'linked endpoint'));
  f.reject('E-SOLVE','dim.setDistance',b,c,1);
});

// Variable readouts, with NO lengths or cross angle for the two output vectors.
test('[Gram projection] affine probe cancellation determines a free length ratio',()=>{
  const refs=[1,2,3],ids=[...refs,4,5,6],g=(a,b)=>`g:${Math.min(a,b)}:${Math.max(a,b)}`;
  const anchors=refs.flatMap((a,i)=>refs.slice(i).map(b=>({terms:[[g(a,b),1]],value:Number(a===b)})));
  const projections=refs.map(a=>({terms:[[g(a,4),1],[g(a,5),-2]],value:0}));
  const ratio={terms:[[g(4,4),1],[g(5,5),-4]],value:0}, outside={terms:[[g(4,6),1],[g(5,6),-2]],value:0};
  const r=gramReduce([...anchors,...projections],ids);
  assert.ok(affineDetermines(r,ratio));assert.ok(affineDetermines(r,outside));
  assert.ok(!affineDetermines(r,{terms:[[g(4,4),1]],value:4}),'do not pin a free radius');
  assert.ok(!affineDetermines(r,{terms:[[g(4,6),1]],value:0}),'do not pin an unrelated arm');
  const equivalent=projections.map(({terms},i)=>({terms:[...terms,...(projections[i+1]?.terms??[])],value:0}));
  assert.deepEqual(gramReduce([...equivalent,...anchors.reverse()],[...ids].reverse()).kernels,r.kernels);
  assert.ok(!affineDetermines(gramReduce([...anchors,...projections.slice(0,2)],ids),outside),'omitting one projection leaves a normal component');
  const coplanar=anchors.filter(row=>row.terms[0][0]!==g(3,3));
  coplanar.push({terms:[[g(3,3),1]],value:0});
  assert.ok(!affineDetermines(gramReduce([...coplanar,...projections],ids),outside),'rank-two references cannot kill a normal component');
});

test('[Gram projection/native] three variable equal angles canonicalize a proportional pair and undo releases it',()=>{
  const f=fixture(),l=star(f,[[1,0,0],[0,1,0],[0,0,1],[2/3,4/3,4/3],[1,2,2]],{lengths:false});
  for(const i of [0,1,2,3,4])f.ok('dim.setLength',l[i],i<3?1:i-1);
  for(const [a,b] of [[0,1],[1,2],[0,2]])f.ok('rel.perpendicular',l[a],l[b]);
  const form=()=>f.ok('model.normalForm').affine;
  const hasRatio=()=>form().rows.some(r=>r.value==='6' && JSON.stringify(r.terms)===JSON.stringify([['g:4:5','1']]));
  for(const i of [0,1])f.ok('rel.equalAngle',l[i],l[3],l[i],l[4]);
  assert.equal(hasRatio(),false);
  f.ok('rel.equalAngle',l[2],l[3],l[2],l[4]);
  const closed=form(),saved=f.ok('file.save');assert.equal(hasRatio(),true);
  assert.ok(!JSON.parse(saved).pairs.some(r=>String(r.lines)==='4,5'),'inferred angle must not be saved');
  f.ok('history.undo');assert.equal(hasRatio(),false);
  f.ok('history.redo');assert.deepEqual(form(),closed);
  f.ok('file.open',saved);assert.deepEqual(form(),closed);
});

test('[Gram projection/cross probes] fixed cross readouts certify rank without any fixed reference angles',()=>{
  const refs=[1,2,3],probes=[4,5,6],ids=[...refs,...probes,7,8,9],g=(a,b)=>`g:${Math.min(a,b)}:${Math.max(a,b)}`;
  const equation=(key,value)=>({terms:[[key,1]],value});
  const eq=[...refs,...probes].map(i=>equation(g(i,i),1));
  for(const [i,r] of refs.entries()) {
    probes.forEach((s,j)=>eq.push(equation(g(r,s),i===j ? .5 : 0)));
    eq.push({terms:[[g(r,7),1],[g(r,8),2]],value:0});
  }
  const result=gramReduce(eq,ids);
  const [relation]=result.kernels;
  assert.equal(result.kernels.length,1);
  assert.deepEqual(relation.terms,[['7',[1n,1n]],['8',[2n,1n]]]);
  assert.ok(affineDetermines(result,{terms:[[g(7,9),1],[g(8,9),2]],value:0}));
});

test('[Gram projection/finite coefficients] incompatible exact consequences do not replace the original equations',()=>{
  const refs=[1,2,3],ids=[...refs,4,5],g=(a,b)=>`g:${Math.min(a,b)}:${Math.max(a,b)}`;
  const fixed=(key,value)=>({terms:[[key,1]],value});
  const eq=refs.flatMap((a,i)=>refs.slice(i).map(b=>fixed(g(a,b),Number(a===b))));
  for(const a of refs)eq.push({terms:[[g(a,4),1],[g(a,5),-1]],value:0});
  eq.push(fixed(g(4,4),1),fixed(g(5,5),1+1e-15));
  const result=gramReduce(eq,ids);
  assert.deepEqual(result.kernels,[]);
  assert.ok(!affineDetermines(result,fixed(g(4,5),1)));
});

// Native expression witnesses for the intrinsic quadratic boundary. The
// seeds exhibit feasibility; they are not additional dimensions or a solver.
function orthogonalPaths(lengths,rotate=p=>p) {
  const f=fixture(),anchors=star(f,[[1,0,0],[0,1,0],[0,0,1]].map(rotate)),groups=new Map();
  for(const [a,b] of [[0,1],[0,2],[1,2]])f.ok('rel.perpendicular',anchors[a],anchors[b]);
  const path=terms=>{
    let from=O,p=[0,0,0];
    for(const [axis,sign,r] of terms) {
      p[axis]+=sign*(lengths[r]??r);
      const to=f.ok('draw.extend',from,rotate(p)),line=[from,to];
      f.ok('rel.parallel',anchors[axis],line,sign>0?'same':'opposite');
      if(typeof r==='number')f.ok('dim.setLength',line,r);
      else if(groups.has(r))f.ok('rel.equalLength',groups.get(r),line);
      else groups.set(r,line);
      from=to;
    }
    return from;
  };
  return {f,path,groups};
}

test('[Gram section/native] two indefinite comparisons can force a unique relative structure',()=>{
  const {f,path,groups}=orthogonalPaths({a:1,b:1,z:1});
  const a=[0,1,'a'],b=[1,1,'b'],z=[2,1,'z'],p=[0,-1,1],q=[1,-1,1];
  const tips=[path([a,p,b,q,z]),path([a,p,[1,1,'a'],q,z]),path([a,[0,1,'b'],p,p,z])];
  expectDefinition(f,{dof:3});
  for(const tip of tips)f.ok('dim.setDistance',O,tip,1);
  expectDefinition(f,{dof:0});
  const saved=JSON.parse(f.ok('file.save'));
  for(const [,line] of groups)assert.equal(saved.nodes.find(n=>n.label===line[1].path.at(-1)).r.kind,'free');
  assert.equal(saved.distances.length,3);
});

test('[Gram section/native] common-carrier endpoint distances express a product',()=>{
  const {f,path}=orthogonalPaths({a:3,b:3,t:3,z:1.5},([x,y,z])=>[-y,z,x]);
  const z=[2,1,'z'],a=[0,1,'a'],t=[1,1,'t'];
  const plus=path([a,[0,1,'b'],[0,-1,4],t,[1,-1,3],z]);
  const minus=path([a,[0,-1,'b'],t,[1,-1,1],z]);
  for(const tip of [minus,plus])f.ok('dim.setDistance',O,tip,2.5);
  const saved=f.ok('file.save');assert.equal(JSON.parse(saved).distances.length,2);
  f.ok('file.open',saved);
});

function columnRelation(f,groups,coefficients,carrier=Object.keys(coefficients)[0]) {
  const saved=JSON.parse(f.ok('file.save'));
  const id=([,ref])=>{
    let node=saved.nodes[0];
    for(const name of ref.path)node=saved.nodes.find(n=>n.parent===node.id && n.name===name);
    assert.equal(node.r.kind,'free');return node.id;
  };
  const normal=f.ok('model.normalForm').affine;
  const parse=q=>{const [n,d='1']=q.split('/');return rational(BigInt(n),BigInt(d));};
  const equations=normal.rows.map(({terms,value})=>({terms:terms.map(([k,q])=>[k,parse(q)]),value:parse(value)}));
  const column=id(groups.get(carrier));
  const target={terms:Object.entries(coefficients).map(([k,q])=>{
    const j=id(groups.get(k));return ['g:'+Math.min(j,column)+':'+Math.max(j,column),q];
  }),value:0};
  const checked=affineReduce([...equations,target]);
  return checked.rank===normal.rank && checked.rows.slice(checked.rank).every(r=>!r.get('')[0]);
}

test('[Gram section/native axes] path subdivision and inferred angles preserve vector identities',()=>{
  for(const long of [false,true])for(const explicit of [false,true]) {
    const f=fixture(),z=f.ok('draw.start',long?[3,0,0]:[3,4,0]),w=long?f.ok('draw.extend',z,[3,4,0]):z;
    const x=f.ok('draw.extend',w,[3,4,12]),y=f.ok('draw.extend',w,[3,4,-12]);
    const a=[O,z],b=[z,w],c=[w,x],d=[w,y],groups=new Map([['x',c],['y',d]]);
    if(long)f.ok('rel.perpendicular',a,b);
    for(const u of long?[a,b]:[a]) {
      f.ok('rel.perpendicular',u,c);
      if(explicit)f.ok('rel.perpendicular',u,d);
    }
    f.ok('rel.parallel',c,d,'opposite');
    for(const v of explicit?[x,y]:[y,x])f.ok('dim.setDistance',O,v,13);
    const check=()=>columnRelation(f,groups,{x:1,y:1});
    assert.equal(check(),true);
    f.ok('dim.removeDistance',O,y);assert.equal(check(),false);
    f.ok('history.undo');assert.equal(check(),true);
  }
});

test('[Gram section/native products] metric transport needs neither a direction circuit nor a fixed radius',()=>{
  const f=fixture(),w=f.ok('draw.start',[0,0,5]);
  const x=f.ok('draw.extend',w,[12,0,5]),y=f.ok('draw.extend',w,[6,6*Math.sqrt(3),5]);
  const a=[w,x],b=[w,y],groups=new Map([['x',a],['y',b]]);
  for(const line of [a,b])f.ok('rel.perpendicular',[O,w],line);
  f.ok('dim.setAngle',a,b,Math.PI/3);
  for(const v of [x,y])f.ok('dim.setDistance',O,v,13);
  assert.equal(columnRelation(f,groups,{x:1,y:-2}),true);
  assert.deepEqual(f.ok('model.normalForm').residuals,[]);
  assert.equal(columnRelation(f,groups,{x:1,y:-1}),false);
  f.ok('dim.removeDistance',O,y);assert.equal(columnRelation(f,groups,{x:1,y:-2}),false);
});

test('[Gram section/native products] equal angles transport a shared free product',()=>{
  const f=fixture(),w=f.ok('draw.start',[0,0,5]);
  const x=f.ok('draw.extend',w,[12,0,5]),y=f.ok('draw.extend',w,[0,12,5]),z=f.ok('draw.extend',w,[4,4,7]);
  const a=[w,x],b=[w,y],c=[w,z],groups=new Map([['x',a],['y',b],['z',c]]);
  for(const line of [a,b])f.ok('rel.perpendicular',[O,w],line);
  f.ok('rel.equalAngles',[[a,c],[b,c]]);
  for(const v of [x,y])f.ok('dim.setDistance',O,v,13);
  assert.equal(columnRelation(f,groups,{x:1,y:-1},'z'),true);
  assert.deepEqual(f.ok('model.normalForm').residuals,[]);
  f.ok('dim.removeDistance',O,y);
  assert.equal(columnRelation(f,groups,{x:1,y:-1},'z'),false);
  assert.ok(f.ok('model.normalForm').residuals.some(r=>r.kind==='equal-angle-product'));
});

test('[Gram section/native tensor] shared free radii transport a three-direction circuit',()=>{
  const f=fixture(),w=f.ok('draw.start',[0,0,5]),groups=new Map();
  for(const [i,name] of ['x','y','z'].entries()) {
    const t=i*2*Math.PI/3,v=f.ok('draw.extend',w,[12*Math.cos(t),12*Math.sin(t),5]);
    groups.set(name,[w,v]);
  }
  const lines=[...groups.values()];
  for(const line of lines)f.ok('rel.perpendicular',[O,w],line);
  for(const [i,j] of [[0,1],[1,2],[0,2]])f.ok('dim.setAngle',lines[i],lines[j],2*Math.PI/3);
  for(const [,v] of lines)f.ok('dim.setDistance',O,v,13);
  assert.equal(columnRelation(f,groups,{x:1,y:1,z:1}),true);
  f.ok('dim.removeDistance',O,lines[2][1]);assert.equal(columnRelation(f,groups,{x:1,y:1,z:1}),false);
});

test('[Gram section/native quotient] a product determined without either factor transports to a different angle',()=>{
  const {f,path,groups}=orthogonalPaths({x:3,y:4,z:Math.sqrt(120)});
  const [plus,minus]=[1,-1].map(sign=>path([[0,1,'x'],[0,sign,'y'],[1,1,'z']]));
  const a=[O,f.ok('draw.extend',O,[0,0,3])],b=[O,f.ok('draw.extend',O,[2*Math.sqrt(3),0,2])];
  f.ok('rel.equalLength',groups.get('x'),a);f.ok('rel.equalLength',groups.get('y'),b);
  f.ok('dim.setAngle',a,b,Math.PI/3);
  const ids=JSON.parse(f.ok('file.save')).nodes.slice(-2).map(n=>n.id),key='g:'+ids.join(':');
  const read=()=>f.ok('model.normalForm').affine.rows.find(r=>r.terms.length===1 && r.terms[0][0]===key)?.value;
  f.ok('dim.setDistance',O,plus,13);assert.equal(read(),undefined);
  f.ok('dim.setDistance',O,minus,11);assert.equal(read(),'6');
  assert.ok(f.ok('model.normalForm').radial.dof>0);
  f.ok('dim.removeDistance',O,minus);assert.equal(read(),undefined);
});

test('[Gram section/native ratios] separate carriers join through a shared sum',()=>{
  const {f,path,groups}=orthogonalPaths({a:1,b:3,x:3,y:3,z:Math.sqrt(120),w:Math.sqrt(120)});
  // (a+b ± x)^2+z² = 13²,11² and independently for y,w. The carriers are not tied.
  const tips=['x','y'].flatMap((r,i)=>[1,-1].map(sign=>path([[0,1,'a'],[0,1,'b'],[0,sign,r],[1,1,i?'w':'z']])));
  const read=()=>columnRelation(f,groups,{x:1,y:-1});
  for(const i of [2,1,0])f.ok('dim.setDistance',O,tips[i],i%2?11:13);
  assert.equal(read(),false);
  f.ok('dim.setDistance',O,tips[3],11);assert.equal(read(),true);
  f.ok('dim.removeDistance',O,tips[0]);assert.equal(read(),false);
  f.ok('history.undo');assert.equal(read(),true);
});

test('[Gram section/native localization] opposite endpoint paths imply a three-radius vector identity',()=>{
  const {f,path,groups}=orthogonalPaths({a:3,b:2,c:5,x:3,z:4},([x,y,z])=>[-y,z,x]);
  const common=[[0,1,'a'],[0,1,'b'],[0,-1,'c'],[1,1,'z']];
  const plus=path([...common,[0,1,'x']]),minus=path([...common,[0,-1,'x']]);
  const read=()=>columnRelation(f,groups,{a:1,b:1,c:1});
  f.ok('dim.setDistance',O,minus,5);
  assert.equal(read(),false);
  f.ok('dim.setDistance',O,plus,5);
  assert.equal(read(),true);
  f.ok('dim.removeDistance',O,minus);
  assert.equal(read(),false);
  f.ok('history.undo');assert.equal(read(),true);
});

// The proof primitive works on the row space, including its projective
// pencil; testing its presented basis instead would miss the rank-one ray.
const sectionOf=new Function(readFileSync(new URL('./engine.js',import.meta.url),'utf8')+
  `;return (equations,positive)=>{
    const section=radialSection(equations,positive);
    return section && radialRows(section).map(r=>({...r,terms:r.terms.sort(([a],[b])=>a.localeCompare(b))}));
  };`)();
const quadratic=(terms,value=0)=>({terms:terms.map(([key,q])=>['g:'+key,rational(q)]),value:rational(value)});
test('[Gram section/square rays] exact positive gains need not have rational lengths',()=>{
  const pin=(i,d)=>quadratic([[`${i}:${i}`,1]],d);
  const relation=(i,j,p,d)=>({terms:[[i,[1n,1n]],[j,[p,d]]],value:[0n,1n]});
  const pinned=[pin(1,2),pin(2,8),pin(3,3),pin(4,27)];
  const expected=[relation('1','2',-1n,2n),relation('3','4',-1n,3n)];
  assert.deepEqual(sectionOf(pinned,true),expected);
  assert.deepEqual(sectionOf(pinned.toReversed(),true),expected);
  // Neither length is pinned; the diagonal dependencies are hidden in a mixed basis.
  const unknown=[quadratic([['1:3',1]],6),
    quadratic([['1:3',1],['1:1',1],['2:2',-4]],6),
    quadratic([['1:3',1],['4:4',1],['2:2',-9]],6)];
  const gains=[relation('1','4',-2n,3n),relation('2','4',-1n,3n)];
  assert.deepEqual(sectionOf(unknown,true),gains);
  assert.deepEqual(sectionOf(unknown.toReversed(),true),gains);
  assert.deepEqual(sectionOf([quadratic([['1:1',1],['2:2',-2]])],true),[]);
});
test('[Gram section/binomial quotient] mixed products imply ratios without square rays',()=>{
  const a=quadratic([['1:2',1],['3:4',-2]]),b=quadratic([['1:3',1],['2:4',-8]]);
  const expected=[{terms:[['1',[1n,1n]],['4',[-4n,1n]]],value:[0n,1n]},
    {terms:[['2',[1n,1n]],['3',[-1n,2n]]],value:[0n,1n]}];
  assert.deepEqual(sectionOf([a,b],true),expected);
  assert.deepEqual(sectionOf([{...a,terms:[...a.terms,...b.terms]},b],true),expected);
  assert.notDeepEqual(sectionOf([a,b]),expected,'both signed components need not give the positive ratio');
  const onAxis=new Function(readFileSync(new URL('./engine.js',import.meta.url),'utf8')+`
    ;return rows=>radialInterior(radialDiagonal(['1','2','3','4'],affineCoordinates(affineReduce(rows)),
      i=>[[i<3?i:String(5-i),rational(i<3?1:-1)]]),()=>true).map(terms=>({terms:terms.sort(),value:0}));`)();
  assert.deepEqual(onAxis(expected),[
    {terms:[['1',[1n,1n]],['4',[4n,1n]]],value:0},
    {terms:[['2',[1n,1n]],['3',[1n,2n]]],value:0}]);
});

test('[Gram section/binomial quotient] shared factors, irrational classes and inconsistent products',()=>{
  const pin=(k,v)=>quadratic([[k,1]],v);
  assert.deepEqual(sectionOf([pin('1:1',12),pin('2:2',27),pin('3:3',18)],true),[
    {terms:[['1',[1n,1n]],['2',[-2n,3n]]],value:[0n,1n]}]);
  assert.equal(sectionOf([pin('1:1',12),pin('2:2',27),pin('1:2',17)],true),undefined);
});

test('[Gram section/binomial residue] quadratic consequences expose a second ratio family',()=>{
  const a=quadratic([['1:2',1],['3:4',-1]]),b=quadratic([['3:5',1],['1:6',-1]]);
  const outer=quadratic([['2:5',1],['4:6',-1],['7:8',1],['9:10',-4]]);
  const closing=quadratic([['7:9',1],['8:10',-1]]);
  const expected=[{terms:[['10',[1n,1n]],['7',[-1n,2n]]],value:[0n,1n]},
    {terms:[['8',[1n,1n]],['9',[-2n,1n]]],value:[0n,1n]}];
  assert.deepEqual(sectionOf([a,b],true),[],'the first quotient has no length relation');
  assert.deepEqual(sectionOf([a,b,outer,closing],true),expected);
  assert.deepEqual(sectionOf([closing,{...outer,terms:[...outer.terms,...b.terms]},a,b],true),expected);
  assert.deepEqual(sectionOf([a,outer,closing],true),[],'without the cancelled product equality the ratios are not fixed');
});

test('[Gram section/localization] a nonzero radius cancels a whole hidden affine row',()=>{
  const a=quadratic([['1:2',1],['1:3',1],['1:4',-1],['0:1',-2]]);
  const b=quadratic([['5:6',1],['7:8',-1],['9:10',1]]);
  const mixed=quadratic([['1:2',2],['1:3',2],['1:4',-2],['0:1',-4],
    ['5:6',-1],['7:8',1],['9:10',-1]]);
  const expected=[{terms:[['2',[1n,1n]],['3',[1n,1n]],['4',[-1n,1n]]],value:[2n,1n]}];
  assert.deepEqual(sectionOf([a,b],true),expected);
  assert.deepEqual(sectionOf([b,mixed],true),expected);
  assert.deepEqual(sectionOf([mixed],true),[],'an unmatched outside residual cannot be projected away');
});

test('[Gram section/localization] a common Laurent multiplier need not be a model radius',()=>{
  // cd=2bx, ce=3ay, cf=bh, gh=az. Thus ad+be-fg=(ab/c)(2x+3y-z).
  const pairs=[quadratic([['3:4',1],['2:8',-2]]),quadratic([['3:5',1],['1:9',-3]]),
    quadratic([['3:6',1],['2:10',-1]]),quadratic([['7:10',1],['1:11',-1]])];
  const sum=quadratic([['1:4',1],['2:5',1],['6:7',-1]]);
  const expected=[{terms:[['11',[1n,1n]],['8',[-2n,1n]],['9',[-3n,1n]]],value:[0n,1n]}];
  assert.deepEqual(sectionOf([...pairs,sum],true),expected);
  assert.deepEqual(sectionOf([{...sum,terms:[...sum.terms,...pairs[0].terms]},...pairs.toReversed()],true),expected);
  assert.deepEqual(sectionOf([...pairs.slice(1),sum],true),[]);
});

test('[Gram section/localization] a shared sum gives a ratio without any initial binomial',()=>{
  // x(a+b)=z=y(a+b). No radius or single product divides either equation.
  const a=quadratic([['1:3',1],['1:4',1],['0:5',-1]]),b=quadratic([['2:3',1],['2:4',1],['0:5',-1]]);
  const expected=[{terms:[['1',[1n,1n]],['2',[-1n,1n]]],value:[0n,1n]}];
  assert.deepEqual(sectionOf([a,b],true),expected);
  assert.deepEqual(sectionOf([b,{...a,terms:[...a.terms,...b.terms]}],true),expected);
  assert.deepEqual(sectionOf([a,b],false),[]);
});

test('[Gram section/localization] translation between quadratic supports exposes new ratios',()=>{
  // hx=ka, hz=kb, hv=kc. Thus xy+zt=vw transports to ay+bt=cw.
  const rows=[quadratic([['1:3',1],['2:4',-1]]),quadratic([['1:5',1],['2:6',-1]]),
    quadratic([['1:7',1],['2:8',-1]]),quadratic([['3:9',1],['5:10',1],['7:11',-1]]),
    quadratic([['4:9',1],['6:10',1],['12:13',-1]]),quadratic([['8:13',1],['11:12',-1]])];
  const expected=[{terms:[['11',[1n,1n]],['13',[-1n,1n]]],value:[0n,1n]},
    {terms:[['12',[1n,1n]],['8',[-1n,1n]]],value:[0n,1n]}];
  assert.deepEqual(sectionOf(rows,true),expected);
  assert.deepEqual(sectionOf(rows.slice(0,-1),true),[]);
});

test('[Gram section/localization] dual positive rays survive mixed rows but differences may vanish',()=>{
  // (2a+3b)(x+y-z)=0 and (2a+3b)(x-w)=0; a,b are independent.
  const product=(sign,terms)=>quadratic(terms.flatMap(([i,q])=>[['1:'+i,2*q],['2:'+i,sign*3*q]]));
  const rows=sign=>[product(sign,[[3,1],[4,1],[5,-1]]),product(sign,[[3,1],[6,-1]])];
  const expected=sectionOf([quadratic([['0:3',1],['0:4',1],['0:5',-1]]),quadratic([['0:3',1],['0:6',-1]])],true);
  assert.equal(expected.length,2);
  const [a,b]=rows(1);
  assert.deepEqual(sectionOf([b,{...a,terms:[...a.terms,...b.terms]}],true),expected);
  assert.deepEqual(sectionOf(rows(-1),true),[]);
  assert.deepEqual(sectionOf(rows(1),false),[]);
});

test('[Gram section/localization] a multiplier space need not contain a single safe factor',()=>{
  // A=a-b, B=c-d, F=x-y. AF=BF=0 and pA+qB=1. Either A or B can vanish.
  const A=quadratic([['1:5',1],['2:5',-1],['1:6',-1],['2:6',1]]);
  const B=quadratic([['3:5',1],['4:5',-1],['3:6',-1],['4:6',1]]);
  const guard=quadratic([['1:7',1],['2:7',-1],['3:8',1],['4:8',-1]],1);
  const mixed={...A,terms:[...A.terms,...B.terms,...guard.terms],value:guard.value};
  const expected=[{terms:[['5',[1n,1n]],['6',[-1n,1n]]],value:[0n,1n]}];
  assert.deepEqual(sectionOf([mixed,B,guard],true),expected);
  // Neither x nor y now exposes the whole multiplier space directly.
  const cross=quadratic([['5:9',1],['6:10',1],['11:12',-1]]);
  assert.deepEqual(sectionOf([A,B,guard,cross],true),expected);
  const side=quadratic([['7:9',1],['8:10',1],['11:13',-1]]);
  assert.deepEqual(sectionOf([A,B,guard,cross,side],true),expected);
  assert.deepEqual(sectionOf([A,B,{...guard,value:rational(0)}],true),[]);
  assert.deepEqual(sectionOf([A,guard],true),[]);
});

test('[Gram section/localization] unguarded polar intersection kills only the common square',()=>{
  // A=a-b, B=c-d, C=e-f. A²=AB=AC=BC=0; neither B nor C must vanish.
  const product=(i,j)=>quadratic([[i+':'+j,1],[i+':'+(j+1),-1],
    [Math.min(i+1,j)+':'+Math.max(i+1,j),-1],[(i+1)+':'+(j+1),1]]);
  const others=[product(1,3),product(1,5),product(3,5)];
  assert.deepEqual(sectionOf(others,true),[]);
  assert.deepEqual(sectionOf([...others,product(1,1)],true),
    [{terms:[['1',[1n,1n]],['2',[-1n,1n]]],value:[0n,1n]}]);
});

test('[Gram section/localization] a skew linear dependency cancels without a shared factor',()=>{
  // x(ya+zb)+y(zc-xa)-z(xb+yc)=0. At (1,1,2,1,1,1) the readings are 3,1,2.
  const a=quadratic([['2:4',1],['3:5',1]],3),b=quadratic([['3:6',1],['1:4',-1]],1);
  const c=quadratic([['1:5',1],['2:6',1]],2);
  // The dual contraction c(ya+zb)-b(zc-xa)-a(xb+yc) gives 3c=b+2a.
  const expected=[{terms:[['1',[1n,1n]],['2',[1n,3n]],['3',[-2n,3n]]],value:[0n,1n]},
    {terms:[['4',[1n,1n]],['5',[1n,2n]],['6',[-3n,2n]]],value:[0n,1n]}];
  assert.deepEqual(sectionOf([a,b,c],true),expected);
  const mixed={terms:[...a.terms,...b.terms],value:rational(4)};
  assert.deepEqual(sectionOf([c,mixed,b],true),expected);
  assert.deepEqual(sectionOf([a,b],true),[]);
});

test('[Gram section/localization] homogeneous contraction needs no privileged unit',()=>{
  // Replace the three constants by 3hp, hq, 2hr. The first contraction
  // gives 3xp+yq=2zr; prescribing 3xp+yq=2zs forces r=s.
  const rows=[quadratic([['2:4',1],['3:5',1],['7:8',-3]]),
    quadratic([['3:6',1],['1:4',-1],['7:9',-1]]),quadratic([['1:5',1],['2:6',1],['7:10',-2]])];
  const last=quadratic([['1:8',3],['2:9',1],['3:11',-2]]);
  assert.deepEqual(sectionOf([...rows,last],true),[{terms:[['10',[1n,1n]],['11',[-1n,1n]]],value:[0n,1n]}]);
  assert.deepEqual(sectionOf(rows,true),[]);
});

test('[Gram section/localization] projection follows a positive linear reading, not a coordinate name',()=>{
  // h(3xp+yq-2zr)=0. The last row equates the second factor to v²-u².
  const rows=[quadratic([['2:4',1],['3:5',1],['7:8',-3]]),
    quadratic([['3:6',1],['1:4',-1],['7:9',-1]]),quadratic([['1:5',1],['2:6',1],['7:10',-2]]),
    quadratic([['1:8',3],['2:9',1],['3:10',-2],['11:11',1],['12:12',-1]])];
  const same={terms:[['11',[1n,1n]],['12',[-1n,1n]]],value:[0n,1n]};
  const guard=quadratic([['0:7',1],['0:8',-1],['0:9',1]]);
  const expected={terms:[['7',[1n,1n]],['8',[-1n,1n]],['9',[1n,1n]]],value:[0n,1n]};
  assert.deepEqual(sectionOf(rows,true),[same]);
  assert.deepEqual(sectionOf([...rows,guard],true),[same,expected]);
  const split=sign=>rows.map(r=>({...r,terms:r.terms.flatMap(([k,q])=>k.startsWith('g:7:')?
    [[k,q],[k.replace('g:7:','g:13:'),[q[0]*sign,q[1]]]]:[[k,q]])}));
  assert.deepEqual(sectionOf(split(1n),true),[same]);
  assert.deepEqual(sectionOf(split(-1n),true),[same],'ya+zb=3hp forces the difference h to be nonzero');
  // Reverse b. At h=0 all six skew operands may be 1, p=q=r=1,
  // u=1, v=sqrt(3). The same difference is cancellable only with a guard.
  const open=split(-1n).map(r=>({...r,terms:r.terms.map(([k,q])=>
    [k,k.endsWith(':5')?[-q[0],q[1]]:q])}));
  assert.deepEqual(sectionOf(open,true),[]);
});

test('[Gram section/localization] different cubic projections share one nonvanishing multiplier space',()=>{
  // Each signed skew contraction gives h(u²-v²)=0, h=a-b. At h=0,
  // all local slots may be 1 and (u,v)=(1,sqrt(3)). Neither h is safe.
  const block=k=>{
    const row=terms=>quadratic(terms.map(([i,j,q])=>[[i+k,j+k].sort((a,b)=>a-b).join(':'),q]));
    const last=row([[1,8,3],[2,9,1],[3,10,-2]]);
    return [row([[2,4,1],[3,5,-1],[7,8,-3],[11,8,3]]),
      row([[3,6,1],[1,4,-1],[7,9,-1],[11,9,1]]),row([[1,5,-1],[2,6,1],[7,10,-2],[11,10,2]]),
      {...last,terms:[...last.terms,...quadratic([['30:30',1],['31:31',-1]]).terms]}];
  };
  const a=block(0),b=block(11),guard=quadratic([['7:32',1],['11:32',-1],['18:33',1],['22:33',-1]],1);
  const expected=[{terms:[['30',[1n,1n]],['31',[-1n,1n]]],value:[0n,1n]}];
  assert.deepEqual(sectionOf([...a,...b,guard],true),expected);
  assert.deepEqual(sectionOf([...a,...b],true),[]);
  assert.deepEqual(sectionOf([...a,guard],true),[]);
});

test('[Gram section/localization] a substituted radius retains only its original nonzero certificate',()=>{
  const product=quadratic([['1:4',1],['1:5',1],['1:6',-1],['0:1',-2]]);
  const original=quadratic([['0:1',1],['0:2',-1],['0:3',1]]);
  const expected=[{terms:[['1',[1n,1n]],['2',[-1n,1n]],['3',[1n,1n]]],value:[0n,1n]},
    {terms:[['4',[1n,1n]],['5',[1n,1n]],['6',[-1n,1n]]],value:[2n,1n]}];
  assert.deepEqual(sectionOf([product,original],true),expected);
  const noGuard=quadratic([['2:4',1],['3:4',-1],['2:5',1],['3:5',-1],
    ['2:6',-1],['3:6',1],['0:2',-2],['0:3',2]]);
  assert.deepEqual(sectionOf([noGuard],true),[],'a derived radius difference can be zero');
});

test('[Gram section/pencil] two-dimensional dual detects the single rank-one ray without a pose',()=>{
  // The dual pencil is span(diag(1,1,0),diag(0,0,1)). Only the latter
  // ray survives. The rows below use a non-centred presentation.
  const xy=quadratic([['1:1',1],['2:2',-1],['0:1',-2],['0:2',4]],3);
  const cross=quadratic([['1:2',1],['0:2',-1],['0:1',-2]],-2);
  const xz=quadratic([['1:3',1],['0:3',-1]]),yz=quadratic([['2:3',1],['0:3',-2]]);
  const expected=[{terms:[['1',[1n,1n]]],value:[1n,1n]},{terms:[['2',[1n,1n]]],value:[2n,1n]}];
  assert.deepEqual(sectionOf([xy,cross,xz,yz]),expected);
  assert.deepEqual(sectionOf([yz,xz,cross,xy]),expected);
});
test('[Gram section/pencil] an entirely indefinite pencil has two real rank-one rays spanning the support',()=>{
  // x²-2y²=0: their directions are irrational, but their span is full.
  assert.deepEqual(sectionOf([quadratic([['1:1',1],['2:2',-2]])]),[]);
  // The slice has support three and its two-dimensional dual is span
  // of the outer products of (1,±sqrt(2),0). Only the third slot is fixed.
  const rows=[quadratic([['1:1',2],['2:2',-1]]),quadratic([['1:3',1],['0:1',-3]]),
    quadratic([['2:3',1],['0:2',-3]]),quadratic([['3:3',1],['0:3',-6]],-9)];
  assert.deepEqual(sectionOf(rows),[{terms:[['3',[1n,1n]]],value:[3n,1n]}]);
});
test('[Gram section/uncentred] the homogeneous comparison space survives an uncentred row',()=>{
  const equations=[quadratic([['1:1',1],['2:2',-1]]),quadratic([['1:2',1]]),
    quadratic([['1:3',1],['3:3',1],['0:4',1]],3)];
  const expected=[{terms:[['1',[1n,1n]]],value:[0n,1n]},{terms:[['2',[1n,1n]]],value:[0n,1n]}];
  // Use the same row space with the homogeneous equations hidden by mixing.
  const [a,b,c]=equations;
  assert.deepEqual(sectionOf([c,{...c,terms:[...c.terms,...b.terms]},{...c,terms:[...c.terms,...a.terms]}]),expected);
});

test('[Gram section/support] disconnected product support restricts, never projects, the dual',()=>{
  const cross=quadratic([['1:2',1]]),balance=quadratic([['1:1',1],['2:2',-1]]);
  const detached=['1:3','1:4','2:3','2:4'].map(k=>quadratic([[k,1]]));
  const fixed=(...ids)=>ids.map(id=>({terms:[[String(id),[1n,1n]]],value:[0n,1n]}));
  assert.deepEqual(sectionOf([cross,balance,...detached]),fixed(1,2));
  // The cross products are hidden by a change of basis; z,w still share a
  // connected support. A diagonal relation across blocks must survive.
  const mixed=['1:3','1:4','2:3','2:4'].map(k=>quadratic([[k,1],['1:1',1],['2:2',-1]]));
  assert.deepEqual(sectionOf([...mixed,cross,balance,quadratic([['1:1',1],['3:3',-1]])]),fixed(1,2,3));
});

test('[Gram section/multipliers] a dense congruence section separates rank-one support without roots',()=>{
  const u=[[1,1,1,1],[1,-1,1,-1],[1,1,-1,-1],[1,-1,-1,1]];
  const product=(i,j)=>u[i].flatMap((q,a)=>u[j].map((r,b)=>[`${Math.min(a,b)+1}:${Math.max(a,b)+1}`,q*r]));
  const rows=u.flatMap((_,i)=>u.slice(i+1).map((_,j)=>quadratic(product(i,i+j+1))));
  const minus=terms=>terms.map(([k,q])=>[k,-q]);
  const eq=(a,b,sign=-1)=>({terms:[[String(a),[1n,1n]],[String(b),[BigInt(sign),1n]]],value:[0n,1n]});
  const repeated=quadratic([...product(2,2),...minus(product(3,3))]);
  assert.deepEqual(sectionOf([...rows,repeated]),[eq(1,3),eq(2,4)]);
  // The two projections on the singleton sectors aren't automatically in
  // the input section either: the scalar condition still has to hold.
  const tied=quadratic([...product(0,0),...product(1,1),...minus(product(2,2))]);
  assert.deepEqual(sectionOf([tied,...rows.slice().reverse()]),[eq(1,4),eq(2,4,1),eq(3,4,1)]);
  // Non-orthogonal substitution x_old[1] = x_new[1] + x_new[2].
  // The matrix space no longer commutes in the Euclidean metric.
  const sheared=[...rows,repeated].map(({terms,value})=>({value,terms:terms.flatMap(([k,q])=>{
    const [a,b]=k.slice(2).split(':').map(Number),slot=i=>i===1?[1,2]:[i];
    return slot(a).flatMap(i=>slot(b).map(j=>[`g:${Math.min(i,j)}:${Math.max(i,j)}`,q]));
  })}));
  const expected={terms:[['1',[1n,1n]],['3',[-1n,1n]],['4',[1n,1n]]],value:[0n,1n]};
  assert.deepEqual(sectionOf(sheared),[expected,eq(2,4)]);
});

test('[Gram section/compound] a dense ternary section loses two readings without guessing its ray',()=>{
  // In the proof chart the free entries are a=M11, b=M22-c, c=M12.
  // The bottom diagonal is b+c,b+2c,b+3c. Its pairwise products
  // span b²,bc,c²; the top principal minors then give ab,ac.
  const rows=[['2:3'],['2:4'],['3:4'],['1:3','1:2'],['1:4','1:2'],
    ['3:3','2:2','1:2'],['4:4','2:2','1:2','1:2']].map(([k,...tail])=>
    [ [k,1],...tail.map(t=>[t,-1]) ]);
  // x_old=(I+J)x_new makes the section dense. Its only real support
  // becomes span(4,-1,-1,-1), with no vanished original cross reading.
  const substitute=terms=>terms.flatMap(([k,q])=>{
    const [a,b]=k.split(':').map(Number);
    return [1,2,3,4].flatMap(i=>[1,2,3,4].map(j=>[`${Math.min(i,j)}:${Math.max(i,j)}`,
      q*(1+Number(a===i))*(1+Number(b===j))]));
  });
  const equations=rows.map(r=>quadratic(substitute(r)));
  const expected=[1,2,3].map(i=>({terms:[[String(i),[1n,1n]],['4',[i===1?4n:-1n,1n]]],value:[0n,1n]}));
  assert.deepEqual(sectionOf(equations),expected);
  const [first,...other]=equations;
  assert.deepEqual(sectionOf([first,...other.map(({terms})=>({...first,terms:[...terms,...first.terms]})).reverse()]),expected);
});

test('[Gram section/marker] an uncentred section keeps its affine scale without a saved witness',()=>{
  // X=x-2, Y=y-3. X²+Y²=0, XY+X=0, X²+Y=0 share no centre.
  // Their linear/constant columns are independent; dropping the marker
  // would discard all three comparisons. At h=1 the only point is (2,3).
  const a=quadratic([['1:1',1],['2:2',1],['0:1',-4],['0:2',-6]],-13);
  const b=quadratic([['1:2',1],['0:1',-2],['0:2',-2]],-4);
  const c=quadratic([['1:1',1],['0:1',-4],['0:2',1]],-1);
  const expected=[{terms:[['1',[1n,1n]]],value:[2n,1n]},{terms:[['2',[1n,1n]]],value:[3n,1n]}];
  assert.deepEqual(sectionOf([a,b,c]),expected);
  assert.deepEqual(sectionOf([c,{terms:[...a.terms,...b.terms],value:rational(-17)},a]),expected);
  // The open alternative x-2 = ±(y-3) spans the full affine plane.
  assert.deepEqual(sectionOf([quadratic([['1:1',1],['2:2',-1],['0:1',-4],['0:2',6]],5)]),[]);
});

test('[Gram section/finite trace] whole-table reduction removes nilpotents without resolving the remaining conjugates',()=>{
  // x²=y, xy=z; the table is Q[x]/((x²-2)²). At either point y=2 and z=2x.
  const rows=[quadratic([['1:1',1],['0:2',-1]]),quadratic([['1:2',1],['0:3',-1]]),
    quadratic([['1:3',1],['0:2',-4]],-4),quadratic([['2:2',1],['0:2',-4]],-4),
    quadratic([['2:3',1],['0:3',-4],['0:1',4]]),quadratic([['3:3',1],['0:2',-12]],-16)];
  const expected=[{terms:[['1',[1n,1n]],['3',[-1n,2n]]],value:[0n,1n]},
    {terms:[['2',[1n,1n]]],value:[2n,1n]}];
  assert.deepEqual(sectionOf(rows),expected);
  const [a,...rest]=rows;
  assert.deepEqual(sectionOf([a,...rest.map(r=>({...r,terms:[...a.terms,...r.terms]})).reverse()]),expected);
  // Inconsistent entries xz and y² agree at the points but not on the
  // nonreduced table: the associator ideal must repair the multiplication.
  assert.deepEqual(sectionOf(rows.with(2,quadratic([['1:3',1],['0:2',-5]],-6))),expected);
});

test('[Gram section/finite support] a zero radius removes only its own readout components',()=>{
  const a=quadratic([['1:1',1],['0:1',-1]]),b=quadratic([['1:2',1],['0:1',-2]]),
    c=quadratic([['2:2',1],['0:2',-5]],-6);
  const pin=(i,v)=>({terms:[[String(i),[1n,1n]]],value:[BigInt(v),1n]});
  // (0,2),(0,3) cannot represent a positive radius, (1,2) can.
  assert.deepEqual(sectionOf([a,b,c]),[pin(1,1),pin(2,2)]);
  // x=1 or 2, z=x-1. z can go away during row reduction, not its nonzero domain.
  const span=quadratic([['2:2',1],['0:2',-3]],-2),link=quadratic([['0:1',1],['0:2',-1]],-1);
  assert.deepEqual(sectionOf([span,link]),[pin(1,1),pin(2,2)]);
  const swap=({terms,value})=>({terms:terms.map(([k,q])=>[k.replace(/[12]/g,i=>String(3-Number(i))).replace(':2:1',':1:2'),q]),value});
  assert.deepEqual(sectionOf([link,span].map(swap)),[pin(1,2),pin(2,1)]);
  // Weighted trace is not a sign filter. Negative nonzero conjugates stay.
  assert.deepEqual(sectionOf([quadratic([['1:1',1],['0:1',-1]],2)]),[]);
});

test('[Gram section/cyclic table] a hidden multiplier recovers a whole table from three input rows',()=>{
  // s=b-a, b=s², c=s³. Only s's three products are supplied.
  const rows=[quadratic([['1:1',-1],['1:2',1],['0:3',-1],['0:2',1]]),
    quadratic([['1:2',-1],['2:2',1],['0:3',-1]]),quadratic([['1:3',-1],['2:3',1],['0:2',-4]],-4)];
  const expected=[{terms:[['1',[1n,1n]],['3',[1n,2n]]],value:[2n,1n]},
    {terms:[['2',[1n,1n]]],value:[2n,1n]}];
  assert.deepEqual(sectionOf(rows),expected);
  const [a,b,c]=rows;
  assert.deepEqual(sectionOf([c,{...b,terms:[...a.terms,...b.terms]},a]),expected);
  assert.deepEqual(sectionOf([a,b]),[],'an incomplete orbit is not a finite table');
});

test('[Gram section/cyclic constraints] structure completion does not replace the residual rows',()=>{
  const a=quadratic([['1:1',1],['0:2',-1]]),b=quadratic([['1:2',1],['0:3',-1]]),
    c=quadratic([['1:3',1],['0:2',-3]],-2),d=quadratic([['2:2',1],['0:2',-4]],-4);
  // (x²-1)(x²-2)=0 spans all four lifted readouts over C before d.
  assert.deepEqual(sectionOf([a,b,c]),[]);
  assert.deepEqual(sectionOf([c,d,b,a]),[{terms:[['1',[1n,1n]],['3',[-1n,2n]]],value:[0n,1n]},
    {terms:[['2',[1n,1n]]],value:[2n,1n]}]);
});

test('[Gram section/open module] nilpotent action and impossible support leave the same free readouts',()=>{
  // N=x-2: Nb=c-d and Nc=Nd=0. b and c can still vary independently.
  const [link,left,right]=[
    quadratic([['1:2',1],['0:2',-2],['0:3',-1],['0:4',1]]),
    quadratic([['1:3',1],['0:3',-2]]),quadratic([['1:4',1],['0:4',-2]])];
  const repeated=quadratic([['1:1',1],['0:1',-4]],-4);
  const split=quadratic([['1:1',1],['0:1',-1]],2);
  const expected=[{terms:[['1',[1n,1n]]],value:[2n,1n]},
    {terms:[['3',[1n,1n]],['4',[-1n,1n]]],value:[0n,1n]}];
  assert.deepEqual(sectionOf([repeated,link,left,right]),expected);
  // The x=-1 component forces all three other radii to vanish. The
  // same identities must follow after an invertible change of input rows.
  assert.deepEqual(sectionOf([right,{...split,terms:[...split.terms,...left.terms]},link,left]),expected);
  assert.deepEqual(sectionOf([link,left,right]),[]);
  // A nonzero negative branch is not removed by the module support test.
  assert.deepEqual(sectionOf([split,
    quadratic([['1:2',1],['0:2',-2],['0:3',-1],['0:4',1],['0:1',-1]],-2),
    quadratic([['1:3',1],['0:3',-2],['0:1',-2]],-4),
    quadratic([['1:4',1],['0:4',-2],['0:1',-2]],-4)]),expected.slice(1));
});

test('[Gram section/partial action] a residual product cannot hide a finite scalar action',()=>{
  // x=1 or 2; (x-1)b=(x-1)c=a, and ad=1. xd is not in the input row space.
  const rows=[quadratic([['1:1',1],['0:1',-3]],-2),
    quadratic([['1:2',1],['0:2',-1],['0:4',-1]]),
    quadratic([['1:3',1],['0:3',-1],['0:4',-1]]),quadratic([['4:5',1]],1)];
  const eq=i=>({terms:[[String(i),[1n,1n]],['4',[-1n,1n]]],value:[0n,1n]});
  const expected=[{terms:[['1',[1n,1n]]],value:[2n,1n]},eq(2),eq(3)];
  assert.deepEqual(sectionOf(rows),expected);
  const [a,b,c,d]=rows;
  assert.deepEqual(sectionOf([d,{...b,terms:[...b.terms,...c.terms]},a,c]),expected);
  // If an eliminated radius was e=x-1, the guard survives even though
  // e is no longer an action column. The remaining b,c are free but equal.
  const mix=quadratic([['1:2',1],['1:3',-1],['0:2',-1],['0:3',1]]);
  const rest=quadratic([['2:4',1]],1),guard=quadratic([['0:1',-1],['0:5',1]],-1);
  assert.deepEqual(sectionOf([a,mix,rest]),[]);
  assert.deepEqual(sectionOf([a,mix,rest,guard]),[
    expected[0],{terms:[['2',[1n,1n]],['3',[-1n,1n]]],value:[0n,1n]},
    {terms:[['5',[1n,1n]]],value:[1n,1n]}]);
});

test('[Gram section/hidden partial action] a rank-one coefficient direction need not be a named readout',()=>{
  // Let t=x+y. The t-linear part is the same partial module, but neither
  // x nor y has a finite scalar relation in the original names.
  const rows=[quadratic([['1:1',1],['1:2',2],['2:2',1],['0:1',-3],['0:2',-3]],-2),
    quadratic([['1:3',1],['2:3',1],['0:3',-1],['0:5',-1]]),
    quadratic([['1:4',1],['2:4',1],['0:4',-1],['0:5',-1]]),quadratic([['5:6',1]],1)];
  const eq=(i,j,gain,value)=>({terms:[[String(i),[1n,1n]],[String(j),[BigInt(gain),1n]]],value:[BigInt(value),1n]});
  const expected=[eq(1,2,1,2),eq(3,5,-1,0),eq(4,5,-1,0)];
  assert.deepEqual(sectionOf(rows),expected);
  const [p,q,r,s]=rows;
  assert.deepEqual(sectionOf([s,{...p,terms:[...p.terms,...r.terms]},q,r]),expected);
  // t=x-y now has to be zero. A derived scalar is not an original radius
  // and must not receive a nonzero guard of its own.
  assert.deepEqual(sectionOf([quadratic([['1:1',1],['1:2',-2],['2:2',1],['0:1',-1],['0:2',1]]),
    quadratic([['1:3',1],['2:3',-1],['0:3',-1],['0:5',1]]),
    quadratic([['1:4',1],['2:4',-1],['0:4',-1],['0:5',1]]),s]),
  [eq(1,2,-1,0),...expected.slice(1)]);
});

test('[Gram section/anchor algebra] two hidden anchors control different ports with an open scale',()=>{
  // t=x+y and s=z+w have disjoint gauges; neither chart alone covers the lift.
  const t=quadratic([['1:1',1],['1:2',2],['2:2',1],['0:1',-3],['0:2',-3]],-2);
  const s=quadratic([['3:3',1],['3:4',2],['4:4',1],['0:3',-4],['0:4',-4]],-3);
  const p=quadratic([['1:5',1],['2:5',1],['0:5',-1],['0:7',-1]]);
  const q=quadratic([['3:6',1],['4:6',1],['0:6',-1],['0:7',-1]]);
  const guard=quadratic([['7:8',1]],1);
  const line=(i,j,gain,value)=>({terms:[[i,rational(1)],[j,rational(gain)]],value:rational(value)});
  const expected=[line('1','2',1,2),line('3','4',1,3),line('5','7',-1,0),line('6','7',-0.5,0)];
  assert.deepEqual(sectionOf([t,s,p,q,guard]),expected);
  const add=(u,v)=>({terms:[...u.terms,...v.terms],value:rational(Number(u.value[0])+Number(v.value[0]))});
  assert.deepEqual(sectionOf([add(t,q),add(s,p),add(p,guard),q,guard]),expected);
});

test('[Gram section/anchor algebra] conjugate directions have one rational multiplication table',()=>{
  // On shifting by (1,1), the two pencil rays are (u ± √2 v)².
  // The unrelated product keeps the whole readout orbit open.
  const rows=[quadratic([['1:1',1],['2:2',2],['0:1',-2],['0:2',-4]],-3),
    quadratic([['1:2',2],['0:1',-2],['0:2',-2]],-2),quadratic([['3:4',1]],1)];
  const anchorOf=new Function(readFileSync(new URL('./engine.js',import.meta.url),'utf8')+`
    return rows=>{
      const combine=terms=>{
        const m=new Map();for(const [k,q] of terms)m.set(k,qAdd(m.get(k)??rational(0),q));
        return [...m].filter(([,q])=>q[0]);
      };
      const A=radialAnchorAlgebra(rows,['1','2','3','4'],combine);
      const r=radialAnchorModule(rows,['0','1','2','3','4'],combine,[],A);
      return {dimension:A.names.length,rows:radialRows(affineReduce(r))};
    };`)();
  const expected=[1,2].map(i=>({terms:[[String(i),rational(1)]],value:rational(1)}));
  assert.deepEqual(anchorOf(rows),{dimension:2,rows:expected});
});

test('[Gram section/anchor support] a flat component survives a nonflat neighbour without projecting input',()=>{
  const square=quadratic([['1:1',1],['1:2',2],['2:2',1],['0:1',-3],['0:2',-3]],-2);
  const link=quadratic([['1:3',1],['2:3',1],['0:3',-1],['0:4',-1]]);
  // All squares of linear combinations of u-1 and v-1 are anchors,
  // so their connected block has a positive-dimensional lift.
  const squareOf=(i,j,value)=>quadratic([[`${i}:${i}`,1],[`${i}:${j}`,2],[`${j}:${j}`,1],
    [`0:${i}`,-2],[`0:${j}`,-2]],value);
  const u=squareOf(5,6,1),v=squareOf(7,8,7);
  const uv=quadratic([['5:7',1],['5:8',1],['6:7',1],['6:8',1],
    ['0:5',-1],['0:6',-1],['0:7',-1],['0:8',-1]],3);
  const anchorRows=new Function(readFileSync(new URL('./engine.js',import.meta.url),'utf8')+`
    return rows=>{
      const reduced=affineReduce(rows,(a,b)=>Number(radialLinear(a))-Number(radialLinear(b))||a.localeCompare(b));
      const combine=terms=>{
        const m=new Map();for(const [k,q] of terms)m.set(k,qAdd(m.get(k)??rational(0),q));
        return [...m].filter(([,q])=>q[0]);
      };
      return radialRows(affineReduce(radialAnchoredRows(reduced,['1','2','3','4','5','6','7','8'],affineCoordinates(reduced),combine,[])))
        .filter(r=>r.terms.every(([k])=>Number(k)<=4)).map(r=>({...r,terms:r.terms.sort(([a],[b])=>a.localeCompare(b))}));
    };`)();
  const expected=[{terms:[['1',rational(1)],['2',rational(1)]],value:rational(2)},
    {terms:[['3',rational(1)],['4',rational(-1)]],value:rational(0)}];
  const tied={terms:[...square.terms,...u.terms],value:rational(-1)};
  assert.deepEqual(anchorRows([tied,v,uv,link,u]),expected);
  assert.deepEqual(anchorRows([tied,v,uv,link]),[], 'discarding the outside terms would create a false anchor');
});

test('[Gram section/flat localization] a dense nonflat section exposes its isolated finite anchor without splitting coordinates',()=>{
  // In the (t,u,v) chart the quadratic section is t² ⊕ Sym²(u,v).
  // In the input chart all four slots belong to one support component.
  const product=(a,b,value)=>{
    const terms=a.flatMap(([i,p])=>b.map(([j,q])=>[`${Math.min(i,j)}:${Math.max(i,j)}`,p*q]));
    const constant=terms.find(([k])=>k==='0:0')?.[1]??0;
    return quadratic(terms.filter(([k])=>k!=='0:0'),value-constant);
  };
  const t=[[1,1],[2,1],[4,1],[0,-5]],u=[[1,1],[2,-1]],v=[[3,1],[4,1],[0,-3]];
  const anchor=product(t,t,0),a=product(u,u,1),b=product(u,v,1),c=product(v,v,1);
  const verify=new Function(readFileSync(new URL('./engine.js',import.meta.url),'utf8')+`
    return (rows,expected,count=4)=>{
      const eq=affineReduce(rows,(a,b)=>Number(radialLinear(a))-Number(radialLinear(b))||a.localeCompare(b));
      const combine=terms=>{
        const m=new Map();for(const [k,q] of terms)m.set(k,qAdd(m.get(k)??rational(0),q));
        return [...m].filter(([,q])=>q[0]);
      };
      const ids=Array.from({length:count},(_,i)=>String(i+1));
      const section=radialRows(eq),algebra=radialAnchorAlgebra(section,ids,combine);
      if(!algebra)return null;
      const reads=radialAnchorModule(section,['0',...ids],combine,[],algebra),reduced=affineReduce(reads);
      return {dim:algebra.names.length,consistent:!affineInconsistent(reduced),
        equivalent:JSON.stringify(affineNormalForm(reads))===JSON.stringify(affineNormalForm(expected))};
    };`)();
  const expected=[{terms:[['1',1],['2',1],['4',1]],value:5}];
  const target=product(t,t,4); // (t-5)²=4 permits t=3 and t=7.
  const tied={terms:[...a.terms,...anchor.terms],value:rational(-24)};
  assert.deepEqual(verify([anchor,a,b,c],expected),{dim:1,consistent:true,equivalent:true});
  assert.deepEqual(verify([c,b,tied,a],expected),{dim:1,consistent:true,equivalent:true});
  assert.deepEqual(verify([target,a,b,c],[]),{dim:1,consistent:true,equivalent:true});
  assert.equal(verify([a,b,c],[]),null,'a continuum need not expose any flat support');
  const dense=[[1,1],[2,1],[5,1],[0,-3]],other=[[1,1],[2,-1],[5,1],[0,-1]];
  const left=[[2,1],[3,1],[0,-1]],right=[[4,1],[5,1],[0,-1]];
  const rows=[product(dense,dense,0),product(other,other,0),
    product(left,left,1),product(left,right,1),product(right,right,1)];
  const expectedBoth=[{terms:[['1',1],['5',1]],value:2},{terms:[['2',1]],value:1}];
  assert.deepEqual(verify(rows.reverse(),expectedBoth,5),{dim:2,consistent:true,equivalent:true});
});

test('[Gram section/conditional products] lift a conditional vector equality before projecting the anchor',()=>{
  // x=2 would force y=2 and z=3. The lifted products force yz=6 in that
  // component only. The x=1 component leaves y,z,d open on y*z=7, y*d=1.
  const p=quadratic([['1:1',1],['0:1',-3]],-2);
  const y=quadratic([['1:2',1],['0:2',-1],['0:1',-2]],-2);
  const z=quadratic([['1:3',1],['0:3',-1],['0:1',-3]],-3);
  const guard=quadratic([['2:4',1]],1),product=n=>quadratic([['2:3',1]],n);
  const expected=[{terms:[['1',rational(1)]],value:rational(1)}];
  assert.deepEqual(sectionOf([p,y,z,product(7),guard]),expected);
  assert.deepEqual(sectionOf([guard,z,{terms:[...y.terms,...p.terms],value:rational(-4)},p,product(7)]),expected);
  assert.deepEqual(sectionOf([p,y,z,product(6),guard]),[],'both anchor factors still have realizations');
});

test('[Gram section/native marker] three original end distances fix both radii without a common centre',()=>{
  const {f,path,groups}=orthogonalPaths({x:2,y:3},([x,y,z])=>[-z,x,-y]);
  const x=[0,1,'x'],y=[1,1,'y'];
  const tips=[path([x,[0,-1,2],y,[1,-1,3],[2,1,1]]),
    path([x,[0,1,'y'],[0,-1,4]]),
    path([x,[0,-1,2],[1,1,'x'],[1,-1,'y'],[1,1,2]])];
  for(const tip of tips) f.ok('dim.setDistance',O,tip,1);
  expectDefinition(f,{dof:0});
  const saved=f.ok('file.save'),doc=JSON.parse(saved);
  assert.equal(doc.distances.length,3);
  for(const [,line] of groups) assert.equal(doc.nodes.find(n=>n.label===line[1].path.at(-1)).r.kind,'free');
  const form=f.ok('model.normalForm').affine;
  doc.distances.reverse();
  f.ok('file.open',JSON.stringify(doc));
  expectDefinition(f,{dof:0});
  assert.deepEqual(f.ok('model.normalForm').affine,form);
});

test('[Gram section/native scale] a free ratio drives both lengths and enters the entire Gram column',()=>{
  const {f,path,groups}=orthogonalPaths({a:2,b:1});
  const tip=path([[0,1,'a'],[0,-1,'b'],[0,-1,'b'],[2,1,1]]);
  f.ok('dim.setDistance',O,tip,1);expectDefinition(f,{dof:1});
  const form=f.ok('model.normalForm'),saved=f.ok('file.save'),doc=JSON.parse(saved);
  const a=groups.get('a'),b=groups.get('b'),index=ref=>doc.nodes.find(n=>n.label===ref.path.at(-1)).id;
  const A=index(a[1]),B=index(b[1]),keys=form.affine.columns,col=keys.find(k=>k===`g:${A}:${A}`);
  assert.ok(col);
  const radial=form.radial.blocks.find(b=>b.kind==='affine-length-line');
  assert.deepEqual(radial.expressions,[{variable:A,gain:'2'},{variable:B,gain:'1'}]);
  const {affineReduce}=new Function(readFileSync(new URL('./engine.js',import.meta.url),'utf8')+';return {affineReduce};')();
  const frac=s=>{const [n,d='1']=s.split('/');return rational(BigInt(n),BigInt(d));};
  const reduced=affineReduce(form.affine.rows.map(({terms,value})=>({terms:terms.map(([k,q])=>[k,frac(q)]),value:frac(value)})));
  const g=(i,j)=>`g:${Math.min(i,j)}:${Math.max(i,j)}`;
  for(const {id} of doc.nodes)assert.ok(affineDetermines(reduced,{terms:[[g(A,id),1],[g(B,id),2]],value:0}));
  const point=r=>f.api.snapshot().points.find(p=>JSON.stringify(p.ref)===JSON.stringify(r));
  // Drive the first length; the other is on a different mother handle.
  f.ok('edit.move',[a[1]],[4,0,0]);expectDefinition(f,{dof:1});
  near(point(a[1]).position[0],4);near(point(b[1]).position[0],2);
  assert.deepEqual(f.ok('model.normalForm').affine,form.affine);
  f.ok('dim.removeDistance',O,tip);expectDefinition(f,{dof:2});
  f.ok('history.undo');expectDefinition(f,{dof:1});
  f.ok('file.open',saved);expectDefinition(f,{dof:1});
});


test('[Gram section/native affine line] negative gain transports with its carrier without saving a lock',()=>{
  const rotate=([x,y,z])=>[-y,z,x];
  const {f,path,groups}=orthogonalPaths({a:1,b:2},rotate);
  const unrelated=f.ok('draw.extend',O,[4,5,6]);
  const point=r=>f.api.snapshot().points.find(p=>JSON.stringify(p.ref)===JSON.stringify(r));
  const untouched=point(unrelated).position;
  const tip=path([[0,-1,'a'],[0,-1,'b'],[0,1,3],[2,1,1]]);
  f.ok('dim.setDistance',O,tip,1);
  const {radial}=f.ok('model.normalForm');
  const line=radial.blocks.find(b=>b.kind==='affine-length-line');
  assert.ok(line);assert.equal(line.dimension,1);
  assert.ok(line.expressions.some(e=>e.gain==='-1' && e.offset==='3'));
  const a=groups.get('a')[1],b=groups.get('b')[1];
  f.ok('edit.move',[a],rotate([-2,0,0]));
  near(point(a).position[2],-2);
  near(point(b).position[2]-point(a).position[2],-1);
  assert.deepEqual(point(unrelated).position,untouched);
  const saved=f.ok('file.save');
  for(const ref of [a,b])assert.equal(JSON.parse(saved).nodes.find(n=>n.label===ref.path.at(-1)).r.kind,'free');
  f.ok('file.open',saved);
  assert.deepEqual(f.ok('model.normalForm').radial,radial);
  const rejected=f.api.run('edit.move',[a],rotate([-4,0,0]));
  assert.equal(rejected.ok,false);assert.equal(f.ok('file.save'),saved);
  f.ok('dim.removeDistance',O,tip);
  assert.ok(!f.ok('model.normalForm').radial.blocks.some(b=>b.kind==='affine-length-line'));
  f.ok('history.undo');assert.deepEqual(f.ok('model.normalForm').radial,radial);
});

test('[Gram section/readable core] nonflat finite directions induce exact radial rows',()=>{
  // Four disjoint linear forms; their equal-diagonal quadratic section
  // has eight trace-normalized anchor directions, but only seven first readouts.
  const verify=new Function(readFileSync(new URL('./engine.js',import.meta.url),'utf8')+`
    return (centre,mix)=>{
      const zero=rational(0),one=rational(1),ids=['1','2','3','4','5','6','7'];
      const combine=terms=>{
        const m=new Map();for(const [k,q] of terms)m.set(k,qAdd(m.get(k)??zero,q));
        return [...m].filter(([,q])=>q[0]);
      };
      const x=[[[1,1],[0,-centre]],[[2,1],[5,1],[0,-1]],[[3,1],[6,1],[0,-1]],[[4,1],[7,1],[0,-1]]];
      const product=(a,b)=>a.flatMap(([i,p])=>b.map(([j,q])=>[gramKey(i,j),rational(p*q)]));
      const row=(terms,value)=>{
        const data=new Map(combine(terms));value=qAdd(rational(value),qNeg(data.get(gramKey(0,0))??zero));
        data.delete(gramKey(0,0));return {terms:[...data],value};
      };
      let input=[row(x.flatMap(u=>product(u,u)),4),...x.flatMap((u,i)=>x.slice(i+1).map(v=>row(product(u,v),1)))];
      if(mix)input=input.map(({terms,value},i)=>i?row([...terms,...input[i-1].terms],qAdd(value,input[i-1].value)):input[0]).reverse();
      const A=radialAnchorAlgebra(input,ids,combine);
      if(!A)return null;
      const guards=ids.map(i=>[[i,one]]),rows=radialAnchorModule(input,['0',...ids],combine,guards,A);
      const expected=x.slice(1).map(u=>({terms:[["1",-1],...u.slice(0,-1).map(([k,q])=>[String(k),q])],value:1-centre}));
      const closed=radialSection(input);
      return {dim:A.names.length,rows:affineNormalForm(rows),expected:affineNormalForm(expected),closed:closed?.rank};
    };`);
  const evaluate=verify(),run=evaluate(1,false);
  assert.equal(run.dim,8);assert.deepEqual(run.rows,run.expected);assert.equal(run.closed,4);
  assert.deepEqual(evaluate(1,true),run);
  const both=evaluate(2,true);
  assert.equal(both.dim,8);assert.deepEqual(both.rows,both.expected);
  assert.equal(both.closed,3,'a retained second positive branch must not give an absolute length');
});

test('[Gram section/native projection] mixed chords drive a hidden square without proving their own redundancy',()=>{
  for(const reverse of [false,true]) {
    const f=fixture(),x=f.ok('draw.start',[10,0,0]),y=f.ok('draw.extend',O,[5,12,0]),z=f.ok('draw.extend',O,[14,0,0]);
    f.ok('dim.setLength',[O,x],10);f.ok('dim.setLength',[O,z],14);
    f.ok('rel.equalAngles',[[[O,x],[O,y]],[[O,z],[O,y]]]);
    const chords=[[x,13],[z,15]];if(reverse)chords.reverse();
    for(const [p,d] of chords)f.ok('dim.setDistance',p,y,d);
    const radial=()=>f.ok('model.normalForm').radial;
    assert.equal(radial().dof,0);
    assert.deepEqual(f.ok('model.definition').redundant,[]);
    f.ok('dim.setDistance',z,y,13);
    const position=f.api.snapshot().points[2].position;
    near(Math.hypot(...position)**2,309);near(position[0],12);
    f.ok('dim.removeDistance',x,y);assert.equal(radial().dof,1);
    f.ok('history.undo');assert.equal(radial().dof,0);
  }
});

test('[Gram section/native projection] equal squares from a free chart cancel a common angular coefficient',()=>{
  const f=fixture(),a=f.ok('draw.start',[10,0,0]),b=f.ok('draw.extend',O,[14,0,0]);
  const x=f.ok('draw.extend',O,[5,12,0]),y=f.ok('draw.extend',O,[5,-12,0]),t=f.ok('draw.extend',O,[0,0,84]);
  f.ok('dim.setLength',[O,a],10);f.ok('dim.setLength',[O,b],14);
  f.ok('rel.equalAngles',[[[O,a],[O,x]],[[O,b],[O,y]]]);
  for(const p of [x,y]){f.ok('rel.perpendicular',[O,p],[O,t]);f.ok('dim.setDistance',p,t,85);}
  f.ok('dim.setDistance',a,x,13);f.ok('dim.setDistance',b,y,15);
  assert.equal(f.ok('model.normalForm').radial.dof,0);
  f.ok('dim.setDistance',b,y,13);
  const squares=f.api.snapshot().points.slice(3).map(p=>Math.hypot(...p.position)**2);
  [309,309,6916].forEach((v,i)=>near(squares[i],v));
  assert.deepEqual(f.ok('model.definition').redundant,[]);
});

test('[Gram section/native projection] one angular elimination changes the coefficient quotient of the next',()=>{
  const f=fixture(),a=f.ok('draw.start',[10,0,0]),b=f.ok('draw.extend',O,[14,0,0]);
  const x=f.ok('draw.extend',O,[5,12,0]),y=f.ok('draw.extend',O,[-8,12,0]),z=f.ok('draw.extend',O,[85/13,204/13,0]);
  for(const [p,d] of [[a,10],[b,14],[z,17]])f.ok('dim.setLength',[O,p],d);
  for(const [p,q,r] of [[a,b,x],[x,z,y]])f.ok('rel.equalAngles',[[[O,p],[O,r]],[[O,q],[O,r]]]);
  for(const [p,q,d] of [[x,y,13],[z,y,15],[a,x,13],[b,x,15],[z,y,13]])f.ok('dim.setDistance',p,q,d);
  const points=f.api.snapshot().points;
  near(Math.hypot(...points[3].position)**2,169);near(Math.hypot(...points[4].position)**2,390);
  assert.deepEqual(f.ok('model.definition').redundant,[]);
});

test('[Gram section/native projection] an angular slice drives radii outside its source chord',()=>{
  const f=fixture(),a=f.ok('draw.start',[3,0,0]),b=f.ok('draw.extend',O,[0,4,0]);
  const x=f.ok('draw.extend',O,[0,0,5]),y=f.ok('draw.extend',O,[12,0,0]);
  for(const [p,d] of [[a,3],[b,4],[y,12]])f.ok('dim.setLength',[O,p],d);
  f.ok('rel.equalAngles',[[[O,a],[O,b]],[[O,x],[O,y]]]);
  f.ok('dim.setDistance',a,b,5);f.ok('dim.setDistance',x,y,13);f.ok('dim.setDistance',x,y,15);
  near(Math.hypot(...f.api.snapshot().points[3].position),9);
  assert.deepEqual(f.ok('model.definition').redundant,[]);
  f.ok('dim.removeDistance',a,b);assert.equal(f.ok('model.normalForm').radial.dof,1);
});

test('[Gram section/native projection] a positive product cancels without determining either factor',()=>{
  const f=fixture(),a=f.ok('draw.start',[3,0,0]),b=f.ok('draw.extend',O,[0,4,0]);
  const c=f.ok('draw.extend',O,[0,0,3]),x=f.ok('draw.extend',O,[0,0,5]),y=f.ok('draw.extend',O,[12,0,0]);
  f.ok('dim.setLength',[O,y],12);f.ok('rel.equalLength',[O,a],[O,c]);
  f.ok('rel.perpendicular',[O,a],[O,b]);f.ok('rel.equalAngles',[[[O,c],[O,b]],[[O,x],[O,y]]]);
  for(const [p,q,d] of [[a,b,5],[c,b,5],[x,y,13],[x,y,15]])f.ok('dim.setDistance',p,q,d);
  near(Math.hypot(...f.api.snapshot().points[4].position),9);
  assert.equal(f.ok('model.normalForm').radial.dof,1);
});

test('[Gram section/native projection] an unknown positive sum cancels as one angular coefficient',()=>{
  const f=fixture(),a=f.ok('draw.start',[3,0,0]),b=f.ok('draw.extend',a,[3,4,0]);
  const c=f.ok('draw.extend',O,[0,0,12]),x=f.ok('draw.extend',O,[0,0,5]),y=f.ok('draw.extend',O,[12,0,0]);
  for(const p of [y,c])f.ok('dim.setLength',[O,p],12);
  f.ok('rel.perpendicular',[O,a],[a,b]);
  f.ok('rel.equalAngles',[[[O,a],[O,c]],[[O,c],[a,b]],[[O,x],[O,y]]]);
  for(const [p,q,d] of [[O,b,5],[b,c,13],[x,y,13],[x,y,15]])f.ok('dim.setDistance',p,q,d);
  near(Math.hypot(...f.api.snapshot().points[4].position),9);
  assert.equal(f.ok('model.normalForm').radial.dof,1);
});

test('[Gram section/mixed quotient] oriented coefficient rays survive row mixing but not a sign reversal',()=>{
  const rank=new Function(readFileSync(new URL('./engine.js',import.meta.url),'utf8')+`
    ;return (sign,mix)=>{
      const u=[['!c/g:0:1',2],['!c/g:0:2',sign*3]],v=[['!d/g:0:1',2],['!d/g:0:2',sign*3]];
      return radialMixedSlices([mix?u.concat(v):u,v].map(terms=>({terms,value:0}))).angles.rank;
    }`)();
  for(const mix of [false,true]){assert.equal(rank(1,mix),2);assert.equal(rank(-1,mix),0);}
});

test('[Gram section/native projection] a pure angular slice reconstructs a misaligned seed without a helper chord',()=>{
  const f=fixture(),a=f.ok('draw.start',[3,0,0]),b=f.ok('draw.extend',a,[3,4,0]);
  const c=f.ok('draw.extend',O,[4,4,Math.sqrt(112)]);
  f.ok('dim.setLength',[O,c],12);f.ok('rel.perpendicular',[O,a],[a,b]);
  f.ok('rel.equalAngles',[[[O,a],[O,c]],[[O,c],[a,b]]]);
  f.ok('dim.setDistance',O,b,5);f.ok('dim.setDistance',b,c,13);
  const [,u,v,w]=f.api.snapshot().points.map(p=>p.position);
  for(const p of [u,v])near(p.reduce((s,t,i)=>s+t*w[i],0),0);
  assert.deepEqual(f.ok('model.definition').redundant,[]);
});

test('[Gram section/pencil] a positive pencil can force two readings or only their sum',()=>{
  const run=new Function(readFileSync(new URL('./engine.js',import.meta.url),'utf8')+`
    ;return (sign,mix)=>{
      const u=[['!c/g:0:1',1],['!d/g:0:2',1]],v=[['!d/g:0:1',1],['!c/g:0:2',sign]];
      const {angles}=radialMixedSlices((mix?[v,u.concat(v,v)]:[u,v]).map(terms=>({terms,value:0})));
      return [angles.rank,affineDetermines(angles,{terms:[['!c/',1],['!d/',1]],value:0})];
    }`)();
  for(const mix of [false,true]) {
    assert.deepEqual(run(-1,mix),[2,true]);assert.deepEqual(run(1,mix),[1,true]);
  }
});

test('[Gram section/projection] a fixed combination saturates a reference plane without either cross dot fixed',()=>{
  for(const free of [false,true]) {
    const f=fixture(),a=f.ok('draw.start',[3,0,0]),b=f.ok('draw.extend',a,[1.5,Math.sqrt(6.75),0]);
    const c=f.ok('draw.extend',O,[0,0,4]);if(free)f.ok('draw.extend',O,[0,2,0]);
    for(const [p,q,v] of [[O,a,3],[a,b,3],[O,c,4]])f.ok('dim.setLength',[p,q],v);
    f.ok('dim.setAngle',[O,a],[a,b],Math.PI/3);f.ok('dim.setDistance',b,c,1);
    expectDefinition(f,{dof:free?3:0});
    const [,u,v,w]=f.api.snapshot().points.map(p=>p.position);
    for(const i of [0,1,2])near(4*v[i],3*w[i]);
    f.ok('dim.removeDistance',b,c);expectDefinition(f,{dof:free?5:2});
  }
});

test('[Gram section/module] one unknown multiplier acts on an entire angular chain, not just each coefficient',()=>{
  const run=new Function(readFileSync(new URL('./engine.js',import.meta.url),'utf8')+`
    ;return (n,distinct,reverse)=>{
      const rows=Array.from({length:n},(_,i)=>({value:0,terms:[['!'+i+'/x',1],['!'+i+'/y',distinct?-i-1:-1],
        ...(i+1<n?[['!'+(i+1)+'/y',-1]]:[])]}));
      if(reverse)rows.reverse();
      return radialMixedSlices(rows).angles.pivots;
    }`)();
  for(const reverse of [false,true]) {
    assert.deepEqual(run(4,false,reverse),['!1/','!2/','!3/']);
    assert.deepEqual(run(4,true,reverse),[]);
  }
});

test('[Gram section/module] an undetermined cosine forces a radial relation across distinct positive eigenspaces',()=>{
  const run=new Function(readFileSync(new URL('./engine.js',import.meta.url),'utf8')+`
    ;return (offset)=>{
      const h=['g:0:1','g:0:2','g:0:3'];
      const mixed=h.map((k,i)=>({terms:[['!c/'+k,1],[k,-.25],[h[0],(i+1)*.25-1],
        [h[1],2-(i+1)*.25],[h[2],-1],...(i===2?[[h[0],-offset],[h[1],2*offset],[h[2],-offset]]:[])],value:0}));
      const rows=radialMixedSection([],radialRows(affineReduce(mixed)),[]);
      return radialRows(affineReduce(rows)).map(r=>r.terms.map(([k,q])=>[k,qText(q)]));
    }`)();
  // Both (1,1,1) and (1,2,3) are positive, at cosines 1/4 and 1/2.
  assert.deepEqual(run(0),[[['g:0:1','1'],['g:0:2','-2'],['g:0:3','1']]]);
  // The perturbation admits a third positive direction (1,1,9/8) at 3/8.
  assert.deepEqual(run(.125),[]);
});

test('[Gram section/saturation] unequal transport on two hidden radial stars forces both angular readings to vanish',()=>{
  const run=new Function(readFileSync(new URL('./engine.js',import.meta.url),'utf8')+`
    ;return (scale,mix)=>{
      const u=[['!d/g:1:1',1],['!c/g:1:2',-1]],v=[['!d/g:1:2',1],['!c/g:2:2',-scale]];
      return radialMixedSlices((mix?[u.concat(v),u.concat(v,v)]:[u,v]).map(terms=>({terms,value:0}))).angles.pivots;
    }`)();
  for(const mix of [false,true]) {
    assert.deepEqual(run(2,mix),['!c/','!d/']);assert.deepEqual(run(1,mix),[]);
  }
});

test('[Gram section/module] the invariant reading is a combination, not a pivot or the entire open tail',()=>{
  const run=new Function(readFileSync(new URL('./engine.js',import.meta.url),'utf8')+`
    return (leak,mix)=>{
      const a=[['!c/x',1],['!c/y',-1],['!d/y',-1],['!f/y',-1]];
      const b=[['!d/x',1],['!f/x',1],['!d/y',-1],['!f/y',-1],['!e/y',leak]];
      const c=[['!e/x',1],['!f/y',-1],['!c/y',-1]];
      const {angles}=radialMixedSlices((mix?[c.concat(b),a.concat(c),b]:[a,b,c]).map(terms=>({terms,value:0})));
      return [angles.rank,affineDetermines(angles,{terms:[['!d/',1],['!f/',1]],value:0})];
    }`)();
  // t=x/y: g=d+f=(t-1)c, (t-1)g=leak*e, te=f+c.
  // With leakage and c=1 the four readings span powers 0 through 3.
  for(const mix of [false,true]) {
    assert.deepEqual(run(0,mix),[1,true]);assert.deepEqual(run(1,mix),[0,false]);
  }
});

test('[Gram section/module] normalized actions inherit the exponent kernel, including two odd cycles joined by a bridge',()=>{
  const run=new Function(readFileSync(new URL('./engine.js',import.meta.url),'utf8')+`
    return (factors,values,flip)=>{
      const rows=[];
      for(let j=1;j<factors.length;j++)for(const sign of [1,-1]) {
        const v=sign===1?values[j]:1;
        rows.push({value:0,terms:[['!c/'+factors[j],1],['!d/'+factors[j],sign],
          ['!c/'+factors[0],-v],['!d/'+factors[0],-sign*v]]});
      }
      const {angles}=radialMixedSlices(flip?rows.reverse():rows);
      return [angles.rank,affineDetermines(angles,{terms:[['!c/',1],['!d/',1]],value:0})];
    }`)();
  for(const flip of [false,true]) {
    const ring=['g:1:2','g:2:3','g:3:4','g:1:4'];
    assert.deepEqual(run(ring,[1,2,3,1.5],flip),[0,false]);
    assert.deepEqual(run(ring,[1,2,3,1],flip),[1,true]);
    const bridge=['g:1:1','g:1:2','g:2:2'];
    assert.deepEqual(run(bridge,[1,2,4],flip),[0,false]);
    assert.deepEqual(run(bridge,[1,2,3],flip),[1,true]);
    assert.deepEqual(run(['x','y'],[1,0],flip),[1,true]);
  }
});

test('[Gram section/module] generator radicals commute with quotienting, including a repeated irreducible pair',()=>{
  const run=new Function(readFileSync(new URL('./engine.js',import.meta.url),'utf8')+`
    return (shear,swap)=>{
      const ids=['0','1','2','3','4'];
      // Two copies of the rational rotation, one optional Jordan link, and a zero.
      const matrices=[[[0,1,shear,0,0],[-1,0,0,shear,0],[0,0,0,1,0],[0,0,-1,0,0],[0,0,0,0,0]],
        [[1,0,0,0,0],[0,1,0,0,0],[0,0,1,0,0],[0,0,0,1,0],[0,0,0,0,0]]];
      if(swap)matrices.reverse();
      const action=new Map(matrices.map((M,k)=>['m'+k,new Map(M.map((col,i)=>[ids[i],
        col.flatMap((v,j)=>v?[[ids[j],rational(v)]]:[])]))]));
      return [null,['x','y']].map(f=>affineReduce(radialModuleRelations(ids,action,f)
        .map(r=>({terms:[...r],value:0}))).pivots);
    }`)();
  for(const swap of [false,true]) {
    assert.deepEqual(run(0,swap),[[],['4']]);
    assert.deepEqual(run(1,swap),[['2','3'],['2','3','4']]);
  }
});

test('[Gram section/transport] a chord on one ray determines a mixed dot on another, not their lengths',()=>{
  for(const sign of [1,-1]) {
    const f=fixture(),[x,y,z]=star(f,[[2*sign,0,0],[1,0,0],[.5,Math.sqrt(.75),0]],{lengths:false});
    f.ok('rel.parallel',x,y,sign===1?'same':'opposite');f.ok('dim.setLength',z,1);
    const before=f.ok('model.normalForm').affine;
    f.ok('dim.setDistance',y[1],z[1],1);
    // |Y-Z|=|Z| gives Y.(Y-2Z)=0. X is a nonzero multiple of Y.
    const relation={terms:[['g:1:2','1'],['g:1:3','-2']],value:'0'};
    assert.ok(f.ok('model.normalForm').affine.rows.some(r=>JSON.stringify(r)===JSON.stringify(relation)));
    expectDefinition(f,{dof:2,over:false});
    f.ok('dim.removeDistance',y[1],z[1]);assert.deepEqual(f.ok('model.normalForm').affine,before);
    f.ok('dim.setDistance',y[1],z[1],1.1);
    assert.ok(!f.ok('model.normalForm').affine.rows.some(r=>JSON.stringify(r)===JSON.stringify(relation)));
  }
});
