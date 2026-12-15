# titan-image package build (used by the source rock): the vendored libwebp archives.
# Native archives are always built; wasm32-wasip1 archives when a WASI SDK 34 is available.
LIBWEBP_ROOT := .
LIBWEBP_OUT  := build/webp
include libwebp.mk

LIBWEBP_HAVE_WASI := $(filter 34.%,$(shell head -n 1 "$(LIBWEBP_WASI_SDK)/VERSION" 2>/dev/null))

.DEFAULT_GOAL := archives
.PHONY: archives clean
archives: webp-native $(if $(LIBWEBP_HAVE_WASI),webp-wasm)

clean:
	rm -rf build
