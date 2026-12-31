// Runs each test case with the Node version and compares with CPython's saved output.
const { execFileSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const engine = path.join(__dirname, "../src/node/jython.js");
const cases = path.join(__dirname, "cases");
// String hashes are randomised in CPython, so that value is ignored
const clean = text => text.replace(/\r\n/g, "\n").replace(/Sig: 0x[0-9a-f]+/g, "Sig: *").trim();

let failed = 0;
for (const file of fs.readdirSync(cases).filter(name => name.endsWith(".out"))) {
    const name = file.slice(0, -4);
    const folder = path.join(cases, name);
    const script = fs.existsSync(folder) ? path.join(folder, "main.py") : folder + ".py";
    const work = fs.mkdtempSync(path.join(os.tmpdir(), "jython-"));
    let output;
    try { output = execFileSync(process.execPath, [engine, script], { cwd: work, encoding: "utf8", timeout: 20000 }); }
    catch (error) { output = `${error.stdout}${error.stderr}`; }
    fs.rmSync(work, { recursive: true, force: true });
    const passed = clean(output) === clean(fs.readFileSync(path.join(cases, file), "utf8"));
    if (!passed) failed++;
    console.log(`${passed ? "PASS" : "FAIL"}  ${name}`);
}
console.log(failed ? `\n${failed} test(s) failed` : "\nAll tests passed");
process.exitCode = failed ? 1 : 0;
