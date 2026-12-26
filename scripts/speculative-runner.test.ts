import assert from "node:assert/strict";
import test from "node:test";
import {reflexSchema} from "../src/lib/native/eyes";
test("10B animated destinations use exact URL evidence for a terminal navigation wait",()=>{
 const navigate="https://example.org/maps";
 const wait={waitForVisualSettle:250,timeoutMs:900};
 const plan=(steps:object[])=>reflexSchema.parse({...input,steps}).steps;
 assert.deepEqual(plan([{navigate},wait]),[{navigate},{waitForUrlMatch:navigate,timeoutMs:900}]);
 assert.deepEqual(plan([{navigate},wait,{key:"Tab"}])[1],wait);
 assert.deepEqual(plan([{key:"Tab"},wait])[1],wait);
});
const editor={role:"edit",automationId:"input"};
const input={appId:"arbitrary",operationId:"compose",steps:[
 {waitForWindow:true},{uiaFocus:editor},{uiaSetValue:editor,text:"alpha"},{hotkey:["ctrl","a"]},{typeText:"world"},
 {uiaInvoke:{role:"button",name:"Preview"}},{waitForVisualChange:true,timeoutMs:900},{waitForVisualSettle:80},
 {reflex:"new_tab"},{navigate:"https://example.org/"},{waitForUrlMatch:"https://example.org/"},
 {waitForControl:{role:"document",name:"Example"}},{doubleClick:[1,2]}]};
test("generic program combines selectors, hotkeys, predicates and reflexes without a site template",()=>{
 const plan=reflexSchema.parse(input);
 assert.equal(plan.steps.length,input.steps.length);assert.equal(plan.timeoutMs,15000);
 for(const bad of [{uiaInvoke:{role:"button"}},{waitForVisualSettle:-1},{hotkey:["bogus"]},{typeText:""},{waitForWindow:true,timeoutMs:30001}])
   assert.equal(reflexSchema.safeParse({...input,steps:[bad]}).success,false);
});
