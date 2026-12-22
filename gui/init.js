// Live tokens: elapsed time, tokens and speed at the top right of a session while it runs, then its result.
// (The slot "composer.toolbar" would sit closer, but OpenCode 2.6.6 never redraws it.)

const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
const { createCounter, label } = require("./counter");

const REFRESH_SECONDS = 0.5;

module.exports = plugin.defineWindow((ctx) => {
    const Server = ctx.GetService("Server");
    const Sessions = ctx.GetService("Sessions");
    const System = ctx.GetService("System");
    const changed = ctx.CreateSignal();
    const counter = createCounter();
    const idleSince = new Map();
    let ticking = false;

    // A run whose end was missed (lost connection) goes away once the app has shown it idle for 5 s.
    function dropIdle(now) {
        for (const id of counter.ids()) {
            const session = Sessions.Get(id);
            if (!session || session.busy) {
                idleSince.delete(id);
            } else if (!idleSince.has(id)) {
                idleSince.set(id, now);
            } else if (now - idleSince.get(id) > 5000) {
                idleSince.delete(id);
                counter.finishMissed(id, now);
            }
        }
    }

    // One slow clock while something runs, instead of a redraw for every piece of text.
    function tick() {
        if (ticking) return;
        ticking = true;
        task.spawn(async () => {
            while (counter.active()) {
                dropIdle(System.Now());
                changed.Fire();
                await task.wait(REFRESH_SECONDS);
            }
            ticking = false;
            changed.Fire();
        });
    }

    Server.OnEvent("session.", { server: "*" }).Connect((event) => {
        counter.handle(event.type, event.data, System.Now());
        if (counter.active()) tick();
    });

    function noticeBusy(session) {
        if (session && session.busy && counter.noticeBusy(session.id, System.Now())) tick();
    }
    Sessions.Changed.Connect(noticeBusy);
    Sessions.RoutedChanged.Connect(noticeBusy);
    noticeBusy(Sessions.Routed());

    ctx.AddSlot({
        id: "counter",
        at: "session.header",
        render: (view, props) => {
            const id = props.sessionId || "";
            const version = changed.Version();
            const info = id ? counter.read(id, System.Now()) : null;
            if (!info) return null;
            const text = label(info, props.compact === true);
            return view.Memo("counter", `${id}:${version}:${text}`, () =>
                ui.text(text, { size: 12, color: "text-weak", tabular: true })
            );
        },
    });
});
