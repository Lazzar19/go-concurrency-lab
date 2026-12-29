"use strict";
const PRESETS = {
    light: { tasks: 200, concurrency: 4, queue_size: 0, runs: 1, iterations: 2000 },
    medium: { tasks: 2000, concurrency: 8, queue_size: 32, runs: 3, iterations: 8000 },
    heavy: { tasks: 20000, concurrency: 16, queue_size: 128, runs: 3, iterations: 20000 },
};
const STRATEGIES = [
    { id: "sequential", label: "Sequential", color: "#3a3f48" },
    { id: "fanout", label: "Fan-out", color: "#d55e00" },
    { id: "semaphore", label: "Semaphore", color: "#0072b2" },
    { id: "worker_pool", label: "Worker pool", color: "#009e73" },
];
const state = {
    running: false,
    activeId: "",
    activeStrategy: "",
    configKey: "",
    progress: null,
    focus: null,
    results: {},
    message: "",
    outcome: "",
};
let activeSocket = null;
let stopQueue = false;
function must(id) {
    const node = document.getElementById(id);
    if (!node)
        throw new Error("missing #" + id);
    return node;
}
function strategyMeta(id) {
    const found = STRATEGIES.find((item) => item.id === id);
    if (!found)
        throw new Error("unknown strategy " + id);
    return found;
}
function numberValue(id) {
    return Number(must(id).value);
}
function configFor(strategy) {
    const workload = must("workload").value;
    const body = {
        strategy,
        workload,
        tasks: numberValue("tasks"),
        concurrency: numberValue("concurrency"),
        queue_size: numberValue("queue_size"),
        runs: numberValue("runs"),
    };
    if (workload === "sleep")
        body.task_ms = numberValue("task_ms");
    else
        body.iterations = numberValue("iterations");
    return body;
}
function configKey() {
    const body = configFor("sequential");
    const { strategy: _strategy, ...rest } = body;
    return JSON.stringify(rest);
}
function formatMS(value) {
    if (typeof value !== "number" || !Number.isFinite(value))
        return "—";
    const abs = Math.abs(value);
    if (abs > 0 && abs < 0.01)
        return value.toFixed(3) + " ms";
    return value.toFixed(2) + " ms";
}
function formatRate(value) {
    if (typeof value !== "number" || !Number.isFinite(value))
        return "—";
    return value.toFixed(1) + "/s";
}
function formatBytes(value) {
    if (typeof value !== "number" || !Number.isFinite(value))
        return "—";
    return (value / (1024 * 1024)).toFixed(2) + " MiB";
}
function median(values) {
    if (!values.length)
        return null;
    const sorted = values.slice().sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    if (sorted.length % 2)
        return sorted[mid];
    return (sorted[mid - 1] + sorted[mid]) / 2;
}
function runIsComplete(run, response) {
    const tasks = response?.config?.tasks;
    if (typeof tasks === "number" && tasks > 0)
        return run.tasks_completed >= tasks;
    return response?.status === "completed";
}
function setRunning(running) {
    state.running = running;
    must("compare").disabled = running;
    must("run-one").disabled = running;
    must("cancel").disabled = !running;
    must("presets").querySelectorAll("button").forEach((button) => {
        button.disabled = running;
    });
    must("controls").querySelectorAll("input, select").forEach((el) => {
        el.disabled = running;
    });
}
function showError(message) {
    const node = must("error");
    node.hidden = !message;
    node.textContent = message;
}
function outcomeLabel() {
    if (state.outcome === "cancelled")
        return "Cancelled";
    if (state.outcome === "failed")
        return "Failed";
    if (state.progress)
        return "Finished";
    return "Idle";
}
function renderProgress() {
    const progress = state.progress;
    const label = state.activeStrategy
        ? strategyMeta(state.activeStrategy).label
        : state.running
            ? "Starting"
            : outcomeLabel();
    if (!progress) {
        must("status").textContent = state.running ? "Starting " + label : outcomeLabel();
        must("bar").style.width = "0%";
        must("meta").textContent = state.message;
        return;
    }
    const total = progress.total || 0;
    const ratio = total ? Math.min(1, progress.completed / total) : 0;
    must("status").textContent = label + " · " + progress.completed + " / " + total;
    must("bar").style.width = (ratio * 100).toFixed(1) + "%";
    const parts = [
        progress.elapsed_ms.toFixed(0) + " ms",
        formatRate(progress.throughput_window),
        progress.goroutines + " goroutines",
        formatBytes(progress.heap_bytes),
    ];
    if (state.running) {
        parts.push("p50 " + formatMS(progress.e2e_p50_ms));
        parts.push("p95 " + formatMS(progress.e2e_p95_ms));
    }
    if (state.message)
        parts.push(state.message);
    must("meta").textContent = parts.join(" · ");
}
function focusedRun() {
    if (!state.focus)
        return null;
    const runs = state.results[state.focus.strategy]?.response?.runs;
    if (!runs?.length)
        return null;
    return runs[Math.min(state.focus.run, runs.length - 1)];
}
function renderCards() {
    const host = must("cards");
    host.replaceChildren();
    const focused = focusedRun();
    const stats = [
        ["E2E p50", focused?.e2e.p50_ms],
        ["E2E p95", focused?.e2e.p95_ms],
        ["E2E p99", focused?.e2e.p99_ms],
        ["Service p50", focused?.service.p50_ms],
        ["Service p95", focused?.service.p95_ms],
        ["Service p99", focused?.service.p99_ms],
    ];
    for (const [name, value] of stats) {
        const card = document.createElement("article");
        card.className = "card";
        const label = document.createElement("span");
        label.textContent = name;
        const strong = document.createElement("strong");
        strong.textContent = formatMS(value);
        card.append(label, strong);
        host.append(card);
    }
}
function renderTable() {
    const body = must("comparison").querySelector("tbody");
    if (!body)
        return;
    body.replaceChildren();
    for (const strategy of STRATEGIES) {
        const response = state.results[strategy.id]?.response;
        const runs = response?.runs;
        if (!runs?.length)
            continue;
        const complete = runs.filter((run) => runIsComplete(run, response));
        const mid = median(complete.map((run) => run.throughput));
        runs.forEach((run, index) => {
            const row = document.createElement("tr");
            const selected = state.focus?.strategy === strategy.id && state.focus.run === index;
            const partial = !runIsComplete(run, response);
            row.className = [selected ? "selected" : "", partial ? "partial" : ""].filter(Boolean).join(" ");
            row.tabIndex = 0;
            const cells = [
                strategy.label,
                partial ? String(index + 1) + " (partial)" : String(index + 1),
                formatRate(run.throughput),
                formatRate(mid),
                formatMS(run.e2e.p50_ms),
                formatMS(run.e2e.p99_ms),
                formatMS(run.service.p50_ms),
                formatMS(run.service.p99_ms),
                String(run.resources.goroutines_peak),
                formatBytes(run.resources.heap_peak),
            ];
            for (const text of cells) {
                const cell = document.createElement("td");
                cell.textContent = text;
                row.append(cell);
            }
            const select = () => {
                state.focus = { strategy: strategy.id, run: index };
                renderTable();
                renderCards();
                drawCharts();
                updateExportButtons();
            };
            row.addEventListener("click", select);
            row.addEventListener("keydown", (event) => {
                if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    select();
                }
            });
            body.append(row);
        });
    }
}
function finitePoints(points) {
    return points.filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y));
}
function drawCharts() {
    const runIndex = state.focus?.run ?? 0;
    const latency = STRATEGIES.map((strategy) => {
        const runs = state.results[strategy.id]?.response?.runs;
        const run = runs?.length ? runs[Math.min(runIndex, runs.length - 1)] : undefined;
        return {
            label: strategy.label,
            color: strategy.color,
            data: finitePoints((run?.series ?? []).map((point) => ({ x: point.at_ms, y: point.e2e_ms }))),
        };
    });
    const live = (pick) => STRATEGIES.map((strategy) => ({
        label: strategy.label,
        color: strategy.color,
        data: finitePoints(pick(state.results[strategy.id]?.live ?? emptyLive())),
    }));
    const runNumber = (state.focus?.run ?? 0) + 1;
    must("latency-caption").textContent = state.focus
        ? "End-to-end latency · run " + runNumber
        : "End-to-end latency";
    window.LabCharts.draw(must("latency"), latency, { xLabel: "ms", empty: "Appears when a run finishes" });
    window.LabCharts.draw(must("throughput"), live((samples) => samples.throughput), { xLabel: "ms", empty: "Sampled during the run" });
    window.LabCharts.draw(must("goroutines"), live((samples) => samples.goroutines), { xLabel: "ms" });
    window.LabCharts.draw(must("heap"), live((samples) => samples.heap), { xLabel: "ms" });
}
function renderLegend() {
    const list = must("legend");
    list.replaceChildren();
    for (const strategy of STRATEGIES) {
        const item = document.createElement("li");
        const swatch = document.createElement("i");
        swatch.style.background = strategy.color;
        item.append(swatch, document.createTextNode(strategy.label));
        list.append(item);
    }
}
function focusedID() {
    if (!state.focus)
        return "";
    return state.results[state.focus.strategy]?.response?.id ?? "";
}
function updateExportButtons() {
    const available = !state.running && focusedID() !== "";
    must("export-json").disabled = !available;
    must("export-csv").disabled = !available;
}
function renderAll() {
    renderProgress();
    renderCards();
    renderTable();
    drawCharts();
    updateExportButtons();
}
function applyPreset(name) {
    const preset = PRESETS[name];
    if (!preset || state.running)
        return;
    must("workload").value = "cpu";
    must("tasks").value = String(preset.tasks);
    must("concurrency").value = String(preset.concurrency);
    must("queue_size").value = String(preset.queue_size);
    must("runs").value = String(preset.runs);
    must("iterations").value = String(preset.iterations);
    syncWorkloadFields();
}
function downloadExport(kind) {
    const id = focusedID();
    if (!id)
        return;
    const link = document.createElement("a");
    link.href = "/api/benchmarks/" + id + "/export." + kind;
    link.download = "benchmark-" + id + "." + kind;
    link.click();
}
function emptyLive() {
    return { throughput: [], goroutines: [], heap: [] };
}
function trim(series) {
    if (series.length <= 360)
        return;
    const next = [];
    for (let i = 0; i < series.length; i += 2)
        next.push(series[i]);
    series.splice(0, series.length, ...next);
}
function pushLive(strategy, progress) {
    const entry = state.results[strategy];
    if (!entry)
        return;
    const x = progress.elapsed_ms;
    entry.live.throughput.push({ x, y: progress.throughput_window });
    entry.live.goroutines.push({ x, y: progress.goroutines });
    entry.live.heap.push({ x, y: progress.heap_bytes / (1024 * 1024) });
    trim(entry.live.throughput);
    trim(entry.live.goroutines);
    trim(entry.live.heap);
}
function applyProgress(strategy, progress) {
    state.progress = progress;
    pushLive(strategy, progress);
    renderProgress();
    drawCharts();
}
function applyFinished(strategy, full) {
    const entry = state.results[strategy];
    if (entry)
        entry.response = full;
    const count = full.runs?.length ?? 0;
    state.focus = { strategy, run: Math.max(0, count - 1) };
    const env = full.environment;
    if (env?.go_version) {
        state.message = env.go_version + " · GOMAXPROCS " + env.gomaxprocs + " · " + env.num_cpu + " CPUs";
    }
    renderAll();
}
async function fetchBenchmark(id) {
    const res = await fetch("/api/benchmarks/" + id);
    if (!res.ok)
        throw new Error("HTTP " + res.status);
    return (await res.json());
}
function hideBusy() {
    must("busy").hidden = true;
}
function offerBusyChoice(activeId) {
    return new Promise((resolve) => {
        const box = must("busy");
        must("busy-text").textContent =
            "Benchmark " + activeId + " is already running. Attach to it, or cancel it before starting another run.";
        box.hidden = false;
        const attachBtn = must("busy-attach");
        const cancelBtn = must("busy-cancel");
        const finish = (choice) => {
            attachBtn.removeEventListener("click", onAttach);
            cancelBtn.removeEventListener("click", onCancel);
            hideBusy();
            resolve(choice);
        };
        const onAttach = () => finish("attach");
        const onCancel = () => finish("cancel");
        attachBtn.addEventListener("click", onAttach);
        cancelBtn.addEventListener("click", onCancel);
    });
}
function knownStrategy(value) {
    if (!value)
        return null;
    return STRATEGIES.some((item) => item.id === value) ? value : null;
}
function watch(id, strategy) {
    return new Promise((resolve, reject) => {
        let source = null;
        let settled = false;
        let polling = false;
        let pollTimer = 0;
        let reconnectTimer = 0;
        const stopTimers = () => {
            if (pollTimer)
                window.clearTimeout(pollTimer);
            if (reconnectTimer)
                window.clearTimeout(reconnectTimer);
            pollTimer = 0;
            reconnectTimer = 0;
        };
        const closeSource = () => {
            if (!source)
                return;
            source.close();
            if (activeSocket === source)
                activeSocket = null;
            source = null;
        };
        const finish = (fn) => {
            if (settled)
                return;
            settled = true;
            stopTimers();
            closeSource();
            fn();
        };
        const settleFromView = (full, status) => {
            finish(() => {
                applyFinished(strategy, full);
                state.outcome = status;
                if (status === "failed") {
                    reject(new Error(full.error || "benchmark failed"));
                    return;
                }
                if (status === "cancelled")
                    stopQueue = true;
                resolve(status);
            });
        };
        const pollUntilDone = () => {
            if (settled || polling)
                return;
            polling = true;
            const tick = () => {
                pollTimer = 0;
                if (settled) {
                    polling = false;
                    return;
                }
                void fetchBenchmark(id)
                    .then((full) => {
                    if (settled) {
                        polling = false;
                        return;
                    }
                    if (source && source.readyState === EventSource.OPEN) {
                        polling = false;
                        return;
                    }
                    if (full.progress)
                        applyProgress(strategy, full.progress);
                    if (full.status !== "running") {
                        polling = false;
                        settleFromView(full, full.status);
                        return;
                    }
                    pollTimer = window.setTimeout(tick, 250);
                })
                    .catch(() => {
                    if (settled) {
                        polling = false;
                        return;
                    }
                    pollTimer = window.setTimeout(tick, 500);
                });
            };
            tick();
        };
        const connect = () => {
            if (settled)
                return;
            closeSource();
            source = new EventSource("/api/benchmarks/" + id + "/stream");
            activeSocket = source;
            source.onopen = () => {
                if (settled)
                    return;
                if (pollTimer) {
                    window.clearTimeout(pollTimer);
                    pollTimer = 0;
                }
                polling = false;
                if (state.message === "Live stream dropped; still tracking") {
                    state.message = "";
                    renderProgress();
                }
            };
            source.addEventListener("progress", (event) => {
                const progress = JSON.parse(event.data);
                applyProgress(strategy, progress);
            });
            source.addEventListener("done", (event) => {
                const payload = JSON.parse(event.data);
                finish(() => {
                    fetchBenchmark(id)
                        .then((full) => {
                        applyFinished(strategy, full);
                        state.outcome = payload.status;
                        if (payload.status === "failed") {
                            reject(new Error(full.error || "benchmark failed"));
                            return;
                        }
                        if (payload.status === "cancelled")
                            stopQueue = true;
                        resolve(payload.status);
                    })
                        .catch(reject);
                });
            });
            source.onerror = () => {
                if (settled)
                    return;
                closeSource();
                state.message = "Live stream dropped; still tracking";
                renderProgress();
                pollUntilDone();
                if (!reconnectTimer) {
                    reconnectTimer = window.setTimeout(() => {
                        reconnectTimer = 0;
                        connect();
                    }, 1000);
                }
            };
        };
        connect();
    });
}
async function attachToBenchmark(id, fallback) {
    const full = await fetchBenchmark(id);
    const strategy = knownStrategy(full.config?.strategy) ?? fallback;
    state.activeStrategy = strategy;
    state.activeId = id;
    if (!state.results[strategy]) {
        state.results[strategy] = { live: emptyLive(), response: null };
    }
    if (full.progress)
        applyProgress(strategy, full.progress);
    if (full.status !== "running") {
        applyFinished(strategy, full);
        state.outcome = full.status;
        if (full.status === "failed")
            throw new Error(full.error || "benchmark failed");
        if (full.status === "cancelled")
            stopQueue = true;
        return full.status;
    }
    renderAll();
    return watch(id, strategy);
}
async function recoverBusy(activeId, strategy) {
    const choice = await offerBusyChoice(activeId);
    if (choice === "attach")
        return attachToBenchmark(activeId, strategy);
    const cancelRes = await fetch("/api/benchmarks/" + activeId + "/cancel", { method: "POST" });
    if (!cancelRes.ok) {
        const body = (await cancelRes.json().catch(() => ({})));
        throw new Error(body.error || "HTTP " + cancelRes.status);
    }
    return runStrategy(strategy);
}
async function runStrategy(strategy) {
    state.activeStrategy = strategy;
    state.progress = null;
    state.results[strategy] = { live: emptyLive(), response: null };
    renderAll();
    const res = await fetch("/api/benchmarks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(configFor(strategy)),
    });
    const body = (await res.json().catch(() => ({})));
    if (res.status === 409 && body.active_id)
        return recoverBusy(body.active_id, strategy);
    if (!res.ok || !body.id)
        throw new Error(body.error || "HTTP " + res.status);
    state.activeId = body.id;
    if (stopQueue) {
        void fetch("/api/benchmarks/" + body.id + "/cancel", { method: "POST" });
    }
    return watch(body.id, strategy);
}
async function runQueue(strategies) {
    if (state.running)
        return;
    showError("");
    const key = configKey();
    if (strategies.length > 1 || key !== state.configKey) {
        state.results = {};
        state.focus = null;
        state.configKey = key;
    }
    stopQueue = false;
    state.outcome = "";
    setRunning(true);
    try {
        for (const strategy of strategies) {
            if (stopQueue)
                break;
            await runStrategy(strategy);
        }
    }
    catch (err) {
        showError(err instanceof Error ? err.message : "run failed");
    }
    finally {
        hideBusy();
        state.activeStrategy = "";
        state.activeId = "";
        setRunning(false);
        renderAll();
    }
}
function syncWorkloadFields() {
    const sleep = must("workload").value === "sleep";
    must("iterations-field").hidden = sleep;
    must("task-ms-field").hidden = !sleep;
    must("sleep-note").hidden = !sleep;
}
function selectedStrategy() {
    const value = must("strategy").value;
    if (STRATEGIES.some((item) => item.id === value))
        return value;
    return "sequential";
}
must("controls").addEventListener("submit", (event) => {
    event.preventDefault();
});
must("workload").addEventListener("change", syncWorkloadFields);
must("compare").addEventListener("click", () => {
    void runQueue(STRATEGIES.map((item) => item.id));
});
must("run-one").addEventListener("click", () => {
    void runQueue([selectedStrategy()]);
});
must("cancel").addEventListener("click", () => {
    stopQueue = true;
    if (!state.activeId)
        return;
    void fetch("/api/benchmarks/" + state.activeId + "/cancel", { method: "POST" });
});
must("presets").querySelectorAll("button").forEach((button) => {
    button.addEventListener("click", () => applyPreset(button.dataset.preset ?? ""));
});
must("export-json").addEventListener("click", () => downloadExport("json"));
must("export-csv").addEventListener("click", () => downloadExport("csv"));
window.addEventListener("resize", drawCharts);
renderLegend();
syncWorkloadFields();
renderAll();
