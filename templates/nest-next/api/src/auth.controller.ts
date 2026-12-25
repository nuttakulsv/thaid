import { randomBytes } from 'node:crypto';
import { Body, Controller, Get, Header, Logger, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { maskPid, ThaID, ThaIDError, type Claims, type LoginSession, type Scope } from 'thaid';
import { checkForm, cookieOptions, currentPerson, people, readCookie, Store } from './session.js';

const FORM = '/request';

const thaid = new ThaID({
  clientId: process.env.THAID_CLIENT_ID ?? '',
  clientSecret: process.env.THAID_CLIENT_SECRET ?? '',
  redirectUri: process.env.THAID_REDIRECT_URI ?? '',
  issuer: process.env.THAID_ISSUER,
  scopes: (process.env.THAID_SCOPES ?? 'pid name').split(' ') as Scope[],
  openid: process.env.THAID_OPENID !== 'false',
});
const logins = new Store<LoginSession>(10 * 60);

@Controller()
export class AuthController {
  readonly #log = new Logger('ThaID');

  @Get('login')
  async login(@Res() res: Response) {
    const { url, session } = await thaid.login();
    res.cookie('login', logins.add(session), cookieOptions(logins.seconds)).set('cache-control', 'no-store').redirect(303, url);
  }

  /**
   * ThaID sends the visitor here. The code works once and only for a short time, so it is exchanged right away, on the server.
   * On a phone the ThaID app may come back in a new tab. That is fine, because tabs share cookies.
   */
  @Get('callback')
  async callback(@Req() req: Request, @Res() res: Response) {
    const session = logins.take(readCookie(req, 'login'));
    res.clearCookie('login', cookieOptions(0)).set('cache-control', 'no-store');
    try {
      const { user } = await thaid.callback(req.originalUrl, session);
      if (!/^\d{13}$/.test(user.pid ?? '')) throw new ThaIDError('token', 'ThaID did not send a citizen ID');
      const person = { formToken: randomBytes(32).toString('base64url'), pid: user.pid!, name: user.name ?? [user.title, user.given_name, user.middle_name, user.family_name].filter(Boolean).join(' '), address: addressText(user) };
      res.cookie('person', people.add(person), cookieOptions(people.seconds)).redirect(303, FORM);
    } catch (e) {
      if (!(e instanceof ThaIDError)) throw e;
      this.#log.warn(`${e.code}: ${e.message}`);
      res.redirect(303, `${FORM}?error=${e.code}`);
    }
  }

  /** What the page may show. Tokens and the whole citizen ID stay on the server. */
  @Get('me')
  @Header('cache-control', 'no-store')
  me(@Req() req: Request) {
    const { pid, ...person } = currentPerson(req);
    return { ...person, pid: maskPid(pid) };
  }

  @Post('logout')
  logout(@Req() req: Request, @Res() res: Response, @Body() body: Record<string, unknown> | undefined) {
    const id = readCookie(req, 'person');
    const person = people.get(id);
    if (person) checkForm(person, body?.formToken);
    people.take(id);
    logins.take(readCookie(req, 'login')); // a login that waits in another tab must not bring the session back
    res.clearCookie('person', cookieOptions(0)).clearCookie('login', cookieOptions(0)).redirect(303, FORM);
  }
}

/** ThaID sends a text, or an object with the text in `formatted`. */
function addressText({ address }: Claims): string {
  if (typeof address === 'string') return address;
  const formatted = (address as { formatted?: unknown } | undefined)?.formatted;
  return typeof formatted === 'string' ? formatted : '';
}
