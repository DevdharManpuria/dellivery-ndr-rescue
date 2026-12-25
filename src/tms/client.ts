import { setTimeout as sleep } from "node:timers/promises";
import { type Priority, RateLimiter } from "./limiter.ts";

export interface Ndr {
  ndr_id: string;
  awb: string;
  brand: string;
  reason_code: string;
  courier_remark: string;
  attempt_no: number;
  attempted_at: string;
  payment_mode: string;
  cod_amount: number;
  customer: { name: string; phone: string; preferred_language: string | null };
  address: { line1: string; city: string; pincode: string; landmark?: string | null };
  items: { sku: string; name: string; qty: number }[];
}

export interface Shipment {
  awb: string;
  status: string;
  payment_mode: string;
  address: Ndr["address"];
  next_attempt: { date: string; slot: string } | null;
  opted_out: boolean;
  timeline: { at: string; event: string; detail: string }[];
}

// The TMS understood us and said no, for example "SUNDAY". Retrying would not help.
export class TmsRejected extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(`TMS rejected the call: ${code} (${status}) ${message}`);
    this.status = status;
    this.code = code;
  }
}

// We never got a usable answer. For a write, this means "maybe saved, maybe not".
export class TmsUnavailable extends Error {}

const MAX_ATTEMPTS = 5;

interface WriteCall {
  body: object;
  idempotencyKey?: string;
}

interface Options {
  baseUrl: string;
  apiKey: string;
  limiter?: RateLimiter;
  backoffMs?: number;
  timeoutMs?: number;
}

export class TmsClient {
  #baseUrl: string;
  #apiKey: string;
  #limiter: RateLimiter;
  #backoffMs: number;
  #timeoutMs: number;
  #served = new Map<string, boolean>(); // pincodes we already asked about

  constructor({ baseUrl, apiKey, limiter = new RateLimiter(), backoffMs = 300, timeoutMs = 5_000 }: Options) {
    this.#baseUrl = baseUrl;
    this.#apiKey = apiKey;
    this.#limiter = limiter;
    this.#backoffMs = backoffMs;
    this.#timeoutMs = timeoutMs;
  }

  // Goes through every page of open NDRs, one page at a time.
  async *openNdrPages(priority: Priority = "background"): AsyncGenerator<Ndr[]> {
    let page: number | null = 1;
    while (page !== null) {
      const result: { data: Ndr[]; next_page: number | null } = await this.#get(
        `/v1/ndr?status=open&page=${page}&per_page=50`,
        priority,
      );
      yield result.data;
      page = result.next_page;
    }
  }

  async findNdr(awb: string, priority: Priority = "customer"): Promise<Ndr | undefined> {
    const result = await this.#get<{ data: Ndr[] }>(`/v1/ndr?awb=${encodeURIComponent(awb)}`, priority);
    return result.data[0];
  }

  getShipment(awb: string, priority: Priority = "customer"): Promise<Shipment> {
    return this.#get(`/v1/shipments/${encodeURIComponent(awb)}`, priority);
  }

  async isServiceable(pincode: string): Promise<boolean> {
    if (!/^[1-9]\d{5}$/.test(pincode)) return false; // not a pincode, so save the call
    let served = this.#served.get(pincode);
    if (served === undefined) {
      served = (await this.#get<{ serviceable: boolean }>(`/v1/pincodes/${pincode}`, "customer")).serviceable;
      this.#served.set(pincode, served);
    }
    return served;
  }

  // Asks the TMS to call this address for every new NDR.
  async registerWebhook(url: string): Promise<void> {
    await this.#call("POST", "/v1/webhooks", "background", { body: { url } });
  }

  // Makes a practice order in the sandbox, with a delivery that just failed.
  createTestNdr(body: { reason_code: string; language: string; customer_name: string }): Promise<Ndr> {
    return this.#call("POST", "/v1/sandbox/ndr", "customer", { body });
  }

  // Every write needs a key. A retry after a lost answer repeats the key, so the TMS does not write twice.
  async write(awb: string, action: string, body: object, idempotencyKey: string): Promise<void> {
    const path = `/v1/shipments/${encodeURIComponent(awb)}/${action}`;
    const result = await this.#call<{ awb: string }>("POST", path, "customer", { body, idempotencyKey });
    // The TMS answers a reused key with the first shipment's result and saves nothing. Never trust that.
    if (result.awb !== awb) throw new Error(`Idempotency key ${idempotencyKey} was already used for ${result.awb}`);
  }

  #get<T>(path: string, priority: Priority): Promise<T> {
    return this.#call<T>("GET", path, priority);
  }

  async #call<T>(method: string, path: string, priority: Priority, write?: WriteCall): Promise<T> {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      await this.#limiter.wait(priority);
      const answer = await this.#send(method, path, write);

      if (answer?.status === 429) {
        // The limiter holds back every call for this long, not just this one.
        this.#limiter.pause((Number(answer.headers.get("retry-after")) || 5) * 1000);
        continue;
      }
      if (answer && answer.status < 500) {
        if (answer.ok) return answer.body as T;
        const { code = "UNKNOWN", message = "" } = (answer.body as { error?: { code?: string; message?: string } }).error ?? {};
        throw new TmsRejected(answer.status, code, message);
      }
      // Wait longer each time, with some randomness so failed calls do not all return together.
      if (attempt < MAX_ATTEMPTS) await sleep(this.#backoffMs * 2 ** (attempt - 1) * (0.5 + Math.random() / 2));
    }
    throw new TmsUnavailable(`No usable answer after ${MAX_ATTEMPTS} attempts: ${method} ${path}`);
  }

  // One attempt. Gives undefined when there was no complete answer: timeout, dropped line or broken JSON.
  async #send(method: string, path: string, write?: WriteCall) {
    try {
      const res = await fetch(this.#baseUrl + path, {
        method,
        headers: {
          authorization: `Bearer ${this.#apiKey}`,
          ...(write && { "content-type": "application/json" }),
          ...(write?.idempotencyKey && { "idempotency-key": write.idempotencyKey }),
        },
        body: write && JSON.stringify(write.body),
        signal: AbortSignal.timeout(this.#timeoutMs),
      });
      return { status: res.status, ok: res.ok, headers: res.headers, body: (await res.json()) as unknown };
    } catch {
      return undefined;
    }
  }
}
