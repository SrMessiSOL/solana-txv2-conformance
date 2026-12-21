import assert from 'node:assert/strict';
import {getSignatureFromTransaction,createTransactionMessage,setTransactionMessageFeePayerSigner,setTransactionMessageLifetimeUsingBlockhash,appendTransactionMessageInstruction,pipe,generateKeyPairSigner, getBase64EncodedWireTransaction, signTransactionMessageWithSigners} from '@solana/kit';
import {rpc,generateMlDsa44Signer,createV2TransactionMessage,getTransferSolInstruction} from './src/__tests__/__setup__.ts';

import {setTransactionMessageConfig} from '@solana/kit';
import {setTimeout as sleep} from 'node:timers/promises';
const commitment='confirmed', cfg={commitment}, encoding='base64';
const watched=(await generateKeyPairSigner()).address;
const signers=[await generateKeyPairSigner(),await generateMlDsa44Signer()];
const engines=[18899,8899];
const calls=[];
async function call(port,method,...params){
  const r=await fetch('http://127.0.0.1:'+port,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params}),signal:AbortSignal.timeout(5000)});
  const x=await r.json();
  if(x.error)throw Object.assign(new Error(x.error.message),{code:x.error.code});
  return x.result;
}
async function observe(row,key,fn){
  try{row[key]=await fn()}catch(e){
    if(typeof e.code!=='number')throw e;
    row[key]=e.code;
    console.log('RPC',row.port,row.version,key,e.code,e.message.slice(0,120));
  }
}
async function subscribe(port,id,row){
  const ws=new WebSocket('ws://127.0.0.1:'+(port+1));
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{ws.close();reject(Error('WS timeout'))},6000);
    ws.onerror=()=>reject(Error('WS unavailable'));
    ws.onopen=()=>ws.send(JSON.stringify({jsonrpc:'2.0',method:'signatureSubscribe',params:[id,cfg],id:1}));
    ws.onmessage=e=>{
      const m=JSON.parse(e.data);
      clearTimeout(timer);
      if(m.error){ws.close();reject(Object.assign(Error(m.error.message),{code:m.error.code}));return}
      const sub=m.result;
      row.notice=new Promise(done=>{
        const expiry=setTimeout(()=>{ws.close();done('timeout')},7000);
        ws.onmessage=event=>{
          const v=JSON.parse(event.data);
          if(v.method!=='signatureNotification'||v.params.subscription!==sub)return;
          clearTimeout(expiry);ws.close();
          done(v.params.result.value.err===null?'ok':'error');
        };
      });
      resolve(Number.isInteger(sub)?'accepted':'unexpected');
    };
  });
}
for(const port of engines){
  console.log('ENGINE',port,JSON.stringify(await call(port,'getVersion')));
  for(const p of signers){
    await call(port,'requestAirdrop',p.address,500000000);
    for(let n=0;(await call(port,'getBalance',p.address,cfg)).value<500000000;n++){
      assert.ok(n<40);await sleep(250);
    }
  }
}
let serial=0;
for(const type of ['legacy',0,'ed',2,2,'ed',0,'legacy']){
  const version=type==='ed'?2:type;
  const payer=signers[type===2?1:0];
  const ix=getTransferSolInstruction(payer.address,watched,2000000n+BigInt(++serial));
  let common;
  for(const port of engines){
    const life=(await call(port,'getLatestBlockhash',cfg)).value;
    const msg=pipe(createTransactionMessage({version}),
      m=>setTransactionMessageFeePayerSigner(payer,m),
      m=>setTransactionMessageLifetimeUsingBlockhash({...life,lastValidBlockHeight:BigInt(life.lastValidBlockHeight)},m),
      m=>version===2?setTransactionMessageConfig({computeUnitLimit:10000,loadedAccountsDataSizeLimit:65536},m):m,
      m=>appendTransactionMessageInstruction(ix,m));
    const tx=await signTransactionMessageWithSigners(msg);
    const wire=getBase64EncodedWireTransaction(tx), id=getSignatureFromTransaction(tx);
    common??=wire;
    const row={port,serial,version,signer:type===2?"ML-DSA-44":"Ed25519",id,bytes:Buffer.from(wire,'base64').length};
    calls.push(row);
    const req=(method,...params)=>call(port,method,...params);
    await observe(row,'shared',async()=> (await req('simulateTransaction',common,{encoding,commitment,replaceRecentBlockhash:true,sigVerify:false})).value.err??'ok');
    await observe(row,'simulate',async()=> (await req('simulateTransaction',wire,{encoding,commitment,sigVerify:true})).value.err??'ok');
    await observe(row,'ws',()=>subscribe(port,id,row));
    await observe(row,'send',async()=> (await req('sendTransaction',wire,{encoding,preflightCommitment:commitment}))===id?'ok':'different ID');
    await observe(row,'status',async()=>{
      for(let n=0;n<30;n++){
        const s=(await req('getSignatureStatuses',[id],{searchTransactionHistory:true})).value[0];
        if(s?.err)return s.err;
        if(['confirmed','finalized'].includes(s?.confirmationStatus))return 'ok';
        if(row.send!=='ok')return 'missing';
        await sleep(200);
      }
      return 'timeout';
    });
    await observe(row,'read',async()=>{
      const t=await req('getTransaction',id,{...cfg,encoding,maxSupportedTransactionVersion:2});
      if(!t)return 'missing';
      row.slot=t.slot;
      return t.transaction[0]===wire&&t.meta.err===null?'ok':'mismatch';
    });
    await observe(row,'agaveId',async()=>{
      const canonical=calls.find(t=>t.serial===serial&&t.port===18899).id;
      return (await req('getTransaction',canonical,{...cfg,encoding,maxSupportedTransactionVersion:2}))?'found':'missing';
    });
    row.notice=row.notice?await row.notice:'not subscribed';
    console.log('TX',JSON.stringify(row));
  }
}
for(const port of engines){
  const local=calls.filter(r=>r.port===port).reverse();
  const ids=local.filter(r=>r.status==='ok').map(r=>r.id);
  const page=async opt=>(await call(port,'getSignaturesForAddress',watched,{...cfg,...opt})).map(r=>r.signature);
  const history=await page({limit:20});
  console.log('HISTORY',port,history.length,ids.length);
  assert.deepEqual(history,ids);
  for(const r of local){
    for(const bound of ['before','until']){
      await observe(r,bound,async()=>{
        const p=await page({[bound]:r.id,limit:20});
        const i=ids.indexOf(r.id);
        if(i<0)return 'accepted absent ID';
        return JSON.stringify(p)===JSON.stringify(bound==='before'?ids.slice(i+1):ids.slice(0,i))?'ok':'mismatch';
      });
    }
    console.log('ROW',JSON.stringify(r));
  }
}
for(const r of calls.filter(r=>r.port===18899||r.version!==2)){
  assert.equal(r.send,'ok');assert.equal(r.status,'ok');assert.equal(r.read,'ok');
}
console.log('PASS parity',calls.length);
