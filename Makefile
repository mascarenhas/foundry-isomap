# foundry-isomap: builds the WebAssembly renderer into the Foundry module (module/wasm/), the
# sample assets, and runs the checks. Needs the Titan browser SDK on PATH and the titan-cui and
# titan-gpu browser providers. By default they are the ones installed in that SDK
# (titan-cui-browser and titan-gpu-browser rocks); CUI_PROVIDER and GPU_PROVIDER name other
# directories holding cui.a and gpu.a, and BINDINGS the directory holding their cui/ and gpu/
# *.bindings.mjs.

TITAN_ROOT_DIR := $(shell titanc --print-root 2>/dev/null)
SDK_BROWSER    := $(TITAN_ROOT_DIR)/lib/titan-browser/0.6
CUI_PROVIDER   ?= $(or $(FOUNDRY_ISOMAP_CUI_PROVIDER),$(SDK_BROWSER))
GPU_PROVIDER   ?= $(or $(FOUNDRY_ISOMAP_GPU_PROVIDER),$(SDK_BROWSER))
BINDINGS       ?= $(or $(FOUNDRY_ISOMAP_BINDINGS),$(SDK_BROWSER))
PROFILE        := $(shell cat "$(SDK_BROWSER)/build-profile" 2>/dev/null)
TITAN_ENV      := TITAN_BUILD_PROFILE=$(PROFILE) TITAN_PATH_0_6="$(CUI_PROVIDER);$(GPU_PROVIDER);;"
# titanc writes the image here; module/wasm/ gets only what the module loads.
OUT            := build/wasm
WASM           := module/wasm
PACKAGES       := archive image visibility
PACKAGE_DIRS   := $(addprefix packages/titan-,$(PACKAGES))
PKG_TREES      := $(foreach dir,$(PACKAGE_DIRS),-t $(dir)/src)
APP_TREES      := -t src $(PKG_TREES)
MEDIA_TREES    := -t packages/titan-archive/src -t packages/titan-image/src
PACKAGE_SRC    := $(foreach dir,$(PACKAGE_DIRS),$(wildcard $(dir)/src/*.titan $(dir)/src/*/*.titan))
SOURCES        := $(shell find src -name '*.titan' -o -name '*.d.ts' -o -name '*.bindings.mjs') $(PACKAGE_SRC)
PROVIDERS      := $(CUI_PROVIDER)/cui.a $(GPU_PROVIDER)/gpu.a $(SDK_BROWSER)/build-profile \
                  $(SDK_BROWSER)/titan-browser.mjs $(SDK_BROWSER)/titan-wasm-factory.mjs
BRIDGES        := isomap/bridge.d.ts isomap/authority_host.d.ts
STAGED_BINDINGS := $(WASM)/cui/cui.bindings.mjs $(WASM)/cui/cui-panel.bindings.mjs $(WASM)/cui/cui-webgl.bindings.mjs \
                   $(WASM)/gpu/webgl.bindings.mjs $(BRIDGES:%.d.ts=$(WASM)/%.bindings.mjs)
LINT           := --lint --lint-enable=all --lint-deny=warnings --lint-deny=hints
# titanc --lint checks named modules, not all imports. main and isomap.renderer are folder modules.
APP_MODULES    := main isomap.renderer $(addprefix isomap.,$(patsubst %.browser,%,$(basename $(notdir $(wildcard src/isomap/*.titan)))))
PKG_MODULES    := $(foreach dir,$(PACKAGE_DIRS),$(subst /,.,$(patsubst $(dir)/src/%.titan,%,$(filter $(dir)/%,$(PACKAGE_SRC)))))
# upgrade_v1_map and attach_tile_defaults use Studio modules and are linted/built under Studio's
# native trees, not ART_TOOLS.
TOOL_MODULES   := $(filter-out upgrade_v1_map attach_tile_defaults,$(basename $(notdir $(wildcard tools/*.titan))))
UNIT_MODULES   := $(filter-out cache_unit_test,$(basename $(notdir $(wildcard tests/*_test.titan))))
NATIVE         := build/native
KENNEY_DIR     ?= $(HOME)/Downloads
STRIPPER       := $(NATIVE)/strip_source_map/strip_source_map
ART_TOOLS      := $(NATIVE)/make_sample_map/make_sample_map $(NATIVE)/make_sample_token/make_sample_token

VERSION        := $(shell sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' module/module.json)
RELEASE        := build/release

.PHONY: all gen gen-check build lint check-js assets test test-unit test-packages test-packages-browser \
        test-scifi install package clean check-sdk

all: build

check-sdk:
	@test -n "$(TITAN_ROOT_DIR)" || { echo "titanc is not on PATH (install the Titan SDK)"; exit 1; }
	@test -n "$(PROFILE)" || { echo "no browser build profile in $(SDK_BROWSER): install titan-browser"; exit 1; }

# The headless authority manifest does not grant any gameplay bindings.
gen gen-check:
	cd src && titan-dts-gen -q -o . $(if $(filter gen-check,$@),--check) $(BRIDGES)

build: $(WASM)/isomap.mjs $(WASM)/isomap.wasm $(WASM)/isomap.wasm.trace $(WASM)/isomap.worker.mjs $(STAGED_BINDINGS)

$(OUT)/isomap.mjs $(OUT)/isomap.wasm $(OUT)/isomap.wasm.trace $(OUT)/isomap.worker.mjs &: $(SOURCES) $(PROVIDERS) | check-sdk
	$(TITAN_ENV) titanc -q --incremental -T browser $(APP_TREES) -o build/obj --exe $(OUT)/isomap.mjs main

$(WASM)/isomap.mjs: $(OUT)/isomap.mjs
	mkdir -p $(WASM)
	cp $< $@

# Without its sourceMappingURL section: the source map stays in build/ (no dangling URL).
$(WASM)/isomap.wasm: $(OUT)/isomap.wasm $(STRIPPER)
	mkdir -p $(WASM)
	$(STRIPPER) $< $@

$(WASM)/isomap.wasm.trace: $(OUT)/isomap.wasm.trace
	mkdir -p $(WASM)
	cp $< $@

$(WASM)/isomap.worker.mjs: $(OUT)/isomap.worker.mjs
	mkdir -p $(WASM)
	cp $< $@

$(WASM)/cui/%.bindings.mjs: $(BINDINGS)/cui/%.bindings.mjs
	mkdir -p $(WASM)/cui
	cp $< $@

$(WASM)/gpu/%.bindings.mjs: $(BINDINGS)/gpu/%.bindings.mjs
	mkdir -p $(WASM)/gpu
	cp $< $@

$(WASM)/isomap/%.bindings.mjs: src/isomap/%.bindings.mjs
	mkdir -p $(WASM)/isomap
	cp $< $@

lint: | check-sdk
	$(TITAN_ENV) titanc $(LINT) -T browser $(APP_TREES) $(APP_MODULES) $(PKG_MODULES)
	titanc $(LINT) -t tools $(PKG_TREES) $(TOOL_MODULES) $(PKG_MODULES)
	titanc $(LINT) --test $(APP_TREES) -t tools -t tests $(UNIT_MODULES) cache_unit_test
	@set -e; for dir in $(PACKAGE_DIRS); do \
	  titanc $(LINT) --test $(PKG_TREES) -t $$dir/tests --test-dir $$dir/tests; \
	  $(TITAN_ENV) titanc $(LINT) -T browser --test $(PKG_TREES) -t $$dir/tests --test-dir $$dir/tests; \
	done

check-js:
	@for f in module/scripts/*.mjs tests/*.mjs tests/lib/*.mjs; do node --check $$f || exit 1; done; echo "js: ok"

$(STRIPPER): tools/strip_source_map.titan
	titanc -q --incremental -t tools -o $(@D)/obj --exe $@ strip_source_map

$(ART_TOOLS): $(wildcard tools/*sample*.titan) $(filter-out packages/titan-visibility/%,$(PACKAGE_SRC))
	titanc -q --incremental -t tools $(MEDIA_TREES) -o $(@D)/obj --exe $@ $(@F)

# Regeneration is explicit: build and test use the checked-in samples.
assets: $(ART_TOOLS)
	$(NATIVE)/make_sample_map/make_sample_map --kenney "$(KENNEY_DIR)" --out module/maps/arcane-library.zip
	$(NATIVE)/make_sample_token/make_sample_token --kenney "$(KENNEY_DIR)" --out module/tokens/kenney-adventurer.png

# The runner exits 0 when no tests are discovered. Require a positive count as well as success.
define run-suite
out=$$($(1) 2>&1) || { printf '%s\n' "$$out"; exit 1; }; \
printf '%s\n' "$$out"; printf '%s\n' "$$out" | grep -Eq '^\[==========\] [1-9][0-9]* tests? ran\.'
endef

# Independent package builds: only image imports another package, never the application.
test-packages test-packages-browser: | check-sdk
	@set -e; for pkg in $(PACKAGES); do \
	  dir=packages/titan-$$pkg; deps=; \
	  if test "$$pkg" = image; then deps='-t packages/titan-archive/src'; fi; \
	  dest=build/package-tests/$$pkg/$(if $(filter test-packages-browser,$@),browser,native); \
	  exe=$$dest/suite$(if $(filter test-packages-browser,$@),.mjs); \
	  $(if $(filter test-packages-browser,$@),TITAN_BUILD_PROFILE=$(PROFILE)) titanc -q --incremental \
	    $(if $(filter test-packages-browser,$@),-T browser) --test -t $$dir/src $$deps -t $$dir/tests \
	    --test-dir $$dir/tests -o $$dest/obj --exe $$exe; \
	  $(call run-suite,$(if $(filter test-packages-browser,$@),"$(SDK_BROWSER)/titan-browser-run" --engine node) $$exe); \
	done

# The native cache integration suite is compiled and executed separately by E2E Test 45.
test-unit:
	node --test tests/*-host.test.mjs
	titanc -q --incremental --test $(APP_TREES) -t tools -t tests -o $(NATIVE)/unit/obj --exe $(NATIVE)/unit/suite $(UNIT_MODULES)
	@$(call run-suite,$(NATIVE)/unit/suite)

test: build test-packages test-unit
	node tests/run.mjs

test-scifi: build
	node tests/run.mjs '55. Sci-Fi Dungeon'

# Links the module into a Foundry user-data directory: make install FOUNDRY_DATA=~/foundrydata
install: build
	@test -n "$(FOUNDRY_DATA)" || { echo "usage: make install FOUNDRY_DATA=<Foundry user data directory>"; exit 1; }
	ln -sfn "$(CURDIR)/module" "$(FOUNDRY_DATA)/Data/modules/foundry-isomap"

# What a release ships: the module with its compiled renderer as foundry-isomap.zip (module.json
# at its root, as Foundry unpacks it into Data/modules/foundry-isomap/), and the manifest beside it.
package: build
	rm -rf $(RELEASE)
	mkdir -p $(RELEASE)/foundry-isomap
	cp -r module/. $(RELEASE)/foundry-isomap/
	@test -f $(RELEASE)/foundry-isomap/wasm/isomap.worker.mjs || { echo "missing wasm/isomap.worker.mjs in package"; exit 1; }
	@bad=$$(find $(RELEASE)/foundry-isomap \( -name '*.wasm.map' -o -name '.titan-build.lock' -o -name '*.sqlite3.wasm' \
	  -o -name '*capture.bindings.mjs' -o -name 'examples' -o -name 'tests' -o -name 'packages' -o -name 'tools' \
	  -o -name 'studio' -o -name 'isostudio*' -o -name 'map-editor*' -o -name 'token-editor*' \
	  -o -name 'isomap-editor*' -o -name 'isomap-token-editor*' -o -name 'site' -o -name 'mcp' \)); \
	  test -z "$$bad" || { echo "unexpected non-runtime files in package: $$bad"; exit 1; }
	cd $(RELEASE)/foundry-isomap && zip -q -r -9 ../foundry-isomap.zip .
	cp module/module.json $(RELEASE)/module.json
	@echo "packaged $(VERSION): $(RELEASE)/foundry-isomap.zip, $(RELEASE)/module.json"

clean:
	rm -rf build/obj build/package-tests $(NATIVE) $(OUT) $(WASM)

# Studio shares the portable engines, never the module entry point or its browser grants.
STUDIO_TREES   := -t studio/src $(APP_TREES)
STUDIO_DIR     := build/studio
STUDIO_NATIVE  := $(STUDIO_DIR)/native
STUDIO_BROWSER := $(STUDIO_DIR)/browser
STUDIO_BIN     ?= $(CURDIR)/$(STUDIO_NATIVE)/isomap-editor
TOKEN_BIN      ?= $(CURDIR)/$(STUDIO_NATIVE)/isomap-token-editor
STUDIO_C       := --c-source studio/native/egl.c --c-source studio/native/safeio.c
STUDIO_BRIDGE  := studio/webio.d.ts
STUDIO_SRC     := $(wildcard studio/src/*.titan studio/src/studio/*.titan)
STUDIO_MODS    = $(sort $(subst /,.,$(patsubst studio/src/%,%,$(patsubst %.browser,%,$(patsubst %.native,%,$(basename $(1)))))))
STUDIO_TESTS   := $(basename $(notdir $(wildcard studio/tests/*_test.titan)))
STUDIO_PORTABLE := $(filter-out native_%,$(STUDIO_TESTS))
PREFIX         ?= $(TITAN_ROOT_DIR)

.PHONY: studio-gen studio-gen-check studio-isolation studio-lint studio-native studio-browser scifi-studio \
        studio-install test-studio-unit test-studio-unit-browser test-studio-mcp test-studio-desktop \
        test-studio-browser test-studio-interop site test-site site-dry clean-studio

studio-gen studio-gen-check:
	cd studio/src && titan-dts-gen -q -o . $(if $(filter studio-gen-check,$@),--check) $(STUDIO_BRIDGE)
	node studio/scripts/gen-i18n.mjs $(if $(filter studio-gen-check,$@),--check)

# Also inspect linked artifacts: direct import checks alone miss transitive dependencies.
STUDIO_FORBIDDEN := isomap.state isomap.flags isomap.pose isomap.bridge isomap.authority isomap.cache isomap.presence isomap.keys
MAP_WEB_FORBIDDEN := $(STUDIO_FORBIDDEN) tools/list jsonrpc studio.tuner studio.analysis studio.token_app
TOKEN_FORBIDDEN := $(STUDIO_FORBIDDEN) isomap.model isomap.terrain isomap.lighting isomap.explored isomap.renderer visibility.segments archive.zip archive.zip_writer studio.maps studio.edits studio.tilesets studio.simulation studio.diagnostics studio.map_app
TOKEN_WEB_FORBIDDEN := $(TOKEN_FORBIDDEN) tools/list jsonrpc
STUDIO_CHECK_IMAGE := const [file,...blocked] = process.argv.slice(1); \
  const data = require("node:fs").readFileSync(file); \
  for (const name of blocked) if (data.includes(name)) throw Error(file + ": forbidden linked symbol: " + name);

STUDIO_CHECK := import fs from "node:fs"; \
  const foundry = /^(?:main|isomap\.(?:state|pose|bridge|authority|authority_host|cache|presence|keys|flags))(?:\.|$$)/; \
  const tokenMods = /(?:^|\/)(?:core|history|tuner|analysis|sheet_view|sheet_preview|token_app|nativeio\.native|prefs\.native|token_editor\.(?:native|browser))\.titan$$/; \
  const mapOnly = /^(?:isomap\.(?:model|terrain|lighting|explored|renderer)|visibility|archive\.(?:zip|zip_writer)|studio\.(?:types|maps|edits|tilesets|simulation|diagnostics|projection|guides|views|preview|session|upgrade|map_))(?:\.|$$)/; \
  const mapWebMods = /(?:^|\/)(?:map_editor\.browser|map_[^/.]+)\.titan$$/; \
  const tokenOrNative = /^(?:studio\.(?:tuner|analysis|sheet_view|sheet_preview|token_app|tools|mcp|headless|nativeio|prefs))(?:\.|$$)/; \
  const newUiMods = /(?:^|\/)(?:map_[^/.]+|token_app)\.titan$$/; \
  for (const file of fs.globSync("studio/src/**/*.titan")) { \
    const source = fs.readFileSync(file, "utf8"); \
    for (const [,name] of source.matchAll(/\bimport\s*["\x27]([^"\x27]+)["\x27]/g)) { \
      if (foundry.test(name)) throw Error(file + ": forbidden Studio dependency: " + name); \
      if (tokenMods.test(file) && mapOnly.test(name)) throw Error(file + ": forbidden map dependency in token/core module: " + name); \
      if (mapWebMods.test(file) && tokenOrNative.test(name)) throw Error(file + ": forbidden token/native dependency in map UI: " + name); \
      if (newUiMods.test(file) && name === "cui.icons") throw Error(file + ": use studio.platform_cui semantic glyph IDs, not cui.icons directly"); \
    } \
  }

studio-isolation:
	@node --input-type=module -e '$(STUDIO_CHECK)'

studio-lint: studio-isolation | check-sdk
	titanc $(LINT) -I studio/native $(STUDIO_TREES) $(call STUDIO_MODS,$(filter-out %.browser.titan,$(STUDIO_SRC)))
	$(TITAN_ENV) titanc $(LINT) -T browser $(STUDIO_TREES) $(call STUDIO_MODS,$(filter-out %.native.titan,$(STUDIO_SRC)))
	$(if $(wildcard tools/upgrade_v1_map.titan),titanc $(LINT) -I studio/native $(STUDIO_TREES) -t tools upgrade_v1_map)
	titanc $(LINT) -I studio/native $(STUDIO_TREES) -t tools attach_tile_defaults
	$(if $(STUDIO_TESTS),titanc $(LINT) --test -I studio/native $(STUDIO_TREES) -t studio/tests $(STUDIO_TESTS))
	$(if $(STUDIO_PORTABLE),$(TITAN_ENV) titanc $(LINT) -T browser --test $(STUDIO_TREES) -t studio/tests $(STUDIO_PORTABLE))
	@for f in $$(find studio site -type f -name '*.mjs' -not -path '*/.cloudflare/*' -not -path '*/node_modules/*' 2>/dev/null); do node --check "$$f" || exit 1; done

# Compiler-owned incremental state is isolated by target. No Studio artifacts go into module/.
studio-native: studio-isolation
	titanc -q --incremental --static $(STUDIO_TREES) -I studio/native $(STUDIO_C) \
	  -o $(STUDIO_NATIVE)/obj-map --exe $(STUDIO_NATIVE)/isomap-editor map_editor
	@node -e '$(STUDIO_CHECK_IMAGE)' $(STUDIO_NATIVE)/isomap-editor $(STUDIO_FORBIDDEN)
	titanc -q --incremental --static $(STUDIO_TREES) -I studio/native $(STUDIO_C) \
	  -o $(STUDIO_NATIVE)/obj-token --exe $(STUDIO_NATIVE)/isomap-token-editor token_editor
	@node -e '$(STUDIO_CHECK_IMAGE)' $(STUDIO_NATIVE)/isomap-token-editor $(TOKEN_WEB_FORBIDDEN)
	titanc -q --incremental --static -t tools $(STUDIO_TREES) -I studio/native $(STUDIO_C) \
	  -o $(STUDIO_NATIVE)/obj-upgrade --exe $(STUDIO_NATIVE)/upgrade_v1_map upgrade_v1_map
	@node -e '$(STUDIO_CHECK_IMAGE)' $(STUDIO_NATIVE)/upgrade_v1_map $(STUDIO_FORBIDDEN)
	titanc -q --incremental --static -t tools $(STUDIO_TREES) -I studio/native $(STUDIO_C) \
	  -o $(STUDIO_NATIVE)/obj-attach --exe $(STUDIO_NATIVE)/attach_tile_defaults attach_tile_defaults
	@node -e '$(STUDIO_CHECK_IMAGE)' $(STUDIO_NATIVE)/attach_tile_defaults $(STUDIO_FORBIDDEN)

# Makes the flagship sample self-describing: curated tile semantics in map.json studio.tileDefaults
# and an isomap.tileset tEXt chunk in each sheet PNG. Idempotent: rerunning reproduces the same bytes.
SCIFI_ZIP      := examples/scifi-dungeon/map/build/scifi-dungeon.zip
SCIFI_DEFAULTS := examples/scifi-dungeon/map/design/tileset-defaults.json
scifi-studio: studio-native
	$(STUDIO_NATIVE)/attach_tile_defaults $(SCIFI_ZIP) $(SCIFI_DEFAULTS) $(SCIFI_ZIP)

studio-browser: studio-isolation studio-gen-check | check-sdk
	$(TITAN_ENV) titanc -q --incremental -T browser $(STUDIO_TREES) \
	  -o $(STUDIO_BROWSER)/obj-map --exe $(STUDIO_BROWSER)/map-editor.mjs map_editor
	@test ! -e $(STUDIO_BROWSER)/map-editor.worker.mjs || { echo "Map Editor unexpectedly linked a Worker"; exit 1; }
	@node -e '$(STUDIO_CHECK_IMAGE)' $(STUDIO_BROWSER)/map-editor.wasm $(MAP_WEB_FORBIDDEN)
	$(TITAN_ENV) titanc -q --incremental -T browser $(STUDIO_TREES) \
	  -o $(STUDIO_BROWSER)/obj-token --exe $(STUDIO_BROWSER)/token-editor.mjs token_editor
	@test ! -e $(STUDIO_BROWSER)/token-editor.worker.mjs || { echo "Token Editor unexpectedly linked a Worker"; exit 1; }
	@node -e '$(STUDIO_CHECK_IMAGE)' $(STUDIO_BROWSER)/token-editor.wasm $(TOKEN_WEB_FORBIDDEN)

studio-install: studio-native
	@test -n "$(PREFIX)" || { echo "Set PREFIX to an install directory"; exit 1; }
	@set -e; dest="$(PREFIX)/share/licenses/isomap-editor"; \
	  cui=$$("$(TITAN_ROOT_DIR)/bin/luarocks" show --tree "$(TITAN_ROOT_DIR)" --rock-dir titan-cui); \
	  gpu=$$("$(TITAN_ROOT_DIR)/bin/luarocks" show --tree "$(TITAN_ROOT_DIR)" --rock-dir titan-gpu); \
	  install -Dm644 "$$cui/LICENSE" "$$dest/LICENSE-titan-cui"; \
	  install -Dm644 "$$gpu/LICENSE" "$$dest/LICENSE-titan-gpu"; \
	  install -m644 "$$cui/THIRD_PARTY_NOTICES.md" "$$dest/"; \
	  install -Dm644 -t "$$dest/licenses" "$$cui"/licenses/*.txt
	install -Dm755 $(STUDIO_NATIVE)/isomap-editor "$(PREFIX)/bin/isomap-editor"
	install -Dm755 $(STUDIO_NATIVE)/isomap-token-editor "$(PREFIX)/bin/isomap-token-editor"

test-studio-unit: STUDIO_ROOTS = $(STUDIO_TESTS)
test-studio-unit-browser: STUDIO_ROOTS = $(STUDIO_PORTABLE)
test-studio-unit test-studio-unit-browser: | check-sdk
	@test -n "$(STUDIO_ROOTS)" || { echo "No Studio test roots for this target"; exit 1; }
	@set -e; dest=$(STUDIO_DIR)/tests/$(if $(filter test-studio-unit-browser,$@),browser,native); \
	  exe=$$dest/suite$(if $(filter test-studio-unit-browser,$@),.mjs); \
	  $(if $(filter test-studio-unit-browser,$@),$(TITAN_ENV)) titanc -q --incremental --test \
	    $(if $(filter test-studio-unit-browser,$@),-T browser,$(if $(filter native_%,$(STUDIO_ROOTS)),-I studio/native $(STUDIO_C))) \
	    $(STUDIO_TREES) -t studio/tests -o $$dest/obj --exe $$exe $(STUDIO_ROOTS); \
	  test ! -e $$dest/suite.worker.mjs || { echo "Unexpected worker in CPU-only Studio tests"; exit 1; }; \
	  $(call run-suite,$(if $(filter test-studio-unit-browser,$@),"$(SDK_BROWSER)/titan-browser-run" --engine node) $$exe); \
	  for root in $(STUDIO_ROOTS); do \
	    printf '%s\n' "$$out" | grep -Fq "[ RUN      ] $$root." || { echo "No tests ran from $$root"; exit 1; }; \
	  done

test-studio-mcp: studio-native
	STUDIO_BIN="$(STUDIO_BIN)" node studio/tests/mcp.mjs

test-studio-desktop: studio-native
	STUDIO_BIN="$(STUDIO_BIN)" TOKEN_BIN="$(TOKEN_BIN)" node studio/tests/native-desktop.mjs

site: studio-browser $(STRIPPER)
	node site/scripts/build.mjs

test-site: site
	node --test site/scripts/build.test.mjs
	node site/tests/run.mjs

test-studio-browser: studio-native site
	STUDIO_BIN="$(STUDIO_BIN)" node studio/tests/browser/run.mjs

test-studio-interop: studio-native site build
	STUDIO_BIN="$(STUDIO_BIN)" node studio/tests/integration/interop.mjs

site-dry: site
	cd site && cf deploy ../build/site --dry-run && cf deploy --prebuilt --dry-run

clean-studio:
	rm -rf $(STUDIO_DIR) build/site site/.cloudflare/output
