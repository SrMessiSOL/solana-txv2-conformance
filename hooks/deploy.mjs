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
async function rpc(method,...params){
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

import {PublicKey} from '@solana/web3.js'
const pub=x=>new PublicKey(x).toBuffer()
const str=x=>new PublicKey(x).toBase58()
const info=async address=>(await rpc('getAccountInfo',str(address),{...confirmed,encoding:'base64'})).value
assert.equal(await rpc('getGenesisHash'),genesis)
async function send(name,keys,write,read,ix,code){
 const hash=pub((await rpc('getLatestBlockhash',confirmed)).value.blockhash)
 const r=build(keys,write,read,ix,hash)
 const data=r.packet.toString('base64')
 const sim=(await rpc('simulateTransaction',data,{encoding:'base64',sigVerify:true,...confirmed})).value
 if(code){
  assert.deepEqual(sim.err,{InstructionError:[0,{Custom:code}]})
  console.log('EXPECTED REJECTION',name,code)
  return
 }
 assert.equal(sim.err,null,JSON.stringify([name,sim.err,sim.logs]))
 const id=await rpc('sendTransaction',data,{encoding:'base64',preflightCommitment:'confirmed'})
 console.log('Submitted',name,id)
 let tx
 await wait(async()=>tx=await rpc('getTransaction',id,{encoding:'base64',maxSupportedTransactionVersion:2,...confirmed}))
 assert.equal(tx.meta.err,null)
 r.check(Buffer.from(tx.transaction[0],'base64'))
 console.log('RECEIPT',JSON.stringify({name,id,slot:tx.slot,size:r.packet.length,cu:tx.meta.computeUnitsConsumed}))
 return tx.meta
}
const rent=n=>rpc('getMinimumBalanceForRentExemption',n)

import {readFileSync,appendFileSync} from 'node:fs'
const elf=readFileSync('example/target/deploy/spl_transfer_hook_example.so')
assert.equal(elf.readUInt32LE(48),3)
assert(elf.length<300000)
const loader=pub('BPFLoaderUpgradeab1e11111111111111111111111')
const payer=wallet(false),buf=wallet(false),pid=wallet(false)
const pd=PublicKey.findProgramAddressSync([pid.address],new PublicKey(loader))[0].toBuffer()
const create=async(n,i)=>[3,[0,i],cat(u32(0),u64(await rent(n)),u64(n),loader)]
const funds=await rent(elf.length+45)+await rent(elf.length+37)+100000000
console.log('ELF',elf.length,'program',str(pid.address))
await rpc('requestAirdrop',str(payer.address),funds)
await wait(async()=>((await info(payer.address))?.lamports||0)>=funds)
await send('buffer',[payer,buf],[],[loader,system],[await create(elf.length+37,1),[2,[1,0],u32(0)]])
for(let offset=0;offset<elf.length;){
 const ix=[]
 for(let i=0;i<6 && offset<elf.length;i++){
  const part=elf.subarray(offset,offset+1200)
  ix.push([2,[1,0],cat(u32(1),u32(offset),u64(part.length),part)])
  offset+=part.length
 }
 await send('write '+offset,[payer],[buf.address],[loader],ix)
}
assert(Buffer.from((await info(buf.address)).data[0],'base64').subarray(37).equals(elf))
const rentId=pub('SysvarRent111111111111111111111111111111111')
const clock=pub('SysvarC1ock11111111111111111111111111111111')
await send('deploy',[payer,pid],[pd,buf.address],[system,loader,rentId,clock],[
 [4,[0,1],cat(u32(0),u64(await rent(36)),u64(36),loader)],
 [5,[0,2,1,3,6,7,4,0],cat(u32(2),u64(elf.length))]])
await sleep(1500)
const state=Buffer.from((await info(pd)).data[0],'base64')
assert.equal(state[12],1)
assert(state.subarray(13,45).equals(payer.address))
assert(state.subarray(45).equals(elf))
appendFileSync(process.env.GITHUB_ENV,'PROGRAM='+str(pid.address)+'\\n')
