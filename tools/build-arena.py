#!/usr/bin/env python3
"""build-arena.py — 生成 web/seed/arena.json：Arena 智能体榜快照。

综合指数 = Agent Arena Index（agent_capability 表的 overall 分数）；分项取同表 chat / code / work。
另取：agent_task_outcome（任务完成）、agent_praise_complaint（好评率）、agent_steerability（可控性）、
agent_bash_reliability（Bash 恢复率）、agent_tool_hallucination（工具幻觉率，越低越好）、
agent（净改进率、每任务成本与输出 token 的中位数）。

数据源：Arena 官方 HF 数据集 lmarena-ai/leaderboard-dataset 的 latest 快照。
arena.ai 网页对自动访问有 Cloudflare 拦截，所以不直接抓网页。
镜像：hf-mirror.com 优先，huggingface.co 兜底。依赖：pip install pyarrow

用法：python tools/build-arena.py
"""
import io
import json
import os
import time
import urllib.request

import pyarrow.parquet as pq

REPO = "lmarena-ai/leaderboard-dataset"
HOSTS = ["https://hf-mirror.com", "https://huggingface.co"]
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "web", "seed", "arena.json")
TABLES = ["agent_capability", "agent", "agent_task_outcome", "agent_praise_complaint",
          "agent_steerability", "agent_bash_reliability", "agent_tool_hallucination"]


def read_table(name):
    last = None
    for host in HOSTS:
        url = "%s/datasets/%s/resolve/main/%s/latest-00000-of-00001.parquet" % (host, REPO, name)
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=120) as r:
                blob = r.read()
            print("ok   %-26s %s" % (name, host))
            return pq.read_table(io.BytesIO(blob)).to_pylist()
        except Exception as e:  # noqa: BLE001 - 换下一个镜像
            last = e
            print("try  %-26s %s -> %s" % (name, host, e))
    raise RuntimeError("%s 下载失败: %s" % (name, last))


def by_model(rows, cat="overall"):
    out = {}
    for r in rows:
        if r.get("category", "overall") == cat and r.get("model_name"):
            out.setdefault(r["model_name"], r)
    return out


def num(v, nd=4):
    return None if v is None else round(float(v), nd)


def main():
    t = {n: read_table(n) for n in TABLES}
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
    if len(models) < 10:
        raise RuntimeError("只解析到 %d 个模型，放弃写入" % len(models))

    publish = ranked[0].get("leaderboard_publish_date") or ""
    doc = {
        "fetchedAt": int(time.time() * 1000),
        "data": {
            "meta": {
                "source": "https://arena.ai/leaderboard/agent",
                "dataset": "https://huggingface.co/datasets/" + REPO,
                "updated": publish,
                "count": len(models),
            },
            "models": models,
        },
    }
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, separators=(",", ":"))
    for key in ("idx", "chat", "code", "work", "task", "net", "praise", "steer", "bash", "halluc", "cost", "tok"):
        print("%-7s matched %d/%d" % (key, sum(1 for m in models if m.get(key) is not None), len(models)))
    print("wrote %s: %d models, updated %s" % (OUT, len(models), publish))


if __name__ == "__main__":
    main()
