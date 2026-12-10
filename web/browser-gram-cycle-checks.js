// New isolated Tabbit task only; never claim/reload a user's model page.
const errors=[];page.on('pageerror',e=>errors.push(String(e)));
const reports=[];
for(const scenario of ['nonchordal-equivalence','paired-continuous-family']) {
  await page.goto('file:///D:/poge3d/Poge3D.html',{waitUntil:'domcontentloaded'});
  await page.evaluate(name=>document.title='Poge3D isolated kernel: '+name,scenario);
  reports.push(await page.evaluate(scenario=>{
    const P=Poge3D,A=P.agent,O={path:[]},from=i=>({$from:i}),step=(action,...args)=>({action,args});
    const check=(x,label)=>{if(!x)throw Error(label);},same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
    const names=['draw.start','draw.extend','dim.setLength','dim.setAngle','dim.setDistance','rel.perpendicular','model.normalForm'];
    const contract=A.describe({actions:names});for(const name of names)check(contract.actions[name],'missing contract '+name);
    const observed=A.inspect(),saved=P.run('file.save').data;let steps=[];
    if(scenario==='nonchordal-equivalence') {
      const positions=[[2,0,0],[3,0,0],[0,4,0],[0,0,5]],lines=positions.map((_,i)=>[O,from(i)]);
      steps=positions.map((p,i)=>i?step('draw.extend',O,p):step('draw.start',p));
      steps.push(...lines.map((l,i)=>step('dim.setLength',l,i+2)));
      steps.push(...[[0,1,0],[1,2,Math.PI/2],[2,3,Math.PI/2],[3,0,Math.PI/2]].map(([i,j,a])=>step('dim.setAngle',lines[i],lines[j],a)));
    } else {
      const h=Math.sqrt(3)/2,t=.37,c=Math.cos(t),s=Math.sin(t),positions=[[1,0,0],[.5,h,0],[.75*(1-c),h*(1-c)/2,h*s],[1,0,0],[.5,h,0]];
      const ref=i=>i?from(i-1):O;
      steps=positions.map((p,i)=>i?step('draw.extend',from(i-1),p):step('draw.start',p));
      for(let i=1;i<=5;i++)steps.push(step('dim.setLength',[ref(i-1),ref(i)],1));
      const groups=[[0,3],[1,4],[2,5]];
      for(let i=0;i<3;i++)for(let j=i+1;j<3;j++)for(const a of groups[i])for(const b of groups[j])steps.push(step('dim.setDistance',ref(a),ref(b),1));
    }
    const preview=A.preview(steps,{detail:'full'});check(preview.ok,JSON.stringify(preview));check(P.run('file.save').data===saved,'preview changed live state');
    const applied=A.apply(steps,{ifRevision:observed.revision,detail:'full'});check(applied.ok,JSON.stringify(applied));
    check(same(preview.data.snapshot.points,applied.data.snapshot.points),'preview/apply geometry differs');
    let state=A.inspect();
    if(scenario==='nonchordal-equivalence') {
      check(state.state.definition.dof===0,'fixed relative star');const normal=P.run('model.normalForm').data.affine,positions=P.snapshot().points.map(p=>p.position);
      const refs=applied.data.steps.slice(0,4).map(s=>s.data),extra=[step('rel.perpendicular',[O,refs[0]],[O,refs[2]])];
      const trial=A.preview(extra);check(trial.ok,'implied preview');
      const receipt=A.apply(extra,{ifRevision:state.revision});check(receipt.ok,JSON.stringify(receipt));
      state=A.inspect({since:state.revision});check(same(normal,P.run('model.normalForm').data.affine),'equivalent input changed normal form');
      check(same(positions,P.snapshot().points.map(p=>p.position)),'redundant relation moved geometry');
      check(P.snapshot().points.slice(1).every(p=>p.fixed),'full bones fixed flags');
      return {scenario,steps:steps.length,mode:state.mode,equivalentFormula:true,geometryUnchanged:true};
    }
    const d=state.state.definition;check(d.mobility!=='full' && d.dof!==0,'continuous family falsely certified full');
    check(P.snapshot().points.slice(1).some(p=>!p.fixed),'false black bones');
    return {scenario,steps:steps.length,mobility:d.mobility,dof:d.dof,issueReasons:d.issues.map(i=>i.reason)};
  },scenario));
}
if(errors.length)throw Error(JSON.stringify(errors));return {reports,errors};
