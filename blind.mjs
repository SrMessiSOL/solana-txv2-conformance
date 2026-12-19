import {readFileSync,writeFileSync} from 'node:fs'
import {createHash,randomInt} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import assert from 'node:assert/strict'
const read=()=>JSON.parse(readFileSync('replay-input.json'))
const keys=[...new Set(read().flatMap(x=>[x.id,x.first,x.blockKey]))]
for(let i=keys.length-1;i>0;i--){
 const j=randomInt(i+1)
 ;[keys[i],keys[j]]=[keys[j],keys[i]]
}
const report=JSON.parse(execFileSync(process.execPath,['--permission','--allow-fs-read='+process.cwd()+'/reader','resolve.mjs'],{cwd:'reader',input:JSON.stringify(keys),encoding:'utf8'}))
const gold=new Map()
for(const {id,first,blockKey} of read())for(const key of [id,first,blockKey]){
 const hash=createHash('sha256').update(key).digest('hex')
 assert.ok(!gold.has(hash)||gold.get(hash)===id)
 gold.set(hash,id)
}
const counts={}
for(const r of report.results){
 const c=counts[r.type]??={total:0,direct:0,correct:0,wrong:0,pending:0}
 c.total++
 const id=gold.get(r.keyHash)
 assert.ok(id)
 if(r.candidate===id)c.direct++
 if(!r.resolved)c.pending++
 else if(r.resolved===id)c.correct++
 else c.wrong++
}
const summary={reads:report.reads,distinct:new Set(report.results.map(x=>x.resolved).filter(Boolean)).size,counts}
console.log('CASE '+JSON.stringify(summary))
writeFileSync('resolution.json',JSON.stringify({summary,...report},null,2))
assert.equal(new Set(report.results.map(x=>x.keyHash)).size,gold.size)
assert.ok(report.results.every(r=>r.resolved===gold.get(r.keyHash)))
