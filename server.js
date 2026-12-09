"use strict";

const { createServer } = require("node:http");
const { randomBytes, randomInt, randomUUID } = require("node:crypto");
const path = require("node:path");
const express = require("express");
const compression = require("compression");
const QRCode = require("qrcode");
const { Server } = require("socket.io");
const rules = require("./public/js/game-rules");

const MAX_PLAYERS = 18;
const HOST_GRACE = 10 * 60_000;
const LOBBY_GRACE = 3 * 60_000;
const ROOM_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_PATTERN = /^[A-HJ-NP-Z2-9]{6}$/;
const TEAMS = ["Biru", "Kuning", "Putih"];
const accessories = new Set(["NONE", "CROWN", "VISOR", "ANTENNA", "CAP"]);
const durations = new Map(rules.MINI_GAMES.map(({ id, duration }) => [id, duration]));
const arenas = new Map([...durations.keys()].map(id => [id, rules.arenaRules(id)]));
const phases = { LOBBY: "LOBBY", COUNTDOWN: "COUNTDOWN", PLAYING: "PLAYING", SUMMARY: "ROUND_SUMMARY", PODIUM: "PODIUM" };

function cleanProfile(payload) {
    const data = payload ?? {};
    return {
        name: typeof data.name === "string" ? data.name.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 18) : "",
        avatarId: Number.isInteger(data.avatarId) && data.avatarId >= 1 && data.avatarId <= MAX_PLAYERS ? data.avatarId : 1,
        outfitColor: typeof data.outfitColor === "string" && /^#[\da-f]{6}$/i.test(data.outfitColor) ? data.outfitColor : "#00D4FF",
        accessory: accessories.has(data.accessory) ? data.accessory : "NONE"
    };
}

function createGameServer({
    publicBase = process.env.PUBLIC_BASE_URL || process.env.RENDER_EXTERNAL_URL,
    clock = Date.now,
    countdownMs = 4000,
    summaryMs = 10_000
} = {}) {
    const publicUrl = publicBase ? new URL(publicBase) : null;
    if (publicUrl && (publicUrl.origin === "null" || !["http:", "https:"].includes(publicUrl.protocol) ||
        publicUrl.username || publicUrl.password || publicUrl.pathname !== "/" || publicUrl.search || publicUrl.hash)) {
        throw new Error("PUBLIC_BASE_URL mesti mengandungi origin HTTP(S) sahaja.");
    }

    const app = express();
    app.disable("x-powered-by");
    app.use((req, res, next) => {
        res.set({
            "X-Content-Type-Options": "nosniff",
            "Referrer-Policy": "same-origin",
            "Content-Security-Policy": "default-src 'self'; script-src 'self'; script-src-attr 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' ws: wss:; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'self'"
        });
        next();
    });
    app.use(compression());
    const server = createServer(app);
    const io = new Server(server, {
        maxHttpBufferSize: 12_000,
        pingInterval: 6000,
        pingTimeout: 9500
    });
    const rooms = new Map();
    const root = __dirname;

    app.get("/healthz", (_req, res) => res.json({ ok: true }));
    app.get("/rooms/:code/qr.png", async (req, res) => {
        const room = rooms.get(req.params.code);
        if (!room) return res.sendStatus(404);
        // On Render, the platform-provided public HTTPS origin takes priority.
        const url = joinUrl(room, publicUrl?.origin || `${req.protocol}://${req.get("host")}`);
        const png = await QRCode.toBuffer(url, { width: 192, margin: 4, errorCorrectionLevel: "M", color: { dark: "#0B1026", light: "#FFFFFF" } });
        res.type("png").set("Cache-Control", "no-store").send(png);
    });
    app.get("/vendor/three.js", (_req, res) => res.sendFile(path.join(root, "node_modules/three/build/three.min.js"), { maxAge: "1d" }));
    app.get("/vendor/tone.js", (_req, res) => res.sendFile(path.join(root, "node_modules/tone/build/Tone.js"), { maxAge: "1d" }));
    app.use("/fonts/inter", express.static(path.join(root, "node_modules/@fontsource/inter/files"), { maxAge: "7d" }));
    app.use("/fonts/orbitron", express.static(path.join(root, "node_modules/@fontsource/orbitron/files"), { maxAge: "7d" }));
    app.use(express.static(path.join(root, "public")));

    function joinUrl(room, origin = publicUrl?.origin) {
        if (!origin) return null;
        const url = new URL("/", origin);
        url.searchParams.set("room", room.code);
        return url.href;
    }

    function newCode() {
        let code;
        do {
            code = Array.from({ length: 6 }, () => ROOM_CHARS[randomInt(ROOM_CHARS.length)]).join("");
        } while (rooms.has(code));
        return code;
    }

    function newMember(profile, isHost, slot = 0) {
        return {
            id: randomUUID(), token: randomBytes(32).toString("hex"), profile, isHost, slot,
            ready: isHost, socketId: null, disconnectedAt: null, latency: null, team: TEAMS[slot % TEAMS.length],
            totalScore: 0, firstPlaceCount: 0, top3Count: 0, bestRank: MAX_PLAYERS,
            lastRoundRank: MAX_PLAYERS, miniGameScores: {}, roundScore: 0, progress: 0, finishedTime: null
        };
    }

    function createRoom(profile) {
        const room = {
            code: newCode(), host: newMember({ ...profile, name: "Hos JD" }, true),
            players: new Map(), phase: phases.LOBBY, revision: 0, roundId: 0, index: 0,
            mode: "INDIVIDUAL", difficulty: "NORMAL", scale: 1, order: [...durations.keys()], results: []
        };
        rooms.set(room.code, room);
        return room;
    }

    function playerInfo(member) {
        return {
            ...member.profile, id: member.id, ready: member.ready, team: member.team,
            spawn: { ...spawnPosition(member), rot: Math.PI },
            connected: Boolean(member.socketId), latency: member.latency,
            roundScore: member.roundScore, progress: member.progress, finishedTime: member.finishedTime,
            totalScore: member.totalScore, firstPlaceCount: member.firstPlaceCount,
            top3Count: member.top3Count, bestRank: member.bestRank, lastRoundRank: member.lastRoundRank,
            miniGameScores: member.miniGameScores
        };
    }

    function playersForRound(room) {
        return [...room.players.values()].filter(player => player.eligible);
    }

    function roomState(room) {
        return {
            code: room.code, joinUrl: joinUrl(room), serverTime: clock(), revision: room.revision,
            phase: room.phase, roundId: room.roundId, index: room.index, mode: room.mode,
            difficulty: room.difficulty, scale: room.scale, order: room.order,
            startAt: room.startAt ?? null, endAt: room.endAt ?? null, pausedAt: room.pausedAt ?? null,
            resumeAt: room.resumeAt ?? null, nextAt: room.nextAt ?? null, seed: room.seed ?? 0,
            duration: room.duration ?? 0, results: room.results, hostOnline: Boolean(room.host.socketId),
            players: [...room.players.values()].map(playerInfo)
        };
    }

    function publish(room) {
        room.revision++;
        io.to(room.code).emit("room:state", roomState(room));
    }

    function resetTotals(player) {
        Object.assign(player, {
            totalScore: 0, firstPlaceCount: 0, top3Count: 0, bestRank: MAX_PLAYERS,
            lastRoundRank: MAX_PLAYERS, miniGameScores: {}, roundScore: 0, progress: 0, finishedTime: null
        });
    }

    function spawnPosition(player) {
        const x = ((player.slot % 6) - 2.5) * 0.94;
        const z = 4 + Math.floor(player.slot / 6) * 1.35;
        return { x, y: 1.55, z };
    }

    function startCountdown(room, time) {
        room.roundId++;
        room.phase = phases.COUNTDOWN;
        room.seed = randomInt(0x7fffffff);
        room.game = room.order[room.index];
        room.arena = arenas.get(room.game);
        room.duration = Math.max(25, Math.round(durations.get(room.game) * room.scale));
        room.startAt = time + countdownMs;
        room.endAt = room.startAt + room.duration * 1000;
        room.nextAt = room.pausedAt = room.resumeAt = null;
        room.results = [];
        room.lastFrameAt = 0;
        room.lastMotionAt = room.startAt;
        for (const player of room.players.values()) {
            const spawn = spawnPosition(player);
            Object.assign(player, {
                roundScore: 0, progress: 0, finishedTime: null, checkpoint: { ...spawn, index: 0 },
                pose: { ...spawn, rot: Math.PI, anim: 0, seq: 0, at: room.startAt },
                pickups: new Map(), magnetUntil: 0, speedUntil: 0, lastHit: -Infinity, lastFall: -Infinity,
                survivalSecond: 0, panicCycle: -1
            });
        }
        publish(room);
    }

    function resetLobby(room) {
        room.phase = phases.LOBBY;
        room.index = 0;
        room.roundId++;
        room.startAt = room.endAt = room.nextAt = room.pausedAt = room.resumeAt = null;
        room.results = [];
        for (const player of room.players.values()) {
            resetTotals(player);
            player.eligible = false;
            player.ready = false;
            if (!player.socketId && !player.token) room.players.delete(player.id);
        }
        publish(room);
    }

    function completeRound(room, time) {
        const ranked = playersForRound(room).sort((a, b) => rules.roundRanking(room.game, a, b));
        room.results = ranked.map((player, index) => {
            const rank = index + 1;
            const awarded = Math.max(150, 1050 - 50 * rank);
            player.totalScore += awarded;
            player.lastRoundRank = rank;
            player.firstPlaceCount += Number(rank === 1);
            player.top3Count += Number(rank <= 3);
            player.bestRank = Math.min(player.bestRank, rank);
            player.miniGameScores[room.game] = awarded;
            return { ...player.profile, id: player.id, rank, awarded, totalScore: player.totalScore };
        });
        room.phase = phases.SUMMARY;
        room.nextAt = time + summaryMs;
        room.pausedAt = room.resumeAt = null;
        publish(room);
    }

    function podium(room) {
        room.phase = phases.PODIUM;
        room.nextAt = room.pausedAt = room.resumeAt = null;
        publish(room);
    }

    function nextRound(room, time) {
        if (room.index + 1 === room.order.length) return podium(room);
        room.index++;
        startCountdown(room, time);
    }

    function countdownTime(room, now) {
        return room.pausedAt ?? Math.min(now, room.endAt);
    }

    function elapsedTime(room, now) {
        return Math.max(0, (countdownTime(room, now) - room.startAt) / 1000);
    }

    function addScore(player, amount) {
        player.roundScore = Math.max(0, player.roundScore + amount);
    }

    function applyClockScores(room, time) {
        const elapsed = elapsedTime(room, time);
        if (room.game === "DODGE_MADNESS") {
            const seconds = Math.min(room.duration - 1, Math.floor(elapsed));
            for (const player of playersForRound(room)) {
                if (player.socketId) addScore(player, 15 * Math.max(0, seconds - player.survivalSecond));
                player.survivalSecond = seconds;
            }
        }
        if (room.game !== "COLOUR_PANIC") return;
        const panic = rules.panicState(room.seed, elapsed, room.difficulty);
        if (!panic.dropping) return;
        for (const player of playersForRound(room)) {
            if (player.panicCycle === panic.cycle) continue;
            player.panicCycle = panic.cycle;
            const { x, y, z } = player.pose;
            if (player.socketId && y >= 0.5 && room.arena.platforms.some(tile =>
                tile.colorIdx === panic.target && Math.abs(x - tile.x) < tile.w / 2 + 0.3 &&
                Math.abs(z - tile.z) < tile.d / 2 + 0.3)) addScore(player, 100);
        }
    }

    function frame(room, time) {
        const rows = playersForRound(room).filter(player => player.socketId || player.finishedTime != null)
            .map(player => {
                const { x, y, z, rot, anim, seq } = player.pose;
                return [player.id, x, y, z, rot, anim, seq, player.roundScore, player.progress, player.finishedTime];
            });
        io.to(room.code).volatile.emit("round:frame", { id: room.roundId, time, rows });
    }

    function advance(room, time) {
        if (room.phase === phases.COUNTDOWN && time >= room.startAt) {
            room.phase = phases.PLAYING;
            publish(room);
        }
        if (room.phase === phases.PLAYING && room.resumeAt && time >= room.resumeAt) {
            const delay = room.resumeAt - room.pausedAt;
            room.startAt += delay;
            room.endAt += delay;
            for (const player of playersForRound(room)) player.pose.at = room.resumeAt;
            room.resumeAt = null;
            room.pausedAt = null;
            publish(room);
        }
        if (room.phase === phases.PLAYING && room.pausedAt == null) {
            applyClockScores(room, time);
            const players = playersForRound(room);
            if (time >= room.endAt || (rules.isRaceGame(room.game) && players.length &&
                players.every(player => player.finishedTime != null))) {
                completeRound(room, time);
            } else {
                const moving = time - room.lastMotionAt < 300;
                const interval = moving ? (players.length > 9 ? 85 : 50) : 250;
                if (time - room.lastFrameAt >= interval - 3) {
                    frame(room, time);
                    room.lastFrameAt = time;
                }
            }
        }
        if (room.phase === phases.SUMMARY && time >= room.nextAt) nextRound(room, time);
    }

    function updateRace(room, player, time) {
        if (!rules.isRaceGame(room.game) || player.finishedTime != null) return;
        const { x, y, z } = player.pose;
        const cp = room.arena.checkpoints.find(item => item.index === player.checkpoint.index + 1);
        if (cp && Math.abs(x - cp.x) < 6 && Math.abs(z - cp.z) < 3.5 && y >= cp.y && y <= cp.y + 6) {
            player.checkpoint = { ...cp };
        }
        const finish = room.arena.finish;
        const canFinish = player.checkpoint.index === room.arena.checkpoints.length &&
            z <= finish.z && z >= finish.z - 7 && Math.abs(x - finish.x) < 8 &&
            y >= finish.y + 0.5 && y <= finish.y + 8;
        if (canFinish) {
            player.finishedTime = Math.round(elapsedTime(room, time) * 1000) / 1000;
            player.progress = 100;
        } else if (y > -1 && Math.abs(x) <= 12) {
            const progress = Math.round((4 - z) / (4 - finish.z) * 1000) / 10;
            player.progress = Math.max(player.progress, Math.min(99.9, progress));
        }
    }

    function acceptPose(room, player, sample, time, correct) {
        if (!Array.isArray(sample) || sample.length !== 6 || !sample.every(Number.isFinite)) return false;
        const [x, y, z, rot, anim, seq] = sample;
        const from = player.pose;
        if (!Number.isSafeInteger(seq) || seq <= from.seq || ![0, 1, 2].includes(anim)) return false;
        const dt = Math.min(1, Math.max(0, (time - from.at) / 1000));
        if (Math.abs(x) > 58 || y < -12 || y > 48 || z > 48 || z < (room.arena.finish?.z ?? -34) - 28 ||
            Math.hypot(x - from.x, z - from.z) > 22 * dt + 1.7 || Math.abs(y - from.y) > 35 * dt + 1.7) {
            correct();
            return false;
        }
        if (Math.hypot(x - from.x, y - from.y, z - from.z) > 0.025 || anim !== from.anim || Math.abs(rot - from.rot) > 0.02) {
            room.lastMotionAt = time;
        }
        player.pose = { x, y, z, rot: Math.atan2(Math.sin(rot), Math.cos(rot)), anim, seq, at: time };
        updateRace(room, player, time);
        return true;
    }

    function privateRoundState(room, player, time) {
        return player.isHost || !player.pose || room.phase === phases.LOBBY ? null : {
            id: room.roundId, pose: player.pose, checkpoint: player.checkpoint,
            pickups: [...player.pickups].map(([index, expiry]) => [index, Math.max(0, expiry - elapsedTime(room, time))])
                .filter(([, remaining]) => remaining > 0),
            magnet: Math.max(0, player.magnetUntil - elapsedTime(room, time)),
            speed: Math.max(0, player.speedUntil - elapsedTime(room, time))
        };
    }

    function roomError(message) { return { ok: false, message }; }
    function memberOf(socket) {
        const room = rooms.get(socket.data.code);
        if (!room) return {};
        const player = socket.data.id === room.host.id ? room.host : room.players.get(socket.data.id);
        return player?.socketId === socket.id ? { room, player } : {};
    }

    function attach(socket, room, player, ack) {
        const other = io.sockets.sockets.get(player.socketId);
        player.socketId = socket.id;
        if (other && other !== socket) {
            other.emit("room:removed", "Sesi ini dibuka pada tab lain.");
            other.leave(room.code);
            other.disconnect();
        }
        player.disconnectedAt = null;
        socket.data.code = room.code;
        socket.data.id = player.id;
        socket.join(room.code);
        ack({
            ok: true, session: { code: room.code, token: player.token, id: player.id, isHost: player.isHost },
            profile: playerInfo(player), state: roomState(room), recovery: privateRoundState(room, player, clock())
        });
        publish(room);
    }

    function closeRoom(room, message) {
        rooms.delete(room.code);
        io.to(room.code).emit("room:removed", message);
        io.in(room.code).socketsLeave(room.code);
    }

    function detach(socket, room, player, explicit) {
        player.socketId = null;
        player.latency = null;
        player.disconnectedAt = clock();
        socket.leave(room.code);
        delete socket.data.code;
        delete socket.data.id;
        if (explicit && player.isHost) return closeRoom(room, "Hos telah menutup bilik.");
        if (explicit) {
            player.token = null;
            if (room.phase === phases.LOBBY) room.players.delete(player.id);
        }
        publish(room);
    }

    function hostCommand(room, command, data, time) {
        advance(room, time);
        const phase = room.phase;
        if (phase === phases.LOBBY && command === "config") {
            if (!["INDIVIDUAL", "TEAM", "CUSTOM"].includes(data?.mode) ||
                !["EASY", "NORMAL", "HARD"].includes(data?.difficulty) ||
                ![0.35, 0.5, 1].includes(data?.scale) ||
                !Array.isArray(data?.order) || data.order.length !== durations.size ||
                new Set(data.order).size !== durations.size || data.order.some(id => !durations.has(id))) {
                return roomError("Tetapan kejohanan tidak sah.");
            }
            Object.assign(room, { mode: data.mode, difficulty: data.difficulty, scale: data.scale, order: data.order });
            publish(room);
        } else if (phase === phases.LOBBY && command === "teams") {
            [...room.players.values()].forEach((player, idx) => { player.team = TEAMS[idx % TEAMS.length]; });
            publish(room);
        } else if (phase === phases.LOBBY && command === "kick") {
            const target = room.players.get(data?.id);
            if (!target) return roomError("Peserta tiada dalam bilik.");
            room.players.delete(target.id);
            const socket = io.sockets.sockets.get(target.socketId);
            socket?.leave(room.code);
            socket?.emit("room:removed", "Hos telah mengeluarkan anda dari bilik.");
            publish(room);
        } else if (phase === phases.LOBBY && command === "start") {
            if (![...room.players.values()].some(player => player.socketId)) return roomError("Sekurang-kurangnya seorang peserta perlu menyertai bilik.");
            for (const player of room.players.values()) {
                player.eligible = true;
                resetTotals(player);
            }
            room.index = 0;
            startCountdown(room, time);
        } else if (phase === phases.PLAYING && command === "pause") {
            if (room.resumeAt) return roomError("Permainan sedang disambung.");
            if (room.pausedAt == null) room.pausedAt = time;
            else {
                room.resumeAt = time + 350;
            }
            publish(room);
        } else if (phase === phases.PLAYING && command === "endRound") {
            completeRound(room, time);
        } else if ([phases.COUNTDOWN, phases.PLAYING].includes(phase) && command === "restart") {
            startCountdown(room, time);
        } else if ([phases.PLAYING, phases.SUMMARY].includes(phase) && command === "next") {
            nextRound(room, time);
        } else if ([phases.COUNTDOWN, phases.PLAYING, phases.SUMMARY].includes(phase) && command === "stop") {
            podium(room);
        } else if (command === "reset") {
            resetLobby(room);
        } else {
            return roomError("Arahan tidak tersedia pada fasa ini.");
        }
        return { ok: true };
    }

    io.on("connection", socket => {
        let lastEntry = -Infinity;
        let lastHostCommand = -Infinity;
        let lastPose = -Infinity;
        let lastAction = -Infinity;
        let lastPing = 0;
        let challenge;

        socket.on("room:enter", (data, ack) => {
            if (typeof ack !== "function") return;
            const time = clock();
            if (time - lastEntry < 300) return ack(roomError("Cuba lagi sebentar."));
            lastEntry = time;
            if (memberOf(socket).player) return ack(roomError("Anda sudah berada di dalam bilik."));
            const profile = cleanProfile(data?.profile);
            if (data?.kind === "create") {
                if (rooms.size >= 200) return ack(roomError("Pelayan sedang penuh. Cuba sebentar lagi."));
                const room = createRoom(profile);
                return attach(socket, room, room.host, ack);
            }
            const code = typeof data?.code === "string" && data.code.trim().toUpperCase();
            const room = code && CODE_PATTERN.test(code) ? rooms.get(code) : null;
            if (!room) return ack(roomError("Bilik tidak dijumpai atau sudah tamat."));
            if (data.kind === "resume") {
                const player = data.id === room.host.id ? room.host : room.players.get(data.id);
                if (!player?.token || player.token !== data.token) return ack(roomError("Sesi tamat. Minta hos berkongsi kod yang baharu."));
                advance(room, time);
                return attach(socket, room, player, ack);
            }
            if (data.kind !== "join" || !profile.name) return ack(roomError("Sila masukkan nama panggilan anda."));
            if (room.phase !== phases.LOBBY) return ack(roomError("Kejohanan sudah bermula."));
            if (room.players.size >= MAX_PLAYERS) return ack(roomError("Bilik sudah penuh (18 peserta)."));
            const occupied = new Set([...room.players.values()].map(player => player.slot));
            const slot = Array.from({ length: MAX_PLAYERS }, (_, idx) => idx).find(idx => !occupied.has(idx));
            const player = newMember(profile, false, slot);
            room.players.set(player.id, player);
            attach(socket, room, player, ack);
        });

        socket.on("room:leave", (_, ack) => {
            const { room, player } = memberOf(socket);
            if (player) detach(socket, room, player, true);
            if (typeof ack === "function") ack({ ok: true });
        });

        socket.on("room:profile", (data, ack) => {
            if (typeof ack !== "function") return;
            const { room, player } = memberOf(socket);
            if (!player) return ack(roomError("Sila sambung semula ke bilik."));
            if (room.phase !== phases.LOBBY) return ack(roomError("Profil hanya boleh diubah di lobi."));
            const profile = cleanProfile({ ...player.profile, ...data });
            const { outfitColor, avatarId, accessory } = profile;
            player.profile = { ...player.profile, outfitColor, avatarId, accessory };
            if (!player.isHost && typeof data?.ready === "boolean") player.ready = data.ready;
            publish(room);
            ack({ ok: true });
        });

        socket.on("host:command", (data, ack) => {
            if (typeof ack !== "function") return;
            const { room, player } = memberOf(socket);
            if (!player?.isHost) return ack(roomError("Arahan ini hanya untuk hos."));
            const time = clock();
            if (time - lastHostCommand < 70) return ack(roomError("Cuba lagi sebentar."));
            lastHostCommand = time;
            ack(hostCommand(room, data?.command, data?.data, time));
        });

        socket.on("net:sync", (_, ack) => {
            if (typeof ack !== "function") return;
            const time = clock();
            if (time - lastPing < 750) return;
            lastPing = time;
            challenge = { id: randomInt(0x7fffffff), at: time };
            ack({ time, id: challenge.id });
        });

        socket.on("net:pong", id => {
            if (!challenge || challenge.id !== id) return;
            const { room, player } = memberOf(socket);
            const latency = Math.round(Math.max(0, Math.min(10_000, clock() - challenge.at)));
            challenge = null;
            if (player) {
                const previous = player.latency;
                player.latency = latency;
                if (room.phase === phases.LOBBY && (previous === null || Math.abs(previous - latency) >= 8)) publish(room);
            }
        });

        function activePlayer(data, time) {
            const { room, player } = memberOf(socket);
            if (!player || player.isHost || room.roundId !== data?.id || room.phase !== phases.PLAYING ||
                room.pausedAt != null || time >= room.endAt) return {};
            return { room, player };
        }

        socket.on("round:pose", data => {
            const time = clock();
            if (time - lastPose < 22) return;
            const { room, player } = activePlayer(data, time);
            if (!player) return;
            lastPose = time;
            acceptPose(room, player, data.sample, time, () => {
                socket.emit("round:correction", { id: room.roundId, pose: player.pose });
            });
        });

        socket.on("round:action", (data, ack) => {
            if (typeof ack !== "function") return;
            const time = clock();
            const { room, player } = activePlayer(data, time);
            if (!player || (data.type !== "pickup" && time - lastAction < 15)) return ack({ ok: false });
            if (data.type !== "pickup") lastAction = time;
            const corrected = () => socket.emit("round:correction", { id: room.roundId, pose: player.pose });
            if (!acceptPose(room, player, data.sample, time, corrected)) return ack({ ok: false });
            const elapsed = elapsedTime(room, time);
            const { x, y, z } = player.pose;
            if (data.type === "pickup") {
                const item = Number.isInteger(data.item) ? room.arena.items[data.item] : null;
                const reach = player.magnetUntil > elapsed ? 10.5 : 2.5;
                if (!item || player.pickups.get(data.item) > elapsed ||
                    Math.hypot(x - item.x, y - item.y, z - item.z) > reach) return ack({ ok: false });
                player.pickups.set(data.item, elapsed + 6);
                if (item.type === "POWER_MAGNET") {
                    player.magnetUntil = elapsed + 8;
                    player.speedUntil = 0;
                } else if (item.type === "POWER_SPEED") {
                    player.speedUntil = elapsed + 8;
                    player.magnetUntil = 0;
                }
                const double = room.game === "COIN_FRENZY" && room.endAt - time <= 15_000;
                addScore(player, rules.points[item.type] * (double ? 2 : 1));
            } else if (data.type === "fall" && y <= -7.6 && time - player.lastFall >= 650) {
                player.lastFall = time;
                const cp = player.checkpoint;
                player.pose = { ...player.pose, x: cp.x, y: cp.y + 1.5, z: cp.z, anim: 2 };
                if (!rules.isRaceGame(room.game)) addScore(player, -30);
                corrected();
            } else if (data.type === "hit" && room.game === "DODGE_MADNESS" && time - player.lastHit >= 650) {
                const nearby = room.arena.hazards.some(hazard => {
                    if (hazard.type === "BALL") {
                        const ballX = hazard.x + rules.ballOffset(elapsed, hazard.speed);
                        return Math.hypot(x - ballX, y - hazard.y, z - hazard.z) < hazard.radius + 2.0;
                    }
                    const angle = hazard.speed * elapsed;
                    return y < 1.8 && Math.hypot(x, z) < hazard.length + 1 &&
                        Math.abs(x * -Math.sin(angle) - z * Math.cos(angle)) < 1.9;
                });
                if (!nearby) return ack({ ok: false });
                player.lastHit = time;
                addScore(player, -40);
            } else {
                return ack({ ok: false });
            }
            ack({ ok: true, score: player.roundScore });
        });

        socket.on("disconnect", () => {
            const { room, player } = memberOf(socket);
            if (player) detach(socket, room, player, false);
        });
    });

    let lastCleanup = 0;
    const timer = setInterval(() => {
        const time = clock();
        const clean = time - lastCleanup >= 5000;
        if (clean) lastCleanup = time;
        for (const room of rooms.values()) {
            if (clean && !room.host.socketId && time - room.host.disconnectedAt >= HOST_GRACE) {
                closeRoom(room, "Tempoh penyambungan semula hos telah tamat.");
                continue;
            }
            if (clean && room.phase === phases.LOBBY) {
                let changed = false;
                for (const [id, player] of room.players) {
                    if (!player.socketId && time - player.disconnectedAt >= LOBBY_GRACE) {
                        room.players.delete(id);
                        changed = true;
                    }
                }
                if (changed) publish(room);
            }
            advance(room, time);
        }
    }, 25);
    timer.unref();

    return { app, server, io, close: () => { clearInterval(timer); return io.close(); } };
}

if (require.main === module) {
    const port = Number(process.env.PORT || 3000);
    const game = createGameServer();
    game.server.listen(port, "0.0.0.0", () => console.log(`Jabatan Dasar Hyper Casual Games · port ${port}`));
    process.once("SIGTERM", () => game.close());
    process.once("SIGINT", () => game.close());
}

module.exports = { createGameServer };
