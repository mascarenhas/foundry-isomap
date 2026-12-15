// The one routine that turns a linked Studio editor .wasm into the shipped .wasm.bin: the source-map
// URL section is stripped, then the bytes are gzipped at level 9. The public site (site/scripts/build.mjs)
// and the Foundry module staging (`make build` → module/wasm/studio/) both use it, so they ship identical bytes.
//
//   node studio/scripts/wasm-bin.mjs <in.wasm> <out.wasm.bin>
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const STRIPPER = "build/native/strip_source_map/strip_source_map";

/** Stripped, gzip -9 bytes of `wasm`; `scratch` is a directory for the intermediate stripped file. */
export function wasmBin(wasm, scratch) {
  const stripped = join(scratch, "stripped.wasm");
  try {
    execFileSync(STRIPPER, [wasm, stripped]);
    return gzipSync(readFileSync(stripped), { level: 9 });
  } finally {
    rmSync(stripped, { force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [input, output] = process.argv.slice(2);
  if (!input || !output) {
    console.error("usage: node studio/scripts/wasm-bin.mjs <in.wasm> <out.wasm.bin>");
    process.exit(2);
  }
  const scratch = mkdtempSync(join(tmpdir(), "wasm-bin-"));
  try {
    writeFileSync(output, wasmBin(input, scratch));
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
