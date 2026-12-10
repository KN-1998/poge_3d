import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,O,geometry,near,star} from './test-support.mjs';
// Retain the original detailed ownership/transaction checks via explicit debug requests.
// New tests below exercise the unwrapped compact defaults and delta protocol.
const fullAgent=f=>({describe:()=>f.api.agent.describe(),inspect:()=>f.api.agent.inspect({detail:'full'}),
  preview:steps=>f.api.agent.preview(steps,{detail:'full'}),
  apply:(steps,options={})=>f.api.agent.apply(steps,{...options,detail:'full'})});
const step=(action,...args)=>({action,args});
const expectOk=result=>{assert.equal(result.ok,true,JSON.stringify(result));return result.data;};
const state=f=>({snapshot:f.api.snapshot(),document:f.ok('file.save'),revision:fullAgent(f).inspect().revision});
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
  const f=fixture(),d=fullAgent(f).describe();
  assert.equal(d.protocol,'Poge3D.agent/2');assert.equal(d.units.angle,'radian');
  assert.deepEqual(d.actions,f.api.actions());assert.deepEqual(d.actions,fullAgent(f).inspect().capabilities);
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
  assert.equal(fullAgent(f).describe().actions['draw.start'].inputs[0].name,'end');
  assert.notEqual(fullAgent(f).describe().types.PointRef,'corrupt');
});

test('[agent/ownership] returned facts cannot mutate equations, events, points, proofs or commit cache',()=>{
  const f=fixture(),[a,b]=star(f,[[3,0,0],[0,4,0]]);f.ok('rel.perpendicular',a,b);
  const before=state(f),observed=fullAgent(f).inspect();
  observed.state.constraints.splice(0);observed.state.events[0].action='corrupt';
  observed.state.points[1].position[0]=999;observed.state.definition.dof=999;
  assert.deepEqual(state(f),before);
  const r=expectOk(fullAgent(f).apply([step('label.rename',a[1],'renamed')],{ifRevision:before.revision}));
  const committed=state(f);r.diagnostics.system.splice(0);r.diagnostics.events[0].action='corrupt';
  r.snapshot.points[1].position[0]=888;r.changes.added.push({path:['fake']});
  assert.deepEqual(state(f),committed);geometry(f.api);
});

test('[agent/screen-context] rotated, zoomed, resized screen strokes match ordinary native actions',()=>{
  const f=fixture(),regular=fixture();configure(f);configure(regular);f.ok('tool.set','select');
  const steps=[step('draw.start',{from:[140,150],at:[430,260]}),step('dim.setLength',[O,{$from:0}],7),
    step('draw.extend',{$from:0},{at:[510,190]})];
  const before=state(f),preview=expectOk(fullAgent(f).preview(steps));assert.deepEqual(state(f),before);
  const r=expectOk(fullAgent(f).apply(steps,{ifRevision:before.revision}));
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
  const plan=expectOk(fullAgent(f).preview(steps));assert.deepEqual(state(f),before);
  expectOk(fullAgent(f).apply(steps,{ifRevision:before.revision}));regular.ok('draw.extend',{path:['A1']},{at:[470,210]});
  sameGeometry(f,regular);assert.deepEqual(plan.snapshot.points,f.api.snapshot().points);
  assert.equal(f.api.snapshot().points[2].params.a.kind,'dim');
});

test('[agent/calibration-history] batch undo/redo invert first-length calibration without undoing later orbit',()=>{
  const f=fixture();configure(f);const view=f.api.snapshot().view;
  const steps=[step('draw.start',{from:[160,170],at:[440,260]}),step('dim.setLength',[O,{$from:0}],5),
    step('draw.extend',{$from:0},{at:[510,340]})];
  expectOk(fullAgent(f).apply(steps));const built=f.api.snapshot(),doc=f.ok('file.save');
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
    const before=state(f);const preview=expectOk(fullAgent(f).preview(steps));
    assert.equal(preview.changed,false);assert.equal(preview.committed,false);
    const result=expectOk(fullAgent(f).apply(steps,{ifRevision:before.revision}));
    assert.equal(result.changed,false);assert.equal(result.committed,true);assert.deepEqual(state(f),before);
  }
  f.ok('history.redo');assert.equal(f.api.snapshot().points[1].label,'next');
});

test('[agent/revision-context] view, viewport, selection, tool, display and settings invalidate observed plans',()=>{
  const edits=[f=>f.ok('view.orbit',{dyaw:.1,dpitch:.2}),f=>f.ok('view.pan',{dx:2,dy:3}),f=>f.ok('view.zoom',1.2),
    f=>f.resize([900,700]),f=>f.ok('select.set',{t:'point',ref:{path:['A1']}}),f=>f.ok('tool.set','select'),
    f=>f.ok('display.zeroLine',false),f=>f.ok('settings.set',{hit:{point:9}})];
  for(const edit of edits){
    const f=fixture();f.ok('draw.start',[3,0,0]);const old=fullAgent(f).inspect().revision;
    expectOk(fullAgent(f).preview([]));edit(f);const before=state(f);
    const r=fullAgent(f).apply([],{ifRevision:old});assert.equal(r.code,'E-STALE');
    assert.equal(r.data.retry,'observe');assert.equal(r.data.diagnostics.source,'live');assert.deepEqual(state(f),before);
  }
});

test('[agent/revision-history] human edits, undo and redo cannot reuse an old observation',()=>{
  const f=fixture();let old=fullAgent(f).inspect().revision;
  for(const change of [()=>f.ok('draw.start',[3,0,0]),()=>f.ok('history.undo'),()=>f.ok('history.redo')]){
    change();const r=fullAgent(f).apply([],{ifRevision:old});assert.equal(r.code,'E-STALE');old=fullAgent(f).inspect().revision;
  }
  const r=fullAgent(f).preview([]);assert.equal(r.ok,true);assert.equal(fullAgent(f).inspect().revision,old);
  f.resize([800,600]);f.ok('select.clear');assert.equal(fullAgent(f).inspect().revision,old,'unchanged context is not a new revision');
});

test('[agent/references] nested previous-result paths work; future, missing or inherited paths fail atomically',()=>{
  const f=fixture(),steps=[step('draw.start',[3,0,0]),step('label.rename',{$from:0},'renamed'),
    step('draw.extend',{path:{$from:1,path:['path']}},[3,2,0])];
  expectOk(fullAgent(f).apply(steps));geometry(f.api);
  const badRefs=[{$from:0},{$from:-1},{$from:'first'},{$from:'last'},{$from:0,path:['missing']},
    {$from:0,path:['constructor']},{$from:0,path:'path'},{$from:0,extra:true}];
  for(const ref of badRefs){
    const g=fixture(),before=state(g);
    const prefix=Object.hasOwn(ref,'path') || ref.extra ? [step('draw.start',[3,0,0])] : [];
    const result=fullAgent(g).apply([...prefix,step('label.rename',ref,'bad')]);
    assert.equal(result.code,'E-PRECOND');assert.deepEqual(state(g),before);
  }
});

test('[agent/guardrails] transaction admission is explicit; malformed steps and option typos cannot silently execute',()=>{
  const f=fixture(),before=state(f);
  for(const action of ['tool.set','view.fit','file.new','file.open','model.graph','history.undo']){
    const result=fullAgent(f).apply([step(action)]);assert.equal(result.code,'E-PRECOND',action);assert.deepEqual(state(f),before);
  }
  assert.equal(fullAgent(f).preview([step('draw.arc')]).code,'E-UNSUPPORTED');
  assert.equal(fullAgent(f).preview([step('missing.action')]).code,'E-NOTFOUND');
  for(const steps of [null,{},[null],[{action:'draw.start',args:'bad'}],[{action:'draw.start',args:[[3,0,0]],typo:true}],
    [step('draw.start')],[step('draw.start',[3,0,0],99)]]){
    assert.equal(fullAgent(f).apply(steps).code,'E-PRECOND');assert.deepEqual(state(f),before);
  }
  assert.equal(fullAgent(f).apply([],{ifRevison:before.revision}).code,'E-PRECOND');
});

test('[agent/conflict-recovery] feedback preserves defining equations, failed step and last valid sandbox',()=>{
  const f=fixture(),[a,b]=star(f,[[3,0,0],[0,4,0]]),before=state(f);
  const r=fullAgent(f).apply([step('rel.perpendicular',a,b),step('rel.parallel',a,b,'same')]);
  assert.equal(r.code,'E-CONFLICT');assert.equal(r.params.failedAt,1);assert.equal(r.data.committed,false);
  assert.ok(r.params.constraints.length);assert.equal(r.data.steps[0].ok,true);assert.equal(r.data.steps[1].ok,false);
  assert.equal(r.data.snapshot.relations[0].type,'perpendicular');assert.equal(r.data.diagnostics.source,'isolated-sandbox');
  assert.deepEqual(state(f),before);expectOk(fullAgent(f).apply([step('rel.perpendicular',a,b)]));geometry(f.api);
});

test('[agent/movement-feedback] preview and commit report actual moved points, including removals and additions',()=>{
  const f=fixture(),a=f.ok('draw.start',[3,0,0]),b=f.ok('draw.extend',a,[3,2,0]);
  const steps=[step('edit.translate',[b],[1,0,0],'exact')],before=state(f);
  const plan=expectOk(fullAgent(f).preview(steps));assert.deepEqual(state(f),before);
  assert.deepEqual(plan.changes.moved.map(p=>p.ref),[b]);
  plan.changes.moved[0].from.forEach((v,i)=>near(v,[3,2,0][i]));
  const result=expectOk(fullAgent(f).apply(steps));assert.deepEqual(result.changes,plan.changes);geometry(f.api);
  const removed=expectOk(fullAgent(f).apply([step('edit.delete',{t:'point',ref:b})]));assert.deepEqual(removed.changes.removed,[b]);
});

test('[agent/notification-failure] listener failures cannot hide committed success or prevent remaining notifications',()=>{
  const f=fixture();let second=0;
  f.subscribe(effects=>{effects.length=0;throw Error('display failed');});
  f.subscribe(effects=>{assert.ok(effects.includes('model'));second++;});
  const r=fullAgent(f).apply([step('draw.start',[3,0,0])]);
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
  const data=expectOk(fullAgent(f).apply([step('dim.setSibDist',a,b,5),
    step('muscle.add',{$from:0,path:['points',0]},{$from:0,path:['points',1]})]));
  assert.deepEqual(data.steps[0].data.points,[a,b]);assert.equal(data.snapshot.definition.dof,0);geometry(f.api);
  const g=fixture(),[l,m,n,o]=star(g,[[3,0,0],[0,3,0],[0,0,3],[0,3,0]]);
  const equal=expectOk(fullAgent(g).apply([step('rel.equalAngle',l,m,n,o),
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
    expectOk(fullAgent(f).preview(steps));expectOk(fullAgent(f).apply(steps));geometry(f.api);
    assert.equal(f.api.snapshot().definition.dof,0);outcomes.push(f.ok('model.constraints'));
    const remove=f.api.snapshot().relations[0].remove;
    const feedback=expectOk(fullAgent(f).apply([step(remove.action,...remove.args)]));
    assert.equal(feedback.snapshot.definition.dof,1);geometry(f.api);
    f.ok('history.undo');assert.equal(f.api.snapshot().definition.dof,0);geometry(f.api);
  }
  assert.deepEqual(outcomes[0],outcomes[1]);
});


test('[agent/failure-ownership] rejected parameter feedback cannot rewrite the shared action contract',()=>{
  const f=fixture(),contract=f.api.actions(),r=fullAgent(f).preview([step('draw.start')]);
  assert.equal(r.code,'E-PRECOND');r.params.inputs[0].optional=true;r.data.steps[0].params.inputs[0].name='corrupt';
  assert.deepEqual(f.api.actions(),contract);assert.equal(fullAgent(f).preview([step('draw.start')]).code,'E-PRECOND');
});

const bytes=value=>Buffer.byteLength(JSON.stringify(value),'utf8');
function patchObservation(state,delta) {
  state=structuredClone(state);
  const key={points:p=>JSON.stringify(p.ref),constraints:JSON.stringify,muscles:JSON.stringify};
  for(const [name,change] of Object.entries(delta)) {
    if(!key[name]) {state[name]=change;continue;}
    const removed=new Set(change.remove.map(p=>name==='points'?JSON.stringify(p):key[name](p)));
    const upsert=new Map(change.upsert.map(p=>[key[name](p),p]));
    state[name]=state[name].filter(p=>!removed.has(key[name](p))).map(p=>{
      const next=upsert.get(key[name](p));upsert.delete(key[name](p));return next??p;
    }).concat([...upsert.values()]);
  }
  return state;
}
function comparable(state) {
  const copy=structuredClone(state);
  for(const key of ['points','constraints','muscles']) copy[key].sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return copy;
}

test('[agent/compact-default] actual wire bytes shrink without hiding driving relations or uncertainty',t=>{
  const f=fixture(),[a,b,c]=star(f,[[3,0,0],[0,4,0],[0,0,4]]);
  f.ok('rel.perpendicular',a,b);f.ok('rel.equalLength',b,c);f.ok('muscle.add',a[1],c[1]);
  const A=f.api.agent,compact=A.inspect(),full=A.inspect({detail:'full'});
  assert.equal(compact.mode,'snapshot');assert.equal(compact.state.points.length,4);
  assert.equal(compact.capabilities,undefined);assert.equal(compact.state.events,undefined);
  assert.equal(compact.state.normalForm,undefined);assert.equal(compact.state.solver.complete,false);
  assert.ok(compact.state.constraints.some(r=>r.kind==='length'));
  assert.ok(compact.state.constraints.some(r=>r.kind==='equal-length'));
  assert.ok(compact.state.constraints.some(r=>r.kind==='dot' && r.lines.every(Array.isArray)));
  const steps=[step('label.rename',a[1],'new label')],plan=A.preview(steps),debug=A.preview(steps,{detail:'full'});
  assert.equal(plan.ok,true);assert.equal(plan.data.snapshot,undefined);assert.equal(plan.data.document,undefined);
  const response=A.apply(steps,{ifRevision:compact.revision});assert.equal(response.ok,true);
  assert.equal(response.data.snapshot,undefined);assert.equal(response.data.diagnostics,undefined);
  assert.deepEqual(plan.data.definition,debug.data.definition);
  assert.ok(bytes(compact)<bytes(full)*.45);assert.ok(bytes(plan)<bytes(debug)*.45);
  const unchanged=A.inspect({since:A.inspect().revision});assert.equal(unchanged.mode,'unchanged');
  assert.ok(bytes(unchanged)<160);
  t.diagnostic('WIRE_BYTES '+JSON.stringify({inspect:{compact:bytes(compact),full:bytes(full)},preview:{compact:bytes(plan),full:bytes(debug)},unchanged:bytes(unchanged)}));
  compact.state.points[0].position[0]=999;compact.state.constraints.length=0;
  assert.notEqual(A.inspect().state.points[0].position[0],999);assert.ok(A.inspect().state.constraints.length);
  geometry(f.api);
});

test('[agent/scoped-read] return incident relations and participants, not an unrelated subtree',()=>{
  const f=fixture(),a=f.ok('draw.start',[3,0,0]),b=f.ok('draw.extend',O,[0,4,0]),
    c=f.ok('draw.extend',b,[0,4,2]),d=f.ok('draw.extend',c,[1,4,2]);
  f.ok('rel.equalLength',[O,a],[O,b]);
  const A=f.api.agent,read=A.inspect({refs:[a]}),paths=read.state.points.map(p=>JSON.stringify(p.ref));
  assert.ok(paths.includes(JSON.stringify(a)));assert.ok(paths.includes(JSON.stringify(b)));
  assert.ok(!paths.includes(JSON.stringify(c)));assert.ok(!paths.includes(JSON.stringify(d)));
  assert.equal(read.state.constraints.filter(r=>r.kind==='equal-length').length,1);
  const different=A.inspect({refs:[d],since:read.revision});assert.equal(different.mode,'snapshot');
  assert.equal(different.reset,'baseline-unavailable');
  const missing={path:['not-created']};assert.deepEqual(A.inspect({refs:[missing]}).state.missing,[missing]);
  assert.equal(A.inspect({refs:[]}).state.points.length,0);
});

test('[agent/delta-replay] additions, values, relations, muscle removal, deletion and undo/redo reconstruct exact observations',()=>{
  const f=fixture(),A=f.api.agent;let old=A.inspect(),current=old.state;
  const a=f.ok('draw.start',[3,0,0]);
  const edits=[()=>{},()=>f.ok('draw.extend',O,[0,4,0]),()=>f.ok('label.rename',a,'renamed'),
    ()=>f.ok('dim.setLength',[O,a],3),()=>f.ok('rel.perpendicular',[O,a],[O,{path:['A2']}]),
    ()=>f.ok('muscle.add',a,{path:['A2']}),()=>f.ok('muscle.remove',a,{path:['A2']}),
    ()=>f.ok('dim.removeAngle',[O,a],[O,{path:['A2']}]),
    ()=>f.ok('edit.delete',{t:'point',ref:{path:['A2']}}),()=>f.ok('history.undo'),()=>f.ok('history.redo')];
  for(const edit of edits) {
    edit();const next=A.inspect({since:old.revision});assert.equal(next.mode,'delta');
    current=patchObservation(current,next.delta);
    assert.deepEqual(comparable(current),comparable(A.inspect().state));old=next;geometry(f.api);
  }
});

test('[agent/delta-context] camera changes do not resend unchanged geometry; revisions still guard writes',()=>{
  const f=fixture();f.ok('draw.start',[3,0,0]);const A=f.api.agent,old=A.inspect();
  f.resize([900,700]);f.ok('view.orbit',{dyaw:.2,dpitch:.1});
  const next=A.inspect({since:old.revision});assert.equal(next.mode,'delta');
  assert.deepEqual(next.delta.points,{upsert:[],remove:[]});assert.deepEqual(next.delta.constraints,{upsert:[],remove:[]});
  assert.ok(next.delta.context);assert.equal(A.apply([],{ifRevision:old.revision}).code,'E-STALE');
  assert.deepEqual(comparable(patchObservation(old.state,next.delta)),comparable(A.inspect().state));
});

test('[agent/delta-multiclient] bounded retention falls back explicitly, and all reads remain detached',()=>{
  const f=fixture(),a=f.ok('draw.start',[3,0,0]),A=f.api.agent,first=A.inspect(),scoped=A.inspect({refs:[a]});
  f.ok('label.rename',a,'client 1');const one=A.inspect({since:first.revision}),two=A.inspect({refs:[a],since:scoped.revision});
  assert.equal(one.mode,'delta');assert.equal(two.mode,'delta');
  for(let i=0;i<9;i++){f.ok('label.rename',a,'next '+i);A.inspect();}
  const reset=A.inspect({since:first.revision});assert.equal(reset.mode,'snapshot');assert.equal(reset.reset,'baseline-unavailable');
  assert.deepEqual(reset.state,A.inspect().state);
  reset.state.coordinates.root.status='fake';assert.notEqual(A.inspect().state.coordinates.root.status,'fake');
});

test('[agent/compact-failure] exact conflict feedback and atomicity survive without full debug payloads',()=>{
  const f=fixture(),[a,b]=star(f,[[3,0,0],[0,4,0]]),A=f.api.agent,before=state(f);
  const r=A.apply([step('rel.perpendicular',a,b),step('rel.parallel',a,b,'same')],{ifRevision:before.revision});
  assert.equal(r.code,'E-CONFLICT');assert.equal(r.params.failedAt,1);assert.ok(r.params.constraints.length);
  assert.equal(r.data.diagnostics.source,'isolated-sandbox');assert.equal(r.data.snapshot,undefined);
  assert.equal(r.data.committed,false);assert.deepEqual(state(f),before);
  const debug=A.preview([step('rel.perpendicular',a,b),step('rel.parallel',a,b,'same')],{detail:'full'});
  assert.equal(debug.data.snapshot.relations[0].type,'perpendicular');assert.deepEqual(state(f),before);
});

test('[agent/options-discovery] filtered schemas use the registry; invalid requests do not mutate live state',()=>{
  const f=fixture(),A=f.api.agent,before=state(f),small=A.describe({actions:['draw.start','dim.setLength']});
  assert.deepEqual(Object.keys(small.actions),['draw.start','dim.setLength']);
  assert.deepEqual(small.actions['draw.start'],f.api.actions()['draw.start']);
  for(const r of [A.describe({actions:['invented']}),A.inspect({refs:'all'}),A.inspect({since:-1}),
    A.inspect({detail:'full',since:0}),A.preview([],{detail:'other'}),A.apply([],{extra:true})])
    assert.equal(r.code,'E-PRECOND',JSON.stringify(r));
  assert.deepEqual(state(f),before);
});

test('[coordinates/shared-chart] no invented world axes before a plane; first natural plane supplies the shared chart',()=>{
  const f=fixture();assert.equal(f.ok('model.coordinates').root.frame,null);
  const a=f.ok('draw.start',[0,3,0]),b=f.ok('draw.extend',a,[0,5,0]);
  assert.equal(f.ok('model.coordinates').root.status,'undetermined');
  const c=f.ok('draw.extend',b,[2,5,0]),chart=f.ok('model.coordinates');
  assert.equal(chart.positionSpace,'embedding');assert.equal(chart.root.status,'ready');
  chart.root.frame[0].forEach((v,i)=>near(v,[0,1,0][i]));chart.root.frame[2].forEach((v,i)=>near(v,[0,0,-1][i]));
  assert.deepEqual(chart.root.frame,f.ok('model.rootFrame'));assert.deepEqual(chart,f.api.snapshot().coordinates);
  assert.deepEqual(chart,f.api.agent.inspect().state.coordinates);
  const document=f.ok('file.save'),before=f.api.snapshot().points;
  chart.root.frame[0][0]=999;assert.notEqual(f.ok('model.rootFrame')[0][0],999);
  f.ok('file.open',document);assert.deepEqual(f.api.snapshot().points,before);
  f.ok('edit.delete',{t:'point',ref:c});assert.equal(f.ok('model.coordinates').root.status,'undetermined');
  f.ok('history.undo');f.ok('model.rootFrame')[0].forEach((v,i)=>near(v,[0,1,0][i]));geometry(f.api);
});

// Second round: different geometry, explicit relation projections, scoped tombstones
// and cache eviction/reordering. These do not reuse the first-round fixture/plan.
test('[agent/round2-typed-relations] distances and equal-angle terms retain exact native semantics and paths',()=>{
  const f=fixture(),[a,b]=star(f,[[3,0,0],[0,4,0]]);f.ok('dim.setSibDist',a[1],b[1],5);
  const row=f.api.agent.inspect({refs:[b[1]]}).state.constraints.find(r=>r.kind==='distance');
  assert.equal(row.value,5);assert.deepEqual(row.points,[a[1],b[1]]);assert.deepEqual(row.path,[{line:a,sign:-1},{line:b,sign:1}]);
  const g=fixture(),[l,m,n,o]=star(g,[[3,0,0],[0,3,0],[0,0,3],[0,3,0]]);
  g.ok('rel.equalAngle',l,m,n,o);const scoped=g.api.agent.inspect({refs:[l[1]]});
  const eq=scoped.state.constraints.find(r=>r.kind==='equal-angle');
  assert.deepEqual(eq.terms.map(t=>t.lines),[[l,m],[n,o]]);assert.deepEqual(eq.terms.map(t=>t.sign),[1,1]);
  assert.equal(scoped.state.points.length,5);geometry(f.api);geometry(g.api);
});

test('[agent/round2-scope-tombstones] scope order/duplicates are immaterial; deleting the requested point removes its dependents',()=>{
  const f=fixture(),[a,b,c]=star(f,[[2,0,0],[0,2,0],[0,0,2]]),A=f.api.agent;
  f.ok('rel.equalLength',a,b);f.ok('muscle.add',a[1],c[1]);
  const refs=[a[1],{path:['missing']}],before=A.inspect({refs});
  assert.equal(A.inspect({refs:[refs[1],refs[0],refs[0]],since:before.revision}).mode,'unchanged');
  f.ok('edit.delete',{t:'point',ref:a[1]});const after=A.inspect({refs,since:before.revision});
  assert.equal(after.mode,'delta');assert.ok(after.delta.points.remove.some(ref=>JSON.stringify(ref)===JSON.stringify(a[1])));
  assert.ok(after.delta.constraints.remove.length);assert.ok(after.delta.muscles.remove.length);
  assert.deepEqual(comparable(patchObservation(before.state,after.delta)),comparable(A.inspect({refs}).state));
  assert.ok(A.inspect({refs}).state.missing.some(ref=>JSON.stringify(ref)===JSON.stringify(a[1])));
});

test('[agent/round2-value-edit] changed dimensions replace relation rows and expose the actual linked movement',()=>{
  const f=fixture(),[a,b]=star(f,[[3,0,0],[0,3,0]],{lengths:false}),A=f.api.agent;
  f.ok('dim.setLength',a,3);f.ok('rel.equalLength',a,b);
  let before=A.inspect();
  for(const length of [6,2,7]) {
    const steps=[step('dim.setLength',a,length)],plan=A.preview(steps),committed=A.apply(steps,{ifRevision:before.revision});
    assert.equal(plan.ok,true);assert.equal(committed.ok,true);assert.deepEqual(plan.data.changes,committed.data.changes);
    const after=A.inspect({since:before.revision});assert.equal(after.mode,'delta');
    assert.ok(after.delta.constraints.remove.some(r=>r.kind==='length'));
    assert.ok(after.delta.constraints.upsert.some(r=>r.kind==='length' && r.value===length));
    assert.deepEqual(comparable(patchObservation(before.state,after.delta)),comparable(A.inspect().state));
    before=A.inspect();geometry(f.api);
  }
});

test('[coordinates/round2-rotated-screen] root chart follows real first bones, survives load, and changes source on deletion',()=>{
  const f=fixture();configure(f);
  const a=f.ok('draw.start',{from:[140,150],at:[430,260]}),b=f.ok('draw.extend',O,{at:[300,440]});
  const check=()=>{
    const points=f.api.snapshot().points,frame=f.ok('model.rootFrame'),first=points.find(p=>JSON.stringify(p.ref)===JSON.stringify(a)).position;
    const length=Math.hypot(...first),second=points.find(p=>JSON.stringify(p.ref)===JSON.stringify(b)).position;
    const dot=(u,v)=>u.reduce((sum,x,i)=>sum+x*v[i],0);
    near(dot(frame[0],first),length);near(dot(frame[1],first),0);near(dot(frame[2],first),0);
    near(dot(frame[2],second),0);assert.ok(dot(frame[1],second)>0);
    for(let i=0;i<3;i++)for(let j=0;j<3;j++)near(dot(frame[i],frame[j]),Number(i===j));
    assert.deepEqual(f.api.agent.inspect().state.coordinates,f.api.snapshot().coordinates);
  };
  check();const saved=f.ok('file.save');f.ok('file.open',saved);check();
  f.ok('draw.extend',b,[2,3,4]);f.ok('edit.delete',{t:'point',ref:a});
  assert.deepEqual(f.ok('model.coordinates').root.zeroLine,[O,b]);
  f.ok('history.undo');check();geometry(f.api);
});


test('[agent/discovery-index] catalog preserves exact action identity and admission without full schemas',()=>{
  const f=fixture(),A=f.api.agent,before=state(f),catalog=A.describe({detail:'index'}),registry=f.api.actions();
  assert.deepEqual(Object.keys(catalog.actions),Object.keys(registry));
  for(const [name,action] of Object.entries(registry)) {
    const {type,batchable,reason}=action;
    assert.deepEqual(catalog.actions[name],{type,batchable,...(reason?{reason}:{})});
  }
  assert.equal(catalog.types,undefined);assert.equal(catalog.transaction,undefined);
  assert.match(catalog.discovery,/signatures/);assert.equal(catalog.protocol,A.describe().protocol);
  catalog.actions['dim.setLength'].batchable=false;
  assert.equal(A.describe({detail:'index'}).actions['dim.setLength'].batchable,true);
  assert.deepEqual(state(f),before);
});

test('[agent/discovery-types] narrow signatures include transitive input and result types, not unrelated types',()=>{
  const A=fixture().api.agent,names=object=>Object.keys(object.types).sort();
  assert.deepEqual(names(A.describe({actions:['draw.start','draw.extend']})),
    ['DrawPlane','Pixel','PointRef','Position','ScreenPoint','ScreenStroke'].sort());
  assert.deepEqual(names(A.describe({actions:['dim.setLength']})),['BoneRef','DimensionResult','Length','PointRef','Slot'].sort());
  assert.deepEqual(names(A.describe({actions:['edit.move']})),
    ['MoveOptions','MoveScope','Pixel','PointRef','PointRefs','Position','ScreenPoint'].sort());
  assert.deepEqual(names(A.describe({actions:['line.info']})),['BoneRef','LineInfo','LineRef','PointRef','Position'].sort());
  assert.deepEqual(names(A.describe({actions:['edit.delete']})),['BoneRef','CurveId','LineRef','PointRef','Selectable'].sort());
  assert.deepEqual(A.describe({actions:[]}).types,{});
  assert.deepEqual(A.describe({actions:['draw.arc']}).types,{});
  const d=A.describe();
  for(const name of Object.keys(d.actions)) assert.deepEqual(A.describe({actions:[name]}).actions[name],d.actions[name]);
});

test('[agent/discovery-wire] demand-driven disclosure reduces actual bytes without hiding failure boundaries',t=>{
  const A=fixture().api.agent,bytes=v=>Buffer.byteLength(JSON.stringify(v)),full=A.describe(),
    index=A.describe({detail:'index'}),small=A.describe({actions:['dim.setLength']}),
    combined=A.describe({actions:['dim.setLength','draw.start','draw.extend']});
  assert.ok(bytes(index)<bytes(full)*.5);assert.ok(bytes(small)<bytes(full)*.3);
  assert.ok(bytes(combined)<bytes(full)*.35);assert.equal(index.actions['draw.arc'].type,'unsupported');
  assert.equal(index.actions['file.open'].batchable,false);
  assert.deepEqual(small.units,full.units);assert.deepEqual(small.transaction,full.transaction);
  t.diagnostic('DISCOVERY_BYTES '+JSON.stringify({full:bytes(full),index:bytes(index),length:bytes(small),drawingAndLength:bytes(combined)}));
});

test('[agent/discovery-round2-admission] invalid discovery is read-only; a discovered plan still obeys live version and atomic rejection',()=>{
  const f=fixture(),A=f.api.agent,before=state(f);
  for(const options of [null,[],{detail:'compact'},{detail:'typo'},{actions:[null]},{actions:Array(1)},
    {actions:['draw.start','invented']},{actions:'draw.start'},{index:true}])
    assert.equal(A.describe(options).code,'E-PRECOND');
  assert.deepEqual(state(f),before);
  const names=['draw.start','draw.extend','muscle.add'],catalog=A.describe({detail:'index',actions:names});
  assert.deepEqual(Object.keys(catalog.actions),names);
  const signatures=A.describe({actions:names}),observed=A.inspect();
  assert.equal(signatures.actions['draw.start'].inputs[0].type,'Position|ScreenStroke');
  const steps=[step('draw.start',[3,0,0]),step('draw.extend',O,[0,4,0]),step('muscle.add',{$from:0},{$from:1})];
  assert.equal(A.preview(steps).ok,true);assert.deepEqual(state(f),before);
  f.resize([777,555]);assert.equal(A.apply(steps,{ifRevision:observed.revision}).code,'E-STALE');
  assert.equal(f.api.snapshot().points.length,0);
  const result=A.apply(steps,{ifRevision:A.inspect().revision});assert.equal(result.ok,true);
  const muscle=result.data.steps.slice(0,2).map(r=>r.data),read=f.ok('line.info',muscle);near(read.length,5);
  assert.equal(read.drivingConstraints,false);
  const live=state(f),bad=A.apply([step('dim.setLength',muscle,5)],{ifRevision:live.revision});
  assert.equal(bad.ok,false);assert.deepEqual(state(f),live);geometry(f.api);
});

test('[muscle/reference-vs-driver] measurement adds no equation; sibling distance is already a separate explicit driving relation',()=>{
  const f=fixture(),[a,b]=star(f,[[3,0,0],[0,4,0]]),A=f.api.agent;
  const definition=f.ok('model.definition'),equations=f.ok('model.constraints');
  f.ok('muscle.add',a[1],b[1]);const live=state(f);
  const measured=f.ok('line.info',[a[1],b[1]]);near(measured.length,5);
  assert.equal(measured.drivingConstraints,false);assert.deepEqual(f.ok('model.constraints'),equations);
  assert.deepEqual(f.ok('model.definition'),definition);assert.deepEqual(state(f),live);
  // Not a new muscle dimension: this existing relation constrains sibling endpoints,
  // whether or not a chord has been drawn between them.
  f.ok('dim.setSibDist',a[1],b[1],5);
  assert.ok(f.ok('model.constraints').some(row=>row.kind==='distance' && row.value===5));
  f.ok('dim.setLength',a,4);const forward=f.ok('line.info',[a[1],b[1]]),reverse=f.ok('line.info',[b[1],a[1]]);
  near(forward.length,5);near(reverse.length,5);forward.vector.forEach((v,i)=>near(v,-reverse.vector[i]));
  assert.equal(A.inspect().state.muscles.length,1);geometry(f.api);
});

test('[muscle/reference-round2-path] signed branch paths cancel the common trunk, stay live, and allow zero measured length',()=>{
  const f=fixture(),trunk=f.ok('draw.start',[2,0,0]),a=f.ok('draw.extend',trunk,[2,3,0]),
    b=f.ok('draw.extend',trunk,[2,0,4]),c=f.ok('draw.extend',b,[3,0,4]);
  f.ok('muscle.add',a,c);const original=f.ok('model.constraints'),before=state(f),info=f.ok('line.info',[a,c]);
  near(info.length,Math.sqrt(26));assert.equal(info.expression.terms.length,3);
  assert.ok(info.expression.terms.every(term=>JSON.stringify(term.line)!==JSON.stringify([O,trunk])));
  const positions=new Map(f.api.snapshot().points.map(p=>[JSON.stringify(p.ref),p.position])),sum=[0,0,0];
  for(const {line,sign} of info.expression.terms) for(let i=0;i<3;i++)
    sum[i]+=sign*(positions.get(JSON.stringify(line[1]))[i]-positions.get(JSON.stringify(line[0]))[i]);
  sum.forEach((v,i)=>near(v,info.vector[i]));assert.deepEqual(state(f),before);
  const bad=f.api.agent.preview([step('dim.setSibDist',a,c,6)]);
  assert.equal(bad.code,'E-PRECOND');assert.equal(bad.params.need,'same-mother-points');
  assert.deepEqual(f.ok('model.constraints'),original);assert.deepEqual(state(f),before);
  const g=fixture(),[u,v]=star(g,[[3,0,0],[3,0,0]]);g.ok('muscle.add',u[1],v[1]);
  assert.equal(g.ok('line.info',[u[1],v[1]]).length,0);geometry(f.api);geometry(g.api);
});

test('[agent/groups] multi-length transaction rolls back a late conflict and preserves history',()=>{
  const f=fixture(),[a,b,c,d]=star(f,[[2,0,0],[0,3,0],[0,0,4],[-5,0,0]],{lengths:false});
  f.ok('dim.setLength',a,2);f.ok('dim.setLength',d,5);
  const A=f.api.agent,before=state(f),steps=[b,c,d].map(line=>step('rel.equalLength',a,line));
  for(const result of [A.preview(steps),A.apply(steps,{ifRevision:A.inspect().revision})]) {
    assert.equal(result.ok,false);assert.equal(result.code,'E-CONFLICT');
    assert.deepEqual(state(f),before,'no partial group, revision or history on late failure');
  }
  geometry(f.api);
});

test('[agent/groups] three shared-line angles stay relational through edits, detach, undo and reload',()=>{
  const f=fixture(),[a,b,c,d]=star(f,[[4,0,0],[1,4,0],[-3,2,1],[0,-2,4]]),A=f.api.agent;
  const steps=[step('rel.equalAngle',a,b,a,c),step('rel.equalAngle',a,c,a,d)];
  expectOk(A.preview(steps));expectOk(A.apply(steps,{ifRevision:A.inspect().revision}));
  assert.equal(f.api.snapshot().angleEqualities[0].terms.length,3);
  f.ok('dim.setAngle',a,b,Math.PI/3);
  for(const line of [b,c,d])near(f.ok('dim.angleInfo',a,line).value,Math.PI/3);
  const saved=f.ok('file.save');f.ok('rel.detachAngle',a,c);
  assert.equal(f.api.snapshot().angleEqualities[0].terms.length,2);
  f.ok('history.undo');assert.equal(f.ok('file.save'),saved);
  f.ok('file.new');f.ok('file.open',saved);geometry(f.api);
  assert.equal(f.api.snapshot().angleEqualities[0].terms.length,3);
});

test('[agent/groups] fold-to-sibling equality preserves supplementary vector cosine',()=>{
  const f=fixture(),[a,b]=star(f,[[4,0,0],[0,4,0]]),c=f.ok('draw.extend',a[1],[4,0,3]),child=[a[1],c];
  f.ok('rel.equalAngle',a,child,a,b);f.ok('dim.setAngle',a,b,Math.PI/3);
  near(f.ok('dim.angleInfo',a,child).value,Math.PI/3);
  const {snap}=geometry(f.api),pos=ref=>snap.points.find(p=>JSON.stringify(p.ref)===JSON.stringify(ref)).position;
  const u=pos(a[1]).map((x,i)=>x-pos(a[0])[i]),v=pos(child[1]).map((x,i)=>x-pos(child[0])[i]);
  near(u.reduce((sum,x,i)=>sum+x*v[i],0)/Math.hypot(...u)/Math.hypot(...v),-.5);
  assert.ok(f.api.snapshot().angleEqualities[0].terms.some(t=>t.sign===-1));
});
