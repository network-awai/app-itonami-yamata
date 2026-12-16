import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  bothHeaders,
  legacyNameCounts,
  LEGACY_LOG_INTERVAL_MS,
  noteLegacyName,
  readEnv,
  readHeader,
  resetLegacyNameCounts,
  ROUTER_ENV,
  ROUTER_REQUEST_HEADERS,
  ROUTER_RESPONSE_HEADERS,
  summarizeLegacyLog,
} from "./names.mts";
import { parseServiceArgs } from "./router-service.mts";

function captureLog(fn: () => void): string[] {
  const lines: string[] = [];
  const orig = console.log;
  console.log = (...args: unknown[]) => void lines.push(args.map(String).join(" "));
  try {
    fn();
  } finally {
    console.log = orig;
  }
  return lines;
}

describe("router dual-name window", () => {
  it("prefers the yamata header and falls back to the old one", () => {
    resetLegacyNameCounts();
    const [name, legacy] = ROUTER_REQUEST_HEADERS.prefixKey;
    assert.equal(readHeader({ [name]: "new", [legacy]: "old" }, ROUTER_REQUEST_HEADERS.prefixKey), "new");
    assert.deepEqual(legacyNameCounts(), {});
    const lines = captureLog(() => {
      assert.equal(readHeader({ [legacy]: "old" }, ROUTER_REQUEST_HEADERS.prefixKey), "old");
    });
    assert.deepEqual(legacyNameCounts(), { [legacy]: 1 });
    assert.equal(readHeader({}, ROUTER_REQUEST_HEADERS.prefixKey), undefined);
    // The log line carries the name and a count only, never the value.
    assert.equal(lines.length, 1);
    const { at, ...rest } = JSON.parse(lines[0]!) as { at: string };
    assert.deepEqual(rest, { event: "legacy_name_seen", component: "yamata-router", name: legacy, count: 1 });
    assert.match(at, /^\d{4}-\d{2}-\d{2}T/);
    assert.doesNotMatch(lines[0]!, /old"/);
  });

  it("logs an old name at most once per interval", () => {
    resetLegacyNameCounts();
    const t = 1_000_000;
    const lines = captureLog(() => {
      noteLegacyName("x", t);
      noteLegacyName("x", t + 1);
      noteLegacyName("x", t + LEGACY_LOG_INTERVAL_MS);
    });
    assert.equal(lines.length, 2);
    assert.deepEqual(legacyNameCounts(), { x: 3 });
  });

  it("sends both response header names", () => {
    assert.deepEqual(bothHeaders(ROUTER_RESPONSE_HEADERS.prefixAffinity, "hit"), {
      "x-yamata-prefix-affinity": "hit",
      "x-murakumo-prefix-affinity": "hit",
    });
  });

  it("reads router env by the yamata name first", () => {
    resetLegacyNameCounts();
    assert.equal(readEnv({ YAMATA_ROUTER_PORT: "1", MURAKUMO_ROUTER_PORT: "2" }, ROUTER_ENV.port), "1");
    captureLog(() => assert.equal(readEnv({ MURAKUMO_ROUTER_PORT: "2" }, ROUTER_ENV.port), "2"));
    assert.deepEqual(legacyNameCounts(), { MURAKUMO_ROUTER_PORT: 1 });
  });

  it("router-service takes host, port and token file from either name", () => {
    const n = parseServiceArgs([], { MURAKUMO_FLEET_CONFIG: "/x.json", YAMATA_ROUTER_HOST: "127.0.0.2", YAMATA_ROUTER_PORT: "18299", YAMATA_ROUTER_TOKEN_FILE: "/t" });
    assert.equal(n.host, "127.0.0.2");
    assert.equal(n.port, 18299);
    assert.equal(n.tokenFile, "/t");
    const o = captureLog(() => {
      const r = parseServiceArgs([], { MURAKUMO_FLEET_CONFIG: "/x.json", MURAKUMO_ROUTER_HOST: "127.0.0.3", MURAKUMO_ROUTER_PORT: "18298", YAMATA_ROUTER_PORT: "18297" });
      assert.equal(r.host, "127.0.0.3");
      assert.equal(r.port, 18297);
    });
    assert.equal(o.length >= 1, true);
  });
});

describe("legacy log summary", () => {
  const now = Date.parse("2027-01-01T00:00:00Z");
  const line = (name: string, at: string) => JSON.stringify({ event: "legacy_name_seen", component: "yamata-router", name, count: 1, at });
  it("is quiet only when no old name was seen for the period and the log reaches back that far", () => {
    const text = [line("x-murakumo-prefix-key", "2026-12-01T00:00:00Z"), "not json", '{"event":"done"}'].join("\n");
    assert.deepEqual(summarizeLegacyLog(text, "2026-11-01T00:00:00Z", now), {
      lastSeen: { "x-murakumo-prefix-key": "2026-12-01T00:00:00Z" },
      logStart: "2026-11-01T00:00:00Z",
      quiet: true,
    });
    assert.equal(summarizeLegacyLog(text, "2026-12-30T00:00:00Z", now).quiet, false);
    assert.equal(summarizeLegacyLog(line("MURAKUMO_ROUTER_PORT", "2026-12-25T00:00:00Z"), "2026-11-01T00:00:00Z", now).quiet, false);
    assert.equal(summarizeLegacyLog("", null, now).quiet, false);
  });
});
