import { z } from "zod";
import type { EyesHost } from "./eyes-host";

export const localCommand=z.enum([
  "play_pause","mute_toggle","nav_back","nav_forward","tab_close","tab_refresh","skip_ad"
]);

// Called under the same window lease and mutation transaction as an ordinary plan.
export async function dispatchLocalReflex(host:EyesHost,target:{pid:number;windowId:string},command:z.infer<typeof localCommand>){
  const start=performance.now();
  const hit=await host.local(command,target);
  return {ok:true,hit,attempted:hit,sent:Number(hit),transport:"win32",dispatchMs:performance.now()-start};
}
