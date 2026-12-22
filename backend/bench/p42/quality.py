def valid(window, count):
    if window["errors"] or window["dropped"]:
        return False
    if not count:
        return window["ok"] == window["sent"] > 0
    if window["ok"] != count or window["sent"] != count:
        return False
    return timing_valid(window)


def timing_valid(window):
    if "scheduledMs" not in window or window["inflight"]:
        return False
    p50, p95, p99 = window["lag"]
    return 0 <= p50 <= p95 <= 2 and p95 <= p99 <= 5 and window["maxLag"] <= 100


def pair_valid(pair, count):
    return all(valid(pair[reader], count) for reader in ("rust", "ts"))
