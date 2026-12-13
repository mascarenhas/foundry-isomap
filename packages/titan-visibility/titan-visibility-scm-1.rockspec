rockspec_format = "3.0"
package = "titan-visibility"
version = "scm-1"
source = {
   url = "git+https://github.com/mascarenhas/foundry-isomap.git",
   dir = "foundry-isomap/packages/titan-visibility",
}
description = {
   summary = "2D visibility polygons and segment splitting for Titan",
   license = "All rights reserved",
}
dependencies = { "lua ~> 5.5", "titan >= 0.6.6, < 0.7" }
build = {
   type = "command",
   install_command = 'mkdir -p "$(PREFIX)/dist/modules/visibility" && cp src/visibility.titan "$(PREFIX)/dist/modules/" && cp src/visibility/segments.titan "$(PREFIX)/dist/modules/visibility/"',
   platforms = {
      windows = {
         install_command = '(if not exist "$(PREFIX)\\dist\\modules\\visibility" mkdir "$(PREFIX)\\dist\\modules\\visibility") && copy /Y src\\visibility.titan "$(PREFIX)\\dist\\modules\\visibility.titan" && copy /Y src\\visibility\\segments.titan "$(PREFIX)\\dist\\modules\\visibility\\segments.titan"',
      },
   },
}
hooks = {
   post_install = '"$(SCRIPTS_DIR)/titan-install" --path "$(PREFIX)"',
   platforms = {
      windows = { post_install = '"$(SCRIPTS_DIR)\\titan-install.bat" --path "$(PREFIX)"' },
   },
}
