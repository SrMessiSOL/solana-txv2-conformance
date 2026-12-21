'use strict';
const $ = id => document.getElementById(id);
const repo = 'https://github.com/SrMessiSOL/solana-txv2-conformance';
const views = {
 remote:{"title":"Can Surfpool reuse TxV2 history cursors?","run":50738589023,"metrics":[[24,"Cases per build"],["14/24","Original matches"],["18/24","Patched matches"],["4/4","TxV2 cursors fixed"]],"note":"The patch restored before and until on both sources. The other 20 results stayed the same, including six unresolved transaction and status queries.","method":"Both builds use Surfpool 5064a40. Each source supplied one TxV2 cursor. History compares ordered IDs, slots and errors. Transaction reads compare slot, error and version. Status compares slot and error per item. Forwarded reads count history, transaction and status calls seen by the relay. CSV includes normalized responses."},
 surfpool:{title:'Agave vs Surfpool',run:50733427918,metrics:[[8,'Matched transfers'],['8/8','Agave confirmed'],['4/8','Surfpool confirmed'],[4,'TxV2 comparisons']],note:'Choose a transfer to inspect both nodes. Each pair uses the same signer, recipient and amount. All funds are local test balances.',method:'Agave 5.0.0-alpha.2 (6f54b247) and Surfpool 1.11.0 offline. Shared simulation uses the same bytes with recent blockhash replacement. Signed simulation and submission use fresh blockhashes for each ledger. Reading the Agave ID on Surfpool should normally yield missing, since histories are independent. RPC error −32602 means invalid parameters. The CSV contains all 16 observations.'},
 migration: {"title":"Saved cursors across restarts","run":50725839066,"metrics":[[39,"Transactions"],[13,"Block IDs changed"],["52/52","Old Base58 checks passed"],[52,"Padded hex requests rejected"]],"note":"Choose a TxV2 row to compare the saved getBlock key with the ID returned after applying PRs #13 and #18. Search accepts either value.","method":"One local ledger, three unchanged restarts and one experimental upgrade. Checks cover before, until, transaction lookup and status. After history recovered, all 39 canonical IDs and all 13 saved TxV2 Base58 keys worked. The padded hex inputs were synthetic. See READY in the run for startup samples."},
 history: {"title":"Address history pagination","run":50701503714,"metrics":[["365/365","RPC checks passed"],[39,"Transactions"],[57,"Same-slot ranges"],[82,"Cross-slot ranges"]],"note":"Browse the reference history from newest to oldest. Rank stays fixed when filtering.","method":"Six complete walks used page sizes 1, 2, 3, 5, 7 and 13. Each response was checked against full blocks, including 18 expected failures. We tested exclusive before and until bounds individually and together, plus hex aliases for legacy and v0 signatures. Counts describe this recorded run."},
 filter: {"title":"Account-filtered IDs","run":50700875189,"metrics":[[39,"Matching IDs"],[21,"Unrelated transfers excluded"],[13,"Lookup table matches"],["27/27","Order checks passed"]],"note":"Only transactions mentioning the watched account appear here. Select an ID to compare its original block position with its filtered position.","method":"Three ID-only subscriptions watched the same account with different reward settings. The watched account was loaded through an address lookup table in v0 and directly referenced in legacy and TxV2. 5 blocks had no matching transactions. A v0 match resumed delivery after 3 consecutive nonmatching blocks. The snapshot contains matching IDs only. Expected failures are deliberate insufficient-funds transfers."},
 mix: {
  title:'Block order',run:50692941228,
  metrics:[[144,'Receipts verified'],[11,'Qualifying blocks'],[129,'IDs compared'],['44/44','Order checks passed']],
  note:'Each row is a slot. Select a transaction to inspect its ID and position. Filters keep the original order.',
  method:'Of 14 blocks, 11 contained successful and intentionally failed transfers for all three versions. Each was checked against the full block using HTTP and three WebSocket configurations. Nine had transient subscription errors before delivery. The other 15 transactions are excluded from the grid. The recorded log contains the reference IDs and outcomes, not the raw WebSocket payloads.'
 },
 retry: {
  title:'Confirmation retries',run:50696243598,
  metrics:[[6,'Connections cut'],[3,'Versions'],[3,'Expected failures'],['6/6','Results recovered']],
  note:'Each row is a separate disconnect. Select a case to see what the same client recovered after an explicit retry.',
  method:'The local proxy closed the socket after submission and before confirmation. HTTP verified the receipt during the outage. The application then retried confirmation with the original ID on the same client. No automatic retry or resubmission was assumed.'
 },
 epoch: {
  title:'Token-2022 transfer fees',run:50536333823,
  metrics:[[8,'Receipts verified'],[2,'Signer schemes'],[2,'Expected failures'],['4/4','Paired outcomes matched']],
  note:'Both signers used TxV2. Select a transfer to compare token changes before and after the scheduled fee increase.',
  method:'Baseline transfers ran in epoch 102. The other six packets were signed in epoch 102 and submitted after the new fee activated in epoch 104 at slot 936000. Transfers locked to 10 failed as expected. The floating fee and the new fixed fee of 50 succeeded. Amounts are raw token units. These observations do not establish support for ID-only block requests on public Edgenet.'
 }
};
let data, view, rows, selected, matches, versions;
const modeName={baseline:'Baseline',floating:'Floating fee',locked10:'Fixed fee 10',locked50:'Fixed fee 50'};
const outcome=r=>r.result==='ok'?'Succeeded':'Expected failure';
const color=r=>'v'+versions.indexOf(r.version);
function switchView(){
 view=Object.hasOwn(views,location.hash.slice(1))?location.hash.slice(1):'mix';
 const v=views[view];
 rows=data[view];
 versions=view==='epoch'?['Ed25519','ML-DSA-44']:['Legacy','v0','TxV2'];
 document.querySelectorAll('nav button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.view===view));
 $('env').innerHTML='<strong>'+(view==='epoch'?'Public Edgenet':'Local Agave')+'</strong> Recorded Dec '+(view==='migration'?'21':view==='epoch'?'19':'20')+', 2026';
 $('run').href=repo+'/actions/runs/'+v.run;
 $('title').textContent=v.title;
 $('note').textContent=v.note;
 $('method').textContent=v.method;
 $('startup').hidden=view!=='migration';
 if(view==='migration'){
   const groups=[];
   for(const sample of data.samples){
     if(sample.seconds===0)groups.push([]);
     groups.at(-1).push(sample);
   }
   $('round').replaceChildren(...groups.map(([s],i)=>new Option(s.phase==='patched'?'Patched build':'Control '+(i+1),i)));
   $('round').onchange=()=>{
     const group=groups[Number($('round').value)];
     $('readings').replaceChildren();
     for(const s of group){
       const row=$('readings').insertRow();
       for(const cell of [s.seconds+' s',s.health,s.hist,s.cursor,s.guardedCursor]){
         row.insertCell().textContent=cell===-32016?'−32016 · retry':String(cell);
       }
     }
     $('expected').textContent='Expected '+(38-group[0].marker)+' records after the saved cursor. The minimum context slot was '+group[0].slot+'. Times are sampling offsets from the first probe.';
   };
   $('round').onchange();
 }
 $('metrics').innerHTML=v.metrics.map(([n,l])=>'<div class="metric"><b>'+n+'</b><span>'+l+'</span></div>').join('');
 $('comparison').hidden=view!=='surfpool';
 $('normal').hidden=view==='surfpool'||view==='remote';
 $('remote').hidden=view!=='remote';
 if(view==='remote'){
   $('env').textContent='Surfpool 5064a40 · Dec 21, 2026';
   $('csv').disabled=false;
   $('source').onchange=()=>{
     $('checks').replaceChildren();
     const list=rows.filter(r=>r.source===$('source').value);
     const label=(r,x)=>x?.code??(x===null?'Missing':r.kind==='read'?'Slot '+x[0]:x.length+' rows');
     matches=list.map(r=>({...r,patched:JSON.stringify(r.patched),patchedForwarded:r.patchedForwarded.join(" "),direct:JSON.stringify(r.direct),fork:JSON.stringify(r.fork),forwarded:r.forwarded.join(' ')}));
     for(const r of list){
       const tr=$('checks').insertRow();
       for(const value of [r.version,r.kind,label(r,r.direct),label(r,r.fork),label(r,r.patched),r.forwarded.length+" → "+r.patchedForwarded.length])tr.insertCell().textContent=value;
     }
     $('cursor').textContent='TxV2 cursor · '+list.find(r=>r.version==='v2').key;
   };
   $('source').onchange();return;
 }
 if(view==='surfpool'){
   $('env').textContent='Local comparison · Dec 21, 2026';
   matches=rows;
   $('csv').disabled=false;
   const list=rows.filter(r=>r.port===18899).sort((a,b)=>a.serial-b.serial);
   $('pair').replaceChildren(...list.map(r=>new Option('#'+r.serial+' · '+(r.version==='legacy'?'Legacy':'v'+r.version)+' · '+r.signer+' · '+r.bytes+' B',r.serial)));
   $('pair').onchange=()=>{
     const pair=rows.filter(r=>r.serial===Number($('pair').value)).sort((a,b)=>b.port-a.port);
     $('parity').replaceChildren();
     for(const [key,label] of Object.entries({shared:'Shared simulation',simulate:'Signed simulation',send:'Submission',status:'Confirmation',read:'Read own ID',agaveId:'Read Agave ID',ws:'WS subscription',notice:'WS notification',before:'Before cursor',until:'Until cursor'})){
       const tr=$('parity').insertRow();
       tr.insertCell().textContent=label;
       for(const r of pair)tr.insertCell().textContent=r[key];
     }
     $('reason').textContent=pair[1].reason||'Both transfers confirmed on their own ledgers.';
     $('pairids').replaceChildren(...pair.map(r=>{const p=document.createElement('p');p.textContent=(r.port===18899?'Agave':'Surfpool')+' · computed ID · '+r.id;return p}));
   };
   $('pair').value='3';$('pair').onchange();return;
 }
 $('version').replaceChildren(new Option(view==='epoch'?'All signers':'All versions',''),...versions.map(x=>new Option(x,x)));
 $('key').innerHTML=versions.map((x,i)=>'<span><i class="v'+i+'"></i>'+x+'</span>').join('')+(['mix','filter'].includes(view)?'<span>✓ Success</span><span>× Expected failure</span>':'');
 reset();
}
function reset(){
 $('version').value=$('result').value=$('query').value='';
 selected=null;
 render();
}
function render(){
 const q=$('query').value.trim().toLowerCase();
 matches=rows.filter(r=>(!$('version').value||r.version===$('version').value)&&
  (!$('result').value||r.result===$('result').value)&&
  (!q||(q.startsWith('#')?r.slot===q.slice(1):r.slot===q||r.id.toLowerCase().includes(q)||r.oldKey?.toLowerCase().includes(q))));
 if(!matches.includes(selected))selected=matches[0];
 $('count').textContent=matches.length+' of '+rows.length+' records';
 $('csv').disabled=!matches.length;
 $('grid').replaceChildren();
 $('detail').hidden=!selected;
 if(!selected){$('grid').textContent='No records match. Try clearing the filters.';return}
 const groups=new Map();
 for(const r of rows){
  let parent=$('grid');
  if(['mix','filter'].includes(view)){
   if(!matches.some(m=>m.slot===r.slot))continue;
   if(!groups.has(r.slot)){
    const div=document.createElement('div');
    div.className='block';
    div.innerHTML='<span title="Slot '+r.slot+'">#'+r.slot+'</span>';
    groups.set(r.slot,div);
    parent.append(div);
   }
   parent=groups.get(r.slot);
  }else if(!matches.includes(r))continue;
  const b=document.createElement('button');
  b.disabled=!matches.includes(r);
  b.title='Slot '+r.slot+(r.index?' · position '+r.index:'')+' · '+r.version+' · '+outcome(r);
  b.setAttribute('aria-label',b.title);
  b.dataset.id=r.id;
  if(['mix','filter'].includes(view)){
   b.className=color(r);
   b.textContent=r.result==='ok'?'✓':'×';
  }else{
   b.className='record';
   b.innerHTML='<span>#'+r.slot+'</span><b class="'+color(r)+'">'+r.version+'</b><span>'+(['history','migration'].includes(view)?'Rank '+r.rank:modeName[r.mode]||'Retry')+'</span><span>'+outcome(r)+'</span>';
  }
  b.onclick=()=>inspect(r);
  parent.append(b);
 }
 inspect(selected);
}
function inspect(r){
 selected=r;
 document.querySelectorAll('#grid button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.id===r.id));
 const info=view==='migration'?(r.version==='TxV2'?'Saved Base58 key · still accepted<code>'+r.oldKey+'</code>Patched getBlock returns the ID below.':'The block key stayed unchanged.') :view==='history'?'History rank '+r.rank+' · Block position '+r.index:view==='filter'?'Block position '+r.index+' · Filtered position '+r.rank+'<br>'+r.source+' · '+r.errors+' of 3 streams reported transient errors for this slot.':view==='mix'?'Position '+r.index+' in block · '+r.errors+' of 3 streams reported transient errors in this slot. All delivered the block.':
 view==='retry'?'Socket closed → explicit retry → finalized. '+(r.result==='failed'?'Instruction 0 returned custom error 1.':'The transfer succeeded.'):
 modeName[r.mode]+' · '+r.bytes+' bytes · '+r.cu+' CU<br>Debited '+r.debit+' · Credited '+r.credit+' · Withheld '+r.withheld;
 $('detail').innerHTML='<div class="label">Slot '+r.slot+'</div><h2>'+r.version+'</h2><strong>'+outcome(r)+'</strong><p>'+info+'</p><div class="label">Transaction ID</div><code>'+r.id+'</code><button id="copy">Copy ID</button>'+
 (view==='epoch'?'<a href="https://explorer.solana.com/tx/'+r.id+'?cluster=edgenet">Explorer ↗</a>':'');
 $('copy').onclick=async e=>{
  const b=e.currentTarget;
  try{await navigator.clipboard.writeText(r.id);b.textContent='Copied'}
  catch{b.textContent='Select the ID above'}
 };
}
$('csv').onclick=()=>{
 const keys=[...new Set(matches.flatMap(r=>Object.keys(r)))];
 const csv=[keys.join(','),...matches.map(r=>keys.map(k=>'"'+String(r[k]??'').replaceAll('"','""')+'"').join(','))].join('\r\n');
 const a=document.createElement('a');
 a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));
 a.download='txv2-'+view+'.csv';
 a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
};
$('reset').onclick=reset;
fetch('./data.json?v=remote2').then(r=>{if(!r.ok)throw Error(r.status);return r.json()}).then(d=>{
 data=d;
 document.querySelectorAll('nav button').forEach(b=>b.onclick=()=>{location.hash=b.dataset.view});
 window.onhashchange=switchView;
 for(const id of ['version','result','query'])$(id).oninput=render;
 switchView();
 $('loading').hidden=true;
 $('app').hidden=false;
}).catch(()=>{$('loading').textContent='Could not load the evidence. Reload the page or open GitHub for the source files.'});
