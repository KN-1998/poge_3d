import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fixture,O,near,geometry,norm,sub,pairCosine,expectDefinition} from './test-support.mjs';

// Build a family through public actions. The clock belongs to the first child,
// not a fixed world direction. Two branch tips share an antiparallel quotient.
function clockFrame({scale=1,axis=[3,0,1],phase=Math.PI/2,first=2,second=1}={}) {
  const f=fixture(),length=first*scale,arm=second*scale,u=axis.map(x=>x/norm(axis));
  const a=f.ok('draw.start',u.map(x=>x*length)),frame=f.api.snapshot().points[1].frame;
  const w=frame[0].map((x,i)=>x*Math.cos(phase)+frame[1][i]*Math.sin(phase));
  const v=frame[0].map((x,i)=>-x*Math.sin(phase)+frame[1][i]*Math.cos(phase));
  const pa=u.map(x=>x*length),pc=v.map(x=>x*length);
  const b=f.ok('draw.extend',a,pa.map((x,i)=>x+w[i]*arm));
  const c=f.ok('draw.extend',O,pc),d=f.ok('draw.extend',c,pc.map((x,i)=>x-w[i]*arm));
  const la=[O,a],lb=[a,b],lc=[O,c],ld=[c,d];
  f.ok('dim.setLength',lc,length);f.ok('dim.setLength',ld,arm);
  f.ok('rel.equalLength',la,lc);f.ok('rel.equalLength',lb,ld);
  f.ok('rel.perpendicular',la,lb);f.ok('dim.setDihedral',lb,phase);
  f.ok('rel.perpendicular',la,lc);f.ok('rel.parallel',lb,ld,'opposite');
  return {f,a,b,c,d,la,lb,lc,ld};
}
const position=(f,ref)=>f.api.snapshot().points.find(p=>JSON.stringify(p.ref)===JSON.stringify(ref)).position;
const chord=(f,a,b)=>norm(sub(position(f,a),position(f,b)));

// First round: exact reproduced topology, independent geometric measurements.
test('[rigidity/clock-hinge] one clock is common placement, not a missing angle between branches',()=>{
  const {f,lb,lc}=clockFrame({scale:50,first:2,second:2});
  const initial=expectDefinition(f,{dof:1});assert.equal(initial.placement.dof,3);
  const before=f.ok('file.save'),A=f.api.agent,revision=A.inspect().revision;
  const plan=[{action:'dim.setAngle',args:[lc,lb,Math.PI/3]}],preview=A.preview(plan);
  assert.equal(preview.ok,true,JSON.stringify(preview));assert.equal(preview.data.definition.dof,0);
  assert.equal(f.ok('file.save'),before);assert.equal(A.inspect().revision,revision);
  assert.equal(A.apply(plan,{ifRevision:revision}).ok,true);geometry(f.api);
  near(pairCosine(f,lc,lb),.5);expectDefinition(f,{dof:0});
  assert.ok(f.api.snapshot().points.filter(p=>p.parent).every(p=>p.fixed));
  f.ok('history.undo');expectDefinition(f,{dof:1});f.ok('history.redo');expectDefinition(f,{dof:0});
  f.ok('dim.removeAngle',lc,lb);expectDefinition(f,{dof:1});
});

test('[rigidity/clock-family] distinct shapes satisfy every original relationship, disproving full rigidity',()=>{
  const lengths=[];
  for(const angle of [Math.PI/3,Math.PI/2,2*Math.PI/3]) {
    const {f,b,c,lb,lc}=clockFrame();f.ok('dim.setAngle',lc,lb,angle);
    near(pairCosine(f,lc,lb),Math.cos(angle));const distance=chord(f,b,c);lengths.push(distance);
    f.ok('dim.removeAngle',lc,lb);expectDefinition(f,{dof:1});
    near(chord(f,b,c),distance,'removal retains the valid changed shape');
  }
  assert.ok(lengths[2]-lengths[0]>.5,'unconstrained endpoint separation actually changes');
});

test('[rigidity/clock-close-release] adding and removing the actual missing relation updates black flags',()=>{
  const {f,lb,lc}=clockFrame();f.ok('rel.perpendicular',lb,lc);
  expectDefinition(f,{dof:0});assert.ok(f.api.snapshot().points.slice(1).every(p=>p.fixed));
  const saved=f.ok('file.save');f.ok('rel.perpendicular',lb,lc);assert.equal(f.ok('file.save'),saved);
  f.ok('dim.removeAngle',lb,lc);expectDefinition(f,{dof:1});
  assert.ok(f.api.snapshot().points.slice(1).some(p=>!p.fixed));
});

test('[rigidity/clock-equivalent] endpoint distance and direction angle share one rigidity and affine form',()=>{
  const one=clockFrame(),two=clockFrame();
  one.f.ok('rel.perpendicular',one.lb,one.lc);two.f.ok('dim.setDistance',two.b,two.c,3);
  expectDefinition(one.f,{dof:0});expectDefinition(two.f,{dof:0});
  near(pairCosine(two.f,two.lb,two.lc),0);near(chord(two.f,two.b,two.c),3);
  assert.deepEqual(one.f.ok('model.normalForm').affine,two.f.ok('model.normalForm').affine);
});

// Second round varies the chart, topology, scales, and constraint lifecycle.
for(const [scale,axis,phase] of [[.01,[1,2,3],.4],[1,[-2,1,3],Math.PI/2],[1e4,[2,-3,1],4.2]]) {
  test(`[rigidity/round2-clock-${scale}] same intrinsic proof under oblique charts and different clocks`,()=>{
    const {f,lb,lc}=clockFrame({scale,axis,phase});expectDefinition(f,{dof:1});
    for(const angle of [.6,Math.PI/2,2.4]) {
      f.ok('dim.setAngle',lb,lc,angle);expectDefinition(f,{dof:0});near(pairCosine(f,lb,lc),Math.cos(angle));
      const doc=f.ok('file.save');f.ok('file.open',doc);expectDefinition(f,{dof:0});
      assert.ok(f.api.snapshot().points.slice(1).every(p=>p.fixed));
      f.ok('dim.removeAngle',lb,lc);expectDefinition(f,{dof:1});
    }
  });
}

test('[rigidity/round2-open-arm] a rigid substructure does not freeze an unconstrained extra direction',()=>{
  const {f,lb,lc}=clockFrame();f.ok('rel.perpendicular',lb,lc);expectDefinition(f,{dof:0});
  const tip=f.ok('draw.extend',O,[1,2,3]);f.ok('dim.setLength',[O,tip],norm([1,2,3]));
  expectDefinition(f,{dof:2});assert.equal(f.api.snapshot().points.find(p=>p.ref.path.join()===tip.path.join()).fixed,false);
});

test('[rigidity/round2-unfixed-scale] fixed shape with a free length remains underconstrained',()=>{
  const {f,lb,lc}=clockFrame();f.ok('rel.perpendicular',lb,lc);f.ok('dim.remove',lc,'r');
  const d=expectDefinition(f,{dof:1});assert.equal(d.lengthDof,1);assert.equal(d.angularDof,0);
});

test('[rigidity/round2-atomic-conflict] inconsistent three-direction Gram never becomes a black success',()=>{
  const {f,la,lb,lc}=clockFrame();f.ok('dim.setAngle',lb,lc,.1);expectDefinition(f,{dof:0});
  f.reject('E-CONFLICT','dim.setAngle',la,lc,.1);expectDefinition(f,{dof:0});
});

test('[rigidity/round2-clock-lifecycle] removing a pure clock changes world freedom, not shape',()=>{
  const {f,lb,lc}=clockFrame();f.ok('rel.perpendicular',lb,lc);const d=f.ok('model.definition');
  f.ok('dim.remove',lb,'b');expectDefinition(f,{dof:0});assert.equal(f.ok('model.definition').placement.dof,d.placement.dof+1);
  f.ok('history.undo');expectDefinition(f,{dof:0});assert.equal(f.ok('model.definition').placement.dof,d.placement.dof);
});

test('[rigidity/round2-multiple-clocks] intrinsic proof survives unsupported world reconstruction chart',()=>{
  const f=fixture(),a=f.ok('draw.start',[3,0,1]),pa=f.api.snapshot().points[1];
  const end=q=>pa.position.map((x,i)=>x+pa.frame[0][i]*Math.cos(q)+pa.frame[1][i]*Math.sin(q));
  const b=f.ok('draw.extend',a,end(.4)),c=f.ok('draw.extend',a,end(1.2)),la=[O,a],lb=[a,b],lc=[a,c];
  for(const [line,r] of [[la,norm(pa.position)],[lb,1],[lc,1]]) f.ok('dim.setLength',line,r);
  f.ok('rel.perpendicular',la,lb);f.ok('rel.perpendicular',la,lc);
  f.ok('dim.setDihedral',lb,.4);f.ok('dim.setDihedral',lc,1.2);
  f.ok('dim.setAngle',lb,lc,.8);expectDefinition(f,{dof:0});
  assert.equal(f.ok('model.definition').placement.dof,null,'unknown world chart must not hide certified relative rigidity');
  assert.ok(f.api.snapshot().points.slice(1).every(p=>p.fixed));
  const tip=f.ok('draw.extend',O,pa.frame[0].map(x=>2*x));f.ok('dim.setLength',[O,tip],2);
  f.ok('rel.perpendicular',la,[O,tip]);
  assert.equal(f.ok('model.definition').dof,null,'a positive superset dimension is not an exact dimension of the original');
  assert.notEqual(f.ok('model.definition').mobility,'full');
});

test('[rigidity/round2-unrelated-support] clock lifting never rotates a disconnected direction block',()=>{
  const {f,lb,lc}=clockFrame();const tip=f.ok('draw.extend',O,[2,3,4]);f.ok('dim.setLength',[O,tip],norm([2,3,4]));
  const before=position(f,tip);f.ok('dim.setAngle',lb,lc,.6);
  assert.deepEqual(position(f,tip),before);expectDefinition(f,{dof:2});
});


test('[rigidity/round2-live-reproduction] captured Tabbit document is one hinge, then a real angle removes it',()=>{
  const f=fixture();f.ok('file.open',readFileSync(new URL('./fixtures/cross-parent-clock-hinge.json',import.meta.url),'utf8'));
  expectDefinition(f,{dof:1});
  const lc=[O,{path:['A2']}],lb=[{path:['A1']},{path:['A1','B1']}];
  const before=f.api.snapshot().points.map(p=>p.position);
  f.ok('dim.setAngle',lc,lb,Math.PI/3);expectDefinition(f,{dof:0});near(pairCosine(f,lc,lb),.5);
  assert.ok(f.api.snapshot().points.some((p,i)=>norm(sub(p.position,before[i]))>1),'the new constraint actually changes the shape');
});
