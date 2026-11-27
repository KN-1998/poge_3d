// Independent acceptance contracts. No expected value is derived from the DUT.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fixture, O, near, star, facts, expectDefinition, pairCosine, geometry, norm } from './test-support.mjs';

export const cases=[];
const contract=(id,name,check)=>cases.push({id,name,check});
const at=(f,a,b)=>f.ok('dim.angleInfo',a,b).value;
const positions=[[3,0,0],[0,4,0],[0,0,5]];

contract('empty','空模型不伪装成完整结构',make=>{
  const f=make(); assert.equal(f.ok('model.definition').state,'empty');
  assert.equal(f.api.snapshot().points.length,0);
});
contract('rod','单杆只剩尺度；定长后相对完全，不要求世界方向固定',make=>{
  const f=make(), [a]=star(f,[[3,0,0]],{lengths:false});
  expectDefinition(f,{dof:1}); f.ok('dim.setLength',a,3);
  expectDefinition(f,{dof:0});
  assert.equal(f.ok('model.definition').placement.mobility,'under');
  assert.equal(f.api.snapshot().points[1].fixed,true,'complete bone must be black');
});
contract('relative-unique','定长单杆的相对结构唯一，不是未知或世界多解',make=>{
  const f=make(); star(f,[[3,0,0]]); expectDefinition(f,{dof:0,unique:true});
});
contract('pose-not-constraint','同一形状不同约束集：不能读取当前坐标猜完全度',make=>{
  for(const ps of [[[3,0,0],[0,4,0]],[[3,0,0],[4,0,0]]]) {
    const f=make(), [a,b]=star(f,ps); expectDefinition(f,{dof:1});
    f.ok('dim.setAngle',a,b,Math.PI/2); expectDefinition(f,{dof:0});
  }
});
contract('sas','三角形两边及夹角固定；肌线只是显示第三边',make=>{
  const f=make(), [a,b]=star(f,[[3,0,0],[0,4,0]]);
  f.ok('rel.perpendicular',a,b); expectDefinition(f,{dof:0});
  f.ok('muscle.add',a[1],b[1]); near(f.api.snapshot().muscles[0].length,5,'3-4-5 triangle');
  expectDefinition(f,{dof:0});
});
contract('hinge','空间三杆链固定长度和相邻夹角后仍可扭转；固定零位角才完整',make=>{
  const f=make(), a=f.ok('draw.start',[3,0,0]), b=f.ok('draw.extend',a,[3,4,0]);
  const c=f.ok('draw.extend',b,[3,4,5]), lines=[[O,a],[a,b],[b,c]];
  lines.forEach((line,i)=>f.ok('dim.setLength',line,[3,4,5][i]));
  f.ok('rel.perpendicular',lines[0],lines[1]); f.ok('rel.perpendicular',lines[1],lines[2]);
  expectDefinition(f,{dof:1}); f.ok('dim.setDihedral',lines[2],f.api.snapshot().points[3].params.b.value);
  expectDefinition(f,{dof:0});
});
contract('muscle-inert','增删肌线不能改变算式、活动量或骨架坐标',make=>{
  const f=make(), [a,b,c]=star(f,positions), before=facts(f), doc=JSON.parse(f.ok('file.save'));
  const points=f.api.snapshot().points;
  for(const [x,y] of [[a,b],[b,c],[c,a]]) f.ok('muscle.add',x[1],y[1]);
  assert.equal(f.ok('model.graph').cycleRank,3);
  assert.deepEqual(facts(f),before);
  assert.deepEqual(JSON.parse(f.ok('file.save')).nodes,doc.nodes);
  assert.deepEqual(f.api.snapshot().points,points);
  f.ok('muscle.remove',a[1],b[1]); assert.deepEqual(facts(f),before);
});
contract('muscle-not-rigid','肌线围出三角形不能代替骨线约束',make=>{
  const f=make(), [a,b,c]=star(f,positions);
  for(const [x,y] of [[a,b],[b,c],[c,a]]) f.ok('muscle.add',x[1],y[1]);
  expectDefinition(f,{dof:3});
});
contract('equivalent-angle','90°与垂直共用算式；交换点击顺序不改变后续编辑',make=>{
  const execute=(numeric,reverse)=>{
    const f=make(), [a,b]=star(f,[[3,0,0],[0,4,0]]), args=reverse?[b,a]:[a,b];
    if(numeric) f.ok('dim.setAngle',...args,Math.PI/2); else f.ok('rel.perpendicular',...args);
    const eq=f.ok('model.diagnostics').equations;
    f.ok('dim.setLength',b,6); near(pairCosine(f,a,b),0);
    return {eq,model:JSON.parse(f.ok('file.save')),definition:facts(f)};
  };
  const base=execute(true,false);
  for(const args of [[false,false],[true,true],[false,true]]) assert.deepEqual(execute(...args),base);
});
contract('identifier-invariant','内部编号改变不改变算式的几何含义和完全度',make=>{
  const f=make(), [a,b]=star(f,[[3,0,0],[0,4,0]]); f.ok('rel.perpendicular',a,b);
  const before=facts(f), doc=JSON.parse(f.ok('file.save'));
  const rename=id=>id===0?0:id*3;
  for(const n of doc.nodes) { n.id=rename(n.id); if(n.parent!==null) n.parent=rename(n.parent); }
  doc.nextId=10; for(const p of doc.pairs??[]) p.lines=p.lines.map(rename);
  f.ok('file.open',doc); assert.deepEqual(facts(f),before); near(pairCosine(f,a,b),0);
});
contract('idempotence','重复提交关系幂等，不增历史、不增冗余',make=>{
  const f=make(), [a,b]=star(f,[[3,0,0],[0,4,0]]);
  f.ok('rel.perpendicular',a,b); const saved=f.ok('file.save'), history=f.api.snapshot().history;
  for(const [name,...args] of [['rel.perpendicular',b,a],['dim.setAngle',a,b,Math.PI/2]]) {
    f.ok(name,...args); assert.equal(f.ok('file.save'),saved); assert.deepEqual(f.api.snapshot().history,history);
    expectDefinition(f,{dof:0});
  }
});
contract('redundant-under','传递闭关系冗余与自由尺度不完全必须同时报告',make=>{
  const f=make(), [a,b,c]=star(f,positions,{lengths:false});
  f.ok('rel.equalLength',a,b); f.ok('rel.equalLength',b,c);
  f.ok('rel.parallel',a,b,'same'); f.ok('rel.parallel',b,c,'same');
  expectDefinition(f,{dof:1});
  f.ok('rel.parallel',a,c,'same'); expectDefinition(f,{dof:1,over:true});
  f.ok('dim.removeAngle',a,c); expectDefinition(f,{dof:1});
});
contract('contradiction','矛盾请求原子回滚；不得污染下一次有效操作',make=>{
  const f=make(), [a,b]=star(f,[[3,0,0],[0,4,0]]);
  f.ok('rel.perpendicular',a,b);
  const rejected=f.reject('E-CONFLICT','rel.parallel',a,b,'same');
  assert.ok(rejected.params && Object.keys(rejected.params).length,'conflict needs details');
  f.ok('dim.setLength',b,7); expectDefinition(f,{dof:0}); near(pairCosine(f,a,b),0);
});
contract('history','删除、撤销、重做、保存打开必须重算当前算式',make=>{
  const f=make(), [a,b]=star(f,[[3,0,0],[0,4,0]]);
  f.ok('rel.perpendicular',a,b); expectDefinition(f,{dof:0});
  f.ok('dim.removeAngle',a,b); expectDefinition(f,{dof:1});
  f.ok('history.undo'); expectDefinition(f,{dof:0});
  f.ok('history.redo'); expectDefinition(f,{dof:1});
  f.ok('dim.setAngle',a,b,Math.PI/3); expectDefinition(f,{dof:0});
  const doc=f.ok('file.save'), before=facts(f); f.ok('file.new'); f.ok('file.open',doc);
  assert.deepEqual(facts(f),before); near(pairCosine(f,a,b),.5);
});
contract('preview','预览只读；其判定必须和实际提交一致',make=>{
  const f=make(), [a,b]=star(f,[[3,0,0],[0,4,0]]);
  const before=f.api.snapshot(), saved=f.ok('file.save');
  const preview=f.ok('model.preview','dim.setAngle',a,b,Math.PI/3);
  assert.deepEqual(f.api.snapshot(),before); assert.equal(f.ok('file.save'),saved);
  f.ok('dim.setAngle',a,b,Math.PI/3);
  assert.deepEqual(preview.definition,f.ok('model.definition')); near(pairCosine(f,a,b),.5);
});
contract('display-inert','镜头、显示、标签不改变完全度和方程',make=>{
  const f=make(), [a,b]=star(f,[[3,0,0],[0,4,0]]);
  f.ok('rel.perpendicular',a,b); const before=facts(f), eq=f.ok('model.diagnostics').equations;
  f.ok('view.orbit',{dyaw:.6,dpitch:.3}); f.ok('view.zoom',1.7,[240,180]);
  f.ok('display.zeroLine',false); f.ok('select.set',{t:'point',ref:a[1]}); f.ok('label.rename',a[1],'???');
  assert.deepEqual(facts(f),before); assert.deepEqual(f.ok('model.diagnostics').equations,eq);
});
contract('minimal-move','已满足的新关系不牵动任何点；无关支架不被顺带移动',make=>{
  const f=make(), [a,b,c]=star(f,positions), points=f.api.snapshot().points.map(p=>p.position);
  f.ok('rel.perpendicular',a,b);
  f.api.snapshot().points.forEach((p,i)=>p.position.forEach((v,j)=>near(v,points[i][j])));
  const cBefore=f.api.snapshot().points[3].position;
  f.ok('dim.setAngle',a,b,Math.PI/3);
  f.api.snapshot().points[3].position.forEach((v,i)=>near(v,cBefore[i],'unrelated support'));
});
contract('joint-geometry','联动拖点后实际坐标必须满足全部长度和夹角',make=>{
  const f=make(), [a,b]=star(f,[[3,0,0],[0,4,0]]);
  f.ok('rel.perpendicular',a,b); f.ok('edit.move',[b[1]],[1,4,2]);
  near(pairCosine(f,a,b),0); expectDefinition(f,{dof:0}); geometry(f.api);
});

// Analytic families, not a list of privileged solver branches. For n unit rays
// in 3D a nondegenerate open path fixes n-1 independent pair angles and leaves
// n-2 internal angles; a nondegenerate cycle fixes n and leaves n-3.
for(const n of [4,6,9]) contract(`cycle-${n}`,`闭角环${n}臂：应有${n-3}个内部活动量，不得待判`,make=>{
  const f=make(), lines=star(f,Array.from({length:n},(_,i)=>[1,i+1,(i+1)**2]));
  for(let i=0;i<n;i++) f.ok('dim.setAngle',lines[i],lines[(i+1)%n],at(f,lines[i],lines[(i+1)%n]));
  expectDefinition(f,{dof:n-3});
});
for(const n of [2,3,5]) contract(`hinged-blocks-${n}`,`刚性角块${n}组共享一轴：仍有${n-1}个铰接活动量`,make=>{
  const ps=[[0,0,3]];
  for(let i=0;i<n;i++) {const a=.21+i*.37; ps.push([3*Math.cos(a),3*Math.sin(a),0],[-4*Math.sin(a),4*Math.cos(a),0]);}
  const f=make(), lines=star(f,ps);
  for(let i=0;i<n;i++) {
    const a=lines[1+2*i],b=lines[2+2*i];
    for(const [u,v] of [[lines[0],a],[lines[0],b],[a,b]]) f.ok('rel.perpendicular',u,v);
  }
  expectDefinition(f,{dof:n-1});
});
contract('complete-gram','四臂全部两两夹角固定后相对结构稳定；不用约束条数断言冗余',make=>{
  const f=make(), lines=star(f,[[1,0,0],[1,2,0],[1,1,3],[2,-1,1]]);
  for(let i=0;i<lines.length;i++) for(let j=i+1;j<lines.length;j++) f.ok('dim.setAngle',lines[i],lines[j],at(f,lines[i],lines[j]));
  const d=f.ok('model.definition'); assert.equal(d.mobility,'full'); assert.equal(d.dof,0);
});
contract('order-invariant','独立角式插入顺序不改变最终规范式和判定',make=>{
  const execute=edges=>{
    const f=make(), lines=star(f,positions);
    for(const [i,j] of edges) f.ok('rel.perpendicular',lines[i],lines[j]);
    expectDefinition(f,{dof:0});
    return {eq:f.ok('model.diagnostics').equations,definition:facts(f)};
  };
  assert.deepEqual(execute([[0,1],[0,2],[1,2]]),execute([[1,2],[0,2],[0,1]]));
});
contract('transform-invariant','整体旋转与合法名称变换不改变相对结构',make=>{
  const f=make(), [a,b]=star(f,[[3,0,0],[0,4,0]]); f.ok('rel.perpendicular',a,b);
  const before=facts(f), doc=JSON.parse(f.ok('file.save'));
  doc.seedFrame=[[0,1,0],[0,0,1],[1,0,0]];
  for(const n of doc.nodes) if(n.id) {n.name='A'+(3-n.id); n.label=n.name;}
  f.ok('file.open',doc); assert.deepEqual(facts(f),before); geometry(f.api);
});

// This action already exists in the documented API. No muscle dimension or
// invented unsupported call is substituted: the sibling distance must compile
// into the same two-bone relationship required by the user's law 2.
contract('sss-capability','三角形SSS：同母两点距离必须编译成骨线关系式',make=>{
  const f=make(), [a,b]=star(f,[[3,0,0],[0,4,0]]);
  f.ok('muscle.add',a[1],b[1]); f.ok('dim.setSibDist',a[1],b[1],5);
  expectDefinition(f,{dof:0}); near(pairCosine(f,a,b),0);
  f.ok('dim.setLength',a,6); near(pairCosine(f,a,b),27/48,'distance equation must survive length edits');
  near(f.api.snapshot().muscles[0].length,5,'distance stays 5, not a frozen 90-degree angle');
});
contract('equal-angle-capability','等角必须是联动方程，不能只存两个当前角值',make=>{
  const f=make(), lines=star(f,[[3,0,0],[0,4,0],[1,0,3],[1,4,1]]);
  f.ok('rel.equalAngle',lines[0],lines[1],lines[2],lines[3]);
  f.ok('dim.setAngle',lines[0],lines[1],Math.PI/3);
  near(pairCosine(f,lines[0],lines[1]),pairCosine(f,lines[2],lines[3]),'linked angle');
});

export function runCase(id,wrap) {
  const c=cases.find(c=>c.id===id); assert.ok(c,id);
  c.check(()=>fixture(wrap));
}

for(const angle of [Math.PI/3,Math.PI/2,2*Math.PI/3]) contract(`angle-block-${Math.round(angle*180/Math.PI)}`,`三臂角块${Math.round(angle*180/Math.PI)}°：共面边界不等于欠约束`,make=>{
  const f=make(), lines=star(f,positions);
  for(const [i,j] of [[0,1],[0,2],[1,2]]) f.ok('dim.setAngle',lines[i],lines[j],angle);
  expectDefinition(f,{dof:0});
  for(const [i,j] of [[0,1],[0,2],[1,2]]) near(pairCosine(f,lines[i],lines[j]),Math.cos(angle));
});
contract('artifact-in-sync','交付HTML必须包含当前内核，不能测试源码却交付旧文件',()=>{
  const html=readFileSync(new URL('../Poge3D.html',import.meta.url),'utf8').replace(/\r\n/g,'\n');
  for(const file of ['engine.js','ui.js','style.css']) {
    const source=readFileSync(new URL(file,import.meta.url),'utf8').replace(/\r\n/g,'\n').trim();
    assert.ok(html.includes(source),`delivered HTML has stale or different ${file}`);
  }
  assert.ok(!/<script[^>]+src\s*=/i.test(html),'single HTML must not require external scripts');
});

// Different generating trees for the SAME equality relation must compile to
// one group, not retain edge provenance as different constraint equations.
for(const n of [3,7]) contract(`equal-length-basis-${n}`,`${n}杆等长关系：链式与星式输入具有相同规范式和后续联动`,make=>{
  const execute=chain=>{
    const f=make(), ps=Array.from({length:n},(_,i)=>[1,i+1,(i+1)**2]), lines=star(f,ps,{lengths:false});
    f.ok('dim.setLength',lines[0],norm(ps[0]));
    for(let i=1;i<n;i++) f.ok('rel.equalLength',lines[chain?i-1:0],lines[i]);
    expectDefinition(f,{dof:2*n-3});
    const canonical=JSON.parse(f.ok('file.save'));
    f.ok('dim.setLength',lines[0],2*norm(ps[0]));
    const linked=JSON.parse(f.ok('file.save'));
    f.ok('rel.detachLength',lines[1]); expectDefinition(f,{dof:2*n-2});
    return {canonical,linked,detached:JSON.parse(f.ok('file.save')),definition:facts(f)};
  };
  assert.deepEqual(execute(true),execute(false));
});
