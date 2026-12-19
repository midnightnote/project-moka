# Project Moka Web editor

Serve this checkout over HTTP, then open `/aituber/editor/`. One option, with Python installed, is:

```sh
python3 -m http.server --bind 127.0.0.1 8000
```

Open `http://127.0.0.1:8000/aituber/editor/`. No build step or account is needed.

- Drag a part on the canvas or select one to edit its position, scale, rotation, stacking order and other properties.
- Preview body expressions and use group adjustments for related parts.
- Copy the JSON to keep a layout, or paste existing JSON and use **JSONを読込** to load it again. The editor does not save to the repository. Changes are lost on reload unless you keep the JSON.
- Only load layouts you trust. If a layout contains external image URLs, the browser may request those images.

The output format is for the Project Moka SimplePng renderer, not Live2D or VRM. See [the character art license](../../CHARACTER-LICENSE.md) before redistributing artwork.
