import { randomBytes } from 'node:crypto';
import { ConflictException, UnauthorizedException } from '@nestjs/common';
import type { CookieOptions, Request } from 'express';

export interface Person {
  pid: string;
  name: string;
  address: string;
  /** Goes into every form of this session. See checkForm(). */
  formToken: string;
}

/** Short-lived things that belong to one browser. In memory, so use Redis or your database when you run more than one server. */
export class Store<T> {
  readonly #items = new Map<string, { value: T; expires: number }>();
  readonly seconds: number;

  constructor(seconds: number) {
    this.seconds = seconds;
  }

  add(value: T): string {
    for (const [id, item] of this.#items) if (item.expires < Date.now()) this.#items.delete(id);
    const id = randomBytes(32).toString('base64url');
    this.#items.set(id, { value, expires: Date.now() + this.seconds * 1000 });
    return id;
  }

  get(id: string): T | undefined {
    const item = this.#items.get(id);
    return item && item.expires > Date.now() ? item.value : undefined;
  }

  take(id: string): T | undefined {
    const value = this.get(id);
    this.#items.delete(id);
    return value;
  }
}

export const people = new Store<Person>(30 * 60);

export const readCookie = (req: Request, name: string) => new RegExp(`(?:^|; )${name}=([\\w-]+)`).exec(req.headers.cookie ?? '')?.[1] ?? '';

export const cookieOptions = (seconds: number): CookieOptions => ({
  httpOnly: true,
  sameSite: 'lax', // "strict" would lose the cookie on the way back from ThaID
  secure: (process.env.THAID_REDIRECT_URI ?? '').startsWith('https:'),
  maxAge: seconds * 1000,
  path: '/',
});

/** Who is asking, according to ThaID. Use this, and never a citizen ID that the browser sends. */
export function currentPerson(req: Request): Person {
  const person = people.get(readCookie(req, 'person'));
  if (!person) throw new UnauthorizedException('ยืนยันตัวตนด้วย ThaID ก่อน');
  return person;
}

/**
 * Call this before anything that changes data. The token shows that the form came from our own page, and that the person has not
 * changed since: with two tabs open, someone could switch user in one and send the form of the other.
 */
export function checkForm(person: Person, token: unknown) {
  if (token !== person.formToken) throw new ConflictException('ผู้ใช้เปลี่ยนไปหลังจากเปิดหน้านี้ คัดลอกข้อความไว้ แล้วโหลดหน้านี้ใหม่');
}
