// Small local web server for development: node scripts/serve.js [port]
const fs = require("fs");
const http = require("http");
const path = require("path");

const root = path.resolve(__dirname, "..");
const port = Number(process.argv[2]) || 8000;
const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css" };

http.createServer((request, response) => {
    let file;
    try { file = path.join(root, decodeURIComponent(new URL(request.url, "http://localhost").pathname)); }
    catch (_) { response.writeHead(400).end(); return; }
    if (file !== root && !file.startsWith(root + path.sep)) { response.writeHead(403).end(); return; }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) {
        if (!request.url.endsWith("/")) { response.writeHead(301, { Location: request.url + "/" }).end(); return; }
        file = path.join(file, "index.html");
    }
    fs.readFile(file, (error, data) => {
        if (error) { response.writeHead(404).end("Not found"); return; }
        response.writeHead(200, { "Content-Type": `${types[path.extname(file)] || "text/plain"}; charset=utf-8` }).end(data);
    });
}).listen(port, "127.0.0.1", () => {
    console.log(`Docs:    http://localhost:${port}/docs/`);
    console.log(`Tests:   http://localhost:${port}/tests/web/`);
    console.log(`Example: http://localhost:${port}/examples/browser/`);
});
