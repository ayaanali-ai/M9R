import type {RegisteredTool} from "@modelcontextprotocol/sdk/server/mcp.js";
import {z} from "zod";

// SDK 1.30's default tools/list conversion emits draft-7. Generate the
// advertised contract from the same Zod schemas used for calls, explicitly
// targeting 2020-12 (rather than relabeling a draft-7 document).
export function advertisedTools(listed: ReadonlyMap<string,RegisteredTool>, opts: {
  connectionSessionId?:string; connectionProvider?:string; desktopCatalog?:()=>boolean; onSchemaCount?:(count:number)=>void;
}){
  const compact=opts.connectionSessionId?.startsWith("m9r-owner-") &&
    (opts.connectionProvider==="codex"||opts.connectionProvider==="claude-code") && opts.desktopCatalog?.();
  const core=["m9r_stage_app","m9r_computer_observe","m9r_computer_action","m9r_computer_program",
    "m9r_world","m9r_team_message","m9r_spatial_overlay","m9r_result"];
  const tools = [...listed].filter(([name, registered]) => registered.enabled && (!compact||core.includes(name))).map(([toolName, registered]) => ({
    name: toolName,
    title: registered.title,
    description: registered.description,
    inputSchema: z.toJSONSchema((registered.inputSchema ?? z.object({})) as z.ZodType, { target: "draft-2020-12", io: "input" }),
    ...(registered.outputSchema ? { outputSchema: z.toJSONSchema(registered.outputSchema as z.ZodType, { target: "draft-2020-12", io: "output" }) } : {}),
    annotations: registered.annotations,
    execution: registered.execution,
    _meta: registered._meta,
  }));
  opts.onSchemaCount?.(tools.length);
  return {tools};
}
