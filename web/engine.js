// Agent API contract: see the header comment in the generated HTML (web/shell.html).
// Relative geometry and the shared action registry. Frames use column vectors.
const PI = Math.PI, TAU = 2 * PI, EPS = 1e-12, ANGLE = 1e-11;
const X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1], O = [0, 0, 0], I = [X, Y, Z];
const add = (a, b) => a.map((v, i) => v + b[i]);
const sub = (a, b) => a.map((v, i) => v - b[i]);
const mul = (a, s) => a.map(v => v * s);
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const cross = ([x, y, z], [a, b, c]) => [y*c-z*b, z*a-x*c, x*b-y*a];
const norm = a => Math.hypot(...a);
const unit = a => mul(a, 1 / norm(a));
const world = (f, v) => add(add(mul(f[0], v[0]), mul(f[1], v[1])), mul(f[2], v[2]));
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const wrap = v => v < 0 ? (v % TAU + TAU) % TAU : v % TAU || 0;
const rotate = (v, axis, a) => add(add(mul(v, Math.cos(a)), mul(cross(axis, v), Math.sin(a))), mul(axis, dot(axis, v) * (1 - Math.cos(a))));
const slots = ['r', 'a', 'b'];
const finite = Number.isFinite;
const vector = (v, size) => Array.isArray(v) && v.length === size && v.every(finite);
const assert = (condition, code, params = {}) => { if (!condition) throw { code, params }; };
const serialize = JSON.stringify;
const point = ref => ({ t: 'point', ref });
const inside = (ref, branch) => branch.path.every((part, i) => ref.path[i] === part);
const selectionRoots = items => items.filter(item => !items.some(other => other !== item && inside(item.ref, other.ref)));
const guide = ref => ({ t: 'guide', ref });
const controls = () => ({ keys: { draw: 'l', select: 'v', fit: 'f', remove: 'delete', undo: 'ctrl+z', redo: 'ctrl+y' },
  hit: { point: 7, touch: 14, segment: 6, marker: 5, drag: 4 } });
const root = () => ({ id: 0, parent: null, name: 'O', label: 'O', issued: 0 });
const FORMAT = 'Poge3D.skeleton/2', LEGACY = 'Poge3D.skeleton/1';
const empty = () => ({ format: FORMAT, nextId: 1, nodes: [] });
const front = () => ({ mode: '3d', frame: [X, Z, mul(Y, -1)], center: O, scale: 4, target: null });
const param = (value, kind = 'free') => ({ kind, value });

function relative(frame, a, b) {
  const c = Math.cos(a), s = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
  return [[cb*c, sb*c, -s], [-sb, cb, 0], [cb*s, sb*s, c]].map(v => world(frame, v));
}

function inverse(parent, p, previousB = 0) {
  assert(vector(p, 3), 'E-RANGE', { slot: 'end' });
  const [x, y, z] = parent.f.map(axis => dot(axis, sub(p, parent.p)));
  const rho = Math.hypot(x, y), r = Math.hypot(rho, z);
  assert(finite(r) && r >= EPS, 'E-RANGE', { slot: 'r' });
  return [r, Math.atan2(rho, z), rho > EPS ? wrap(Math.atan2(y, x)) : previousB];
}

function depthName(depth, number) {
  let letter = '';
  while (depth) {
    depth--;
    letter = String.fromCharCode(65 + depth % 26) + letter;
    depth = Math.floor(depth / 26);
  }
  return letter + number;
}

const direction = (a, b) => relative(I, a, b)[2];
const azimuth = (x, y, fallback) => Math.hypot(x, y) > EPS ? wrap(Math.atan2(y, x)) : fallback;
const anglesOf = ([x, y, z], b) => [Math.atan2(Math.hypot(x, y), z), azimuth(x, y, b)];
const siblingAngle = (u, v) => Math.atan2(norm(cross(u, v)), dot(u, v));
const local = (f, v) => f.map(axis => dot(axis, v));
const TOL = 2e-9;

// Polar interval of unit directions at angle gamma to a direction at polar a.
function polarRange(a, gamma) {
  const z = Math.cos(a) * Math.cos(gamma), dz = Math.sin(a) * Math.sin(gamma);
  return [Math.acos(clamp(z + dz, -1, 1)), Math.acos(clamp(z - dz, -1, 1))];
}

// All directional equations are in the common parent's frame. Intersect
// the unit sphere with the affine planes, leaving a sphere, circle, or point(s).
function angularSpace(n, bases) {
  const normals = [], siblings = n.angles ?? [];
  let center = O, radius = 1, forward = null;
  const conflict = (condition, reason, details) => {
    if (!condition) assert(false, 'E-CONFLICT', { node: n.id, reason, ...details });
  };
  const plane = (axis, offset, sine) => {
    const left = normals.reduce((v, u) => sub(v, mul(u, dot(u, v))), axis);
    const len = norm(left), gap = offset - dot(axis, center);
    if (len <= ANGLE) { conflict(Math.abs(gap) <= TOL, 'inconsistent-equations', { residual: Math.abs(gap) }); return; }
    const u = mul(left, 1 / len), step = gap / len;
    conflict(Math.abs(step) <= radius + TOL, 'direction-outside-domain', { required: Math.abs(step), available: radius });
    center = add(center, mul(u, step));
    const abs = Math.min(radius, Math.abs(step));
    radius = !normals.length && sine !== undefined ? sine : Math.sqrt((radius - abs) * (radius + abs));
    normals.push(u);
  };
  for (let i = 0; i < siblings.length; i++) {
    const v = siblings[i].angle;
    plane(bases[i][2], Math.cos(v), v === 0 || v === PI ? 0 : Math.sin(v));
  }
  if (n.a.kind === 'dim') plane(Z, Math.cos(n.a.value), n.a.value === PI ? 0 : Math.sin(n.a.value));
  if (n.b.kind === 'dim') {
    const b = n.b.value;
    forward = [Math.cos(b), Math.sin(b), 0];
    plane(cross(Z, forward), 0);
  }
  conflict(normals.length < 3 || radius <= TOL, 'no-unit-direction', { residual: radius });
  const flatten = v => normals.reduce((out, u) => sub(out, mul(u, dot(u, out))), v);
  const pick = (hint, fallback) => {
    if (radius <= EPS || normals.length === 3) {
      conflict(!forward || dot(center, forward) >= -TOL, 'opposite-zero-ray');
      return unit(center);
    }
    let tangent = flatten(hint);
    if (norm(tangent) < EPS) tangent = flatten(fallback);
    if (norm(tangent) < EPS) tangent = I.map(flatten).sort((a, b) => norm(b) - norm(a))[0];
    const choice = add(center, mul(unit(tangent), radius));
    if (!forward || dot(choice, forward) >= -ANGLE) return choice;
    if (normals.length === 2) {
      const other = sub(mul(center, 2), choice);
      conflict(dot(other, forward) >= -TOL, 'opposite-zero-ray');
      return other;
    }
    // Fixed azimuth means a half plane, not two opposite rays. Clamp to a pole.
    const pole = dot(hint, Z) || dot(fallback, Z);
    return pole < 0 ? mul(Z, -1) : Z;
  };
  const branch = normals.length === 2 ? cross(normals[0], normals[1]) : null;
  return { pick, center, normal: normals[0], branch, dof: radius <= EPS ? 0 : Math.max(0, 2 - normals.length) };
}

const phaseOf = (basis, v, fallback = 0) => azimuth(dot(v, basis[0]), dot(v, basis[1]), fallback);
const phaseDirection = (basis, phase) => world(basis, [Math.cos(phase), Math.sin(phase), 0]);
function writeDirection(n, d, basis, phase) {
  if (basis) { n.phase = phaseOf(basis, d, phase); return n.phase; }
  const [a, b] = anglesOf(d, n.b.value);
  if (n.a.kind === 'free') n.a = param(a);
  if (n.b.kind === 'free') n.b = param(b);
}
// A target map is explicit geometry intent, never persisted; only r/a/b or phase are written.
function evaluate(model, continuity, targets) {
  const cache = new Map(), pending = new Map(), wait = new Map(), ready = [];
  const nodes = new Map(model.nodes.map(n => [n.id, n]));
  for (const n of model.nodes) {
    const refs = (n.angles ?? []).map(a => a.base);
    assert(refs.every(id => id !== n.id && nodes.get(id)?.parent === n.parent), 'E-FORMAT', { node: n.id });
    const deps = n.id ? [n.parent, ...refs] : [];
    for (const dep of deps) {
      if (!wait.has(dep)) wait.set(dep, []);
      wait.get(dep).push(n);
    }
    pending.set(n.id, deps.length);
    if (!deps.length) ready.push(n);
  }
  for (let i = 0; i < ready.length; i++) {
    const n = ready[i];
    if (!n.id) cache.set(0, { n, p: O, f: model.seedFrame ?? I, fixed: true, oriented: true, ref: { path: [] } });
    else {
      const parent = cache.get(n.parent), sources = (n.angles ?? []).map(a => cache.get(a.base));
      const basis = sources[0]?.localFrame;
      const space = angularSpace(n, sources.map(e => e.localFrame));
      let phase = n.phase;
      let hint = basis ? phaseDirection(basis, phase) : direction(n.a.value, n.b.value);
      const previous = n.parent === continuity?.parent && !continuity.reseed?.has(n.id) ? continuity.cache.get(n.id) : null, axis = space.branch;
      if (basis && axis && previous?.branch) {
        // A two-point intersection has two sides. Stay on the previous side
        // as its planes move; at tangency the saved phase carries the side.
        const prior = dot(previous.branch, previous.localFrame[2]);
        const side = Math.sign(Math.abs(prior) > EPS ? prior : dot(previous.branch, phaseDirection(previous.basis, previous.n.phase)));
        if (side && side * dot(axis, hint) <= EPS) {
          phase = phaseOf(basis, mul(axis, side));
          hint = phaseDirection(basis, phase);
        }
      }
      let d = space.pick(hint, basis?.[0] ?? hint);
      const target = targets?.get(n.id);
      if (target) {
        const delta = local(parent.f, sub(target, parent.p)), r = norm(delta);
        const conflict = (condition, reason, details) => {
          if (!condition) assert(false, 'E-CONFLICT', { node: n.id, reason, target, ...details });
        };
        assert(finite(r), 'E-RANGE', { slot: 'position' });
        conflict(r >= EPS, 'coincident-parent');
        const lengthError = Math.abs(r - n.r.value);
        conflict(n.r.kind === 'free' || lengthError <= TOL * Math.max(1, r), 'fixed-length', { required: r, available: n.r.value });
        if (n.r.kind === 'free' && lengthError > EPS) n.r = param(r);
        const want = mul(delta, 1/r);
        if (norm(sub(want, d)) > EPS) {
          d = space.pick(want, d);
          conflict(norm(sub(want, d)) <= TOL, 'fixed-direction', { required: want, available: d });
          phase = writeDirection(n, d, basis, phase);
        }
      }
      const [a, b] = anglesOf(d, n.b.value);
      const values = [n.r.value, n.a.kind === 'dim' ? n.a.value : a, n.b.kind === 'dim' ? n.b.value : b];
      const localFrame = relative(I, values[1], values[2]);
      assert(norm(sub(localFrame[2], d)) <= TOL && sources.every((e, i) =>
        Math.abs(siblingAngle(e.localFrame[2], localFrame[2]) - n.angles[i].angle) <= TOL), 'E-CONFLICT', { node: n.id, reason: 'direction-check-failed' });
      const f = localFrame.map(v => world(parent.f, v)), p = add(parent.p, mul(f[2], values[0]));
      assert(vector(p, 3), 'E-RANGE', { slot: 'position' });
      const axisFixed = space.dof === 0 && sources.every(e => e.axisFixed);
      const fixed = parent.fixed && parent.oriented && axisFixed && n.r.kind === 'dim';
      const oriented = parent.oriented && axisFixed && (Math.sin(a) > EPS || n.b.kind === 'dim');
      cache.set(n.id, { n, p, f, ref: { path: [...parent.ref.path, n.name] }, values, localFrame,
        axisFixed, oriented, fixed, ...space, basis, phase });
    }
    for (const next of wait.get(n.id) ?? []) {
      const count = pending.get(next.id) - 1;
      pending.set(next.id, count);
      if (!count) ready.push(next);
    }
  }
  if (cache.size !== nodes.size) {
    let n = model.nodes.find(n => !cache.has(n.id));
    const seen = new Map();
    while (!seen.has(n.id)) {
      seen.set(n.id, seen.size);
      n = nodes.get([n.parent, ...(n.angles ?? []).map(rel => rel.base)].find(id => !cache.has(id)));
    }
    assert(false, 'E-CYCLE', { reason: 'dependency-cycle', cycle: [...seen.keys()].slice(seen.get(n.id)) });
  }
  return new Map(model.nodes.map(n => [n.id, cache.get(n.id)]));
}

function validateDocument(input) {
  let doc;
  try { doc = typeof input === 'string' ? JSON.parse(input) : input; }
  catch { assert(false, 'E-FORMAT'); }
  assert([LEGACY, FORMAT].includes(doc?.format) && Array.isArray(doc.nodes) && Number.isSafeInteger(doc.nextId) && doc.nextId >= 1, 'E-FORMAT');
  const parents = new Map(), names = new Set();
  let last = -1;
  const nodes = doc.nodes.map(n => {
    assert(n && Number.isSafeInteger(n.id) && n.id > last && n.id < doc.nextId && Number.isSafeInteger(n.issued) && n.issued >= 0, 'E-FORMAT');
    last = n.id;
    if (n.id === 0) {
      assert(n.parent === null && n.name === 'O' && n.label === 'O', 'E-FORMAT');
      parents.set(0, { depth: 0, issued: n.issued });
      return { ...root(), issued: n.issued };
    }
    const parent = parents.get(n.parent);
    assert(parent && typeof n.name === 'string' && typeof n.label === 'string' && Boolean(n.label.trim()), 'E-FORMAT');
    const number = Number(n.name.match(/\d+$/)?.[0]);
    const key = serialize([n.parent, n.label]), autoKey = serialize([n.parent, n.name]);
    assert(Number.isSafeInteger(number) && number > 0 && number <= parent.issued && n.name === depthName(parent.depth + 1, number) && !names.has(key + ':label') && !names.has(autoKey + ':id'), 'E-FORMAT');
    names.add(key + ':label'); names.add(autoKey + ':id');
    parents.set(n.id, { depth: parent.depth + 1, issued: n.issued });
    const clean = { id: n.id, parent: n.parent, name: n.name, label: n.label, issued: n.issued };
    for (const slot of slots) {
      const value = n[slot]?.value, kind = n[slot]?.kind;
      assert(['free', 'dim'].includes(kind) && finite(value) && (slot === 'r' ? value >= EPS : value >= 0 && (slot === 'a' ? value <= PI : value < TAU)), 'E-FORMAT', { slot });
      clean[slot] = param(value, kind);
    }
    if (n.angles !== undefined) {
      assert(doc.format === FORMAT && Array.isArray(n.angles) && n.angles.length && finite(n.phase) && n.phase >= 0 && n.phase < TAU, 'E-FORMAT', { slot: 'angles' });
      const seen = new Set();
      clean.angles = n.angles.map(a => {
        assert(a && Number.isSafeInteger(a.base) && !seen.has(a.base) && finite(a.angle) && a.angle >= 0 && a.angle <= PI, 'E-FORMAT', { slot: 'angles' });
        seen.add(a.base);
        return { base: a.base, angle: a.angle };
      });
      clean.phase = n.phase;
    }
    return clean;
  });
  const {seedFrame} = doc;
  if (seedFrame !== undefined) {
    assert(nodes.length && Array.isArray(seedFrame) && seedFrame.length === 3 && seedFrame.every(axis => vector(axis, 3)), 'E-FORMAT', { slot: 'seedFrame' });
    const [x, y, z] = seedFrame;
    assert(Math.abs(norm(x) - 1) < ANGLE && Math.abs(norm(y) - 1) < ANGLE && Math.abs(dot(x, y)) < ANGLE &&
      norm(sub(z, cross(x, y))) < ANGLE, 'E-FORMAT', { slot: 'seedFrame' });
  }
  return { format: doc.format, nextId: doc.nextId, nodes, ...(seedFrame ? { seedFrame: structuredClone(seedFrame) } : {}) };
}

function describeConflict(doc, error) {
  const source = error.params ?? {}, nodes = new Map(doc.nodes.map(n => [n.id, n]));
  const ref = id => {
    const path = [], visited = new Set();
    for (let n = nodes.get(id); n?.id && !visited.has(n.id); n = nodes.get(n.parent)) {
      visited.add(n.id); path.push(n.name);
    }
    return { path: path.reverse() };
  };
  const related = new Set(source.cycle ?? []), node = nodes.get(source.node);
  if (node) { related.add(node.id); for (const rel of node.angles ?? []) related.add(rel.base); }
  for (const id of source.related ?? []) related.add(id);
  const constraints = [...related].flatMap(id => {
    const n = nodes.get(id), point = ref(id);
    if (!n?.id) return [];
    return [
      ...slots.filter(slot => n[slot].kind === 'dim').map(slot => ({ kind: { r: 'length', a: 'fold', b: 'zero' }[slot],
        ref: point, value: slot === 'a' ? PI - n.a.value : n[slot].value })),
      ...(n.angles ?? []).map(rel => ({ kind: 'sibling', ref: point, base: ref(rel.base), value: rel.angle })),
    ];
  });
  return { ...source, ...(node ? { ref: ref(node.id) } : {}), ...(source.cycle ? { cycle: source.cycle.map(ref) } : {}), constraints };
}

function createWorkbench() {
  let model = empty(), cache = evaluate(model), index = new Map(), view = front();
  let tool = 'draw', selection = [], viewport = [1, 1], display = { zeroLine: true, rightAngle: true };
  let settings = controls(), selectionScope = 'exact';
  const undo = [], redo = [], listeners = new Set(), actions = new Map();
  const bind = (name, type, run) => actions.set(name, { type, run });
  const command = (name, run) => bind(name, 'model', run);
  const session = (name, run) => bind(name, 'session', run);
  const camera = (name, run) => bind(name, 'view', run);
  const unsupported = (names, reason) => names.split(' ').forEach(name => actions.set(name, { type: 'unsupported', reason }));
  const get = ref => {
    const entry = Array.isArray(ref?.path) && index.get(serialize(ref.path));
    assert(entry, 'E-NOTFOUND', { ref });
    return entry;
  };
  const segment = ref => {
    assert(Array.isArray(ref) && ref.length === 2, 'E-PRECOND', { need: 'segment' });
    const [parent, child] = ref.map(get);
    assert(child.n.parent === parent.n.id, 'E-PRECOND', { need: 'parent-child' });
    return child;
  };
  const segRef = entry => [cache.get(entry.n.parent).ref, entry.ref];
  const marker = entry => ({ t: 'marker', id: `${entry.n.id}:a` });
  const rightAngle = n => n.a?.kind === 'dim' && Math.abs(n.a.value - PI / 2) < ANGLE;
  const selectedPoint = ref => selection.some(item => item.t === 'point' && serialize(item.ref) === serialize(ref));
  const refValue = object => {
    if (object?.t === 'point') return point(get(object.ref).ref);
    if (object?.t === 'segment') return { t: 'segment', ref: segRef(segment(object.ref)) };
    if (object?.t === 'guide') {
      const entry = get(object.ref);
      assert(display.zeroLine && view.mode !== 'zero' && view.target === entry.n.id, 'E-NOTFOUND', { ref: object });
      return guide(entry.ref);
    }
    if (object?.t === 'marker') {
      const entry = [...cache.values()].find(e => rightAngle(e.n) && marker(e).id === object.id);
      assert(entry && display.rightAngle, 'E-NOTFOUND', { ref: object });
      return marker(entry);
    }
    assert(false, 'E-PRECOND', { need: 'selectable-reference' });
  };
  const project = (p, cameraState = view) => {
    const delta = sub(p, cameraState.center), [x, y, z] = cameraState.frame;
    const [w, h] = viewport;
    return [w/2 + dot(x, delta)*cameraState.scale, h/2 - dot(y, delta)*cameraState.scale, dot(z, delta)];
  };
  const onScreenPlane = (at, p, cameraState = view) => {
    const [x, y] = cameraState.frame, [px, py] = project(p, cameraState);
    return add(p, add(mul(x, (at[0]-px)/cameraState.scale), mul(y, (py-at[1])/cameraState.scale)));
  };
  function base(entry) {
    assert(entry.n.id !== 0, 'E-NO-BASEPLANE');
    return { ...view, mode: 'base', frame: entry.f, center: entry.p, target: entry.n.id };
  }
  function zero(entry) {
    const [x, y, z] = entry.f;
    return { ...view, mode: 'zero', frame: [z, x, y], center: entry.p, target: entry.n.id };
  }
  function addPoint(draft, parent, values) {
    const storedParent = draft.nodes.find(n => n.id === parent.n.id);
    const taken = new Set(draft.nodes.filter(n => n.parent === storedParent.id).flatMap(n => [n.name, n.label]));
    let name;
    do { name = depthName(parent.ref.path.length + 1, ++storedParent.issued); } while (taken.has(name));
    const [r, a, b] = values;
    draft.nodes.push({ id: draft.nextId++, parent: parent.n.id, name, label: name, issued: 0, r: param(r), a: param(a), b: param(b) });
    return { path: [...parent.ref.path, name] };
  }
  const withDraft = (draft, entry) => draft.nodes.find(n => n.id === entry.n.id);
  const requireDraw = () => assert(tool === 'draw', 'E-PRECOND', { need: 'draw-tool' });
  function drawStart(draft, end) {
    requireDraw();
    assert(!draft.nodes.length, 'E-PRECOND', { need: 'empty-model' });
    let nextView;
    if (vector(end?.from, 2) && vector(end?.at, 2)) {
      // Anchor the origin at the cursor without rotating the view. Seed the first zero plane from the screen.
      nextView = { ...view, center: sub(view.center, onScreenPlane(end.from, O)) };
      if (serialize(view.frame) !== serialize(front().frame)) {
        const [right, up, normal] = view.frame;
        draft.seedFrame = [right, mul(normal, -1), up];
      }
      end = onScreenPlane(end.at, O, nextView);
    }
    const parent = { n: root(), p: O, f: draft.seedFrame ?? I, ref: { path: [] } };
    draft.nodes.push(parent.n);
    return { data: addPoint(draft, parent, inverse(parent, end)), nextView };
  }
  command('draw.start', drawStart);
  command('draw.extend', (draft, parentRef, end, mode = 'screen') => {
    requireDraw();
    assert(['screen', 'base', 'zero'].includes(mode), 'E-PRECOND', { need: 'draw-plane' });
    const parent = get(parentRef), pixels = vector(end?.at, 2);
    if (pixels) end = onScreenPlane(end.at, parent.p);
    const values = inverse(parent, end);
    const inBase = parent.n.id !== 0 && (mode === 'base' ||
      (mode === 'screen' && pixels && view.mode === 'base' && view.target === parent.n.id));
    if (inBase) {
      assert(Math.abs(values[1] - PI/2) <= ANGLE, 'E-PRECOND', { need: 'point-on-parent-base-plane' });
      values[1] = PI/2;
    } else if (parent.n.id && mode === 'zero') {
      const delta = sub(end, parent.p);
      assert(Math.abs(dot(parent.f[1], delta)) <= values[0] * ANGLE, 'E-PRECOND', { need: 'point-on-parent-zero-plane' });
      values[2] = dot(parent.f[0], delta) < -EPS ? PI : 0;
    }
    const data = addPoint(draft, parent, values);
    if (inBase) draft.nodes.at(-1).a = param(PI/2, 'dim');
    return { data };
  });
  function dimension(draft, entry, slot, value) {
    assert(finite(value) && (slot === 'r' ? value >= EPS : slot === 'a' ? value >= 0 && value <= PI : true), 'E-RANGE', { slot, got: value });
    withDraft(draft, entry)[slot] = param(slot === 'b' ? wrap(value) : value, 'dim');
    return { data: { ref: segRef(entry), slot } };
  }
  command('dim.setLength', (draft, ref, v) => {
    const entry = segment(ref), change = dimension(draft, entry, 'r', v);
    if (entry.n.id === 1 && entry.n.r.kind === 'free') {
      // Calibrate the first segment without shifting its screen endpoints.
      const ratio = v / entry.n.r.value;
      const scale = view.scale / ratio, center = mul(view.center, ratio);
      if (finite(scale) && scale > 0 && vector(center, 3)) change.nextView = { ...view, scale, center };
    }
    return change;
  });
  command('dim.setDihedral', (draft, ref, v) => {
    const entry = segment(ref);
    assert(entry.n.parent !== 0, 'E-PRECOND', { need: 'parent-segment' });
    return solveDirectionDimension(draft, entry, 'b', v);
  });
  function anglePair(first, second) {
    if (first?.t === 'guide' || second?.t === 'guide') {
      const zero = refValue(first?.t === 'guide' ? first : second);
      const child = segment(first?.t === 'guide' ? second : first);
      assert(child.n.parent && child.n.parent === get(zero.ref).n.id, 'E-PRECOND', { need: 'zero-line-of-parent' });
      return { kind: 'zero', child, slot: 'b', value: child.values[2], constrained: child.n.b.kind === 'dim' };
    }
    const a = segment(first), b = segment(second);
    const child = b.n.parent === a.n.id ? b : a.n.parent === b.n.id ? a : null;
    if (child) return { kind: 'fold', child, slot: 'a', value: PI - child.values[1], constrained: child.n.a.kind === 'dim' };
    assert(a !== b && a.n.parent === b.n.parent, 'E-PRECOND', { need: 'adjacent-or-sibling-segments' });
    const owner = a.n.angles?.some(rel => rel.base === b.n.id) ? a : b.n.angles?.some(rel => rel.base === a.n.id) ? b : null;
    return { kind: 'sibling', a, b, owner, value: siblingAngle(a.localFrame[2], b.localFrame[2]), constrained: !!owner };
  }
  bind('dim.angleInfo', 'query', (a, b) => {
    const {kind, value, constrained} = anglePair(a, b);
    return {kind, value, constrained};
  });
  function releaseAngles(n, entry, predicate) {
    if (!n.angles?.some(predicate)) return;
    n.angles = n.angles.filter(rel => !predicate(rel));
    if (n.angles.length) n.phase = phaseOf(cache.get(n.angles[0].base).localFrame, entry.localFrame[2], n.phase);
    else {
      delete n.angles; delete n.phase;
      for (const [i, slot] of [[1, 'a'], [2, 'b']]) if (n[slot].kind === 'free') n[slot] = param(entry.values[i]);
    }
  }
  function attachAngle(draft, dependent, base, angle) {
    const n = withDraft(draft, dependent), relations = n.angles ??= [];
    const previous = relations.find(rel => rel.base === base.n.id);
    if (previous) previous.angle = angle;
    else {
      if (!relations.length) n.phase = phaseOf(base.localFrame, dependent.localFrame[2]);
      relations.push({ base: base.n.id, angle });
    }
  }
  function reverseAngle(draft, dependent, base) {
    const n = withDraft(draft, dependent);
    const {angle} = n.angles.find(rel => rel.base === base.n.id);
    releaseAngles(n, dependent, rel => rel.base === base.n.id);
    attachAngle(draft, base, dependent, angle);
    return { from: segRef(dependent), to: segRef(base), value: angle };
  }
  function angleComponent(draft, seed, exclude = []) {
    const edges = draft.nodes.flatMap(n => (n.angles ?? []).map(rel => [n.id, rel.base]));
    const adjacent = new Map(), ids = new Set(seed);
    for (const [a, b] of edges) for (const [x, y] of [[a, b], [b, a]]) {
      if (!adjacent.has(x)) adjacent.set(x, []);
      adjacent.get(x).push(y);
    }
    for (const id of ids) for (const other of adjacent.get(id) ?? []) ids.add(other);
    return edges.filter(([a, b]) => ids.has(a) && !(exclude.includes(a) && exclude.includes(b)));
  }
  // Discrete changes of equation ownership, not iterations on geometry.
  // Prefer the smallest number of existing edges changed. Keep the new edge's role.
  function reorderAngles(draft, seed, exclude, parent) {
    const edges = angleComponent(draft, seed, exclude), queue = [[]], limit = 64;
    let tried = 0, last, limited = false, cycleOnly = true;
    for (let i = 0; i < queue.length; i++) {
      const flips = queue[i];
      if (flips.length) {
        const next = structuredClone(draft);
        const reseed = new Set(flips.flatMap(k => edges[k]));
        const reordered = flips.map(k => reverseAngle(next, ...edges[k].map(id => cache.get(id))));
        tried++;
        try { return { document: next, solved: solveAngles(next, parent, reseed), reordered }; }
        catch (error) {
          if (!['E-CYCLE', 'E-CONFLICT'].includes(error.code)) throw error;
          cycleOnly &&= error.code === 'E-CYCLE';
          last = { code: error.code, ...describeConflict(next, error), reordered };
        }
      }
      for (let k = (flips.at(-1) ?? -1) + 1; k < edges.length; k++) {
        if (queue.length > limit) { limited = true; break; }
        queue.push([...flips, k]);
      }
    }
    return { tried, edges: edges.length, limited, cycleOnly, ...(last ? { last } : {}) };
  }
  function solveDirectionDimension(draft, child, slot, value) {
    const change = dimension(draft, child, slot, value);
    try { return { ...change, solved: solveAngles(draft, child.n.parent) }; }
    catch (error) {
      if (error.code !== 'E-CONFLICT') throw error;
      const plan = reorderAngles(draft, [child.n.id], [], child.n.parent);
      if (plan.solved) return { ...plan, data: { ...change.data, reordered: plan.reordered } };
      throw { code: error.code, params: { ...error.params, reorder: plan } };
    }
  }
  function solveAngles(draft, parent, reseed) {
    const solved = evaluate(draft, { parent, cache, reseed });
    for (const e of solved.values()) if (e.phase !== e.n.phase) e.n.phase = e.phase;
    return solved;
  }
  // When the driven end has a fixed fold and a free azimuth, its cone gives
  // the exact allowed interval for a driver with only its meridian free.
  function adjustMeridian(draft, driven, driver, error) {
    const n = withDraft(draft, driven), base = withDraft(draft, driver);
    if (error.code !== 'E-CONFLICT' || error.params.node !== n.id || n.a.kind !== 'dim' || n.b.kind !== 'free' ||
        n.angles?.length !== 1 || n.angles[0].base !== base.id || base.angles?.length ||
        base.a.kind !== 'free' || base.b.kind !== 'dim') return null;
    const range = polarRange(n.a.value, n.angles[0].angle), from = driver.values[1];
    const nearest = clamp(from, ...range);
    if (Math.abs(nearest - from) <= EPS) return null;
    // Prefer the boundary. A tiny inward offset avoids an ill-conditioned
    // tangent; only the free parameter is nudged and all dimensions are checked.
    const inward = nearest + Math.sign((range[0] + range[1])/2 - nearest) * Math.min(1e-7, (range[1]-range[0])/2);
    for (const to of new Set([nearest, inward])) {
      base.a = param(to);
      try { return { solved: solveAngles(draft, n.parent), adjusted: [{ ref: driver.ref, kind: 'fold', from: PI - from, to: PI - to }] }; }
      catch (err) { if (err.code !== 'E-CONFLICT') throw err; }
    }
    base.a = driver.n.a;
    return null;
  }
  command('dim.setAngle', (draft, first, second, v) => {
    const {kind, child, slot, a, b, owner} = anglePair(first, second);
    assert(finite(v) && (kind === 'zero' || v >= 0 && v <= PI), 'E-RANGE', { slot: 'angle' });
    if (child) return solveDirectionDimension(draft, child, slot, kind === 'fold' ? PI - v : v);
    const preferred = owner ?? (a.dof < b.dof ? b : a);
    const attempts = [];
    for (const move of [preferred, preferred === a ? b : a]) {
      const base = move === a ? b : a;
      const next = structuredClone(draft);
      next.format = FORMAT;
      if (owner && owner !== move) releaseAngles(withDraft(next, owner), owner, rel => rel.base === move.n.id);
      attachAngle(next, move, base, v);
      const parent = move.n.parent, data = { kind, base: segRef(base), dependent: segRef(move), adjusted: [] };
      try { return { document: next, solved: solveAngles(next, parent), data }; }
      catch (error) {
        if (!['E-CYCLE', 'E-CONFLICT'].includes(error.code)) throw error;
        const repair = adjustMeridian(next, move, base, error);
        if (repair) return { document: next, solved: repair.solved, data: { ...data, adjusted: repair.adjusted } };
        attempts.push({ code: error.code, ...data, ...describeConflict(next, error), next });
      }
    }
    for (const attempt of attempts) {
      const {next, base, dependent} = attempt;
      const ids = [segment(dependent).n.id, segment(base).n.id];
      const plan = reorderAngles(next, ids, ids, a.n.parent);
      if (plan.solved) return { ...plan, data: { kind, base, dependent, adjusted: [], reordered: plan.reordered } };
      delete attempt.next;
      attempt.reorder = plan;
    }
    const cycleOnly = attempts.every(a => a.code === 'E-CYCLE' && (!a.reorder.tried || a.reorder.cycleOnly));
    throw { code: cycleOnly ? 'E-CYCLE' : 'E-CONFLICT', params: {
      reason: 'no-supported-angle-solution', requested: { kind, first: segRef(a), second: segRef(b), value: v }, attempts,
    } };
  });
  function releaseDimension(draft, entry, slot) {
    assert(slots.includes(slot) && entry.n[slot].kind === 'dim', 'E-PRECOND', { need: 'dimension' });
    const n = withDraft(draft, entry);
    n[slot] = param(entry.values[slots.indexOf(slot)]);
    if (entry.basis && slot !== 'r') n.phase = phaseOf(entry.basis, entry.localFrame[2], n.phase);
    return { data: { ref: segRef(entry), slot } };
  }
  command('dim.remove', (draft, ref, slot) => releaseDimension(draft, segment(ref), slot));
  command('dim.removeAngle', (draft, first, second) => {
    const {child, slot, owner, a, b} = anglePair(first, second);
    if (child) return releaseDimension(draft, child, slot);
    assert(owner, 'E-PRECOND', { need: 'angle-constraint' });
    releaseAngles(withDraft(draft, owner), owner, rel => rel.base === (owner === a ? b : a).n.id);
    return { data: { ref: segRef(owner) } };
  });
  command('rel.remove', (draft, ref) => {
    const valid = refValue(ref);
    assert(valid.t === 'marker', 'E-UNSUPPORTED', { reason: 'relation-kind' });
    const entry = [...cache.values()].find(e => marker(e).id === valid.id);
    return releaseDimension(draft, entry, 'a');
  });
  command('edit.delete', (draft, object) => {
    const ref = refValue(object);
    assert(ref.t === 'point' || ref.t === 'segment', 'E-PRECOND', { need: 'point-or-segment' });
    const target = ref.t === 'point' ? get(ref.ref) : segment(ref.ref);
    assert(target.n.id !== 0, 'E-ROOT');
    const deleted = new Set(draft.nodes.filter(n => inside(cache.get(n.id).ref, target.ref)).map(n => n.id));
    draft.nodes = draft.nodes.filter(n => !deleted.has(n.id));
    for (const n of draft.nodes) releaseAngles(n, cache.get(n.id), rel => deleted.has(rel.base));
    return { data: target.ref };
  });
  function moveTarget(entries, to) {
    const roots = selectionRoots(entries);
    assert(roots.length === 1, 'E-UNSUPPORTED', { reason: 'multiple-selection-roots' });
    const entry = roots[0], {n} = entry;
    assert(n.id && (entry.dof || n.r.kind === 'free'), 'E-LOCKED', { node: n.id, reason: n.id ? 'no-local-freedom' : 'root' });
    const parent = cache.get(n.parent), screen = vector(to?.at, 2);
    if (screen) to = onScreenPlane(to.at, entry.p);
    assert(vector(to, 3), 'E-RANGE', { slot: 'end' });
    let hint = local(parent.f, sub(to, parent.p));
    const previous = entry.localFrame[2], fixedR = n.r.kind === 'dim';
    const eye = screen && fixedR ? local(parent.f, view.frame[2]) : null;
    if (eye && entry.dof === 2) {
      // Pick the visible point on the fixed-length sphere closest in screen space.
      const planar = sub(hint, mul(eye, dot(hint, eye))), r = norm(planar);
      hint = r >= n.r.value ? planar : add(planar, mul(eye, Math.sqrt((n.r.value-r)*(n.r.value+r)) * Math.sign(dot(eye, previous) || 1)));
    }
    let d = entry.dof ? entry.pick(hint, previous) : previous;
    if (eye && entry.dof === 1) {
      // Match the cursor on the projected circle/arc, preserving depth on ties.
      // Only the local trajectory is sampled; the relation itself is solved exactly.
      const offset = sub(previous, entry.center), target = mul(hint, 1 / n.r.value);
      const at = t => entry.pick(rotate(offset, entry.normal, t), previous);
      const cost = v => {
        const delta = sub(v, target), z = dot(delta, eye);
        const planar = sub(delta, mul(eye, z));
        return dot(planar, planar) + 1e-8*z*z;
      };
      const step = TAU / 24;
      let angle = 0, best = cost(previous);
      d = previous;
      for (let i = 1; i < 24; i++) {
        const v = at(i*step), score = cost(v);
        if (score < best) { angle = i*step; best = score; d = v; }
      }
      let lo = angle - step, hi = angle + step;
      for (let i = 0; i < 24; i++) {
        const a = (2*lo+hi)/3, b = (lo+2*hi)/3, u = at(a), v = at(b), ca = cost(u), cb = cost(v);
        if (ca < best) { d = u; best = ca; }
        if (cb < best) { d = v; best = cb; }
        if (ca < cb) hi = b; else lo = a;
      }
    }
    const rAt = v => fixedR ? n.r.value : Math.max(EPS, dot(hint, v));
    return { entry, d, rAt, parent };
  }
  function writeMove(n, entry, d, r) {
    const before = entry.n;
    if (before.r.kind === 'free') n.r = Math.abs(before.r.value - r) > EPS ? param(r) : before.r;
    if (!entry.dof) return;
    if (entry.basis) n.phase = before.phase;
    else { n.a = before.a; n.b = before.b; }
    if (norm(sub(d, entry.localFrame[2])) > EPS) writeDirection(n, d, entry.basis, before.phase);
  }
  function translateExact(draft, entries, delta, scope) {
    assert(scope === 'exact' || scope === 'subtree', 'E-PRECOND', { need: 'movement-scope' });
    assert(vector(delta, 3), 'E-RANGE', { slot: 'delta' });
    assert(entries.every(e => e.n.id), 'E-ROOT');
    const ids = new Set(entries.map(e => e.n.id)), targets = new Map();
    for (const e of cache.values()) if (e.n.id) {
      if (scope === 'subtree' && ids.has(e.n.parent)) ids.add(e.n.id);
      targets.set(e.n.id, ids.has(e.n.id) ? add(e.p, delta) : e.p);
    }
    const solved = evaluate(draft, null, targets);
    return { solved, data: { targets: [...ids].map(id => solved.get(id).ref), delta } };
  }
  // Relative(I,a,b) = Rz(b) Ry(a). Solve its z component first,
  // then the planar rotation. Finite branches only; verify the full vector.
  function aimSuffix(joint, offset, target) {
    const [x, y, z] = offset, [tx, ty, tz] = target, [, a0, b0] = joint.values;
    const radius = Math.hypot(x, z), az = Math.atan2(ty, tx);
    let polar = [a0];
    if (radius > EPS) {
      if (Math.abs(tz) > radius + TOL) return [];
      const angle = Math.acos(clamp(tz / radius, -1, 1)), phase = Math.atan2(x, z);
      polar = [...new Set([a0, wrap(angle-phase), wrap(-angle-phase)])].filter(a => a <= PI + EPS).map(a => Math.min(a, PI));
    }
    return polar.map(a => {
      const width = x * Math.cos(a) + z * Math.sin(a);
      const b = Math.hypot(width, y) <= EPS ? b0 : wrap(az - Math.atan2(y, width));
      return [a, joint.n.b.kind === 'dim' ? b0 : b];
    }).sort((u, v) => {
      const score = ([a, b]) => Math.abs(a-a0) + Math.abs(Math.atan2(Math.sin(b-b0), Math.cos(b-b0)));
      return score(u) - score(v);
    });
  }
  function placeAlongChain(draft, entry, target) {
    assert(entry.n.id, 'E-ROOT');
    assert(vector(target, 3), 'E-RANGE', { slot: 'end' });
    if (norm(sub(target, entry.p)) <= EPS) return { entry, position: entry.p, adjusted: [] };
    const attempts = [];
    for (let joint = entry; joint.n.id; joint = cache.get(joint.n.parent)) {
      const parent = cache.get(joint.n.parent), [r0, a0, b0] = joint.values;
      const suffix = local(joint.f, sub(entry.p, joint.p)), wanted = local(parent.f, sub(target, parent.p));
      const at = (r, a, b) => world(relative(I, a, b), add(suffix, [0, 0, r]));
      const residual = (r, a, b) => norm(sub(at(r, a, b), wanted));
      const delta = sub(wanted, at(r0, a0, b0)), r = r0 + dot(delta, joint.localFrame[2]);
      const verify = (slot, candidates) => {
        let nearest = Infinity, blocker;
        for (const [r, a, b] of candidates) {
          const gap = residual(r, a, b);
          nearest = Math.min(nearest, gap);
          if (gap > TOL) continue;
          const next = structuredClone(draft), n = withDraft(next, joint);
          if (n.r.kind === 'free' && Math.abs(r-r0) > EPS) n.r = param(r);
          if (n.a.kind === 'free' && Math.abs(a-a0) > EPS) n.a = param(a);
          if (n.b.kind === 'free' && Math.abs(b-b0) > EPS) n.b = param(b);
          try {
            const solved = solveAngles(next, joint.n.parent), end = solved.get(entry.n.id).p;
            const error = norm(sub(end, target));
            if (error <= TOL) {
              const values = solved.get(joint.n.id).values;
              const adjusted = slots.flatMap((key, i) => Math.abs(values[i]-joint.values[i]) <= EPS ? [] :
                [{ ref: joint.ref, kind: ['length', 'fold', 'zero'][i], from: i === 1 ? PI - a0 : joint.values[i], to: i === 1 ? PI - values[i] : values[i] }]);
              return { document: next, entry, position: end, solved, adjusted };
            }
            blocker = { reason: 'chain-endpoint-mismatch', residual: error };
          } catch (error) {
            if (error.code !== 'E-CONFLICT') throw error;
            blocker = describeConflict(next, error);
          }
        }
        attempts.push({ ref: joint.ref, slot, reason: candidates.length ? 'chain-target-outside-domain' : 'chain-no-candidate',
          ...(finite(nearest) ? { residual: nearest } : {}), ...(blocker ? { blocker } : {}) });
      };
      if (joint.n.r.kind === 'free' && r >= EPS) {
        const result = verify('r', [[r, a0, b0]]);
        if (result) return result;
      } else attempts.push({ ref: joint.ref, slot: 'r', reason: joint.n.r.kind === 'dim' ? 'fixed-length' : 'chain-nonpositive-length', required: r, available: r0 });
      if (!joint.dof || joint.basis) {
        attempts.push({ ref: joint.ref, slot: 'a/b', reason: joint.basis && joint.dof ? 'chain-linked-joint' : 'no-local-freedom' });
        continue;
      }
      const choices = r => aimSuffix(joint, add(suffix, [0, 0, r]), wanted)
        .filter(([a]) => joint.n.a.kind === 'free' || Math.abs(a-a0) <= ANGLE)
        .map(([a, b]) => [r, joint.n.a.kind === 'dim' ? a0 : a, b]);
      const result = verify('a/b', choices(r0));
      if (result) return result;
      if (joint.n.r.kind === 'free') {
        const [x, y, z] = suffix, radial = Math.hypot(x, y), distance = norm(wanted);
        const height = Math.sqrt(Math.max(0, (distance-radial)*(distance+radial)));
        const lengths = distance + TOL < radial ? [] : [...new Set([height-z, -height-z])]
          .filter(r => r >= EPS && Math.abs(r-r0) > EPS).sort((a, b) => Math.abs(a-r0)-Math.abs(b-r0));
        const coupled = verify('r+a/b', lengths.flatMap(choices));
        if (coupled) return coupled;
      }
    }
    throw { code: 'E-CONFLICT', params: { reason: 'chain-no-supported-solution', ref: entry.ref, target, chain: attempts } };
  }
  function moveEntries(targets) {
    assert(Array.isArray(targets) && targets.length, 'E-PRECOND', { need: 'move-targets' });
    return [...new Set(targets.map(get))];
  }
  command('edit.translate', (draft, targets, delta, scope = 'exact') => translateExact(draft, moveEntries(targets), delta, scope));
  function planMove(draft, targets, to, options = {}) {
    const reportLimit = !!draft;
    const entries = moveEntries(targets);
    assert(options && typeof options === 'object', 'E-PRECOND', { need: 'movement-options' });
    const scope = options.scope ?? (selectionRoots(entries).length > 1 ? 'exact' : 'follow');
    assert(['follow', 'exact', 'subtree', 'chain'].includes(scope), 'E-PRECOND', { need: 'movement-scope' });
    if (scope === 'chain') {
      assert(entries.length === 1 && !options.anchor, 'E-PRECOND', { need: 'single-chain-target' });
      return placeAlongChain(draft ?? model, entries[0], vector(to?.at, 2) ? onScreenPlane(to.at, entries[0].p) : to);
    }
    if (scope !== 'follow') {
      const entry = options.anchor ? get(options.anchor) : entries[0];
      assert(entries.includes(entry), 'E-PRECOND', { need: 'selected-move-anchor' });
      if (vector(to?.at, 2)) {
        if (scope === 'exact' && entries.length === 1) {
          const { d, rAt, parent } = moveTarget(entries, to);
          to = add(parent.p, world(parent.f, mul(d, rAt(d))));
        } else to = onScreenPlane(to.at, entry.p);
      }
      assert(vector(to, 3), 'E-RANGE', { slot: 'end' });
      const { solved } = translateExact(draft ?? structuredClone(model), entries, sub(to, entry.p), scope);
      return { entry, position: solved.get(entry.n.id).p, solved };
    }
    const { entry, d, rAt, parent } = moveTarget(entries, to), start = entry.localFrame[2];
    const positionOf = v => {
      const p = add(parent.p, world(parent.f, mul(v, rAt(v))));
      assert(vector(p, 3), 'E-RANGE', { slot: 'position' });
      return p;
    };
    const linked = norm(sub(d, start)) > EPS && model.nodes.some(n => n.angles?.some(rel => rel.base === entry.n.id));
    if (!linked) {
      if (draft) writeMove(withDraft(draft, entry), entry, d, rAt(d));
      return { entry, position: positionOf(d) };
    }
    draft ??= structuredClone(model);
    const n = withDraft(draft, entry), continuity = { parent: n.parent, cache };
    let blocker, warning;
    const solve = v => {
      writeMove(n, entry, v, rAt(v));
      try { return evaluate(draft, continuity); }
      catch (error) { if (error.code !== 'E-CONFLICT') throw error; blocker ??= error; return null; }
    };
    let solved = solve(d);
    if (!solved) {
      // Back off along the dragged point's own arc/sphere, not a chord that
      // would violate its dimensions. Preview and commit use the same solve.
      const from = sub(start, entry.center), end = sub(d, entry.center);
      let axis = entry.dof === 1 ? entry.normal : cross(from, end);
      if (norm(axis) <= EPS) axis = cross(from, I.find(v => Math.abs(dot(from, v)) < .9));
      axis = unit(axis);
      const sweep = Math.atan2(dot(axis, cross(from, end)), dot(from, end));
      const meridian = entry.dof === 1 && n.b.kind === 'dim';
      const lastA = meridian ? anglesOf(d, n.b.value)[0] : 0;
      const along = t => !t ? start : meridian
        ? direction(entry.values[1] + (lastA-entry.values[1])*t, n.b.value)
        : entry.pick(rotate(from, axis, sweep*t), start);
      let lo = 0, hi = 1;
      for (let i = 0; i < 24; i++) {
        const mid = (lo + hi) / 2;
        if (solve(along(mid))) lo = mid;
        else hi = mid;
      }
      solved = solve(along(lo));
      if (!solved) throw blocker;
      if (reportLimit) warning = withConflict(draft, blocker);
    }
    for (const e of solved.values()) if (e.phase !== e.n.phase) e.n.phase = e.phase;
    return { entry, position: solved.get(entry.n.id).p, solved, warning };
  }
  bind('edit.movePreview', 'query', (targets, to, options) => {
    try { return planMove(null, targets, to, options).position; }
    catch (error) { throw withConflict(model, error); }
  });
  command('edit.move', (draft, targets, to, options) => {
    const {entry, document, solved, warning, adjusted} = planMove(draft, targets, to, options);
    return { document, data: adjusted ? { ref: entry.ref, adjusted } : entry.ref, solved, warning };
  });
  command('label.rename', (draft, ref, label) => {
    const entry = get(ref);
    assert(entry.n.id && selectedPoint(entry.ref) && typeof label === 'string' && label.trim(), 'E-PRECOND', { need: 'selected-point-and-label' });
    assert(!draft.nodes.some(n => n.parent === entry.n.parent && n.id !== entry.n.id && n.label === label.trim()), 'E-LABEL-DUP', { label });
    withDraft(draft, entry).label = label.trim();
    return { data: entry.ref };
  });
  actions.set('edit.relabel', actions.get('label.rename'));
  command('file.open', (_, input) => ({ document: validateDocument(input), reset: true }));
  command('file.new', () => ({ document: empty(), reset: true }));
  bind('file.save', 'query', () => serialize(model, null, 2));
  bind('model.rootFrame', 'query', () => {
    function triad(first, second) {
      if (norm(first) < EPS || norm(second) < EPS) return null;
      const x = unit(first), normal = cross(x, unit(second));
      if (norm(normal) <= EPS) return null;
      const z = unit(normal);
      return [x, cross(z, x), z];
    }
    const entries = [...cache.values()];
    const firstLevel = entries.filter(entry => entry.n.parent === 0);
    for (let i = 0; i < firstLevel.length; i++) {
      for (let j = i + 1; j < firstLevel.length; j++) {
        const frame = triad(firstLevel[i].p, firstLevel[j].p);
        if (frame) return frame;
      }
    }
    const deeper = entries.filter(entry => entry.ref.path.length > 1).sort((a, b) => a.ref.path.length - b.ref.path.length);
    for (const entry of deeper) {
      const parent = cache.get(entry.n.parent), grandparent = cache.get(parent.n.parent);
      const frame = triad(sub(parent.p, grandparent.p), sub(entry.p, parent.p));
      if (frame) return frame;
    }
    assert(false, 'E-DEGENERATE', { kind: 'root-pose' });
  });
  session('tool.set', value => {
    assert(['draw', 'select'].includes(value), 'E-PRECOND', { need: 'tool' });
    tool = value;
  });
  session('settings.set', patch => {
    assert(patch && typeof patch === 'object', 'E-PRECOND', { need: 'settings' });
    const next = structuredClone(settings);
    for (const [group, values] of Object.entries(patch)) {
      assert(Object.hasOwn(next, group) && values && typeof values === 'object', 'E-PRECOND', { group });
      for (const [name, value] of Object.entries(values)) {
        assert(Object.hasOwn(next[group], name), 'E-PRECOND', { group, name });
        if (group === 'keys') assert(typeof value === 'string' && /^(?:ctrl\+)?(?:alt\+)?(?:shift\+)?(?:meta\+)?(?:[a-z0-9]|delete|f(?:[1-9]|1[0-2]))$/.test(value), 'E-RANGE', { name });
        else assert(finite(value) && value >= 1 && value <= 100, 'E-RANGE', { name });
        next[group][name] = value;
      }
    }
    const keys = Object.values(next.keys);
    assert(new Set(keys).size === keys.length, 'E-PRECOND', { need: 'distinct-keys' });
    settings = next;
  });
  session('select.set', (ref, scope = 'exact') => {
    const target = refValue(ref);
    assert(scope === 'exact' || scope === 'chain' && target.t === 'point' && target.ref.path.length,
      'E-PRECOND', { need: 'selectable-scope' });
    selection = [target]; selectionScope = scope;
  });
  session('select.toggle', ref => {
    const valid = refValue(ref), i = selection.findIndex(item => serialize(item) === serialize(valid));
    if (i < 0) selection.push(valid); else selection.splice(i, 1);
    selectionScope = 'exact';
  });
  session('select.clear', () => { selection = []; selectionScope = 'exact'; });
  session('select.subtree', ref => {
    const entry = get(ref);
    selection = [...cache.values()].filter(e => inside(e.ref, entry.ref)).map(e => point(e.ref));
    selectionScope = 'follow';
  });
  session('select.box', rect => {
    const { x0, y0, x1, y1 } = rect ?? {};
    assert([x0, y0, x1, y1].every(finite), 'E-RANGE', { slot: 'box' });
    selection = [...cache.values()].filter(e => {
      const [x, y] = project(e.p);
      return x >= Math.min(x0, x1) && x <= Math.max(x0, x1) && y >= Math.min(y0, y1) && y <= Math.max(y0, y1);
    }).map(e => point(e.ref));
    selectionScope = 'exact';
  });
  for (const name of Object.keys(display)) session(`display.${name}`, on => {
    assert(typeof on === 'boolean', 'E-PRECOND', { need: 'boolean' });
    display[name] = on;
    if (!on) selection = selection.filter(ref => ref.t !== (name === 'rightAngle' ? 'marker' : 'guide'));
  });
  camera('view.toBase', ref => { view = base(get(ref)); });
  camera('view.toZero', ref => {
    const entry = segment(ref);
    if (!entry.n.parent) return { info: 'I-NOOP-ROOT-SEGMENT' };
    view = zero(entry);
  });
  camera('view.orbit', d => {
    assert(finite(d?.dyaw) && finite(d?.dpitch), 'E-RANGE', { slot: 'orbit' });
    const [x, y] = view.frame;
    const yaw = v => rotate(v, y, d.dyaw);
    view = { ...view, mode: '3d', frame: view.frame.map(v => rotate(yaw(v), yaw(x), d.dpitch)) };
  });
  camera('view.pan', d => {
    assert(finite(d?.dx) && finite(d?.dy), 'E-RANGE', { slot: 'pan' });
    view = { ...view, center: onScreenPlane([viewport[0]/2 - d.dx, viewport[1]/2 - d.dy], view.center) };
  });
  camera('view.zoom', (factor, at = viewport.map(v => v/2)) => {
    assert(finite(factor) && factor > 0 && vector(at, 2), 'E-RANGE', { slot: 'zoom' });
    const next = { ...view, scale: clamp(view.scale * factor, .00001, 100000) };
    next.center = add(view.center, sub(onScreenPlane(at, view.center), onScreenPlane(at, view.center, next)));
    view = next;
  });
  camera('view.fit', () => {
    if (!cache.size) { view = front(); return; }
    const low = [Infinity, Infinity, Infinity], high = low.map(v => -v);
    for (const e of cache.values()) view.frame.forEach((axis, i) => {
      const value = dot(e.p, axis);
      low[i] = Math.min(low[i], value); high[i] = Math.max(high[i], value);
    });
    const span = sub(high, low), scale = Math.min(...viewport.map((v, i) => .75 * v / (span[i] || EPS)));
    view = { ...view, center: world(view.frame, mul(add(low, high), .5)), scale: clamp(scale, .00001, 100000) };
  });
  unsupported('draw.connect edit.disconnect', 'cross-tree-edges-deferred');
  unsupported('dim.setSibDist rel.add merge.do merge.undo fix.set fix.clear edit.reparent edit.mirror edit.rotateCopy', 'constraint-or-structure-not-implemented');
  unsupported('prompt.accept prompt.dismiss', 'suggestions-not-implemented');
  unsupported('draw.arc face.create face.auto face.select edge.split point.materialize file.export', 'future-block');

  function pruneSelection() {
    selection = selection.filter(ref => { try { refValue(ref); return true; } catch { return false; } });
  }
  function install(next, solved) {
    const previousTarget = cache.get(view.target);
    model = next; cache = solved;
    index = new Map([...cache.values()].map(e => [serialize(e.ref.path), e]));
    const target = cache.get(view.target);
    if (view.target !== null && !target) view = { ...view, mode: '3d', target: null };
    if (target && view.mode !== '3d') {
      const center = previousTarget ? add(view.center, sub(target.p, previousTarget.p)) : target.p;
      view = { ...(view.mode === 'base' ? base(target) : zero(target)), center };
    }
    pruneSelection();
  }
  function restore(from, into) {
    assert(from.length, 'E-PRECOND', { need: 'history' });
    const next = from.pop();
    into.push(model);
    install(next, evaluate(next));
  }
  bind('history.undo', 'history', () => restore(undo, redo));
  bind('history.redo', 'history', () => restore(redo, undo));

  function withConflict(document, error) {
    if (!['E-CONFLICT', 'E-CYCLE', 'E-LOCKED'].includes(error?.code) || error.params?.attempts || error.params?.chain || error.params?.constraints) return error;
    return { code: error.code, params: describeConflict(document, error) };
  }
  function prepareModel(name, action, args) {
    const draft = structuredClone(model);
    let next = draft;
    try {
      const change = action.run(draft, ...args);
      next = change.document ?? draft;
      const changed = serialize(next) !== serialize(model);
      const solved = change.solved ?? (changed || change.reset ? evaluate(next) : cache);
      return { change, next, changed, solved };
    } catch (error) {
      const result = withConflict(next, error);
      if (['E-CONFLICT', 'E-CYCLE', 'E-LOCKED'].includes(result?.code)) {
        const requested = name.startsWith('dim.') && name !== 'dim.removeAngle' && name !== 'dim.remove'
          ? { kind: name, refs: args.slice(0, -1), value: args.at(-1) } : null;
        throw { code: result.code, params: { ...(requested ? { requested } : {}), ...result.params, action: name } };
      }
      throw result;
    }
  }
  bind('model.preview', 'query', (name, ...args) => {
    const action = actions.get(name);
    assert(action, 'E-NOTFOUND', { action: name });
    assert(action.type !== 'unsupported', 'E-UNSUPPORTED', { action: name, reason: action.reason });
    assert(action.type === 'model', 'E-PRECOND', { need: 'model-action', action: name });
    const { change, next, changed, solved } = prepareModel(name, action, args);
    const moved = [...solved.values()].flatMap(e => {
      const old = cache.get(e.n.id);
      return old && serialize(old.ref) === serialize(e.ref) && norm(sub(e.p, old.p)) > EPS ? [{ref:e.ref, from:old.p, to:e.p}] : [];
    });
    return { data: change.data ?? null, changed: changed || !!change.reset, moved, nodeCount: next.nodes.length,
      ...(change.warning ? { warning: change.warning } : {}) };
  });
  function run(name, ...args) {
    let result;
    try {
      const action = actions.get(name);
      assert(action, 'E-NOTFOUND', { action: name });
      assert(action.type !== 'unsupported', 'E-UNSUPPORTED', { action: name, reason: action.reason });
      let data, info, warning, effects = [action.type];
      if (action.type === 'model') {
        const { change, next, changed, solved } = prepareModel(name, action, args);
        ({ data, info, warning } = change);
        effects = [];
        if (changed || change.reset) {
          if (changed) { undo.push(model); redo.length = 0; }
          if (change.reset) { selection = []; selectionScope = 'exact'; view = front(); tool = 'draw'; }
          install(next, solved);
          if (change.nextView) view = change.nextView;
          effects = ['model', 'cache'];
          if (change.reset && cache.size) actions.get('view.fit').run();
        }
      } else if (action.type === 'query') { data = action.run(...args); effects = []; }
      else {
        const outcome = action.run(...args);
        info = outcome?.info;
        if (action.type === 'history') effects = ['model', 'cache'];
        if (action.type === 'view' && selection.some(ref => ref.t === 'guide')) {
          pruneSelection(); effects.push('session');
        }
      }
      result = { ok: true, data: structuredClone(data ?? null), effects, ...(info ? { info } : {}),
        ...(warning ? { warning: structuredClone(warning) } : {}) };
    } catch (error) {
      if (!error?.code) console.error(error);
      let params;
      try { params = structuredClone({ action: name, ...error?.params }); }
      catch { params = { reason: 'non-serializable-parameters' }; }
      return { ok: false, code: error?.code ?? 'E-INTERNAL', params };
    }
    if (result.effects.length) for (const listener of listeners) listener(result.effects);
    return result;
  }
  function snapshot() {
    const points = [...cache.values()].map(e => ({ ref: e.ref, label: e.n.label, position: e.p, frame: e.f,
      parent: e.n.parent === null ? null : cache.get(e.n.parent).ref,
      params: e.n.id ? Object.fromEntries(slots.map((slot, i) => [slot, param(e.values[i],
        i && e.n.angles && e.n[slot].kind === 'free' ? 'derived' : e.n[slot].kind)])) : null,
      angles: e.n.angles?.map(rel => ({ ref: segRef(cache.get(rel.base)), value: rel.angle })) ?? [],
      freedom: e.n.id ? { direction: e.dof, length: e.n.r.kind === 'free' } : null, fixed: e.fixed,
      marker: display.rightAngle && rightAngle(e.n) ? marker(e) : null }));
    return structuredClone({ points, baseLength: cache.get(1)?.n.r.kind === 'dim' ? cache.get(1).n.r.value : null,
      view: { ...view, target: cache.get(view.target)?.ref ?? null }, display, selection, selectionScope, tool, settings,
      history: { undo: undo.length, redo: redo.length }, viewport });
  }
  const api = Object.freeze({ run, snapshot, actions: () => Object.fromEntries([...actions].map(([name, {type, reason}]) => [name, { type, ...(reason ? { reason } : {}) }])) });
  return { api, subscribe: listener => listeners.add(listener), resize: size => { viewport = size; }, project };
}