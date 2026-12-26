import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { fileURLToPath } from "node:url";
import express from "express";

const web = (path: string) => fileURLToPath(new URL(`../web/${path}`, import.meta.url));

// The screens: plain HTML and CSS, plus a little TypeScript. Browsers cannot read TypeScript, so Node
// removes the types when the server starts. That way there is no build step.
export function pages() {
  const router = express.Router();
  router.get("/", (_req, res) => res.sendFile(web("start.html")));
  router.get("/chat/:id", (_req, res) => res.sendFile(web("chat.html")));
  router.get(["/desk", "/desk/:ref"], (_req, res) => res.sendFile(web("desk.html")));
  router.get("/numbers", (_req, res) => res.sendFile(web("numbers.html")));
  for (const name of ["start", "chat", "desk", "desk-words", "numbers", "shared"]) {
    const script = stripTypeScriptTypes(readFileSync(web(`${name}.ts`), "utf8")).replaceAll(/(from "\.\/[\w-]+)\.ts"/g, '$1.js"');
    router.get(`/assets/${name}.js`, (_req, res) => void res.type("js").send(script));
  }
  router.use("/assets/fonts", express.static(web("assets/fonts"), { immutable: true, maxAge: "1y" }));
  router.use("/assets", express.static(web("assets")));
  return router;
}

// Our pages load nothing from other websites, and nobody may show them inside their own page.
export function safeHeaders(_req: express.Request, res: express.Response, next: express.NextFunction): void {
  res.set({
    "Content-Security-Policy": "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer", // the chat link is private, so do not tell other websites about it
  });
  next();
}
