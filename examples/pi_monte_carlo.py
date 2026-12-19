#!/usr/bin/env python3
"""Measure Monte Carlo convergence for an estimate of pi."""

import argparse
import json
import math
import random


def positive_count(value: str) -> int:
    count = int(value)
    if count < 1:
        raise argparse.ArgumentTypeError("count must be at least 1")
    return count


def estimate_pi(count: int, seed: int) -> dict[str, int | float]:
    generator = random.Random(seed)
    inside = 0
    for _ in range(count):
        x = generator.random()
        y = generator.random()
        if x * x + y * y <= 1.0:
            inside += 1

    estimate = 4.0 * inside / count
    return {
        "sample_count": count,
        "estimate": estimate,
        "absolute_error": abs(estimate - math.pi),
        "seed": seed,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Estimate pi with Monte Carlo sampling")
    parser.add_argument("--count", type=positive_count, default=100_000)
    parser.add_argument("--seed", type=int, default=0)
    args = parser.parse_args()
    print(json.dumps(estimate_pi(args.count, args.seed), sort_keys=True))


if __name__ == "__main__":
    main()
