import {$,el} from './common.js';
const groups={
  Profile:['name','role','intro','about'],
  Work:'projects',Experience:'experience',Skills:'skills',
  Education:['education','school','years','coursework','languages'],
  Contact:['email','github','linkedin']
};
const tools={Visibility:showVisibility,Backups:showBackups,Security:showSecurity};
const labels={
  intro:'Homepage introduction',about:'About me',name:'Display name',role:'Professional title',
  education:'Degree',school:'Institution',years:'Dates',coursework:'Relevant coursework',
  items:'Skills, separated by commas',stack:'Technologies, separated by commas',
  github:'GitHub URL',linkedin:'LinkedIn URL',link:'Project URL (optional)',art:'Artwork'
};
const hints={
  intro:'Shown under your name at the top of the homepage.',
  period:'For example: Aug 2026 – Present',
  stack:'The first three appear on the project card.'
};
const long=['intro','about','description','details','summary','coursework','items','languages'];
const limits={name:70,role:100,intro:350,email:200,github:500,linkedin:500,link:500};
const form=$('#editor'),save=$('#save'),discard=$('#discard');
let data,original,version,csrf,priv=true,active='Profile',dirty=false;

function status(text,cls=''){
  $('.status').textContent=text;$('.status').className='status '+cls;
}
function button(label,onClick,cls){
  const b=el('button',label,cls);b.type='button';b.onclick=onClick;return b;
}
async function call(url,options={}){
  const headers={...options.headers};
  if(options.method&&options.method!=='GET')headers['X-CSRF-TOKEN']=csrf;
  const r=await fetch(url,{...options,headers,credentials:'same-origin'});
  if(r.status===401){
    status('Your session ended. Your edits are still here: sign in again in a new tab, then come back and save.','error');
    const link=el('a','Sign in','inline');link.href='/admin/login';link.target='_blank';$('.status').append(' ',link);
    throw Object.assign(Error('signed out'),{quiet:true});
  }
  return r;
}
async function message(r,fallback){
  try{return (await r.json()).error||fallback}catch{return fallback}
}
function changed(){
  dirty=JSON.stringify(data)!==JSON.stringify(original);
  discard.disabled=save.disabled=!dirty;
  status(dirty?'Unsaved changes':'All changes saved',dirty?'pending':'');
}
window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue=true}});

function field(obj,key){
  const label=el('label',labels[key]||key[0].toUpperCase()+key.slice(1));
  const input=el(key==='art'?'select':long.includes(key)?'textarea':'input');
  if(key==='art'){
    for(const [value,title] of [['messages','Waves'],['banking','Stack'],['web','Orbit']])input.add(new Option(title,value));
  }else{
    input.maxLength=limits[key]||3000;
    if(['github','linkedin','link'].includes(key)){input.type='url';input.pattern='https://.+';input.title='Use an https:// address';input.placeholder='https://'}
    if(key==='email')input.type='email';
    if(long.includes(key))input.rows=['about','details'].includes(key)?5:3;
  }
  input.required=key!=='link';
  input.value=obj[key];
  input.oninput=()=>{obj[key]=input.value;input.setCustomValidity('');changed();count()};
  label.append(input);
  const meta=el('span','','meta');
  if(hints[key])meta.append(el('span',hints[key]));
  const counter=el('span','','count');meta.append(counter);
  function count(){
    const n=input.value.length,max=input.maxLength;
    counter.textContent=max>0&&n>max*.8?`${n}/${max}`:'';
  }
  count();label.append(meta);
  return label;
}
function nav(){
  $('#sections').replaceChildren();
  for(const name of [...Object.keys(groups),...Object.keys(tools)]){
    const b=button(name,()=>{display(name);window.scrollTo({top:0,behavior:'instant'})},name===active?'active':'');
    if(name in tools)b.classList.add('tool');
    if(name===active)b.setAttribute('aria-current','page');
    $('#sections').append(b);
  }
}
function display(key){
  active=key;nav();form.replaceChildren();$('#tool').replaceChildren();
  const head=el('div','','head');head.append(el('h2',key));form.append(head);
  if(key in tools){tools[key](head);return}
  const section=groups[key];
  if(Array.isArray(section)){
    const box=el('fieldset');section.forEach(k=>box.append(field(data,k)));form.append(box);return;
  }
  const items=data[section];
  const add=button('Add '+({Work:'project',Skills:'group',Experience:'role'}[key]),()=>{
    const record=Object.fromEntries(Object.keys(items[0]).map(k=>[k,k==='art'?'messages':'']));
    items.push(record);changed();display(key);form.lastChild.querySelector('input').focus();
  },'btn ink');
  add.disabled=items.length>=30;head.append(add);
  items.forEach((obj,i)=>{
    const box=el('fieldset'),bar=el('div','','tools');
    bar.append(el('strong',(obj.title||obj.company||obj.category||key+' '+(i+1))));
    for(const [text,offset] of [['Move up',-1],['Move down',1]]){
      const j=i+offset;
      if(items[j])bar.append(button(text,()=>{
        [items[i],items[j]]=[items[j],items[i]];changed();display(key);
        form.children[j+1].scrollIntoView({block:'center'});
      }));
    }
    if(items.length>1)bar.append(button('Remove',()=>{
      if(confirm('Remove this entry from the draft?')){items.splice(i,1);changed();display(key)}
    },'remove'));
    box.append(bar);Object.keys(obj).forEach(k=>box.append(field(obj,k)));
    form.append(box);
  });
}

async function showBackups(){
  const box=el('fieldset');
  box.append(el('p','Every save keeps a copy of the previous version (the last 30). Load one into the editor, check it, then press Save changes to publish it.','note'));
  $('#tool').append(box);
  try{
    const r=await call('/admin/api/backups');
    const list=await r.json();
    if(!list.length){box.append(el('p','No backups yet. One is created the first time you save.','empty'));return}
    const table=el('ul','','backups');
    for(const b of list){
      const row=el('li');
      row.append(el('span',new Date(b.saved).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'})));
      row.append(button('Load into editor',async()=>{
        if(dirty&&!confirm('Replace your unsaved edits with this backup?'))return;
        const res=await call('/admin/api/backups/'+encodeURIComponent(b.id));
        if(!res.ok){status('Could not open that backup.','error');return}
        data=await res.json();display('Profile');changed();
        status('Backup loaded. Review it, then press Save changes to publish it.','pending');
      }));
      table.append(row);
    }
    box.append(table);
  }catch(e){if(!e.quiet)status('Could not load backups.','error')}
}

function mode(){
  const pill=$('#mode');
  pill.textContent=priv?'Private site':'Public site';
  pill.className='mode '+(priv?'private':'public');
  pill.title=priv?'Visitors only see the sign-in page':'Everyone can see the portfolio';
}
function showVisibility(){
  const box=el('fieldset'),choices=el('div','','choices');
  box.append(el('p','Choose who can see bilalbaddah.com. The dashboard always needs your password.','note'));
  const option=(value,title,text)=>{
    const label=el('label','','choice'),input=el('input'),body=el('span');
    input.type='radio';input.name='visibility';input.value=value;input.checked=(value==='private')===priv;
    body.append(el('strong',title),el('span',text));
    label.append(input,body);choices.append(label);return input;
  };
  option('private','Private','Only you. Visitors and search engines only see the sign-in page.');
  option('public','Public','Everyone can see the portfolio and CV.');
  const apply=el('button','Save visibility','btn primary');apply.type='button';
  apply.onclick=async()=>{
    const wanted=box.querySelector('input:checked').value==='private';
    if(!wanted&&!confirm('Make the portfolio visible to everyone?'))return;
    apply.disabled=true;
    try{
      const r=await call('/admin/api/visibility',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({private:wanted})});
      if(!r.ok)throw Error(await message(r,'Could not change the visibility.'));
      priv=(await r.json()).private;mode();
      status(priv?'The site is now private.':'The site is now public.','saved');
    }catch(err){if(!err.quiet)status(err.message,'error')}
    apply.disabled=false;
  };
  box.append(choices,apply);
  $('#tool').append(box);
}

function showSecurity(){
  const box=el('fieldset'),pw=el('form','','password');
  box.append(el('p','Change the dashboard password. Other signed-in browsers are signed out.','note'));
  const make=(text,name,auto)=>{
    const label=el('label',text),input=el('input');
    input.type='password';input.name=name;input.autocomplete=auto;input.required=true;input.maxLength=256;
    if(name!=='current')input.minLength=10;
    label.append(input);pw.append(label);return input;
  };
  const current=make('Current password','current','current-password');
  const next=make('New password (at least 10 characters)','next','new-password');
  const again=make('Repeat new password','again','new-password');
  const submit=el('button','Change password','btn primary');submit.type='submit';pw.append(submit);
  pw.onsubmit=async e=>{
    e.preventDefault();e.stopPropagation();
    again.setCustomValidity(again.value===next.value?'':'The new passwords don’t match.');
    if(!pw.reportValidity())return;
    submit.disabled=true;
    try{
      const r=await call('/admin/api/password',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({current:current.value,next:next.value})});
      if(!r.ok)throw Error(await message(r,'Could not change the password.'));
      pw.reset();await session();status('Password changed.','saved');
    }catch(err){if(!err.quiet)status(err.message,'error')}
    submit.disabled=false;
  };
  box.append(pw);
  $('#tool').append(box);
}

discard.onclick=()=>{
  if(!confirm('Discard all unsaved changes?'))return;
  data=structuredClone(original);display(active in tools?'Profile':active);changed();
};
form.onsubmit=async e=>{
  e.preventDefault();
  if(!dirty)return;
  const current=active;
  for(const key of Object.keys(groups)){
    display(key);
    for(const input of form.querySelectorAll('[required]')){
      if(!input.value.trim())input.setCustomValidity('Complete this field.');
    }
    if(!form.reportValidity()){status('Check the highlighted field in '+key+'.','error');return}
  }
  display(current);save.disabled=true;
  const sent=structuredClone(data);
  status('Saving…','pending');
  try{
    const r=await call('/admin/api/profile',{method:'PUT',headers:{'Content-Type':'application/json','If-Match':version},body:JSON.stringify(sent)});
    if(!r.ok)throw Error(await message(r,'Save failed. Please try again.'));
    version='"'+(await r.json()).version+'"';
    original=sent;changed();
    if(!dirty)status('Saved. Your changes are live on the site.','saved');
  }catch(err){save.disabled=false;if(!err.quiet)status(err.message,'error')}
};
$('#logout').onclick=async()=>{
  if(dirty&&!confirm('You have unsaved changes. Log out anyway?'))return;
  dirty=false;
  try{await call('/admin/logout',{method:'POST'})}catch{}
  location.href='/admin/login';
};
async function session(){
  const r=await call('/admin/api/session');
  if(!r.ok)throw Error('session');
  const s=await r.json();csrf=s.csrf;
  $('#who').textContent='Signed in as '+s.user;
  priv=s.private;mode();
  return s;
}
try{
  await session();
  const r=await call('/admin/api/profile',{cache:'no-store'});
  if(!r.ok)throw Error('profile');
  data=await r.json();version=r.headers.get('ETag');original=structuredClone(data);
  display(active);changed();
}catch(e){if(!e.quiet)status('Could not load the dashboard. Refresh to retry.','error')}
