// Research-only exact witnesses. Not a production solver or capability test.
// Run: node --test web/rigidity-method-checks.mjs
// Production requirements remain in completeness-audit.mjs (including failures).
import test from 'node:test';
import assert from 'node:assert/strict';

const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0n);
const sub=(a,b)=>a.map((v,i)=>v-b[i]);
const square=a=>dot(a,a);
const abs=n=>n<0n?-n:n;
const sum=a=>a.reduce((s,v)=>s+v,0n);
const scale=(a,k)=>a.map(v=>v*k);
const add=(a,b)=>a.map((v,i)=>v+b[i]);
const unitX=[5n,0n,0n]; // Unit vectors represented with common denominator 5.

// L^2 - |sum(l_i*s_i*u_i)|^2 = sum(i<j,l_i*l_j*|s_i*u_i-s_j*u_j|^2).
// Multiply by 25 to keep all arithmetic integral. These are supplied witnesses,
// not searched poses. The identity holds for any positive weights and any size.
for(const [name,lengths,signs,axes,zero] of [
  ['three unequal weights',[1n,2n,7n],[1n,1n,1n],[unitX,unitX,unitX],true],
  ['four-edge signed path',[1n,2n,3n,4n],[1n,-1n,1n,-1n],
    [unitX,scale(unitX,-1n),unitX,scale(unitX,-1n)],true],
  ['rotated weights',[2n,3n,9n],[1n,1n,1n],[[3n,4n,0n],[3n,4n,0n],[3n,4n,0n]],true],
  ['nonzero energy',[2n,3n,9n],[1n,-1n,1n],[[3n,4n,0n],[-4n,3n,0n],[0n,0n,5n]],false]
]) test('identity / '+name,()=>{
  for(const axis of axes) assert.equal(square(axis),25n);
  const vectors=axes.map((v,i)=>scale(v,signs[i]));
  const resultant=vectors.reduce((a,v,i)=>add(a,scale(v,lengths[i])),[0n,0n,0n]);
  const deficit=25n*sum(lengths)**2n-square(resultant);
  let energy=0n;
  for(let i=0;i<vectors.length;i++) for(let j=i+1;j<vectors.length;j++)
    energy+=lengths[i]*lengths[j]*square(sub(vectors[i],vectors[j]));
  assert.equal(deficit,energy);assert.equal(energy===0n,zero);assert.ok(energy>=0n);
});

test('boundary / near-unit cosine must not be snapped to an equality',()=>{
  const n=10n**10n,b=n*n+1n;
  const u=[b,0n,0n],v=[n*n-1n,2n*n,0n];
  assert.equal(square(u),b*b);assert.equal(square(v),b*b);
  const maximum=4n*b*b,actual=square(add(u,v));
  assert.equal(maximum-actual,4n*b);assert.ok(square(sub(u,v))>0n);
  assert.equal(Number(maximum),Number(actual),'floating conversion loses this strict gap');
});

test('closure / canonical row-by-row bounds miss a combined certificate',()=>{
  // These rows are ALREADY in RREF (pivots x1,x2). Each has an interior RHS
  // on [-1,1]^4; their sum attains its maximum only at (1,1,1,1).
  const a=[1n,0n,-1n,2n],b=[0n,1n,2n,-1n],rhs=2n;
  assert.ok(abs(rhs)<sum(a.map(abs)));assert.ok(abs(rhs)<sum(b.map(abs)));
  const combined=add(a,b);
  assert.deepEqual(combined,[1n,1n,1n,1n]);
  assert.equal(rhs+rhs,sum(combined.map(abs)));
  // Equivalent input basis (a+b,b) visibly exposes a zero-deficit relation;
  // RREF returns the rows above, so merely standardizing the row basis is not
  // a complete geometric closure. This is a hand-supplied certificate, not a
  // row-combination search algorithm.
  assert.deepEqual(sub(combined,b),a);
});

const octaEdges=[['o','b',625n],['o','c',625n],['a','b',625n],['a','c',625n],
  ['o','d',1220n],['o','e',1220n],['a','d',1220n],['a','e',1220n],
  ['b','d',1335n],['b','e',1335n],['c','d',1335n],['c','e',1335n]];
const octa=(h,t)=>({o:[h,0n,0n,0n],a:[-h,0n,0n,0n],
  b:[0n,t,585n,0n],c:[0n,t,-585n,0n],d:[0n,t,0n,1200n],e:[0n,t,0n,-1200n]});
for(const [h,t] of [[132n,176n],[176n,132n]])
  test('dimension / fixed octahedron edges allow a different 4D witness '+h,()=>{
    assert.equal(h*h+t*t,220n**2n);
    const original=octa(220n,0n),lifted=octa(h,t);
    for(const [u,v,length] of octaEdges) {
      assert.equal(square(sub(original[u],original[v])),length*length);
      assert.equal(square(sub(lifted[u],lifted[v])),length*length);
    }
    assert.notEqual(square(sub(original.o,original.a)),square(sub(lifted.o,lifted.a)));
    // Determinant of (A-O,B-O,C-O,D-O) is 4*h*t*585*1200, nonzero.
    // This checks the ambient dimension of the witness, NOT a rigidity rank.
    assert.notEqual(4n*h*t*585n*1200n,0n);
  });

test('topology / four-cycle metric labels distinguish flexible and saturated input',()=>{
  // The same unlabelled C4 supports the flexible rhombus and the rigid
  // saturated (1,1,1,3) chain. Nonintersections are not model constraints.
  const rhombi=[[[0n,0n],[5n,0n],[5n,5n],[0n,5n]],
    [[0n,0n],[5n,0n],[8n,4n],[3n,4n]]];
  for(const p of rhombi) for(let i=0;i<4;i++) assert.equal(square(sub(p[i],p[(i+1)%4])),25n);
  assert.notEqual(square(sub(rhombi[0][0],rhombi[0][2])),square(sub(rhombi[1][0],rhombi[1][2])));
  const straight=[[0n,0n],[1n,0n],[2n,0n],[3n,0n]];
  for(let i=0;i<3;i++) assert.equal(square(sub(straight[i+1],straight[i])),1n);
  assert.equal(square(sub(straight[3],straight[0])),9n);
});

// Fully specified frame relations form a noncommutative group, not a bag of
// independent angle numbers. Test the identities with exact integral SE(3)
// transforms; this does not convert partial length/angle constraints to poses.
const identity=()=>[[1n,0n,0n,0n],[0n,1n,0n,0n],[0n,0n,1n,0n],[0n,0n,0n,1n]];
const compose=(a,b)=>a.map(row=>b[0].map((_,j)=>sum(row.map((v,k)=>v*b[k][j]))));
const invert=a=>{
  const out=identity();
  for(let i=0;i<3;i++) {
    for(let j=0;j<3;j++) out[i][j]=a[j][i];
    out[i][3]=-sum(out[i].slice(0,3).map((v,k)=>v*a[k][3]));
  }
  return out;
};
const tx=[[0n,-1n,0n,2n],[1n,0n,0n,3n],[0n,0n,1n,5n],[0n,0n,0n,1n]];
const ty=[[1n,0n,0n,7n],[0n,0n,-1n,11n],[0n,1n,0n,13n],[0n,0n,0n,1n]];

test('frame algebra / full relative transforms compose in order and cancel on a loop',()=>{
  const product=compose(tx,ty);
  assert.notDeepEqual(product,compose(ty,tx),'rotations/translations do not commute');
  assert.deepEqual(compose(product,invert(product)),identity());
  assert.deepEqual(compose(tx,compose(ty,invert(product))),identity());
  const changed=product.map(row=>row.slice());changed[0][3]+=1n;
  assert.notDeepEqual(compose(product,invert(changed)),identity(),'incompatible full relation has a nonidentity loop');
});

test('frame algebra / choosing a different root preserves relative relations',()=>{
  const a=identity(),b=tx,c=compose(tx,ty),gauge=compose(ty,tx);
  for(const [u,v] of [[a,b],[a,c],[b,c]])
    assert.deepEqual(compose(invert(compose(gauge,u)),compose(gauge,v)),compose(invert(u),v));
  assert.deepEqual(compose(invert(b),c),ty);
});

test('frame boundary / a partial shared-axis relation leaves a continuous twist',()=>{
  // Both rotations fix Z and preserve all lengths, yet they move X differently.
  // A partial relation is not a supplied full SE(3) transform.
  const a=identity(),b=[[0n,-1n,0n,0n],[1n,0n,0n,0n],[0n,0n,1n,0n],[0n,0n,0n,1n]];
  assert.deepEqual(a.slice(0,3).map(row=>row[2]),b.slice(0,3).map(row=>row[2]));
  assert.notDeepEqual(a.slice(0,3).map(row=>row[0]),b.slice(0,3).map(row=>row[0]));
});
