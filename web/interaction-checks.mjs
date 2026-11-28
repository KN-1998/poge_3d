// Observable interaction and transaction regressions; no solver-proof expectations.
import assert from 'node:assert/strict';
import { fixture as workbench } from './test-support.mjs';
import test from 'node:test';

const O = {path: []}, A = {path: ['A1']}, B = {path: ['A1', 'B1']};
const point = ref => ({t: 'point', ref});
const segment = ref => ({t: 'segment', ref});
const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
const near = (a, b) => a.forEach((v, i) => assert.ok(Math.abs(v-b[i]) < 1e-9, `${a} ≈ ${b}`));
function fixture() {
  const f = workbench();
  return {...f, draw() {
    assert.deepEqual(f.ok('draw.start', [10, 0, 0]), A);
    assert.deepEqual(f.ok('draw.extend', A, [10, 0, -3], 'base'), B);
  }};
}
test('blank drawing, first screen plane and cursor-anchored zoom', () => {
  const {api, ok, reject, project} = fixture();
  assert.equal(api.snapshot().tool, 'draw');
  reject('E-RANGE', 'draw.start', [0, 0, 0]);
  ok('view.orbit', {dyaw: .3, dpitch: -.4});
  const view = api.snapshot().view;
  assert.deepEqual(ok('draw.start', {from: [160, 130], at: [390, 190]}), A);
  const [o, a] = api.snapshot().points;
  near(project(o.position).slice(0, 2), [160, 130]);
  near(project(a.position).slice(0, 2), [390, 190]);
  assert.deepEqual(api.snapshot().view.frame, view.frame);
  near([dot(a.position, view.frame[2]), Math.abs(dot(a.frame[1], view.frame[2]))], [0, 1]);
  ok('view.zoom', 1.9, [390, 190]);
  near(project(a.position).slice(0, 2), [390, 190]);
  assert.equal(api.snapshot().history.undo, 1);
  const saved = api.snapshot().points, doc = JSON.parse(ok('file.save'));
  ok('history.undo');
  assert.equal(api.snapshot().points.length, 0);
  ok('history.redo');
  assert.deepEqual(api.snapshot().points, saved);
  ok('file.open', doc);
  assert.deepEqual(api.snapshot().points, saved);
  doc.seedFrame[0][0] = 2;
  assert.deepEqual(api.snapshot().points, saved);
  reject('E-FORMAT', 'file.open', doc);
});

test('first dimension preserves the first segment on screen and detaches action data', () => {
  const {api, ok, project} = fixture();
  ok('draw.start', {from: [123, 184], at: [290, 320]});
  ok('view.toBase', A);
  ok('view.orbit', {dyaw: .4, dpitch: .3});
  const positions = () => api.snapshot().points.map(p => project(p.position).slice(0, 2));
  const before = positions();
  const data = ok('dim.setLength', [O, A], 50);
  positions().forEach((p, i) => near(p, before[i]));
  data.ref[1].path[0] = 'changed';
  assert.deepEqual(api.snapshot().points[1].ref, A);
  ok('dim.setLength', [O, A], 55);
  assert.notDeepEqual(positions(), before);
});

test('root and child extend at the parent depth without changing the view', () => {
  const {api, ok, project} = fixture();
  ok('draw.start', [10, 0, 0]);
  ok('view.toBase', A); // O and A overlap in this view; the old root plane is edge-on.
  const fromBase = api.snapshot().view;
  const a2 = ok('draw.extend', O, {at: [250, 210]});
  let point = api.snapshot().points[2];
  near(project(point.position).slice(0, 2), [250, 210]);
  near([dot(point.position, fromBase.frame[2])], [0]);
  assert.equal(point.marker, null);
  assert.deepEqual(api.snapshot().view, fromBase);
  const b = ok('draw.extend', A, {at: [480, 240]});
  assert.deepEqual(b, B);
  assert.equal(api.snapshot().points[3].params.a.kind, 'dim', 'an explicitly faced parent base yields the D-16 right angle');
  ok('view.orbit', {dyaw: .4, dpitch: .3});
  const view = api.snapshot().view;
  ok('draw.extend', A, {at: [345, 205]});
  const {points} = api.snapshot(), free = points[4];
  near(project(free.position).slice(0, 2), [345, 205]);
  near([dot(free.position.map((v, i) => v - points[1].position[i]), view.frame[2])], [0]);
  assert.equal(free.marker, null);
  assert.deepEqual(api.snapshot().view, view);
  ok('edit.move', [a2], [1, 2, 3]);
  near(api.snapshot().points[2].position, [1, 2, 3]);
  ok('edit.move', [a2], {at: [260, 240]});
  point = api.snapshot().points[2];
  near(project(point.position).slice(0, 2), [260, 240]);
  near([dot(point.position.map((v, i) => v - [1, 2, 3][i]), view.frame[2])], [0]);
  ok('draw.extend', O, [1, 4, 0]); // Explicit 3D endpoints are not flattened to the screen.
  near(api.snapshot().points[5].position, [1, 4, 0]);
});

test('point references, ordered selection and labels', () => {
  const {api, ok, reject, draw} = fixture();
  draw();
  reject('E-PRECOND', 'label.rename', A, '   '); // UI selection is not a model-command input.
  ok('select.set', point(A));
  assert.deepEqual(api.snapshot().selection, [point(A)]);
  ok('label.rename', A, '骨架');
  ok('select.toggle', point(O)); ok('select.toggle', point(B));
  assert.deepEqual(api.snapshot().selection, [point(A), point(O), point(B)]);
  ok('select.subtree', A);
  assert.deepEqual(api.snapshot().selection, [point(A), point(B)]);
  ok('view.fit');
  ok('select.box', {x0: 800, y0: 600, x1: 0, y1: 0});
  assert.deepEqual(api.snapshot().selection, [point(O), point(A), point(B)]);
  reject('E-NOTFOUND', 'select.set', point({path: ['骨架']}));
});

test('hidden markers cannot be selected or removed, delete keeps surviving geometry', () => {
  const {api, ok, reject, draw} = fixture();
  draw(); const marker = api.snapshot().points[2].marker;
  ok('select.set', marker); ok('display.rightAngle', false);
  assert.deepEqual(api.snapshot().selection, []);
  reject('E-NOTFOUND', 'rel.remove', marker);
  ok('display.rightAngle', true);
  ok('rel.remove', marker);
  assert.equal(api.snapshot().points[2].params.a.kind, 'free');
  near(api.snapshot().points[2].position, [10, 0, -3]);
  ok('edit.delete', segment([A, B]));
  near(api.snapshot().points[1].position, [10, 0, 0]);
  assert.deepEqual(ok('draw.extend', A, [10, 0, -2]), {path: ['A1', 'B2']});
  ok('history.undo'); ok('history.undo');
  assert.deepEqual(api.snapshot().points[2].ref, B);
  ok('history.undo');
  assert.deepEqual(api.snapshot().points[2].marker, marker);
});

test('move edits free slots once, subtree follows, failures preserve history', () => {
  const {api, ok, reject, draw} = fixture();
  draw();
  ok('tool.set', 'select');
  reject('E-PRECOND', 'draw.extend', A, [10, 0, -2], 'unknown');
  ok('edit.move', [A, B], [20, 0, 0]);
  near(api.snapshot().points[2].position, [20, 0, -3]);
  ok('edit.move', [B], [25, 0, -4]);
  near(api.snapshot().points[2].position, [20, 0, -4]);
  ok('history.undo');
  ok('history.undo');
  near(api.snapshot().points[2].position, [10, 0, -3]);
  assert.equal(api.snapshot().history.redo, 2);
  ok('history.redo');
  near(api.snapshot().points[2].position, [20, 0, -3]);
});

test('versioned file roundtrip, structural validation and no session fields', () => {
  const {api, ok, reject, draw} = fixture();
  draw();
  const text = ok('file.save'), doc = JSON.parse(text);
  assert.deepEqual(Object.keys(doc), ['format', 'nextId', 'nodes']);
  assert.ok(!/position|frame|camera|view/.test(text));
  const saved = api.snapshot().points;
  ok('file.new'); ok('file.open', text);
  assert.deepEqual(api.snapshot().points, saved);
  assert.equal(ok('file.save'), text);
  doc.nodes[2].parent = 2;
  reject('E-FORMAT', 'file.open', doc);
  reject('E-FORMAT', 'file.open', '{');
  ok('draw.connect', O, B);
  ok('edit.disconnect', O, B);
  reject('E-UNSUPPORTED', 'face.create', [O, A, B]);
  reject('E-UNSUPPORTED', 'draw.arc');
});

test('explicit zero plane, collinear inheritance and derived root orientation', () => {
  const {api, ok, reject} = fixture();
  ok('draw.start', [10, 0, 0]);
  reject('E-DEGENERATE', 'model.rootFrame');
  reject('E-PRECOND', 'draw.extend', A, [13, 3, -2], 'zero');
  ok('draw.extend', A, [13, 0, -2], 'zero');
  const folded = api.snapshot().points[2];
  assert.equal(folded.params.a.kind, 'free');
  assert.equal(folded.params.b.value, 0);
  assert.equal(folded.marker, null);
  near(folded.frame[1], api.snapshot().points[1].frame[1]);
  near(ok('model.rootFrame')[0], [1, 0, 0]);
  const next = ok('draw.extend', B, folded.position.map((v, i) => v + 2 * folded.frame[2][i]));
  assert.deepEqual(next.path, ['A1','B1','C1']);
  assert.equal(api.snapshot().points[3].params.b.value, 0);
  const saved = ok('file.save');
  ok('file.open', saved);
  near(api.snapshot().points[3].frame[1], folded.frame[1]);
});

test('zero guide visibility and changeable controls', () => {
  const {api, ok, reject, draw} = fixture();
  draw();
  const guide = {t: 'guide', ref: A};
  ok('view.toBase', A);
  ok('select.set', guide);
  ok('display.zeroLine', false);
  assert.deepEqual(api.snapshot().selection, []);
  reject('E-NOTFOUND', 'select.set', guide);
  ok('display.zeroLine', true);
  ok('select.set', guide);
  ok('view.toZero', [A, B]);
  assert.deepEqual(api.snapshot().selection, []);
  ok('settings.set', { keys: {draw:'d'}, hit: {point: 9} });
  assert.equal(api.snapshot().settings.keys.draw, 'd');
  assert.equal(api.snapshot().settings.hit.point, 9);
  reject('E-PRECOND', 'settings.set', {keys: {draw: 'v'}});
  reject('E-RANGE', 'settings.set', {hit: {point: -1}});
});

test('angle diagnostics identify conflicting dimensions and retain the original state', () => {
  const {api, ok} = fixture();
  const a = [O, ok('draw.start', [10,0,0])], b = [O, ok('draw.extend', O, [0,0,10])];
  const doc = JSON.parse(ok('file.save'));
  for (const n of doc.nodes.slice(1)) for (const slot of ['a','b']) n[slot].kind = 'dim';
  ok('file.open', doc);
  const before = api.snapshot(), text = ok('file.save');
  const args = [a, b, Math.PI/3];
  const result = api.run('dim.setAngle', ...args);
  assert.equal(result.code, 'E-CONFLICT');
  const {action,requested,constraints,reason}=result.params;
  assert.equal(action,'dim.setAngle'); assert.equal(requested.value,Math.PI/3);
  assert.ok(reason && constraints.some(c=>c.kind==='fold') && constraints.some(c=>c.kind==='sibling'));
  assert.deepEqual(api.run('model.preview', 'dim.setAngle', ...args), result);
  assert.deepEqual(api.snapshot(), before);
  assert.equal(ok('file.save'), text);
  const cycle = JSON.parse(text);
  cycle.format="Poge3D.skeleton/2";
  for (const n of cycle.nodes.slice(1)) { n.phase = 0; n.angles = [{base:3-n.id,angle:Math.PI/2}]; }
  const invalid = api.run('file.open', cycle);
  assert.equal(invalid.code, 'E-CYCLE');
  assert.deepEqual(invalid.params.cycle, [a[1],b[1]]);
  assert.deepEqual(api.snapshot(), before);
});


test('parallel branch and numeric angle share one row; adding a contrary relation never edits it', () => {
  const {ok,reject}=fixture(), a=[O,ok('draw.start',[4,0,0])],b=[O,ok('draw.extend',O,[0,2,1])];
  ok('rel.parallel',b,a,'opposite');
  assert.deepEqual(JSON.parse(ok('file.save')).pairs,[{lines:[1,2],angle:Math.PI}]);
  reject('E-CONFLICT','rel.perpendicular',a,b);
  ok('dim.removeAngle',a,b); ok('rel.parallel',a,b,'same');
  near([ok('dim.angleInfo',a,b).value],[0]);
});

test('equal lengths are transitive across trees, follow a dimension, detach without moving, and reject unequal locks', () => {
  const states=[];
  for (const reverse of [false,true]) {
    const {ok,api,reject}=fixture(), a=[O,ok('draw.start',[4,0,0])], b=[O,ok('draw.extend',O,[0,4,0])], c=[b[1],ok('draw.extend',b[1],[0,4,4])];
    for (const pair of reverse ? [[c,b],[a,c]] : [[a,b],[b,c]]) ok('rel.equalLength',...pair);
    states.push(JSON.parse(ok('file.save')).equalLengths);
    ok('edit.move',[b[1]],[0,8,0]); near(api.snapshot().points.slice(1).map(p=>p.params.r.value),[8,8,8]);
    ok('dim.setLength',c,7);
    near(api.snapshot().points.slice(1).map(p=>p.params.r.value),[7,7,7]);
    reject('E-CONFLICT','dim.setLength',a,5);
    const text=ok('file.save'); ok('file.open',text); assert.equal(ok('file.save'),text);
    ok('rel.detachLength',c); ok('dim.setLength',a,5);
    near(api.snapshot().points.slice(1).map(p=>p.params.r.value),[5,5,7]);
  }
  assert.deepEqual(states,[[[1,2,3]],[[1,2,3]]]);
});

test('undo and redo invert only the calibration, preserving a later camera orbit',()=>{
  const {api,ok}=fixture();ok('draw.start',[10,0,0]);ok('view.pan',{dx:12,dy:-3});
  const initial=api.snapshot().view;ok('dim.setLength',[O,A],100);ok('view.orbit',{dyaw:.31,dpitch:.22});
  const after=api.snapshot().view;ok('history.undo');const undone=api.snapshot().view;
  near([undone.scale],[initial.scale]);near(undone.center,initial.center);assert.deepEqual(undone.frame,after.frame);
  ok('history.redo');assert.deepEqual(api.snapshot().view,after);
});

test('muscle validation is atomic for self, bone, duplicate, absent and malformed edges',()=>{
  const {ok,reject}=fixture();
  const a=ok('draw.start',[4,1,0]), b=ok('draw.extend',a,[5,2,3]);
  reject('E-PRECOND','muscle.add',a,a);
  reject('E-PRECOND','muscle.add',O,a);
  reject('E-PRECOND','muscle.add',b,a);
  reject('E-NOTFOUND','muscle.add',a,{path:['missing']});
  reject('E-NOTFOUND','muscle.remove',O,b);
  ok('muscle.add',O,b);
  reject('E-PRECOND','muscle.add',b,O);
  const doc=JSON.parse(ok('file.save'));
  for(const muscles of [null,{},[[0]],[[0,2,1]],[[0,0]],[[0,1]],[[0,99]],[[0,2],[2,0]],[['0',2]],[[0,2.5]]])
    reject('E-FORMAT','file.open',{...doc,muscles});
  ok('file.open',{...doc,muscles:[]});
  assert.equal('muscles' in JSON.parse(ok('file.save')),false);
});

test('muscle signed tree paths cancel the common mother chain at every geometry',()=>{
  const {ok,api}=fixture();
  const a=ok('draw.start',[4,1,2]), b=ok('draw.extend',a,[5,3,4]), c=ok('draw.extend',a,[2,2,1]);
  const d=ok('draw.extend',b,[8,2,5]), e=ok('draw.extend',O,[-2,4,3]);
  for(const edge of [[O,d],[c,d],[e,d],[b,c]]) ok('muscle.add',...edge);
  const verify=()=>{
    const before=api.snapshot(), saved=ok('file.save'), graph=ok('model.graph');
    assert.equal(graph.cycleRank,graph.edges-graph.vertices+graph.components);
    const pos=ref=>before.points.find(p=>JSON.stringify(p.ref)===JSON.stringify(ref)).position;
    for(const {points} of graph.links) {
      const info=ok('line.info',points), reverse=ok('line.info',[...points].reverse());
      const sum=info.expression.terms.reduce((s,{line,sign})=>s.map((v,k)=>v+sign*(pos(line[1])[k]-pos(line[0])[k])),[0,0,0]);
      near(sum,info.vector); near(reverse.vector,info.vector.map(v=>-v));
      assert.deepEqual(reverse.expression.terms,info.expression.terms.map(t=>({...t,sign:-t.sign})));
      assert.ok(Math.abs(Math.hypot(...sum)-info.length)<1e-9);
    }
    const common=ok('line.info',[c,d]).expression.terms;
    assert.equal(common.some(t=>JSON.stringify(t.line[1])===JSON.stringify(a)),false);
    assert.deepEqual(api.snapshot(),before); assert.equal(ok('file.save'),saved);
  };
  verify(); ok('edit.move',[e],[-3,5,7]); verify();
  // Distinct sibling points may coincide: topology survives a zero vector.
  const p=api.snapshot().points.find(p=>JSON.stringify(p.ref)===JSON.stringify(b)).position;
  ok('edit.move',[c],p); verify();
  near([ok('line.info',[b,c]).length],[0]);
});

test('muscle selection, deletion, branch cleanup and history share one model transaction',()=>{
  const {ok,api,reject}=fixture();
  const a=ok('draw.start',[4,0,1]), b=ok('draw.extend',a,[5,2,2]), c=ok('draw.extend',O,[-2,3,1]);
  ok('muscle.add',b,c); ok('muscle.add',O,b); ok('muscle.add',a,c);
  const saved=ok('file.save'), before=api.snapshot().points;
  ok('select.set',{t:'muscle',ref:[c,b]});
  assert.deepEqual(api.snapshot().selection,[{t:'muscle',ref:[b,c]}]);
  ok('edit.delete',api.snapshot().selection[0]);
  assert.deepEqual(api.snapshot().points,before); assert.equal(api.snapshot().muscles.length,2);
  assert.deepEqual(api.snapshot().selection,[]);
  ok('history.undo'); assert.equal(ok('file.save'),saved);
  ok('history.redo'); assert.equal(api.snapshot().muscles.length,2);
  ok('history.undo'); ok('edit.delete',point(a));
  assert.equal(api.snapshot().points.length,2); assert.equal(api.snapshot().muscles.length,0);
  reject('E-NOTFOUND','line.info',[b,c]);
  ok('history.undo'); assert.equal(ok('file.save'),saved);
});

test('muscle persistence canonicalizes edge ordering and migrates bone-only v3 documents',()=>{
  const {ok}=fixture();
  const a=ok('draw.start',[4,0,0]), b=ok('draw.extend',O,[0,4,0]), c=ok('draw.extend',O,[0,0,4]);
  ok('muscle.add',b,c); ok('muscle.add',c,a);
  const saved=ok('file.save'), graph=ok('model.graph'), doc=JSON.parse(saved);
  doc.muscles.reverse().forEach(edge=>edge.reverse());
  ok('file.open',doc); assert.equal(ok('file.save'),saved); assert.deepEqual(ok('model.graph'),graph);
  delete doc.muscles; doc.format='Poge3D.skeleton/3';
  ok('file.open',doc); assert.equal(JSON.parse(ok('file.save')).format,'Poge3D.skeleton/4');
  assert.equal(ok('model.graph').cycleRank,0);
});
