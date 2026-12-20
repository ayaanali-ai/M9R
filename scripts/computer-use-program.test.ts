import test from "node:test";
import assert from "node:assert/strict";
import { reflexSchema } from "../src/lib/native/eyes";

test("native program requires an unambiguous bounded plan and a final check",()=>{
  const q={role:"document",label:"YouTube"};
  const verify={verify:q};
  const plan={operationId:"one",appId:"chrome",steps:[{scroll:q,lines:3},{waitFor:q},verify]};
  assert.ok(reflexSchema.safeParse(plan).success);
  for(const invalid of [
    {code:"return 1"}, {appWindowHandle:"f09253ab-34af-49c9-96e4-ca002fb9ef17"},
    {control:"activate"}, {timeoutMs:10001}, {steps:[{key:"Enter"}]},
    {steps:[{click:q}]}, {steps:[{click:[5,5]},verify]}, {steps:[{scroll:q,lines:0},verify]},
    {steps:[{navigate:"file:///host"},verify]}, {steps:[{navigate:"https://user@example.com/"},verify]},
    {steps:[verify,{navigate:"https://example.org/"},verify]}, {steps:Array(33).fill(verify)}
  ])assert.equal(reflexSchema.safeParse({...plan,...invalid}).success,false,JSON.stringify(invalid));
});
