import {$,el,profile} from './common.js';
const main=$('main');
const makeLink=(label,href)=>{const a=el('a',label);a.href=href;return a};
try{
  const {data:d}=await profile();
  document.title=d.name+' — CV';
  main.append(el('h1',d.name),el('strong',d.role));
  const info=el('div','','links');
  info.append(makeLink(d.email,'mailto:'+d.email),makeLink('LinkedIn',d.linkedin),makeLink('GitHub',d.github),makeLink('bilalbaddah.com','https://bilalbaddah.com'));
  main.append(info,el('p',d.about),el('h2','Experience'));
  for(const role of d.experience){
    const item=el('article'),title=el('h3',role.company);
    title.append(el('time',role.period));
    item.append(title,el('strong',role.title),el('p',role.description));
    main.append(item);
  }
  const education=el('article'),degree=el('h3',d.education);
  degree.append(el('time',d.years));
  education.append(el('h2','Education'),degree,el('strong',d.school),el('p',d.coursework));main.append(education);
  main.append(el('h2','Technical skills'));
  for(const skill of d.skills){
    const row=el('div','','row');
    row.append(el('strong',skill.category),el('span',skill.items));main.append(row);
  }
  main.append(el('h2','Languages'),el('p',d.languages));
  $('button').disabled=false;$('button').onclick=()=>window.print();
}catch{main.textContent='Unable to load CV. Please refresh.'}
