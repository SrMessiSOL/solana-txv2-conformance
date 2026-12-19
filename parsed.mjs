import {readFileSync} from 'node:fs'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
import {isDeepStrictEqual as eq} from 'node:util'
async function rpc(method,...params){
 await wait(500)
 const response=await fetch('https://edgenet.solana.com',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params}),signal:AbortSignal.timeout(12000)})
 const {result,error}=await response.json()
 assert.ok(result,JSON.stringify(error))
 return result
}
const token='TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'
assert.equal(await rpc('getGenesisHash'),'wnK3YuJPu95kQmNkCsSNZVphQBANPDxqXVrwBQndFWk')
const events=['lifecycle-50544975071','controls-50545814921'].flatMap(name=>readFileSync('results/'+name+'.jsonl','utf8').trim().split('\n').map(JSON.parse))
const all=[]
for(const version of [2,'legacy',0]){
 const rows=events.filter(x=>(x.version??2)===version)
 const [mint,...accounts]=rows.find(x=>x.event==='fixture').addresses
 const audit=rows.filter(x=>x.event==='audit')
 assert.equal(audit.length,4)
 for(const [i,r] of audit.entries()){
  const expected=[[0,1],[2,3],[1,3],[4]][i]
  const tx=await rpc('getTransaction',r.id,{commitment:'finalized',encoding:'jsonParsed',maxSupportedTransactionVersion:2})
  const msg=tx.transaction.message, ix=msg.instructions[0]
  const balances=list=>list?.map(b=>[accounts.indexOf(msg.accountKeys[b.accountIndex]?.pubkey),b.mint,b.uiTokenAmount.amount]).sort()
  const check=(list,snapshot)=>eq(balances(list),expected.map(k=>[k,mint,String(snapshot.visible[k])]).sort())
  const info=ix.parsed?.info
  const row={event:'parsed',version,slot:r.slot,label:r.label,receipt:tx.slot===r.slot&&tx.version===version&&tx.meta.err===null,program:ix.programId===token,type:ix.parsed?.type??null,fields:Object.keys(info??{}),mint:info?.mint===mint,pre:check(tx.meta.preTokenBalances,r.pre),post:check(tx.meta.postTokenBalances,r.post),firstSignatureIsLookupId:tx.transaction.signatures[0]===r.id}
  console.log(JSON.stringify(row))
  all.push(row)
 }
}
assert.ok(all.every(r=>r.receipt&&r.program&&r.pre&&r.post))
