// The card "Two-step sign-in" in Settings: turning it on with the phone, the backup codes, and turning it off.
import { $, h, some, session, start, api, toast, attempt } from './common.js';
import { qr } from './qr.js';

// A new key for the phone. It stays in this tab until the phone showed a right code, because a phone may load this page
// again while its other app is open. Before that it opens nothing.
const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const newKey = () => [...crypto.getRandomValues(new Uint8Array(32))].map(b => letters[b % 32]).join('');
const spaced = (text, n) => text.match(RegExp(`.{${n}}`, 'g')).join(' ');

// The server and the phone both make the codes from the time.
export const clockProblem = () => Math.abs(session.clock) < 45e3 ? '' : `The clocks of your server and of this device differ by ${some(Math.ceil(Math.abs(session.clock) / 6e4), 'minute')}, so the codes from your phone may not fit. Show this to Claude.`;

const password = () => h`<input type="text" name="username" autocomplete="username" value="${session.user}" hidden><label>Your dashboard password<input name="password" type="password" autocomplete="current-password" required maxlength="256"></label>`;

const off = () => h`<p>After your password, the dashboard also asks for a code from your phone. So nobody gets in with your password alone.</p>
  <button type="button" class="btn main" data-act="begin">Turn on</button>`;

function setup(key) {
  // An iPhone uses this address to find the password that the code belongs to.
  const link = `otpauth://totp/${location.hostname}:${session.user}?secret=${key}&issuer=${location.hostname}`, clock = clockProblem();
  return h`<form>${clock && h`<p class="notice">${clock}</p>`}<ol>
      <li class="at-computer"><p>Open the camera of your phone and point it at this square. An iPhone keeps the code in its app Passwords. Google Authenticator and Microsoft Authenticator work too.</p>
        <svg class="qr" viewBox="-4 -4 49 49" role="img" aria-label="QR code for your phone"><path d="${qr(link)}"/></svg></li>
      <li class="at-phone"><p>Press this button. An iPhone keeps the code in its app Passwords. Google Authenticator and Microsoft Authenticator work too.</p><a class="btn" href="${link}">Add it to this phone</a></li>
      <li><label>The 6 digits that you see there now<input name="code" inputmode="numeric" autocomplete="one-time-code" required maxlength="12"></label></li>
      <li>${password()}</li></ol>
    <details><summary>That doesn’t work?</summary><div><p>Add an account in the app by hand and type this key:</p><code>${spaced(key, 4)}</code><button type="button" class="btn" data-copy="${key}">Copy the key</button></div></details>
    <div class="row"><button class="btn main" value="on">Turn on</button><button type="button" class="btn" data-act="cancel">Cancel</button></div></form>`;
}

function backup(codes) {
  const list = codes.map(code => spaced(code, 5)).join('\n');
  const file = `Backup codes for ${location.host}/admin (${session.user})\nType one of them when you don’t have your phone. Each one works once.\n\n${list}\n`.replaceAll('\n', '\r\n');
  return h`<p><b class="good">It is on.</b> Now save these backup codes. You see them only this one time.</p>
    <p>If you don’t have your phone, type one of them instead of the 6 digits. Each one works once. Don’t keep them only on your phone.</p>
    <code class="codes">${list}</code>
    <div class="row"><a class="btn main" download="webbloom-backup-codes.txt" href="data:text/plain;charset=utf-8,${encodeURIComponent(file)}">Save as a file</a><button type="button" class="btn" data-copy="${list}">Copy</button><button type="button" class="btn" data-act="saved">I saved them</button></div>`;
}

const on = () => h`<form><p><b class="good">It is on.</b> You have ${some(session.backupCodes, 'backup code')} left.</p>${password()}
  <p class="hint">New phone? Turn it off, then on again with the new phone.</p>
  <div class="row"><button class="btn" value="codes">New backup codes</button><button class="btn red-line" value="off">Turn off</button></div></form>`;

export function twoStep(card) {
  const draw = part => { card.innerHTML = h`<h2>Two-step sign-in</h2>${part ?? (session.backupCodes != null ? on() : sessionStorage.twoStep ? setup(sessionStorage.twoStep) : off())}`; };
  const show = part => { draw(part); card.scrollIntoView({ block: 'nearest' }); $('button,a', card).focus({ preventScroll: true }); };
  card.addEventListener('click', e => {
    const act = e.target.dataset.act;
    if (!act) return;
    if (act === 'begin') sessionStorage.twoStep = newKey();
    if (act === 'cancel') delete sessionStorage.twoStep;
    show();
  });
  card.addEventListener('submit', e => {
    e.preventDefault();
    if (card.inert) return;      // pressed twice: that would make backup codes twice and show the wrong ones
    const { password, code } = Object.fromEntries(new FormData(e.target)), what = e.submitter.value;
    attempt(async () => {
      card.inert = true;
      const { codes } = await api('/two-step', { do: what, password, code, key: sessionStorage.twoStep }).finally(() => { card.inert = false; });
      delete sessionStorage.twoStep;
      await start();
      show(codes && backup(codes));
      toast({ on: 'The two-step sign-in is on', off: 'The two-step sign-in is off', codes: 'The old backup codes don’t work any more' }[what]);
    });
  });
  draw();
}
