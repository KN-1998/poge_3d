// These tests check the TESTS, not production support. They do not claim that
// ASA/AAA or arbitrary point-distance constraints are implemented in the app.
import assert from 'node:assert/strict';
import test from 'node:test';
import { runCase } from './contract-cases.mjs';
import { near, norm, sub } from './test-support.mjs';

const mutations=[
  ['always-full','pose-not-constraint',(api,hit)=>({run(name,args,r) {
    if(name==='model.definition' && r.ok) { hit(); r.data.mobility='full'; r.data.dof=0; }
    return r;
  }})],
  ['always-under','rod',(api,hit)=>({run(name,args,r) {
    if(name==='model.definition' && r.ok) { hit(); r.data.mobility='under'; r.data.dof=1; }
    return r;
  }})],
  ['world-pose-as-shape','rod',(api,hit)=>({run(name,args,r) {
    if(name==='model.definition' && r.ok) { hit(); r.data={...r.data.placement,scope:'relative-structure'}; }
    return r;
  }})],
  ['hide-dependent-equation','redundant-under',(api,hit)=>({run(name,args,r) {
    if(name==='model.definition' && r.ok && r.data.redundant.length) {
      hit(); r.data.redundant=[]; r.data.state=r.data.mobility;
    }
    return r;
  }})],
  ['muscle-adds-constraint','muscle-inert',(api,hit)=>({run(name,args,r) {
    if(name==='model.definition' && r.ok && api.snapshot().muscles.length) { hit(); r.data.dof=0; r.data.mobility='full'; }
    return r;
  }})],
  ['stale-definition-cache','history',(api,hit)=>{
    let cached;
    return {run(name,args,r) {
      if(name==='model.definition' && r.ok) {
        if(cached) { hit(); r.data=structuredClone(cached); } else cached=structuredClone(r.data);
      }
      return r;
    }};
  }],
  ['coordinates-violate-length','sas',(api,hit)=>({snapshot(s) {
    if(s.relations.length) { hit(); s.points[1].position[0]+=.5; }
    return s;
  }})],
  ['accept-inconsistent-request','contradiction',(api,hit)=>({run(name,args,r) {
    if(name==='rel.parallel' && !r.ok) { hit(); return {ok:true}; }
    return r;
  }})],
  ['preview-pollutes-history','preview',(api,hit)=>{
    let polluted=false;
    return {
      run(name,args,r) { if(name==='model.preview' && r.ok) { hit(); polluted=true; } return r; },
      snapshot(s) { if(polluted) s.history.undo++; return s; }
    };
  }],
  ['equivalent-input-different-equation','equivalent-angle',(api,hit)=>{
    let symbolic=false;
    return {run(name,args,r) {
      if(name==='rel.perpendicular') symbolic=true;
      if(name==='model.diagnostics' && symbolic && r.ok) { hit(); r.data.equations[0].angle+=.01; }
      return r;
    }};
  }],
  ['failed-request-pollutes-history','contradiction',(api,hit)=>{
    let polluted=false;
    return {
      run(name,args,r) { if(name==='rel.parallel' && !r.ok) { hit(); polluted=true; } return r; },
      snapshot(s) { if(polluted) s.history.undo++; return s; }
    };
  }]
];

for(const [name,id,inject] of mutations) test(`[自检/故障注入/${name}] 先验证原实现通过，再确认同一测试抓住故障`,()=>{
  // Baseline failure MUST NOT count as killing a mutation.
  runCase(id);
  let hits=0;
  assert.throws(()=>runCase(id,api=>{
    const hooks=inject(api,()=>hits++);
    return {
      run(name,...args) { const r=api.run(name,...args); return hooks.run?hooks.run(name,args,r):r; },
      snapshot() { const s=api.snapshot(); return hooks.snapshot?hooks.snapshot(s):s; },
      actions:()=>api.actions()
    };
  }),{code:'ERR_ASSERTION'});
  assert.ok(hits>0,'injected fault was never exercised');
});

// Closed-form independent reference witnesses, with explicitly limited scope.
test('[规范自检/三角形] SSS、SAS、ASA重构同一非退化三角形',()=>{
  const a=3,b=4,c=5;
  const x=(a*a+b*b-c*c)/(2*a), y=Math.sqrt(b*b-x*x); // O=(0,0), A=(a,0), B=(x,y)
  near(x,0); near(y,4);
  const included=Math.PI/2;
  near(Math.sqrt(a*a+b*b-2*a*b*Math.cos(included)),c); // SAS
  const angleA=Math.acos(3/5), angleB=Math.PI/2;
  const angleC=Math.PI-angleA-angleB;
  near(a*Math.sin(angleB)/Math.sin(angleC),c); // ASA, length OA opposite angle C
  near(a*Math.sin(angleA)/Math.sin(angleC),b);
});
test('[规范自检/AAA] 三内角存在角和依赖，同时保留自由尺度',()=>{
  const angles=[Math.PI/3,Math.PI/3,Math.PI/3];
  near(angles.reduce((a,b)=>a+b),Math.PI);
  for(const scale of [1,2,7]) {
    const sides=[2*scale,2*scale,2*scale];
    near((sides[0]**2+sides[1]**2-sides[2]**2)/(2*sides[0]*sides[1]),Math.cos(angles[0]));
    assert.equal(sides[0],2*scale); // no angle determines scale
  }
  // This is an oracle witness, NOT a production AAA acceptance test.
});
test('[规范自检/空间四边形] 四边长不阻止两种形变；一条对角线也不阻止扭转',()=>{
  const shape=(diagonal,twist)=>{
    const h=Math.sqrt(4-diagonal*diagonal/4);
    return [[0,0,0],[diagonal/2,h,0],[diagonal,0,0],[diagonal/2,h*Math.cos(twist),h*Math.sin(twist)]];
  };
  for(const [d,t] of [[1,.7],[2,.7],[2,1.2]]) {
    const p=shape(d,t);
    for(let i=0;i<4;i++) near(norm(sub(p[i],p[(i+1)%4])),2);
    near(norm(sub(p[0],p[2])),d);
  }
  const a=shape(2,.7),b=shape(2,1.2);
  assert.ok(Math.abs(norm(sub(a[1],a[3]))-norm(sub(b[1],b[3])))>.1,'remaining diagonal must change under twist');
});
