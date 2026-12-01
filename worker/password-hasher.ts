import { hashPassword, verifyPassword } from './security.ts';

// Private Durable Object binding: no public route, storage, or credential logging.
// Serialize memory-hard derivations so simultaneous sign-ins cannot multiply memory use.
export class PasswordHasher {
 private pending: Promise<void> = Promise.resolve();
 fetch(request: Request): Promise<Response> {
  const response = this.pending.then(() => this.handle(request));
  this.pending = response.then(() => undefined, () => undefined);
  return response;
 }
 private async handle(request: Request): Promise<Response> {
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const raw = await request.text();
  if (raw.length > 2048) return new Response('Request too large', { status: 413 });
  let input: Record<string, unknown>;
  try { input = JSON.parse(raw); } catch { return new Response('Invalid JSON', { status: 400 }); }
  if (!input || typeof input !== 'object' || Array.isArray(input) || typeof input['password'] !== 'string' || input['password'].length > 128) return new Response('Invalid password input', { status: 400 });
  const path = new URL(request.url).pathname;
  if (path === '/hash') return Response.json({ hash: await hashPassword(input['password']) });
  if (path === '/verify' && typeof input['hash'] === 'string' && input['hash'].length < 256) return Response.json({ valid: await verifyPassword(input['password'], input['hash']) });
  return new Response('Invalid password operation', { status: 400 });
 }
}
