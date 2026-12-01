export interface Statement {
 bind(...values: unknown[]): Statement;
 first<T = Record<string, unknown>>(): Promise<T | null>;
 all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
 run(): Promise<{ meta: { changes: number; last_row_id?: number } }>;
}
export interface Database {
 prepare(sql: string): Statement;
 batch(statements: Statement[]): Promise<unknown[]>;
}
export interface Env {
 DB: Database;
 PASSWORD_HASHER?: { idFromName(name: string): unknown; get(id: unknown): { fetch(request: Request): Promise<Response> } };
 ASSETS?: { fetch(request: Request): Promise<Response> };
 APP_ENV?: string;
}
export interface User {
 id: number; first_name: string; last_name: string; email: string;
 role: 'admin' | 'player'; active: number; must_change_password: number;
}
