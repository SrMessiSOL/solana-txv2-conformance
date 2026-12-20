import assert from 'node:assert/strict';
import {getSignatureFromTransaction,createTransactionMessage,setTransactionMessageFeePayerSigner,setTransactionMessageLifetimeUsingBlockhash,appendTransactionMessageInstruction,pipe,generateKeyPairSigner, getBase64EncodedWireTransaction, signTransactionMessageWithSigners} from '@solana/kit';
import {rpc,rpcSubscriptions,generateMlDsa44Signer,createV2TransactionMessage,getTransferSolInstruction} from './src/__tests__/__setup__.ts';

const abortSignal=AbortSignal.timeout(90000);
const ac=new AbortController();
const signal=AbortSignal.any([abortSignal,ac.signal]);
const wait=()=>new Promise(r=>setTimeout(r,300));
async function http(method,...params){
  const r=await fetch('http://127.0.0.1:18899',{method:'POST',signal,headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
  const j=await r.json();
  if(j.error) throw Error(JSON.stringify(j.error));
  return j.result;
}
try {
 console.log('CHECK version',await http('getVersion'));
 while(await http('getSlot',{commitment:'finalized'})<3)await wait();
 const errors=new Map();
 const options=[{}, {showRewards:false}, {showRewards:true}];
 const streams=await Promise.all(options.map(extra=>rpcSubscriptions.blockNotifications('all',{commitment:'confirmed',transactionDetails:'ids',...extra}).subscribe({abortSignal:signal})));
 const rows=new Map();
 const readers=streams.map(async(stream,index)=>{
   for await (const {value} of stream){
     if(value.err){assert.equal(value.err,"BlockStoreError");console.log('CHECK error',index,String(value.slot),JSON.stringify(value.err));if(!errors.has(value.slot))errors.set(value.slot,new Set());errors.get(value.slot).add(index);continue;}
     if(!value.block)continue;
     const b=value.block; console.log('EVENT',String(value.slot),index,b.blockhash);
     if(!rows.has(value.slot))rows.set(value.slot,new Map());
     rows.get(value.slot).set(index,b);
   }
 });
 const run=async()=>{
   let blocks=0, covered=0;
   const payers=new Map();
   for(const version of ['legacy',0,2]){
     const payer=version===2?await generateMlDsa44Signer():await generateKeyPairSigner();
     payers.set(version,payer);
     await http('requestAirdrop',payer.address,500000000);
     while((await http('getBalance',payer.address,{commitment:'confirmed'})).value===0)await wait();
   }
   const seen=new Set();
   const cfg={encoding:'base64',maxSupportedTransactionVersion:2,commitment:'confirmed'};
   for(let round=0;round<12;round++){
     const life=(await rpc.getLatestBlockhash({commitment:'confirmed'}).send()).value;
     const batch=await Promise.all(Array.from({length:12},async(_,k)=>{
       const version=['legacy',0,2][(round+k)%3];
       const payer=payers.get(version);
       const recipient=await generateKeyPairSigner();
       const fail=(k+round)%2===1;
       const err=fail?{InstructionError:[0,{Custom:1}]}:null;
       const ix=getTransferSolInstruction(payer.address,recipient.address,fail?1000000000n:2000000n);
       const msg=version===2?await createV2TransactionMessage(payer,[ix]):pipe(
         createTransactionMessage({version}),
         m=>setTransactionMessageFeePayerSigner(payer,m),
         m=>setTransactionMessageLifetimeUsingBlockhash(life,m),
         m=>appendTransactionMessageInstruction(ix,m));
       const tx=await signTransactionMessageWithSigners(msg);
       const wire=getBase64EncodedWireTransaction(tx);
       const id=version===2?getSignatureFromTransaction(tx):Buffer.from(wire,'base64').subarray(1,65).toString('hex');
       assert.match(id,version===2?/^[a-f0-9]{64}$/:/^[a-f0-9]{128}$/);
       return {version,wire,id,err};
     }));
     const byWire=new Map(batch.map(t=>[t.wire,t]));
     const slots=await Promise.all(batch.map(async({wire,id,version,err})=>{
       const sent=await http('sendTransaction',wire,{skipPreflight:true,encoding:'base64',preflightCommitment:'confirmed'});
       if(version===2)assert.equal(sent,id);
       let r;
       while(!(r=await http('getTransaction',id,cfg)))await wait();
       assert.deepEqual(r.meta.err,err);
       assert.equal(r.version,version);
       assert.equal(r.transaction[0],wire);
       assert.ok(!seen.has(id)); seen.add(id);
       return r.slot;
     }));
     for(const s of new Set(slots)){
       const slot=BigInt(s);
       const full=await http('getBlock',s,{...cfg,transactionDetails:'full',rewards:false});
       const ordered=full.transactions.map(t=>{
         const local=byWire.get(t.transaction[0]);
         assert.ok(local,'unexpected wire transaction');
         assert.equal(local.version,t.version);
         assert.deepEqual(t.meta.err,local.err);
         assert.equal(slots[batch.indexOf(local)],s);
         return local;
       });
       assert.equal(ordered.length,slots.filter(x=>x===s).length);
       const versions=ordered.map(t=>t.version);
       console.log('SAMPLE',s,JSON.stringify(versions));
       const outcomes=ordered.map(t=>String(t.version)+(t.err?'-failed':'-ok'));
       console.log('OUTCOMES',s,JSON.stringify(outcomes));
       if(new Set(outcomes).size!==6)continue;
       const expected=ordered.map(t=>t.id);
       assert.equal(new Set(expected).size,expected.length);
       const block=await rpc.getBlock(slot,{commitment:'confirmed',transactionDetails:'ids',rewards:false}).send({abortSignal:signal});
       assert.equal(block.blockhash,full.blockhash);
       assert.deepEqual(block.transactionIds,expected);
       for(let n=0;n<35&&rows.get(slot)?.size!==3;n++)await wait();
       const observed=rows.get(slot);
       assert.equal(observed?.size,3);
       for(const [i,b] of observed){
         assert.equal(b.blockhash,full.blockhash);
         assert.deepEqual(b.transactionIds,expected);
         assert.equal('signatures' in b||'transactions' in b,false);
         assert.equal('rewards' in b,i===2);
         if(i===2)assert.ok(Array.isArray(b.rewards));
       }
       console.log('MIXED',s,expected.length,errors.get(slot)?.size??0,full.blockhash,JSON.stringify(expected));
       blocks++;
       covered+=expected.length;
     }
   }
   assert.ok(blocks>=3,'Need at least three mixed slots');
   assert.equal(seen.size,144);
   console.log('PASS mixed outcomes',blocks,covered,seen.size);
 };
 await Promise.race([run(),...readers.map(p=>p.then(()=>{throw Error('subscription ended')}))]);
} finally {ac.abort()}
