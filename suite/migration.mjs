import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {setTimeout as sleep} from 'node:timers/promises';
const phase=process.argv[2], capture=phase==='capture', patched=phase==='patched';
assert.ok(['capture','control','patched'].includes(phase));
const root=process.env.GITHUB_WORKSPACE??process.cwd();
const input=readFileSync(root+'/history.log','utf8').split(/\r?\n/);
const address=input.find(l=>l.startsWith('TABLE ')).trim().split(' ').at(-1);
const rows=JSON.parse(input.find(l=>l.startsWith('REFERENCE ')).slice(10));
assert.equal(rows.length,39);
const saved=root+'/cursors.json';
const snapshot=capture?{address,rows,blocks:{}}:JSON.parse(readFileSync(saved,'utf8'));
assert.equal(snapshot.address,address);
assert.deepEqual(snapshot.rows.map(({blockKey, ...r})=>r),rows);
let id=0;
async function rpc(method,...params){
  const res=await fetch('http://127.0.0.1:18899',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({jsonrpc:'2.0',id:++id,method,params}),signal:AbortSignal.timeout(8000)});
  assert.ok(res.ok);
  const x=await res.json();
  if(x.error)throw Object.assign(new Error(x.error.message),{code:x.error.code,data:x.error.data});
  return x.result;
}
const confirmed={commitment:'finalized'};
const cfg={...confirmed,maxSupportedTransactionVersion:2,encoding:'base64'};
const genesis=await rpc('getGenesisHash');
if(capture)snapshot.genesis=genesis;
assert.equal(genesis,snapshot.genesis);
while(await rpc('getSlot',confirmed)<rows[0].slot)await sleep(350);
if(!capture){
  const marker=snapshot.rows.findIndex((r,i)=>i>0&&i<38&&r.version===2);
  const r=rows[0], started=Date.now();
  async function read(fn){try{return await fn()}catch(e){return e.code??e.message}}
  for(const seconds of [0,1,2,3,5,8,12,16,20,30,50,70]){
    await sleep(Math.max(0,seconds*1000-(Date.now()-started)));
    const opts={...confirmed,minContextSlot:r.slot};
    async function probe(fn){
      try{return await fn()}catch(e){if(e.code!==-32016)throw e;return {code:e.code,context:e.data.contextSlot}}
    }
    const [health1,bank,blocksMin,txMin,historyMin,confirmedMin,health2]=await Promise.all([
      rpc('getHealth'),probe(()=>rpc('getSlot',opts)),
      probe(async()=> (await rpc('getBlocks',r.slot,r.slot,opts)).length),
      probe(async()=> (await rpc('getTransaction',r.id,{...cfg,...opts}))?.slot??null),
      probe(async()=> (await rpc('getSignaturesForAddress',address,opts)).length),
      probe(async()=> (await rpc('getSignaturesForAddress',address,{...opts,commitment:'confirmed'})).length),
      rpc('getHealth')
    ]);
    console.log('PROBE',JSON.stringify({seconds,min:r.slot,health1,bank,blocksMin,txMin,historyMin,confirmedMin,health2}));
    const [tip,first,blocks,block,tx,status,hist,health,confirmedCount,confirmedTx,guarded,cursor,guardedCursor]=await Promise.all([
      rpc('getSlot',confirmed),rpc('getFirstAvailableBlock'),
      read(async()=> (await rpc('getBlocks',rows.at(-1).slot,r.slot,confirmed)).length),
      read(async()=> (await rpc('getBlock',r.slot,{...cfg,transactionDetails:'signatures',rewards:false})).blockhash),
      read(async()=> (await rpc('getTransaction',r.id,cfg))?.slot??null),
      read(async()=> (await rpc('getSignatureStatuses',[r.id],{searchTransactionHistory:true})).value[0]?.slot??null),
      read(async()=> (await rpc('getSignaturesForAddress',address,confirmed)).length),read(()=>rpc("getHealth")),
      read(async()=> (await rpc("getSignaturesForAddress",address,{commitment:"confirmed"})).length),
      read(async()=> (await rpc("getTransaction",r.id,{...cfg,commitment:"confirmed"}))?.slot??null),
      ...[
        {minContextSlot:r.slot},
        {before:snapshot.rows[marker].blockKey},
        {before:snapshot.rows[marker].blockKey,minContextSlot:r.slot}
      ].map(o=>read(async()=> (await rpc('getSignaturesForAddress',address,{...confirmed,...o})).length))
    ]);
    console.log('READY',JSON.stringify({phase,seconds,health,confirmedCount,confirmedTx,guarded,cursor,guardedCursor,marker,tip,first,blocks,block,tx,status,hist,slot:r.slot}));
    if(block===snapshot.blocks[r.slot]&&tx===r.slot&&hist===rows.length){
      const before=snapshot.rows[marker].blockKey;
      compare(await rpc('getSignaturesForAddress',address,{...confirmed,before,minContextSlot:r.slot}),rows.slice(marker+1));
      break;
    }
  }
}
const stats={phase,blocks:0,changed:0,canonical:0,base58:0,preV2Hex:0,paddedHex:0,rejected:0};
for(const slot of new Set(rows.map(r=>r.slot))){
  const b=await rpc('getBlock',slot,{...cfg,transactionDetails:'signatures',rewards:false});
  if(capture)snapshot.blocks[slot]=b.blockhash;
  assert.equal(b.blockhash,snapshot.blocks[slot]);
  stats.blocks++;
  for(const r of snapshot.rows.filter(r=>r.slot===slot)){
    const key=b.signatures[r.index];
    if(capture)r.blockKey=key;
    if(r.version===2)assert.notEqual(r.blockKey,r.id);
    else assert.equal(r.blockKey,r.id);
    assert.equal(key,patched?r.id:r.blockKey);
    if(key!==r.blockKey)stats.changed++;
  }
}
if(capture)for(const r of snapshot.rows)console.log('CURSOR',JSON.stringify(r));
console.log('LEDGER',phase,genesis,stats.blocks,stats.changed);
if(capture)writeFileSync(saved,JSON.stringify(snapshot,null,2));
function compare(page,want){
  assert.deepEqual(page.map(r=>[r.signature,r.slot,r.err]),want.map(r=>[r.id,r.slot,r.err]));
}
const page=o=>rpc('getSignaturesForAddress',address,{...confirmed,limit:100,...o});
compare(await page({}),rows);
for(const [i,r] of snapshot.rows.entries()){
  const variants=r.version===2?{canonical:r.id,base58:r.blockKey,paddedHex:r.id+'ff'.repeat(32)}:{canonical:r.id,preV2Hex:r.hex};
  let wire;
  for(const [kind,key] of Object.entries(variants)){
    const tests=[
      async()=>compare(await page({before:key}),rows.slice(i+1)),
      async()=>compare(await page({until:key}),rows.slice(0,i)),
      async()=>{
        const tx=await rpc('getTransaction',key,cfg);
        assert.equal(tx.slot,r.slot);
        assert.deepEqual(tx.meta.err,r.err);
        if(kind==='canonical')wire=tx.transaction[0];
        assert.equal(tx.transaction[0],wire);
      },
      async()=>{
        const s=(await rpc('getSignatureStatuses',[key],{searchTransactionHistory:true})).value[0];
        assert.equal(s.slot,r.slot);
        assert.deepEqual(s.err,r.err);
      }
    ];
    for(const test of tests){
      if(patched&&kind==='paddedHex'){
        await assert.rejects(test,{code:-32602});
        stats.rejected++;
      }else{await test();stats[kind]++}
    }
  }
}
assert.equal(stats.changed,patched?13:0);
assert.equal(stats.rejected,patched?52:0);
console.log('RESULT',JSON.stringify(stats));
