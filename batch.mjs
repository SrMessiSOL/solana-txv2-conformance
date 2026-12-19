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
 return tx
}
const create=async(p,k,n,programId)=>SystemProgram.createAccount({fromPubkey:pk(p.address),newAccountPubkey:pk(k.address),space:n,lamports:await rent(n),programId})

assert.equal(await rpc('getGenesisHash'),genesis)

const admin=wallet(false),actor=wallet(true,PublicKey)
const authority=pk(admin.address),owner=pk(actor.address)
for(const k of [admin,actor]){
 await rpc('requestAirdrop',addr(k.address),50000000)
 await wait(async()=>await balance(k.address)>=50000000)
}
const mintLen=spl.getMintLen([spl.ExtensionType.TransferFeeConfig])
const len=spl.getAccountLen([spl.ExtensionType.TransferFeeAmount])
const amounts=[1,101,1000]
const results=[]
for(const [bps,cap] of [[100,5],[200,4]]){
 const mint=wallet(false),src=wallet(false),dst=wallet(false)
 const [m,a,b]=[mint,src,dst].map(k=>pk(k.address))
 const addresses=[m,a,b].map(addr)
 await setup(bps+' mint',[admin,mint],[
  await create(admin,mint,mintLen,token),
  spl.createInitializeTransferFeeConfigInstruction(m,authority,authority,bps,BigInt(cap),token),
  spl.createInitializeMint2Instruction(m,0,authority,null,token)])
 const start=await setup(bps+' accounts',[admin,src,dst],[
  await create(admin,src,len,token),spl.createInitializeAccount3Instruction(a,m,owner,token),
  await create(admin,dst,len,token),spl.createInitializeAccount3Instruction(b,m,owner,token),
  spl.createMintToInstruction(m,a,authority,10000n,[],token)])
 async function snap(minContextSlot){
  const {context,value}=await rpc('getMultipleAccounts',addresses,{...config,minContextSlot})
  const cfg=spl.getTransferFeeConfig(spl.unpackMint(m,decode(value[0]),token))
  for(const f of [cfg.olderTransferFee,cfg.newerTransferFee]){
   assert.equal(f.transferFeeBasisPoints,bps)
   assert.equal(Number(f.maximumFee),cap)
  }
  const x=spl.unpackAccount(a,decode(value[1]),token),y=spl.unpackAccount(b,decode(value[2]),token)
  const balances=[Number(x.amount),Number(y.amount),Number(spl.getTransferFeeAmount(y).withheldAmount)]
  assert.equal(balances.reduce((x,y)=>x+y),10000)
  return {slot:context.slot,balances}
 }
 let pre=await snap(start.slot)
 const controls=[]
 for(const [label,values] of [...amounts.map(x=>['single'+x,[x]]),['batch',amounts],['merged',[1102]]]){
  const slot=(await setup(bps+' '+label,[actor],values.map(n=>spl.createTransferCheckedInstruction(a,m,b,owner,BigInt(n),0,[],token)))).slot
  const id=JSON.parse(readFileSync('evidence.jsonl','utf8').trim().split('\n').at(-1)).id
  const post=await snap(slot)
  const [debit,credit,held]=post.balances.map((x,i)=>(i?1:-1)*(x-pre.balances[i]))
  const expected=values.map(n=>Math.min(cap,Math.ceil(n*bps/10000)))
  assert.equal(held,expected.reduce((x,y)=>x+y))
  assert.equal(debit,values.reduce((x,y)=>x+y))
  assert.equal(debit,credit+held)
  if(label.startsWith('single'))controls.push(held)
  if(label==='batch')assert.deepEqual(expected,controls)
  const row={label,bps,cap,addresses,id,slot,values,pre,post,debit,credit,held}
  report('observed',row)
  results.push(row)
  pre=post
 }
}
for(const row of results){
 let tx
 await wait(async()=>tx=await rpc('getTransaction',row.id,{encoding:'jsonParsed',commitment:'finalized',maxSupportedTransactionVersion:2}))
 assert.equal(tx.slot,row.slot)
 assert.equal(tx.version,2)
 assert.equal(tx.meta.err,null)
 const msg=tx.transaction.message
 const fields=msg.instructions.map(ix=>Object.keys(ix.parsed.info))
 const amounts=msg.instructions.map(({parsed:{type,info}})=>{
  assert.equal(type,'transferChecked')
  assert.deepEqual([info.mint,info.source,info.destination],row.addresses)
  return Number(info.tokenAmount.amount)
 })
 assert.deepEqual(amounts,row.values)
 for(const [key,snapshot] of [['preTokenBalances',row.pre],['postTokenBalances',row.post]]){
  const amounts=row.addresses.slice(1).map(address=>Number(tx.meta[key].find(x=>x.mint===row.addresses[0]&&msg.accountKeys[x.accountIndex].pubkey===address).uiTokenAmount.amount))
  assert.deepEqual(amounts,snapshot.balances.slice(0,2))
 }
 report('audit',{...row,fields,fee:tx.meta.fee})
}
