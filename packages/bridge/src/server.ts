import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import type { ResumeInput } from '@pac/protocol';
import type { EventLog } from './log.ts';

export interface ServerOptions {
  log: EventLog;
  /** Called with a validated ResumeInput from the client. */
  onResume: (input: ResumeInput) => void;
  /** The built PWA (apps/client/dist). Without it, only the API is served. */
  staticDir?: string;
  heartbeatMs?: number;
}

const MAX_BODY = 64 * 1024;

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
};

/**
 * - `GET /events`: Server-Sent Events, one AG-UI event per message. The whole
 *   log first, then live. Event ids are log positions, so a reconnecting
 *   EventSource (Last-Event-ID) gets only what it missed.
 * - `POST /resume`: the client's ResumeInput, as JSON.
 * - `GET /backend.json`: `{ "backend": "bridge" }`, so the PWA knows to use it.
 * - Anything else: the PWA.
 */
export function createBridgeServer(opts: ServerOptions): Server {
  return createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://bridge');
    if (url.pathname === '/events' && req.method === 'GET') return events(req, res, opts);
    if (url.pathname === '/resume') return void resume(req, res, opts);
    // Tells the PWA it is served by a bridge (and not, say, Netlify).
    if (url.pathname === '/backend.json' && req.method === 'GET') {
      return void res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end('{"backend":"bridge"}');
    }
    if (req.method === 'GET' || req.method === 'HEAD') return void serveStatic(url.pathname, req, res, opts.staticDir);
    res.writeHead(405).end();
  });
}

function events(req: IncomingMessage, res: ServerResponse, opts: ServerOptions): void {
  const last = Number(req.headers['last-event-id']);
  const from = Number.isInteger(last) && last > 0 ? last : 0;
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    // Proxies (Caddy, Tailscale) must not buffer the stream.
    'x-accel-buffering': 'no',
  });
  const send = (e: unknown, index: number) => res.write(`id: ${index + 1}\ndata: ${JSON.stringify(e)}\n\n`);
  opts.log.since(from).forEach((e, i) => send(e, from + i));
  const off = opts.log.on(send);
  const beat = setInterval(() => res.write(': ping\n\n'), opts.heartbeatMs ?? 25_000);
  req.on('close', () => {
    off();
    clearInterval(beat);
  });
}

async function resume(req: IncomingMessage, res: ServerResponse, opts: ServerOptions): Promise<void> {
  if (req.method !== 'POST') return void res.writeHead(405).end();
  // JSON only: a cross-site page can't send it without a CORS preflight, which
  // this server never answers, so the browser never sends the POST. (No Origin
  // check: Tailscale and Caddy sit in front and may rewrite Host.)
  if (!(req.headers['content-type'] ?? '').startsWith('application/json')) return void res.writeHead(415).end();
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > MAX_BODY) return void res.writeHead(413).end();
  }
  let input: unknown;
  try {
    input = JSON.parse(body);
  } catch {
    return void res.writeHead(400).end();
  }
  if (!isResumeInput(input)) return void res.writeHead(400).end();
  opts.onResume(input);
  res.writeHead(204).end();
}

export function isResumeInput(v: unknown): v is ResumeInput {
  if (typeof v !== 'object' || v === null) return false;
  const r = v as Record<string, unknown>;
  return (
    typeof r['threadId'] === 'string' &&
    typeof r['runId'] === 'string' &&
    Array.isArray(r['resume']) &&
    r['resume'].every((e: unknown) => {
      if (typeof e !== 'object' || e === null) return false;
      const x = e as Record<string, unknown>;
      return typeof x['interruptId'] === 'string' && (x['status'] === 'resolved' || x['status'] === 'cancelled');
    })
  );
}

async function serveStatic(pathname: string, req: IncomingMessage, res: ServerResponse, root?: string): Promise<void> {
  if (!root) return void res.writeHead(404).end();
  let rel: string;
  try {
    rel = normalize(decodeURIComponent(pathname)).replace(/^([/\\])+/, '');
  } catch {
    return void res.writeHead(400).end();
  }
  const base = normalize(root + sep);
  let file = join(base, rel);
  if (!file.startsWith(base)) return void res.writeHead(403).end();
  try {
    if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
  } catch {
    // Unknown paths fall back to the app shell.
    file = join(base, 'index.html');
  }
  try {
    const data = await readFile(file);
    res.writeHead(200, {
      'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
      // Vite hashes asset names; the shell must always be fresh.
      'cache-control': file.includes(`${sep}assets${sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch {
    res.writeHead(404).end();
  }
}
