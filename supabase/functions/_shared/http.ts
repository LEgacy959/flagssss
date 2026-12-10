export const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

export class ApiError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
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
  if (error instanceof ApiError) return jsonResponse({ error: error.message }, error.status);
  console.error('FLAGORA online request failed', error);
  return jsonResponse({ error: 'Die Online-Anfrage konnte nicht verarbeitet werden.' }, 500);
}
