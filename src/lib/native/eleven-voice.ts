const agents=["claude","codex","opencode"];
export function resolveVoices(list:{voice_id:string}[],preferred:Record<string,string>){
  const available=new Set(list.map(v=>v.voice_id).filter(id=>typeof id==="string" && /^[\w-]{1,80}$/.test(id)));
  const voices:Record<string,string>={};
  for(const agent of agents){
    const id=preferred[agent];
    if(id && available.delete(id))voices[agent]=id;
  }
  for(const agent of agents){
    const id=available.values().next().value;
    if(!voices[agent] && id){voices[agent]=id;available.delete(id);}
  }
  return voices;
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
      return JSON.stringify({voices});
    }catch{
      cached=undefined;
      console.warn("[voice-director] Voice lookup failed, trying configured IDs");
      return JSON.stringify({voices:preferred});
    }
  }
  return {config:()=>cached??=load(),async token(kind:unknown){
    if(kind!=="tts_websocket"&&kind!=="realtime_scribe")return "";
    try{
      const response=await fetch("https://api.elevenlabs.io/v1/single-use-token/"+kind,{
        method:"POST",headers:{"xi-api-key":key},redirect:"error",signal:AbortSignal.timeout(2500),
      });
      if(response.ok){
        const {token}=await response.json() as {token?:string};
        if(typeof token==="string")return token;
      }
    }catch{ /* The call continues locally. */ }
    return "";
  }};
}
