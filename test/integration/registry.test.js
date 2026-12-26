const { describe, beforeEach, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");
describe("marker registry", () => {
  // Processing fixtures use a real grammar; None deliberately disables this package.
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
  });

  let workspaceElement, mainModule, service;

  async function activate() {
    const pack = await lumine.packages.activatePackage("marker");
    mainModule = pack.mainModule;
    service = mainModule.provideMarkerRegistry();
    // These specs exercise the hub's mechanics against their own inline
    // providers; the built-in cursors layer would skew every census.
    mainModule.cursors.destroy();
    return mainModule;
  }

  async function makeEditor() {
    const editor = await lumine.workspace.open();
    editor.setText(Array.from({ length: 10 }, (_, i) => `line ${i}`).join("\n"));
    return editor;
  }

  beforeEach(async () => {
    workspaceElement = lumine.views.getView(lumine.workspace);
    workspaceElement.style.width = "800px";
    workspaceElement.style.height = "600px";
    globalThis.attachToDOM(workspaceElement);
    await activate();
  });

  describe("providers", () => {
    it("builds one layer per registered provider on attach", async () => {
      mainModule.consumeMarkerLayer({ name: "a", getItems: () => [{ row: 1 }] });
      mainModule.consumeMarkerLayer({ name: "b", getItems: () => [{ row: 2 }] });

      const handle = service.attach(await makeEditor());

      assert.deepEqual(
        [...handle.layers()].map((layer) => layer.name),
        ["a", "b"],
      );
      assert.deepEqual(
        service.providers().map((props) => props.name),
        ["a", "b"],
      );
    });

    it("reaches every live editor with a provider registered after attach", async () => {
      const first = service.attach(await makeEditor());
      const second = service.attach(await makeEditor());

      mainModule.consumeMarkerLayer({ name: "late", getItems: () => [] });

      assert.notEqual(first.layerFor("late"), undefined);
      assert.notEqual(second.layerFor("late"), undefined);
    });

    // The loser of a name collision must not be able to unregister the winner --
    // disposing it used to take the registered layer with it.
    it("refuses a duplicate name with an inert disposable", async (t) => {
      t.mock.method(console, "warn", () => {});
      const handle = service.attach(await makeEditor());

      const first = mainModule.consumeMarkerLayer({ name: "dup", getItems: () => [{ row: 1 }] });
      const second = mainModule.consumeMarkerLayer({ name: "dup", getItems: () => [{ row: 5 }] });

      second.dispose();

      assert.equal(console.warn.mock.callCount(), 1);
      assert.match(console.warn.mock.calls[0].arguments[0], /already registered/);
      assert.notEqual(handle.layerFor("dup"), undefined);
      assert.equal(service.providers().length, 1);

      first.dispose();
      assert.equal(service.providers().length, 0);
    });

    it("removes a disposed provider's layer from every editor and says so", async (t) => {
      const disposable = mainModule.consumeMarkerLayer({ name: "a", getItems: () => [] });
      const handle = service.attach(await makeEditor());
      const membership = t.mock.fn();
      service.onDidChangeLayers(membership);

      disposable.dispose();

      assert.equal(handle.layerFor("a"), undefined);
      assert.ok(membership.mock.callCount() > 0);
    });
  });

  describe("enabled", () => {
    it("builds a reentrant replacement in every editor before old cleanup finishes", async (t) => {
      let registration;
      const replacement = t.mock.fn();
      const original = mainModule.consumeMarkerLayer({
        name: "a",
        initialize: (layer) =>
          layer.disposables.add({
            dispose: () => {
              registration ??= mainModule.consumeMarkerLayer({
                name: "a",
                initialize: replacement,
                getItems: () => [{ row: 3 }],
              });
            },
          }),
      });
      const first = service.attach(await makeEditor());
      const second = service.attach(await makeEditor());
      // Disposing a provider, rather than disabling it, frees the name for a
      // new descriptor registered by the first editor's cleanup callback.
      original.dispose();
      first.updateSync();
      second.updateSync();
      assert.equal(replacement.mock.callCount(), 2);
      assert.deepEqual(first.layerFor("a").items, [{ row: 3 }]);
      assert.deepEqual(second.layerFor("a").items, [{ row: 3 }]);
    });

    it("keeps fresh layers when cleanup immediately enables their provider again", async (t) => {
      let restore = true;
      const initialize = t.mock.fn((layer) => {
        layer.disposables.add({
          dispose: () => {
            if (!restore) return;
            restore = false;
            mainModule.registry.setEnabled("a", true);
          },
        });
      });
      mainModule.consumeMarkerLayer({ name: "a", initialize, getItems: () => [{ row: 1 }] });
      const first = service.attach(await makeEditor());
      const second = service.attach(await makeEditor());
      const oldFirst = first.layerFor("a");
      const oldSecond = second.layerFor("a");
      mainModule.registry.setEnabled("a", false);
      assert.equal(oldFirst.destroyed, true);
      assert.equal(oldSecond.destroyed, true);
      assert.notEqual(first.layerFor("a"), oldFirst);
      assert.notEqual(second.layerFor("a"), oldSecond);
      assert.equal(first.layerFor("a").destroyed, false);
      assert.equal(second.layerFor("a").destroyed, false);
      assert.equal(initialize.mock.callCount(), 4);
    });

    it("ignores copied config callbacks after their provider is replaced", async (t) => {
      const callbacks = new Map();
      const subscribe = lumine.config.onDidChange.bind(lumine.config);
      t.mock.method(lumine.config, "onDidChange", (key, ...args) => {
        if (["marker.oldEnabled", "marker.oldLimit"].includes(key)) callbacks.set(key, args.at(-1));
        return subscribe(key, ...args);
      });
      const old = mainModule.consumeMarkerLayer({
        name: "a",
        enabled: "marker.oldEnabled",
        threshold: "marker.oldLimit",
        getItems: () => [{ row: 1 }],
      });
      const handle = service.attach(await makeEditor());
      old.dispose();
      mainModule.consumeMarkerLayer({ name: "a", getItems: () => [{ row: 3 }] });
      handle.updateSync();
      const replacement = handle.layerFor("a");
      callbacks.get("marker.oldEnabled")({ newValue: false });
      callbacks.get("marker.oldLimit")({ newValue: 9 });
      assert.equal(handle.layerFor("a"), replacement);
      assert.deepEqual(replacement.items, [{ row: 3 }]);
      assert.equal(replacement.limit, 0);
      assert.equal(mainModule.registry.isEnabled("a"), true);
    });

    it("releases an editor set if provider initialization fails", async (t) => {
      const editor = await makeEditor();
      const dispose = t.mock.fn();
      mainModule.consumeMarkerLayer({
        name: "a",
        initialize: (layer) => {
          layer.disposables.add({ dispose });
          throw new Error("Initialization failed");
        },
      });
      assert.throws(
        () => service.attach(editor),
        (error) => error instanceof Error && error.message === "Initialization failed",
      );
      assert.equal(mainModule.registry.sets.has(editor), false);
      assert.equal(dispose.mock.callCount(), 1);
    });

    it("withdraws a failed late provider and its configuration subscriptions", async () => {
      const handle = service.attach(await makeEditor());
      assert.throws(
        () =>
          mainModule.consumeMarkerLayer({
            name: "a",
            enabled: "marker.specEnabled",
            threshold: "marker.specThreshold",
            initialize: () => {
              throw new Error("Initialization failed");
            },
          }),
        (error) => error instanceof Error && error.message === "Initialization failed",
      );
      assert.equal(handle.layerFor("a"), undefined);
      assert.equal(mainModule.registry.providers.has("a"), false);
      assert.equal(mainModule.registry.enabledSubs.size, 0);
      assert.equal(mainModule.registry.limitSubs.size, 0);
    });

    it("does not recompute unrelated layers when a provider is enabled", async (t) => {
      const unaffectedValue = [{ row: 1 }];
      const unaffected = t.mock.fn(() => unaffectedValue);
      const affectedValue = [{ row: 2 }];
      const affected = t.mock.fn(() => affectedValue);
      mainModule.consumeMarkerLayer({ name: "a", getItems: unaffected });
      mainModule.consumeMarkerLayer({ name: "b", getItems: affected });
      const handle = service.attach(await makeEditor());
      handle.updateSync();
      mainModule.registry.setEnabled("b", false);
      mainModule.registry.setEnabled("b", true);
      lumine.views.performDocumentUpdate();
      assert.equal(unaffected.mock.callCount(), 1);
      assert.equal(affected.mock.callCount(), 2);
    });

    it("cancels pending work and ignores callbacks from a disabled generation", async (t) => {
      const providedItems = [{ row: 1 }];
      const getItems = t.mock.fn(() => providedItems);
      const dispose = t.mock.fn();
      mainModule.consumeMarkerLayer({
        name: "a",
        getItems,
        initialize: (layer) => layer.disposables.add({ dispose }),
      });
      const handle = service.attach(await makeEditor());
      handle.updateSync();
      const stale = handle.layerFor("a");
      stale.update();
      mainModule.registry.setEnabled("a", false);
      stale.update();
      stale.updateSync();
      lumine.views.performDocumentUpdate();
      assert.equal(getItems.mock.callCount(), 1);
      assert.equal(dispose.mock.callCount(), 1);
      assert.deepEqual(stale.items, []);
      mainModule.registry.setEnabled("a", true);
      lumine.views.performDocumentUpdate();
      assert.equal(getItems.mock.callCount(), 2);
      assert.notEqual(handle.layerFor("a"), stale);
      assert.deepEqual(handle.layerFor("a").items, [{ row: 1 }]);
    });

    it("can disable itself during initialization without leaving a live layer", async (t) => {
      const providedItems = [{ row: 1 }];
      const getItems = t.mock.fn(() => providedItems);
      const dispose = t.mock.fn();
      mainModule.consumeMarkerLayer({
        name: "a",
        getItems,
        initialize: (layer) => {
          layer.disposables.add({ dispose });
          mainModule.registry.setEnabled("a", false);
        },
      });
      const handle = service.attach(await makeEditor());
      handle.updateSync();
      assert.equal(handle.layerFor("a"), undefined);
      assert.equal(dispose.mock.callCount(), 1);
      assert.equal(getItems.mock.callCount(), 0);
    });

    afterEach(() => {
      lumine.config.unset("marker.specEnabled");
      lumine.config.unset("marker.specEnabledDup");
    });

    it("does not build a layer for a provider whose enabled key is off", async (t) => {
      lumine.config.set("marker.specEnabled", false);
      const initialize = t.mock.fn();
      const getItems = t.mock.fn(() => []);
      mainModule.consumeMarkerLayer({
        name: "a",
        enabled: "marker.specEnabled",
        initialize,
        getItems,
      });

      const handle = service.attach(await makeEditor());
      handle.updateSync();

      assert.equal(handle.layerFor("a"), undefined);
      assert.equal(initialize.mock.callCount(), 0);
      assert.equal(getItems.mock.callCount(), 0);
      // The census still lists it: disabled is not unregistered.
      assert.deepEqual(
        service.providers().map((props) => props.name),
        ["a"],
      );
    });

    it("treats a missing config value as enabled", async () => {
      mainModule.consumeMarkerLayer({
        name: "a",
        enabled: "marker.specEnabled",
        getItems: () => [],
      });

      const handle = service.attach(await makeEditor());

      assert.notEqual(handle.layerFor("a"), undefined);
    });

    it("destroys the layer in every editor when the key flips off", async (t) => {
      let disposed = 0;
      const getItems = t.mock.fn(() => []);
      mainModule.consumeMarkerLayer({
        name: "a",
        enabled: "marker.specEnabled",
        initialize: (layer) => {
          layer.disposables.add({ dispose: () => disposed++ });
        },
        getItems,
      });
      const first = service.attach(await makeEditor());
      const second = service.attach(await makeEditor());
      const membership = t.mock.fn();
      service.onDidChangeLayers(membership);

      lumine.config.set("marker.specEnabled", false);

      assert.equal(disposed, 2);
      assert.equal(first.layerFor("a"), undefined);
      assert.equal(second.layerFor("a"), undefined);
      assert.ok(membership.mock.callCount() > 0);

      // A disabled layer pays nothing: no compute reaches it ever again.
      const computes = getItems.mock.callCount();
      first.editor.foldBufferRange([
        [1, 0],
        [3, 5],
      ]);
      lumine.views.performDocumentUpdate();
      assert.equal(getItems.mock.callCount(), computes);
    });

    it("rebuilds with fresh items in every live editor when the key flips on", async (t) => {
      lumine.config.set("marker.specEnabled", false);
      const initialize = t.mock.fn();
      mainModule.consumeMarkerLayer({
        name: "a",
        enabled: "marker.specEnabled",
        initialize,
        getItems: () => [{ row: 1 }],
      });
      const first = service.attach(await makeEditor());
      const second = service.attach(await makeEditor());

      lumine.config.set("marker.specEnabled", true);
      lumine.views.performDocumentUpdate();

      assert.equal(initialize.mock.callCount(), 2);
      assert.deepEqual(first.layerFor("a").items, [{ row: 1 }]);
      assert.deepEqual(second.layerFor("a").items, [{ row: 1 }]);
    });

    it("does not leak an enabled subscription on a duplicate name", async (t) => {
      t.mock.method(console, "warn", () => {});
      mainModule.consumeMarkerLayer({ name: "dup", getItems: () => [{ row: 1 }] });
      mainModule.consumeMarkerLayer({
        name: "dup",
        enabled: "marker.specEnabledDup",
        getItems: () => [{ row: 5 }],
      });
      const handle = service.attach(await makeEditor());
      const membership = t.mock.fn();
      service.onDidChangeLayers(membership);

      lumine.config.set("marker.specEnabledDup", false);

      assert.equal(mainModule.registry.enabledSubs.size, 0);
      assert.notEqual(handle.layerFor("dup"), undefined);
      assert.equal(membership.mock.callCount(), 0);
    });

    it("drops the enabled subscription when the provider is disposed", async (t) => {
      lumine.config.set("marker.specEnabled", false);
      const disposable = mainModule.consumeMarkerLayer({
        name: "a",
        enabled: "marker.specEnabled",
        getItems: () => [],
      });
      const handle = service.attach(await makeEditor());

      disposable.dispose();
      const membership = t.mock.fn();
      service.onDidChangeLayers(membership);
      lumine.config.set("marker.specEnabled", true);

      assert.equal(handle.layerFor("a"), undefined);
      assert.equal(membership.mock.callCount(), 0);
    });

    it("ignores a config flip after the hub deactivates", async () => {
      mainModule.consumeMarkerLayer({
        name: "a",
        enabled: "marker.specEnabled",
        getItems: () => [],
      });
      service.attach(await makeEditor());

      await lumine.packages.deactivatePackage("marker");

      assert.doesNotThrow(() => lumine.config.set("marker.specEnabled", false));
    });
  });

  describe("layers", () => {
    it("computes items once and reports them to every subscriber", async (t) => {
      const providedItems = [{ row: 2 }, { row: 1 }];
      const getItems = t.mock.fn(() => providedItems);
      mainModule.consumeMarkerLayer({ name: "a", merge: true, getItems });
      const editor = await makeEditor();
      const first = service.attach(editor);
      const second = service.attach(editor);
      const changed = t.mock.fn();
      service.onDidChangeItems(changed);

      first.update();
      lumine.views.performDocumentUpdate();

      assert.equal(getItems.mock.callCount(), 1);
      assert.deepEqual(first.layerFor("a").items, [{ row: 1, end: 2 }]);
      // Both handles read the very same layer, not a copy each.
      assert.equal(second.layerFor("a"), first.layerFor("a"));
      assert.equal(changed.mock.calls.at(-1).arguments[0].name, "a");
    });

    // `null` means "nothing new to say", which is not the same as "no markers".
    it("keeps the previous items on a null return and clears on an empty array", async () => {
      let next = [{ row: 1 }];
      mainModule.consumeMarkerLayer({ name: "a", getItems: () => next });
      const handle = service.attach(await makeEditor());
      handle.updateSync();

      next = null;
      handle.updateSync();
      assert.deepEqual(handle.layerFor("a").items, [{ row: 1 }]);

      next = [];
      handle.updateSync();
      assert.deepEqual(handle.layerFor("a").items, []);
    });

    it("recomputes the layers on a fold, since screen rows moved", async (t) => {
      const getItems = t.mock.fn(() => []);
      mainModule.consumeMarkerLayer({ name: "a", getItems });
      const editor = await makeEditor();
      const handle = service.attach(editor);
      handle.updateSync();
      const before = getItems.mock.callCount();

      editor.foldBufferRange([
        [1, 0],
        [3, 5],
      ]);
      lumine.views.performDocumentUpdate();

      assert.ok(getItems.mock.callCount() > before);
    });

    // A re-wrap moves every screen row below it without touching the buffer,
    // exactly as a fold does. Providers convert to screen rows inside getItems,
    // so items computed before it point at rows the document no longer has and
    // the markers sit at the wrong height until something else re-polls.
    it("recomputes the layers on a re-wrap, since screen rows moved", async (t) => {
      const getItems = t.mock.fn(() => []);
      mainModule.consumeMarkerLayer({ name: "a", getItems });
      const editor = await makeEditor();
      editor.setText(
        Array.from({ length: 10 }, (_, i) => `line ${i} ${"word ".repeat(20)}`).join("\n"),
      );
      editor.setSoftWrapped(true);
      const handle = service.attach(editor);
      handle.updateSync();
      const before = getItems.mock.callCount();

      // What a narrower pane does to the editor: the wrap column moves, so the
      // display layer resets and every wrapped line spans a different span.
      editor.displayLayer.reset({ softWrapColumn: 20 });
      lumine.views.performDocumentUpdate();

      assert.ok(getItems.mock.callCount() > before);
    });

    it("keeps projected items while typing within an unwrapped screen row", async (t) => {
      const providedItems = [{ row: 8 }];
      const getItems = t.mock.fn(() => providedItems);
      mainModule.consumeMarkerLayer({ name: "a", getItems });
      const editor = await makeEditor();
      const handle = service.attach(editor);
      handle.updateSync();
      lumine.views.performDocumentUpdate();
      const before = getItems.mock.callCount();

      editor.getBuffer().insert([4, 0], "x");
      lumine.views.performDocumentUpdate();

      assert.equal(getItems.mock.callCount(), before);
      assert.deepEqual(handle.layerFor("a").items, [{ row: 8 }]);
    });

    it("does not reproject for an unwrapped row when other rows are wrapped", async (t) => {
      const getItems = t.mock.fn((layer) => [
        { row: layer.editor.screenPositionForBufferPosition([9, 0]).row },
      ]);
      mainModule.consumeMarkerLayer({ name: "a", getItems });
      const editor = await makeEditor();
      editor.getBuffer().setTextInRange(
        [
          [1, 0],
          [1, 6],
        ],
        "word ".repeat(12),
      );
      editor.displayLayer.reset({ softWrapColumn: 20 });
      const handle = service.attach(editor);
      handle.updateSync();
      lumine.views.performDocumentUpdate();
      assert.ok(editor.getScreenLineCount() > editor.getLineCount());
      const before = getItems.mock.callCount();

      editor.getBuffer().insert([4, 0], "x");
      lumine.views.performDocumentUpdate();

      assert.equal(getItems.mock.callCount(), before);
    });

    it("reprojects when a row acquires or loses its last wrap", async (t) => {
      const getItems = t.mock.fn((layer) => [
        { row: layer.editor.screenPositionForBufferPosition([9, 0]).row },
      ]);
      mainModule.consumeMarkerLayer({ name: "a", getItems });
      const editor = await makeEditor();
      editor.getBuffer().setTextInRange(
        [
          [1, 0],
          [1, 6],
        ],
        "x".repeat(19),
      );
      editor.displayLayer.reset({ softWrapColumn: 20 });
      const handle = service.attach(editor);
      handle.updateSync();
      lumine.views.performDocumentUpdate();
      const before = getItems.mock.callCount();
      assert.deepEqual(handle.layerFor("a").items, [{ row: 9 }]);

      editor.getBuffer().insert([1, 0], "xxxx");
      lumine.views.performDocumentUpdate();

      assert.ok(getItems.mock.callCount() > before);
      assert.deepEqual(handle.layerFor("a").items, [{ row: 10 }]);
      const wrapped = getItems.mock.callCount();

      editor.getBuffer().delete([
        [1, 0],
        [1, 4],
      ]);
      lumine.views.performDocumentUpdate();

      assert.ok(getItems.mock.callCount() > wrapped);
      assert.deepEqual(handle.layerFor("a").items, [{ row: 9 }]);
    });

    it("reprojects wrapped endpoints even when the screen row count is unchanged", async (t) => {
      const editor = await makeEditor();
      editor.getBuffer().setTextInRange(
        [
          [1, 0],
          [1, 6],
        ],
        "x".repeat(30),
      );
      editor.displayLayer.reset({ softWrapColumn: 20 });
      const marker = editor.getBuffer().markPosition([1, 19]);
      const getItems = t.mock.fn((layer) => [
        { row: layer.editor.screenPositionForBufferPosition(marker.getHeadPosition()).row },
      ]);
      mainModule.consumeMarkerLayer({ name: "a", getItems });
      const handle = service.attach(editor);
      handle.updateSync();
      lumine.views.performDocumentUpdate();
      const rowCount = editor.getScreenLineCount();
      const before = handle.layerFor("a").items[0].row;

      editor.getBuffer().insert([1, 0], "xx");
      lumine.views.performDocumentUpdate();

      assert.equal(editor.getScreenLineCount(), rowCount);
      assert.ok(handle.layerFor("a").items[0].row > before);
      assert.equal(
        handle.layerFor("a").items[0].row,
        editor.screenPositionForBufferPosition(marker.getHeadPosition()).row,
      );
    });

    it("reprojects a newline edit with no folds", async (t) => {
      const editor = await makeEditor();
      const marker = editor.getBuffer().markPosition([8, 0]);
      const getItems = t.mock.fn((layer) => [
        { row: layer.editor.screenPositionForBufferPosition(marker.getHeadPosition()).row },
      ]);
      mainModule.consumeMarkerLayer({ name: "a", getItems });
      const handle = service.attach(editor);
      handle.updateSync();
      lumine.views.performDocumentUpdate();

      editor.getBuffer().insert([4, 0], "\n");
      lumine.views.performDocumentUpdate();

      assert.deepEqual(handle.layerFor("a").items, [{ row: 9 }]);
    });

    it("runs initialize once per editor, however many renderers attach", async (t) => {
      const initialize = t.mock.fn();
      mainModule.consumeMarkerLayer({ name: "a", initialize, getItems: () => [] });
      const editor = await makeEditor();

      service.attach(editor);
      service.attach(editor);

      assert.equal(initialize.mock.callCount(), 1);
    });

    // Every emit costs each renderer a repaint, and the busiest layers -- a
    // cursor wandering along one row -- reproduce the same items on every
    // document frame.
    it("does not report a recompute that reproduced the same items", async (t) => {
      const getItems = t.mock.fn(() => [{ row: 1 }, { row: 4 }]);
      mainModule.consumeMarkerLayer({ name: "a", getItems });
      const handle = service.attach(await makeEditor());
      handle.updateSync();
      const layer = handle.layerFor("a");
      const itemsBefore = layer.items;
      const changed = t.mock.fn();
      service.onDidChangeItems(changed);

      handle.updateSync();

      assert.equal(getItems.mock.callCount(), 2);
      assert.equal(changed.mock.callCount(), 0);
      // The array keeps its identity, so a renderer may cache against it.
      assert.equal(layer.items, itemsBefore);
    });

    it("subscribes a threshold key once for the provider, not once per editor", async () => {
      const disposable = mainModule.consumeMarkerLayer({
        name: "a",
        threshold: "marker.specThreshold",
        getItems: () => [{ row: 0 }, { row: 3 }],
      });
      const first = service.attach(await makeEditor());
      const second = service.attach(await makeEditor());

      assert.equal(mainModule.registry.limitSubs.size, 1);

      lumine.config.set("marker.specThreshold", 7);
      assert.equal(first.layerFor("a").limit, 7);
      assert.equal(second.layerFor("a").limit, 7);

      disposable.dispose();
      assert.equal(mainModule.registry.limitSubs.size, 0);
    });

    it("keeps layer.limit current without re-running getItems", async (t) => {
      lumine.config.set("marker.specThreshold", 2);
      const providedItems = [{ row: 0 }, { row: 3 }, { row: 6 }];
      const getItems = t.mock.fn(() => providedItems);
      mainModule.consumeMarkerLayer({
        name: "a",
        threshold: "marker.specThreshold",
        getItems,
      });
      const handle = service.attach(await makeEditor());
      handle.updateSync();
      const layer = handle.layerFor("a");
      const changed = t.mock.fn();
      service.onDidChangeItems(changed);

      // Items survive full-length: the hide is each renderer's draw-time call.
      assert.equal(layer.items.length, 3);
      assert.equal(layer.limit, 2);
      const scale = (s) => layer.limit && layer.items.length > layer.limit * s;
      assert.equal(scale(1), true);
      assert.equal(scale(2), false);

      const computes = getItems.mock.callCount();
      lumine.config.set("marker.specThreshold", 5);

      assert.equal(layer.limit, 5);
      assert.ok(changed.mock.callCount() > 0);
      assert.equal(getItems.mock.callCount(), computes);
    });
  });

  describe("teardown", () => {
    it("keeps the layers while any handle holds the editor", async () => {
      let disposed = 0;
      mainModule.consumeMarkerLayer({
        name: "a",
        initialize: (layer) => {
          layer.disposables.add({ dispose: () => disposed++ });
        },
        getItems: () => [],
      });
      const editor = await makeEditor();
      const first = service.attach(editor);
      const second = service.attach(editor);

      first.dispose();
      assert.equal(disposed, 0);
      assert.notEqual(second.layerFor("a"), undefined);

      second.dispose();
      assert.equal(disposed, 1);
      assert.equal(mainModule.registry.sets.size, 0);
    });

    it("survives a double dispose without corrupting the count", async () => {
      mainModule.consumeMarkerLayer({ name: "a", getItems: () => [] });
      const editor = await makeEditor();
      const first = service.attach(editor);
      const second = service.attach(editor);

      first.dispose();
      first.dispose();

      assert.notEqual(second.layerFor("a"), undefined);
      assert.equal(mainModule.registry.sets.size, 1);
      second.dispose();
      assert.equal(mainModule.registry.sets.size, 0);
    });

    it("stops computing once the last handle lets go", async (t) => {
      const getItems = t.mock.fn(() => []);
      mainModule.consumeMarkerLayer({ name: "a", getItems });
      const editor = await makeEditor();
      const handle = service.attach(editor);
      handle.updateSync();
      const before = getItems.mock.callCount();

      handle.dispose();
      editor.foldBufferRange([
        [1, 0],
        [3, 5],
      ]);
      lumine.views.performDocumentUpdate();
      handle.updateSync();

      assert.equal(getItems.mock.callCount(), before);
      assert.deepEqual([...handle.layers()], []);
    });

    it("tears the set down with the editor and leaves stale handles inert", async () => {
      let disposed = 0;
      mainModule.consumeMarkerLayer({
        name: "a",
        initialize: (layer) => {
          layer.disposables.add({ dispose: () => disposed++ });
        },
        getItems: () => [],
      });
      const editor = await makeEditor();
      const handle = service.attach(editor);

      editor.destroy();

      assert.equal(disposed, 1);
      assert.equal(mainModule.registry.sets.size, 0);
      assert.deepEqual([...handle.layers()], []);
      // A late release must not double-destroy or corrupt another editor's set.
      assert.doesNotThrow(() => handle.dispose());
    });

    it("hands a computed set to a renderer attaching late, without recomputing", async (t) => {
      const providedItems = [{ row: 1 }];
      const getItems = t.mock.fn(() => providedItems);
      mainModule.consumeMarkerLayer({ name: "a", getItems });
      const editor = await makeEditor();
      const first = service.attach(editor);
      first.updateSync();
      const computes = getItems.mock.callCount();

      const second = service.attach(editor);

      assert.equal(getItems.mock.callCount(), computes);
      assert.deepEqual(second.layerFor("a").items, [{ row: 1 }]);
    });

    it("goes inert rather than throwing when the hub deactivates first", async (t) => {
      const getItems = t.mock.fn(() => []);
      mainModule.consumeMarkerLayer({ name: "a", getItems });
      const editor = await makeEditor();
      const handle = service.attach(editor);
      handle.update();

      await lumine.packages.deactivatePackage("marker");

      lumine.views.performDocumentUpdate();
      assert.equal(getItems.mock.callCount(), 0);
      assert.deepEqual([...handle.layers()], []);
      assert.doesNotThrow(() => handle.dispose());
      assert.doesNotThrow(() => handle.updateSync());
      // A consumer racing the teardown lands on a no-op, not an error.
      assert.deepEqual([...service.attach(editor).layers()], []);
    });
  });
});
