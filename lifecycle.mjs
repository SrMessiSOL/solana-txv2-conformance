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

assert.equal(await rpc('getGenesisHash'),genesis)
const admin=wallet(false),mint=wallet(false),authority=pk(admin.address),m=pk(mint.address)
const actors=[admin,wallet(true,PublicKey)]
for(const k of actors){
 await rpc('requestAirdrop',addr(k.address),50000000)
 await wait(async()=>await balance(k.address)>=50000000)
}
const mintLen=spl.getMintLen([spl.ExtensionType.TransferFeeConfig])
const len=spl.getAccountLen([spl.ExtensionType.TransferFeeAmount])
await setup('mint',[admin,mint],[
 await create(admin,mint,mintLen,token),
 spl.createInitializeTransferFeeConfigInstruction(m,authority,authority,100,10000n,token),
 spl.createInitializeMint2Instruction(m,0,authority,null,token)])
const accts=Array.from({length:5},()=>wallet(false))
const keys=accts.map(k=>pk(k.address))
const [a,b,c,d,vault]=keys
const init=async(i,owner)=>[await create(admin,accts[i],len,token),spl.createInitializeAccount3Instruction(keys[i],m,owner,token)]
for(const i of [0,2]){
 const owner=pk(actors[i/2].address)
 await setup('accounts'+i,[admin,accts[i],accts[i+1]],[
 ...await init(i,owner),...await init(i+1,owner),
 spl.createMintToInstruction(m,keys[i],authority,i?21000n:1000n,[],token)])
}
let slot=await setup('vault',[admin,accts[4]],await init(4,authority))
const addresses=[m,...keys].map(addr)
report('fixture',{addresses})
async function snapshot(){
 const {context,value}=await rpc('getMultipleAccounts',addresses,{...config,minContextSlot:slot})
 const info=spl.unpackMint(m,decode(value[0]),token)
 const accounts=keys.map((k,i)=>spl.unpackAccount(k,decode(value[i+1]),token))
 const visible=accounts.map(x=>Number(x.amount))
 const held=accounts.map(x=>Number(spl.getTransferFeeAmount(x).withheldAmount))
 const pool=Number(spl.getTransferFeeConfig(info).withheldAmount)
 assert.equal([...visible,...held,pool].reduce((x,y)=>x+y),Number(info.supply))
 assert.equal(info.supply,22000n)
 return {slot:context.slot,visible,held,pool}
}
let pre=await snapshot()
const receipts=[]
for(const [label,payer,ix,expected] of [
 ['Ed25519',admin,spl.createTransferCheckedInstruction(a,m,b,authority,1000n,0,[],token),[0,990,21000,0,0,0,10,0,0,0,0]],
 ['ML-DSA-44',actors[1],spl.createTransferCheckedInstruction(c,m,d,pk(actors[1].address),21000n,0,[],token),[0,990,0,20790,0,0,10,0,210,0,0]],
 ['harvest',admin,spl.createHarvestWithheldTokensToMintInstruction(m,[b,d],token),[0,990,0,20790,0,0,0,0,0,0,220]],
 ['withdraw',admin,spl.createWithdrawWithheldTokensFromMintInstruction(m,vault,authority,[],token),[0,990,0,20790,220,0,0,0,0,0,0]]
]){
 slot=await setup(label,[payer],[ix])
 const post=await snapshot()
 report('state',{label,pre,post})
 assert.deepEqual([...post.visible,...post.held,post.pool],expected)
 receipts.push({label,slot,pre,post,id:readFileSync('evidence.jsonl','utf8').trim().split('\n').map(JSON.parse).at(-2).id})
 pre=post
}
for(const r of receipts){
 let tx
 await wait(async()=>tx=await rpc('getTransaction',r.id,{encoding:'json',commitment:'finalized',maxSupportedTransactionVersion:2}))
 assert.equal(tx.slot,r.slot)
 assert.equal(tx.version,2)
 assert.equal(tx.meta.err,null)
 const extract=rows=>Object.fromEntries(rows.filter(x=>x.mint===addr(m)).map(x=>[addresses.indexOf(tx.transaction.message.accountKeys[x.accountIndex])-1,Number(x.uiTokenAmount.amount)]))
 const before=extract(tx.meta.preTokenBalances),after=extract(tx.meta.postTokenBalances)
 const change=Object.keys(before).reduce((sum,i)=>sum+after[i]-before[i],0)
 report('audit',{...r,before,after,change,fee:tx.meta.fee})
 assert.deepEqual(Object.keys(before),Object.keys(after))
 for(const i of Object.keys(before)){
  assert.equal(before[i],r.pre.visible[i])
  assert.equal(after[i],r.post.visible[i])
 }
 assert.equal(change,r.post.visible.reduce((s,n,i)=>s+n-r.pre.visible[i],0))
}
