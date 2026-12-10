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

.PHONY: all gen gen-check build lint check-js assets test install clean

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

clean:
	rm -rf build/obj $(WASM)
