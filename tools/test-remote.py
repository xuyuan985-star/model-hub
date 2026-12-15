"""Offline IPC smoke test. Run dart build cli in the staged model-hub/remote
folder, then python tools/test-remote.py <native path to lingda_remote>.
The scan parser is real. No resolve or claim is attempted.
"""
import json
from pathlib import Path
import subprocess
import sys
from threading import Timer

link = "https://remote.invalid/pair#v1." + "A"*43
child = subprocess.Popen([str(Path(sys.argv[1]).resolve())], stdin=subprocess.PIPE,
                         stdout=subprocess.PIPE, encoding="utf8", text=True)
timer = Timer(15, child.kill)
timer.start()


def send(data):
    child.stdin.write(json.dumps(data) + "\n")
    child.stdin.flush()


def call(op, **data):
    send({"op": op, "id": 7, "data": data})
    while True:
        line = child.stdout.readline()
        assert line and "A"*43 not in line, op
        output = json.loads(line)
        if "save" in output:
            send({"ack": output["save"], "ok": True})
        if "id" in output:
            assert output["id"] == 7
            return output.get("result", output.get("error"))


try:
    assert call("init")["phase"] == "idle"
    assert call("inspect", text=link[:-1]) == "PAIRING_SCAN_INVALID"
    state = call("inspect", text=link)
    assert state["phase"] == "server" and state["server"] == "https://remote.invalid"
    assert call("cancel")["phase"] == "idle"
    assert call("rpc", method="session/list") == "NOT_CONNECTED"
    assert call("init", target={"binding": "synthetic", "auto": False})["phase"] == "disconnected"
    assert call("inspect", text=link) == "ALREADY_PAIRED"
    assert call("forget")["phase"] == "idle"
    print("Remote IPC, pairing parser, cancellation and unpaired calls OK")
finally:
    child.stdin.close()
    child.wait(timeout=15)
    timer.cancel()
