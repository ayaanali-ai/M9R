// Capture before the broker copies its environment to managed providers.
export function elevenVoice(env:NodeJS.ProcessEnv){
  const key=env.ELEVENLABS_API_KEY?.trim();
  delete env.ELEVENLABS_API_KEY;
  if(!key||process.env.NODE_TEST_CONTEXT||env.CI||env.NODE_ENV==="test"||env.VITEST)return;
  const voices=Object.fromEntries(["claude","codex","opencode"].flatMap(agent=>{
    const id=env["M9R_VOICE_"+agent.toUpperCase()]?.trim();
    return id&&/^[\w-]{1,80}$/.test(id)?[[agent,id]]:[];
  }));
  return {config:JSON.stringify({voices}),async token(kind:unknown){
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
