"""Loopback staging adapter for the pinned SearXNG Crossref and Wikimedia engines."""
import json
import sys
import time
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import urlsplit

from flask import Flask
from searx import settings
from searx.search import initialize, Search
from searx.search.models import EngineRef, SearchQuery

app = Flask(__name__)
ENGINES = {"crossref":"science","wikibooks":"general","wikipedia":"general"}
last_call = 0.0

def initialize_search():
    settings["general"]["contact_url"] = "https://brrrr-community-stage.gilmer-research-dev.workers.dev"
    engines = [dict(entry, disabled=False) for entry in settings["engines"] if entry["name"] in ENGINES]
    for engine in engines:
        if engine["name"] == "wikipedia":
            engine["display_type"] = ["list"]
    initialize(engines,
               check_network=False, enable_metrics=False)

def discover(query):
    if not isinstance(query, str) or not 1 <= len(query.strip()) <= 180:
        raise ValueError("Invalid public research query")
    with app.test_request_context("/search"):
        result = Search(SearchQuery(query, [EngineRef(name, category) for name,category in ENGINES.items()], lang="en", timeout_limit=8)).search()
    now = datetime.now(timezone.utc).isoformat()
    links = []
    for row in result.get_ordered_results()[:5]:
        item = row if isinstance(row, dict) else row.as_dict()
        url = item.get("url", "")
        if urlsplit(url).scheme == "https":
            links.append(dict(title=str(item.get("title", ""))[:250], source=url, retrievedAt=now,
                              publisher=str(item.get("engine") or "SearXNG"), limitation="Discovery result. Verify the underlying publication and its license."))
    if not links and result.unresponsive_engines:
        raise RuntimeError("Search provider unavailable")
    return {"results": links, "retrievedAt": now}

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        global last_call
        try:
            if self.path != "/search" or self.headers.get("Origin"):
                status, body = 403, {"error": "Private service only"}
            elif time.monotonic() - last_call < 2:
                status, body = 429, {"error": "Retry later"}
            else:
                count = int(self.headers.get("Content-Length", 0))
                if not 0 < count <= 2048:
                    raise ValueError()
                last_call = time.monotonic()
                body = discover(json.loads(self.rfile.read(count))["query"])
                status = 200
        except (ValueError, KeyError, TypeError):
            status, body = 400, {"error": "Invalid search request"}
        except Exception:
            status, body = 503, {"error": "Search provider unavailable"}
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

if __name__ == "__main__":
    initialize_search()
    if len(sys.argv) > 1:
        print(json.dumps(discover(" ".join(sys.argv[1:]))))
    else:
        HTTPServer(("127.0.0.1", 18483), Handler).serve_forever()
