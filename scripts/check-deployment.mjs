import fs from 'node:fs';
const config=JSON.parse(fs.readFileSync(new URL('../wrangler.json',import.meta.url),'utf8'));
const id=config.d1_databases?.find(binding=>binding.binding==='DB')?.database_id;
if(!id||id==='00000000-0000-0000-0000-000000000001'){
 console.error('Deployment is not configured yet. Create the production D1 database and replace its placeholder ID in wrangler.json. See docs/DEPLOYMENT.md.');process.exit(1);
}
if(config.vars?.APP_ENV!=='production')throw Error('Production deployments must use APP_ENV=production.');
if (!config.durable_objects?.bindings?.some(binding => binding.name === 'PASSWORD_HASHER' && binding.class_name === 'PasswordHasher')) throw Error('The private password-hasher Durable Object binding is required.');
console.log('Deployment configuration ready: D1 and private password-hasher binding.');
