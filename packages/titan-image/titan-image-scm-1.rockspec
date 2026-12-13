rockspec_format = "3.0"
package = "titan-image"
version = "scm-1"
source = {
   url = "git+https://github.com/mascarenhas/foundry-isomap.git",
   dir = "foundry-isomap/packages/titan-image",
}
description = {
   summary = "Premultiplied RGBA8 images, PNG codecs and separable resampling in Titan",
   license = "All rights reserved",
}
dependencies = { "lua ~> 5.5", "titan >= 0.6.6, < 0.7", "titan-archive" }
build = {
   type = "command",
   install_command = 'mkdir -p "$(PREFIX)/dist/modules/image" && cp src/image.titan "$(PREFIX)/dist/modules/" && cp src/image/*.titan "$(PREFIX)/dist/modules/image/"',
   platforms = {
      windows = {
         install_command = '(if not exist "$(PREFIX)\\dist\\modules\\image" mkdir "$(PREFIX)\\dist\\modules\\image") && copy /Y src\\image.titan "$(PREFIX)\\dist\\modules\\" && copy /Y src\\image\\*.titan "$(PREFIX)\\dist\\modules\\image\\"',
      },
   },
}
hooks = {
   post_install = '"$(SCRIPTS_DIR)/titan-install" --path "$(PREFIX)"',
   platforms = {
      windows = { post_install = '"$(SCRIPTS_DIR)\\titan-install.bat" --path "$(PREFIX)"' },
   },
}
