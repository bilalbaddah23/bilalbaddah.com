// The release test. Run after "dotnet publish -c Release -o out": node tests/site.mjs out
// All parts run at the same time, each with its own copy of the site in a temporary folder.
import { spawn } from 'node:child_process';
import { join } from 'node:path';

const part = name => new Promise(done => spawn(process.execPath, [join(import.meta.dirname, name), ...process.argv.slice(2)], { stdio: 'inherit' }).on('close', done));
const codes = await Promise.all(['dashboard.mjs', 'sign-in.mjs', 'editing.mjs', 'real.mjs', 'attacks.mjs'].map(part));
process.exitCode = codes.every(code => code === 0) ? 0 : 1;
