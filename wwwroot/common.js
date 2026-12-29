export const $=s=>document.querySelector(s);
export function el(tag,text,cls){
  const node=document.createElement(tag);
  if(text)node.textContent=text;
  if(cls)node.className=cls;
  return node;
}
export async function profile(){
  const response=await fetch('/profile',{cache:'no-store'});
  if(!response.ok)throw Error("Unable to load portfolio");
  return {data:await response.json(),version:response.headers.get("ETag")};
}
