// NEW isolated task only. Never claim or reload a user's model page.
const errors=[];page.on('pageerror',e=>errors.push(String(e)));
await page.goto('file:///D:/poge3d/Poge3D.html',{waitUntil:'domcontentloaded'});
await page.evaluate(()=>document.title='Poge3D Gram kernel - isolated acceptance');
const result=await page.evaluate(()=>{
  const P=Poge3D,A=P.agent,O={path:[]},step=(action,...args)=>({action,args}),from=i=>({$from:i});
  const check=(v,label)=>{if(!v)throw Error(label);},same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const contract=A.describe({actions:['draw.start','draw.extend','dim.setLength','dim.setAngle','dim.setDistance','rel.perpendicular','dim.removeAngle','dim.removeDistance']});
  check(contract.actions['dim.setDistance'].batchable,'distance contract');
  const before=A.inspect(),live=P.snapshot();
  const lines=[[O,from(0)],[from(0),from(1)],[from(1),from(2)],[from(2),from(3)]];
  const steps=[step('draw.start',[2,0,0]),step('draw.extend',from(0),[1.5,Math.sqrt(3)/2,0]),step('draw.extend',from(1),[1,0,0]),step('draw.extend',from(2),[.5,0,Math.sqrt(3)/2]),
    ...lines.map((line,i)=>step('dim.setLength',line,i?1:2)),
    ...[[0,1],[0,2],[1,2],[0,3]].map(([i,j])=>step('dim.setAngle',lines[i],lines[j],j===i+1?Math.PI/3:2*Math.PI/3))];
  const preview=A.preview(steps,{detail:'full'});check(preview.ok,JSON.stringify(preview));check(same(P.snapshot(),live),'preview mutation');
  const applied=A.apply(steps,{ifRevision:before.revision,detail:'full'});check(applied.ok,JSON.stringify(applied));check(same(preview.data.snapshot.points,applied.data.snapshot.points),'preview/apply mismatch');
  const refs=applied.data.steps.slice(0,4).map(s=>s.data),bones=[[O,refs[0]],[refs[0],refs[1]],[refs[1],refs[2]],[refs[2],refs[3]]];
  check(A.inspect().state.definition.dof===1,'hinge should remain');
  const mutate=(action,...args)=>{const r=A.apply([step(action,...args)],{ifRevision:A.inspect().revision});check(r.ok,JSON.stringify(r));return r;};
  const saved=P.run('file.save').data,failed=A.apply([step('dim.setDistance',O,refs[3],1.1)],{ifRevision:A.inspect().revision});
  check(failed.code==='E-CONFLICT' && P.run('file.save').data===saved,'contradiction must roll back');
  const positions=P.snapshot().points.map(p=>p.position);mutate('dim.setDistance',O,refs[3],1);
  let state=A.inspect().state.definition;check(state.dof===1 && state.state==='over','implied endpoint preserves hinge');check(same(positions,P.snapshot().points.map(p=>p.position)),'implied relation moved points');
  mutate('rel.perpendicular',bones[1],bones[3]);check(A.inspect().state.definition.dof===0,'real cross row removes hinge');
  mutate('dim.setAngle',bones[2],bones[3],2*Math.PI/3);state=A.inspect().state.definition;
  check(state.dof===0 && state.state==='over' && P.snapshot().points.slice(1).every(p=>p.fixed),'fully constrained bones must be black');
  // Remove alternative supports first: an implied endpoint can become an independent support.
  mutate('dim.removeAngle',bones[2],bones[3]);mutate('dim.removeDistance',O,refs[3]);
  mutate('dim.removeAngle',bones[0],bones[2]);check(A.inspect().state.definition.mobility!=='full','removed support cannot leave stale full');
  return {protocol:A.describe({detail:'index'}).protocol,steps:steps.length,hingePreserved:true,previewApplyConsistent:true,conflict:failed.code,rigidState:state,removedSupport:A.inspect().state.definition};
});
if(errors.length)throw Error(JSON.stringify(errors));return {result,errors};
