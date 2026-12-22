const test = require("node:test");
const assert = require("node:assert");
const { createCounter, label } = require("../gui/counter");

const ID = "ses_1";

function setup() {
    const counter = createCounter();
    const send = (at, type, data) => counter.handle(`session.${type}`, Object.assign({ sessionID: ID }, data), at);
    const text = (at, piece, ordinal = 0) => send(at, "text.delta", { ordinal, delta: piece });
    return { counter, send, text, show: (at, compact) => label(counter.read(ID, at), compact === true) };
}

test("shows status, tokens and time in that order, and keeps the result", () => {
    const { counter, send, text, show } = setup();
    send(0, "execution.started");
    assert.equal(show(2000), "reading · 2s");
    send(3000, "step.started", { model: { id: "m" } });
    for (let i = 0; i <= 20; i++) text(3000 + i * 100, "x".repeat(40));
    assert.equal(show(5000), "100 tok/s · ~210 tokens · 5s");
    assert.equal(show(5000, true), "writing · ~210 tokens · 5s");
    send(5100, "tool.called", { id: "c1" });
    assert.equal(show(9000), "running tool · ~210 tokens · 9s");
    send(9100, "tool.success", { id: "c1" });
    send(9100, "step.ended", { tokens: { output: 230, reasoning: 20 } });
    assert.equal(show(9200), "reading · 250 tokens · 9s");
    send(12000, "execution.succeeded");
    assert.equal(counter.active(), false);
    assert.equal(show(99000), "done · 250 tokens · 12s");
    send(100000, "execution.started");
    assert.equal(show(101000), "reading · 1s");
});

test("counts a part once, whether its text came in pieces, whole, or both", () => {
    const { counter, send, text } = setup();
    send(0, "execution.started");
    send(0, "step.started", { model: { id: "m" } });
    text(10, "x".repeat(400));
    send(20, "text.ended", { ordinal: 0, text: "x".repeat(400) });
    send(30, "tool.input.ended", { id: "c1", text: "y".repeat(400) });
    assert.equal(counter.read(ID, 40).tokens, 200);
});

test("shows no speed while nothing arrives", () => {
    const { send, text, show } = setup();
    send(0, "execution.started");
    send(0, "step.started", { model: { id: "m" } });
    for (let i = 0; i <= 20; i++) text(i * 100, "x".repeat(40));
    assert.equal(show(6000), "writing · ~210 tokens · 6s");
});

test("names stopped and failed runs", () => {
    for (const [event, word] of [["interrupted", "stopped"], ["failed", "failed"]]) {
        const { send, show } = setup();
        send(0, "execution.started");
        send(61000, `execution.${event}`);
        assert.equal(show(70000), `${word} · 1m 1s`);
    }
});

test("a missed end uses the last event's time", () => {
    const { counter, send, text, show } = setup();
    send(0, "execution.started");
    send(0, "step.started", { model: { id: "m" } });
    text(4000, "x".repeat(400));
    counter.finishMissed(ID, 60000);
    assert.equal(show(60000), "done · ~100 tokens · 4s");
});
