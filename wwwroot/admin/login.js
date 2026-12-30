document.querySelectorAll('.reveal-pass').forEach(button=>{
  button.addEventListener('click',()=>{
    const input=button.previousElementSibling,show=input.type==='password';
    input.type=show?'text':'password';
    button.textContent=show?'Hide':'Show';
    button.setAttribute('aria-pressed',show);
    button.setAttribute('aria-label',show?'Hide password':'Show password');
  });
});
const form=document.querySelector('form');
form?.addEventListener('submit',()=>{const b=form.querySelector('[type=submit]');b.disabled=true;b.textContent='Signing in…'});
