/* foundry-isomap portable libwebp configuration (replaces the autoconf/CMake-generated config.h).
 *
 * Built with -DHAVE_CONFIG_H so that src/dsp/cpu.h does NOT auto-enable SSE2/SSE4.1/AVX2/NEON/MIPS
 * from compiler macros: every target (native, wasm32-wasip1) uses the same portable C code paths
 * and produces identical bitstreams. No WEBP_HAVE_* macro is defined on purpose.
 *
 * WEBP_USE_THREAD is tested with #ifdef and therefore must stay UNDEFINED (not 0): the Titan
 * runtime is single-threaded and wasm32-wasip1 has no pthreads.
 */
#ifndef WEBP_CONFIG_H_
#define WEBP_CONFIG_H_
#endif
