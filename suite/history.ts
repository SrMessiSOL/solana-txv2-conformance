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
import { getProgramDerivedAddress, getAddressEncoder, compressTransactionMessageUsingAddressLookupTables } from '@solana/kit';

const confirmed = {commitment:'confirmed'};
const cfg = {...confirmed, encoding:'base64', maxSupportedTransactionVersion:2};
const payers = new Map();
const watched = (await generateKeyPairSigner()).address;
const rows = new Map(), errors = new Map(), sent = new Map();
const quiet = new Set(), hits = new Set();
const settings = [{}, {showRewards:false}, {showRewards:true}];

async function legacyMessage(payer, ix, version='legacy') {
  const life=(await rpc.getLatestBlockhash(confirmed).send()).value;
  return pipe(createTransactionMessage({version}),
    m=>setTransactionMessageFeePayerSigner(payer,m),
    m=>setTransactionMessageLifetimeUsingBlockhash(life,m),
    m=>appendTransactionMessageInstruction(ix,m));
}

async function submit(msg, err=null) {
  const tx=await signTransactionMessageWithSigners(msg);
  const wire=getBase64EncodedWireTransaction(tx);
  const id=getSignatureFromTransaction(tx);
  assert.equal(await http('sendTransaction',wire,{encoding:'base64',skipPreflight:!!err,preflightCommitment:'confirmed'}),id);
  let r;
  while(!(r=await http('getTransaction',id,cfg)))await wait();
  assert.deepEqual(r.meta.err,err);
  assert.equal(r.transaction[0],wire);
  return {wire,slot:r.slot,id,hex:r.version===2?id:Buffer.from(wire,'base64').subarray(1,65).toString('hex')};
}

async function makeTable() {
  const payer=payers.get('legacy');
  const programAddress='AddressLookupTab1e1111111111111111111111111';
  const enc=getAddressEncoder();
  const slot=Buffer.alloc(8);
  const tip=await http('getSlot',confirmed);
  const block=await http('getBlock',tip,{...confirmed,transactionDetails:'none',rewards:false});
  slot.writeBigUInt64LE(BigInt(block.parentSlot));
  const [table,bump]=await getProgramDerivedAddress({programAddress,seeds:[enc.encode(payer.address),slot]});
  const accounts=[{address:table,role:1},{address:payer.address,role:2},
    {address:payer.address,role:3},{address:'11111111111111111111111111111111',role:0}];
  const send=async data=>submit(await legacyMessage(payer,{programAddress,accounts,data:new Uint8Array(data)}));
  await send(Buffer.concat([Buffer.alloc(4),slot,Buffer.from([bump])]));
  const header=Buffer.alloc(12);
  header.writeUInt32LE(2); header.writeBigUInt64LE(1n,4);
  const ext=await send(Buffer.concat([header,enc.encode(watched)]));
  while(await http('getSlot',confirmed)<=ext.slot)await wait();
  return table;
}

async function run(table) {
  let serial=0;
  const cases=new Set();
  async function transfer(version,match,fail) {
    const payer=payers.get(version);
    const dest=match?watched:(await generateKeyPairSigner()).address;
    const amount=(fail?1000000000n:2000000n)+BigInt(++serial);
    const ix=getTransferSolInstruction(payer.address,dest,amount);
    let msg=version===2?await createV2TransactionMessage(payer,[ix]):await legacyMessage(payer,ix,version);
    if(version===0 && match)msg=compressTransactionMessageUsingAddressLookupTables(msg,{[table]:[watched]});
    const err=fail?{InstructionError:[0,{Custom:1}]}:null;
    const result=await submit(msg,err);
    sent.set(result.wire,{...result,version,match,fail,err});
    return result.slot;
  }
  const start=await transfer('legacy',true,false);
  for(const v of ['legacy',0,2])await transfer(v,false,false);
  const resume=await transfer(0,true,false);
  for(let i=0;i<6;i++){
    await Promise.all(['legacy',0,2].flatMap(v=>[transfer(v,true,false),transfer(v,true,true),transfer(v,false,i%2===0)]));
  }
  const end=await transfer(2,true,false);
  const slots=await http('getBlocks',start,end,confirmed);
  let alt=0;
  const history=[];
  const observedWires=new Set();
  for(const slot of slots){
    const full=await http('getBlock',slot,{...cfg,rewards:false});
    let index=0;
    for(const entry of full.transactions){
      const wire=entry.transaction[0];
      const tx=sent.get(wire);
      assert.ok(tx,'Unexpected transaction in isolated block '+slot);
      assert.ok(!observedWires.has(wire)); observedWires.add(wire);
      assert.equal(tx.slot,slot);
      assert.equal(entry.version,tx.version);
      assert.deepEqual(entry.meta.err,tx.err);
      if(tx.version===0 && tx.match){
        assert.deepEqual(entry.meta.loadedAddresses.writable,[watched]);
        const bytes=Buffer.from(wire,'base64');
        assert.equal(bytes.includes(Buffer.from(getAddressEncoder().encode(watched))),false);
        alt++;
      }
      const tag=tx.version+'-'+(tx.match?'in':'out')+'-'+(tx.fail?'fail':'ok');
      cases.add(tag);
      if(tx.match)history.push({slot,index,version:tx.version,id:tx.id,hex:tx.hex,err:tx.err});
      index++;
    }
  }
  assert.equal(observedWires.size,60);
  assert.equal(cases.size,12);
  assert.equal(alt,13);
  history.reverse();
  assert.equal(new Set(history.map(r=>r.id)).size,39);
  console.log('REFERENCE',JSON.stringify(history));
  const failures=[];
  const stats={};
  async function check(kind,from,to,limit,hex=false) {
    const key=hex?'hex':'id';
    const config={...confirmed,limit};
    if(from>=0)config.before=history[from][key];
    if(to<history.length)config.until=history[to][key];
    const expected=history.slice(from+1,Math.min(to,from+1+limit));
    const stat=stats[kind]??={tested:0,passed:0};
    stat.tested++;
    try {
      const page=await rpc.getSignaturesForAddress(watched,config).send({abortSignal:signal});
      const ids=page.map(x=>x.signature);
      assert.deepEqual(ids,expected.map(x=>x.id));
      page.forEach((x,i)=>{
        assert.equal(Number(x.slot),expected[i].slot);
        if(x.transactionIndex!=null)assert.equal(Number(x.transactionIndex),expected[i].index);
        assert.deepEqual(JSON.parse(JSON.stringify(x.err,(_,v)=>typeof v==='bigint'?Number(v):v)),expected[i].err);
      });
      stat.passed++;
      return ids;
    }catch(e){
      const raw=await http('getSignaturesForAddress',watched,config).catch(error=>String(error));
      const fail={kind,from,to,limit,msg:e.message.slice(0,220),raw:Array.isArray(raw)?raw.map(x=>x.signature):raw};
      if(failures.length<3)console.log('DIFF',JSON.stringify(fail).slice(0,900));
      failures.push(fail);
      return null;
    }
  }
  const n=history.length;
  await check('baseline',-1,n,100);
  for(const limit of [1,2,3,5,7,13]){
    let from=-1;
    const all=[];
    while(from<n){
      const page=await check('walk'+limit,from,n,limit);
      if(!page||!page.length)break;
      all.push(...page);
      from=history.findIndex(r=>r.id===page.at(-1));
    }
    if(all.length===n)assert.equal(new Set(all).size,n);
  }
  for(let i=0;i<n;i++){
    await check('before',i,n,100);
    await check('until',-1,i,100);
    if(history[i].version!==2){
      await check('hexBefore',i,n,100,true);
      await check('hexUntil',-1,i,100,true);
    }
    for(const width of [1,2,5,9]){
      const j=i+width;
      if(j>=n)continue;
      await check(history[i].slot===history[j].slot?'sameSlot':'crossSlot',i,j,100);
    }
  }
  console.log('PAGES',JSON.stringify(stats));
  assert.equal(failures.length,0);
  console.log('PASS history',n,alt);
}

try {
  while(await http('getSlot',{commitment:'finalized'})<3)await wait();
  for(const v of ['legacy',0,2]){
    const payer=v===2?await generateMlDsa44Signer():await generateKeyPairSigner();
    payers.set(v,payer);
    await http('requestAirdrop',payer.address,500000000);
    while(!(await http('getBalance',payer.address,confirmed)).value)await wait();
  }
  const table=await makeTable();
  console.log('TABLE',table,watched);
  await run(table);
} finally {ac.abort()}
