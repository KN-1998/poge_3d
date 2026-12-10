// Use only a NEW isolated Tabbit task; never claim or refresh a user's model page.
const errors=[],requests=[];page.on('pageerror',e=>errors.push(String(e)));
page.on('request',r=>{if(/^https?:/.test(r.url()))requests.push(r.url());});
await page.goto('file:///D:/poge3d/Poge3D.html',{waitUntil:'domcontentloaded'});
await page.waitForFunction(()=>!!window.Poge3D?.agent);
const result=await page.evaluate(()=>{
  const P=Poge3D,A=P.agent,checks=[],assert=(x,m)=>{if(!x)throw Error(m);checks.push(m);};
  const contract=A.describe({actions:['draw.start','draw.extend','dim.setLength','dim.setAngle']});
  assert(contract.protocol==='Poge3D.agent/2','native discovery');
  const observed=A.inspect(),O={path:[]},v=[[1,0,0],[-1,0,0],[0,1,0],[0,.6,.8],[0,-.8,.6],[0,-1,0]],steps=[],refs=[];
  for(let i=0;i<v.length;i++){
    const index=steps.length;steps.push({action:i?'draw.extend':'draw.start',args:i?[O,v[i]]:[v[i]]});
    refs.push({$from:index});steps.push({action:'dim.setLength',args:[[O,refs[i]],1]});
  }
  for(let i=2;i<v.length;i++)for(const hub of [0,1])steps.push({action:'dim.setAngle',args:[[O,refs[hub]],[O,refs[i]],Math.PI/2]});
  assert(A.preview(steps).ok,'multi-path preview');assert(A.inspect().revision===observed.revision,'preview isolated');
  const built=A.apply(steps,{ifRevision:observed.revision});assert(built.ok,'multi-path commit');
  const before=A.inspect(),points=before.state.points.filter(p=>p.parent),lines=points.map(p=>[O,p.ref]);
  assert(lines.length===6,'committed result references');
  const update=[{action:'dim.setAngle',args:[lines[0],lines[2],Math.PI/3]}];
  assert(A.preview(update).ok,'new target preview');assert(A.inspect().revision===before.revision,'target preview isolated');
  assert(A.apply(update,{ifRevision:before.revision}).ok,'new target reconstructed');
  const after=A.inspect({since:before.revision});assert(after.mode==='delta','incremental observation');
  const snap=P.snapshot(),get=l=>snap.points.find(p=>JSON.stringify(p.ref)===JSON.stringify(l[1])).position;
  const u=get(lines[0]),w=get(lines[2]);assert(Math.abs(u.reduce((s,x,k)=>s+x*w[k],0)-.5)<2e-8,'actual endpoint angle');
  assert(A.apply(update,{ifRevision:before.revision}).code==='E-STALE','stale plan rejected');
  const saved=P.run('file.save').data;
  const bad=[{action:'dim.setAngle',args:[lines[0],lines[2],Math.PI/6]},
    {action:'dim.setAngle',args:[lines[1],lines[2],2*Math.PI/9]},
    {action:'dim.setAngle',args:[lines[0],lines[3],5*Math.PI/9]},
    {action:'dim.setAngle',args:[lines[1],lines[3],Math.PI/9]}];
  const fail=A.preview(bad);assert(!fail.ok && fail.code==='E-CONFLICT','infeasible separator identified');
  assert(P.run('file.save').data===saved,'failed preview preserves model');
  assert(P.run('history.undo').ok && P.run('history.redo').ok,'target history');
  assert(P.run('file.save').data===saved,'history preserves equations');
  return {checks,revision:A.inspect().revision,definition:P.run('model.definition').data};
});
if(errors.length || requests.length)throw Error(JSON.stringify({errors,requests}));
return {...result,pageErrors:errors,externalRequests:requests};
