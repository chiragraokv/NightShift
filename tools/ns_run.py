#!/usr/bin/env python3
"""Run a measured command with local evidence and optional W&B mirroring."""

import argparse
import json
import os
from pathlib import Path
import re
import selectors
import subprocess
import sys
import time


def extract_metric(output_path: Path, extractor: str):
    text = output_path.read_text(errors="replace")
    if extractor.startswith("regex:"):
        matches = re.findall(extractor[6:], text)
        return float(matches[-1]) if matches else None
    if extractor.startswith("json:"):
        path = extractor[5:].split(".")
        for line in reversed(text.splitlines()):
            try:
                value = json.loads(line)
                for segment in path:
                    value = value[segment]
                if isinstance(value, (int, float)):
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
    output_dir = Path(args.output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)
    os.chmod(output_dir, 0o700)
    run, wandb_status = start_wandb(output_dir)
    started = time.monotonic()
    secrets = [value.encode() for key in ("WANDB_API_KEY", "ZOTERO_API_KEY", "GITHUB_TOKEN") if (value := os.environ.get(key))]
    def scrub(chunk: bytes):
        for secret in secrets:
            chunk = chunk.replace(secret, b"[REDACTED]")
        return chunk
    with (output_dir / "stdout.log").open("wb") as stdout_file, (output_dir / "stderr.log").open("wb") as stderr_file:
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
    value = extract_metric(output_dir / "stdout.log", args.metric)
    metric_name = os.environ.get("NIGHT_SHIFT_METRIC", "metric")
    record = {"metric": metric_name, "value": value, "seed": os.environ.get("NIGHT_SHIFT_SEED"),
              "code": code, "wallSeconds": time.monotonic() - started, "wandb": wandb_status}
    (output_dir / "metrics.jsonl").write_text(json.dumps(record) + "\n")
    (output_dir / "result.json").write_text(json.dumps(record, indent=2) + "\n")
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
