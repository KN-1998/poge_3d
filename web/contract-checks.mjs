import test from 'node:test';
import { cases } from './contract-cases.mjs';
import { fixture } from './test-support.mjs';
for(const c of cases) test(`[内核/${c.id}] ${c.name}`,t=>{
  const sessions=[];
  try {
    c.check(()=>{ const f=fixture(); sessions.push(f); return f; });
  } catch(error) {
    t.diagnostic('POGE_REPRO '+JSON.stringify({id:c.id,sessions:sessions.map(f=>({
      actions:f.trace,model:JSON.parse(f.api.run('file.save').data),definition:f.api.run('model.definition').data
    }))}));
    throw error;
  }
});
