set -eu
for variant in original patched; do
  cp "binaries/$variant" surfpool
  ./surfpool --version
  timeout 300 node suite/remote.mjs
  mv remote.json "$variant-remote.json"
done
node --input-type=module <<'JS'
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const [a,b]=['original','patched'].map(v=>JSON.parse(readFileSync(v+'-remote.json')));
assert.equal(a.length,24);
assert.equal(b.length,24);
let fixed=0;
for(const [i,x] of a.entries()){
  const y=b[i];
  for(const k of ['source','version','kind','key','direct'])assert.deepEqual(y[k],x[k],k);
  if(x.version==='v2' && ['before','until'].includes(x.kind)){
    assert.equal(x.fork.code,-32602);
    assert.equal(x.forwarded.length,0);
    assert.ok(y.forwarded.includes('getSignaturesForAddress'));
    assert.deepEqual(y.fork,y.direct);
    assert.ok(!y.fork.some(t=>t[0]===x.key));
    console.log('FIXED',x.source,x.kind,y.fork.length);
    fixed++;
  }else assert.deepEqual(y.fork,x.fork);
}
assert.equal(fixed,4);
console.log('PARITY',a.filter(x=>x.equal).length,b.filter(x=>x.equal).length);
JS
