// Architecture regression: public actions for models, independent measurements
// for acceptance, and guarded internal inputs to enforce the dependency boundary.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fixture,O,geometry,expectDefinition,norm,sub,star} from './test-support.mjs';
const kernel=new Function(readFileSync(new URL('./engine.js',import.meta.url),'utf8')+
  '\nreturn {compileConstraints,relativeDefinition,pathBoundary,directionRelations,directionFibres};')();
const load=f=>JSON.parse(f.ok('file.save'));
function guarded(doc) {
  const nodes=doc.nodes.map(n=>!n.id?n:{...n,...Object.fromEntries(['r','a','b'].map(slot=>[slot,
    new Proxy(n[slot],{get(p,key){if(key==='value' && p.kind==='free')throw Error('read free '+slot);return p[key];}})]))});
  return new Proxy({...doc,nodes},{get(p,key){if(key==='seedFrame')throw Error('read embedding frame');return p[key];}});
}
function isolated(doc) {
  const compiled=kernel.compileConstraints(doc);
  const protectedCompiled=new Proxy(compiled,{get(p,key){
    if(['document','parameterRegular','sphere','placement'].includes(key))throw Error('read evaluation '+key);
    return p[key];
  }});
  return kernel.relativeDefinition(guarded(doc),protectedCompiled);
}
function pathFixture(lengths,{oblique=false}={}) {
  const f=fixture(),axis=oblique?[0,0,-1]:[1,0,0],refs=[O];let sum=0;
  for(const length of lengths) {
    sum+=length;const p=axis.map(x=>x*sum),parent=refs.at(-1);
    const tip=f.ok(refs.length===1?'draw.start':'draw.extend',...(refs.length===1?[p]:[parent,p]));
    f.ok('dim.setLength',[parent,tip],length);refs.push(tip);
  }
  return {f,refs,sum};
}

test('[relations/isolation] structure proof cannot read free chart values, embedding or reconstruction metadata',()=>{
  const f=fixture(),lines=star(f,[[3,0,0],[0,4,0],[0,0,5],[2,3,6]]);
  f.ok('rel.perpendicular',lines[0],lines[1]);f.ok('rel.perpendicular',lines[0],lines[2]);
  const first=isolated(load(f));assert.equal(first.dof,3);
  const changed=load(f);changed.seedFrame=[[0,1,0],[0,0,1],[1,0,0]];
  for(const n of changed.nodes)if(n.id)for(const slot of ['a','b'])if(n[slot].kind==='free')n[slot].value=0;
  assert.deepEqual(isolated(changed),first,'same relationships, different display values');
});

test('[relations/free-angle] the same symbolic family has four freedoms at polar and separated witnesses',()=>{
  const proofs=[];
  for(const positions of [[[3,0,0],[6,0,0],[0,4,0],[0,2,0]],[[3,0,0],[0,3,0],[0,0,3],[3,0,0]]]) {
    const f=fixture(),[a,b,c,d]=star(f,positions);f.ok('rel.equalAngle',a,b,c,d);
    expectDefinition(f,{dof:4});proofs.push(isolated(load(f)));
    assert.equal(proofs.at(-1).dof,4);geometry(f.api);
  }
  assert.deepEqual(proofs[0],proofs[1]);
});

test('[relations/fixed-transport] pinned local transforms propagate without reading seedFrame',()=>{
  const f=fixture();star(f,[[3,0,1],[0,4,1],[1,0,3]]);const doc=load(f);
  for(const n of doc.nodes)if(n.id<3 && n.id){n.a.kind='dim';n.b.kind='dim';}
  f.ok('file.open',doc);expectDefinition(f,{dof:2});assert.equal(isolated(load(f)).dof,2);
});

for(const lengths of [[1,1,1],[1,2,3,4],[.1,.2,.3],[2,3,5,7,11,13]]) {
  for(const oblique of [false,true])test('[relations/path-boundary] '+lengths.join('+')+(oblique?' negative axis':''),()=>{
    const {f,refs,sum}=pathFixture(lengths,{oblique}),total=Number(lengths.reduce((s,x)=>s+Math.round(x*10),0))/10;
    f.ok('dim.setDistance',refs.at(-1),O,total);expectDefinition(f,{dof:0});
    assert.ok(f.api.snapshot().points.filter(p=>p.parent).every(p=>p.fixed));geometry(f.api);
    f.ok('history.undo');expectDefinition(f,{dof:2*lengths.length-3});
    f.ok('history.redo');expectDefinition(f,{dof:0});
    const saved=f.ok('file.save');f.ok('file.open',saved);expectDefinition(f,{dof:0});
    f.ok('dim.removeDistance',O,refs.at(-1));expectDefinition(f,{dof:2*lengths.length-3});
    assert.ok(Math.abs(norm(f.api.snapshot().points.at(-1).position)-sum)<1e-8);
  });
}

test('[relations/signed-path] equal bounds across two branches retain their directed signs',()=>{
  const f=fixture(),a=f.ok('draw.start',[-2,0,0]),b=f.ok('draw.extend',a,[-5,0,0]),
    c=f.ok('draw.extend',O,[7,0,0]);
  for(const [line,length] of [[[O,a],2],[[a,b],3],[[O,c],7]])f.ok('dim.setLength',line,length);
  f.ok('dim.setDistance',b,c,12);expectDefinition(f,{dof:0});geometry(f.api);
  const points=f.api.snapshot().points,p=r=>points.find(p=>JSON.stringify(p.ref)===JSON.stringify(r)).position;
  assert.ok(Math.abs(norm(sub(p(b),p(c)))-12)<1e-8);
});

test('[relations/lower-bound] a dominant path edge forces the remaining directed edges opposite',()=>{
  const f=fixture(),a=f.ok('draw.start',[7,0,0]),b=f.ok('draw.extend',a,[6,0,0]),c=f.ok('draw.extend',b,[4,0,0]);
  for(const [line,length] of [[[O,a],7],[[a,b],1],[[b,c],2]])f.ok('dim.setLength',line,length);
  f.ok('dim.setDistance',O,c,4);expectDefinition(f,{dof:0});geometry(f.api);
});

test('[relations/no-rounding-equality] exact path bounds do not round a strict deficit away',()=>{
  const path=[{id:1,sign:1},{id:2,sign:1},{id:3,sign:1}],lengths=[1e16,1,1];
  assert.equal(lengths.reduce((a,b)=>a+b),1e16,'the Number sum really loses the gap');
  assert.equal(kernel.pathBoundary(path,id=>lengths[id-1],1e16),null);
  assert.equal(kernel.pathBoundary(path,id=>[1,1,1][id-1],3-1e-12),null);
  assert.equal(kernel.pathBoundary(path,id=>[.1,.2,.3][id-1],.6).length,2);
});

test('[relations/open-branch] a saturated path must not freeze an unrelated open arm',()=>{
  const {f,refs}=pathFixture([1,2,3]);f.ok('dim.setDistance',O,refs.at(-1),6);
  const d=f.ok('draw.extend',O,[0,4,0]);f.ok('dim.setLength',[O,d],4);expectDefinition(f,{dof:1});
  assert.equal(f.api.snapshot().points.at(-1).fixed,false);
});

test('[relations/near-boundary] a visibly almost straight witness is not an equality certificate',()=>{
  const f=fixture(),a=f.ok('draw.start',[1,0,0]),b=f.ok('draw.extend',a,[2,0,0]),c=f.ok('draw.extend',b,[2+Math.cos(.001),Math.sin(.001),0]);
  for(const line of [[O,a],[a,b],[b,c]])f.ok('dim.setLength',line,1);
  const distance=norm(f.api.snapshot().points.at(-1).position);assert.ok(distance<3);
  f.ok('dim.setDistance',O,c,distance);const d=f.ok('model.definition');
  assert.notEqual(d.dof,0);assert.notEqual(d.mobility,'full');geometry(f.api);
});

test('[relations/cycle-projection] angle ranges, not live direction determinants, decide regular cycle fibres',()=>{
  const ids=[1,2,3,4,5,6];
  for(const angle of [.2,.6,Math.PI/2]) {
    const rows=ids.map((id,i)=>({lines:[id,ids[(i+1)%ids.length]],angle}));
    const proof=kernel.directionFibres(kernel.directionRelations(ids,rows));assert.equal(proof.dimension,3);
    assert.equal(proof.cycles.length,1);
  }
  // A boundary equality is not promoted using an approximate angle sum.
  const boundary=[.2,.3,.4,.9].map((angle,i)=>({lines:[i+1,(i+1)%4+1],angle}));
  assert.equal(kernel.directionFibres(kernel.directionRelations([1,2,3,4],boundary)),null);
});

test('[relations/admission] a second satisfied moving-frame clock keeps every endpoint exactly still',()=>{
  const f=fixture(),a=f.ok('draw.start',[1,0,0]),b=f.ok('draw.extend',a,[1,1,0]),
    c=f.ok('draw.extend',O,[0,0,1]),d=f.ok('draw.extend',c,[0,-1,1]);
  const la=[O,a],lb=[a,b],lc=[O,c],ld=[c,d];
  for(const line of [la,lb,lc,ld])f.ok('dim.setLength',line,1);
  for(const [u,v] of [[la,lb],[la,lc],[lb,lc]])f.ok('rel.perpendicular',u,v);
  f.ok('rel.parallel',lb,ld,'opposite');f.ok('dim.setDihedral',lb,Math.PI/2);
  const before=f.api.snapshot().points.map(p=>p.position);
  f.ok('dim.setDihedral',ld,3*Math.PI/2);expectDefinition(f,{dof:0});
  assert.deepEqual(f.api.snapshot().points.map(p=>p.position),before);geometry(f.api);
  const saved=f.ok('file.save'),snapshot=f.api.snapshot(),rejected=f.api.run('dim.setDihedral',ld,.4);
  if(!rejected.ok){assert.equal(f.ok('file.save'),saved);assert.deepEqual(f.api.snapshot(),snapshot);}
  else geometry(f.api);
});

// Overlapping boundary inputs each add information. Their shared parallel
// consequences are NOT extra user dimensions. A nested path, in contrast, is
// entailed by the outer input and must retain one genuine redundancy report.
for(const reverse of [false,true]) test('[relations/boundary-provenance] overlapping and nested paths, reverse='+reverse,()=>{
  for(const nested of [false,true]) {
    const {f,refs}=pathFixture([1,1,1,1]);
    const dimensions=nested?[[0,4,4],[1,3,2]]:[[0,3,3],[1,4,3]];
    if(reverse)dimensions.reverse();
    for(const [a,b,d] of dimensions)f.ok('dim.setDistance',refs[a],refs[b],d);
    expectDefinition(f,{dof:0,over:nested,unique:true});geometry(f.api);
    const definition=f.ok('model.definition');
    assert.equal(definition.redundant.reduce((s,r)=>s+(r.excess??1),0),Number(nested));
    assert.equal(definition.placement.redundant.length,Number(nested));
    const saved=f.ok('file.save');f.ok('file.open',saved);expectDefinition(f,{dof:0,over:nested,unique:true});
    if(!nested) {
      const [a,b]=dimensions.at(-1);f.ok('dim.removeDistance',refs[a],refs[b]);
      expectDefinition(f,{dof:1});f.ok('history.undo');expectDefinition(f,{dof:0});
    }
  }
});

test('[relations/derived-order] graph input redundancy does not depend on consequence ordering',()=>{
  const input={lines:[1,3],angle:0},derived=[{lines:[1,2],angle:0,derived:true},{lines:[2,3],angle:0,derived:true}];
  for(const rows of [[input,...derived],[...derived,input]])
    assert.deepEqual(kernel.directionRelations([1,2,3],rows).redundant,[]);
});

test('[relations/free-radii] definition must not read an unfixed equal-length representative value',()=>{
  const f=fixture(),lines=star(f,[[3,0,0],[0,4,0],[0,0,5]],{lengths:false});
  assert.equal(isolated(load(f)).dof,6);
  f.ok('rel.equalLength',lines[0],lines[1]);
  const first=isolated(load(f));assert.equal(first.dof,5);assert.equal(first.lengthDof,2);
  const changed=load(f);for(const n of changed.nodes)if(n.id)n.r.value*=n.id+3;
  assert.deepEqual(isolated(changed),first,'free length witnesses do not change equality-class dimensions');
  f.ok('dim.setLength',lines[0],3);assert.equal(isolated(load(f)).lengthDof,1);
});

// A verified feasible subset with zero relative mobility stays rigid under
// additional equations, even when their full Gram reduction is unsupported.
// This is a solution-set inclusion law, not a named closed-shape rule.
function finiteDirectionAssembly({branched=false,scale=1,signs=[1,1,1],distanceFirst=false}={}) {
  const f=fixture(),a=f.ok('draw.start',[scale,0,0]),
    b=f.ok('draw.extend',branched?O:a,branched?[0,scale,0]:[scale,scale,0]);
  const lines=[[O,a],[branched?O:a,b]],refs=[a,b];
  let parent=branched?a:b,position=branched?[scale,0,0]:[scale,scale,0];
  for(let i=0;i<3;i++) {
    position=[...position.slice(0,2),position[2]+signs[i]*(i+1)*scale];
    const tip=f.ok('draw.extend',parent,position);lines.push([parent,tip]);refs.push(tip);parent=tip;
  }
  for(const [i,line] of lines.entries()) f.ok('dim.setLength',line,[1,1,1,2,3][i]*scale);
  const endpoint=norm(position),distance=()=>f.ok('dim.setDistance',O,refs.at(-1),endpoint);
  if(distanceFirst) distance();
  f.ok('rel.perpendicular',lines[0],lines[1]);
  for(const line of lines.slice(2)) for(const axis of lines.slice(0,2)) f.ok('rel.perpendicular',axis,line);
  return {f,lines,refs,endpoint,distance};
}

for(const options of [{},{branched:true,scale:3},{scale:.1,signs:[1,-1,1]}]) {
  test('[relations/feasible-narrowing] zero mobility survives a residual endpoint equation '+JSON.stringify(options),()=>{
    const {f,distance}=finiteDirectionAssembly(options);
    expectDefinition(f,{dof:0});const before=f.api.snapshot().points.map(p=>p.position);
    distance();expectDefinition(f,{dof:0});
    assert.ok(f.api.snapshot().points.filter(p=>p.parent).every(p=>p.fixed));
    assert.deepEqual(f.api.snapshot().points.map(p=>p.position),before,'already satisfied addition must not move geometry');
    const proof=isolated(load(f));assert.equal(proof.dof,0,'certificate must not read a display pose');
    assert.equal(f.ok('model.definition').solution.proof,proof.solution.proof);
    assert.equal(f.ok('model.definition').placement.dof,null,'no assertion about world-pose freedom');
    f.ok('history.undo');expectDefinition(f,{dof:0});
    f.ok('history.redo');expectDefinition(f,{dof:0});
    const saved=f.ok('file.save');f.ok('file.open',saved);expectDefinition(f,{dof:0});
  });
}

test('[relations/feasible-narrowing-order] a certificate acquired after the endpoint equation has the same effect',()=>{
  const {f}=finiteDirectionAssembly({distanceFirst:true});expectDefinition(f,{dof:0});
  assert.ok(f.api.snapshot().points.filter(p=>p.parent).every(p=>p.fixed));
});

test('[relations/feasible-narrowing-lifecycle] deleting support invalidates the proof; undo and reapply restore it',()=>{
  const {f,lines,distance}=finiteDirectionAssembly();distance();expectDefinition(f,{dof:0});
  f.ok('dim.removeAngle',lines[1],lines.at(-1));
  assert.equal(f.ok('model.definition').dof,null,'the residual equation cannot borrow the old certificate');
  assert.ok(f.api.snapshot().points.some(p=>p.parent && !p.fixed));
  f.ok('history.undo');expectDefinition(f,{dof:0});
  f.ok('history.redo');assert.equal(f.ok('model.definition').dof,null);
  f.ok('rel.perpendicular',lines[1],lines.at(-1));expectDefinition(f,{dof:0});
  f.ok('dim.removeDistance',O,lines.at(-1)[1]);expectDefinition(f,{dof:0});
});

test('[relations/feasible-narrowing-open] a rigid subgraph never certifies an unrelated free arm',()=>{
  const {f,distance}=finiteDirectionAssembly();
  const extra=f.ok('draw.extend',O,[2,3,4]);f.ok('dim.setLength',[O,extra],Math.sqrt(29));
  expectDefinition(f,{dof:2});distance();
  assert.equal(f.ok('model.definition').dof,null,'positive subset freedom is not an exact constrained dimension');
  assert.notEqual(f.ok('model.definition').mobility,'full');
  assert.ok(f.api.snapshot().points.some(p=>p.parent && !p.fixed));
});

test('[relations/feasible-narrowing-consistency] an independent rigidity certificate never bypasses equation verification',()=>{
  const {f,refs,distance}=finiteDirectionAssembly();distance();expectDefinition(f,{dof:0});
  // Inside the path bounds but not reproduced: E-SOLVE is not a proof of no solution.
  f.reject('E-SOLVE','dim.setDistance',O,refs.at(-1),3);
  f.reject('E-CONFLICT','dim.setDistance',O,refs.at(-1),20);
  expectDefinition(f,{dof:0});
});

// Second review: redundancy, incremental Agent feedback and multi-step rollback
// are independent of the relative-rigidity certificate.
test('[relations/feasible-narrowing-over] redundant input is not confused with zero mobility',()=>{
  const {f,lines,distance}=finiteDirectionAssembly();
  f.ok('rel.equalLength',lines[0],lines[1]);expectDefinition(f,{dof:0,over:true});
  distance();expectDefinition(f,{dof:0,over:true});
  assert.ok(f.api.snapshot().points.filter(p=>p.parent).every(p=>p.fixed));
});

test('[relations/feasible-narrowing-agent] preview, commit and delta carry the same independent certificate',()=>{
  const {f,refs,endpoint}=finiteDirectionAssembly(),A=f.api.agent;
  A.describe({actions:['dim.setDistance']});const observed=A.inspect(),live=f.api.snapshot();
  const steps=[{action:'dim.setDistance',args:[O,refs.at(-1),endpoint]}];
  const preview=A.preview(steps);assert.equal(preview.ok,true);assert.equal(preview.data.definition.dof,0);
  assert.deepEqual(f.api.snapshot(),live,'preview must not mutate live geometry or history');
  const result=A.apply(steps,{ifRevision:observed.revision});assert.equal(result.ok,true);
  assert.equal(result.data.definition.dof,0);assert.ok(!result.data.snapshot && !result.data.document);
  const delta=A.inspect({since:observed.revision});assert.equal(delta.mode,'delta');
  assert.equal(delta.delta.definition.dof,0);geometry(f.api);
  const saved=f.ok('file.save'),before=f.api.snapshot();
  const failed=A.apply([{action:'dim.removeAngle',args:[[O,refs[0]],[refs[3],refs[4]]]},
    {action:'dim.setDistance',args:[O,refs.at(-1),20]}],{ifRevision:A.inspect().revision});
  assert.equal(failed.ok,false);assert.equal(failed.params.failedAt,1);
  assert.equal(f.ok('file.save'),saved);assert.deepEqual(f.api.snapshot(),before);
  expectDefinition(f,{dof:0});geometry(f.api);
});
