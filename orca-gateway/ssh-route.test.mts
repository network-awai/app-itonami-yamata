import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { activeLabel, gatewayFiles, LABEL, runningFiles } from "./install.mts";
import { LEGACY_LAUNCH_AGENT_LABEL } from "./names.mts";
import { SshRouteSelector, sshRoutes } from "./ssh-route.mts";

describe("ssh routes to the router host", () => {
  it("tries the direct route first, then the jump host", () => {
    assert.deepEqual(sshRoutes("dan-lan").map((r) => r.args), [["dan-lan"], ["-J", "gad@gad", "dan-lan"]]);
    assert.deepEqual(sshRoutes("dan-lan", "none").map((r) => r.name), ["direct"]);
  });

  it("refuses a host that ssh would read as an option", () => {
    assert.throws(() => sshRoutes("-oProxyCommand=x"));
    assert.throws(() => sshRoutes("dan-lan", "-oProxyCommand=x"));
    assert.throws(() => sshRoutes("dan-lan", "a b"));
  });

  it("moves to the jump host when the direct route never became ready", () => {
    const s = new SshRouteSelector(sshRoutes("dan-lan"));
    assert.equal(s.current.name, "direct");
    assert.equal(s.tunnelStopped(false).name, "jump");
    assert.deepEqual(s.inOrder.map((r) => r.name), ["jump", "direct"]);
    assert.equal(s.tunnelStopped(false).name, "direct");
  });

  it("stays on the route that worked when its tunnel drops, and leaves it when it does not come back", () => {
    const s = new SshRouteSelector(sshRoutes("dan-lan"));
    s.tunnelStopped(false);
    assert.equal(s.tunnelStopped(true).name, "jump");
    assert.equal(s.tunnelStopped(true).name, "jump");
    assert.equal(s.tunnelStopped(false).name, "direct");
    assert.equal(s.tunnelStopped(true).name, "direct");
  });

  it("is deployed with the gateway and restarts it on change", () => {
    assert.ok(gatewayFiles.includes("ssh-route.mts"));
    assert.ok(runningFiles.has("ssh-route.mts"));
  });

  it("restarts the label that launchd really has loaded", () => {
    assert.equal(activeLabel((l) => l === LEGACY_LAUNCH_AGENT_LABEL), LEGACY_LAUNCH_AGENT_LABEL);
    assert.equal(activeLabel((l) => l === LABEL), LABEL);
    assert.equal(activeLabel(() => true), LABEL);
    assert.equal(activeLabel(() => false), LABEL);
  });
});
