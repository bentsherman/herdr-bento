# Prints Claude Code's account usage (the `get_usage` control request) as JSON.
# Starts a promptless `claude` in a scratch folder: no model call, no hooks, no MCP servers, no saved session.
import json, os, shutil, subprocess, sys, tempfile

REQUESTS = [
    {"type": "control_request", "request_id": "init", "request": {"subtype": "initialize"}},
    {"type": "control_request", "request_id": "usage", "request": {"subtype": "get_usage", "skipBehaviors": True}},
]

def main():
    env = dict(os.environ, ENABLE_CLAUDEAI_MCP_SERVERS="false")
    with tempfile.TemporaryDirectory() as cwd:
        p = subprocess.Popen(
            [shutil.which("claude") or os.path.expanduser("~/.local/bin/claude"), "-p", "--verbose",
             "--input-format", "stream-json", "--output-format", "stream-json",
             "--no-session-persistence", "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}',
             "--settings", '{"disableAllHooks":true}'],
            cwd=cwd, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
        try:
            for r in REQUESTS:
                p.stdin.write(json.dumps(r) + "\n")
            p.stdin.flush()
            for line in p.stdout:
                try:
                    m = json.loads(line)
                except ValueError:
                    continue
                res = m.get("response") or {}
                if m.get("type") == "control_response" and res.get("request_id") == "usage":
                    if res.get("subtype") != "success":
                        sys.exit(f"get_usage failed: {res.get('error')}")
                    print(json.dumps(res.get("response")))
                    return
            sys.exit("claude exited without answering")
        finally:
            p.kill()
            p.wait()

main()
