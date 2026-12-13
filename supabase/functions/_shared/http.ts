export const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

export class ApiError extends Error {
  /** code: optional machine-readable reason for the client, e.g. 'run-over'. */
  constructor(message: string, readonly status = 400, readonly code?: string) {
    super(message);
  }
}

/**
 * Maps the end-of-run reasons raised by issue_game_question and record_game_answer
 * (public.run_session_end_reason) to a 409 for the client; null for other errors.
 */
export function runOverError(message: string): ApiError | null {
  if (message.includes('game over')) return new ApiError('Die Runde ist beendet: Du hast keine Leben mehr.', 409, 'run-over');
  if (message.includes('time limit reached')) return new ApiError('Die Zeit ist abgelaufen. Die Runde ist beendet.', 409, 'run-over');
  return null;
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  const contentLength = Number(request.headers.get('content-length') ?? 0);
  if (contentLength > 262_144) throw new ApiError('Anfrage ist zu groß.', 413);
  let value: unknown;
  try {
    value = await request.json();
  } catch {
    throw new ApiError('Ungültiger JSON-Inhalt.');
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new ApiError('Ungültige Anfrage.');
  return value as Record<string, unknown>;
}

export function handleError(error: unknown): Response {
  if (error instanceof ApiError) return jsonResponse(error.code ? { error: error.message, code: error.code } : { error: error.message }, error.status);
  console.error('FLAGORA online request failed', error);
  return jsonResponse({ error: 'Die Online-Anfrage konnte nicht verarbeitet werden.' }, 500);
}
