// Run only on a NEW isolated page. The captured scene contains no session state.
const checks=[],errors=[];
const check=(ok,label)=>{if(!ok)throw Error(label);checks.push(label);};
page.on('pageerror',e=>errors.push(String(e)));page.setDefaultTimeout(4000);
await page.goto('file:///D:/poge3d/Poge3D.html',{waitUntil:'domcontentloaded'});
await page.waitForFunction(()=>!!window.Poge3D?.agent);
const run=async(name,...args)=>{const r=await page.evaluate(({name,args})=>Poge3D.run(name,...args),{name,args});if(!r.ok)throw Error(JSON.stringify(r));return r.data;};
const snap=()=>page.evaluate(()=>Poge3D.snapshot());
const tick=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
const O={path:[]},a={path:['A1']},b={path:['A1','B1']},c={path:['A2']};
await page.locator('#file').setInputFiles('D:/poge3d/web/fixtures/cross-parent-clock-hinge.json');
await page.waitForFunction(()=>Poge3D.snapshot().points.length===5);
check((await snap()).definition.dof===1,'captured scene reports a genuine internal hinge, not undetermined or full');
check((await page.locator('#definition').innerText()).startsWith('不完全约束'),'UI reports underconstraint');
const saved=await run('file.save');
const measured=[];
for(const angle of [Math.PI/3,2*Math.PI/3]) {
  const result=await page.evaluate(({angle,c,a,b})=>{
    const A=Poge3D.agent;A.describe({actions:['dim.setAngle']});const before=A.inspect();
    const steps=[{action:'dim.setAngle',args:[[{path:[]},c],[a,b],angle]}],preview=A.preview(steps);
    return {preview,apply:preview.ok?A.apply(steps,{ifRevision:before.revision}):null,after:A.inspect()};
  },{angle,c,a,b});
  check(result.preview.ok && result.apply.ok && result.after.state.definition.dof===0,'native angle transaction removes the internal freedom');
  const s=await snap(),p=r=>s.points.find(p=>JSON.stringify(p.ref)===JSON.stringify(r)).position;
  const v=p(c),w=p(b).map((x,i)=>x-p(a)[i]);
  const cosine=v.reduce((n,x,i)=>n+x*w[i],0)/(Math.hypot(...v)*Math.hypot(...w));
  check(Math.abs(cosine-Math.cos(angle))<1e-8,'Cartesian measurement verifies requested angle');
  measured.push(Math.hypot(...p(b).map((x,i)=>x-p(c)[i])));
  check(s.points.slice(1).every(p=>p.fixed),'relative full reaches all bone flags');
  await run('history.undo');check(await run('file.save')===saved && (await snap()).definition.dof===1,'undo restores the exact captured scene');
}
check(Math.abs(measured[0]-measured[1])>10,'two satisfying variants have different internal distances, disproving captured rigidity');
await run('rel.perpendicular',[O,c],[a,b]);await run('tool.set','select');
await run('view.orbit',{dyaw:.7,dpitch:.4});await run('view.fit');await tick();
check((await page.locator('#definition').innerText()).startsWith('全约束'),'UI reports full after the actual missing relation');
const s=await snap();
const screen=r=>{
  const p=s.points.find(p=>JSON.stringify(p.ref)===JSON.stringify(r));const v=p.position.map((x,i)=>x-s.view.center[i]);
  const d=a=>a.reduce((sum,x,i)=>sum+x*v[i],0);
  return [s.viewport[0]/2+d(s.view.frame[0])*s.view.scale,s.viewport[1]/2-d(s.view.frame[1])*s.view.scale];
};
const q=screen(O),r=screen(a),probe=q.map((v,i)=>(v+r[i])/2);
const black=await page.locator('#canvas').evaluate((canvas,p)=>{
  const k=canvas.width/canvas.getBoundingClientRect().width;
  const pixels=canvas.getContext('2d').getImageData(Math.round(p[0]*k)-3,Math.round(p[1]*k)-3,7,7).data;
  return pixels.some((v,i)=>i%4===0 && v===0 && pixels[i+1]===0 && pixels[i+2]===0 && pixels[i+3]>240);
},probe);
check(black,'fully constrained cross-parent bone renders actual pure-black pixels');
await run('dim.removeAngle',[O,c],[a,b]);await tick();
check((await snap()).definition.dof===1 && (await page.locator('#definition').innerText()).startsWith('不完全约束'),'removing the relation restores underconstraint feedback');

// Second scene: relation-set narrowing must preserve an independent zero-DOF
// certificate. All editing is native Agent traffic in this owned test page.
await run('file.new');
const assembly=await page.evaluate(()=>{
  const A=Poge3D.agent,step=(action,...args)=>({action,args}),O={path:[]},ref=i=>({$from:i}),
    line=i=>[i?ref(i-1):O,ref(i)];
  A.describe({actions:['draw.start','draw.extend','dim.setLength','rel.perpendicular','dim.setDistance','dim.removeAngle']});
  const observed=A.inspect(),positions=[[1,0,0],[1,1,0],[1,1,1],[1,1,3],[1,1,6]],
    steps=positions.map((p,i)=>i?step('draw.extend',ref(i-1),p):step('draw.start',p));
  for(let i=0;i<5;i++) steps.push(step('dim.setLength',line(i),[1,1,1,2,3][i]));
  for(const [i,j] of [[0,1],[0,2],[1,2],[0,3],[1,3],[0,4],[1,4]]) steps.push(step('rel.perpendicular',line(i),line(j)));
  const preview=A.preview(steps);if(!preview.ok)throw Error(JSON.stringify(preview));
  const applied=A.apply(steps,{ifRevision:observed.revision});if(!applied.ok)throw Error(JSON.stringify(applied));
  return {refs:applied.data.steps.slice(0,5).map(r=>r.data),definition:A.inspect().state.definition};
});
check(assembly.definition.dof===0,'independent direction graph certifies the second scene before closure');
const narrowed=await page.evaluate(({O,refs})=>{
  const A=Poge3D.agent,observed=A.inspect(),before=Poge3D.snapshot(),steps=[{action:'dim.setDistance',args:[O,refs.at(-1),Math.sqrt(38)]}];
  const preview=A.preview(steps),untouched=JSON.stringify(Poge3D.snapshot())===JSON.stringify(before);
  const apply=preview.ok?A.apply(steps,{ifRevision:observed.revision}):null;
  return {preview,untouched,apply,delta:A.inspect({since:observed.revision}),before:before.points.map(p=>p.position)};
},{O,refs:assembly.refs});
check(narrowed.preview.ok && narrowed.preview.data.definition.dof===0 && narrowed.untouched,'residual closure preview preserves rigidity without touching live state');
check(narrowed.apply?.ok && narrowed.apply.data.definition.dof===0,'residual closure commit preserves the relation certificate');
check(narrowed.delta.mode==='delta' && narrowed.delta.delta.definition.dof===0,'compact incremental feedback retains full relative status');
let scene=await snap();check(scene.points.slice(1).every(p=>p.fixed),'closure does not turn fully constrained bone flags off');
check(JSON.stringify(scene.points.map(p=>p.position))===JSON.stringify(narrowed.before),'satisfied closure does not move any endpoint');
const end=scene.points.find(p=>JSON.stringify(p.ref)===JSON.stringify(assembly.refs.at(-1))).position;
check(Math.abs(Math.hypot(...end)-Math.sqrt(38))<1e-8,'independent endpoint-distance measurement');
check(scene.definition.placement.dof===null,'unknown world placement is not mistaken for relative motion');
await run('view.orbit',{dyaw:.5,dpitch:.3});await run('view.fit');await tick();scene=await snap();
const p=scene.points[1].position.map((v,i)=>(v+scene.points[0].position[i])/2-scene.view.center[i]),
  project=axis=>axis.reduce((sum,v,i)=>sum+v*p[i],0),
  probe2=[scene.viewport[0]/2+project(scene.view.frame[0])*scene.view.scale,scene.viewport[1]/2-project(scene.view.frame[1])*scene.view.scale];
const black2=await page.locator('#canvas').evaluate((canvas,p)=>{
  const k=canvas.width/canvas.getBoundingClientRect().width,pixels=canvas.getContext('2d').getImageData(Math.round(p[0]*k)-3,Math.round(p[1]*k)-3,7,7).data;
  return pixels.some((v,i)=>i%4===0 && v===0 && pixels[i+1]===0 && pixels[i+2]===0 && pixels[i+3]>240);
},probe2);
check(black2 && (await page.locator('#definition').innerText()).startsWith('全约束'),'residual closure keeps actual black pixels and full-status UI');
await run('dim.removeAngle',[assembly.refs[0],assembly.refs[1]],[assembly.refs[3],assembly.refs[4]]);
check((await snap()).definition.dof===null,'removing support invalidates the certificate instead of caching black status');
await run('history.undo');check((await snap()).definition.dof===0,'undo restores the relation proof');
const saved2=await run('file.save');await run('file.open',saved2);
check((await snap()).definition.dof===0,'serialized relations reconstruct the same certificate');
// Releasing a radius proves motion even when the angular dimension is not known.
await run('file.new');
const freeRadius=await page.evaluate(O=>{
  const A=Poge3D.agent,step=(action,...args)=>({action,args}),line=i=>[O,{$from:i}];
  A.describe({actions:['draw.start','draw.extend','dim.setLength','dim.setAngle','dim.remove']});
  const initial=A.inspect(),t=60.00000004*Math.PI/180,d=Math.cos(t),b=(1-d+Math.sqrt((1-d)*(1+3*d)))/2,c=1-d-b;
  const vectors=[[1,0,0],[0,1,0],[0,0,1],[d,b,c],[c,d,b],[b,c,d]];
  const steps=vectors.map((v,i)=>i?step('draw.extend',O,v.map(x=>x*(i+1))):step('draw.start',v));
  for(let i=0;i<6;i++)steps.push(step('dim.setLength',line(i),i+1));
  for(let i=0;i<3;i++) {
    for(const j of [0,3])steps.push(step('dim.setAngle',line(i+j),line((i+1)%3+j),Math.PI/2));
    steps.push(step('dim.setAngle',line(i),line(i+3),t));
  }
  if(!A.preview(steps).ok)throw Error('assembly preview');
  const made=A.apply(steps,{ifRevision:initial.revision}),before=A.inspect();
  if(!made.ok || before.state.definition.mobility!=='undetermined')throw Error('uncertified angular block');
  const release=[step('dim.remove',[O,made.data.steps[3].data],'r')],pre=A.preview(release);
  const clean=A.inspect().revision===before.revision;
  if(!pre.ok || !clean || !A.apply(release,{ifRevision:before.revision}).ok)throw Error('radius release');
  return [pre.data.definition,A.inspect({since:before.revision}).delta.definition,A.inspect().state.definition];
},O);
check(freeRadius.every(d=>d.mobility==='under' && d.dof===null && d.solution.uniqueness==='multiple'),'preview, incremental and snapshot agree on the free radius');
await tick();
check((await page.locator('#definition').innerText()).includes('自由度待判') &&
  (await page.locator('#definition').getAttribute('title')).includes('连续可动'),'UI distinguishes motion from a known dimension');
await run('history.undo');check((await snap()).definition.solution.uniqueness==='undetermined','undo discards the independent motion proof');
await run('history.redo');await run('file.open',await run('file.save'));
check((await snap()).definition.solution.cardinality==='continuous','reload restores continuous motion without guessing DOF');
check(errors.length===0,'no page runtime errors');
return {checks,measured,errors};
