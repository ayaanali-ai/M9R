import test from "node:test";
import assert from "node:assert/strict";
import { reflexSchema } from "../src/lib/native/eyes";
test("Cut 9 bounds generic programs independently of site and normalizes an invalid redundant handle",()=>{
  const basic={operationId:"test",appId:"editor",steps:[{key:"Tab"}]};
  assert.equal(reflexSchema.parse({...basic,timeoutMs:30000,appWindowHandle:"stale"}).appId,"editor");
  assert.equal(reflexSchema.safeParse({...basic,steps:Array(21).fill({key:"Tab"})}).success,false);
});

test("native program requires an unambiguous bounded plan with optional checks",()=>{
  const q={role:"document",label:"YouTube"};
  const verify={verify:q};
  const plan={operationId:"one",appId:"chrome",steps:[{scroll:q,lines:3},{waitFor:q},verify]};
  assert.ok(reflexSchema.safeParse(plan).success);
  for(const steps of [[{key:"Enter"}],[{elementId:1},{click:q}],[{click:q}],[{click:[5,5]},verify],[verify,{navigate:"https://example.org/"},verify]])
    assert.ok(reflexSchema.safeParse({...plan,steps}).success,JSON.stringify(steps));
  assert.ok(reflexSchema.safeParse({...plan,control:"activate"}).success);
  const appWindowHandle="f09253ab-34af-49c9-96e4-ca002fb9ef17";
  assert.deepEqual(reflexSchema.parse({...plan,appWindowHandle}),{operationId:"one",appWindowHandle,steps:plan.steps,timeoutMs:15000});
  for(const invalid of [
    {code:"return 1"}, {appId:undefined,appWindowHandle:"malformed"},
    {timeoutMs:30001},
    {steps:[{click:[5,50000]},verify]}, {steps:[{scroll:q,lines:0},verify]},
    {steps:[{navigate:"file:///host"},verify]}, {steps:[{navigate:"https://user@example.com/"},verify]},
    {control:"activate",pixel:[0,0,1,1,"#000000"]}, {steps:Array(33).fill(verify)}
  ])assert.equal(reflexSchema.safeParse({...plan,...invalid}).success,false,JSON.stringify(invalid));
});
