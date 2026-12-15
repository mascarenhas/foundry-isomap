# Third-party notices

## libwebp v1.6.0

Isometric Maps uses [libwebp](https://chromium.googlesource.com/webm/libwebp/) v1.6.0
(commit `4fa21912338357f89e4fd51cf2368325b59e9bd9`) to encode and decode WebP images.

Copyright (c) 2010, Google Inc. All rights reserved.

libwebp is distributed under the BSD-3-Clause license. Google also provides the
Additional IP Rights Grant (Patents), subject to the terms in `PATENTS`.
The complete, unmodified texts ship as `licenses/libwebp-COPYING.txt` and
`licenses/libwebp-PATENTS.txt`; in the Foundry module, these are under `wasm/`.
The vendored source retains `COPYING`, `PATENTS`, and `AUTHORS` in
`packages/titan-image/vendor/libwebp/`.

## titan-cui and titan-gpu

The embedded Map Editor and Token Editor bundle
[titan-cui](https://github.com/mascarenhas/titan-cui) v0.4.0 and
[titan-gpu](https://github.com/mascarenhas/titan-gpu) v0.2.1, including their browser
providers. Both projects are MIT licensed. Their license texts ship as
`licenses/titan-cui-LICENSE.txt` and `licenses/titan-gpu-LICENSE.txt`, under `wasm/`
in the Foundry module.

The respective copyright notices are:

- titan-cui: Copyright (c) 2026 Fabio Mascarenhas and the titan-cui contributors
- titan-gpu: Copyright (c) 2026 Fabio Mascarenhas and the titan-gpu contributors

The following MIT license terms apply to each project:

```text
Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### Components bundled by titan-cui

titan-cui embeds [CUI](https://github.com/mascarenhas/CUI), licensed under MIT
(Copyright (c) 2026 The CUI authors). CUI also bundles the following works:

| Component | License | Upstream license text |
| --- | --- | --- |
| Inter, Rasmus Andersson | SIL Open Font License 1.1 | `LICENSE-Inter.txt` |
| Geist and Geist Mono, Vercel | SIL Open Font License 1.1 | `LICENSE-Geist.txt` |
| Lucide icons | ISC | `LICENSE-Lucide.txt` |
| Unicode 17.0.0 data, Unicode, Inc. | Unicode License V3 | `LICENSE-Unicode.txt` |
| stb_truetype, stb_image, stb_image_write, stb_rect_pack, Sean Barrett | Public domain or MIT | `LICENSE-stb.txt` |

CUI's MIT license is reproduced in `CUI-LICENSE.txt`. The titan-cui distribution's
`THIRD_PARTY_NOTICES.md` and accompanying `licenses/` contain the full notices and
license texts, including the Wayland protocol notices for native Linux and BSD
providers. Browser providers do not use Wayland. System libraries loaded at run
time by native providers are not bundled by titan-cui.
