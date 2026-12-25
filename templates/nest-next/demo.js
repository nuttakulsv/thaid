// Starts a mock ThaID, the API and the website on free ports. Add --phone to scan the QR code with a phone on your Wi-Fi.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { startMock } from 'thaid/mock';

const isFree = (port) => new Promise((resolve) => {
  const s = createServer().once('error', () => resolve(false)).listen(port, () => s.close(() => resolve(true)));
});
const freePort = async (port) => ((await isFree(port)) ? port : freePort(port + 1));

const run = (command, cwd, env) => new Promise((resolve, reject) => {
  const child = spawn(command, { cwd, shell: true, stdio: 'inherit', env: { ...process.env, ...env } });
  child.once('exit', (code) => (code ? reject(new Error(`${command} stopped with ${code}`)) : resolve()));
});

const { url } = await startMock(0, { phone: process.argv.includes('--phone') });
const web = await freePort(Number(process.env.PORT ?? 3000));
const api = await freePort(4000);
const env = {
  THAID_CLIENT_ID: 'demo', THAID_CLIENT_SECRET: 'demo', THAID_ISSUER: url, THAID_REDIRECT_URI: `http://localhost:${web}/callback`,
  THAID_SCOPES: 'pid name address', API_PORT: String(api), API_URL: `http://localhost:${api}`,
};

if (!existsSync('api/dist/main.js')) await run('npm run build', 'api', env);
await run('npm run build', 'web', env); // every time, because the address of the API is fixed when it is built
const running = [run('npm start', 'api', env), run(`npm start -- -p ${web}`, 'web', env)];
console.log(`\nเปิด http://localhost:${web}\n`);
await Promise.race(running);
