import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import worker from '../worker/index.ts';
import {hashPassword} from '../worker/security.ts';
import {PasswordHasher} from '../worker/password-hasher.ts';
import {createPasswordHash,checkPassword} from '../worker/password-service.ts';

class DB {
 constructor(){this.db=new DatabaseSync(':memory:');this.db.exec(fs.readFileSync(new URL('../migrations/0001_schema.sql',import.meta.url),'utf8'));}
 prepare(sql){const db=this.db;return{values:[],bind(...values){this.values=values;return this;},async first(){return db.prepare(sql).get(...this.values)??null;},async all(){return{results:db.prepare(sql).all(...this.values)};},async run(){const result=db.prepare(sql).run(...this.values);return{meta:{changes:Number(result.changes),last_row_id:Number(result.lastInsertRowid)}};}};}
 async batch(statements){this.db.exec('BEGIN IMMEDIATE');try{const output=[];for(const st of statements)output.push(await st.run());this.db.exec('COMMIT');return output;}catch(error){this.db.exec('ROLLBACK');throw error;}}
 close(){this.db.close();}
}
const defaultPassword='pass';
const newPassword='cric';
const passwordHash=await hashPassword(defaultPassword);
async function fixture(){
 const DBInstance=new DB();const hasher=new PasswordHasher();const env={DB:DBInstance,APP_ENV:'development',PASSWORD_HASHER:{idFromName:name=>name,get:()=>hasher}};const now=Date.now();
 for(const [id,first,email,role,active]of[[1,'Admin','admin@example.test','admin',1],[2,'Player','player@example.test','player',1],[3,'Inactive','inactive@example.test','player',0]])DBInstance.db.prepare('INSERT INTO users(id,first_name,email,password_hash,role,active,must_change_password,created_at,updated_at)VALUES(?,?,?,?,?,?,1,?,?)').run(id,first,email,passwordHash,role,active,now,now);
 for(const [id,name,abbr,active]of[[1,'Chennai','CSK',1],[2,'Mumbai','MI',1],[3,'Inactive Team','OLD',0]])DBInstance.db.prepare('INSERT INTO teams(id,name,abbreviation,active)VALUES(?,?,?,?)').run(id,name,abbr,active);
 DBInstance.db.prepare('INSERT INTO matches(id,home_team_id,away_team_id,venue,starts_at,points,created_at,updated_at)VALUES(1,1,2,?,?,3,?,?)').run('Test ground',now+3600000,now,now);
 async function call(path,method='GET',data,cookie='',origin){const response=await worker.fetch(new Request('http://localhost:8787/api'+path,{method,headers:{...(data===undefined?{}:{'content-type':'application/json'}),...(cookie?{cookie}:{}),...(origin?{origin}:{})},body:data===undefined?undefined:JSON.stringify(data)}),env);return{status:response.status,body:await response.json(),cookie:response.headers.get('set-cookie')?.split(';')[0]};}
 async function login(email){const login=await call('/auth/login','POST',{email,password:defaultPassword});assert.equal(login.status,200);const changed=await call('/auth/password','POST',{currentPassword:defaultPassword,newPassword},login.cookie);assert.equal(changed.status,200);return changed.cookie;}
 return{DB:DBInstance,env,call,login,close:()=>DBInstance.close()};
}

test('temporary login must change password before accessing any game data',async()=>{
 const f=await fixture();try{
  const login=await f.call('/auth/login','POST',{email:'player@example.test',password:defaultPassword});assert.equal(login.status,200);assert.ok(login.cookie);assert.equal(login.body.user.must_change_password,1);
  const blocked=await f.call('/matches','GET',undefined,login.cookie);assert.equal(blocked.status,403);assert.equal(blocked.body.error,'PASSWORD_CHANGE_REQUIRED');
  const changed=await f.call('/auth/password','POST',{currentPassword:defaultPassword,newPassword},login.cookie);assert.equal(changed.status,200);assert.notEqual(changed.cookie,login.cookie);
  assert.equal((await f.call('/matches','GET',undefined,changed.cookie)).status,200);
  assert.equal((await f.call('/auth/me','GET',undefined,login.cookie)).status,401);
  assert.equal((await f.call('/auth/login','POST',{email:'player@example.test',password:defaultPassword})).status,401);
 }finally{f.close();}
});
test('inactive accounts and incorrect passwords cannot sign in',async()=>{
 const f=await fixture();try{for(const [email,password]of[['inactive@example.test',defaultPassword],['player@example.test','wrong'],['missing@example.test','wrong']]){const result=await f.call('/auth/login','POST',{email,password});assert.equal(result.status,401);assert.equal(result.body.error,'Email or password is incorrect.');}}finally{f.close();}
});
test('players have three submissions, cannot impersonate another user, and cannot pick outside teams',async()=>{
 const f=await fixture();try{
  const player=await f.login('player@example.test');
  assert.equal((await f.call('/matches/1/pick','POST',{team_id:3},player)).status,400);
  for(let i=1;i<=3;i++){const result=await f.call('/matches/1/pick','POST',{team_id:i%2?1:2,user_id:1},player);assert.equal(result.status,200);assert.equal(result.body.pick.attempts,i);assert.equal(result.body.pick.user_id,2);}
  assert.equal((await f.call('/matches/1/pick','POST',{team_id:2},player)).status,409);
  assert.equal(f.DB.db.prepare('SELECT COUNT(*) AS count FROM picks').get().count,1);
 }finally{f.close();}
});
test('full timestamp lock is enforced by API and picks reveal only after lock except to admin',async()=>{
 const f=await fixture();try{
  const player=await f.login('player@example.test');const admin=await f.login('admin@example.test');
  assert.equal((await f.call('/matches/1/selections','GET',undefined,player)).status,403);
  assert.equal((await f.call('/matches/1/selections','GET',undefined,admin)).status,200);
  f.DB.db.prepare('UPDATE matches SET starts_at=? WHERE id=1').run(Date.now()-1);
  assert.equal((await f.call('/matches/1/pick','POST',{team_id:1},player)).status,409);
  assert.equal((await f.call('/matches/1/selections','GET',undefined,player)).status,200);
 }finally{f.close();}
});
test('concurrent submissions cannot exceed the three-attempt database guard',async()=>{
 const f=await fixture();try{const player=await f.login('player@example.test');const results=await Promise.all(Array.from({length:6},()=>f.call('/matches/1/pick','POST',{team_id:1},player)));assert.equal(results.filter(r=>r.status===200).length,3);assert.equal(f.DB.db.prepare('SELECT attempts FROM picks WHERE user_id=2').get().attempts,3);}finally{f.close();}
});
test('result retries do not duplicate points; corrections, draws and cancellations recalculate',async()=>{
 const f=await fixture();try{
  const player=await f.login('player@example.test');const admin=await f.login('admin@example.test');
  await f.call('/matches/1/pick','POST',{team_id:1},player);
  assert.equal((await f.call('/admin/matches/1/result','POST',{status:'completed',winner_team_id:1},admin)).status,409);
  f.DB.db.prepare('UPDATE matches SET starts_at=? WHERE id=1').run(Date.now()-1000);
  const points=async()=>((await f.call('/leaderboard','GET',undefined,player)).body.items.find(u=>u.id===2).points);
  for(let i=0;i<2;i++){assert.equal((await f.call('/admin/matches/1/result','POST',{status:'completed',winner_team_id:1,points:999},admin)).status,200);assert.equal(await points(),3);}
  assert.equal(f.DB.db.prepare('SELECT COUNT(*) AS count FROM result_audit').get().count,1);
  await f.call('/admin/matches/1/result','POST',{status:'completed',winner_team_id:2},admin);assert.equal(await points(),0);
  for(const status of['draw','cancelled']){assert.equal((await f.call('/admin/matches/1/result','POST',{status},admin)).status,200);assert.equal(await points(),0);}
 }finally{f.close();}
});
test('only admin can manage fixtures and accounts; admin can play and cannot deactivate self',async()=>{
 const f=await fixture();try{
  const player=await f.login('player@example.test');const admin=await f.login('admin@example.test');
  assert.equal((await f.call('/admin/users','GET',undefined,player)).status,403);
  assert.equal((await f.call('/admin/matches','POST',{},player)).status,403);
  assert.equal((await f.call('/matches/1/pick','POST',{team_id:2},admin)).status,200);
  assert.equal((await f.call('/admin/users/1','DELETE',undefined,admin)).status,400);
  const created=await f.call('/admin/users','POST',{first_name:'New Player',last_name:'Test',email:'new@example.test'},admin);assert.equal(created.status,201);assert.equal(created.body.temporaryPassword,'pass');
  assert.equal((await f.call('/auth/login','POST',{email:'new@example.test',password:created.body.temporaryPassword})).body.user.must_change_password,1);
 }finally{f.close();}
});
test('password reset and account deactivation revoke sessions',async()=>{
 const f=await fixture();try{
  let player=await f.login('player@example.test');const admin=await f.login('admin@example.test');
  const reset=await f.call('/admin/users/2/reset-password','POST',{},admin);assert.equal(reset.status,200);assert.equal(reset.body.temporaryPassword,'pass');assert.equal((await f.call('/auth/me','GET',undefined,player)).status,401);
  const login=await f.call('/auth/login','POST',{email:'player@example.test',password:reset.body.temporaryPassword});assert.equal(login.status,200);player=login.cookie;
  assert.equal((await f.call('/admin/users/2','DELETE',undefined,admin)).status,200);
  assert.equal((await f.call('/auth/me','GET',undefined,player)).status,401);
 }finally{f.close();}
});
test('fixture validation protects existing picks and validates teams/points',async()=>{
 const f=await fixture();try{
  const admin=await f.login('admin@example.test');const player=await f.login('player@example.test');
  const payload={home_team_id:1,away_team_id:1,venue:'Ground',starts_at:Date.now()+3600000,points:3};
  assert.equal((await f.call('/admin/matches','POST',payload,admin)).status,400);
  payload.away_team_id=2;payload.points=99;assert.equal((await f.call('/admin/matches','POST',payload,admin)).status,400);
  await f.call('/matches/1/pick','POST',{team_id:1},player);
  assert.equal((await f.call('/admin/matches/1','DELETE',undefined,admin)).status,409);
  const edit={...payload,home_team_id:2,away_team_id:1,points:3};assert.equal((await f.call('/admin/matches/1','PUT',edit,admin)).status,409);
 }finally{f.close();}
});
test('cross-origin mutations are blocked, unknown APIs return JSON, and logout ends session',async()=>{
 const f=await fixture();try{
  const player=await f.login('player@example.test');
  assert.equal((await f.call('/matches/1/pick','POST',{team_id:1},player,'https://other.example')).status,403);
  assert.equal((await f.call('/not-a-route','GET',undefined,player)).status,404);
  assert.equal((await f.call('/auth/logout','POST',{},player)).status,200);
  assert.equal((await f.call('/auth/me','GET',undefined,player)).status,401);
 }finally{f.close();}
});
test('failed sign-ins are rate limited; successful gameplay is not counted as a failed login',async()=>{
 const f=await fixture();try{
  for(let i=0;i<10;i++)assert.equal((await f.call('/auth/login','POST',{email:'player@example.test',password:'wrong'})).status,401);
  assert.equal((await f.call('/auth/login','POST',{email:'player@example.test',password:defaultPassword})).status,429);
 }finally{f.close();}
});

test('password changes accept four simple characters or special characters and reject shorter values',async()=>{
 const f=await fixture();try{
  const login=await f.call('/auth/login','POST',{email:'player@example.test',password:defaultPassword});
  for(const next of['','abc','a'.repeat(129)])assert.equal((await f.call('/auth/password','POST',{currentPassword:defaultPassword,newPassword:next},login.cookie)).status,400);
  assert.equal((await f.call('/auth/password','POST',{currentPassword:defaultPassword,newPassword:defaultPassword},login.cookie)).status,400);
  const changed=await f.call('/auth/password','POST',{currentPassword:defaultPassword,newPassword:'1234'},login.cookie);assert.equal(changed.status,200);
  const special=await f.call('/auth/password','POST',{currentPassword:'1234',newPassword:'a!2?'},changed.cookie);assert.equal(special.status,200);
  assert.equal((await f.call('/auth/login','POST',{email:'player@example.test',password:'a!2?'})).status,200);
 }finally{f.close();}
});

test('private password service validates input and supports existing hashes without a local fallback',async()=>{
 const hasher=new PasswordHasher();const env={PASSWORD_HASHER:{idFromName:name=>name,get:()=>hasher}};
 const hash=await createPasswordHash(env,'1234');assert.match(hash,/^scrypt-v1\$/);
 assert.equal(await checkPassword(env,'1234',hash),true);assert.equal(await checkPassword(env,'nope',hash),false);
 assert.equal(await checkPassword(env,defaultPassword,passwordHash),true);
 await assert.rejects(createPasswordHash({},'1234'),/binding/);
 const invoke=(body,path='/hash')=>hasher.fetch(new Request('https://password.internal'+path,{method:'POST',body}));
 assert.equal((await invoke('{')).status,400);assert.equal((await invoke('null')).status,400);
 assert.equal((await invoke(JSON.stringify({password:'x'.repeat(129)}))).status,400);
 assert.equal((await invoke(JSON.stringify({password:'1234'}),'/unknown')).status,400);
 assert.equal((await hasher.fetch(new Request('https://password.internal/hash'))).status,405);
 assert.equal((await invoke('x'.repeat(2049))).status,413);
});
