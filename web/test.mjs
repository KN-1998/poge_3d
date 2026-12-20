// Official acceptance entry. Red tests are real failures; no TODO/skip/xfail.
import { run } from 'node:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const files=['contract-checks.mjs','interaction-checks.mjs','oracle-checks.mjs','kernel-refactor-checks.mjs','agent-checks.mjs','algebra-checks.mjs','coordinate-checks.mjs','distance-checks.mjs','rigidity-checks.mjs','relation-isolation-checks.mjs','gram-kernel-checks.mjs','sphere-network-checks.mjs'];
const hash=file=>createHash('sha256').update(readFileSync(new URL(file,import.meta.url))).digest('hex');
const report={baseline:{engineSha256:hash('./engine.js'),htmlSha256:hash('../Poge3D.html')},passed:0,failed:0,skipped:0,tests:[],limitations:[
  '规范自检不代表应用已经支持ASA、AAA和空间四边形全部距离约束。',
  '故障注入作用于公开API观测层，不是生产源码变异覆盖率。',
  '本入口不执行真实鼠标手势；browser-kernel-checks.js 在独立浏览器任务运行。',
  '边界测试通过仅证明未伪报能力：一般径向耦合、混合坐标架及闭合目标重建仍未完备。'
]};
const reproductions=new Map();
const stream=run({files:files.map(f=>fileURLToPath(new URL(f,import.meta.url))),concurrency:1});
for await(const {type,data} of stream) {
  if(type==='test:diagnostic' && data.message.startsWith('POGE_REPRO ')) {
    const reproduction=JSON.parse(data.message.slice(11)); reproductions.set(reproduction.id,reproduction.sessions);
  }
  if(type!=='test:pass' && type!=='test:fail') continue;
  const status=type==='test:fail'?'failed':data.skip||data.todo?'skipped':'passed';
  report[status]++;
  const cause=data.details?.error?.cause??data.details?.error;
  const result={name:data.name,status,...(cause?{message:cause.message,actual:cause.actual,expected:cause.expected,stack:cause.stack}:{})};
  report.tests.push(result);
  console.log(`${status==='passed'?'PASS':'FAIL'} ${data.name}`);
  if(cause) console.log(`  ${cause.message}`);
}
if(!report.tests.length) throw new Error('No acceptance tests executed');
for(const result of report.tests) {
  const id=/^\[内核\/([^\]]+)\]/.exec(result.name)?.[1];
  if(reproductions.has(id)) result.reproduction=reproductions.get(id);
}
writeFileSync(new URL('./test-results.json',import.meta.url),JSON.stringify(report,(_,v)=>typeof v==='bigint'?String(v):v,2)+'\n');
console.log(`\n${report.passed} passed, ${report.failed} failed, ${report.skipped} skipped`);
process.exitCode=report.failed||report.skipped?1:0;
