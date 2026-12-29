import {$,el,profile} from './common.js';
const groups={
  Profile:['name','role','intro','about'],
  Work:'projects',Experience:'experience',Skills:'skills',
  Education:['education','school','years','coursework','languages'],
  Contact:['email','github','linkedin']
};
const labels={
  intro:'Homepage introduction',about:'About me',name:'Display name',role:'Professional title',
  education:'Degree',school:'Institution',years:'Dates',coursework:'Relevant coursework',
  items:'Skills, separated by commas',stack:'Technologies, separated by commas',
  github:'GitHub URL',linkedin:'LinkedIn URL',link:'Project URL (optional)',art:'Artwork'
};
const long=['intro','about','description','details','summary','coursework','items','languages'];
const limits={name:70,role:100,intro:350,email:200,github:500,linkedin:500,link:500};
const form=$('#editor'),save=$('#save'),discard=$('#discard');
let data,original,version,active='Profile',dirty=false;
function status(text,cls=''){
  $('.status').textContent=text;$('.status').className='status '+cls;
}
function button(label,onClick,cls){
  const b=el('button',label,cls);b.type='button';b.onclick=onClick;return b;
}
function changed(){
  dirty=JSON.stringify(data)!==JSON.stringify(original);
  discard.disabled=save.disabled=!dirty;
  status(dirty?'Unsaved changes across all sections':'Up to date');
}
window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue=true}});
function field(obj,key){
  const label=el('label',labels[key]||key[0].toUpperCase()+key.slice(1));
  const input=el(key==='art'?'select':long.includes(key)?'textarea':'input');
  if(key==='art'){
    for(const [value,title] of [['messages','Waves'],['banking','Stack'],['web','Orbit']]){
      input.add(new Option(title,value));
    }
  }else{
    input.maxLength=limits[key]||3000;
    if(['github','linkedin','link'].includes(key)){input.type='url';input.pattern='https://.+';input.title='Use an HTTPS address'}
    if(key==='email')input.type='email';
    if(long.includes(key))input.rows=['about','details'].includes(key)?5:3;
  }
  input.required=key!=='link';
  input.value=obj[key];
  input.oninput=()=>{obj[key]=input.value;input.setCustomValidity('');changed()};
  label.append(input);return label;
}
function display(key){
  active=key;
  $('#sections').replaceChildren();form.replaceChildren();
  for(const name of Object.keys(groups)){
    $('#sections').append(button(name,()=>{display(name);window.scrollTo({top:0,behavior:'instant'})},name===key?'active':''));
  }
  const head=el('div','','head');head.append(el('h2',key));form.append(head);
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
    const box=el('fieldset'),tools=el('div','','tools');
    tools.append(el('strong',key+' '+(i+1)));
    for(const [text,offset] of [['Move up',-1],['Move down',1]]){
      const j=i+offset;
      if(items[j])tools.append(button(text,()=>{
        [items[i],items[j]]=[items[j],items[i]];changed();display(key);
        form.children[j+1].scrollIntoView({block:'center'});
      }));
    }
    if(items.length>1)tools.append(button('Remove',()=>{
      if(confirm('Remove this entry from the draft?')){items.splice(i,1);changed();display(key)}
    },'remove'));
    box.append(tools);Object.keys(obj).forEach(k=>box.append(field(obj,k)));
    form.append(box);
  });
}
discard.onclick=()=>{
  if(!confirm('Discard all unsaved changes?'))return;
  data=structuredClone(original);display(active);changed();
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
    if(!form.reportValidity()){status('Check the highlighted field.','error');return}
  }
  display(current);save.disabled=true;
  const sent=structuredClone(data);
  status('Saving…');
  try{
    const r=await fetch('/admin/profile',{method:'PUT',headers:{'Content-Type':'application/json','If-Match':version},body:JSON.stringify(sent)});
    if(!r.ok)throw Error(r.status===409?'Another edit was saved. Copy your changes, then refresh before saving.':r.status===413?'Content is too long. Shorten the text and retry.':'Save failed. Check your email, links and field lengths.');
    version='"'+(await r.json()).version+'"';
    original=sent;changed();if(!dirty)status('Changes saved. Refresh any open site or CV tabs.','saved');
  }catch(err){save.disabled=false;status(err.message,'error')}
};
try{
  const result=await profile();
  data=result.data;version=result.version;original=structuredClone(data);
  display(active);changed();
}catch{status('Could not load the editor. Refresh to retry.','error')}
