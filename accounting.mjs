import {readFileSync,writeFileSync} from 'node:fs'
import {isDeepStrictEqual as eq} from 'node:util'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
const events=readFileSync('results/epoch-102-104.jsonl','utf8').trim().split('\n').map(JSON.parse)
const outcomes=events.filter(x=>x.event==='outcome')
const mint=events.find(x=>x.event==='scheduled').mint
assert.equal(outcomes.length,8)
let id=0
async function rpc(method,...params){
 await wait(500)
 const res=await fetch('https://edgenet.solana.com',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',method,params,id:++id}),signal:AbortSignal.timeout(12000)})
 assert.ok(res.ok,String(res.status))
 const data=await res.json()
 assert.ok(data.result,JSON.stringify(data.error))
 return data.result
}
const genesis=await rpc('getGenesisHash')
assert.equal(genesis,'wnK3YuJPu95kQmNkCsSNZVphQBANPDxqXVrwBQndFWk')
const rows=[]
for(const {label,pre,post,slot} of outcomes){
 const r=events.find(x=>x.event==='receipt'&&x.label===label)
 const tx=await rpc('getTransaction',r.id,{encoding:'json',commitment:'finalized',maxSupportedTransactionVersion:2})
 const m=tx.meta,msg=tx.transaction.message,ix=msg.instructions[1]
 const keys=msg.accountKeys
 const [src,token,dst]=ix.accounts
 const balances=[m.preTokenBalances,m.postTokenBalances]
 const amounts=balances.map(list=>[src,dst].map(index=>list?.find(b=>b.accountIndex===index&&b.mint===mint)?.uiTokenAmount.amount??null))
 const available=amounts.flat().every(a=>a!==null)
 const debit=available?Number(BigInt(amounts[0][0])-BigInt(amounts[1][0])):null
 const credit=available?Number(BigInt(amounts[1][1])-BigInt(amounts[0][1])):null
 const residual=available?debit-credit:null
 const snapshots=[pre.from-post.from,post.to-pre.to,post.withheld-pre.withheld]
 const payerCost=m.preBalances[0]-m.postBalances[0]
 const checks={
 receipt:tx.version===2&&tx.slot===slot&&slot===r.slot&&eq(m.err,r.err)&&keys[token]===mint,
 fee:payerCost===m.fee&&m.fee===r.fee&&pre.lamports===m.preBalances[0]&&post.lamports===m.postBalances[0],
 tokens:available?eq(amounts,[[pre.from,pre.to],[post.from,post.to]].map(pair=>pair.map(String))):null,
 withheld:available?residual===snapshots[2]:null,
 nonceSnapshot:pre.nonce!==post.nonce&&pre.slot<=slot&&post.slot>=slot
 }
 const row={label,id:r.id,slot,error:m.err,fee:m.fee,payerCost,tokenRows:balances.map(a=>a?.length??null),amounts,debit,credit,residual,snapshots,checks}
 rows.push(row)
 console.log('ROW '+JSON.stringify(row))
 writeFileSync('accounting.json',JSON.stringify({genesis,mint,rows},null,2))
}
assert.equal(new Set(rows.map(x=>x.id)).size,8)
assert.ok(rows.every(x=>Object.values(x.checks).every(v=>v===true)),'Incomplete or inconsistent metadata, inspect report')
