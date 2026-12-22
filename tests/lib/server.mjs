// The scratch Foundry VTT server the tests run against: reuses one already listening on the test
// port, else prepares a fresh user-data directory and starts the local Foundry install.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { dataPath, foundryRoot, port, prepare } from "./foundry-data.mjs";

async function listening() {
  try {
    const response = await fetch(`http://localhost:${port}/join`, { redirect: "manual" });
    return response.status < 500;
  } catch {
    return false;
  }
}

/** Returns a function that stops the server if this call started it. `modules` (ID to directory) are copied in. */
export async function ensureServer({ modules = {} } = {}) {
  if (await listening()) return () => {};
  prepare({ fresh: true });
  for (const [id, source] of Object.entries(modules)) {
    fs.cpSync(source, path.join(dataPath, "Data/modules", id), { recursive: true });
  }
  const child = spawn(process.execPath, [path.join(foundryRoot, "main.js"), `--dataPath=${dataPath}`],
    { cwd: foundryRoot, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  child.stdout.on("data", d => { output += d; });
  child.stderr.on("data", d => { output += d; });
  const deadline = Date.now() + 90000;
  while (!(await listening())) {
    if (child.exitCode !== null || Date.now() > deadline) {
      child.kill();
      throw new Error(`the Foundry server did not start:\n${output.slice(-2000)}`);
    }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  // The world launches a moment after the port opens.
  await new Promise(resolve => setTimeout(resolve, 3000));
  return () => child.kill();
}
