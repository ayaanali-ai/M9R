import {createHash} from "node:crypto";
import {existsSync,lstatSync,mkdirSync,readFileSync,readdirSync,writeFileSync} from "node:fs";
import {join} from "node:path";

// Receipts only authorize reusing the local compiler outputs. Never accept an external executable.
export function componentReceipt(root,name,inputs,toolchain){
  const directory=join(root,".workcache","component-receipts");
  const receipt=join(directory,name+".json");
  const sha=file=>createHash("sha256").update(readFileSync(file)).digest("hex");
  function fingerprint(){
    const hash=createHash("sha256").update(JSON.stringify(toolchain));
    function visit(relative){
      const file=join(root,relative);
      const info=lstatSync(file);
      if(info.isSymbolicLink())throw Error("Redirected build input "+relative);
      if(info.isDirectory()){
        for(const entry of readdirSync(file).sort()){
          if(["target","node_modules","dist",".git"].includes(entry))continue;
          if(join(relative,entry)===join("overlay","src-tauri","gen") || entry.endsWith(".log"))continue;
          visit(join(relative,entry));
        }
      }else hash.update(JSON.stringify([relative,sha(file)]));
    }
    for(const input of inputs)visit(input);
    return hash.digest("hex");
  }
  const key=fingerprint();
  const signature=files=>JSON.stringify({key,outputs:files.map(sha)});
  return {
    matches(files){
      try{
        return files.length>0 && existsSync(receipt) && files.every(f=>lstatSync(f).isFile())
          && readFileSync(receipt,"utf8")===signature(files);
      }catch{return false;}
    },
    record(files){
      if(key!==fingerprint())throw Error(name+" inputs changed while building");
      mkdirSync(directory,{recursive:true});
      writeFileSync(receipt,signature(files));
    }
  };
}
