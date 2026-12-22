import datetime as dt
import json
import os
from pathlib import Path
import subprocess as sp
import sys
import socket
import time
import urllib.request
import psutil
import win32api
import win32job as job
import win32con
import traceback
from quality import pair_valid

LAB = Path(__file__).resolve().parent
ROOT = LAB.parents[2]
WORK = ROOT / ".wrangler/p42"
PORT = {"rust": 18421, "ts": 18422}
COMMAND = {"rust": [ROOT / "backend/target/release/examples/p42.exe"],
           "ts": ["node", WORK / "server.cjs"]}
OUT = ROOT / "backend/evidence" / time.strftime("p42-%Y%m%d-%H%M%S")
OUT.mkdir(parents=True)
LOG = (OUT / "stderr.log").open("w")
JOBS = []


def event(**fields):
    with (OUT / "events.jsonl").open("a") as stream:
        print(json.dumps(dict(time=dt.datetime.now().astimezone().isoformat(), **fields)), file=stream)


def constrain(pid, mib):
    limit = job.CreateJobObject(None, f"P42-{os.getpid()}-{pid}")
    JOBS.append(limit)
    kind = job.JobObjectExtendedLimitInformation
    config = job.QueryInformationJobObject(limit, kind)
    config["BasicLimitInformation"]["LimitFlags"] = (
        job.JOB_OBJECT_LIMIT_PROCESS_MEMORY | job.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE)
    config["ProcessMemoryLimit"] = mib * 1024**2
    job.SetInformationJobObject(limit, kind, config)
    if job.QueryInformationJobObject(limit, kind)["ProcessMemoryLimit"] != mib * 1024**2:
        raise RuntimeError("memory cap mismatch")
    access = win32con.PROCESS_SET_QUOTA | win32con.PROCESS_TERMINATE
    job.AssignProcessToJobObject(limit, win32api.OpenProcess(access, False, pid))


def launch(command, core, stdout, mib, paced=False):
    priority = sp.NORMAL_PRIORITY_CLASS if paced else sp.BELOW_NORMAL_PRIORITY_CLASS
    child = sp.Popen(command, stdin=sp.DEVNULL, stdout=stdout, stderr=LOG,
                     creationflags=sp.CREATE_NO_WINDOW | priority)
    try:
        constrain(child.pid, mib)
        psutil.Process(child.pid).cpu_affinity([core, core+1] if paced else [core])
        return child
    except Exception:
        child.kill()
        child.wait()
        raise


def start(name, core):
    before = time.perf_counter()
    server = launch(COMMAND[name], core, sp.DEVNULL, 256)
    client = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    while server.poll() is None and time.perf_counter() - before < 5:
        try:
            with socket.create_connection(("127.0.0.1", PORT[name]), timeout=.01):
                pass
            with client.open(f"http://127.0.0.1:{PORT[name]}/api/status", timeout=1) as reply:
                report = json.load(reply)
                if reply.headers["Cache-Control"] != "no-store":
                    raise ValueError("cache policy")
            event(server=name, pid=server.pid, cold_ms=1000*(time.perf_counter()-before))
            for key in ("observedAt", "timestamp", "totalLatencyMs"):
                del report["data"][key]
            return psutil.Process(server.pid), report
        except OSError:
            time.sleep(.01)
    raise RuntimeError(f"{name} unavailable")


def cpu(process):
    times = process.cpu_times()
    return times.user + times.system


def capture(path, server, baseline, peak):
    with path.open() as stream:
        sample = json.loads(stream.readlines()[-1])
    if not sample["ok"]:
        raise RuntimeError("zero valid responses")
    scale = 1e6 / sample["ok"]
    elapsed = sample["elapsed"]
    used = cpu(server) - baseline
    sample.update(rps=sample["ok"]/sample["elapsed"], cpu_s_M=used*scale,
                  reserved_GiBh_M=elapsed*scale*.25/3600, peak_sample_MiB=peak,
                  reserved_core_h_M=elapsed*scale/3600)
    return sample


def monitor(clients, servers, peaks, started, duration):
    checkpoint = 0
    while any(child.poll() is None for child in clients.values()):
        elapsed = time.perf_counter() - started
        if elapsed > duration + 10 or (OUT/"STOP").exists():
            raise RuntimeError("interrupted or exceeded duration")
        usage = {}
        for name, server in servers.items():
            rss = server.memory_info().rss/2**20
            peaks[name] = max(peaks[name], rss)
            usage[name] = dict(rss=rss, cpu=cpu(server), affinity=server.cpu_affinity())
        if elapsed >= checkpoint:
            event(sample=elapsed, usage=usage)
            checkpoint = elapsed + 60
        time.sleep(.1 if duration < 60 else 1)
    if any(child.returncode for child in clients.values()):
        raise RuntimeError("generator failed")


def stage(servers, label, duration, rate, width, swap):
    event(begin=label, duration=duration, rate=rate, width=width, swap=swap)
    clients, paths, bases, peaks = {}, {}, {}, {}
    started = time.perf_counter()
    for index, (name, server) in enumerate(servers.items()):
        offset = index ^ swap
        server.cpu_affinity([4 + 2*offset])
        paths[name] = OUT / f"{label}-{name}.jsonl"
        bases[name] = cpu(server)
        peaks[name] = 0
        command = ["node", LAB/"load.mjs", str(PORT[name]), str(duration), str(rate), str(width)]
        if rate:
            command = [ROOT / "backend/target/release/examples/p42_paced.exe",
                       str(PORT[name]), str(duration), str(rate)]
        with paths[name].open("w") as stream:
            clients[name] = launch(command, 8 + 2*offset, stream, 512, paced=bool(rate))
    monitor(clients, servers, peaks, started, duration)
    pair = {k: capture(paths[k], v, bases[k], peaks[k]) for k, v in servers.items()}
    event(end=label, **pair)
    if not pair_valid(pair, duration * rate):
        event(invalid=label)


def run(mode):
    event(mode=mode, pid=os.getpid(), revision=sp.check_output(
        ["git", "rev-parse", "HEAD"], cwd=ROOT, creationflags=sp.CREATE_NO_WINDOW, text=True).strip())
    rust, reference = start("rust", 4)
    ts, candidate = start("ts", 6)
    if candidate != reference or not reference["success"]:
        raise ValueError("contract mismatch")
    servers = {"rust": rust, "ts": ts}
    if mode == "pilot":
        stage(servers, "warm", 3, 100, 1, 0)
        for index, rate in enumerate([50, 100, 200]):
            stage(servers, f"load-{rate}", 10, rate, 1, index % 2)
        for index, width in enumerate([1, 8, 32]):
            stage(servers, f"stress-{width}", 10, 0, width, index % 2)
    elif mode == "full":
        for trial in range(3):
            for index in range(3):
                rate = [50, 100, 200][(index+trial) % 3]
                label = f"trial-{trial+1}-{rate}"
                swap = trial % 2
                stage(servers, "warm-"+label, 300, rate, 1, swap)
                stage(servers, label, 1200, rate, 1, swap)
        for index, width in enumerate([1, 8, 32]):
            stage(servers, f"stress-{width}", 30, 0, width, index % 2)
        stage(servers, "recovery", 60, 100, 1, 0)
        stage(servers, "soak", 86400, 20, 1, 0)
    else:
        raise ValueError("select pilot or full")
    event(finished=mode)


try:
    run(sys.argv[1])
except Exception:
    event(failed=traceback.format_exc())
    raise
finally:
    for limit in JOBS:
        limit.Close()
    LOG.close()
