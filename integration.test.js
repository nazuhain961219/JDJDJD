"use strict";

const assert = require("node:assert/strict");
const { once } = require("node:events");
const { setTimeout: delay } = require("node:timers/promises");
const { test } = require("node:test");
const { io } = require("socket.io-client");
const { PNG } = require("pngjs");
const jsQR = require("jsqr");
const { createGameServer } = require("../server");
const { MINI_GAMES } = require("../public/js/game-rules");

const order = MINI_GAMES.map(game => game.id);

function packet(socket, event, predicate = () => true, timeout = 6000) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            socket.off(event, listener);
            reject(new Error(`Timeout waiting for ${event}`));
        }, timeout);
        function listener(data) {
            if (!predicate(data)) return;
            clearTimeout(timer);
            socket.off(event, listener);
            resolve(data);
        }
        socket.on(event, listener);
    });
}

async function fixture(t, options = {}) {
    const game = createGameServer({ countdownMs: 450, summaryMs: 850, ...options });
    game.server.listen(0, "127.0.0.1");
    await once(game.server, "listening");
    const base = `http://127.0.0.1:${game.server.address().port}`;
    const sockets = [];
    t.after(async () => {
        sockets.forEach(socket => socket.disconnect());
        await game.close();
    });
    async function connect(transport = "websocket") {
        const socket = io(base, {
            transports: [transport], forceNew: true, reconnection: false, autoConnect: false
        });
        sockets.push(socket);
        const ready = packet(socket, "connect");
        socket.connect();
        await ready;
        return socket;
    }
    const enter = (socket, data) => socket.timeout(2500).emitWithAck("room:enter", data);
    const command = (socket, name, data) => socket.timeout(2500).emitWithAck("host:command", { command: name, data });
    return { base, connect, enter, command };
}

test("QR HTTPS, lobi rentas pengangkutan, kuasa hos dan pemulihan sesi", async t => {
    const publicBase = "https://kejohanan-ptptn.example";
    const { base, connect, enter, command } = await fixture(t, { publicBase });
    const [host, alice, bob] = await Promise.all([connect(), connect("polling"), connect()]);
    const created = await enter(host, { kind: "create", profile: {} });
    assert.equal(created.ok, true);
    const code = created.session.code;
    const url = `${publicBase}/?room=${code}`;
    assert.equal(created.state.joinUrl, url);
    assert.equal((await fetch(base + "/healthz")).status, 200);
    const response = await fetch(`${base}/rooms/${code}/qr.png`);
    const png = PNG.sync.read(Buffer.from(await response.arrayBuffer()));
    assert.equal(jsQR(new Uint8ClampedArray(png.data), png.width, png.height).data, url);

    const both = packet(host, "room:state", state => state.players.length === 2);
    const [one, two] = await Promise.all([
        enter(alice, { kind: "join", code, profile: { name: "Nur & Aina" } }),
        enter(bob, { kind: "join", code, profile: { name: "Hakim" } })
    ]);
    const roster = await both;
    assert.deepEqual(new Set(roster.players.map(p => p.name)), new Set(["Nur & Aina", "Hakim"]));
    assert.equal(one.ok && two.ok, true);
    assert.equal(JSON.stringify(roster).includes(one.session.token), false);
    const ping = await alice.timeout(2500).emitWithAck("net:sync", {});
    const latency = packet(host, "room:state", state => state.players.some(p => p.id === one.session.id && p.latency !== null));
    alice.emit("net:pong", ping.id);
    await latency;

    for (const name of ["start", "pause", "restart", "endRound", "stop", "reset"]) {
        assert.equal((await command(alice, name)).ok, false, `Peserta tidak boleh menghantar ${name}`);
    }
    const countdowns = [host, alice, bob].map(socket => packet(socket, "room:state", state => state.phase === "COUNTDOWN"));
    assert.equal((await command(host, "start")).ok, true);
    const starts = await Promise.all(countdowns);
    assert.equal(new Set(starts.map(state => state.startAt)).size, 1);
    await packet(host, "room:state", state => state.phase === "PLAYING");

    const offline = packet(host, "room:state", state => state.players.some(p => p.id === two.session.id && !p.connected));
    bob.disconnect();
    await offline;
    const replacement = await connect();
    const resume = await enter(replacement, { ...two.session, kind: "resume" });
    assert.equal(resume.session.id, two.session.id);
    assert.equal(resume.state.phase, "PLAYING");
    assert.equal(resume.recovery.id, starts[0].roundId);

    const paused = packet(alice, "room:state", state => state.pausedAt != null);
    assert.equal((await command(host, "pause")).ok, true);
    const pausedRoom = await paused;
    await delay(120);
    const resumed = packet(alice, "room:state", state => state.pausedAt === null);
    assert.equal((await command(host, "pause")).ok, true);
    assert.ok((await resumed).endAt > pausedRoom.endAt);

    const originalRound = resume.state.roundId;
    const restarted = packet(host, "room:state", state => state.roundId > originalRound && state.phase === "COUNTDOWN");
    assert.equal((await command(host, "restart")).ok, true);
    assert.equal((await restarted).index, 0);
    await delay(100);
    const stop = packet(replacement, "room:state", state => state.phase === "PODIUM");
    assert.equal((await command(host, "stop")).ok, true);
    await stop;
    await delay(100);
    const reset = packet(alice, "room:state", state => state.phase === "LOBBY");
    assert.equal((await command(host, "reset")).ok, true);
    assert.equal((await reset).players.length, 2);

    const hostOffline = packet(alice, "room:state", state => !state.hostOnline);
    host.disconnect();
    await hostOffline;
    const newHost = await connect();
    assert.equal((await enter(newHost, { kind: "resume", ...created.session })).session.isHost, true);
    const waitingSeat = packet(alice, "room:state", state => state.players.some(p => p.id === two.session.id && !p.connected));
    replacement.disconnect();
    await waitingSeat;
    assert.equal((await command(newHost, "start")).ok, true);
    const afterStart = await connect();
    assert.equal((await enter(afterStart, { kind: "resume", ...two.session })).session.id, two.session.id);
    const removed = packet(alice, "room:removed");
    newHost.emit("room:leave", {});
    assert.match(await removed, /menutup bilik/);
});

test("Beban 18 peserta dan 1 hos dengan kedudukan serta mata Dodge Madness", async t => {
    const { connect, enter, command } = await fixture(t);
    const host = await connect();
    const { session } = await enter(host, { kind: "create", profile: {} });
    const clients = await Promise.all(Array.from({ length: 18 }, (_, i) => connect(i % 7 === 0 ? "polling" : "websocket")));
    const roster = packet(host, "room:state", state => state.players.length === 18);
    const profiles = await Promise.all(clients.map((socket, i) =>
        enter(socket, { kind: "join", code: session.code, profile: { name: `Peserta Ujian ${i + 1}` } })));
    assert.ok(profiles.every(reply => reply.ok));
    assert.equal((await roster).players.filter(p => p.connected).length, 18);

    const overflow = await connect();
    const denied = await enter(overflow, { kind: "join", code: session.code, profile: { name: "Lebihan" } });
    assert.match(denied.message, /penuh/);

    const dodgeFirst = ["DODGE_MADNESS", ...order.filter(id => id !== "DODGE_MADNESS")];
    assert.equal((await command(host, "config", { mode: "INDIVIDUAL", difficulty: "NORMAL", scale: 0.35, order: dodgeFirst })).ok, true);
    const playing = packet(host, "room:state", state => state.phase === "PLAYING");
    await delay(90);
    assert.equal((await command(host, "start")).ok, true);
    const round = await playing;
    assert.equal(round.index, 0);
    const frameCounts = new Map([host, ...clients].map(socket => [socket, 0]));
    for (const socket of frameCounts.keys()) {
        socket.on("round:frame", frame => {
            if (frame.rows.length === 18) frameCounts.set(socket, frameCounts.get(socket) + 1);
        });
    }

    const start = performance.now();
    let seq = 0;
    const interval = setInterval(() => {
        seq++;
        profiles.forEach((reply, index) => {
            const { x, z } = reply.profile.spawn;
            clients[index].volatile.emit("round:pose", {
                id: round.roundId, sample: [x + Math.sin(seq / 5), 1, z + Math.cos(seq / 5), 1, 1, seq]
            });
        });
    }, 65);
    let scored;
    try {
        scored = await packet(host, "round:frame", frame => frame.rows.length === 18 &&
            frame.rows.every(row => row[6] > 0 && row[7] >= 30), 6000);
    } finally {
        clearInterval(interval);
    }
    assert.equal(new Set(scored.rows.map(row => row[0])).size, 18);
    const minFrames = Math.min(...frameCounts.values());
    assert.ok(minFrames >= 12, `Klien paling perlahan menerima ${minFrames} bingkai`);
    t.diagnostic(`19 sambungan, minimum ${minFrames} bingkai lengkap/klien dalam ${Math.round(performance.now() - start)} ms.`);

    const summary = packet(host, "room:state", state => state.phase === "ROUND_SUMMARY");
    assert.equal((await command(host, "endRound")).ok, true);
    const result = await summary;
    assert.equal(result.results.length, 18);
    assert.equal(result.results[0].awarded, 1000);
    assert.equal(result.results[17].awarded, 150);
    const next = await packet(host, "room:state", state => state.phase === "COUNTDOWN" && state.index === 1);
    assert.equal(next.index, 1);
});

test("Tarikh tamat pusingan diselia pelayan walaupun hos terputus", async t => {
    let offset = 0;
    const { connect, enter, command } = await fixture(t, { clock: () => Date.now() + offset });
    const host = await connect();
    const player = await connect();
    const { session } = await enter(host, { kind: "create" });
    const joined = await enter(player, { kind: "join", code: session.code, profile: { name: "Peserta" } });
    const playing = packet(player, "room:state", state => state.phase === "PLAYING");
    assert.equal((await command(host, "start")).ok, true);
    const round = await playing;
    const offline = packet(player, "room:state", state => !state.hostOnline);
    host.disconnect();
    await offline;
    const summary = packet(player, "room:state", state => state.phase === "ROUND_SUMMARY");
    offset = round.endAt - Date.now() + 1;
    const result = await summary;
    assert.equal(result.results[0].id, joined.session.id);
    assert.equal(result.results[0].totalScore, 1000);
});

test("Tiga perlumbaan selesai selepas checkpoint dan masa penamat direkod oleh pelayan", async t => {
    let offset = 0;
    const { connect, enter, command } = await fixture(t, { clock: () => Date.now() + offset });
    const host = await connect();
    const client = await connect();
    const { session } = await enter(host, { kind: "create" });
    const entrant = await enter(client, { kind: "join", code: session.code, profile: { name: "Pelumba" } });
    const { arenaRules, isRaceGame } = require("../public/js/game-rules");
    const races = order.filter(isRaceGame);
    assert.equal((await command(host, "config", {
        mode: "INDIVIDUAL", difficulty: "NORMAL", scale: 0.35,
        order: [...races, ...order.filter(id => !isRaceGame(id))]
    })).ok, true);

    offset += 100;
    const firstCountdown = packet(host, "room:state", state => state.phase === "COUNTDOWN");
    assert.equal((await command(host, "start")).ok, true);
    let countdown = await firstCountdown;
    for (const [index, id] of races.entries()) {
        const active = packet(host, "room:state", state => state.phase === "PLAYING" && state.index === index);
        offset += 470;
        const round = await active;
        const arena = arenaRules(id);
        const finish = arena.finish;
        const initial = entrant.profile.spawn;
        let sequence = 0;

        const correction = packet(client, "round:correction");
        client.emit("round:pose", { id: round.roundId, sample: [finish.x, finish.y + 2, finish.z, 0, 1, ++sequence] });
        assert.equal((await correction).pose.z, initial.z);

        let position = [initial.x, initial.y, initial.z];
        const waypoints = [
            ...arena.checkpoints.map(({ x, y, z }) => [x, y + 1.5, z]),
            [finish.x, finish.y + 2, finish.z - 0.4]
        ];
        const done = packet(host, "room:state", state => state.phase === "ROUND_SUMMARY" && state.index === index);
        for (const point of waypoints) {
            const start = position;
            const steps = Math.ceil(Math.hypot(...start.map((value, dim) => value - point[dim])) / 5);
            for (let step = 1; step <= steps; step++) {
                position = start.map((value, dim) => value + (point[dim] - value) * step / steps);
                offset += 250;
                client.emit("round:pose", { id: round.roundId, sample: [...position, 0, 1, ++sequence] });
                // Acknowledged event flushes each preceding position over the actual socket.
                await client.timeout(2000).emitWithAck("room:profile", { ready: true });
            }
        }
        const result = await done;
        assert.equal(result.players[0].progress, 100);
        assert.ok(result.players[0].finishedTime > 0);
        assert.equal(result.results[0].totalScore, 1000 * (index + 1));
        if (index + 1 < races.length) {
            const next = packet(host, "room:state", state => state.phase === "COUNTDOWN" && state.index === index + 1);
            offset += 870;
            countdown = await next;
            assert.equal(countdown.index, index + 1);
        }
    }
});
