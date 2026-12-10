# foundry-isomap: builds the WebAssembly renderer into the Foundry module (module/wasm/), the
# sample assets, and runs the checks. Needs the Titan browser SDK on PATH and the titan-cui and
# titan-gpu browser providers: CUI_PROVIDER and GPU_PROVIDER are the directories holding cui.a
# and gpu.a, BINDINGS the directory holding their cui/ and gpu/ *.bindings.mjs.

CUI_PROVIDER ?= $(FOUNDRY_ISOMAP_CUI_PROVIDER)
GPU_PROVIDER ?= $(FOUNDRY_ISOMAP_GPU_PROVIDER)
BINDINGS     ?= $(FOUNDRY_ISOMAP_BINDINGS)
TITAN_ROOT_DIR := $(shell titanc --print-root 2>/dev/null)
PROFILE      := $(shell cat "$(TITAN_ROOT_DIR)/lib/titan-browser/0.6/build-profile" 2>/dev/null)
TITAN_ENV    := TITAN_BUILD_PROFILE=$(PROFILE) TITAN_PATH_0_6="$(CUI_PROVIDER);$(GPU_PROVIDER);;"
WASM         := module/wasm
SOURCES      := $(shell find src -name '*.titan' -o -name '*.d.ts')
LINT         := --lint --lint-enable=all --lint-deny=warnings --lint-deny=hints

VERSION      := $(shell sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' module/module.json)
RELEASE      := build/release

.PHONY: all gen gen-check build lint check-js assets test install package clean

all: build

# The bridge wrappers and its reflection grants, generated from src/isomap/bridge.d.ts.
gen:
	cd src && titan-dts-gen -q -o . isomap/bridge.d.ts

gen-check:
	cd src && titan-dts-gen -q -o . --check isomap/bridge.d.ts

build: $(WASM)/isomap.mjs

$(WASM)/isomap.mjs: $(SOURCES)
	@test -n "$(CUI_PROVIDER)" || { echo "source .wip-providers/env.sh first"; exit 1; }
	mkdir -p $(WASM)/cui $(WASM)/gpu $(WASM)/isomap
	$(TITAN_ENV) titanc -q --incremental -T browser --tree src -o build/obj --exe $(WASM)/isomap.mjs main
	cp $(BINDINGS)/cui/cui.bindings.mjs $(BINDINGS)/cui/cui-panel.bindings.mjs \
	   $(BINDINGS)/cui/cui-webgl.bindings.mjs $(WASM)/cui/
	cp $(BINDINGS)/gpu/gpu-webgl.bindings.mjs $(WASM)/gpu/
	cp src/isomap/bridge.bindings.mjs $(WASM)/isomap/

lint:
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
	rm -f $(RELEASE)/foundry-isomap/wasm/.titan-build.lock $(RELEASE)/foundry-isomap/wasm/*.map
	cd $(RELEASE)/foundry-isomap && zip -q -r -9 ../foundry-isomap.zip .
	cp module/module.json $(RELEASE)/module.json
	@echo "packaged $(VERSION): $(RELEASE)/foundry-isomap.zip, $(RELEASE)/module.json"

clean:
	rm -rf build/obj $(WASM)
