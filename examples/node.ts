// node examples/node.ts   (start the mock first: npm run mock)
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { maskPid, ThaID, ThaIDError, type LoginSession } from '../src/index.ts'; // in your project: from 'thaid'

const thaid = new ThaID({
  clientId: process.env.THAID_CLIENT_ID ?? 'demo',
  clientSecret: process.env.THAID_CLIENT_SECRET ?? 'demo',
  redirectUri: process.env.THAID_REDIRECT_URI ?? 'http://localhost:3000/callback',
  issuer: process.env.THAID_ISSUER ?? 'http://localhost:9000',
  scopes: ['pid', 'name'],
});

// Once you are on https, add "Secure" and call the cookie __Host-thaid so that no other site on your domain can set it.
const COOKIE = 'HttpOnly; SameSite=Lax; Path=/';
const escape = (s = '') => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

async function handle(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? '/', 'http://localhost:3000');
  res.setHeader('content-type', 'text/html; charset=utf-8');

  if (url.pathname === '/login') {
    const { url: to, session } = await thaid.login();
    const value = Buffer.from(JSON.stringify(session)).toString('base64url');
    res.writeHead(302, { location: to, 'set-cookie': `thaid=${value}; Max-Age=600; ${COOKIE}` });
    return res.end();
  }

  if (url.pathname === '/callback') {
    res.setHeader('set-cookie', `thaid=; Max-Age=0; ${COOKIE}`);
    try {
      const saved = /(?:^|; )thaid=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1];
      const { user } = await thaid.callback(url, readSession(saved));
      // Start your own login session for this user here.
      return res.end(`<p>สวัสดี ${escape(user.name)} (${maskPid(user.pid ?? '')})</p>`);
    } catch (e) {
      if (!(e instanceof ThaIDError)) throw e;
      console.error(e.code, e.message);
      res.statusCode = e.code === 'http' ? 502 : 400;
      return res.end(`<p>${e.code === 'denied' ? 'คุณยกเลิกการเข้าสู่ระบบ' : 'เข้าสู่ระบบไม่สำเร็จ'} <a href="/login">ลองใหม่</a></p>`);
    }
  }

  res.end('<a href="/login">เข้าสู่ระบบด้วย ThaID</a>');
}

function readSession(cookie = ''): LoginSession | undefined {
  try {
    return JSON.parse(Buffer.from(cookie, 'base64url').toString()) as LoginSession;
  } catch {
    return undefined; // callback() refuses a missing session
  }
}

createServer((req, res) => {
  handle(req, res).catch((e) => {
    console.error(e);
    res.writeHead(500).end();
  });
}).listen(3000, () => console.log('http://localhost:3000'));
