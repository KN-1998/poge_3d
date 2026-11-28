// Test-only measurements. Never imports the solver, its compiler, or its proofs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const create = new Function("'use strict';\n" + readFileSync(new URL('./engine.js', import.meta.url), 'utf8') + '\nreturn createWorkbench;')();
export const O = {path: []};
export const sub = (a,b) => a.map((v,i)=>v-b[i]);
export const dot = (a,b) => a.reduce((s,v,i)=>s+v*b[i],0);
export const norm = a => Math.hypot(...a);
const key = ref => JSON.stringify(ref.path);
export function near(actual, expected, label='measurement') {
  assert.ok(Number.isFinite(actual) && Number.isFinite(expected), `${label}: nonfinite value`);
  assert.ok(Math.abs(actual-expected) <= 2e-8*Math.max(1,Math.abs(expected)), `${label}: ${actual} != ${expected}`);
}

// Read Cartesian positions, not reported freedom/angle/length values, to check
// every stored driving equation after every accepted command and history action.
export function geometry(api) {
  const saved=api.run('file.save');
  assert.equal(saved.ok,true,'file.save must be readable');
  const doc=JSON.parse(saved.data), snap=api.snapshot();
  const nodes=new Map(doc.nodes.map(n=>[n.id,n])), refs=new Map();
  const path=id=>{
    if(refs.has(id)) return refs.get(id);
    const n=nodes.get(id), ref={path:n.parent===null?[]:[...path(n.parent).path,n.name]};
    refs.set(id,ref); return ref;
  };
  const points=new Map(snap.points.map(p=>[key(p.ref),p]));
  const point=id=>points.get(key(path(id)));
  const vectors=new Map(), lengths=new Map();
  for(const n of doc.nodes) {
    const p=point(n.id);
    assert.ok(p,`missing point ${n.id}`);
    assert.equal(p.position.length,3);
    p.position.forEach(v=>assert.ok(Number.isFinite(v),'finite Cartesian position'));
    if(n.parent===null) continue;
    const v=sub(p.position,point(n.parent).position), length=norm(v);
    assert.ok(length>0,'nonzero bone');
    const u=v.map(x=>x/length); vectors.set(n.id,u); lengths.set(n.id,length);
    if(n.r.kind==='dim') near(length,n.r.value,`length ${n.id}`);
    near(dot(p.frame[2],u),1,'frame follows actual bone');
    for(let i=0;i<3;i++) {
      near(norm(p.frame[i]),1,'unit frame');
      for(let j=0;j<i;j++) near(dot(p.frame[i],p.frame[j]),0,'orthogonal frame');
    }
    const frame=point(n.parent).frame;
    if(n.a.kind==='dim') near(dot(u,frame[2]),Math.cos(n.a.value),`polar angle ${n.id}`);
    if(n.b.kind==='dim') {
      const x=dot(u,frame[0]), y=dot(u,frame[1]);
      // At a pole the zero-plane angle is ineffective (user's law 0).
      if(Math.hypot(x,y)>1e-10) {
        near(x/Math.hypot(x,y),Math.cos(n.b.value),`meridian cosine ${n.id}`);
        near(y/Math.hypot(x,y),Math.sin(n.b.value),`meridian sine ${n.id}`);
      }
    }
  }
  for(const {lines,angle} of doc.pairs??[]) near(dot(...lines.map(id=>vectors.get(id))),Math.cos(angle),'pair angle');
  for(const {points:ids,value} of doc.siblingDistances??[]) near(norm(sub(...ids.map(id=>point(id).position))),value,'sibling distance');
  for(const group of doc.equalAngles??[]) {
    const cosine=t=>t.sign*dot(...t.lines.map(id=>vectors.get(id)));
    for(const t of group.terms) near(cosine(t),cosine(group.terms[0]),'equal angle expression');
    if(group.zero) near(cosine(group.terms[0]),0,'supplementary angle cycle');
  }
  for(const group of doc.equalLengths??[]) for(const id of group) near(lengths.get(id),lengths.get(group[0]),'equal lengths');
  return {doc,snap,point,vectors,lengths};
}

export function fixture(wrap=api=>api) {
  const work=create(); work.resize([800,600]);
  const api=wrap(work.api), trace=[];
  const record=(name,args,expected)=>{
    if(api.actions()[name]?.type!=='query') trace.push({action:name,args:structuredClone(args),...(expected?{expected}: {})});
  };
  const ok=(name,...args)=>{
    record(name,args);
    const r=api.run(name,...args);
    assert.equal(r.ok,true,`${name}: ${JSON.stringify(r)}`);
    // Query output is not a certificate of success. Measure the current model too.
    geometry(api);
    return r.data;
  };
  const reject=(code,name,...args)=>{
    const before=api.snapshot(), saved=api.run('file.save').data;
    record(name,args,code);
    const result=api.run(name,...args);
    assert.equal(result.ok,false,`${name} must reject`);
    assert.equal(result.code,code,JSON.stringify(result));
    assert.deepEqual(api.snapshot(),before,'rejection must preserve geometry/session/history');
    assert.equal(api.run('file.save').data,saved,'rejection must preserve equations');
    geometry(api); return result;
  };
  return {api,ok,reject,trace,project:work.project,resize:work.resize,subscribe:work.subscribe};
}

// Only user-visible facts are compared, never elimination plans or proof names.
export function expectDefinition(f,{dof,over=false,state=dof===0?'full':'under',unique}={}) {
  const d=f.ok('model.definition');
  assert.equal(d.scope,'relative-structure','world placement must not define completeness');
  assert.equal(d.mobility,dof===0?'full':'under','relative mobility');
  assert.equal(d.dof,dof,'internal mobility');
  assert.equal(d.state,over?'over':state,'redundancy and mobility are independent');
  assert.equal(d.redundant.length>0,over,'dependent input must be reported separately');
  assert.equal(d.equation,'consistent');
  if(unique) assert.equal(d.solution.uniqueness,'unique','unique relative shape, not unique world placement');
  return d;
}
export function facts(f) {
  const d=f.ok('model.definition');
  return {state:d.state,mobility:d.mobility,dof:d.dof,lengthDof:d.lengthDof,angularDof:d.angularDof,over:d.redundant.length>0};
}
export function star(f,positions,{lengths=true}={}) {
  return positions.map((p,i)=>{
    const ref=i?f.ok('draw.extend',O,p):f.ok('draw.start',p), line=[O,ref];
    if(lengths) f.ok('dim.setLength',line,norm(p));
    return line;
  });
}
export function pairCosine(f,a,b) {
  const {snap}=geometry(f.api), get=ref=>snap.points.find(p=>key(p.ref)===key(ref)).position;
  const u=sub(get(a[1]),get(a[0])), v=sub(get(b[1]),get(b[0]));
  return dot(u,v)/(norm(u)*norm(v));
}
