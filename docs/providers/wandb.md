# Weights & Biases adapter facts

`tools/ns_run.py` is a subprocess wrapper. It writes local stdout, stderr, metrics, and result records for every run. When the Python W&B SDK is installed, it calls `wandb.init` with project, group, name, stable run id, and `resume="allow"`. If online initialization fails, it retries in offline mode. W&B errors do not fail the measured command. The wrapper redacts configured API keys from captured output. `src/research/experiment.ts` sets resume-safe IDs and reads the local result as the authoritative metric.

UNVERIFIED: a live W&B account has not been supplied, so online delivery and artifact upload have not been exercised. The wrapper currently emits the metric and local files. Artifact upload remains open.
