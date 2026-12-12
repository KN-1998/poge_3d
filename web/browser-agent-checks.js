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
  const description=A.describe(),catalog=A.describe({detail:'index'}),narrow=A.describe({actions:['dim.setLength']});
  assert(description.actions['draw.start'].batchable,'discovery');
  assert(same(Object.keys(catalog.actions),Object.keys(description.actions)) && !catalog.types,'catalog identity');
  assert(same(Object.keys(narrow.types).sort(),['BoneRef','DimensionResult','Length','PointRef','Slot'].sort()),'transitive signature types');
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
  const measurement=run('line.info',[a[1],b[1]]);
  assert(Math.abs(measurement.length-5)<1e-8 && !measurement.drivingConstraints,'reference muscle measurement');
  assert(run('file.save')===saved,'measurement wrote a constraint');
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
  return {discoveryBytes:{full:JSON.stringify(description).length,index:JSON.stringify(catalog).length,narrow:JSON.stringify(narrow).length},
    muscleLength:measurement.length,compactBytes:JSON.stringify(compact).length,protocol:description.protocol,actions:Object.keys(description.actions).length,steps:committed.data.steps.length,
    revision:A.inspect().revision,definition:P.snapshot().definition,history:P.snapshot().history,
    feedback:{source:committed.data.diagnostics.source,changes:committed.data.changes,failedAt:failure.params.failedAt,
      conflictConstraints:failure.params.constraints.length},document:saved};
});
check(result.protocol==='Poge3D.agent/2','native API is discoverable in the live browser');
check(result.discoveryBytes.index<result.discoveryBytes.full*.5,'catalog avoids eagerly transmitting all signatures');
check(result.discoveryBytes.narrow<result.discoveryBytes.full*.3,'narrow signature carries only reachable types');
check(Math.abs(result.muscleLength-5)<1e-8,'muscle reference measurement uses live endpoints without driving them');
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
const poleChecks=await rootPage.evaluate(()=>{
  const P=Poge3D,A=P.agent,O={path:[]},check=(v,m)=>{if(!v)throw Error(m);};
  const run=(action,...args)=>{const r=P.run(action,...args);check(r.ok,JSON.stringify(r));return r.data;};
  run('file.new');const observed=A.inspect(),end=[0,1e-13,2];
  const build=[{action:'draw.start',args:[end]}];const plan=A.preview(build);check(plan.ok,'pole construction preview');
  const built=A.apply(build,{ifRevision:observed.revision});check(built.ok,'pole construction commit');
  const ref=built.data.steps[0].data,position=P.snapshot().points[1].position;
  check(position[0]===0 && position[1]===end[1] && position[2]===end[2],'tiny azimuth was rotated');
  const before=A.inspect(),steps=[{action:'edit.translate',args:[[ref],[0,1e-13,0]]}];
  const direct=run('model.preview','edit.translate',[ref],[0,1e-13,0]);
  const preview=A.preview(steps);check(preview.ok,'tiny move preview');
  check(direct.moved.length===1 && preview.data.changes.moved.length===1,'tiny move missing from preview');
  const result=A.apply(steps,{ifRevision:before.revision});check(result.ok,'tiny move commit');
  check(result.data.changes.moved.length===1,'tiny move missing from commit');
  const delta=A.inspect({since:before.revision});check(delta.mode==='delta' && delta.delta.points.upsert.length===1,'tiny move missing from delta');
  check(delta.delta.points.upsert[0].position[1]===2e-13,'wrong committed tiny position');
  run('history.undo');check(P.snapshot().points[1].position[1]===1e-13,'tiny undo');
  run('history.redo');check(P.snapshot().points[1].position[1]===2e-13,'tiny redo');
  run('file.new');const a=run('draw.start',[0,0,1]),b=run('draw.extend',a,[-1e-13,0,3],'zero');
  const side=P.snapshot().points.find(p=>JSON.stringify(p.ref)===JSON.stringify(b)).position;
  check(side[0]===-1e-13 && side[1]===0 && side[2]===3,'zero plane mirrored a tiny stroke');
  run('file.new');const u=run('draw.start',[1,0,0]),v=run('draw.extend',O,[1,1e-7,0]);
  run('rel.equalLength',[O,u],[O,v]);run('dim.setAngle',[O,u],[O,v],1e-9);
  const saved=run('file.save'),chordState=A.inspect(),chordSteps=[{action:'dim.setSibDist',args:[u,v,1e-9]}];
  const chordPreview=A.preview(chordSteps),chord=A.apply(chordSteps,{ifRevision:chordState.revision});
  for(const receipt of [chordPreview,chord]) check(!receipt.ok && receipt.code==='E-SOLVE' &&
    receipt.params.reason==='unresolved-chord-coefficient' && receipt.params.candidateSolution.existence==='undetermined','tiny chord falsely reported impossible');
  check(run('file.save')===saved && A.inspect().revision===chordState.revision,'unresolved chord changed live state');
  return {position,moved:result.data.changes.moved,side,chordCode:chord.code};
});
check(poleChecks.position[0]===0 && poleChecks.position[1]===1e-13,'browser preserves a nonzero near-pole azimuth');
check(poleChecks.moved.length===1 && poleChecks.side[0]<0,'browser tiny move receipts, undo/redo and zero-plane side agree');
check(poleChecks.chordCode==='E-SOLVE','browser distinguishes unresolved chord evaluation from a proved conflict');
const relationChecks=await rootPage.evaluate(()=>{
  const P=Poge3D,A=P.agent,O={path:[]},assert=(v,m)=>{if(!v)throw Error(m);};
  const run=(name,...args)=>{const r=P.run(name,...args);assert(r.ok,JSON.stringify(r));return r.data;};
  // This page is owned by this script; the user's existing model is untouched.
  run('file.new');const before=A.inspect(),ref=i=>({$from:i}),step=(action,...args)=>({action,args});
  const steps=[step('draw.start',[1,0,0]),...Array.from({length:3},(_,i)=>step('draw.extend',ref(i),[i+2,0,0])),
    ...Array.from({length:4},(_,i)=>step('dim.setLength',[i?ref(i-1):O,ref(i)],1)),
    step('dim.setDistance',O,ref(2),3),step('dim.setDistance',ref(0),ref(3),3)];
  const preview=A.preview(steps);assert(preview.ok,'overlapping paths preview');
  assert(A.inspect().revision===before.revision,'preview changed live state');
  const built=A.apply(steps,{ifRevision:before.revision});assert(built.ok,JSON.stringify(built));
  const refs=built.data.steps.slice(0,4).map(r=>r.data),snapshot=P.snapshot();
  assert(snapshot.definition.dof===0 && snapshot.definition.state==='full','derived edges falsely overdefined');
  assert(snapshot.points.slice(1).every(p=>p.fixed),'boundary rigidity did not reach display flags');
  for(let i=0;i<snapshot.points.length;i++)assert(Math.abs(snapshot.points[i].position[0]-i)<1e-10,'boundary moved a satisfied endpoint');
  const fixedRevision=A.inspect().revision;run('dim.removeDistance',refs[0],refs[3]);
  assert(P.snapshot().definition.dof===1 && P.snapshot().points.some(p=>p.parent && !p.fixed),'release falsely stayed full');
  assert(A.inspect({since:fixedRevision}).mode==='delta','release missing from agent delta');
  run('history.undo');assert(P.snapshot().definition.dof===0,'undo did not restore rigidity');
  run('file.new');const a=run('draw.start',[1,0,0]),b=run('draw.extend',a,[1,1,0]),
    c=run('draw.extend',O,[0,0,1]),d=run('draw.extend',c,[0,-1,1]);
  const la=[O,a],lb=[a,b],lc=[O,c],ld=[c,d];
  for(const line of [la,lb,lc,ld])run('dim.setLength',line,1);
  for(const [u,v] of [[la,lb],[la,lc],[lb,lc]])run('rel.perpendicular',u,v);
  run('rel.parallel',lb,ld,'opposite');run('dim.setDihedral',lb,Math.PI/2);
  const positions=JSON.stringify(P.snapshot().points.map(p=>p.position)),observed=A.inspect();
  const clock=[step('dim.setDihedral',ld,3*Math.PI/2)];assert(A.preview(clock).ok,'second clock preview rejected');
  assert(A.apply(clock,{ifRevision:observed.revision}).ok,'second clock commit rejected');
  assert(JSON.stringify(P.snapshot().points.map(p=>p.position))===positions,'satisfied clock moved points');
  assert(P.snapshot().definition.dof===0,'clock lost intrinsic rigidity');
  return {overlappingDof:snapshot.definition.dof,overlappingState:snapshot.definition.state,
    clockDof:P.snapshot().definition.dof,unmoved:true};
});
check(relationChecks.overlappingState==='full','overlapping endpoint inputs do not count their shared consequences as user redundancy');
check(relationChecks.unmoved,'already satisfied mixed-frame clock commits natively without moving endpoints');
check(await page.evaluate(()=>{
  const P=Poge3D,A=P.agent,O={path:[]},run=(name,...args)=>{
    const r=P.run(name,...args);if(!r.ok)throw Error(JSON.stringify(r));return r.data;
  };
  run('file.new');
  const a=run('draw.start',[4,0,0]), b=run('draw.extend',a,[2,2,2*Math.SQRT2]),
    c=run('draw.extend',O,[0,5,0]), d=run('draw.extend',c,[0,6,3]);
  const ref=[[a,b],[O,a]], pairs=[[[O,a],[O,c]],[[a,b],[c,d]],ref];
  const baseline=run('file.save'), {revision}=A.inspect();
  const steps=[{action:'rel.equalAngles',args:[pairs,ref]}], preview=A.preview(steps);
  if(!preview.ok || JSON.stringify(preview.data.steps[0].data)!==JSON.stringify(A.apply(steps,{ifRevision:revision}).data?.steps[0].data))
    throw Error('reference preview and commit differ: '+JSON.stringify(preview));
  const value=preview.data.steps[0].data.reference.value, delta=A.inspect({since:revision});
  if(Math.abs(value-Math.PI/3)>2e-9 || delta.mode!=='delta' || !pairs.every(pair=>Math.abs(run('dim.angleInfo',...pair).value-value)<2e-9))return false;
  run('history.undo');return run('file.save')===baseline;
}),'native batch uses an explicit cross-mother angle reference and one-step undo');
await rootPage.close();
check(errors.length===0,'no page runtime exceptions');
check(remoteRequests.length===0,'standalone model makes no HTTP runtime requests');
return {checks,errors,remoteRequests,result,rootChecks,poleChecks,relationChecks};
