// Read-only cross-check against archived Edgenet receipts.
import {PublicKey} from '@solana/web3.js'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
const rows=readFileSync('evidence.jsonl','utf8').trim().split('\n').map(JSON.parse)
const program=new PublicKey(rows[0].hook)
async function rpc(method,...params){
 const response=await fetch('https://edgenet.solana.com',{method:'POST',redirect:'error',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})})
 const {result,error}=await response.json()
 if(error)throw Error(JSON.stringify(error))
 return result
}
assert.equal(await rpc('getGenesisHash'),'wnK3YuJPu95kQmNkCsSNZVphQBANPDxqXVrwBQndFWk')
for(const o of rows.filter(x=>x.event==='observation')){
 const r=rows.find(x=>x.event==='receipt'&&x.slot===o.slotTx)
 let tx
 for(let i=0;i<30;i++){
 tx=await rpc('getTransaction',r.id,{encoding:'base64',maxSupportedTransactionVersion:2,commitment:'finalized'})
 if(tx)break
 await new Promise(resolve=>setTimeout(resolve,1000))
 }
 assert(tx && tx.meta.err===null)
 const wire=Buffer.from(tx.transaction[0],'base64')
 assert.equal(createHash('sha256').update(wire).digest('hex'),r.hash)
 assert.equal(wire[0],130)
 assert.equal(wire[1],1)
 const owner=new PublicKey(wire.subarray(42,74))
 const [address,bump]=PublicKey.findProgramAddressSync([owner.toBuffer()],program)
 assert.equal(256-bump,o.attempts)
 assert.equal(address.toBase58(),o.resolved)
 assert.equal(tx.meta.computeUnitsConsumed,r.cu)
 console.log('CHECK',JSON.stringify({id:r.id,label:r.label,slot:tx.slot,owner:owner.toBase58(),bump,attempts:256-bump,cu:r.cu,finalized:true}))
}
