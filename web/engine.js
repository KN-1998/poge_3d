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
const empty = () => ({ format: 'Poge3D.skeleton/1', nextId: 1, nodes: [] });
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

function evaluate(model) {
  const cache = new Map();
  for (const n of model.nodes) {
    if (n.id === 0) { cache.set(0, { n, p: O, f: I, ref: { path: [] } }); continue; }
    const parent = cache.get(n.parent);
    const f = relative(parent.f, n.a.value, n.b.value);
    const p = add(parent.p, mul(f[2], n.r.value));
    assert(vector(p, 3), 'E-RANGE', { slot: 'position' });
    cache.set(n.id, { n, p, f, ref: { path: [...parent.ref.path, n.name] } });
  }
  return cache;
}

function validateDocument(input) {
  let doc;
  try { doc = typeof input === 'string' ? JSON.parse(input) : input; }
  catch { assert(false, 'E-FORMAT'); }
  assert(doc?.format === empty().format && Array.isArray(doc.nodes) && Number.isSafeInteger(doc.nextId) && doc.nextId >= 1, 'E-FORMAT');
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
    return clean;
  });
  return { format: doc.format, nextId: doc.nextId, nodes };
}

function createWorkbench() {
  let model = empty(), cache = evaluate(model), index = new Map(), view = front();
  let tool = 'draw', plane = 'base', selection = [], viewport = [1, 1], display = { zeroLine: true, rightAngle: true };
  let settings = controls();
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
  function rootPlaneEnd(end) {
    const firstChild = model.nodes.find(n => n.parent === 0);
    const normal = firstChild ? cache.get(firstChild.id).f[1] : Y;
    if (vector(end?.at, 2)) {
      const depth = view.frame[2], alignment = dot(normal, depth);
      assert(Math.abs(alignment) > ANGLE, 'E-PRECOND', { need: 'root-plane-visible' });
      const p = onScreenPlane(end.at, O);
      return sub(p, mul(depth, dot(normal, p) / alignment));
    }
    assert(vector(end, 3), 'E-RANGE', { slot: 'end' });
    assert(Math.abs(dot(normal, end)) <= norm(end) * ANGLE, 'E-PRECOND', { need: 'point-on-root-plane' });
    return end;
  }
  function base(entry) {
    assert(entry.n.id !== 0, 'E-NO-BASEPLANE');
    return { ...view, mode: 'base', frame: entry.f, center: entry.p, target: entry.n.id };
  }
  function zero(entry) {
    const [x, y, z] = entry.f;
    return { ...view, mode: 'zero', frame: [z, x, y], center: entry.p, target: entry.n.id };
  }
  const drawPlane = (parent, mode) => parent.n.id ? (mode === 'zero' ? zero(parent) : base(parent)) : view;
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
      // Re-express the empty drawing plane as canonical XZ. No pose enters the file.
      nextView = { ...front(), scale: view.scale };
      nextView.center = mul(onScreenPlane(end.from, O, nextView), -1);
      end = onScreenPlane(end.at, O, nextView);
    }
    const parent = { n: root(), p: O, f: I, ref: { path: [] } };
    draft.nodes.push(parent.n);
    return { data: addPoint(draft, parent, inverse(parent, end)), nextView };
  }
  command('draw.start', drawStart);
  command('draw.extend', (draft, parentRef, end, mode = plane) => {
    requireDraw();
    assert(['base', 'zero'].includes(mode), 'E-PRECOND', { need: 'draw-plane' });
    const parent = get(parentRef), nextView = drawPlane(parent, mode);
    if (!parent.n.id) end = rootPlaneEnd(end);
    else if (vector(end?.at, 2)) end = onScreenPlane(end.at, parent.p, nextView);
    const values = inverse(parent, end);
    const inBase = parent.n.id && mode === 'base';
    if (inBase) {
      assert(Math.abs(values[1] - PI/2) <= ANGLE, 'E-PRECOND', { need: 'point-on-parent-base-plane' });
      values[1] = PI/2;
    } else if (parent.n.id) {
      const delta = sub(end, parent.p);
      assert(Math.abs(dot(parent.f[1], delta)) <= values[0] * ANGLE, 'E-PRECOND', { need: 'point-on-parent-zero-plane' });
      values[2] = dot(parent.f[0], delta) < -EPS ? PI : 0;
    }
    const data = addPoint(draft, parent, values);
    if (inBase) draft.nodes.at(-1).a = param(PI/2, 'dim');
    return { data, nextView };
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
    return dimension(draft, entry, 'b', v);
  });
  command('dim.setAngle', (draft, first, second, v) => {
    const a = segment(first), b = segment(second);
    assert(finite(v) && v >= 0 && v <= PI, 'E-RANGE', { slot: 'angle' });
    if (b.n.parent === a.n.id || a.n.parent === b.n.id) return dimension(draft, b.n.parent === a.n.id ? b : a, 'a', PI - v);
    assert(a !== b && a.n.parent === b.n.parent, 'E-PRECOND', { need: 'adjacent-or-sibling-segments' });
    assert(false, 'E-UNSUPPORTED', { reason: 'sibling-angle' });
  });
  command('rel.remove', (draft, ref) => {
    const valid = refValue(ref);
    assert(valid.t === 'marker', 'E-UNSUPPORTED', { reason: 'relation-kind' });
    const n = draft.nodes.find(n => `${n.id}:a` === valid.id);
    n.a = param(n.a.value);
    return { data: valid };
  });
  command('edit.delete', (draft, object) => {
    const ref = refValue(object);
    assert(ref.t === 'point' || ref.t === 'segment', 'E-PRECOND', { need: 'point-or-segment' });
    const target = ref.t === 'point' ? get(ref.ref) : segment(ref.ref);
    assert(target.n.id !== 0, 'E-ROOT');
    draft.nodes = draft.nodes.filter(n => !inside(cache.get(n.id).ref, target.ref));
    return { data: target.ref };
  });
  command('edit.move', (draft, targets, to) => {
    assert(Array.isArray(targets) && targets.length, 'E-PRECOND', { need: 'move-targets' });
    const entries = [...new Set(targets.map(get))];
    assert(entries.every(e => e.n.id !== 0), 'E-LOCKED', { reason: 'root' });
    const roots = selectionRoots(entries);
    assert(roots.length === 1, 'E-UNSUPPORTED', { reason: 'multiple-selection-roots' });
    const entry = roots[0], n = withDraft(draft, entry);
    if (n.parent === 0) to = rootPlaneEnd(to);
    else if (vector(to?.at, 2)) to = onScreenPlane(to.at, entry.p);
    const values = inverse(cache.get(n.parent), to, n.b.value);
    slots.forEach((slot, i) => {
      const old = n[slot].value;
      const delta = Math.abs(values[i] - old);
      const difference = slot === 'b' ? Math.min(delta, TAU - delta) : delta;
      const tolerance = slot === 'r' ? 1e-8 : ANGLE;
      assert(n[slot].kind === 'free' || difference <= tolerance, 'E-LOCKED', { slot });
      if (n[slot].kind === 'free' && difference > tolerance) n[slot] = param(values[i]);
    });
    return { data: entry.ref };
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
  session('draw.setPlane', mode => {
    assert(['base', 'zero'].includes(mode), 'E-PRECOND', { need: 'draw-plane' });
    plane = mode;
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
  session('select.set', ref => { selection = [refValue(ref)]; });
  session('select.toggle', ref => {
    const valid = refValue(ref), i = selection.findIndex(item => serialize(item) === serialize(valid));
    if (i < 0) selection.push(valid); else selection.splice(i, 1);
  });
  session('select.clear', () => { selection = []; });
  session('select.subtree', ref => {
    const entry = get(ref);
    selection = [...cache.values()].filter(e => inside(e.ref, entry.ref)).map(e => point(e.ref));
  });
  session('select.box', rect => {
    const { x0, y0, x1, y1 } = rect ?? {};
    assert([x0, y0, x1, y1].every(finite), 'E-RANGE', { slot: 'box' });
    selection = [...cache.values()].filter(e => {
      const [x, y] = project(e.p);
      return x >= Math.min(x0, x1) && x <= Math.max(x0, x1) && y >= Math.min(y0, y1) && y <= Math.max(y0, y1);
    }).map(e => point(e.ref));
  });
  for (const name of Object.keys(display)) session(`display.${name}`, on => {
    assert(typeof on === 'boolean', 'E-PRECOND', { need: 'boolean' });
    display[name] = on;
    if (!on) selection = selection.filter(ref => ref.t !== (name === 'rightAngle' ? 'marker' : 'guide'));
  });
  camera('view.toBase', ref => { view = base(get(ref)); });
  camera('view.toDrawPlane', ref => { requireDraw(); view = drawPlane(get(ref), plane); });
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

  function run(name, ...args) {
    let result;
    try {
      const action = actions.get(name);
      assert(action, 'E-NOTFOUND', { action: name });
      assert(action.type !== 'unsupported', 'E-UNSUPPORTED', { action: name, reason: action.reason });
      let data, info, effects = [action.type];
      if (action.type === 'model') {
        const draft = structuredClone(model), change = action.run(draft, ...args);
        const next = change.document ?? draft;
        data = change.data; info = change.info;
        const changed = serialize(next) !== serialize(model);
        effects = [];
        if (changed || change.reset) {
          const solved = evaluate(next);
          if (changed) { undo.push(model); redo.length = 0; }
          if (change.reset) { selection = []; view = front(); tool = 'draw'; plane = 'base'; }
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
      result = { ok: true, data: structuredClone(data ?? null), effects, ...(info ? { info } : {}) };
    } catch (error) {
      if (!error?.code) console.error(error);
      return { ok: false, code: error?.code ?? 'E-INTERNAL', params: error?.params ?? {} };
    }
    if (result.effects.length) for (const listener of listeners) listener(result.effects);
    return result;
  }
  function snapshot() {
    const points = [...cache.values()].map(e => ({ ref: e.ref, label: e.n.label, position: e.p, frame: e.f,
      parent: e.n.parent === null ? null : cache.get(e.n.parent).ref,
      params: e.n.id ? Object.fromEntries(slots.map(slot => [slot, e.n[slot]])) : null,
      marker: display.rightAngle && rightAngle(e.n) ? marker(e) : null }));
    return structuredClone({ points, baseLength: cache.get(1)?.n.r.kind === 'dim' ? cache.get(1).n.r.value : null,
      view: { ...view, target: cache.get(view.target)?.ref ?? null }, display, selection, tool, plane, settings,
      history: { undo: undo.length, redo: redo.length }, viewport });
  }
  const api = Object.freeze({ run, snapshot, actions: () => Object.fromEntries([...actions].map(([name, {type, reason}]) => [name, { type, ...(reason ? { reason } : {}) }])) });
  return { api, subscribe: listener => listeners.add(listener), resize: size => { viewport = size; }, project };
}