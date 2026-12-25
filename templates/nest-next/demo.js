// Starts a mock ThaID, the API and the website on free ports. Add --phone to scan the QR code with a phone on your Wi-Fi.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { startMock } from 'thaid/mock';

const isFree = (port) => new Promise((resolve) => {
  const s = createServer().once('error', () => resolve(false)).listen(port, () => s.close(() => resolve(true)));
});
const freePort = async (port) => ((await isFree(port)) ? port : freePort(port + 1));

const children = [];
process.once('exit', () => children.forEach((c) => c.kill()));
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => process.exit());

const run = (args, cwd, env) => new Promise((resolve, reject) => {
  const child = spawn(process.execPath, args, { cwd, stdio: 'inherit', env: { ...process.env, ...env } });
  children.push(child);
  child.once('exit', (code) => (code ? reject(new Error(`${args.join(' ')} stopped with ${code}`)) : resolve()));
});

const { url } = await startMock(0, { phone: process.argv.includes('--phone') });
const web = await freePort(Number(process.env.PORT ?? 3000));
const api = await freePort(4000);
const env = {
  THAID_CLIENT_ID: 'demo', THAID_CLIENT_SECRET: 'demo', THAID_ISSUER: url, THAID_REDIRECT_URI: `http://localhost:${web}/callback`,
  THAID_SCOPES: 'pid name address', API_PORT: String(api), API_URL: `http://localhost:${api}`,
};

const bin = (path) => createRequire(import.meta.url).resolve(path);
const next = bin('next/dist/bin/next');
await run([bin('typescript/bin/tsc')], 'api', env);
await run([next, 'build'], 'web', env); // every time, because the address of the API is fixed when it is built
const running = [run(['dist/main.js'], 'api', env), run([next, 'start', '-p', String(web)], 'web', env)];
console.log(`\nเปิด http://localhost:${web}\n`);
await Promise.race(running);
