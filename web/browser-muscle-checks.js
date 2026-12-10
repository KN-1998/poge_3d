// Isolated Tabbit page. Confirm actual pointer snapping rather than only command results.
await page.goto('file:///D:/poge3d/Poge3D.html');
await page.evaluate(()=>{const run=(name,...args)=>{const r=Poge3D.run(name,...args);if(!r.ok)throw Error(JSON.stringify(r));return r.data;};const a=run('draw.start',[0,0,4]),b=run('draw.extend',{path:[]},[6,0,0]);run('muscle.add',a,b);run('view.fit');});
await page.locator('#muscle').click();
const box=await page.locator('#canvas').boundingBox();const mid=await page.evaluate(()=>{drawScene();return picks.midpoints[0].at;});
await page.mouse.move(box.x+mid[0]+2,box.y+mid[1]);
if(!await page.evaluate(()=>hover?.ref.t==='mid'))throw Error('pointer did not acquire midpoint');
await page.mouse.click(box.x+mid[0]+2,box.y+mid[1]);
if(!await page.evaluate(()=>Poge3D.snapshot().midpoints[0]?.parents.length===1))throw Error('common mother not materialized exactly once');
const bone=await page.evaluate(()=>{drawScene();const [a,b]=picks.segments.find(p=>p.ref.t==='segment').line;return a.map((v,i)=>.35*v+.65*b[i]);});
await page.mouse.click(box.x+bone[0],box.y+bone[1],{button:'right'});await page.getByRole('button',{name:'以子端为圆心、垂直此骨线画圆'}).click();await page.locator('#editValue').fill('2');await page.locator('#editor button[type=submit]').click();
return await page.evaluate(()=>{const s=Poge3D.snapshot();if(s.curves[0]?.radius!==2 || s.points.length!==3)throw Error('circle editor failed');return {midpoints:s.midpoints.length,supports:s.midpoints[0].parents.length,circleRadius:s.curves[0].radius,bonePoints:s.points.length};});
