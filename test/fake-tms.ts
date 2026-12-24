import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Ndr } from "../src/tms/client.ts";

export type Failure = "500" | "429" | "drop" | "broken-json" | "slow";

export function makeNdr(n: number, changes: Partial<Ndr> = {}): Ndr {
  return {
    ndr_id: `NDR${n}`, awb: `AWB${n}`, brand: "Test Brand", reason_code: "CUSTOMER_NOT_REACHABLE",
    courier_remark: "No answer", attempt_no: 1, attempted_at: "2026-12-24T05:00:00.000Z",
    payment_mode: "COD", cod_amount: 499,
    customer: { name: "Test Person", phone: `90000${String(n).padStart(5, "0")}`, preferred_language: "en" },
    address: { line1: "1, Test Road", city: "Pune", pincode: "411021" },
    items: [{ sku: "SKU1", name: "Kurta", qty: 1 }],
    ...changes,
  };
}

// A small copy of the sandbox that fails on command, so we can test what is rare in real life.
export class FakeTms {
  ndrs: Ndr[] = [];
  failures: Failure[] = []; // one is used up by each call, in order
  calls: string[] = [];
  #server: Server | undefined;

  async start(): Promise<string> {
    this.#server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://tms");
      this.calls.push(`${req.method} ${url.pathname}${url.search}`);
      const reply = (status: number, body: unknown, headers = {}) =>
        res.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(body));

      const failure = this.failures.shift();
      if (failure === "500") return reply(500, { error: { code: "INTERNAL", message: "Try again" } });
      if (failure === "429") return reply(429, { error: { code: "RATE_LIMITED", message: "" } }, { "retry-after": "1" });
      if (failure === "drop") return req.socket.destroy();
      if (failure === "broken-json") return res.writeHead(200).end('{"data": [');
      if (failure === "slow") return; // never answers

      if (url.pathname === "/v1/ndr") {
        const awb = url.searchParams.get("awb");
        if (awb) return reply(200, { data: this.ndrs.filter((ndr) => ndr.awb === awb), next_page: null });
        const page = Number(url.searchParams.get("page"));
        const perPage = Number(url.searchParams.get("per_page"));
        const data = this.ndrs.slice((page - 1) * perPage, page * perPage);
        return reply(200, { data, next_page: page * perPage < this.ndrs.length ? page + 1 : null });
      }
      const pincode = url.pathname.match(/^\/v1\/pincodes\/(\d+)$/)?.[1];
      if (pincode) return reply(200, { pincode, valid: true, serviceable: pincode !== "999999" });
      return reply(404, { error: { code: "NOT_FOUND", message: "No such shipment" } });
    });
    await new Promise<void>((ready) => this.#server?.listen(0, ready));
    return `http://localhost:${(this.#server.address() as AddressInfo).port}`;
  }

  stop(): void {
    this.#server?.closeAllConnections();
    this.#server?.close();
  }
}
