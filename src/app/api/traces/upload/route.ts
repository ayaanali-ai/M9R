import { NextRequest, NextResponse } from "next/server";
import {
  uploadTrace,
  TraceUploadError,
  MAX_TRACE_BYTES,
  type TraceFileInfo,
} from "@/lib/trace-upload";

// ---------------------------------------------------------------------------
// POST /api/traces/upload — upload a raw agent trace for forensic analysis.
//
// Accepts EITHER:
//   1. multipart/form-data with a `file` field (a .json trace file), plus
//      optional `projectId` / `userId` form fields.
//   2. application/json, where the body is one of:
//        a) the raw trace object itself, or
//        b) a wrapper { trace, projectId?, userId? }.
//
// Identity (Phase 1): there is no auth wired yet, so the owning user is taken
// from `userId` (body/form) or the `x-user-id` header. Once auth lands, derive
// this from the session instead.
//
// The route is a thin adapter: it parses the request and delegates ALL
// validation, size limits, and persistence to uploadTrace(). Typed
// TraceUploadError instances are mapped to their HTTP status; everything else
// becomes a generic 500 (never leaking trace content).
// ---------------------------------------------------------------------------

// Allow a little headroom over the trace byte limit for multipart envelopes.
export const maxDuration = 30;

interface ParsedRequest {
  trace: unknown;
  projectId?: string;
  userId?: string;
  fileInfo?: TraceFileInfo;
}

/** Pull the owning user id from explicit field or the x-user-id header. */
function resolveUserId(req: NextRequest, fromBody?: string): string | null {
  const candidate = fromBody ?? req.headers.get("x-user-id") ?? "";
  return candidate.trim() !== "" ? candidate.trim() : null;
}

/** Parse a JSON string, raising a 400-style error on malformed input. */
function parseJsonOrThrow(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new TraceUploadError("Malformed JSON payload.", "INVALID_JSON", 400);
  }
}

/**
 * Normalize the incoming request (multipart or JSON) into a common shape.
 * Performs a cheap size pre-check on raw text before parsing to avoid spending
 * work on oversized uploads.
 */
async function parseRequest(req: NextRequest): Promise<ParsedRequest> {
  const contentType = req.headers.get("content-type") || "";

  // --- multipart/form-data: file upload ------------------------------------
  if (contentType.includes("multipart/form-data")) {
    const form = await req.formData();
    const file = form.get("file");

    if (!(file instanceof File)) {
      throw new TraceUploadError(
        "multipart upload requires a 'file' field containing a JSON trace.",
        "MISSING_FILE",
        400,
      );
    }
    // Pre-check size before reading/parsing.
    if (file.size > MAX_TRACE_BYTES) {
      throw new TraceUploadError(
        `Uploaded file is too large (${file.size} bytes). Limit is ${MAX_TRACE_BYTES} bytes.`,
        "TRACE_TOO_LARGE",
        413,
      );
    }

    const text = await file.text();
    const trace = parseJsonOrThrow(text);

    const projectId = form.get("projectId");
    const userId = form.get("userId");

    return {
      trace,
      projectId: typeof projectId === "string" ? projectId : undefined,
      userId: typeof userId === "string" ? userId : undefined,
      fileInfo: {
        originalFilename: file.name || null,
        contentType: file.type || "application/json",
      },
    };
  }

  // --- application/json ----------------------------------------------------
  if (contentType.includes("application/json")) {
    const text = await req.text();
    // Cheap size guard on the raw request body.
    if (Buffer.byteLength(text, "utf8") > MAX_TRACE_BYTES) {
      throw new TraceUploadError(
        `Request body is too large. Limit is ${MAX_TRACE_BYTES} bytes.`,
        "TRACE_TOO_LARGE",
        413,
      );
    }

    const body = parseJsonOrThrow(text);
    if (body !== null && typeof body === "object" && !Array.isArray(body)) {
      const obj = body as Record<string, unknown>;
      // Wrapper form { trace, projectId?, userId? } vs. the raw trace itself.
      // We treat it as a wrapper only when a `trace` key is present.
      if ("trace" in obj) {
        return {
          trace: obj.trace,
          projectId: typeof obj.projectId === "string" ? obj.projectId : undefined,
          userId: typeof obj.userId === "string" ? obj.userId : undefined,
        };
      }
    }
    // Otherwise the whole body is the trace.
    return { trace: body };
  }

  throw new TraceUploadError(
    "Content-Type must be application/json or multipart/form-data.",
    "UNSUPPORTED_CONTENT_TYPE",
    415,
  );
}

export async function POST(req: NextRequest) {
  try {
    const parsed = await parseRequest(req);

    // Resolve the owning user (body/form field or x-user-id header).
    const userId = resolveUserId(req, parsed.userId);
    if (!userId) {
      return NextResponse.json(
        { error: "Missing user identity. Provide 'userId' or an 'x-user-id' header." },
        { status: 401 },
      );
    }

    // Delegate validation + persistence to the service.
    const result = await uploadTrace(parsed.trace, userId, parsed.projectId, parsed.fileInfo);

    return NextResponse.json(
      {
        ok: true,
        trace: {
          id: result.id,
          sessionId: result.sessionId,
          taskSummary: result.taskSummary,
          projectId: result.projectId,
          stepCount: result.stepCount,
          hasTokenUsage: result.hasTokenUsage,
          byteSize: result.byteSize,
          createdAt: result.createdAt,
        },
      },
      { status: 201 },
    );
  } catch (err) {
    // Typed pipeline errors carry their own HTTP status and a safe message.
    if (err instanceof TraceUploadError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    }
    // Anything else: log the message only (never the trace content) and 500.
    const message = err instanceof Error ? err.message : "Unknown error";
    console.error("Trace upload error:", message);
    return NextResponse.json({ error: "Internal server error." }, { status: 500 });
  }
}
