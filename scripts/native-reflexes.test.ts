import assert from "node:assert/strict";
import test from "node:test";
import {reflexSchema} from "../src/lib/native/eyes";

const names="focus_window minimize_window maximize_window restore_window close_window snap_left snap_right switch_window new_tab close_tab next_tab prev_tab reopen_tab navigate_url back forward reload find_in_page scroll zoom_in zoom_out zoom_reset play_pause mute_toggle volume_up volume_down theater_mode fullscreen_toggle skip_ad seek_forward seek_backward select_all copy cut paste_text replace_text undo redo save submit_enter dismiss_escape".split(" ");
const input={appId:"app",operationId:"command"};
test("Cut9 every reflex is composable and accepts only its bounded arguments",()=>{
  for(const reflex of names){
    const args=reflex==="navigate_url"?{url:"https://example.org/"}:
      ["paste_text","replace_text","find_in_page"].includes(reflex)?{text:"hello 🌍"}:
      reflex==="scroll"?{direction:"down",amount:2}:undefined;
    const step=args?{reflex,args}:{reflex};
    for(const steps of [[step],[{reflex:"focus_window"},step,{key:"Tab"}]]){
      assert.ok(reflexSchema.safeParse({...input,steps}).success,reflex);
    }
  }
  for(const step of [{reflex:"paste_text"},{reflex:"scroll",args:{amount:9999}},{reflex:"navigate_url",args:{url:"file:///C:/"}},{reflex:"undo",args:{text:"oops"}}])
    assert.equal(reflexSchema.safeParse({...input,steps:[step]}).success,false);
});
