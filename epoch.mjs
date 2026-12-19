// Edgenet only. Run with Node 24 and @solana/web3.js 1.98.4.
import {generateKeyPairSync,sign,verify,createHash,randomBytes} from 'node:crypto'
import assert from 'node:assert/strict'
const cat=(...parts)=>Buffer.concat(parts)
const bytes=(...a)=>Buffer.from(a)
const sha=b=>createHash('sha256').update(b).digest()
const u32=n=>{const b=Buffer.alloc(4); b.writeUInt32LE(n); return b}
const system=Buffer.alloc(32)
const genesis='wnK3YuJPu95kQmNkCsSNZVphQBANPDxqXVrwBQndFWk'
function wallet(pq,PublicKey){
  const {privateKey,publicKey}=generateKeyPairSync(pq?'ml-dsa-44':'ed25519')
  const raw=publicKey.export({format:'der',type:'spki'}).subarray(pq?-1312:-32)
  let address=raw,bump=0
  if(pq){
    const seeds=[Buffer.from('typed-signer'),bytes(1),sha(raw)]
    if(PublicKey){
      const result=PublicKey.findProgramAddressSync(seeds,new PublicKey(system))
      address=result[0].toBuffer()
      bump=result[1]
    }else{
      // Offline fixture only. No curve check, never broadcast.
      bump=255
      address=sha(cat(...seeds,bytes(bump),system,Buffer.from('ProgramDerivedAddress')))
    }
  }
  return {address,check:(msg,entry)=>!pq?verify(null,msg,publicKey,entry.subarray(1)):verify(null,msg,{key:publicKey,context:address},entry.subarray(1314)),seal(message){
    const options=key=>pq?{key,context:address}:{key}
    const sig=sign(null,message,options(privateKey))
    assert(verify(null,message,options(publicKey),sig))
    if(pq) assert(!verify(null,message,publicKey,sig))
    const entry=pq?cat(bytes(1,bump),raw,sig):cat(bytes(0),sig)
    assert.equal(entry.length,pq?3734:65)
    return entry
  }}
}
async function call(method,...params){
  const response=await fetch('https://edgenet.solana.com',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(12000),
    headers:{'content-type':'application/json'},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})})
  if(!response.ok)throw Error(String(response.status))
  const {result,error}=await response.json()
  if(error)throw Error(JSON.stringify(error))
  return result
}
async function wait(check){
  for(let i=0;i<30;i++){
    if(await check())return
    await new Promise(resolve=>setTimeout(resolve,1000))
  }
  throw Error('Confirmation timeout. Inspect logged ids before retrying.')
}

const u64=n=>cat(u32(n),u32(0))
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
const confirmed={commitment:'confirmed'}
function build(keys,write,read,ix,hash){
 const accounts=[...keys.map(k=>k.address),...write,...read]
 assert.equal(new Set(accounts.map(a=>a.toString('hex'))).size,accounts.length)
 const msg=cat(bytes(130,keys.length,0,read.length),u32(12),hash,bytes(ix.length,accounts.length),
   ...accounts,u32(400000),u32(2097152),
   ...ix.map(([p,a,d])=>bytes(p,a.length,d.length,d.length>>8)),
   ...ix.map(([,a,d])=>cat(bytes(...a),d)))
 const start=performance.now()
 const entries=keys.map(k=>k.seal(msg))
 const signAndCheckMs=+(performance.now()-start).toFixed(2)
 const packet=cat(msg,...entries)
 assert(packet.length<=8192)
 return {packet,signAndCheckMs,check(wire){
   assert(wire.equals(packet))
   let i=msg.length
   keys.forEach((k,j)=>{const next=i+entries[j].length
     assert(k.check(wire.subarray(0,msg.length),wire.subarray(i,next)));i=next})
 }}
}

import {PublicKey, SystemProgram, NonceAccount, NONCE_ACCOUNT_LENGTH} from '@solana/web3.js'
import * as spl from '@solana/spl-token'
import {appendFileSync,readFileSync,writeFileSync} from 'node:fs'
const token=spl.TOKEN_2022_PROGRAM_ID
const pk=x=>new PublicKey(x)
const addr=x=>pk(x).toBase58()
const digest=b=>sha(b).toString('hex')
const report=(event,fields)=>{
 const line=JSON.stringify({event,time:new Date().toISOString(),...fields})
 console.log(line)
 appendFileSync('evidence.jsonl',line+'\n')
}
async function rpc(method,...params){
 for(let i=0;;i++){
  try{return await call(method,...params)}
  catch(e){if(i>=3||!method.startsWith('get'))throw e;await sleep(1500*(i+1))}
 }
}
const config={...confirmed,encoding:'base64'}
const epoch=()=>rpc('getEpochInfo',confirmed)
const balance=async x=>(await rpc('getBalance',addr(x),confirmed)).value
const rent=n=>rpc('getMinimumBalanceForRentExemption',n)
const decode=info=>({...info,owner:pk(info.owner),data:Buffer.from(info.data[0],'base64')})
const account=async x=>decode((await rpc('getAccountInfo',addr(x),config)).value)
const nonceValue=info=>NonceAccount.fromAccountData(info.data).nonce
function compile(keys,instructions,hash){
 const map=new Map(keys.map(k=>[addr(k.address),true]))
 for(const ix of instructions){
  for(const m of ix.keys){
   const key=m.pubkey.toBase58()
   if(m.isSigner)assert(keys.some(k=>addr(k.address)===key))
   map.set(key,Boolean(map.get(key)||m.isWritable))
  }
  map.set(ix.programId.toBase58(),false)
 }
 const list=[...map.keys()].sort((x,y)=>Number(map.get(y))-Number(map.get(x)))
 const idx=k=>list.indexOf(k.toBase58())
 const extra=list.slice(keys.length)
 const pub=x=>pk(x).toBuffer()
 return build(keys,extra.filter(x=>map.get(x)).map(pub),extra.filter(x=>!map.get(x)).map(pub),
  instructions.map(ix=>[idx(ix.programId),ix.keys.map(k=>idx(k.pubkey)),ix.data]),pub(hash))
}
const simulate=async data=>(await rpc('simulateTransaction',data,{...config,sigVerify:true})).value
async function broadcast(label,data,expectedFailure=false){
 // Only submit an expected fee mismatch on our isolated faucet-funded fixture.
 const id=await rpc('sendTransaction',data,{encoding:'base64',preflightCommitment:'confirmed',skipPreflight:expectedFailure,maxRetries:2})
 report('submitted',{label,id})
 let tx
 await wait(async()=>tx=await rpc('getTransaction',id,{...config,maxSupportedTransactionVersion:2}))
 assert.equal(tx.transaction[0],data)
 report('receipt',{label,id,slot:tx.slot,fee:tx.meta.fee,cu:tx.meta.computeUnitsConsumed,err:tx.meta.err,hash:digest(Buffer.from(data,'base64'))})
 return tx
}
async function setup(label,keys,ix){
 const r=compile(keys,ix,(await rpc('getLatestBlockhash',confirmed)).value.blockhash)
 const data=r.packet.toString('base64')
 const sim=await simulate(data)
 assert.equal(sim.err,null,JSON.stringify([label,sim.err,sim.logs]))
 const tx=await broadcast(label,data)
 assert.equal(tx.meta.err,null)
 r.check(Buffer.from(tx.transaction[0],'base64'))
 return tx.slot
}
const create=async(p,k,n,programId)=>SystemProgram.createAccount({fromPubkey:pk(p.address),newAccountPubkey:pk(k.address),space:n,lamports:await rent(n),programId})
async function schedule(mint){
 const info=spl.unpackMint(pk(mint),await account(mint),token)
 const {olderTransferFee:old,newerTransferFee:next}=spl.getTransferFeeConfig(info)
 assert.equal(old.transferFeeBasisPoints,100)
 assert.equal(next.transferFeeBasisPoints,500)
 return Number(next.epoch)
}
async function state(t,minContextSlot=0){
 const {value:[src,dst,n,payer],context}=await rpc('getMultipleAccounts',[t.src,t.dst,t.nonce,t.payer],{...config,minContextSlot})
 const x=spl.unpackAccount(pk(t.src),decode(src),token)
 const y=spl.unpackAccount(pk(t.dst),decode(dst),token)
 return {slot:context.slot,from:Number(x.amount),to:Number(y.amount),withheld:Number(spl.getTransferFeeAmount(y).withheldAmount),nonce:nonceValue(decode(n)),lamports:payer.lamports}
}
const feeMismatch=s=>s.err?.InstructionError?.[0]===1 && s.err.InstructionError[1]?.Custom===32
async function execute(t,after){
 const wire=Buffer.from(t.data,'base64')
 assert.equal(digest(wire),t.hash)
 const pre=await state(t)
 assert.equal(pre.nonce,t.value)
 const sim=await simulate(t.data)
 const fails=after && t.mode==='locked10'
 report('simulation',{label:t.label,after,err:sim.err,logs:sim.err?sim.logs:undefined})
 if(fails)assert(feeMismatch(sim),JSON.stringify(sim.err))
 else assert.equal(sim.err,null)
 const tx=await broadcast(t.label,t.data,fails)
 const post=await state(t,tx.slot)
 const deltas=[pre.from-post.from,post.to-pre.to,post.withheld-pre.withheld]
 report('outcome',{label:t.label,slot:tx.slot,pre,post,deltas,fee:tx.meta.fee,bytes:wire.length})
 if(fails)assert(feeMismatch(tx.meta))
 else assert.equal(tx.meta.err,null)
 assert.deepEqual(deltas,fails?[0,0,0]:after?[1000,950,50]:[1000,990,10])
 assert.notEqual(post.nonce,pre.nonce)
 assert.equal(pre.lamports-post.lamports,tx.meta.fee)
 assert(tx.meta.fee>0)
}

async function prepare(){
 const admin=wallet(false),mint=wallet(false),authority=pk(admin.address),m=pk(mint.address)
 const actors=[admin,wallet(true,PublicKey)]
 for(const k of actors){
  const value=200000000
  await rpc('requestAirdrop',addr(k.address),value)
  await wait(async()=>await balance(k.address)>=value)
 }
 const mintLen=spl.getMintLen([spl.ExtensionType.TransferFeeConfig])
 const len=spl.getAccountLen([spl.ExtensionType.TransferFeeAmount])
 await setup('mint',[admin,mint],[
  await create(admin,mint,mintLen,token),
  spl.createInitializeTransferFeeConfigInstruction(m,authority,authority,100,10000n,token),
  spl.createInitializeMint2Instruction(m,0,authority,null,token)])
 const lanes=[]
 for(const actor of actors){
  const scheme=actor===admin?'Ed25519':'ML-DSA-44'
  const src=wallet(false),dst=wallet(false),owner=pk(actor.address)
  await setup(scheme+' accounts',[admin,src,dst],[
   await create(admin,src,len,token),spl.createInitializeAccount3Instruction(pk(src.address),m,owner,token),
   await create(admin,dst,len,token),spl.createInitializeAccount3Instruction(pk(dst.address),m,owner,token),
   spl.createMintToInstruction(m,pk(src.address),authority,10000n,[],token)])
  const nonces=Array.from({length:4},()=>wallet(false)),instructions=[]
  for(const n of nonces){
   instructions.push(await create(admin,n,NONCE_ACCOUNT_LENGTH,SystemProgram.programId),
    SystemProgram.nonceInitialize({noncePubkey:pk(n.address),authorizedPubkey:owner}))
  }
  await setup(scheme+' nonces',[admin,...nonces],instructions)
  lanes.push({actor,scheme,src:pk(src.address),dst:pk(dst.address),owner,nonces})
 }
 const slot=await setup('schedule',[admin],[spl.createSetTransferFeeInstruction(m,authority,[],500,10000n,token)])
 const activation=await schedule(m),start=await epoch(),pending=[]
 report('scheduled',{mint:addr(m),slot,activation,start})
 assert(start.epoch<activation)
 for(const {actor,scheme,src,dst,owner,nonces} of lanes){
  for(const [i,mode] of ['baseline','floating','locked10','locked50'].entries()){
   const n=pk(nonces[i].address),value=nonceValue(await account(n))
   const ix=mode==='floating'?spl.createTransferCheckedInstruction(src,m,dst,owner,1000n,0,[],token)
     :spl.createTransferCheckedWithFeeInstruction(src,m,dst,owner,1000n,0,mode==='locked50'?50n:10n,[],token)
   const r=compile([actor],[SystemProgram.nonceAdvance({noncePubkey:n,authorizedPubkey:owner}),ix],value)
   r.check(r.packet)
   const data=r.packet.toString('base64'),hash=digest(r.packet)
   const t={scheme,mode,label:scheme+' '+mode,src:addr(src),dst:addr(dst),payer:addr(owner),nonce:addr(n),value,data,hash}
   const sim=await simulate(data)
   report('presigned',{label:t.label,hash,nonce:t.nonce,value,err:sim.err,bytes:r.packet.length,logs:sim.err?sim.logs:undefined})
   if(mode==='locked50')assert(feeMismatch(sim))
   else assert.equal(sim.err,null)
   if(i===0)await execute(t,false)
   else pending.push(t)
  }
 }
 const sealed=await epoch()
 assert(sealed.epoch<activation)
 const plan={mint:addr(m),activation,sealed,pending}
 writeFileSync('packets.json',JSON.stringify(plan),{mode:0o600})
 report('sealed',{sealed,activation,sha256:digest(readFileSync('packets.json'))})
}
async function observe(){
 const {activation,mint}=JSON.parse(readFileSync('packets.json'))
 let e=await epoch()
 while(e.epoch<activation){
  const slots=(activation-e.epoch)*e.slotsInEpoch-e.slotIndex
  report('waiting',{epoch:e.epoch,slot:e.absoluteSlot,slots})
  await sleep(Math.min(90000,Math.max(4000,slots*125)))
  e=await epoch()
 }
 assert.equal(await schedule(mint),activation)
 report('active',e)
}
async function finish(){
 const {pending,activation,sealed}=JSON.parse(readFileSync('packets.json'))
 assert(sealed.epoch<activation && (await epoch()).epoch>=activation)
 for(const t of pending){
  try{await execute(t,true)}
  catch(e){report('unexpected',{label:t.label,reason:e.message});process.exitCode=1}
 }
 report('complete',{passed:!process.exitCode})
}
const task={prepare,observe,finish}[process.argv[2]]
if(!task)throw Error('Choose prepare, observe or finish')
assert.equal(await rpc('getGenesisHash'),genesis,'Unexpected cluster')
await task()
