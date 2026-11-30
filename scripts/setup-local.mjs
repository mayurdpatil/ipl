import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { hashPassword,temporaryPassword } from '../worker/security.ts';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
process.chdir(root);
const args=process.argv.slice(2);
const sourceIndex=args.indexOf('--source');
const source=sourceIndex>=0?args[sourceIndex+1]:'/Users/saku/Downloads/u947287113_db.sql';
const production=args.includes('--production-export');
const privateDir=path.join(root,'.local');await fs.mkdir(privateDir,{recursive:true,mode:0o700});
const marker=path.join(privateDir,'setup-complete.json');
if(!production){try{await fs.access(marker);console.log('Local database is already initialized. No data was changed.');process.exit(0);}catch{}}
const parsed=spawnSync('python3',['scripts/extract-legacy.py',source],{encoding:'utf8'});
if(parsed.status!==0)throw Error(parsed.stderr||'Legacy import failed.');
const legacy=JSON.parse(parsed.stdout);
const sql=(value)=>value===null?'NULL':typeof value==='number'?String(value):"'"+String(value).replaceAll("'","''")+"'";
const insert=(table,row)=>`INSERT INTO ${table} (${Object.keys(row).join(',')}) VALUES (${Object.values(row).map(sql).join(',')});`;
const statements=[];const credentials=[];const now=Date.now();
for(const user of legacy.users){const password=temporaryPassword();statements.push(insert('users',{...user,password_hash:await hashPassword(password),must_change_password:1,created_at:now,updated_at:now}));credentials.push({...user,password});}
for(const team of legacy.teams)statements.push(insert('teams',team));
for(const venue of legacy.venues)statements.push(insert('venues',venue));
if(!production){
 const fixtures=[{home_team_id:1,away_team_id:5,venue:'Wankhede Stadium · Mumbai',starts_at:now+3*3600000,points:3},{home_team_id:7,away_team_id:4,venue:'M. Chinnaswamy Stadium · Bengaluru',starts_at:now+27*3600000,points:1},{home_team_id:6,away_team_id:31,venue:'Sawai Mansingh Stadium · Jaipur',starts_at:now+51*3600000,points:5}];
 for(const match of fixtures)statements.push(insert('matches',{...match,status:'scheduled',winner_team_id:null,created_at:now,updated_at:now}));
}
const prefix=production?'production':'local';
const seedFile=path.join(privateDir,`${prefix}-import.sql`);
await fs.writeFile(seedFile,statements.join('\n')+'\n',{mode:0o600});
await fs.writeFile(path.join(privateDir,`${prefix}-credentials.json`),JSON.stringify(credentials,null,2)+'\n',{mode:0o600});
const lines=['mIPL temporary access — private, do not commit or share publicly.','Every player must choose a new password after first sign-in.','',...credentials.map(u=>`ID ${u.id} | ${u.role.toUpperCase()} | ${u.active?'ACTIVE':'INACTIVE'} | ${u.first_name} ${u.last_name}\nEmail: ${u.email}\nTemporary password: ${u.password}\n`)];
await fs.writeFile(path.join(privateDir,`${prefix}-credentials.txt`),lines.join('\n'),{mode:0o600});
if(production){console.log('Prepared private production import and new temporary credentials in .local/. Nothing was sent to Cloudflare.');process.exit(0);}
await fs.writeFile('.dev.vars','APP_ENV="development"\n',{mode:0o600});
const node=process.execPath;const cli=path.join(root,'node_modules/wrangler/bin/wrangler.js');
for(const command of [['d1','migrations','apply','mipl-db','--local'],['d1','execute','mipl-db','--local','--file',seedFile]]){
 const result=spawnSync(node,[cli,...command],{stdio:'inherit',env:{...process.env,WRANGLER_SEND_METRICS:'false'}});if(result.status!==0)process.exit(result.status||1);
}
await fs.writeFile(marker,JSON.stringify({createdAt:new Date().toISOString(),users:legacy.users.length,teams:legacy.teams.length,venues:legacy.venues.length,legacyMatchesImported:0,legacyPicksImported:0,localPreviewFixtures:3},null,2)+'\n');
console.log(`Local setup complete: ${legacy.users.length} users, ${legacy.teams.length} teams, ${legacy.venues.length} venues; zero legacy matches/picks/scores.`);
console.log('Private temporary logins: .local/local-credentials.txt (administrator ID 1).');
