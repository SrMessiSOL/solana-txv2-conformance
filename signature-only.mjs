import {readFileSync} from 'node:fs'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
import {randomInt} from 'node:crypto'
const rows=JSON.parse(readFileSync('replay-input.json')).filter(r=>r.first.length<=88)
assert.equal(rows.length,15)
const keys=rows.map(r=>r.first)
assert.equal(new Set(keys).size,15)
for(let i=keys.length-1;i>0;i--){
 const j=randomInt(i+1)
 ;[keys[i],keys[j]]=[keys[j],keys[i]]
}
let calls=0
async function rpc(method,...params){
 await wait(600)
 const res=await fetch('https://edgenet.solana.com',{method:'POST',redirect:'error',signal:AbortSignal.timeout(12000),headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:++calls,method,params})})
 assert.ok(res.ok,String(res.status))
 const data=await res.json()
 if(data.error)throw Error(JSON.stringify(data.error))
 assert.ok('result' in data)
 return data.result
}
assert.equal(await rpc('getGenesisHash'),'wnK3YuJPu95kQmNkCsSNZVphQBANPDxqXVrwBQndFWk')
async function lookup(key){
 const t=await rpc('getTransaction',key,{encoding:'json',commitment:'finalized',maxSupportedTransactionVersion:2})
 const {value:[status]}=await rpc('getSignatureStatuses',[key],{searchTransactionHistory:true})
 return {tx:t===null?null:{slot:t.slot,version:t.version,first:t.transaction.signatures[0],failed:t.meta.err!==null},status:status===null?null:{slot:status.slot,failed:status.err!==null,commitment:status.confirmationStatus}}
}
const blind=new Map()
for(const key of keys)blind.set(key,await lookup(key))
function score(r,{tx,status}){
 return {transaction:tx===null?'null':tx.slot===r.slot&&tx.version===r.version&&tx.first===r.first&&tx.failed===r.failed?'match':'mismatch',status:status===null?'null':status.slot===r.slot&&status.failed===r.failed&&status.commitment==='finalized'?'match':'mismatch'}
}
for(const r of rows){
 const {slot,version,first,id,failed}=r
 const result={slot,version,first,id,failed,signatureOnly:score(r,blind.get(first))}
 if(version===2)result.byId=score(r,await lookup(id))
 console.log('CASE '+JSON.stringify(result))
}
console.log('READS',calls)