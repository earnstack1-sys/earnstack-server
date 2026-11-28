const { spawn } = require("node:child_process");
const { allowedNodeEnvironmentFlags } = require("node:process");

const [entryPoint, ...args] = process.argv.slice(2);
if (!entryPoint) {
  console.error("A Node.js entry point is required.");
  process.exit(1);
}

const nodeArgs = [
  ...(allowedNodeEnvironmentFlags.has("--use-system-ca") ? ["--use-system-ca"] : []),
  entryPoint,
  ...args,
];
const child = spawn(process.execPath, nodeArgs, {
  stdio: "inherit",
  env: process.env,
});

child.on("error", (error) => {
  console.error("Could not start the EarnStack server process:", error.message);
  process.exitCode = 1;
});
child.on("exit", (code, signal) => {
  process.exitCode = signal ? 1 : (code ?? 1);
});
