#!/usr/bin/env python3
"""Serve www/ on http://127.0.0.1:8777 for browser testing."""
import http.server, functools, os, sys
port = int(sys.argv[1]) if len(sys.argv) > 1 else 8777
root = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'www')
h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=root)
http.server.ThreadingHTTPServer(('127.0.0.1', port), h).serve_forever()
