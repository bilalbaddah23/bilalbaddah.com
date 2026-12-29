export const $=s=>document.querySelector(s);
export function el(tag,text,cls){
  const node=document.createElement(tag);
  if(text)node.textContent=text;
  if(cls)node.className=cls;
  return node;
}
// Public pages embed the profile, so they render without a second request.
export async function profile(){
  const inline=document.getElementById('profile-data');
  if(inline)return {data:JSON.parse(inline.textContent)};
  const response=await fetch('/profile',{cache:'no-store'});
  if(!response.ok)throw Error('Unable to load portfolio');
  return {data:await response.json(),version:response.headers.get('ETag')};
}
