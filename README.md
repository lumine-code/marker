# marker

Host the marker layers drawn on the scrollbar and minimap.

Packages such as `git-chunk` or `linter` register a layer descriptor here, the hub computes each layer's markers exactly once per editor, and the overview maps — `scrollmap` on the vertical scrollbar, `minimap` over the code — draw the shared result. Without at least one map installed the hub draws nothing itself.

## Features

- **One computation**: each layer's items are produced once per editor and shared by every map that draws them.
- **Layer lifecycle**: the hub owns per-editor layers, their pending frame updates, caches and subscriptions, and tears them down when the last map lets go.
- **Draw toolkit**: maps draw through hub-supplied canvas machinery, so one stylesheet rule in a layer package paints identically everywhere.
- **Style probes**: marker colors, opacity and stacking are resolved from ordinary CSS, and a layer that resolves to no color is reported once instead of failing silently.
- **Layer picker**: one shared list enables or disables layers on every overview map, including layers currently switched off.
- **Cursors layer**: show cursor positions and selection bands, including gaps between rows during a column drag, with `marker.cursors` settings.

![Manage visible marker layers for editor annotations.](.github/demo.png)

## Installation

To install `marker` search for it in the Install pane of the Lumine settings, or run the command `lumine --install lumine-code/marker`.

## Commands

Commands available in `lumine-workspace`:

- `marker:toggle-focus`: open the shared marker layer picker or return focus to the editor.

Commands available in `.marker-view`:

- `marker:toggle-selected-layer`: enable or disable the selected layer on every overview map.

## Customization

The built-in cursors layer can be restyled from the `styles.css` file, e.g. change the marker color and how strongly the selection band is tinted:

```css
.marker.marker-cursors {
  background-color: var(--accent-indicator-color);
}

.marker.marker-cursors.selection {
  opacity: 0.4;
}
```

## Services

- [`marker.layer`](docs/marker.layer.md): consumed to let packages register marker layers with the hub.
- [`marker.registry`](docs/marker.registry.md): provided to the overview maps — every editor's computed layers plus the toolkit to draw them.
- `background-tips.provider`: provided to display a tip about the shared layer picker.

## Contributing

Got ideas to make this package better, found a bug, or want to help add new features? Just drop your thoughts on GitHub. Any feedback is welcome!
