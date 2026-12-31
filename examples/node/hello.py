import sys
import javascript

lib = javascript.loads("lib.js")
name = sys.argv[1] if len(sys.argv) > 1 else "world"
print(lib.greeting(name))
