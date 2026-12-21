import argparse
import json
from pathlib import Path


def valid(window, count):
    return (window["ok"] == count and not window["errors"] and not window["dropped"]
            and window["sent"] == count)


def describe(window, cpu_price, memory_price):
    cost = (window["reserved_core_h_M"] * cpu_price
            + window["reserved_GiBh_M"] * memory_price)
    p50, p95, p99 = window["ms"]
    return (f'{window["ok"]} | {window["errors"]}/{window["dropped"]} | '
            f'{window["rps"]:.1f} | {p50}/{p95}/{p99} | {window["lag"][1]} | '
            f'{window["cpu_s_M"]:.2f} | {window["peak_sample_MiB"]:.1f} | {cost:.6f}')


def summarize(events, cpu_price, memory_price):
    print(f"Scenario per hour, CPU {cpu_price}, GiB {memory_price}")
    print("|Stage|Reader|OK|Errors/drops|RPS|p50/95/99 ms|Lag p95 ms|CPU s/M|RSS MiB|Cost/M|")
    print("|---|---|---:|---:|---:|---:|---:|---:|---:|---:|")
    stages = {}
    for entry in events:
        if "begin" in entry:
            stages[entry["begin"]] = entry
        if "end" not in entry:
            continue
        label = entry["end"]
        profile = stages.pop(label)
        count = profile["duration"] * profile["rate"]
        for reader in ["rust", "ts"]:
            window = entry[reader]
            mark = "" if valid(window, count or window["sent"]) else " INVALID"
            print(f"|{label}{mark}|{reader}|{describe(window, cpu_price, memory_price)}|")
    print("Last event", events[-1]["time"], events[-1].get("finished", "incomplete"))
    if stages:
        print("Unfinished", list(stages))
    if any("failed" in entry for entry in events):
        raise RuntimeError("experiment failed, inspect events.jsonl")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("directory", type=Path)
    parser.add_argument("--core-hour", type=float, required=True)
    parser.add_argument("--gib-hour", type=float, required=True)
    args = parser.parse_args()
    lines = (args.directory/"events.jsonl").read_text().splitlines()
    summarize([json.loads(line) for line in lines], args.core_hour, args.gib_hour)
