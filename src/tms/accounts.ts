import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import type { Db } from "../db.ts";
import type { TmsClient } from "./client.ts";

export interface Account {
  id: string | null; // null is our own account
  tms: TmsClient;
}

// Finds the TMS client for a conversation. One client per key, because the rate limit is per key.
export class TmsAccounts {
  #db: Db;
  #ownKey: string;
  #createClient: (apiKey: string) => TmsClient;
  #clients = new Map<string, TmsClient>();
  readonly own: TmsClient;

  constructor(db: Db, ownKey: string, createClient: (apiKey: string) => TmsClient) {
    this.#db = db;
    this.#ownKey = ownKey;
    this.#createClient = createClient;
    this.own = createClient(ownKey);
  }

  forKey(apiKey: string): Account {
    if (apiKey === this.#ownKey) return { id: null, tms: this.own };
    const id = this.#derive("account id", apiKey).toString("hex").slice(0, 32);
    return { id, tms: this.#client(id, apiKey) };
  }

  async forId(id: string | null): Promise<TmsClient> {
    if (id === null) return this.own;
    const known = this.#clients.get(id);
    if (known) return known;
    const { rows: [row] } = await this.#db.query<{ sealed_key: string }>("select sealed_key from tms_accounts where id = $1", [id]);
    if (!row) throw new Error(`Unknown TMS account ${id}`);
    return this.#client(id, this.#open(row.sealed_key));
  }

  // Call this once the TMS has accepted the key, so we never store random input.
  async remember(id: string, apiKey: string): Promise<void> {
    await this.#db.query("insert into tms_accounts (id, sealed_key) values ($1, $2) on conflict (id) do nothing", [id, this.#seal(apiKey)]);
  }

  forget(id: string): void {
    this.#clients.delete(id);
  }

  #client(id: string, apiKey: string): TmsClient {
    const client = this.#clients.get(id) ?? this.#createClient(apiKey);
    this.#clients.set(id, client);
    return client;
  }

  // AES-GCM, locked with a secret made from our own key. A leaked database alone does not reveal the keys.
  #seal(text: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.#derive("sealing"), iv);
    const sealed = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), sealed]).toString("base64");
  }

  #open(sealed: string): string {
    const bytes = Buffer.from(sealed, "base64");
    const decipher = createDecipheriv("aes-256-gcm", this.#derive("sealing"), bytes.subarray(0, 12));
    decipher.setAuthTag(bytes.subarray(12, 28));
    return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8");
  }

  #derive(purpose: string, text = ""): Buffer {
    return createHmac("sha256", this.#ownKey).update(`${purpose}:${text}`).digest();
  }
}
