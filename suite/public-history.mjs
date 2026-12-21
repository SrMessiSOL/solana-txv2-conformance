import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {setTimeout as wait} from 'node:timers/promises';
let id=0;
async function rpc(method,...params){
  await wait(360);
  const r=await fetch('https://edgenet.solana.com',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:++id,method,params}),signal:AbortSignal.timeout(12000)});
  if(!r.ok)throw Error(method+' HTTP '+r.status);
  const x=await r.json();
  if(x.error)throw Error(method+' '+JSON.stringify(x.error));
  return x.result;
}
const cfg={commitment:'finalized',maxSupportedTransactionVersion:2,encoding:'json'};
const old=readFileSync('results/epoch-102-104.jsonl','utf8').trim().split('\n').map(JSON.parse);
const ids=old.filter(r=>r.event==='receipt'&&old.some(e=>e.event==='outcome'&&e.label===r.label));
console.log('CHAIN',await rpc('getGenesisHash'),await rpc('getSlot'),await rpc('getFirstAvailableBlock'));
for(const r of ids){
  const tx=await rpc('getTransaction',r.id,cfg);
  console.log('OLD',r.slot,tx?.slot,tx?.version);
  if(tx)assert.equal(tx.slot,r.slot);
}
const address='11111111111111111111111111111111';
const page=o=>rpc('getSignaturesForAddress',address,{commitment:'finalized',...o});
const seed=await page({limit:14});
console.log('SEED',JSON.stringify(seed.map(r=>[r.slot,r.signature.length,r.transactionIndex])));
assert.ok(seed.length>=4);
const ref=[];
for(const slot of new Set(seed.map(r=>r.slot))){
  const b=await rpc('getBlock',slot,{...cfg,rewards:false});
  const s=await rpc('getBlock',slot,{...cfg,rewards:false,transactionDetails:'signatures'});
  assert.equal(s.blockhash,b.blockhash);
  assert.equal(b.transactions.length,s.signatures.length);
  b.transactions.forEach(({transaction:t,meta,version},i)=>{
    const keys=[...t.message.accountKeys,...Object.values(meta.loadedAddresses??{}).flat()];
    if(keys.includes(address))ref.push({slot,version,index:i,signature:s.signatures[i],err:meta.err});
  });
}
ref.sort((a,b)=>b.slot-a.slot||b.index-a.index);
console.log('BLOCKS',JSON.stringify(ref.slice(0,16)));
const start=ref.findIndex(r=>r.signature===seed[0].signature);
assert.ok(start>=0);
const rows=ref.slice(start,start+seed.length);
function check(actual,expected){
  assert.deepEqual(actual.map(r=>[r.signature,r.slot,r.err]),expected.map(r=>[r.signature,r.slot,r.err]));
}
check(seed,rows);
let checks=0;
for(const limit of [1,2,3,5,7,13]){
  for(let i=0;i<rows.length-1;i+=limit){
    const n=Math.min(limit,rows.length-1-i);
    check(await page({before:rows[i].signature,limit:n}),rows.slice(i+1,i+1+n));
    checks++;
  }
}
for(let i=1;i<rows.length;i++){
  check(await page({before:rows[0].signature,until:rows[i].signature,limit:20}),rows.slice(1,i));
  checks++;
}
console.log('PASS',checks,JSON.stringify(rows.map(r=>r.version)));
