import {Keypair,TransactionMessage,VersionedTransaction} from '@solana/web3.js'
import assert from 'node:assert/strict'
const local=process.argv[2]==='local'
const wallet=()=>{const signer=Keypair.generate();return {signer,address:signer.publicKey.toBuffer()}}
const genesis='wnK3YuJPu95kQmNkCsSNZVphQBANPDxqXVrwBQndFWk'
const reference=(await import('node:fs')).readFileSync('results/lifecycle-50544975071.jsonl','utf8').trim().split('\n').map(JSON.parse).filter(x=>x.event==='audit')
let version
async function call(method,...params){
  const response=await fetch(local?'http://127.0.0.1:8899':'https://edgenet.solana.com',{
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

const sleep=ms=>new Promise(r=>setTimeout(r,ms))
const confirmed={commitment:'confirmed'}
import {PublicKey, SystemProgram, } from '@solana/web3.js'
import * as spl from '@solana/spl-token'
import {appendFileSync,readFileSync,writeFileSync} from 'node:fs'
const token=spl.TOKEN_2022_PROGRAM_ID
const pk=x=>new PublicKey(x)
const addr=x=>pk(x).toBase58()
const report=(event,fields)=>{
 const line=JSON.stringify({event,version,local,time:new Date().toISOString(),...fields})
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

function encode(keys,instructions,blockhash){
 const msg=new TransactionMessage({payerKey:keys[0].signer.publicKey,recentBlockhash:blockhash,instructions})
 const tx=new VersionedTransaction(version===0?msg.compileToV0Message():msg.compileToLegacyMessage())
 tx.sign(keys.map(k=>k.signer))
 return Buffer.from(tx.serialize()).toString('base64')
}
async function setup(label,keys,ix){
 const data=encode(keys,ix,(await rpc('getLatestBlockhash',confirmed)).value.blockhash)
 const id=await rpc('sendTransaction',data,{encoding:'base64',preflightCommitment:'confirmed',maxRetries:2})
 report('submitted',{label,id})
 let tx
 await wait(async()=>tx=await rpc('getTransaction',id,{...config,maxSupportedTransactionVersion:2}))
 assert.equal(tx.transaction[0],data)
 assert.equal(tx.meta.err,null)
 report('receipt',{label,id,slot:tx.slot,fee:tx.meta.fee})
 return tx.slot
}
const create=async(p,k,n,programId)=>SystemProgram.createAccount({fromPubkey:pk(p.address),newAccountPubkey:pk(k.address),space:n,lamports:await rent(n),programId})


const chain=await rpc('getGenesisHash')
if(!local)assert.equal(chain,genesis)
report('cluster',{chain})
for(version of ['legacy',0]){
 if(!local){
  const k=wallet(),key=pk(k.address)
  const data=encode([k],[SystemProgram.transfer({fromPubkey:key,toPubkey:key,lamports:0})],(await rpc('getLatestBlockhash',confirmed)).value.blockhash)
  try{
   const probe=await call('simulateTransaction',data,{...config,sigVerify:true})
   report('probe',{err:probe.value.err})
  }catch(e){report('probeError',{reason:e.message.slice(0,200)});continue}
 }
const admin=wallet(false),mint=wallet(false),authority=pk(admin.address),m=pk(mint.address)
const actors=[admin,wallet(false)]
for(const k of actors){
 await rpc('requestAirdrop',addr(k.address),20000000)
 await wait(async()=>await balance(k.address)>=20000000)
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
 ['Ed25519-B',actors[1],spl.createTransferCheckedInstruction(c,m,d,pk(actors[1].address),21000n,0,[],token),[0,990,0,20790,0,0,10,0,210,0,0]],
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
 assert.equal(tx.version,version)
 assert.equal(tx.meta.err,null)
 const extract=rows=>Object.fromEntries(rows.filter(x=>x.mint===addr(m)).map(x=>[addresses.indexOf(tx.transaction.message.accountKeys[x.accountIndex])-1,Number(x.uiTokenAmount.amount)]))
 const before=extract(tx.meta.preTokenBalances),after=extract(tx.meta.postTokenBalances)
 const change=Object.keys(before).reduce((sum,i)=>sum+after[i]-before[i],0)
 const ref=reference[receipts.indexOf(r)]
 assert.deepEqual([before,after,change],[ref.before,ref.after,ref.change])
 for(const part of ['visible','held','pool'])assert.deepEqual(r.post[part],ref.post[part])
 report('audit',{...r,before,after,change,fee:tx.meta.fee})
 assert.deepEqual(Object.keys(before),Object.keys(after))
 for(const i of Object.keys(before)){
  assert.equal(before[i],r.pre.visible[i])
  assert.equal(after[i],r.post.visible[i])
 }
 assert.equal(change,r.post.visible.reduce((s,n,i)=>s+n-r.pre.visible[i],0))
}

}
