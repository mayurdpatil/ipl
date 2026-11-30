"""Read the specified legacy dump without executing SQL or retaining old password hashes."""
from pathlib import Path
import sys,re,json

def statements(source):
 start=0;quoted=False;i=0
 while i<len(source):
  c=source[i]
  if quoted:
   if c=='\\':i+=2;continue
   if c=="'":
    if i+1<len(source) and source[i+1]=="'":i+=2;continue
    quoted=False
  elif c=="'":quoted=True
  elif c==';':yield source[start:i+1];start=i+1
  i+=1

def rows(source):
 output=[];row=None;token='';quoted=False;i=0
 def value(raw):
  raw=raw.strip()
  if raw=='NULL':return None
  if raw.startswith("'") and raw.endswith("'"):return raw[1:-1].replace("\\'","'").replace("''","'").replace('\\\\','\\')
  try:return int(raw)
  except ValueError:return raw
 while i<len(source):
  c=source[i]
  if quoted:
   token+=c
   if c=='\\' and i+1<len(source):token+=source[i+1];i+=2;continue
   if c=="'":
    if i+1<len(source) and source[i+1]=="'":token+=source[i+1];i+=2;continue
    quoted=False
  elif c=="'":quoted=True;token+=c
  elif c=='(' and row is None:row=[];token=''
  elif c==',' and row is not None:row.append(value(token));token=''
  elif c==')' and row is not None:row.append(value(token));output.append(row);row=None;token=''
  elif row is not None:token+=c
  i+=1
 return output

tables={}
for statement in statements(Path(sys.argv[1]).read_text()):
 match=re.search(r'INSERT INTO\s+`([^`]+)`\s*\((.*?)\)\s*VALUES\s*(.*);\s*$',statement,re.S|re.I)
 if match:
  columns=re.findall(r'`([^`]+)`',match[2]);data=rows(match[3]);assert all(len(r)==len(columns) for r in data)
  tables.setdefault(match[1],[]).extend(dict(zip(columns,r)) for r in data)
colors={1:'#e8bb29',2:'#4b87d1',3:'#d95265',4:'#9270b4',5:'#4b91d1',6:'#dc81b6',7:'#d95353',8:'#f0934b',31:'#7c98a9',32:'#62b5ce'}
users=[{'id':u['usr_id'],'first_name':u['usr_fname'],'last_name':u['usr_lname'],'email':str(u['usr_email']).strip().lower(),'role':'admin' if u['usr_id']==1 else 'player','active':1 if u['usr_status']=='A' else 0} for u in tables['tbl_users']]
assert any(u['id']==1 and u['active'] for u in users),'Expected active legacy administrator ID 1.'
assert len({u['email'] for u in users})==len(users),'Duplicate legacy emails need review.'
invalid=[u['id'] for u in users if not re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+',u['email'])]
if invalid:raise ValueError('Legacy login identifiers need email mapping for user IDs: '+str(invalid))
teams=[{'id':t['tm_id'],'name':t['tm_name'],'abbreviation':t['tm_abbr'],'logo':'/assets/teams/'+t['tm_logo'],'color':colors.get(t['tm_id'],'#93b78b'),'competition':'IPL' if t['tm_league_id'] in (1,2) else ('World Cup' if t['tm_league_id']==3 else 'Kabaddi'),'active':1 if t['tm_league_id'] in (1,2) and t['tm_status']=='A' else 0} for t in tables['tbl_teams']]
print(json.dumps({'users':users,'teams':teams,'venues':[{'id':v['ven_id'],'name':v['ven_name']} for v in tables['tbl_venues']],'sourceCounts':{k:len(v) for k,v in tables.items()}},ensure_ascii=False))
