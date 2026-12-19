// stdin: a shuffled array of unique strings only. No file, ordering, slot or version hints.
import bs58 from 'bs58'
import {getSignatureFromTransaction,getTransactionDecoder} from '@solana/kit'
import assert from 'node:assert/strict'
import {setTimeout as wait} from 'node:timers/promises'
import {createHash} from 'node:crypto'
let input=''
for await (const part of process.stdin) input+=part
const keys=JSON.parse(input)
assert.ok(keys.length<=128 && keys.every(k=>typeof k==='string'))
const digest=k=>createHash('sha256').update(k).digest('hex')
function classify(key){
 if(/^[0-9a-f]{64}$/.test(key))return ['hex',key]
 const bytes=Buffer.from(bs58.decode(key))
 if(bytes.length===64){
  if(bytes.subarray(32).equals(Buffer.alloc(32,255)))return ['index',bytes.subarray(0,32).toString('hex')]
  return ['base58_64',key]
 }
 if(bytes.length===65&&bytes[0]===0)return ['typedEd',null]
 if(bytes.length===3734&&bytes[0]===1)return ['typedML',null]
 return ['unknown',null]
}
const rows=keys.map(key=>{const [type,candidate]=classify(key);return {key,type,candidate}})
let reads=0
async function rpc(method,...params){
 await wait(550)
 reads++
 const res=await fetch('https://edgenet.solana.com',{method:'POST',redirect:'error',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:reads,method,params}),signal:AbortSignal.timeout(12000)})
 assert.ok(res.ok,String(res.status))
 const {result,error}=await res.json()
 if(error)throw Error(JSON.stringify(error))
 return result
}
assert.equal(await rpc('getGenesisHash'),'wnK3YuJPu95kQmNkCsSNZVphQBANPDxqXVrwBQndFWk')
const found=new Map()
function bind(key,id){
 if(!found.has(key))found.set(key,new Set())
 found.get(key).add(id)
}
const decoder=getTransactionDecoder()
const wires=[]
for(const id of new Set(rows.map(r=>r.candidate).filter(Boolean))){
 const t=await rpc('getTransaction',id,{encoding:'base64',commitment:'finalized',maxSupportedTransactionVersion:2})
 if(!t)continue
 const wire=Buffer.from(t.transaction[0],'base64')
 const tx=decoder.decode(wire)
 const actual=getSignatureFromTransaction(tx)
 assert.equal(actual,id)
 bind(actual,actual)
 if(t.version===2){
  const message=Buffer.from(tx.messageBytes)
  assert.ok(wire.subarray(0,message.length).equals(message))
  // Only derive the typed entry for single-signer transactions.
  if(Object.keys(tx.signatures).length===1){
   const entry=bs58.encode(wire.subarray(message.length))
   const scheme=classify(entry)[0]
   if(scheme.startsWith('typed'))bind(entry,actual)
   // The JSON first signature may omit the Ed25519 scheme byte.
   if(scheme==='typedEd')bind(bs58.encode(wire.subarray(message.length+1)),actual)
  }
  bind(bs58.encode(Buffer.concat([Buffer.from(actual,'hex'),Buffer.alloc(32,255)])),actual)
 }
 wires.push({id,slot:t.slot,version:t.version,sha256:digest(wire)})
}
const results=rows.map(({key,type,candidate})=>{
 const ids=[...(found.get(key)??[])]
 return {keyHash:digest(key),type,candidate,resolved:ids.length===1?ids[0]:null,ambiguous:ids.length>1}
})
console.log(JSON.stringify({reads,wires,results}))
