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
SOURCES        := $(shell find src -name '*.titan' -o -name '*.d.ts' -o -name '*.bindings.mjs')
PROVIDERS      := $(CUI_PROVIDER)/cui.a $(GPU_PROVIDER)/gpu.a
STAGED_BINDINGS := $(WASM)/cui/cui.bindings.mjs $(WASM)/cui/cui-panel.bindings.mjs $(WASM)/cui/cui-webgl.bindings.mjs \
                   $(WASM)/gpu/webgl.bindings.mjs $(WASM)/isomap/bridge.bindings.mjs
LINT           := --lint --lint-enable=all --lint-deny=warnings --lint-deny=hints

VERSION        := $(shell sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' module/module.json)
RELEASE        := build/release

.PHONY: all gen gen-check build lint check-js assets test install package clean check-sdk

all: build

check-sdk:
	@test -n "$(TITAN_ROOT_DIR)" || { echo "titanc is not on PATH (source .wip-providers/env.sh, or install the Titan SDK)"; exit 1; }
	@test -n "$(PROFILE)" || { echo "no browser build profile in $(SDK_BROWSER): install titan-browser"; exit 1; }

# The bridge wrappers and its reflection grants, generated from src/isomap/bridge.d.ts.
gen:
	cd src && titan-dts-gen -q -o . isomap/bridge.d.ts

gen-check:
	cd src && titan-dts-gen -q -o . --check isomap/bridge.d.ts

build: $(WASM)/isomap.mjs $(WASM)/isomap.wasm $(WASM)/isomap.wasm.trace $(WASM)/isomap.worker.mjs $(STAGED_BINDINGS)

$(OUT)/isomap.mjs $(OUT)/isomap.wasm $(OUT)/isomap.wasm.trace $(OUT)/isomap.worker.mjs &: $(SOURCES) $(PROVIDERS) | check-sdk
	$(TITAN_ENV) titanc -q --incremental -T browser --tree src -o build/obj --exe $(OUT)/isomap.mjs main

$(WASM)/isomap.mjs: $(OUT)/isomap.mjs
	mkdir -p $(WASM)
	cp $< $@

# Without its sourceMappingURL section: the source map stays in build/ (no dangling URL).
$(WASM)/isomap.wasm: $(OUT)/isomap.wasm
	mkdir -p $(WASM)
	python3 tools/strip_source_map.py $< $@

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
	$(TITAN_ENV) titanc $(LINT) -T browser --tree src main

check-js:
	@for f in module/scripts/*.mjs tests/*.mjs tests/lib/*.mjs; do node --check $$f || exit 1; done; echo "js: ok"

# The sample map bundle and token spritesheet (from Kenney's CC0 packs in ~/Downloads).
assets:
	python3 tools/make_sample_map.py
	python3 tools/make_sample_token.py

test: build
	node tests/run.mjs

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
	@bad=$$(find $(RELEASE)/foundry-isomap \( -name '*.wasm.map' -o -name '.titan-build.lock' -o -name '*.sqlite3.wasm' \)); \
	  test -z "$$bad" || { echo "unexpected non-runtime files in package: $$bad"; exit 1; }
	cd $(RELEASE)/foundry-isomap && zip -q -r -9 ../foundry-isomap.zip .
	cp module/module.json $(RELEASE)/module.json
	@echo "packaged $(VERSION): $(RELEASE)/foundry-isomap.zip, $(RELEASE)/module.json"

clean:
	rm -rf build/obj $(OUT) $(WASM)
