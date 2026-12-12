// Second-round acceptance: new equation families and counterexamples, not
// compiler-plan snapshots. Every accepted action is checked in Cartesian space.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fixture, O, near, star, expectDefinition, pairCosine, geometry, norm, facts } from './test-support.mjs';
const angle=(f,a,b)=>f.ok('dim.angleInfo',a,b).value;
const positions=[[3,0,1],[0,4,1],[1,0,3],[1,4,1],[2,3,5],[3,2,4]];

for(const n of [4,5,7,10,12]) test(`[重构/环族-${n}] 图纤维投影对多阶闭环及插入顺序一致`,()=>{
  const ps=Array.from({length:n},(_,i)=>[1,i+1,(i+1)**2]);
  for(const reverse of [false,true]) {
    const f=fixture(), lines=star(f,ps), edges=lines.map((_,i)=>[i,(i+1)%n]);
    if(reverse) edges.reverse();
    for(const [a,b] of edges) f.ok('dim.setAngle',lines[a],lines[b],angle(f,lines[a],lines[b]));
    expectDefinition(f,{dof:n-3});
    const saved=f.ok('file.save');f.ok('file.open',saved);expectDefinition(f,{dof:n-3});
  }
});
test('[重构/开图族] 任意孤立轴、开放角链和不相交分量使用相同规则',()=>{
  for(const edges of [[],[[0,1]],[[0,1],[1,2],[2,3]],[[0,1],[2,3],[3,4]],[[0,1],[1,2],[3,4],[4,5]]]) {
    const f=fixture(), lines=star(f,positions);
    for(const [a,b] of edges)f.ok('dim.setAngle',lines[a],lines[b],angle(f,lines[a],lines[b]));
    expectDefinition(f,{dof:2*lines.length-3-edges.length});
  }
});
test('[重构/世界支架] 两个不平行固定轴加一自由轴只有两个内部自由量',()=>{
  const f=fixture();star(f,positions.slice(0,3));
  const doc=JSON.parse(f.ok('file.save'));
  for(const n of doc.nodes.filter(n=>n.id && n.id<=2)) {n.a.kind='dim';n.b.kind='dim';}
  f.ok('file.open',doc);expectDefinition(f,{dof:2});
});
for(const n of [2,3,5]) test(`[重构/单世界轴-${n}] 固定纬度不能被当成可随意删除的世界姿态`,()=>{
  const f=fixture();star(f,positions.slice(0,n));
  const doc=JSON.parse(f.ok('file.save'));for(const node of doc.nodes)if(node.id)node.a.kind='dim';
  f.ok('file.open',doc);expectDefinition(f,{dof:n-1});
});
test('[重构/偶然重合] 固定纬度的两条自由射线偶然重合，不得误报完全',()=>{
  const f=fixture();star(f,[[3,0,1],[3,0,1]]);
  const doc=JSON.parse(f.ok('file.save'));for(const n of doc.nodes)if(n.id)n.a.kind='dim';
  f.ok('file.open',doc);
  assert.notEqual(f.ok('model.definition').mobility,'full');
});
test('[重构/距离生命周期] 距离是持续方程；编辑、撤销、预览、重开、解除一致',()=>{
  const f=fixture(), [a,b,c]=star(f,[[3,0,0],[0,4,0],[1,1,3]]), support=geometry(f.api).point(3).position;
  f.ok('dim.setSibDist',a[1],b[1],5);
  const before=f.api.snapshot(), preview=f.ok('model.preview','dim.setLength',a,6);
  assert.deepEqual(f.api.snapshot(),before);
  f.ok('dim.setLength',a,6);near(pairCosine(f,a,b),27/48);
  assert.deepEqual(f.ok('model.definition'),preview.definition);
  assert.deepEqual(geometry(f.api).point(3).position,support);
  f.ok('history.undo');near(pairCosine(f,a,b),0);
  f.ok('history.redo');near(pairCosine(f,a,b),27/48);
  const saved=f.ok('file.save');f.ok('file.open',saved);assert.equal(f.ok('file.save'),saved);
  const remove=f.api.snapshot().distances[0].remove;f.ok(remove.action,...remove.args);
  assert.equal(f.api.snapshot().distances.length,0);
  f.ok('dim.setLength',a,7);near(pairCosine(f,a,b),27/48,'removed distance must not keep driving');
});
test('[重构/距离冲突] 不可能三角形和已有角矛盾均完整回滚且列出关系式',()=>{
  const f=fixture(),[a,b]=star(f,[[3,0,0],[0,4,0]]);
  const rejected=f.reject('E-CONFLICT','dim.setSibDist',a[1],b[1],9);
  assert.ok(rejected.params.constraints.some(c=>c.kind==='siblingDistance'));
  f.ok('dim.setSibDist',a[1],b[1],5);
  f.reject('E-CONFLICT','dim.setAngle',a,b,Math.PI/3);
  expectDefinition(f,{dof:0});
});
test('[重构/距离删点] 删除分支不得留下悬空距离方程',()=>{
  const f=fixture(),[a,b]=star(f,[[3,0,0],[0,4,0]]);f.ok('dim.setSibDist',a[1],b[1],5);
  f.ok('edit.delete',{t:'point',ref:a[1]});assert.equal(f.api.snapshot().distances.length,0);
  f.ok('history.undo');expectDefinition(f,{dof:0});
});
test('[重构/等角自由度] 未定值等角只消除一个相对参数；加值、去值、脱离再逐一变化',()=>{
  const f=fixture(), [a,b,c,d]=star(f,positions.slice(0,4));
  expectDefinition(f,{dof:5});
  f.ok('rel.equalAngle',a,b,c,d);expectDefinition(f,{dof:4});
  f.ok('dim.setAngle',c,d,Math.PI/3);expectDefinition(f,{dof:3});near(pairCosine(f,a,b),.5);
  f.ok('dim.removeAngle',c,d);expectDefinition(f,{dof:4});
  const remove=f.api.snapshot().angleEqualities[0].terms[0].remove;f.ok(remove.action,...remove.args);
  expectDefinition(f,{dof:5});
});
test('[重构/等角规范类] 三对角的链式、星式生成及后续任一端驱动等价',()=>{
  const run=chain=>{
    const f=fixture(), lines=star(f,positions), pairs=[[lines[0],lines[1]],[lines[2],lines[3]],[lines[4],lines[5]]];
    for(let i=1;i<3;i++) f.ok('rel.equalAngle',...pairs[chain?i-1:0],...pairs[i]);
    const groups=JSON.parse(f.ok('file.save')).equalAngles;
    f.ok('dim.setAngle',...pairs[2],Math.PI/3);
    for(const [a,b] of pairs)near(pairCosine(f,a,b),.5);
    const saved=f.ok('file.save');f.ok('file.open',saved);assert.equal(f.ok('file.save'),saved);
    return {groups,definition:facts(f),equations:f.ok('model.constraints')};
  };
  assert.deepEqual(run(true),run(false));
});
test('[多角等角/四角] 一次提交与反序、兼容链式生成的规范式一致',()=>{
  const run=mode=>{
    const f=fixture(), lines=star(f,[...positions,[4,5,2],[2,6,3]]);
    const pairs=Array.from({length:4},(_,i)=>lines.slice(2*i,2*i+2));
    const A=f.api.agent, before=A.inspect(), saved=f.ok('file.save');
    if(mode==='chain') for(let i=1;i<pairs.length;i++) f.ok('rel.equalAngle',...pairs[i-1],...pairs[i]);
    else {
      const input=mode==='reverse'?[...pairs].reverse().map(pair=>[...pair].reverse()):pairs;
      const steps=[{action:'rel.equalAngles',args:[input]}];
      assert.equal(A.describe({actions:['rel.equalAngles']}).actions['rel.equalAngles'].inputs[0].type,'BoneAngles');
      assert.equal(A.preview(steps).data.steps[0].data.terms.length,4);
      assert.equal(f.ok('file.save'),saved);
      assert.ok(A.apply(steps,{ifRevision:before.revision}).ok);
      f.ok('history.undo');assert.equal(f.ok('file.save'),saved);
      f.ok('history.redo');
    }
    const form=f.ok('model.normalForm');
    expectDefinition(f,{dof:10});
    f.ok('dim.setAngle',...pairs[3],Math.PI/3);
    for(const pair of pairs) near(pairCosine(f,...pair),.5);
    const document=f.ok('file.save');f.ok('file.open',document);
    assert.equal(f.ok('file.save'),document);
    f.ok('rel.detachAngle',...pairs[1]);
    assert.equal(f.api.snapshot().angleEqualities[0].terms.length,3);
    return form;
  };
  assert.deepEqual(run('group'),run('reverse'));
  assert.deepEqual(run('group'),run('chain'));
});
test('[多角等角/共享骨线] 合并已有组，标定一个角并原子拒绝冲突',()=>{
  const f=fixture(), [a,b,c,d,e]=star(f,positions.slice(0,5));
  const pairs=[[a,b],[a,c],[a,d],[a,e]];
  f.ok('rel.equalAngle',...pairs[0],...pairs[1]);
  f.ok('dim.setAngle',...pairs[2],Math.PI/3);
  f.ok('dim.setAngle',...pairs[3],Math.PI/2);
  const rejected=f.reject('E-CONFLICT','rel.equalAngles',pairs);
  assert.ok(rejected.params.constraints.some(c=>c.kind==='equalAngle' && c.terms.length===4));
  f.ok('dim.removeAngle',...pairs[3]);
  const result=f.ok('rel.equalAngles',[...pairs.slice(1),[c,a]]);
  assert.equal(result.terms.length,3,'reversed duplicate is not an independent angle');
  assert.equal(f.api.snapshot().angleEqualities[0].terms.length,4);
  for(const pair of pairs) near(pairCosine(f,...pair),.5);
  f.reject('E-PRECOND','rel.equalAngles',[[a,b],[b,a]]);
  f.reject('E-PRECOND','rel.equalAngles',[[a,b],[a,c,d]]);
});
test('[等角基准/跨母] 折角、兄弟角和远端角按同一基准求解；留住未关联支路',()=>{
  const f=fixture(), [a,c,e]=star(f,[[4,0,0],[0,5,0],[0,0,8]]), unrelated=geometry(f.api).point(3).position;
  const b=[a[1],f.ok('draw.extend',a[1],[2,2,2*Math.SQRT2])];
  const d=[c[1],f.ok('draw.extend',c[1],[0,6,3])];
  const reference=[b,a], pairs=[[a,c],[b,d],reference], value=angle(f,...reference);
  near(value,Math.PI/3);
  const base=f.ok('file.save'), A=f.api.agent, before=A.inspect();
  const steps=[{action:'rel.equalAngles',args:[pairs,reference]}];
  const preview=A.preview(steps);assert.ok(preview.ok,JSON.stringify(preview));
  near(preview.data.steps[0].data.reference.value,value);
  assert.equal(f.ok('file.save'),base);
  const applied=A.apply(steps,{ifRevision:before.revision});assert.ok(applied.ok,JSON.stringify(applied));
  for(const pair of pairs) near(angle(f,...pair),value);
  assert.deepEqual(geometry(f.api).point(3).position,unrelated);
  const form=f.ok('model.normalForm'), saved=f.ok('file.save');
  assert.equal(JSON.parse(saved).pairs,undefined);
  assert.ok(JSON.parse(saved).nodes.slice(1).every(n=>n.a.kind==='free' && n.b.kind==='free'));
  f.ok('history.undo');assert.equal(f.ok('file.save'),base);
  f.ok('rel.equalAngles',pairs.toReversed().map(pair=>pair.toReversed()),[a,b]);
  assert.deepEqual(f.ok('model.normalForm'),form);
  f.ok('file.open',saved);for(const pair of pairs) near(angle(f,...pair),value);
  f.ok('dim.setAngle',a,c,1.3);for(const pair of pairs) near(angle(f,...pair),1.3);
});
test('[等角基准/扩组] 已标注角度接管可动基准；不同硬尺寸仍原子回滚',()=>{
  const f=fixture(), [a,b,c,d,e]=star(f,[[4,0,0],[3,2,0],[0,1,3],[0,0,5],[1,-1,2]]);
  const ref=[a,b], value=angle(f,...ref), pairs=[ref,[a,c],[a,d],[a,e]];
  f.ok('rel.equalAngles',pairs.slice(1,3),pairs[1]);
  f.ok('dim.setAngle',...pairs[1],Math.PI/2);
  f.reject('E-PRECOND','rel.equalAngles',pairs,[c,d]);
  const original=f.ok('file.save');
  f.ok('dim.setAngle',...ref,value);
  const locked=f.ok('file.save');
  const rejected=f.reject('E-CONFLICT','rel.equalAngles',pairs,ref);
  near(rejected.params.reference.before,value);
  assert.ok(rejected.params.constraints.some(c=>c.kind==='equalAngle' && c.terms.length===4));
  assert.equal(f.ok('file.save'),locked);
  f.ok('history.undo');assert.equal(f.ok('file.save'),original);
  const r=f.ok('rel.equalAngles',pairs,ref);
  near(r.reference.before,value);near(r.reference.value,Math.PI/2);
  for(const pair of pairs) near(angle(f,...pair),Math.PI/2);
  geometry(f.api);
});
test('[等角基准/闭链端距] 固定端距解出的公共角传播到带自由半径的成员',()=>{
  const f=fixture(), [a,b,d,e]=star(f,[[3,0,0],[0,4,0],[3,0,4],[2,2,4]]);
  const c=[a[1],f.ok('draw.extend',a[1],[3,0,2])];
  f.ok('dim.setLength',c,2);
  f.ok('rel.perpendicular',a,c);f.ok('rel.perpendicular',b,c);
  f.ok('dim.setDistance',b[1],c[1],Math.sqrt(29));
  const ref=[a,d], pairs=[[a,b],ref,[b,e]];
  f.ok('dim.remove',e,'r');
  const r=f.ok('rel.equalAngles',pairs,ref);
  near(r.reference.before,Math.acos(.6));near(r.reference.value,Math.PI/2);
  for(const pair of pairs) near(pairCosine(f,...pair),0);
  for(const [u,v] of [[a,c],[b,c]]) near(pairCosine(f,u,v),0);
  geometry(f.api);
});
test('[等角基准/四射线闭合] 第六项改变共同角，不锁长度；撤销、删项与重开一致',()=>{
  const positions=[[19.883,-11.654,64.696],[56.466,-5.675,-25.672],[-38.349,-30.205,-22.294],[-5.279,53.666,17.646]];
  for(const order of [[0,1,2,3,4,5],[5,4,3,2,1,0]]) {
    const f=fixture(),[a,b,c,d]=star(f,positions,{lengths:false});
    const all=[[a,b],[a,c],[a,d],[b,c],[b,d],[c,d]], pairs=order.map(i=>all[i]);
    const ref=pairs[0].toReversed();
    // Seed the first two pairs, then extend by one member; labels and
    // previously accepted equations must survive every transaction.
    for(const [index,pair] of pairs.slice(1,-1).entries()) {
      const r=f.ok('rel.equalAngles',[ref,pair],ref);
      if(index===0 || r.reference.before<=2*Math.PI/3) near(r.reference.value,r.reference.before);
      else near(r.reference.value,2*Math.PI/3);
    }
    const base=f.ok('file.save'), before=angle(f,...ref), A=f.api.agent;
    const revision=A.inspect().revision, steps=[{action:'rel.equalAngles',args:[[ref,pairs.at(-1)],ref]}];
    const preview=A.preview(steps);assert.ok(preview.ok,JSON.stringify(preview));
    assert.equal(f.ok('file.save'),base);
    const result=A.apply(steps,{ifRevision:revision});assert.ok(result.ok,JSON.stringify(result));
    assert.deepEqual(result.data.steps[0].data,preview.data.steps[0].data);
    const receipt=result.data.steps[0].data.reference;
    near(receipt.before,before);assert.ok(Math.abs(receipt.value-before)>1e-3);
    near(receipt.value,Math.acos(-1/3));
    for(const pair of all) near(pairCosine(f,...pair),-1/3);
    const saved=f.ok('file.save'), doc=JSON.parse(saved);
    assert.equal(doc.pairs,undefined);
    assert.ok(doc.nodes.slice(1).every(n=>[n.r,n.a,n.b].every(slot=>slot.kind==='free')));
    expectDefinition(f,{dof:4});assert.ok(f.api.snapshot().points.slice(1).every(p=>!p.fixed));
    f.ok('history.undo');assert.equal(f.ok('file.save'),base);
    f.ok('history.redo');assert.equal(f.ok('file.save'),saved);
    f.ok('file.open',saved);expectDefinition(f,{dof:4});geometry(f.api);
    for(const [i,line] of [a,b,c,d].entries()) f.ok('dim.setLength',line,norm(positions[i]));
    expectDefinition(f,{dof:0});assert.ok(f.api.snapshot().points.slice(1).every(p=>p.fixed));
    f.ok('rel.detachAngle',...pairs.at(-1));
    expectDefinition(f,{dof:1});geometry(f.api);
  }
});
test('[等长基准/扩组] 保留当前组长，有硬尺寸时让步；硬冲突不改模型',()=>{
  const f=fixture(),[a,b,c,d,e]=star(f,[[2,0,0],[0,3,0],[0,0,4],[5,0,0],[0,6,0]],{lengths:false});
  const size=line=>f.api.snapshot().points.find(p=>JSON.stringify(p.ref)===JSON.stringify(line[1])).params.r.value;
  f.ok('rel.equalLength',a,b);const before=size(a);
  f.ok('rel.equalLength',a,c);for(const line of [a,b,c]) near(size(line),before);
  f.ok('dim.setLength',d,5);f.ok('rel.equalLength',a,d);
  for(const line of [a,b,c,d]) near(size(line),5);
  f.ok('dim.setLength',e,6);const baseline=f.ok('file.save');
  f.reject('E-CONFLICT','rel.equalLength',a,e);assert.equal(f.ok('file.save'),baseline);geometry(f.api);
});
test('[等长基准/闭合端距] 共长由两条硬方程推出，不加长度标注',()=>{
  const f=fixture(),[a,b,c]=star(f,[[3,0,0],[0,4,0],[0,0,6]],{lengths:false});
  f.ok('rel.perpendicular',a,b); f.ok('dim.setDistance',a[1],b[1],5);
  f.ok('rel.equalLength',a,c);
  const base=f.ok('file.save'); f.ok('rel.equalLength',a,b);
  const saved=f.ok('file.save');assert.ok(JSON.parse(saved).nodes.slice(1).every(n=>n.r.kind==='free'));
  for(const line of [a,b,c]) near(f.api.snapshot().points.find(p=>JSON.stringify(p.ref)===JSON.stringify(line[1])).params.r.value,5/Math.sqrt(2));
  assert.equal(f.ok('model.definition').lengthDof,0);geometry(f.api);
  f.ok('history.undo');assert.equal(f.ok('file.save'),base);
  f.ok('file.open',saved);geometry(f.api);
});
test('[等角基准/相交角组] 合并两个旧组由明确基准决定，两种输入次序共用规范式',()=>{
  const f=fixture(), [a,b,c,d,e]=star(f,[[3,0,0],[1,0,2],[-2,0,2],[0,4,0],[-2,3,-4]]);
  const pairs=[[a,b],[a,c],[a,d],[a,e]];
  f.ok('rel.equalAngles',pairs.slice(0,2),pairs[0]);
  f.ok('rel.equalAngles',pairs.slice(2),pairs[2]);
  const base=f.ok('file.save');
  const apply=(i,j)=>{
    f.ok('rel.equalAngles',[pairs[i],pairs[j]],pairs[j]);
    for(const pair of pairs) near(pairCosine(f,...pair),j===2?0:1/Math.sqrt(5));
    return f.ok('model.normalForm');
  };
  const first=apply(0,2);
  f.ok('history.undo');assert.equal(f.ok('file.save'),base);
  assert.deepEqual(apply(2,0),first);
});
test('[等角基准/极角] 对齐到 0° 或 180°，不把自由组误写成平行锁',()=>{
  for(const sign of [1,-1]) {
    const f=fixture(),[a,b,c,d]=star(f,[[2,0,0],[0,3,0],[0,0,4],[5*sign,0,0]]);
    const pairs=[[a,b],[a,c],[a,d]], ref=pairs[2];
    const r=f.ok('rel.equalAngles',pairs,ref);
    near(r.reference.value,sign===1?0:Math.PI);
    for(const pair of pairs) near(pairCosine(f,...pair),sign);
    const saved=f.ok('file.save');assert.equal(JSON.parse(saved).pairs,undefined);
    f.ok('file.open',saved);
    f.ok('dim.setAngle',...pairs[0],Math.PI/2);
    for(const pair of pairs) near(pairCosine(f,...pair),0);
    geometry(f.api);
  }
});
test('[等角基准/径向耦合] 可变半径的当前角，不得被报告成永久定值',()=>{
  const f=fixture(),[a,b,c]=star(f,[[3,0,0],[0,4,0],[2,0,2*Math.sqrt(3)]],{lengths:false});
  f.ok('dim.setLength',a,3);f.ok('dim.setDistance',a[1],b[1],5);
  const pairs=[[a,b],[a,c]], baseline=f.ok('file.save');
  // At 60°, a radius (3+sqrt(73))/2 satisfies distance 5; the current radius 4 does not.
  const blocked=f.reject('E-SOLVE','rel.equalAngles',pairs,pairs[1]);
  assert.equal(blocked.params.reason,'coupled-length-angle-block');
  near(blocked.params.reference.before,Math.PI/3);
  assert.equal(f.ok('file.save'),baseline);
});
test('[重构/折角等角] 母子内角与两射线夹角用有符号余弦联动',()=>{
  const f=fixture(),[a,c,d]=star(f,positions.slice(0,3));
  const tip=f.ok('draw.extend',a[1],[4,2,3]), b=[a[1],tip];f.ok('dim.setLength',b,norm([1,2,2]));
  f.ok('rel.equalAngle',a,b,c,d);f.ok('dim.setAngle',a,b,Math.PI/3);
  near(angle(f,a,b),Math.PI/3);near(pairCosine(f,c,d),.5);
  near(pairCosine(f,a,b),-.5,'fold label supplements the direction dot product');
});
test('[重构/等角冲突] 不相等的已定两角不得被等角命令偷偷改写',()=>{
  const f=fixture(),[a,b,c,d]=star(f,positions.slice(0,4));
  f.ok('dim.setAngle',a,b,Math.PI/3);f.ok('dim.setAngle',c,d,Math.PI/2);
  const r=f.reject('E-CONFLICT','rel.equalAngle',a,b,c,d);
  assert.ok(r.params.constraints.some(c=>c.kind==='equalAngle'));
});
test('[重构/新关系格式] 错误距离、悬空等角、非法符号不得进入内核',()=>{
  const f=fixture();star(f,positions.slice(0,4));const doc=JSON.parse(f.ok('file.save'));
  for(const patch of [
    {distances:[{points:[1,99],value:3}]},
    {distances:[{points:[1,2],value:-1}]},
    {equalAngles:[{terms:[{lines:[1,2],sign:0},{lines:[3,4],sign:1}]}]},
    {equalAngles:[{terms:[{lines:[1,99],sign:1}]}]},
  ]) f.reject('E-FORMAT','file.open',{...doc,...patch});
});

test('[重构/距离冗余] 两臂定长和夹角已定后再加相容距离，报告冗余但保持相对全约束',()=>{
  const f=fixture(),[a,b]=star(f,[[3,0,0],[0,4,0]]);
  f.ok('dim.setAngle',a,b,Math.PI/2);f.ok('dim.setSibDist',a[1],b[1],5);
  expectDefinition(f,{dof:0,over:true});
  const relation=f.ok('model.definition').redundant;
  assert.ok(relation.some(r=>r.reason==='distance-implied-by-lengths-and-angle'));
  f.ok('dim.removeAngle',a,b);expectDefinition(f,{dof:0});
});
test('[重构/等角冗余] 两个独立角已给相同尺寸时，等角关系是冗余，不增加锁定量',()=>{
  const f=fixture(),[a,b,c,d]=star(f,positions.slice(0,4));
  f.ok('dim.setAngle',a,b,Math.PI/3);f.ok('dim.setAngle',c,d,Math.PI/3);
  f.ok('rel.equalAngle',a,b,c,d);expectDefinition(f,{dof:3,over:true});
  f.ok('dim.removeAngle',c,d);expectDefinition(f,{dof:3});
});
test('[重构/距离自由臂] 等距关系不能把未定臂长偷偷当作固定值',()=>{
  const f=fixture(),[a,b]=star(f,[[3,0,0],[0,4,0]],{lengths:false});
  f.ok('dim.setSibDist',a[1],b[1],5);
  const d=f.ok('model.definition');assert.notEqual(d.mobility,'full');assert.equal(d.redundant.length,0);
  const saved=f.ok('file.save'), s=f.api.snapshot();
  const result=f.api.run('edit.move',[a[1]],[6,0,0],{scope:'follow'});
  if(result.ok) geometry(f.api);
  else { assert.equal(result.code,'E-SOLVE');assert.deepEqual(f.api.snapshot(),s);assert.equal(f.ok('file.save'),saved); }
});

test('[边界/径向耦合] 合并角目标不能吞掉距离对自由臂长的剩余方程',()=>{
  for(const equal of [false,true]) {
    const f=fixture(),[a,b]=star(f,[[3,0,0],[0,4,0]],{lengths:false});
    f.ok('dim.setAngle',a,b,Math.PI/2);
    if(equal) f.ok('rel.equalLength',a,b);
    const {point}=geometry(f.api), distance=norm(point(1).position.map((v,i)=>v-point(2).position[i]));
    f.ok('dim.setSibDist',a[1],b[1],distance);
    const d=f.ok('model.definition');
    expectDefinition(f,{dof:equal?0:1});
    const {lengths}=geometry(f.api);
    near(lengths.get(1)**2+lengths.get(2)**2,distance**2,'right-angle radial identity');
    if(equal) near(lengths.get(1),distance/Math.sqrt(2),'equal-leg scale');
  }
});

for(const file of ['relative-tetrahedron','rigid-direction-wheel']) test(`[实模/${file}] 用户模型副本按相对结构判定，不把整体转动计为形变`,()=>{
  const f=fixture(),doc=JSON.parse(readFileSync(new URL(`./fixtures/${file}.json`,import.meta.url),'utf8'));
  f.ok('file.open',doc);expectDefinition(f,{dof:0});
  assert.ok(f.api.snapshot().points.slice(1).every(p=>p.fixed));
  const saved=f.ok('file.save');f.ok('file.open',saved);expectDefinition(f,{dof:0});
});

test('[边界/自由极角] 自由等角的临时同轴不改变关系族的四个内部自由量',()=>{
  const f=fixture(),[a,b,c,d]=star(f,[[3,0,0],[6,0,0],[0,4,0],[0,2,0]]);
  f.ok('rel.equalAngle',a,b,c,d);
  const state=f.ok('model.definition');
  assert.equal(state.dof,4,'a symbolic equal-angle target must not be collapsed at its displayed zero value');
  assert.notEqual(state.mobility,'full');
  f.ok('dim.setAngle',a,b,Math.PI/3);expectDefinition(f,{dof:3});
});

test('[agent/inspect] returns protocol capabilities and structural facts',()=>{
  const f=fixture(), info=f.api.agent.inspect({detail:'full'});
  assert.equal(info.protocol,'Poge3D.agent/2');
  assert.equal(info.phase,'observe');
  assert.ok(Number.isInteger(info.revision));
  assert.equal(info.state.definition.scope,'relative-structure');
  assert.equal(info.state.constraints.length,0);
  assert.equal(info.capabilities['model.diagnostics'].type,'query');
});
test('[agent/preview-apply] isolates plans and commits one undo point',()=>{
  const f=fixture(), steps=[
    {action:'draw.start',args:[[3,0,0]]},
    {action:'draw.extend',args:[{$from:'last'},[3,2,0]]},
    {action:'dim.setLength',args:[[{$from:0},{$from:1}],2]}
  ];
  const before=f.api.snapshot();
  const plan=f.api.agent.preview(steps,{detail:'full'});
  assert.equal(plan.ok,true,JSON.stringify(plan));
  assert.equal(plan.data.protocol,'Poge3D.agent/2');
  assert.equal(plan.data.phase,'preview');
  assert.equal(plan.data.diagnostics.source,'isolated-sandbox');
  assert.equal(plan.data.steps[1].data.path.join('/'),'A1/B1');
  assert.deepEqual(f.api.snapshot(),before,'preview must not change the live model');
  const revision=f.api.agent.inspect().revision;
  const committed=f.api.agent.apply(steps,{ifRevision:revision,detail:'full'});
  assert.equal(committed.ok,true,JSON.stringify(committed));
  assert.equal(committed.data.phase,'commit');
  assert.equal(committed.data.revision,revision+1);
  assert.equal(committed.data.snapshot.history.undo,1,'batch is one undo point');
  assert.equal(f.api.snapshot().points.length,3);
  f.ok('history.undo');
  assert.equal(f.api.snapshot().points.length,0,'one undo removes the whole batch');
});
test('[agent/atomic-feedback] failed batches and stale revisions are explicit',()=>{
  const f=fixture(), bad=[
    {action:'draw.start',args:[[3,0,0]]},
    {action:'draw.extend',args:[{$from:'last'},[3,0,0]]}
  ];
  const revision=f.api.agent.inspect().revision;
  const before=f.api.snapshot(), result=f.api.agent.apply(bad,{ifRevision:revision});
  assert.equal(result.ok,false);
  assert.equal(result.code,'E-RANGE');
  assert.equal(result.params.failedAt,1);
  assert.deepEqual(f.api.snapshot(),before,'failed batch must be atomic');
  const stale=f.api.agent.apply([], {ifRevision:7});
  assert.equal(stale.ok,false); assert.equal(stale.code,'E-STALE');
  assert.equal(stale.params.expected,revision);
  assert.equal(stale.data.protocol,'Poge3D.agent/2');
  assert.equal(stale.data.diagnostics.source,'live');
  assert.equal(stale.data.retry,'observe');
  const malformed=f.api.agent.preview(null,{detail:'full'});
  assert.equal(malformed.ok,false); assert.equal(malformed.code,'E-PRECOND');
  assert.equal(malformed.data.snapshot.points.length,0);
  assert.equal(malformed.data.diagnostics.source,'live');
});

test('[agent/failure-feedback] failed plans return isolated facts for recovery',()=>{
  const f=fixture(), bad=[
    {action:'draw.start',args:[[3,0,0]]},
    {action:'draw.extend',args:[{$from:'last'},[3,0,0]]}
  ];
  const result=f.api.agent.preview(bad,{detail:'full'});
  assert.equal(result.ok,false);
  assert.equal(result.data.protocol,'Poge3D.agent/2');
  assert.equal(result.data.phase,'preview');
  assert.equal(result.data.diagnostics.source,'isolated-sandbox');
  assert.equal(result.data.steps.length,2);
  assert.equal(result.data.steps[1].code,'E-RANGE');
  assert.equal(result.data.snapshot.points.length,2,'feedback includes the last valid isolated state');
  assert.match(result.data.document, /"nodes"/);
});
