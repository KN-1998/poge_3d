import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,O,near,geometry,norm,sub,dot,expectDefinition,pairCosine} from './test-support.mjs';
const distance=(f,a,b)=>{const ps=f.api.snapshot().points, get=r=>ps.find(p=>JSON.stringify(p.ref)===JSON.stringify(r)).position;return norm(sub(get(b),get(a)));};
const fixed=(f,parent,position,r)=>{const p=parent?f.ok('draw.extend',parent,position):f.ok('draw.start',position);f.ok('dim.setLength',[parent??O,p],r);return p;};
function cross({scale=1,rotate=p=>p}={}) {
  const f=fixture(),p=v=>rotate(v.map(x=>x*scale));
  const t=fixed(f,null,p([0,0,2]),2*scale),a=fixed(f,t,p([3,0,2]),3*scale),b=fixed(f,O,p([0,4,0]),4*scale);
  f.ok('rel.perpendicular',[O,t],[t,a]);f.ok('rel.perpendicular',[O,t],[O,b]);return {f,t,a,b};
}

test('[distance/path-driver] cross-mother distance drives the actual three-edge equation; supports stay put',()=>{
  const {f,t,a,b}=cross(),before=f.api.snapshot().points;
  f.ok('dim.setDistance',a,b,Math.sqrt(17));near(distance(f,a,b),Math.sqrt(17));
  near(pairCosine(f,[t,a],[O,b]),.5);expectDefinition(f,{dof:0});
  assert.ok(f.api.snapshot().points.filter(p=>p.parent).every(p=>p.fixed));
  for(const ref of [t,b]) assert.deepEqual(f.api.snapshot().points.find(p=>JSON.stringify(p.ref)===JSON.stringify(ref)).position,before.find(p=>JSON.stringify(p.ref)===JSON.stringify(ref)).position);
  const [row]=f.ok('model.constraints').filter(r=>r.kind==='distance');
  assert.deepEqual(row.path,[{line:1,sign:-1},{line:2,sign:-1},{line:3,sign:1}]);
  assert.equal(row.expression,'norm(sum(sign*boneVector))^2=value^2');
});

test('[distance/ancestor-origin] positive path signs use endpoint distance, not ray subtraction',()=>{
  const f=fixture(),a=fixed(f,null,[3,0,0],3),b=fixed(f,a,[3,4,0],4);
  f.ok('dim.setDistance',O,b,Math.sqrt(37));near(pairCosine(f,[O,a],[a,b]),.5);expectDefinition(f,{dof:0});
  assert.deepEqual(f.ok('model.constraints').find(r=>r.kind==='distance').path,[{line:1,sign:1},{line:2,sign:1}]);
  f.ok('file.open',f.ok('file.save'));near(distance(f,O,b),Math.sqrt(37));
});

test('[distance/one-edge] parent distance fixes one radial variable, not the world direction',()=>{
  const f=fixture(),a=f.ok('draw.start',[0,0,2]);f.ok('dim.setDistance',O,a,5);
  assert.deepEqual(f.api.snapshot().points[1].position,[0,0,5]);expectDefinition(f,{dof:0});
  assert.equal(f.ok('model.definition').placement.dof,2);
  f.ok('dim.removeDistance',a,O);assert.equal(f.ok('model.definition').lengthDof,1);
  f.ok('history.undo');near(distance(f,O,a),5);f.reject('E-CONFLICT','dim.setLength',[O,a],6);
});

for(const sign of [1,-1]) test(`[distance/common-trunk-${sign}] signed parallel columns cancel the shared mother chain without artificial overdefinition`,()=>{
  const f=fixture(),t=fixed(f,null,[0,0,2],2),a=fixed(f,t,[3,0,2],3),b=fixed(f,t,[0,4,2],4),c=fixed(f,b,[0,4,2+5*sign],5);
  f.ok('rel.parallel',[O,t],[b,c],sign===1?'same':'opposite');
  f.ok('rel.perpendicular',[O,t],[t,a]);f.ok('rel.perpendicular',[O,t],[t,b]);
  f.ok('dim.setDistance',a,c,Math.sqrt(38));near(pairCosine(f,[t,a],[t,b]),.5);
  const row=f.ok('model.constraints').find(r=>r.kind==='distance');
  assert.deepEqual(row.path,[{line:2,sign:-1},{line:3,sign:1},{line:4,sign:1}]);
  assert.equal(f.ok('model.definition').redundant.length,0,'compiler consequences are not extra user constraints');
  assert.equal(f.ok('model.definition').mobility,'full');
});

for(const reverse of [false,true]) test(`[distance/joint-block-${reverse}] multiple endpoint equations are reduced jointly, independent of insertion order`,()=>{
  const f=fixture(),a=fixed(f,null,[3,0,0],3),b=fixed(f,a,[3,4,0],4),c=fixed(f,b,[3,4,5],5);
  f.ok('rel.perpendicular',[O,a],[a,b]);
  const rows=[[O,c,Math.sqrt(50)],[a,c,Math.sqrt(41)]];if(reverse) rows.reverse();
  for(const row of rows) f.ok('dim.setDistance',...row);
  expectDefinition(f,{dof:0});near(pairCosine(f,[O,a],[b,c]),0);near(pairCosine(f,[a,b],[b,c]),0);
  f.ok('dim.setDistance',O,c,Math.sqrt(62));near(pairCosine(f,[O,a],[b,c]),.4);
  near(distance(f,a,c),Math.sqrt(41));geometry(f.api);
});

test('[distance/unresolved] satisfying a remaining Gram block is not a rigidity proof; a failed new target is atomic',()=>{
  const f=fixture(),a=fixed(f,null,[3,0,0],3),b=fixed(f,a,[3,4,0],4),c=fixed(f,b,[3,4,5],5);
  f.ok('dim.setDistance',O,c,Math.sqrt(50));const d=f.ok('model.definition');
  assert.equal(d.dof,null);assert.notEqual(d.mobility,'full');assert.ok(d.issues.some(r=>r.reason==='unreduced-endpoint-distance-block'));
  assert.ok(f.api.snapshot().points.some(p=>p.parent&&!p.fixed));
  f.reject('E-SOLVE','dim.setDistance',O,c,6);
});

test('[distance/free-radius] unfixed path radii are not frozen by the current witness',()=>{
  const f=fixture(),a=f.ok('draw.start',[3,0,0]),b=f.ok('draw.extend',a,[3,4,0]);
  f.ok('dim.setDistance',O,b,5);assert.equal(f.ok('model.definition').dof,null);
  f.ok('dim.setLength',[O,a],3);f.ok('dim.setLength',[a,b],4);expectDefinition(f,{dof:0});
});

test('[distance/lifecycle] direction recomputes after length edit; save/open, reverse update, remove, delete, undo are coherent',()=>{
  const {f,t,a,b}=cross();f.ok('muscle.add',a,b);f.ok('dim.setDistance',a,b,Math.sqrt(17));
  f.ok('dim.setLength',[t,a],4);near(pairCosine(f,[t,a],[O,b]),19/32);
  const saved=f.ok('file.save');assert.equal(JSON.parse(saved).siblingDistances,undefined);assert.equal(JSON.parse(saved).distances.length,1);
  f.ok('file.open',saved);f.ok('dim.setDistance',b,a,Math.sqrt(20));assert.equal(f.api.snapshot().distances.length,1);
  const remove=f.api.snapshot().distances[0].remove;f.ok(remove.action,...remove.args);assert.equal(f.api.snapshot().distances.length,0);
  f.ok('history.undo');near(distance(f,a,b),Math.sqrt(20));
  f.ok('edit.delete',{t:'point',ref:t});assert.equal(f.api.snapshot().distances.length,0);assert.equal(f.api.snapshot().muscles.length,0);
  f.ok('history.undo');near(distance(f,a,b),Math.sqrt(20));geometry(f.api);
});

test('[distance/equivalence] cross-distance and its included-angle description share one finite affine row space',()=>{
  const forms=[];for(const mode of ['distance','angle']) {
    const f=fixture(),t=fixed(f,null,[0,0,3],3),a=fixed(f,t,[4,0,3],4),b=fixed(f,O,[0,4,0],4);
    f.ok('rel.perpendicular',[O,t],[t,a]);f.ok('rel.perpendicular',[O,t],[O,b]);
    if(mode==='distance') f.ok('dim.setDistance',a,b,3);else f.ok('dim.setAngle',[t,a],[O,b],0);
    forms.push(f.ok('model.normalForm').affine);
  }
  assert.deepEqual(...forms);
});

test('[distance/legacy] old sibling documents migrate once, without parallel stores or silent data loss',()=>{
  const {f,t,a,b}=cross();f.ok('dim.setSibDist',t,b,Math.sqrt(20));
  const doc=JSON.parse(f.ok('file.save'));doc.format='Poge3D.skeleton/4';doc.siblingDistances=doc.distances;delete doc.distances;
  f.ok('file.open',doc);const clean=JSON.parse(f.ok('file.save'));assert.equal(clean.siblingDistances,undefined);assert.equal(clean.distances.length,1);
  assert.equal(clean.format,'Poge3D.skeleton/5');
  f.reject('E-FORMAT','file.open',{...clean,siblingDistances:[]});
  f.reject('E-FORMAT','file.open',{...clean,distances:null});
  f.reject('E-FORMAT','file.open',{...clean,distances:Array(1)});
  for(const row of [{points:[0,0],value:2},{points:[0,99],value:2},{points:[0,2],value:0},{points:Array(2),value:2}]) f.reject('E-FORMAT','file.open',{...clean,distances:[row]});
});

// Second-round scenes: scale, orientation, protocol and a contradictory block.
for(const scale of [.1,7]) test(`[distance/round2-chart-${scale}] a rotated/scaled multi-mother scene follows the same equation`,()=>{
  const {f,t,a,b}=cross({scale,rotate:([x,y,z])=>[z,x,y]});
  f.ok('dim.setDistance',b,a,Math.sqrt(17)*scale);near(pairCosine(f,[t,a],[O,b]),.5);expectDefinition(f,{dof:0});
  const s=f.ok('file.save');for(let i=0;i<5;i++) {f.ok('model.definition');f.ok('model.normalForm');}assert.equal(f.ok('file.save'),s);
});

test('[distance/round2-agent] discovery, scoped path reads, preview/apply, stale guard and delta removal use native feedback',()=>{
  const {f,t,a,b}=cross(),A=f.api.agent;
  const contract=A.describe({actions:['dim.setDistance','dim.removeDistance']});assert.ok(contract.actions['dim.setDistance']);
  const before=A.inspect(),saved=f.ok('file.save'),steps=[{action:'dim.setDistance',args:[a,b,Math.sqrt(17)]}];
  const pre=A.preview(steps);assert.equal(pre.ok,true,JSON.stringify(pre));assert.equal(f.ok('file.save'),saved);
  const result=A.apply(steps,{ifRevision:before.revision});assert.equal(result.ok,true,JSON.stringify(result));geometry(f.api);
  const observed=A.inspect({refs:[t]});const row=observed.state.constraints.find(r=>r.kind==='distance');
  assert.ok(row,'scoped support reads include a distance acting through this bone');assert.deepEqual(row.points,[a,b]);
  assert.deepEqual(row.path,[{line:[O,t],sign:-1},{line:[t,a],sign:-1},{line:[O,b],sign:1}]);
  assert.ok(row.path.every(t=>t.line.every(r=>Array.isArray(r.path))));
  assert.equal(A.apply(steps,{ifRevision:before.revision}).code,'E-STALE');
  const revision=A.inspect().revision;f.ok('dim.removeDistance',b,a);
  assert.ok(A.inspect({since:revision}).delta.constraints.remove.some(r=>r.kind==='distance'));
});

test('[distance/round2-conflict] a dot outside the unit interval proves impossibility and reports the endpoint relation',()=>{
  const {f,a,b}=cross();const r=f.reject('E-CONFLICT','dim.setDistance',a,b,1);
  assert.equal(r.params.reason,'gram-dot-outside-unit-interval');assert.ok(r.params.constraints.some(r=>r.kind==='endpointDistance'));
});

test('[distance/round2-redundant] a known shape remains full while the added endpoint dimension is redundant',()=>{
  const {f,t,a,b}=cross();f.ok('rel.perpendicular',[t,a],[O,b]);
  f.ok('dim.setDistance',a,b,Math.sqrt(29));const d=f.ok('model.definition');assert.equal(d.mobility,'full');assert.equal(d.state,'over');
  assert.ok(d.redundant.some(r=>r.reason==='dependent-endpoint-distance'));
});

test('[distance/round2-shared-angle] an unpinned equality is a variable, then the endpoint equation fixes its common value',()=>{
  const f=fixture(),a=fixed(f,null,[3,0,0],3),b=fixed(f,a,[3,4,0],4),c=fixed(f,b,[3,4,5],5);
  f.ok('rel.perpendicular',[O,a],[a,b]);f.ok('rel.equalAngle',[O,a],[b,c],[a,b],[b,c]);
  f.ok('dim.setDistance',O,c,Math.sqrt(54));near(pairCosine(f,[O,a],[b,c]),-.4);near(pairCosine(f,[a,b],[b,c]),.4);
  expectDefinition(f,{dof:0});f.ok('dim.setDistance',c,O,Math.sqrt(52));near(pairCosine(f,[O,a],[b,c]),-.2);
});

test('[distance/round2-known-shape-conflict] compatible-looking affine rank does not swallow a contradictory constant row',()=>{
  const {f,t,a,b}=cross();f.ok('rel.perpendicular',[t,a],[O,b]);
  const r=f.reject('E-CONFLICT','dim.setDistance',a,b,6);assert.equal(r.params.reason,'inconsistent-endpoint-distance');
  f.reject('E-CONFLICT','dim.setDistance',a,b,20);
});

test('[distance/round2-near-pole] a rounded unit cosine cannot certify an exact parallel quotient',()=>{
  const f=fixture(),t=fixed(f,null,[0,0,3],3),a=fixed(f,t,[100,0,3],100),b=fixed(f,O,[0,100,0],100);
  f.ok('rel.perpendicular',[O,t],[t,a]);f.ok('rel.perpendicular',[O,t],[O,b]);
  const result=f.reject('E-SOLVE','dim.setDistance',a,b,3+Number.EPSILON*2);
  assert.equal(result.params.reason,'unresolved-gram-pole');
});


test('[distance/round2-muscle-lifecycle] deleting a muscle removes only the reference, not its independent endpoint equation',()=>{
  const {f,a,b}=cross();f.ok('muscle.add',a,b);f.ok('dim.setDistance',a,b,Math.sqrt(17));
  f.ok('muscle.remove',a,b);assert.equal(f.api.snapshot().muscles.length,0);assert.equal(f.api.snapshot().distances.length,1);
  f.ok('dim.setDistance',b,a,Math.sqrt(20));near(distance(f,a,b),Math.sqrt(20));expectDefinition(f,{dof:0});
});

test('[muscle/construction] midpoint supports follow both mothers; derived links and circles never solve the skeleton',()=>{
  const f=fixture(),t=f.ok('draw.start',[0,0,2]),a=f.ok('draw.extend',t,[4,0,2]),b=f.ok('draw.extend',O,[0,6,0]);
  const baseline=f.api.snapshot(),equations=f.ok('model.constraints');f.ok('muscle.add',a,b);
  const m=f.ok('muscle.takeMidpoint',[b,a]);const feature=f.api.snapshot().midpoints[0];
  assert.deepEqual(feature.parents,[t,O]);for(const parent of feature.parents)f.ok('select.set',{t:'support',mid:m.mid,parent});
  const line=f.ok('muscle.link',m,O),circle=f.ok('muscle.circle',{mid:line},[O,t],2);
  const state=f.api.snapshot();assert.deepEqual(state.points,baseline.points);assert.deepEqual(f.ok('model.constraints'),equations);
  assert.deepEqual(state.midpoints[1].position,state.curves[1].center);for(const axis of state.curves[1].axes)near(axis[2],0);
  f.reject('E-NOTFOUND','muscle.link',{mid:circle},a);const saved=f.ok('file.save');f.ok('file.open',saved);
  f.ok('muscle.remove',a,b);assert.equal(f.api.snapshot().curves.length,0);assert.equal(f.api.snapshot().midpoints.length,0);
  f.ok('history.undo');assert.equal(f.ok('file.save'),saved);f.ok('dim.setLength',[t,a],8);assert.notDeepEqual(f.api.snapshot().curves[1].center,state.curves[1].center);
});
test('[muscle/construction] common mother is not duplicated; circle center need not be on its circumference',()=>{
  const f=fixture(),a=f.ok('draw.start',[3,0,0]),b=f.ok('draw.extend',O,[0,4,0]);f.ok('muscle.add',a,b);
  f.ok('muscle.takeMidpoint',[a,b]);f.ok('muscle.takeMidpoint',[b,a]);assert.deepEqual(f.api.snapshot().midpoints.map(m=>m.parents),[[O]]);
  f.ok('muscle.circle',a,[O,a],2);const c=f.api.snapshot().curves[0];assert.deepEqual(c.center,f.api.snapshot().points[1].position);for(const v of c.axes)near(v[0],0);assert.equal(c.radius,2);
});

test('[Muscle/view] exact bounds after reopening, for oblique, edge-on and offset circles on nested anchors',()=>{
  const f=fixture(),a=f.ok('draw.start',[2,3,4]),b=f.ok('draw.extend',O,[7,-4,3]);
  f.ok('muscle.add',a,b);const link=f.ok('muscle.link',{mid:[a,b]},O);
  f.ok('muscle.circle',{mid:link},[O,a],36);f.ok('muscle.circle',b,[O,b],35);
  const saved=f.ok('file.save'),g=fixture();g.ok('file.open',saved);
  const check=()=>{
    const {view,viewport,points,curves}=g.api.snapshot();let fill=0;
    for(const [i,size] of viewport.entries()) {
      const axis=view.frame[i],bounds=points.map(p=>dot(p.position,axis));
      for(const [j,c] of curves.filter(c=>c.kind==='circle').entries()) {
        const normal=points[j+1].position,cos=dot(normal,axis)/norm(normal);
        const r=c.radius*Math.sqrt(Math.max(0,1-cos*cos)),center=dot(c.center,axis);
        bounds.push(center-r,center+r);
      }
      const lo=Math.min(...bounds),hi=Math.max(...bounds);
      near(dot(view.center,axis),(lo+hi)/2);fill=Math.max(fill,view.scale*(hi-lo)/size);
    }
    near(fill,.75);assert.equal(g.ok('file.save'),saved);
  };
  check();g.ok('view.orbit',{dyaw:.83,dpitch:-.57});g.ok('view.fit');check();
  g.ok('view.toBase',a);g.ok('view.fit');check();
});
