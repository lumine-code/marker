const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const { Disposable } = require("lumine");

describe("marker providers with no grammar", () => {
  let editor, main, handle, lease;
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
    globalThis.attachToDOM(lumine.workspace.getElement());
    main = (await lumine.packages.activatePackage(path.join(__dirname, "../.."))).mainModule;
    editor = await lumine.workspace.open();
    editor.setGrammar(lumine.grammars.nullGrammar);
    handle = main.provideMarkerRegistry().attach(editor);
  });
  afterEach(() => {
    lease?.dispose();
    handle?.dispose();
    editor?.destroy();
  });

  it("does not initialize providers, retires their work and restores them on resume", (t) => {
    const cleanup = t.mock.fn();
    const initialize = t.mock.fn((layer) => {
      layer.disposables.add(new Disposable(cleanup));
    });
    const providedItems = [{ row: 0 }];
    const getItems = t.mock.fn(() => providedItems);
    lease = main.consumeMarkerLayer({ name: "null-regression", initialize, getItems });
    handle.updateSync();
    assert.equal(initialize.mock.callCount(), 0);
    assert.equal(getItems.mock.callCount(), 0);
    const grammar = lumine.grammars.grammarForScopeName("text.plain");
    editor.setGrammar(grammar);
    handle.updateSync();
    assert.equal(initialize.mock.callCount(), 1);
    const layer = handle.layerFor("null-regression");
    assert.deepEqual(layer.items, [{ row: 0 }]);
    editor.setGrammar(lumine.grammars.nullGrammar);
    assert.equal(cleanup.mock.callCount(), 1);
    assert.equal(layer.destroyed, true);
    assert.deepEqual([...handle.layers()], []);
    getItems.mock.resetCalls();
    handle.updateSync();
    assert.equal(getItems.mock.callCount(), 0);
    editor.setGrammar(grammar);
    assert.equal(initialize.mock.callCount(), 2);
    assert.notEqual(handle.layerFor("null-regression"), layer);
  });
});
