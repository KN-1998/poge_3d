// Independent Cartesian/counterexample acceptance for the algebraic extension.
import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,O,near,star,geometry,norm,sub,dot,expectDefinition} from './test-support.mjs';
const normal=f=>f.ok('model.normalForm').affine;
const radius=f=>f.ok('model.definition').lengthDof;
const right=(f,a,b)=>f.ok('rel.perpendicular',a,b);
const dist=(f,a,b,d)=>f.ok('dim.setSibDist',a[1],b[1],d);
const points=f=>f.api.snapshot().points.map(p=>p.position);
const options={objective:'sum-squared-displacement'};

test('[algebra/signed quotient] a right angle transported through either parallel direction fixes the same radius',()=>{
  for(const sign of [1,-1])for(const first of [false,true]) {
    const f=fixture(),[a,b,c]=star(f,[[3,0,0],[0,4,0],[sign*6,0,0]]);
    f.ok('dim.remove',b,'r');f.ok('rel.parallel',a,c,sign===1?'same':'opposite');
    if(first)dist(f,a,b,5);
    right(f,c,b);if(!first)dist(f,a,b,5);
    assert.equal(expectDefinition(f,{dof:0}).placement.dof,3);
    f.ok('file.open',f.ok('file.save'));expectDefinition(f,{dof:0});
    f.ok('dim.removeAngle',b,c);assert.equal(expectDefinition(f,{dof:1}).lengthDof,1);
    f.ok('history.undo');expectDefinition(f,{dof:0});
    f.ok('dim.remove',c,'r');assert.equal(expectDefinition(f,{dof:1}).lengthDof,1);
  }
});

test('[algebra/bridges] strict moving edges lift as a forest, not across a cycle or a pole',()=>{
  const f=fixture(),[a,b,c]=star(f,[[3,0,0],[0,4,0],[0,0,12]],{lengths:false});
  dist(f,a,b,5);dist(f,b,c,Math.sqrt(160));
  assert.equal(expectDefinition(f,{dof:4}).lengthDof,3);
  dist(f,c,a,Math.sqrt(153));const cycle=f.ok('model.definition');
  assert.equal(cycle.dof,null);assert.ok(cycle.issues.some(r=>r.reason==='coupled-length-distance-block'));
  f.ok('history.undo');expectDefinition(f,{dof:4});
  const g=fixture(),[u,v]=star(g,[[1,0,0],[-2,0,0]],{lengths:false});
  dist(g,u,v,3);assert.equal(g.ok('model.definition').dof,null);
});

test('[algebra/signed chord] supplementary angle survives the pullback to an equal-length class',()=>{
  const f=fixture(),[a,b,c]=star(f,[[3,0,0],[1.5,Math.sqrt(6.75),0],[-6,0,0]],{lengths:false});
  f.ok('dim.setLength',c,6);f.ok('rel.parallel',a,c,'opposite');f.ok('dim.setAngle',b,c,2*Math.PI/3);
  f.ok('rel.equalLength',a,b);dist(f,a,b,3);expectDefinition(f,{dof:0});
  near(geometry(f.api).lengths.get(2),3,'supplementary chord');
});

test('[algebra/support] a transported non-right angle drives only the participating radii',()=>{
  const f=fixture(),[a,b,c]=star(f,[[3,0,0],[2,Math.sqrt(12),0],[6,0,0]]);
  f.ok('dim.remove',b,'r');f.ok('rel.parallel',a,c,'same');f.ok('dim.setAngle',b,c,Math.PI/3);
  dist(f,a,b,Math.sqrt(13));
  assert.equal(expectDefinition(f,{dof:0}).lengthDof,0);near(geometry(f.api).lengths.get(2),4);
  f.ok('dim.remove',c,'r');const free=expectDefinition(f,{dof:1});
  assert.equal(free.solution.cardinality,'continuous');assert.equal(free.placement.solution.uniqueness,'multiple');
  f.ok('history.undo');expectDefinition(f,{dof:0});
});

for(const order of [[0,1,2],[2,0,1],[1,2,0]]) test(`[algebra/odd-cycle-${order.join('')}] whole radial cycle fixes scale without fixed lengths`,()=>{
  const f=fixture(),ls=star(f,[[3,0,0],[0,4,0],[0,0,12]],{lengths:false});
  const edges=[[0,1,5],[0,2,Math.sqrt(153)],[1,2,Math.sqrt(160)]];
  for(const [i,j] of edges) right(f,ls[i],ls[j]);
  for(const k of order){const [i,j,d]=edges[k];dist(f,ls[i],ls[j],d);}
  assert.equal(radius(f),0);expectDefinition(f,{dof:0});
  const measured=geometry(f.api).lengths;
  [3,4,12].forEach((r,i)=>near(measured.get(i+1),r,'cycle recovered length'));
  const saved=f.ok('file.save');f.ok('file.open',saved);assert.equal(radius(f),0);
  f.ok('dim.removeSibDist',ls[0][1],ls[2][1]);assert.equal(radius(f),1);
  f.ok('history.undo');assert.equal(radius(f),0);f.ok('history.redo');assert.equal(radius(f),1);
});

test('[algebra/even-cycle] cycle consistency, freedom, redundancy and conflict are separate',()=>{
  const f=fixture(),ls=star(f,[[3,0,0],[0,4,0],[-3,0,0],[0,-4,0]],{lengths:false});
  for(let i=0;i<4;i++) right(f,ls[i],ls[(i+1)%4]);
  for(let i=0;i<3;i++) dist(f,ls[i],ls[i+1],5);
  assert.equal(radius(f),1);
  f.reject('E-CONFLICT','dim.setSibDist',ls[3][1],ls[0][1],6);
  dist(f,ls[3],ls[0],5);assert.equal(radius(f),1);
  assert.ok(f.ok('model.definition').redundant.some(r=>r.reason==='distance-implied-by-lengths-and-angle'));
  f.ok('dim.setLength',ls[3],4);assert.equal(radius(f),0);
  geometry(f.api).lengths.forEach((v,id)=>near(v,id%2?3:4));
});

test('[algebra/negative-scale] algebraically pinned but nonpositive radii reject atomically',()=>{
  const f=fixture(),[a,b,c]=star(f,[[3,0,0],[0,4,0],[0,0,5]],{lengths:false});
  right(f,a,b);right(f,a,c);right(f,b,c);
  dist(f,a,b,3);dist(f,a,c,4);
  f.reject('E-CONFLICT','dim.setSibDist',b[1],c[1],6);
});

test('[algebra/chord] lift the relation without turning the current branch into a dimension',()=>{
  const f=fixture(),[a,b]=star(f,[[3,0,0],[2,Math.sqrt(12),0]],{lengths:false});
  f.ok('dim.setAngle',a,b,Math.PI/3);dist(f,a,b,Math.sqrt(13));
  assert.equal(expectDefinition(f,{dof:1}).lengthDof,1);
  f.ok('dim.setLength',a,3);expectDefinition(f,{dof:0,unique:true});
  assert.ok(f.api.snapshot().points.filter(p=>p.parent).every(p=>p.fixed));
  dist(f,a,b,Math.sqrt(19));near(geometry(f.api).lengths.get(2),5);
  assert.equal(geometry(f.api).doc.nodes[2].r.kind,'free');
  assert.ok(f.ok('model.normalForm').residuals.some(r=>r.kind==='angle-product'));
  f.reject('E-CONFLICT','dim.setSibDist',a[1],b[1],2);
  f.ok('dim.remove',a,'r');expectDefinition(f,{dof:1});
  f.ok('history.undo');expectDefinition(f,{dof:0,unique:true});
  f.ok('history.redo');expectDefinition(f,{dof:1});
});

test('[algebra/two roots] both isolated shapes survive edits, history and persistence without claiming uniqueness',()=>{
  for(const s of [2,4]) {
    const f=fixture(),[a,b]=star(f,[[6,0,0],[s/2,s*Math.sqrt(.75),0]],{lengths:false});
    f.ok('dim.setLength',a,6);dist(f,a,b,Math.sqrt(28));f.ok('dim.setAngle',a,b,Math.PI/3);
    const d=expectDefinition(f,{dof:0});assert.equal(d.solution.uniqueness,'multiple');
    assert.equal(d.solution.cardinality,'finite');near(geometry(f.api).lengths.get(2),s);
    dist(f,a,b,Math.sqrt(31));near(geometry(f.api).lengths.get(2),2*s-3);
    f.ok('history.undo');near(geometry(f.api).lengths.get(2),s);
    f.ok('history.redo');f.ok('file.open',f.ok('file.save'));near(geometry(f.api).lengths.get(2),2*s-3);
    assert.equal(expectDefinition(f,{dof:0}).solution.uniqueness,'multiple');
  }
});

test('[algebra/fold] path signs turn mother/child addition into the same included-angle chord',()=>{
  const f=fixture(),u=f.ok('draw.start',[3,0,0]),v=f.ok('draw.extend',u,[1,Math.sqrt(12),0]);
  f.ok('dim.setAngle',[O,u],[u,v],Math.PI/3);f.ok('dim.setDistance',O,v,Math.sqrt(13));
  expectDefinition(f,{dof:1});f.ok('dim.setLength',[O,u],3);expectDefinition(f,{dof:0});
  f.ok('dim.setDistance',v,O,Math.sqrt(19));near(geometry(f.api).lengths.get(2),5);
});

test('[algebra/strict domain] a negative cycle is locally locked, two boundaries are finite, tangency stays unresolved',()=>{
  const f=fixture(),[a,b,c]=star(f,[[3,0,0],[2,Math.sqrt(12),0],[2.5,2.5/Math.sqrt(3),5*Math.sqrt(2/3)]],{lengths:false});
  for(const [u,v] of [[a,b],[b,c],[c,a]])f.ok('dim.setAngle',u,v,Math.PI/3);
  dist(f,a,b,Math.sqrt(13));dist(f,b,c,Math.sqrt(21));assert.equal(radius(f),1);
  dist(f,a,c,Math.sqrt(19));const locked=expectDefinition(f,{dof:0});
  assert.equal(locked.solution.cardinality,'undetermined');
  assert.equal(locked.solution.uniqueness,'undetermined');
  f.ok('file.open',f.ok('file.save'));expectDefinition(f,{dof:0});
  f.ok('dim.removeDistance',a[1],c[1]);expectDefinition(f,{dof:1});
  f.ok('dim.setLength',c,5);assert.equal(radius(f),0);
  f.ok('dim.setLength',a,3);assert.equal(expectDefinition(f,{dof:0}).solution.cardinality,'finite');
  const g=fixture(),[u,v]=star(g,[[6,0,0],[1.5,Math.sqrt(6.75),0]],{lengths:false});
  g.ok('dim.setLength',u,6);g.ok('dim.setAngle',u,v,Math.PI/3);dist(g,u,v,Math.sqrt(27));
  assert.equal(radius(g),null);assert.notEqual(g.ok('model.definition').solution.uniqueness,'unique');
});

test('[algebra/positive cycle] same graph and angles do not prove a negative circuit on another branch',()=>{
  const f=fixture(),[a,b,c]=star(f,[[2.25,0,0],[2,Math.sqrt(12),0],[2.5,2.5/Math.sqrt(3),5*Math.sqrt(2/3)]],{lengths:false});
  for(const [u,v] of [[a,b],[b,c],[c,a]])f.ok('dim.setAngle',u,v,Math.PI/3);
  dist(f,a,b,Math.sqrt(12.0625));dist(f,b,c,Math.sqrt(21));dist(f,a,c,Math.sqrt(18.8125));
  const d=f.ok('model.definition');assert.equal(d.dof,null);assert.equal(d.mobility,'undetermined');
  f.ok('dim.setLength',c,5);expectDefinition(f,{dof:0});
  f.ok('history.undo');assert.equal(radius(f),null);
});

test('[algebra/circuit] a signed lock reaches the pendant; inverse paths admit continuous witnesses',()=>{
  for(const n of [4,5,7])for(const scale of [.125,16]) {
    const f=fixture(),r=3,s=(r+Math.sqrt(52-3*r*r))/2;
    const a=Math.acos((1+Math.cos(2*Math.PI/n))/2), radii=Array.from({length:n},(_,i)=>scale*(n===4?(i%2?s:r):3+i/10));
    const ls=star(f,radii.map((v,i)=>[Math.cos(2*Math.PI*i/n),Math.sin(2*Math.PI*i/n),1].map(x=>v*x/Math.SQRT2)),{lengths:false});
    const tail=[O,f.ok('draw.extend',O,[0,0,-scale])];f.ok('dim.setAngle',ls[0],tail,3*Math.PI/4);
    dist(f,ls[0],tail,Math.hypot(radii[0]+scale/Math.SQRT2,scale/Math.SQRT2));
    for(let i=0;i<n;i++)f.ok('dim.setAngle',ls[i],ls[(i+1)%n],a);
    for(let i=n-1;i>=0;i--) {
      const j=(i+1)%n,x=radii[i],y=radii[j];
      dist(f,ls[i],ls[j],n===4?scale*Math.sqrt(13):Math.sqrt(x*x+y*y-2*x*y*Math.cos(a)));
    }
    assert.equal(radius(f),n===4?1:0);
    f.ok('history.undo');assert.equal(radius(f),1);
    f.ok('history.redo');assert.equal(radius(f),n===4?1:0);
    if(n===4) {
      assert.equal(f.ok('model.normalForm').radial.blocks[0].proof,'local-path-identity');
      assert.equal(f.ok('model.definition').mobility,'under');
      const p=points(f)[1];
      for(const t of [2.5,2,3.1]) {
        f.ok('edit.move',[ls[0][1]],p.map(x=>x*t/r),{scope:'follow'});
        const {lengths}=geometry(f.api),u=(t+Math.sqrt(52-3*t*t))/2;
        // Opposite radii need not be equal. The two roots sum to u; the
        // undriven radius was above the projection u/2 and stays there.
        [t,u,Math.max(t,u-t),u].forEach((v,i)=>near(lengths.get(i+1),v*scale));
        assert.ok(lengths.get(3)>lengths.get(2)/2);
        const tail=lengths.get(5)/scale;near(t*t+tail*tail+Math.SQRT2*t*tail,10+3*Math.SQRT2);
        assert.equal(radius(f),1);
      }
    }
  }
});

test('[algebra/transport] a mixed inverse path through right angles survives reversal and reload',()=>{
  for(const reverse of [true,false]) {
    const f=fixture(),ls=star(f,[[0,0,3],[0,Math.sqrt(12),2],[0,5,0],[6,0,0],[0,-5,0],[0,-Math.sqrt(12),2]],{lengths:false});
    const angles=[3,6,2,2,6,3],ds=[13,41-20*Math.sqrt(3),61,61,41-20*Math.sqrt(3),13];
    for(let i=0;i<6;i++)f.ok('dim.setAngle',ls[i],ls[(i+1)%6],Math.PI/angles[i]);
    for(let j=0;j<6;j++){const i=reverse?5-j:j;dist(f,ls[i],ls[(i+1)%6],Math.sqrt(ds[i]));}
    const saved=f.ok('file.save');f.ok('file.open',saved);assert.equal(radius(f),1);
    assert.equal(f.ok('model.normalForm').radial.blocks[0].proof,'local-path-identity');
    f.ok('edit.move',[ls[3][1]],[6.01,0,0],{scope:'follow'});
    const {lengths:r}=geometry(f.api);near(r.get(4),6.01);near(r.get(3),r.get(5));near(r.get(2),r.get(6));
    near(r.get(3)**2+6.01**2,61);assert.equal(radius(f),1);
  }
});

test('[algebra/transport-network] independent return paths share one parameter in either constraint order',()=>{
  for(const reverse of [false,true]) {
    const f=fixture(),angles=[50,60,75,105].map(a=>a*Math.PI/180),rs=[3.5,4,4.5,5];
    const [a,b,...arms]=star(f,[[3,0,0],[0,3,0],...angles.map((theta,i)=>{
      const c=Math.cos(theta);return [c,c,Math.sqrt(1-2*c*c)].map(x=>x*rs[i]);
    })],{lengths:false});
    const ds=angles.map((theta,i)=>Math.sqrt(9+rs[i]**2-6*rs[i]*Math.cos(theta)));
    const pairs=arms.flatMap((arm,i)=>[a,b].map(end=>({arm,i,end})));if(reverse)pairs.reverse();
    for(const {arm,i,end} of pairs)f.ok('dim.setAngle',end,arm,angles[i]);
    for(const {arm,i,end} of pairs)dist(f,end,arm,ds[i]);
    assert.equal(radius(f),1);assert.equal(f.ok('model.normalForm').radial.blocks[0].proof,'local-path-identity');
    const r=3.05;f.ok('edit.move',[b[1]],[0,r,0],{scope:'follow'});
    const {lengths}=geometry(f.api);near(lengths.get(1),r);near(lengths.get(2),r);
    angles.forEach((theta,i)=>near(lengths.get(3+i),r*Math.cos(theta)+Math.sqrt(ds[i]**2-(r*Math.sin(theta))**2)));
    assert.equal(radius(f),1);
    f.ok('dim.setLength',a,r);assert.equal(radius(f),0);
    f.ok('dim.setLength',a,3);assert.equal(radius(f),0);
    const updated=geometry(f.api).lengths;[3,3,...rs].forEach((v,i)=>near(updated.get(i+1),v));
    f.ok('history.undo');near(geometry(f.api).lengths.get(2),r);
    f.ok('history.redo');near(geometry(f.api).lengths.get(2),3);
    f.ok('dim.remove',a,'r');assert.equal(radius(f),1);
  }
});

test('[algebra/transport-pin] changing a dimension evaluates the map; contradictory pins are atomic',()=>{
  const f=fixture(),ls=star(f,[3,4,3,4].map((r,i)=>[Math.cos(i*Math.PI/2),Math.sin(i*Math.PI/2),1].map(x=>r*x/Math.SQRT2)),{lengths:false});
  for(let i=0;i<4;i++)f.ok('dim.setAngle',ls[i],ls[(i+1)%4],Math.PI/3);
  for(let i=3;i>=0;i--)dist(f,ls[i],ls[(i+1)%4],Math.sqrt(13));
  f.ok('dim.setLength',ls[0],3);f.ok('dim.setLength',ls[0],3.1);
  const u=(3.1+Math.sqrt(52-3*3.1**2))/2, {lengths}=geometry(f.api);
  [3.1,u,3.1,u].forEach((v,i)=>near(lengths.get(i+1),v));assert.equal(radius(f),0);
  f.ok('dim.setLength',ls[2],3.1);const saved=f.ok('file.save');
  const result=f.api.run('dim.setLength',ls[0],3.2);assert.equal(result.ok,false);
  assert.equal(f.ok('file.save'),saved);assert.equal(radius(f),0);
  f.ok('history.undo');f.ok('dim.setLength',ls[0],3.2);near(geometry(f.api).lengths.get(3),3.2);
});

// Measure actual positions after each operation via fixture. Tests vary the
// driver and graph order independently of the implementation's spanning tree.
test('[algebra/path-sum] unequal offsets close exactly; a decimal near miss does not',()=>{
  for(const sign of [-1,1])for(const delta of [0,1e-12]) {
    const f=fixture(),rs=[3,4,5,6],l=star(f,rs.map((r,i)=>[i%2?sign*r:r,0,0]),{lengths:false});
    for(let i=0;i<3;i++)f.ok('dim.setAngle',l[i],l[i+1],sign<0?Math.PI:0);
    const ds=sign<0?[7,9,11,9]:[1,1,1,3];
    for(let i=3;i>0;i--)dist(f,l[i],l[(i+1)%4],ds[i]);
    // Opposite rays force the alternating sum to vanish exactly. Same-ray
    // differences have no certified orientation in this component.
    if(delta){f.reject(sign<0?'E-CONFLICT':'E-SOLVE','dim.setSibDist',l[0][1],l[1][1],ds[0]+delta);continue;}
    dist(f,l[0],l[1],ds[0]);
    assert.equal(radius(f),1);
    f.ok('edit.move',[l[1][1]],[sign*4.25,0,0],{scope:'follow'});
    const {lengths}=geometry(f.api);rs.forEach((r,i)=>near(lengths.get(i+1),r+.25*(i%2?1:sign)));
    f.ok('dim.setLength',l[2],5);assert.equal(radius(f),0);near(geometry(f.api).lengths.get(1),3);
    f.ok('dim.remove',l[2],'r');assert.equal(radius(f),1);
  }
});

test('[algebra/path-square] unequal right chords cancel inside two oblique maps',()=>{
  // 5² - 20² + 40² - 35² = 0; neither pair consists of inverse edges.
  const f=fixture(),l=star(f,[[3,0,0],[0,4,0],[Math.sqrt(384),0,0],[0,Math.sqrt(1216),0],[0,0,3],[2,Math.sqrt(8),2]],{lengths:false});
  for(let i=0;i<6;i++)f.ok('dim.setAngle',l[i],l[(i+1)%6],Math.PI/(i<4?2:3));
  [5,20,40,35,Math.sqrt(13),Math.sqrt(13)].forEach((d,i)=>dist(f,l[i],l[(i+1)%6],d));
  assert.equal(radius(f),1);f.ok('edit.move',[l[1][1]],[0,3.9,0],{scope:'follow'});
  const {lengths}=geometry(f.api);near(lengths.get(2),3.9);near(lengths.get(1),lengths.get(5));
  near(lengths.get(3)**2,400-3.9**2);assert.equal(radius(f),1);
});

test('[algebra/path-phase] supplementary angles share a scale without an inverse pair',()=>{
  const rad=a=>a*Math.PI/180,angle=[45,135,45,45],direction=[0,45,-90,-45];
  for(const reverse of [false,true]) {
    const lengths=t=>[t,45+t,90-t,45-t].map(a=>5*Math.SQRT2*Math.cos(rad(a)));
    const f=fixture(),l=star(f,lengths(10).map((r,i)=>[r*Math.cos(rad(direction[i])),r*Math.sin(rad(direction[i])),0]),{lengths:false});
    for(let i=0;i<4;i++)f.ok('dim.setAngle',l[i],l[(i+1)%4],rad(angle[i]));
    for(const i of reverse?[3,2,1,0]:[0,1,2,3])dist(f,l[i],l[(i+1)%4],5);
    assert.equal(radius(f),1);f.ok('file.open',f.ok('file.save'));
    const rs=lengths(12),driver=reverse?2:0;
    f.ok('dim.setLength',l[driver],rs[driver]);assert.equal(radius(f),0);
    const measured=geometry(f.api).lengths;rs.forEach((r,i)=>near(measured.get(i+1),r));
    f.ok('history.undo');assert.equal(radius(f),1);f.ok('history.redo');assert.equal(radius(f),0);
  }
});

test('[algebra/path-lock] external tangency isolates a positive cycle, but a nearby inconsistent target proves nothing',()=>{
  // r²+s²=25, (9-r)²+(12-s)²=100: equality in the triangle inequality
  // forces (3,4), even though the two first-order conditions are dependent.
  for(const k of [.125,16])for(const delta of [0,1e-12]) {
    const f=fixture(),l=star(f,[[3,0,0],[0,4,0],[0,-8,0],[-6,0,0]].map(p=>p.map(x=>x*k)),{lengths:false});
    right(f,l[0],l[1]);f.ok('rel.parallel',l[1],l[2],'opposite');f.ok('rel.parallel',l[3],l[0],'opposite');
    for(const i of k<1?[0,1,2,3]:[3,2,1,0])dist(f,l[i],l[(i+1)%4],[5,12,10,9+delta][i]*k);
    if(delta){assert.equal(radius(f),null);continue;}
    expectDefinition(f,{dof:0,unique:true});
    assert.deepEqual(f.ok('model.normalForm').radial.blocks.map(b=>b.parameter),[9*k*k,64*k*k]);
    f.ok('history.undo');assert.equal(radius(f),1);f.ok('history.redo');expectDefinition(f,{dof:0});
    f.ok('file.open',f.ok('file.save'));expectDefinition(f,{dof:0});
  }
});

test('[algebra/path-core] changing the root and adding an oblique tree cannot unlock a longer mixed circuit',()=>{
  const dirs=[[1,0,0],[0,1,0],[0,-1,0],[-1,0,0]],rs=[3,4,8,6,9,12,16,12];
  for(const reverse of [false,true]) {
    const f=fixture(),p=rs.map((r,i)=>dirs[i%4].map(x=>x*r)),tail=[1,0,Math.sqrt(3)];
    const l=star(f,reverse?[tail,...p.reverse()]:[...p,tail],{lengths:false});if(reverse)l.reverse();
    right(f,l[0],l[1]);
    for(let i=2;i<8;i++)f.ok('rel.parallel',l[i],l[Number(i%4===1 || i%4===2)],i%4<2?'same':'opposite');
    f.ok('dim.setAngle',l[0],l[8],Math.PI/3);
    if(reverse)dist(f,l[8],l[0],Math.sqrt(7));
    for(let i=0;i<8;i++) {
      const j=(i+1)%8;dist(f,l[i],l[j],i%2?rs[i]+rs[j]:Math.hypot(rs[i],rs[j]));
    }
    if(!reverse){assert.equal(radius(f),1);dist(f,l[8],l[0],Math.sqrt(7));}
    assert.equal(radius(f),0);assert.equal(f.ok('model.normalForm').radial.blocks[0].proof,'local-power-lock');
    assert.notEqual(f.ok('model.definition').solution.uniqueness,'unique');
    f.ok('history.undo');assert.equal(radius(f),1);f.ok('history.redo');assert.equal(radius(f),0);
  }
});

test('[algebra/transport-guard] a balanced loop with different maps is not a motion certificate',()=>{
  const f=fixture(),rs=[3,3.25,3.5,3.75];
  const ls=star(f,rs.map((r,i)=>[Math.cos(i*Math.PI/2),Math.sin(i*Math.PI/2),1].map(x=>r*x/Math.SQRT2)),{lengths:false});
  for(let i=0;i<4;i++)f.ok('dim.setAngle',ls[i],ls[(i+1)%4],Math.PI/3);
  for(let i=0;i<4;i++){const j=(i+1)%4,x=rs[i],y=rs[j];dist(f,ls[i],ls[j],Math.sqrt(x*x+y*y-x*y));}
  assert.equal(radius(f),null);
});

test('[algebra/chord-driver] either endpoint at 37 degrees drives the same equation in either construction order',()=>{
  for(const reverse of [true,false])for(const drive of [0,1]) {
    const f=fixture(),angle=37*Math.PI/180,v=[[3,0,0],[4*Math.cos(angle),4*Math.sin(angle),0]];
    const ls=star(f,reverse?v.toReversed():v,{lengths:false});if(reverse)ls.reverse();
    f.ok('dim.setAngle',...ls,angle);dist(f,...ls,Math.sqrt(25-24*Math.cos(angle)));
    const target=v[drive].map(x=>.98*x);f.ok('edit.move',[ls[drive][1]],target,{scope:'follow'});
    points(f)[reverse?2-drive:drive+1].forEach((x,i)=>near(x,target[i]));
    expectDefinition(f,{dof:1});const saved=f.ok('file.save');f.ok('file.open',saved);assert.equal(f.ok('file.save'),saved);
  }
});

test('[algebra/chord-block] transport a pin across a signed square block and an equal class in both orders',()=>{
  for(const reverse of [false,true]) {
    const f=fixture(),[u,v,w,t]=star(f,[[3,0,0],[2,Math.sqrt(12),0],[0,0,3],[0,0,-3]],{lengths:false});
    f.ok('dim.setAngle',u,v,Math.PI/3);right(f,v,w);right(f,u,w);
    f.ok('rel.parallel',w,t,'opposite');f.ok('rel.equalLength',w,t);
    const pairs=[[u,v,Math.sqrt(13)],[v,w,5]];if(reverse)pairs.reverse();
    for(const pair of pairs)dist(f,...pair);expectDefinition(f,{dof:1});
    f.ok('dim.setLength',u,3);dist(f,v,w,Math.sqrt(41));expectDefinition(f,{dof:0});
    const {lengths}=geometry(f.api);[3,4,5,5].forEach((r,i)=>near(lengths.get(i+1),r));
    f.ok('dim.remove',u,'r');expectDefinition(f,{dof:1});
  }
});

for(const drive of [0,1]) test(`[algebra/radial-driver-${drive}] either endpoint drives the common radial equation`,()=>{
  const f=fixture(),ls=star(f,[[3,0,0],[0,4,0]],{lengths:false});right(f,...ls);dist(f,...ls,5);
  const before=points(f),target=drive?[0,3,0]:[4,0,0];
  f.ok('edit.move',[ls[drive][1]],target,{scope:'follow'});
  points(f)[drive+1].forEach((v,i)=>near(v,target[i],'requested radial driver'));
  const {lengths}=geometry(f.api);near(lengths.get(1)**2+lengths.get(2)**2,25);
  assert.notDeepEqual(points(f),before);
});

test('[algebra/min-length] a valid free bone at the legal minimum never grows during analysis',()=>{
  const f=fixture();f.ok('draw.start',[0,0,1e-12]);near(geometry(f.api).lengths.get(1),1e-12);
  assert.equal(geometry(f.api).lengths.get(1),1e-12);
  const saved=f.ok('file.save');f.ok('model.normalForm');f.ok('model.definition');assert.equal(f.ok('file.save'),saved);
});

test('[algebra/gram-equivalence] distance and included-angle descriptions have one affine normal form',()=>{
  const variants=[];
  for(const kind of ['distance','angle','perpendicular','both']) {
    const f=fixture(),[a,b]=star(f,[[3,0,0],[0,4,0]]);
    if(kind==='distance'||kind==='both') dist(f,a,b,5);
    if(kind==='angle') f.ok('dim.setAngle',a,b,Math.PI/2);
    if(kind==='perpendicular'||kind==='both') right(f,a,b);
    variants.push(normal(f));
    assert.equal(f.ok('model.normalForm').complete,false);
  }
  variants.slice(1).forEach(n=>assert.deepEqual(n,variants[0]));
});

test('[algebra/canonical-input-order] affine normal form ignores row order and redundant descriptions',()=>{
  const forms=[];
  for(const order of [[0,1,2],[2,1,0],[1,0,2]]) {
    const f=fixture(),ls=star(f,[[3,0,0],[0,4,0],[0,0,12]]);
    const pairs=[[0,1],[0,2],[1,2]];
    for(const index of order) right(f,...pairs[index].map(i=>ls[i]));
    forms.push(normal(f));
    for(const [a,b] of pairs) dist(f,ls[a],ls[b],norm(sub(points(f)[a+1],points(f)[b+1])));
    // Floating square roots describe finite inputs, not exact radicals: compare
    // only the integer-distance equivalent, not an invented exact equality.
    const owned=f.ok('model.normalForm');owned.affine.rows.length=0;
    assert.notEqual(normal(f).rows.length,0,'queries return detached copies');
  }
  forms.slice(1).forEach(n=>assert.deepEqual(n,forms[0]));
});

test('[algebra/moving-frames] meridians are retained as oriented frame obligations, never discarded',()=>{
  const f=fixture(),a=f.ok('draw.start',[3,1,2]),b=f.ok('draw.extend',a,[4,3,6]);
  f.ok('dim.setDihedral',[a,b],.8);
  const n=f.ok('model.normalForm');assert.equal(n.complete,false);
  assert.ok(n.residuals.some(r=>r.kind==='moving-frame-meridian'&&r.parent===1));
  assert.equal(f.ok('model.diagnostics').normalForm.coordinates,'bone-vector-gram');
});

for(const target of [[0,0,3],[1,2,2],[-3,0,0]]) test(`[algebra/rigid-min-${target.join(',')}] analytic minimum measured against independent circle geometry`,()=>{
  const f=fixture(),[a,b]=star(f,[[3,0,0],[0,4,0]]);right(f,a,b);expectDefinition(f,{dof:0});
  const before=points(f),plan=f.ok('model.preview','edit.moveRigid',a[1],target,options);
  assert.deepEqual(points(f),before,'preview must not mutate geometry');
  const result=f.ok('edit.moveRigid',a[1],target,options),after=points(f),v=target.map(x=>x/3);
  const projection=sub(before[2],v.map(x=>x*dot(before[2],v))),len=norm(projection);
  if(len>1e-10) projection.map(x=>x*4/len).forEach((x,i)=>near(after[2][i],x,'nearest circle point'));
  after[1].forEach((x,i)=>near(x,target[i],'rigid driver'));
  const measured=after.reduce((sum,p,i)=>sum+norm(sub(p,before[i]))**2,0);
  near(result.certificate.lowerBound,measured);near(plan.data.certificate.objectiveValue,measured);
  assert.equal(result.certificate.objective,'sum-squared-displacement');
  f.ok('history.undo');points(f).forEach((p,i)=>p.forEach((v,j)=>near(v,before[i][j])));
  f.ok('history.redo');geometry(f.api);
  const saved=f.ok('file.save');f.ok('file.open',saved);expectDefinition(f,{dof:0});
});

test('[algebra/rigid-guardrails] objective, target radius, deformability and frame locks are checked',()=>{
  const f=fixture(),[a,b]=star(f,[[3,0,0],[0,4,0]]);
  f.reject('E-PRECOND','edit.moveRigid',a[1],[0,0,3],{});
  f.reject('E-PRECOND','edit.moveRigid',a[1],[0,0,3],{...options,typo:1});
  f.reject('E-SOLVE','edit.moveRigid',a[1],[0,0,3],options);
  right(f,a,b);f.reject('E-CONFLICT','edit.moveRigid',a[1],[0,0,4],options);
  const c=f.ok('draw.extend',a[1],[3,0,2]),child=[a[1],c];
  f.ok('dim.setLength',child,2);f.ok('dim.setAngle',a,child,Math.PI/2);
  f.ok('dim.setDihedral',child,Math.PI);
  f.reject('E-SOLVE','edit.moveRigid',a[1],[0,0,3],options);
});

test('[algebra/agent-rigid] registry-native preview/apply returns a minimum certificate in one transaction',()=>{
  const f=fixture(),[a,b]=star(f,[[3,0,0],[0,4,0]]);right(f,a,b);
  const observation=f.api.agent.inspect(),steps=[{action:'edit.moveRigid',args:[a[1],[1,2,2],options]}];
  const p=f.api.agent.preview(steps);assert.equal(p.ok,true,JSON.stringify(p));
  const r=f.api.agent.apply(steps,{ifRevision:observation.revision});assert.equal(r.ok,true,JSON.stringify(r));
  geometry(f.api);assert.ok(r.data.steps[0].data.certificate);
});

// Round two: different objectives/graphs and negative cases, not a rerun of
// implementation-shaped assertions. Sampling below is a TEST oracle only.
test('[algebra/round2-infeasible-driver] no hidden feasible-prefix search or successful wrong endpoint',()=>{
  const f=fixture(),[a,b]=star(f,[[3,0,0],[0,4,0]],{lengths:false});right(f,a,b);dist(f,a,b,5);
  f.reject('E-CONFLICT','edit.move', [b[1]],[0,6,0],{scope:'follow'});
  const before=points(f),saved=f.ok('file.save');
  f.reject('E-CONFLICT','edit.movePreview',[b[1]],[0,6,0],{scope:'follow'});
  assert.deepEqual(points(f),before);assert.equal(f.ok('file.save'),saved);
});

test('[algebra/round2-sas-normal-form] equal-radius SAS and two fixed radii yield the same exact affine consequences',()=>{
  const forms=[];
  for(const kind of ['derived','fixed']) {
    const f=fixture(),[a,b]=star(f,[[5,0,0],[2.5,5*Math.sqrt(3)/2,0]],{lengths:false});
    f.ok('dim.setAngle',a,b,Math.PI/3);
    if(kind==='derived') {f.ok('rel.equalLength',a,b);dist(f,a,b,5);}
    else {f.ok('dim.setLength',a,5);f.ok('dim.setLength',b,5);}
    expectDefinition(f,{dof:0});forms.push(normal(f));
    geometry(f.api).lengths.forEach(x=>near(x,5));
  }
  assert.deepEqual(forms[0],forms[1]);
});

test('[algebra/round2-three-arm-minimum] independent proper-rotation samples cannot beat the certified minimum',()=>{
  const f=fixture(),ls=star(f,[[3,0,0],[0,4,0],[0,0,2]]);
  for(const [a,b] of [[0,1],[1,2],[0,2]]) right(f,ls[a],ls[b]);
  const before=points(f),target=[1,2,2],v=target.map(x=>x/3);
  const z=[0,0,1],dotz=dot(v,z),s0=sub(z,v.map(x=>x*dotz)),s=s0.map(x=>x/norm(s0));
  const k=[v[1]*s[2]-v[2]*s[1],v[2]*s[0]-v[0]*s[2],v[0]*s[1]-v[1]*s[0]];
  const result=f.ok('edit.moveRigid',ls[0][1],target,options),after=points(f);
  const measured=after.reduce((sum,p,i)=>sum+norm(sub(p,before[i]))**2,0);
  let best=Infinity;
  for(let i=0;i<4096;i++) {
    const t=i*2*Math.PI/4096,c=Math.cos(t),sn=Math.sin(t);
    const energy=before.reduce((sum,[x,y,z])=>{
      const rotated=v.map((a,j)=>x*a+y*(c*s[j]+sn*k[j])+z*(-sn*s[j]+c*k[j]));
      return sum+norm(sub(rotated,[x,y,z]))**2;
    },0);
    best=Math.min(best,energy);
  }
  assert.ok(measured<=best+1e-8);assert.ok(best-measured<1e-3);
  near(result.certificate.lowerBound,measured);
  near(norm(sub(after[1],after[2])),5,'all relative distances preserved');
  assert.ok(f.api.snapshot().points.slice(1).every(p=>p.fixed),'fully constrained bones remain fully constrained');
});

test('[algebra/round2-disconnected-blocks] one closed radial component never locks a disconnected radius',()=>{
  const f=fixture(),ls=star(f,[[3,0,0],[0,4,0],[0,0,12],[3,2,1]],{lengths:false});
  for(const [i,j,d] of [[0,1,5],[0,2,Math.sqrt(153)],[1,2,Math.sqrt(160)]]) {right(f,ls[i],ls[j]);dist(f,ls[i],ls[j],d);}
  assert.equal(radius(f),1);assert.notEqual(f.ok('model.definition').mobility,'full');
  const n=f.ok('model.normalForm');assert.equal(n.radial.blocks.length,2);
  f.ok('dim.setLength',ls[3],Math.sqrt(14));assert.equal(radius(f),0);
  f.ok('dim.removeAngle',ls[0],ls[1]);assert.notEqual(f.ok('model.definition').mobility,'full');
});

for(const scale of [.1,.3,1e6]) test(`[algebra/round2-decimal-equivalence-${scale}] input decimals are squared as rationals, not rounded first`,()=>{
  const forms=[];
  for(const kind of ['angle','distance']) {
    const f=fixture(),[a,b]=star(f,[[3*scale,0,0],[0,4*scale,0]]);
    // Normalize intended decimal inputs explicitly; e.g. 3*0.1 is a different
    // floating input from 0.3. This checks the finite numbers actually given.
    const x=Number((3*scale).toPrecision(12)),y=Number((4*scale).toPrecision(12)),d=Number((5*scale).toPrecision(12));
    f.ok('dim.setLength',a,x);f.ok('dim.setLength',b,y);
    if(kind==='angle') right(f,a,b);else dist(f,a,b,d);
    forms.push(normal(f));
  }
  assert.deepEqual(forms[0],forms[1]);
});

// Third pass: arithmetic limits must be distinguished from geometric conflict.
test('[algebra/range] nonrepresentable squared input is rejected without a partial commit',()=>{
  const f=fixture(),a=f.ok('draw.start',[3,0,0]),before=f.api.agent.inspect();
  f.reject('E-RANGE','dim.setLength',[O,a],1e155);
  assert.equal(f.api.agent.inspect().revision,before.revision);
  assert.deepEqual(points(f),before.state.points.map(p=>p.position));
});

test('[algebra/derived-range] finite input whose derived squared radius overflows is not a geometric contradiction',()=>{
  const f=fixture(),[a,b]=star(f,[[3,0,0],[0,3,0]],{lengths:false});
  f.ok('rel.equalLength',a,b);f.ok('dim.setAngle',a,b,1e-6);
  f.reject('E-RANGE','dim.setSibDist',a[1],b[1],1e150);
});

// Read the authored document and the evaluated model independently. Agreement
// between two views of the same solved cache would miss feedback into inputs.
const authored=f=>JSON.parse(f.ok('file.save')).nodes;
const radii=f=>f.api.snapshot().points.slice(1).map(p=>p.params.r.value);
test('[inputs/radial] a solved radius never becomes a seed, even across an agent transaction and reload',()=>{
  const f=fixture(),[a,b]=star(f,[[3,0,0],[0,4,0]],{lengths:false});
  f.ok('dim.setLength',a,3);right(f,a,b);const inputs=authored(f);
  dist(f,a,b,5);const original=f.ok('file.save'), initial=points(f), A=f.api.agent;
  A.describe();const {revision}=A.inspect(), steps=[{action:'dim.setSibDist',args:[a[1],b[1],6]}];
  assert.ok(A.preview(steps).ok);assert.equal(f.ok('file.save'),original);
  assert.ok(A.apply(steps,{ifRevision:revision}).ok);assert.ok(A.inspect({since:revision}).revision>revision);
  assert.deepEqual(radii(f),[3,Math.sqrt(27)]);assert.deepEqual(authored(f),inputs);
  f.reject('E-CONFLICT','dim.setSibDist',a[1],b[1],2);
  f.ok('history.undo');assert.equal(f.ok('file.save'),original);f.ok('history.redo');
  f.ok('file.open',f.ok('file.save'));assert.deepEqual(authored(f),inputs);
  for(const d of [9,5,5+1e-13,7,5]) {
    dist(f,a,b,d);assert.equal(radii(f)[1],Math.sqrt(d*d-9));assert.deepEqual(authored(f),inputs);
  }
  assert.equal(f.ok('file.save'),original);assert.deepEqual(points(f),initial);
});
test('[inputs/relations] angle and equality rows never overwrite local free operands',()=>{
  const f=fixture(),[a,b,c]=star(f,[[3,0,0],[0,4,0],[0,0,5]],{lengths:false}), inputs=authored(f);
  f.ok('rel.equalLength',a,b);f.ok('rel.equalLength',b,c);
  for(const angle of [Math.PI/3,2*Math.PI/3,Math.PI/4]) {
    f.ok('dim.setAngle',a,b,angle);assert.deepEqual(authored(f),inputs);
    f.ok('file.open',f.ok('file.save'));assert.deepEqual(authored(f),inputs);
  }
  f.ok('dim.setLength',c,8);assert.deepEqual(radii(f),[8,8,8]);
  assert.deepEqual(authored(f).slice(0,3),inputs.slice(0,3));
});
test('[inputs/independent] two non-first handles survive separate moves, history and reload',()=>{
  const f=fixture(),[a,b,c,d]=star(f,[[3,0,0],[0,4,0],[0,0,5],[6,0,0]],{lengths:false});
  f.ok('rel.equalLength',a,b);f.ok('rel.equalLength',c,d);
  f.ok('edit.move',[b[1]],[0,7,0]);f.ok('edit.move',[d[1]],[8,0,0]);
  f.ok('history.undo');assert.deepEqual(radii(f),[7,7,5,5]);f.ok('history.redo');
  const saved=f.ok('file.save');f.ok('file.open',saved);assert.equal(f.ok('file.save'),saved);
  assert.deepEqual(radii(f),[7,7,8,8]);assert.deepEqual(authored(f).slice(1).map(n=>n.r.value),[3,7,5,8]);
});
test('[inputs/placement] rigid rotation and translation of another arm leave derived dimensions out of the file',()=>{
  const f=fixture(),[a,b]=star(f,[[3,0,0],[0,4,0]],{lengths:false});
  f.ok('dim.setLength',a,3);right(f,a,b);dist(f,a,b,6);const inputs=authored(f);
  f.ok('edit.moveRigid',a[1],[1,2,2],options);assert.deepEqual(authored(f),inputs);
  const c=f.ok('draw.extend',O,[3,1,4]), before=authored(f);f.ok('edit.translate',[c],[1,2,1]);
  f.ok('file.open',f.ok('file.save'));assert.deepEqual(authored(f).slice(0,3),before.slice(0,3));
  assert.deepEqual(radii(f).slice(0,2),[3,Math.sqrt(27)]);
});

test('[inputs/handle-switch] switching back to an authored radius is a real move, not a false no-op',()=>{
  const f=fixture(),[a,b]=star(f,[[3,0,0],[0,4,0]],{lengths:false});right(f,a,b);dist(f,a,b,5);
  const initial=f.ok('model.normalForm');
  f.ok('edit.move',[a[1]],[4,0,0]);assert.deepEqual(radii(f),[4,3]);
  f.ok('edit.move',[b[1]],[0,4,0]);assert.deepEqual(radii(f),[3,4]);
  assert.deepEqual(f.ok('model.normalForm'),initial);
  f.ok('history.undo');assert.deepEqual(radii(f),[4,3]);
  f.ok('history.redo');assert.deepEqual(radii(f),[3,4]);
});
test('[inputs/soft-history] a past drag is not a permanent pin; only the current target is mandatory',()=>{
  const f=fixture(),[a,b]=star(f,[[3,0,0],[0,4,0]],{lengths:false});right(f,a,b);dist(f,a,b,5);
  f.ok('edit.move',[a[1]],[4,0,0]);const inputs=authored(f);
  dist(f,a,b,3);assert.equal(radius(f),1);const free=radii(f), saved=f.ok('file.save');
  assert.ok(free.every(r=>r>0));near(Math.hypot(...free),3);assert.deepEqual(authored(f),inputs);
  f.reject('E-CONFLICT','edit.move',[a[1]],[4,0,0]);assert.equal(f.ok('file.save'),saved);
  f.ok('file.open',saved);assert.deepEqual(radii(f),free);
  dist(f,a,b,5);assert.deepEqual(radii(f),[4,3]);
});
for(const [ds,squares] of [[[5.1,6.2,7.3],[20.43,5.58,32.86]],[[1e8,5,1e8],[9999999999999988,12.5,12.5]]])
  test(`[inputs/odd-${ds[0]}] history and insertion order cannot choose the affine chart or change a pinned radius`,()=>{
    let canonical;
    for(const handle of [-1,2,1]) {
      const f=fixture(),l=star(f,[[3,0,0],[0,4,0],[0,0,5]],{lengths:false});
      for(let i=0;i<3;i++)right(f,l[i],l[(i+1)%3]);
      if(handle>=0)f.ok('edit.move',[l[handle][1]],[0,1,2].map(i=>i===handle?4.1:0));
      for(const i of handle===2?[2,1,0]:[0,1,2])dist(f,l[i],l[(i+1)%3],ds[i]);
      const form=f.ok('model.normalForm');canonical??=form;assert.deepEqual(form,canonical);
      assert.deepEqual(radii(f),squares.map(Math.sqrt));assert.equal(radius(f),0);
      f.ok('file.open',f.ok('file.save'));assert.deepEqual(radii(f),squares.map(Math.sqrt));
    }
  });

test('[inputs/turn-only] changing the angular handle does not reclaim its original length',()=>{
  const f=fixture(),[a,b]=star(f,[[3,0,0],[0,4,0]],{lengths:false});right(f,a,b);dist(f,a,b,5);
  f.ok('edit.move',[a[1]],[4,0,0]);const inputs=authored(f).map(n=>n.r);
  const target=[0,0,3];f.ok('edit.move',[b[1]],target);
  assert.deepEqual(radii(f),[4,3]);assert.deepEqual(authored(f).map(n=>n.r),inputs);
  f.ok('file.open',f.ok('file.save'));assert.deepEqual(radii(f),[4,3]);
  points(f)[2].forEach((v,i)=>near(v,target[i]));
  f.ok('edit.delete',{t:'point',ref:a[1]});f.ok('file.open',f.ok('file.save'));assert.deepEqual(radii(f),[4]);
});

test('[inputs/derived-factor] an implied length and a direct one supply the same Gram rows',()=>{
  const f=fixture(),[a,b,c]=star(f,[[3,0,0],[0,4,0],[1,0,2]],{lengths:false});
  right(f,a,b);dist(f,a,b,5);f.ok('dim.setLength',b,4);f.ok('dim.setLength',c,6);
  f.ok('dim.setAngle',a,c,Math.PI/3);
  const before=f.ok('model.normalForm');assert.deepEqual(before.residuals,[]);
  f.ok('dim.setLength',a,3);assert.deepEqual(normal(f),before.affine);
  f.ok('dim.removeSibDist',a[1],b[1]);assert.deepEqual(normal(f),before.affine);
});
test('[inputs/radicals] rational products and equal-angle ratios cancel before evaluation; irrational ones stay explicit',()=>{
  const f=fixture(),[a,b,u,v,c]=star(f,[[1,0,0],[1,2,0],[0,0,1],[0,0,2],[1,1,1]],{lengths:false});
  for(const [r,w,x] of [[a,u,1],[b,v,2]]){f.ok('dim.setLength',w,x);right(f,r,w);dist(f,r,w,2*x);}
  f.ok('dim.setLength',c,1); // a^2=3, b^2=12, c^2=1
  f.ok('dim.setAngle',a,b,Math.PI/3);
  assert.deepEqual(normal(f).rows.find(r=>r.terms[0][0]==='g:1:2'),{terms:[['g:1:2','1']],value:'3'});
  f.ok('history.undo');f.ok('rel.equalAngle',a,c,b,c);
  const form=f.ok('model.normalForm');assert.deepEqual(form.residuals,[]);
  assert.deepEqual(form.affine.rows.find(r=>r.terms.length===2),{terms:[['g:1:5','1'],['g:2:5','-1/2']],value:'0'});
  f.ok('history.undo');f.ok('dim.setAngle',a,c,Math.PI/3);
  const irrational=f.ok('model.normalForm');assert.equal(irrational.residuals[0].kind,'angle-product');
  assert.ok(!irrational.affine.columns.includes('g:1:5'));
  assert.doesNotThrow(()=>JSON.stringify(f.api.agent.inspect({detail:'full'})));
});

test('[inputs/pin-priority] a tolerated closure cannot replace a dimension, including through an equal-length class',()=>{
  for(const shared of [false,true]) {
    const f=fixture(),[a,b,c]=star(f,[[3,0,0],[0,4,0],[0,0,4]],{lengths:false});
    f.ok('dim.setLength',a,3);f.ok('dim.setLength',shared?c:b,4);
    if(shared)f.ok('rel.equalLength',b,c);
    right(f,a,b);dist(f,a,b,5+1e-12);
    const form=normal(f);assert.equal(form.inconsistent,true);
    assert.deepEqual(form.rows,[{terms:[],value:'1'}]);
    assert.equal(authored(f).find(n=>n.id===(shared?3:2)).r.value,4);
    assert.deepEqual(radii(f),[3,4,4]);f.ok('file.open',f.ok('file.save'));assert.deepEqual(normal(f),form);
    dist(f,a,b,5);const exact=normal(f);assert.equal(exact.inconsistent,false);
    assert.equal(exact.rows.find(r=>r.terms[0][0]==='g:2:2').value,'16');
  }
});

// Compare the relation, not a rounded measurement of its displayed witness.
test('[chord-square/equivalence] a pinned oblique relation substitutes for the same explicit dimension',()=>{
  for(const [angle,d,target] of [[Math.PI/3,7,8],[2*Math.PI/3,7,5],[Math.PI/3,3,3]]) {
    const f=fixture(),[a,b]=star(f,[[3,0,0],[1,2,0]],{lengths:false});
    f.ok('dim.setLength',a,3);f.ok('dim.setAngle',a,b,angle);const saved=authored(f);
    dist(f,a,b,d);const inferred=f.ok('model.normalForm');assert.deepEqual(inferred.residuals,[]);
    assert.deepEqual(radii(f),[3,target]);assert.deepEqual(authored(f),saved);
    f.ok('dim.removeSibDist',a[1],b[1]);f.ok('dim.setLength',b,target);
    assert.deepEqual(normal(f),inferred.affine);
  }
});
test('[chord-square/tangent] an anchored irrational source reaches the exact double root without feeding back a measurement',()=>{
  const f=fixture(),[a,b,c]=star(f,[[3,0,0],[1,2,0],[0,0,2]],{lengths:false});
  f.ok('dim.setLength',c,2);right(f,a,c);dist(f,a,c,4); // x=12
  f.ok('dim.setAngle',a,b,Math.PI/3);dist(f,a,b,3);
  assert.equal(radius(f),0);assert.deepEqual(radii(f),[Math.sqrt(12),Math.sqrt(3),2]);
  const form=f.ok('model.normalForm');assert.deepEqual(form.residuals,[]);
  assert.equal(form.affine.rows.find(r=>r.terms[0][0]==='g:2:2').value,'3');
  f.ok('file.open',f.ok('file.save'));assert.deepEqual(f.ok('model.normalForm'),form);
});
test('[chord-square/domain] a second positive radius is excluded only by the receiving block, not by drawing history',()=>{
  const f=fixture(),[a,b,c]=star(f,[[8,0,0],[1,2,0],[0,0,2]],{lengths:false});
  f.ok('dim.setLength',a,8);f.ok('dim.setAngle',a,b,Math.PI/3);right(f,b,c);
  dist(f,a,b,7);const two=f.ok('model.normalForm');assert.ok(two.residuals.length);
  dist(f,b,c,4);assert.deepEqual(radii(f),[8,3,Math.sqrt(7)]);
  assert.deepEqual(f.ok('model.normalForm').residuals,[]);
  f.ok('history.undo');assert.deepEqual(f.ok('model.normalForm'),two);
});

test('[chord-square/composition] successive 60 and 120 degree transfers compose without hardening when the source is released',()=>{
  const f=fixture(),[a,b,c]=star(f,[[3,0,0],[4,Math.sqrt(48),0],[-7,0,0]],{lengths:false});
  f.ok('dim.setAngle',a,b,Math.PI/3);f.ok('dim.setAngle',b,c,2*Math.PI/3);
  dist(f,b,c,13);dist(f,a,b,7);const free=f.ok('model.normalForm');
  f.ok('dim.setLength',a,3);const pinned=f.ok('model.normalForm');
  assert.deepEqual(radii(f),[3,8,7]);assert.deepEqual(pinned.residuals,[]);
  assert.equal(pinned.affine.rows.find(r=>r.terms[0][0]==='g:3:3').value,'49');
  f.ok('dim.remove',a,'r');assert.deepEqual(f.ok('model.normalForm'),free);
});

test('[chord-domain/quotient] shared products eliminate before placement and reject squared impostors atomically',()=>{
  for(const reverse of [false,true])for(const seed of [2,6]) {
    const f=fixture(),[a,b,c]=star(f,[[seed,0,0],[3,0,0],[-3,0,0]],{lengths:false});
    f.ok('rel.parallel',a,b,'same');f.ok('rel.parallel',a,c,'opposite');f.ok('rel.equalLength',b,c);
    const before=authored(f);
    if(reverse){dist(f,a,c,7);dist(f,a,b,1);}else{dist(f,a,b,1);dist(f,a,c,7);}
    assert.deepEqual(radii(f),seed===2?[3,4,4]:[4,3,3]);assert.deepEqual(authored(f),before);
    assert.equal(f.ok('model.definition').solution.uniqueness,'multiple');
    f.reject('E-CONFLICT','dim.setSibDist',a[1],c[1],.5);
    f.ok('history.undo');assert.equal(radius(f),1);f.ok('history.redo');assert.equal(radius(f),0);
  }
});

test('[chord-domain/guards] exact signs, positive boundaries and irrational doublets survive reload',()=>{
  const f=fixture(),[a,b,c]=star(f,[[2,0,0],[0,4,0],[-3,0,0]],{lengths:false});
  right(f,a,b);f.ok('rel.parallel',a,c,'opposite');f.ok('rel.equalLength',b,c);dist(f,a,b,5);
  for(const d of [1,5,8])f.reject('E-CONFLICT','dim.setSibDist',a[1],c[1],d);
  dist(f,a,c,6);const form=f.ok('model.normalForm');
  assert.equal(form.radial.blocks[0].roots,2);assert.equal(form.radial.blocks[0].parameter,null);
  near(radii(f)[0],3-Math.sqrt(3.5));near(radii(f)[1],3+Math.sqrt(3.5));
  f.ok('file.open',f.ok('file.save'));assert.deepEqual(f.ok('model.normalForm'),form);
});

test('[chord-domain/projection] a bridge filters two binary domains or transports their parity without hardening',()=>{
  for(const d of [8,10,6])for(const reverse of [false,true]) {
    const f=fixture(),[a,b,c,e]=star(f,[[8,0,0],[1,2,0],[1,2,0],[8,0,0]],{lengths:false});
    f.ok('dim.setLength',a,8);f.ok('dim.setLength',e,8);
    f.ok('dim.setAngle',a,b,Math.PI/3);f.ok('dim.setAngle',c,e,Math.PI/3);f.ok('rel.parallel',b,c,'opposite');
    const before=authored(f);
    if(reverse){dist(f,c,e,7);dist(f,a,b,7);}else{dist(f,a,b,7);dist(f,c,e,7);}
    dist(f,b,c,d);assert.equal(radius(f),0);assert.deepEqual(authored(f),before);
    const form=f.ok('model.normalForm'), pair=radii(f).slice(1,3);
    assert.deepEqual(pair.slice().sort(),d===8?[3,5]:[d/2,d/2]);
    for(const block of form.radial.blocks.slice(1,3)) {
      assert.equal(block.roots,d===8?2:1);assert.equal(block.parameter,d===8?null:d*d/4);
    }
    if(d===8)assert.equal(f.ok('model.definition').solution.uniqueness,'multiple');
    f.ok('history.undo');f.ok('history.redo');f.ok('file.open',f.ok('file.save'));
    assert.deepEqual(f.ok('model.normalForm'),form);assert.deepEqual(radii(f).slice(1,3),pair);
  }
});

test('[chord-domain/chain] one handle controls a whole binary component and release restores its two correlated shapes',()=>{
  const f=fixture(),arms=star(f,Array.from({length:8},(_,i)=>i%2?[1,2,0]:[8,0,0]),{lengths:false});
  for(let i=0;i<8;i+=2) {
    f.ok('dim.setLength',arms[i],8);f.ok('dim.setAngle',arms[i],arms[i+1],Math.PI/3);
    dist(f,arms[i],arms[i+1],7);
    if(i)f.ok('rel.parallel',arms[i-1],arms[i+1],'opposite');
  }
  for(const i of [3,1,5])dist(f,arms[i],arms[i+2],8);
  const form=f.ok('model.normalForm'),read=()=>radii(f).filter((x,i)=>i%2);
  assert.deepEqual(read(),[3,5,3,5]);assert.equal(radius(f),0);
  f.ok('dim.setLength',arms[7],3);assert.deepEqual(read(),[5,3,5,3]);
  f.ok('dim.remove',arms[7],'r');assert.deepEqual(f.ok('model.normalForm'),form);
  assert.equal(f.ok('model.definition').solution.uniqueness,'multiple');
});

test('[chord-domain/irrational] two irrational squared domains share one radical without rounding it into a pin',()=>{
  const f=fixture(),[a,b,c,e]=star(f,[[8,0,0],[1,2,0],[1,2,0],[8,0,0]],{lengths:false});
  f.ok('dim.setLength',a,8);f.ok('dim.setLength',e,8);
  f.ok('dim.setAngle',a,b,Math.PI/3);f.ok('dim.setAngle',c,e,Math.PI/3);f.ok('rel.parallel',b,c,'opposite');
  dist(f,a,b,7.5);dist(f,c,e,7.5);dist(f,b,c,8);
  const form=f.ok('model.normalForm');assert.equal(radius(f),0);
  near(radii(f)[1],4-Math.sqrt(8.25));near(radii(f)[2],4+Math.sqrt(8.25));
  assert.equal(f.ok('model.definition').solution.uniqueness,'multiple');
  assert.ok(form.residuals.length);assert.equal(form.radial.blocks[1].parameter,null);
  f.ok('file.open',f.ok('file.save'));assert.deepEqual(f.ok('model.normalForm'),form);
});

// |r-h|=1 gives {h-1,h+1}. Adjacent centres one unit apart have
// three admissible pairings, not a parity and not two independent bits.
function chordChain(centres,seeds) {
  const f=fixture(),arms=star(f,centres.flatMap((h,i)=>[[h,0,0],[seeds[i],0,0]]),{lengths:false});
  const ends=centres.map((h,i)=>{
    const a=arms[2*i],b=arms[2*i+1];f.ok('dim.setLength',a,h);
    f.ok('rel.parallel',a,b,'same');dist(f,a,b,1);
    if(i)f.ok('rel.parallel',arms[1],b,'same');return b;
  });
  return {f,ends,read:()=>radii(f).filter((_,i)=>i%2),blocks:()=>f.ok('model.normalForm').radial.blocks.filter((_,i)=>i%2)};
}

test('[chord-domain/implications] asymmetric supports retain all three legal projections, without accepting the fourth',()=>{
  for(const [a,b] of [[3,4],[5,4],[5,6],[3,6]]) {
    const {f,ends,read,blocks}=chordChain([4,5],[a,b]),before=authored(f);
    dist(f,...ends,1);
    assert.deepEqual(read(),[a,a===3?4:b]);assert.equal(radius(f),0);
    assert.deepEqual(blocks().map(x=>[x.roots,x.parameter]),[[2,null],[2,null]]);
    assert.deepEqual(authored(f),before);assert.equal(f.ok('model.definition').solution.uniqueness,'multiple');
  }
});

test('[chord-domain/backbone] a cycle forces only its centre, independent of row order and drawn side',()=>{
  for(const reverse of [false,true]) {
    const {f,ends:[a,b,c],read,blocks}=chordChain([4,5,4],reverse?[5,6,5]:[3,6,3]);
    const rows=[[a,b,1],[b,c,1],[a,c,2]];
    for(const row of reverse?rows.reverse():rows)dist(f,...row);
    assert.deepEqual(read(),reverse?[5,4,3]:[3,4,5]);
    assert.deepEqual(blocks().map(x=>[x.roots,x.parameter]),[[2,null],[1,16],[2,null]]);
    const form=f.ok('model.normalForm');f.ok('history.undo');assert.deepEqual(blocks().map(x=>x.roots),[2,2,2]);
    f.ok('history.redo');f.ok('file.open',f.ok('file.save'));assert.deepEqual(f.ok('model.normalForm'),form);
  }
});

test('[chord-domain/contradiction] incompatible paths reject atomically instead of treating an odd cycle as a placement failure',()=>{
  const {f,ends:[a,b,c]}=chordChain([4,4,4],[3,5,3]);
  dist(f,a,b,2);dist(f,b,c,2);
  const error=f.reject('E-CONFLICT','dim.setSibDist',a[1],c[1],2);
  assert.equal(error.params.reason,'inconsistent-signed-chord-implications');
});

test('[chord-domain/open] only the forced projection crosses into an unbounded neighbour',()=>{
  const {f,ends:[a,b,c],read}=chordChain([4,5,4],[3,6,3]);
  const t=[O,f.ok('draw.extend',O,[-3,0,0])];f.ok('rel.parallel',b,t,'opposite');
  dist(f,a,b,1);dist(f,b,c,1);dist(f,b,t,9);const before=authored(f);
  dist(f,a,c,2);assert.deepEqual(read(),[3,4,5]);near(radii(f).at(-1),5);
  assert.equal(radius(f),0);assert.deepEqual(authored(f),before);
  assert.equal(f.ok('model.normalForm').radial.blocks.find(x=>x.variables.includes(7)).parameter,25);
  f.ok('history.undo');f.ok('history.redo');near(radii(f).at(-1),5);
});

test('[chord-domain/relay] no independent pins on intermediate charts; a return edge fixes the whole chain',()=>{
  const {f,ends:[a,b]}=chordChain([4,4],[3,5]);
  const t=[O,f.ok('draw.extend',O,[-7,0,0])],u=[O,f.ok('draw.extend',O,[5,0,0])];
  f.ok('rel.parallel',a,t,'opposite');f.ok('rel.parallel',t,u,'opposite');
  const before=authored(f);dist(f,a,t,10);dist(f,u,t,12);
  const free=f.ok('model.normalForm');assert.deepEqual([5,6].map(id=>free.radial.blocks.find(x=>x.variables.includes(id)).roots),[2,2]);
  dist(f,u,b,4);assert.deepEqual(radii(f),[4,5,4,3,5,7]);assert.equal(radius(f),0);
  assert.deepEqual(f.ok('model.normalForm').radial.blocks.map(x=>x.parameter),[16,25,16,9,25,49]);
  assert.deepEqual(authored(f),before);f.ok('history.undo');assert.deepEqual(f.ok('model.normalForm'),free);
});

test('[chord-domain/irrational-relay] a transported radical is a relation, not a saved coefficient',()=>{
  const f=fixture(),[a,b,t,u]=star(f,[[8,0,0],[1,2,0],[-6,0,0],[-16,0,0]],{lengths:false});
  f.ok('dim.setLength',a,8);f.ok('dim.setAngle',a,b,Math.PI/3);
  f.ok('rel.parallel',b,t,'opposite');f.ok('rel.parallel',t,u,'same');
  dist(f,a,b,7.5);dist(f,t,b,10);dist(f,t,u,10);
  const form=f.ok('model.normalForm');assert.equal(radius(f),0);
  assert.deepEqual(form.radial.blocks.slice(1).map(x=>[x.roots,x.parameter]),[[2,null],[2,null],[2,null]]);
  const r=Math.sqrt(8.25);near(radii(f)[1],4-r);near(radii(f)[2],6+r);near(radii(f)[3],16+r);
  f.ok('file.open',f.ok('file.save'));assert.deepEqual(f.ok('model.normalForm'),form);
});

test('[chord-domain/quartic] two four-valued fronts meet inside a chain and determine both missing radii',()=>{
  for(const reversed of [false,true]) {
    const {f,ends:[a,b]}=chordChain([4,12],[3,13]);
    const t=[O,f.ok('draw.extend',O,[1,0,0])],u=[O,f.ok('draw.extend',O,[15,0,0])];
    f.ok('rel.parallel',a,t,'same');f.ok('rel.parallel',u,b,'same');
    const rows=[[a,t,2],[b,u,2]],before=authored(f);
    for(const row of reversed?rows.reverse():rows)dist(f,...row);
    const open=f.ok('model.normalForm');dist(f,t,u,2);
    assert.deepEqual(radii(f),[4,5,12,11,7,9]);assert.equal(radius(f),0);
    const form=f.ok('model.normalForm');assert.deepEqual(form.radial.blocks.map(x=>x.parameter),[16,25,144,121,49,81]);
    assert.deepEqual(authored(f),before);f.ok('history.undo');assert.deepEqual(f.ok('model.normalForm'),open);
    f.ok('history.redo');f.ok('file.open',f.ok('file.save'));assert.deepEqual(f.ok('model.normalForm'),form);
  }
});

test('[chord-domain/oblique-image] repeated factors cancel, the original sign remains compulsory',()=>{
  const {f,ends:[a,b]}=chordChain([4,9],[3,8]);
  const t=[O,f.ok('draw.extend',O,[4,4*Math.sqrt(3),0])];
  f.ok('dim.setAngle',a,t,Math.PI/3);dist(f,a,t,7);dist(f,b,t,8);
  const form=f.ok('model.normalForm');assert.deepEqual(form.radial.blocks.map(x=>x.parameter),[16,null,81,64,64]);
  assert.equal(radius(f),0);assert.equal(f.ok('model.definition').solution.uniqueness,'multiple');
  // At d=7 the squared projections share t=3,5, both with the wrong sign on a--t.
  assert.equal(f.reject('E-CONFLICT','dim.setSibDist',b[1],t[1],7).params.reason,'inconsistent-signed-chord-implications');
  const {params}=f.reject('E-CONFLICT','dim.setSibDist',b[1],t[1],25);
  assert.equal(params.reason,'radial-path-bound');assert.deepEqual(params.range,[0,22]);
});

test('[chord-domain/affine-image] the receiving radius may be the negative side of an orthogonal block',()=>{
  for(const reverse of [false,true]) {
    const {f,ends:[a,b]}=chordChain([4,7],[3,6]);
    const u=[O,f.ok('draw.extend',O,[3,-Math.sqrt(3),Math.sqrt(24)])];
    const t=[O,f.ok('draw.extend',O,[4,4*Math.sqrt(3),0])];
    right(f,u,t);dist(f,u,t,10);f.ok('dim.setAngle',a,t,Math.PI/3);f.ok('dim.setAngle',b,u,Math.PI/3);
    const rows=[[a,t,7],[b,u,6]],before=authored(f);
    for(const row of reverse?rows.reverse():rows)dist(f,...row);
    const form=f.ok('model.normalForm');assert.deepEqual(form.radial.blocks.map(x=>x.parameter),[16,null,49,36,36]);
    assert.equal(radius(f),0);assert.deepEqual(authored(f),before);
    near(radii(f).at(-2),6);near(radii(f).at(-1),8);
  }
});

test('[chord-domain/tight-path] equality fixes every intermediate radius beyond the polynomial degree budget',()=>{
  for(const scale of [1,0.125]) {
    const f=fixture(),ends=[],expected=[];
    for(const sign of [1,-1]) {
      const r=sign>0?4:12;
      function arm(x) {
        const p=[sign*x*scale,0,0];
        return [O,expected.length?f.ok('draw.extend',O,p):f.ok('draw.start',p)];
      }
      let prev=arm(r);expected.push(r*scale);f.ok('dim.setLength',prev,r*scale);
      if(ends.length)f.ok('rel.parallel',ends[0],prev,'opposite');
      for(let i=0;i<4;i++) {
        const next=arm(r-1+2*i);expected.push((r+1+2*i)*scale);
        f.ok('rel.parallel',prev,next,'same');dist(f,prev,next,(i?2:1)*scale);prev=next;
      }
      ends.push(prev);
    }
    const before=authored(f);dist(f,...ends,30*scale);
    assert.deepEqual(radii(f),expected);assert.equal(radius(f),0);assert.deepEqual(authored(f),before);
    const form=f.ok('model.normalForm');assert.deepEqual(form.radial.blocks.map(x=>x.parameter),expected.map(x=>x*x));
    f.ok('history.undo');f.ok('history.redo');f.ok('file.open',f.ok('file.save'));assert.deepEqual(f.ok('model.normalForm'),form);
    const {params}=f.reject('E-CONFLICT','dim.setSibDist',ends[0][1],ends[1][1],31*scale);
    assert.deepEqual(params.range,[0,30*scale]);
  }
});

// The fourth ray is a different line, but has the first ray's length.
// This makes an odd sum cycle possible without an impossible direction cycle.
test('[radial-closure/quotient] unanchored closure through an equal-length alias, not the drawn witness',()=>{
  for(const oblique of [false,true])for(const reversed of [false,true]) {
    const f=fixture(),[x,y,z,w]=star(f,[[2,0,0],[-5,0,0],[4,0,0],[-2,0,0]],{lengths:false});
    f.ok('rel.equalLength',x,w);f.ok('rel.parallel',x,y,'opposite');f.ok('rel.parallel',y,z,'opposite');
    if(oblique)f.ok('dim.setAngle',z,w,Math.PI/3);else f.ok('rel.parallel',z,w,'opposite');
    const before=authored(f),rows=[[x,y,7],[y,z,oblique?12:9],[z,w,oblique?7:8]];
    if(reversed)rows.reverse();
    for(const row of rows)dist(f,...row);
    const form=f.ok('model.normalForm');assert.deepEqual(radii(f),[3,4,oblique?8:5,3]);
    assert.equal(radius(f),0);assert.deepEqual(authored(f),before);
    assert.deepEqual(form.radial.blocks.map(b=>b.parameter),[9,16,oblique?64:25]);
    f.ok('history.undo');assert.equal(radius(f),1);f.ok('history.redo');
    f.ok('file.open',f.ok('file.save'));assert.deepEqual(f.ok('model.normalForm'),form);
  }
});

test('[radial-closure/pencil] cancelling quadratic parts distinguishes tangency from two genuine assemblies',()=>{
  for(const tangent of [true,false]) {
    const f=fixture(),[x,y,z,w]=star(f,[[2,0,0],[-4,0,0],[0,4,0],[0,-4,0]],{lengths:false});
    f.ok('rel.parallel',x,y,'opposite');f.ok('rel.parallel',z,w,'opposite');f.ok('rel.perpendicular',x,z);
    dist(f,x,y,tangent?6:8);dist(f,z,w,tangent?8:16);dist(f,x,z,5);
    assert.equal(radius(f),1);const before=authored(f);dist(f,y,w,tangent?5:13);
    const form=f.ok('model.normalForm');assert.deepEqual(authored(f),before);assert.equal(radius(f),0);
    if(tangent) {
      assert.deepEqual(radii(f),[3,3,4,4]);assert.deepEqual(form.radial.blocks.map(b=>b.parameter),[9,9]);
    } else {
      assert.deepEqual(form.radial.blocks.map(b=>b.roots),[2,2]);
      assert.equal(f.ok('model.definition').solution.uniqueness,'multiple');
      for(const a of [3,1.4]) {
        f.ok('dim.setLength',x,a);near(radii(f)[2],(11-a)/2);f.ok('history.undo');
        assert.deepEqual(f.ok('model.normalForm'),form);
      }
    }
  }
});

test('[radial-closure/orientation] a strict positive radius excludes one difference sign without a user length',()=>{
  for(const reversed of [false,true]) {
    const f=fixture(),[x,y,z,w]=star(f,[[4,0,0],[-2,0,0],[-9,0,0],[0,4,0]],{lengths:false});
    f.ok('rel.equalLength',x,w);f.ok('rel.parallel',x,y,'opposite');f.ok('rel.parallel',y,z,'same');
    f.ok('dim.setAngle',z,w,Math.PI/3);const before=authored(f);
    dist(f,x,y,6);dist(f,...(reversed?[z,y]:[y,z]),7);dist(f,z,w,7);
    // y<6 forces z=y+7. Then x+z=13 and x*z=40. x=8 would give y=-2.
    assert.deepEqual(radii(f),[5,1,8,5]);assert.deepEqual(authored(f),before);
    assert.deepEqual(f.ok('model.normalForm').radial.blocks.map(b=>b.parameter),[25,1,64]);
    f.ok('history.undo');assert.equal(radius(f),1);f.ok('history.redo');assert.equal(radius(f),0);
  }
});

// 13^2 + 13*35 + 35^2 = 43^2, likewise 120 -> 127; 35^2 + 120^2 = 125^2.
function signCore(k=1,reverse=false,last=125,extra=[]) {
  const f=fixture(),[a,b,c,...tail]=star(f,[[-6.5,-6.5,13/Math.SQRT2],[35,0,0],[0,120,0],...extra]
    .map(p=>p.map(x=>x*k)),{lengths:false});
  for(const x of [b,c])f.ok('dim.setAngle',a,x,2*Math.PI/3);
  right(f,b,c);const inputs=authored(f),rows=[[a,b,43],[a,c,127],[b,c,last]];
  for(const [x,y,d] of reverse?rows.reverse():rows)dist(f,x,y,k*d);
  const block=()=>f.ok('model.normalForm').radial.blocks.find(b=>b.variables.includes(1));
  return {f,a,b,tail,inputs,block};
}
test('[radial/secants] global bound, exact witness and orientation uniqueness are separate claims',()=>{
  for(const reverse of [true,false]) {
    const {f,block,inputs}=signCore(1,reverse);
    assert.deepEqual(radii(f),[13,35,120]);assert.deepEqual(authored(f),inputs);
    assert.equal(block().proof,'global-sign-lock');assert.equal(block().upperBound,'one');
    assert.equal(block().exactWitness,true);assert.equal(radius(f),0);
    const {solution}=f.ok('model.definition');
    assert.equal(solution.cardinality,'finite');assert.notEqual(solution.uniqueness,'unique');
  }
  const {block}=signCore(1,false,125.000000001);
  assert.equal(block().upperBound,'one');assert.equal(block().exactWitness,false);
});
test('[radial/secants] reverse peeling evaluates dependent trees without driving or persisting the circuit',()=>{
  for(const k of [.125,1,16])for(const reverse of [true,false]) {
    const {f,a,tail:[t,u],block,inputs}=signCore(k,reverse,125,[[1,1,1],[-1,4,0]]);
    f.ok('dim.setAngle',a,t,Math.PI/3);dist(f,a,t,k*43);
    assert.equal(block().exactWitness,true);assert.equal(block().upperBound,'one');
    f.ok('dim.setAngle',t,u,2*Math.PI/3);dist(f,t,u,k*56);
    const verify=()=>{
      assert.deepEqual(radii(f).slice(0,4),[13,35,120,48].map(x=>x*k));
      near(radii(f)[4],k*(Math.sqrt(56**2-3*24**2)-24));
      assert.equal(block().upperBound,'one');assert.equal(block().witness,'analytic-tree');
      assert.deepEqual(authored(f),inputs);
    };
    verify();f.ok('history.undo');f.ok('history.redo');verify();f.ok('file.open',f.ok('file.save'));verify();
  }
});
test('[radial/secants] the same two-valued chord may select different outputs at a common input',()=>{
  const {f,b,tail,block}=signCore(1,false,125,[[1,1,1],[20,-20,1]]);
  for(const t of tail){f.ok('dim.setAngle',b,t,Math.PI/3);dist(f,b,t,31);}
  assert.deepEqual(radii(f),[13,35,120,11,24]);assert.equal(block().proof,'finite-sign-lock');
  assert.equal(block().upperBound,'finite');assert.equal(block().exactWitness,true);
  assert.equal(f.ok('model.definition').solution.uniqueness,'multiple');
});
test('[radial/congruence] function equality propagates around odd cycles, even cycles retain a free scale',()=>{
  const u=[2,0,0],v=[-1,Math.sqrt(3),0],w=[-1,-Math.sqrt(3),0];
  for(const positions of [[u,v,w],[u,v,w,v],[u,v,u,v,w]]) {
    const f=fixture(),r=star(f,positions,{lengths:false}),inputs=authored(f);
    const pairs=r.map((x,i)=>[x,r[(i+1)%r.length]]);
    for(const [a,b] of pairs)f.ok('dim.setAngle',a,b,2*Math.PI/3);
    for(const [a,b] of pairs)dist(f,a,b,6);
    const blocks=f.ok('model.normalForm').radial.blocks;
    assert.deepEqual(authored(f),inputs);assert.equal(radius(f),1-r.length%2);
    if(r.length%2) {
      assert.deepEqual(blocks.map(b=>b.parameter),r.map(()=>12));
      for(const s of radii(f))near(s,Math.sqrt(12));
    } else {
      assert.equal(blocks[0].proof,'local-path-identity');
      assert.notEqual(radii(f)[0],radii(f)[1]);assert.equal(radii(f)[0],radii(f)[2]);
    }
  }
});

test('[radial/secants] a near-satisfied drawing cannot bypass outward evaluation',()=>{
  const {f,a,tail:[t],block,inputs}=signCore(1,false,125,[[48.000000001,0,0]]);
  f.ok('dim.setAngle',a,t,Math.PI/3);dist(f,a,t,43);
  assert.equal(radii(f).at(-1),48);assert.equal(block().witness,'rational');assert.deepEqual(authored(f),inputs);
});

test('[radial/secants] a symbolic chain extends a witness, never repairs an approximate circuit',()=>{
  for(const last of [125,125.000000001]) {
    const {f,a,tail:[t,u],block}=signCore(1,false,last,[[1,1,1],[-1,4,0]]);
    f.ok('dim.setAngle',a,t,2*Math.PI/3);dist(f,a,t,48);
    f.ok('dim.setAngle',t,u,Math.PI*.39);dist(f,t,u,64);
    assert.equal(block().upperBound,'one');assert.equal(block().exactWitness,last===125);
    assert.equal(block().witness,last===125?'analytic-tree':null);
  }
});

// No root is supplied to the model. The cubic below is an independent
// oracle for this instance, not part of the production decision procedure.
function implicitStar(angle=2*Math.PI/3,seed=6,extra=[]) {
  const f=fixture(),[a,b,c,...rest]=star(f,[[-seed/2,-seed/2,seed/Math.SQRT2],[1,0,0],[0,2,0],...extra],{lengths:false});
  for(const x of [b,c])f.ok('dim.setAngle',a,x,angle);
  right(f,b,c);return {f,a,b,c,rest};
}
test('[radial/cut] an irreducible cubic is defined and redrawn independently of the seed, edit order and history',()=>{
  for(const seed of [2,6]) {
    const {f,a,b,c}=implicitStar(undefined,seed),inputs=authored(f),rows=[[a,b,7],[a,c,8],[b,c,3]];
    for(const row of seed===2?rows.reverse():rows)dist(f,...row);
    const check=()=>{
      const [r]=radii(f),x=r*r;
      assert.ok(x>39 && x<40);near(((4*x-1010)*x+79937)*x,1827904);
      const {radial,residuals}=f.ok('model.normalForm'),[block]=radial.blocks;
      assert.equal(block.upperBound,'one');assert.equal(block.existenceProof,'monotone-cut');
      assert.equal(block.exactWitness,false);assert.equal(block.witness,null);
      assert.equal(residuals.filter(r=>r.kind==='angle-product').length,2);
      assert.equal(radius(f),0);assert.notEqual(f.ok('model.definition').solution.uniqueness,'unique');
      assert.deepEqual(authored(f),inputs);
    };
    check();dist(f,b,c,4);assert.ok(radii(f)[0]<6.28);f.ok('history.undo');check();
    f.ok('file.open',f.ok('file.save'));check();
  }
});
test('[radial/cut] both excluded endpoints and an impossible pendant are exact conflicts, not readout failures',()=>{
  const {f,a,b,c,rest:[p]}=implicitStar(undefined,6,[[0,1,0]]);
  dist(f,a,b,7);dist(f,a,c,8);
  const empty=(x,y,d,reason='empty-monotone-radial-cut')=>
    assert.equal(f.reject('E-CONFLICT','dim.setSibDist',x[1],y[1],d).params.reason,reason);
  // At a=7 the other reading h solves h²+7h=15, hence h>1.5.
  // At a=0 the largest hypot is sqrt(113)<11. Both pass the ordinary triangle test.
  empty(b,c,1.5);empty(b,c,11,'empty-radial-projection');dist(f,b,c,3);
  f.ok('dim.setAngle',a,p,2*Math.PI/3);empty(a,p,6);dist(f,a,p,6.5);
  assert.equal(radius(f),0);assert.ok(radii(f)[3]>0);
});
function radialProjection(order,directions,initial) {
  const f=fixture(),rays=star(f,order.map(i=>directions[i].map(x=>x*initial[i])),{lengths:false});
  const lines=Array.from({length:order.length},(_,i)=>rays[order.indexOf(i)]);
  const check=squares=>{
    const readings=f.api.snapshot().points;
    lines.forEach((line,i)=>{
      const r=readings.find(p=>p.ref.path.at(-1)===line[1].path.at(-1)).params.r.value;
      near(r*r,squares[i],`squared radius at ${line[1].path.at(-1)}`);
    });
  };
  return {f,lines,check};
}

test('[radial/projection] an exact contact locks two different chords; an inward edit retains motion',()=>{
  const h=Math.sqrt(3)/2;
  for(const [order,initial] of [[[0,1,2,3],[3.4,1.4,1.94,1.5]],[[3,2,1,0],[3.39,2,1.91,1.7]]]) {
    const {f,lines:[a,b,c,d],check}=radialProjection(order,[[1,0,0],[.5,0,h],[0,1,0],[0,h,.5]],initial);
    f.ok('dim.setAngle',a,b,Math.PI/3);right(f,a,c);f.ok('dim.setAngle',c,d,Math.PI/6);
    dist(f,a,b,3);dist(f,c,d,1);
    const inputs=authored(f);
    dist(f,a,c,4);check([12,3,4,3]);assert.equal(radius(f),0);
    const locked=f.ok('model.normalForm').radial.blocks;
    assert.ok(locked.some(b=>b.proof==='radial-projection-contact'));
    assert.deepEqual(authored(f),inputs);
    f.ok('file.open',f.ok('file.save'));check([12,3,4,3]);
    const error=f.reject('E-CONFLICT','dim.setSibDist',a[1],c[1],4.01);
    assert.equal(error.params.reason,'empty-radial-projection');
    dist(f,a,c,3.9);assert.equal(radius(f),1);
    f.ok('history.undo');check([12,3,4,3]);assert.equal(radius(f),0);
  }
});

test('[radial/projection] two opposite chart sums force equality even when no individual radius bound is tight',()=>{
  const h=Math.sqrt(3)/2;
  for(const order of [[0,1,2,3],[3,0,2,1]]) {
    const {f,lines:[a,b,c,d],check}=radialProjection(order,[[1,0,0],[.5,h,0],[0,0,1],[.75,-h/2,.5]],[2.8,3.1,3.8,4.1]);
    right(f,a,c);right(f,b,d);
    f.ok('dim.setAngle',a,b,Math.PI/3);f.ok('dim.setAngle',c,d,Math.PI/3);
    dist(f,a,c,5);dist(f,b,d,5);dist(f,a,b,3);
    const inputs=authored(f);
    // x_A+x_B <= 18 and x_C+x_D <= 32. The two right rows fix their sum at 50.
    dist(f,c,d,4);check([9,9,16,16]);assert.equal(radius(f),0);
    assert.deepEqual(authored(f),inputs);
    const error=f.reject('E-CONFLICT','dim.setSibDist',c[1],d[1],3.99);
    assert.equal(error.params.reason,'empty-radial-projection');
    assert.ok(error.params.budget.startsWith('-'));
    f.ok('dim.removeSibDist',c[1],d[1]);assert.equal(radius(f),1);
  }
});
test('[radial/projection] opposing square differences expose both contacts without individual caps',()=>{
  const c=Math.sqrt(3)/2;
  const directions=[[1,0,0],[c,.5,0],[0,1,0],[.5,c,0],[0,0,1],[0,0,1]];
  for(const order of [[0,1,2,3,4,5],[5,3,0,4,2,1]]) {
    const {f,lines:[a,b,c,d,e,g],check}=radialProjection(order,directions,[1.72,1.02,1.05,1.69,1.42,1.42]);
    for(const [u,v,n] of [[a,e,2.25],[c,e,1.75],[b,g,1.75],[d,g,2.25]]) {
      right(f,u,v);dist(f,u,v,n);
    }
    f.ok('dim.setAngle',a,b,Math.PI/6);f.ok('dim.setAngle',c,d,Math.PI/6);
    dist(f,a,b,1);
    const inputs=authored(f);
    // (x_a-x_b)+(x_d-x_c)=4; each positive difference is at most 2.
    dist(f,c,d,1);check([3,1,1,3,33/16,33/16]);assert.equal(radius(f),0);
    const blocks=f.ok('model.normalForm').radial.blocks;
    assert.ok(blocks.every(b=>b.proof==='radial-projection-contact'));
    assert.deepEqual(authored(f),inputs);
    const error=f.reject('E-CONFLICT','dim.setSibDist',c[1],d[1],.99);
    assert.equal(error.params.reason,'empty-radial-projection');assert.ok(error.params.budget.startsWith('-'));
    f.ok('dim.removeSibDist',c[1],d[1]);assert.equal(radius(f),1);
  }
});

test('[radial/projection] a zero-weight cycle containing a strict chord bound is empty',()=>{
  const a75=75*Math.PI/180,c=Math.cos(a75),s=Math.sin(a75);
  const {f,lines:[a,b,u,v]}=radialProjection([0,1,2,3],[[1,0,0],[c,s,0],[0,0,1],[s*s,-s*c,c]],[2,2.8,2.24,2.85]);
  right(f,a,u);right(f,b,v);dist(f,a,u,3);dist(f,b,v,4);
  f.ok('dim.setAngle',a,b,a75);f.ok('dim.setAngle',u,v,a75);dist(f,a,b,3);
  assert.equal(radius(f),1);
  // Neither positive product can vanish: (x_a+x_b)+(x_u+x_v) > 9+16.
  const error=f.reject('E-CONFLICT','dim.setSibDist',u[1],v[1],4);
  assert.equal(error.params.reason,'empty-radial-projection');
  assert.equal(error.params.budget,'0');assert.equal(error.params.strict,true);
});
function closeRadial(f,rows) {
  for(const [a,b,angle] of rows) {
    if(angle===90)right(f,a,b);else f.ok('dim.setAngle',a,b,angle*Math.PI/180);
  }
  for(const [a,b,,d] of rows)dist(f,a,b,d);
}

test('[radial/phase] shared charts retain motion across scales and do not persist inferred lengths',()=>{
  const shape=[[7,0,0],[4,4,0],[3,3,0],[42,0,0],[24,24,0],[18,18,0],[0,0,2],[0,0,1.5]];
  for(const order of [shape.map((_,i)=>i),[3,6,1,7,4,2,5,0]]) {
    const f=fixture(),lines=star(f,order.map(i=>shape[i]),{lengths:false});
    const [x,v,w,z,v2,w2,p,q]=shape.map((_,i)=>lines[order.indexOf(i)]);
    const inputs=authored(f);
    const rows=[[v,p,90,6],[v2,p,90,34],[w,q,90,4.5],[w2,q,90,25.5]];
    const closure=[[x,v,45,5],[x,w,45,5],[z,v2,45,30],[z,w2,45,30]];
    closeRadial(f,[...rows,...(order[0]===0?closure:closure.toReversed())]);
    assert.equal(radius(f),1);
    assert.ok(f.ok('model.normalForm').radial.blocks.every(b=>b.proof==='local-phase-fibre'));
    assert.deepEqual(authored(f),inputs);
    const saved=f.ok('file.save');f.ok('history.undo');f.ok('history.redo');
    assert.equal(radius(f),1);assert.equal(f.ok('file.save'),saved);
  }
});

test('[radial/power] exact circuit words distinguish identity and higher-order closure',async()=>{
  const {readFileSync}=await import('node:fs');
  const {radialPowerBlock,rational}=Function(readFileSync(new URL('./engine.js',import.meta.url),'utf8')+
    '\nreturn {radialPowerBlock,rational};')();
  const row=(from,to,mix,L,M)=>[from,to,{from,to,mix:rational(mix),L:rational(L),M:rational(M)}];
  const cycle=(values,make)=>values.map((x,i)=>make(x,values[(i+1)%values.length],i+1,i+1===values.length?1:i+2));
  // All folds/centres are distinct on adjacent profiles. The common readout
  // U_i²+l_i U_i still alternates sign and a real strict motion exists.
  const circles=cycle([3,-4,7,-2,9,-8],(x,y,u,v)=>row(u,v,0,x,y));
  assert.equal(radialPowerBlock(circles),'fibre');
  assert.equal(radialPowerBlock([row(1,2,0,6,-8),...circles.slice(1)]),'lock'); // same derivative
  // Parabolic edges use the same letters in reverse order: U_i=t²+b_i*t
  // (one reading reflected). Restore the common parameter on both ends.
  const shifted=cycle([2,5,7,11],(x,y,u,v)=>{
    const i=u===3?-1:1,j=v===3?-1:1;
    return row(u,v,-2*i*j,i*(x-y)*y,-j*(x-y)*x);
  });
  assert.equal(radialPowerBlock(shifted.toReversed()),'fibre');
  assert.equal(radialPowerBlock([row(1,2,-2,-30,12),...shifted.slice(1)]),'lock');
});

test('[radial/poles] leading ratios, pole parts and residues use the same transitive obstruction',async()=>{
  const {readFileSync}=await import('node:fs');
  const {radialPoleConflict,rational}=Function(readFileSync(new URL('./engine.js',import.meta.url),'utf8')+
    '\nreturn {radialPoleConflict,rational};')();
  const row=(from,to,mix,L,M)=>[from,to,{from,to,mix:rational(mix),L:rational(L),M:rational(M)}];
  // Both the derivative and the pole ratios can close; one half-order pole part cannot.
  const mixed=[row(1,2,-1,1,-1),row(2,3,-1,2,-1),row(1,3,-2,-2,1)];
  // All four leading roots have the same phase choices, and the derivative
  // product is 1. The centre agrees at every port except 1 (49 vs 115).
  const shifted=[row(1,2,-1,49,-245),row(2,3,-1,-98,-245),
    row(3,4,-1,-147,-294),row(1,4,-1,15,-375)];
  const quarter=[row(1,2,0,1,-1),row(2,3,0,2,-1),row(3,4,0,-1,1),row(1,4,1,-2,1)];
  const balanced=Array.from({length:4},(_,i)=>row(i+1,(i+1)%4+1,-1,-1,-1));
  for(const edges of [mixed,shifted,quarter]) {
    assert.equal(radialPoleConflict(edges.slice(0,-1)),false);
    assert.equal(radialPoleConflict(edges),true);
    assert.equal(radialPoleConflict(edges.toReversed().map(([u,v,e])=>[v,u,{...e,from:v,to:u,L:e.M,M:e.L}])),true);
  }
  assert.equal(radialPoleConflict(balanced),false);
  // Passing the pole test is not an identity: two centre changes can hide
  // the exact difference which isolates this strict real circuit.
  const scales=[3,-4,7,-2];
  const invisible=scales.map((x,i)=>row(i+1,(i+1)%4+1,0,x*(i?1:2),scales[(i+1)%4]*(i?1:2)));
  assert.equal(radialPoleConflict(invisible),false);
});

test('[radial/power] a balanced leading circuit is isolated without storing a fitted length',()=>{
  const cycle=[[0,1,1],[2,1,2],[2,3,3],[0,3,4]];
  for(const reverse of [false,true]) {
    const f=fixture(),shape=[],ports=Array.from({length:4},()=>[]);
    const closure=cycle.map(([i,j,s])=>{
      const a=shape.push([7*s,0,0])-1,b=shape.push([4*s,4*s,0])-1;
      ports[i].push([a,49*s*s]);ports[j].push([b,32*s*s]);
      return [a,b,45,5*s];
    });
    const offsets=ports.flatMap(([[a,x],[b,y]])=>{
      // Two right-angle relations give y-x=B²-A², an exact dyadic offset.
      const A=128-(y-x)/512,B=128+(y-x)/512,z=shape.push([0,0,Math.sqrt(A*A-x)])-1;
      return [[a,z,90,A],[b,z,90,B]];
    });
    const order=shape.map((_,i)=>i);if(reverse)order.splice(1,order.length-1,...order.slice(1).reverse());
    const lines=star(f,order.map(i=>shape[i]),{lengths:false}),line=i=>lines[order.indexOf(i)];
    const add=rows=>closeRadial(f,rows.map(([a,b,t,d])=>[line(a),line(b),t,d]));
    const inputs=authored(f),rows=reverse?closure.toReversed():closure;
    add(offsets);add(rows.slice(0,-1));assert.equal(radius(f),1);
    add(rows.slice(-1));assert.equal(radius(f),0);
    assert.equal(f.ok('model.normalForm').radial.blocks[0].proof,'local-power-lock');
    assert.deepEqual(authored(f),inputs);
    f.ok('history.undo'); // only the closing distance, not its angle
    assert.equal(radius(f),1);f.ok('history.redo');assert.equal(radius(f),0);
  }
});

test('[radial/phase] one-port attachments compose sides before closing a circuit',()=>{
  const s=Math.sqrt(3),shape=[[3,0,3],[3,0,0],[3,0,0],[4,4*s,0],[-2.5,2.5*s,0],
    [8,0,0],[4,-4*s,0],[0,4*s,0],[-3.75,1.25*s,0]];
  const core=[[0,1,45,3],[0,2,45,3],[1,3,60,7],[3,4,60,7],[4,2,120,7]];
  const strict=[[3,5,60,8],[5,6,60,8]],folds=[[3,7,30,4],[4,8,30,2.5]];
  for(const oneSided of [false,true])for(const reverse of [false,true]) {
    const order=[...(reverse?[1,4,2,0,3]:[1,0,2,3,4]),...(oneSided?[7,8]:[5,6])];
    const f=fixture(),lines=star(f,order.map(i=>shape[i]),{lengths:false}),line=i=>lines[order.indexOf(i)];
    const add=rows=>closeRadial(f,rows.map(([a,b,t,d])=>[line(a),line(b),t,d]));
    const inputs=authored(f);
    f.ok('rel.parallel',line(1),line(2),'same');add(reverse?core.toReversed():core);
    assert.equal(radius(f),3); // one circuit and two unused radii
    const grafts=oneSided && reverse?folds.toReversed():oneSided?folds:strict;
    add(grafts.slice(0,1));assert.equal(radius(f),2);
    add(grafts.slice(1));assert.equal(radius(f),oneSided?0:1);
    assert.deepEqual(f.ok('model.definition').issues,[]);
    assert.deepEqual(authored(f),inputs);
    f.ok('history.undo');assert.equal(radius(f),2);
    f.ok('history.redo');assert.equal(radius(f),oneSided?0:1);
  }
});

test('[radial/phase] matching leading contact is compatible in one chart, not after changing the closing equation',()=>{
  const s=Math.sqrt(3);
  for(const open of [true,false]) {
    const f=fixture(),[u,a,c,b,e,z,v]=star(f,[[0,0,1],[s,0,0],[0,s,0],[s,s,Math.sqrt(6)],
      [-s,s,Math.sqrt(6)],[0,2/s,2*Math.sqrt(2/3)],...(open?[]:[[Math.sqrt(33)/4,0,0]])],{lengths:false});
    const inputs=authored(f);
    closeRadial(f,[[u,a,90,2],...(open?[[u,c,90,2]]:[[u,v,90,1.75],[v,c,90,2.25]]),
      [a,b,60,3],[c,e,60,3],[b,z,30,2],[e,z,30,2]]);
    assert.equal(radius(f),open?1:0);
    if(!open)assert.ok(f.ok('model.normalForm').radial.blocks.some(b=>b.proof==='local-conic-lock'));
    assert.deepEqual(authored(f),inputs);
  }
});

test('[radial/phase] affine aliases can give a non-star graph of branch values',async()=>{
  const {readFileSync}=await import('node:fs');
  const {radialContactGraph,radialProjection,rational,qAdd,qMul,qText}=Function(
    readFileSync(new URL('./engine.js',import.meta.url),'utf8')+
    '\nreturn {radialContactGraph,radialProjection,rational,qAdd,qMul,qText};')();
  const Q=(n,d=1)=>rational(BigInt(n),BigInt(d));
  const data=[[1,2,169,169,13,169],[1,3,169,17689,127,64009],
    [6,4,5929,1024,67,169],[6,5,5929,27225,143,64009]];
  const squares=new Map(),parts=new Map(),degrees=new Map(),rows=[];
  for(const [a,b,x,y,d,n] of data) {
    const h=x+y-d*d;assert.equal(h*h,x*y);
    for(const [id,value] of [[a,x],[b,y]]){
      squares.set(id,Q(value));parts.set(id,{block:{variables:[id===6?1:id]},sign:1});
    }
    const left=Q(-x),right=Q(n,3);
    const profile='q:'+qText(qAdd(Q(x),Q(-n,3)))+':'+qText(qMul(left,right));
    assert.equal(radialProjection({mix:Q(1),L:Q(2*h-y),M:Q(2*h-x)}),profile);
    for(const root of [left,right].map(qText))degrees.set(root,(degrees.get(root)??0)+1);
    rows.push({a,b,d:Q(d),angle:60});
  }
  assert.deepEqual([...degrees],[['-169',2],['169/3',2],['64009/3',2],['-5929',2]]);
  // Four distinct edges on four vertices form K2,2, with one independent
  // square-class relation. Unknown is not locked; a stronger proof is OK.
  assert.doesNotMatch(radialContactGraph(rows,parts,squares,()=>Q(1),true)??'',/lock$/);
});

test('[radial/phase] projected fields detect a mismatched return on a path of any length',async()=>{
  const {readFileSync}=await import('node:fs');
  const src=readFileSync(new URL('./engine.js',import.meta.url),'utf8');
  const {radialPhaseBlock,radialSeam,radialOrient,radialProjection,radialContactGraph,rational,qAdd,qMul,qNeg,qSquare,qText}=Function(src+
    '\nreturn {radialPhaseBlock,radialSeam,radialOrient,radialProjection,radialContactGraph,rational,qAdd,qMul,qNeg,qSquare,qText};')();
  // A circle chart projects along rational unit vectors (a,b). All first
  // derivatives are b at (1,0); the return has the same b, but flips a.
  const edge=(u,v,[a,b],[c,d],h=1)=>{
    [a,b,c,d]=[a,b,c,d].map(x=>rational(x));
    const s=qAdd(qMul(a,c),qMul(b,d)),scale=rational(2*h);
    return [u,v,{from:u,to:v,mix:qMul(rational(-2),s),L:qMul(scale,qAdd(a,qNeg(qMul(s,c)))),M:qMul(scale,qAdd(c,qNeg(qMul(s,a))))}];
  };
  const start=[.6,.8],mid=Array.from({length:8},(_,i)=>[i%2?.8:-.8,.6]);
  const loop=back=>[start,...mid].map((from,i)=>edge(i+1,i===mid.length?1:i+2,from,mid[i]??back));
  assert.equal(radialPhaseBlock(loop(start)),'fibre');
  assert.equal(radialPhaseBlock(loop([-.6,.8])),'lock');
  // Two different-radius circles share the two readings. Different
  // fields allow a shared affine reading only with the same reversal.
  const second=back=>[edge(1,4,start,[.8,.6],2),edge(4,2,[.8,.6],back,2)];
  const first=[edge(1,3,start,[.8,.6]),edge(3,2,[.8,.6],start)];
  assert.equal(radialPhaseBlock([...first,...second(start)]),undefined);
  assert.equal(radialPhaseBlock([...first,...second([-.6,.8])]),'lock');
  // Two positive roots (11 and 24) of the same 60-degree chord from 35
  // project to a 120-degree chord; this seam is affine but not an alias.
  const chord=(to,L,M)=>({from:1,to,mix:rational(1),L:rational(L),M:rational(M)});
  const joined=radialSeam(chord(2,649,-455),chord(3,1104,455));
  assert.deepEqual([joined.mix,joined.L,joined.M].map(qText),['1','-1104','-649']);
  // Two valid radial rows share the pivot cover {-1, 27/5}. Elimination
  // must retain each outer endpoint's own zero-radius branch value.
  const Q=(n,d=1)=>rational(BigInt(n),BigInt(d)),minus=(a,b)=>qAdd(a,qNeg(b));
  const radial=(to,y,D,k)=>{
    const x=Q(1),s=minus(qAdd(x,y),D);
    return {from:1,to,mix:minus(Q(2),k),L:minus(qMul(Q(2),s),qMul(k,y)),M:minus(qMul(Q(2),s),qMul(k,x))};
  };
  const parseQ=s=>{const [n,d='1']=s.split('/');return rational(BigInt(n),BigInt(d));};
  const hasBranch=(key,root)=>{
    const [kind,b,c]=key.split(':');
    return kind==='q'?!qAdd(qAdd(qSquare(root),qMul(parseQ(b),root)),parseQ(c))[0]:!qAdd(root,parseQ(b))[0];
  };
  const radialA=radial(2,Q(4),Q(6),Q(1,4));
  const radialB=radial(3,Q(2,5),Q(12,5),Q(5,2));
  assert.equal(radialProjection(radialA),radialProjection(radialB));
  assert.ok(hasBranch(radialProjection(radialA),Q(-1)));
  const radialJoined=radialSeam(radialA,radialB);
  assert.ok(hasBranch(radialProjection(radialJoined),Q(-4)));
  assert.ok(hasBranch(radialProjection(radialOrient(radialJoined,radialJoined.to)),Q(-2,5)));
  // A collinear (k=4) projection has the same finite anchor and branch at infinity.
  assert.ok(hasBranch(radialProjection(radial(4,Q(4),Q(1),Q(4))),Q(-1)));
  // At k=4 the quadratic discriminant degenerates to a linear polynomial.
  // Equal pivot profiles are still proportional by r^2 and seam preserves
  // each outer endpoint's finite branch anchor.
  const foldA=radial(2,Q(4),Q(1),Q(4)),foldB=radial(3,Q(1),Q(4),Q(4));
  assert.equal(radialProjection(foldA),radialProjection(foldB));
  assert.ok(hasBranch(radialProjection(foldA),Q(-1)));
  const foldJoined=radialSeam(foldA,foldB);
  assert.ok(foldJoined && !('sign' in foldJoined));
  assert.ok(hasBranch(radialProjection(foldJoined),Q(-4)));
  assert.ok(hasBranch(radialProjection(radialOrient(foldJoined,foldJoined.to)),Q(-1)));
  // Endpoint orientation may reverse the C=±2 fold sign; it is still the
  // same linear-discriminant case and keeps the opposite outer root.
  const foldOpposite={from:1,to:3,mix:Q(2),L:Q(-8),M:Q(8)};
  assert.equal(radialProjection(foldA),radialProjection(foldOpposite));
  const foldOppJoined=radialSeam(foldA,foldOpposite);
  assert.ok(hasBranch(radialProjection(foldOppJoined),Q(-4)));
  assert.ok(hasBranch(radialProjection(radialOrient(foldOppJoined,foldOppJoined.to)),Q(1)));
  // The zero-translation seam is exactly the signed alias case, not a new
  // conic; both signs are checked without selecting pose branches.
  const plus=radialSeam({from:1,to:2,mix:Q(1),L:Q(0),M:Q(1)},
    {from:1,to:3,mix:Q(1),L:Q(0),M:Q(1)});
  const minusSign=radialSeam({from:1,to:2,mix:Q(1),L:Q(0),M:Q(1)},
    {from:1,to:3,mix:Q(-1),L:Q(0),M:Q(-1)});
  assert.deepEqual(plus,{sign:1});
  assert.deepEqual(minusSign,{sign:-1});
  // The common pivot has two distinct profiles. A parabolic difference
  // row between their targets is still a monic conic, not a third freedom.
  const ids=[1,2,3],squares=new Map(ids.map((id,i)=>[id,rational([105,33,280][i]**2)]));
  const parts=new Map(ids.map(id=>[id,{sign:1,block:{variables:[id]}}]));
  const rows=[[1,2,93,Math.PI/3],[1,3,245,Math.PI/3],[2,3,247,0]].map(([a,b,d,angle])=>({a,b,d,angle}));
  assert.equal(radialContactGraph(rows,parts,squares,angle=>rational(angle?1:4),true),'local-conic-lock');
});

test('[radial/cut] congruent returns share a root, a different target cannot be accepted separately',()=>{
  const {f,a,b,c,rest:[h,k,r,s,t]}=implicitStar(undefined,6,[[1,0,0],[0,2,0],[1,0,0],[0,1,0],[1,0,0]]);
  for(const x of [h,k])f.ok('dim.setAngle',a,x,2*Math.PI/3);
  for(const pair of [[h,k],[c,r],[r,s],[s,t],[t,c]])right(f,...pair);
  for(const row of [[a,b,7],[a,c,8],[b,c,3],[a,h,7],[a,k,8]])dist(f,...row);
  f.reject('E-CONFLICT','dim.setSibDist',h[1],k[1],3.0000000001);
  // 10²-22²+20²-4²=0: an extra, non-duplicate return is an identity.
  for(const row of [[h,k,3],[c,r,10],[r,s,22],[s,t,20],[t,c,4]])dist(f,...row);
  assert.equal(f.ok('model.normalForm').radial.blocks[0].existenceProof,'monotone-cut');
  const [,x,y,u,v]=radii(f);near(x,u);near(y,v);assert.equal(radius(f),0);
});
test('[radial/cut] arbitrary radian and degree labels are enclosed, not snapped to a tabulated angle',()=>{
  for(const angle of [1.93,111*Math.PI/180,3*Math.PI/4]) {
    const {f,a,b,c}=implicitStar(angle);dist(f,a,b,7);dist(f,a,c,8);dist(f,b,c,3);
    const [x,y,z]=radii(f);
    near(x*x+y*y-2*x*y*Math.cos(angle),49);near(x*x+z*z-2*x*z*Math.cos(angle),64);
    near(y*y+z*z,9);assert.equal(f.ok('model.normalForm').radial.blocks[0].existenceProof,'monotone-cut');
  }
});
test('[radial/cut] odd cycles without right angles use the same projection, not a triangle formula',()=>{
  for(const n of [5,9]) {
    const f=fixture(),target=Array.from({length:n},(_,i)=>5+i/4);
    const lines=star(f,target.map((x,i)=>(i===n-1?[-.5,-Math.sqrt(.75),0]:i%2?[-.5,Math.sqrt(.75),0]:[1,0,0])
      .map(t=>t*(x+.01))),{lengths:false});
    for(const [i,a] of lines.entries())f.ok('dim.setAngle',a,lines[(i+1)%n],2*Math.PI/3);
    for(const [i,x] of target.entries()) {
      const j=(i+1)%n,y=target[j];dist(f,lines[i],lines[j],Math.sqrt(x*x+y*y+x*y));
    }
    radii(f).forEach((x,i)=>near(x,target[i]));assert.equal(radius(f),0);
  }
});
test('[radial/cut] different returns reduce to the same affine row on path prefixes',()=>{
  const {f,a,b,c,rest:[p,q]}=implicitStar(undefined,6,[[0,8,0],[4,0,0]]);
  for(const pair of [[b,p],[c,q],[p,q]])right(f,...pair);
  for(const row of [[a,b,7],[a,c,8],[b,c,3],[b,p,13],[c,q,18]])dist(f,...row);
  // p²=169-b² and q²=324-c². Both returns say b²+c²=9.
  f.reject('E-CONFLICT','dim.setSibDist',p[1],q[1],22.0000000001);
  dist(f,p,q,22);
  assert.equal(f.ok('model.normalForm').radial.blocks[0].existenceProof,'monotone-cut');
  assert.equal(radius(f),0);near(radii(f)[0],6.283745627145389);
});
test('[radial/cut] two-sided caps certify a decreasing acute branch, not the drawn side',()=>{
  for(const degrees of [50,60,70,80]) {
    const f=fixture(),[a,b,c]=star(f,[[-3,-3,4],[1,0,0],[0,2,0]],{lengths:false});
    for(const x of [b,c])f.ok('dim.setAngle',a,x,2*Math.PI/3);
    f.ok('dim.setAngle',b,c,degrees*Math.PI/180);dist(f,a,b,7);dist(f,a,c,8);
    if(degrees<=60) {
      f.reject('E-CONFLICT','dim.setSibDist',b[1],c[1],8.5);continue;
    }
    dist(f,b,c,8.5);assert.equal(radius(f),0);
    const [,r,s]=radii(f),low=17*Math.cos(degrees*Math.PI/180);
    assert.ok(r>=low && r<=7 && s>=low && s<=8);
    assert.equal(f.ok('model.normalForm').radial.blocks[0].existenceProof,'monotone-cut');
  }
});
test('[radial/cut] a directed difference preserves order in both tree directions',()=>{
  for(const reverse of [false,true]) {
    const f=fixture(),pts=[[-3,-3,4],[1,0,0],[0,2,0],[11,0,0]];
    const lines=star(f,reverse?pts.reverse():pts,{lengths:false});
    const [a,b,c,p]=reverse?lines.reverse():lines;
    for(const x of [b,c])f.ok('dim.setAngle',a,x,2*Math.PI/3);
    right(f,b,c);f.ok('rel.parallel',p,b,'same');const inputs=authored(f);
    for(const row of [[a,b,7],[a,c,8],[b,c,3],[b,p,8]])dist(f,...row);
    const rs=radii(f),[,x,,y]=reverse?rs.reverse():rs;
    near(y-x,8);assert.equal(radius(f),0);assert.deepEqual(authored(f),inputs);
    assert.equal(f.ok('model.normalForm').radial.blocks[0].existenceProof,'monotone-cut');
  }
});
test('[radial/cut] re-rooting a star through its mother and changing units preserves the same solution',()=>{
  for(const k of [.001,1e5]) {
    const f=fixture(),a=f.ok('draw.start',[0,0,5*k]),b=f.ok('draw.extend',a,[k,0,6*k]),c=f.ok('draw.extend',a,[0,k,6*k]);
    for(const u of [b,c])f.ok('dim.setAngle',[O,a],[a,u],2*Math.PI/3);
    right(f,[a,b],[a,c]);const inputs=authored(f);
    for(const [x,y,d] of [[O,b,7],[O,c,8],[b,c,3]])f.ok('dim.setDistance',x,y,d*k);
    const [x,y,z]=radii(f).map(v=>v/k);
    near(x,6.283745627145389);near(y,1.261070028436318);near(z,2.7220768511156375);
    assert.equal(radius(f),0);assert.deepEqual(authored(f),inputs);
  }
});

test('[radial/holonomy] an extra return can be the square of a decreasing return, not an identity',()=>{
  for(const twice of [false,true]) {
    const f=fixture(),A=[-3,-3,3*Math.SQRT2],B=[1,0,0],C=[0,2,0];
    const pts=[B,C,A,C,B,C,A,B,C,B,C];if(twice)pts.push(C,A,B);
    const [b,c,a,p,q,u,h,k,v,w,x,m,n,l]=star(f,pts,{lengths:false});
    // In the second loop the first three steps give 13²-22²+18²=3².
    // The four last steps give 10²-22²+20²-4²=0. Between them: H or H².
    const rows=[[b,c,3],[b,a,7],[c,a,8],[b,p,13],[p,q,22],[q,u,18],[u,h,8],[h,k,7],
      ...(twice?[[k,m,3],[m,n,8],[n,l,7]]:[]),[b,x,10],[x,w,22],[w,v,20]];
    const end=twice?l:k;
    for(const [r,s,d] of rows)f.ok('dim.setAngle',r,s,d===7 || d===8?2*Math.PI/3:Math.PI/2);
    right(f,v,end);const inputs=authored(f);
    for(const row of rows)dist(f,...row);
    for(const delta of [-1e-12,1e-12]) {
      const error=f.reject('E-CONFLICT','dim.setSibDist',v[1],end[1],4+delta);
      assert.equal(error.params.reason,'empty-monotone-radial-cut');
    }
    dist(f,v,end,4);
    const [block]=f.ok('model.normalForm').radial.blocks;
    assert.equal(block.existenceProof,'monotone-cut');assert.equal(block.exactWitness,false);
    const rs=radii(f);near(rs[0],1.261070028436318);near(rs[7],rs[0]);near(rs[5],rs[1]);
    if(twice)near(rs.at(-1),rs[0]);
    assert.equal(radius(f),0);assert.deepEqual(authored(f),inputs);
  }
});

test('[radial/holonomy] noncommutation alone cannot exclude an exact common fixed point',()=>{
  // Two scaled copies of (13,35,120) share only the reading 35*13=13*35.
  const {f,a,tail:[p,q],block}=signCore(35,false,125,[[169/35,0,0],[0,1560/35,0]]);
  for(const x of [a,q])f.ok('dim.setAngle',p,x,2*Math.PI/3);
  right(f,a,q);dist(f,p,a,43*13);dist(f,p,q,127*13);dist(f,a,q,125*13);
  assert.equal(block().witness,'rational');assert.equal(block().existenceProof,undefined);
  assert.equal(radius(f),0);
});

// A balanced return: the two oblique chords are separated by right angles.
// The squared distance on the closing chord takes values below 6.85² at
// b=0, above 6.85² at b=4 and above 7² at b=2. Both ends are below 7².
function balancedCut(reverse,k) {
  const f=fixture(),pts=[[3,0,0],[-1,Math.sqrt(3),0],[0,0,4],[0,Math.sqrt(3),-1]];
  const l=star(f,(reverse?pts.reverse():pts).map(p=>p.map(x=>k*x)),{lengths:false});
  if(reverse)l.reverse();
  const [a,b,c,d]=l;
  for(const [x,y] of [[a,b],[c,d]])f.ok('dim.setAngle',x,y,2*Math.PI/3);
  right(f,b,c);right(f,d,a);const inputs=authored(f);
  const rows=[[a,b,7],[b,c,4],[d,a,8]];
  for(const [x,y,v] of reverse?rows.reverse():rows)dist(f,x,y,k*v);
  return {f,c,d,inputs};
}
test('[radial/curvature] co-oriented paths can determine a unique reading without a negative cycle',()=>{
  for(const [reverse,k] of [[false,1],[true,8]]) {
    const {f,c,d,inputs}=balancedCut(reverse,k);
    dist(f,c,d,6.85*k);
    const [block]=f.ok('model.normalForm').radial.blocks;
    assert.equal(block.proof,'global-curvature-lock');assert.equal(block.existenceProof,'curvature-cut');
    assert.equal(block.upperBound,'one');assert.equal(radius(f),0);assert.deepEqual(authored(f),inputs);
    const rs=radii(f).map(v=>v/k),[a,b,x,y]=reverse?rs.reverse():rs;
    near(b,.040743390638294);near(a*a+a*b+b*b,49);near(x*x+x*y+y*y,6.85**2);
    f.ok('history.undo');assert.equal(radius(f),1);f.ok('history.redo');assert.equal(radius(f),0);
    f.ok('file.open',f.ok('file.save'));assert.deepEqual(authored(f),inputs);
  }
});
test('[radial/curvature] a separating reading proves two assemblies, not conflict or a guessed pose',()=>{
  for(const reverse of [false,true]) {
    const {f,c,d}=balancedCut(reverse,1);
    const two=f.reject('E-SOLVE','dim.setSibDist',c[1],d[1],7);
    assert.equal(two.params.reason,'ambiguous-radial-cut');assert.equal(two.params.radialCardinality,'two');
    f.reject('E-CONFLICT','dim.setSibDist',c[1],d[1],6);
    dist(f,c,d,6.85);assert.equal(radius(f),0);
  }
});

test('[radial/secant] adjacent bends cancel in sign but the return gain excludes one',()=>{
  for(const [reverse,k] of [[false,1],[true,.25],[false,16]]) {
    const f=fixture(),t=Math.sqrt(2),pts=[[.5,0,0],[-1.3,1.3*Math.sqrt(3),0],[0,-3.6,3.6*t],[0,.5*t,.5]];
    const lines=star(f,(reverse?pts.reverse():pts).map(p=>p.map(x=>k*x)),{lengths:false});
    const [a,b,c,d]=reverse?lines.reverse():lines;
    for(const x of [a,c])f.ok('dim.setAngle',b,x,2*Math.PI/3);
    right(f,c,d);right(f,d,a);const inputs=authored(f);
    const rows=[[a,b,3],[b,c,8],[d,a,1]];
    for(const [x,y,v] of reverse?rows.reverse():rows)dist(f,x,y,k*v);
    dist(f,c,d,6.5*k);
    const [block]=f.ok('model.normalForm').radial.blocks;
    assert.equal(block.existenceProof,'secant-cut');assert.equal(radius(f),0);
    const rs=radii(f).map(v=>v/k),[u,v,w,z]=reverse?rs.reverse():rs;
    near(u*u+u*v+v*v,9);near(v*v+v*w+w*w,64);near(w*w+z*z,42.25);near(z*z+u*u,1);
    f.reject('E-CONFLICT','dim.setSibDist',c[1],d[1],6*k);
    assert.deepEqual(authored(f),inputs);assert.deepEqual(radii(f).map(v=>v/k),reverse?rs.reverse():rs);
  }
});

test('[radial/closure] overlapping gain intervals require a common difference, not pairwise tree agreement',async()=>{
  const {readFileSync}=await import('node:fs');
  const src=readFileSync(new URL('./engine.js',import.meta.url),'utf8');
  const check=Function('rational','return '+src.match(/function radialGainConflict[^]*?\n}/)[0])((n,d)=>[n,d]);
  const interval=(a,b,l,h)=>[[a,b,l,1n],[b,a,1n,h]];
  const arcs=[...interval(0,1,1n,4n),...interval(0,2,1n,2n),...interval(2,1,1n,1n)];
  for(const k of [2n,3n]) {
    const other=[...interval(0,3,k,4n),...interval(3,1,1n,1n)];
    assert.equal(check([0,1,2,3],[...arcs,...other]),k===3n);
    assert.equal(check([3,2,1,0],[...other,...arcs].reverse()),k===3n);
  }
});
