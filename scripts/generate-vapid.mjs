// Writes a VAPID key pair to .dev.vars for local use, unless one is already there.
// With --print it shows a new pair instead, for `wrangler secret put` in production.
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const NAMES = ['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY'];

function newPair() {
  const { x, y, d } = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' });
  const point = Buffer.concat([Buffer.from([4]), Buffer.from(x, 'base64url'), Buffer.from(y, 'base64url')]);
  return { VAPID_PUBLIC_KEY: point.toString('base64url'), VAPID_PRIVATE_KEY: d };
}

const linePattern = (name) => new RegExp(`^[ \\t]*(?:export[ \\t]+)?${name}[ \\t]*=[ \\t]*(.*)$`, 'm');

function writeDevVars() {
  const file = fileURLToPath(new URL('../.dev.vars', import.meta.url));
  const example = `${file}.example`;
  let text = existsSync(file) ? readFileSync(file, 'utf8') : existsSync(example) ? readFileSync(example, 'utf8') : '';

  const isSet = (name) => (text.match(linePattern(name))?.[1] ?? '').replace(/["'\s]/g, '') !== '';
  const alreadySet = NAMES.filter(isSet);
  if (alreadySet.length === NAMES.length) {
    console.log('.dev.vars already has VAPID keys. Nothing changed.');
    return;
  }
  if (alreadySet.length > 0) {
    console.error(`.dev.vars has only ${alreadySet[0]}. The keys are a pair: clear it and run this again.`);
    process.exitCode = 1;
    return;
  }

  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const pair = newPair();
  for (const name of NAMES) {
    const line = `${name}=${pair[name]}`;
    if (linePattern(name).test(text)) text = text.replace(linePattern(name), line);
    else text += `${text && !text.endsWith('\n') ? eol : ''}${line}${eol}`;
  }
  writeFileSync(file, text, { mode: 0o600 });
  console.log(`Wrote a VAPID key pair to .dev.vars. Public key: ${pair.VAPID_PUBLIC_KEY}`);
}

if (process.argv.includes('--print')) {
  const pair = newPair();
  for (const name of NAMES) console.log(`${name}=${pair[name]}`);
} else {
  writeDevVars();
}
