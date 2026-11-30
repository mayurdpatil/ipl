import { randomBytes, scrypt, timingSafeEqual, createHash } from 'node:crypto';

// OWASP's 16 MiB scrypt configuration. Benchmark edge CPU before Free deployment.
const parameters = { N: 16384, r: 8, p: 5, maxmem: 32 * 1024 * 1024 };
function derive(password: string, salt: Buffer): Promise<Buffer> {
 return new Promise((resolve, reject) => {
  scrypt(password, salt, 32, parameters, (error, key) => error ? reject(error) : resolve(key));
 });
}
export async function hashPassword(password: string): Promise<string> {
 const salt = randomBytes(16);
 const key = await derive(password, salt);
 return `scrypt-v1$${salt.toString('hex')}$${key.toString('hex')}`;
}
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
 const parts = stored.split('$');
 if (parts.length !== 3 || parts[0] !== 'scrypt-v1' || !/^[a-f0-9]{32}$/.test(parts[1]) || !/^[a-f0-9]{64}$/.test(parts[2])) return false;
 const key = await derive(password, Buffer.from(parts[1], 'hex'));
 return timingSafeEqual(key, Buffer.from(parts[2], 'hex'));
}
export function token(): string { return randomBytes(32).toString('hex'); }
export function digest(value: string): string { return createHash('sha256').update(value).digest('hex'); }
// League default requested by the owner; accounts must replace it before playing.
export function temporaryPassword(): string { return 'pass'; }
