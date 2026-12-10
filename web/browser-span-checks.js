// NEW isolated Tabbit task only: never claim a user's model page.
const errors=[],checks=[];page.on('pageerror',e=>errors.push(String(e)));
const check=(x,label)=>{if(!x)throw Error(label);checks.push(label);};
await page.goto('file:///D:/poge3d/Poge3D.html',{waitUntil:'domcontentloaded'});
await page.evaluate(()=>document.title='Poge3D isolated span and rigid-drive acceptance');
const initial=await page.evaluate(()=>{
  const A=Poge3D.agent,O={path:[]},from=i=>({$from:i}),step=(action,...args)=>({action,args});
  const names=['draw.start','draw.extend','dim.setLength','dim.setAngle','rel.perpendicular','edit.move'];
  const d=A.describe({actions:names});for(const n of names)if(!d.actions[n])throw Error('missing action '+n);
  const observed=A.inspect(),saved=Poge3D.run('file.save').data;
  const v=[[1,0,0],[0,1,0],[0,0,1],[.6,.8,0],[.48,-.36,.8],[-.6,-.8,0],[.48,-.36,-.8]],l=v.map((_,i)=>[O,from(i)]);
  const steps=v.map((p,i)=>i?step('draw.extend',O,p):step('draw.start',p));steps.push(...l.map(line=>step('dim.setLength',line,1)));
  for(const [a,b] of [[0,1],[0,2],[1,2]])steps.push(step('rel.perpendicular',l[a],l[b]));
  for(let a=3;a<7;a++)for(let b=0;b<3;b++)steps.push(step('dim.setAngle',l[a],l[b],Math.acos(v[a][b])));
  for(const [a,b] of [[3,4],[4,5],[5,6],[6,3]])steps.push(step('rel.perpendicular',l[a],l[b]));
  const trial=A.preview(steps);if(!trial.ok)throw Error(JSON.stringify(trial));if(Poge3D.run('file.save').data!==saved)throw Error('preview modified live state');
  const applied=A.apply(steps,{ifRevision:observed.revision});if(!applied.ok)throw Error(JSON.stringify(applied));
  const refs=applied.data.steps.slice(0,7).map(s=>s.data),after=A.inspect();if(after.state.definition.dof!==0)throw Error('rigid shape not recognized');
  const target=[Math.cos(.45),Math.sin(.45),0],move=[step('edit.move',[refs[0]],target)],before=Poge3D.run('file.save').data;
  const preview=A.preview(move,{detail:'full'});if(!preview.ok)throw Error(JSON.stringify(preview));if(Poge3D.run('file.save').data!==before)throw Error('move preview modified live state');
  const receipt=A.apply(move,{ifRevision:after.revision,detail:'full'});if(!receipt.ok)throw Error(JSON.stringify(receipt));
  const state=A.inspect({since:after.revision});if(JSON.stringify(preview.data.snapshot.points)!==JSON.stringify(receipt.data.snapshot.points))throw Error('preview/apply mismatch');
  const actual=Poge3D.snapshot().points[1].position;if(actual.some((x,i)=>Math.abs(x-target[i])>1e-8))throw Error('driver missed target');
  return {refs,target,mode:state.mode,steps:steps.length,definition:Poge3D.snapshot().definition};
});
check(initial.steps>30,'native result-reference batch builds the cyclic reference block');
check(initial.definition.dof===0,'native preview/apply drives the formerly blocked rigid structure');
const verify=()=>page.evaluate(()=>{
  const s=Poge3D.snapshot(),doc=JSON.parse(Poge3D.run('file.save').data),refs=new Map([[0,{path:[]}]]),positions=new Map(s.points.map(p=>[JSON.stringify(p.ref.path),p.position])),vectors=new Map();
  const near=(x,y)=>{if(!Number.isFinite(x)||Math.abs(x-y)>2e-8)throw Error('relation residual '+x+' vs '+y);};
  for(const n of doc.nodes)if(n.id){const r={path:[...refs.get(n.parent).path,n.name]};refs.set(n.id,r);const p=positions.get(JSON.stringify(r.path)),base=positions.get(JSON.stringify(refs.get(n.parent).path)),v=p.map((x,i)=>x-base[i]),norm=Math.hypot(...v);if(n.r.kind==='dim')near(norm,n.r.value);vectors.set(n.id,v.map(x=>x/norm));}
  for(const e of doc.pairs??[])near(vectors.get(e.lines[0]).reduce((sum,x,i)=>sum+x*vectors.get(e.lines[1])[i],0),Math.cos(e.angle));
  return {dof:s.definition.dof,allBlack:s.points.slice(1).every(p=>p.fixed),positions:s.points.map(p=>p.position)};
});
check((await verify()).allBlack,'fully constrained cyclic bones have black display flags');
await page.evaluate(()=>{Poge3D.run('view.fit');});await page.keyboard.press('v');
const box=await page.locator('#canvas').boundingBox();
const screen=ref=>page.evaluate(ref=>{const s=Poge3D.snapshot(),p=s.points.find(p=>JSON.stringify(p.ref)===JSON.stringify(ref)).position,v=p.map((x,i)=>x-s.view.center[i]),dot=a=>a.reduce((sum,x,i)=>sum+x*v[i],0);return [s.viewport[0]/2+dot(s.view.frame[0])*s.view.scale,s.viewport[1]/2-dot(s.view.frame[1])*s.view.scale];},ref);
const before=await verify(),p=await screen(initial.refs[0]),at=q=>[box.x+q[0],box.y+q[1]];
await page.mouse.move(...at(p));await page.mouse.down();await page.mouse.move(...at([p[0]-35,p[1]-55]),{steps:8});await page.mouse.up();await page.evaluate(()=>new Promise(r=>requestAnimationFrame(r)));
const after=await verify();check(JSON.stringify(before.positions)!==JSON.stringify(after.positions),'actual mouse drag moves the closed block');check(after.dof===0 && after.allBlack,'mouse-driven block keeps all defining equations and relative rigidity');
const rootAt=await screen({path:[]}),tip=await screen(initial.refs[0]),mid=rootAt.map((x,i)=>(x+tip[i])/2);
await page.evaluate(ref=>Poge3D.run('select.set',{t:'segment',ref:[{path:[]},ref]}),initial.refs[0]);await page.mouse.move(box.x+5,box.y+5);await page.evaluate(()=>new Promise(r=>requestAnimationFrame(r)));
const black=await page.locator('#canvas').evaluate((c,p)=>{const scale=c.width/c.getBoundingClientRect().width,x=Math.round(p[0]*scale),y=Math.round(p[1]*scale),a=c.getContext('2d').getImageData(x-3,y-3,7,7).data;return a.some((v,i)=>i%4===0&&v===0&&a[i+1]===0&&a[i+2]===0&&a[i+3]>240);},mid);
check(black,'driven closed block renders actual pure-black pixels');
check(errors.length===0,'no browser runtime exception');return {checks,errors,steps:initial.steps,delta:initial.mode};
