const Network = (() => {
    const socket = io({ autoConnect: false, reconnectionDelay: 500, reconnectionDelayMax: 3500, timeout: 7000 });
    const sessionKey = "jd-games-session-v2";
    const listeners = {};
    let session = null;
    let attached = false;
    let entering = false;
    let clockOffset = 0;
    let clockReady = false;
    let latency = null;
    let seq = 0;
    let lastSample = null;
    let lastSent = 0;

    function emit(name, ...args) { listeners[name]?.(...args); }
    function storage(value) {
        try {
            if (value === undefined) return JSON.parse(sessionStorage.getItem(sessionKey));
            if (value) sessionStorage.setItem(sessionKey, JSON.stringify(value));
            else sessionStorage.removeItem(sessionKey);
        } catch {
            return null;
        }
        return null;
    }

    function status() {
        const text = navigator.onLine === false ? "Internet terputus" :
            !socket.connected || (session && !attached) ? "Menyambung semula…" :
            latency == null ? "Dalam talian" : `Dalam talian · ${Math.round(latency)} ms`;
        emit("status", text, attached);
    }

    function syncClock() {
        if (!socket.connected) return;
        const sent = Date.now();
        socket.timeout(2500).emit("net:sync", {}, (error, reply) => {
            if (error || !reply) return;
            const now = Date.now();
            const rtt = Math.max(0, now - sent);
            const estimate = reply.time - (now + sent) / 2;
            const fastSample = latency == null || rtt <= latency + 25;
            if (!clockReady || fastSample) {
                clockOffset = clockReady && Math.abs(estimate - clockOffset) < 100
                    ? clockOffset * 0.75 + estimate * 0.25 : estimate;
                clockReady = true;
            }
            latency = latency == null ? rtt : latency * 0.7 + rtt * 0.3;
            socket.volatile.emit("net:pong", reply.id);
            status();
        });
    }

    socket.on("connect", () => {
        status();
        syncClock();
        if (session) enter({ ...session, kind: "resume" });
    });
    socket.on("disconnect", () => {
        attached = false;
        latency = null;
        status();
    });
    socket.on("connect_error", status);
    socket.on("room:state", room => { if (attached) emit("state", room); });
    socket.on("round:frame", data => { if (attached) emit("frame", data); });
    socket.on("round:correction", data => { if (attached) emit("correction", data); });
    socket.on("room:removed", message => {
        clear();
        emit("removed", message);
    });
    window.addEventListener("online", () => { socket.connect(); syncClock(); status(); });
    window.addEventListener("offline", () => {
        socket.disconnect();
        status();
    });
    document.addEventListener("visibilitychange", () => {
        if (!document.hidden) {
            socket.connect();
            syncClock();
        }
    });
    setInterval(syncClock, 3500);

    function clear() {
        session = null;
        attached = false;
        storage(null);
        status();
    }

    function connect() {
        if (socket.connected) return Promise.resolve();
        socket.connect();
        return new Promise((resolve, reject) => {
            const timeout = setTimeout(() => {
                socket.off("connect", connected);
                reject(new Error("Pelayan belum dapat dihubungi. Cuba lagi sebentar."));
            }, 8000);
            function connected() {
                clearTimeout(timeout);
                resolve();
            }
            socket.once("connect", connected);
        });
    }

    async function enter(data) {
        if (entering) return;
        entering = true;
        try {
            await connect();
            const sent = Date.now();
            const reply = await socket.timeout(5500).emitWithAck("room:enter", data);
            if (!reply.ok) {
                if (data.kind === "resume") {
                    clear();
                    emit("removed", reply.message);
                } else emit("error", reply.message);
                return;
            }
            if (!clockReady) clockOffset = reply.state.serverTime - (Date.now() + sent) / 2;
            session = reply.session;
            attached = true;
            storage(session);
            resetRound(reply.recovery?.pose.seq ?? 0);
            emit("entered", reply);
            status();
        } catch {
            if (data.kind === "resume" && session) {
                // Reconnect with a fresh transport before retrying the application session.
                socket.disconnect();
                setTimeout(() => { if (session) socket.connect(); }, 1000);
            } else {
                socket.disconnect();
                socket.connect();
                emit("error", "Pelayan belum mengesahkan penyertaan. Cuba lagi sebentar.");
            }
        } finally {
            entering = false;
        }
    }

    async function request(event, data) {
        if (!attached || !socket.connected) {
            emit("error", "Sambungan sedang dipulihkan.");
            return false;
        }
        try {
            const result = await socket.timeout(5000).emitWithAck(event, data);
            if (!result.ok) emit("error", result.message);
            return result.ok;
        } catch {
            emit("error", "Pelayan belum mengesahkan arahan.");
            return false;
        }
    }

    function leave() {
        if (!session) return;
        if (attached && socket.connected) socket.emit("room:leave", {});
        clear();
    }

    function resetRound(sequence = 0) {
        seq = sequence;
        lastSample = null;
        lastSent = 0;
    }

    function sample(local) {
        const round = number => Math.round(number * 100) / 100;
        return [round(local.pos.x), round(local.pos.y), round(local.pos.z), round(local.rotY),
            local.animState === "RUN" ? 1 : local.animState === "JUMP" ? 2 : 0, ++seq];
    }

    function sendPose(id, local, moving) {
        if (!attached || !socket.connected || !socket.io.engine?.transport?.writable) return;
        const now = performance.now();
        const slow = (latency ?? 0) > 200 || socket.io.engine.transport.name !== "websocket";
        const minInterval = moving ? (slow ? 105 : 58) : 250;
        if (now - lastSent < minInterval) return;
        const next = sample(local);
        if (lastSample && now - lastSent < 650 && next.slice(0, 5).every((value, index) => lastSample[index] === value)) return;
        lastSent = now;
        lastSample = next;
        socket.volatile.emit("round:pose", { id, sample: next });
    }

    function sendAction(id, type, local, item, callback) {
        if (!attached || !socket.connected) return callback?.(false);
        lastSent = performance.now();
        const next = sample(local);
        lastSample = next;
        socket.timeout(2200).emit("round:action", { id, type, item, sample: next },
            (error, result) => callback?.(!error && result?.ok, result?.score));
    }

    return {
        on(name, callback) { listeners[name] = callback; },
        start(roomFromUrl) {
            const saved = storage();
            if (saved?.token && (!roomFromUrl || saved.code === roomFromUrl)) session = saved;
            socket.connect();
            status();
        },
        enter, request, leave, resetRound, sendPose, sendAction,
        latency: () => latency ?? 0,
        now: () => Date.now() + clockOffset,
        attached: () => attached
    };
})();
