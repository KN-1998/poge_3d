import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(process.env.POGE_PLAYWRIGHT ? pathToFileURL(process.env.POGE_PLAYWRIGHT) : import.meta.url);
const { chromium } = require('playwright');
const browser = await chromium.launch({ headless: true, executablePath: process.env.POGE_CHROMIUM });
const target = new URL('../Poge3D.html', import.meta.url).href;
const failures = [], requests = [];
const watch = page => {
  page.on('pageerror', error => failures.push(error.message));
  page.on('console', msg => { if (msg.type() === 'error') failures.push(msg.text()); });
  page.on('request', req => { if (/^https?:/.test(req.url())) requests.push(req.url()); });
};
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 780 }, offline: true, acceptDownloads: true });
  watch(page);
  await page.goto(target);
  const stage = page.locator('#canvas'), snapshot = () => page.evaluate(() => Poge3D.snapshot());
  await page.waitForFunction(() => Poge3D.snapshot().viewport[0] > 300);
  assert.equal(await page.locator('#definition').innerText(),'空骨架');
  const box = await stage.boundingBox(), at = ([x, y]) => [box.x+x, box.y+y];
  const mouse = page.mouse;
  const drag = async (start, end, button = 'left', during) => {
    await mouse.move(...at(start)); await mouse.down({button}); await mouse.move(...at(end), {steps: 6});
    if (during) await during();
    await mouse.up({button});
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
  };
  const pointScreen = async name => page.evaluate(name => {
    const {points, view, viewport} = Poge3D.snapshot();
    const p = points.find(p => (p.ref.path.at(-1) ?? 'O') === name);
    const delta = p.position.map((v, i) => v - view.center[i]);
    const dot = axis => axis.reduce((s, v, i) => s + v * delta[i], 0);
    return [viewport[0]/2 + dot(view.frame[0])*view.scale, viewport[1]/2 - dot(view.frame[1])*view.scale];
  }, name);
  await drag([170, 295], [365, 258]);
  assert.equal((await snapshot()).points.length, 2);
  assert.equal((await snapshot()).history.undo, 1);
  assert.match(await page.locator('#definition').innerText(),/不完全约束 · 1 个内部自由度/);
  await mouse.click(...at([265, 277]), {button: 'right'});
  assert.ok(await page.locator('#editor').isVisible(), 'right-click an unselected highlighted line');
  await page.locator('#editValue').fill('99'); await page.locator('#cancel').click();
  assert.equal((await snapshot()).baseLength,null); assert.equal((await snapshot()).history.undo,1);
  await mouse.click(...at([265, 277]), {button:'right'});
  await page.locator('#editValue').fill('55');
  await page.getByRole('button', { name: '应用', exact: true }).click();
  assert.equal((await snapshot()).baseLength, 55);
  assert.deepEqual((await pointScreen('A1')).map(Math.round), [365, 258]);
  await mouse.dblclick(...at(await pointScreen('A1')));
  const a = await pointScreen('A1'), baseView = (await snapshot()).view;
  assert.equal(baseView.mode, 'base');
  await drag(a, [a[0]+90, a[1]-60]);
  let s = await snapshot();
  assert.equal(s.points.length, 3);
  assert.deepEqual(s.view, baseView);
  assert.ok(s.points[2].marker);
  assert.equal(s.history.undo, 3);
  await page.waitForFunction(()=>!!picks);
  const marker = await page.evaluate(() => picks.markers[0].line[1]);
  assert.ok(marker.every(Number.isFinite));
  await mouse.click(...at(marker));
  assert.equal((await snapshot()).selection[0].t, 'marker');
  const [parent, child] = await Promise.all([pointScreen('A1'), pointScreen('B1')]);
  const length = Math.hypot(child[0]-parent[0], child[1]-parent[1]);
  await page.waitForFunction(()=>!!picks);
  const edge = await page.evaluate(() => picks.markers[0].line[0]);
  await mouse.click(...at(edge.map((v, i) => v + (child[i]-parent[i])*3/length)));
  assert.equal((await snapshot()).selection[0].t, 'segment', 'a nearby angle marker does not steal a click on the segment');
  const painted = await stage.evaluate(canvas => canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.some((v, i) => i % 4 === 3 && v > 200));
  assert.ok(painted);
  await mouse.click(...at(await pointScreen('B1')));
  assert.equal((await snapshot()).selection[0].ref.path.at(-1), 'B1');
  const oldFrame = s.view.frame;
  await drag([270, 270], [347, 290], 'middle');
  s = await snapshot();
  assert.equal(s.view.mode, '3d');
  assert.notDeepEqual(s.view.frame, oldFrame);
  await page.keyboard.down('Control');
  await drag([260, 260], [300, 300], 'middle');
  await page.keyboard.up('Control');
  assert.notDeepEqual((await snapshot()).view.center, s.view.center);
  await mouse.wheel(0, -260);
  await page.waitForFunction(scale => Poge3D.snapshot().view.scale > scale, s.view.scale);
  await page.keyboard.press('Control+z');
  assert.equal((await snapshot()).points.length, 2);
  await page.keyboard.press('Control+y');
  assert.equal((await snapshot()).points.length, 3);
  await page.locator('#rightAngle').uncheck();
  assert.equal((await snapshot()).points[2].marker, null);
  await mouse.click(...at(await pointScreen('B1')), {button: 'right'});
  await page.getByRole('button', { name: '恢复直角标记' }).click();
  assert.ok((await snapshot()).points[2].marker);
  const editLabel = page.locator('#editLabel');
  const escape = () => page.keyboard.press('Escape');
  const midpoint = async (a, b) => {
    const [p, q] = await Promise.all([pointScreen(a), pointScreen(b)]);
    return p.map((v, i) => (v + q[i]) / 2);
  };
  const point = await pointScreen('B1');
  const beforeClick = (await snapshot()).view;
  await mouse.click(...at(point));
  assert.deepEqual((await snapshot()).view, beforeClick, 'point single click leaves view unchanged');
  assert.deepEqual((await snapshot()).selection[0].ref.path, ['A1', 'B1']);
  await mouse.down();
  await mouse.move(...at([point[0]+2, point[1]]));
  await mouse.up();
  assert.deepEqual((await snapshot()).view, beforeClick, 'movement below the draw threshold is still a click');
  await mouse.dblclick(...at(point));
  let view = (await snapshot()).view;
  assert.equal(view.mode, 'base', 'double-click point faces its base plane');
  assert.deepEqual(view.target.path, ['A1', 'B1']);
  assert.deepEqual(view.center, (await snapshot()).points[2].position);

  // In a base view one of the two segments may project to a point. Rotate to expose both.
  await drag([270, 270], [370, 305], 'middle');
  const line = await midpoint('A1', 'B1');
  const beforeLine = (await snapshot()).view;
  await mouse.click(...at(line));
  assert.deepEqual((await snapshot()).view, beforeLine, 'line single click leaves view unchanged');
  await mouse.dblclick(...at(line));
  view = (await snapshot()).view;
  assert.equal(view.mode, 'zero', 'double-click child segment faces its zero plane');
  assert.deepEqual(view.target.path, ['A1', 'B1']);
  assert.deepEqual(view.frame[2], (await snapshot()).points[2].frame[1]);
  assert.ok(await page.locator('#editor').isHidden(), 'double-click never edits length');
  await escape();

  const firstLine = await midpoint('O', 'A1'), childLine = await midpoint('A1', 'B1');
  await mouse.dblclick(...at(firstLine));
  assert.deepEqual((await snapshot()).view, view, 'double-click root segment does not reorient');
  assert.ok(await page.locator('#editor').isHidden(), 'double-click never edits length');
  await escape();
  // A point selection must not mask the angle action, in either selection order.
  for (const order of [[childLine, firstLine], [firstLine, childLine]]) {
    const childPoint = await pointScreen('B1');
    await mouse.click(...at(childPoint));
    await page.keyboard.down('Control');
    for (const target of order) await mouse.click(...at(target));
    await page.keyboard.up('Control');
    const chosen = (await snapshot()).selection;
    assert.equal(chosen.filter(item => item.t === 'segment').length, 2);
    assert.equal(chosen.filter(item => item.t === 'point').length, 1);
    assert.ok(await page.locator('#menu').isHidden());
    assert.ok(await page.locator('#editor').isHidden());
    await mouse.click(...at(childPoint), {button: 'right'});
    assert.deepEqual((await snapshot()).selection, chosen);
    await page.getByRole('button', {name:'\u6807\u6ce8\u6298\u89d2'}).click({timeout:3000});
    assert.equal(await editLabel.textContent(), '\u6298\u89d2\uff08\u5ea6\uff09');
    await page.locator('#editValue').fill('120');
    await page.locator('#editor button[type=submit]').click();
    assert.ok(Math.abs((await snapshot()).points[2].params.a.value - Math.PI/3) < 1e-10);
    await page.keyboard.press('Control+z');
    assert.equal((await snapshot()).points[2].params.a.value, Math.PI/2);
  }

  await mouse.dblclick(...at(await pointScreen('A1')));
  assert.equal((await snapshot()).view.mode, 'base');
  const baseGuide = await page.evaluate(() => {
    drawScene();
    const [x, y] = picks.guide.line[0];
    const [x2, y2] = picks.guide.line[1];
    return [x*.85+x2*.15, y*.85+y2*.15];
  });
  const bLine = await midpoint('A1', 'B1');
  await mouse.click(...at(bLine));
  await page.keyboard.down('Control');
  await mouse.click(...at(baseGuide));
  await page.keyboard.up('Control');
  assert.equal((await snapshot()).selection.at(-1).t, 'guide');
  await mouse.click(...at(bLine), {button:'right'});
  await page.getByRole('button', {name:'标注零位线角', exact:true}).click();
  await page.locator('#editValue').fill('37');
  await page.locator('#editor button[type=submit]').click();
  assert.ok(Math.abs((await snapshot()).points[2].params.b.value - 37*Math.PI/180) < 1e-10);
  await page.keyboard.press('Control+z');

  // The canvas is one DOM target: native click counts alone cannot identify a double-click on geometry.
  await drag([270, 270], [330, 300], 'middle');
  const beforeMixed = (await snapshot()).view;
  await mouse.click(...at(await midpoint('A1', 'B1')));
  await mouse.move(...at(await pointScreen('B1')));
  await mouse.down({clickCount:2});
  await mouse.up({clickCount:2});
  assert.deepEqual((await snapshot()).view, beforeMixed, 'two different objects are not a point double-click');

  const treePoint = page.locator('#tree button[title="A1.B1"]');
  await treePoint.click();
  assert.deepEqual((await snapshot()).view, beforeMixed, 'tree single click leaves view unchanged');
  await treePoint.dblclick();
  assert.equal((await snapshot()).view.mode, 'base', 'both clicks reach the same tree row');
  assert.deepEqual((await snapshot()).view.target.path, ['A1', 'B1']);

  const downloadPromise = page.waitForEvent('download');
  await page.locator('#save').click();
  const download = await downloadPromise;
  const file = await download.path();
  await page.locator('#new').click();
  assert.equal((await snapshot()).points.length, 0);
  await page.locator('#file').setInputFiles({name: 'skeleton.json', mimeType: 'application/json', buffer: (await import('node:fs')).readFileSync(file)});
  await page.waitForFunction(() => Poge3D.snapshot().points.length === 3);
  assert.equal((await snapshot()).baseLength, 55);
  await drag([270, 270], [327, 299], 'middle');
  const checkRounded = (actual, expected) => assert.deepEqual(actual.map(Math.round), expected.map(Math.round));
  const screenDrag = async (parentName, endpoint, delta) => {
    const before = await snapshot(), start = await pointScreen(parentName), end = start.map((v, i) => v + delta[i]);
    // Start slightly off the parent dot: the free end must still land at the cursor.
    await drag([start[0]+2, start[1]], end, 'left', async () => {
      assert.deepEqual((await snapshot()).view, before.view, 'no camera jump during the drag');
    });
    const after = await snapshot(), child = after.points.at(-1);
    assert.deepEqual(after.view, before.view, 'no camera jump on release');
    assert.equal(after.points.length, before.points.length + 1);
    assert.equal(child.marker, null, 'free drawing does not add a right angle');
    const parent = before.points.find(p => (p.ref.path.at(-1) ?? 'O') === parentName);
    const depth = child.position.reduce((sum, v, i) => sum + (v - parent.position[i]) * before.view.frame[2][i], 0);
    assert.ok(Math.abs(depth) < 1e-9, 'new line is parallel to the screen at its parent depth');
    checkRounded(await pointScreen(endpoint), end);
  };
  await screenDrag('B1', 'C1', [-80, -45]);
  await screenDrag('O', 'A2', [65, -80]);
  const c = await pointScreen('C1');
  await page.locator('#select').click();
  const beforeMove = (await snapshot()).history.undo;
  await drag(c, [c[0]-25, c[1]-33]);
  assert.equal((await snapshot()).history.undo, beforeMove + 1);
  await page.evaluate(() => Poge3D.run('settings.set', {keys: {draw:'d'}}));
  await page.keyboard.press('d');
  assert.equal((await snapshot()).tool, 'draw');
  if (process.env.POGE_SCREENSHOT) await page.screenshot({ path: process.env.POGE_SCREENSHOT });

  await page.locator('#new').click();
  await drag([170, 295], [340, 125]);
  // This part of the first segment passes through the label box for O.
  await mouse.dblclick(...at([183, 282]));
  assert.equal((await snapshot()).selection[0].t, 'segment');
  assert.ok(await page.locator('#editor').isHidden(), 'root double-click selects but does not edit');
  await escape();
  await mouse.click(...at(await pointScreen('A1')));
  await page.waitForFunction(()=>!!picks);
  const name = await page.evaluate(() => {
    const [x0, y0, x1, y1] = picks.labels.find(p => p.point.ref.path[0] === 'A1').box;
    return [(x0+x1)/2, (y0+y1)/2];
  });
  await mouse.click(...at(name), {button: 'right'});
  assert.equal(await editLabel.textContent(), '\u70b9\u540d');

  await escape();
  await page.locator('#draw').click();
  await drag(await pointScreen('O'), [90, 160]);
  await mouse.click(...at(await midpoint('O', 'A1')));
  await page.keyboard.down('Control');
  await mouse.click(...at(await midpoint('O', 'A2')));
  await page.keyboard.up('Control');
  assert.equal((await snapshot()).selection.filter(item => item.t === 'segment').length, 2);
  await mouse.click(...at(await midpoint('O', 'A2')), {button: 'right'});
  assert.ok(await page.getByRole('button', {name:'标注折角', exact:true}).isHidden());
  assert.ok(await page.locator('#editor').isHidden());
  for (const [label,field,expected] of [['垂直','pairs',Math.PI/2],['平行（反向）','pairs',Math.PI],['等长','equalLengths',null]]) {
    await page.locator('#menu').getByRole('button',{name:label,exact:true}).click();
    const doc=await page.evaluate(()=>JSON.parse(Poge3D.run('file.save').data));
    assert.deepEqual(doc[field], expected===null ? [[1,2]] : [{lines:[1,2],angle:expected}]);
    await page.keyboard.press('Control+z');
    await mouse.click(...at(await midpoint('O','A2')),{button:'right'});
  }
  await page.getByRole('button', {name:'标注兄弟夹角', exact:true}).click();
  await page.locator('#editValue').fill('60');
  await page.locator('#editor button[type=submit]').click();
  const sibling = await page.evaluate(() => Poge3D.run('dim.angleInfo', [{path:[]},{path:['A1']}], [{path:[]},{path:['A2']}]).data);
  assert.ok(Math.abs(sibling.value - Math.PI/3) < 1e-9);
  assert.equal(sibling.kind, 'sibling');
  await page.locator('#select').click();
  const siblingStart = await pointScreen('A1'), moveBefore = (await snapshot()).history.undo;
  await drag(siblingStart, [siblingStart[0]+35, siblingStart[1]-22], 'left', async () => {
    assert.equal((await snapshot()).history.undo, moveBefore, 'preview does not commit');
    assert.ok(await page.evaluate(() => gesture.preview?.length === 2));
  });
  assert.equal((await snapshot()).history.undo, moveBefore+1);
  const siblingState = await snapshot();
  assert.ok(siblingState.points[1].angles.length);
  assert.notDeepEqual(await pointScreen('A1'), siblingStart);
  assert.ok(await page.evaluate(() => {
    const {value} = Poge3D.run('dim.angleInfo', [{path:[]},{path:['A1']}], [{path:[]},{path:['A2']}]).data;
    return Math.abs(value - Math.PI/3) < 1e-9;
  }));
  // Complete geometry can be loaded without introducing a new root anchoring gesture.
  await page.evaluate(() => {
    const doc = JSON.parse(Poge3D.run('file.save').data), [, a, b] = doc.nodes;
    for (const slot of ['r','a','b']) b[slot].kind = 'dim';
    a.r.kind = 'dim';
    const result = Poge3D.run('file.open', doc);
    if (!result.ok) throw Error(JSON.stringify(result));
  });
  const ink = await page.evaluate(() => {
    const text = [], strokes = [], fillText = ctx.fillText, drawStroke = ctx.stroke;
    ctx.fillText = function(value, ...args) { text.push(value); return fillText.call(this, value, ...args); };
    ctx.stroke = function(...args) { strokes.push(this.strokeStyle); return drawStroke.apply(this, args); };
    try { drawScene(); } finally { ctx.fillText = fillText; ctx.stroke = drawStroke; }
    return {text, strokes};
  });
  assert.ok(ink.text.includes('60°'), 'angle dimensions are painted without selection');
  assert.ok(ink.text.some(value => /^\d+(?:\.\d+)?$/.test(value)), 'length is painted without selection');
  assert.ok(ink.strokes.includes('#000000'), 'complete segment uses pure black');

  await page.evaluate(() => {
    const P = Poge3D, O = {path:[]};
    P.run('file.new');
    P.run('draw.start', [10,0,0]); P.run('draw.extend', O, [0,0,10]);
    const doc = JSON.parse(P.run('file.save').data);
    for (const n of doc.nodes.slice(1)) for (const slot of ['a','b']) n[slot].kind = 'dim';
    if (!P.run('file.open', doc).ok) throw Error('Could not load conflict fixture');
  });
  await mouse.click(...at(await midpoint('O', 'A1')));
  await page.keyboard.down('Control');
  await mouse.click(...at(await midpoint('O', 'A2')));
  await page.keyboard.up('Control');
  await mouse.click(...at(await midpoint('O', 'A2')), {button: 'right'});
  await page.getByRole('button', {name:'标注兄弟夹角', exact:true}).click();
  await page.locator('#editValue').fill('60');
  const beforeConflict = await snapshot();
  await page.locator('#editor button[type=submit]').click();
  assert.ok(await page.locator('#editor').isVisible());
  assert.match(await page.locator('#editMessage').textContent(), /相关尺寸.*母子折角/s);
  // The conflict message may resize the canvas; the rejected model/session edit must be atomic.
  const afterConflict=await snapshot();
  assert.deepEqual({...afterConflict,viewport:beforeConflict.viewport}, beforeConflict);
  await page.locator('#cancel').click();

  await page.evaluate(() => {
    const P = Poge3D, A = {path:['A1']};
    P.run('file.new');
    P.run('draw.start', [10,0,0]); P.run('draw.extend', A, [10,0,5]);
    P.run('view.fit'); P.run('tool.set', 'select');
  });
  const exactStart = await pointScreen('A1');
  await mouse.click(...at(exactStart), {button:'right'});
  const selective = await snapshot();
  assert.equal(selective.selectionScope, 'exact');
  assert.deepEqual(selective.selection, [{t:'point', ref:{path:['A1']}}]);
  await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
  const atDrag=await pointScreen('A1');
  await drag(atDrag, [atDrag[0]-22, atDrag[1]+13]);
  const exactEnd = await snapshot();
  assert.equal(exactEnd.history.undo, selective.history.undo+1);
  assert.notDeepEqual(exactEnd.points[1].position, selective.points[1].position);
  assert.ok(Math.hypot(...exactEnd.points[2].position.map((x,i) => x-selective.points[2].position[i])) < 1e-9);

  await page.locator('#new').click();
  await drag([260, 250], [327, 282], 'middle');
  const emptyView = (await snapshot()).view;
  await drag([190, 280], [340, 130], 'left', async () => assert.deepEqual((await snapshot()).view, emptyView));
  assert.deepEqual((await snapshot()).view.frame, emptyView.frame);
  assert.equal((await snapshot()).view.scale, emptyView.scale);
  checkRounded(await pointScreen('O'), [190, 280]);
  checkRounded(await pointScreen('A1'), [340, 130]);

  // Replay the field model through the same space-angle form, not just the API.
  await page.locator('#file').setInputFiles(fileURLToPath(new URL('./fixtures/paired-branches.json',import.meta.url)));
  await page.waitForFunction(()=>Poge3D.snapshot().points.length===9);
  await page.evaluate(()=>{
    for (const [i,[a,b]] of [['A1','B3'],['A2','B1']].entries())
      Poge3D.run(i?'select.toggle':'select.set',{t:'segment',ref:[{path:[a]},{path:[a,b]}]});
  });
  await mouse.click(...at([12,12]),{button:'right'});
  await page.getByRole('button',{name:'\u6807\u6ce8\u7a7a\u95f4\u5939\u89d2',exact:true}).click();
  await page.locator('#editValue').fill('120'); await page.locator('#editor button[type=submit]').click();
  assert.ok(await page.locator('#editor').isHidden()); assert.equal((await snapshot()).definition.placement.dof,3);

  // Distant tips with the same short name: actual hit testing, both inspector
  // directions, canvas glyphs, undo/redo, reopen and replace a relation.
  await page.evaluate(()=>{
    const P=Poge3D, run=(...args)=>{const r=P.run(...args); if (!r.ok) throw Error(JSON.stringify(r)); return r.data;};
    run('file.new'); run('tool.set','draw'); const a=run('draw.start',[-25,0,0]), b=run('draw.extend',{path:[]},[25,0,0]);
    run('draw.extend',a,[-30,0,20]); run('draw.extend',b,[34,0,15]); run('view.fit'); run('tool.set','select');
  });
  const tipAt=async name=>at(await page.evaluate(name=>{
    drawScene(); const [[x,y],[u,v]]=picks.segments.find(s=>refPath(s.ref.ref[1])===name+'.B1').line;
    return [(x+u)/2,(y+v)/2];
  },name));
  const chooseTips=async()=>{
    await mouse.click(...await tipAt('A1')); await page.keyboard.down('Control');
    await mouse.click(...await tipAt('A2')); await page.keyboard.up('Control');
    await mouse.click(...await tipAt('A2'),{button:'right'});
  };
  const glyphs=async symbol=>page.evaluate(symbol=>{
    const original=ctx.fillText; let count=0;
    ctx.fillText=function(t,...args){ if (t===symbol) count++; return original.call(this,t,...args); };
    try {drawScene();return count;} finally {ctx.fillText=original;}
  },symbol);
  await chooseTips(); await page.locator('#menu').getByText('平行（同向）',{exact:true}).click();
  const parallelSave=await page.evaluate(()=>Poge3D.run('file.save').data);
  assert.equal(await glyphs('∥'),2);
  const dims=page.locator('#dimensions');
  for (const [name,peer] of [['A1','A2'],['A2','A1']]) {
    await mouse.click(...await tipAt(name));
    assert.ok(await dims.getByRole('button',{name:`与 ${peer}.B1：平行（同向） · 解除`}).isVisible());
  }
  await dims.getByText(/平行.*解除/).click(); assert.equal(await glyphs('∥'),0);
  await page.keyboard.press('Control+z'); assert.equal(await glyphs('∥'),2);
  await page.keyboard.press('Control+y'); assert.equal(await glyphs('∥'),0);
  await page.evaluate(d=>Poge3D.run('file.open',d),parallelSave);
  assert.equal(await glyphs('∥'),2); await chooseTips();
  await page.locator('#menu').getByText('解除平行（同向）约束',{exact:true}).click();
  await mouse.click(...await tipAt('A2'),{button:'right'});
  await page.locator('#menu').getByText('垂直',{exact:true}).click();
  assert.equal(await glyphs('⊥'),2); assert.equal(await glyphs('∥'),0);
  await mouse.click(...await tipAt('A1')); assert.match(await dims.innerText(),/与 A2.B1：垂直/);

  // A modeless UI editor must not outlive the model it was opened against.
  await page.evaluate(()=>{Poge3D.run('file.new'); Poge3D.run('draw.start',[35,0,10]); Poge3D.run('draw.extend',{path:[]},[-15,0,30]); Poge3D.run('tool.set','select');});
  const origin=await pointScreen('O'), first=await pointScreen('A1');
  const mid=at(first.map((v,i)=>(v+origin[i])/2));
  await mouse.click(...mid); await mouse.click(...at(await pointScreen('A2')),{button:'right'});
  assert.deepEqual((await snapshot()).selection,[{t:'point',ref:{path:['A2']}}]);
  await mouse.click(...mid,{button:'right'}); await page.locator('#editValue').fill('77');
  await page.evaluate(()=>{Poge3D.run('file.new');Poge3D.run('draw.start',[3,5,7]);});
  assert.equal(await page.locator('#editor').isVisible(),false);
  const fresh=await snapshot(); await page.locator('#editor').evaluate(form=>form.requestSubmit());
  assert.deepEqual(await snapshot(),fresh);

  // Live user's cross-parent block, plus actual segment stroke capture (not
  // merely finding any black canvas mark, which could be an unrelated label).
  const liveDoc=JSON.parse(readFileSync(new URL('./fixtures/live-cross-parent.json',import.meta.url),'utf8'));
  const checked=await page.evaluate(doc=>{
    const run=(...args)=>{const r=Poge3D.run(...args);if(!r.ok)throw Error(JSON.stringify(r));return r.data;};
    const O={path:[]},A={path:['A1']},B={path:['A1','B2']};
    run('file.open',doc); run('rel.perpendicular',[O,A],[A,B]);
    const geometry=Poge3D.snapshot(), saved=JSON.parse(run('file.save'));
    for(const n of saved.nodes.slice(1)) n.r.kind='dim';
    for(const n of [saved.nodes[1],saved.nodes[3]]) {n.a.kind='dim';n.b.kind='dim';}
    run('file.open',saved); run('view.fit'); run('select.set',{t:'segment',ref:[A,B]});
    const ink=()=>{
      const originals={};let path=[];const strokes=[];
      for(const key of ['beginPath','moveTo','lineTo','stroke']) originals[key]=ctx[key];
      ctx.beginPath=function(...args){path=[];return originals.beginPath.apply(this,args);};
      for(const key of ['moveTo','lineTo']) ctx[key]=function(x,y){path.push([x,y]);return originals[key].call(this,x,y);};
      ctx.stroke=function(...args){strokes.push({path:[...path],color:this.strokeStyle});return originals.stroke.apply(this,args);};
      try {drawScene();}finally{Object.assign(ctx,originals);}
      return picks.segments.map(s=>({ref:s.ref.ref[1],fixed:s.point.fixed,color:strokes.find(t=>t.path.length===2 &&
        t.path.every((p,i)=>p.every((v,j)=>Math.abs(v-s.line[i][j])<1e-7)))?.color}));
    };
    const full={definition:run('model.definition'),ink:ink()};
    run('dim.remove',[A,B],'r'); const released=ink();
    return {geometry,full,released,diagnostics:run('model.diagnostics')};
  },liveDoc);
  assert.equal(checked.geometry.definition.placement.dof,6);
  const axes=checked.geometry.points.slice(1).map(p=>{
    const parent=checked.geometry.points.find(q=>JSON.stringify(q.ref)===JSON.stringify(p.parent));
    const d=p.position.map((v,i)=>v-parent.position[i]); const length=Math.hypot(...d);return d.map(v=>v/length);
  });
  for(let i=0;i<axes.length;i++) for(let j=i+1;j<axes.length;j++)
    assert.ok(Math.abs(axes[i].reduce((v,x,k)=>v+x*axes[j][k],0))<1e-9);
  assert.equal(checked.full.definition.dof,0);
  assert.ok(checked.full.ink.every(s=>s.fixed && s.color==='#000000'));
  assert.equal(checked.released.find(s=>s.ref.path.join('.')==='A1.B2').fixed,false);
  assert.notEqual(checked.released.find(s=>s.ref.path.join('.')==='A1.B2').color,'#000000');
  assert.equal(checked.diagnostics.solver.complete,false);


  // A second, independent audit of actual muscle interactions, not only APIs.
  await page.evaluate(()=>{
    for(const [name,...args] of [['file.new'],['draw.start',[0,0,50]],
      ['draw.extend',{path:[]},[60,0,0]],['draw.extend',{path:[]},[-50,0,-30]],['view.fit']]) {
      const r=Poge3D.run(name,...args); if(!r.ok)throw Error(JSON.stringify(r));
    }
  });
  const boneState=await snapshot();
  assert.ok((await page.locator('#draw').innerText()).includes('\u753b\u9aa8\u7ebf'));
  assert.ok((await page.locator('#muscle').innerText()).includes('\u753b\u808c\u7ebf'));
  await page.locator('#muscle').click();
  await mouse.click(...at(await pointScreen('A1')));
  assert.equal((await snapshot()).muscles.length,0);
  assert.deepEqual((await snapshot()).view,boneState.view,'one click does not switch the view');
  await mouse.click(...at(await pointScreen('A2')));
  let muscleState=await snapshot();
  assert.equal(muscleState.muscles.length,1);
  assert.deepEqual(muscleState.points,boneState.points);
  assert.deepEqual(muscleState.view,boneState.view);
  assert.equal(muscleState.history.undo,boneState.history.undo+1);
  const muscleMid=async(a,b)=>{
    const [x,y]=await Promise.all([pointScreen(a),pointScreen(b)]);
    return x.map((v,i)=>(v+y[i])/2);
  };
  await mouse.move(...at([5,5]));
  const muscleInk=await page.evaluate(()=>{
    const original=ctx.stroke, colors=[];
    ctx.stroke=function(...args){colors.push(this.strokeStyle);return original.apply(this,args);};
    try{drawScene();}finally{ctx.stroke=original;}
    return colors;
  });
  assert.ok(muscleInk.includes('#527b8a') && muscleInk.includes('#a9cbd2'),'active muscle and background skeleton use contrasting ink');
  await mouse.click(...at(await muscleMid('A1','A2')),{button:'right'});
  assert.equal((await snapshot()).selection[0].t,'muscle');
  assert.ok((await page.locator('#dimensions').innerText()).includes('\u6d4b\u91cf\u957f\u5ea6'));
  await page.locator('#menu button').getByText('\u5220\u9664\u808c\u7ebf',{exact:true}).click();
  assert.equal((await snapshot()).muscles.length,0);
  assert.deepEqual((await snapshot()).points,boneState.points);
  await page.locator('#undo').click(); assert.equal((await snapshot()).muscles.length,1);
  await page.locator('#redo').click(); assert.equal((await snapshot()).muscles.length,0);
  await page.locator('#undo').click();
  const snapAt=await pointScreen('A3');
  await drag(await pointScreen('A2'),[snapAt[0]+3,snapAt[1]+2],'left',async()=>{
    const feedback=await page.evaluate(()=>{
      const circles=[],paths=[];let path=[];
      const old={arc:ctx.arc,fill:ctx.fill,beginPath:ctx.beginPath,moveTo:ctx.moveTo,lineTo:ctx.lineTo,stroke:ctx.stroke};
      ctx.arc=function(x,y,r,...args){circles.push({x,y,r});return old.arc.call(this,x,y,r,...args);};
      ctx.fill=function(...args){if(circles.length)circles.at(-1).color=this.fillStyle;return old.fill.apply(this,args);};
      ctx.beginPath=function(){path=[];return old.beginPath.call(this);};
      ctx.moveTo=function(x,y){path.push([x,y]);return old.moveTo.call(this,x,y);};
      ctx.lineTo=function(x,y){path.push([x,y]);return old.lineTo.call(this,x,y);};
      ctx.stroke=function(){paths.push({path:[...path],color:this.strokeStyle});return old.stroke.call(this);};
      try{drawScene();}finally{Object.assign(ctx,old);}
      const p=state.points.find(p=>p.ref.path[0]==='A3'), at=project(p.position).slice(0,2);
      return {at,circles,paths,snap:gesture.snap?.ref.ref,preview:gesture.preview};
    });
    assert.deepEqual(feedback.snap,{path:['A3']});
    assert.deepEqual(feedback.preview[1].slice(0,2),feedback.at,'preview ends at the point, not the nearby cursor');
    assert.ok(feedback.circles.some(c=>c.r===8 && c.color==='#cce7ec' && Math.hypot(c.x-feedback.at[0],c.y-feedback.at[1])<1e-9),'snap target halo was actually painted');
    assert.ok(feedback.paths.some(p=>p.color==='#278496' && p.path.length===2 && p.path[1].every((v,i)=>v===feedback.at[i])));
  });
  assert.equal((await snapshot()).muscles.length,2);
  assert.deepEqual((await snapshot()).points,boneState.points,'muscle drag never drags the skeleton');
  assert.deepEqual((await snapshot()).view,boneState.view);
  await mouse.click(...at(await muscleMid('A2','A3')));
  assert.equal((await snapshot()).midpoints.length,1);
  await page.keyboard.press('Escape');
  await page.locator('#select').click();
  const supportEnd=await muscleMid('A2','A3'),originScreen=await pointScreen('O');
  await mouse.click(...at(supportEnd.map((v,i)=>(v+originScreen[i])/2)));
  assert.equal((await snapshot()).selection[0]?.t,'support','support remains selectable away from the midpoint');
  for(const factor of [1.3,.6,1]) {
    if(factor===1)await page.locator('#fit').click();
    else await page.evaluate(f=>Poge3D.run('view.zoom',f),factor);
    const mid=await muscleMid('A2','A3');
    await mouse.move(...at(mid.map(Math.round)));
    assert.equal(await page.evaluate(()=>hover?.ref.t),'muscle','pixel-rounded midpoint highlights its source muscle');
    await mouse.click(...at(mid));
    const chosen=(await snapshot()).selection[0];
    assert.equal(chosen?.t,'muscle');assert.deepEqual(chosen.ref.map(p=>p.path[0]),['A2','A3']);
  }
  await page.keyboard.press('Delete');
  assert.equal((await snapshot()).muscles.length,1);
  assert.equal((await snapshot()).midpoints.length,0);
  assert.deepEqual((await snapshot()).points,boneState.points);
  await page.locator('#muscle').click();
  await mouse.move(...at(await pointScreen('A2'))); await mouse.down();
  await mouse.move(...at(await pointScreen('A3')),{steps:5});
  assert.ok(await page.evaluate(()=>!!gesture?.snap));
  await mouse.move(...at([20,40]),{steps:5});
  assert.equal(await page.evaluate(()=>gesture?.snap ?? null),null);
  await mouse.move(...at(await pointScreen('A3')),{steps:5});
  await page.keyboard.press('Escape'); await mouse.up();
  assert.equal(await page.evaluate(()=>gesture),null);
  assert.equal((await snapshot()).muscles.length,1,'cancel never creates the snapped edge');
  const muscleSaved=await page.evaluate(()=>Poge3D.run('file.save').data);
  await mouse.click(...at(await pointScreen('A1')));
  // Reopening a document with the same references must discard the old start.
  await page.evaluate(doc=>Poge3D.run('file.open',doc),muscleSaved);
  await page.locator('#muscle').click();
  await mouse.click(...at(await pointScreen('A3')));
  assert.equal((await snapshot()).muscles.length,1);
  await page.keyboard.press('Escape');
  await page.keyboard.press('m'); assert.equal((await snapshot()).tool,'muscle');
  await mouse.click(...at(await pointScreen('A2')));
  assert.equal((await snapshot()).muscles.length,1);
  await page.keyboard.press((await snapshot()).settings.keys.draw); assert.equal((await snapshot()).tool,'draw');
  await page.keyboard.press('m');
  await mouse.click(...at(await pointScreen('A3')));
  assert.equal((await snapshot()).muscles.length,1,'switching tool clears a pending start');
  await page.evaluate(doc=>Poge3D.run('file.open',doc),muscleSaved);
  await page.waitForTimeout(30);
  assert.equal(await page.evaluate(()=>Poge3D.run('file.save').data),muscleSaved);
  assert.deepEqual((await snapshot()).points,boneState.points);

  await page.locator('#file').setInputFiles(fileURLToPath(new URL('./fixtures/relative-tetrahedron.json',import.meta.url)));
  await page.waitForFunction(()=>Poge3D.snapshot().points.length===4);
  assert.match(await page.locator('#definition').innerText(),/全约束 · 0 个内部自由度/);
  const rigid=await snapshot(); assert.equal(rigid.definition.placement.dof,3);
  const rigidInk=await page.evaluate(()=>{
    const colors=[],old=ctx.stroke;ctx.stroke=function(){colors.push(this.strokeStyle);return old.call(this);};
    try{drawScene();}finally{ctx.stroke=old;}return colors;
  });
  assert.ok(rigid.points.slice(1).every(p=>p.fixed && !p.worldFixed));
  assert.ok(rigidInk.filter(c=>c==='#000000').length>=3);
  assert.ok(rigidInk.includes('#a9cbd2'));

  await page.locator('#file').setInputFiles(fileURLToPath(new URL('./fixtures/rigid-direction-wheel.json',import.meta.url)));
  await page.waitForFunction(()=>Poge3D.snapshot().points.length===6);
  const closure=await snapshot();
  assert.equal(closure.definition.dof,0); assert.equal(closure.definition.placement.dof,null);
  const proof=closure.definition.solution.certificate;
  assert.equal(proof.dimension,0);
  const wheel=proof.closures.find(c=>c.kind==='finite-fibre-direction-closure');
  assert.deepEqual(wheel.vertices,[1,2,3,4,5]);
  assert.ok(wheel.joins.some(join=>join.shared.length===2 && join.result.length===5));
  const closureInk=await page.evaluate(()=>{
    const colors=[],old=ctx.stroke;ctx.stroke=function(){colors.push(this.strokeStyle);return old.call(this);};
    try{drawScene();}finally{ctx.stroke=old;}return colors;
  });
  assert.ok(closureInk.filter(c=>c==='#000000').length>=5);
  assert.ok(closure.points.every(p=>p.fixed));
  const closureSaved=await page.evaluate(()=>Poge3D.run('file.save').data);
  const unsupported=await page.evaluate(()=>Poge3D.run('dim.setAngle',
    [{path:[]},{path:['A2']}],[{path:[]},{path:['A3']}],.7));
  assert.equal(unsupported.ok,false); assert.equal(unsupported.code,'E-SOLVE');
  assert.equal(unsupported.params.candidateState,'undetermined');
  assert.equal(await page.evaluate(()=>Poge3D.run('file.save').data),closureSaved);

  // The normal points into the screen. The projected skeleton alone has
  // zero span; framing must still include the entire circle on file open.
  const circleFile=await page.evaluate(()=>{
    const run=(action,...args)=>{const r=Poge3D.run(action,...args);if(!r.ok)throw Error(r.code);return r.data;};
    run('file.new');const a=run('draw.start',[0,1,0]);run('muscle.circle',a,[{path:[]},a],100);
    return run('file.save');
  });
  await page.evaluate(doc=>Poge3D.run('file.open',doc),circleFile);
  await page.locator('#fit').click();
  const circle=await snapshot(),[w,h]=circle.viewport,r=100*circle.view.scale;
  assert.ok(Math.abs(2*r-.75*Math.min(w,h))<1e-6);
  // Zoom about a point between the former fixed segments. A chord of the
  // old 72-gon is now more than the pick tolerance away from the true rim.
  const rim=[w/2+r*Math.cos(Math.PI/72),h/2+r*Math.sin(Math.PI/72)];
  await page.evaluate(at=>Poge3D.run('view.zoom',100,at),rim);
  await mouse.move(...at(rim));
  assert.equal(await page.evaluate(()=>hover?.ref.t),'curve');
  await mouse.click(...at(rim));assert.equal((await snapshot()).selection[0]?.t,'curve');
  await page.evaluate(()=>Poge3D.run('view.pan',{dx:80,dy:0}));
  assert.equal(await page.evaluate(()=>hover),null,'panning must not retain stale highlights');
  assert.equal(await page.evaluate(()=>Poge3D.run('file.save').data),circleFile);

  const mobile = await browser.newPage({ viewport: {width: 375, height: 650}, isMobile: true, hasTouch: true, offline: true });
  watch(mobile);
  await mobile.goto(target);
  await mobile.waitForFunction(() => Poge3D.snapshot().viewport[0] > 100);
  assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth === innerWidth));
  assert.ok(await mobile.locator('#intro').isVisible());
  const cdp = await mobile.context().newCDPSession(mobile);
  const mobileBox = await mobile.locator('#canvas').boundingBox();
  const coords = (x, y) => [{ x: mobileBox.x+x, y: mobileBox.y+y, id: 0 }];
  await cdp.send('Input.dispatchTouchEvent', {type:'touchStart', touchPoints:coords(100, 160)});
  // A paced drag avoids an artificial instantaneous fling in Chromium's touch pipeline.
  for(let i=1;i<=8;i++) {
    await mobile.waitForTimeout(25);
    await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:coords(100+100*i/8,160-20*i/8)});
  }
  await cdp.send('Input.dispatchTouchEvent', {type:'touchEnd', touchPoints:[]});
  await mobile.waitForFunction(() => Poge3D.snapshot().points.length === 2);

  // Allow Chromium's synthetic fling/tap suppression to settle; rapid switching is not certified here.
  await mobile.waitForTimeout(1000);
  const mobileTargets=await mobile.evaluate(()=>{
    Poge3D.run('draw.extend',{path:[]},[-15,0,20]); Poge3D.run('view.fit');
    const s=Poge3D.snapshot();
    return s.points.slice(1).map(p=>{
      const d=p.position.map((v,i)=>v-s.view.center[i]);
      const dot=a=>a.reduce((n,v,i)=>n+v*d[i],0);
      return [s.viewport[0]/2+dot(s.view.frame[0])*s.view.scale,s.viewport[1]/2-dot(s.view.frame[1])*s.view.scale];
    });
  });
  await mobile.locator('#muscle').tap();
  assert.equal(await mobile.evaluate(()=>Poge3D.snapshot().tool),'muscle');
  for(const [x,y] of mobileTargets) await mobile.touchscreen.tap(mobileBox.x+x,mobileBox.y+y);
  assert.equal(await mobile.evaluate(()=>Poge3D.snapshot().muscles.length),1);
  assert.equal(await mobile.evaluate(()=>Poge3D.snapshot().points.length),3);
  assert.deepEqual(failures, []);
  assert.deepEqual(requests, []);
  console.log('Chromium file:// offline: desktop sketch/navigation/edit/history/JSON, muscle click/drag/delete/colors/history, and mobile touch/layout/muscles passed.');
} finally { await browser.close(); }
