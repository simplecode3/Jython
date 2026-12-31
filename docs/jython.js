/*! Jython 0.1.0 (browser) - MIT License - Python-subset interpreter for the browser. One file, no dependencies.
 *  <script src="jython.js"></script>
 *  <script type="text/python" src="main.py"></script>
 */
(function () {
"use strict";

// ---- print() goes to the console, and to #python-output if the page has one
let pending = "";
function emit(line) {
    console.log(line);
    const box = document.getElementById("python-output");
    if (box) box.textContent += line + "\n";
}
function flush() { if (pending) { emit(pending); pending = ""; } }
const process = {
    cwd: () => "/",
    stdout: { write: text => {
        const lines = (pending + text).split("\n");
        pending = lines.pop();
        lines.forEach(emit);
        if (pending) queueMicrotask(flush);
    } }
};

// ---- every imported file is downloaded before the Python code runs
const sources = new Map();  // url -> text, or null when it could not be loaded
const reasons = new Map();  // url -> why it could not be loaded
const esModules = new Map();
const commonJs = new Map();

const folderOf = url => new URL(".", url).href;
const isPython = url => new URL(url).pathname.endsWith(".py");
const stemOf = url => new URL(url).pathname.replace(/\/$/, "").split("/").pop().split(".")[0].replace(/\W/g, "_");

function splitName(name) {
    const parts = name.split(".");
    const extension = parts.length > 1 && /^[mc]?js$/.test(parts[parts.length - 1]) ? parts.pop() : null;
    return { parts, extension };
}

// Where a name may live. Python files search the script's folder first, like CPython.
function candidates(parts, extension, context) {
    const own = folderOf(context.url);
    const project = [context.home, context.home + "lib/"];
    const roots = context.only ? [context.home] : [...new Set(extension ? [own, ...project] : [...project, own])];
    const stem = parts.join("/");
    return roots.flatMap(root => extension ? [`${root}${stem}.${extension}`] : [`${root}${stem}.py`, `${root}${stem}/__init__.py`]);
}

function notFound(what) {
    const why = reasons.get(what);
    return new PythonException("ModuleNotFoundError", `No module named '${what}'${why ? ` (${why})` : ""}`);
}

const isEsModule = text => /^[ \t]*(export\s|import\s+[\w*{"'])/m.test(text);
const isCommonJs = text => /\bmodule\.exports\b|\bexports\.\w+\s*=|typeof\s+(module|exports)\b|\brequire\(\s*["']/.test(text);
const requirePath = (name, from) => new URL(/\.\w+$/.test(name) ? name : name + ".js", from).href;

// Runs a downloaded .js file and returns what it offers
function runScript(url) {
    if (esModules.has(url)) return esModules.get(url);
    if (commonJs.has(url)) return commonJs.get(url).exports;
    const text = sources.get(url);
    if (text == null) throw new Error(`cannot load ${url}`);
    const module = { exports: {} };
    commonJs.set(url, module);
    const tag = `\n//# sourceURL=${url}`;
    if (isCommonJs(text)) {
        const require = name => {
            if (!/^(\.|\/|https?:)/.test(name)) throw new Error(`require('${name}'): only file paths and URLs work in a browser`);
            return runScript(requirePath(name, url));
        };
        new Function("module", "exports", "require", "__filename", "__dirname", text + tag)
            .call(module.exports, module, module.exports, require, url, folderOf(url));
    } else {
        // A plain script: expose its top-level names and anything it put on window
        const declared = [...text.matchAll(/^(?:async\s+)?(?:function\s*\*?|class|const|let|var)\s+([A-Za-z_$][\w$]*)/gm)].map(m => m[1]);
        const before = new Set(Object.keys(window));
        const found = (0, eval)(`${text}\n;({${[...new Set(declared)].map(n => `"${n}": typeof ${n} === "undefined" ? undefined : ${n}`).join(",")}})${tag}`);
        for (const key of Object.keys(window)) if (!before.has(key)) found[key] = window[key];
        module.exports = found;
    }
    return module.exports;
}

async function download(url) {
    if (!sources.has(url)) {
        sources.set(url, (async () => {
            try {
                const response = await fetch(url);
                const html = !url.endsWith(".html") && (response.headers.get("content-type") || "").includes("text/html");
                if (response.ok && !html) return await response.text();
                reasons.set(url, `HTTP ${response.status} for ${url}`);
            } catch (_) {
                reasons.set(url, `could not fetch ${url}: check the address and that the server allows CORS`);
            }
            return null;
        })());
    }
    const text = await sources.get(url);
    sources.set(url, text);
    return text;
}

const prepared = new Set();
async function prepare(url, home) {
    const text = await download(url);
    if (text === null || prepared.has(url)) return text !== null;
    prepared.add(url);
    if (isPython(url)) await preload(text, { url, home });
    else if (isEsModule(text)) {
        try { esModules.set(url, await import(url)); }
        catch (error) { console.error(`Cannot load ${url}: ${error.message}`); sources.set(url, null); reasons.set(url, error.message); }
    } else {
        for (const [, name] of text.matchAll(/\brequire\(\s*["']((?:\.|\/|https?:)[^"']*)["']\s*\)/g)) await prepare(requirePath(name, url), home);
    }
    return true;
}

async function prepareName(name, context) {
    if (name.url) {
        const url = new URL(name.url, context.url).href;
        if (!await prepare(url, folderOf(url))) reasons.set(name.url, reasons.get(url));
        return;
    }
    if (name === "random" || name === "DOM") return;
    const { parts, extension } = splitName(name);
    for (let i = extension ? parts.length : 1; i <= parts.length; i++) {
        for (const url of candidates(parts.slice(0, i), extension, context)) {
            if (await prepare(url, context.home)) break;
        }
    }
}

// Reads the import statements with the real parser, anywhere in the file
async function preload(source, context) {
    let tree;
    try { tree = new Parser(new Lexer(source).tokens).parseProgram(); }
    catch (_) { return; } // the error is reported when the file runs
    const found = [];
    (function walk(node) {
        if (!node || typeof node !== "object") return;
        if (node.type === "Import" || node.type === "ImportFrom") found.push(node);
        else Object.values(node).forEach(walk);
    })(tree);
    for (const node of found) {
        if (node.type === "Import") {
            for (const { name } of node.names) await prepareName(name, context);
            continue;
        }
        let from = context;
        if (node.level) {
            const folder = new URL("../".repeat(node.level - 1) || ".", folderOf(context.url)).href;
            from = { url: folder, home: folder, only: true };
            if (!node.module) await prepare(folder + "__init__.py", context.home);
        } else await prepareName(node.module, context);
        if (node.module.url || (node.module && splitName(node.module).extension)) continue;
        for (const { name } of node.names ?? []) await prepareName(node.module ? `${node.module}.${name}` : name, from);
    }
}

const hexOf = bytes => Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");

// SHA-512, needed so random.seed("text") matches CPython
function sha512(data) {
    const mask = (1n << 64n) - 1n;
    const primes = [];
    for (let n = 2; primes.length < 80; n++) if (primes.every(p => n % p)) primes.push(n);
    const root = (value, degree) => {
        let x = 1n << BigInt(Math.ceil(value.toString(2).length / Number(degree)));
        for (;;) {
            const next = ((degree - 1n) * x + value / x ** (degree - 1n)) / degree;
            if (next >= x) return x;
            x = next;
        }
    };
    const K = primes.map(p => root(BigInt(p) << 192n, 3n) & mask);
    const hash = primes.slice(0, 8).map(p => root(BigInt(p) << 128n, 2n) & mask);
    const bytes = new Uint8Array(Math.ceil((data.length + 17) / 128) * 128);
    bytes.set(data);
    bytes[data.length] = 0x80;
    let bits = BigInt(data.length) * 8n;
    for (let i = bytes.length - 1; bits; i--, bits >>= 8n) bytes[i] = Number(bits & 255n);
    const rotate = (x, n) => ((x >> n) | (x << (64n - n))) & mask;
    for (let offset = 0; offset < bytes.length; offset += 128) {
        const w = [];
        for (let t = 0; t < 80; t++) {
            if (t < 16) w[t] = BigInt("0x" + hexOf(bytes.subarray(offset + t * 8, offset + t * 8 + 8)));
            else {
                const s0 = rotate(w[t - 15], 1n) ^ rotate(w[t - 15], 8n) ^ (w[t - 15] >> 7n);
                const s1 = rotate(w[t - 2], 19n) ^ rotate(w[t - 2], 61n) ^ (w[t - 2] >> 6n);
                w[t] = (w[t - 16] + s0 + w[t - 7] + s1) & mask;
            }
        }
        let [a, b, c, d, e, f, g, h] = hash;
        for (let t = 0; t < 80; t++) {
            const t1 = (h + (rotate(e, 14n) ^ rotate(e, 18n) ^ rotate(e, 41n)) + ((e & f) ^ (~e & g)) + K[t] + w[t]) & mask;
            const t2 = ((rotate(a, 28n) ^ rotate(a, 34n) ^ rotate(a, 39n)) + ((a & b) ^ (a & c) ^ (b & c))) & mask;
            [h, g, f, e, d, c, b, a] = [g, f, e, (d + t1) & mask, c, b, a, (t1 + t2) & mask];
        }
        [a, b, c, d, e, f, g, h].forEach((value, i) => { hash[i] = (hash[i] + value) & mask; });
    }
    return Uint8Array.from(hash.map(v => v.toString(16).padStart(16, "0")).join("").match(/../g), x => parseInt(x, 16));
}


const TOKENS = Object.freeze({
    NUMBER: "NUMBER", OPERATOR: "OPERATOR", IDENTIFIER: "IDENTIFIER",
    KEYWORD: "KEYWORD", STRING: "STRING", NEWLINE: "NEWLINE",
    LEFT_PAREN: "LEFT_PAREN", RIGHT_PAREN: "RIGHT_PAREN",
    LEFT_BRACKET: "LEFT_BRACKET", RIGHT_BRACKET: "RIGHT_BRACKET",
    LEFT_BRACE: "LEFT_BRACE", RIGHT_BRACE: "RIGHT_BRACE",
    COMMA: "COMMA", COLON: "COLON", DOT: "DOT",
    INDENT: "INDENT", DEDENT: "DEDENT"
});

const KEYWORDS = new Set([
    "False", "None", "True", "and", "as", "assert", "async", "await",
    "break", "case", "class", "continue", "def", "del", "elif", "else",
    "except", "finally", "for", "from", "global", "if", "import", "in",
    "is", "lambda", "match", "nonlocal", "not", "or", "pass", "raise",
    "return", "try", "while", "with", "yield"
]);

class Lexer {
    constructor(source) {
        if (typeof source !== "string") throw new TypeError("Lexer source must be a string");
        this.source = source;
        this.position = 0;
        this.line = 1;
        this.column = 1;
        this.tokens = [];
        this.indents = [0];
        this.atLineStart = true;
        this.depth = 0;
        this.__tokenize();
    }

    __tokenize() {
        while (this.position < this.source.length) {
            if (this.atLineStart) {
                let indent = 0;
                while (this.source[this.position] === " " || this.source[this.position] === "\t") {
                    indent += this.source[this.position] === "\t" ? 4 - (indent % 4) : 1;
                    this.__advance(this.source[this.position]);
                }
                if (this.source[this.position] === "#") {
                    while (
                        this.source[this.position] &&
                        this.source[this.position] !== "\n"
                    ) this.__advance(this.source[this.position]);
                    if (this.source[this.position] === "\n") {
                        this.__advance("\n");
                    }
                    this.atLineStart = true;
                    continue;
                }
                if (
                    this.source[this.position] === "\n" ||
                    (this.source[this.position] === "\r" &&
                     this.source[this.position + 1] === "\n") ||
                    this.position >= this.source.length
                ) {
                    this.atLineStart = true;
                    if (this.source[this.position] === "\r") {
                        this.__advance("\r");
                    }
                    if (this.source[this.position] === "\n") {
                        this.tokens.push({ type: TOKENS.NEWLINE, value: "\n" });
                        this.__advance("\n");
                    }
                    continue;
                }
                const current = this.indents[this.indents.length - 1];
                if (indent > current) {
                    this.indents.push(indent);
                    this.tokens.push({ type: TOKENS.INDENT, value: indent });
                } else {
                    while (indent < this.indents[this.indents.length - 1]) {
                        this.indents.pop();
                        this.tokens.push({ type: TOKENS.DEDENT, value: indent });
                    }
                    if (indent !== this.indents[this.indents.length - 1]) {
                        throw this.__error("Inconsistent indentation");
                    }
                }
                this.atLineStart = false;
            }
            const char = this.source[this.position];
            if (this.source.startsWith("...", this.position)) {
                this.tokens.push({ type: TOKENS.IDENTIFIER, value: "Ellipsis" });
                this.position += 3;
                this.column += 3;
            } else if (char === "#") {
                while (
                    this.source[this.position] &&
                    this.source[this.position] !== "\n"
                ) this.__advance(this.source[this.position]);
            } else if (char === ";" && this.depth === 0) {
                this.tokens.push({ type: TOKENS.NEWLINE, value: ";" });
                this.__advance(char);
            } else if (/[ \t\r]/.test(char)) this.__advance(char);
            else if (char === "\n") {
                if (this.depth === 0) {
                    this.tokens.push({ type: TOKENS.NEWLINE, value: "\n" });
                    this.atLineStart = true;
                }
                this.__advance(char);
            } else if (/[0-9]/.test(char) || (char === "." && /\d/.test(this.source[this.position + 1]))) {
                this.__readNumber();
            } else if (/[A-Za-z_]/.test(char)) {
                if (
                    (char === "b" || char === "f") &&
                    (this.source[this.position + 1] === '"' ||
                     this.source[this.position + 1] === "'")
                ) {
                    this.__readPrefixedString(char);
                } else this.__readWord();
            }
            else if (char === '"' || char === "'") this.__readString(char);
            else if ("+-*/%=<>!&|@".includes(char)) this.__readOperator();
            else if ("(),[]{}:.,".includes(char)) {
                const map = {
                    "(": TOKENS.LEFT_PAREN, ")": TOKENS.RIGHT_PAREN,
                    "[": TOKENS.LEFT_BRACKET, "]": TOKENS.RIGHT_BRACKET,
                    "{": TOKENS.LEFT_BRACE, "}": TOKENS.RIGHT_BRACE,
                    ",": TOKENS.COMMA, ":": TOKENS.COLON, ".": TOKENS.DOT
                };
                if ("([{".includes(char)) this.depth++;
                else if (")]}".includes(char)) this.depth--;
                this.tokens.push({ type: map[char], value: char });
                this.__advance(char);
            } else throw this.__error(`Unexpected character ${JSON.stringify(char)}`);
        }
        while (this.indents.length > 1) {
            this.indents.pop();
            this.tokens.push({ type: TOKENS.DEDENT, value: 0 });
        }
        this.tokens.push({ type: TOKENS.NEWLINE, value: "\n" });
    }

    __readNumber() {
        const start = this.position;
        while (/[0-9_]/.test(this.source[this.position])) this.__advance(this.source[this.position]);
        if (this.source[this.position] === ".") this.__advance(".");
        while (/[0-9]/.test(this.source[this.position])) this.__advance(this.source[this.position]);
        if (this.source[this.position] === ".") {
            this.__advance(".");
            while (/[0-9]/.test(this.source[this.position])) this.__advance(this.source[this.position]);
        }
        if ("eE".includes(this.source[this.position])) {
            this.__advance(this.source[this.position]);
            if ("+-".includes(this.source[this.position])) this.__advance(this.source[this.position]);
            while (/[0-9]/.test(this.source[this.position])) this.__advance(this.source[this.position]);
        }
        if (this.source[this.position] === "j" || this.source[this.position] === "J") this.__advance("j");
        this.tokens.push({ type: TOKENS.NUMBER, value: this.source.slice(start, this.position).replace(/_/g, "") });
    }

    __readWord() {
        const start = this.position;
        while (
            this.source[this.position] &&
            /[A-Za-z0-9_]/.test(this.source[this.position])
        ) this.__advance(this.source[this.position]);
        const value = this.source.slice(start, this.position);
        this.tokens.push({
            type: KEYWORDS.has(value) ? TOKENS.KEYWORD : TOKENS.IDENTIFIER,
            value
        });
    }

    __readString(quote) {
        const start = this.position;
        const triple = this.source.slice(this.position, this.position + 3) === quote.repeat(3);
        let escaped = false;
        const closing = quote.repeat(triple ? 3 : 1);
        for (let i = 0; i < closing.length; i++) this.__advance(quote);
        while (this.position < this.source.length) {
            const char = this.source[this.position];
            if (char === "\n" && !triple && !escaped) throw this.__error("Unterminated string");
            if (escaped) escaped = false;
            else if (char === "\\") escaped = true;
            else if (this.source.slice(this.position, this.position + closing.length) === closing) {
                for (let i = 0; i < closing.length; i++) this.__advance(quote);
                this.tokens.push({ type: TOKENS.STRING, value: this.source.slice(start, this.position) });
                return;
            }

            this.__advance(char);
        }
        throw this.__error("Unterminated string");
    }

    __readPrefixedString(prefix) {
        this.__advance(prefix);
        const quote = this.source[this.position];
        this.__readString(quote);
        const token = this.tokens[this.tokens.length - 1];
        token.value = prefix + token.value;
        token.prefix = prefix;
    }

    __readOperator() {
        const start = this.position;
        const first = this.source[this.position++];
        this.column++;
        const second = this.source[this.position];
        const three = this.source.slice(this.position - 1, this.position + 2);
        const candidates = ["**=", "//=", "===", "!==", ">>>", "<<="];
        if (candidates.includes(three)) {
            this.__advance(this.source[this.position]);
            this.__advance(this.source[this.position]);
        } else if ("=<>*/+-%!&|".includes(second) && (first + second) !== "=>") {
            this.__advance(second);
        }
        const value = this.source.slice(start, this.position);
        if (!["+", "-", "*", "/", "//", "%", "**", "=", "+=", "-=", "*=", "/=", "//=", "%=", "**=", "==", "!=", "<", "<=", ">", ">=", "@", "and", "or", "not"].includes(value)) {
            throw this.__error(`Unknown operator ${JSON.stringify(value)}`);
        }
        this.tokens.push({ type: TOKENS.OPERATOR, value });
    }

    __advance(char) {
        this.position++;
        if (char === "\n") { this.line++; this.column = 1; } else this.column++;
    }

    __error(message) {
        return new SyntaxError(`${message} at line ${this.line}, column ${this.column}`);
    }
}

class Parser {
    constructor(tokens) {
        this.tokens = tokens;
        this.position = 0;
        this.loopDepth = 0;
    }

    parseProgram() {
        const statements = [];
        while (this.position < this.tokens.length) {
            this.__skipNewlines();
            if (this.position >= this.tokens.length) break;
            const statement = this.__parseStatement();
            statements.push(statement);
            const compound = [
                "If", "While", "For", "ClassDef", "FunctionDef", "Try", "With"
            ].includes(statement.type);
            if (
                this.__peek()?.type !== TOKENS.NEWLINE &&
                this.position < this.tokens.length &&
                !compound
            ) {
                throw new SyntaxError(
                    `Expected end of line at position ${this.position}: ${JSON.stringify(this.__peek())}`
                );
            }
        }
        return { type: "Program", statements };
    }

    __parseStatement() {
        const start = this.position;
        if (this.__peek()?.value === "yield") {
            this.position++;
            let from = false;
            if (this.__peek()?.value === "from") {
                this.position++;
                from = true;
            }
            const value = this.__peek()?.type === TOKENS.NEWLINE
                ? null
                : this.__parseExpression(true);
            return { type: "Yield", value, from };
        }
        if (this.__peek()?.value === "import") {
            this.position++;
            return { type: "Import", names: this.__parseImportNames(true) };
        }
        if (this.__peek()?.value === "from") {
            this.position++;
            let level = 0;
            while (this.__peek()?.type === TOKENS.DOT || this.__peek()?.value === "Ellipsis") {
                level += this.__consume().value === "." ? 1 : 3;
            }
            const module = this.__peek()?.value === "import" ? ""
                : this.__peek()?.type === TOKENS.STRING ? { url: this.__consume().value.slice(1, -1) }
                : this.__parseDottedName();
            if (this.__consume().value !== "import") throw new SyntaxError("Expected 'import'");
            if (this.__peek()?.value === "*") {
                this.position++;
                return { type: "ImportFrom", module, level, names: null };
            }
            const wrapped = this.__peek()?.type === TOKENS.LEFT_PAREN;
            if (wrapped) this.position++;
            const names = this.__parseImportNames(false);
            if (wrapped) this.__consume(TOKENS.RIGHT_PAREN);
            return { type: "ImportFrom", module, level, names };
        }
        if (this.__peek()?.value === "global" || this.__peek()?.value === "nonlocal") {
            const type = this.__consume().value;
            const names = [this.__consume(TOKENS.IDENTIFIER).value];
            while (this.__peek()?.type === TOKENS.COMMA) {
                this.position++;
                names.push(this.__consume(TOKENS.IDENTIFIER).value);
            }
            return { type: "Declare", kind: type, names };
        }
        if (this.__peek()?.value === "assert") {
            this.position++;
            const test = this.__parseExpression();
            let message = null;
            if (this.__peek()?.type === TOKENS.COMMA) {
                this.position++;
                message = this.__parseExpression();
            }
            return { type: "Assert", test, message };
        }
        if (this.__peek()?.value === "with") {
            this.position++;
            const manager = this.__parseExpression();
            let target = null;
            if (this.__peek()?.value === "as") {
                this.position++;
                target = this.__parseAssignmentTarget();
            }
            this.__consume(TOKENS.COLON);
            const body = this.__parseSuite();
            return { type: "With", manager, target, body };
        }
        if (this.__peek()?.value === "try") {
            this.position++;
            this.__consume(TOKENS.COLON);
            const body = this.__parseSuite();
            const handlers = [];
            let otherwise = null;
            let finalbody = null;
            while (this.__peek()?.value === "except") {
                this.position++;
                let exceptionType = null;
                let alias = null;
                if (this.__peek()?.type !== TOKENS.COLON) {
                    exceptionType = this.__parseExpression();
                    if (this.__peek()?.value === "as") {
                        this.position++;
                        alias = this.__consume(TOKENS.IDENTIFIER).value;
                    }
                }
                this.__consume(TOKENS.COLON);
                handlers.push({ exceptionType, alias, body: this.__parseSuite() });
            }
            if (this.__peek()?.value === "else") {
                this.position++;
                this.__consume(TOKENS.COLON);
                otherwise = this.__parseSuite();
            }
            if (this.__peek()?.value === "finally") {
                this.position++;
                this.__consume(TOKENS.COLON);
                finalbody = this.__parseSuite();
            }
            return { type: "Try", body, handlers, otherwise, finalbody };
        }
        if (this.__peek()?.value === "raise") {
            this.position++;
            if (this.__peek()?.type === TOKENS.NEWLINE) return { type: "Raise", value: null };
            return { type: "Raise", value: this.__parseExpression(true) };
        }
        const decorators = [];
        while (this.__peek()?.type === TOKENS.OPERATOR && this.__peek().value === "@") {
            this.position++;
            decorators.push(this.__parseExpression());
            if (this.__peek()?.type === TOKENS.NEWLINE) this.position++;
        }
        if (this.__peek()?.value === "return") {
            this.position++;
            if (this.__peek()?.type === TOKENS.NEWLINE) return { type: "Return", value: null };
            return { type: "Return", value: this.__parseExpression(true) };
        }
        if (this.__peek()?.value === "def") {
            this.position++;
            const name = this.__consume(TOKENS.IDENTIFIER).value;
            this.__consume(TOKENS.LEFT_PAREN);
            const params = [];
            const defaults = [];
            let vararg = null;
            let kwarg = null;
            while (this.__peek()?.type !== TOKENS.RIGHT_PAREN) {
                if (this.__peek()?.type === TOKENS.OPERATOR && this.__peek().value === "*") {
                    this.position++;
                    vararg = this.__consume(TOKENS.IDENTIFIER).value;
                } else if (this.__peek()?.type === TOKENS.OPERATOR && this.__peek().value === "**") {
                    this.position++;
                    kwarg = this.__consume(TOKENS.IDENTIFIER).value;
                } else {
                    const param = this.__consume(TOKENS.IDENTIFIER).value;
                    params.push(param);
                    if (this.__peek()?.type === TOKENS.OPERATOR && this.__peek().value === "=") {
                        this.position++;
                        defaults.push({ param, value: this.__parseExpression() });
                    }
                }
                if (this.__peek()?.type !== TOKENS.COMMA) break;
                this.position++;
            }
            this.__consume(TOKENS.RIGHT_PAREN);
            this.__consume(TOKENS.COLON);
            const body = this.__parseSuite();
            return { type: "FunctionDef", name, params, defaults, vararg, kwarg, body, decorators };
        }
        if (this.__peek()?.value === "class") {
            this.position++;
            const name = this.__consume(TOKENS.IDENTIFIER).value;
            const bases = [];
            let metaclass = null;
            if (this.__peek()?.type === TOKENS.LEFT_PAREN) {
                this.position++;
                while (this.__peek()?.type !== TOKENS.RIGHT_PAREN) {
                    if (this.__peek()?.type === TOKENS.IDENTIFIER && this.tokens[this.position + 1]?.value === "=") {
                        const keyword = this.__consume(TOKENS.IDENTIFIER).value;
                        this.position++;
                        const value = this.__parseExpression();
                        if (keyword === "metaclass") metaclass = value;
                    } else bases.push(this.__parseExpression());
                    if (this.__peek()?.type !== TOKENS.COMMA) break;
                    this.position++;
                }
                this.__consume(TOKENS.RIGHT_PAREN);
            }
            this.__consume(TOKENS.COLON);
            const body = this.__parseSuite();
            return { type: "ClassDef", name, bases, metaclass, body, decorators };
        }
        if (this.__peek()?.value === "if") {
            this.position++;
            const condition = this.__parseExpression();
            this.__consume(TOKENS.COLON);
            const body = this.__parseSuite();
            const alternatives = [];
            while (this.__peek()?.value === "elif") {
                this.position++;
                const elifCondition = this.__parseExpression();
                this.__consume(TOKENS.COLON);
                alternatives.push({ condition: elifCondition, body: this.__parseSuite() });
            }
            let otherwise = null;
            if (this.__peek()?.value === "else") {
                this.position++;
                this.__consume(TOKENS.COLON);
                otherwise = this.__parseSuite();
            }
            return { type: "If", condition, body, alternatives, otherwise };
        }
        if (this.__peek()?.value === "while") {
            this.position++;
            const condition = this.__parseExpression();
            this.__consume(TOKENS.COLON);
            this.loopDepth++;
            const body = this.__parseSuite();
            this.loopDepth--;
            let otherwise = null;
            if (this.__peek()?.value === "else") {
                this.position++;
                this.__consume(TOKENS.COLON);
                otherwise = this.__parseSuite();
            }
            return { type: "While", condition, body, otherwise };
        }
        if (this.__peek()?.value === "for") {
            this.position++;
            const target = this.__parseAssignmentTarget();
            if (!target || this.__peek()?.value !== "in") {
                throw new SyntaxError("Expected loop target and 'in'");
            }
            this.position++;
            const iterable = this.__parseExpression(false, true);
            this.__consume(TOKENS.COLON);
            this.loopDepth++;
            const body = this.__parseSuite();
            this.loopDepth--;
            let otherwise = null;
            if (this.__peek()?.value === "else") {
                this.position++;
                this.__consume(TOKENS.COLON);
                otherwise = this.__parseSuite();
            }
            return { type: "For", target, iterable, body, otherwise };
        }
        if (this.__peek()?.value === "break") {
            if (this.loopDepth === 0) throw new SyntaxError("'break' outside loop");
            this.position++;
            return { type: "Break" };
        }
        if (this.__peek()?.value === "continue") {
            if (this.loopDepth === 0) throw new SyntaxError("'continue' outside loop");
            this.position++;
            return { type: "Continue" };
        }
        if (this.__peek()?.value === "del") {
            this.position++;
            const name = this.__consume(TOKENS.IDENTIFIER).value;
            return { type: "Delete", name };
        }
        if (this.__peek()?.value === "pass") {
            this.position++;
            return { type: "Pass" };
        }
        let target = null;
        try { target = this.__parseAssignmentTarget(); } catch (_) { this.position = start; }
        const next = this.__peek();
        if (target?.type === "Identifier" && next?.type === TOKENS.COLON) {
            this.position++;
            const annotation = this.__parseExpression();
            if (this.__peek()?.type === TOKENS.OPERATOR && this.__peek().value === "=") {
                this.position++;
                const value = this.__parseAssignedValue();
                return { type: "AnnAssign", target, annotation, value };
            }
            return { type: "AnnAssign", target, annotation, value: null };
        }
        if (
            next?.type === TOKENS.OPERATOR &&
            ["=", "+=", "-=", "*=", "/=", "//=", "%=", "**="].includes(next.value)
        ) {
            this.position++;
            if (next.value === "=") {
                const targets = [target];
                while (this.__peek()?.type === TOKENS.IDENTIFIER) {
                    const saved = this.position;
                    let chained = null;
                    try { chained = this.__parseAssignmentTarget(); } catch (_) {}
                    if (
                        chained &&
                        this.__peek()?.type === TOKENS.OPERATOR &&
                        this.__peek().value === "="
                    ) {
                        targets.push(chained);
                        this.position++;
                    } else {
                        this.position = saved;
                        break;
                    }
                }
                const value = this.__parseAssignedValue();
                return {
                    type: "Assign",
                    target: targets.length === 1 ? target : { type: "ChainedTarget", items: targets },
                    operator: "=",
                    value
                };
            }
            const value = this.__parseAssignedValue();
            return { type: "Assign", target, operator: next.value, value };
        }
        this.position = start;
        return { type: "ExpressionStatement", expression: this.__parseExpression() };
    }

    __parseDottedName() {
        let name = this.__consume(TOKENS.IDENTIFIER).value;
        while (this.__peek()?.type === TOKENS.DOT) {
            this.position++;
            name += "." + this.__consume(TOKENS.IDENTIFIER).value;
        }
        return name;
    }

    __parseImportNames(dotted) {
        const names = [];
        do {
            if (this.__peek()?.type === TOKENS.RIGHT_PAREN) break;
            const name = !dotted ? this.__consume(TOKENS.IDENTIFIER).value
                : this.__peek()?.type === TOKENS.STRING ? { url: this.__consume().value.slice(1, -1) }
                : this.__parseDottedName();
            let alias = null;
            if (this.__peek()?.value === "as") {
                this.position++;
                alias = this.__consume(TOKENS.IDENTIFIER).value;
            }
            names.push({ name, alias });
        } while (this.__peek()?.type === TOKENS.COMMA && ++this.position);
        return names;
    }

    __parseAssignedValue() {
        const wrapped = this.__peek()?.type === TOKENS.LEFT_PAREN && this.tokens[this.position + 1]?.value === "yield";
        if (wrapped) this.position++;
        if (this.__peek()?.value !== "yield") return this.__parseExpression(true);
        this.position++;
        const from = this.__peek()?.value === "from";
        if (from) this.position++;
        const empty = [TOKENS.NEWLINE, TOKENS.DEDENT, TOKENS.RIGHT_PAREN].includes(this.__peek()?.type);
        const value = empty ? null : this.__parseExpression(true);
        if (wrapped) this.__consume(TOKENS.RIGHT_PAREN);
        return { type: "Yield", value, from };
    }

    __parseSuite() {
        if (this.__peek()?.type === TOKENS.NEWLINE) {
            this.__skipNewlines(); // blank lines and comments may precede the block
            if (this.__peek()?.type !== TOKENS.INDENT) {
                throw new SyntaxError("Expected indented block");
            }
            this.position++;
            const statements = [];
            while (this.__peek()?.type !== TOKENS.DEDENT && this.position < this.tokens.length) {
                while (this.__peek()?.type === TOKENS.NEWLINE) this.position++;
                if (this.__peek()?.type === TOKENS.DEDENT) break;
                statements.push(this.__parseStatement());
                if (this.__peek()?.type === TOKENS.NEWLINE) this.position++;
            }
            if (this.__peek()?.type === TOKENS.DEDENT) this.position++;
            return statements;
        }
        // One-line block: everything up to the end of the line belongs to it
        const statements = [this.__parseStatement()];
        while (this.__peek()?.value === ";") {
            this.position++;
            if (this.__peek()?.type === TOKENS.NEWLINE) break;
            statements.push(this.__parseStatement());
        }
        if (this.__peek()?.type === TOKENS.NEWLINE) this.position++;
        return statements;
    }

    __parseAssignmentTarget() {
        const first = this.__parseTargetAtom();
        if (!first) return null;
        if (this.__peek()?.type !== TOKENS.COMMA) return first;
        const items = [first];
        while (this.__peek()?.type === TOKENS.COMMA) {
            this.position++;
            const item = this.__parseTargetAtom();
            if (!item) break;
            items.push(item);
        }
        return { type: "TupleTarget", items };
    }

    __parseTargetAtom() {
        const token = this.__peek();
        if (token?.type === TOKENS.LEFT_PAREN) {
            this.position++;
            const items = [];
            while (this.__peek()?.type !== TOKENS.RIGHT_PAREN) {
                const item = this.__parseTargetAtom();
                if (!item) throw new SyntaxError("Invalid tuple target");
                items.push(item);
                if (this.__peek()?.type !== TOKENS.COMMA) break;
                this.position++;
            }
            this.__consume(TOKENS.RIGHT_PAREN);
            return { type: "TupleTarget", items };
        }
        if (token?.type === TOKENS.IDENTIFIER) {
            this.position++;
            let target = { type: "Identifier", name: token.value };
            while (this.__peek()?.type === TOKENS.DOT || this.__peek()?.type === TOKENS.LEFT_BRACKET) {
                if (this.__peek().type === TOKENS.DOT) {
                    this.position++;
                    target = { type: "Attribute", object: target, name: this.__consume(TOKENS.IDENTIFIER).value };
                } else {
                    this.position++;
                    const index = this.__parseExpression();
                    this.__consume(TOKENS.RIGHT_BRACKET);
                    target = { type: "Subscript", object: target, index };
                }
            }
            return target;
        }
        return null;
    }

    __parseExpression(allowTuple = false, stopAtFilter = false) {
        if (this.__peek()?.value === "lambda") {
            this.position++;
            const params = [], defaults = [];
            let vararg = null, kwarg = null;
            while (this.__peek()?.type !== TOKENS.COLON) {
                const star = this.__peek().type === TOKENS.OPERATOR ? this.__consume().value : null;
                const name = this.__consume(TOKENS.IDENTIFIER).value;
                if (star === "*") vararg = name;
                else if (star === "**") kwarg = name;
                else {
                    params.push(name);
                    if (this.__peek()?.value === "=") {
                        this.position++;
                        defaults.push({ param: name, value: this.__parseExpression() });
                    }
                }
                if (this.__peek()?.type !== TOKENS.COMMA) break;
                this.position++;
            }
            this.__consume(TOKENS.COLON);
            const body = [{ type: "Return", value: this.__parseExpression() }];
            return { type: "Lambda", params, defaults, vararg, kwarg, body };
        }
        let left = this.__parseOr();
        if (!stopAtFilter && this.__peek()?.value === "if") {
            this.position++;
            const condition = this.__parseOr();
            if (this.__peek()?.value !== "else") {
                throw new SyntaxError("Expected 'else' in conditional expression");
            }
            this.position++;
            const otherwise = this.__parseExpression();
            left = {
                type: "Conditional",
                condition,
                consequent: left,
                alternative: otherwise
            };
        }
        if (allowTuple && this.__peek()?.type === TOKENS.COMMA) {
            const items = [left];
            while (this.__peek()?.type === TOKENS.COMMA) {
                this.position++;
                items.push(this.__parseOr());
            }
            return { type: "Tuple", items };
        }
        return left;
    }

    __parseClauses() {
        const clauses = [];
        while (this.__peek()?.value === "for") {
            this.position++;
            const target = this.__parseAssignmentTarget();
            if (this.__peek()?.value !== "in") throw new SyntaxError("Expected 'in' in comprehension");
            this.position++;
            const source = this.__parseExpression(false, true);
            const conditions = [];
            while (this.__peek()?.value === "if") {
                this.position++;
                conditions.push(this.__parseOr());
            }
            clauses.push({ target, source, conditions });
        }
        return clauses;
    }

    __parseOr() {
        let left = this.__parseAnd();
        while (this.__peek()?.value === "or") {
            this.position++;
            left = { type: "Logical", operator: "or", left, right: this.__parseAnd() };
        }
        return left;
    }

    __parseAnd() {
        let left = this.__parseNot();
        while (this.__peek()?.value === "and") {
            this.position++;
            left = { type: "Logical", operator: "and", left, right: this.__parseNot() };
        }
        return left;
    }

    __parseNot() {
        if (this.__peek()?.value === "not") {
            this.position++;
            return { type: "Unary", operator: "not", argument: this.__parseNot() };
        }
        return this.__parseComparison();
    }

    __parseComparison() {
        let left = this.__parseAdditive();
        const comparisons = [];
        const isNot = () =>
            this.__peek()?.value === "is" &&
            this.tokens[this.position + 1]?.value === "not";
        const notIn = () =>
            this.__peek()?.value === "not" &&
            this.tokens[this.position + 1]?.value === "in";
        while (
            (
                this.__peek()?.type === TOKENS.OPERATOR ||
                this.__peek()?.type === TOKENS.KEYWORD
            ) &&
            (
                ["==", "!=", "<", "<=", ">", ">=", "in", "is"].includes(this.__peek().value) ||
                isNot() ||
                notIn()
            )
        ) {
            let operator = this.__consume().value;
            if (operator === "is" && this.__peek()?.value === "not") {
                this.position++;
                operator = "is not";
            } else if (operator === "not" && this.__peek()?.value === "in") {
                this.position++;
                operator = "not in";
            }
            comparisons.push({ operator, right: this.__parseAdditive() });
        }
        if (comparisons.length === 0) return left;
        if (comparisons.length === 1) {
            return {
                type: "Compare",
                operator: comparisons[0].operator,
                left,
                right: comparisons[0].right
            };
        }
        return { type: "ChainedCompare", left, comparisons };
    }

    __parseAdditive() {
        let left = this.__parseMultiplicative();
        while (this.__peek()?.type === TOKENS.OPERATOR && ["+", "-"].includes(this.__peek().value)) {
            const operator = this.__consume().value;
            left = { type: "Binary", operator, left, right: this.__parseMultiplicative() };
        }
        return left;
    }

    __parseMultiplicative() {
        let left = this.__parseUnary();
        while (this.__peek()?.type === TOKENS.OPERATOR && ["*", "/", "//", "%"].includes(this.__peek().value)) {
            const operator = this.__consume().value;
            left = { type: "Binary", operator, left, right: this.__parseUnary() };
        }
        return left;
    }

    __parseUnary() {
        if (this.__peek()?.type === TOKENS.OPERATOR && ["+", "-"].includes(this.__peek().value)) {
            const operator = this.__consume().value;
            return { type: "Unary", operator, argument: this.__parseUnary() };
        }
        return this.__parsePower();
    }

    __parsePower() {
        let left = this.__parsePrimary();
        if (this.__peek()?.type === TOKENS.OPERATOR && this.__peek().value === "**") {
            this.position++;
            left = { type: "Binary", operator: "**", left, right: this.__parseUnary() };
        }
        return left;
    }

    __parsePrimary() {
        let node;
        const token = this.__peek();
        if (!token) throw new SyntaxError("Unexpected end of expression");
        if (token.type === TOKENS.NUMBER) {
            this.position++;
            node = /j$/i.test(token.value)
                ? { type: "Value", value: new Complex(0, Number(token.value.slice(0, -1))) }
                : { type: "Number", value: Number(token.value), float: /[.eE]/.test(token.value) };
        } else if (token.type === TOKENS.STRING) {
            this.position++;
            node = token.prefix === "f"
                ? { type: "FString", value: token.value.slice(1) }
                : token.prefix === "b"
                    ? { type: "Bytes", value: token.value.slice(1) }
                    : { type: "String", value: this.__decodeString(token.value) };
            while (this.__peek()?.type === TOKENS.STRING) {
                node = { type: "Binary", operator: "+", left: node, right: this.__parsePrimary() };
            }
        } else if (token.type === TOKENS.KEYWORD && ["True", "False", "None"].includes(token.value)) {
            this.position++;
            node = { type: "Constant", value: token.value === "True" ? true : token.value === "False" ? false : null };
        } else if (token.type === TOKENS.IDENTIFIER) {
            this.position++;
            node = { type: "Identifier", name: token.value };
        } else if (token.type === TOKENS.LEFT_PAREN) {
            this.position++;
            if (this.__peek()?.type === TOKENS.RIGHT_PAREN) {
                this.position++;
                node = { type: "Tuple", items: [] };
            } else {
                const items = [this.__parseExpression()];
                if (this.__peek()?.value === "for") {
                    node = { type: "Comprehension", kind: "generator", element: items[0], clauses: this.__parseClauses() };
                    this.__consume(TOKENS.RIGHT_PAREN);
                } else if (this.__peek()?.type === TOKENS.COMMA) {
                    while (this.__peek()?.type === TOKENS.COMMA) {
                        this.position++;
                        if (this.__peek()?.type === TOKENS.RIGHT_PAREN) break;
                        items.push(this.__parseExpression());
                    }
                    node = { type: "Tuple", items };
                    this.__consume(TOKENS.RIGHT_PAREN);
                } else {
                    node = items[0];
                    this.__consume(TOKENS.RIGHT_PAREN);
                }
            }
        } else if (token.type === TOKENS.LEFT_BRACKET) {
            this.position++;
            const items = [];
            while (this.__peek()?.type !== TOKENS.RIGHT_BRACKET) {
                items.push(this.__parseExpression());
                if (items.length === 1 && this.__peek()?.value === "for") {
                    node = { type: "Comprehension", kind: "list", element: items[0], clauses: this.__parseClauses() };
                    break;
                }
                if (this.__peek()?.type !== TOKENS.COMMA) break;
                this.position++;
            }
            this.__consume(TOKENS.RIGHT_BRACKET);
            node = node || { type: "List", items };
        } else if (token.type === TOKENS.LEFT_BRACE) {
            this.position++;
            const entries = [];
            while (this.__peek()?.type !== TOKENS.RIGHT_BRACE) {
                const key = this.__parseExpression();
                if (this.__peek()?.type === TOKENS.COLON) {
                    this.position++;
                    entries.push([key, this.__parseExpression()]);
                } else entries.push([key, null]);
                if (entries.length === 1 && this.__peek()?.value === "for") {
                    const [first, value] = entries[0];
                    node = { type: "Comprehension", kind: value ? "dict" : "set", element: first, value, clauses: this.__parseClauses() };
                    break;
                }
                if (this.__peek()?.type !== TOKENS.COMMA) break;
                this.position++;
            }
            this.__consume(TOKENS.RIGHT_BRACE);
            node = node || (entries[0]?.[1] === null ? { type: "Set", items: entries.map(e => e[0]) } : { type: "Dict", entries });
        } else throw new SyntaxError(`Expected expression but found ${JSON.stringify(token.value)}`);

        while (this.__peek()) {
            if (this.__peek().type === TOKENS.LEFT_PAREN) {
                this.position++;
                const args = [];
                const named = {};
                while (this.__peek()?.type !== TOKENS.RIGHT_PAREN) {
                    const star = this.__peek()?.value;
                    if (this.__peek()?.type === TOKENS.OPERATOR && (star === "*" || star === "**")) {
                        this.position++;
                        args.push({ type: star === "*" ? "Starred" : "DoubleStarred", value: this.__parseExpression() });
                    } else if (this.__peek()?.type === TOKENS.IDENTIFIER && this.tokens[this.position + 1]?.value === "=") {
                        const name = this.__consume(TOKENS.IDENTIFIER).value;
                        this.position++;
                        named[name] = this.__parseExpression();
                    } else {
                        const element = this.__parseExpression();
                        args.push(this.__peek()?.value === "for"
                            ? { type: "Comprehension", kind: "generator", element, clauses: this.__parseClauses() }
                            : element);
                    }
                    if (this.__peek()?.type !== TOKENS.COMMA) break;
                    this.position++;
                }
                this.__consume(TOKENS.RIGHT_PAREN);
                node = { type: "Call", callee: node, args, named };
            } else if (this.__peek().type === TOKENS.LEFT_BRACKET) {
                this.position++;
                const start = this.__peek()?.type === TOKENS.COLON ? null : this.__parseExpression();
                let isSlice = false;
                let end = null, step = null;
                if (this.__peek()?.type === TOKENS.COLON) {
                    isSlice = true;
                    this.position++;
                    end = this.__peek()?.type === TOKENS.COLON || this.__peek()?.type === TOKENS.RIGHT_BRACKET ? null : this.__parseExpression();
                    if (this.__peek()?.type === TOKENS.COLON) {
                        this.position++;
                        step = this.__peek()?.type === TOKENS.RIGHT_BRACKET ? null : this.__parseExpression();
                    }
                }
                this.__consume(TOKENS.RIGHT_BRACKET);
                node = { type: "Subscript", object: node, index: start, end, step, slice: isSlice };
            } else if (this.__peek().type === TOKENS.DOT) {
                this.position++;
                node = { type: "Attribute", object: node, name: this.__consume(TOKENS.IDENTIFIER).value };
            } else break;
        }
        return node;
    }

    __decodeString(raw) {
        const quote = raw[0];
        const triple = raw.slice(0, 3) === quote.repeat(3);
        let body = raw.slice(triple ? 3 : 1, triple ? -3 : -1);
        body = body.replace(/\\(['"\\nrt])/g, (_, c) => ({ "'": "'", '"': '"', "\\": "\\", n: "\n", r: "\r", t: "\t" }[c]));
        return body;
    }

    __skipNewlines() {
        while (this.__peek()?.type === TOKENS.NEWLINE) this.position++;
    }

    __peek() { return this.tokens[this.position]; }
    __consume(type) {
        const token = this.__peek();
        if (!token || (type && token.type !== type)) throw new SyntaxError(`Expected ${type || "token"} but found ${token?.value}`);
        this.position++;
        return token;
    }
}

class Complex {
    constructor(real = 0, imag = 0) { this.real = real; this.imag = imag; }
    toString() { return this.imag === 0 ? `${this.real}+0j` : `${this.real}${this.imag >= 0 ? "+" : ""}${this.imag}j`; }
}

class Float {
    constructor(value) { this.value = Number(value); }
    valueOf() { return this.value; }
    toString() {
        if (Number.isInteger(this.value)) return `${this.value}.0`;
        return String(this.value);
    }
}

class Tuple {
    constructor(values) { this.values = values; this.length = values.length; }
    get(index) { if (index < 0) index += this.length; return this.values[index]; }
    *[Symbol.iterator]() { yield* this.values; }
    toString() { return `(${this.values.map(pythonString).join(", ")}${this.values.length === 1 ? "," : ""})`; }
}

class Range {
    constructor(start, stop, step = 1) {
        if (stop === undefined) { stop = start; start = 0; }
        this.start = start; this.stop = stop; this.step = step;
    }
    *[Symbol.iterator]() {
        if (this.step > 0) for (let i = this.start; i < this.stop; i += this.step) yield i;
        else for (let i = this.start; i > this.stop; i += this.step) yield i;
    }
    toString() { return `range(${this.start}, ${this.stop}${this.step === 1 ? "" : ", " + this.step})`; }
}

class FrozenSet {
    constructor(values) { this.values = new Set(values); }
    [Symbol.iterator]() { return this.values[Symbol.iterator](); }
    get size() { return this.values.size; }
    toString() { return `frozenset({${[...this.values].map(pythonString).join(", ")}})`; }
}

class MemoryView {
    constructor(data) { this.data = data instanceof Uint8Array ? data : Uint8Array.from(data); }
    tolist() { return [...this.data]; }
    hex() { return [...this.data].map(x => x.toString(16).padStart(2, "0")).join(""); }
}

class Slice { constructor(start, stop, step) { this.start = start; this.stop = stop; this.step = step; } }
class Descriptor {
    constructor(kind, value, setter = null, deleter = null) {
        this.kind = kind;
        this.value = value;
        this.setter = setter;
        this.deleter = deleter;
    }
}

class PyFunction {
    constructor(name, params, defaults, vararg, kwarg, body, closure, decorators = []) {
        this.name = name;
        this.params = params;
        this.defaults = defaults;
        this.vararg = vararg;
        this.kwarg = kwarg;
        this.body = body;
        this.closure = closure;
        this.decorators = decorators;
    }
}

class BoundMethod {
    constructor(functionObject, instance, owner) {
        this.functionObject = functionObject;
        this.instance = instance;
        this.owner = owner;
    }
}

// A Python generator is backed by a native JS generator, so execution really
// pauses at each yield and later resumes from the same point.
class PyGenerator {
    constructor(interpreter, functionObject, environment) {
        this.interpreter = interpreter;
        this.context = {
            environment,
            currentClass: interpreter.currentClass,
            currentSelf: interpreter.currentSelf,
            activeException: null
        };
        this.frame = interpreter.__generatorBody(functionObject);
        this.running = false;
        this.done = false;
    }
    [Symbol.iterator]() { return this; }
    next(sent) {
        const result = this.__resume(() => this.frame.next(sent ?? null));
        this.started = true;
        return result;
    }
    send(value) {
        if (!this.started && value !== null) {
            throw new PythonException("TypeError", "can't send non-None value to a just-started generator");
        }
        const result = this.next(value);
        if (result.done) throw new PythonException("StopIteration", result.value ?? "");
        return result.value;
    }
    close() {
        this.__resume(() => {
            if (!this.frame.return().done) throw new PythonException("RuntimeError", "generator ignored GeneratorExit");
            return { done: true };
        });
        return null;
    }
    __resume(step) {
        if (this.done) return { done: true };
        if (this.running) throw new PythonException("ValueError", "generator already executing");
        const interpreter = this.interpreter;
        const swap = (from) => {
            const previous = {};
            for (const key of Object.keys(this.context)) {
                previous[key] = interpreter[key];
                interpreter[key] = from[key];
            }
            return previous;
        };
        const caller = swap(this.context);
        this.running = true;
        try {
            const result = step();
            this.done = Boolean(result.done);
            return { done: Boolean(result.done), value: result.value };
        } catch (error) {
            this.done = true;
            if (interpreter.__normalizeException(error).name === "StopIteration") {
                throw new PythonException("RuntimeError", "generator raised StopIteration");
            }
            throw error;
        } finally {
            this.running = false;
            this.context = swap(caller);
        }
    }
}

// True if this function's own body yields (nested def/class bodies don't count).
function containsYield(node) {
    if (Array.isArray(node)) return node.some(containsYield);
    if (!node || typeof node !== "object") return false;
    if (node.type === "Yield") return true;
    if (node.type === "FunctionDef" || node.type === "ClassDef") return false;
    return Object.values(node).some(containsYield);
}

const COMPOUND = new Set(["If", "While", "For", "Try", "With"]);

let objectClass = null;

class PyClass {
    constructor(name, bases, namespace, metaclass = null) {
        this.name = name;
        this.bases = bases;
        this.namespace = namespace;
        this.metaclass = metaclass;
        this.mro = this.__buildMro();
        this.__dict__ = namespace;
        this.__name__ = name;
        this.__mro__ = this.mro;
    }

    __buildMro() {
        const result = [this];
        for (const base of this.bases) {
            for (const item of base.mro || [base]) {
                if (!result.includes(item)) result.push(item);
            }
        }
        if (!this.bases.length && this.name !== "object") result.push(objectClass);
        return result;
    }

    lookup(name) {
        for (const cls of this.mro) {
            if (cls.namespace?.has(name)) return cls.namespace.get(name);
        }
        return undefined;
    }
}

objectClass = new PyClass("object", [], new Map());
objectClass.builtin = true;

class PyInstance {
    constructor(cls, interpreter = null) {
        this.cls = cls;
        this.interpreter = interpreter;
        this.__dict__ = new Map();
        this.__class__ = cls;
    }
    toString() { return `<${this.cls.name} object>`; }
    [Symbol.iterator]() {
        if (!this.interpreter) return [][Symbol.iterator]();
        const method = this.interpreter.__getAttribute(this, "__iter__");
        if (method instanceof BoundMethod) {
            const iterator = this.interpreter.__callBoundMethod(method, [], {});
            if (iterator === this) {
                return {
                    next: () => {
                        try {
                            return { done: false, value: this.next() };
                        } catch (error) {
                            if (
                                error?.name === "StopIteration" ||
                                String(error?.message).includes("StopIteration")
                            ) return { done: true };
                            throw error;
                        }
                    }
                };
            }
            return iterator?.[Symbol.iterator]?.() || iterator;
        }
        return [][Symbol.iterator]();
    }
    next() {
        if (!this.interpreter) throw new Error("StopIteration");
        const method = this.interpreter.__getAttribute(this, "__next__");
        if (method instanceof BoundMethod) {
            return this.interpreter.__callBoundMethod(method, [], {});
        }
        throw new Error("StopIteration");
    }
}

const EXCEPTIONS = {};
for (const [base, names] of [
    [null, "BaseException"],
    ["BaseException", "Exception GeneratorExit KeyboardInterrupt SystemExit"],
    ["Exception", "ArithmeticError AssertionError AttributeError BufferError EOFError ImportError LookupError MemoryError NameError OSError ReferenceError RuntimeError StopAsyncIteration StopIteration SyntaxError SystemError TypeError ValueError Warning"],
    ["ArithmeticError", "FloatingPointError OverflowError ZeroDivisionError"],
    ["ImportError", "ModuleNotFoundError"],
    ["LookupError", "IndexError KeyError"],
    ["NameError", "UnboundLocalError"],
    ["OSError", "BlockingIOError ChildProcessError ConnectionError FileExistsError FileNotFoundError InterruptedError IsADirectoryError NotADirectoryError PermissionError ProcessLookupError TimeoutError"],
    ["ConnectionError", "BrokenPipeError ConnectionAbortedError ConnectionRefusedError ConnectionResetError"],
    ["RuntimeError", "NotImplementedError RecursionError"],
    ["SyntaxError", "IndentationError"],
    ["IndentationError", "TabError"],
    ["ValueError", "UnicodeError"],
    ["UnicodeError", "UnicodeDecodeError UnicodeEncodeError UnicodeTranslateError"],
    ["Warning", "BytesWarning DeprecationWarning EncodingWarning FutureWarning ImportWarning PendingDeprecationWarning ResourceWarning RuntimeWarning SyntaxWarning UnicodeWarning UserWarning"]
]) {
    for (const name of names.split(" ")) {
        EXCEPTIONS[name] = new PyClass(name, base ? [EXCEPTIONS[base]] : [], new Map());
        EXCEPTIONS[name].builtin = true;
    }
}
EXCEPTIONS.EnvironmentError = EXCEPTIONS.IOError = EXCEPTIONS.OSError;

class PythonException extends PyInstance {
    constructor(type, message = "") {
        super(typeof type === "string" ? EXCEPTIONS[type] ?? EXCEPTIONS.Exception : type, activeInterpreter);
        this.args = new Tuple(message === "" ? [] : [message]);
    }
    get name() { return this.cls.name; }
    get message() {
        if (this.args.length > 1) return pythonString(this.args);
        return this.args.length ? String(this.args.values[0]) : "";
    }
    toString() { return this.message ? `${this.name}: ${this.message}` : this.name; }
}

class SuperObject {
    constructor(startClass, instance) {
        this.startClass = startClass;
        this.instance = instance;
    }

    lookup(name) {
        const mro = this.instance?.cls?.mro ?? this.startClass.mro;
        const start = mro.indexOf(this.startClass);
        for (let i = start + 1; i < mro.length; i++) {
            const value = mro[i].namespace?.get(name);
            if (value !== undefined) return value;
        }
        return undefined;
    }
}

let activeInterpreter = null;

// A scope holds its own names and looks outward for everything else.
class Scope extends Map {
    constructor(parent = null, isClass = false) { super(); this.parent = parent; this.isClass = isClass; }
    has(name) {
        const target = this.redirect?.get(name);
        if (target) return target.has(name);
        return super.has(name) || Boolean(this.parent?.has(name));
    }
    get(name) {
        const target = this.redirect?.get(name);
        if (target) return target.get(name);
        return super.has(name) ? super.get(name) : this.parent?.get(name);
    }
    set(name, value) {
        const target = this.redirect?.get(name);
        if (target) target.set(name, value);
        else super.set(name, value);
        return this;
    }
    moduleScope() { return this.isModule || !this.parent ? this : this.parent.moduleScope(); }
}

function special(value, name) {
    if (!(value instanceof PyInstance) || !(value.cls.lookup(name) instanceof PyFunction)) return undefined;
    return activeInterpreter.__call(activeInterpreter.__getAttribute(value, name), []);
}

function pyStr(value) {
    if (typeof value === "string") return value;
    return special(value, "__str__") ?? (value instanceof PythonException ? value.message : pythonString(value));
}

function quoteString(text) {
    const quote = text.includes("'") && !text.includes('"') ? '"' : "'";
    const body = text.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/\t/g, "\\t");
    return quote + body.split(quote).join("\\" + quote) + quote;
}

function formatValue(value, spec) {
    if (value instanceof PyInstance && value.cls.lookup("__format__") instanceof PyFunction) {
        return activeInterpreter.__call(activeInterpreter.__getAttribute(value, "__format__"), [spec]);
    }
    if (!spec) return pyStr(value);
    const match = spec.match(/^(?:(.)?([<>^=]))?([+\- ])?(#)?(0)?(\d+)?(,|_)?(?:\.(\d+))?([bdoxXeEfFgs%])?$/);
    if (!match) throw new PythonException("ValueError", "Invalid format specifier");
    let [, fill, align, sign, alternate, zero, width, group, precision, type] = match;
    const numeric = typeof value === "number" || value instanceof Float;
    let text, prefix = "";
    if (numeric) {
        let number = Number(value);
        const negative = number < 0 || Object.is(number, -0);
        number = Math.abs(number);
        const digits = precision === undefined ? 6 : Number(precision);
        if (type === "f" || type === "F") text = number.toFixed(digits);
        else if (type === "%") text = (number * 100).toFixed(digits) + "%";
        else if (type === "e" || type === "E") text = number.toExponential(digits).replace(/e([+-])(\d)$/, "e$10$2");
        else if ("boxX".includes(type || "-")) {
            text = number.toString({ b: 2, o: 8, x: 16, X: 16 }[type]);
            if (alternate) prefix = "0" + type;
        } else if (precision !== undefined) text = String(Number(number.toPrecision(digits || 1)));
        else text = value instanceof Float ? new Float(number).toString() : String(number);
        if (type === "X" || type === "E") text = text.toUpperCase();
        if (group) {
            const [whole, ...rest] = text.split(".");
            text = [whole.replace(/\B(?=(\d{3})+(?!\d))/g, group), ...rest].join(".");
        }
        prefix = (negative ? "-" : sign === "+" || sign === " " ? sign : "") + prefix;
        if (zero && !align) { fill = "0"; align = "="; }
    } else {
        text = pyStr(value);
        if (precision !== undefined) text = text.slice(0, Number(precision));
    }
    fill = fill || " ";
    align = align || (numeric ? ">" : "<");
    const padding = Math.max(0, Number(width || 0) - prefix.length - text.length);
    if (align === "<") return prefix + text + fill.repeat(padding);
    if (align === "=") return prefix + fill.repeat(padding) + text;
    if (align === "^") return fill.repeat(Math.floor(padding / 2)) + prefix + text + fill.repeat(Math.ceil(padding / 2));
    return fill.repeat(padding) + prefix + text;
}

// Splits "{expr!r:spec}" fields, respecting brackets, quotes and {{ }}.
function formatFString(body, evaluate) {
    let output = "";
    for (let i = 0; i < body.length; i++) {
        const char = body[i];
        if ((char === "{" || char === "}") && body[i + 1] === char) { output += char; i++; continue; }
        if (char !== "{") { output += char; continue; }
        let depth = 0, quote = null, colon = -1, end = i + 1;
        for (; end < body.length; end++) {
            const c = body[end];
            if (quote) { if (c === quote) quote = null; }
            else if (c === '"' || c === "'") quote = c;
            else if ("([{".includes(c)) depth++;
            else if (c === "}" && depth === 0) break;
            else if (")]}".includes(c)) depth--;
            else if (c === ":" && depth === 0 && colon < 0) colon = end;
        }
        let code = body.slice(i + 1, colon < 0 ? end : colon);
        const spec = colon < 0 ? "" : formatFString(body.slice(colon + 1, end), evaluate);
        const conversion = code.match(/!([sra])$/)?.[1];
        if (conversion) code = code.slice(0, -2);
        let value = evaluate(code.trim());
        if (conversion === "s") value = pyStr(value);
        else if (conversion) value = BUILTINS.repr(value);
        output += formatValue(value, spec);
        i = end;
    }
    return output;
}

function equals(a, b) {
    if (a === b) return true;
    if (a instanceof Complex || b instanceof Complex) {
        const x = a instanceof Complex ? a : new Complex(Number(a)), y = b instanceof Complex ? b : new Complex(Number(b));
        return x.real === y.real && x.imag === y.imag;
    }
    if (a instanceof Float || b instanceof Float) return Number(a) === Number(b);
    if ((a instanceof Set || a instanceof FrozenSet) && (b instanceof Set || b instanceof FrozenSet)) {
        return a.size === b.size && [...a].every(x => [...b].some(y => equals(x, y)));
    }
    if (a instanceof Map && b instanceof Map) return a.size === b.size && [...a].every(([k, v]) => b.has(k) && equals(v, b.get(k)));
    if (a instanceof Uint8Array && b instanceof Uint8Array) return a.length === b.length && a.every((x, i) => x === b[i]);
    if (a instanceof PyInstance && a.cls.lookup("__eq__") instanceof PyFunction) {
        return truthy(activeInterpreter.__call(activeInterpreter.__getAttribute(a, "__eq__"), [b]));
    }
    if ((a instanceof Tuple && b instanceof Tuple) || (Array.isArray(a) && Array.isArray(b))) {
        const x = [...a], y = [...b];
        return x.length === y.length && x.every((item, i) => equals(item, y[i]));
    }
    return false;
}

function compareValues(a, b) {
    if (a instanceof PyInstance) {
        if (activeInterpreter.__compare("<", a, b)) return -1;
        return activeInterpreter.__compare("<", b, a) ? 1 : 0;
    }
    if (a instanceof Tuple || Array.isArray(a)) {
        const x = [...a], y = [...b];
        for (let i = 0; i < Math.min(x.length, y.length); i++) {
            const order = compareValues(x[i], y[i]);
            if (order) return order;
        }
        return x.length - y.length;
    }
    return a < b ? -1 : a > b ? 1 : 0;
}

function extreme(args, direction) {
    const last = args[args.length - 1];
    const named = args.length && Object.prototype.toString.call(last) === "[object Object]" ? args.pop() : {};
    const values = args.length === 1 ? [...iterable(args[0])] : args;
    if (!values.length) throw new PythonException("ValueError", "arg is an empty sequence");
    const key = value => named.key ? activeInterpreter.__call(named.key, [value]) : value;
    return values.reduce((best, item) => compareValues(key(item), key(best)) * direction > 0 ? item : best);
}

function pythonString(value) {
    if (value === null) return "None";
    if (value === true) return "True";
    if (value === false) return "False";
    if (typeof value === "string") return quoteString(value);
    if (value instanceof PyInstance && !(value instanceof PythonException && !(value.cls.lookup("__repr__") instanceof PyFunction))) return special(value, "__repr__") ?? value.toString();
    if (value instanceof PyClass) return `<class '${value.builtin ? "" : "__main__."}${value.name}'>`;
    if (value instanceof PythonException && !(value.cls.lookup("__repr__") instanceof PyFunction)) {
        return `${value.name}(${value.args.values.map(pythonString).join(", ")})`;
    }
    if (value instanceof Float) return value.toString();
    if (value instanceof Map) return `{${[...value].map(([k, v]) => `${pythonString(k)}: ${pythonString(v)}`).join(", ")}}`;
    if (value instanceof Set) return `{${[...value].map(pythonString).join(", ")}}`;
    if (value instanceof FrozenSet) return value.toString();
    if (value instanceof Tuple) return value.toString();
    if (Array.isArray(value)) return `[${value.map(pythonString).join(", ")}]`;
    if (value?.toString) return value.toString();
    return String(value);
}

function iterable(value) {
    if (value == null) throw new TypeError("object is not iterable");
    if (value instanceof Map) return value.keys();
    if (typeof value === "string" || Array.isArray(value) || value instanceof Set || value instanceof FrozenSet || value instanceof Range || value?.[Symbol.iterator]) return value;
    throw new TypeError("object is not iterable");
}

function truthy(value) {
    if (value == null) return false;
    if (typeof value === "boolean") return value;
    if (value instanceof PyInstance) {
        if (value.interpreter) {
            try {
                const boolMethod = value.interpreter.__getAttribute(value, "__bool__");
                if (boolMethod instanceof BoundMethod) {
                    return Boolean(value.interpreter.__callBoundMethod(boolMethod, [], {}));
                }
            } catch (_) {}
            try {
                const lenMethod = value.interpreter.__getAttribute(value, "__len__");
                if (lenMethod instanceof BoundMethod) {
                    return value.interpreter.__callBoundMethod(lenMethod, [], {}) !== 0;
                }
            } catch (_) {}
        }
        return true;
    }
    if (typeof value === "number") return value !== 0;
    if (value instanceof Float) return value.value !== 0;
    if (value instanceof Complex) return value.real !== 0 || value.imag !== 0;
    if (typeof value === "string" || Array.isArray(value) || value instanceof Tuple || value instanceof Uint8Array) return value.length !== 0;
    if (value instanceof Range) return [...value].length !== 0;
    if (value instanceof Map || value instanceof Set || value instanceof FrozenSet) return value.size !== 0;
    return true;
}

function makeIterator(generator) {
    return { [Symbol.iterator]: () => generator() };
}

class Interpreter {
    constructor() {
        this.environment = new Scope();
        this.environment.isModule = true;
        this.modules = new Map();
        this.path = [process.cwd()];
        this.argv = [""];
        this.currentFunction = null;
        activeInterpreter = this;
        this.currentClass = null;
        this.currentSelf = null;
        this.activeException = null;
        installBuiltins(this.environment);
        this.environment.set("__name__", "__main__");
    }

    run(source) {
        activeInterpreter = this;
        const ast = new Parser(new Lexer(source).tokens).parseProgram();
        let result = null;
        for (const statement of ast.statements) result = this.__execute(statement);
        return result;
    }

    __execute(statement) {
        if (statement.type === "ExpressionStatement") return this.__evaluate(statement.expression);
        if (statement.type === "Pass") return null;
        if (statement.type === "Import") {
            for (const { name, alias } of statement.names) {
                const { top, leaf, topName, leafName } = this.__importModule(name);
                this.environment.set(alias ?? (name.url ? leafName : topName), alias || name.url ? leaf : top);
            }
            return null;
        }
        if (statement.type === "ImportFrom") return this.__importFrom(statement);
        if (statement.type === "Declare") {
            const scope = this.environment;
            for (const name of statement.names) {
                let target = scope.moduleScope();
                if (statement.kind === "nonlocal") {
                    target = scope.parent;
                    while (target && !Map.prototype.has.call(target, name)) target = target.parent;
                    if (!target) throw new PythonException("SyntaxError", `no binding for nonlocal '${name}' found`);
                }
                if (target !== scope) (scope.redirect ??= new Map()).set(name, target);
            }
            return null;
        }
        if (statement.type === "Assert") {
            if (!truthy(this.__evaluate(statement.test))) {
                throw new PythonException("AssertionError", statement.message ? pyStr(this.__evaluate(statement.message)) : "");
            }
            return null;
        }
        if (statement.type === "Return") {
            return {
                type: "Return",
                value: statement.value === null ? null : this.__evaluate(statement.value)
            };
        }
        if (statement.type === "Yield") throw new SyntaxError("'yield' outside function");
        if (COMPOUND.has(statement.type)) return this.__runSync(this.__compound(statement));
        if (statement.type === "Raise") {
            if (statement.value === null) {
                if (this.activeException) throw this.activeException;
                throw new Error("RuntimeError: No active exception to reraise");
            }
            const value = this.__evaluate(statement.value);
            throw this.__makeException(value);
        }
        if (statement.type === "FunctionDef") {
            this.environment.set(statement.name, this.__decorate(statement, this.__makeFunction(statement.name, statement)));
            return null;
        }
        if (statement.type === "ClassDef") {
            const bases = statement.bases.map(base => this.__evaluate(base));
            const metaclass = statement.metaclass ? this.__evaluate(statement.metaclass) : null;
            const scope = new Scope(this.environment, true);
            const saved = this.environment;
            this.environment = scope;
            try { this.__executeSuite(statement.body); }
            finally { this.environment = saved; }
            const namespace = new Map(scope);
            const cls = metaclass
                ? this.__callMetaclass(metaclass, statement.name, bases, namespace)
                : new PyClass(statement.name, bases, namespace, metaclass);
            for (const member of namespace.values()) {
                for (const fn of member instanceof Descriptor ? [member.value, member.setter] : [member]) {
                    if (fn instanceof PyFunction) fn.definingClass = cls;
                }
            }
            this.environment.set(statement.name, this.__decorate(statement, cls));
            return null;
        }
        if (statement.type === "Break") return { type: "Break" };
        if (statement.type === "Continue") return { type: "Continue" };
        if (statement.type === "Delete") { this.environment.delete(statement.name); return null; }
        if (statement.type === "AnnAssign") {
            if (statement.value !== null) this.__assign(statement.target, this.__evaluate(statement.value));
            return null;
        }
        if (statement.type === "Assign") {
            const value = this.__evaluate(statement.value);
            if (statement.operator !== "=") {
                const current = this.__lookupTarget(statement.target);
                const result = this.__binary(statement.operator.slice(0, -1), current, value);
                this.__assign(statement.target, result);
            } else if (statement.target.type === "ChainedTarget") {
                statement.target.items.forEach(target => this.__assign(target, value));
            } else this.__assign(statement.target, value);
            return value;
        }
        throw new SyntaxError(`Unknown statement ${statement.type}`);
    }

    // Compound statements are written once, as JS generators, because a yield
    // can sit anywhere inside them. Outside a generator they never pause.
    __runSync(frame) {
        const step = frame.next();
        if (!step.done) throw new SyntaxError("'yield' outside function");
        return step.value;
    }

    *__generatorBody(functionObject) {
        const result = yield* this.__suite(functionObject.body);
        return result?.type === "Return" ? result.value : null;
    }

    // Returns a control signal (Return/Break/Continue) or the last result.
    *__suite(statements) {
        let result = null;
        for (const statement of statements) {
            if (statement.type === "Yield") {
                const value = statement.value === null ? null : this.__evaluate(statement.value);
                if (statement.from) yield* this.__delegate(value);
                else yield value;
                result = null;
            } else if ((statement.type === "Assign" || statement.type === "AnnAssign") && statement.value?.type === "Yield") {
                const node = statement.value;
                const value = node.value === null ? null : this.__evaluate(node.value);
                const received = node.from ? yield* this.__delegate(value) : yield value;
                result = this.__execute({ ...statement, value: { type: "Value", value: received ?? null } });
            } else if (COMPOUND.has(statement.type)) {
                result = yield* this.__compound(statement);
            } else {
                result = this.__execute(statement);
            }
            if (this.__isControl(result)) return result;
        }
        return result;
    }

    *__delegate(value) {
        // yield* forwards send() and hands back the sub-generator's return value
        return (yield* iterable(value)) ?? null;
    }

    __isControl(result) {
        return result?.type === "Break" || result?.type === "Continue" || result?.type === "Return";
    }

    *__compound(statement) {
        if (statement.type === "If") {
            if (truthy(this.__evaluate(statement.condition))) return yield* this.__suite(statement.body);
            for (const alternative of statement.alternatives) {
                if (truthy(this.__evaluate(alternative.condition))) return yield* this.__suite(alternative.body);
            }
            return statement.otherwise ? yield* this.__suite(statement.otherwise) : null;
        }
        if (statement.type === "While") {
            while (truthy(this.__evaluate(statement.condition))) {
                const control = yield* this.__suite(statement.body);
                if (control?.type === "Break") return null;
                if (control?.type === "Return") return control;
            }
            return statement.otherwise ? yield* this.__suite(statement.otherwise) : null;
        }
        if (statement.type === "For") {
            for (const item of iterable(this.__evaluate(statement.iterable))) {
                this.__assign(statement.target, item);
                const control = yield* this.__suite(statement.body);
                if (control?.type === "Break") return null;
                if (control?.type === "Return") return control;
            }
            return statement.otherwise ? yield* this.__suite(statement.otherwise) : null;
        }
        if (statement.type === "Try") {
            let result = null;
            try {
                let caught = null;
                try {
                    result = yield* this.__suite(statement.body);
                } catch (error) {
                    caught = this.__normalizeException(error);
                    const handler = statement.handlers.find(entry =>
                        !entry.exceptionType ||
                        this.__exceptionMatches(caught, this.__evaluate(entry.exceptionType))
                    );
                    if (!handler) throw caught;
                    const saved = this.activeException;
                    this.activeException = caught;
                    if (handler.alias) this.environment.set(handler.alias, caught);
                    try {
                        result = yield* this.__suite(handler.body);
                    } finally {
                        this.activeException = saved;
                        if (handler.alias) this.environment.delete(handler.alias);
                    }
                }
                if (!caught && statement.otherwise && !this.__isControl(result)) {
                    result = yield* this.__suite(statement.otherwise);
                }
            } finally {
                // Runs after success, errors, return/break and close()
                if (statement.finalbody) {
                    const final = yield* this.__suite(statement.finalbody);
                    if (this.__isControl(final)) return final;
                }
            }
            return result;
        }
        // With
        const manager = this.__evaluate(statement.manager);
        const enter = this.__attribute(manager, "__enter__");
        const entered = enter instanceof BoundMethod ? this.__callBoundMethod(enter, [], {}) : enter();
        if (statement.target) this.__assign(statement.target, entered);
        const exit = this.__attribute(manager, "__exit__");
        const callExit = error => {
            const args = [error ? error.name : null, error, null];
            return exit instanceof BoundMethod ? this.__callBoundMethod(exit, args, {}) : exit(...args);
        };
        let failed = false;
        try {
            return yield* this.__suite(statement.body);
        } catch (caught) {
            failed = true;
            const error = this.__normalizeException(caught);
            if (!truthy(callExit(error))) throw error;
            return null;
        } finally {
            if (!failed) callExit(null);
        }
    }

    __executeSuite(statements) {
        return this.__runSync(this.__suite(statements));
    }

    __makeException(value) {
        if (value instanceof PythonException) return value;
        if (value instanceof PyClass && value.mro.includes(EXCEPTIONS.BaseException)) return this.__instantiate(value, []);
        return new PythonException("TypeError", "exceptions must derive from BaseException");
    }

    __normalizeException(error) {
        if (error instanceof PythonException) return error;
        const text = error?.message || String(error);
        const match = text.match(/^(\w+)(?:: ([\s\S]*))?$/);
        if (match && EXCEPTIONS[match[1]]) {
            const fallback = match[1] === "ZeroDivisionError" ? "division by zero" : "";
            return new PythonException(match[1], match[2] ?? fallback);
        }
        if (error instanceof ReferenceError) return new PythonException("NameError", text);
        if (error instanceof RangeError) return new PythonException("RecursionError", text);
        if (error instanceof TypeError) return new PythonException("TypeError", text);
        if (error instanceof SyntaxError) return new PythonException("SyntaxError", text);
        return new PythonException("Exception", text);
    }

    __exceptionMatches(exception, type) {
        if (type instanceof Tuple) return [...type].some(item => this.__exceptionMatches(exception, item));
        return exception.cls.mro.includes(type);
    }

    __importModule(spec, context = this.environment.moduleScope()) {
        if (spec === "random" || spec === "DOM") {
            if (!this.modules.has(spec)) {
                const module = new PyModule(spec, new Scope());
                for (const [k, v] of Object.entries(NATIVE_MODULES[spec](this))) module.scope.set(k, v);
                this.modules.set(spec, module);
            }
            const module = this.modules.get(spec);
            return { top: module, leaf: module, topName: spec, leafName: spec };
        }
        if (spec.url) {
            const url = new URL(spec.url, context.url).href;
            const name = stemOf(url);
            if (sources.get(url) == null) throw notFound(url);
            const module = isPython(url) ? this.__loadFile(name, url, folderOf(url), false) : this.__loadScript(url);
            return { top: module, leaf: module, topName: name, leafName: name };
        }
        const { parts, extension } = splitName(spec);
        if (extension) {
            const found = candidates(parts, extension, context).find(url => sources.get(url) != null);
            if (!found) throw notFound(spec);
            const module = this.__loadScript(found);
            const name = parts[parts.length - 1];
            return { top: module, leaf: module, topName: name, leafName: name };
        }
        let top = null, parent = null;
        for (let i = 1; i <= parts.length; i++) {
            const dotted = parts.slice(0, i).join(".");
            const found = candidates(parts.slice(0, i), null, context).find(url => sources.get(url) != null);
            let module;
            if (found) module = this.__loadFile(dotted, found, context.home, found.endsWith("/__init__.py"));
            else if (i < parts.length) module = this.__folder(dotted, context);
            else throw notFound(spec);
            parent?.scope.set(parts[i - 1], module);
            top ??= module;
            parent = module;
        }
        return { top, leaf: parent, topName: parts[0], leafName: parts[parts.length - 1] };
    }

    // A folder without __init__.py (a namespace package)
    __folder(name, context) {
        const key = `folder:${context.home}${name}`;
        if (!this.modules.has(key)) this.modules.set(key, new PyModule(name, new Scope(), true));
        return this.modules.get(key);
    }

    __loadFile(name, url, home, isPackage) {
        if (this.modules.has(url)) return this.modules.get(url);
        const scope = new Scope();
        Object.assign(scope, { isModule: true, url, home });
        installBuiltins(scope);
        for (const global of ["window", "document", "console", "alert"]) scope.set(global, this.environment.moduleScope().get(global));
        scope.set("__name__", name);
        scope.set("__file__", url);
        const module = new PyModule(name, scope, isPackage);
        this.modules.set(url, module); // registered first so circular imports work
        const saved = [this.environment, this.currentClass, this.currentSelf, this.currentFunction];
        this.environment = scope;
        this.currentClass = this.currentSelf = this.currentFunction = null;
        try {
            this.__executeSuite(new Parser(new Lexer(sources.get(url)).tokens).parseProgram().statements);
        } catch (error) {
            this.modules.delete(url);
            throw error;
        } finally {
            [this.environment, this.currentClass, this.currentSelf, this.currentFunction] = saved;
        }
        return module;
    }

    __loadScript(url) {
        if (!this.modules.has(url)) this.modules.set(url, new JsObject(callJs(() => runScript(url))));
        return this.modules.get(url);
    }

    __importFrom({ module: spec, level, names }) {
        const context = this.environment.moduleScope();
        let module, submodule;
        if (level) {
            const folder = new URL("../".repeat(level - 1) || ".", folderOf(context.url)).href;
            const local = { url: folder, home: folder, only: true };
            if (spec) {
                module = this.__importModule(spec, local).leaf;
                submodule = item => this.__importModule(`${spec}.${item}`, local).leaf;
            } else {
                const init = folder + "__init__.py";
                module = sources.get(init) != null ? this.__loadFile(stemOf(folder), init, context.home, true) : this.__folder(folder, local);
                submodule = item => this.__importModule(item, local).leaf;
            }
        } else {
            try { module = this.__importModule(spec, context).leaf; }
            catch (error) {
                if (spec.url || error?.name !== "ModuleNotFoundError" || splitName(spec).extension) throw error;
                module = this.__folder(spec, context);
            }
            submodule = item => this.__importModule(`${spec}.${item}`, context).leaf;
        }
        const label = spec.url ?? "." .repeat(level) + spec;
        if (names === null) {
            if (module instanceof JsObject) {
                for (const key of Object.keys(module.value)) this.environment.set(key, this.__attribute(module, key));
                return null;
            }
            const listed = module.scope.get("__all__");
            const exported = listed ? [...listed] : [...module.scope.keys()].filter(key => !key.startsWith("_") && !isBuiltin(module.scope, key));
            for (const key of exported) this.environment.set(key, this.__attribute(module, key));
            return null;
        }
        for (const { name: item, alias } of names) {
            let value;
            if (module instanceof JsObject) value = this.__attribute(module, item);
            else {
                if (!Map.prototype.has.call(module.scope, item) && module.directory) {
                    try { module.scope.set(item, submodule(item)); }
                    catch (error) { if (error?.name !== "ModuleNotFoundError") throw error; }
                }
                if (!Map.prototype.has.call(module.scope, item)) {
                    throw new PythonException("ImportError", `cannot import name '${item}' from '${label}'`);
                }
                value = module.scope.get(item);
            }
            this.environment.set(alias ?? item, value);
        }
        return null;
    }

    __makeFunction(name, node) {
        const closure = this.environment.isClass ? this.environment.parent : this.environment;
        const defaults = node.defaults.map(d => ({ param: d.param, value: this.__evaluate(d.value) }));
        return new PyFunction(name, node.params, defaults, node.vararg, node.kwarg, node.body, closure);
    }

    __decorate(statement, value) {
        const decorators = statement.decorators.map(node => this.__evaluate(node));
        return decorators.reduceRight((result, decorator) => this.__call(decorator, [result]), value);
    }

    __callFunction(functionObject, args, named = {}) {
        const { name, params, defaults, vararg, kwarg, closure } = functionObject;
        const local = new Scope(closure);
        const fail = message => { throw new PythonException("TypeError", `${name}() ${message}`); };
        if (!vararg && args.length > params.length) fail("takes too many positional arguments");
        const extra = new Map(Object.entries(named));
        params.forEach((param, index) => {
            if (index < args.length) {
                if (extra.has(param)) fail(`got multiple values for argument '${param}'`);
                local.set(param, args[index]);
            } else if (extra.has(param)) {
                local.set(param, extra.get(param));
                extra.delete(param);
            } else {
                const fallback = defaults.find(entry => entry.param === param);
                if (!fallback) fail(`missing required argument '${param}'`);
                local.set(param, fallback.value);
            }
        });
        if (vararg) local.set(vararg, new Tuple(args.slice(params.length)));
        if (kwarg) local.set(kwarg, extra);
        else if (extra.size) fail(`got an unexpected keyword argument '${extra.keys().next().value}'`);

        const saved = [this.environment, this.currentClass, this.currentSelf, this.currentFunction];
        this.currentFunction = functionObject;
        if (functionObject.definingClass) {
            this.currentClass = functionObject.definingClass;
            this.currentSelf = args[0];
        }
        try {
            if (containsYield(functionObject.body)) return new PyGenerator(this, functionObject, local);
            this.environment = local;
            const result = this.__executeSuite(functionObject.body);
            return result?.type === "Return" ? result.value : null;
        } finally {
            [this.environment, this.currentClass, this.currentSelf, this.currentFunction] = saved;
        }
    }

    // One entry point for calling anything, used by the evaluator and the built-ins.
    __call(callee, args, named = {}) {
        if (callee instanceof PyFunction) return this.__callFunction(callee, args, named);
        if (callee instanceof BoundMethod) return this.__callBoundMethod(callee, args, named);
        if (callee instanceof PyClass) return this.__instantiate(callee, args, named);
        if (callee instanceof PyInstance) return this.__call(this.__getAttribute(callee, "__call__"), args, named);
        if (typeof callee !== "function") {
            throw new PythonException("TypeError", `${pythonString(callee)} object is not callable`);
        }
        const takesNamed = [BUILTINS.dict, BUILTINS.print, BUILTINS.input, BUILTINS.min,
            BUILTINS.max, BUILTINS.sorted, BUILTINS.enumerate].includes(callee) || callee.acceptsNamed;
        if (Object.keys(named).length) {
            if (!takesNamed) throw new PythonException("TypeError", "unexpected keyword argument");
            return callee(...args, named);
        }
        if (callee.acceptsEmptyNamed || callee === BUILTINS.print || callee === BUILTINS.input) return callee(...args, {});
        return callee(...args);
    }

    *__comprehend(node, scope, depth, firstSource) {
        const within = fn => {
            const saved = this.environment;
            this.environment = scope;
            try { return fn(); } finally { this.environment = saved; }
        };
        if (depth === node.clauses.length) {
            yield within(() => node.kind === "dict"
                ? [this.__evaluate(node.element), this.__evaluate(node.value)]
                : this.__evaluate(node.element));
            return;
        }
        const clause = node.clauses[depth];
        const source = depth === 0 ? firstSource : within(() => this.__evaluate(clause.source));
        for (const item of iterable(source)) {
            const keep = within(() => {
                this.__assign(clause.target, item);
                return clause.conditions.every(condition => truthy(this.__evaluate(condition)));
            });
            if (keep) yield* this.__comprehend(node, scope, depth + 1);
        }
    }

    __callBoundMethod(bound, args, named = {}) {
        const savedClass = this.currentClass;
        const savedSelf = this.currentSelf;
        this.currentClass = bound.owner;
        this.currentSelf = bound.instance;
        const result = this.__callFunction(bound.functionObject, [bound.instance, ...args], named);
        this.currentClass = savedClass;
        this.currentSelf = savedSelf;
        return result;
    }

    __instantiate(cls, args, named = {}) {
        const instance = cls.mro.includes(EXCEPTIONS.BaseException)
            ? new PythonException(cls) : new PyInstance(cls, this);
        instance.args = new Tuple(args);
        let init;
        if (cls.lookup("__init__") !== undefined) init = this.__getAttribute(instance, "__init__");
        if (init instanceof BoundMethod) this.__callBoundMethod(init, args, named);
        else if (typeof init === "function") init(...args);
        return instance;
    }

    __callMetaclass(metaclass, name, bases, namespace) {
        if (metaclass instanceof PyClass) {
            const instance = new PyInstance(metaclass, this);
            let newMethod;
            try { newMethod = this.__getAttribute(instance, "__new__"); } catch (_) { newMethod = undefined; }
            if (newMethod instanceof BoundMethod) {
                return this.__callBoundMethod(newMethod, [name, bases, namespace], {});
            }
            return new PyClass(name, bases, namespace, metaclass);
        }
        if (metaclass instanceof PyFunction) {
            return this.__callFunction(metaclass, [name, bases, namespace], {});
        }
        throw new TypeError("metaclass must be a type");
    }

    __assign(target, value) {
        if (target.type === "Identifier") this.environment.set(target.name, value);
        else if (target.type === "Attribute") {
            const object = this.__evaluate(target.object);
            this.__setAttribute(object, target.name, value);
        } else if (target.type === "Subscript") {
            const object = this.__evaluate(target.object);
            const index = this.__evaluate(target.index);
            if (object instanceof PyInstance) {
                const method = this.__getAttribute(object, "__setitem__");
                if (method instanceof BoundMethod) {
                    this.__callBoundMethod(method, [index, value], {});
                } else throw new TypeError(`${object.cls.name} object does not support item assignment`);
            } else if (object instanceof Map) object.set(index, value);
            else if (object instanceof JsObject) object.value[index] = toJs(value);
            else object[index] = value;
        }
        else if (target.type === "TupleTarget") {
            if (!value?.[Symbol.iterator]) throw new TypeError("cannot unpack non-iterable");
            const values = [...value];
            if (values.length !== target.items.length) throw new Error("ValueError: not enough values to unpack");
            target.items.forEach((item, i) => this.__assign(item, values[i]));
        }
    }

    __lookup(name) {
        if (this.environment.has(name)) return this.environment.get(name);
        throw new ReferenceError(`${name} is not defined`);
    }

    __lookupTarget(target) {
        if (target.type === "Identifier") return this.__lookup(target.name);
        if (target.type === "Attribute") {
            const object = this.__evaluate(target.object);
            if (object instanceof PyClass) return this.__getClassAttribute(object, target.name);
            return this.__getAttribute(object, target.name);
        }
        if (target.type === "Subscript") {
            const object = this.__evaluate(target.object);
            const index = this.__evaluate(target.index);
            if (object instanceof JsObject) return fromJs(object.value[index]);
            return object instanceof Map ? object.get(index) : object[index];
        }
        throw new SyntaxError("Invalid assignment target");
    }

    __getAttribute(instance, name) {
        if (name === "__dict__") return instance.__dict__;
        if (name === "__class__") return instance.cls;
        const cls = instance.cls;
        const classValue = cls.lookup(name);
        if (classValue instanceof Descriptor) {
            if (classValue.kind === "property") {
                if (classValue.value) {
                    return this.__callFunction(classValue.value, [instance], {});
                }
                return undefined;
            }
            if (classValue.kind === "classmethod") {
                if (classValue.value instanceof PyFunction) {
                    return new BoundMethod(classValue.value, cls, cls);
                }
                return classValue.value;
            }
            if (classValue.kind === "staticmethod") return classValue.value;
        }
        if (instance.__dict__.has(name)) return instance.__dict__.get(name);
        if (classValue instanceof PyFunction) {
            return new BoundMethod(classValue, instance, cls);
        }
        if (typeof classValue === "function") {
            return classValue.bind(instance);
        }
        if (classValue !== undefined) return classValue;
        const getattr = cls.lookup("__getattr__");
        if (getattr instanceof PyFunction) {
            return this.__callBoundMethod(
                new BoundMethod(getattr, instance, cls),
                [name],
                {}
            );
        }
        throw new Error(`AttributeError: ${cls.name} object has no attribute ${name}`);
    }

    __getClassAttribute(cls, name) {
        if (name === "__name__") return cls.name;
        if (name === "__mro__") return new Tuple(cls.mro);
        if (name === "__dict__") return cls.namespace;
        if (name === "__bases__") return new Tuple(cls.bases);
        if (name === "__class__") return cls.metaclass || PyClass;
        const value = cls.lookup(name);
        if (value instanceof Descriptor) {
            if (value.kind === "classmethod") {
                return value.value instanceof PyFunction
                    ? new BoundMethod(value.value, cls, cls)
                    : value.value;
            }
            if (value.kind === "staticmethod") return value.value;
            if (value.kind === "property") return value;
        }
        return value;
    }

    __getSuperAttribute(superObject, name) {
        const value = superObject.lookup(name);
        if (value === undefined && name === "__init__") {
            const { instance } = superObject;
            return (...args) => {
                if (instance instanceof PythonException) instance.args = new Tuple(args);
                return null;
            };
        }
        if (value instanceof PyFunction) {
            return new BoundMethod(value, superObject.instance, superObject.startClass);
        }
        if (value instanceof Descriptor) {
            if (value.kind === "property" && value.value) {
                return this.__callFunction(value.value, [superObject.instance], {});
            }
            if (value.kind === "classmethod" && value.value instanceof PyFunction) {
                return new BoundMethod(value.value, superObject.instance.cls, superObject.startClass);
            }
            if (value.kind === "staticmethod") return value.value;
        }
        return value;
    }

    __setAttribute(instance, name, value) {
        if (instance instanceof PyClass) {
            instance.namespace.set(name, value);
            return;
        }
        if (instance instanceof JsObject) {
            instance.value[name] = toJs(value);
            return;
        }
        if (instance instanceof PyModule) {
            instance.scope.set(name, value);
            return;
        }
        if (!(instance instanceof PyInstance)) {
            if (instance && typeof instance === "object") instance[name] = value;
            else throw new TypeError("object has no attributes");
            return;
        }
        const classValue = instance.cls.lookup(name);
        if (
            classValue instanceof Descriptor &&
            classValue.kind === "property" &&
            classValue.setter
        ) {
            this.__callFunction(classValue.setter, [instance, value], {});
            return;
        }
        instance.__dict__.set(name, value);
    }

    __evaluate(node) {
        if (node.type === "Number") return node.float ? new Float(node.value) : node.value;
        if (node.type === "String") return node.value;
        if (node.type === "Bytes") {
            const raw = node.value;
            const quote = raw[0];
            let body = raw.slice(1, -1);
            body = body.replace(/\\(['"\\nrt])/g, (_, c) => ({
                "'": "'", '"': '"', "\\": "\\", n: "\n", r: "\r", t: "\t"
            }[c]));
            return Uint8Array.from(body, c => c.charCodeAt(0));
        }
        if (node.type === "FString") {
            const raw = node.value;
            const size = raw.startsWith(raw[0].repeat(3)) ? 3 : 1;
            const body = raw.slice(size, -size).replace(/\\(['"\\nrt])/g, (_, c) => ({ n: "\n", r: "\r", t: "\t" }[c] ?? c));
            return formatFString(body, code => {
                const ast = new Parser(new Lexer(code).tokens).parseProgram();
                return this.__evaluate(ast.statements[0].expression);
            });
        }
        if (node.type === "Constant" || node.type === "Value") return node.value;
        if (node.type === "Identifier") return this.__lookup(node.name);
        if (node.type === "List") return node.items.map(i => this.__evaluate(i));
        if (node.type === "Tuple") return new Tuple(node.items.map(i => this.__evaluate(i)));
        if (node.type === "Set") return new Set(node.items.map(i => this.__evaluate(i)));
        if (node.type === "Dict") return new Map(node.entries.map(([k, v]) => [this.__evaluate(k), this.__evaluate(v)]));
        if (node.type === "Unary") {
            const value = this.__evaluate(node.argument);
            if (node.operator === "not") return !truthy(value);
            if (node.operator === "+") return value instanceof Float ? new Float(+value) : +value;
            if (node.operator === "-") return value instanceof Float ? new Float(-value) : -value;
        }
        if (node.type === "Binary") return this.__binary(node.operator, this.__evaluate(node.left), this.__evaluate(node.right));
        if (node.type === "Compare") return this.__compare(node.operator, this.__evaluate(node.left), this.__evaluate(node.right));
        if (node.type === "ChainedCompare") {
            let current = this.__evaluate(node.left);
            for (const comparison of node.comparisons) {
                const right = this.__evaluate(comparison.right);
                if (!this.__compare(comparison.operator, current, right)) return false;
                current = right;
            }
            return true;
        }
        if (node.type === "Logical") {
            const left = this.__evaluate(node.left);
            if (node.operator === "and") return truthy(left) ? this.__evaluate(node.right) : left;
            return truthy(left) ? left : this.__evaluate(node.right);
        }
        if (node.type === "Conditional") {
            return truthy(this.__evaluate(node.condition))
                ? this.__evaluate(node.consequent)
                : this.__evaluate(node.alternative);
        }
        if (node.type === "Call") {
            const callee = this.__evaluate(node.callee);
            const args = [];
            const named = {};
            for (const arg of node.args) {
                if (arg.type === "Starred") args.push(...iterable(this.__evaluate(arg.value)));
                else if (arg.type === "DoubleStarred") {
                    for (const [k, v] of this.__evaluate(arg.value)) named[k] = v;
                } else args.push(this.__evaluate(arg));
            }
            for (const [k, v] of Object.entries(node.named)) named[k] = this.__evaluate(v);
            if (callee === BUILTINS.super) {
                const [start, instance] = args.length >= 2 ? args : [this.currentClass, this.currentSelf];
                return new SuperObject(start, instance);
            }
            return this.__call(callee, args, named);
        }
        if (node.type === "Lambda") return this.__makeFunction("<lambda>", node);
        if (node.type === "Comprehension") {
            const first = this.__evaluate(node.clauses[0].source);
            const items = this.__comprehend(node, new Scope(this.environment), 0, first);
            if (node.kind === "list") return [...items];
            if (node.kind === "set") return new Set(items);
            if (node.kind === "dict") return new Map(items);
            return items;
        }
        if (node.type === "Subscript") {
            const object = this.__evaluate(node.object);
            const start = node.index === null ? null : this.__evaluate(node.index);
            if (node.slice) {
                const end = node.end === null ? null : this.__evaluate(node.end);
                const step = node.step === null ? null : this.__evaluate(node.step);
                if (object instanceof PyInstance) {
                    const method = this.__getAttribute(object, "__getitem__");
                    if (method instanceof BoundMethod) {
                        return this.__callBoundMethod(method, [new Slice(start, end, step)], {});
                    }
                }
                return this.__slice(object, new Slice(start, end, step));
            }
            if (start instanceof Slice) return this.__slice(object, start);
            if (object instanceof JsObject) return fromJs(object.value[start]);
            if (object instanceof Map) {
                if (!object.has(start)) throw new PythonException("KeyError", pythonString(start));
                return object.get(start);
            }
            if (object instanceof PyInstance) {
                const method = this.__getAttribute(object, "__getitem__");
                if (method instanceof BoundMethod) {
                    return this.__callBoundMethod(method, [start], {});
                }
                throw new TypeError(`${object.cls.name} object is not subscriptable`);
            }
            if (Array.isArray(object) || typeof object === "string" || object instanceof Tuple || object instanceof Uint8Array) {
                if (!Number.isInteger(start)) throw new PythonException("TypeError", "indices must be integers or slices");
                const position = start < 0 ? start + object.length : start;
                if (position < 0 || position >= object.length) throw new PythonException("IndexError", "index out of range");
                return object instanceof Tuple ? object.values[position] : object[position];
            }
            throw new PythonException("TypeError", "object is not subscriptable");
        }
        if (node.type === "Attribute") return this.__attribute(this.__evaluate(node.object), node.name);
        throw new SyntaxError(`Unknown expression ${node.type}`);
    }

    __attribute(object, name) {
        if (typeof object === "function" && object.jsOriginal && name !== "__name__") {
            const member = object.jsOriginal[name];
            if (member !== undefined) return fromJs(member, object.jsOriginal);
        }
        if (object instanceof JsObject) {
            const member = callJs(() => object.value[name]);
            if (member === undefined) throw new PythonException("AttributeError", `JavaScript object has no attribute '${name}'`);
            return fromJs(member, object.value);
        }
        if (object instanceof PyGenerator) {
            if (name === "send") return value => object.send(value);
            if (name === "close") return () => object.close();
        }
        if (object instanceof PyModule) {
            if (name === "__dict__") return object.scope;
            if (Map.prototype.has.call(object.scope, name)) return object.scope.get(name);
            throw new PythonException("AttributeError", `module '${object.name}' has no attribute '${name}'`);
        }
        const node = { name };
        {
            if (typeof object === "string" || object instanceof Map || object instanceof Set) {
                return this.__typeMethod(object, node.name);
            }
            if (node.name === "__name__" && (object instanceof PyFunction || typeof object === "function")) return object.name;
            if (object instanceof BoundMethod && node.name === "__name__") return object.functionObject.name;
            if (object instanceof Descriptor && node.name === "setter") {
                return setter => {
                    object.setter = setter;
                    return object;
                };
            }
            if (object instanceof PyInstance) return this.__getAttribute(object, node.name);
            if (object instanceof PyClass) return this.__getClassAttribute(object, node.name);
            if (object instanceof SuperObject) return this.__getSuperAttribute(object, node.name);
            if (object instanceof MemoryView && node.name === "tolist") return () => object.tolist();
            if (object instanceof MemoryView && node.name === "hex") return () => object.hex();
            if (object instanceof Descriptor) return object.value;
            if (Array.isArray(object)) return this.__listMethod(object, node.name);
            if (object instanceof Tuple) return this.__tupleMethod(object, node.name);
            const member = object?.[node.name];
            if (member === undefined) throw new PythonException("AttributeError", `object has no attribute '${name}'`);
            return member;
        }
    }

    __typeMethod(object, name) {
        const methods = typeof object === "string" ? {
            upper: () => object.toUpperCase(),
            lower: () => object.toLowerCase(),
            title: () => object.toLowerCase().replace(/(^|[^a-z])([a-z])/g, (_, a, b) => a + b.toUpperCase()),
            capitalize: () => object.slice(0, 1).toUpperCase() + object.slice(1).toLowerCase(),
            strip: () => object.trim(),
            isdigit: () => /^[0-9]+$/.test(object),
            isalpha: () => /^\p{L}+$/u.test(object),
            isalnum: () => /^[\p{L}\p{N}]+$/u.test(object),
            isupper: () => object !== object.toLowerCase() && object === object.toUpperCase(),
            islower: () => object !== object.toUpperCase() && object === object.toLowerCase(),
            isspace: () => /^\s+$/.test(object),
            find: text => object.indexOf(text),
            rfind: text => object.lastIndexOf(text),
            index: text => {
                const at = object.indexOf(text);
                if (at < 0) throw new PythonException("ValueError", "substring not found");
                return at;
            },
            count: text => text ? object.split(text).length - 1 : object.length + 1,
            lstrip: () => object.trimStart(),
            rstrip: () => object.trimEnd(),
            splitlines: () => object ? object.replace(/(\r\n|\r|\n)$/, "").split(/\r\n|\r|\n/) : [],
            zfill: width => object.replace(/^([+-]?)(.*)$/s, (_, sign, rest) => sign + rest.padStart(width - sign.length, "0")),
            startswith: text => object.startsWith(text),
            endswith: text => object.endsWith(text),
            replace: (a, b) => object.split(a).join(b),
            split: separator => separator == null ? object.trim().split(/\s+/).filter(Boolean) : object.split(separator),
            join: items => [...iterable(items)].join(object)
        } : object instanceof Map ? {
            keys: () => [...object.keys()],
            values: () => [...object.values()],
            items: () => [...object].map(pair => new Tuple(pair)),
            get: (key, fallback = null) => object.has(key) ? object.get(key) : fallback,
            update: other => { for (const [k, v] of other) object.set(k, v); return null; }
        } : {
            add: value => { object.add(value); return null; },
            update: (...others) => { for (const other of others) for (const v of iterable(other)) object.add(v); return null; },
            discard: value => { object.delete(value); return null; }
        };
        if (!Object.hasOwn(methods, name)) throw new PythonException("AttributeError", `object has no attribute '${name}'`);
        return methods[name];
    }

    __binary(operator, left, right) {
        if (left instanceof PyInstance) {
            const dunder = {
                "+": "__add__", "-": "__sub__", "*": "__mul__", "/": "__truediv__",
                "//": "__floordiv__", "%": "__mod__", "**": "__pow__"
            }[operator];
            if (dunder) {
                let method;
                try { method = this.__getAttribute(left, dunder); } catch (_) { method = undefined; }
                if (method instanceof BoundMethod) {
                    return this.__callBoundMethod(method, [right], {});
                }
            }
        }
        if (right instanceof PyInstance) {
            const dunder = {
                "+": "__radd__", "-": "__rsub__", "*": "__rmul__", "/": "__rtruediv__",
                "//": "__rfloordiv__", "%": "__rmod__", "**": "__rpow__"
            }[operator];
            if (dunder) {
                let method;
                try { method = this.__getAttribute(right, dunder); } catch (_) { method = undefined; }
                if (method instanceof BoundMethod) {
                    return this.__callBoundMethod(method, [left], {});
                }
            }
        }
        const floatResult = left instanceof Float || right instanceof Float;
        const leftNumber = left instanceof Float ? left.value : left;
        const rightNumber = right instanceof Float ? right.value : right;
        if (left instanceof Complex || right instanceof Complex) {
            const a = left instanceof Complex ? left : new Complex(Number(left), 0);
            const b = right instanceof Complex ? right : new Complex(Number(right), 0);
            if (operator === "+") return new Complex(a.real + b.real, a.imag + b.imag);
            if (operator === "-") return new Complex(a.real - b.real, a.imag - b.imag);
            if (operator === "*") return new Complex(a.real * b.real - a.imag * b.imag, a.real * b.imag + a.imag * b.real);
            if (operator === "/") {
                const denominator = b.real * b.real + b.imag * b.imag;
                if (denominator === 0) throw new Error("ZeroDivisionError");
                return new Complex((a.real * b.real + a.imag * b.imag) / denominator, (a.imag * b.real - a.real * b.imag) / denominator);
            }
        }
        if (operator === "+" && left instanceof Tuple && right instanceof Tuple) {
            return new Tuple([...left.values, ...right.values]);
        }
        if (operator === "*" && left instanceof Tuple && typeof right === "number") {
            return new Tuple(Array.from({ length: Math.max(0, right) }, () => left.values).flat());
        }
        if (operator === "*" && typeof left === "number" && right instanceof Tuple) {
            return new Tuple(Array.from({ length: Math.max(0, left) }, () => right.values).flat());
        }
        const isNumber = v => typeof v === "number" || typeof v === "boolean";
        if (operator === "+") {
            if (Array.isArray(left) && Array.isArray(right)) return left.concat(right);
            if (typeof left === "string" && typeof right === "string") return left + right;
        }
        if (operator === "*") {
            const [sequence, times] = typeof left === "string" || Array.isArray(left) ? [left, right] : [right, left];
            if ((typeof sequence === "string" || Array.isArray(sequence)) && Number.isInteger(times)) {
                const count = Math.max(0, times);
                return typeof sequence === "string" ? sequence.repeat(count) : Array.from({ length: count }, () => sequence).flat(1);
            }
        }
        if (!isNumber(leftNumber) || !isNumber(rightNumber)) {
            const typeName = v => v === null ? "NoneType" : BUILTINS.type(v)?.name ?? "object";
            throw new PythonException("TypeError", `unsupported operand type(s) for ${operator}: '${typeName(left)}' and '${typeName(right)}'`);
        }
        if (operator === "+") {
            const result = leftNumber + rightNumber;
            return floatResult ? new Float(result) : result;
        }
        if (operator === "-") {
            const result = leftNumber - rightNumber;
            return floatResult ? new Float(result) : result;
        }
        if (operator === "*") {
            const result = leftNumber * rightNumber;
            return floatResult ? new Float(result) : result;
        }
        if (operator === "/") {
            if (rightNumber === 0) throw new Error("ZeroDivisionError");
            return new Float(leftNumber / rightNumber);
        }
        if (operator === "//") {
            if (rightNumber === 0) throw new Error("ZeroDivisionError");
            const result = Math.floor(leftNumber / rightNumber);
            return floatResult ? new Float(result) : result;
        }
        if (operator === "%") {
            if (rightNumber === 0) throw new Error("ZeroDivisionError");
            const result = leftNumber - Math.floor(leftNumber / rightNumber) * rightNumber;
            return floatResult ? new Float(result) : result;
        }
        if (operator === "**") {
            const result = Math.pow(leftNumber, rightNumber);
            return floatResult ? new Float(result) : result;
        }
        throw new SyntaxError(`Unknown operator ${operator}`);
    }

    __compare(operator, left, right) {
        if (left instanceof PyInstance && ["==", "!=", "<", "<=", ">", ">="].includes(operator)) {
            const dunder = {
                "==": "__eq__", "!=": "__ne__", "<": "__lt__", "<=": "__le__",
                ">": "__gt__", ">=": "__ge__"
            }[operator];
            let method;
            try { method = this.__getAttribute(left, dunder); } catch (_) { method = undefined; }
            if (method instanceof BoundMethod) {
                const result = this.__callBoundMethod(method, [right], {});
                return operator === "!=" ? !truthy(result) : truthy(result);
            }
        }
        const leftValue = left instanceof Float ? left.value : left;
        const rightValue = right instanceof Float ? right.value : right;
        if (operator === "==") return equals(left, right);
        if (operator === "!=") return !equals(left, right);
        if (operator === "<") return leftValue < rightValue;
        if (operator === "<=") return leftValue <= rightValue;
        if (operator === ">") return leftValue > rightValue;
        if (operator === ">=") return leftValue >= rightValue;
        if (operator === "in") {
            if (right instanceof PyInstance) {
                const contains = this.__getAttribute(right, "__contains__");
                if (contains instanceof BoundMethod) {
                    return Boolean(this.__callBoundMethod(contains, [left], {}));
                }
            }
            return [...iterable(right)].some(item => equals(item, left));
        }
        if (operator === "is") return left === right;
        if (operator === "is not") return left !== right;
        if (operator === "not in") return !this.__compare("in", left, right);
        throw new SyntaxError(`Unknown comparison ${operator}`);
    }

    __slice(object, slice) {
        if (typeof object === "string" || Array.isArray(object) || object instanceof Tuple) {
            const step = slice.step ?? 1;
            let start = slice.start;
            let end = slice.stop;
            if (step > 0) {
                start = start ?? 0;
                end = end ?? object.length;
                if (start < 0) start = Math.max(object.length + start, 0);
                if (end < 0) end = Math.max(object.length + end, 0);
            } else {
                start = start ?? object.length - 1;
                const stopWasNull = slice.stop === null;
                end = stopWasNull ? -1 : (end ?? -1);
                if (start < 0) start = object.length + start;
                if (end < 0 && !stopWasNull) end = object.length + end;
            }
            if (step === 1) {
                const sliced = object instanceof Tuple ? object.values.slice(start, end) : object.slice(start, end);
                return object instanceof Tuple ? new Tuple(sliced) : sliced;
            }
            const result = [];
            if (step > 0) {
                for (let i = start; i < end; i += step) result.push(object instanceof Tuple ? object.get(i) : object[i]);
            } else {
                for (let i = start; i > end; i += step) result.push(object instanceof Tuple ? object.get(i) : object[i]);
            }
            if (typeof object === "string") return result.join("");
            return object instanceof Tuple ? new Tuple(result) : result;
        }
        throw new TypeError("object is not subscriptable");
    }

    __listMethod(list, name) {
        const method = (...args) => {
            const named = args.pop() || {};
            if (name === "append") { list.push(args[0]); return null; }
            if (name === "extend") {
                for (const value of iterable(args[0])) list.push(value);
                return null;
            }
            if (name === "insert") {
                const index = args[0];
                const value = args[1];
                const normalized = index < 0 ? Math.max(list.length + index, 0) : Math.min(index, list.length);
                list.splice(normalized, 0, value);
                return null;
            }
            if (name === "pop") {
                const index = args[0] ?? -1;
                const normalized = index < 0 ? list.length + index : index;
                if (normalized < 0 || normalized >= list.length) throw new Error("IndexError: pop index out of range");
                return list.splice(normalized, 1)[0];
            }
            if (name === "remove") {
                const index = list.findIndex(value => value === args[0]);
                if (index < 0) throw new Error("ValueError: list.remove(x): x not in list");
                list.splice(index, 1);
                return null;
            }
            if (name === "clear") { list.length = 0; return null; }
            if (name === "copy") return [...list];
            if (name === "count") return list.filter(value => value === args[0]).length;
            if (name === "index") {
                const start = args[1] ?? 0;
                const stop = args[2] ?? list.length;
                const normalizedStart = start < 0 ? Math.max(list.length + start, 0) : start;
                const normalizedStop = stop < 0 ? Math.max(list.length + stop, 0) : stop;
                for (let i = normalizedStart; i < normalizedStop; i++) {
                    if (list[i] === args[0]) return i;
                }
                throw new Error("ValueError: list.index(x): x not in list");
            }
            if (name === "reverse") { list.reverse(); return null; }
            if (name === "sort") {
                const key = named.key;
                const reverse = named.reverse ?? false;
                list.splice(0, list.length, ...BUILTINS.sorted(list, { key, reverse }));
                return null;
            }
            throw new Error(`AttributeError: list has no attribute ${name}`);
        };
        method.acceptsNamed = name === "sort";
        method.acceptsEmptyNamed = true;
        return method;
    }

    __tupleMethod(tuple, name) {
        const method = (...args) => {
            if (name === "count") return tuple.values.filter(value => value === args[0]).length;
            if (name === "index") {
                const start = args[1] ?? 0;
                const stop = args[2] ?? tuple.length;
                const normalizedStart = start < 0 ? Math.max(tuple.length + start, 0) : start;
                const normalizedStop = stop < 0 ? Math.max(tuple.length + stop, 0) : stop;
                for (let i = normalizedStart; i < normalizedStop; i++) {
                    if (tuple.values[i] === args[0]) return i;
                }
                throw new Error("ValueError: tuple.index(x): x not in tuple");
            }
            throw new Error(`AttributeError: tuple has no attribute ${name}`);
        };
        return method;
    }
}

const BUILTINS = {
    abs: value => value instanceof Float ? new Float(Math.abs(value.value)) : Math.abs(value),
    getattr: (object, name, ...fallback) => {
        try { return activeInterpreter.__attribute(object, name); }
        catch (error) {
            if (fallback.length && activeInterpreter.__normalizeException(error).name === "AttributeError") return fallback[0];
            throw error;
        }
    },
    setattr: (object, name, value) => { activeInterpreter.__setAttribute(object, name, value); return null; },
    hasattr: (object, name) => {
        try { BUILTINS.getattr(object, name); return true; }
        catch (error) {
            if (activeInterpreter.__normalizeException(error).name === "AttributeError") return false;
            throw error;
        }
    },
    vars: object => object.__dict__,
    sum: (value, start = 0) => {
        const values = [start, ...iterable(value)];
        const total = values.reduce((a, b) => a + Number(b), 0);
        return values.some(item => item instanceof Float) ? new Float(total) : total;
    },
    round: (value, ndigits) => {
        const number = Number(value);
        const digits = ndigits ?? 0;
        let result = Number(number.toFixed(Math.max(0, digits)));
        if (digits === 0 && Math.abs(number % 1) === 0.5) result = 2 * Math.round(number / 2);
        return value instanceof Float && ndigits !== undefined ? new Float(result) : result;
    },
    len: value => {
        if (value instanceof JsObject && typeof value.value.length === "number") return value.value.length;
        if (value instanceof PyInstance && value.interpreter) {
            const method = value.interpreter.__getAttribute(value, "__len__");
            if (method instanceof BoundMethod) {
                return value.interpreter.__callBoundMethod(method, [], {});
            }
        }
        if (value == null) throw new TypeError("object has no len");
        if (value instanceof Map || value instanceof Set || value instanceof FrozenSet) return value.size;
        if (value instanceof Range) return [...value].length;
        if (value instanceof Tuple) return value.length;
        if (value instanceof MemoryView) return value.data.length;
        return value.length;
    },
    min: (...args) => extreme(args, -1),
    max: (...args) => extreme(args, 1),
    all: value => [...iterable(value)].every(truthy),
    any: value => [...iterable(value)].some(truthy),
    sorted: (value, named = {}) => {
        const key = item => named.key ? activeInterpreter.__call(named.key, [item]) : item;
        const direction = truthy(named.reverse) ? -1 : 1;
        return [...iterable(value)]
            .map(item => [key(item), item])
            .sort((a, b) => compareValues(a[0], b[0]) * direction)
            .map(entry => entry[1]);
    },
    pow: (base, exp, modulus) => {
        if (modulus !== undefined) return Math.pow(base, exp) % modulus;
        return Math.pow(base, exp);
    },
    divmod: (a, b) => new Tuple([Math.floor(a / b), a - Math.floor(a / b) * b]),
    chr: value => String.fromCodePoint(value),
    ord: value => {
        if (typeof value !== "string" || value.length !== 1) throw new TypeError("ord() expected a character");
        return value.codePointAt(0);
    },
    hex: value => `0x${Number(value).toString(16)}`,
    oct: value => `0o${Number(value).toString(8)}`,
    bin: value => `0b${Number(value).toString(2)}`,
    format: (value, spec = "") => formatValue(value, spec),
    repr: value => pythonString(value),
    ascii: value => BUILTINS.repr(value).replace(/[^\x00-\x7f]/gu, c => {
        const point = c.codePointAt(0);
        const [prefix, width] = point < 0x100 ? ["x", 2] : point < 0x10000 ? ["u", 4] : ["U", 8];
        return `\\${prefix}${point.toString(16).padStart(width, "0")}`;
    }),
    hash: value => {
        if (value instanceof PyInstance) {
            const custom = special(value, "__hash__");
            if (custom !== undefined) return custom;
            return BUILTINS.id(value);
        }
        const text = pythonString(value);
        let hash = 0;
        for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) | 0;
        return hash;
    },
    id: value => {
        if (!idValues.has(value)) idValues.set(value, idValues.size + 1);
        return idValues.get(value);
    },
    callable: value => {
        if (typeof value === "function" || value instanceof PyFunction || value instanceof BoundMethod || value instanceof PyClass) return true;
        if (value instanceof PyInstance && value.interpreter) {
            try {
                const method = value.interpreter.__getAttribute(value, "__call__");
                return method instanceof BoundMethod;
            } catch (_) {}
        }
        return false;
    },
    isinstance: (value, type) => {
        if (type === objectClass) return true;
        if (value instanceof PyInstance && type instanceof PyClass) {
            return value.cls.mro.includes(type);
        }
        if (type instanceof PyClass) return false;
        if (type instanceof Tuple) return [...type].some(item => BUILTINS.isinstance(value, item));
        if (type === BUILTINS.int) type = "int";
        if (type === BUILTINS.float) type = "float";
        if (type === BUILTINS.str) type = "str";
        if (type === BUILTINS.bool) type = "bool";
        if (type === BUILTINS.list) type = "list";
        if (type === BUILTINS.tuple) type = "tuple";
        if (type === BUILTINS.dict) type = "dict";
        if (type === BUILTINS.set) type = "set";
        if (type === BUILTINS.frozenset) type = "frozenset";
        if (type === BUILTINS.range) type = "range";
        if (type === BUILTINS.complex) type = "complex";
        if (type === "int") return typeof value === "number" && Number.isInteger(value);
        if (type === "float") return value instanceof Float;
        if (type === "str") return typeof value === "string";
        if (type === "bool") return typeof value === "boolean";
        if (type === "list") return Array.isArray(value);
        if (type === "tuple") return value instanceof Tuple;
        if (type === "dict") return value instanceof Map;
        if (type === "set") return value instanceof Set;
        if (type === "frozenset") return value instanceof FrozenSet;
        if (type === "range") return value instanceof Range;
        if (type === "complex") return value instanceof Complex;
        if (type === "object") return value !== null && value !== undefined;
        return false;
    },
    issubclass: (subclass, superclass) => {
        if (subclass instanceof PyClass && superclass instanceof PyClass) {
            return subclass.mro.includes(superclass);
        }
        return subclass === superclass;
    },
    iter: value => iterable(value)[Symbol.iterator](),
    next: (iterator, ...fallback) => {
        try {
            if (iterator instanceof PyInstance) return iterator.next();
            const result = iterator.next();
            if (result.done) throw new PythonException("StopIteration");
            return result.value;
        } catch (error) {
            if (error?.name === "StopIteration" && fallback.length) return fallback[0];
            throw error;
        }
    },
    print: (...args) => {
        const named = args.pop() || {};
        const separator = named.sep ?? " ";
        const end = named.end ?? "\n";
        const output = args.map(pyStr).join(separator) + end;
        if (named.file) activeInterpreter.__call(activeInterpreter.__attribute(named.file, "write"), [output]);
        else process.stdout.write(output);
        return null;
    },
    input: (...args) => {
        args.pop();
        const answer = window.prompt(args.length ? pyStr(args[0]) : "");
        if (answer === null) throw new PythonException("EOFError", "input cancelled");
        return answer;
    },
    bool: value => truthy(value),
    int: (value = 0, base = 10) => {
        if (typeof value !== "string") return Math.trunc(Number(value));
        const digits = value.trim().replace(/_/g, "").toLowerCase();
        const body = digits.replace(/^([+-]?)0[box]/, "$1");
        const allowed = "0123456789abcdefghijklmnopqrstuvwxyz".slice(0, base);
        if (!new RegExp(`^[+-]?[${allowed}]+$`).test(body)) {
            throw new PythonException("ValueError", `invalid literal for int() with base ${base}: ${quoteString(value)}`);
        }
        return parseInt(body, base);
    },
    float: (value = 0) => {
        const number = typeof value === "string" ? Number(value.trim().replace(/^([+-]?)inf(inity)?$/i, "$1Infinity") || "x") : Number(value);
        if (Number.isNaN(number)) throw new PythonException("ValueError", `could not convert string to float: ${quoteString(String(value))}`);
        return new Float(number);
    },
    complex: (real = 0, imag = 0) => {
        if (typeof real === "string" && imag === 0) {
            const match = real.match(/^([+-]?(?:\d+(?:\.\d*)?|\.\d+))?([+-](?:\d+(?:\.\d*)?|\.\d+))?j$/);
            if (match) return new Complex(Number(match[1] || 0), Number((match[2] || "0").replace(/j$/, "")));
        }
        return new Complex(Number(real), Number(imag));
    },
    str: (value = "") => pyStr(value),
    bytes: (value = "", encoding) => {
        if (typeof value === "string") return new TextEncoder().encode(value);
        return Uint8Array.from(value instanceof MemoryView ? value.data : iterable(value));
    },
    bytearray: (value = "", encoding) => ByteArray.from(typeof value === "string" ? new TextEncoder().encode(value) : iterable(value)),
    dict: (...args) => {
        const named = plainNamed(args);
        const value = args[0];
        const result = new Map();
        if (value instanceof Map) for (const [k, v] of value) result.set(k, v);
        else if (value != null) for (const pair of iterable(value)) { const [k, v] = [...pair]; result.set(k, v); }
        for (const [k, v] of Object.entries(named)) result.set(k, v);
        return result;
    },
    list: value => value == null ? [] : [...iterable(value)],
    tuple: value => value == null ? new Tuple([]) : new Tuple([...iterable(value)]),
    set: value => value == null ? new Set() : new Set(iterable(value)),
    frozenset: value => new FrozenSet(value == null ? [] : iterable(value)),
    range: (start, stop, step) => new Range(start, stop, step),
    enumerate: (value, start = 0) => {
        if (
            start &&
            typeof start === "object" &&
            !Array.isArray(start) &&
            !(start instanceof Tuple)
        ) {
            start = start.start ?? 0;
        }
        return makeIterator(function* () {
            let i = start;
            for (const item of iterable(value)) yield new Tuple([i++, item]);
        });
    },
    filter: (fn, value) => makeIterator(function* () {
        for (const item of iterable(value)) if (truthy(fn === null ? item : activeInterpreter.__call(fn, [item]))) yield item;
    }),
    map: (fn, value) => makeIterator(function* () {
        for (const item of iterable(value)) yield activeInterpreter.__call(fn, [item]);
    }),
    reversed: value => makeIterator(function* () {
        const values = [...iterable(value)];
        for (let i = values.length - 1; i >= 0; i--) yield values[i];
    }),
    zip: (...values) => makeIterator(function* () {
        const iterators = values.map(v => iterable(v)[Symbol.iterator]());
        while (true) {
            const rows = iterators.map(i => i.next());
            if (rows.some(r => r.done)) return;
            yield new Tuple(rows.map(r => r.value));
        }
    }),
    slice: (start, stop, step) => stop === undefined ? new Slice(null, start, null) : new Slice(start, stop, step),
    memoryview: value => new MemoryView(value instanceof Uint8Array ? value : iterable(value)),
    property: (fget, fset = null, fdel = null) => new Descriptor("property", fget, fset, fdel),
    protoply: (fget, fset = null, fdel = null) => new Descriptor("property", fget, fset, fdel),
    classmethod: value => new Descriptor("classmethod", value),
    staticmethod: value => new Descriptor("staticmethod", value),
    super: () => ({}),
    type: (value, bases, namespace) => {
        if (bases !== undefined) {
            const baseValues = bases instanceof Tuple ? [...bases] : [...iterable(bases)];
            const namespaceMap = namespace instanceof Map
                ? namespace
                : new Map(Object.entries(namespace || {}));
            return new PyClass(String(value), baseValues, namespaceMap);
        }
        if (value instanceof PyInstance) return value.cls;
        if (value instanceof PyClass) return value.metaclass || PyClass;
        if (value === null) return "NoneType";
        if (typeof value === "boolean") return BUILTINS.bool;
        if (value instanceof Float) return BUILTINS.float;
        if (typeof value === "number") return BUILTINS.int;
        if (value instanceof Complex) return BUILTINS.complex;
        if (typeof value === "string") return BUILTINS.str;
        if (Array.isArray(value)) return BUILTINS.list;
        if (value instanceof Tuple) return BUILTINS.tuple;
        if (value instanceof Map) return BUILTINS.dict;
        if (value instanceof Set) return BUILTINS.set;
        if (value instanceof FrozenSet) return BUILTINS.frozenset;
        if (value instanceof Range) return BUILTINS.range;
        if (value instanceof ByteArray) return BUILTINS.bytearray;
        if (value instanceof Uint8Array) return BUILTINS.bytes;
        return "object";
    }
};

const idValues = new Map();

// ---- remaining built-ins
class ByteArray extends Uint8Array {}

const accepts = fn => Object.assign(fn, { acceptsNamed: true });
const plainNamed = args => args.length && args[args.length - 1]?.constructor === Object ? args.pop() : {};
const notSupported = name => () => { throw new PythonException("NotImplementedError", `${name}() is not supported`); };

// Runs source against dict namespaces, as eval() and exec() do.
function runCode(code, globals, locals, mode) {
    const interpreter = activeInterpreter;
    const source = typeof code === "string" ? code : code.source;
    const saved = interpreter.environment;
    let parent = saved;
    if (globals) {
        parent = new Scope();
        parent.isModule = true;
        installBuiltins(parent);
        for (const [k, v] of globals) parent.set(k, v);
    }
    const scope = new Scope(parent);
    if (locals) for (const [k, v] of locals) scope.set(k, v);
    const ast = new Parser(new Lexer(mode === "eval" ? source.trim() : source).tokens).parseProgram();
    interpreter.environment = scope;
    try {
        if (mode === "eval") {
            if (ast.statements.length !== 1 || ast.statements[0].type !== "ExpressionStatement") {
                throw new PythonException("SyntaxError", "invalid syntax");
            }
            return interpreter.__evaluate(ast.statements[0].expression);
        }
        for (const statement of ast.statements) interpreter.__execute(statement);
        const target = locals ?? globals;
        for (const [k, v] of scope) target ? target.set(k, v) : saved.set(k, v);
        return null;
    } finally {
        interpreter.environment = saved;
    }
}

Object.assign(BUILTINS, EXCEPTIONS, {
    Ellipsis: { toString: () => "Ellipsis" },
    NotImplemented: { toString: () => "NotImplemented" },
    __debug__: true,
    object: objectClass,
    delattr: (object, name) => {
        const own = object instanceof PyClass ? object.namespace : object.__dict__;
        if (!own.delete(name)) throw new PythonException("AttributeError", name);
        return null;
    },
    dir: object => {
        if (object === undefined) return [...activeInterpreter.environment.keys()].sort();
        const names = new Set(object.__dict__?.keys());
        for (const cls of (object instanceof PyClass ? object : object.cls)?.mro ?? []) {
            for (const name of cls.namespace.keys()) names.add(name);
        }
        return [...names].sort();
    },
    locals: () => new Map(activeInterpreter.environment),
    globals: () => activeInterpreter.environment.moduleScope(),
    compile: (source, filename, mode) => ({ source, mode, toString: () => "<code object>" }),
    eval: (code, globals, locals) => runCode(code, globals, locals, "eval"),
    exec: (code, globals, locals) => runCode(code, globals, locals, "exec"),
    open: notSupported("open"),
    aiter: notSupported("aiter"),
    anext: notSupported("anext"),
    breakpoint: () => null,
    help: () => { process.stdout.write("Interactive help is not available.\n"); return null; },
    exit: (code = 0) => { throw new PythonException("SystemExit", code); },
    quit: (code = 0) => { throw new PythonException("SystemExit", code); },
    copyright: () => null,
    credits: () => null,
    license: () => null,
    __import__: name => activeInterpreter.__importModule(name).top,
    __build_class__: notSupported("__build_class__")
});

function installBuiltins(environment) {
    for (const [name, fn] of Object.entries(BUILTINS)) environment.set(name, fn);
}

// ---- modules and the built-in standard library subset
class PyModule {
    constructor(name, scope, directory = null) {
        this.name = name;
        this.scope = scope;
        this.directory = directory;
    }
    toString() { return `<module '${this.name}'>`; }
}

function isBuiltin(scope, key) { return Object.hasOwn(BUILTINS, key) && scope.get(key) === BUILTINS[key]; }

function toJson(value, indent, depth = 0) {
    if (value === null) return "null";
    if (typeof value === "boolean") return String(value);
    if (typeof value === "number") return String(value);
    if (value instanceof Float) return value.toString();
    if (typeof value === "string") {
        return JSON.stringify(value).replace(/[\u007f-\uffff]/g, c => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
    }
    const isMap = value instanceof Map;
    if (!isMap && !Array.isArray(value) && !(value instanceof Tuple)) {
        throw new PythonException("TypeError", "Object is not JSON serializable");
    }
    const items = isMap
        ? [...value].map(([k, v]) => `${toJson(typeof k === "string" ? k : toJson(k), null)}: ${toJson(v, indent, depth + 1)}`)
        : [...value].map(v => toJson(v, indent, depth + 1));
    const [open, close] = isMap ? ["{", "}"] : ["[", "]"];
    if (indent == null || !items.length) return open + items.join(", ") + close;
    const pad = "\n" + " ".repeat(indent * (depth + 1));
    return open + pad + items.join("," + pad) + "\n" + " ".repeat(indent * depth) + close;
}

function fromJson(text) {
    let data;
    try { data = JSON.parse(text); }
    catch (error) { throw new PythonException("ValueError", error.message); }
    const convert = v => Array.isArray(v) ? v.map(convert)
        : v && typeof v === "object" ? new Map(Object.entries(v).map(([k, x]) => [k, convert(x)])) : v;
    return convert(data);
}

// ---- bridge between Python values and JavaScript values
const jsObjects = new WeakMap();
const jsHandlers = new WeakMap();

class JsObject {
    constructor(value) { this.value = value; }
    *[Symbol.iterator]() {
        if (!this.value?.[Symbol.iterator]) throw new PythonException("TypeError", "object is not iterable");
        for (const item of this.value) yield fromJs(item);
    }
    toString() { return "<javascript object>"; }
}

function toJs(value) {
    if (value instanceof Float) return value.value;
    if (value instanceof JsObject) return value.value;
    if (value instanceof Tuple || Array.isArray(value)) return [...value].map(toJs);
    if (value instanceof Map) return Object.fromEntries([...value].map(([k, v]) => [k, toJs(v)]));
    if (value instanceof Set || value instanceof FrozenSet) return new Set([...value].map(toJs));
    if (value?.constructor === Object) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toJs(v)]));
    if (value?.jsOriginal) return value.jsOriginal;
    if (value instanceof PyFunction || value instanceof BoundMethod || value instanceof PyClass) {
        if (!jsHandlers.has(value)) jsHandlers.set(value, pythonCallback(value));
        return jsHandlers.get(value);
    }
    return value;
}

// A Python function used by the browser. Extra JavaScript arguments are dropped,
// so a click handler may be written with or without the event parameter.
function pythonCallback(value) {
    const interpreter = activeInterpreter;
    const fn = value instanceof BoundMethod ? value.functionObject : value;
    const limit = fn instanceof PyFunction && !fn.vararg
        ? fn.params.length - (value instanceof BoundMethod ? 1 : 0) : Infinity;
    return (...args) => {
        try { return toJs(interpreter.__call(value, args.slice(0, limit).map(arg => fromJs(arg)))); }
        catch (error) {
            const text = String(interpreter.__normalizeException(error));
            console.error("Python error: " + text);
            throw error;
        }
    };
}

function fromJs(value, owner) {
    if (value === undefined || value === null) return null;
    if (typeof value === "number") return Number.isInteger(value) ? value : new Float(value);
    if (typeof value === "bigint") return Number(value);
    if (typeof value === "string" || typeof value === "boolean" || value instanceof Uint8Array) return value;
    if (typeof value === "function") return wrapJsFunction(value, owner);
    if (Array.isArray(value)) return value.map(item => fromJs(item));
    // Plain data becomes a dict; anything with behaviour stays an object
    const prototype = Object.getPrototypeOf(value);
    const plain = (prototype === null || Object.getPrototypeOf(prototype) === null) &&
        Object.prototype.toString.call(value) === "[object Object]" &&
        Object.getOwnPropertyNames(value).length === Object.keys(value).length &&
        !Object.values(value).some(item => typeof item === "function");
    if (plain) return new Map(Object.entries(value).map(([k, v]) => [k, fromJs(v)]));
    if (!jsObjects.has(value)) jsObjects.set(value, new JsObject(value));
    return jsObjects.get(value);
}

function callJs(run) {
    try { return run(); }
    catch (error) {
        if (error instanceof PythonException) throw error;
        throw new PythonException("RuntimeError", `JavaScript ${error?.name ?? "Error"}: ${error?.message ?? error}`);
    }
}

function wrapJsFunction(fn, owner) {
    const source = Function.prototype.toString.call(fn);
    const isClass = /^class\b/.test(source) ||
        (/\[native code\]/.test(source) && /^[A-Z]/.test(fn.name) && !["String", "Number", "Boolean", "Symbol", "BigInt"].includes(fn.name));
    const wrapper = accepts((...args) => callJs(() => {
        const values = args.map(toJs);
        return fromJs(isClass ? Reflect.construct(fn, values) : Reflect.apply(fn, owner, values));
    }));
    wrapper.jsOriginal = fn;
    return wrapper;
}

const NATIVE_MODULES = {
    DOM: () => {
        const resolve = target => {
            if (target instanceof JsObject) return target.value;
            const found = document.querySelector(target);
            if (!found) throw new PythonException("ValueError", `no element matches '${target}'`);
            return found;
        };
        const listeners = fn => toJs(fn);
        const create = accepts((tag, ...args) => {
            const named = plainNamed(args);
            const element = document.createElement(tag);
            if (named.text !== undefined) element.textContent = pyStr(named.text);
            if (named.html !== undefined) element.innerHTML = named.html;
            if (named.id !== undefined) element.id = named.id;
            if (named.class_name !== undefined) element.className = named.class_name;
            const parent = args[0] ?? named.parent;
            if (parent != null) resolve(parent).appendChild(element);
            return fromJs(element);
        });
        const on = (target, event, handler) => {
            const attach = fn => { resolve(target).addEventListener(event, listeners(fn)); return fn; };
            return handler === undefined ? attach : (attach(handler), null);
        };
        return {
            window: fromJs(window), document: fromJs(document), console: fromJs(console),
            body: fromJs(document.body),
            select: css => fromJs(document.querySelector(css)),
            select_all: css => Array.from(document.querySelectorAll(css), element => fromJs(element)),
            get: id => fromJs(document.getElementById(id)),
            create, on,
            asset: name => new URL(name, activeInterpreter.environment.moduleScope().url).href,
            off: (target, event, handler) => { resolve(target).removeEventListener(event, listeners(handler)); return null; },
            text: (target, value) => {
                if (value === undefined) return resolve(target).textContent;
                resolve(target).textContent = pyStr(value);
                return null;
            },
            html: (target, value) => {
                if (value === undefined) return resolve(target).innerHTML;
                resolve(target).innerHTML = value;
                return null;
            },
            remove: target => { resolve(target).remove(); return null; }
        };
    },
    random: () => {
        // Mersenne Twister (MT19937), as CPython uses, so seeded runs give the same values
        const state = new Uint32Array(624);
        let index = 624, spare = null;
        const initialise = key => {
            state[0] = 19650218;
            for (let i = 1; i < 624; i++) state[i] = Math.imul(1812433253, state[i - 1] ^ (state[i - 1] >>> 30)) + i;
            let i = 1, j = 0;
            const mix = (factor, extra) => {
                state[i] = (state[i] ^ Math.imul(state[i - 1] ^ (state[i - 1] >>> 30), factor)) + extra;
                if (++i >= 624) { state[0] = state[623]; i = 1; }
            };
            for (let k = Math.max(624, key.length); k; k--) {
                mix(1664525, key[j] + j);
                j = (j + 1) % key.length;
            }
            for (let k = 623; k; k--) mix(1566083941, -i);
            state[0] = 0x80000000;
            index = 624;
        };
        const seed = value => {
            spare = null;
            let number;
            if (value === undefined || value === null) {
                initialise([...crypto.getRandomValues(new Uint32Array(8))]);
                return null;
            }
            if (typeof value === "number") number = BigInt(Math.abs(value));
            else if (typeof value === "string") {
                const bytes = new TextEncoder().encode(value);
                number = BigInt("0x0" + hexOf(bytes) + hexOf(sha512(bytes)));
            } else throw new PythonException("TypeError", "seed must be an int or str in this interpreter");
            const key = [];
            do { key.push(Number(number & 0xffffffffn)); number >>= 32n; } while (number);
            initialise(key);
            return null;
        };
        const next = () => {
            if (index >= 624) {
                for (let i = 0; i < 624; i++) {
                    const y = (state[i] & 0x80000000) | (state[(i + 1) % 624] & 0x7fffffff);
                    state[i] = state[(i + 397) % 624] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0);
                }
                index = 0;
            }
            let y = state[index++];
            y ^= y >>> 11;
            y ^= (y << 7) & 0x9d2c5680;
            y ^= (y << 15) & 0xefc60000;
            return (y ^ (y >>> 18)) >>> 0;
        };
        const unit = () => ((next() >>> 5) * 67108864 + (next() >>> 6)) / 9007199254740992;
        const fail = message => { throw new PythonException("ValueError", message); };
        const below = n => {
            const bits = n.toString(2).length;
            let result;
            do {
                if (bits <= 32) result = next() >>> (32 - bits);
                else result = next() + (next() >>> (64 - bits)) * 4294967296;
            } while (result >= n);
            return result;
        };
        const sequence = value => Array.isArray(value) || typeof value === "string" ? value : [...iterable(value)];
        const randrange = (start, stop, step = 1) => {
            if (stop === undefined) [start, stop] = [0, start];
            const count = Math.ceil((stop - start) / step);
            if (!(count > 0)) fail("empty range for randrange()");
            return start + step * below(count);
        };
        seed();
        return {
            Random: value => { const own = NATIVE_MODULES.random(); own.seed(value); return own; },
            seed, randrange,
            random: () => new Float(unit()),
            uniform: (a, b) => new Float(Number(a) + (b - a) * unit()),
            randint: (a, b) => randrange(a, b + 1),
            choice: value => {
                const items = sequence(value);
                if (!items.length) throw new PythonException("IndexError", "Cannot choose from an empty sequence");
                return items[below(items.length)];
            },
            choices: accepts((value, ...args) => {
                const named = plainNamed(args);
                const items = sequence(value);
                const count = named.k ?? 1;
                const weights = args[0] ?? named.weights;
                let totals = named.cum_weights;
                if (weights != null) {
                    let sum = 0;
                    totals = [...iterable(weights)].map(w => sum += Number(w));
                }
                return Array.from({ length: count }, () => {
                    if (!totals) return items[Math.floor(unit() * items.length)];
                    const target = unit() * Number(totals[totals.length - 1]);
                    const at = [...totals].findIndex(total => target < Number(total));
                    return items[at < 0 ? items.length - 1 : at];
                });
            }),
            shuffle: list => {
                for (let i = list.length - 1; i > 0; i--) {
                    const j = below(i + 1);
                    [list[i], list[j]] = [list[j], list[i]];
                }
                return null;
            },
            sample: accepts((value, ...args) => {
                const named = plainNamed(args);
                const k = args[0] ?? named.k;
                const items = [...sequence(value)];
                const n = items.length;
                if (k < 0 || k > n) fail("Sample larger than population or is negative");
                const setSize = 21 + (k > 5 ? 4 ** Math.ceil(Math.log(k * 3) / Math.log(4)) : 0);
                if (n <= setSize) {
                    return Array.from({ length: k }, (_, i) => {
                        const j = below(n - i);
                        const picked = items[j];
                        items[j] = items[n - i - 1];
                        return picked;
                    });
                }
                const used = new Set();
                return Array.from({ length: k }, () => {
                    let j = below(n);
                    while (used.has(j)) j = below(n);
                    used.add(j);
                    return items[j];
                });
            }),
            gauss: (mu = 0, sigma = 1) => {
                let z = spare;
                spare = null;
                if (z === null) {
                    const angle = unit() * 2 * Math.PI;
                    const radius = Math.sqrt(-2 * Math.log(1 - unit()));
                    z = Math.cos(angle) * radius;
                    spare = Math.sin(angle) * radius;
                }
                return new Float(Number(mu) + z * Number(sigma));
            }
        };
    },
};

// ---- page loader
let interpreter = null;
function engine() {
    if (!interpreter) {
        interpreter = new Interpreter();
        for (const name of ["window", "document", "console"]) interpreter.environment.set(name, fromJs(window[name]));
        interpreter.environment.set("alert", value => { window.alert(pyStr(value ?? "")); return null; });
    }
    return interpreter;
}

// Removes the indentation that comes from writing Python inside HTML
function dedent(source) {
    const lines = source.replace(/\r\n/g, "\n").split("\n");
    const indents = lines.filter(line => line.trim()).map(line => line.match(/^[ \t]*/)[0].length);
    const margin = indents.length ? Math.min(...indents) : 0;
    return lines.map(line => line.slice(margin)).join("\n");
}

function report(error) {
    if (error?.name === "SystemExit") return;
    const text = "Python " + (error instanceof PythonException ? error.toString() : `${error.name}: ${error.message}`);
    console.error(text);
    const box = document.getElementById("python-output");
    if (box) box.textContent += text + "\n";
}

async function run(source, url = document.baseURI) {
    try {
        const code = dedent(source);
        const context = { url, home: folderOf(url) };
        await preload(code, context);
        const scope = engine().environment.moduleScope();
        Object.assign(scope, context);
        scope.set("__file__", url);
        engine().run(code);
    } catch (error) { report(error); }
    finally { flush(); }
}

async function runScripts() {
    for (const tag of document.querySelectorAll('script[type="text/python"]')) {
        const src = tag.getAttribute("src");
        if (!src) { await run(tag.textContent); continue; }
        const url = new URL(src, document.baseURI);
        let source = null;
        try {
            const response = await fetch(url);
            if (response.ok) source = await response.text();
        } catch (_) { /* reported below */ }
        if (source === null) {
            report({ name: "FileNotFoundError", message: `cannot load ${src} (open the page through a web server, not file://)` });
        } else await run(source, url.href);
    }
}

window.jython = { run, ready: null };
const start = () => { window.jython.ready = runScripts(); };
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
else start();
})();
