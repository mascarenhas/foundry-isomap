# Vendored libwebp

`libwebp/` is an unmodified subset of [libwebp](https://chromium.googlesource.com/webm/libwebp) **v1.6.0** (tag `v1.6.0`, commit
`4fa21912338357f89e4fd51cf2368325b59e9bd9`). It is licensed BSD-3-Clause (`libwebp/COPYING`), with Google's patent grant in `libwebp/PATENTS`. `libwebp/AUTHORS` is included too.

## Contents

The subset holds only the sources the still-image decoder and encoder need, plus their exact header closure:

| Archive | Sources |
|---|---|
| `libwebpdec.a` (29 `.c`) | `src/dec/*`, plus the common `src/dsp` and `src/utils` sources (upstream `libwebpdecode` together with the dsp and utils `COMMON_SOURCES`) |
| `libwebpenc.a` (35 `.c`) | `src/enc/*`, the encoder `src/dsp` and `src/utils` sources, and `sharpyuv/*` |

The 42 headers are exactly what the sources above include. The authoritative lists are in `../libwebp.mk`.

Not vendored: `mux`, `demux`, `imageio`, `examples`, `extras`, tests, build files, and every SIMD source (`*_sse2.c`, `*_sse41.c`, `*_avx2.c`, `*_neon.c`, `*_msa.c`, `*_mips*.c`).

## Configuration

Everything is compiled with `-DHAVE_CONFIG_H -I vendor/config -I vendor/libwebp`. Our `config/src/webp/config.h` defines nothing on purpose:

- **No `WEBP_HAVE_*` macros.** `src/dsp/cpu.h` therefore never enables SSE2, SSE4.1, AVX2, NEON or MIPS from compiler macros. Native and `wasm32-wasip1` builds run the same portable C and produce byte-identical bitstreams.
- **`WEBP_USE_THREAD` stays undefined.** libwebp tests it with `#ifdef`, so it must not be defined at all, not even as `0`.

## Consumers

Titan code imports `webp/decode.h` or `webp/encode.h` with `-I vendor/libwebp/src`. Pass the archives as titanc `-X` objects, last on the command line:

- `image.webp` (decoder only): `-X libwebpdec.a`
- `image.webp_writer`: `-X libwebpenc.a libwebpdec.a`, in that order

Installed rocks stage the same files:

| Kind | Path |
|---|---|
| Headers | `include/titan-image/webp/{decode,encode,types}.h` |
| Native archives | `lib/titan-image/native/libwebp{dec,enc}.a` |
| Browser archives | `wasm32-wasip1/libwebp{dec,enc}.a` in the rock directory (`luarocks show --rock-dir titan-image`) |
| Licenses | `include/titan-image/licenses/` |

## Updating

1. Check out the new tag.
2. Recompute the header closure with `cc -MM -DHAVE_CONFIG_H -Iconfig -Ilibwebp <every .c in libwebp.mk>`.
3. Copy only those `.c`/`.h` files, plus `COPYING`, `PATENTS` and `AUTHORS`, verbatim.
4. Update the tag and commit above.
5. Re-run `make test-packages test-packages-browser`.
