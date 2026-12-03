import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { test } from "node:test";
import { config } from "../proxy";

/** True when the proxy (and so the login check) runs for this path. */
const guarded = (path: string) => config.matcher.some((m) => new RegExp(`^${m}$`).test(path));

test("a path that only looks like a file still needs login", () => {
  for (const path of [
    "/sales/x.png",
    "/sales/x.jpg",
    "/sales/x.svg",
    "/sales/logo.svg",
    "/stock/x.webp",
    "/cash-flow/proof/x.jpeg",
    "/x.gif",
    "/icons/../sales/x.png",
    "/icons/a/b.png",
    "/sales",
    "/",
  ]) {
    assert.equal(guarded(path), true, path);
  }
});

test("public files load without login", () => {
  const icons = readdirSync("public/icons").map((f) => `/icons/${f}`);
  for (const path of ["/logo.svg", "/sw.js", "/offline.html", "/manifest.webmanifest", "/favicon.ico", ...icons]) {
    assert.equal(guarded(path), false, path);
  }
});
