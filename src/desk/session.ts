import { createHmac, timingSafeEqual } from "node:crypto";
import type { CookieOptions } from "express";

export interface Viewer {
  name: string;
  role: "desk" | "guest"; // a guest may look around, but sees no phone numbers and addresses
}

// "__Host-" makes the browser refuse this cookie from any other website, also from other onrender.com apps.
export const COOKIE = "__Host-desk";
const HOURS = 12; // one long shift
const MIN_PASSWORD = 12;

// Who is signed in to the ops console. The cookie holds the name and role, signed with a secret,
// so nobody can change it and we need no table of sessions.
export class Sessions {
  #secret: Buffer;
  #password: string | undefined;

  constructor(appSecret: string, password?: string) {
    if (password && password.length < MIN_PASSWORD) console.error(`Desk sign-in is off: DESK_PASSWORD needs ${MIN_PASSWORD} characters or more`);
    this.#password = password && password.length >= MIN_PASSWORD ? password : undefined;
    // The password is part of the secret, so a new password signs everyone out.
    this.#secret = createHmac("sha256", appSecret).update(`desk sessions:${this.#password ?? ""}`).digest();
  }

  isPassword(given: string): boolean {
    return this.#password !== undefined && timingSafeEqual(this.#sign(given), this.#sign(this.#password));
  }

  cookie(viewer: Viewer, now = Date.now()): [name: string, value: string, options: CookieOptions] {
    const maxAge = HOURS * 3_600_000;
    const content = Buffer.from(JSON.stringify({ ...viewer, until: now + maxAge })).toString("base64url");
    // httpOnly: scripts cannot read it. strict: other websites cannot make requests in our name.
    return [COOKIE, `${content}.${this.#sign(content).toString("base64url")}`, { httpOnly: true, secure: true, sameSite: "strict", path: "/", maxAge }];
  }

  // Gives undefined for a missing, changed or expired cookie.
  viewer(cookies = "", now = Date.now()): Viewer | undefined {
    const [, content, signature] = cookies.match(new RegExp(`(?:^|; )${COOKIE}=([\\w-]+)\\.([\\w-]{43})(?:;|$)`)) ?? [];
    if (!content || !signature || !timingSafeEqual(this.#sign(content), Buffer.from(signature, "base64url"))) return undefined;
    const { name, role, until } = JSON.parse(Buffer.from(content, "base64url").toString("utf8")) as Viewer & { until: number };
    return until > now ? { name, role } : undefined;
  }

  #sign(text: string): Buffer {
    return createHmac("sha256", this.#secret).update(text).digest();
  }
}
