# Jython

A Python **subset** interpreter written in JavaScript. It needs no CPython.

> Status: early release (0.1.0). Not related to the Jython project for the Java platform (jython.org).

## Node.js (18 or newer)

```
node src/node/jython.js script.py [args...]
node src/node/jython.js examples/node/hello.py Ali
```

Built-in modules: `math`, `random`, `time`, `json`, `sys`, `os`, and `javascript`
(`javascript.loads("lib.js")`). Only commonly used functions are included.

## Browser

```html
<script src="src/browser/jython.js" defer></script>
<script type="text/python" src="main.py"></script>
```

Only `random` and `DOM` are built in. `print()` writes to the console and to `#python-output` if present.

```python
import DOM

@DOM.on("#login", "click")
def login():
    DOM.console.log("clicked")
```

`DOM`: `select`, `select_all`, `get`, `create`, `text`, `html`, `remove`, `on`, `off`, `asset`,
plus `window`, `document`, `console`, `body`.

Imports: `.py` files and folders, `import file.js`, and `import "https://..."` (an extension
that CPython does not accept). A remote file resolves its own imports from its own server.

## Development

```
npm test          # Node tests, compared with saved CPython output
npm run serve     # then open the test page it prints
```

## Layout

| Path | Contents |
|---|---|
| `src/node`, `src/browser` | The two interpreters. They share most code, so fix bugs in both. |
| `tests/cases` | Python scripts and their expected output |
| `tests/web` | Browser test page |
| `examples` | Small programs |
| `docs` | Documentation website; host this folder on any static server |

## Limitations

- Integers are exact only up to 2^53.
- No `async`/`await`, `match`, or C extensions such as `numpy`.
- Many built-in methods and standard modules are missing.
- Error messages can differ from CPython, with no tracebacks.
- A long-running loop freezes the browser tab.

## Security

This is **not a sandbox**. Python code has full access to the page, or to your computer under
Node.js. Run only code you trust, and never check passwords in the browser.
