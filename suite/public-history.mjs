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
let payer;
for(const r of ids){
  const tx=await rpc('getTransaction',r.id,cfg);
  console.log('OLD',r.slot,tx?.slot,tx?.version);
  if(tx)payer??=tx.transaction.message.accountKeys[0];
  if(tx)assert.equal(tx.slot,r.slot);
}
const address=payer; assert.ok(address);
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
    if(keys.includes(address))ref.push({slot,version,index:i,blockSignature:s.signatures[i],transaction:t,err:meta.err});
  });
}
ref.sort((a,b)=>b.slot-a.slot||b.index-a.index);
function decode(value){
  let n=0n;
  for(const ch of value){
    const i='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'.indexOf(ch);
    assert.ok(i>=0);
    n=n*58n+BigInt(i);
  }
  const h=n.toString(16);
  return '00'.repeat(value.match(/^1*/)[0].length)+(n?h.padStart(h.length+h.length%2,'0'):'');
}
for(const r of seed){
  const tx=await rpc('getTransaction',r.signature,cfg);
  assert.equal(tx.slot,r.slot);
  const match=ref.filter(e=>e.slot===r.slot&&JSON.stringify(e.transaction)===JSON.stringify(tx.transaction));
  assert.equal(match.length,1);
  const found=match[0];
  assert.equal(found.signature,undefined);
  found.signature=r.signature; found.original=tx;
  if(r.transactionIndex!=null)assert.equal(found.index,r.transactionIndex);
  if(found.version===2){
    const h=decode(found.blockSignature),s=tx.transaction.signatures[0];
    console.log('BYTES',r.slot,h.length,s?.length,h.startsWith(r.signature),h.endsWith(r.signature),h===s,h===r.signature.repeat(2),h===r.signature+'0'.repeat(64),h==='0'.repeat(64)+r.signature);
    if(r===seed[0])console.log('EXAMPLE',r.signature,h,String(s).slice(0,128));
  }
  console.log('MATCH',r.slot,found.version,r.signature.length,found.blockSignature.length,found.blockSignature===tx.transaction.signatures[0],ids.some(x=>x.id===r.signature));
}
const start=ref.findIndex(r=>r.signature===seed[0].signature);
assert.ok(start>=0);
const rows=ref.slice(start,start+seed.length);
function check(actual,expected){
  assert.deepEqual(actual.map(r=>[r.signature,r.slot,r.err]),expected.map(r=>[r.signature,r.slot,r.err]));
}
check(seed,rows);

for(const r of rows.filter(r=>r.version===2))assert.equal(decode(r.blockSignature),r.signature+'ff'.repeat(32));
console.log('PADDING',rows.filter(r=>r.version===2).length);
for(const i of [1,4,8]){
  const r=rows[i];assert.equal(r.version,2);
  const keys=[r.signature,r.blockSignature,decode(r.blockSignature),r.original.transaction.signatures[0]];
  const status=await rpc('getSignatureStatuses',keys,{searchTransactionHistory:true});
  console.log('STATUS',r.slot,status.value.map(s=>s?.slot??null).join(','));
  for(const [k,key] of keys.entries()){
    async function test(fn){
      try{return await fn()}catch(e){return e.message.slice(0,120)}
    }
    const tx=await test(async()=>{const t=await rpc('getTransaction',key,cfg);return !t?'null':JSON.stringify(t.transaction)===JSON.stringify(r.original.transaction)&&t.slot===r.slot?'same':'different'});
    const cursors=[];
    for(const bound of ['before','until']){
      cursors.push(await test(async()=>{
        const got=await page({[bound]:key,limit:14});
        const want=bound==='before'?rows.slice(i+1):rows.slice(0,i);
        return JSON.stringify(got.map(t=>t.signature))===JSON.stringify(want.map(t=>t.signature))?'same':'other:'+got.length;
      }));
    }
    console.log('ALIAS',r.slot,k,tx,...cursors);
  }
}
