import {VersionedTransaction} from '@solana/web3.js'
import * as kit from '@solana/kit'
import fs from 'node:fs'
for(const file of fs.readdirSync('fixtures')){
 const buf=fs.readFileSync('fixtures/'+file)
 for(const sdk of ['web3','kit']){
  let stage='decode'
  try{
   const web=sdk==='web3'
   const tx=web?VersionedTransaction.deserialize(buf):kit.getTransactionDecoder().decode(buf)
   stage='message'
   const m=web?tx.message:kit.getCompiledTransactionMessageDecoder().decode(tx.messageBytes)
   const ins=web?m.compiledInstructions:m.instructions
   const keys=web?m.staticAccountKeys:m.staticAccounts
   const decoded=ins.map(i=>[String(keys[web?i.programIdIndex:i.programAddressIndex]),Buffer.from(i.data??[]).toString('hex')])
   stage='encode'
   const wire=web?tx.serialize():kit.getTransactionEncoder().encode(tx)
   console.log(JSON.stringify({file,sdk,decoded,exact:buf.equals(wire)}))
  }catch(e){console.log(JSON.stringify({file,sdk,stage,error:String(e).slice(0,155)}))}
 }
}
