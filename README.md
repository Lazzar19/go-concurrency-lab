# Go Concurrency Lab

[![CI](https://github.com/Lazzar19/go-concurrency-lab/actions/workflows/ci.yml/badge.svg)](https://github.com/Lazzar19/go-concurrency-lab/actions/workflows/ci.yml)
![Go](https://img.shields.io/badge/Go-1.27-blue?style=flat&logo=go)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9-blue?style=flat&logo=typescript)
[![License](https://img.shields.io/badge/license-MIT-blue?style=flat)](LICENSE)

Go Concurrency Lab is a learning project with a local web dashboard and an HTTP API. It compares four ways of running synthetic tasks in Go, measuring throughput, latency, goroutines, and heap usage.

## Quick start

Requires Go 1.27.1 or later. The compiled dashboard is committed to the repository and embedded in the server, so Node.js is only needed to change the frontend.

```bash
git clone https://github.com/Lazzar19/go-concurrency-lab.git
cd go-concurrency-lab
go run ./cmd/server
```

Open [http://127.0.0.1:8080](http://127.0.0.1:8080):

1. Select a **Workload**: **CPU** or **Sleep**, and adjust the parameters or choose a preset.
2. Click **Compare all** to run all four strategies one after another, or choose a strategy and click **Run selected**.
3. Select a row in the results table to inspect that repetition, or export the results as JSON or CSV.
4. Click **Cancel** to stop the current benchmark and any remaining strategies in a comparison.

Press Ctrl+C to stop the server.

![Demo: comparing Go concurrency strategies](docs/demo.gif)

<sub>Accelerated recording of a Sleep workload comparing the four strategies. See [docs/README.md](docs/README.md) for the recording configuration and how to regenerate it.</sub>

## Strategies and workloads

| Strategy | How it runs | Trade-off |
| --- | --- | --- |
| `sequential` | Runs one task at a time | Baseline with no concurrent execution |
| `fanout` | Starts one goroutine per task with no limit | Starts all tasks without waiting for a free worker; many tasks mean many goroutines |
| `semaphore` | Starts one goroutine per task and limits how many execute at once to `concurrency` | Limits active work, but tasks waiting for the semaphore still occupy goroutines |
| `worker_pool` | Starts `concurrency` workers that take tasks from a channel | Keeps the number of workers fixed; when the queue is full, the producer waits |

Only `worker_pool` uses `queue_size`. With `queue_size: 0`, its channel is unbuffered and the producer waits until a worker receives each task. A positive value sets the channel's buffer size. The other strategies ignore this parameter, although the server still checks its range.

Two workloads are available:

- **`cpu`** performs SHA-256 hashing. Each task allocates a buffer of `bytes` bytes and hashes it once. The remaining iterations, out of `iterations` total, hash the previous 32-byte digest. If `iterations` is omitted or zero, the task does one hash; if `bytes` is omitted or zero, the buffer is 32 bytes. At least one of the two must be positive.
- **`sleep`** waits for `task_ms` milliseconds per task, simulating work that spends most of its time waiting.

Compare strategies using the same workload; CPU and sleep results describe different kinds of work.

## Using the dashboard

The initial form uses **Worker pool**, **CPU**, 40 tasks, concurrency 4, queue size 0, one repetition, and 4,000 iterations. Switching to **Sleep** shows the task duration field, initially 5 ms. These defaults belong to the dashboard only.

The dashboard's CPU workload always uses the default 32-byte buffer. Set a different `bytes` value through the HTTP API.

All presets switch the workload to **CPU** and fill in the form without starting a run. They preserve the selected strategy and the task duration used by Sleep.

| Preset | Tasks | Concurrency | Queue | Runs | Iterations |
| --- | ---: | ---: | ---: | ---: | ---: |
| Light | 200 | 4 | 0 | 1 | 2,000 |
| Medium | 2,000 | 8 | 32 | 3 | 8,000 |
| Heavy | 20,000 | 16 | 128 | 3 | 20,000 |

**Compare all** starts a fresh comparison. **Run selected** keeps results from other strategies if the configuration is unchanged, and replaces the previous result for the selected strategy. Changing the configuration clears the displayed results when the next run starts. Reloading the page also clears the displayed results.

If a benchmark is already running when the dashboard tries to start one, for example one started through the API or before the page was reloaded, the dashboard shows which benchmark is running and offers two choices:

- **Attach** follows that benchmark and shows its result under its own strategy.
- **Cancel running** cancels that benchmark and then starts the requested run.

If the live stream of a running benchmark drops, the dashboard keeps following the benchmark by polling and reconnecting, and shows "Live stream dropped; still tracking" while the stream is down.

## Reading the results

| Metric | Definition |
| --- | --- |
| Throughput | Completed tasks divided by the duration of that repetition, in tasks per second |
| Median | Median throughput across the complete repetitions of one strategy, shown in the dashboard's **Median** column |
| End-to-end latency | Time from submitting a task until it finishes, including waiting for scheduling, a semaphore slot, or the worker pool |
| Service latency | Time spent executing the task's workload |
| P50, P95, P99 | Latency at or below which approximately 50%, 95%, and 99% of completed tasks fall |
| Goroutines peak | Highest sampled number of goroutines in the whole process during the repetition |
| Heap peak | Highest sampled heap usage (`HeapAlloc`) of the whole process during the repetition |

Final percentiles use the nearest-rank method and are calculated separately for each repetition. The API and JSON export also include minimum, maximum, and P90 latency. During a run, the dashboard shows approximate P50 and P95 values from a histogram; these can differ from the final values.

The table has one row per repetition and shows P50 and P99. A repetition that finished fewer tasks than configured, for example because the benchmark was cancelled, is labeled **(partial)** in the **Run** column and is left out of the median. If no repetition of a strategy is complete, the median shows a dash. The cards above the charts show P50, P95, and P99 for the selected repetition. The latency chart compares the selected repetition across strategies. The throughput chart shows completions over a recent 200 ms window, and the other two charts show live goroutine and heap samples. Every chart labels its X axis with time values in milliseconds.

Goroutines are sampled about every 10 ms and heap usage about every 50 ms, with additional samples at the start and end. Short-lived peaks can be missed. Neither resource metric is isolated from the rest of the server.

Each result includes the Go version, `GOMAXPROCS`, and `num_cpu`. Use the same workload parameters, including concurrency and queue size, and the same environment when comparing results. Repeated runs show variation; they are not a formal statistical benchmark.

## Configuration

The server is configured through environment variables.

| Variable | Default | Meaning |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Address the server listens on |
| `PORT` | `8080` | Port the server listens on |
| `GOMAXPROCS` | Go runtime default | Maximum number of CPUs that can execute Go code simultaneously |

```bash
PORT=9090 GOMAXPROCS=2 go run ./cmd/server
```

In Windows PowerShell:

```powershell
$env:HOST = "127.0.0.1"
$env:PORT = "9090"
$env:GOMAXPROCS = "2"
go run ./cmd/server
```

When `GOMAXPROCS` is unset, Go chooses its default based on available CPUs and, on Linux, the container's CPU limit. Keep the effective value consistent across comparisons.

On `SIGINT` or `SIGTERM`, the server cancels the active benchmark and shuts down. HTTP shutdown and waiting for the benchmark share a 10-second timeout.

## Run with Docker

With Docker Compose:

```bash
docker compose up --build
```

Open [http://127.0.0.1:8080](http://127.0.0.1:8080). Compose publishes the port on localhost only. Inside the container, the server listens on `0.0.0.0` and runs as a non-root user.

To set `GOMAXPROCS` for the container:

```bash
GOMAXPROCS=2 docker compose up --build
```

```powershell
$env:GOMAXPROCS = "2"
docker compose up --build
```

Leaving `GOMAXPROCS` unset or empty uses the Go runtime default. To stop and remove the container, run `docker compose down`.

Without Compose:

```bash
docker build -t go-concurrency-lab .
docker run --rm -p 127.0.0.1:8080:8080 go-concurrency-lab
```

## HTTP API

| Route | Purpose |
| --- | --- |
| `GET /health` | Returns `ok` |
| `POST /api/benchmarks` | Starts one benchmark for one strategy; returns `202` with `id` and `status` |
| `GET /api/benchmarks/{id}` | Returns the configuration, status, progress, and summaries of finished repetitions |
| `POST /api/benchmarks/{id}/cancel` | Cancels a running benchmark and waits until it stops |
| `GET /api/benchmarks/{id}/stream` | Streams Server-Sent Events |
| `GET /api/benchmarks/{id}/export.json` | Downloads the full results, including every completed task |
| `GET /api/benchmarks/{id}/export.csv` | Downloads one summary row per repetition |

Example:

```bash
curl -X POST http://127.0.0.1:8080/api/benchmarks \
  -H "Content-Type: application/json" \
  -d '{
    "strategy": "worker_pool",
    "workload": "sleep",
    "tasks": 100,
    "concurrency": 4,
    "queue_size": 16,
    "task_ms": 10,
    "runs": 3
  }'
```

The response looks like this:

```json
{"id":"ac3bb0378d2faa8a","status":"running"}
```

Use the returned `id` to fetch the result or follow progress:

```bash
ID=ac3bb0378d2faa8a  # use the id returned above
curl http://127.0.0.1:8080/api/benchmarks/$ID
curl -N http://127.0.0.1:8080/api/benchmarks/$ID/stream
curl -OJ http://127.0.0.1:8080/api/benchmarks/$ID/export.csv
```

For a CPU benchmark, send a body such as:

```json
{"strategy":"fanout","workload":"cpu","tasks":40,"iterations":4000,"runs":1}
```

The stream sends `progress` events immediately and about every 100 ms, followed by a `done` event. Closing the stream does not stop the benchmark. Cancelling a finished benchmark leaves its result unchanged.

A benchmark has one of four statuses: `running`, `completed`, `cancelled`, or `failed`. Cancelled benchmarks retain the tasks that completed.

### Request parameters

Send one JSON object with `Content-Type: application/json`, up to 1 MiB. `strategy`, `workload`, `tasks`, and `runs` are required. The API does not apply the dashboard's initial form values. Unknown fields are rejected with `400` and a message such as `unknown field "queue_szie"`.

| Parameter | Allowed values |
| --- | --- |
| `strategy` | `sequential`, `fanout`, `semaphore`, `worker_pool` |
| `workload` | `cpu`, `sleep` |
| `tasks` | 1–100,000 tasks per repetition |
| `runs` | 1–20 repetitions; `tasks * runs` must be at most 100,000 |
| `concurrency` | 1–10,000 for `semaphore` and `worker_pool`; 0–10,000 for the other strategies, which ignore it |
| `queue_size` | 0–100,000; omitted means 0 |
| `iterations` | 0–100,000,000; negative values are rejected for both workloads |
| `bytes` | 0–16,777,216 (16 MiB); negative values are rejected for both workloads |
| `task_ms` | 1–60,000 for `sleep`, where it is required; negative values are rejected for both workloads |

For `cpu`, at least one of `iterations` and `bytes` must be positive.

### Responses and errors

Errors are returned as JSON with an `error` field.

| Status | Meaning |
| --- | --- |
| `200 OK` | Result, cancellation, or export returned successfully |
| `202 Accepted` | Benchmark started |
| `400 Bad Request` | Invalid content type, JSON, unknown field, or configuration |
| `404 Not Found` | Unknown or evicted benchmark ID |
| `409 Conflict` | Another benchmark is running, or an export was requested before the benchmark finished |

When another benchmark is running, the `409` response also contains its `active_id`.

Results returned by `GET /api/benchmarks/{id}` include a reduced series for each repetition, used for charting. Duration fields ending in `_ms` are in milliseconds; heap values in `resources` are in bytes.

### Exports

In the dashboard, select a results row and click **Export JSON** or **Export CSV**. The export covers all repetitions of the benchmark for that row's strategy, including a partial repetition if the benchmark was cancelled.

- **JSON** contains the configuration, environment, summaries, and all completed task samples. Each sample has the task ID, completion time relative to the start of its repetition (`at_ms`), end-to-end latency (`e2e_ms`), and service time (`service_ms`).
- **CSV** contains one summary row per repetition, with the benchmark ID, status, strategy, workload, `tasks`, `concurrency`, and `queue_size`. It does not include individual samples, `iterations`, `bytes`, `task_ms`, or environment details; use JSON to preserve those.

Exports are available for completed, cancelled, and failed benchmarks.

## Limitations

- Only one benchmark runs at a time in a server process. The dashboard uses separate requests to compare strategies.
- The server stores at most 32 benchmarks in memory, including a running one. Starting a new benchmark evicts the oldest stored results when necessary. Restarting the server deletes all results, so export anything you want to keep. There is no endpoint that lists previous benchmarks.
- The server has no authentication. Setting `HOST=0.0.0.0` exposes the dashboard and API to other machines that can reach the port.
- Workloads are synthetic. Timings depend on the Go version, `GOMAXPROCS`, other processes, and container CPU limits. The runner performs no warm-up or forced garbage collection between repetitions.

## Project structure

```text
cmd/server/          HTTP server entrypoint, static files and shutdown
internal/api/        HTTP handlers, request decoding, SSE and exports
internal/benchmark/  Configuration validation, workloads, strategies and metrics
internal/storage/    In-memory benchmark records
web/index.html       Dashboard page
web/styles.css       Dashboard styles
web/src/             TypeScript dashboard source
web/build/           Compiled TypeScript embedded in the binary
web/embed.go         Embeds the dashboard files
docs/                Demo GIF, recording script and recording instructions
docs/archive/        Outdated README plan, kept for reference
.github/workflows/   CI workflow
```

## Development and testing

From the repository root:

```bash
go build ./...
go vet ./...
go test -race ./...
```

To change the frontend, use Node.js 22 (the version used by CI) and TypeScript 5.9.3, which is installed from the lockfile. Edit `web/src`, rebuild, and commit the updated `web/build` files. Rebuild or restart the Go server to include the changes; this also applies to changes to `web/index.html` and `web/styles.css`.

From the repository root:

```bash
(cd web && npm ci && npm run build)
git diff -- web/build
```

Windows PowerShell:

```powershell
Set-Location web
npm ci
npm run build
git diff -- build
Set-Location ..
```

CI runs on every push and pull request. The Go job uses the version specified in `go.mod` and runs `go test -race ./...`. The frontend job installs dependencies, builds the TypeScript, and fails if the tracked files in `web/build` differ from the rebuilt output.

## Troubleshooting

- **The port is busy:** start the server with another port, for example `PORT=9090 go run ./cmd/server`.
- **Check whether the server responds:** `curl http://127.0.0.1:8080/health` should return `ok`.
- **The dashboard says a benchmark is already running:** choose **Attach** to follow it, or **Cancel running** to cancel it and start the requested run.
- **The Docker service is not healthy:** check `docker compose ps` and `docker compose logs server`. Make sure nothing else is using host port 8080 and that the container listens on `0.0.0.0`.

## License

This project is licensed under the MIT License. See [LICENSE](LICENSE).
