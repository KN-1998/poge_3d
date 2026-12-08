// Run only on a NEW isolated page. The captured scene contains no session state.
const checks=[],errors=[];
const check=(ok,label)=>{if(!ok)throw Error(label);checks.push(label);};
page.on('pageerror',e=>errors.push(String(e)));page.setDefaultTimeout(4000);
await page.goto('file:///D:/poge3d/Poge3D.html',{waitUntil:'domcontentloaded'});
await page.waitForFunction(()=>!!window.Poge3D?.agent);
const run=async(name,...args)=>{const r=await page.evaluate(({name,args})=>Poge3D.run(name,...args),{name,args});if(!r.ok)throw Error(JSON.stringify(r));return r.data;};
const snap=()=>page.evaluate(()=>Poge3D.snapshot());
const tick=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
const O={path:[]},a={path:['A1']},b={path:['A1','B1']},c={path:['A2']};
await page.locator('#file').setInputFiles('D:/poge3d/web/fixtures/cross-parent-clock-hinge.json');
await page.waitForFunction(()=>Poge3D.snapshot().points.length===5);
check((await snap()).definition.dof===1,'captured scene reports a genuine internal hinge, not undetermined or full');
check((await page.locator('#definition').innerText()).startsWith('不完全约束'),'UI reports underconstraint');
const saved=await run('file.save');
const measured=[];
for(const angle of [Math.PI/3,2*Math.PI/3]) {
  const result=await page.evaluate(({angle,c,a,b})=>{
    const A=Poge3D.agent;A.describe({actions:['dim.setAngle']});const before=A.inspect();
    const steps=[{action:'dim.setAngle',args:[[{path:[]},c],[a,b],angle]}],preview=A.preview(steps);
    return {preview,apply:preview.ok?A.apply(steps,{ifRevision:before.revision}):null,after:A.inspect()};
  },{angle,c,a,b});
  check(result.preview.ok && result.apply.ok && result.after.state.definition.dof===0,'native angle transaction removes the internal freedom');
  const s=await snap(),p=r=>s.points.find(p=>JSON.stringify(p.ref)===JSON.stringify(r)).position;
  const v=p(c),w=p(b).map((x,i)=>x-p(a)[i]);
  const cosine=v.reduce((n,x,i)=>n+x*w[i],0)/(Math.hypot(...v)*Math.hypot(...w));
  check(Math.abs(cosine-Math.cos(angle))<1e-8,'Cartesian measurement verifies requested angle');
  measured.push(Math.hypot(...p(b).map((x,i)=>x-p(c)[i])));
  check(s.points.slice(1).every(p=>p.fixed),'relative full reaches all bone flags');
  await run('history.undo');check(await run('file.save')===saved && (await snap()).definition.dof===1,'undo restores the exact captured scene');
}
check(Math.abs(measured[0]-measured[1])>10,'two satisfying variants have different internal distances, disproving captured rigidity');
await run('rel.perpendicular',[O,c],[a,b]);await run('tool.set','select');
await run('view.orbit',{dyaw:.7,dpitch:.4});await run('view.fit');await tick();
check((await page.locator('#definition').innerText()).startsWith('全约束'),'UI reports full after the actual missing relation');
const s=await snap();
const screen=r=>{
  const p=s.points.find(p=>JSON.stringify(p.ref)===JSON.stringify(r));const v=p.position.map((x,i)=>x-s.view.center[i]);
  const d=a=>a.reduce((sum,x,i)=>sum+x*v[i],0);
  return [s.viewport[0]/2+d(s.view.frame[0])*s.view.scale,s.viewport[1]/2-d(s.view.frame[1])*s.view.scale];
};
const q=screen(O),r=screen(a),probe=q.map((v,i)=>(v+r[i])/2);
const black=await page.locator('#canvas').evaluate((canvas,p)=>{
  const k=canvas.width/canvas.getBoundingClientRect().width;
  const pixels=canvas.getContext('2d').getImageData(Math.round(p[0]*k)-3,Math.round(p[1]*k)-3,7,7).data;
  return pixels.some((v,i)=>i%4===0 && v===0 && pixels[i+1]===0 && pixels[i+2]===0 && pixels[i+3]>240);
},probe);
check(black,'fully constrained cross-parent bone renders actual pure-black pixels');
await run('dim.removeAngle',[O,c],[a,b]);await tick();
check((await snap()).definition.dof===1 && (await page.locator('#definition').innerText()).startsWith('不完全约束'),'removing the relation restores underconstraint feedback');
check(errors.length===0,'no page runtime errors');
return {checks,measured,errors};
