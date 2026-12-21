import {readFileSync,copyFileSync,mkdirSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const lines = p => readFileSync(p,'utf8').trim().split(/\r?\n/);
const mix=[],retry=[],epoch=[],outcomes=new Map();
const version = v => ({legacy:'Legacy',0:'v0',2:'TxV2'})[v];
for(const line of lines('suite/evidence/mix.log')){
  const [type,slot,n,errors,hash,ids]=line.split(' ');
  if(type==='OUTCOMES') outcomes.set(slot,JSON.parse(n));
  if(type==='MIXED') JSON.parse(ids).forEach((id,i)=>{
    const [v,result]=outcomes.get(slot)[i].split('-');
    mix.push({slot,index:i+1,id,version:version(v),result,errors:+errors,hash});
  });
}
const recovery=lines('suite/evidence/retry.log');
for(let i=0;i<12;i+=2){
  const [,v,failed,,id]=recovery[i].split(' ');
  const slot=recovery[i+1].split(' ')[3];
  retry.push({slot,id,version:version(v),result:failed==='true'?'failed':'ok'});
}
const events=lines('results/epoch-102-104.jsonl').map(l=>JSON.parse(l));
for(const e of events.filter(e=>e.event==='outcome')){
  const receipt=events.find(r=>r.event==='receipt'&&r.label===e.label);
  const [version,mode]=e.label.split(' ');
  epoch.push({slot:String(e.slot),id:receipt.id,version,mode,result:receipt.err?'failed':'ok',
    debit:e.deltas[0],credit:e.deltas[1],withheld:e.deltas[2],cu:receipt.cu,bytes:e.bytes});
}
const filter=[];
const snapshot=JSON.parse(readFileSync('suite/evidence/filter.json','utf8'));
for(const block of snapshot.blocks){
  let cursor=0;
  block.tags.forEach((tag,i)=>{
    const [v,match,status]=tag.split('-');
    if(match!=='in')return;
    const id=block.expected[cursor++];
    assert.match(id,v==='2'?/^[a-f0-9]{64}$/:/^[a-f0-9]{128}$/);
    filter.push({slot:String(block.slot),id,version:version(v),result:status==='fail'?'failed':'ok',
      index:i+1,rank:cursor,errors:block.errors,source:v==='0'?'Lookup table':'Static key'});
  });
  assert.equal(cursor,block.expected.length);
}
assert.equal(filter.filter(r=>r.source==='Lookup table').length,13);
assert.equal(filter.filter(r=>r.result==='failed').length,18);
assert.equal(snapshot.summary.included,39);
assert.equal(snapshot.summary.excluded,21);
assert.equal(snapshot.summary.matched,snapshot.blocks.length);
assert.ok(snapshot.summary.gap.length>=3);
const saved=JSON.parse(readFileSync('suite/evidence/history.json','utf8'));
assert.equal(Object.values(saved.stats).reduce((n,s)=>{assert.equal(s.passed,s.tested);return n+s.tested},0),365);
const history=saved.rows.map((r,i)=>({slot:String(r.slot),index:r.index+1,rank:i+1,id:r.id,version:version(r.version),result:r.err?'failed':'ok'}));
assert.equal(history.filter(r=>r.result==='failed').length,18);
const replay=JSON.parse(readFileSync('suite/evidence/migration.json','utf8'));
assert.deepEqual(replay.stats.map(s=>s.phase),['capture','control','control','control','patched']);
for(const s of replay.stats){
  assert.equal(s.canonical,156);
  assert.equal(s.base58,52);
  assert.equal(s.preV2Hex,104);
  assert.equal(s.rejected,s.phase==='patched'?52:0);
  assert.equal(s.changed,s.phase==='patched'?13:0);
  assert.equal(s.paddedHex+s.rejected,52);
}
const migration=replay.rows.map((r,i)=>{
  assert.match(r.blockKey,/^[1-9A-HJ-NP-Za-km-z]+$/);
  assert.equal(r.blockKey!==r.id,r.version===2);
  return {id:r.id,slot:String(r.slot),index:r.index+1,rank:i+1,version:version(r.version),result:r.err?'failed':'ok',oldKey:r.blockKey};
});
for(const [rows,n] of [[migration,39],[history,39],[filter,39],[mix,129],[retry,6],[epoch,8]]){
  assert.equal(rows.length,n);
  assert.equal(new Set(rows.map(r=>r.id)).size,n);
  for(const r of rows) assert.ok(r.version && /^[a-zA-Z0-9]+$/.test(r.id) && /^\d+$/.test(r.slot));
}
const surfpool=JSON.parse(readFileSync('suite/evidence/surfpool.json','utf8'));
assert.equal(surfpool.length,16);
for(let i=1;i<=8;i++){
  const pair=surfpool.filter(r=>r.serial===i);
  assert.deepEqual(pair.map(r=>r.port).sort((a,b)=>b-a),[18899,8899]);
  assert.equal(pair[0].version,pair[1].version);
  for(const r of pair)if(r.port===18899||r.version!==2)assert.equal(r.status,'ok');
}
const remote=JSON.parse(readFileSync('suite/evidence/cursor-pair.json','utf8'));
assert.equal(remote.length,24);
assert.equal(remote.filter(r=>r.equal).length,14);
assert.equal(remote.filter(r=>r.patchedEqual).length,18);
for(const r of remote){
  assert.equal(r.patchedEqual,JSON.stringify(r.direct)===JSON.stringify(r.patched));
  if(r.version==='v2' && ['before','until'].includes(r.kind)) assert.ok(!r.equal && r.patchedEqual);
  else assert.deepEqual(r.fork,r.patched);
}
for(const r of remote)assert.equal(r.equal,JSON.stringify(r.direct)===JSON.stringify(r.fork));
mkdirSync('_site',{recursive:true});
for(const file of ['index.html','style.css','app.js']) copyFileSync('dashboard/'+file,'_site/'+file);
writeFileSync('_site/data.json',JSON.stringify({mix,retry,epoch,filter,history,migration,surfpool,remote,samples:replay.samples}));
