// Legacy direction/pose assertions below intentionally target definition.placement.
// Relative-structure regressions are separate and do not reuse world-pose expectations.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInThisContext } from 'node:vm';
import test from 'node:test';

const create = runInThisContext(readFileSync(new URL('./engine.js', import.meta.url), 'utf8') + '\ncreateWorkbench');
const O = {path: []}, A = {path: ['A1']}, B = {path: ['A1', 'B1']};
const point = ref => ({t: 'point', ref});
const segment = ref => ({t: 'segment', ref});
const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
const near = (a, b) => a.forEach((v, i) => assert.ok(Math.abs(v-b[i]) < 1e-9, `${a} ≈ ${b}`));
function fixture() {
  const {api, resize, project} = create();
  resize([800, 600]);
  const ok = (name, ...args) => {
    const result = api.run(name, ...args);
    assert.equal(result.ok, true, JSON.stringify(result));
    return result.data;
  };
  const reject = (code, name, ...args) => {
    const before = api.snapshot(), model = ok('file.save');
    assert.equal(api.run(name, ...args).code, code);
    assert.deepEqual(api.snapshot(), before);
    assert.equal(ok('file.save'), model);
  };
  const draw = () => {
    assert.deepEqual(ok('draw.start', [10, 0, 0]), A);
    assert.deepEqual(ok('draw.extend', A, [10, 0, -3], 'base'), B);
  };
  return {api, ok, reject, draw, project};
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

test('P2 base plane, relative dimensions and atomic one-step undo', () => {
  const {api, ok, reject, draw} = fixture();
  draw();
  const before = api.snapshot();
  assert.equal(before.history.undo, 2);
  assert.equal(before.view.mode, '3d');
  near(before.points[2].position, [10, 0, -3]);
  assert.equal(before.points[2].params.a.kind, 'dim');
  ok('dim.setLength', [O, A], 20);
  near(api.snapshot().points[2].position, [20, 0, -3]);
  assert.equal(api.snapshot().baseLength, 20);
  ok('history.undo');
  reject('E-RANGE', 'dim.setLength', [O, A], -2);
  reject('E-PRECOND', 'draw.extend', A, [20, 0, -3], 'base');
  ok('history.redo');
  ok('dim.setAngle', [A, B], [O, A], Math.PI / 3);
  assert.ok(Math.abs(api.snapshot().points[2].params.a.value - 2 * Math.PI/3) < 1e-12);
  ok('dim.setDihedral', [A, B], -Math.PI/2);
  assert.equal(api.snapshot().points[2].params.b.value, 3 * Math.PI/2);
  reject('E-PRECOND', 'dim.setLength', [O, B], 10);
});

test('point references, ordered selection and labels', () => {
  const {api, ok, reject, draw} = fixture();
  draw();
  reject('E-PRECOND', 'label.rename', A, '骨架');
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
  reject('E-PRECOND', 'draw.extend', A, [10, 0, -2]);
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
test('sibling angle is a directional equation; the driven end retains phase and length', () => {
  const {api, ok} = fixture();
  const first = ok('draw.start', [10, 0, 0]), second = ok('draw.extend', O, [0, 4, 4]);
  const tip = ok('draw.extend', first, [11, 3, 1]);
  const a = [O, first], b = [O, second], gamma = Math.PI/3;
  const at = ref => api.snapshot().points.find(p => JSON.stringify(p.ref) === JSON.stringify(ref));
  const measure = value => near([ok('dim.angleInfo', a, b).value], [value]);
  ok('dim.setAngle', a, b, gamma);
  measure(gamma);
  const doc = JSON.parse(ok('file.save'));
  assert.equal(doc.format, 'Poge3D.skeleton/4');
  assert.equal(doc.nodes[1].a.kind, 'free');
  assert.equal(doc.nodes[1].b.kind, 'free');
  assert.deepEqual(doc.pairs, [{lines:[1,2], angle:gamma}]);
  assert.deepEqual(at(first).freedom, {direction:1, length:true});
  assert.equal(at(first).params.a.kind, 'derived');
  const before = at(first).position, childBefore = at(tip).position;
  ok('edit.move', [second], [4, 0, 5]);
  measure(gamma);
  assert.notDeepEqual(at(first).position, before);
  assert.deepEqual(at(first).freedom, {direction:1, length:true});
  const history = api.snapshot().history.undo;
  const to = [2, 5, 8];
  const preview = ok('edit.movePreview', [first], to);
  assert.equal(api.snapshot().history.undo, history);
  ok('edit.move', [first], to);
  near(at(first).position, preview);
  assert.notDeepEqual(at(tip).position, childBefore);
  measure(gamma);
  const previous = at(first).position;
  ok('dim.setAngle', b, a, Math.PI/4);
  measure(Math.PI/4);
  assert.equal(JSON.parse(ok('file.save')).pairs.length, 1);
  ok('history.undo'); near(at(first).position, previous); measure(gamma);
  ok('history.redo'); measure(Math.PI/4);
  const text = ok('file.save');
  ok('file.new'); ok('file.open', text);
  measure(Math.PI/4); assert.equal(ok('file.save'), text);
  const beforeRemove = at(first).position;
  ok('dim.removeAngle', b, a); near(at(first).position, beforeRemove);
  assert.equal(at(first).params.a.kind, 'free');
  ok('history.undo');
  ok('edit.delete', segment(b)); near(at(first).position, beforeRemove);
  assert.equal(at(first).angles.length, 0);
});

test('undirected triangle closes without a dependency cycle; invalid repeated rows are atomic', () => {
  const {api, ok, reject} = fixture();
  const a = [O, ok('draw.start', [10, 0, 0])];
  const b = [O, ok('draw.extend', O, [0, 10, 0])];
  const c = [O, ok('draw.extend', O, [0, 0, 10])];
  const h = Math.PI/2;
  ok('dim.setAngle', a, b, h);
  ok('dim.setAngle', b, c, h);
  ok('dim.setAngle', c, a, h);
  for (const pair of [[a,b],[b,c],[a,c]]) near([ok('dim.angleInfo', ...pair).value], [h]);
  assert.equal(ok('model.definition').placement.dof,6); // three free lengths and three frame rotations, including a polar axis
  const model=JSON.parse(ok('file.save'));
  assert.deepEqual(model.pairs.map(r=>r.lines),[[1,2],[1,3],[2,3]]);
  model.pairs.push(model.pairs[0]);
  reject('E-FORMAT','file.open',model);
  const points = api.snapshot().points;
  ok('dim.removeAngle', b, a);
  api.snapshot().points.forEach((p, i) => near(p.position, points[i].position));
});

test('direct angle slots, real remaining freedom, and complete-segment state', () => {
  const {api, ok, reject, draw, project} = fixture(); draw();
  const a = [O,A], b = [A,B], guide = {t:'guide', ref:A};
  const locked = JSON.parse(ok('file.save'));
  for (const slot of ['r','a','b']) locked.nodes[1][slot].kind = 'dim';
  locked.format = 'Poge3D.skeleton/1';
  ok('file.open', locked); // old documents remain readable
  assert.ok(api.snapshot().points[1].worldFixed);
  ok('view.toBase', A);
  assert.equal(ok('dim.angleInfo', guide, b).kind, 'zero');
  ok('dim.setAngle', b, guide, Math.PI/2);
  assert.equal(api.snapshot().points[2].params.b.kind, 'dim');
  ok('dim.setLength', b, 3);
  assert.ok(api.snapshot().points[2].worldFixed);
  reject('E-LOCKED', 'edit.move', [B], [10, 0, 3]);
  ok('dim.remove', b, 'b');
  assert.equal(api.snapshot().points[2].worldFixed, false);
  const pixel = project([10, 3, 0]).slice(0,2);
  const preview = ok('edit.movePreview', [B], {at:pixel});
  assert.ok(Math.abs(preview[1] - 3) < 1e-5);
  ok('edit.move', [B], {at:pixel});
  near(api.snapshot().points[2].position, preview);
  near([ok('dim.angleInfo', a, b).value, api.snapshot().points[2].params.r.value], [Math.PI/2, 3]);
  ok('display.zeroLine', false);
  reject('E-NOTFOUND', 'dim.angleInfo', b, guide);
});

test('zero and straight sibling angles collapse direction without incorrectly locking length', () => {
  const {api, ok, reject} = fixture();
  const a = [O, ok('draw.start', [10, 0, 0])], b = [O, ok('draw.extend', O, [0, 5, 0])];
  for (const angle of [0, Math.PI]) {
    ok('dim.setAngle', a, b, angle);
    near([ok('dim.angleInfo', a, b).value], [angle]);
    assert.deepEqual(api.snapshot().points[1].freedom, {direction:0, length:true});
    const expected = [4, angle === 0 ? 8 : -8, 3];
    ok('edit.move', [a[1]], expected);
    near(api.snapshot().points[1].position, expected);
  }
  const lock = JSON.parse(ok('file.save'));
  delete lock.pairs;
  for (const n of lock.nodes.slice(1)) for (const slot of ['a','b']) n[slot].kind = 'dim';
  ok('file.open', lock);
  reject('E-CONFLICT', 'dim.setAngle', a, b, Math.PI/3);
});


test('sibling relations coexist with direct dimensions in a non-root parent frame', () => {
  const {api, ok, reject, draw} = fixture(); draw();
  const C = ok('draw.extend', A, [10, 4, 0]);
  const D = ok('draw.extend', O, [4, 5, 0]);
  const E = ok('draw.extend', D, [4, 5, 6]);
  const a = [O,A], b = [A,B], c = [A,C];
  ok('dim.setAngle', b, [D,E], Math.PI/3);
  near([ok('dim.angleInfo',b,[D,E]).value],[Math.PI/3]);
  ok('dim.removeAngle',b,[D,E]);
  ok('dim.setDihedral', c, Math.PI/2);
  ok('dim.setAngle', b, c, Math.PI/3);
  near([ok('dim.angleInfo', b, c).value, ok('dim.angleInfo', a, b).value], [Math.PI/3, Math.PI/2]);
  assert.equal(api.snapshot().points[2].params.a.kind, 'dim');
  reject('E-CONFLICT', 'dim.setDihedral', b, 0);
  const before = api.snapshot().points[2].position;
  ok('dim.remove', b, 'a');
  near(api.snapshot().points[2].position, before);
  ok('edit.move', [A], [11, 3, 7]);
  near([ok('dim.angleInfo', b, c).value], [Math.PI/3]);
});


function openA4(ok) {
  const rad = d => d * Math.PI/180, dim = value => ({kind:'dim', value}), free = value => ({kind:'free', value});
  const parent = {path:['A4']}, refs = [1,2,3].map(i => ({path:['A4', `B${i}`]}));
  const seg = refs.map(ref => [parent, ref]), joint = (id, parent, name, data) => ({id, parent, name, label:name, issued:0, ...data});
  const gamma = rad(60);
  ok('file.open', {format:'Poge3D.skeleton/2', nextId:5, nodes:[
    joint(0, null, 'O', {issued:4}), joint(1, 0, 'A4', {issued:3, r:dim(50), a:free(1.93), b:free(2.82)}),
    joint(2, 1, 'B1', {r:dim(30), a:free(1.079624863336702), b:dim(0)}),
    joint(3, 1, 'B2', {r:dim(30), a:dim(rad(110)), b:free(0), angles:[{base:2, angle:gamma}], phase:Math.PI}),
    joint(4, 1, 'B3', {r:dim(30), a:free(0), b:free(0), angles:[{base:2, angle:gamma},{base:3, angle:gamma}], phase:2.433164489100577}),
  ]});
  return { rad, refs, seg, gamma };
}

test('linked sibling drag respects downstream bounds and keeps the current intersection side', () => {
  const {api, ok, reject} = fixture();
  const {rad, refs, seg, gamma} = openA4(ok);
  const state = () => api.snapshot().points;
  const [, anchor] = state();
  const target = a => anchor.position.map((x, i) => x + 30 * (Math.sin(rad(a))*anchor.frame[0][i] + Math.cos(rad(a))*anchor.frame[2][i]));
  function move(a) {
    const text = ok('file.save'), history = api.snapshot().history;
    const preview = ok('edit.movePreview', [refs[0]], target(a));
    assert.equal(ok('file.save'), text);
    assert.deepEqual(api.snapshot().history, history);
    ok('edit.move', [refs[0]], target(a));
    assert.equal(api.snapshot().history.undo, history.undo+1);
    near(state()[2].position, preview);
    for (const [i,j] of [[0,1],[0,2],[1,2]]) near([ok('dim.angleInfo', seg[i], seg[j]).value], [gamma]);
    near([state()[2].params.b.value, state()[3].params.a.value], [0, rad(110)]);
    near(state().slice(2).map(p => p.params.r.value), [30,30,30]);
  }
  reject('E-LOCKED', 'edit.move', [refs[1]], target(70));
  move(30);
  assert.ok(Math.abs(state()[2].params.a.value - rad(50)) < 1e-7);
  move(167.21);
  const before = state()[4].position;
  move(167.22);
  const after = state()[4].position;
  assert.ok(Math.hypot(...after.map((x, i) => x-before[i])) < .04, 'B3 does not jump to its mirror solution');
  const kept = state();
  ok('history.undo'); near(state()[4].position, before);
  ok('history.redo'); assert.deepEqual(state(), kept);
  ok('file.open', ok('file.save')); assert.deepEqual(state(), kept);
  move(180);
  assert.ok(Math.abs(state()[2].params.a.value - rad(170)) < 1e-7);
});


test('A4 re-dimension uses the free meridian, preserves the other dimensions, and previews atomically', () => {
  const {api, ok} = fixture(), {rad, refs, seg, gamma} = openA4(ok);
  const text = ok('file.save'), before = api.snapshot();
  const args = [seg[0], seg[1], rad(20)];
  const expected = ok('model.preview', 'dim.setAngle', ...args);
  assert.equal(expected.changed, true);
  assert.ok(expected.moved.some(item=>JSON.stringify(item.ref)===JSON.stringify(refs[0])));
  assert.deepEqual(expected.moved.map(item => item.ref), refs);
  assert.deepEqual(api.snapshot(), before);
  assert.equal(ok('file.save'), text);
  assert.deepEqual(ok('dim.setAngle', ...args), expected.data);
  const actual = api.snapshot();
  assert.equal(actual.history.undo, before.history.undo + 1);
  const angle = (i,j) => ok('dim.angleInfo', seg[i], seg[j]).value;
  near([angle(0,1), angle(0,2), angle(1,2)], [rad(20), gamma, gamma]);
  near(actual.points.slice(2).map(p => p.params.r.value), [30,30,30]);
  near([actual.points[2].params.b.value, actual.points[3].params.a.value], [0, rad(110)]);
  assert.equal(actual.points[2].params.a.kind, 'free');
  ok('history.undo'); assert.equal(ok('file.save'), text);
  ok('history.redo'); assert.deepEqual(api.snapshot().points, actual.points);
  ok('file.open', ok('file.save')); assert.deepEqual(api.snapshot().points, actual.points);
});

test('exact point or group translation keeps non-target positions and reports fixed lengths', () => {
  const {api, ok, draw} = fixture(); draw();
  ok('dim.remove', [A,B], 'a');
  const c = ok('draw.extend', O, [1, 7, 0]);
  const before = api.snapshot(), delta = [2, 1, 0], target = [12, 1, 0], exact = { scope: 'exact' };
  near(ok('edit.movePreview', [A], target, exact), target);
  assert.deepEqual(api.snapshot(), before);
  ok('edit.move', [A], target, exact);
  near(api.snapshot().points[2].position, before.points[2].position);
  ok('history.undo');
  const plan = ok('model.preview', 'edit.translate', [A,c], delta);
  assert.deepEqual(plan.moved.map(e => e.ref), [A,c]);
  ok('edit.translate', [A,c], delta);
  const moved = api.snapshot();
  for (const [i, shift] of [[1,delta],[2,[0,0,0]],[3,delta]])
    near(moved.points[i].position, before.points[i].position.map((x, j) => x + shift[j]));
  ok('history.undo');
  ok('edit.translate', [A,c], delta, 'subtree');
  near(api.snapshot().points[2].position, before.points[2].position.map((x, j) => x + delta[j]));
  ok('dim.setLength', [A,B], 3);
  const locked = api.snapshot(), text = ok('file.save');
  const args = [[A], [5,0,0]];
  const result = api.run('edit.translate', ...args);
  assert.equal(result.code, 'E-CONFLICT');
  assert.deepEqual(result.params.ref, B);
  assert.equal(result.params.reason, 'fixed-length');
  assert.equal(result.params.constraints[0].value, 3);
  assert.deepEqual(api.run('model.preview', 'edit.translate', ...args), result);
  assert.deepEqual(api.snapshot(), locked);
  assert.equal(ok('file.save'), text);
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


test('equivalent angle and perpendicular inputs persist identical equations and subsequent edits', () => {
  const states=[];
  for (const reverse of [false,true]) {
    const {ok,api}=fixture(), a=[O,ok('draw.start',[4,0,0])], b=[O,ok('draw.extend',O,[0,4,0])], c=[O,ok('draw.extend',O,[0,0,4])];
    const pairs=reverse ? [[c,b],[c,a],[b,a]] : [[a,b],[a,c],[b,c]];
    for (const pair of pairs) reverse ? ok('rel.perpendicular',...pair) : ok('dim.setAngle',...pair,Math.PI/2);
    const doc=JSON.parse(ok('file.save'));
    assert.ok(doc.nodes.every(n=>!('angles' in n || 'phase' in n)));
    const count=api.snapshot().history.undo;
    ok('rel.perpendicular',b,a); assert.equal(api.snapshot().history.undo,count);
    ok('file.open',doc); ok('dim.setAngle',b,a,Math.PI/3);
    states.push({equations:doc.pairs,positions:api.snapshot().points.map(p=>p.position)});
  }
  assert.deepEqual(states[0].equations,states[1].equations);
  states[0].positions.forEach((p,i)=>near(p,states[1].positions[i]));
});

test('cross-branch constraint moves a free ancestor of a rigid bent arm, never the common frame', () => {
  const {api,ok}=fixture(), a=ok('draw.start',[0,0,5]), b=ok('draw.extend',a,[2,0,5]), ref=ok('draw.extend',O,[5,0,0]);
  const doc=JSON.parse(ok('file.save'));
  for (const n of doc.nodes.slice(1)) for (const key of ['r','a','b']) n[key].kind='dim';
  doc.nodes[1].a.kind='free'; ok('file.open',doc);
  const before=api.snapshot().points;
  ok('rel.perpendicular',[a,b],[O,ref]);
  const now=api.snapshot().points;
  assert.notDeepEqual(now[1].position,before[1].position);
  near(now[3].position,before[3].position);
  near([ok('dim.angleInfo',[a,b],[O,ref]).value],[Math.PI/2]);
  near([now[2].params.a.value,now[2].params.b.value],[before[2].params.a.value,before[2].params.b.value]);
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


test('underconstrained order chooses who gives way this time, not who owns the equation', () => {
  const rows=[];
  for (const reverse of [false,true]) {
    const {ok,api}=fixture(), a=[O,ok('draw.start',[3,0,0])], b=[O,ok('draw.extend',O,[2,2,0])];
    const before=api.snapshot().points;
    ok('rel.perpendicular',...(reverse ? [b,a] : [a,b]));
    const after=api.snapshot().points, fixed=reverse ? 1 : 2, moved=3-fixed;
    near(after[fixed].position,before[fixed].position);
    assert.notDeepEqual(after[moved].position,before[moved].position);
    rows.push(JSON.parse(ok('file.save')).pairs);
  }
  assert.deepEqual(rows[0],rows[1]);
});

// Definition fixtures deliberately edit only the saved dimension slots, not solver caches.
function dimensioned(ok, locks) {
  const doc=JSON.parse(ok('file.save'));
  locks.forEach((slots,i)=>{ for (const slot of slots) doc.nodes[i+1][slot].kind='dim'; });
  ok('file.open',doc);
}
test('definition counts pose, not dimensions on screen; endpoint and twist are distinct',()=>{
  const {ok,api}=fixture(), info=()=>ok('model.definition').placement;
  assert.equal(info().state,'empty');
  const a=[O,ok('draw.start',[0,0,5])], b=[a[1],ok('draw.extend',a[1],[2,0,5])];
  dimensioned(ok,['ra','rab']);
  assert.equal(info().dof,1); assert.equal(info().state,'under');
  assert.deepEqual(api.snapshot().points.map(e=>[e.worldFixed,e.frameFixed]),[[true,true],[true,false],[false,false]]);
  dimensioned(ok,['b','']); assert.equal(info().state,'full'); assert.equal(info().dof,0);
  ok('dim.remove',b,'r'); assert.equal(info().lengthDof,1); assert.equal(info().angularDof,0);
  assert.deepEqual(api.snapshot().points.map(e=>e.worldFixed),[true,true,false]);
  ok('dim.setLength',b,2); ok('dim.remove',a,'a'); assert.equal(info().dof,1);
  assert.equal(api.snapshot().points[2].worldFixed,false);
});
test('equal length has one scalar; redundant dimensions and contradictory requests are separate from freedom',()=>{
  const {ok,api}=fixture(), a=[O,ok('draw.start',[2,0,0])], b=[O,ok('draw.extend',O,[0,2,0])];
  ok('rel.equalLength',a,b); assert.equal(ok('model.definition').placement.lengthDof,1);
  ok('dim.setLength',b,2); const before=api.snapshot(), open=ok('file.save');
  const {placement:definition}=ok('model.preview','dim.setLength',a,2).definition;
  assert.equal(definition.state,'over'); assert.equal(definition.mobility,'under'); assert.equal(definition.dof,4);
  assert.deepEqual(definition.redundant,[{reason:'shared-length-dimensions',refs:[a[1],b[1]],excess:1}]);
  assert.deepEqual(api.snapshot(),before); assert.equal(ok('file.save'),open);
  const failure=api.run('model.preview','dim.setLength',a,3); assert.equal(failure.params.candidateState,'infeasible');
  assert.deepEqual(api.run('dim.setLength',a,3),failure); assert.deepEqual(api.snapshot(),before);
  ok('dim.setLength',a,2); assert.deepEqual(ok('model.definition').placement,definition);
  ok('history.undo'); assert.deepEqual(ok('model.definition').placement,before.definition.placement);
  ok('history.redo'); ok('file.open',ok('file.save')); assert.deepEqual(api.snapshot().definition.placement,definition);
  ok('dim.remove',b,'r'); assert.equal(ok('model.definition').placement.state,'under');
});
test('free references carry their own motion; a right angle costs one direction and parallel costs two',()=>{
  for (const reverse of [false,true]) {
    const {api,ok}=fixture(), a=[O,ok('draw.start',[2,0,0])], b=[O,ok('draw.extend',O,[0,2,0])];
    const pair=reverse?[b,a]:[a,b], info=()=>ok('model.definition').placement;
    ok('dim.setAngle',...pair,Math.PI/2); assert.equal(info().dof,5);
    const steps=api.snapshot().history.undo; ok('rel.perpendicular',...pair.toReversed());
    assert.equal(api.snapshot().history.undo,steps); assert.deepEqual(info().redundant,[]);
    for (const gamma of [0,Math.PI]) {
      ok('dim.setAngle',...pair,gamma); assert.equal(info().dof,4); assert.equal(info().state,'under');
      dimensioned(ok,['r','r']); assert.equal(info().angularDof,2); assert.ok(api.snapshot().points.slice(1).every(p=>!p.worldFixed));
      ok('dim.remove',a,'r'); ok('dim.remove',b,'r');
    }
    dimensioned(ok,['rab','r']); assert.equal(info().state,'full'); assert.ok(api.snapshot().points.every(p=>p.worldFixed));
  }
});
test('fixed latitudes have one phase difference even at a tangent; near singular is not proof of redundancy',()=>{
  const {ok}=fixture(), a=[O,ok('draw.start',[2,0,0])], b=[O,ok('draw.extend',O,[2,0,0])];
  dimensioned(ok,['ra','ra']); ok('rel.parallel',a,b,'same');
  assert.equal(ok('model.definition').placement.dof,1); assert.equal(ok('model.definition').placement.state,'under');
  const doc=JSON.parse(ok('file.save')); doc.nodes[1].a.kind=doc.nodes[2].a.kind='free';
  doc.nodes[1].a.value=doc.nodes[2].a.value=0; ok('file.open',doc);
  const info=ok('model.definition').placement; assert.equal(info.state,'undetermined'); assert.equal(info.dof,null);
  assert.deepEqual(info.redundant,[]); assert.ok(info.issues.some(i=>i.reason==='polar-boundary'));
});
test('independent fixed reference planes isolate a tangent without inventing a redundant constraint',()=>{
  const {ok,api}=fixture(); const a=[O,ok('draw.start',[1,0,0])], b=[O,ok('draw.extend',O,[0,1,0])];
  const c=[O,ok('draw.extend',O,[1,1,0])]; dimensioned(ok,['rab','rab','r']);
  ok('dim.setAngle',c,a,Math.PI/4); ok('dim.setAngle',c,b,Math.PI/4);
  assert.equal(ok('model.definition').placement.state,'full'); assert.equal(ok('model.definition').placement.dof,0);
  assert.ok(api.snapshot().points.every(p=>p.worldFixed));
  ok('rel.perpendicular',a,b); const d=ok('model.definition').placement;
  assert.equal(d.state,'over'); assert.equal(d.mobility,'full'); assert.equal(d.redundant[0].reason,'invariant-angle');
});

test('a transitive antiparallel chain implies its closing angle regardless of insertion order',()=>{
  for (const reverse of [false,true]) {
    const {ok}=fixture(), lines=[[O,ok('draw.start',[3,0,0])],[O,ok('draw.extend',O,[-3,0,0])],[O,ok('draw.extend',O,[3,0,0])]];
    const doc=JSON.parse(ok('file.save')), pairs=[{lines:[1,2],angle:Math.PI},{lines:[1,3],angle:0},{lines:[2,3],angle:Math.PI}];
    doc.pairs=reverse?pairs.toReversed():pairs; ok('file.open',doc);
    const d=ok('model.definition').placement; assert.equal(d.state,'over'); assert.equal(d.dof,5);
    assert.deepEqual(d.redundant,[{reason:'implied-angle',refs:lines.slice(1).map(l=>l[1])}]);
  }
});
test('an unsupported inverse is not an overdefined model or an overdefined request',()=>{
  const {ok,api}=fixture(), a=ok('draw.start',[0,0,5]), b=ok('draw.extend',a,[2,0,5]), ref=ok('draw.extend',O,[5,0,0]);
  dimensioned(ok,['r','rab','rab']); const before=api.snapshot(), args=[[a,b],[O,ref]];
  const result=api.run('model.preview','rel.perpendicular',...args);
  assert.equal(result.code,'E-SOLVE'); assert.equal(result.params.candidateState,'undetermined');
  assert.deepEqual(api.run('rel.perpendicular',...args),result); assert.deepEqual(api.snapshot(),before);
});

test('a coplanar angular triangle is still rigid up to three rotations, independent of traversal',()=>{
  const {ok}=fixture(), xyz=[[1,0,0],[0,1,0],[1,1,0]];
  ok('draw.start',xyz[0]); for (const v of xyz.slice(1)) ok('draw.extend',O,v);
  dimensioned(ok,['r','r','r']); const doc=JSON.parse(ok('file.save'));
  doc.pairs=[{lines:[1,2],angle:Math.PI/2},{lines:[2,3],angle:Math.PI/4},{lines:[3,1],angle:Math.PI/4}];
  for (const pairs of [doc.pairs,doc.pairs.toReversed()]) {
    ok('file.open',{...doc,pairs}); const d=ok('model.definition').placement;
    assert.deepEqual([d.state,d.dof,d.redundant,d.issues],['under',3,[],[]]);
  }
});
test('a meridian against its normal is invariant, not a dimension at zero derivative',()=>{
  const {ok}=fixture(), a=[O,ok('draw.start',[1,0,0])], b=[O,ok('draw.extend',O,[0,1,0])];
  dimensioned(ok,['rb','rab']); ok('rel.perpendicular',a,b);
  const d=ok('model.definition').placement; assert.deepEqual([d.state,d.dof,d.redundant[0].reason],['over',1,'invariant-angle']);
});
test('A4 triangle closes on its meridian/latitude base without using a rank at the drag boundary',()=>{
  const {ok,api}=fixture(), {refs}=openA4(ok), initial=ok('model.definition').placement;
  assert.deepEqual([initial.dof,initial.angularDof,initial.issues],[3,3,[]]);
  const parent=api.snapshot().points[1], target=parent.position.map((x,i)=>x+30*parent.frame[2][i]);
  const preview=ok('model.preview','edit.move',[refs[0]],target); assert.deepEqual(preview.definition.placement,initial);
  ok('edit.move',[refs[0]],target); near([api.snapshot().points[2].params.a.value],[50*Math.PI/180]);
  assert.deepEqual(ok('model.definition').placement,initial);
});
test('adding a later root child does not replace the first naturally formed plane',()=>{
  const {ok}=fixture(); ok('draw.start',[1,0,0]); ok('draw.extend',A,[1,1,0]);
  const frame=ok('model.rootFrame'); ok('draw.extend',O,[0,0,1]); assert.deepEqual(ok('model.rootFrame'),frame);
});

test('a four-cycle without a proved diagonal returns its refs, never a generic rank',()=>{
  const {ok}=fixture(); ok('draw.start',[1,0,0]);
  for (const xyz of [[0,1,0],[-1,0,0],[0,-1,0]]) ok('draw.extend',O,xyz);
  dimensioned(ok,['r','r','r','r']); const doc=JSON.parse(ok('file.save'));
  doc.pairs=[[1,2],[2,3],[3,4],[1,4]].map(lines=>({lines,angle:Math.PI/2}));
  ok('file.open',doc); const d=ok('model.definition').placement;
  assert.deepEqual([d.state,d.dof,d.redundant],['undetermined',null,[]]);
  assert.equal(d.issues[0].reason,'unreduced-angle-block'); assert.equal(d.issues[0].refs.length,4);
});

const field120=()=>JSON.parse(readFileSync(new URL('./fixtures/paired-branches.json',import.meta.url),'utf8'));
const childLine=(parent,name)=>[{path:[parent]},{path:[parent,name]}];
test('live A1/A2 model: editing through a parallel copy closes the same phase tree',()=>{
  const h=2*Math.PI/3, lines=['B1','B2','B3'].map(b=>childLine('A1',b)), copy=childLine('A2','B1');
  let expected;
  for (const [other,reverse,opposite] of [[copy,false,false],[copy,true,false],[lines[1],false,false],[copy,false,true]]) {
    const {ok,api,reject}=fixture(), d=field120();
    if (opposite) d.pairs.find(r=>r.lines.includes(6)).angle=Math.PI;
    ok('file.open',d); const before=ok('file.save'), args=reverse?[other,lines[2]]:[lines[2],other];
    const target=opposite?Math.PI-h:h, pre=ok('model.preview','dim.setAngle',...args,target);
    assert.equal(before,ok('file.save')); assert.equal(ok('model.definition').placement.dof,4);
    ok('dim.setAngle',...args,target); const saved=ok('file.save'), info=ok('model.definition').placement;
    assert.deepEqual(info,pre.definition.placement); assert.deepEqual([info.state,info.dof,info.redundant,info.issues],['under',3,[],[]]);
    const measured=(a,b)=>ok('dim.angleInfo',a,b).value;
    near(lines.map((l,i)=>measured(l,lines[(i+1)%3])),[h,h,h]);
    near(lines.map(l=>measured(l,[O,l[0]])),Array(3).fill(Math.PI/2));
    near(lines.map((l,i)=>measured(l,childLine('A2',['B2','B1','B3'][i]))),[0,opposite?Math.PI:0,0]);
    near([measured(...args)],[target]); const points=api.snapshot().points.slice(1,5).flatMap(p=>p.position);
    if (expected) near(points,expected); else expected=points;
    const alternative=other===copy?lines[1]:copy;
    reject('E-CONFLICT','dim.setAngle',lines[2],alternative,Math.PI/4);
    ok('history.undo'); assert.equal(ok('file.save'),before); ok('history.redo'); assert.equal(ok('file.save'),saved);
    ok('file.open',saved); assert.deepEqual(ok('model.definition').placement,info); near([measured(...args)],[target]);
  }
});
test('the same 120-degree edit fully locks a skeleton with its global orientation pinned',()=>{
  const {ok,api}=fixture(), d=field120();
  for (const [id,k] of [[1,'a'],[1,'b'],[2,'b']]) d.nodes[id][k].kind='dim';
  ok('file.open',d); assert.equal(ok('model.definition').placement.dof,1);
  ok('dim.setAngle',childLine('A1','B3'),childLine('A2','B1'),2*Math.PI/3);
  assert.equal(ok('model.definition').placement.state,'full'); assert.equal(ok('model.definition').placement.dof,0);
  assert.ok(api.snapshot().points.every(p=>p.worldFixed));
});

// Oracle uses only exported world-frame axes; never reads a solve pivot or its residual.
function matrixDocument(count) {
  const {ok}=fixture(); ok('draw.start',[2,1,1]);
  for (let i=1;i<count;i++) ok('draw.extend',O,[2+i,1-i,2+i%2]);
  return JSON.parse(ok('file.save'));
}
function checkWorld(api,doc) {
  const points=api.snapshot().points;
  for (const {lines:[a,b],angle} of doc.pairs) {
    const [u,v]=[a,b].map(i=>points[i].frame[2]);
    const sine=Math.hypot(...u.map((_,k)=>u[(k+1)%3]*v[(k+2)%3]-u[(k+2)%3]*v[(k+1)%3]));
    near([Math.atan2(sine,dot(u,v))],[angle]);
  }
  for (const group of doc.equalLengths ?? []) near(group.map(i=>points[i].params.r.value),group.map(()=>points[group[0]].params.r.value));
}
const lineAt=id=>[O,{path:[`A${id}`]}];
for (const shape of ['chain','star','fork']) for (const anchor of [0,1,4]) for (const reverse of [false,true])
  test(`signed quotient + independent length group: ${shape}, pin=${anchor}, reverse=${reverse}`,()=>{
    const {api,ok,reject}=fixture(), doc=matrixDocument(5), sign=[0,1,-1,-1,1], h=1.19;
    const edges={chain:[[1,2],[2,3],[3,4]],star:[[1,2],[1,3],[1,4]],fork:[[1,2],[2,3],[2,4]]}[shape];
    doc.pairs=edges.map(([a,b])=>({lines:[a,b],angle:sign[a]===sign[b]?0:Math.PI}));
    doc.pairs.push({lines:[2,5],angle:Math.PI-h});
    if (reverse) doc.pairs.reverse().forEach(r=>r.lines.reverse());
    if (anchor) for (const k of ['a','b']) doc.nodes[anchor][k].kind='dim';
    doc.equalLengths=[[1,2,3,4,5]]; doc.nodes[1].r.kind='dim';
    ok('file.open',doc); checkWorld(api,doc); const def=ok('model.definition').placement; assert.equal(def.dof,anchor?1:3);
    const args=[lineAt(1),lineAt(5)]; reject('E-CONFLICT','dim.setAngle',...args,h+.1);
    const before=ok('file.save'); ok('dim.setAngle',...args,h); assert.equal(ok('model.definition').placement.state,'over');
    ok('history.undo'); assert.equal(ok('file.save'),before); ok('history.redo'); ok('file.open',ok('file.save'));
    checkWorld(api,JSON.parse(ok('file.save')));
    const closing=shape==='star'?[2,4]:[1,3]; reject('E-CONFLICT','dim.setAngle',...closing.map(lineAt),sign[closing[0]]===sign[closing[1]]?Math.PI:0);
  });
for (const free of [true,false]) for (const root of [0,2,4]) for (const shape of ['star','chain'])
  test(`angular forest: ${free?'sphere':'latitude'}, pin=${root}, ${shape}`,()=>{
    const {api,ok}=fixture(), doc=matrixDocument(5), h=[.81,1.24,.97,1.6];
    for (const n of doc.nodes.slice(1)) {
      n.r.kind='dim'; if (!free) { n.a.kind='dim'; n.a.value=1.38; }
      if (n.id===root) { n.a.kind=n.b.kind='dim'; }
    }
    const edges=shape==='star'?[[3,1],[3,2],[3,4],[3,5]]:[[1,4],[4,3],[3,2],[2,5]];
    doc.pairs=edges.map((lines,i)=>({lines,angle:h[i]})); ok('file.open',doc); checkWorld(api,doc);
    const count=free?(root?4:6):(root?0:1);
    assert.equal(ok('model.definition').placement.dof,count); const pair=edges[2].map(lineAt), val=1.07;
    const p=ok('model.preview','dim.setAngle',...pair,val); ok('dim.setAngle',...pair,val); assert.deepEqual(p.definition.placement,ok('model.definition').placement);
    checkWorld(api,JSON.parse(ok('file.save'))); assert.equal(p.definition.placement.dof,count);
  });
test('latitude cycle and two pins: verify every chord, never accept a half-solved candidate',()=>{
  const {api,ok,reject}=fixture(), doc=matrixDocument(4), b=[.12,.91,1.86,2.24];
  for (const n of doc.nodes.slice(1)) {n.a.kind='dim'; n.a.value=Math.PI/2; n.b.value=b[n.id-1];}
  doc.pairs=[[1,3],[2,3],[2,4],[1,4]].map(([a,c])=>({lines:[a,c],angle:Math.abs(b[a-1]-b[c-1])}));
  for (const pins of [[],[1],[1,2]]) {
    for (const id of pins) doc.nodes[id].b.kind='dim'; ok('file.open',doc); checkWorld(api,doc);
    reject(pins.length===2?'E-CONFLICT':'E-SOLVE','dim.setAngle',lineAt(1),lineAt(4),1.01);
  }
  for (const n of doc.nodes.slice(1)) n.a.value=.2;
  reject('E-CONFLICT','file.open',doc);
});

for (const flip of [false,true]) test(`distant perpendicular through a signed parent, reversed=${flip}`,()=>{
  const {api,ok,reject}=fixture(), doc=field120(), parent=[O,{path:['A2']}], child=childLine('A1','B1');
  ok('file.open',doc); const before=ok('file.save'), args=flip?[parent,child]:[child,parent];
  ok('model.preview','rel.perpendicular',...args); assert.equal(ok('file.save'),before);
  ok('rel.perpendicular',...args); checkWorld(api,JSON.parse(ok('file.save')));
  assert.equal(ok('model.definition').placement.state,'over'); // already entailed by fold and antiparallel
  const rel=api.snapshot().relations.find(r=>r.kind==='space' && r.type==='perpendicular');
  assert.ok(rel); reject('E-CONFLICT','rel.parallel',...args,'same');
  ok(rel.remove.action,...rel.remove.args); checkWorld(api,doc);
  assert.equal(api.snapshot().relations.some(r=>r.kind==='space' && r.type==='perpendicular'),false);
});
test('a tree of perpendiculars between distant free tips uses independent world directions',()=>{
  const {api,ok}=fixture(), parents=[ok('draw.start',[3,0,0]),ok('draw.extend',O,[0,4,0]),ok('draw.extend',O,[0,0,5]),ok('draw.extend',O,[2,2,2])];
  const tips=parents.map((p,i)=>[p,ok('draw.extend',p,[[4,1,0],[3,4,0],[0,3,5],[2,2,6]][i])]);
  const dof=ok('model.definition').placement.dof;
  for (const tip of tips.slice(1)) ok('rel.perpendicular',tips[0],tip);
  assert.equal(ok('model.definition').placement.dof,dof-3);
  const saved=ok('file.save'); checkWorld(api,JSON.parse(saved)); ok('file.open',saved); checkWorld(api,JSON.parse(saved));
});

test('driving either parallel end reaches the target and moves no unrelated point',()=>{
  for (const side of ['same','opposite']) for (const id of [1,2]) {
    const {ok,api}=fixture(), doc=matrixDocument(3); ok('file.open',doc);
    ok('rel.parallel',lineAt(1),lineAt(2),side);
    for (const [i,r] of [[1,5],[2,6]]) ok('dim.setLength',lineAt(i),r);
    const before=api.snapshot().points, [x,y,z]=before[id].position, target=[-y,x,z];
    const args=[[before[id].ref],target], preview=ok('model.preview','edit.move',...args);
    near(ok('edit.movePreview',...args),target); ok('edit.move',...args);
    const pts=api.snapshot().points; near(pts[id].position,target); near(pts[3].position,before[3].position);
    near(pts[3-id].position,target.map(v=>v*(side==='same'?1:-1)*(id===1?6/5:5/6)));
    assert.equal(preview.moved.length,2); ok('file.open',ok('file.save')); near(api.snapshot().points[id].position,target);
  }
});
test('free follower stays put if possible, otherwise picks the nearest point on its angle circle',()=>{
  for (const target of [[0,0,4],[0,3,4]]) {
    const {ok,api}=fixture(); const a=ok('draw.start',[4,0,0]), b=ok('draw.extend',O,[0,5,0]);
    ok('rel.perpendicular',[O,a],[O,b]); ok('dim.setLength',[O,b],5);
    ok('edit.move',[a],target); const pts=api.snapshot().points; near(pts[1].position,target);
    // Orthogonal projection of old +Y onto the plane normal to the new driver.
    near(pts[2].position,target[1]===0?[0,5,0]:[0,4,-3]);
  }
});
test('closed triangle with a fourth arm: all input orders, at every prefix and after reopen',()=>{
  function* permutations(xs){ if (!xs.length) yield []; for (const x of xs) for(const tail of permutations(xs.filter(i=>i!==x))) yield [x,...tail]; }
  const pairs=[[1,2],[1,3],[2,3],[1,4]], doc=matrixDocument(4);
  for(const values of [[Math.PI/2,Math.PI/2,Math.PI/2,Math.acos(1/Math.sqrt(3))],[1.2,1.3,1.4,.8]]) for(const order of permutations([0,1,2,3])) {
    const {ok,api}=fixture(); ok('file.open',doc); const rows=[];
    for(const i of order){ const lines=pairs[i], angle=values[i]; ok('dim.setAngle',...lines.map(lineAt),angle); rows.push({lines,angle}); checkWorld(api,{pairs:rows}); }
    ok('file.open',ok('file.save')); checkWorld(api,{pairs:rows});
  }
});
test('a complete nonparallel direction block retains three rotations; four lengths stay free',()=>{
  const {ok,api}=fixture(); const doc=matrixDocument(4); ok('file.open',doc); const pts=api.snapshot().points;
  for (let i=1;i<=4;i++) for(let j=i+1;j<=4;j++) ok('dim.setAngle',lineAt(i),lineAt(j),Math.acos(dot(pts[i].frame[2],pts[j].frame[2])));
  const d=ok('model.definition').placement; assert.deepEqual([d.dof,d.angularDof,d.issues],[7,3,[]]);
});
test('undo and redo invert only the calibration, preserving a later camera orbit',()=>{
  const {api,ok}=fixture();ok('draw.start',[10,0,0]);ok('view.pan',{dx:12,dy:-3});
  const initial=api.snapshot().view;ok('dim.setLength',lineAt(1),100);ok('view.orbit',{dyaw:.31,dpitch:.22});
  const after=api.snapshot().view;ok('history.undo');const undone=api.snapshot().view;
  near([undone.scale],[initial.scale]);near(undone.center,initial.center);assert.deepEqual(undone.frame,after.frame);
  ok('history.redo');assert.deepEqual(api.snapshot().view,after);
});

const liveCrossParent = () => JSON.parse(readFileSync(new URL('./fixtures/live-cross-parent.json',import.meta.url),'utf8'));
test('live browser: a fold closes the same world dot-product triangle across parent frames',()=>{
  const {ok,api}=fixture(); ok('file.open',liveCrossParent());
  const a=[O,A], b=[A,{path:['A1','B2']}], c=[O,{path:['A2']}];
  const before=api.snapshot(), saved=ok('file.save');
  const preview=ok('model.preview','rel.perpendicular',a,b);
  assert.equal(ok('file.save'),saved); assert.deepEqual(api.snapshot(),before);
  ok('rel.perpendicular',a,b);
  for(const pair of [[a,b],[a,c],[b,c]]) near([ok('dim.angleInfo',...pair).value],[Math.PI/2]);
  assert.equal(ok('model.definition').placement.dof,6);
  const after=api.snapshot().points;
  for(const i of [1,3]) near(after[i].position,before.points[i].position);
  ok('file.open',ok('file.save'));
  api.snapshot().points.forEach((p,i)=>near(p.position,after[i].position));
  assert.deepEqual(preview.definition.placement,ok('model.definition').placement);
});

function* permutations(xs){ if (!xs.length) yield []; for (const x of xs) for(const tail of permutations(xs.filter(i=>i!==x))) yield [x,...tail]; }
test('second audit: world angle equations ignore parent topology, insertion and endpoint order',()=>{
  for (const parents of [[0,0,0],[0,0,1],[0,1,2]]) for (const order of permutations([0,1,2]))
    for (const reverse of [false,true]) for (const mirror of [-1,1]) {
      const {ok,api}=fixture(), refs=[O], positions=[[0,0,0]], lines=[];
      for (let i=0;i<3;i++) {
        const dir=[[3,1,2],[-1,4,2],[2,-1,3]][i].map((v,k)=>k===2?v*mirror:v);
        const end=positions[parents[i]].map((v,k)=>v+dir[k]);
        const ref=i?ok('draw.extend',refs[parents[i]],end):ok('draw.start',end);
        refs.push(ref);positions.push(end);lines.push([refs[parents[i]],ref]);
      }
      const edges=[[0,1],[0,2],[1,2]], values=[1.2,1.3,1.4], applied=[];
      for (const i of order) {
        const [a,b]=edges[i], pair=(reverse?[b,a]:[a,b]).map(k=>lines[k]);
        // Fold annotations measure the internal joint angle, not the directed axes.
        const fold=parents[a]===b+1 || parents[b]===a+1;
        ok('dim.setAngle',...pair,fold?Math.PI-values[i]:values[i]); applied.push(i);
        const pts=api.snapshot().points;
        for (const j of applied) {const [u,v]=edges[j]; near([dot(pts[u+1].frame[2],pts[v+1].frame[2])],[Math.cos(values[j])]);}
        ok('file.open',ok('file.save'));
      }
      assert.equal(ok('model.definition').placement.dof,6);
      const pts=api.snapshot().points;
      assert.ok(pts.slice(1).every(p=>!p.worldFixed),'a rigid direction triangle still has world rotations and free radii');
      for (const line of lines) ok('dim.setLength',line,4);
      assert.equal(ok('model.definition').placement.dof,3);
      assert.ok(api.snapshot().points.slice(1).every(p=>!p.worldFixed));
      assert.equal(ok('model.definition').dof,0);
      assert.equal(ok('model.definition').mobility,'full');
      assert.ok(api.snapshot().points.slice(1).every(p=>p.fixed));
    }
});
test('second audit: anchored cross-parent triangle certifies each fixed segment and unlocks on removal',()=>{
  const {ok,api}=fixture(); ok('file.open',liveCrossParent());
  const a=[O,A], b=[A,{path:['A1','B2']}], c=[O,{path:['A2']}];
  ok('rel.perpendicular',a,b);
  const doc=JSON.parse(ok('file.save'));
  for(const n of doc.nodes.slice(1)) n.r.kind='dim';
  for(const n of [doc.nodes[1],doc.nodes[3]]) {n.a.kind='dim';n.b.kind='dim';}
  ok('file.open',doc);
  assert.equal(ok('model.definition').placement.dof,0);
  assert.ok(api.snapshot().points.every(p=>p.worldFixed));
  ok('dim.remove',b,'r'); assert.equal(api.snapshot().points[2].worldFixed,false);
  const kept=api.snapshot().points.map(p=>p.position); ok('dim.removeAngle',b,c);
  api.snapshot().points.forEach((p,i)=>near(p.position,kept[i]));
  assert.equal(api.snapshot().points[2].worldFixed,false);
});

test('third audit: exact joint translation validates the new equation set, not stale axes',()=>{
  const {ok,api}=fixture(); const a=ok('draw.start',[10,0,0]), b=ok('draw.extend',O,[0,10,0]);
  ok('rel.perpendicular',[O,a],[O,b]);
  ok('edit.translate',[a,b],[-10,-10,0],'exact');
  near(api.snapshot().points[1].position,[0,-10,0]); near(api.snapshot().points[2].position,[-10,0,0]);
  assert.equal(ok('model.definition').placement.dof,5);
});
test('third audit: equivalent perpendicular annotations share equations and diagnostics are read-only',()=>{
  const {ok,api,reject}=fixture(); ok('file.open',liveCrossParent());
  const a=[O,A], b=[A,{path:['A1','B2']}]; const saved=ok('file.save');
  ok('rel.perpendicular',a,b); const equations=ok('model.diagnostics').equations;
  ok('file.open',saved); ok('dim.setAngle',b,a,Math.PI/2);
  assert.deepEqual(ok('model.diagnostics').equations,equations);
  const before=api.snapshot(); const d=ok('model.diagnostics'); d.events.length=0; d.equations.length=0;
  assert.deepEqual(api.snapshot(),before); assert.deepEqual(ok('model.diagnostics').equations,equations);
  reject('E-NOTFOUND','not.an.action');
  const failure=api.run('not.an.action'); failure.params.action='tampered';
  assert.equal(ok('model.diagnostics').events.at(-1).params.action,'not.an.action');
  assert.equal(ok('model.diagnostics').events.at(-1).code,'E-NOTFOUND');
  for(let i=0;i<70;i++) ok('tool.set',i%2?'select':'draw');
  const events=ok('model.diagnostics').events; assert.equal(events.length,64);
  assert.equal(events.at(-1).sequence-events[0].sequence,63);
  assert.equal(ok('model.diagnostics').solver.complete,false);
});

test('solution certificates separate isolated mirror roots, tangency and inconsistency',()=>{
  for (const mirror of [-1,1]) {
    const {ok,api}=fixture(), a=[O,ok('draw.start',[1,0,0])], b=[O,ok('draw.extend',O,[0,1,0])];
    const c=[O,ok('draw.extend',O,[1,1,mirror])]; dimensioned(ok,['rab','rab','r']);
    ok('dim.setAngle',c,a,Math.PI/3); ok('dim.setAngle',c,b,Math.PI/3);
    let d=ok('model.definition').placement;
    assert.equal(d.mobility,'full'); assert.equal(d.dof,0);
    assert.deepEqual(d.solution,{existence:'satisfied',consistency:'consistent',uniqueness:'multiple',cardinality:'finite',proof:'sphere-elimination',binaryChoices:1});
    assert.ok(api.snapshot().points.every(p=>p.worldFixed));
    const before=api.snapshot(), saved=ok('file.save');
    const impossible=api.run('model.preview','dim.setAngle',c,a,Math.PI/9);
    assert.equal(impossible.code,'E-CONFLICT'); assert.equal(impossible.params.candidateSolution.consistency,'inconsistent');
    assert.deepEqual(api.snapshot(),before); assert.equal(ok('file.save'),saved);
    ok('dim.setAngle',c,a,Math.PI/4); ok('dim.setAngle',c,b,Math.PI/4);
    d=ok('model.definition').placement; assert.equal(d.solution.uniqueness,'unique');
    assert.equal(d.solution.cardinality,'one');
    ok('history.undo'); assert.equal(ok('model.definition').placement.solution.uniqueness,'multiple');
    ok('history.redo'); assert.equal(ok('model.definition').placement.solution.uniqueness,'unique');
    ok('rel.perpendicular',a,b); d=ok('model.definition').placement;
    assert.equal(d.state,'over'); assert.equal(d.solution.existence,'satisfied');
    assert.equal(d.solution.uniqueness,'unique','a redundant equation does not make the set empty');
  }
});

test('a witnessed nonchordal closure crosses mother chains without dependency failure',()=>{
  const {ok,api}=fixture(), refs=[O], xyz=[[2,1,3],[-1,2,2],[2,-3,1],[3,2,-1]], positions=[[0,0,0]];
  for (let i=0;i<4;i++) {
    const end=positions[i].map((v,k)=>v+xyz[i][k]);
    refs.push(i?ok('draw.extend',refs[i],end):ok('draw.start',end)); positions.push(end);
  }
  dimensioned(ok,['r','r','r','r']); const doc=JSON.parse(ok('file.save'));
  const axes=api.snapshot().points.map(p=>p.frame[2]);
  doc.nodes.slice(2).forEach(n=>n.a.kind='dim');
  doc.pairs=[{lines:[1,4],angle:Math.acos(dot(axes[1],axes[4]))}];
  ok('file.open',doc); const snapshot=api.snapshot();
  const d=ok('model.definition').placement; assert.equal(d.solution.existence,'satisfied');
  assert.equal(d.solution.uniqueness,'undetermined'); assert.equal(d.dof,null);
  assert.deepEqual(ok('model.diagnostics').solver.blocks,[[1,2,3,4]]);
  snapshot.points.forEach((p,i)=>near(p.position,positions[i]));
  const bad=structuredClone(doc); bad.pairs[0].angle+=.1;
  const rejected=api.run('file.open',bad);
  assert.equal(rejected.code,'E-SOLVE'); assert.equal(rejected.params.candidateSolution.existence,'undetermined');
  assert.deepEqual(api.snapshot(),snapshot);
  ok('file.open',ok('file.save')); api.snapshot().points.forEach((p,i)=>near(p.position,positions[i]));
});

test('fixed-frame meridians share sphere equations and retain the oriented half-plane',()=>{
  for (const phase of [0,.7,2.2,5.5]) for (const side of [-1,1]) {
    const {ok,api}=fixture(), dir=[Math.cos(phase),Math.sin(phase),0];
    const a=[O,ok('draw.start',dir)], b=[O,ok('draw.extend',O,[0,0,side])];
    dimensioned(ok,['rb','rab']);
    const saved=ok('file.save'), fixed=api.snapshot().points[2].position;
    const preview=ok('model.preview','dim.setAngle',a,b,Math.PI/3);
    assert.equal(ok('file.save'),saved);
    ok('dim.setAngle',a,b,Math.PI/3);
    const snap=api.snapshot(), u=snap.points[1].frame[2];
    near([dot(u,dir),u[2]],[Math.sqrt(3)/2,side/2]);
    near(snap.points[2].position,fixed);
    assert.equal(ok('model.diagnostics').solver.domain,'world-dot-products');
    assert.equal(snap.definition.placement.mobility,'full'); assert.equal(snap.definition.placement.solution.uniqueness,'unique');
    assert.deepEqual(preview.definition.placement,snap.definition.placement);
    ok('file.open',ok('file.save')); near(api.snapshot().points[1].frame[2],u);
    ok('dim.removeAngle',a,b); assert.equal(ok('model.definition').placement.dof,1);
  }
});

test('one equation compiler is used before and after adding pair annotations; pinned lines cannot drag',()=>{
  const {ok,reject}=fixture(), a=[O,ok('draw.start',[3,1,2])], b=[O,ok('draw.extend',O,[1,3,1])];
  dimensioned(ok,['rab','rab']);
  const before=ok('model.definition').placement; assert.equal(before.solution.uniqueness,'unique');
  assert.equal(ok('model.diagnostics').solver.domain,'world-dot-products');
  reject('E-LOCKED','edit.move',[a[1]],[1,1,1]);
  const angle=ok('dim.angleInfo',a,b).value; ok('dim.setAngle',a,b,angle);
  const after=ok('model.definition').placement; assert.equal(after.state,'over');
  assert.deepEqual(after.solution,before.solution);
  reject('E-LOCKED','edit.move',[a[1]],[1,1,1]);
  ok('dim.removeAngle',a,b); assert.deepEqual(ok('model.definition').placement,before);
});

test('parallel substitution preserves the meridian half-space and diagnoses its contradiction',()=>{
  const {ok,api}=fixture(), a=[O,ok('draw.start',[1,0,1])], b=[O,ok('draw.extend',O,[-1,0,-1])];
  dimensioned(ok,['rb','rab']); const before=api.snapshot();
  const no=api.run('rel.parallel',a,b,'same');
  assert.equal(no.code,'E-CONFLICT'); assert.equal(no.params.candidateSolution.consistency,'inconsistent');
  assert.deepEqual(api.snapshot(),before);
  ok('rel.parallel',a,b,'opposite'); assert.equal(ok('model.definition').placement.mobility,'full');
  assert.equal(ok('model.definition').placement.solution.uniqueness,'unique');
  api.snapshot().points.forEach((p,i)=>near(p.position,before.points[i].position));
});


test('muscle edges close graph cycles without secretly adding equations or changing skeleton freedom',()=>{
  const {api,ok,reject}=fixture();
  const a=ok('draw.start',[4,0,0]), b=ok('draw.extend',O,[0,4,0]), c=ok('draw.extend',O,[0,0,4]);
  const before=ok('model.definition').placement;
  ok('muscle.add',a,b); ok('muscle.add',b,c); ok('muscle.add',c,a);
  const graph=ok('model.graph');
  assert.deepEqual([graph.vertices,graph.edges,graph.components,graph.cycleRank],[4,6,1,3]);
  assert.equal(ok('model.definition').placement.dof,before.dof);
  assert.equal(api.snapshot().muscles.length,3);
  reject('E-PRECOND','muscle.add',b,a);
  const saved=ok('file.save'); ok('file.open',saved); assert.equal(ok('file.save'),saved);
  ok('muscle.remove',a,b); assert.equal(ok('model.graph').cycleRank,2);
  ok('history.undo'); assert.equal(ok('model.graph').cycleRank,3);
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

test('muscle previews are read-only and unsupported driving constraints are explicitly rejected',()=>{
  const {ok,api,reject}=fixture();
  const a=ok('draw.start',[4,1,0]), b=ok('draw.extend',O,[0,2,4]);
  const before=api.snapshot(), saved=ok('file.save');
  const preview=ok('model.preview','muscle.add',a,b);
  assert.equal(preview.changed,true); assert.deepEqual(preview.moved,[]);
  assert.equal(preview.nodeCount,before.points.length);
  assert.deepEqual(api.snapshot(),before); assert.equal(ok('file.save'),saved);
  ok('muscle.add',a,b);
  assert.equal(ok('line.info',[a,b]).drivingConstraints,false);
  for(const [action,...args] of [
    ['dim.setLength',[a,b],5],['rel.parallel',[O,a],[a,b],'same'],
    ['rel.perpendicular',[O,a],[a,b]],['rel.equalLength',[O,a],[a,b]],
    ['dim.setAngle',[O,a],[a,b],Math.PI/3]
  ]) {
    reject('E-UNSUPPORTED',action,...args);
    assert.equal(api.run(action,...args).params.reason,'muscle-constraints-not-implemented');
  }
});


test('muscle topology remains independent of supported bone constraint completeness',()=>{
  for(const locked of [false,true]) {
    const {ok,api}=fixture();
    assert.deepEqual(ok('model.graph'),{vertices:0,edges:0,components:0,cycleRank:0,cycles:[],links:[]});
    const a=ok('draw.start',[3,2,4]), b=ok('draw.extend',O,[-3,1,2]), c=ok('draw.extend',a,[2,4,5]);
    if(locked) dimensioned(ok,['rab','rab','rab']);
    const before=api.snapshot(), nodes=JSON.parse(ok('file.save')).nodes;
    for(const edge of [[a,b],[b,c],[O,c]]) ok('muscle.add',...edge);
    const after=api.snapshot();
    assert.deepEqual(after.definition.placement,before.definition.placement);
    assert.deepEqual(JSON.parse(ok('file.save')).nodes,nodes,'no stored bone equation or parameter changes');
    after.points.forEach((p,i)=>{
      near(p.position,before.points[i].position);
      p.frame.forEach((axis,j)=>near(axis,before.points[i].frame[j]));
      assert.equal(p.worldFixed,before.points[i].worldFixed);
    });
    assert.equal(ok('model.graph').cycleRank,3);
    if(locked) assert.ok(after.points.slice(1).every(p=>p.worldFixed));
  }
});

const tetrahedron=()=>JSON.parse(readFileSync(new URL('./fixtures/relative-tetrahedron.json',import.meta.url),'utf8'));
test('live relative tetrahedron: rigid structure, three world rotations, no geometry mutation',()=>{
  const {ok,api}=fixture(); ok('file.open',tetrahedron()); const saved=ok('file.save');
  const d=ok('model.definition');
  assert.deepEqual([d.scope,d.mobility,d.dof,d.lengthDof,d.angularDof],['relative-structure','full',0,0,0]);
  assert.deepEqual([d.placement.mobility,d.placement.dof],['under',3]);
  assert.ok(api.snapshot().points.slice(1).every(p=>p.fixed && !p.worldFixed));
  assert.equal(d.solution.proof,'intrinsic-sphere-graph-quotient');
  assert.equal(ok('model.diagnostics').definition.dof,0);
  assert.deepEqual(ok('model.preview','dim.setLength',[O,A],60).definition,d);
  assert.equal(ok('file.save'),saved);
  for(const m of api.snapshot().muscles) near([m.length],[60]);
});
test('relative rigidity unlocks by angle or length, and undo/save reopen restore the same proof',()=>{
  const {ok,api}=fixture(); ok('file.open',tetrahedron());
  const lines=api.snapshot().points.slice(1).map(p=>[p.parent,p.ref]);
  ok('dim.removeAngle',lines[0],lines[1]);
  assert.deepEqual([ok('model.definition').mobility,ok('model.definition').dof],['under',1]);
  assert.ok(api.snapshot().points.slice(1).every(p=>!p.fixed));
  ok('history.undo'); assert.equal(ok('model.definition').dof,0);
  ok('rel.detachLength',lines[1]); assert.equal(ok('model.definition').lengthDof,1);
  assert.equal(ok('model.definition').mobility,'under');
  ok('history.undo'); const d=ok('model.definition');
  ok('file.open',ok('file.save')); assert.deepEqual(ok('model.definition'),d);
});
test('muscle cycles alone do not certify rigidity; removal does not erase driving dimensions',()=>{
  const {ok}=fixture(), doc=tetrahedron(); delete doc.pairs;
  ok('file.open',doc); assert.equal(ok('model.graph').cycleRank,3);
  assert.deepEqual([ok('model.definition').mobility,ok('model.definition').dof],['under',3]);
  ok('file.open',tetrahedron()); const d=ok('model.definition');
  const bare=tetrahedron(); delete bare.muscles; ok('file.open',bare);
  assert.deepEqual(ok('model.definition'),d);
});
test('relative single rod and signed collinear bundles use a two-dimensional rotation orbit',()=>{
  for(const angle of [0,Math.PI]) {
    const {ok,api}=fixture(), a=[O,ok('draw.start',[3,0,0])]; ok('dim.setLength',a,3);
    assert.equal(ok('model.definition').dof,0); assert.equal(ok('model.definition').placement.dof,2);
    const b=[O,ok('draw.extend',O,[0,4,0])]; ok('dim.setLength',b,4);
    assert.equal(ok('model.definition').dof,1);
    ok('dim.setAngle',a,b,angle);
    assert.equal(ok('model.definition').dof,0); assert.ok(api.snapshot().points.every(p=>p.fixed));
    ok('dim.removeAngle',a,b); assert.equal(ok('model.definition').dof,1);
  }
});
test('relative Gram rigidity survives planar tangency, whole rotations and node relabeling',()=>{
  for(const angle of [Math.PI/3,Math.PI/2,2*Math.PI/3]) {
    const {ok,api}=fixture(), lines=[O];
    for(const pos of [[1,0,0],[0,1,0],[0,0,1]]) {
      const ref=lines.length===1?ok('draw.start',pos):ok('draw.extend',O,pos);
      const line=[O,ref]; lines.push(line); ok('dim.setLength',line,1);
    }
    for(const [i,j] of [[1,2],[1,3],[2,3]]) ok('dim.setAngle',lines[i],lines[j],angle);
    assert.equal(ok('model.definition').dof,0);
    const doc=JSON.parse(ok('file.save'));
    doc.seedFrame=[[0,1,0],[0,0,1],[1,0,0]];
    for(const n of doc.nodes) if(n.id) {n.name='A'+(4-n.id);n.label=n.name;}
    ok('file.open',doc); assert.equal(ok('model.definition').dof,0);
    assert.ok(api.snapshot().points.every(p=>p.fixed));
  }
});
test('relative hinge and separate rigid direction pairs retain internal freedom',()=>{
  const {ok}=fixture(), lines=[];
  for(const pos of [[2,1,0],[0,2,1],[-1,0,2],[1,-2,0]]) {
    const ref=lines.length?ok('draw.extend',O,pos):ok('draw.start',pos);
    const line=[O,ref]; lines.push(line); ok('dim.setLength',line,3);
  }
  ok('dim.setAngle',lines[0],lines[1],Math.PI/2);
  ok('dim.setAngle',lines[2],lines[3],Math.PI/2);
  assert.equal(ok('model.definition').dof,3);
  ok('dim.setAngle',lines[1],lines[2],Math.PI/2);
  assert.equal(ok('model.definition').dof,2);
  ok('dim.setAngle',lines[0],lines[2],Math.PI/2);
  assert.equal(ok('model.definition').dof,1);
  ok('dim.setAngle',lines[1],lines[3],Math.PI/3);
  assert.equal(ok('model.definition').dof,0);
});
test('mixed frame restrictions are not declared flexible from a relaxed graph',()=>{
  const {ok}=fixture(), a=[O,ok('draw.start',[3,0,1])], b=[O,ok('draw.extend',O,[1,3,1])];
  dimensioned(ok,['ra','r']);
  const d=ok('model.definition');
  assert.equal(d.dof,null); assert.equal(d.mobility,'undetermined');
  assert.ok(d.issues.some(i=>i.reason==='relative-domain-not-certified'));
  assert.ok(d.placement.dof>0);
  ok('dim.setAngle',a,b,Math.PI/3); assert.equal(ok('model.definition').dof,0);
});
