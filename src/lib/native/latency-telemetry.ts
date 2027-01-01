/** Phase 9 bounded latency telemetry. It stores durations only, never prompts or provider payloads. */

export type LatencySampleKind = "dispatch_to_first_tool_event" | "dispatch_to_provider_terminal";
export type LatencyTemperature = "cold" | "warm";
import {channel} from "node:diagnostics_channel";
import {createHash} from "node:crypto";
const trace=channel("m9r.turn");
export function traceTurn(phase:string,taskId?:string,requestId?:string,fields?:Record<string,unknown>){
  if(!trace.hasSubscribers)return;
  trace.publish({at:Date.now(),phase,taskId:taskId && /^T\d+$/.test(taskId)?taskId:undefined,
    request:requestId?createHash("sha256").update(requestId).digest("hex").slice(0,16):undefined,...fields});
}
export function traceDispatch(task:{taskId:string;prompt:string;image?:string;provider:string},requestId:string|undefined,temperature:LatencyTemperature){
  if(!trace.hasSubscribers)return;
  const data=task.image?.split(",",2)[1];
  const h=data?Buffer.from(data.slice(0,1024),"base64"):undefined;
  let dimensions;
  if(h&&h.length>=24&&h.readUInt32BE(0)===0x89504e47)dimensions={width:h.readUInt32BE(16),height:h.readUInt32BE(20)};
  else if(h&&h.length>=10&&h.readUInt16BE(0)===0xffd8){
    for(let i=2;i+9<h.length&&h[i]===255;i+=2+h.readUInt16BE(i+2)){
      if(h[i+1]===192){dimensions={width:h.readUInt16BE(i+7),height:h.readUInt16BE(i+5)};break;}
    }
  }
  traceTurn("dispatch",task.taskId,requestId,{provider:task.provider,temperature,promptChars:task.prompt.length,
    promptBytes:Buffer.byteLength(task.prompt),image:data?{...dimensions,bytes:Buffer.byteLength(data,"base64")}:null});
}

export function speechId(id:unknown){
  return typeof id==="string"&&/^voice-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)?id:undefined;
}

// Task and run IDs remain the join keys for the existing durable stage timings.
export function speechTiming(id:unknown,stage:string,taskId?:string,at=Date.now(),runId?:string,
  aside?:{osPid?:number;redactedConnId:string;temperature:"cold"|"warm";workId?:string}){
  const utteranceId=speechId(id);
  // Typed questions in a call have a broker-generated conversation ID, no VAD ID.
  if(!utteranceId&&!/^conversation-[a-f0-9]{24}-[a-f0-9]{24}$/.test(taskId??""))return;
  try{
    process.stderr.write("[voice-director] "+JSON.stringify({event:"utterance_timing",utteranceId,taskId,runId,stage,...aside,at:new Date(at).toISOString()})+"\n");
  }catch{/* A timing failure cannot change delivery. */}
}

export interface LatencySample {
  readonly kind: LatencySampleKind;
  readonly temperature: LatencyTemperature;
  readonly durationMs: number;
  readonly status: "ok" | "error";
}

export interface LatencyPercentiles {
  readonly count: number;
  readonly p50Ms: number | null;
  readonly p95Ms: number | null;
}

export interface LatencyTelemetrySnapshot {
  readonly dispatchToFirstToolEvent: Readonly<Record<LatencyTemperature, LatencyPercentiles>>;
  readonly dispatchToProviderTerminal: Readonly<Record<LatencyTemperature, LatencyPercentiles>>;
}

export interface LatencyTelemetry {
  record(sample: LatencySample): void;
  snapshot(): LatencyTelemetrySnapshot;
  reset(): void;
}

const temperatures: readonly LatencyTemperature[] = ["cold", "warm"];
const kinds: readonly LatencySampleKind[] = ["dispatch_to_first_tool_event", "dispatch_to_provider_terminal"];

function emptyPercentiles(): LatencyPercentiles {
  return { count: 0, p50Ms: null, p95Ms: null };
}

function percentile(values: readonly number[], fraction: number): number {
  const index = Math.min(values.length - 1, Math.max(0, Math.ceil(values.length * fraction) - 1));
  return values[index]!;
}

function validDuration(value: number): boolean {
  return Number.isFinite(value) && value >= 0 && value <= 24 * 60 * 60_000;
}

export function createLatencyTelemetry(options: { readonly maxSamples?: number } = {}): LatencyTelemetry {
  const maxSamples = options.maxSamples ?? 256;
  if (!Number.isSafeInteger(maxSamples) || maxSamples < 8 || maxSamples > 4096) throw new Error("Latency sample bound is invalid.");
  const samples = new Map<string, number[]>();

  const key = (kind: LatencySampleKind, temperature: LatencyTemperature): string => `${kind}:${temperature}`;
  const read = (kind: LatencySampleKind, temperature: LatencyTemperature): LatencyPercentiles => {
    const values = [...(samples.get(key(kind, temperature)) ?? [])].sort((a, b) => a - b);
    if (values.length === 0) return emptyPercentiles();
    return { count: values.length, p50Ms: percentile(values, 0.5), p95Ms: percentile(values, 0.95) };
  };

  return {
    record(sample) {
      if (!kinds.includes(sample.kind) || !temperatures.includes(sample.temperature) || !validDuration(sample.durationMs)) return;
      const list = samples.get(key(sample.kind, sample.temperature)) ?? [];
      list.push(Math.round(sample.durationMs));
      while (list.length > maxSamples) list.shift();
      samples.set(key(sample.kind, sample.temperature), list);
    },
    snapshot() {
      return {
        dispatchToFirstToolEvent: { cold: read("dispatch_to_first_tool_event", "cold"), warm: read("dispatch_to_first_tool_event", "warm") },
        dispatchToProviderTerminal: { cold: read("dispatch_to_provider_terminal", "cold"), warm: read("dispatch_to_provider_terminal", "warm") },
      };
    },
    reset() { samples.clear(); },
  };
}


export function logRecognition(stt:Record<string,unknown>,log:(event:string,data:Record<string,unknown>)=>void){
  const {audioMs,elapsedMs,error,backend,fallbackReason,utteranceId,speechEnd,commitAt,scribeMs,whisperMs}=stt;
  if(!Number.isFinite(audioMs)||!Number.isFinite(elapsedMs))return false;
  log(typeof error==="string"?"stt_failed":"stt_completed",{audioMs,elapsedMs,scribeMs:Number.isFinite(scribeMs)?scribeMs:undefined,whisperMs:Number.isFinite(whisperMs)?whisperMs:undefined,
    utteranceId:speechId(utteranceId),speechEnd:Number.isSafeInteger(speechEnd)?speechEnd:undefined,commitAt:Number.isSafeInteger(commitAt)?commitAt:undefined,
    backend:backend==="scribe"?"scribe":"whisper",
    fallbackReason:typeof fallbackReason==="string"&&["token","connect-timeout","commit-timeout","remote-error","disconnected"].includes(fallbackReason)?fallbackReason:null,
    ...(typeof error==="string"?{error:error.slice(0,300)}:{})});
  return true;
}
