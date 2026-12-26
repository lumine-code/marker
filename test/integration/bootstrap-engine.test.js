const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { createRequire } = require("node:module");

describe("marker engine module identity", () => {
  // Processing fixtures use a real grammar; None deliberately disables this package.
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
  });

  let pack;
  const currentRequire = () => createRequire(path.join(pack.path, "package.json"));

  beforeEach(async () => {
    if (lumine.packages.isPackageLoaded("marker")) await lumine.packages.unloadPackage("marker");
    pack = await lumine.packages.activatePackage("marker");
  });

  afterEach(async () => {
    await lumine.packages.unloadPackage("marker");
  });

  it("registers and attaches the synchronous engine without loading compatibility modules", async () => {
    const load = currentRequire();
    for (const name of ["cursors", "layer"]) {
      const filename = load.resolve(`./lib/${name}.js`);
      assert.equal(
        Object.values(require.cache).some((entry) => entry?.filename === filename),
        false,
      );
    }
    const service = pack.mainModule.provideMarkerRegistry();
    assert.equal(service, pack.mainModule.provideMarkerRegistry());
    assert.equal(
      service.providers().some((provider) => provider.name === "cursors"),
      true,
    );
    const editor = await lumine.workspace.open();
    const handle = service.attach(editor);
    const engine = load("./lib/registry");
    const legacy = load("./lib/layer");
    const set = pack.mainModule.registry.sets.get(editor);
    assert.equal(set instanceof legacy.LayerSet, true);
    assert.equal(handle.layerFor("cursors"), set.layers.get("cursors"));
    assert.equal(handle.layerFor("cursors") instanceof legacy.Layer, true);
    assert.equal(legacy.LayerSet, engine.LayerSet);
    assert.deepEqual(Object.keys(legacy), ["Layer", "LayerSet"]);
    assert.deepEqual(Object.keys(engine), ["AttachHandle", "Registry"]);
    handle.dispose();
    editor.destroy();
  });

  for (const helper of ["cursors", "layer"]) {
    it(`shares the engine when ${helper} is required before the package main module`, async () => {
      await lumine.packages.unloadPackage("marker");
      const early = currentRequire()(`./lib/${helper}`);
      pack = await lumine.packages.activatePackage("marker");
      const engine = currentRequire()("./lib/registry");
      for (const [name, value] of Object.entries(early)) assert.equal(engine[name], value);
      assert.equal(pack.mainModule.cursors instanceof engine.Cursors, true);
      assert.equal(pack.mainModule.registry instanceof engine.Registry, true);
    });
  }

  it("retires the old service and reacquires every constructor after unload and reload", async () => {
    const old = currentRequire()("./lib/registry");
    const service = pack.mainModule.provideMarkerRegistry();
    await lumine.packages.unloadPackage("marker");
    assert.deepEqual(service.providers(), []);
    pack = await lumine.packages.activatePackage("marker");
    const fresh = currentRequire()("./lib/registry");
    for (const name of ["Registry", "Cursors", "Layer", "LayerSet"])
      assert.notEqual(fresh[name], old[name]);
    assert.equal(currentRequire()("./lib/cursors").Cursors, fresh.Cursors);
    assert.equal(currentRequire()("./lib/layer").LayerSet, fresh.LayerSet);
    assert.equal(pack.mainModule.cursors instanceof fresh.Cursors, true);
    assert.equal(pack.mainModule.registry instanceof fresh.Registry, true);
  });
});
