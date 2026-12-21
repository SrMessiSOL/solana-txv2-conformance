import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {getCompiledTransactionMessageDecoder,getCompiledTransactionMessageEncoder} from './codecs/message';
import {decompileTransactionConfig} from './decompile/v1/config';
import * as base from './compile/v1/base';
import * as head from './compile/v1/config';
async function main(){
const rows=readFileSync('../results/epoch-102-104.jsonl','utf8').trim().split('\n').map(l=>JSON.parse(l)).filter(x=>x.event==='receipt');
for(const r of rows){
 await new Promise(res=>setTimeout(res,450));
 const response=await fetch('https://edgenet.solana.com',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'getTransaction',params:[r.id,{encoding:'base64',maxSupportedTransactionVersion:2,commitment:'finalized'}]})});
 const {result,error}=await response.json();
 assert.equal(result?.slot,r.slot,JSON.stringify(error)||r.label);
 const wire=Buffer.from(result.transaction[0],'base64');
 const [m,end]=getCompiledTransactionMessageDecoder().read(new Uint8Array(wire),0);
 assert.equal(m.version,2);
 const encode=(x:any)=>Buffer.from(getCompiledTransactionMessageEncoder().encode(x));
 const original=wire.subarray(0,end);
 assert.deepEqual(encode(m),original);
 const compare=(msg:any)=>{
 const cfg=decompileTransactionConfig(msg.configMask,msg.configValues);
 const rebuild=(impl:any)=>encode({...msg,configMask:impl.getTransactionConfigMask(cfg),configValues:impl.getTransactionConfigValues(cfg)});
 assert.deepEqual(rebuild(base),encode(msg));
 const delta=encode(msg).length-rebuild(head).length;
 if(cfg.priorityFeeLamports===0n)assert.equal(delta,8);else assert.deepEqual(rebuild(head),encode(msg));
 return delta;
 };
 const delta=compare(m);
 for(const fee of [undefined,0n,1n]){
 const cfg={...decompileTransactionConfig(m.configMask,m.configValues),priorityFeeLamports:fee};
 compare({...m,configMask:base.getTransactionConfigMask(cfg),configValues:base.getTransactionConfigValues(cfg)});
 }
 console.log('RECEIPT',r.label,r.slot,wire.length,m.configMask,delta);
}
console.log('PASS',rows.length,'observed',rows.length*3,'synthetic controls');
}
main().catch(e=>{console.error(e);process.exitCode=1});
