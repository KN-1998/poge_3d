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
  reject('E-LOCKED', 'edit.move', [B], [25, 0, -3]);
  ok('history.undo');
  near(api.snapshot().points[2].position, [10, 0, -3]);
  assert.equal(api.snapshot().history.redo, 1);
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
  reject('E-UNSUPPORTED', 'draw.connect', O, B);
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