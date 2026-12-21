import {readFileSync,copyFileSync,mkdirSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const lines = p => readFileSync(p,'utf8').trim().split(/\r?\n/);
const mix=[],retry=[],epoch=[],outcomes=new Map();
const version = v => ({legacy:'Legacy',0:'v0',2:'TxV2'})[v];
for(const line of lines('suite/evidence/mix.log')){
  const [type,slot,n,errors,hash,ids]=line.split(' ');
  if(type==='OUTCOMES') outcomes.set(slot,JSON.parse(n));
  if(type==='MIXED') JSON.parse(ids).forEach((id,i)=>{
    const [v,result]=outcomes.get(slot)[i].split('-');
    mix.push({slot,index:i+1,id,version:version(v),result,errors:+errors,hash});
  });
}
const recovery=lines('suite/evidence/retry.log');
for(let i=0;i<12;i+=2){
  const [,v,failed,,id]=recovery[i].split(' ');
  const slot=recovery[i+1].split(' ')[3];
  retry.push({slot,id,version:version(v),result:failed==='true'?'failed':'ok'});
}
const events=lines('results/epoch-102-104.jsonl').map(l=>JSON.parse(l));
for(const e of events.filter(e=>e.event==='outcome')){
  const receipt=events.find(r=>r.event==='receipt'&&r.label===e.label);
  const [version,mode]=e.label.split(' ');
  epoch.push({slot:String(e.slot),id:receipt.id,version,mode,result:receipt.err?'failed':'ok',
    debit:e.deltas[0],credit:e.deltas[1],withheld:e.deltas[2],cu:receipt.cu,bytes:e.bytes});
}
for(const [rows,n] of [[mix,129],[retry,6],[epoch,8]]){
  assert.equal(rows.length,n);
  assert.equal(new Set(rows.map(r=>r.id)).size,n);
  for(const r of rows) assert.ok(r.version && /^[a-zA-Z0-9]+$/.test(r.id) && /^\d+$/.test(r.slot));
}
mkdirSync('_site',{recursive:true});
for(const file of ['index.html','style.css','app.js']) copyFileSync('dashboard/'+file,'_site/'+file);
writeFileSync('_site/data.json',JSON.stringify({mix,retry,epoch}));
