// Counts one run per session from the server's events. No UI in here, so it can be tested alone.
// While a step streams, tokens are estimated from the text length; the step's end brings the exact number.

// Learned per model from finished steps, starting from 4 characters per token. Short steps are skipped:
// a tool call's own tokens would distort them.
const START = { chars: 4000, tokens: 1000 };
const MIN_TOKENS_TO_LEARN = 300;
const SPEED_WINDOW_MS = 5000;
const MAX_RESULTS = 200;
const OUTCOMES = {
    "session.execution.failed": "failed",
    "session.execution.interrupted": "stopped",
};

function createCounter() {
    const runs = new Map(); // sessionID -> run
    const learned = new Map(); // model id -> { chars, tokens }

    const ended = new Map(); // sessionID -> when its last run ended
    const results = new Map(); // sessionID -> what its last run showed at its end, until the next one

    function begin(id, now) {
        const run = { start: now, last: now, exact: 0, step: null, phase: "reading", tools: new Set() };
        runs.set(id, run);
        results.delete(id);
        return run;
    }

    // The app says a session works, but its start was missed (opened in the middle, or reconnected).
    function noticeBusy(id, now) {
        if (runs.has(id) || now - (ended.get(id) || 0) < 3000) return false;
        begin(id, now);
        return true;
    }

    // Ends a run and keeps its numbers. `at` is when it really ended, which can be before `now`.
    function finish(id, now, phase, at) {
        ended.set(id, now);
        const result = read(id, at);
        if (!runs.delete(id)) return false;
        results.set(id, Object.assign(result, { phase, perSecond: 0 }));
        if (results.size > MAX_RESULTS) results.delete(results.keys().next().value);
        return true;
    }

    // The app shows it idle, but the end was missed.
    function finishMissed(id, now) {
        const run = runs.get(id);
        return run ? finish(id, now, "done", run.last) : false;
    }

    function newStep(model) {
        return { model, texts: new Map(), chars: 0, samples: [] };
    }

    // Text arrives in pieces and once more in full when a part ends: never count it twice.
    function addText(step, key, piece, full) {
        const before = step.texts.get(key) || 0;
        const after = full === undefined ? before + piece.length : Math.max(before, full.length);
        step.texts.set(key, after);
        step.chars += after - before;
    }

    function handle(type, data, now) {
        const id = data && data.sessionID;
        if (!id || type.indexOf("session.") !== 0) return false;
        if (type.indexOf("session.execution.") === 0) {
            if (type === "session.execution.started") {
                begin(id, now);
                return true;
            }
            return finish(id, now, OUTCOMES[type] || "done", now);
        }
        const isStep = type.indexOf("session.step.") === 0;
        const isPart = /^session\.(reasoning|text|tool)\./.test(type);
        if (!isStep && !isPart) return false;

        let run = runs.get(id);
        if (!run) {
            // The app was opened in the middle of a run: count from here.
            if (type === "session.step.ended" || type === "session.step.failed") return false;
            if (now - (ended.get(id) || 0) < 3000) return false;
            run = begin(id, now);
        }
        run.last = now;
        const phase = (name) => {
            run.phase = name;
        };

        if (type === "session.step.started") {
            run.step = newStep((data.model && data.model.id) || "");
            run.tools.clear();
            return true;
        }
        if (type === "session.step.ended" || type === "session.step.failed") {
            const step = run.step;
            const tokens = data.tokens;
            const out = tokens ? (tokens.output || 0) + (tokens.reasoning || 0) : 0;
            if (out > 0) {
                run.exact += out;
                if (step && out >= MIN_TOKENS_TO_LEARN && step.chars > out) {
                    const l = learned.get(step.model) || START;
                    learned.set(step.model, { chars: l.chars + step.chars, tokens: l.tokens + out });
                }
            } else if (step) {
                run.exact += estimate(step);
            }
            run.step = null;
            run.tools.clear();
            phase("reading");
            return true;
        }
        if (!run.step) run.step = newStep("");
        const step = run.step;

        if (type === "session.tool.called") {
            run.tools.add(data.id);
            phase("tool");
            return true;
        }
        if (type === "session.tool.success" || type === "session.tool.failed") {
            run.tools.delete(data.id);
            if (run.tools.size === 0) phase("reading");
            return true;
        }
        const part = /^session\.(reasoning|text|tool\.input)\.(delta|ended)$/.exec(type);
        if (part) {
            const key = `${part[1]}:${data.id !== undefined ? data.id : data.ordinal}`;
            if (part[2] === "delta") {
                addText(step, key, String(data.delta || ""));
                step.samples.push({ at: now, chars: step.chars });
                while (now - step.samples[0].at > SPEED_WINDOW_MS) step.samples.shift();
                if (run.tools.size === 0) phase("writing");
            } else {
                addText(step, key, "", String(data.text || ""));
            }
            return true;
        }
        return false;
    }

    // Speed over the last seconds of text. None while nothing arrives: Ollama sends a tool call (for
    // example a whole file to write) only once it is complete.
    function speed(step, now) {
        const n = step.samples.length;
        if (n < 2 || now - step.samples[n - 1].at > 2000) return 0;
        const first = step.samples[0], last = step.samples[n - 1];
        if (last.at - first.at < 1000) return 0;
        const l = learned.get(step.model) || START;
        return Math.round((((last.chars - first.chars) * l.tokens) / l.chars / (last.at - first.at)) * 1000);
    }

    function estimate(step) {
        const l = learned.get(step.model) || START;
        return Math.round((step.chars * l.tokens) / l.chars);
    }

    function read(id, now) {
        const run = runs.get(id);
        if (!run) return results.get(id) || null;
        const live = run.step ? estimate(run.step) : 0;
        return {
            seconds: Math.max(0, Math.floor((now - run.start) / 1000)),
            tokens: run.exact + live,
            estimated: live > 0,
            phase: run.phase,
            perSecond: run.phase === "writing" && run.step ? speed(run.step, now) : 0,
        };
    }

    return { handle, read, noticeBusy, finishMissed, ids: () => Array.from(runs.keys()), active: () => runs.size > 0 };
}

function duration(seconds) {
    const m = Math.floor(seconds / 60);
    if (m >= 60) return `${Math.floor(m / 60)}h ${m % 60}m`;
    return m > 0 ? `${m}m ${seconds % 60}s` : `${seconds}s`;
}

function count(n) {
    if (n < 1000) return String(n);
    return n < 100000 ? `${(n / 1000).toFixed(1)}k` : `${Math.round(n / 1000)}k`;
}

// Status, tokens, time: "running tool · ~111 tokens · 14s". While text arrives, the speed is the status.
function label(info, compact) {
    const parts = [];
    if (info.phase === "tool") parts.push("running tool");
    else if (info.phase !== "writing") parts.push(info.phase);
    else if (info.perSecond > 0 && !compact) parts.push(`${info.perSecond} tok/s`);
    else parts.push("writing");
    if (info.tokens > 0) parts.push(`${info.estimated ? "~" : ""}${count(info.tokens)} tokens`);
    parts.push(duration(info.seconds));
    return parts.join(" · ");
}

module.exports = { createCounter, label };
