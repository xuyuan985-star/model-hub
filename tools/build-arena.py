#!/usr/bin/env python3
"""build-arena.py — 生成 web/seed/arena.json：Arena 智能体榜快照。

综合指数 = Agent Arena Index（agent_capability 表的 overall 分数）；分项取同表 chat / code / work。
另取：agent_task_outcome（任务完成）、agent_praise_complaint（好评率）、agent_steerability（可控性）、
agent_bash_reliability（Bash 恢复率）、agent_tool_hallucination（工具幻觉率，越低越好）、
agent（净改进率、每任务成本与输出 token 的中位数）。

数据源：Arena 官方 HF 数据集 lmarena-ai/leaderboard-dataset 的 latest 快照。
arena.ai 网页对自动访问有 Cloudflare 拦截，所以不直接抓网页。
镜像：官方清单固定版本与 SHA256，镜像仅补同一文件。依赖：pip install pyarrow

用法：python tools/build-arena.py
"""
import datetime
import hashlib
import io
import math
import re
import tempfile
from concurrent.futures import ThreadPoolExecutor
import json
import os
import time
import urllib.request

import pyarrow.parquet as pq

REPO = "lmarena-ai/leaderboard-dataset"
HOSTS = ["https://huggingface.co", "https://hf-mirror.com"]
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "web", "seed", "arena.json")
TABLES = ["agent_capability", "agent", "agent_task_outcome", "agent_praise_complaint",
          "agent_steerability", "agent_bash_reliability", "agent_tool_hallucination"]


def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Cache-Control": "no-cache"})
    with urllib.request.urlopen(req, timeout=35) as r:
        return r.read(16 << 20)


def read_table(name, revision, files):
    path = name + "/latest-00000-of-00001.parquet"
    expected = files[path]["lfs"]["sha256"]
    for host in HOSTS:
        try:
            blob = fetch(f"{host}/datasets/{REPO}/resolve/{revision}/{path}")
            if hashlib.sha256(blob).hexdigest() != expected:
                raise ValueError("stale or corrupt mirror")
            rows = pq.ParquetFile(io.BytesIO(blob)).read().to_pylist()
            dates = [datetime.date.fromisoformat(str(r["leaderboard_publish_date"])) for r in rows]
            latest = max(dates)
            if latest > datetime.datetime.now(datetime.timezone.utc).date():
                raise ValueError("future date")
            rows = [r for r, day in zip(rows, dates) if day == latest]
            print(name, host, latest, len(rows), expected[:12])
            return rows
        except Exception as exc:
            print("retry", name, host, type(exc).__name__)
    raise RuntimeError(name + " unavailable or invalid")


def by_model(rows, cat="overall"):
    out = {}
    for r in rows:
        if r.get("category", "overall") == cat:
            name = r.get("model_name")
            if not isinstance(name, str) or not name.strip() or name != name.strip():
                raise ValueError("invalid model name")
            if r["model_name"] in out:
                raise ValueError("duplicate model in " + cat)
            out[r["model_name"]] = r
    return out


def num(v, nd=4):
    return None if v is None else round(float(v), nd)


def main():
    manifest = json.loads(fetch(HOSTS[0] + "/api/datasets/" + REPO + "?blobs=true"))
    rev = manifest["sha"]
    if not re.fullmatch("[a-f0-9]{40}", rev):
        raise ValueError("invalid revision")
    files = {item["rfilename"]: item for item in manifest["siblings"]}
    with ThreadPoolExecutor(4) as pool:
        t = dict(zip(TABLES, pool.map(lambda name: read_table(name, rev, files), TABLES)))
    cap = t["agent_capability"]
    cap_o = by_model(cap, "overall")
    cap_c = by_model(cap, "chat")
    cap_k = by_model(cap, "code")
    cap_w = by_model(cap, "work")
    agent = by_model(t["agent"])
    task = by_model(t["agent_task_outcome"])
    praise = by_model(t["agent_praise_complaint"])
    steer = by_model(t["agent_steerability"])
    bash = by_model(t["agent_bash_reliability"])
    hal = by_model(t["agent_tool_hallucination"])

    ranked = sorted(cap_o.values(), key=lambda r: r.get("rank") if r.get("rank") is not None else 9999)
    models = []
    for r in ranked:
        n = r["model_name"]
        a = agent.get(n, {})
        tok = a.get("output_tokens_per_task_p50")
        models.append({
            "name": n,
            "org": r.get("organization"),
            "lic": r.get("license"),
            "rank": r.get("rank"),
            "sess": None if r.get("session_count") is None else int(r["session_count"]),
            "idx": num(r.get("index_score"), 2),
            "idxLo": num(r.get("index_score_ci_lower"), 2),
            "idxHi": num(r.get("index_score_ci_upper"), 2),
            "chat": num(cap_c.get(n, {}).get("index_score"), 2),
            "code": num(cap_k.get(n, {}).get("index_score"), 2),
            "work": num(cap_w.get(n, {}).get("index_score"), 2),
            "task": num(task.get(n, {}).get("index_score"), 2),
            "net": num(a.get("score")),
            "praise": num(praise.get(n, {}).get("score")),
            "steer": num(steer.get(n, {}).get("score")),
            "bash": num(bash.get(n, {}).get("score")),
            "halluc": num(hal.get(n, {}).get("score")),
            "cost": num(a.get("cost_per_task_p50")),
            "tok": None if tok is None else int(round(tok)),
        })
    if len(models) < 20 or any(type(m["rank"]) is not int or m["rank"] < 1 or
                               m["idx"] is None or not math.isfinite(m["idx"]) for m in models):
        raise RuntimeError("只解析到 %d 个模型，放弃写入" % len(models))

    if models[0]["rank"] != 1 or len(models) < max(m["rank"] for m in models):
        raise ValueError("incomplete overall ranking")
    publish = str(ranked[0]["leaderboard_publish_date"])
    dates = {k: str(v[0]["leaderboard_publish_date"]) for k, v in t.items()}
    if os.path.exists(OUT):
        with open(OUT, encoding="utf8") as f:
            previous = json.load(f)["data"]
        meta = previous["meta"]
        if publish < meta["updated"] or any(dates[k] < v for k, v in meta.get("dates", {}).items()):
            raise ValueError("source regressed")
        if previous["models"] == models:
            print("unchanged content; preserving previous snapshot", publish)
            return
    doc = {
        "fetchedAt": int(time.time() * 1000),
        "data": {
            "meta": {
                "source": "https://arena.ai/leaderboard/agent",
                "dataset": "https://huggingface.co/datasets/" + REPO,
                "updated": publish, "dates": dates, "revision": rev,
                "count": len(models),
            },
            "models": models,
        },
    }
    body = json.dumps(doc, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    for key in ("chat", "code", "work", "task", "net", "praise", "steer", "bash", "halluc", "cost", "tok"):
        if not any(m[key] is not None for m in models):
            raise ValueError("empty metric: " + key)
    with tempfile.NamedTemporaryFile("w", dir=os.path.dirname(OUT), encoding="utf8", delete=False) as f:
        f.write(body)
    os.replace(f.name, OUT)
    for key in ("idx", "chat", "code", "work", "task", "net", "praise", "steer", "bash", "halluc", "cost", "tok"):
        print("%-7s matched %d/%d" % (key, sum(1 for m in models if m.get(key) is not None), len(models)))
    print("wrote %s: %d models, updated %s" % (OUT, len(models), publish))


if __name__ == "__main__":
    main()
