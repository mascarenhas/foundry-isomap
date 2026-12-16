# Portable libwebp v1.6.0 archives for image.webp (decoder) and image.webp_writer (encoder).
# Included by the repository Makefile and by this package's Makefile (the source rock).
#
#   $(LIBWEBP_OUT)/native/libwebp{dec,enc}.a          host C compiler
#   $(LIBWEBP_OUT)/wasm32-wasip1/libwebp{dec,enc}.a   WASI SDK 34 clang, same flags titanc -T browser uses
#
# Link order: -X libwebpenc.a libwebpdec.a (the encoder reuses the decoder's common DSP/utils objects).
# Runtime consumers that only decode link libwebpdec.a alone.

LIBWEBP_ROOT ?= packages/titan-image
LIBWEBP_OUT  ?= build/webp
LIBWEBP_DIR  := $(LIBWEBP_ROOT)/vendor/libwebp
LIBWEBP_CFG  := $(LIBWEBP_ROOT)/vendor/config

LIBWEBP_DEC := $(addprefix $(LIBWEBP_DIR)/src/dec/,alpha_dec.c buffer_dec.c frame_dec.c idec_dec.c io_dec.c \
                 quant_dec.c tree_dec.c vp8_dec.c vp8l_dec.c webp_dec.c) \
               $(addprefix $(LIBWEBP_DIR)/src/dsp/,alpha_processing.c cpu.c dec.c dec_clip_tables.c filters.c \
                 lossless.c rescaler.c upsampling.c yuv.c) \
               $(addprefix $(LIBWEBP_DIR)/src/utils/,bit_reader_utils.c color_cache_utils.c filters_utils.c \
                 huffman_utils.c palette.c quant_levels_dec_utils.c rescaler_utils.c random_utils.c \
                 thread_utils.c utils.c)
LIBWEBP_ENC := $(wildcard $(LIBWEBP_DIR)/src/enc/*.c) \
               $(addprefix $(LIBWEBP_DIR)/src/dsp/,cost.c enc.c lossless_enc.c ssim.c) \
               $(addprefix $(LIBWEBP_DIR)/src/utils/,bit_writer_utils.c huffman_encode_utils.c quant_levels_utils.c) \
               $(wildcard $(LIBWEBP_DIR)/sharpyuv/*.c)
# The vendored tree holds exactly the header closure of the sources above.
LIBWEBP_HDR := $(wildcard $(LIBWEBP_DIR)/src/*/*.h $(LIBWEBP_DIR)/sharpyuv/*.h) $(LIBWEBP_CFG)/src/webp/config.h

# HAVE_CONFIG_H selects vendor/config/src/webp/config.h: no WEBP_HAVE_* (portable C on every target)
# and no WEBP_USE_THREAD.
LIBWEBP_CPPFLAGS := -DHAVE_CONFIG_H -DNDEBUG -I$(LIBWEBP_CFG) -I$(LIBWEBP_DIR)
# For titanc: `foreign import "webp/decode.h"`.
LIBWEBP_INCLUDE  := -I $(LIBWEBP_DIR)/src

LIBWEBP_CC       ?= cc
LIBWEBP_AR       ?= ar
LIBWEBP_NATIVE_CFLAGS ?= -std=c99 -O2 -fPIC
LIBWEBP_WASI_SDK ?= $(or $(WASI_SDK_PATH),$(patsubst %/bin/clang,%,$(shell command -v clang 2>/dev/null)))
LIBWEBP_WASI_CFLAGS := --target=wasm32-wasip1 --sysroot=$(LIBWEBP_WASI_SDK)/share/wasi-sysroot --std=c99 -O3 \
                       -mexception-handling -mllvm -wasm-enable-sjlj -mllvm -wasm-use-legacy-eh=false

LIBWEBP_NATIVE := $(LIBWEBP_OUT)/native/libwebpdec.a $(LIBWEBP_OUT)/native/libwebpenc.a
LIBWEBP_WASM   := $(LIBWEBP_OUT)/wasm32-wasip1/libwebpdec.a $(LIBWEBP_OUT)/wasm32-wasip1/libwebpenc.a
# Link order for titanc -X when encoding: the encoder resolves common symbols from the decoder.
LIBWEBP_NATIVE_ENC_DEC := $(LIBWEBP_OUT)/native/libwebpenc.a $(LIBWEBP_OUT)/native/libwebpdec.a
LIBWEBP_WASM_ENC_DEC   := $(LIBWEBP_OUT)/wasm32-wasip1/libwebpenc.a $(LIBWEBP_OUT)/wasm32-wasip1/libwebpdec.a

libwebp_objs = $(addprefix $(LIBWEBP_OUT)/$(1)/$(2)/,$(notdir $(3:.c=.o)))

vpath %.c $(sort $(dir $(LIBWEBP_DEC) $(LIBWEBP_ENC)))

# One pattern rule per directory: GNU make treats multi-target pattern rules as grouped targets.
libwebp_native_cc = @mkdir -p $(@D) && $(LIBWEBP_CC) $(LIBWEBP_NATIVE_CFLAGS) $(LIBWEBP_CPPFLAGS) -c $< -o $@
libwebp_wasm_cc = @mkdir -p $(@D) && "$(LIBWEBP_WASI_SDK)/bin/clang" $(LIBWEBP_WASI_CFLAGS) $(LIBWEBP_CPPFLAGS) -c $< -o $@
$(LIBWEBP_OUT)/native/dec/%.o: %.c $(LIBWEBP_HDR)
	$(libwebp_native_cc)
$(LIBWEBP_OUT)/native/enc/%.o: %.c $(LIBWEBP_HDR)
	$(libwebp_native_cc)
$(LIBWEBP_OUT)/wasm32-wasip1/dec/%.o: %.c $(LIBWEBP_HDR) | libwebp-check-wasi
	$(libwebp_wasm_cc)
$(LIBWEBP_OUT)/wasm32-wasip1/enc/%.o: %.c $(LIBWEBP_HDR) | libwebp-check-wasi
	$(libwebp_wasm_cc)

$(LIBWEBP_OUT)/native/libwebpdec.a: $(call libwebp_objs,native,dec,$(LIBWEBP_DEC))
$(LIBWEBP_OUT)/native/libwebpenc.a: $(call libwebp_objs,native,enc,$(LIBWEBP_ENC))
$(LIBWEBP_NATIVE):
	@rm -f $@
	$(LIBWEBP_AR) rcs $@ $^

$(LIBWEBP_OUT)/wasm32-wasip1/libwebpdec.a: $(call libwebp_objs,wasm32-wasip1,dec,$(LIBWEBP_DEC))
$(LIBWEBP_OUT)/wasm32-wasip1/libwebpenc.a: $(call libwebp_objs,wasm32-wasip1,enc,$(LIBWEBP_ENC))
$(LIBWEBP_WASM):
	@rm -f $@
	"$(LIBWEBP_WASI_SDK)/bin/llvm-ar" rcs $@ $^

.PHONY: webp-native webp-wasm libwebp-check-wasi
webp-native: $(LIBWEBP_NATIVE)
webp-wasm: $(LIBWEBP_WASM)

libwebp-check-wasi:
	@case "$$(cat "$(LIBWEBP_WASI_SDK)/VERSION" 2>/dev/null)" in 34.*) ;; \
	  *) echo "libwebp: WASI SDK 34 not found (set WASI_SDK_PATH; got '$(LIBWEBP_WASI_SDK)')"; exit 1;; esac
