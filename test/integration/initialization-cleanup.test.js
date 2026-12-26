const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("marker initialization cleanup", () => {
  let pack;

  beforeEach(async () => {
    if (lumine.packages.getLoadedPackage("marker"))
      await lumine.packages.unloadPackage("marker", { serialize: false });
    pack = lumine.packages.loadPackage("marker");
    pack.initializeForExternalUse("initialization cleanup spec");
    assert.equal(pack.mainActivationStarted, false);
  });

  afterEach(async () => {
    if (lumine.packages.getLoadedPackage("marker"))
      await lumine.packages.unloadPackage("marker", { serialize: false });
  });

  it("deactivates before activation and can activate afterwards", async () => {
    const scope = pack.lifecycleContext.subscriptions;
    await assert.doesNotReject(pack.deactivate());
    assert.equal(scope.disposed, true);
    const active = await lumine.packages.activatePackage("marker");
    assert.equal(active.mainActivated, true);
    assert.equal(active.lifecycleContext.subscriptions.disposed, false);
  });

  it("unloads an initialized main before activation", async () => {
    const scope = pack.lifecycleContext.subscriptions;
    await assert.doesNotReject(lumine.packages.unloadPackage("marker", { serialize: false }));
    assert.equal(scope.disposed, true);
    assert.equal(lumine.packages.getLoadedPackage("marker"), undefined);
  });
});
