import json, pathlib, hashlib, base64, time, urllib.request, subprocess, importlib.metadata
from solders.transaction import VersionedTransaction
P=pathlib.Path
def rpc(method,*args):
 time.sleep(.5)
 req=urllib.request.Request('https://edgenet.solana.com',json.dumps(dict(jsonrpc='2.0',id=1,method=method,params=args)).encode(),{'Content-Type':'application/json'})
 with urllib.request.urlopen(req,timeout=15) as res:return json.load(res)['result']
assert rpc('getGenesisHash')=='wnK3YuJPu95kQmNkCsSNZVphQBANPDxqXVrwBQndFWk'
P('fixtures').mkdir(exist_ok=True)
expected={}
rows=[]
for name in ['lifecycle-50544975071','controls-50545814921']:
 events=list(map(json.loads,P('results/'+name+'.jsonl').read_text().splitlines()))
 for r in events:
  if r['event']!='audit':continue
  v=r.get('version',2)
  t=rpc('getTransaction',r['id'],dict(encoding='base64',commitment='finalized',maxSupportedTransactionVersion=2))
  assert t['slot']==r['slot'] and t['version']==v and t['meta']['err'] is None
  wire=base64.b64decode(t['transaction'][0])
  digest=hashlib.sha256(wire).hexdigest()
  if v==2:assert digest==next(x['hash'] for x in events if x['event']=='receipt' and x['id']==r['id'])
  file=str(r['slot'])
  P('fixtures',file).write_bytes(wire)
  data={'harvest':'1a04','withdraw':'1a02'}.get(r['label'],'0c'+(1000 if r['label']=='Ed25519' else 21000).to_bytes(8,'little').hex()+'00')
  expected[file]=dict(version=v,label=r['label'],sha256=digest,size=len(wire),data=data)
  row=dict(file=file,sdk='solders')
  stage='decode'
  try:
   tx=VersionedTransaction.from_bytes(wire)
   stage='message'
   row['decoded']=[[str(tx.message.account_keys[i.program_id_index]),i.data.hex()] for i in tx.message.instructions]
   stage='encode'
   row['exact']=bytes(tx)==wire
  except BaseException as e:row.update(stage=stage,error=str(e)[:155])
  rows.append(row)
assert len(expected)==12
for cmd in [['node','sdk/check.mjs'],['sdk/target/debug/compare']]:
 rows.extend(map(json.loads,subprocess.check_output(cmd,text=True).splitlines()))
assert len(set((r['file'],r['sdk']) for r in rows))==48
versions={k:v['version'] for k,v in json.loads(subprocess.check_output(['npm','ls','--json','--depth=0']))['dependencies'].items()}
versions['solders']=importlib.metadata.version('solders')
versions['rust']=subprocess.check_output(['cargo','tree','--manifest-path','sdk/Cargo.toml','--depth','1'],text=True)
print('VERS '+json.dumps(versions))
for r in rows:
 x=expected[r['file']]
 r['ix']=r.get('decoded')==[['TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',x['data']]]
 print('CASE '+json.dumps({**x,**r}))
P('matrix.json').write_text(json.dumps(dict(versions=versions,expected=expected,rows=rows),indent=2))
