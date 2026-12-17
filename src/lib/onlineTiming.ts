/**
 * Timing of online game requests, split into server processing (Server-Timing header of the
 * Edge Function) and the rest of the round trip (network, gateway, preflight).
 * Logged with console.debug only when localStorage 'flagora:perf' is '1'.
 */
export type OnlineCall = 'run-start' | 'run-answer' | 'run-next' | 'run-hint' | 'run-submit';

export interface OnlineTiming {
  call: OnlineCall;
  ok: boolean;
  totalMs: number;
  /** Processing time reported by the Edge Function; null when the header is missing. */
  serverMs: number | null;
  /** Round trip minus server processing; null when the server time is unknown. */
  networkMs: number | null;
}

const MAX_RECENT = 50;
const recent: OnlineTiming[] = [];
const estimates = new Map<OnlineCall, number>();

/** Reads the `total` entry of a Server-Timing header, e.g. "auth;dur=80, total;dur=210.5". */
export function parseServerTiming(header: string | null | undefined): number | null {
  if (!header || header.length > 1000) return null;
  for (const part of header.split(',')) {
    const [name, ...params] = part.split(';');
    if (name.trim() !== 'total') continue;
    for (const param of params) {
      const match = /^\s*dur=(\d{1,6}(?:\.\d+)?)\s*$/.exec(param);
      if (match) return Number(match[1]);
    }
  }
  return null;
}

export function nowMs(): number {
  return typeof globalThis.performance?.now === 'function' ? globalThis.performance.now() : Date.now();
}

export function recordOnlineTiming(call: OnlineCall, totalMs: number, serverTimingHeader: string | null | undefined, ok: boolean): OnlineTiming {
  const serverMs = parseServerTiming(serverTimingHeader);
  const total = Math.max(0, Math.round(totalMs));
  const timing: OnlineTiming = {
    call,
    ok,
    totalMs: total,
    serverMs: serverMs === null ? null : Math.round(serverMs),
    networkMs: serverMs === null ? null : Math.max(0, total - Math.round(serverMs)),
  };
  recent.push(timing);
  if (recent.length > MAX_RECENT) recent.shift();
  if (ok) {
    const previous = estimates.get(call);
    estimates.set(call, previous === undefined ? total : previous * 0.7 + total * 0.3);
  }
  if (perfLoggingEnabled()) {
    console.debug(`FLAGORA timing ${call}: ${total} ms gesamt, Server ${timing.serverMs ?? '?'} ms, Netzwerk ${timing.networkMs ?? '?'} ms${ok ? '' : ' (Fehler)'}`);
  }
  return timing;
}

/** Smoothed duration of successful calls, clamped to a sane range; `fallback` before the first measurement. */
export function expectedOnlineMs(call: OnlineCall, fallback: number): number {
  const value = estimates.get(call) ?? fallback;
  return Math.min(2000, Math.max(100, value));
}

export function onlineTimings(): readonly OnlineTiming[] {
  return recent.slice();
}

export function resetOnlineTimings(): void {
  recent.length = 0;
  estimates.clear();
}

function perfLoggingEnabled(): boolean {
  try {
    return globalThis.localStorage?.getItem('flagora:perf') === '1';
  } catch {
    return false;
  }
}
