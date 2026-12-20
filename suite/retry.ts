import assert from 'node:assert/strict';
import {getSignatureFromTransaction,createTransactionMessage,setTransactionMessageFeePayerSigner,setTransactionMessageLifetimeUsingBlockhash,appendTransactionMessageInstruction,pipe,generateKeyPairSigner, getBase64EncodedWireTransaction, signTransactionMessageWithSigners} from '@solana/kit';
import {rpc,generateMlDsa44Signer,createV2TransactionMessage,getTransferSolInstruction} from './src/__tests__/__setup__.ts';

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
import net from 'node:net';
import {createRecentSignatureConfirmationPromiseFactory} from '../transaction-confirmation/dist/index.node.mjs';
import {createSolanaRpcSubscriptions} from '@solana/kit';
const sockets=new Set();
let offline=false,connections=0,blocked=0;
const proxy=net.createServer(client=>{
  if(offline){blocked++;client.destroy();return}
  connections++;
  const upstream=net.connect(18900,'127.0.0.1');
  const close=()=>{client.destroy();upstream.destroy();sockets.delete(client)};
  sockets.add(client);
  for(const sock of [client,upstream])sock.on('error',close).on('close',close);
  client.pipe(upstream).pipe(client);
});
await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
const subs=createSolanaRpcSubscriptions('ws://127.0.0.1:'+proxy.address().port);
let reads=[];
const tracked={getSignatureStatuses(ids){
  return {async send(opts){
    const result=await rpc.getSignatureStatuses(ids).send(opts);
    reads.push([ids[0],result.value[0]?.confirmationStatus??null]);
    return result;
  }};
}};
const confirm=createRecentSignatureConfirmationPromiseFactory({rpc:tracked,rpcSubscriptions:subs});
const check=id=>confirm({signature:id,commitment:'confirmed',abortSignal:AbortSignal.timeout(8000)}).then(()=>({ok:true}),e=>({ok:false,code:e.context?.__code,custom:e.context?.code,index:e.context?.index,msg:e.message}));
try {
  while(await http('getSlot',{commitment:'finalized'})<3)await wait();
  for(const version of ['legacy',0,2]){
    const payer=version===2?await generateMlDsa44Signer():await generateKeyPairSigner();
    await http('requestAirdrop',payer.address,500000000);
    while((await http('getBalance',payer.address,{commitment:'confirmed'})).value===0)await wait();
    for(const fail of [false,true]){
      let passed=false;
      for(let attempt=1;attempt<=4&&!passed;attempt++){
        const life=(await rpc.getLatestBlockhash({commitment:'confirmed'}).send()).value;
        const recipient=await generateKeyPairSigner();
        const err=fail?{InstructionError:[0,{Custom:1}]}:null;
        const ix=getTransferSolInstruction(payer.address,recipient.address,fail?1000000000n:2000000n);
        const msg=version===2?await createV2TransactionMessage(payer,[ix]):pipe(
          createTransactionMessage({version}),
          m=>setTransactionMessageFeePayerSigner(payer,m),
          m=>setTransactionMessageLifetimeUsingBlockhash(life,m),
          m=>appendTransactionMessageInstruction(ix,m));
        const tx=await signTransactionMessageWithSigners(msg);
        const wire=getBase64EncodedWireTransaction(tx);

        const id=getSignatureFromTransaction(tx);
        reads=[];
        const first=check(id);
        for(let n=0;n<250&&!reads.length;n++)await new Promise(r=>setTimeout(r,20));
        if(!reads.length)throw Error(JSON.stringify(await first));
        assert.deepEqual(reads,[[id,null]]);
        assert.ok(sockets.size);
        const sent=await http('sendTransaction',wire,{skipPreflight:true,encoding:'base64',preflightCommitment:'confirmed'});
        assert.equal(sent,id);
        offline=true;
        for(const socket of sockets)socket.destroy();
        const atCut=(await http('getSignatureStatuses',[id])).value[0]?.confirmationStatus??null;
        const initial=await first;
        console.log('CUT',version,fail,attempt,id,atCut,JSON.stringify(initial));
        let receipt;
        while(!(receipt=await http('getTransaction',id,{encoding:'base64',maxSupportedTransactionVersion:2,commitment:'confirmed'})))await wait();
        assert.equal(receipt.transaction[0],wire);
        assert.equal(receipt.version,version);
        assert.deepEqual(receipt.meta.err,err);
        assert.equal(sockets.size,0);
        offline=false;
        if(atCut!==null&&atCut!=='processed')continue;
        assert.equal(initial.code,8190003);
        const before=connections;
        const recovered=await check(id);
        console.log('RETRY',version,fail,receipt.slot,connections-before,JSON.stringify(reads),JSON.stringify(recovered));
        assert.ok(connections>before);
        assert.equal(recovered.ok,!fail);
        if(fail){assert.equal(recovered.code,4615026);assert.equal(Number(recovered.custom),1);assert.equal(Number(recovered.index),0)}
        passed=true;
      }
      assert.ok(passed);
    }
  }
  console.log('PASS six recovery cases',connections,blocked);
} finally {
  ac.abort();proxy.close();for(const s of sockets)s.destroy();
}
