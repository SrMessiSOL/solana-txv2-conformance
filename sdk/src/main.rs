use solana_transaction::versioned::VersionedTransaction;
use serde_json::json;
fn main(){
 for item in std::fs::read_dir("fixtures").unwrap(){
  let item=item.unwrap();
  let file=item.file_name().into_string().unwrap();
  let buf=std::fs::read(item.path()).unwrap();
  let result=match wincode::deserialize::<VersionedTransaction>(&buf){
   Err(e)=>json!({"file":file,"sdk":"rust","stage":"decode","error":e.to_string()}),
   Ok(tx)=>{
    let keys=tx.message.static_account_keys();
    let decoded:Vec<_>=tx.message.instructions().iter().map(|i|{
      (keys.get(i.program_id_index as usize).map(|k|k.to_string()),hex::encode(&i.data))
    }).collect();
    json!({"file":file,"sdk":"rust","decoded":decoded,"exact":wincode::serialize(&tx).unwrap()==buf})
   }
  };
  println!("{}",result);
 }
}
