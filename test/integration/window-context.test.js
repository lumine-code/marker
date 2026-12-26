const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("marker layers in editor windows", () => {
  // Processing fixtures use a real grammar; None deliberately disables this package.
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
  });

  beforeEach(async () => {
    globalThis.attachToDOM(lumine.workspace.getElement());
    await lumine.packages.activatePackage("marker");
  });
  afterEach(async () => {
    await lumine.packages.deactivatePackage("marker");
    await lumine.workspace.discardEditorWindows();
  });
  it("hosts independent layer pickers and scales a canvas for its auxiliary monitor", async (t) => {
    const workspace = lumine.workspace;
    const first = await workspace.open();
    const extra = await workspace.openEditorWindow({ show: false });
    const second = workspace.buildTextEditor();
    extra.getEditorContainer().getActivePane().activateItem(second, { activatePane: true });
    await lumine.commands.dispatch(first.getElement(), "marker:toggle-focus");
    await lumine.commands.dispatch(second.getElement(), "marker:toggle-focus");
    const main = lumine.packages.getActivePackage("marker").mainModule;
    const local = main.pickers.get(workspace.getMainWindow()).picker;
    const remote = main.pickers.get(extra).picker;
    assert.equal(local.selectListHost.isVisible(), true);
    assert.equal(remote.selectList.getElement().ownerDocument, extra.getDocument());
    await local.selectList.setQuery("local");
    await remote.selectList.setQuery("remote");
    assert.equal(local.selectList.getQuery(), "local");
    const canvas = extra.getDocument().createElement("canvas");
    t.mock.getter(extra.getDocument().defaultView, "devicePixelRatio", () => 2);
    main.provideMarkerRegistry().resizeCanvas(canvas, 10, 20);
    assert.equal(canvas.width, 20);
    assert.equal(canvas.height, 40);
    await workspace.attachWindow(extra);
    assert.equal(main.pickers.has(extra), false);
  });
});
