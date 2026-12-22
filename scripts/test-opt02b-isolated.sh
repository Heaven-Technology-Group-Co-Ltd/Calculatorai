#!/usr/bin/env bash
# Run the reviewed OPT-02B candidate harness without credentials or egress.
# Dependencies must be installed from the lockfile before invoking this gate.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
deps="$(realpath "$root/node_modules")"
node="$(realpath "$(command -v node)")"
command -v bwrap >/dev/null
test -f "$deps/vitest/vitest.mjs"
test -f "$root/src/app/api/analytics/report/route.test.ts"
# Vite needs a temporary config location; the dependency mount remains read-only.
mkdir -p "$deps/.vite-temp"
filter="$(mktemp)"
trap 'rm -f -- "$filter"' EXIT

# Fail closed if any syscall cannot be resolved or the seccomp filter cannot
# be assembled. Deny network sockets/connect and io_uring bypass paths.
python3 - "$filter" <<'PY'
import ctypes as c
import errno
import sys

lib = c.CDLL("libseccomp.so.2")
lib.seccomp_init.argtypes = [c.c_uint32]
lib.seccomp_init.restype = c.c_void_p
lib.seccomp_rule_add.argtypes = [c.c_void_p, c.c_uint32, c.c_int, c.c_uint]
lib.seccomp_syscall_resolve_name.argtypes = [c.c_char_p]
lib.seccomp_syscall_resolve_name.restype = c.c_int
lib.seccomp_export_bpf.argtypes = [c.c_void_p, c.c_int]
lib.seccomp_release.argtypes = [c.c_void_p]
ctx = lib.seccomp_init(0x7FFF0000)
if not ctx:
    raise RuntimeError("seccomp initialization failed")
try:
    for name in (b"socket", b"connect", b"io_uring_setup", b"io_uring_enter", b"io_uring_register"):
        syscall = lib.seccomp_syscall_resolve_name(name)
        if syscall < 0 or lib.seccomp_rule_add(ctx, 0x00050000 | errno.EPERM, syscall, 0) != 0:
            raise RuntimeError("unable to deny " + name.decode())
    with open(sys.argv[1], "wb") as output:
        if lib.seccomp_export_bpf(ctx, output.fileno()) != 0:
            raise RuntimeError("seccomp export failed")
finally:
    lib.seccomp_release(ctx)
PY

exec 9<"$filter"
# No repository credentials, checkout metadata, home, runner env, or host
# /run is mounted. The pre-flight test checks the environment and EPERM.
bwrap --clearenv --unshare-pid --unshare-ipc --die-with-parent --cap-drop ALL --seccomp 9 \
  --ro-bind /usr /usr --ro-bind /lib /lib --ro-bind /lib64 /lib64 --ro-bind "$node" /node \
  --proc /proc --dev /dev --tmpfs /tmp --dir /tmp/home --dir /work \
  --ro-bind "$root/src" /work/src --ro-bind "$root/package.json" /work/package.json \
  --ro-bind "$root/tsconfig.json" /work/tsconfig.json \
  --ro-bind "$root/vitest.opt02b.config.mjs" /work/vitest.opt02b.config.mjs \
  --ro-bind "$deps" /deps --tmpfs /deps/.vite-temp --symlink /deps /work/node_modules --chdir /work \
  --setenv OPT02B_MODE candidate --setenv TZ UTC --setenv LANG C.UTF-8 \
  --setenv HOME /tmp/home --setenv PATH /usr/bin:/bin \
  -- /node /deps/vitest/vitest.mjs run --config /work/vitest.opt02b.config.mjs \
    /work/src/app/api/analytics/report/route.test.ts --maxWorkers 1 --reporter=dot </dev/null
