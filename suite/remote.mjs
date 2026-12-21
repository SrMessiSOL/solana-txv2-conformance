import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {readFileSync,writeFileSync,mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';
import {isDeepStrictEqual as same} from 'node:util';

const agave='http://127.0.0.1:18899', edge='https://edgenet.solana.com';
const log=readFileSync('history.log','utf8').split(/\r?\n/);
const ref=JSON.parse(log.find(l=>l.startsWith('REFERENCE ')).slice(10));
const account=log.find(l=>l.startsWith('TABLE ')).trim().split(' ').at(-1);
const receipt=readFileSync('results/epoch-102-104.jsonl','utf8').trim().split('\n').map(JSON.parse).find(e=>e.event==='receipt'&&e.slot===920058);
const cfg={commitment:'finalized'}, txcfg={...cfg,maxSupportedTransactionVersion:2,encoding:'json'};
let id=0,publicReads=0;
async function post(url,body){
  for(const q of [body].flat()){
    assert.match(q.method,/^get[A-Z]/);
    if(url===edge){assert.ok(++publicReads<=110);await sleep(300)}
  }
  const r=await fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(12000)});
  if(!r.ok)throw Error('HTTP '+r.status);
  return r.json();
}
async function rpc(url,method,...params){
  const a=await post(url,{jsonrpc:'2.0',id:++id,method,params});
  if(a.error)throw Object.assign(new Error(a.error.message),{code:a.error.code});
  return a.result;
}
const results=[];
async function compare(source,url,port){
  let address=account;
  if(url===edge){
    const t=await rpc(url,'getTransaction',receipt.id,txcfg);
    assert.equal(t.slot,receipt.slot);
    address=t.transaction.message.accountKeys[0];
  }else while(await rpc(url,'getSlot',cfg)<=ref[0].slot+1)await sleep(300);
  const method='getSignaturesForAddress';
  const base=await rpc(url,method,address,{...cfg,limit:50});
  const ids=base.map(x=>x.signature);
  if(url===agave)assert.deepEqual(ids,ref.map(r=>r.id));
  else assert.ok(ids.includes(receipt.id));
  const trace=[];
  const proxy=createServer(async(req,res)=>{
    try{
      let raw='';for await(const chunk of req)raw+=chunk;
      const q=JSON.parse(raw);
      for(const item of [q].flat())trace.push(item.method);
      const out=await post(url,q);
      res.setHeader('content-type','application/json');res.end(JSON.stringify(out));
    }catch(e){console.log('RELAY',e.message.slice(0,110));res.writeHead(502);res.end()}
  });
  proxy.listen(0,'127.0.0.1');await once(proxy,'listening');
  const local='http://127.0.0.1:'+port;
  const child=spawn(resolve('surfpool'),['start','--no-studio','--no-deploy','--no-tui','--port',String(port),'--ws-port',String(port+1),'--rpc-url','http://127.0.0.1:'+proxy.address().port],{cwd:mkdtempSync(join(tmpdir(),'surf-')),stdio:['ignore','pipe','pipe']});
  let tail='';
  for(const stream of [child.stdout,child.stderr])stream.on('data',b=>tail=(tail+b).slice(-1300));
  try{
    for(let i=0;i<90;i++){
      if(child.exitCode!==null)throw Error('startup '+child.exitCode);
      try{await rpc(local,'getVersion');break}catch{await sleep(500)}
    }
    console.log('FORK',source,await rpc(local,'getSlot'),base.length,trace.slice(0,9));
    async function check(kind,version,key,m,params,map){
      const query=async target=>{
        try{return map(await rpc(target,m,...params))}
        catch(e){if(!Number.isInteger(e.code))throw e;return {code:e.code,message:e.message.slice(0,130)}}
      };
      const direct=await query(url);
      const start=trace.length;
      const fork=await query(local);
      const forwarded=trace.slice(start).filter(x=>[method,'getTransaction','getSignatureStatuses'].includes(x));
      const row={source,kind,version,key,direct,fork,forwarded,equal:same(direct,fork)};
      results.push(row);
      console.log('CHECK',source,kind,version,row.equal,forwarded.join(','),JSON.stringify(fork).slice(0,72));
      assert.ok(!direct?.code);
    }
    const page=a=>a.map(x=>[x.signature,x.slot,x.err]);
    await check('history','Mixed','',method,[address,{...cfg,limit:50}],page);
    let cases=url===agave?['legacy',0,2].map(v=>[v==='legacy'?'Legacy':'v'+v,ref.find((r,i)=>i>0&&i<38&&r.version===v).id]):[['Legacy',ids.find(x=>x.length>64)],['v2',receipt.id]];
    for(const [version,key] of cases){
      assert.ok(key);
      for(const bound of ['before','until'])await check(bound,version,key,method,[address,{...cfg,limit:5,[bound]:key}],page);
      await check('read',version,key,'getTransaction',[key,txcfg],t=>t?[t.slot,t.meta.err,t.version]:null);
      await check('status',version,key,'getSignatureStatuses',[[key],{searchTransactionHistory:true}],t=>t.value.map(s=>s?[s.slot,s.err]:null));
    }
    await check('batch','Mixed','', 'getSignatureStatuses',[cases.map(x=>x[1]),{searchTransactionHistory:true}],t=>t.value.map(s=>s?[s.slot,s.err]:null));
  }catch(e){console.log('TAIL',tail);throw e}
  finally{
    if(child.exitCode===null){child.kill();await Promise.race([once(child,'exit'),sleep(2000)]);}
    proxy.close();proxy.closeAllConnections();
    writeFileSync('remote.json',JSON.stringify(results,null,2));
  }
}
for(const [name,url,port] of [['Agave',agave,8899],['Edgenet',edge,9899]])await compare(name,url,port);
for(const row of results)console.log('DATA',JSON.stringify(row));
console.log('PASS remote',results.length,publicReads);
