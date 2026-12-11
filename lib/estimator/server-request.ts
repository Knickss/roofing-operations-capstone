import "server-only";

import { NextResponse } from "next/server";
import { EstimatorValidationError } from "./types";
import { RequestValidationError } from "./request";
import { ESTIMATOR_LIMITS } from "./limits";

export class EstimatorRequestTooLargeError extends RequestValidationError {
  constructor() {
    super(`Estimator request body must not exceed ${ESTIMATOR_LIMITS.requestBytes} bytes.`);
  }
}

export async function readEstimatorJsonRequest(request: Request): Promise<unknown> {
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    reader = request.body?.getReader();
    if (!reader) throw new RequestValidationError("Malformed JSON request body.");
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > ESTIMATOR_LIMITS.requestBytes) {
        // Do not let a failed cancellation turn a byte-limit error into a 500.
        await reader.cancel().catch(() => undefined);
        throw new EstimatorRequestTooLargeError();
      }
      chunks.push(value);
    }
    return JSON.parse(new TextDecoder().decode(Buffer.concat(chunks, size)));
  } catch (error) {
    if (error instanceof EstimatorRequestTooLargeError) throw error;
    throw new RequestValidationError("Malformed JSON request body.");
  } finally {
    reader?.releaseLock();
  }
}

export async function readJsonRequest(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new RequestValidationError("Malformed JSON request body.");
  }
}

export function validationErrorResponse(error: unknown): NextResponse | null {
  if (
    error instanceof EstimatorValidationError ||
    error instanceof RequestValidationError
  ) {
    return NextResponse.json(
      { error: error.message, issues: error.issues },
      { status: error instanceof EstimatorRequestTooLargeError ? 413 : 400 },
    );
  }
  return null;
}
