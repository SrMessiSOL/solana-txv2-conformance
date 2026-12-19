import {DatabaseSync} from 'node:sqlite'
import {readFileSync,writeFileSync,existsSync} from 'node:fs'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
const read=name=>readFileSync('results/'+name+'.jsonl','utf8').trim().split('\n').map(JSON.parse)
const epoch=read('epoch-102-104')
const rows=[...epoch.filter(r=>r.event==='receipt'&&epoch.some(x=>x.event==='outcome'&&x.slot===r.slot)),...['lifecycle-50544975071','controls-50545814921','batch-50549230493'].flatMap(read).filter(x=>x.event==='audit')]
assert.equal(new Set(rows.map(r=>r.id)).size,30)
const path='replay-input.json'
if(!existsSync(path)){
 const bs58=(await import('bs58')).default
 async function rpc(method,...params){
  await wait(650)
  const res=await fetch('https://edgenet.solana.com',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params}),signal:AbortSignal.timeout(12000)})
  const {result,error}=await res.json()
  assert.ok(result,JSON.stringify(error))
  return result
 }
 assert.equal(await rpc('getGenesisHash'),'wnK3YuJPu95kQmNkCsSNZVphQBANPDxqXVrwBQndFWk')
 const input=[]
 const opts={commitment:'finalized',maxSupportedTransactionVersion:2}
 for(const {slot,id,version=2} of rows){
  const tx=await rpc('getTransaction',id,{...opts,encoding:'json'})
  assert.equal(tx.slot,slot)
  assert.equal(tx.version,version)
  const block=await rpc('getBlock',slot,{...opts,transactionDetails:'signatures',rewards:false})
  const first=tx.transaction.signatures[0]
  const padded=version===2?bs58.encode(Buffer.concat([Buffer.from(id,'hex'),Buffer.alloc(32,255)])):id
  const matches=block.signatures.filter(s=>[first,id,padded].includes(s))
  assert.equal(matches.length,1,'block representation unrecognized at '+slot)
  const item={slot,id,version,first,blockKey:matches[0],failed:tx.meta.err!==null}
  input.push(item)
  console.log('INPUT '+JSON.stringify(item))
 }
 writeFileSync(path,JSON.stringify(input))
}
const input=JSON.parse(readFileSync(path))
assert.equal(input.length,30)
const alias=new Map(),events=[]
for(const {id,first,blockKey,slot,version,failed} of input){
 assert.ok(rows.some(r=>r.slot===slot&&r.id===id&&(r.version??2)===version))
 for(const key of [id,first,blockKey]){
  if(alias.has(key))assert.equal(alias.get(key),id)
  alias.set(key,id)
  events.push({key,id,version,failed})
 }
}
assert.equal(new Set(input.map(r=>r.id)).size,30)
for(const version of ['legacy',0,2]){
 const group=events.filter(e=>e.version===version)
 console.log('STATS '+JSON.stringify({version,transactions:group.length/3,keys:new Set(group.map(e=>e.key)).size}))
}
assert.ok(!existsSync('replay.db'),'Use a fresh directory')
let seed=42,attempts=0,reopens=0,rollbacks=0
const random=()=>seed=(Math.imul(seed,1664525)+1013904223)>>>0
for(let cycle=0;cycle<120;cycle++){
 const db=new DatabaseSync('replay.db')
 if(cycle)reopens++
 db.exec('CREATE TABLE IF NOT EXISTS seen (id TEXT PRIMARY KEY, failed INTEGER NOT NULL)')
 const insert=db.prepare('INSERT OR IGNORE INTO seen VALUES (?,?)')
 db.exec('BEGIN')
 for(let round=0;round<100;round++){
  for(let i=events.length-1;i>0;i--){
   const j=random()%(i+1)
   ;[events[i],events[j]]=[events[j],events[i]]
  }
  for(const e of events){insert.run(alias.get(e.key),Number(e.failed));attempts++}
 }
 if(cycle%10===0){db.exec('ROLLBACK');rollbacks++}else db.exec('COMMIT')
 const actual=db.prepare('SELECT id,failed FROM seen').all().map(r=>[r.id,r.failed]).sort()
 assert.deepEqual(actual,cycle===0?[]:input.map(r=>[r.id,Number(r.failed)]).sort())
 db.close()
}
console.log('STATS '+JSON.stringify({attempts,reopens,rollbacks,rawKeys:alias.size,verifiedIds:input.length,failed:input.filter(r=>r.failed).length}))
