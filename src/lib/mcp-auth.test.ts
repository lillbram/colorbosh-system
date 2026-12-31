import assert from "node:assert/strict";
import { test } from "node:test";
import { isMcpAuthorized } from "./mcp-auth";

const token = "t".repeat(40);

test("the right bearer token is accepted", () => {
  assert.equal(isMcpAuthorized(`Bearer ${token}`, token), true);
});

test("a missing or wrong token is rejected", () => {
  for (const header of [null, "", "Bearer ", token, `bearer ${token}`, `Bearer ${token}x`, "Bearer wrong"]) {
    assert.equal(isMcpAuthorized(header, token), false, String(header));
  }
});

test("without a strong configured token nothing is accepted", () => {
  for (const configured of [undefined, "", "short"]) {
    assert.equal(isMcpAuthorized(`Bearer ${configured ?? ""}`, configured), false, String(configured));
  }
});
