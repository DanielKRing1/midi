"""Server adapter: live OS memory counters of this host, not a remote browser device."""
import json
import time
import psutil

memory = psutil.virtual_memory()
print(json.dumps({"scope": "helper-host", "totalBytes": memory.total,
                  "availableBytes": memory.available, "freeBytes": memory.free,
                  "measuredAtMs": int(time.time() * 1000)}))
