// Migrate only the original M9R presets, and only to voices in this account.
const cast:Record<string,[string,string]>={
  claude:["EXAVITQu4vr4xnSDxMaL","OZ0L6eISlOejga3XjDFt"],
  codex:["nPczCjzI2devNBz1zQrb","7QN34D2r3hCNwbOYIeK0"],
  opencode:["JBFqnCBsd6RMkjVDRZzb","AaOhDHYJ1XLZk74lXhdE"],
};
const agents=Object.keys(cast);
export function resolveVoices(list:{voice_id:string}[],preferred:Record<string,string>){
  const available=new Set(list.map(v=>v.voice_id).filter(id=>typeof id==="string" && /^[\w-]{1,80}$/.test(id)));
  const voices:Record<string,string>={};
  for(const agent of agents){
    const id=preferred[agent];
    if(id && id!==cast[agent]![0] && available.delete(id))voices[agent]=id;
  }
  for(const agent of agents){
    const [old,next]=cast[agent]!;
    if(voices[agent])continue;
    if(available.delete(next))voices[agent]=next;
    else if(preferred[agent]===old && available.delete(old))voices[agent]=old;
  }
  for(const agent of agents){
    const id=available.values().next().value;
    if(!voices[agent] && id){voices[agent]=id;available.delete(id);}
  }
  return voices;
}

// Only an accepted call can opt into deferred catalog delivery. Older pills await it.
export function voiceConfig(body:Record<string,unknown>,active:string|undefined,load?:()=>Promise<string>){
  if(body.voiceConfig===true){
    if(!active||body.callId!==active||Object.keys(body).length!==2)return;
    return load?.()??"ok";
  }
  if(!load||!(body.mode==="solo"||body.mode==="huddle"))return "ok";
  return body.deferVoices===true&&active&&active===body.callId?"voice-config-pending":load();
}

// Capture before the broker copies its environment to managed providers.
export function elevenVoice(env:NodeJS.ProcessEnv){
  const key=env.ELEVENLABS_API_KEY?.trim();
  delete env.ELEVENLABS_API_KEY;
  if(!key||process.env.NODE_TEST_CONTEXT||env.CI||env.NODE_ENV==="test"||env.VITEST)return;
  const preferred=Object.fromEntries(agents.flatMap(agent=>{
    const id=env["M9R_VOICE_"+agent.toUpperCase()]?.trim();
    return id&&/^[\w-]{1,80}$/.test(id)?[[agent,id]]:[];
  }));
  let cached:Promise<string>|undefined;
  const load=async()=>{
    try{
      const response=await fetch("https://api.elevenlabs.io/v1/voices",{headers:{"xi-api-key":key},redirect:"error",signal:AbortSignal.timeout(3000)});
      if(!response.ok)throw Error(String(response.status));
      const voices=resolveVoices((await response.json()).voices,preferred);
      if(Object.keys(voices).length<agents.length)cached=undefined;
      console.info("[voice-director]",JSON.stringify({event:"cloud_voices",voices}));
      return JSON.stringify({voices,model:"eleven_flash_v2_5"});
    }catch{
      cached=undefined;
      console.warn("[voice-director] Voice lookup failed, trying configured IDs");
      return JSON.stringify({voices:preferred,model:"eleven_flash_v2_5"});
    }
  }
  return {config:()=>cached??=load(),token:(kind:unknown)=>voiceToken(key,kind,kind!=="realtime_scribe")};
}

export async function voiceToken(key:string,kind:unknown,report=false){
  if(kind!=="tts_websocket"&&kind!=="ttd_websocket"&&kind!=="realtime_scribe")return "";
  // Keep both attempts inside the original 2.5 second budget. Never reuse a token.
  let cause="network";
  for(const timeout of report?[950,750]:[1500,1000]){
    let status:number|string="network";
    try{
      const response=await fetch("https://api.elevenlabs.io/v1/single-use-token/"+kind,{
        method:"POST",headers:{"xi-api-key":key},redirect:"error",signal:AbortSignal.timeout(timeout),
      });
      status=response.status;
      if(response.ok){
        const {token}=await response.json() as {token?:string};
        if(typeof token==="string"&&token)return token;
        status="invalid";
      }else await response.body?.cancel();
    }catch(error){if(error instanceof Error&&error.name==="TimeoutError")status="timeout";}
    console.warn("[voice-director]",JSON.stringify({event:"token_error",kind,status,timeout}));
    cause=typeof status==="number"?(status===401||status===403?"auth-":"http-")+status:"token-"+status;
    if(typeof status==="number"&&status<500&&status!==408)break;
  }
  return report?"error:"+cause:"";
}
