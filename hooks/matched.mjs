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
 return {accounts,packet,signAndCheckMs,check(wire){
   assert(wire.equals(packet))
   let i=msg.length
   keys.forEach((k,j)=>{const next=i+entries[j].length
     assert(k.check(wire.subarray(0,msg.length),wire.subarray(i,next)));i=next})
 }}
}

import {PublicKey, SystemProgram, TransactionInstruction} from '@solana/web3.js'
import * as spl from '@solana/spl-token'
import {appendFileSync} from 'node:fs'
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
const balance=async x=>(await rpc('getBalance',addr(x),confirmed)).value
const rent=n=>rpc('getMinimumBalanceForRentExemption',n)
const decode=info=>({...info,owner:pk(info.owner),data:Buffer.from(info.data[0],'base64')})
const account=async x=>decode((await rpc('getAccountInfo',addr(x),config)).value)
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
async function broadcast(label,data){

 const id=await rpc('sendTransaction',data,{encoding:'base64',preflightCommitment:'confirmed',skipPreflight:false,maxRetries:2})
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

// Only the explicit live option can request faucet funds or submit packets.
assert(process.argv.length===2||(process.argv.length===3&&process.argv[2]==='--live'))
const live=process.argv[2]==='--live'
if(live) assert.equal(await rpc('getGenesisHash'),genesis)
const hook=live?pk(process.env.PROGRAM):pk(randomBytes(32))
const admin=wallet(false), mint=wallet(false), m=pk(mint.address), a=pk(admin.address)
const derive=(...seeds)=>PublicKey.findProgramAddressSync(seeds,hook)[0]
const list=derive(Buffer.from('extra-account-metas'),m.toBuffer())
const tag=name=>sha(Buffer.from('spl-transfer-hook-interface:'+name)).subarray(0,8)
// AccountKey seed index 3 is the transfer authority in Execute.
const extra=cat(bytes(1,3,3),Buffer.alloc(30),bytes(0,0))
const counter=wallet(false),c=pk(counter.address)
const entries=cat(u32(2),extra,bytes(0),c.toBuffer(),bytes(0,1))
const expected=cat(tag('execute'),u32(entries.length),entries)
assert.equal(expected.length,86)
const meta=(pubkey,isSigner=false,isWritable=false)=>({pubkey,isSigner,isWritable})
const init=new TransactionInstruction({programId:hook,
 keys:[meta(list,false,true),meta(m),meta(a,true),meta(SystemProgram.programId)],
 data:cat(tag('initialize-extra-account-metas'),entries)})
const mintLen=spl.getMintLen([spl.ExtensionType.TransferHook,spl.ExtensionType.TransferFeeConfig])
const len=spl.getAccountLen([spl.ExtensionType.TransferHookAccount,spl.ExtensionType.TransferFeeAmount])
const fund=(toPubkey,lamports)=>SystemProgram.transfer({fromPubkey:a,toPubkey,lamports})
if(live){
 assert((await account(hook)).executable)
 report('fixture',{hook:addr(hook),mint:addr(m),list:addr(list),counter:addr(c)})
 await rpc('requestAirdrop',addr(a),50000000)
 await wait(async()=>await balance(a)>=50000000)
 await setup('mint and validation list',[admin,mint,counter],[
  await create(admin,counter,48,hook),
  await create(admin,mint,mintLen,token),
  spl.createInitializeTransferFeeConfigInstruction(m,a,a,100,3n,token),
  spl.createInitializeTransferHookInstruction(m,a,hook,token),
  spl.createInitializeMint2Instruction(m,0,a,null,token),
  fund(list,await rent(expected.length)),init])
 const v=await account(list)
 assert(v.owner.equals(hook)&&v.data.equals(expected))
}
const client={async getAccountInfo(key){
 if(key.equals(m)){
  if(live)return account(key)
  const data=Buffer.alloc(mintLen)
  data[45]=1
  data[165]=spl.AccountType.Mint
  data.writeUInt16LE(spl.ExtensionType.TransferHook,166)
  data.writeUInt16LE(64,168)
  hook.toBuffer().copy(data,202)
  return {owner:token,data}
 }
 assert(key.equals(list))
 return live?account(key):{owner:hook,data:expected}
}}
let count=0,gross=0,fees=0
let group=0
// Cross both schemes with both depths, reversing order for the second pair.
for(const [pq,attempts] of [[false,2],[true,2],[true,4],[false,4]]){
 group++
 const label=(pq?'ML-DSA-44':'Ed25519')+' depth '+attempts
 let owner,authority,bump
 for(let i=0;i<256;i++){
  owner=wallet(pq,PublicKey)
  authority=pk(owner.address)
  bump=PublicKey.findProgramAddressSync([authority.toBuffer()],hook)[1]
  if(256-bump===attempts)break
 }
 assert.equal(256-bump,attempts)
 const src=wallet(false),dst=wallet(false),x=pk(src.address),y=pk(dst.address)
 const resolved=derive(authority.toBuffer())
 const startSlot=live?await setup(label+' accounts',[admin,src,dst],[
  fund(authority,2000000),fund(resolved,await rent(0)),
  await create(admin,src,len,token),spl.createInitializeAccount3Instruction(x,m,authority,token),
  await create(admin,dst,len,token),spl.createInitializeAccount3Instruction(y,m,a,token),
  spl.createMintToInstruction(m,x,a,1000n,[],token)]):0
 const read=async minContextSlot=>{
  const {context,value}=await rpc('getMultipleAccounts',[x,y,c,m].map(addr),{...config,minContextSlot})
  const [srcInfo,dstInfo,state,mintInfo]=value.map(decode)
  const from=spl.unpackAccount(x,srcInfo,token),to=spl.unpackAccount(y,dstInfo,token)
  const supply=spl.unpackMint(m,mintInfo,token).supply
  assert(state.owner.equals(hook))
  const bytes=state.data
  if(bytes.readBigUInt64LE(32)>0n)assert(bytes.subarray(0,32).equals(m.toBuffer()))
  return {slot:context.slot,from:Number(from.amount),to:Number(to.amount),
   withheld:Number(spl.getTransferFeeAmount(to).withheldAmount),
   calls:Number(bytes.readBigUInt64LE(32)),hookAmount:Number(bytes.readBigUInt64LE(40)),supply:Number(supply)}
 }
 let prev=live?await read(startSlot):null
 if(live){
  assert.deepEqual([prev.from,prev.to,prev.withheld,prev.calls,prev.hookAmount],[1000,0,0,count,gross])
  report('initial',{label,source:addr(x),destination:addr(y),...prev})
 }
 for(const amount of (group===1?[10,37,100,401]:[37,100,401])){
  const fee=Math.min(3,Math.ceil(amount/100))
  const ix=await spl.createTransferCheckedWithTransferHookInstruction(client,x,m,y,authority,BigInt(amount),0,[],'confirmed',token)
  assert(ix.keys[4].pubkey.equals(resolved))
  assert(ix.keys[5].pubkey.equals(c)&&ix.keys[5].isWritable)
  assert.equal(ix.keys.length,8)
  const hash=live?(await rpc('getLatestBlockhash',confirmed)).value.blockhash:randomBytes(32)
  const good=compile([owner],[ix],hash)
  good.check(good.packet)
  assert.equal(good.packet[0],130)
  const detail={label,attempts,bump,warmup:amount===10,amount,fee,size:good.packet.length,resolved:addr(resolved)}
  if(!live){console.log('offline',detail);continue}
  const data=good.packet.toString('base64')
  const sim=await simulate(data)
  assert.equal(sim.err,null,JSON.stringify(sim.logs))
  assert(sim.logs.includes('Program '+hook+' success'))
  const tx=await broadcast(label+' '+amount,data)
  assert.equal(tx.meta.err,null)
  good.check(Buffer.from(tx.transaction[0],'base64'))
  const next=await read(tx.slot)
  report('observation',{...detail,slotTx:tx.slot,cu:tx.meta.computeUnitsConsumed,hookTrace:sim.logs.find(l=>l.startsWith("Program "+hook+" consumed")),prev,next})
  count++;gross+=amount;fees+=fee
  assert.deepEqual([prev.from-next.from,next.to-prev.to,next.withheld-prev.withheld],[amount,amount-fee,fee])
  assert.equal(next.from+next.to+next.withheld,1000)
  assert.equal(next.supply,group*1000)
  assert.equal(next.calls,count)
  assert.equal(next.hookAmount,gross)
  prev=next
 }
}
if(live)report('verified',{count,gross,fees,net:gross-fees})
