import assert from "node:assert/strict";
import test from "node:test";
import { stageClickNeedsApproval } from "../src/lib/native/task-stage-actions";
test("T1131 content titles are not payment controls, while explicit destructive and external actions still need approval",()=>{
  for(const label of ["You Can Just BUY Abs Now…","How to delete unused files","What does it pay?"])
    assert.equal(stageClickNeedsApproval({role:"hyperlink",label}).hold,false);
  for(const label of ["Pay $49 now","Purchase","Checkout","Place order","Send message","Post comment","Delete file","Publish now","Submit","Confirm transfer","Buy now"])
    assert.equal(stageClickNeedsApproval({role:"button",label}).hold,true,label);
  assert.equal(stageClickNeedsApproval({role:"hyperlink",label:"Buy now"}).hold,true);
});
