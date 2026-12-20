// SPDX-License-Identifier: GPL-3.0-or-later
// Research proof checks only. NOT a second production solver or capability table.
// Premises and proofs: Poge3D_数学内核_普适问题提炼_2026-12-10.md §§12–14.
// No current model coordinates, iterative fitting, or pose-branch enumeration.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const {rational:q,qAdd:add,qMul:mul,qNeg:neg,qDiv:div,qText:text,qRoot,affineReduce,affineCoordinates,affineNormalForm,affineKernel,extendAffineBasis,radialBorderStep,radialBorderAction,radialTensorRows}=new Function(
  readFileSync(new URL('./engine.js',import.meta.url),'utf8')+
  '\nreturn {rational,qAdd,qMul,qNeg,qDiv,qText,qRoot,affineReduce,affineCoordinates,affineNormalForm,affineKernel,extendAffineBasis,radialBorderStep,radialBorderAction,radialTensorRows};')();
const sum=xs=>xs.reduce(add,q(0));
const equal=(a,b)=>text(a)===text(b);
const inner=(a,b)=>sum(a.map((v,i)=>mul(v,b[i])));
const asQ=x=>{
  if(Array.isArray(x)) {
    assert.equal(x.length,2,'rational pair');
    assert.equal(typeof x[0],'bigint');assert.equal(typeof x[1],'bigint');
    assert.ok(x[1]>0n,'positive denominator');return q(x[0],x[1]);
  }
  assert.equal(typeof x,'number','every Gram entry must be explicitly fixed');
  assert.ok(Number.isFinite(x),'finite constant');return q(x);
};
// Exact LDL/Schur verification of a supplied constant matrix, not reconstruction.
function psdRank(matrix) {
  assert.ok(matrix.every(row=>Array.isArray(row)&&row.length===matrix.length),'square matrix');
  const a=matrix.map(row=>row.map(asQ));
  for(let i=0;i<a.length;i++)for(let j=0;j<i;j++)assert.ok(equal(a[i][j],a[j][i]),'symmetric matrix');
  let rank=0;
  for(let k=0;k<a.length;k++) {
    const pivot=a[k][k];assert.ok(pivot[0]>=0n,'PSD: negative Schur pivot');
    if(!pivot[0]) {assert.ok(a[k].slice(k).every(v=>!v[0]),'PSD: zero pivot has nonzero row');continue;}
    rank++;
    for(let i=k+1;i<a.length;i++)for(let j=i;j<a.length;j++) {
      a[i][j]=add(a[i][j],neg(div(mul(a[i][k],a[k][j]),pivot)));a[j][i]=a[i][j];
    }
  }
  return rank;
}
const f=s=>[0,2,3,3][s];
const block=(labels,matrix)=>({labels:[...labels],matrix});
function verifyTree(blocks,edges) {
  assert.ok(blocks.length,'nonempty block family');
  assert.equal(edges.length,blocks.length-1,'tree edge count');
  const adjacency=blocks.map(()=>[]);
  for(const [i,j] of edges) {
    assert.ok(Number.isInteger(i)&&Number.isInteger(j)&&i>=0&&j>=0&&i<blocks.length&&j<blocks.length&&i!==j,'tree endpoints');
    adjacency[i].push(j);adjacency[j].push(i);
  }
  const connected=(start,allowed)=>{
    const seen=new Set([start]),todo=[start];
    for(const i of todo)for(const j of adjacency[i])if(allowed.has(j)&&!seen.has(j)){seen.add(j);todo.push(j);}
    return seen.size;
  };
  assert.equal(connected(0,new Set(blocks.map((_,i)=>i))),blocks.length,'connected tree');
  const rank=blocks.map(({labels,matrix})=>{
    assert.equal(labels.length,new Set(labels).size,'distinct block labels');assert.equal(matrix.length,labels.length,'label count');
    const r=psdRank(matrix);assert.ok(r<=3,'three-dimensional block');return r;
  });
  const labels=new Set(blocks.flatMap(c=>c.labels));
  for(const label of labels) {
    const containing=new Set(blocks.flatMap((c,i)=>c.labels.includes(label)?[i]:[]));
    assert.equal(connected([...containing][0],containing),containing.size,'running-intersection');
  }
  const separators=edges.map(([i,j])=>{
    const a=blocks[i],b=blocks[j],shared=a.labels.filter(label=>b.labels.includes(label));
    const restrict=c=>shared.map(u=>shared.map(v=>c.matrix[c.labels.indexOf(u)][c.labels.indexOf(v)]));
    const left=restrict(a),right=restrict(b);
    for(let u=0;u<shared.length;u++)for(let v=0;v<shared.length;v++)
      assert.ok(equal(asQ(left[u][v]),asQ(right[u][v])),'separator compatibility');
    return psdRank(left);
  });
  const total=xs=>xs.reduce((a,b)=>a+b,0),D=total(rank.map(f))-total(separators.map(f));
  const smax=Math.min(3,total(rank)-total(separators)),d=D-f(smax);
  assert.ok(d>=0,'nonnegative shape dimension');return {D,smax,d};
}
const I=n=>Array.from({length:n},(_,i)=>Array.from({length:n},(_,j)=>Number(i===j)));
const triangle=[[1,-.5,-.5],[-.5,1,-.5],[-.5,-.5,1]];
const cases=[
  ['zero block',[block('z',[[0]])],[],{D:0,smax:0,d:0}],
  ['one fixed rod',[block('u',[[4]])],[],{D:2,smax:1,d:0}],
  ['one fixed rank-two block',[block('uv',I(2))],[],{D:3,smax:2,d:0}],
  ['one fixed rank-three block',[block('uvw',I(3))],[],{D:3,smax:3,d:0}],
  ['two independent rods',[block('u',[[1]]),block('v',[[1]])],[[0,1]],{D:4,smax:2,d:1}],
  ['three independent rods',[block('u',[[1]]),block('v',[[1]]),block('w',[[1]])],[[0,1],[0,2]],{D:6,smax:3,d:3}],
  ['two blocks share an axis',[block('uv',I(2)),block('uw',I(2))],[[0,1]],{D:4,smax:3,d:1}],
  ['three blocks share an axis',[block('uv',I(2)),block('uw',I(2)),block('ux',I(2))],[[0,1],[0,2]],{D:5,smax:3,d:2}],
  ['two blocks share a plane',[block('uvx',I(3)),block('uvy',I(3))],[[0,1]],{D:3,smax:3,d:0}],
  ['dependent child adds no freedom',[block('uw',I(2)),block('uv',[[1,2],[2,4]])],[[0,1]],{D:3,smax:2,d:0}],
  ['two shared labels are only one axis',[
    block('uvw',[[1,2,0],[2,4,0],[0,0,1]]),block('uvx',[[1,2,0],[2,4,0],[0,0,1]])],[[0,1]],{D:4,smax:3,d:1}],
  ['a shared zero vector is not an axis',[block('zu',[[0,0],[0,1]]),block('zv',[[0,0],[0,1]])],[[0,1]],{D:4,smax:2,d:1}],
  ['120-degree fixed block',[block('uvw',triangle)],[],{D:3,smax:2,d:0}],
  ['120-degree block with a hinged arm',[block('uvw',triangle),block('ux',I(2))],[[0,1]],{D:4,smax:3,d:1}],
  ['longer block chain',[block('uv',I(2)),block('vw',I(2)),block('wx',I(2))],[[0,1],[1,2]],{D:5,smax:3,d:2}],
  ['four-vector rank-three fixed block',[block('uvwx',[[1,0,0,1],[0,1,0,1],[0,0,1,1],[1,1,1,3]])],[],{D:3,smax:3,d:0}]
];
for(const [name,blocks,edges,expected] of cases)test('[Gram proof/tree] '+name,()=>assert.deepEqual(verifyTree(blocks,edges),expected));

test('[Gram proof/semantic exchange] exact-level constraint closure is not a matroid',()=>{
  const witness=I(3),x=witness[0][1],y=witness[0][2],z=witness[1][2];
  assert.equal(psdRank(witness),3);assert.equal(y,z);assert.notEqual(x,1);
  const notUniversal=[[1,0,1],[0,1,0],[1,0,1]];
  assert.equal(psdRank(notUniversal),2);assert.notEqual(notUniversal[0][2],notUniversal[1][2]);
  // x=1 alone has no affine consequence y=z; PSD supplies that implication.
  const e={terms:[['x',1]],value:1},ef={terms:[['y',1],['z',-1]],value:0};
  assert.notDeepEqual(affineNormalForm([e]),affineNormalForm([e,ef]));
});
const action=(g,qv)=>g.map(row=>inner(row.map(asQ),qv.map(asQ)));
test('[Gram proof/kernel] the 120-degree relation propagates to every external column',()=>{
  assert.equal(psdRank(triangle),2);assert.ok(action(triangle,[1,1,1]).every(v=>!v[0]));
  const extended=triangle.map(row=>[...row,0]);extended.push([0,0,0,1]);
  assert.equal(psdRank(extended),3);assert.ok(action(extended,[1,1,1,0]).every(v=>!v[0]));
  const invalid=triangle.map(row=>[...row,.25]);invalid.push([.25,.25,.25,1]);
  assert.throws(()=>psdRank(invalid),/PSD/);
});
test('[Gram proof/kernel] weighted closure uses the same rule, not a parallel special case',()=>{
  const g=[[1,0,1,3],[0,1,2,4],[1,2,5,11],[3,4,11,25]];
  assert.equal(psdRank(g),2);assert.ok(action(g,[1,2,-1,0]).every(v=>!v[0]));
});
test('[Gram proof/kernel] zero quadratic form without PSD does not imply zero vector',()=>{
  const g=[[1,0],[0,-1]],gq=action(g,[1,1]);
  assert.equal(text(inner([q(1),q(1)],gq)),'0');assert.ok(gq.some(v=>v[0]));
  assert.throws(()=>psdRank(g),/PSD/);
});
test('[Gram proof/singular witness] current coincident directions cannot replace maximum attainable rank',()=>{
  assert.equal(psdRank([[1,1],[1,1]]),1);
  const c=verifyTree([block('u',[[1]]),block('v',[[1]])],[[0,1]]);
  assert.equal(c.d,1);assert.notEqual(c.D-f(1),c.d);
  for(const t of [.1,.01,.001]) {
    const a=q(t),a2=mul(a,a),den=add(q(1),a2),x=div(add(q(1),neg(a2)),den),y=div(mul(q(2),a),den);
    assert.equal(text(add(mul(x,x),mul(y,y))),'1');assert.notEqual(text(x),'1');
  }
});
test('[Gram proof/premises] missing fill, incompatible overlap and wrong dimension must be rejected',()=>{
  assert.throws(()=>verifyTree([block('uv',[[1,null],[null,1]])],[]),/explicitly fixed/);
  assert.throws(()=>verifyTree([block('u',[[1]]),block('u',[[2]])],[[0,1]]),/compatibility/);
  assert.throws(()=>verifyTree([block('uvwx',I(4))],[]),/three-dimensional/);
  assert.throws(()=>psdRank([[1,2],[2,1]]),/PSD/);
  assert.throws(()=>psdRank([[0,1],[1,0]]),/PSD/);
});
test('[Gram proof/premises] a block-tree shape alone does not imply running-intersection',()=>{
  assert.throws(()=>verifyTree([block('uv',I(2)),block('vw',I(2)),block('uw',I(2))],[[0,1],[1,2]]),/running-intersection/);
  assert.throws(()=>verifyTree([block('u',[[1]]),block('v',[[1]]),block('w',[[1]])],[[0,1],[1,2],[2,0]]),/tree edge count/);
});
// Second round: transformations and an independent rank oracle on fixed constants.
test('[Gram proof/recheck] rerooting, relabelling, positive scaling and duplicate blocks preserve conclusions',()=>{
  for(const [,blocks,edges,expected] of cases) {
    const n=blocks.length,scaled=blocks.map(c=>({labels:c.labels.map(x=>'renamed:'+x),matrix:c.matrix.map(row=>row.map(v=>mul(asQ(v),q(9))))}));
    const reordered=scaled.toReversed(),links=edges.map(([i,j])=>[n-1-j,n-1-i]).toReversed();
    assert.deepEqual(verifyTree(reordered,links),expected);
    assert.deepEqual(verifyTree([...blocks,blocks[0]],[...edges,[0,n]]),expected);
    for(const c of blocks) {
      const columns=c.labels.map((_,i)=>String(i)),rows=c.matrix.map(row=>({terms:row.map((v,i)=>[columns[i],asQ(v)]),value:0}));
      assert.equal(psdRank(c.matrix),affineReduce(rows).rank,'independent rational row-rank check');
    }
  }
});
test('[Gram proof/recheck] two discrete mirrors are not a hinge, a shared axis is',()=>{
  // Fix u=e1, v=e2, x=e3. Both y=e3 and y=-e3 meet the two plane-sharing blocks.
  // Their cross entry Gxy is +1 or -1, but cannot vary continuously with fixed blocks.
  const plus=[[1,0,0,0],[0,1,0,0],[0,0,1,1],[0,0,1,1]],minus=plus.map(row=>[...row]);
  minus[2][3]=minus[3][2]=-1;assert.equal(psdRank(plus),3);assert.equal(psdRank(minus),3);
  assert.equal(verifyTree([block('uvx',I(3)),block('uvy',I(3))],[[0,1]]).d,0);
  assert.equal(verifyTree([block('uv',I(2)),block('uw',I(2))],[[0,1]]).d,1);
});
test('[Gram proof/recheck] exact degenerate and arbitrarily close fixed blocks are both rigid, with different ranks',()=>{
  for(const x of [1,1-1e-12]) {
    const g=[[1,x],[x,1]],r=psdRank(g);assert.equal(r,x===1?1:2);
    assert.equal(verifyTree([block('uv',g)],[]).d,0);
  }
});
// Independent explicit flexes and rank obstruction, not merely formula outputs.
test('[Gram proof/recheck] a hinge flex exists even at a coplanar extremum with zero first derivative',()=>{
  const start=[[1,0,0],[0,1,1],[0,1,1]];assert.equal(psdRank(start),2);
  for(const t of [.1,.01]) {
    const a=q(t),a2=mul(a,a),c=div(add(q(1),neg(a2)),add(q(1),a2));
    const moved=[[1,0,0],[0,1,c],[0,c,1]];assert.equal(psdRank(moved),3);
    assert.equal(moved[0][1],start[0][1]);assert.equal(moved[0][2],start[0][2]);
    assert.notEqual(text(c),'1','unconstrained cross-block inner product changes');
  }
});
test('[Gram proof/recheck] PSD without the ambient rank bound would create a false continuous plane hinge',()=>{
  // Unknown x-y inner product t gives determinant 1-t² for this completion.
  for(const t of [0,.5]) {
    const g=[[1,0,0,0],[0,1,0,0],[0,0,1,t],[0,0,t,1]];
    assert.equal(psdRank(g),4,'PSD interior is not a valid three-dimensional realization');
  }
  assert.equal(verifyTree([block('uvx',I(3)),block('uvy',I(3))],[[0,1]]).d,0);
});
test('[Gram proof/recheck] arbitrary within-block label order preserves all formula conclusions',()=>{
  for(const [,blocks,edges,expected] of cases) {
    const reordered=blocks.map(c=>({labels:c.labels.toReversed(),matrix:c.matrix.toReversed().map(row=>row.toReversed())}));
    assert.deepEqual(verifyTree(reordered,edges),expected);
  }
});

// A reproducible finite-table witness, not an alternate production solver.
test('[Gram proof/trace] the whole input table distinguishes a cubic real ratio without roots',()=>{
  const basis=['','x','y'];
  const xy=[['x²','xy'],['xy','y²']],keys=xy.flat();
  const a={terms:[['x²',1],['y',-1]],value:0};
  const b={terms:[['xy',1],['x',-1]],value:1};
  const c={terms:[['y²',1],['x',-1],['y',-1]],value:0};
  const check=(rows,expected)=>{
    const read=affineCoordinates(affineReduce(rows,(i,j)=>Number(keys.includes(j))-Number(keys.includes(i))||i.localeCompare(j)));
    const unit=i=>basis.map((_,j)=>q(Number(i===j)));
    const table=basis.map((_,i)=>basis.map((_,j)=>{
      if(!i||!j)return unit(i||j);
      const row=new Map(read(xy[i-1][j-1]));
      assert.ok([...row.keys()].every(k=>basis.includes(k)));
      return basis.map(k=>row.get(k)??q(0));
    }));
    const times=(u,v)=>basis.map((_,k)=>sum(u.flatMap((p,i)=>v.map((r,j)=>mul(mul(p,r),table[i][j][k])))));
    for(const [i,products] of table.entries())for(const [j,u] of products.entries())for(const k of [0,1,2])
      assert.deepEqual(times(u,unit(k)),times(unit(i),table[j][k]));
    const trace=u=>sum(basis.map((_,i)=>times(u,unit(i))[i]));
    const H=table.map(row=>row.map(trace));
    const p=H[0][0],s=add(H[1][1],neg(div(mul(H[1][0],H[1][0]),p)));
    const t=add(H[2][1],neg(div(mul(H[2][0],H[1][0]),p)));
    const r=add(add(H[2][2],neg(div(mul(H[2][0],H[2][0]),p))),neg(div(mul(t,t),s)));
    assert.deepEqual([p,s,r].map(text),expected);
    return H;
  };
  const pivots=['3','2','-23/6'];
  assert.deepEqual(check([a,b,c],pivots),check([c,{terms:[...a.terms,...b.terms],value:1},a],pivots));
  // Same quadratic leading columns, three distinct real ratios instead of one.
  check([a,{...b,value:0},{terms:[['y²',1],['y',-1]],value:0}],['3','2','2/3']);
});

// Shared p=3+t with t²=2. Compute signatures on the common algebra,
// not on separate witnesses or a list of real roots.
test('[Gram proof/anchored trace] one signed port tests the same embedding on either side',()=>{
  const one=[q(1),q(0)],t=[q(0),q(1)];
  const times=([a,b],[c,d])=>[add(mul(a,c),mul(q(2),mul(b,d))),add(mul(a,d),mul(b,c))];
  const sign=x=>Number(x[0]>0n)-Number(x[0]<0n);
  const signature=([a,b])=>{
    const det=add(mul(q(8),mul(a,a)),neg(mul(q(16),mul(b,b))));
    return sign(det)<0?0:(sign(det)>0?2:1)*sign(a);
  };
  const selected=f=>(signature(times(times(t,t),f))+signature(times(t,f)))/2;
  assert.equal(signature(one),2);
  assert.equal(selected(one),1);
  assert.equal(selected(t),1);
  assert.equal(selected(t.map(neg)),-1);
  const inverse=t.map(x=>div(x,q(2)));
  assert.deepEqual(times(t,inverse),one);
  // A single dependence g1+g2+g3-t*1: swapping t for -t makes its
  // coefficients nonnegative, although no one guard is a zero vector.
  assert.deepEqual([[...t].map(neg),t].map(u=>[selected(u),1,1,1].every(s=>s>=0)),[false,true]);
});

// Even characters of four signs; a basis identity, not an assignment scan.
test('[Gram proof/border transfer] associativity exposes the finite table on existing quadratic readouts',()=>{
  const U=[0,3,5,6,9,10,12],W=[...U,15],col=(u,w)=>`${u}/${w}`;
  const unit=k=>k.startsWith('0/');
  const relations=U.flatMap((u,i)=>U.slice(i+1).flatMap(v=>U.map(w=>({
    terms:[[col(u,v^w),1],[col(v,u^w),-1]],value:0
  }))));
  const check=rows=>{
    const form=affineReduce(rows,(a,b)=>Number(unit(a))-Number(unit(b))||a.localeCompare(b));
    const read=affineCoordinates(form);
    assert.equal(form.rank,U.length*W.length-W.length);
    for(const u of U)for(const w of W)assert.deepEqual(read(col(u,w)),[[col(0,u^w),q(1)]]);
    return affineNormalForm(rows);
  };
  assert.deepEqual(check(relations),check(relations.toReversed()));
  // In contrast, asking for complete product action directly on U sees a
  // distinct obstruction for every nonconstant pair: the complementary pair.
  const blocked=U.slice(1).map(w=>({terms:U.filter(u=>(u^w)===15).map(u=>[String(u),1]),value:0}));
  assert.equal(affineReduce(blocked).rank,U.length-1);
});

const exactTerms=terms=>{
  const row=new Map();for(const [k,v] of terms)row.set(k,add(row.get(k)??q(0),v));
  return [...row].filter(([,v])=>v[0]);
};
const charPairs=n=>Array.from({length:n},(_,i)=>Array.from({length:n-i-1},(_,j)=>(1<<i)^(1<<(i+j+1)))).flat();
const charRead=u=>[[String(u),q(1)]];

test('[Gram proof/thin border] a single missing character becomes a complete action, with no assignments',()=>{
  const pairs=[0,...charPairs(6)],U=pairs.map(String);
  const W=[...new Set(pairs.flatMap(i=>pairs.map(j=>String(i^j))))];
  const product=(a,b)=>charRead(Number(a)^Number(b));
  const check=u=>{
    const first=radialBorderStep(u.slice(1),u,W,product,exactTerms);
    assert.equal(first.space.length,31);assert.equal(first.tail.length,1);
    const A=radialBorderAction(u,W,product,exactTerms);
    assert.equal(A.ids.length,32);assert.equal(A.cyclic,true);
    const tail=first.tail[0];
    for(const g of u.slice(1))assert.deepEqual(A.action.get(g).get(tail),charRead(63^Number(g)));
  };
  check(U);check([U[0],...U.slice(1).reverse()]);
});

test('[Gram proof/sparse border] a wide tensor border closes on sparse exact relations',()=>{
  const pairs=[0,...charPairs(7)],U=pairs.map(String);
  const W=[...new Set(pairs.flatMap(i=>pairs.map(j=>String(i^j))))];
  const product=(a,b)=>charRead(Number(a)^Number(b));
  const check=u=>{
    const first=radialBorderStep(u.slice(1),u,W,product,exactTerms);
    assert.equal(first.space.length,57);assert.equal(first.tail.length,7);
    assert.ok(first.tail.length*(u.length-1)>first.space.length);
    const A=radialBorderAction(u,W,product,exactTerms);
    assert.equal(A.ids.length,64);assert.equal(A.cyclic,true);
    // All commutators vanish and every nonconstant generator squares to 1.
    for(const g of u.slice(1))for(const k of A.ids) {
      const image=A.action.get(g).get(k);
      assert.equal(image.length,1);
      assert.deepEqual(A.action.get(g).get(image[0][0]),charRead(k));
    }
    for(const g of u.slice(2))for(const k of A.ids) {
      const a=A.action.get(g),b=A.action.get(u[1]);
      assert.deepEqual(a.get(b.get(k)[0][0]),b.get(a.get(k)[0][0]));
    }
  };
  check(U);check([U[0],...U.slice(1).reverse()]);
  // Shear the first reading by a second, so single-term matching is insufficient.
  const [x,y]=U.slice(1),slant=(key,sign)=>key===x?[[x,q(1)],[y,q(2*sign)]]:charRead(key);
  const sheared=(a,b)=>exactTerms(slant(a,1).flatMap(([i,p])=>slant(b,1).flatMap(([j,r])=>
    slant(String(Number(i)^Number(j)),-1).map(([k,c])=>[k,mul(mul(p,r),c)]))));
  const A=radialBorderAction(U,W,sheared,exactTerms);
  assert.equal(A.ids.length,64);assert.equal(A.cyclic,true);
  const apply=(i,v)=>exactTerms(v.flatMap(([k,c])=>A.action.get(i).get(k).map(([j,p])=>[j,mul(c,p)])));
  for(const k of A.ids)assert.deepEqual(new Map(apply(x,apply(x,charRead(k)))),new Map(exactTerms([
    [k,q(5)],...apply(x,apply(y,charRead(k))).map(([j,p])=>[j,mul(q(4),p)]),[k,q(-8)]])));
});

function projectedKernel(reads,image) {
  const read=affineCoordinates(affineReduce(image.map(row=>({terms:[...row],value:0}))));
  const transposed=new Map();
  for(const [name,u] of reads)for(const [k,q] of exactTerms(u.flatMap(([j,p])=>read(j).map(([k,r])=>[k,mul(p,r)])))) {
    if(!transposed.has(k))transposed.set(k,[]);
    transposed.get(k).push([name,q]);
  }
  const equations=[...transposed.values()].map(terms=>({terms,value:0}));
  return affineKernel(affineReduce(equations),reads.map(([k])=>k));
}

// A local sign residue on an already proved sign torsor. Close under the
// residue, not under every generator of the surrounding group algebra.
test('[Gram proof/sign residue] project eight-axis identities without a complete anchor action',()=>{
  const product=(a,b)=>exactTerms(a.flatMap(([i,p])=>b.map(([j,r])=>[String(Number(i)^Number(j)),mul(p,r)])));
  const [x,y,z,t]=[3,5,6,9].map(String);
  const project=(reads,residuals)=>{
    const energy=exactTerms(residuals.flatMap(f=>product(f,f)));
    const image=[],basis=[],queue=[];
    const include=u=>{if(extendAffineBasis(basis,u))queue.push(u);};
    for(const [,u] of reads)include(u);
    for(let i=0;i<queue.length;i++) {
      const u=product(queue[i],energy);extendAffineBasis(image,u);include(u);
    }
    return {dimension:basis.length,kernel:projectedKernel(reads,image)};
  };
  const reads=['0',...charPairs(8).map(String)].map(i=>[i,charRead(i)]);
  const whole=project(reads,[]);
  assert.equal(whole.dimension,29);assert.deepEqual(whole.kernel,[]);
  const f=[[x,q(1)],[y,q(1)]],g=[[t,q(1)],['0',q(-1)]];
  const residue=project(reads,[f]);
  assert.ok(residue.dimension<=2*reads.length);
  assert.deepEqual(residue.kernel,[{terms:[[y,1],[x,q(1)]],value:0},
    {terms:[[z,1],['0',q(1)]],value:0},...Array.from({length:5},(_,i)=>{
      const mask=1<<(i+3);return {terms:[[String(4+mask),1],[String(2+mask),q(1)]],value:0};
    })].sort((a,b)=>reads.findIndex(([i])=>i===a.terms[0][0])-reads.findIndex(([i])=>i===b.terms[0][0])));
  const a=project(reads,[f,g]),b=project(reads.toReversed(),[exactTerms([...f,...g]),g]);
  assert.deepEqual(affineNormalForm(a.kernel),affineNormalForm(b.kernel));
  assert.equal(project(reads,[f,[[z,q(1)],['0',q(-1)]]]).kernel.length,reads.length);
});

test('[Gram proof/weighted characters] the common real side gives the rational kernel without roots',()=>{
  const squares=[2,8,3],ids=['0','1','2','3']; // The third axis is outside guard support.
  const square=i=>q(squares.reduce((s,n,b)=>Number(i)&(1<<b)?s*n:s,1));
  const product=(u,v)=>exactTerms(u.flatMap(([i,a])=>v.map(([j,b])=>[
    String(Number(i)^Number(j)),mul(mul(a,b),square(Number(i)&Number(j)))])));
  const scale=(u,a)=>u.map(([i,b])=>[i,mul(a,b)]),trace=u=>mul(q(4),new Map(u).get('0')??q(0));
  const sign=a=>Number(a[0]>0n)-Number(a[0]<0n);
  const signature=u=>{
    const H=ids.map(i=>ids.map(j=>trace(product(u,product(charRead(i),charRead(j))))));
    const inertia=A=>{
      if(!A.length)return 0;
      let k=A.findIndex((r,i)=>r[i][0]);
      if(k<0) {
        const j=A[0].findIndex(a=>a[0]);
        if(j<0)return inertia(A.slice(1).map(r=>r.slice(1)));
        // The zero diagonal pair is a hyperbolic plane; form a nonzero pivot.
        const off=A[0][j];
        for(let l=1;l<A.length;l++)A[0][l]=A[l][0]=add(A[0][l],A[j][l]);
        A[0][0]=mul(q(2),off);k=0;
      }
      const keep=A.map((_,i)=>i).filter(i=>i!==k),p=A[k][k];
      return sign(p)+inertia(keep.map(i=>keep.map(j=>add(A[i][j],neg(div(mul(A[i][k],A[k][j]),p))))));
    };
    return inertia(H);
  };
  const x=charRead(1),y=charRead(2),g=exactTerms([...x,...scale(y,q(-1))]);
  const moments=(guards,u)=>{
    const products=guards.reduce((words,v)=>words.flatMap(w=>{
      const p=product(w,v);return [p,product(p,v)];
    }),[u]);
    return q(products.reduce((n,p)=>n+signature(p),0),2n**BigInt(guards.length));
  };
  const selected=moments([x,g],charRead(0));
  assert.equal(text(selected),'1');
  assert.equal(text(moments([g,x],charRead(0))),'1');
  assert.equal(text(moments([x,scale(x,q(-1))],charRead(0))),'0');
  for(const [a,b] of [[1,2],[5,6]]) {
    const labels=[a,b].map(String),rows=labels.map(i=>({terms:labels.map(j=>{
      const gain=qRoot(mul(square(i),square(j)));
      assert.ok(gain,'the two readouts belong to the same rational square class');
      return [j,mul(gain,moments([x,g],charRead(Number(i)^Number(j))))];
    }),value:0}));
    assert.deepEqual(affineNormalForm(affineKernel(affineReduce(rows),labels)).rows,
      [{terms:[[String(a),'1'],[String(b),'1/2']],value:'0'}]);
  }
});

test('[Gram proof/sign fibre] remove empty fibres on the small coefficient subgroup',()=>{
  // p=-1 forces y=1,z=0; p=+1 gives the impossible 0*y=2.
  // q is an exterior character. Only the local p-table is needed.
  const local=[[["0/y",q(1)],["1/y",q(-1)],["0/0",q(-2)]],[["0/z",q(1)],["1/z",q(-1)]]];
  const shift=terms=>terms.map(([key,r])=>[`${Number(key[0])^1}${key.slice(1)}`,r]);
  const form=affineReduce([...local,...local.map(shift)].map(terms=>({terms,value:0})),
    (a,b)=>Number(a.endsWith('/0'))-Number(b.endsWith('/0'))||a.localeCompare(b));
  const N=form.rows.slice(0,form.rank),J=N.filter(row=>[...row].every(([k,r])=>!r[0]||!k||k.endsWith('/0')));
  assert.equal(J.length,1);
  const rows=[...N,...J.flatMap(row=>['y','z'].map(i=>new Map([...row].filter(([k,r])=>k&&r[0]).map(([k,r])=>[k[0]+'/'+i,r]))))];
  const reads=[['0',charRead('0/0')],['q',charRead('2/0')],['qy',charRead('2/y')],['qz',charRead('2/z')]];
  const extend=rows.flatMap(row=>[row,new Map([...row].filter(([k,r])=>k&&r[0]).map(([k,r])=>[`${Number(k[0])^2}${k.slice(1)}`,r]))]);
  const kernel=projectedKernel(reads,extend);
  assert.deepEqual(affineNormalForm(kernel).rows,[{terms:[['q','1'],['qy','-1']],value:'0'},
    {terms:[['qz','1']],value:'0'}]);
});

test('[Gram proof/partial core] the finite support retains a quadratic readout beside a polynomial fibre',()=>{
  // Product of the eight-character algebra with Q[x]. The global unit
  // is separate from the unit e of the finite factor. No x value is read.
  const pairs=charPairs(4),e='16',x='17',square='18',quartic='15';
  const U=['0',e,x,...pairs.map(String)],W=[...U,square,quartic];
  const product=(a,b)=>a==='0'?charRead(b):b==='0'?charRead(a):a===x||b===x?
    a===x&&b===x?charRead(square):[]:a===e?charRead(b):b===e?charRead(a):charRead((Number(a)^Number(b))||e);
  const A=radialBorderAction(U,W,product,exactTerms);
  assert.equal(A.cyclic,false);assert.equal(A.ids.length,8);
  assert.ok(A.action.get(x).values().every(u=>!u.length));
  assert.equal([...A.action.get(String(pairs[0])).values()].filter(u=>u.length).length,8);
});

test('Conditional tensor contraction handles a circuit with no proportional residuals',()=>{
  // (m-n)X + (-m-n)Y + n(X+Y) = m(X-Y), n=u-v may vanish.
  const row=(a,b,c,d)=>({residual:[['X',q(c)],['Y',q(d)]].filter(([,x])=>x[0]),
    products:[{terms:[['m',q(a)],['u',q(b)],['v',q(-b)]].filter(([,x])=>x[0])}]});
  const first=row(1,-1,1,0),second=row(-1,-1,0,1),third=row(0,1,1,1);
  const target=affineNormalForm([{terms:[['X',1],['Y',-1]],value:0}]);
  assert.deepEqual(affineNormalForm(radialTensorRows([second,third,first])),target);
  assert.deepEqual(radialTensorRows([first,second]),[]);
  const mixed=[first,second,third].map(({products,residual})=>({residual,products:products.map(({terms})=>({
    terms:terms.flatMap(([k,v])=>k==='m'?[['p',v],['r',neg(v)]]:[[k,v]])}))}));
  assert.deepEqual(radialTensorRows(mixed),[],'p-r could vanish');
  assert.deepEqual(affineNormalForm(radialTensorRows(mixed,[[['p',q(1)],['r',q(-1)]]])),target);
});
