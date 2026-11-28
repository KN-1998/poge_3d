// Use only a NEW isolated Tabbit task. This script replaces its own test model.
// Agent acceptance uses the public interface, not hidden model data or click simulation.
const checks=[],errors=[];
const check=(condition,label)=>{if(!condition)throw Error(label);checks.push(label);};
page.on('pageerror',e=>errors.push(String(e)));
await page.goto('file:///D:/poge3d/Poge3D.html',{waitUntil:'domcontentloaded'});
await page.waitForFunction(()=>!!window.Poge3D?.agent?.describe && Poge3D.snapshot().viewport[0]>300);
await page.evaluate(()=>document.title='Poge3D Agent API - isolated acceptance');
const result=await page.evaluate(()=>{
  const P=Poge3D,A=P.agent,assert=(v,label)=>{if(!v)throw Error(label);},same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const run=(name,...args)=>{const r=P.run(name,...args);assert(r.ok,JSON.stringify(r));assert(!r.notifications,JSON.stringify(r.notifications));return r.data;};
  const O={path:[]},line=i=>[O,{$from:i}],step=(action,...args)=>({action,args});
  const description=A.describe();assert(description.actions['draw.start'].batchable,'discovery');
  run('tool.set','select');
  const observed=A.inspect(),before=P.snapshot();
  const steps=[step('draw.start',[3,0,0]),step('draw.extend',O,[0,0,4]),step('dim.setLength',line(0),3),
    step('dim.setLength',line(1),4),step('rel.perpendicular',line(0),line(1)),
    step('muscle.add',{$from:0},{$from:1}),step('label.rename',{$from:1},'Agent endpoint')];
  const preview=A.preview(steps);assert(preview.ok,JSON.stringify(preview));assert(same(P.snapshot(),before),'preview changed live state');
  assert(preview.data.snapshot.definition.dof===0,'relative rigidity');
  const committed=A.apply(steps,{ifRevision:observed.revision});assert(committed.ok,JSON.stringify(committed));
  assert(!committed.notifications,'render notification failed');assert(committed.data.diagnostics.source==='live-commit','diagnostic source');
  assert(same(committed.data.snapshot.points,preview.data.snapshot.points),'preview/commit point divergence');
  const saved=run('file.save'),a=[O,committed.data.steps[0].data],b=[O,committed.data.steps[1].data];
  const failure=A.apply([step('rel.parallel',a,b,'same')],{ifRevision:A.inspect().revision});
  assert(failure.code==='E-CONFLICT' && failure.params.constraints.length,'conflict feedback missing');
  assert(run('file.save')===saved,'failed transaction changed model');
  const copy=A.inspect();copy.state.constraints.length=0;copy.state.events.length=0;
  assert(A.inspect().state.constraints.length>0,'read feedback leaked a reference');
  const old=A.inspect().revision;run('view.orbit',{dyaw:.25,dpitch:.2});
  assert(A.apply([],{ifRevision:old}).code==='E-STALE','changed view accepted stale plan');
  run('history.undo');assert(P.snapshot().points.length===0,'batch undo not atomic');
  run('history.redo');assert(run('file.save')===saved,'batch redo diverged');
  run('view.fit');
  const points=P.snapshot().points;assert(points.filter(p=>p.parent).every(p=>p.fixed),'constrained bone status');
  const x=points[1].position,y=points[2].position;
  assert(Math.abs(Math.hypot(...x)-3)<1e-8 && Math.abs(Math.hypot(...y)-4)<1e-8,'measured lengths');
  assert(Math.abs(x.reduce((n,v,i)=>n+v*y[i],0))<1e-8,'measured angle');
  return {protocol:description.protocol,actions:Object.keys(description.actions).length,steps:committed.data.steps.length,
    revision:A.inspect().revision,definition:P.snapshot().definition,history:P.snapshot().history,
    feedback:{source:committed.data.diagnostics.source,changes:committed.data.changes,failedAt:failure.params.failedAt,
      conflictConstraints:failure.params.constraints.length},document:saved};
});
check(result.protocol==='Poge3D.agent/1','native API is discoverable in the live browser');
check(result.steps===7,'seven-step reference-based build commits with detailed feedback');
check(result.definition.dof===0,'measured 3-4 right-angle frame is relatively fully constrained');
check(result.history.undo===1,'successful batch is one undo point after undo/redo');
check(result.feedback.conflictConstraints>0,'incompatible relationship returns constraint equations without changing live model');
await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
check((await page.locator('#definition').innerText()).includes('全约束'),'UI renders the native build as fully constrained');
check(errors.length===0,'no page runtime exceptions');
return {checks,errors,result};
