import type { Env } from './types.ts';

async function request(env: Env, operation: string, password: string, hash?: string) {
 if (!env.PASSWORD_HASHER) throw new Error('Password service binding is not configured.');
 const service = env.PASSWORD_HASHER.get(env.PASSWORD_HASHER.idFromName('passwords-v1'));
 const response = await service.fetch(new Request('https://password.internal/' + operation, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password, hash }),
 }));
 if (!response.ok) throw new Error('Password service is unavailable.');
 return response.json() as Promise<{ hash?: string; valid?: boolean }>;
}
export async function createPasswordHash(env: Env, password: string): Promise<string> {
 const result = await request(env, 'hash', password);
 if (!result.hash) throw new Error('Password service returned an invalid hash.');
 return result.hash;
}
export async function checkPassword(env: Env, password: string, hash: string): Promise<boolean> {
 const result = await request(env, 'verify', password, hash);
 if (typeof result.valid !== 'boolean') throw new Error('Password service returned an invalid verification result.');
 return result.valid;
}
