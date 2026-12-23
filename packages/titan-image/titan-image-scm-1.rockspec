rockspec_format = "3.0"
package = "titan-image"
version = "scm-1"
source = {
   url = "git+https://github.com/mascarenhas/foundry-isomap.git",
   dir = "foundry-isomap/packages/titan-image",
}
description = {
   summary = "Premultiplied RGBA8 images, PNG and WebP codecs and separable resampling in Titan",
   detailed = [[
WebP support links a vendored, portable libwebp v1.6.0 (BSD-3-Clause; see
include/titan-image/licenses). Consumers add, with ROOT the installed tree:
  -I "$ROOT/include/titan-image"
and, last on the titanc command line, for image.webp (decoder only)
  -X "$LIB/libwebpdec.a"
or for image.webp_writer
  -X "$LIB/libwebpenc.a" "$LIB/libwebpdec.a"
where LIB is $ROOT/lib/titan-image/native for native programs and
"$(luarocks show --rock-dir titan-image)/wasm32-wasip1" for --target browser.
The wasm32-wasip1 archives are built when WASI SDK 34 is found (WASI_SDK_PATH).
They stay in the rock directory: titan-install publishes only native archives
from dist/lib and only Titan providers from dist/browser.
]],
   license = "All rights reserved",
}
dependencies = { "lua ~> 5.5", "titan ~> 0.7", "titan-archive" }
local unix_install = 'mkdir -p "$(PREFIX)/dist/modules/image" "$(PREFIX)/dist/include/titan-image/webp"'
   .. ' "$(PREFIX)/dist/include/titan-image/licenses" "$(PREFIX)/dist/lib/titan-image/native"'
   .. ' && cp src/image.titan "$(PREFIX)/dist/modules/" && cp src/image/*.titan "$(PREFIX)/dist/modules/image/"'
   .. ' && cp vendor/libwebp/src/webp/decode.h vendor/libwebp/src/webp/encode.h vendor/libwebp/src/webp/types.h'
   .. ' "$(PREFIX)/dist/include/titan-image/webp/"'
   .. ' && cp vendor/libwebp/COPYING "$(PREFIX)/dist/include/titan-image/licenses/libwebp-COPYING"'
   .. ' && cp vendor/libwebp/PATENTS "$(PREFIX)/dist/include/titan-image/licenses/libwebp-PATENTS"'
   .. ' && cp build/webp/native/libwebpdec.a build/webp/native/libwebpenc.a "$(PREFIX)/dist/lib/titan-image/native/"'
   .. ' && if test -f build/webp/wasm32-wasip1/libwebpdec.a; then'
   .. ' mkdir -p "$(PREFIX)/wasm32-wasip1"'
   .. ' && cp build/webp/wasm32-wasip1/libwebpdec.a build/webp/wasm32-wasip1/libwebpenc.a'
   .. ' "$(PREFIX)/wasm32-wasip1/"; fi'
local windows_install = '(if not exist "$(PREFIX)\\dist\\modules\\image" mkdir "$(PREFIX)\\dist\\modules\\image")'
   .. ' && (if not exist "$(PREFIX)\\dist\\include\\titan-image\\webp" mkdir "$(PREFIX)\\dist\\include\\titan-image\\webp")'
   .. ' && (if not exist "$(PREFIX)\\dist\\include\\titan-image\\licenses" mkdir "$(PREFIX)\\dist\\include\\titan-image\\licenses")'
   .. ' && (if not exist "$(PREFIX)\\dist\\lib\\titan-image\\native" mkdir "$(PREFIX)\\dist\\lib\\titan-image\\native")'
   .. ' && copy /Y src\\image.titan "$(PREFIX)\\dist\\modules\\"'
   .. ' && copy /Y src\\image\\*.titan "$(PREFIX)\\dist\\modules\\image\\"'
   .. ' && copy /Y vendor\\libwebp\\src\\webp\\decode.h "$(PREFIX)\\dist\\include\\titan-image\\webp\\"'
   .. ' && copy /Y vendor\\libwebp\\src\\webp\\encode.h "$(PREFIX)\\dist\\include\\titan-image\\webp\\"'
   .. ' && copy /Y vendor\\libwebp\\src\\webp\\types.h "$(PREFIX)\\dist\\include\\titan-image\\webp\\"'
   .. ' && copy /Y vendor\\libwebp\\COPYING "$(PREFIX)\\dist\\include\\titan-image\\licenses\\libwebp-COPYING"'
   .. ' && copy /Y vendor\\libwebp\\PATENTS "$(PREFIX)\\dist\\include\\titan-image\\licenses\\libwebp-PATENTS"'
   .. ' && copy /Y build\\webp\\native\\libwebpdec.a "$(PREFIX)\\dist\\lib\\titan-image\\native\\"'
   .. ' && copy /Y build\\webp\\native\\libwebpenc.a "$(PREFIX)\\dist\\lib\\titan-image\\native\\"'
build = {
   type = "command",
   build_command = 'make -f Makefile archives',
   install_command = unix_install,
   platforms = {
      windows = {
         build_command = 'make -f Makefile webp-native',
         install_command = windows_install,
      },
   },
}
hooks = {
   post_install = '"$(SCRIPTS_DIR)/titan-install" --path "$(PREFIX)"',
   platforms = {
      windows = { post_install = '"$(SCRIPTS_DIR)\\titan-install.bat" --path "$(PREFIX)"' },
   },
}
