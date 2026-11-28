import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,O,geometry,near,star} from './test-support.mjs';
const step=(action,...args)=>({action,args});
const expectOk=result=>{assert.equal(result.ok,true,JSON.stringify(result));return result.data;};
const state=f=>({snapshot:f.api.snapshot(),document:f.ok('file.save'),revision:f.api.agent.inspect().revision});
const configure=f=>{
  f.resize([1024,720]);f.ok('view.orbit',{dyaw:.53,dpitch:-.37});
  f.ok('view.pan',{dx:47,dy:-32});f.ok('view.zoom',1.8,[100,210]);
};
const sameGeometry=(a,b)=>{
  assert.equal(a.ok('file.save'),b.ok('file.save'));
  assert.deepEqual(a.api.snapshot().view,b.api.snapshot().view);
  geometry(a.api);geometry(b.api);
};

test('[agent/discovery] executable registry exposes complete detached signatures and units',()=>{
  const f=fixture(),d=f.api.agent.describe();
  assert.equal(d.protocol,'Poge3D.agent/1');assert.equal(d.units.angle,'radian');
  assert.deepEqual(d.actions,f.api.actions());assert.deepEqual(d.actions,f.api.agent.inspect().capabilities);
  assert.equal(d.actions['file.open'].batchable,false);
  assert.equal(d.actions['dim.setLength'].batchable,true);
  for(const [name,a] of Object.entries(d.actions)){
    if(a.type==='unsupported'){assert.equal(a.batchable,false);continue;}
    assert.ok(Array.isArray(a.inputs),name);assert.equal(typeof a.output,'string',name);
    for(const input of a.inputs){assert.equal(typeof input.optional,'boolean');
      for(const type of input.type.split('|')) assert.ok(d.types[type.replace(/\[\]$/,'')] || ['string','boolean','unknown'].includes(type),`${name}: missing type ${type}`);
    }
  }
  d.actions['draw.start'].inputs[0].name='corrupt';d.types.PointRef='corrupt';
  assert.equal(f.api.agent.describe().actions['draw.start'].inputs[0].name,'end');
  assert.notEqual(f.api.agent.describe().types.PointRef,'corrupt');
});

test('[agent/ownership] returned facts cannot mutate equations, events, points, proofs or commit cache',()=>{
  const f=fixture(),[a,b]=star(f,[[3,0,0],[0,4,0]]);f.ok('rel.perpendicular',a,b);
  const before=state(f),observed=f.api.agent.inspect();
  observed.state.constraints.splice(0);observed.state.events[0].action='corrupt';
  observed.state.points[1].position[0]=999;observed.state.definition.dof=999;
  assert.deepEqual(state(f),before);
  const r=expectOk(f.api.agent.apply([step('label.rename',a[1],'renamed')],{ifRevision:before.revision}));
  const committed=state(f);r.diagnostics.system.splice(0);r.diagnostics.events[0].action='corrupt';
  r.snapshot.points[1].position[0]=888;r.changes.added.push({path:['fake']});
  assert.deepEqual(state(f),committed);geometry(f.api);
});

test('[agent/screen-context] rotated, zoomed, resized screen strokes match ordinary native actions',()=>{
  const f=fixture(),regular=fixture();configure(f);configure(regular);f.ok('tool.set','select');
  const steps=[step('draw.start',{from:[140,150],at:[430,260]}),step('dim.setLength',[O,{$from:0}],7),
    step('draw.extend',{$from:0},{at:[510,190]})];
  const before=state(f),preview=expectOk(f.api.agent.preview(steps));assert.deepEqual(state(f),before);
  const r=expectOk(f.api.agent.apply(steps,{ifRevision:before.revision}));
  const a=regular.ok('draw.start',steps[0].args[0]);regular.ok('dim.setLength',[O,a],7);regular.ok('draw.extend',a,{at:[510,190]});
  sameGeometry(f,regular);assert.equal(r.document,preview.document);
  assert.deepEqual(r.snapshot.points,preview.snapshot.points);
  assert.equal(f.api.snapshot().tool,'select','native bone action does not switch UI tool');
  assert.deepEqual(r.changes.added,r.snapshot.points.map(p=>p.ref));
});

test('[agent/base-context] existing base-view screen extension preserves implicit right angle and live view',()=>{
  const f=fixture(),regular=fixture();
  for(const x of [f,regular]){x.ok('draw.start',[4,1,0]);x.ok('view.toBase',{path:['A1']});x.ok('view.zoom',2);}
  const before=state(f),steps=[step('draw.extend',{path:['A1']},{at:[470,210]})];
  const plan=expectOk(f.api.agent.preview(steps));assert.deepEqual(state(f),before);
  expectOk(f.api.agent.apply(steps,{ifRevision:before.revision}));regular.ok('draw.extend',{path:['A1']},{at:[470,210]});
  sameGeometry(f,regular);assert.deepEqual(plan.snapshot.points,f.api.snapshot().points);
  assert.equal(f.api.snapshot().points[2].params.a.kind,'dim');
});

test('[agent/calibration-history] batch undo/redo invert first-length calibration without undoing later orbit',()=>{
  const f=fixture();configure(f);const view=f.api.snapshot().view;
  const steps=[step('draw.start',{from:[160,170],at:[440,260]}),step('dim.setLength',[O,{$from:0}],5),
    step('draw.extend',{$from:0},{at:[510,340]})];
  expectOk(f.api.agent.apply(steps));const built=f.api.snapshot(),doc=f.ok('file.save');
  f.ok('view.orbit',{dyaw:.17,dpitch:.24});const frame=f.api.snapshot().view.frame;
  f.ok('history.undo');assert.equal(f.api.snapshot().points.length,0);
  assert.deepEqual(f.api.snapshot().view.frame,frame);near(f.api.snapshot().view.scale,view.scale);
  f.ok('history.redo');assert.equal(f.ok('file.save'),doc);assert.deepEqual(f.api.snapshot().view.frame,frame);
  near(f.api.snapshot().view.scale,built.view.scale);
  for(const p of f.api.snapshot().points) for(const value of f.project(p.position)) assert.ok(Number.isFinite(value));
  geometry(f.api);
});

test('[agent/no-op] empty or idempotent transactions preserve revision, history and redo',()=>{
  const f=fixture();const a=f.ok('draw.start',[3,0,0]);f.ok('dim.setLength',[O,a],3);f.ok('label.rename',a,'next');f.ok('history.undo');
  for(const steps of [[],[step('dim.setLength',[O,a],3)]]){
    const before=state(f);const preview=expectOk(f.api.agent.preview(steps));
    assert.equal(preview.changed,false);assert.equal(preview.committed,false);
    const result=expectOk(f.api.agent.apply(steps,{ifRevision:before.revision}));
    assert.equal(result.changed,false);assert.equal(result.committed,true);assert.deepEqual(state(f),before);
  }
  f.ok('history.redo');assert.equal(f.api.snapshot().points[1].label,'next');
});

test('[agent/revision-context] view, viewport, selection, tool, display and settings invalidate observed plans',()=>{
  const edits=[f=>f.ok('view.orbit',{dyaw:.1,dpitch:.2}),f=>f.ok('view.pan',{dx:2,dy:3}),f=>f.ok('view.zoom',1.2),
    f=>f.resize([900,700]),f=>f.ok('select.set',{t:'point',ref:{path:['A1']}}),f=>f.ok('tool.set','select'),
    f=>f.ok('display.zeroLine',false),f=>f.ok('settings.set',{hit:{point:9}})];
  for(const edit of edits){
    const f=fixture();f.ok('draw.start',[3,0,0]);const old=f.api.agent.inspect().revision;
    expectOk(f.api.agent.preview([]));edit(f);const before=state(f);
    const r=f.api.agent.apply([],{ifRevision:old});assert.equal(r.code,'E-STALE');
    assert.equal(r.data.retry,'observe');assert.equal(r.data.diagnostics.source,'live');assert.deepEqual(state(f),before);
  }
});

test('[agent/revision-history] human edits, undo and redo cannot reuse an old observation',()=>{
  const f=fixture();let old=f.api.agent.inspect().revision;
  for(const change of [()=>f.ok('draw.start',[3,0,0]),()=>f.ok('history.undo'),()=>f.ok('history.redo')]){
    change();const r=f.api.agent.apply([],{ifRevision:old});assert.equal(r.code,'E-STALE');old=f.api.agent.inspect().revision;
  }
  const r=f.api.agent.preview([]);assert.equal(r.ok,true);assert.equal(f.api.agent.inspect().revision,old);
  f.resize([800,600]);f.ok('select.clear');assert.equal(f.api.agent.inspect().revision,old,'unchanged context is not a new revision');
});

test('[agent/references] nested previous-result paths work; future, missing or inherited paths fail atomically',()=>{
  const f=fixture(),steps=[step('draw.start',[3,0,0]),step('label.rename',{$from:0},'renamed'),
    step('draw.extend',{path:{$from:1,path:['path']}},[3,2,0])];
  expectOk(f.api.agent.apply(steps));geometry(f.api);
  const badRefs=[{$from:0},{$from:-1},{$from:'first'},{$from:'last'},{$from:0,path:['missing']},
    {$from:0,path:['constructor']},{$from:0,path:'path'},{$from:0,extra:true}];
  for(const ref of badRefs){
    const g=fixture(),before=state(g);
    const prefix=Object.hasOwn(ref,'path') || ref.extra ? [step('draw.start',[3,0,0])] : [];
    const result=g.api.agent.apply([...prefix,step('label.rename',ref,'bad')]);
    assert.equal(result.code,'E-PRECOND');assert.deepEqual(state(g),before);
  }
});

test('[agent/guardrails] transaction admission is explicit; malformed steps and option typos cannot silently execute',()=>{
  const f=fixture(),before=state(f);
  for(const action of ['tool.set','view.fit','file.new','file.open','model.graph','history.undo']){
    const result=f.api.agent.apply([step(action)]);assert.equal(result.code,'E-PRECOND',action);assert.deepEqual(state(f),before);
  }
  assert.equal(f.api.agent.preview([step('draw.arc')]).code,'E-UNSUPPORTED');
  assert.equal(f.api.agent.preview([step('missing.action')]).code,'E-NOTFOUND');
  for(const steps of [null,{},[null],[{action:'draw.start',args:'bad'}],[{action:'draw.start',args:[[3,0,0]],typo:true}],
    [step('draw.start')],[step('draw.start',[3,0,0],99)]]){
    assert.equal(f.api.agent.apply(steps).code,'E-PRECOND');assert.deepEqual(state(f),before);
  }
  assert.equal(f.api.agent.apply([],{ifRevison:before.revision}).code,'E-PRECOND');
});

test('[agent/conflict-recovery] feedback preserves defining equations, failed step and last valid sandbox',()=>{
  const f=fixture(),[a,b]=star(f,[[3,0,0],[0,4,0]]),before=state(f);
  const r=f.api.agent.apply([step('rel.perpendicular',a,b),step('rel.parallel',a,b,'same')]);
  assert.equal(r.code,'E-CONFLICT');assert.equal(r.params.failedAt,1);assert.equal(r.data.committed,false);
  assert.ok(r.params.constraints.length);assert.equal(r.data.steps[0].ok,true);assert.equal(r.data.steps[1].ok,false);
  assert.equal(r.data.snapshot.relations[0].type,'perpendicular');assert.equal(r.data.diagnostics.source,'isolated-sandbox');
  assert.deepEqual(state(f),before);expectOk(f.api.agent.apply([step('rel.perpendicular',a,b)]));geometry(f.api);
});

test('[agent/movement-feedback] preview and commit report actual moved points, including removals and additions',()=>{
  const f=fixture(),a=f.ok('draw.start',[3,0,0]),b=f.ok('draw.extend',a,[3,2,0]);
  const steps=[step('edit.translate',[b],[1,0,0],'exact')],before=state(f);
  const plan=expectOk(f.api.agent.preview(steps));assert.deepEqual(state(f),before);
  assert.deepEqual(plan.changes.moved.map(p=>p.ref),[b]);
  plan.changes.moved[0].from.forEach((v,i)=>near(v,[3,2,0][i]));
  const result=expectOk(f.api.agent.apply(steps));assert.deepEqual(result.changes,plan.changes);geometry(f.api);
  const removed=expectOk(f.api.agent.apply([step('edit.delete',{t:'point',ref:b})]));assert.deepEqual(removed.changes.removed,[b]);
});

test('[agent/notification-failure] listener failures cannot hide committed success or prevent remaining notifications',()=>{
  const f=fixture();let second=0;
  f.subscribe(effects=>{effects.length=0;throw Error('display failed');});
  f.subscribe(effects=>{assert.ok(effects.includes('model'));second++;});
  const r=f.api.agent.apply([step('draw.start',[3,0,0])]);
  assert.equal(r.ok,true);assert.equal(r.data.committed,true);assert.equal(r.notifications[0].code,'W-LISTENER');
  assert.equal(second,1);assert.equal(f.api.snapshot().points.length,2);geometry(f.api);
  const regular=f.api.run('label.rename',{path:['A1']},'new');assert.equal(regular.ok,true);assert.equal(second,2);
});


test('[agent/native-targets] direct model commands require explicit targets, not UI tool or selection',()=>{
  const f=fixture();f.ok('tool.set','select');const a=f.ok('draw.start',[3,0,0]);
  const b=f.ok('draw.extend',a,[3,2,0]);f.ok('label.rename',b,'native');
  assert.equal(f.api.snapshot().tool,'select');assert.deepEqual(f.api.snapshot().selection,[]);
  assert.equal(f.api.snapshot().points[2].label,'native');geometry(f.api);
});


test('[agent/relation-results] distance and equal-angle results expose reusable path refs, never hidden IDs',()=>{
  const f=fixture(),a=f.ok('draw.start',[3,0,0]),b=f.ok('draw.extend',O,[0,4,0]);
  f.ok('dim.setLength',[O,a],3);f.ok('dim.setLength',[O,b],4);
  const data=expectOk(f.api.agent.apply([step('dim.setSibDist',a,b,5),
    step('muscle.add',{$from:0,path:['points',0]},{$from:0,path:['points',1]})]));
  assert.deepEqual(data.steps[0].data.points,[a,b]);assert.equal(data.snapshot.definition.dof,0);geometry(f.api);
  const g=fixture(),[l,m,n,o]=star(g,[[3,0,0],[0,3,0],[0,0,3],[0,3,0]]);
  const equal=expectOk(g.api.agent.apply([step('rel.equalAngle',l,m,n,o),
    step('dim.setAngle',{$from:0,path:['terms',0,'lines',0]},{$from:0,path:['terms',0,'lines',1]},Math.PI/3)]));
  assert.equal(equal.steps[0].data.terms[0].sign,1);near(g.ok('dim.angleInfo',n,o).value,Math.PI/3);geometry(g.api);
});

test('[agent/constraint-lifecycle] equivalent perpendicular and numeric angle batches compile identically; unlinking frees the structure',()=>{
  const outcomes=[];
  for(const numeric of [false,true]){
    const f=fixture(),a=f.ok('draw.start',[3,0,0]),b=f.ok('draw.extend',O,[0,0,3]),c=f.ok('draw.extend',O,[0,3,0]);
    const lines=[a,b,c].map(p=>[O,p]);
    const steps=[step('dim.setLength',lines[0],3),step('rel.equalLength',lines[0],lines[1]),step('rel.equalLength',lines[1],lines[2])];
    for(const [i,j] of [[0,1],[1,2],[0,2]]) steps.push(numeric?step('dim.setAngle',lines[i],lines[j],Math.PI/2):step('rel.perpendicular',lines[i],lines[j]));
    expectOk(f.api.agent.preview(steps));expectOk(f.api.agent.apply(steps));geometry(f.api);
    assert.equal(f.api.snapshot().definition.dof,0);outcomes.push(f.ok('model.constraints'));
    const remove=f.api.snapshot().relations[0].remove;
    const feedback=expectOk(f.api.agent.apply([step(remove.action,...remove.args)]));
    assert.equal(feedback.snapshot.definition.dof,1);geometry(f.api);
    f.ok('history.undo');assert.equal(f.api.snapshot().definition.dof,0);geometry(f.api);
  }
  assert.deepEqual(outcomes[0],outcomes[1]);
});


test('[agent/failure-ownership] rejected parameter feedback cannot rewrite the shared action contract',()=>{
  const f=fixture(),contract=f.api.actions(),r=f.api.agent.preview([step('draw.start')]);
  assert.equal(r.code,'E-PRECOND');r.params.inputs[0].optional=true;r.data.steps[0].params.inputs[0].name='corrupt';
  assert.deepEqual(f.api.actions(),contract);assert.equal(f.api.agent.preview([step('draw.start')]).code,'E-PRECOND');
});
