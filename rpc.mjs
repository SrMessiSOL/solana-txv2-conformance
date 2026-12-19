import {readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {isDeepStrictEqual as eq} from 'node:util'
import {setTimeout as wait} from 'node:timers/promises'
const data=readFileSync('results/epoch-102-104.jsonl','utf8').trim().split('\n').map(JSON.parse)
const rows=data.filter(x=>x.event==='receipt'&&data.some(y=>y.event==='outcome'&&x.label===y.label))
const mint=data.find(x=>x.event==='scheduled').mint
if(rows.length!==8) throw Error('fixture')
const report={calls:[],checks:[]}
function observe(o){
 report.checks.push(o)
 console.log('OBS '+JSON.stringify(o))
 writeFileSync('rpc-report.json',JSON.stringify(report,null,2))
}
async function rpc(method,...params){
 await wait(500)
 const id=report.calls.push({method,params})
 try{
 const res=await fetch('https://edgenet.solana.com',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id,method,params}),signal:AbortSignal.timeout(6000)})
 if(!res.ok) throw Error('HTTP '+res.status)
 const {result,error}=await res.json()
 if(error) throw Error(JSON.stringify(error).slice(0,250))
 return result
 }catch(e){observe({method,id,error:e.message});return undefined}
}
const genesis=await rpc('getGenesisHash')
if(genesis!=='wnK3YuJPu95kQmNkCsSNZVphQBANPDxqXVrwBQndFWk') throw Error('cluster')
observe({genesis,first:await rpc('getFirstAvailableBlock')})
const commitment='finalized'
const history=opts=>rpc('getSignaturesForAddress',mint,{commitment,...opts})
const all=await history({limit:25})
const keys=a=>a?.map(x=>x.signature)
if(all?.length){
 for(const limit of [2,3]){
 const pages=[]
 for(let n=0;n<8&&pages.length<all.length;n++){
 const page=await history({limit,before:pages.at(-1)?.signature})
 if(!page?.length)break
 pages.push(...page)
 if(page.length<limit)break
 }
 observe({limit,total:all.length,count:pages.length,unique:new Set(keys(pages)).size,same:eq(keys(all),keys(pages)),cursor:keys(all)[0]})
 }
 const until=all[4]?.signature
 if(until)observe({until,exclusive:eq(keys(await history({limit:25,until})),keys(all.slice(0,4)))})
}else observe({history:all?.length??null})
const statuses=(await rpc('getSignatureStatuses',rows.map(x=>x.id),{searchTransactionHistory:true}))?.value
const hash=t=>typeof t?.transaction?.[0]==='string'?createHash('sha256').update(Buffer.from(t.transaction[0],'base64')).digest('hex'):null
for(const [i,r] of rows.entries()){
 const matches=x=>!!x&&x.slot===r.slot&&eq(x.err,r.err)
 const s=statuses?.[i]
 const result={label:r.label,slot:r.slot,history:matches(all?.find(x=>x.signature===r.id)),status:matches(s)&&s.confirmationStatus===commitment}
 const opts={commitment,maxSupportedTransactionVersion:2,encoding:'base64'}
 const tx=await rpc('getTransaction',r.id,opts)
 result.hash=hash(tx)===r.hash
 result.version=tx?.version
 for(const encoding of ['base64','json','jsonParsed']){
 const t=encoding==='base64'?tx:await rpc('getTransaction',r.id,{...opts,encoding})
 const m=t?.meta
 result[encoding]=[!!m&&matches({slot:t.slot,err:m.err}),m?.fee===r.fee,m?.computeUnitsConsumed===r.cu,Array.isArray(m?.logMessages)?m.logMessages.length:typeof m?.logMessages,eq(m?.logMessages,tx?.meta?.logMessages)]
 }
 const block=await rpc('getBlock',r.slot,{...opts,rewards:false,transactionDetails:'full'})
 const b=block?.transactions?.find(x=>hash(x)===r.hash)
 result.block=[!!b,Array.isArray(b?.meta?.logMessages)?b.meta.logMessages.length:typeof b?.meta?.logMessages,eq(b?.meta?.logMessages,tx?.meta?.logMessages)]
 observe(result)
}
console.log('SUMMARY',report.calls.length)
