rockspec_format = "3.0"
package = "titan-archive"
version = "scm-1"
source = {
   url = "git+https://github.com/mascarenhas/foundry-isomap.git",
   dir = "foundry-isomap/packages/titan-archive",
}
description = {
   summary = "In-memory ZIP, raw DEFLATE and zlib readers and writers in Titan",
   license = "All rights reserved",
}
dependencies = { "lua ~> 5.5", "titan >= 0.6.6, < 0.7" }
build = {
   type = "command",
   install_command = 'mkdir -p "$(PREFIX)/dist/modules/archive" && cp src/archive/*.titan "$(PREFIX)/dist/modules/archive/"',
   platforms = {
      windows = {
         install_command = '(if not exist "$(PREFIX)\\dist\\modules\\archive" mkdir "$(PREFIX)\\dist\\modules\\archive") && copy /Y src\\archive\\*.titan "$(PREFIX)\\dist\\modules\\archive\\"',
      },
   },
}
hooks = {
   post_install = '"$(SCRIPTS_DIR)/titan-install" --path "$(PREFIX)"',
   platforms = {
      windows = { post_install = '"$(SCRIPTS_DIR)\\titan-install.bat" --path "$(PREFIX)"' },
   },
}
