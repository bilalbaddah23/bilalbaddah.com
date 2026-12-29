import {$,el,profile} from './common.js';
const root=document.documentElement,nav=$('#nav'),menu=$('#menu'),modal=$('dialog');
const save=(key,value)=>{try{localStorage.setItem(key,value)}catch{}};
function toggleNav(on){
  nav.classList.toggle('open',on);
  menu.setAttribute('aria-expanded',on);
}
menu.onclick=()=>toggleNav(!nav.classList.contains('open'));
document.addEventListener('click',e=>{if(!menu.contains(e.target))toggleNav(false)});
document.addEventListener('keydown',e=>{if(e.key==='Escape' && nav.classList.contains('open')){toggleNav(false);menu.focus()}});
const links=[...nav.children];
const sections=links.map(a=>$(a.hash)).concat($('#contact'));
function syncNav(){
  const section=sections.filter(e=>e.getBoundingClientRect().top<=innerHeight*.35).at(-1);
  links.forEach(a=>{if(a.hash==='#'+section?.id)a.setAttribute('aria-current','location');else a.removeAttribute('aria-current')});
  $('header').classList.toggle('stuck',scrollY>15);
}
addEventListener('scroll',syncNav,{passive:true});
$('#theme').onclick=()=>{
  save('theme',root.classList.toggle('dark')?'dark':'light');
  syncSettings();
};
function syncSettings(){
  const motion=!root.classList.contains('still');
  $('#theme').setAttribute('aria-pressed',root.classList.contains('dark'));
  $('#motion').setAttribute('aria-pressed',motion);
  $('#motionText').textContent=motion?'Motion on':'Motion off';
}
$('#motion').onclick=()=>{
  save('motion',root.classList.toggle('still')?'off':'on');
  syncSettings();document.dispatchEvent(new Event('motion'));
};
syncSettings();
$('#copy').onclick=async()=>{
  try{await navigator.clipboard.writeText($('.address a').textContent);$('#notice').textContent='Email copied'}
  catch{$('#notice').textContent='Select the address to copy it.'}
  setTimeout(()=>$('#notice').textContent='',2300);
};
$('.dismiss').onclick=()=>modal.close();
modal.addEventListener('click',e=>{
  if(e.target!==modal)return;
  const {top,right,bottom,left}=modal.getBoundingClientRect();
  if(e.clientX<left||e.clientX>right||e.clientY<top||e.clientY>bottom)modal.close();
});
function tags(items){
  const list=el('div','','tags');
  items.split(',').forEach(t=>list.append(el('span',t.trim())));
  return list;
}
function show(p){
  const title=el('h3',p.title); title.id='project-title';
  const detail=$('#detail');
  detail.replaceChildren(el('small',p.company),title,el('p',p.details),tags(p.stack));
  if(p.link){
    const link=el('a','Visit project','btn primary');link.href=p.link;
    link.target='_blank';link.rel='noopener';detail.append(link);
  }
  modal.showModal();modal.scrollTop=0;
}
function illustration(kind){
  const art=el('div','','art '+kind),ns='http://www.w3.org/2000/svg';
  art.setAttribute('aria-hidden','true');
  const svg=document.createElementNS(ns,'svg');
  svg.setAttribute('viewBox','0 0 400 294');
  svg.setAttribute('fill','none');svg.setAttribute('stroke','currentColor');
  for(let i=0;i<52;i++){
    const curve=document.createElementNS(ns,kind==='messages'?'path':kind==='web'?'ellipse':'rect');
    const attrs=kind==='messages'?{d:`M-40 ${90+i*3} C140 ${-180+i*10} 240 ${480-i*10} 445 ${210-i*3}`}:
      kind==='banking'?{x:92,y:39,width:216,height:216,rx:28,transform:`translate(0 ${i*2.9-74}) scale(1 .48) translate(0 159) rotate(${45+i*.4} 200 147)`}:
      {cx:200,cy:147,rx:134,ry:50,transform:`rotate(${i*3.46} 200 147)`};
    for(const [k,v] of Object.entries(attrs))curve.setAttribute(k,v);
    svg.append(curve);
  }
  art.append(svg);
  return art;
}
function render(d){
  d.projects.forEach(p=>{
    const item=el('button','','project');
    const chips=el('div','','chips');
    p.stack.split(',').slice(0,3).forEach(t=>chips.append(el('span',t.trim())));
    item.setAttribute('aria-haspopup','dialog');
    item.append(illustration(p.art),el('small',p.company),el('h3',p.title),el('p',p.summary),chips,el('span','View details','read'));
    item.onclick=()=>show(p);$('.projects').append(item);
  });
  d.experience.forEach((job,i)=>{
    const details=el('details'),summary=el('summary'),title=el('strong',job.company);
    details.open=true;
    title.append(el('small',job.title));
    summary.append(el('time',job.period),title);
    details.append(summary,el('p',job.description));$('.timeline').append(details);
  });
  $('#story').textContent=d.about;
  $('#degree').textContent=d.education;
  $('#school').textContent=d.school+' · '+d.years;
  $('#coursework').textContent='Coursework: '+d.coursework;
  $('#languages').textContent=d.languages;
  d.skills.forEach(s=>{
    const list=el('dl'),values=el('dd');values.append(tags(s.items));
    list.append(el('dt',s.category),values);$('#skills').append(list);
  });
  const observer=new IntersectionObserver(entries=>{
    for(const e of entries)if(e.isIntersecting){
      e.target.classList.add('shown');observer.unobserve(e.target);
    }
  },{rootMargin:'0px 0px -4% 0px'});
  document.querySelectorAll('.block h2,.project,.timeline details,.columns,#contact h2').forEach(node=>{
    node.classList.add('reveal');observer.observe(node);
  });
  syncNav();
  if(location.hash && sections.some(s=>s.id===location.hash.slice(1)))$(location.hash).scrollIntoView({behavior:'instant'});
}
// The 3D knot needs a second of CPU time to build, so only desktops with a mouse load it, after the page is ready.
// Phones and tablets keep the matching still image.
const desktop=matchMedia('(min-width: 821px) and (pointer: fine)');
let sculpture=false;
function loadSculpture(){
  if(sculpture||!desktop.matches||navigator.connection?.saveData)return;
  sculpture=true;
  const go=()=>import('/sculpture.js').catch(()=>{});
  'requestIdleCallback' in window?requestIdleCallback(go,{timeout:2500}):setTimeout(go,500);
}
if(document.readyState==='complete')loadSculpture();else addEventListener('load',loadSculpture,{once:true});
desktop.addEventListener?.('change',loadSculpture);
profile().then(({data})=>render(data)).catch(()=>{$('.projects').append(el('p','Could not load work. Please refresh the page.'))});
