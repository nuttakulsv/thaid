export const PRODUCTION = 'https://imauth.bora.dopa.go.th';
export const SANDBOX = 'https://imauthsbx.bora.dopa.go.th';

export type Scope =
  | 'openid' | 'pid' | 'title' | 'given_name' | 'middle_name' | 'family_name' | 'name'
  | 'title_en' | 'given_name_en' | 'middle_name_en' | 'family_name_en' | 'name_en'
  | 'gender' | 'birthdate' | 'address' | 'house_address'
  | 'smartcard_code' | 'date_of_issuance' | 'date_of_expiry' | 'ial';

export interface Options {
  clientId: string;
  clientSecret: string;
  /** Must match the URI registered with DOPA character for character. */
  redirectUri: string;
  /** Only the scopes DOPA approved for you. `openid` is added, unless you turn it off below. */
  scopes: Scope[];
  /**
   * Set to false if DOPA did not approve the `openid` scope for you. There is no ID token to verify then, so the
   * person comes from the token answer that ThaID sends straight to your server. `user.sub` is empty: find people by `pid`.
   */
  openid?: boolean;
  /** PRODUCTION (default), SANDBOX, or the address of the mock server. */
  issuer?: string;
  /** Send PKCE. ThaID does not advertise support for it, so it is off by default. */
  pkce?: boolean;
  timeoutMs?: number;
}

/** Keep this in the visitor's session between login() and callback(). */
export interface LoginSession {
  state: string;
  nonce: string;
  verifier?: string;
}

export interface Tokens {
  accessToken: string;
  refreshToken?: string;
  idToken?: string;
  /** Exactly as ThaID sent it. Not converted, because a duration and a timestamp have both been seen in samples. */
  expiresIn?: number;
  scope?: string;
}

/** About the person. Which ones are present depends on the approved scopes. */
export type Claims = { sub: string } & Partial<Record<Exclude<Scope, 'openid' | 'address' | 'house_address' | 'ial'>, string>> & {
  address?: unknown;
  house_address?: unknown;
  ial?: string | number;
  [claim: string]: unknown;
};

export type ErrorCode =
  | 'denied' // the user pressed cancel, or ThaID refused the request
  | 'state' // callback does not belong to this login
  | 'token' // ID token failed verification
  | 'http'; // ThaID answered with an error, or did not answer

export class ThaIDError extends Error {
  readonly code: ErrorCode;
  /** HTTP status from ThaID, when there was one. */
  readonly status?: number;
  constructor(code: ErrorCode, message: string, status?: number, cause?: unknown) {
    super(message, { cause });
    this.name = 'ThaIDError';
    this.code = code;
    this.status = status;
  }
}

type Json = Record<string, unknown>;
// ThaID puts these next to the access token, and not always in the ID token.
const PERSON = [
  'pid', 'title', 'given_name', 'middle_name', 'family_name', 'name', 'title_en', 'given_name_en', 'middle_name_en', 'family_name_en', 'name_en',
  'gender', 'birthdate', 'address', 'house_address', 'smartcard_code', 'date_of_issuance', 'date_of_expiry', 'ial',
];
const SKEW_SECONDS = 60;
const KEY_LIFETIME_MS = 3_600_000; // so that a key ThaID withdraws stops being trusted
const KEY_RETRY_MS = 60_000; // and unknown key IDs cannot make us hammer ThaID

export class ThaID {
  readonly #o: Options;
  readonly #issuer: string;
  #keys = new Map<string, JsonWebKey>();
  #keysFetched = 0;

  constructor(options: Options) {
    for (const k of ['clientId', 'clientSecret', 'redirectUri'] as const) {
      if (!options[k]) throw new TypeError(`ThaID: ${k} is required`);
    }
    this.#o = options;
    this.#issuer = (options.issuer ?? PRODUCTION).replace(/\/$/, '');
    const { protocol, hostname } = new URL(this.#issuer);
    if (protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(hostname)) {
      throw new TypeError('ThaID: issuer must use https');
    }
  }

  /** Redirect the visitor to `url` and keep `session` until the callback. */
  async login(): Promise<{ url: string; session: LoginSession }> {
    const session: LoginSession = { state: random(), nonce: random() };
    const q = new URLSearchParams({
      response_type: 'code',
      client_id: this.#o.clientId,
      redirect_uri: this.#o.redirectUri,
      scope: [...new Set(this.#o.openid === false ? this.#o.scopes.filter((s) => s !== 'openid') : ['openid', ...this.#o.scopes])].join(' '),
      state: session.state,
      nonce: session.nonce,
    });
    if (this.#o.pkce) {
      session.verifier = random();
      const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(session.verifier));
      q.set('code_challenge', toBase64Url(new Uint8Array(hash)));
      q.set('code_challenge_method', 'S256');
    }
    return { url: `${this.#issuer}/api/v2/oauth2/auth/?${q}`, session };
  }

  /** Pass the callback URL (`/callback?code=...`) or its URLSearchParams, and the session from login(). */
  async callback(url: string | URL | URLSearchParams, session: LoginSession | null | undefined): Promise<{ user: Claims; tokens: Tokens }> {
    const q = url instanceof URLSearchParams ? url : new URL(url, this.#o.redirectUri).searchParams;
    if (!session?.state || !session.nonce || q.get('state') !== session.state) {
      throw new ThaIDError('state', 'login session is missing or does not match this callback');
    }
    const error = q.get('error');
    if (error) throw new ThaIDError('denied', q.get('error_description') ?? error);
    const code = q.get('code');
    if (!code) throw new ThaIDError('state', 'callback has no code');

    const { tokens, person } = await this.#token({
      grant_type: 'authorization_code',
      code,
      redirect_uri: this.#o.redirectUri,
      ...(session.verifier ? { code_verifier: session.verifier } : {}),
    });
    if (this.#o.openid === false) {
      if (!Object.values(person).some((v) => v !== '')) throw new ThaIDError('token', 'ThaID did not return anything about the person');
      return { user: { ...person, sub: '' }, tokens };
    }
    if (!tokens.idToken) throw new ThaIDError('token', 'ThaID did not return an ID token');
    return { user: { ...person, ...(await this.verify(tokens.idToken, session.nonce)) }, tokens }; // what is signed wins
  }

  async refresh(refreshToken: string): Promise<Tokens> {
    return (await this.#token({ grant_type: 'refresh_token', refresh_token: refreshToken })).tokens;
  }

  async introspect(token: string): Promise<{ active: boolean } & Json> {
    const r = await this.#json(this.#post('introspect', { token }));
    if (typeof r.active !== 'boolean') throw new ThaIDError('http', 'ThaID did not say whether the token is active');
    return r as { active: boolean } & Json;
  }

  async revoke(token: string): Promise<void> {
    await this.#post('revoke', { token });
  }

  /** Check signature, issuer, audience, expiry and nonce of an ID token. */
  async verify(idToken: string, nonce?: string): Promise<Claims> {
    const parts = idToken.split('.');
    const [head = '', body = '', sig = ''] = parts;
    let header: Json, claims: Json, signature: Uint8Array<ArrayBuffer>;
    try {
      if (parts.length !== 3) throw new Error('expected three parts');
      header = parse(fromBase64Url(head));
      claims = parse(fromBase64Url(body));
      signature = fromBase64Url(sig);
    } catch (e) {
      throw new ThaIDError('token', 'malformed ID token', undefined, e);
    }
    if (header.alg !== 'ES256') throw new ThaIDError('token', 'ID token is not signed with ES256');

    const key = await this.#key(String(header.kid ?? ''));
    const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, signature, new TextEncoder().encode(`${head}.${body}`));
    if (!ok) throw new ThaIDError('token', 'ID token signature is not valid');

    const now = Date.now() / 1000;
    const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    const problem =
      claims.iss !== this.#issuer ? 'issuer'
      : !aud.length || aud.some((a) => a !== this.#o.clientId) ? 'audience'
      : claims.azp !== undefined && claims.azp !== this.#o.clientId ? 'authorized party'
      : typeof claims.exp !== 'number' || claims.exp < now - SKEW_SECONDS ? 'expiry'
      : typeof claims.iat !== 'number' || claims.iat > now + SKEW_SECONDS ? 'issue time'
      : claims.nbf !== undefined && (typeof claims.nbf !== 'number' || claims.nbf > now + SKEW_SECONDS) ? 'start time'
      : nonce !== undefined && claims.nonce !== nonce ? 'nonce'
      : typeof claims.sub !== 'string' || !claims.sub ? 'subject'
      : null;
    if (problem) throw new ThaIDError('token', `ID token has a wrong ${problem}`);
    return { ...claims, ...personIn(claims) } as Claims;
  }

  async #key(kid: string): Promise<CryptoKey> {
    const age = Date.now() - this.#keysFetched;
    if (age > KEY_LIFETIME_MS || (!this.#keys.has(kid) && age > KEY_RETRY_MS)) {
      const { keys } = await this.#json(this.#fetch(`${this.#issuer}/jwks/`));
      if (!Array.isArray(keys)) throw new ThaIDError('http', 'ThaID returned no signing keys');
      this.#keys = new Map(keys.map((k: JsonWebKey & { kid?: string }) => [String(k.kid), k]));
      this.#keysFetched = Date.now();
    }
    const jwk = this.#keys.get(kid);
    if (!jwk) throw new ThaIDError('token', 'ID token is signed with an unknown key');
    return crypto.subtle.importKey('jwk', { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  }

  async #token(form: Record<string, string>): Promise<{ tokens: Tokens; person: Json }> {
    const r = await this.#json(this.#post('token', form));
    if (typeof r.access_token !== 'string') throw new ThaIDError('http', 'ThaID returned no access token');
    const tokens = {
      accessToken: r.access_token,
      refreshToken: r.refresh_token as string | undefined,
      idToken: r.id_token as string | undefined,
      expiresIn: r.expires_in === undefined ? undefined : Number(r.expires_in),
      scope: r.scope as string | undefined,
    };
    return { tokens, person: personIn(r) };
  }

  #post(path: string, form: Record<string, string>): Promise<string> {
    // RFC 6749 wants both halves form-encoded first. The official ThaID samples send them raw, so this does too.
    const basic = new TextEncoder().encode(`${this.#o.clientId}:${this.#o.clientSecret}`);
    return this.#fetch(`${this.#issuer}/api/v2/oauth2/${path}/`, {
      method: 'POST',
      headers: { authorization: `Basic ${btoa(String.fromCharCode(...basic))}` },
      body: new URLSearchParams(form),
    });
  }

  async #fetch(url: string, init: RequestInit = {}): Promise<string> {
    let res: Response, text: string;
    try {
      res = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(this.#o.timeoutMs ?? 15_000) });
      text = await res.text();
    } catch (e) {
      throw new ThaIDError('http', 'could not reach ThaID', undefined, e);
    }
    if (!res.ok) throw new ThaIDError('http', `ThaID answered ${res.status}: ${text.slice(0, 300)}`, res.status);
    return text;
  }

  async #json(text: Promise<string>): Promise<Json> {
    const body = await text;
    try {
      const v: unknown = JSON.parse(body);
      if (typeof v === 'object' && v !== null) return v as Json;
    } catch { /* same answer below */ }
    throw new ThaIDError('http', 'ThaID did not answer with a JSON object');
  }
}

/** 1-2345-67890-12-3 becomes x-xxxx-xxxxx-12-3, for logs and screens. */
export function maskPid(pid: string): string {
  return /^\d{13}$/.test(pid) ? `x-xxxx-xxxxx-${pid.slice(10, 12)}-${pid[12]}` : 'x-xxxx-xxxxx-xx-x';
}

/** Numbers become text, so that every field has the type it promises. */
const personIn = (o: Json): Json =>
  Object.fromEntries(PERSON.filter((k) => o[k] != null).map((k) => [k, typeof o[k] === 'number' && k !== 'ial' ? String(o[k]) : o[k]]));
const random = () => toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
const toBase64Url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const fromBase64Url = (s: string) => Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
const parse = (b: Uint8Array) => JSON.parse(new TextDecoder().decode(b)) as Json;
