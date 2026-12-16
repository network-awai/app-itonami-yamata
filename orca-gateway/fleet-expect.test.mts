import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  evaluateFleetReadiness,
  evaluateFromEnv,
  expectedFromFleetConfig,
  type RouterHealthPeers,
} from "./fleet-expect.mts";

const MODEL = "qwen4-35b-a3b";
const THREE = ["benjamin", "issachar", "levi"];
const EIGHT = ["dan", "joseph", "benjamin", "issachar", "levi", "zebulun", "judah", "jacob"];

/** Router /health shape: every configured peer, ready or not, plus a non-qwen4 peer. */
function health(nodes: string[], idle: string[] = []): RouterHealthPeers {
  const peers: RouterHealthPeers["peers"] = {};
  for (const n of nodes) peers[n] = { lanes: { [MODEL]: { model: MODEL, ready: !idle.includes(n) } } };
  peers["7735hs-mq-220"] = { lanes: { "qwen3-8b-q4_k_m": { model: "qwen3-8b-q4_k_m", ready: true } } };
  return { peers };
}

const fleetConfig = (nodes: string[]) => ({
  peers: [
    ...nodes.map((node) => ({ node, models: [MODEL], laneName: MODEL, enabled: true })),
    { node: "7735hs-mq-220", models: ["qwen3-8b-q4_k_m"], enabled: true },
    { node: "retired", models: [MODEL], enabled: false },
  ],
});

describe("fleet readiness: expected nodes are not hard-coded", () => {
  for (const nodes of [THREE, EIGHT]) {
    const n = nodes.length;
    describe(`${n}-node fleet`, () => {
      it("all ready passes and the non-qwen4 peer is not expected", () => {
        const r = evaluateFleetReadiness({ health: health(nodes), model: MODEL });
        assert.equal(r.ok, true);
        assert.deepEqual(r.expected, [...nodes].sort());
        assert.equal(r.ready.length, n);
        assert.equal(r.minReady, Math.max(1, n - 2));
        assert.deepEqual(r.idle, []);
      });

      it("passes with 2 nodes deliberately idle (headroom rule)", () => {
        const r = evaluateFleetReadiness({ health: health(nodes, nodes.slice(0, 2)), model: MODEL });
        assert.equal(r.ok, true);
        assert.deepEqual(r.idle, nodes.slice(0, 2).sort());
      });

      it("fails with 3 nodes idle", () => {
        const r = evaluateFleetReadiness({ health: health(nodes, nodes.slice(0, 3)), model: MODEL });
        assert.equal(r.ok, false);
      });

      it("a strict minimum requires every expected node", () => {
        const r = evaluateFleetReadiness({ health: health(nodes, [nodes[0]]), model: MODEL, minReady: n });
        assert.equal(r.ok, false);
        assert.equal(evaluateFleetReadiness({ health: health(nodes), model: MODEL, minReady: n }).ok, true);
      });

      it("a fleet config node missing from /health counts as idle", () => {
        const expected = expectedFromFleetConfig(fleetConfig(nodes), MODEL);
        assert.deepEqual(expected, [...nodes].sort());
        const r = evaluateFleetReadiness({ health: health(nodes.slice(1)), model: MODEL, expected });
        assert.equal(r.source, "fleet-config");
        assert.deepEqual(r.idle, [nodes[0]]);
        assert.equal(r.ok, true);
      });
    });
  }

  it("the old 3-node expectation does not fail an 8-node fleet", () => {
    const r = evaluateFleetReadiness({ health: health(EIGHT), model: MODEL });
    assert.equal(r.ok, true);
    assert.equal(r.ready.length, 8);
  });

  it("reads YAMATA_VERIFY_FLEET_CONFIG and YAMATA_VERIFY_MIN_READY", () => {
    const dir = mkdtempSync(join(tmpdir(), "fleet-expect-"));
    const path = join(dir, "fleet.json");
    writeFileSync(path, JSON.stringify(fleetConfig(EIGHT)));
    const r = evaluateFromEnv({ YAMATA_VERIFY_FLEET_CONFIG: path, YAMATA_VERIFY_MIN_READY: "8" }, health(EIGHT, ["jacob"]), MODEL);
    assert.equal(r.minReady, 8);
    assert.equal(r.ok, false);
    assert.equal(evaluateFromEnv({ YAMATA_VERIFY_IDLE_ALLOWANCE: "0" }, health(THREE, ["levi"]), MODEL).ok, false);
    assert.throws(() => evaluateFromEnv({ YAMATA_VERIFY_MIN_READY: "x" }, health(THREE), MODEL));
  });

  it("an empty fleet fails closed", () => {
    assert.throws(() => evaluateFleetReadiness({ health: { peers: {} }, model: MODEL }));
  });
});
