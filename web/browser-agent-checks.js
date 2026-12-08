// Use only a NEW isolated Tabbit task. This script replaces its own test model.
// Agent acceptance uses the public interface, not hidden model data or click simulation.
const checks=[],errors=[],remoteRequests=[];
const check=(condition,label)=>{if(!condition)throw Error(label);checks.push(label);};
page.on('pageerror',e=>errors.push(String(e)));
page.on('request',request=>{if(/^https?:/.test(request.url()))remoteRequests.push(request.url());});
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
  const preview=A.preview(steps,{detail:'full'});assert(preview.ok,JSON.stringify(preview));assert(same(P.snapshot(),before),'preview changed live state');
  assert(preview.data.snapshot.definition.dof===0,'relative rigidity');
  const committed=A.apply(steps,{ifRevision:observed.revision,detail:'full'});assert(committed.ok,JSON.stringify(committed));
  assert(!committed.notifications,'render notification failed');assert(committed.data.diagnostics.source==='live-commit','diagnostic source');
  assert(same(committed.data.snapshot.points,preview.data.snapshot.points),'preview/commit point divergence');
  const saved=run('file.save'),a=[O,committed.data.steps[0].data],b=[O,committed.data.steps[1].data];
  const failure=A.apply([step('rel.parallel',a,b,'same')],{ifRevision:A.inspect().revision});
  assert(failure.code==='E-CONFLICT' && failure.params.constraints.length,'conflict feedback missing');
  assert(run('file.save')===saved,'failed transaction changed model');
  const copy=A.inspect({detail:'full'});copy.state.constraints.length=0;copy.state.events.length=0;
  assert(A.inspect({detail:'full'}).state.constraints.length>0,'read feedback leaked a reference');
  const compact=A.inspect(),old=compact.revision;
  assert(compact.mode==='snapshot' && !compact.capabilities && !compact.state.events,'compact default');
  assert(A.inspect({since:old}).mode==='unchanged','unchanged acknowledgment');
  const minimal=A.preview([]);assert(minimal.ok && !minimal.data.document && !minimal.data.snapshot,'compact preview');
  const noOp=A.apply([],{ifRevision:old});assert(noOp.ok && !noOp.data.snapshot,'compact commit');
  run('view.orbit',{dyaw:.25,dpitch:.2});
  const delta=A.inspect({since:old});assert(delta.mode==='delta' && delta.delta.points.upsert.length===0 &&
    delta.delta.points.remove.length===0 && delta.delta.context,'context-only delta');
  assert(A.inspect({refs:[a[1]]}).state.points.length===3,'scoped relation participants');
  assert(A.apply([],{ifRevision:old}).code==='E-STALE','changed view accepted stale plan');
  run('history.undo');assert(P.snapshot().points.length===0,'batch undo not atomic');
  run('history.redo');assert(run('file.save')===saved,'batch redo diverged');
  run('view.fit');
  const points=P.snapshot().points;assert(points.filter(p=>p.parent).every(p=>p.fixed),'constrained bone status');
  const x=points[1].position,y=points[2].position;
  assert(Math.abs(Math.hypot(...x)-3)<1e-8 && Math.abs(Math.hypot(...y)-4)<1e-8,'measured lengths');
  assert(Math.abs(x.reduce((n,v,i)=>n+v*y[i],0))<1e-8,'measured angle');
  return {compactBytes:JSON.stringify(compact).length,protocol:description.protocol,actions:Object.keys(description.actions).length,steps:committed.data.steps.length,
    revision:A.inspect().revision,definition:P.snapshot().definition,history:P.snapshot().history,
    feedback:{source:committed.data.diagnostics.source,changes:committed.data.changes,failedAt:failure.params.failedAt,
      conflictConstraints:failure.params.constraints.length},document:saved};
});
check(result.protocol==='Poge3D.agent/2','native API is discoverable in the live browser');
check(result.steps===7,'seven-step reference-based build commits with detailed feedback');
check(result.definition.dof===0,'measured 3-4 right-angle frame is relatively fully constrained');
check(result.history.undo===1,'successful batch is one undo point after undo/redo');
check(result.feedback.conflictConstraints>0,'incompatible relationship returns constraint equations without changing live model');
await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
check((await page.locator('#definition').innerText()).includes('全约束'),'UI renders the native build as fully constrained');
// A second task-owned page exercises the numerical chart boundary independently.
const rootPage=await context.newPage();
rootPage.on('pageerror',e=>errors.push(String(e)));
rootPage.on('request',r=>{if(/^https?:/.test(r.url()))remoteRequests.push(r.url());});
await rootPage.goto('file:///D:/poge3d/Poge3D.html',{waitUntil:'domcontentloaded'});
await rootPage.waitForFunction(()=>!!window.Poge3D?.agent);
const rootChecks=await rootPage.evaluate(()=>{
  const P=Poge3D,A=P.agent,O={path:[]},check=(v,m)=>{if(!v)throw Error(m);};
  const run=(action,...args)=>{const r=P.run(action,...args);check(r.ok,JSON.stringify(r));return r.data;};
  const steps=y=>[{action:'draw.start',args:[[1,0,0]]},{action:'draw.extend',args:[O,[2,y,0]]}];
  A.describe();let observed=A.inspect();
  const plan=A.preview(steps(1e-13),{detail:'full'});check(plan.ok,'narrow preview');
  check(plan.data.snapshot.coordinates.root.status==='ready','narrow plane was discarded');
  const applied=A.apply(steps(1e-13),{ifRevision:observed.revision});check(applied.ok,'narrow commit');
  const narrow=A.inspect().state.coordinates.root;
  check(narrow.conditioning==='sensitive' && narrow.frame[2][2]===1,'narrow frame feedback');
  run('file.new');observed=A.inspect();
  const unresolved=A.apply(steps(1e-16),{ifRevision:observed.revision});check(unresolved.ok,'tiny build');
  run('draw.extend',O,[0,1,0]);const unknown=run('model.coordinates').root;
  check(unknown.reason==='plane-below-evaluation-resolution' && unknown.frame===null,'unknown was guessed away');
  check(JSON.stringify(unknown.source[1])===JSON.stringify(unresolved.data.steps[1].data),'later source replaced the first');
  check(P.run('model.rootFrame').code==='E-SOLVE','unknown misreported as geometric degeneracy');
  const revision=A.inspect().revision;run('model.coordinates');
  check(A.inspect({since:revision}).mode==='unchanged','chart query mutated the model');
  return {narrow,unknown};
});
await rootPage.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
check(rootChecks.narrow.status==='ready','browser retains a narrow natural plane with conditioning feedback');
check(rootChecks.unknown.frame===null,'browser preserves an unresolved earlier candidate instead of inventing axes');
await rootPage.close();
check(errors.length===0,'no page runtime exceptions');
check(remoteRequests.length===0,'standalone model makes no HTTP runtime requests');
return {checks,errors,remoteRequests,result,rootChecks};
