import type { Env, User } from './types.ts';
import { digest, temporaryPassword, token } from './security.ts';
import { createPasswordHash, checkPassword } from './password-service.ts';
export { PasswordHasher } from './password-hasher.ts';

class ApiError extends Error {
 status: number;
 constructor(status: number, message: string) { super(message); this.status = status; }
}
const sessionLife = 12 * 60 * 60 * 1000;
const userFields = 'id, first_name, last_name, email, role, active, must_change_password';
const matchFields = `m.*, h.name AS home_name, h.abbreviation AS home_abbr, h.logo AS home_logo, h.color AS home_color,
 a.name AS away_name, a.abbreviation AS away_abbr, a.logo AS away_logo, a.color AS away_color`;
const matchFrom = 'FROM matches m JOIN teams h ON h.id=m.home_team_id JOIN teams a ON a.id=m.away_team_id';
function json(data: unknown, status = 200, extra: Record<string, string> = {}): Response {
 return new Response(JSON.stringify(data), { status, headers: {
  'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store',
  'x-content-type-options': 'nosniff', ...extra,
 } });
}
function fail(status: number, message: string): never { throw new ApiError(status, message); }
function text(value: unknown, label: string, max = 120): string {
 if (typeof value !== 'string' || !value.trim() || value.trim().length > max) fail(400, `${label} is required (maximum ${max} characters).`);
 return value.trim();
}
function integer(value: unknown, label: string): number {
 if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) fail(400, `${label} must be a positive integer.`);
 return value;
}
function email(value: unknown): string {
 const result = text(value, 'Email', 180).toLowerCase();
 if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result)) fail(400, 'Enter a valid email address.');
 return result;
}
function password(value: unknown): string {
 if (typeof value !== 'string' || value.length < 4 || value.length > 128) fail(400, 'Use a password between 4 and 128 characters.');
 return value;
}
function sessionToken(request: Request): string {
 const value = request.headers.get('cookie')?.split(';').map(c => c.trim()).find(c => c.startsWith('mipl_session='))?.slice(13) ?? '';
 return /^[a-f0-9]{64}$/.test(value) ? value : '';
}
function cookie(request: Request, value: string, expires = false): string {
 return `mipl_session=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${expires ? 0 : sessionLife / 1000}${new URL(request.url).protocol === 'https:' ? '; Secure' : ''}`;
}
async function body(request: Request): Promise<Record<string, unknown>> {
 if (!request.headers.get('content-type')?.includes('application/json')) fail(415, 'Send JSON content.');
 const raw = await request.text();
 if (raw.length > 16000) fail(413, 'Request is too large.');
 let value: unknown;
 try { value = JSON.parse(raw); } catch { fail(400, 'Invalid JSON.'); }
 if (!value || typeof value !== 'object' || Array.isArray(value)) fail(400, 'Expected a JSON object.');
 return value as Record<string, unknown>;
}
async function loggedIn(request: Request, env: Env): Promise<User> {
 const value = sessionToken(request);
 if (!value) fail(401, 'Please sign in to continue.');
 const user = await env.DB.prepare(`SELECT ${userFields.split(', ').map(f => 'u.' + f).join(', ')}
  FROM users u JOIN sessions s ON s.user_id=u.id WHERE s.token_hash=? AND s.expires_at>? AND u.active=1`)
  .bind(digest(value), Date.now()).first<User>();
 if (!user) fail(401, 'Your session has expired. Please sign in again.');
 return user;
}
function requireAdmin(user: User): void { if (user.role !== 'admin') fail(403, 'Administrator access is required.'); }
async function createSession(request: Request, env: Env, userId: number): Promise<string> {
 const value = token();
 await env.DB.batch([
  env.DB.prepare('DELETE FROM sessions WHERE expires_at<=?').bind(Date.now()),
  env.DB.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').bind(digest(value), userId, Date.now() + sessionLife),
 ]);
 return cookie(request, value);
}
async function matchById(env: Env, id: number): Promise<Record<string, any>> {
 const match = await env.DB.prepare(`SELECT ${matchFields} ${matchFrom} WHERE m.id=?`).bind(id).first<Record<string, any>>();
 if (!match) fail(404, 'Match not found.');
 return match;
}
async function fixturePayload(input: Record<string, unknown>, env: Env) {
 const home = integer(input['home_team_id'], 'Home team');
 const away = integer(input['away_team_id'], 'Away team');
 if (home === away) fail(400, 'Choose two different teams.');
 const count = await env.DB.prepare('SELECT COUNT(*) AS total FROM teams WHERE id IN (?,?) AND active=1 AND competition=?').bind(home, away, 'IPL').first<{ total: number }>();
 if (count?.total !== 2) fail(400, 'Choose two active IPL teams.');
 const starts = integer(input['starts_at'], 'Start time');
 if (starts > Date.now() + 3 * 366 * 86400000) fail(400, 'Start time is too far in the future.');
 const points = integer(input['points'], 'Points');
 if (![1, 3, 5].includes(points)) fail(400, 'Points must be 1, 3 or 5.');
 return { home, away, starts, points, venue: text(input['venue'], 'Venue', 180) };
}

async function api(request: Request, env: Env): Promise<Response> {
 const url = new URL(request.url);
 const path = url.pathname.replace(/\/$/, '');
 const method = request.method;
 if (!['GET', 'POST', 'PUT', 'DELETE'].includes(method)) fail(405, 'Method not allowed.');
 if (method !== 'GET') {
  const origin = request.headers.get('origin');
  const localOrigins = env.APP_ENV === 'development' ? ['http://localhost:4201', 'http://127.0.0.1:4201'] : [];
  if (origin && origin !== url.origin && !localOrigins.includes(origin)) fail(403, 'Request origin is not allowed.');
  if (request.headers.get('sec-fetch-site') === 'cross-site') fail(403, 'Cross-site requests are not allowed.');
 }
 if (path === '/api/health' && method === 'GET') {
  await env.DB.prepare('SELECT 1').first();
  return json({ ok: true, name: 'mIPL' });
 }
 if (path === '/api/auth/login' && method === 'POST') {
  const input = await body(request);
  const address = email(input['email']);
  const given = typeof input['password'] === 'string' && input['password'].length <= 128 ? input['password'] : '';
  const ip = request.headers.get('cf-connecting-ip') || 'local';
  const keys = [digest('ip:' + ip), digest('email:' + address)];
  for (const key of keys) {
   const attempt = await env.DB.prepare('SELECT failures,reset_at FROM login_attempts WHERE key=?').bind(key).first<{ failures: number; reset_at: number }>();
   if (attempt && attempt.reset_at > Date.now() && attempt.failures >= 10) fail(429, 'Too many sign-in attempts. Please wait 15 minutes.');
  }
  const found = await env.DB.prepare(`SELECT ${userFields}, password_hash FROM users WHERE email=? COLLATE NOCASE`).bind(address).first<User & { password_hash: string }>();
  // The same password work is performed for missing and inactive accounts.
  const valid = await checkPassword(env, given, found?.password_hash ?? `scrypt-v1$${'0'.repeat(32)}$${'0'.repeat(64)}`);
  if (!found || !found.active || !valid) {
   const now = Date.now();
   await env.DB.batch(keys.map(key => env.DB.prepare(`INSERT INTO login_attempts(key,failures,reset_at) VALUES(?,1,?)
    ON CONFLICT(key) DO UPDATE SET failures=CASE WHEN reset_at<=? THEN 1 ELSE failures+1 END,
    reset_at=CASE WHEN reset_at<=? THEN excluded.reset_at ELSE reset_at END`).bind(key, now + 900000, now, now)));
   fail(401, 'Email or password is incorrect.');
  }
  await env.DB.batch([
   env.DB.prepare('DELETE FROM login_attempts WHERE key IN (?,?) OR reset_at<=?').bind(...keys, Date.now()),
  ]);
  const { password_hash: _hash, ...user } = found;
  return json({ user, localPreview: env.APP_ENV === 'development' }, 200, { 'set-cookie': await createSession(request, env, user.id) });
 }
 const user = await loggedIn(request, env);
 if (path === '/api/auth/me' && method === 'GET') return json({ user, localPreview: env.APP_ENV === 'development', serverTime: Date.now() });
 if (path === '/api/auth/logout' && method === 'POST') {
  await env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(digest(sessionToken(request))).run();
  return json({ ok: true }, 200, { 'set-cookie': cookie(request, '', true) });
 }
 if (path === '/api/auth/password' && method === 'POST') {
  const input = await body(request);
  const next = password(input['newPassword']);
  const current = typeof input['currentPassword'] === 'string' && input['currentPassword'].length <= 128 ? input['currentPassword'] : '';
  const stored = await env.DB.prepare('SELECT password_hash FROM users WHERE id=?').bind(user.id).first<{ password_hash: string }>();
  if (!stored || !await checkPassword(env, current, stored.password_hash)) fail(400, 'Current password is incorrect.');
  if (current === next) fail(400, 'Choose a different password from the temporary or current password.');
  const hash = await createPasswordHash(env, next);
  const nextToken = token();
  await env.DB.batch([
   env.DB.prepare('UPDATE users SET password_hash=?,must_change_password=0,updated_at=? WHERE id=?').bind(hash, Date.now(), user.id),
   env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(user.id),
   env.DB.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').bind(digest(nextToken), user.id, Date.now() + sessionLife),
  ]);
  return json({ user: { ...user, must_change_password: 0 } }, 200, { 'set-cookie': cookie(request, nextToken) });
 }
 if (user.must_change_password) fail(403, 'PASSWORD_CHANGE_REQUIRED');
 if (path === '/api/teams' && method === 'GET') {
  const all = user.role === 'admin' && url.searchParams.get('all') === '1';
  const { results } = await env.DB.prepare(`SELECT * FROM teams ${all ? '' : "WHERE active=1 AND competition='IPL'"} ORDER BY id`).all();
  return json({ items: results });
 }
 if (path === '/api/venues' && method === 'GET') return json({ items: (await env.DB.prepare('SELECT * FROM venues ORDER BY name').all()).results });
 if (path === '/api/matches' && method === 'GET') {
  const { results } = await env.DB.prepare(`SELECT ${matchFields}, p.team_id AS my_team_id,p.attempts AS my_attempts
   ${matchFrom} LEFT JOIN picks p ON p.match_id=m.id AND p.user_id=? ORDER BY m.starts_at ASC LIMIT 500`).bind(user.id).all();
  return json({ items: results, serverTime: Date.now() });
 }
 if (path === '/api/leaderboard' && method === 'GET') {
  const { results } = await env.DB.prepare(`SELECT u.id,u.first_name,u.last_name,
   COALESCE(SUM(CASE WHEN m.status='completed' AND m.winner_team_id=p.team_id THEN m.points ELSE 0 END),0) AS points,
   SUM(CASE WHEN m.status='completed' AND m.winner_team_id=p.team_id THEN 1 ELSE 0 END) AS wins,
   COUNT(p.match_id) AS picks FROM users u LEFT JOIN picks p ON p.user_id=u.id LEFT JOIN matches m ON m.id=p.match_id
   WHERE u.active=1 GROUP BY u.id ORDER BY points DESC,wins DESC,u.id ASC`).all<Record<string, any>>();
  let rank = 0; let last: string | null = null;
  const items = results.map((row, i) => { const key = String(row['points']); if (key !== last) rank = i + 1; last = key; return { ...row, rank }; });
  return json({ items });
 }
 if (path === '/api/me/history' && method === 'GET') {
  const { results } = await env.DB.prepare(`SELECT ${matchFields},p.team_id,p.attempts,p.updated_at AS picked_at,
   CASE WHEN m.status='completed' AND m.winner_team_id=p.team_id THEN m.points ELSE 0 END AS earned
   ${matchFrom} JOIN picks p ON p.match_id=m.id WHERE p.user_id=? ORDER BY m.starts_at DESC`).bind(user.id).all();
  return json({ items: results });
 }
 const matchAction = path.match(/^\/api\/matches\/(\d+)\/(pick|selections)$/);
 if (matchAction) {
  const id = integer(Number(matchAction[1]), 'Match');
  const match = await matchById(env, id);
  if (matchAction[2] === 'selections' && method === 'GET') {
   if (user.role !== 'admin' && Date.now() < match['starts_at']) fail(403, 'Selections are revealed when the match starts.');
   const { results } = await env.DB.prepare(`SELECT u.id,u.first_name,u.last_name,p.team_id,p.attempts,
    t.name AS team_name,t.abbreviation,t.logo,t.color FROM users u LEFT JOIN picks p ON p.user_id=u.id AND p.match_id=?
    LEFT JOIN teams t ON t.id=p.team_id WHERE u.active=1 ORDER BY u.first_name,u.id`).bind(id).all();
   return json({ match, items: results });
  }
  if (matchAction[2] === 'pick' && method === 'POST') {
   const input = await body(request); const team = integer(input['team_id'], 'Team'); const now = Date.now();
   if (match['status'] !== 'scheduled' || match['starts_at'] <= now) fail(409, 'Selections are locked for this match.');
   if (![match['home_team_id'], match['away_team_id']].includes(team)) fail(400, 'Choose a team playing in this match.');
   const result = await env.DB.prepare(`INSERT INTO picks(match_id,user_id,team_id,attempts,updated_at)
    SELECT id,?,?,1,? FROM matches WHERE id=? AND status='scheduled' AND starts_at>? AND ? IN(home_team_id,away_team_id)
    ON CONFLICT(match_id,user_id) DO UPDATE SET team_id=excluded.team_id,attempts=picks.attempts+1,updated_at=excluded.updated_at
    WHERE picks.attempts<3 RETURNING *`).bind(user.id, team, now, id, now, team).first();
   if (!result) fail(409, 'Selection is locked or all three submissions have been used.');
   return json({ pick: result });
  }
 }
 if (path.startsWith('/api/admin/')) {
  requireAdmin(user);
  if (path === '/api/admin/users' && method === 'GET') return json({ items: (await env.DB.prepare(`SELECT ${userFields} FROM users ORDER BY id`).all()).results });
  if (path === '/api/admin/users' && method === 'POST') {
   const input = await body(request); const temporary = temporaryPassword();
   const result = await env.DB.prepare(`INSERT INTO users(first_name,last_name,email,password_hash,role,active,must_change_password,created_at,updated_at)
    VALUES(?,?,?,?,'player',1,1,?,?)`).bind(text(input['first_name'], 'First name', 50), String(input['last_name'] ?? '').trim().slice(0, 50), email(input['email']), await createPasswordHash(env, temporary), Date.now(), Date.now()).run();
   return json({ id: result.meta.last_row_id, temporaryPassword: temporary }, 201);
  }
  const account = path.match(/^\/api\/admin\/users\/(\d+)(\/reset-password)?$/);
  if (account) {
   const id = integer(Number(account[1]), 'User');
   const target = await env.DB.prepare('SELECT id,role FROM users WHERE id=?').bind(id).first<{ id: number; role: string }>();
   if (!target) fail(404, 'User not found.');
   if (account[2] && method === 'POST') {
    if (id === user.id) fail(400, 'Use your own password-change form for this account.');
    const temporary = temporaryPassword();
    await env.DB.batch([
     env.DB.prepare('UPDATE users SET password_hash=?,must_change_password=1,updated_at=? WHERE id=?').bind(await createPasswordHash(env, temporary), Date.now(), id),
     env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(id),
    ]);
    return json({ temporaryPassword: temporary });
   }
   if (!account[2] && method === 'PUT') {
    const input = await body(request);
    if (typeof input['active'] !== 'boolean') fail(400, 'Choose an account status.');
    if (target.role === 'admin' && !input['active']) fail(400, 'The administrator account must stay active.');
    await env.DB.batch([
     env.DB.prepare('UPDATE users SET first_name=?,last_name=?,email=?,active=?,updated_at=? WHERE id=?').bind(text(input['first_name'], 'First name', 50), String(input['last_name'] ?? '').trim().slice(0, 50), email(input['email']), input['active'] ? 1 : 0, Date.now(), id),
     ...(!input['active'] ? [env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(id)] : []),
    ]);
    return json({ ok: true });
   }
   if (!account[2] && method === 'DELETE') {
    if (target.role === 'admin') fail(400, 'The administrator account cannot be deactivated.');
    await env.DB.batch([env.DB.prepare('UPDATE users SET active=0,updated_at=? WHERE id=?').bind(Date.now(), id), env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(id)]);
    return json({ ok: true });
   }
  }
  if (path === '/api/admin/matches' && method === 'POST') {
   const value = await fixturePayload(await body(request), env);
   if (value.starts <= Date.now()) fail(400, 'Schedule a new match in the future.');
   const result = await env.DB.prepare(`INSERT INTO matches(home_team_id,away_team_id,venue,starts_at,points,created_at,updated_at) VALUES(?,?,?,?,?,?,?)`)
    .bind(value.home, value.away, value.venue, value.starts, value.points, Date.now(), Date.now()).run();
   return json({ id: result.meta.last_row_id }, 201);
  }
  const fixture = path.match(/^\/api\/admin\/matches\/(\d+)(\/result)?$/);
  if (fixture) {
   const id = integer(Number(fixture[1]), 'Match'); const current = await matchById(env, id);
   if (fixture[2] && method === 'POST') {
    const input = await body(request); const state = input['status'];
    if (!['completed', 'draw', 'cancelled', 'scheduled'].includes(String(state))) fail(400, 'Choose a valid result.');
    if ((state === 'completed' || state === 'draw') && current['starts_at'] > Date.now()) fail(409, 'Record a result after the match has started.');
    const winner = state === 'completed' ? integer(input['winner_team_id'], 'Winning team') : null;
    if (winner !== null && ![current['home_team_id'], current['away_team_id']].includes(winner)) fail(400, 'Winner must be a team playing in this match.');
    await env.DB.batch([
     env.DB.prepare(`INSERT INTO result_audit(match_id,admin_id,old_status,old_winner_id,new_status,new_winner_id,changed_at)
      SELECT id,?,status,winner_team_id,?,?,? FROM matches WHERE id=? AND (status<>? OR COALESCE(winner_team_id,0)<>COALESCE(?,0))`).bind(user.id, state, winner, Date.now(), id, state, winner),
     env.DB.prepare('UPDATE matches SET status=?,winner_team_id=?,updated_at=? WHERE id=?').bind(state, winner, Date.now(), id),
    ]);
    return json({ ok: true });
   }
   if (!fixture[2] && method === 'PUT') {
    if (current['status'] !== 'scheduled') fail(409, 'Only scheduled fixtures can be edited. Correct the result separately.');
    const value = await fixturePayload(await body(request), env);
    const picks = await env.DB.prepare('SELECT COUNT(*) AS total FROM picks WHERE match_id=?').bind(id).first<{ total: number }>();
    if (picks?.total && (value.home !== current['home_team_id'] || value.away !== current['away_team_id'])) fail(409, 'Teams cannot change after players have submitted picks. Cancel the fixture and create a new one.');
    const saved = await env.DB.prepare(`UPDATE matches SET home_team_id=?,away_team_id=?,venue=?,starts_at=?,points=?,updated_at=?
     WHERE id=? AND status='scheduled' AND (NOT EXISTS(SELECT 1 FROM picks WHERE match_id=?) OR (home_team_id=? AND away_team_id=?))`)
     .bind(value.home, value.away, value.venue, value.starts, value.points, Date.now(), id, id, value.home, value.away).run();
    if (!saved.meta.changes) fail(409, 'The fixture changed while saving. Refresh and try again.');
    return json({ ok: true });
   }
   if (!fixture[2] && method === 'DELETE') {
    if (current['status'] !== 'scheduled') fail(409, 'Completed fixtures are retained as history.');
    const count = await env.DB.prepare('SELECT COUNT(*) AS total FROM picks WHERE match_id=?').bind(id).first<{ total: number }>();
    if (count?.total) fail(409, 'This match has picks. Cancel it to preserve player history.');
    const removed = await env.DB.prepare(`DELETE FROM matches WHERE id=? AND status='scheduled' AND NOT EXISTS(SELECT 1 FROM picks WHERE match_id=?)`).bind(id, id).run();
    if (!removed.meta.changes) fail(409, 'This fixture now has picks or a result. Cancel it instead.');
    return json({ ok: true });
   }
  }
  const teamPath = path.match(/^\/api\/admin\/teams(?:\/(\d+))?$/);
  if (teamPath && (method === 'POST' || method === 'PUT')) {
   const input = await body(request);
   const values = [text(input['name'], 'Team name', 100), text(input['abbreviation'], 'Abbreviation', 8).toUpperCase()];
   const color = typeof input['color'] === 'string' && /^#[a-f0-9]{6}$/i.test(input['color']) ? input['color'] : '#77e899';
   const active = input['active'] === true ? 1 : 0;
   if (method === 'POST' && !teamPath[1]) {
    const result = await env.DB.prepare('INSERT INTO teams(name,abbreviation,color,active,competition) VALUES(?,?,?,?,?)').bind(...values, color, active, 'IPL').run();
    return json({ id: result.meta.last_row_id }, 201);
   }
   if (method === 'PUT' && teamPath[1]) {
    const id = integer(Number(teamPath[1]), 'Team');
    const result = await env.DB.prepare('UPDATE teams SET name=?,abbreviation=?,color=?,active=? WHERE id=?').bind(...values, color, active, id).run();
    if (!result.meta.changes) fail(404, 'Team not found.');
    return json({ ok: true });
   }
  }
  if (teamPath?.[1] && method === 'DELETE') {
   const result = await env.DB.prepare('UPDATE teams SET active=0 WHERE id=?').bind(Number(teamPath[1])).run();
   if (!result.meta.changes) fail(404, 'Team not found.');
   return json({ ok: true });
  }
 }
 fail(404, 'API route not found.');
}

export default {
 async fetch(request: Request, env: Env): Promise<Response> {
  if (!new URL(request.url).pathname.startsWith('/api/')) return env.ASSETS ? env.ASSETS.fetch(request) : new Response('Not found', { status: 404 });
  try { return await api(request, env); }
  catch (error) {
   if (error instanceof ApiError) return json({ error: error.message }, error.status);
   if (error instanceof Error && error.message.includes('UNIQUE constraint failed: users.email')) return json({ error: 'An account with this email already exists.' }, 409);
   console.error('mIPL API error:', error instanceof Error ? error.message : 'Unknown error');
   return json({ error: 'Something went wrong. Please try again.' }, 500);
  }
 },
};
