const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("marker update scheduling", () => {
  // Processing fixtures use a real grammar; None deliberately disables this package.
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
  });

  let mainModule, service, editor, handles, reads;

  function drainReads({ includeCancelled = false } = {}) {
    while (reads.length > 0) {
      const read = reads.shift();
      if (!read.cancelled || includeCancelled) read.callback();
    }
  }

  function attach(target = editor) {
    const handle = service.attach(target);
    handles.push(handle);
    return handle;
  }

  beforeEach(async (t) => {
    const workspaceElement = lumine.views.getView(lumine.workspace);
    workspaceElement.style.width = "800px";
    workspaceElement.style.height = "600px";
    globalThis.attachToDOM(workspaceElement);
    const pack = await lumine.packages.activatePackage("marker");
    mainModule = pack.mainModule;
    service = mainModule.provideMarkerRegistry();
    editor = await lumine.workspace.open();
    editor.setText(Array.from({ length: 50 }, (_, row) => `line ${row}`).join("\n"));
    handles = [];
    reads = [];

    // Drive the document scheduler directly: these assertions must succeed
    // without paying a timer interval before the next frame can read items.
    const { Disposable } = require("lumine");
    t.mock.method(lumine.views, "readDocument", (callback) => {
      const read = { callback, cancelled: false };
      reads.push(read);
      return new Disposable(() => {
        read.cancelled = true;
      });
    });
  });

  afterEach(() => {
    for (const handle of handles) handle.dispose();
  });

  it("reads the newest cursor position in the next document frame", (t) => {
    lumine.config.set("marker.cursors.showAll", false);
    lumine.config.set("marker.cursors.showSelections", false);
    const handle = attach();
    handle.updateSync();
    drainReads();
    const layer = handle.layerFor("cursors");
    const getItems = t.mock.method(layer.props, "getItems");

    editor.setCursorScreenPosition([3, 0]);
    editor.setCursorScreenPosition([9, 0]);
    assert.equal(getItems.mock.callCount(), 0);

    drainReads();

    assert.equal(getItems.mock.callCount(), 1);
    assert.deepEqual(layer.items, [{ row: 9 }]);
  });

  describe("provider updates", () => {
    beforeEach(() => mainModule.cursors.destroy());

    function makeLayer(t) {
      let row = 0;
      const getItems = t.mock.fn(() => [{ row }]);
      mainModule.consumeMarkerLayer({ name: "a", getItems });
      const handle = attach();
      handle.updateSync();
      drainReads();
      getItems.mock.resetCalls();
      lumine.views.readDocument.mock.resetCalls();
      return { handle, layer: handle.layerFor("a"), getItems, move: (next) => (row = next) };
    }

    it("coalesces a burst into one frame and reads its latest data", (t) => {
      const { layer, getItems, move } = makeLayer(t);

      move(2);
      layer.update();
      move(6);
      layer.update();
      move(12);
      layer.update();

      assert.equal(getItems.mock.callCount(), 0);
      assert.equal(lumine.views.readDocument.mock.callCount(), 1);
      drainReads();
      assert.equal(getItems.mock.callCount(), 1);
      assert.deepEqual(layer.items, [{ row: 12 }]);
    });

    it("ignores repaint-only syntax changes but still polls changed row geometry", (t) => {
      const { getItems } = makeLayer(t);
      const { Range } = require("lumine");
      const change = { oldRange: new Range([0, 0], [40, 0]), newRange: new Range([0, 0], [40, 0]) };
      editor.displayLayer.emitter.emit("did-change", [{ ...change, origin: "highlight" }]);
      drainReads();
      assert.equal(getItems.mock.callCount(), 0);
      editor.displayLayer.emitter.emit("did-change", [change]);
      drainReads();
      assert.equal(getItems.mock.callCount(), 1);
    });

    it("keeps progressing on consecutive frames during continuous updates", (t) => {
      const { layer, getItems, move } = makeLayer(t);

      for (const row of [2, 4, 6]) {
        move(row - 1);
        layer.update();
        move(row);
        layer.update();
        drainReads();
        assert.deepEqual(layer.items, [{ row }]);
      }

      assert.equal(getItems.mock.callCount(), 3);
      assert.equal(lumine.views.readDocument.mock.callCount(), 3);
    });

    for (const order of ["layer first", "editor first"]) {
      it(`merges pending layer and full-editor work with the ${order}`, (t) => {
        const { handle, layer, getItems } = makeLayer(t);
        const otherRows = [{ row: 8 }];
        const otherItems = t.mock.fn(() => otherRows);
        mainModule.consumeMarkerLayer({ name: "b", getItems: otherItems });
        handle.updateSync();
        drainReads();
        getItems.mock.resetCalls();
        otherItems.mock.resetCalls();
        lumine.views.readDocument.mock.resetCalls();

        if (order === "layer first") layer.update();
        handle.update();
        layer.update();
        handle.update();

        assert.equal(getItems.mock.callCount(), 0);
        assert.equal(otherItems.mock.callCount(), 0);
        assert.equal(lumine.views.readDocument.mock.callCount(), 1);
        drainReads();
        assert.equal(getItems.mock.callCount(), 1);
        assert.equal(otherItems.mock.callCount(), 1);
      });
    }

    it("coalesces reentrant updates for unread layers and defers a second read", async (t) => {
      const { handle, layer, getItems } = makeLayer(t);
      const otherRows = [{ row: 8 }];
      const otherItems = t.mock.fn(() => otherRows);
      mainModule.consumeMarkerLayer({ name: "b", getItems: otherItems });
      handle.updateSync();
      drainReads();
      const other = handle.layerFor("b");
      otherItems.mock.resetCalls();
      getItems.mock.resetCalls();
      lumine.views.readDocument.mock.resetCalls();
      let firstRead = true;
      getItems.mock.mockImplementation(() => {
        if (firstRead) {
          firstRead = false;
          other.update();
          layer.update();
        }
        return [{ row: 2 }];
      });

      handle.update();
      drainReads();
      assert.equal(getItems.mock.callCount(), 1);
      assert.equal(otherItems.mock.callCount(), 1);
      assert.equal(lumine.views.readDocument.mock.callCount(), 1);

      await Promise.resolve();
      drainReads();
      assert.equal(getItems.mock.callCount(), 2);
      assert.equal(otherItems.mock.callCount(), 1);
      assert.equal(lumine.views.readDocument.mock.callCount(), 2);
    });

    it("releases one renderer handle without disturbing another handle on the same editor", (t) => {
      const { handle, layer, getItems, move } = makeLayer(t);
      const remaining = attach();
      move(3);
      remaining.update();
      handle.dispose();

      handle.update();
      handle.updateSync();
      assert.equal(handle.editor, undefined);
      assert.equal(handle.layerFor("a"), undefined);
      assert.deepEqual([...handle.layers()], []);
      assert.equal(getItems.mock.callCount(), 0);
      assert.equal(lumine.views.readDocument.mock.callCount(), 1);

      drainReads();
      assert.equal(getItems.mock.callCount(), 1);
      assert.equal(remaining.layerFor("a"), layer);
      assert.deepEqual(layer.items, [{ row: 3 }]);
    });

    it("retires the first layer set while changes are pending on the shared buffer", (t) => {
      const copy = editor.copy();
      lumine.workspace.getActivePane().splitRight({ items: [copy] });
      const buffer = editor.getBuffer();
      const subscribe = t.mock.method(buffer, "onDidChangeText");
      const items = t.mock.fn(({ editor: owner }) => [{ row: owner.getLineCount() - 1 }]);
      mainModule.consumeMarkerLayer({ name: "active", getItems: items });
      const first = attach();
      const second = attach(copy);
      first.updateSync();
      second.updateSync();
      drainReads();
      assert.equal(subscribe.mock.callCount(), 1);
      const stop = t.mock.method(subscribe.mock.calls[0].result, "dispose");
      items.mock.resetCalls();
      buffer.insert([0, 0], "one\n");
      editor.destroy();
      assert.equal(first.editor, undefined);
      first.dispose();
      drainReads({ includeCancelled: true });
      assert.equal(items.mock.callCount(), 1);
      assert.ok(
        items.mock.calls[0].arguments[0].editor === copy,
        "only the surviving editor refreshes",
      );
      assert.deepEqual(second.layerFor("active").items, [{ row: 50 }]);
      buffer.insert([0, 0], "two\n");
      drainReads();
      assert.deepEqual(second.layerFor("active").items, [{ row: 51 }]);
      assert.equal(stop.mock.callCount(), 0);
      second.dispose();
      assert.equal(stop.mock.callCount(), 1);
    });

    it("shares a buffer subscription across splits while computing each editor separately", (t) => {
      const split = editor.copy();
      lumine.workspace.getActivePane().splitRight({ items: [split] });
      const buffer = editor.getBuffer();
      assert.equal(split.getBuffer(), buffer);
      const subscribe = t.mock.method(buffer, "onDidChangeText");
      const getItems = t.mock.fn(({ editor: target }) => [{ row: target === editor ? 1 : 2 }]);
      mainModule.consumeMarkerLayer({ name: "a", getItems });
      const first = attach();
      const second = attach(split);
      first.updateSync();
      second.updateSync();
      drainReads();
      assert.equal(subscribe.mock.callCount(), 1);
      const subscription = subscribe.mock.calls.at(-1).result;
      const unsubscribe = t.mock.method(subscription, "dispose");

      getItems.mock.resetCalls();
      buffer.insert([0, 0], "added\n");
      drainReads();
      assert.equal(getItems.mock.callCount(), 2);
      assert.deepEqual(first.layerFor("a").items, [{ row: 1 }]);
      assert.deepEqual(second.layerFor("a").items, [{ row: 2 }]);

      first.dispose();
      assert.equal(unsubscribe.mock.callCount(), 0);
      getItems.mock.resetCalls();
      buffer.insert([0, 0], "again\n");
      drainReads();
      assert.deepEqual(globalThis.callArgs(getItems), [[second.layerFor("a")]]);
      second.dispose();
      assert.equal(unsubscribe.mock.callCount(), 1);
    });

    it("cancels a queued layer recompute when it is updated synchronously", (t) => {
      const { layer, getItems, move } = makeLayer(t);

      move(7);
      layer.update();
      layer.updateSync();
      assert.deepEqual(layer.items, [{ row: 7 }]);
      drainReads();

      assert.equal(getItems.mock.callCount(), 1);
    });

    it("cancels queued layer and editor recomputes after a synchronous editor update", (t) => {
      const { handle, layer, getItems, move } = makeLayer(t);

      move(11);
      layer.update();
      handle.update();
      handle.updateSync();
      assert.deepEqual(layer.items, [{ row: 11 }]);
      drainReads();

      assert.equal(getItems.mock.callCount(), 1);
    });

    it("leaves queued callbacks and stale handles inert after releasing the editor", (t) => {
      const { handle, layer, getItems } = makeLayer(t);
      const otherRows = [{ row: 8 }];
      const otherItems = t.mock.fn(() => otherRows);
      mainModule.consumeMarkerLayer({ name: "b", getItems: otherItems });
      const other = handle.layerFor("b");
      other.update();
      layer.update();
      handle.update();

      handle.dispose();
      layer.update();
      layer.updateSync();
      other.update();
      handle.update();
      handle.updateSync();
      // Even a callback copied before cancellation must not resurrect its set.
      drainReads({ includeCancelled: true });

      assert.equal(getItems.mock.callCount(), 0);
      assert.equal(otherItems.mock.callCount(), 0);
      assert.deepEqual(layer.items, []);
      assert.deepEqual([...handle.layers()], []);
    });
  });
});
