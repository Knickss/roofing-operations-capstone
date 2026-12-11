type ApiErrorBody = { error?: string };

export function getApiErrorMessage(body: unknown, fallback: string): string {
  if (
    typeof body === "object" &&
    body !== null &&
    "error" in body &&
    typeof (body as ApiErrorBody).error === "string"
  ) {
    return (body as ApiErrorBody).error!;
  }

  return fallback;
}

export async function readJsonArrayResponse<T>(
  res: Response,
  fallbackMessage: string,
): Promise<{ ok: true; data: T[] } | { ok: false; error: string }> {
  let body: unknown;

  try {
    body = await res.json();
  } catch {
    return { ok: false, error: fallbackMessage };
  }

  if (!res.ok) {
    return { ok: false, error: getApiErrorMessage(body, fallbackMessage) };
  }

  if (!Array.isArray(body)) {
    return { ok: false, error: fallbackMessage };
  }

  return { ok: true, data: body as T[] };
}

export async function readJsonObjectResponse<T>(
  res: Response,
  fallbackMessage: string,
): Promise<{ ok: true; data: T } | { ok: false; error: string; status: number; code?: string }> {
  let body: unknown;

  try {
    body = await res.json();
  } catch {
    return { ok: false, error: fallbackMessage, status: res.status };
  }

  if (!res.ok) {
    return {
      ok: false,
      error: getApiErrorMessage(body, fallbackMessage),
      status: res.status,
      ...(typeof body === "object" && body !== null && "code" in body && typeof body.code === "string" ? { code: body.code } : {}),
    };
  }

  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, error: fallbackMessage, status: res.status };
  }

  return { ok: true, data: body as T };
}
