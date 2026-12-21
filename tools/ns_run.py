#!/usr/bin/env python3
"""Run a measured command with local evidence and optional W&B mirroring."""

import argparse
import json
import math
import os
from pathlib import Path
import re
import selectors
import stat
import subprocess
import sys
import time


MAX_METRIC_LOG_BYTES = 1_000_000
SAFE_NUMBER_PATTERNS = {r"\d+", r"\d+\.\d+", r"-?\d+", r"-?\d+\.\d+"}


def validate_extractor(extractor: str):
    if len(extractor) > 128:
        raise ValueError("Metric extractor is too long")
    if extractor.startswith("regex:"):
        pattern = extractor[6:]
        match = re.fullmatch(r"([A-Za-z0-9 _:=/.-]{1,64})\((.*)\)", pattern)
        if not match or match.group(2) not in SAFE_NUMBER_PATTERNS:
            raise ValueError("Only a literal prefix and one simple numeric capture are supported")
    elif extractor.startswith("json:"):
        parts = extractor[5:].split(".")
        if (not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*){0,7}", extractor[5:])
                or any(part in {"__proto__", "prototype", "constructor"} for part in parts)):
            raise ValueError("Invalid JSON metric path")
    else:
        raise ValueError("Unsupported metric extractor")


def extract_metric(output_path: Path, extractor: str, output_dir: Path):
    validate_extractor(extractor)
    root = output_dir.resolve(strict=True)
    if output_path.name != "stdout.log" or output_path.is_symlink() or output_path.resolve(strict=True).parent != root:
        raise ValueError("Metric output must be this run's regular stdout.log")
    fd = os.open(output_path, os.O_RDONLY | os.O_NOFOLLOW)
    try:
        metadata = os.fstat(fd)
        if not stat.S_ISREG(metadata.st_mode) or metadata.st_size > MAX_METRIC_LOG_BYTES:
            raise ValueError("Metric output is not a regular file or exceeds the size limit")
        with os.fdopen(fd, "rb", closefd=False) as stream:
            text = stream.read(MAX_METRIC_LOG_BYTES + 1).decode(errors="replace")
    finally:
        os.close(fd)
    if len(text) > MAX_METRIC_LOG_BYTES:
        raise ValueError("Metric output exceeds the size limit")
    if extractor.startswith("regex:"):
        matches = re.findall(extractor[6:], text)
        value = float(matches[-1]) if matches else None
        return value if value is not None and math.isfinite(value) else None
    if extractor.startswith("json:"):
        path = extractor[5:].split(".")
        for line in reversed(text.splitlines()):
            try:
                value = json.loads(line)
                for segment in path:
                    value = value[segment]
                if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value):
                    return float(value)
            except (ValueError, KeyError, TypeError):
                continue
    return None


def start_wandb(output_dir: Path):
    try:
        import wandb
    except ImportError:
        return None, "sdk-unavailable"
    settings = dict(project=os.environ.get("WANDB_PROJECT", "night-shift"),
                    group=os.environ.get("WANDB_RUN_GROUP"),
                    name=os.environ.get("WANDB_NAME"),
                    id=os.environ.get("WANDB_RUN_ID"),
                    resume="allow", dir=str(output_dir),
                    settings=wandb.Settings(init_timeout=10))
    try:
        return wandb.init(**settings, mode=os.environ.get("WANDB_MODE", "offline")), "online"
    except Exception:
        try:
            return wandb.init(**settings, mode="offline"), "offline"
        except Exception:
            return None, "unavailable"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--output-dir", required=True)
    parser.add_argument("--metric", required=True)
    parser.add_argument("command", nargs=argparse.REMAINDER)
    args = parser.parse_args()
    command = args.command[1:] if args.command[:1] == ["--"] else args.command
    if not command:
        parser.error("command required")
    validate_extractor(args.metric)
    output_dir = Path(args.output_dir).resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    os.chmod(output_dir, 0o700)
    run, wandb_status = start_wandb(output_dir)
    started = time.monotonic()
    secrets = [value.encode() for key in ("WANDB_API_KEY", "ZOTERO_API_KEY", "GITHUB_TOKEN") if (value := os.environ.get(key))]
    def scrub(chunk: bytes):
        for secret in secrets:
            chunk = chunk.replace(secret, b"[REDACTED]")
        return chunk
    with (output_dir / "stdout.log").open("xb") as stdout_file, (output_dir / "stderr.log").open("xb") as stderr_file:
        child = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        selector = selectors.DefaultSelector()
        selector.register(child.stdout, selectors.EVENT_READ, (stdout_file, sys.stdout.buffer))
        selector.register(child.stderr, selectors.EVENT_READ, (stderr_file, sys.stderr.buffer))
        pending = {child.stdout: bytearray(), child.stderr: bytearray()}
        while selector.get_map():
            for key, _ in selector.select():
                chunk = os.read(key.fd, 65536)
                file, echo = key.data
                if not chunk:
                    if pending[key.fileobj]:
                        clean = scrub(bytes(pending[key.fileobj]))
                        file.write(clean)
                        echo.write(clean)
                    selector.unregister(key.fileobj)
                    continue
                pending[key.fileobj].extend(chunk)
                while b"\n" in pending[key.fileobj]:
                    line, _, rest = pending[key.fileobj].partition(b"\n")
                    pending[key.fileobj] = bytearray(rest)
                    clean = scrub(bytes(line) + b"\n")
                    file.write(clean)
                    echo.write(clean)
                file.flush()
                echo.flush()
        code = child.wait()
    value = extract_metric(output_dir / "stdout.log", args.metric, output_dir)
    metric_name = os.environ.get("NIGHT_SHIFT_METRIC", "metric")
    record = {"metric": metric_name, "value": value, "seed": os.environ.get("NIGHT_SHIFT_SEED"),
              "code": code, "wallSeconds": time.monotonic() - started, "wandb": wandb_status}
    with (output_dir / "metrics.jsonl").open("x") as metric_file:
        metric_file.write(json.dumps(record) + "\n")
    with (output_dir / "result.json").open("x") as result_file:
        result_file.write(json.dumps(record, indent=2) + "\n")
    for name in ("metrics.jsonl", "result.json", "stdout.log", "stderr.log"):
        os.chmod(output_dir / name, 0o600)
    if run is not None:
        try:
            if value is not None:
                run.log({metric_name: value})
            run.finish()
        except Exception:
            pass
    if value is not None:
        print(json.dumps({metric_name: value}))
    return code


if __name__ == "__main__":
    raise SystemExit(main())
