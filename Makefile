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
TOOL_MODULES   := $(basename $(notdir $(wildcard tools/*.titan)))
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
	  -o -name '*capture.bindings.mjs' -o -name 'examples' -o -name 'tests' -o -name 'packages' -o -name 'tools' \)); \
	  test -z "$$bad" || { echo "unexpected non-runtime files in package: $$bad"; exit 1; }
	cd $(RELEASE)/foundry-isomap && zip -q -r -9 ../foundry-isomap.zip .
	cp module/module.json $(RELEASE)/module.json
	@echo "packaged $(VERSION): $(RELEASE)/foundry-isomap.zip, $(RELEASE)/module.json"

clean:
	rm -rf build/obj build/package-tests $(NATIVE) $(OUT) $(WASM)
