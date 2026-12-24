export type Priority = "customer" | "background";

// A little over a minute, because calls do not reach the TMS exactly when we send them.
const WINDOW_MS = 61_000;

// The TMS allows 30 calls a minute. Every call waits here until there is room for it.
export class RateLimiter {
  #limit: number;
  #reserved: number;
  #sentAt: number[] = [];
  #waiting: Record<Priority, (() => void)[]> = { customer: [], background: [] };
  #pausedUntil = 0;
  #timer: NodeJS.Timeout | undefined;

  // Background work may never use the reserved calls, so a customer does not wait for polling.
  constructor(limit = 30, reservedForCustomers = 10) {
    this.#limit = limit;
    this.#reserved = reservedForCustomers;
  }

  wait(priority: Priority): Promise<void> {
    return new Promise((go) => {
      this.#waiting[priority].push(go);
      this.#release();
    });
  }

  // The TMS said "too many requests": send nothing until this time has passed.
  pause(ms: number): void {
    this.#pausedUntil = Math.max(this.#pausedUntil, Date.now() + ms);
  }

  #release(): void {
    const now = Date.now();
    const paused = now < this.#pausedUntil;
    this.#sentAt = this.#sentAt.filter((sent) => sent > now - WINDOW_MS);

    while (!paused) {
      const go = this.#next();
      if (!go) break;
      this.#sentAt.push(now);
      go();
    }

    clearTimeout(this.#timer);
    if (this.#waiting.customer.length + this.#waiting.background.length === 0) return;
    // Try again when the pause ends, or when the oldest call is more than a minute old.
    const retryAt = paused ? this.#pausedUntil : (this.#sentAt[0] ?? now) + WINDOW_MS;
    this.#timer = setTimeout(() => this.#release(), retryAt - now);
  }

  // Customers first. Background only while enough calls are left for customers.
  #next(): (() => void) | undefined {
    const used = this.#sentAt.length;
    if (used < this.#limit && this.#waiting.customer.length) return this.#waiting.customer.shift();
    if (used < this.#limit - this.#reserved) return this.#waiting.background.shift();
    return undefined;
  }
}
