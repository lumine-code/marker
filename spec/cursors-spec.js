describe("cursors layer", () => {
  // Processing fixtures use a real grammar; None deliberately disables this package.
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
  });

  let workspaceElement, mainModule, service, editor, handle, layer;

  const KEYS = [
    "marker.cursors.enabled",
    "marker.cursors.threshold",
    "marker.cursors.showAll",
    "marker.cursors.showSelections",
    "marker.cursors.inactiveShow",
  ];

  beforeEach(async () => {
    for (const key of KEYS) {
      lumine.config.unset(key);
    }
    workspaceElement = lumine.views.getView(lumine.workspace);
    workspaceElement.style.width = "800px";
    workspaceElement.style.height = "600px";
    jasmine.attachToDOM(workspaceElement);
    const pack = await lumine.packages.activatePackage("marker");
    mainModule = pack.mainModule;
    service = mainModule.provideMarkerRegistry();
    editor = await lumine.workspace.open();
    editor.setText(Array(50).fill("hello world").join("\n"));
    handle = service.attach(editor);
    layer = handle.layerFor("cursors");
    handle.updateSync();
  });

  it("registers the built-in layer with the hub on activation", () => {
    expect(layer).toBeDefined();
    expect(layer.props.enabled).toBe("marker.cursors.enabled");
    expect(layer.props.threshold).toBe("marker.cursors.threshold");
    expect(typeof layer.props.description).toBe("string");
  });

  it("returns one item per cursor screen row", () => {
    editor.setCursorScreenPosition([0, 0]);
    editor.addCursorAtScreenPosition([10, 0]);
    editor.addCursorAtScreenPosition([20, 0]);
    handle.updateSync();
    expect(layer.items).toEqual([{ row: 0 }, { row: 10 }, { row: 20 }]);
  });

  it("reprojects the cursor marker on rewrap without a buffer position change", () => {
    editor.setText(`${"word ".repeat(20)}\n`.repeat(50));
    editor.setSoftWrapped(true);
    editor.setCursorBufferPosition([10, 0], { autoscroll: false });
    handle.updateSync();
    const [before] = layer.items;

    editor.displayLayer.reset({ softWrapColumn: 20 });
    lumine.views.performDocumentUpdate();

    expect(layer.items).toEqual([{ row: editor.getCursorScreenPosition().row }]);
    expect(layer.items[0].row).toBeGreaterThan(before.row);
    expect(editor.getCursorBufferPosition().toArray()).toEqual([10, 0]);
  });

  it("merges cursors on adjacent rows into a single ranged item", () => {
    editor.setCursorScreenPosition([5, 0]);
    editor.addCursorAtScreenPosition([6, 0]);
    editor.addCursorAtScreenPosition([7, 0]);
    editor.addCursorAtScreenPosition([20, 0]);
    handle.updateSync();
    expect(layer.items).toEqual([{ row: 5, end: 7 }, { row: 20 }]);
  });

  it("represents two cursors on the same row exactly like one", () => {
    editor.setCursorScreenPosition([2, 0]);
    editor.addCursorAtScreenPosition([2, 3]);
    handle.updateSync();
    expect(layer.items).toEqual([{ row: 2 }]);
  });

  it("only shows the last cursor when showAll is disabled", () => {
    lumine.config.set("marker.cursors.showAll", false);
    editor.setCursorScreenPosition([3, 0]);
    editor.addCursorAtScreenPosition([12, 0]);
    handle.updateSync();
    expect(layer.items).toEqual([{ row: 12 }]);
  });

  it("returns a full width item per non-empty selection, ahead of the cursors", () => {
    editor.setSelectedScreenRange([
      [3, 2],
      [8, 4],
    ]);
    handle.updateSync();
    expect(layer.items).toEqual([
      { row: 3, end: 8, position: "full", cls: "selection" },
      { row: 8 },
    ]);
  });

  it("skips selection projection for an empty column after typing", () => {
    editor.setText("abc\n".repeat(1400));
    const drag = editor.beginColumnSelection([0, 1]);
    drag.update([1399, 1]);
    drag.commit();
    const read = spyOn(editor, "getSelectedScreenRanges").and.callThrough();
    editor.insertText("x");
    handle.updateSync();
    expect(layer.items).toEqual([{ row: 0, end: 1399 }]);
    expect(read).not.toHaveBeenCalled();
    editor.getLastSelection().selectLeft();
    handle.updateSync();
    expect(layer.items[0].cls).toBe("selection");
  });

  it("ignores empty selections", () => {
    editor.setCursorScreenPosition([6, 0]);
    handle.updateSync();
    expect(layer.items).toEqual([{ row: 6 }]);
  });

  it("does not extend a selection onto a trailing row it only touches at column 0", () => {
    editor.setSelectedScreenRange([
      [3, 2],
      [8, 0],
    ]);
    handle.updateSync();
    expect(layer.items[0]).toEqual({ row: 3, end: 7, position: "full", cls: "selection" });
  });

  it("keeps a single-row selection on its own row", () => {
    editor.setSelectedScreenRange([
      [4, 1],
      [4, 6],
    ]);
    handle.updateSync();
    expect(layer.items[0]).toEqual({ row: 4, end: 4, position: "full", cls: "selection" });
  });

  it("returns an item per selection and only the last one when showAll is disabled", () => {
    editor.setSelectedScreenRanges([
      [
        [1, 0],
        [2, 3],
      ],
      [
        [10, 0],
        [11, 3],
      ],
    ]);
    handle.updateSync();
    expect(layer.items.filter((item) => item.cls === "selection")).toEqual([
      { row: 1, end: 2, position: "full", cls: "selection" },
      { row: 10, end: 11, position: "full", cls: "selection" },
    ]);

    lumine.config.set("marker.cursors.showAll", false);
    handle.updateSync();
    expect(layer.items.filter((item) => item.cls === "selection")).toEqual([
      { row: 10, end: 11, position: "full", cls: "selection" },
    ]);
  });

  it("omits selection markers when showSelections is disabled", () => {
    lumine.config.set("marker.cursors.showSelections", false);
    editor.setSelectedScreenRange([
      [3, 2],
      [8, 4],
    ]);
    handle.updateSync();
    expect(layer.items).toEqual([{ row: 8 }]);
  });

  // The old package emptied the items itself; the hub field hides at draw time
  // instead, so the items survive full-length and each map applies the limit
  // scaled by its own thresholdScale.
  it("keeps items full-length past the threshold and publishes the limit", () => {
    lumine.config.set("marker.cursors.threshold", 1);
    editor.setCursorScreenPosition([0, 0]);
    editor.addCursorAtScreenPosition([10, 0]);
    handle.updateSync();
    expect(layer.items.length).toBe(2);
    expect(layer.limit).toBe(1);
  });

  it("hides markers in inactive editors when inactiveShow is disabled", async () => {
    lumine.config.set("marker.cursors.inactiveShow", false);
    editor.setCursorScreenPosition([4, 0]);
    await lumine.workspace.open();
    handle.updateSync();
    expect(layer.items).toEqual([]);

    lumine.config.set("marker.cursors.inactiveShow", true);
    handle.updateSync();
    expect(layer.items).toEqual([{ row: 4 }]);
  });

  it("preserves every blank and clipped gap before release in either direction", () => {
    editor.setText("abcdef\n\na\nab\nabcd\n\nabcdef");
    for (const [anchor, head] of [
      [
        [0, 2],
        [6, 5],
      ],
      [
        [6, 5],
        [0, 2],
      ],
    ]) {
      const session = editor.beginColumnSelection(anchor);
      session.update(head);
      lumine.views.performDocumentUpdate();
      const projected = layer.items;
      expect(projected).toEqual([
        { row: 0, end: 0, position: "full", cls: "selection" },
        { row: 4, end: 4, position: "full", cls: "selection" },
        { row: 6, end: 6, position: "full", cls: "selection" },
        { row: 0 },
        { row: 3, end: 4 },
        { row: 6 },
      ]);
      session.commit();
      lumine.views.performDocumentUpdate();
      expect(layer.items.filter((i) => !i.cls)).toEqual(projected.filter((i) => !i.cls));
      expect(
        layer.items
          .filter((i) => i.cls)
          .map((i) => i.row)
          .sort(),
      ).toEqual([0, 4, 6]);
    }
  });

  it("keeps adjacent selections under the same visibility threshold after publication", () => {
    lumine.config.set("marker.cursors.threshold", 3);
    const session = editor.beginColumnSelection([5, 4]);
    session.update([1, 1]);
    lumine.views.performDocumentUpdate();
    const projected = layer.items;
    expect(projected).toEqual([
      { row: 1, end: 5, position: "full", cls: "selection" },
      { row: 1, end: 5 },
    ]);
    expect(layer.limit).toBe(3);
    session.commit();
    lumine.views.performDocumentUpdate();
    expect(layer.items).toBe(projected);
  });

  it("shows a tall drag as two spans without reading the committed selections", () => {
    editor.setText("hello world\n".repeat(10000));
    editor.setCursorBufferPosition([12, 1]);
    const read = spyOn(editor, "getSelectedScreenRanges").and.callThrough();
    const session = editor.beginColumnSelection([9999, 6]);
    session.update([3000, 6]);
    lumine.views.performDocumentUpdate();
    expect(layer.items).toEqual([{ row: 3000, end: 9999 }]);
    session.update([0, 3]);
    lumine.views.performDocumentUpdate();
    expect(layer.items).toEqual([
      { row: 0, end: 9999, position: "full", cls: "selection" },
      { row: 0, end: 9999 },
    ]);
    expect(read).not.toHaveBeenCalled();
    expect(editor.getCursorCount()).toBe(1);
    lumine.config.set("marker.cursors.showAll", false);
    lumine.views.performDocumentUpdate();
    expect(layer.items).toEqual([
      { row: 0, end: 0, position: "full", cls: "selection" },
      { row: 0 },
    ]);
    lumine.config.set("marker.cursors.showSelections", false);
    lumine.views.performDocumentUpdate();
    expect(layer.items).toEqual([{ row: 0 }]);
    session.cancel();
    lumine.views.performDocumentUpdate();
    expect(layer.items).toEqual([{ row: 12 }]);
  });

  it("projects preserved cursors without enumerating their screen positions separately", () => {
    editor.setCursorBufferPosition([3, 0]);
    const read = spyOn(editor, "getCursorScreenPositions").and.callThrough();
    const session = editor.beginColumnSelection([10, 1], { preserve: true });
    for (const row of [20, 21, 22]) {
      session.update([row, 1]);
      lumine.views.performDocumentUpdate();
      expect(layer.items).toContain({ row: 3 });
      expect(layer.items).toContain({ row: 10, end: row });
    }
    expect(read).not.toHaveBeenCalled();
    session.commit();
    lumine.views.performDocumentUpdate();
    expect(layer.items).toEqual([{ row: 3 }, { row: 10, end: 22 }]);
  });

  it("updates the layer when cursors are added, moved, or removed", () => {
    editor.setCursorScreenPosition([0, 0]);
    const cursor = editor.addCursorAtScreenPosition([15, 0]);
    lumine.views.performDocumentUpdate();
    expect(layer.items).toEqual([{ row: 0 }, { row: 15 }]);

    cursor.setScreenPosition([16, 0]);
    lumine.views.performDocumentUpdate();
    expect(layer.items).toEqual([{ row: 0 }, { row: 16 }]);

    cursor.destroy();
    lumine.views.performDocumentUpdate();
    expect(layer.items).toEqual([{ row: 0 }]);
  });

  it("updates the layer when a selection range changes", () => {
    editor.setSelectedScreenRange([
      [2, 0],
      [5, 0],
    ]);
    lumine.views.performDocumentUpdate();
    expect(layer.items[0]).toEqual({ row: 2, end: 4, position: "full", cls: "selection" });
  });

  it("subscribes to the settings once for the package, not once per editor", async () => {
    // The observers live in the Cursors constructor, not in initialize(). If
    // one moved back, every extra editor's layer would add its own observer
    // and fan a single settings change out once per layer instead of once.
    const otherEditor = await lumine.workspace.open();
    otherEditor.setText("hello\nworld");
    otherEditor.setCursorScreenPosition([0, 0]);
    spyOn(lumine.config, "observe").and.callThrough();
    const second = service.attach(otherEditor);
    expect(lumine.config.observe).not.toHaveBeenCalled();

    // A second cursor in each editor, so the flip below really changes the
    // items -- a recompute that reproduces them is deliberately not reported.
    editor.addCursorAtScreenPosition([10, 0]);
    otherEditor.addCursorAtScreenPosition([1, 0]);
    lumine.views.performDocumentUpdate();

    const changed = jasmine.createSpy("changed");
    service.onDidChangeItems(changed);
    lumine.config.set("marker.cursors.showAll", false);
    lumine.views.performDocumentUpdate();

    const editors = changed.calls.all().map((call) => call.args[0].editor);
    expect(editors).toContain(editor);
    expect(editors).toContain(otherEditor);
    second.dispose();
  });

  it("vanishes and returns with marker.cursors.enabled", () => {
    lumine.config.set("marker.cursors.enabled", false);
    expect(handle.layerFor("cursors")).toBeUndefined();

    lumine.config.set("marker.cursors.enabled", true);
    lumine.views.performDocumentUpdate();
    expect(handle.layerFor("cursors")).toBeDefined();
    expect(handle.layerFor("cursors").items.length).toBeGreaterThan(0);
  });
});
