// =========================================================
// 1. GLOBAL STATE, AVATARS, OUTFITS & MINI GAME DEFINITIONS
// =========================================================
let clientId = "local-practice";

const AVATARS = [
    { id: 1, name: "Pakar Dasar", color: "#2F2F82", accent: "#FDE900" },
    { id: 2, name: "Jaguh Audit", color: "#00D4FF", accent: "#0B1026" },
    { id: 3, name: "Master Excel", color: "#10B981", accent: "#0B1026" },
    { id: 4, name: "Raja Mesyuarat", color: "#8B5CF6", accent: "#FFFFFF" },
    { id: 5, name: "Kapten KPI", color: "#FF7849", accent: "#0B1026" },
    { id: 6, name: "Wira Kualiti", color: "#FDE900", accent: "#2F2F82" },
    { id: 7, name: "Kapten Integriti", color: "#3B82F6", accent: "#FFFFFF" },
    { id: 8, name: "Ninja Dokumentasi", color: "#1E293B", accent: "#00D4FF" },
    { id: 9, name: "Pakar Strategi", color: "#6366F1", accent: "#FDE900" },
    { id: 10, name: "Jaguh Inovasi", color: "#EC4899", accent: "#FFFFFF" },
    { id: 11, name: "Wira Proses Kerja", color: "#14B8A6", accent: "#0B1026" },
    { id: 12, name: "Master Data", color: "#0EA5E9", accent: "#FDE900" },
    { id: 13, name: "Wira Digital", color: "#A855F7", accent: "#FDE900" },
    { id: 14, name: "Pecutan JD", color: "#F97316", accent: "#FFFFFF" },
    { id: 15, name: "Legenda JD", color: "#EAB308", accent: "#0B1026" },
    { id: 16, name: "Jaguh Trail", color: "#22C55E", accent: "#0B1026" },
    { id: 17, name: "Kapten Polisi", color: "#1D4ED8", accent: "#FDE900" },
    { id: 18, name: "Wira Korporat", color: "#F43F5E", accent: "#FFFFFF" }
];

const OUTFIT_COLORS = [
    { name: "Biru Korporat", hex: "#2F2F82" },
    { name: "Kuning PTPTN", hex: "#FDE900" },
    { name: "Electric Blue", hex: "#00D4FF" },
    { name: "Neon Purple", hex: "#8B5CF6" },
    { name: "Emerald Green", hex: "#10B981" },
    { name: "Coral Orange", hex: "#FF7849" },
    { name: "Putih Bersih", hex: "#FFFFFF" },
    { name: "Merah Delima", hex: "#EF4444" }
];

const { MINI_GAMES, PANIC_COLORS, isRaceGame, roundRanking } = GameRules;

const state = {
    screen: "LANDING",
    roomCode: "",
    isHost: false,
    isPractice: false,
    isProjector: false,
    isPaused: false,
    projectorCamMode: "AUTO",
    rankProjectionMode: "ROUND",
    mode: "INDIVIDUAL", // INDIVIDUAL, TEAM, CUSTOM
    difficulty: "NORMAL", // EASY, NORMAL, HARD
    durationScale: 1,
    gameOrder: MINI_GAMES.map(m => m.id),
    currentRoundIndex: 0,
    roundTimeLeft: 120,
    myProfile: {
        id: clientId,
        name: "Peserta JD",
        avatarId: 1,
        outfitColor: "#00D4FF",
        accessory: "NONE",
        team: "Biru",
        ready: false,
        roundScore: 0,
        totalScore: 0,
        progress: 0,
        finishedTime: null,
        status: "Aktif"
    },
    players: {},
    settings: {
        graphics: "AUTO",
        muted: false,
        showTouch: true,
        reduceMotion: false
    }
};


// =========================================================
// 2. SOCKET.IO ROOM AND ROUND STATE
// =========================================================
let roomState = null;
let attachedToRoom = false;
let recoveryState = null;
let liveVersion = 0;
let lastRankVersion = -1;
const remoteTracks = new Map();
const byId = id => document.getElementById(id);

function escapeHTML(value) {
    return String(value).replace(/[&<>"']/g, char => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[char]);
}

function isSpectator() {
    return state.isHost && !state.isPractice;
}

function networkStatus(text, attached) {
    attachedToRoom = attached;
    const label = byId("network-status");
    const visible = Boolean(state.roomCode && !state.isPractice);
    const value = roomState && !roomState.hostOnline && !state.isHost && attached ? `${text} · Hos terputus` : text;
    if (label.textContent !== value) label.textContent = value;
    label.classList.toggle("hidden", !visible);
    byId("net-status-label").textContent = value;
}

function hostCommand(command, data) {
    if (!state.isHost || state.isPractice) return;
    return Network.request("host:command", { command, data });
}

function roomElapsed() {
    if (state.isPractice) return practiceElapsed;
    if (!roomState?.startAt) return 0;
    return Math.max(0, (Math.min(roomState.pausedAt ?? Network.now(), roomState.endAt) - roomState.startAt) / 1000);
}

function updateRoundClock() {
    if (!roomState || state.isPractice) return;
    const now = Network.now();
    if (state.screen === "COUNTDOWN") {
        const value = String(Math.max(0, Math.ceil((roomState.startAt - now) / 1000)));
        const number = byId("cd-number");
        if (number.textContent !== value) {
            number.textContent = value;
            if (+value > 0) playSound("countdown");
        }
    } else if (state.screen === "PLAYING") {
        const seconds = Math.max(0, Math.ceil((roomState.endAt - (roomState.pausedAt ?? now)) / 1000));
        if (state.roundTimeLeft !== seconds) {
            state.roundTimeLeft = seconds;
            updateTimerDisplay(seconds);
            if (seconds === 30) showToast("30 SAAT TERAKHIR! Pecut sekarang!");
            if (seconds === 15 && currentMiniGameId === "COIN_FRENZY") showToast("DOUBLE POINTS 15 SAAT TERAKHIR!");
        }
    } else if (state.screen === "ROUND_SUMMARY") {
        byId("rs-next-timer").textContent = Math.max(0, Math.ceil((roomState.nextAt - now) / 1000));
    }
}

function applyRoomState(next, recovery = null) {
    if (roomState && next.revision < roomState.revision) return;
    const sameRound = roomState?.roundId === next.roundId;
    const previous = state.screen;
    const previousPlayers = state.players;
    roomState = next;
    state.players = Object.fromEntries(next.players.map(player => [player.id, player]));
    if (state.players[clientId]) Object.assign(state.myProfile, state.players[clientId]);
    Object.assign(state, {
        mode: next.mode, difficulty: next.difficulty, durationScale: next.scale,
        gameOrder: [...next.order], currentRoundIndex: next.index, isPaused: next.pausedAt != null
    });
    if (!sameRound || recovery) {
        recoveryState = recovery;
        Network.resetRound(recovery?.pose.seq ?? 0);
        remoteTracks.clear();
        clearRemoteRigs();
    }
    const mg = MINI_GAMES.find(game => game.id === next.order[next.index]);
    const phaseChanged = previous !== next.phase || !sameRound;
    if (phaseChanged) {
        byId("host-ingame-drawer").classList.add("hidden");
        if (next.phase === "LOBBY") {
            buildLandingShowcaseArena();
            setupLobbyView();
        } else if (next.phase === "COUNTDOWN") {
            prepareCountdown(mg);
        } else if (next.phase === "PLAYING") {
            if (!sameRound || currentMiniGameId !== mg.id) buildMiniGameArena(mg.id);
            playSound("go");
            startActiveRound(mg);
        } else if (next.phase === "ROUND_SUMMARY") {
            if (!sameRound || currentMiniGameId !== mg.id) buildMiniGameArena(mg.id);
            showRoundSummary(next.results);
        } else {
            showGrandFinalPodium();
        }
    } else if (recovery && next.phase === "PLAYING") {
        restoreLocalRound(recovery);
    }
    if (next.phase === "LOBBY") {
        if (state.isHost && !phaseChanged) {
            for (const player of next.players) {
                if (!previousPlayers[player.id]) {
                    showToast(`${player.name} menyertai bilik!`);
                    playSound("join");
                }
            }
        }
        renderLobbySettings();
        renderLobbyUI();
    }
    byId("btn-host-pause").textContent = state.isPaused ? "Sambung Permainan" : "Pause Semua";
    updateRoundClock();
    liveVersion++;
}

function enterRoom(reply) {
    state.roomCode = reply.session.code;
    state.isHost = reply.session.isHost;
    state.isPractice = false;
    clientId = reply.session.id;
    state.myProfile = { ...reply.profile };
    byId("select-accessory").value = state.myProfile.accessory;
    closeModal("modal-join");
    updateLocalCharacterAppearance();
    configureHostUI();
    applyRoomState(reply.state, reply.recovery);
    showToast(state.isHost ? `Bilik ${state.roomCode} tersedia.` : `Berjaya menyertai bilik ${state.roomCode}.`);
}

function setLocalScore(score) {
    state.myProfile.roundScore = score;
    const label = byId("hud-round-score");
    if (label.textContent !== String(score)) label.textContent = score;
}

function receiveFrame({ id, time, rows }) {
    if (id !== roomState?.roundId || state.screen !== "PLAYING") return;
    let rankingChanged = false;
    for (const [playerId, x, y, z, rot, anim, , score, progress, finishedTime] of rows) {
        const player = state.players[playerId];
        if (!player) continue;
        rankingChanged ||= player.roundScore !== score || player.progress !== progress ||
            player.finishedTime !== finishedTime || !remoteTracks.has(playerId) && playerId !== clientId;
        Object.assign(player, { roundScore: score, progress, finishedTime });
        if (playerId === clientId) {
            setLocalScore(score);
            state.myProfile.progress = progress;
            if (finishedTime != null && state.myProfile.finishedTime == null) announceFinish(finishedTime);
            continue;
        }
        const track = remoteTracks.get(playerId) || [];
        if (track.length && track.at(-1).time >= time) continue;
        track.push({ time, x, y, z, rot, anim });
        if (track.length > 5) track.shift();
        remoteTracks.set(playerId, track);
    }
    if (rankingChanged) liveVersion++;
}

function restoreSpawn() {
    const spawn = state.myProfile.spawn;
    if (!spawn) return;
    applyCorrection(spawn);
    localPlayer.checkpointPos.copy(localPlayer.pos);
}

function restoreLocalRound(recovery) {
    if (!recovery || isSpectator()) return;
    applyCorrection(recovery.pose);
    if (recovery.checkpoint) {
        const { x, y, z, index } = recovery.checkpoint;
        localPlayer.checkpointPos.set(x, y, z);
        localPlayer.checkpointIndex = index;
        for (const cp of arenaCheckpoints) {
            cp.triggered = cp.index <= index;
            if (cp.triggered) cp.mesh.material.color.setHex(0xFDE900);
        }
    }
    const pickups = new Map(recovery.pickups);
    arenaCollectibles.forEach((item, index) => {
        item.mesh.position.copy(item.origin);
        item.respawnTimer = pickups.get(index) ?? 0;
        item.collected = item.respawnTimer > 0;
        item.mesh.visible = !item.collected;
    });
    localPlayer.activePowerup = recovery.magnet ? "MAGNET" : recovery.speed ? "SPEED" : null;
    localPlayer.powerupTimer = recovery.magnet || recovery.speed || 0;
    if (localPlayer.activePowerup) showPowerupHUD(localPlayer.activePowerup === "MAGNET" ? "Magnet Mata" : "Speed Boost");
}

function applyCorrection(pose, smooth = false) {
    if (!pose) return;
    const distance = Math.hypot(pose.x - localPlayer.pos.x, pose.y - localPlayer.pos.y, pose.z - localPlayer.pos.z);
    if (smooth && distance > 0.05 && distance <= 2.25) {
        localPlayer.correction.set(pose.x - localPlayer.pos.x, pose.y - localPlayer.pos.y, pose.z - localPlayer.pos.z);
        return;
    }
    localPlayer.pos.set(pose.x, pose.y, pose.z);
    localPlayer.rotY = pose.rot;
    localPlayer.vel.set(0, 0, 0);
    localPlayer.correction.set(0, 0, 0);
    localPlayer.rig.root.position.copy(localPlayer.pos);
    localPlayer.rig.root.rotation.y = localPlayer.rotY;
}

Network.on("status", networkStatus);
Network.on("state", applyRoomState);
Network.on("entered", enterRoom);
Network.on("frame", receiveFrame);
Network.on("correction", message => {
    if (message.id === roomState?.roundId) applyCorrection(message.pose, true);
});
Network.on("error", error => showToast(error, "error"));
Network.on("removed", error => {
    exitToLanding();
    showToast(error, "error");
});

// =========================================================

// 3. WEB AUDIO API (PROCEDURAL BGM & SOUND EFFECTS)
// =========================================================
let audioReady = false;
let audioPromise = null;
let synth = null;
let bgmSynth = null;
let bassSynth = null;
let bgmLoop = null;
let currentBgmMood = "LOBBY"; // LOBBY, ACTION, VICTORY
let bgmStep = 0;
let bgmVolumeDb = -16;
let sfxVolumeDb = -8;

const BGM_PATTERNS = {
    LOBBY: {
        tempo: 118,
        lead: ["C5", null, "E5", "G5", "A5", null, "G5", "E5", "D5", null, "F5", "A5", "G5", null, "E5", null],
        bass: ["C3", null, "G3", null, "A2", null, "E3", null, "F2", null, "C3", null, "G2", null, "G3", null]
    },
    ACTION: {
        tempo: 138,
        lead: ["E5", "E5", "G5", "A5", "C6", "A5", "G5", "E5", "D5", "F5", "A5", "G5", "B5", "G5", "E5", "D5"],
        bass: ["C3", "C3", "G2", "G2", "A2", "A2", "E2", "E2", "F2", "F2", "C3", "C3", "G2", "B2", "D3", "G2"]
    },
    VICTORY: {
        tempo: 126,
        lead: ["C5", "E5", "G5", "C6", null, "G5", "C6", null, "D5", "F5", "A5", "D6", "B5", "G5", "C6", null],
        bass: ["C3", null, "G3", null, "C3", null, "E3", null, "F2", null, "C3", null, "G2", null, "C3", null]
    }
};

function initAudio() {
    if (audioPromise) return audioPromise;
    audioPromise = startAudio().finally(() => { audioPromise = null; });
    return audioPromise;
}

async function startAudio() {
    try {
        if (audioReady) {
            if (Tone.context.state !== "running") await Tone.context.resume();
            return;
        }
        await Tone.start();
        synth = new Tone.PolySynth(Tone.Synth).toDestination();
        synth.volume.value = sfxVolumeDb;

        bgmSynth = new Tone.PolySynth(Tone.Synth, {
            oscillator: { type: "triangle" },
            envelope: { attack: 0.02, decay: 0.14, sustain: 0.25, release: 0.3 }
        }).toDestination();
        bgmSynth.volume.value = bgmVolumeDb;

        bassSynth = new Tone.Synth({
            oscillator: { type: "sine" },
            envelope: { attack: 0.01, decay: 0.18, sustain: 0.2, release: 0.2 }
        }).toDestination();
        bassSynth.volume.value = bgmVolumeDb + 2;

        Tone.Transport.bpm.value = BGM_PATTERNS.LOBBY.tempo;
        bgmLoop = new Tone.Loop((time) => {
            if (state.settings.muted || !bgmSynth || !bassSynth) return;
            const pat = BGM_PATTERNS[currentBgmMood] || BGM_PATTERNS.LOBBY;
            const idx = bgmStep % pat.lead.length;
            const noteLead = pat.lead[idx];
            const noteBass = pat.bass[idx];
            if (noteLead) bgmSynth.triggerAttackRelease(noteLead, "16n", time);
            if (noteBass) bassSynth.triggerAttackRelease(noteBass, "8n", time);
            bgmStep++;
        }, "8n").start(0);

        Tone.Transport.start();
        audioReady = true;
    } catch (error) {
        console.warn("Audio menunggu interaksi atau tidak dapat dimulakan.", error);
    }
}

function switchBgmMood(mood) {
    if (currentBgmMood === mood) return;
    currentBgmMood = mood;
    bgmStep = 0;
    const pat = BGM_PATTERNS[mood];
    if (pat && typeof Tone !== "undefined" && Tone.Transport) {
        Tone.Transport.bpm.rampTo(pat.tempo, 0.5);
    }
}

function setMusicVolume(val) {
    const pct = parseInt(val, 10);
    document.getElementById("lbl-bgm-vol").textContent = `${pct}%`;
    bgmVolumeDb = pct === 0 ? -60 : -36 + (pct / 100) * 26;
    if (bgmSynth) bgmSynth.volume.value = bgmVolumeDb;
    if (bassSynth) bassSynth.volume.value = bgmVolumeDb + 2;
}

function setSfxVolume(val) {
    const pct = parseInt(val, 10);
    document.getElementById("lbl-sfx-vol").textContent = `${pct}%`;
    sfxVolumeDb = pct === 0 ? -60 : -32 + (pct / 100) * 28;
    if (synth) synth.volume.value = sfxVolumeDb;
}

function playSound(type) {
    if (state.settings.muted || !audioReady || !synth) return;
    const now = Tone.now();
    try {
        switch (type) {
            case "click":
                synth.triggerAttackRelease("C5", "32n", now);
                break;
            case "jump":
                synth.triggerAttackRelease(["C4", "G4"], "16n", now);
                break;
            case "coin":
                synth.triggerAttackRelease(["E5", "B5"], "32n", now);
                break;
            case "powerup":
                synth.triggerAttackRelease(["C5", "E5", "G5", "C6"], "16n", now);
                break;
            case "hit":
                synth.triggerAttackRelease(["F2", "C2"], "8n", now);
                break;
            case "checkpoint":
                synth.triggerAttackRelease(["G4", "B4", "D5"], "16n", now);
                break;
            case "countdown":
                synth.triggerAttackRelease("A4", "16n", now);
                break;
            case "go":
                synth.triggerAttackRelease(["C5", "E5", "G5"], "8n", now);
                break;
            case "join":
                synth.triggerAttackRelease(["D5", "F#5"], "16n", now);
                break;
            case "win":
                synth.triggerAttackRelease(["C5", "E5", "G5", "C6"], "4n", now);
                break;
        }
    } catch (e) {}
}

function toggleAudioMute() {
    initAudio();
    state.settings.muted = !state.settings.muted;
    const btn = document.getElementById("btn-toggle-audio");
    btn.textContent = state.settings.muted ? "SENYAP" : "AKTIF";
    btn.className = state.settings.muted
        ? "px-3 py-1.5 rounded-lg bg-red-500/30 text-red-300 font-bold"
        : "px-3 py-1.5 rounded-lg bg-emeraldGreen text-darkNavy font-bold";
}

// =========================================================
// 4. UI HELPERS & NAVIGATION
// =========================================================
function showToast(message, type = "info") {
    const container = document.getElementById("toast-container");
    const el = document.createElement("div");
    const border = type === "error" ? "border-red-400 text-red-200" : "border-ptptnYellow text-white";
    el.className = `glass-panel border ${border} px-4 py-2.5 rounded-2xl text-xs sm:text-sm font-bold shadow-xl transition-all duration-300 transform translate-y-0`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
        el.style.opacity = "0";
        el.style.transform = "translateY(-10px)";
        setTimeout(() => el.remove(), 300);
    }, 3000);
}

function switchScreen(screenName) {
    state.screen = screenName;
    if (screenName === "PLAYING") switchBgmMood("ACTION");
    else if (screenName === "PODIUM" || screenName === "ROUND_SUMMARY") switchBgmMood("VICTORY");
    else switchBgmMood("LOBBY");

    ["view-landing", "view-lobby", "view-hud", "view-countdown", "view-round-summary", "view-podium"].forEach(id => {
        const el = document.getElementById(id);
        if (el) {
            el.classList.add("hidden");
            el.classList.remove("flex");
        }
    });

    const map = {
        LANDING: "view-landing",
        LOBBY: "view-lobby",
        PLAYING: "view-hud",
        COUNTDOWN: "view-countdown",
        ROUND_SUMMARY: "view-round-summary",
        PODIUM: "view-podium"
    };
    const target = document.getElementById(map[screenName]);
    if (target) {
        target.classList.toggle("hidden", state.isProjector && ["LOBBY", "PLAYING"].includes(screenName));
        target.classList.add("flex");
    }
}

function openModal(id) {
    initAudio();
    playSound("click");
    const el = document.getElementById(id);
    el.classList.remove("hidden");
    el.classList.add("flex");
}

function closeModal(id) {
    playSound("click");
    const el = document.getElementById(id);
    el.classList.add("hidden");
    el.classList.remove("flex");
}

function openJoinModal() {
    document.getElementById("input-player-name").value = state.myProfile.name;
    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.get("room")) {
        document.getElementById("input-room-code").value = urlParams.get("room").toUpperCase();
    }
    openModal("modal-join");
}

function openAvatarModal() {
    renderAvatarSelectionGrid();
    openModal("modal-avatar");
}

function renderAvatarSelectionGrid() {
    const grid = document.getElementById("avatar-selection-grid");
    grid.innerHTML = AVATARS.map(av => {
        const selected = state.myProfile.avatarId === av.id;
        return `
            <button onclick="selectAvatar(${av.id})" class="p-2.5 rounded-xl border text-left flex items-center gap-2.5 transition-all ${selected ? 'bg-ptptnBlue border-ptptnYellow shadow-lg' : 'bg-white/5 border-white/10 hover:bg-white/10'}">
                <div class="w-8 h-8 rounded-lg flex items-center justify-center font-display font-black text-xs shrink-0" style="background:${av.color}; color:${av.accent}; border:1px solid ${av.accent}">
                    ${String(av.id).padStart(2, '0')}
                </div>
                <div class="truncate">
                    <div class="text-xs font-bold text-white truncate">${av.name}</div>
                    <div class="text-[10px] text-slate-400">Stat Seimbang</div>
                </div>
            </button>
        `;
    }).join("");

    const swatches = document.getElementById("color-swatches");
    swatches.innerHTML = OUTFIT_COLORS.map(c => {
        const active = state.myProfile.outfitColor === c.hex;
        return `
            <button onclick="selectOutfitColor('${c.hex}')" class="w-7 h-7 rounded-full border-2 ${active ? 'border-white scale-110 shadow-md' : 'border-transparent'}" style="background:${c.hex}" title="${c.name}"></button>
        `;
    }).join("");
}


function selectAvatar(id) {
    const av = AVATARS.find(item => item.id === id);
    if (!av) return;
    playSound("click");
    state.myProfile.avatarId = id;
    byId("landing-avatar-label").textContent = `${id}. ${av.name}`;
    updateLocalCharacterAppearance();
    renderAvatarSelectionGrid();
    updateRoomProfile();
}

function selectOutfitColor(hex) {
    if (!OUTFIT_COLORS.some(color => color.hex === hex)) return;
    playSound("click");
    state.myProfile.outfitColor = hex;
    updateLocalCharacterAppearance();
    renderAvatarSelectionGrid();
    updateRoomProfile();
}

function updateMyAvatarConfig() {
    state.myProfile.accessory = byId("select-accessory").value;
    updateLocalCharacterAppearance();
    updateRoomProfile();
}

function updateRoomProfile() {
    if (state.roomCode && !state.isPractice) Network.request("room:profile", state.myProfile);
}

function createHostRoom() {
    initAudio();
    playSound("click");
    Network.enter({ kind: "create", profile: state.myProfile });
}

function submitJoinRoom() {
    initAudio();
    playSound("click");
    const code = byId("input-room-code").value.trim().toUpperCase();
    const name = byId("input-player-name").value.trim();
    if (!/^[A-HJ-NP-Z2-9]{6}$/.test(code)) return showToast("Sila masukkan Room Code 6 aksara yang sah.", "error");
    if (!name) return showToast("Sila masukkan nama panggilan anda.", "error");
    Network.enter({ kind: "join", code, profile: { ...state.myProfile, name } });
}

function configureHostUI() {
    const host = isSpectator();
    byId("host-config-panel").classList.toggle("hidden", !host);
    byId("btn-start-tournament").classList.toggle("hidden", !host);
    byId("btn-open-projector").classList.toggle("hidden", !host);
    byId("btn-hud-host-drawer").classList.toggle("hidden", !state.isHost);
    byId("player-lobby-panel").classList.toggle("hidden", host);
    byId("hud-player-stats").classList.toggle("hidden", host);
    byId("hud-player-score").classList.toggle("spectating", host);
    byId("btn-podium-lobby").classList.toggle("hidden", !host);
    byId("btn-game-reset").classList.toggle("hidden", !host);
    byId("btn-podium-certificate").classList.toggle("hidden", host);
}

function setupLobbyView() {
    switchScreen("LOBBY");
    byId("lobby-room-code").textContent = state.roomCode;
    byId("qr-code-text").textContent = state.roomCode;
    byId("sync-code-hint").textContent = state.roomCode;
    byId("lobby-role-badge").textContent = state.isHost ? "HOS KEJOHANAN" : "PESERTA";
    const invite = roomState.joinUrl || new URL(`/?room=${state.roomCode}`, location.origin).href;
    const qr = document.createElement("img");
    qr.src = `/rooms/${state.roomCode}/qr.png`;
    qr.alt = `Kod QR untuk bilik ${state.roomCode}`;
    qr.width = qr.height = 88;
    byId("lobby-qrcode").replaceChildren(qr);
    byId("lobby-join-link").href = invite;
    byId("lobby-local-url").classList.toggle("hidden", new URL(invite).protocol === "https:");
    configureHostUI();
}

async function copyRoomCode() {
    try {
        await navigator.clipboard.writeText(state.roomCode);
    } catch {
        const temp = document.createElement("input");
        temp.value = state.roomCode;
        document.body.appendChild(temp);
        temp.select();
        const copied = document.execCommand("copy");
        temp.remove();
        if (!copied) return showToast("Kod tidak dapat disalin secara automatik.", "error");
    }
    showToast(`Room Code ${state.roomCode} berjaya disalin!`);
}

function setGameMode(mode) {
    if (!state.isHost) return;
    playSound("click");
    updateTournamentConfig({ mode });
}

function autoAssignTeams() {
    if (!state.isHost) return;
    hostCommand("teams");
}

function updateTournamentConfig(overrides = {}) {
    if (!state.isHost) return;
    hostCommand("config", {
        mode: state.mode, difficulty: byId("select-difficulty").value,
        scale: Number(byId("select-duration-scale").value), order: state.gameOrder, ...overrides
    });
}

function renderLobbySettings() {
    document.querySelectorAll(".mode-btn").forEach(btn => {
        btn.className = btn.id === `mode-btn-${state.mode}`
            ? "mode-btn px-2 py-2 rounded-xl text-xs font-bold border border-ptptnYellow bg-ptptnBlue text-ptptnYellow"
            : "mode-btn px-2 py-2 rounded-xl text-xs font-bold border border-white/15 bg-white/5 text-slate-300";
    });
    byId("select-difficulty").value = state.difficulty;
    byId("select-duration-scale").value = state.durationScale;
    byId("team-tools-box").classList.toggle("hidden", state.mode !== "TEAM");
    if (state.isHost) renderLobbyMiniGameList();
}

function renderLobbyMiniGameList() {
    const list = document.getElementById("lobby-minigame-list");
    list.innerHTML = state.gameOrder.map((gId, idx) => {
        const mg = MINI_GAMES.find(m => m.id === gId);
        return `
            <div class="flex items-center justify-between bg-white/5 px-3 py-1.5 rounded-lg border border-white/10 text-xs">
                <span class="font-semibold text-white"><span class="text-ptptnYellow font-display mr-1.5">${idx + 1}.</span>${mg.title}</span>
                <div class="flex items-center gap-1">
                    <button onclick="moveMiniGame(${idx}, -1)" class="p-1 hover:text-ptptnYellow" ${idx === 0 ? 'disabled' : ''}>▲</button>
                    <button onclick="moveMiniGame(${idx}, 1)" class="p-1 hover:text-ptptnYellow" ${idx === state.gameOrder.length - 1 ? 'disabled' : ''}>▼</button>
                </div>
            </div>
        `;
    }).join("");
}


function moveMiniGame(index, dir) {
    const target = index + dir;
    if (!state.isHost || target < 0 || target >= state.gameOrder.length) return;
    const order = [...state.gameOrder];
    [order[index], order[target]] = [order[target], order[index]];
    updateTournamentConfig({ order });
}

function randomizeMiniGames() {
    if (!state.isHost) return;
    playSound("click");
    const order = [...state.gameOrder];
    for (let index = order.length - 1; index > 0; index--) {
        const swap = Math.floor(Math.random() * (index + 1));
        [order[index], order[swap]] = [order[swap], order[index]];
    }
    updateTournamentConfig({ order });
}

function togglePlayerReady() {
    playSound("click");
    Network.request("room:profile", { ready: !state.myProfile.ready });
}

function kickPlayer(id) {
    hostCommand("kick", { id });
}

function renderLobbyUI() {
    const playerList = Object.values(state.players);
    const totalJoined = playerList.filter(player => player.connected).length;
    const readyCount = playerList.filter(p => p.connected && p.ready).length;

    document.getElementById("lobby-player-counter").textContent = `${totalJoined}/18 PEMAIN`;
    document.getElementById("lobby-ready-summary").textContent = `${readyCount} / ${totalJoined} Sedia`;

    // Update my lobby card
    const myAv = AVATARS.find(a => a.id === state.myProfile.avatarId) || AVATARS[0];
    document.getElementById("my-lobby-avatar-badge").textContent = String(myAv.id).padStart(2, "0");
    document.getElementById("my-lobby-name").textContent = state.myProfile.name;
    document.getElementById("my-lobby-avatar-title").textContent = myAv.name;

    const readyButton = byId("btn-toggle-ready");
    readyButton.textContent = state.myProfile.ready ? "SEDIA! (KLIK UNTUK BATAL)" : "SEDIA UNTUK BERMULA!";
    readyButton.classList.toggle("bg-ptptnYellow", !!state.myProfile.ready);
    readyButton.classList.toggle("bg-emeraldGreen", !state.myProfile.ready);
    readyButton.classList.toggle("hover:bg-emerald-400", !state.myProfile.ready);

    // Render all 18 slots
    const grid = document.getElementById("lobby-players-grid");
    let html = "";
    for (let i = 0; i < 18; i++) {
        const p = playerList[i];
        if (p) {
            const av = AVATARS.find(a => a.id === p.avatarId) || AVATARS[0];
            const teamTag = state.mode === "TEAM" ? `<span class="text-[10px] px-1.5 py-0.5 rounded bg-white/15 text-electricBlue ml-1">${p.team || 'Biru'}</span>` : "";
            html += `
                <div class="bg-ptptnBlue/45 border border-ptptnYellow/40 rounded-xl p-2.5 flex items-center justify-between gap-2">
                    <div class="flex items-center gap-2.5 min-w-0">
                        <div class="w-9 h-9 rounded-lg flex items-center justify-center font-display font-black text-xs shrink-0" style="background:${p.outfitColor}; color:#0B1026; border:2px solid #FFFFFF">
                            ${String(av.id).padStart(2, '0')}
                        </div>
                        <div class="min-w-0">
                            <div class="text-xs font-bold text-white truncate">${escapeHTML(p.name)}${teamTag}</div>
                            <div class="text-[10px] text-slate-300 truncate">${av.name}</div>
                        </div>
                    </div>
                    <div class="flex items-center gap-1.5 shrink-0">
                        <span class="px-2 py-0.5 rounded-md text-[10px] font-bold ${p.connected && p.ready ? 'bg-emeraldGreen text-darkNavy' : 'bg-amber-500/30 text-amber-200'}">
                            ${p.connected ? (p.ready ? "SEDIA" : "MENUNGGU") : "TERPUTUS"}
                        </span>
                        ${p.connected && p.latency != null ? `<span class="text-[10px] text-slate-300">${p.latency} ms</span>` : ""}
                        ${state.isHost && p.id !== clientId ? `<button onclick="kickPlayer('${p.id}')" class="text-red-400 hover:text-red-200 text-xs px-1" title="Keluarkan">✕</button>` : ''}
                    </div>
                </div>
            `;
        } else {
            html += `
                <div class="bg-white/[0.03] border border-dashed border-white/15 rounded-xl p-2.5 flex items-center gap-2.5 opacity-60">
                    <div class="w-9 h-9 rounded-lg bg-white/5 flex items-center justify-center font-display text-xs text-slate-500">${i + 1}</div>
                    <div class="text-xs text-slate-500 font-medium">Slot Kosong...</div>
                </div>
            `;
        }
    }
    grid.innerHTML = html;
}


function leaveLobby() {
    exitToLanding();
}

// =========================================================

// 6. TOURNAMENT LIFECYCLE & MINI GAME ORCHESTRATION
// =========================================================
let countdownTimer = null;
let roundTimer = null;
let transitionTimer = null;

function startPracticeMode() {
    initAudio();
    playSound("click");
    state.isPractice = true;
    state.isHost = true;
    configureHostUI();
    state.roomCode = "PRACTICE";
    state.isPaused = false;
    byId("btn-podium-lobby").classList.remove("hidden");
    byId("btn-game-reset").classList.add("hidden");
    state.currentRoundIndex = 0;
    state.players = {
        [clientId]: { ...state.myProfile, roundScore: 0, totalScore: 0, connected: true }
    };
    beginRoundCountdown();
}


function hostStartTournament() {
    initAudio();
    playSound("click");
    hostCommand("start");
}

function prepareCountdown(mg) {
    for (const key of Object.keys(keysDown)) keysDown[key] = false;
    switchScreen("COUNTDOWN");
    byId("cd-round-label").textContent = state.isPractice
        ? `MOD LATIHAN • CABARAN ${state.currentRoundIndex + 1}/6`
        : `PUSINGAN ${state.currentRoundIndex + 1} DARIPADA ${state.gameOrder.length}`;
    byId("cd-minigame-title").textContent = mg.title;
    byId("cd-minigame-desc").textContent = mg.desc;
    byId("cd-number").textContent = "";
    buildMiniGameArena(mg.id);
    resetLocalPlayerForArena();
    if (!state.isPractice && !isSpectator()) restoreSpawn();
}

function beginRoundCountdown() {
    const mg = MINI_GAMES.find(game => game.id === state.gameOrder[state.currentRoundIndex]);
    prepareCountdown(mg);
    let sec = 4;
    byId("cd-number").textContent = sec;
    playSound("countdown");
    clearInterval(countdownTimer);
    countdownTimer = setInterval(() => {
        if (--sec > 0) {
            byId("cd-number").textContent = sec;
            playSound("countdown");
        } else {
            clearInterval(countdownTimer);
            playSound("go");
            startActiveRound(mg);
        }
    }, 1000);
}

function startActiveRound(mg) {
    switchScreen("PLAYING");
    practiceElapsed = 0;
    practiceSeed = Math.floor(Math.random() * 0x7fffffff);
    panicVisual = null;
    state.roundTimeLeft = state.isPractice ? mg.duration : -1;
    if (state.isPractice) {
        state.isPaused = false;
        Object.assign(state.myProfile, { roundScore: 0, progress: 0, finishedTime: null });
        Object.assign(state.players[clientId], { roundScore: 0, progress: 0, finishedTime: null });
    }
    resetLocalPlayerForArena();
    if (!state.isPractice && !isSpectator()) {
        restoreSpawn();
        if (recoveryState?.id === roomState.roundId) restoreLocalRound(recoveryState);
        recoveryState = null;
    }

    byId("hud-round-badge").textContent = state.isPractice
        ? `Latihan ${state.currentRoundIndex + 1}/6`
        : `Pusingan ${state.currentRoundIndex + 1}/${state.gameOrder.length}`;
    byId("hud-player-name").textContent = state.myProfile.name;
    byId("hud-minigame-name").textContent = mg.title;
    byId("proj-minigame-title").textContent = mg.title;
    byId("hud-status-text").textContent = isSpectator() ? "Pemantauan" : state.myProfile.finishedTime != null ? "Tamat Perlumbaan!" : "Beraksi";
    byId("hud-progress-container").classList.toggle("hidden", isSpectator() || !isRaceGame(mg.id));
    byId("hud-stamina-container").classList.toggle("hidden", isSpectator() || !["MINI_TRAIL", "OBSTACLE_RUSH"].includes(mg.id));
    byId("colour-panic-banner").classList.toggle("hidden", mg.id !== "COLOUR_PANIC");
    if (mg.id === "COLOUR_PANIC") updateColourPanicLogic(roomElapsed());
    toggleForceTouch(state.settings.showTouch);
    setLocalScore(state.myProfile.roundScore || 0);
    updatePlayerBars();
    updateLiveLeaderboardUI();
    if (!state.isPractice) return;

    updateTimerDisplay(state.roundTimeLeft);
    clearInterval(roundTimer);
    roundTimer = setInterval(() => {
        if (state.isPaused) return;
        state.roundTimeLeft--;
        updateTimerDisplay(state.roundTimeLeft);
        if (state.roundTimeLeft === 30) showToast("30 SAAT TERAKHIR! Pecut sekarang!");
        if (state.roundTimeLeft === 15 && mg.id === "COIN_FRENZY") showToast("DOUBLE POINTS 15 SAAT TERAKHIR!");
        if (mg.id === "DODGE_MADNESS" && state.roundTimeLeft > 0) addRoundPoints(15);
        if (state.roundTimeLeft <= 0 || (isRaceGame(mg.id) && state.myProfile.finishedTime != null)) {
            completeCurrentRound();
        }
    }, 1000);
}

function updateTimerDisplay(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    const formatted = `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
    document.getElementById("hud-timer").textContent = formatted;
    document.getElementById("proj-timer").textContent = formatted;
}

function addRoundPoints(pts) {
    const mult = (currentMiniGameId === "COIN_FRENZY" && state.roundTimeLeft <= 15) ? 2 : 1;
    const powerMult = localPlayer.activePowerup === "DOUBLE" ? 2 : 1;
    const finalPts = Math.round(pts * mult * powerMult);
    state.myProfile.roundScore = Math.max(0, state.myProfile.roundScore + finalPts);
    if (state.players[clientId]) {
        state.players[clientId].roundScore = state.myProfile.roundScore;
    }
    document.getElementById("hud-round-score").textContent = state.myProfile.roundScore;
}

// Authoritative Ranking & Scoring Formula: Round Points = 1050 - (50 * Ranking)
function completeCurrentRound() {
    if (roundTimer) clearInterval(roundTimer);
    const mgId = state.gameOrder[state.currentRoundIndex];
    // Sync local player latest stats
    if (state.players[clientId]) {
        Object.assign(state.players[clientId], {
            roundScore: state.myProfile.roundScore,
            progress: state.myProfile.progress,
            finishedTime: state.myProfile.finishedTime
        });
    }

    const ranked = Object.values(state.players).sort((a, b) => {
        return roundRanking(mgId, a, b);
    });

    const roundResults = ranked.map((p, index) => {
        const rank = index + 1;
        const awarded = Math.max(150, 1050 - (50 * rank));
        p.totalScore = (p.totalScore || 0) + awarded;
        p.lastRoundRank = rank;
        if (rank === 1) p.firstPlaceCount = (p.firstPlaceCount || 0) + 1;
        if (rank <= 3) p.top3Count = (p.top3Count || 0) + 1;
        p.bestRank = Math.min(p.bestRank || 18, rank);
        if (!p.miniGameScores) p.miniGameScores = {};
        p.miniGameScores[mgId] = awarded;

        if (p.id === clientId) {
            state.myProfile.totalScore = p.totalScore;
        }
        return {
            id: p.id,
            name: p.name,
            avatarId: p.avatarId,
            outfitColor: p.outfitColor,
            rank,
            awarded,
            totalScore: p.totalScore
        };
    });

    showRoundSummary(roundResults);
}

function showRoundSummary(roundResults) {
    playSound("win");
    switchScreen("ROUND_SUMMARY");
    const mgId = state.gameOrder[state.currentRoundIndex];
    const mg = MINI_GAMES.find(m => m.id === mgId);
    document.getElementById("rs-title").textContent = `KEPUTUSAN: ${mg ? mg.title : 'PUSINGAN'}`;

    // Top 3 Cards
    const top3El = document.getElementById("rs-top3");
    const medals = ["🥇 TEMPAT 1", "🥈 TEMPAT 2", "🥉 TEMPAT 3"];
    top3El.innerHTML = [0, 1, 2].map(idx => {
        const r = roundResults[idx];
        if (!r) return `<div class="bg-white/5 rounded-2xl p-3 border border-white/10 opacity-40 text-xs">Tiada Peserta</div>`;
        return `
            <div class="bg-gradient-to-b from-ptptnBlue/80 to-darkNavy border ${idx === 0 ? 'border-ptptnYellow' : 'border-white/20'} rounded-2xl p-3">
                <div class="text-[10px] font-display font-bold text-ptptnYellow">${medals[idx]}</div>
                <div class="font-bold text-sm text-white truncate mt-1">${escapeHTML(r.name)}</div>
                <div class="font-display font-black text-base text-emeraldGreen mt-0.5">+${r.awarded}</div>
            </div>
        `;
    }).join("");

    // Overall sorted list with tie-breakers
    const overall = getSortedOverallPlayers();
    document.getElementById("rs-standings-list").innerHTML = overall.map((p, i) => {
        const roundItem = roundResults.find(r => r.id === p.id);
        const plus = roundItem ? roundItem.awarded : 0;
        return `
            <div class="grid grid-cols-12 items-center py-2 px-2">
                <div class="col-span-2 font-display font-bold text-ptptnYellow">#${i + 1}</div>
                <div class="col-span-5 font-semibold text-white truncate">${escapeHTML(p.name)}</div>
                <div class="col-span-2 text-right text-emeraldGreen font-bold">+${plus}</div>
                <div class="col-span-3 text-right font-display font-bold text-white">${p.totalScore.toLocaleString()}</div>
            </div>
        `;
    }).join("");

    byId("btn-next-round-now").classList.toggle("hidden", !state.isHost);
    if (!state.isPractice) return;

    // Auto transition countdown
    let nextSec = 10;
    document.getElementById("rs-next-timer").textContent = nextSec;
    document.getElementById("btn-next-round-now").classList.toggle("hidden", !state.isHost);

    if (transitionTimer) clearInterval(transitionTimer);
    transitionTimer = setInterval(() => {
        nextSec--;
        document.getElementById("rs-next-timer").textContent = Math.max(0, nextSec);
        if (nextSec <= 0) {
            clearInterval(transitionTimer);
            if (state.isHost) proceedToNextRound();
        }
    }, 1000);
}


function proceedToNextRound() {
    if (!state.isPractice) return hostCommand("next");
    clearInterval(transitionTimer);
    state.currentRoundIndex++;
    if (state.currentRoundIndex >= state.gameOrder.length) showGrandFinalPodium();
    else beginRoundCountdown();
}

function getSortedOverallPlayers() {
    return Object.values(state.players).sort((a, b) => {
        if ((b.totalScore || 0) !== (a.totalScore || 0)) return (b.totalScore || 0) - (a.totalScore || 0);
        if ((b.firstPlaceCount || 0) !== (a.firstPlaceCount || 0)) return (b.firstPlaceCount || 0) - (a.firstPlaceCount || 0);
        if ((b.top3Count || 0) !== (a.top3Count || 0)) return (b.top3Count || 0) - (a.top3Count || 0);
        if ((a.bestRank || 18) !== (b.bestRank || 18)) return (a.bestRank || 18) - (b.bestRank || 18);
        return (a.lastRoundRank || 18) - (b.lastRoundRank || 18);
    });
}

// =========================================================
// 7. GRAND FINAL 3D PODIUM & DIGITAL CERTIFICATE GENERATOR
// =========================================================
function showGrandFinalPodium() {
    playSound("win");
    switchScreen("PODIUM");
    buildPodium3DScene();

    const overall = getSortedOverallPlayers();
    const top3 = overall.slice(0, 3);

    document.getElementById("podium-winners-banner").innerHTML = top3.map((p, idx) => {
        const labels = ["🏆 JUARA: ", "🥈 NAIB JUARA: ", "🥉 KETIGA: "];
        return `<span class="px-3 py-1.5 rounded-xl bg-ptptnBlue border border-ptptnYellow/50 text-white">${labels[idx]}<strong class="text-ptptnYellow">${escapeHTML(p.name)}</strong> (${p.totalScore.toLocaleString()} pts)</span>`;
    }).join("");

    document.getElementById("podium-full-table").innerHTML = overall.map((p, idx) => `
        <div class="flex items-center justify-between px-2.5 py-1.5 rounded-lg ${p.id === clientId ? 'bg-ptptnBlue/70 border border-ptptnYellow/50' : 'bg-white/5'}">
            <div class="flex items-center gap-2">
                <span class="font-display font-bold text-ptptnYellow w-6">#${idx + 1}</span>
                <span class="font-semibold text-white">${escapeHTML(p.name)}</span>
            </div>
            <span class="font-display font-bold text-emeraldGreen">${p.totalScore.toLocaleString()} pts</span>
        </div>
    `).join("");

    // Special Awards per Mini Game
    const awardsGrid = document.getElementById("podium-awards-grid");
    const firstWinner = overall[0] ? overall[0].name : "-";
    let awardsHTML = `
        <div class="bg-ptptnBlue/50 border border-ptptnYellow/40 p-2 rounded-xl">
            <div class="text-[10px] text-ptptnYellow font-bold">GRAND CHAMPION</div>
            <div class="font-bold text-white truncate">${escapeHTML(firstWinner)}</div>
        </div>
    `;
    MINI_GAMES.forEach(mg => {
        let bestP = overall[0];
        let maxS = -1;
        overall.forEach(p => {
            const s = (p.miniGameScores && p.miniGameScores[mg.id]) || 0;
            if (s > maxS) { maxS = s; bestP = p; }
        });
        awardsHTML += `
            <div class="bg-white/5 border border-white/10 p-2 rounded-xl">
                <div class="text-[10px] text-electricBlue font-bold uppercase">${mg.award}</div>
                <div class="font-bold text-white truncate">${bestP ? escapeHTML(bestP.name) : '-'}</div>
            </div>
        `;
    });
    awardsGrid.innerHTML = awardsHTML;
}

function openCertificateModal() {
    openModal("modal-certificate");
    renderDigitalCertificate();
}

function renderDigitalCertificate() {
    const canvas = document.getElementById("certificate-canvas");
    const ctx = canvas.getContext("2d");
    const w = canvas.width;
    const h = canvas.height;

    const overall = getSortedOverallPlayers();
    const myIndex = overall.findIndex(p => p.id === clientId);
    const rank = myIndex >= 0 ? myIndex + 1 : 1;
    const me = overall[myIndex] || state.myProfile;

    // Background Gradient (Corporate PTPTN Navy & Blue)
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, "#0B1026");
    grad.addColorStop(0.5, "#2F2F82");
    grad.addColorStop(1, "#0B1026");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Outer Gold Border
    ctx.strokeStyle = "#FDE900";
    ctx.lineWidth = 10;
    ctx.strokeRect(24, 24, w - 48, h - 48);

    ctx.strokeStyle = "#00D4FF";
    ctx.lineWidth = 2;
    ctx.strokeRect(38, 38, w - 76, h - 76);

    // Header Text
    ctx.fillStyle = "#FDE900";
    ctx.font = "bold 20px Orbitron, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("JABATAN DASAR • PTPTN", w / 2, 100);

    ctx.fillStyle = "#FFFFFF";
    ctx.font = "900 36px Orbitron, sans-serif";
    ctx.fillText("SIJIL PENGHARGAAN & PENYERTAAN", w / 2, 155);

    ctx.fillStyle = "#00D4FF";
    ctx.font = "600 18px Inter, sans-serif";
    ctx.fillText("JABATAN DASAR HYPER CASUAL GAMES", w / 2, 192);

    ctx.fillStyle = "#CBD5E1";
    ctx.font = "16px Inter, sans-serif";
    ctx.fillText("Dengan ini diperakui bahawa", w / 2, 250);

    // Participant Name
    ctx.fillStyle = "#FDE900";
    ctx.font = "900 42px Inter, sans-serif";
    ctx.fillText(me.name.toUpperCase(), w / 2, 310);

    // Divider line
    ctx.beginPath();
    ctx.moveTo(220, 330);
    ctx.lineTo(w - 220, 330);
    ctx.strokeStyle = "rgba(253, 233, 0, 0.5)";
    ctx.lineWidth = 2;
    ctx.stroke();

    // Achievement Stats
    ctx.fillStyle = "#FFFFFF";
    ctx.font = "bold 22px Inter, sans-serif";
    const awardTitle = rank === 1 ? "JUARA KESELURUHAN (GRAND CHAMPION)" : `TEMPAT KE-${rank} KESELURUHAN`;
    ctx.fillText(awardTitle, w / 2, 380);

    ctx.fillStyle = "#10B981";
    ctx.font = "bold 24px Orbitron, sans-serif";
    ctx.fillText(`JUMLAH MATA: ${(me.totalScore || 0).toLocaleString()} MATA`, w / 2, 425);

    // Date & Footer
    const today = new Date().toLocaleDateString("ms-MY", { day: "numeric", month: "long", year: "numeric" });
    ctx.fillStyle = "#94A3B8";
    ctx.font = "15px Inter, sans-serif";
    ctx.fillText(`Tarikh Kejohanan: ${today} • 18 Pemain. 6 Cabaran. 1 Juara.`, w / 2, 515);
}

function downloadCertificatePNG() {
    const canvas = document.getElementById("certificate-canvas");
    const link = document.createElement("a");
    link.download = `Sijil_Jabatan_Dasar_${state.myProfile.name.replace(/\s+/g, "_")}.png`;
    link.href = canvas.toDataURL("image/png");
    link.click();
    showToast("Sijil digital berjaya dimuat turun!");
}

function exportResultsCSV() {
    const overall = getSortedOverallPlayers();
    let csv = "Kedudukan,Nama Pemain,Avatar,Pasukan,Jumlah Mata,Tempat Pertama,Top 3\n";
    overall.forEach((p, idx) => {
        const av = AVATARS.find(a => a.id === p.avatarId) || AVATARS[0];
        const name = (/^[=+\-@]/.test(p.name) ? "'" + p.name : p.name).replaceAll('"', '""');
        csv += `${idx + 1},"${name}","${av.name}","${p.team || 'Individu'}",${p.totalScore || 0},${p.firstPlaceCount || 0},${p.top3Count || 0}\n`;
    });
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `Keputusan_Jabatan_Dasar_${state.roomCode || 'Sesi'}.csv`;
    a.click();
    showToast("Fail keputusan CSV dimuat turun!");
}

// Host In-Game Controls
function toggleHostDrawer() {
    if (!audioReady) initAudio();
    const el = document.getElementById("host-ingame-drawer");
    el.classList.toggle("hidden");
}


function hostPauseResume() {
    if (!state.isPractice) return hostCommand("pause");
    state.isPaused = !state.isPaused;
    byId("btn-host-pause").textContent = state.isPaused ? "Sambung Permainan" : "Pause Semua";
}

function hostEndRound() {
    if (!state.isHost) return;
    toggleHostDrawer();
    if (state.isPractice) completeCurrentRound();
    else hostCommand("endRound");
}

function hostRestartRound() {
    if (!state.isHost) return;
    toggleHostDrawer();
    if (state.isPractice) {
        clearInterval(roundTimer);
        state.isPaused = false;
        beginRoundCountdown();
    } else hostCommand("restart");
}

function hostSkipRound() {
    if (!state.isHost) return;
    toggleHostDrawer();
    if (state.isPractice) clearInterval(roundTimer);
    proceedToNextRound();
}

function hostEndTournament() {
    if (!state.isHost) return;
    toggleHostDrawer();
    if (state.isPractice) {
        clearInterval(roundTimer);
        showGrandFinalPodium();
    } else hostCommand("stop");
}

function hostResetTournament() {
    hostCommand("reset");
}

function toggleProjectorMode() {
    state.isProjector = !state.isProjector;
    const ov = document.getElementById("projector-overlay");
    ov.classList.toggle("hidden", !state.isProjector);
    ov.classList.toggle("flex", state.isProjector);
    switchScreen(state.screen);
}

function cycleProjectorCamera() {
    const modes = ["AUTO", "TOP-VIEW", "LEADER"];
    const next = modes[(modes.indexOf(state.projectorCamMode) + 1) % modes.length];
    state.projectorCamMode = next;
    document.getElementById("proj-cam-mode").textContent = next;
}


function returnToLobby() {
    if (state.isPractice) exitToLanding();
    else hostCommand("reset");
}

function exitToLanding() {
    clearInterval(roundTimer);
    clearInterval(countdownTimer);
    clearInterval(transitionTimer);
    Network.leave();
    roomState = null;
    state.roomCode = "";
    state.isHost = false;
    state.isPractice = false;
    state.isPaused = false;
    state.isProjector = false;
    state.players = {};
    state.myProfile = { ...state.myProfile, id: "local-practice", roundScore: 0, totalScore: 0, progress: 0, finishedTime: null };
    state.gameOrder = MINI_GAMES.map(game => game.id);
    state.difficulty = "NORMAL";
    state.durationScale = 1;
    clientId = state.myProfile.id;
    recoveryState = null;
    remoteTracks.clear();
    clearRemoteRigs();
    byId("projector-overlay").classList.add("hidden");
    byId("network-status").classList.add("hidden");
    byId("host-ingame-drawer").classList.add("hidden");
    for (const modal of ["modal-settings", "modal-certificate", "modal-avatar", "modal-join"]) closeModal(modal);
    buildLandingShowcaseArena();
    switchScreen("LANDING");
}

// =========================================================

// 8. LIVE RANKING HUD UPDATER
// =========================================================
function toggleMiniLeaderboard() {
    const el = document.getElementById("hud-live-leaderboard");
    el.classList.toggle("hidden");
}

function toggleRankProjection() {
    state.rankProjectionMode = state.rankProjectionMode === "ROUND" ? "OVERALL" : "ROUND";
    document.getElementById("btn-rank-mode").textContent = state.rankProjectionMode === "ROUND" ? "Pusingan Ini" : "Unjuran Keseluruhan";
    updateLiveLeaderboardUI();
}

let lastLeaderboardHtml = "";
function updateLiveLeaderboardUI() {
    const mgId = state.gameOrder[state.currentRoundIndex];
    const isRace = isRaceGame(mgId);

    // In practice the local simulation owns the ranking.
    if (state.isPractice && state.players[clientId]) {
        state.players[clientId].roundScore = state.myProfile.roundScore;
        state.players[clientId].progress = state.myProfile.progress;
        state.players[clientId].finishedTime = state.myProfile.finishedTime;
    }

    const list = Object.values(state.players).sort((a, b) => {
        if (state.rankProjectionMode === "OVERALL") {
            return ((b.totalScore || 0) + (b.roundScore || 0)) - ((a.totalScore || 0) + (a.roundScore || 0));
        }
        return roundRanking(mgId, a, b);
    });

    const myRank = list.findIndex(p => p.id === clientId) + 1;
    if (!isSpectator()) document.getElementById("hud-rank").innerHTML = `#${Math.max(1, myRank)}<span class="text-xs text-slate-400">/${Math.max(1, list.length)}</span>`;
    document.getElementById("hud-total-score").textContent = (state.myProfile.totalScore || 0).toLocaleString();

    const rowsHTML = list.map((p, idx) => {
        const metric = isRace && state.rankProjectionMode === "ROUND"
            ? (p.finishedTime != null ? "TAMAT" : `${Math.round(p.progress || 0)}%`)
            : `${((state.rankProjectionMode === "OVERALL" ? (p.totalScore || 0) : 0) + (p.roundScore || 0)).toLocaleString()}`;
        const badge = idx === 0 ? "text-ptptnYellow" : idx === 1 ? "text-slate-200" : idx === 2 ? "text-amber-500" : "text-slate-400";
        return `
            <div class="flex items-center justify-between px-2 py-1 rounded-lg ${p.id === clientId ? 'bg-ptptnBlue/70 border border-ptptnYellow/40' : 'bg-white/5'}">
                <div class="flex items-center gap-1.5 truncate">
                    <span class="font-display font-bold ${badge} w-4">${idx + 1}</span>
                    <span class="truncate text-white font-medium">${escapeHTML(p.name)}</span>
                </div>
                <span class="font-display font-bold text-electricBlue ml-2 shrink-0">${metric}</span>
            </div>
        `;
    }).join("");

    if (rowsHTML !== lastLeaderboardHtml) {
        lastLeaderboardHtml = rowsHTML;
        byId("hud-leaderboard-list").innerHTML = rowsHTML;
        byId("proj-leaderboard-list").innerHTML = rowsHTML;
    }
}

// =========================================================
// 9. THREE.JS 3D ENGINE, RIGGED CHIBI AVATAR & SMOOTH MOVEMENT
// =========================================================
const canvas = document.getElementById("game-canvas");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight, false);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0B1026);
scene.fog = new THREE.FogExp2(0x0B1026, 0.0085);

const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 450);
camera.position.set(0, 10, 16);

// Lighting Setup (Corporate PTPTN Stylized Daylight/Neon Mix)
const hemiLight = new THREE.HemisphereLight(0xFFFFFF, 0x2F2F82, 0.85);
scene.add(hemiLight);

const dirLight = new THREE.DirectionalLight(0xFFFBEB, 1.1);
dirLight.position.set(25, 45, 20);
dirLight.castShadow = true;
dirLight.shadow.mapSize.width = 1024;
dirLight.shadow.mapSize.height = 1024;
dirLight.shadow.camera.near = 1;
dirLight.shadow.camera.far = 160;
const d = 55;
dirLight.shadow.camera.left = -d;
dirLight.shadow.camera.right = d;
dirLight.shadow.camera.top = d;
dirLight.shadow.camera.bottom = -d;
scene.add(dirLight);

// Graphics Quality Adjustment

let graphicsLevel = "HIGH";
let frameAverage = 16.7;
let qualityCheckedAt = 0;
let perfWindow = 0;
const qualityLevels = ["LOW", "MEDIUM", "HIGH"];

function applyGraphicsQuality(level) {
    graphicsLevel = level;
    const pixelCap = level === "HIGH" ? 2 : level === "MEDIUM" ? 1.25 : 0.9;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, pixelCap));
    const shadows = level !== "LOW";
    if (renderer.shadowMap.enabled !== shadows) {
        renderer.shadowMap.enabled = shadows;
        scene.traverse(object => {
            if (object.isMesh && object.receiveShadow) object.material.needsUpdate = true;
        });
    }
}

function setGraphicsQuality(q) {
    if (q !== "AUTO" && !qualityLevels.includes(q)) return;
    state.settings.graphics = q;
    perfWindow = 0;
    frameAverage = 16.7;
    qualityCheckedAt = performance.now();
    document.querySelectorAll(".gfx-btn").forEach(btn => {
        btn.className = btn.dataset.q === q
            ? "gfx-btn py-2 rounded-lg bg-ptptnBlue border border-ptptnYellow text-ptptnYellow font-bold"
            : "gfx-btn py-2 rounded-lg bg-white/10 font-bold";
    });
    applyGraphicsQuality(q === "AUTO" ? "HIGH" : q);
}

function adaptGraphics(now, frameMs) {
    if (state.settings.graphics !== "AUTO" || !["PLAYING", "LOBBY"].includes(state.screen)) return;
    if (document.hidden || frameMs > 170) return;
    const idx = qualityLevels.indexOf(graphicsLevel);
    frameAverage += (frameMs - frameAverage) * 0.045;
    perfWindow = frameAverage < 18 ? perfWindow + frameMs : 0;
    if (now - qualityCheckedAt < 3000) return;
    if (frameAverage > 23 && idx > 0) {
        applyGraphicsQuality(qualityLevels[idx - 1]);
        qualityCheckedAt = now;
        perfWindow = 0;
    } else if (perfWindow > 12_000 && idx < qualityLevels.length - 1) {
        applyGraphicsQuality(qualityLevels[idx + 1]);
        qualityCheckedAt = now;
        perfWindow = 0;
    }
}

function disposeObject(root) {
    const geometries = new Set();
    const materials = new Set();
    const textures = new Set();
    root.traverse(object => {
        if (object.geometry) geometries.add(object.geometry);
        const resources = Array.isArray(object.material) ? object.material : [object.material];
        for (const material of resources) {
            if (!material) continue;
            materials.add(material);
            if (material.map) textures.add(material.map);
        }
    });
    for (const texture of textures) texture.dispose();
    for (const material of materials) material.dispose();
    for (const geometry of geometries) geometry.dispose();
}

// =========================================================

// 10. PROCEDURAL 3D CHIBI CHARACTER RIG & ANIMATION BLENDING
// =========================================================
function createChibiCharacterMesh(outfitHex = "#2F2F82", accessory = "NONE", playerName = "Pemain") {
    const root = new THREE.Group();

    const bodyMat = new THREE.MeshStandardMaterial({ color: outfitHex, roughness: 0.45, metalness: 0.1 });
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xFFDBAC, roughness: 0.6 });
    const shoeMat = new THREE.MeshStandardMaterial({ color: 0xFDE900, roughness: 0.4 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x1E293B, roughness: 0.5 });

    // Pelvis / Hips Pivot (For bounce & landing squash)
    const hipPivot = new THREE.Group();
    hipPivot.position.y = 0.85;
    root.add(hipPivot);

    // Torso (Stylized Capsule/Rounded Box)
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.42, 0.72, 16), bodyMat);
    torso.position.y = 0.36;
    torso.castShadow = true;
    hipPivot.add(torso);

    // Head Pivot
    const headPivot = new THREE.Group();
    headPivot.position.y = 0.82;
    hipPivot.add(headPivot);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.42, 20, 20), skinMat);
    head.position.y = 0.38;
    head.castShadow = true;
    headPivot.add(head);

    // Eyes
    const eyeGeo = new THREE.SphereGeometry(0.055, 10, 10);
    const leftEye = new THREE.Mesh(eyeGeo, darkMat);
    leftEye.position.set(-0.14, 0.4, 0.37);
    const rightEye = new THREE.Mesh(eyeGeo, darkMat);
    rightEye.position.set(0.14, 0.4, 0.37);
    headPivot.add(leftEye, rightEye);

    // Hair / Cap / Accessory
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.435, 16, 16, 0, Math.PI * 2, 0, Math.PI * 0.52), darkMat);
    hair.position.y = 0.41;
    headPivot.add(hair);

    if (accessory === "CROWN") {
        const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.18, 0.18, 6), shoeMat);
        crown.position.y = 0.88;
        headPivot.add(crown);
    } else if (accessory === "VISOR") {
        const visor = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.14, 0.25), new THREE.MeshStandardMaterial({ color: 0x00D4FF, emissive: 0x0088AA }));
        visor.position.set(0, 0.42, 0.34);
        headPivot.add(visor);
    } else if (accessory === "CAP") {
        const cap = new THREE.Mesh(new THREE.SphereGeometry(0.445, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.48), bodyMat);
        cap.position.y = 0.48;
        const brim = new THREE.Mesh(new THREE.BoxGeometry(0.67, 0.055, 0.46), shoeMat);
        brim.position.set(0, 0.55, 0.33);
        headPivot.add(cap, brim);
    } else if (accessory === "ANTENNA") {
        const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 0.24, 8), darkMat);
        stalk.position.y = 0.94;
        const tip = new THREE.Mesh(new THREE.SphereGeometry(0.085, 10, 8), shoeMat);
        tip.position.y = 1.08;
        headPivot.add(stalk, tip);
    }

    // Left & Right Arm Pivots
    const leftArmPivot = new THREE.Group();
    leftArmPivot.position.set(-0.48, 0.62, 0);
    const leftArm = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.09, 0.52, 12), bodyMat);
    leftArm.position.y = -0.22;
    leftArmPivot.add(leftArm);
    hipPivot.add(leftArmPivot);

    const rightArmPivot = new THREE.Group();
    rightArmPivot.position.set(0.48, 0.62, 0);
    const rightArm = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.09, 0.52, 12), bodyMat);
    rightArm.position.y = -0.22;
    rightArmPivot.add(rightArm);
    hipPivot.add(rightArmPivot);

    // Left & Right Leg Pivots
    const leftLegPivot = new THREE.Group();
    leftLegPivot.position.set(-0.18, 0.05, 0);
    const leftLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.11, 0.55, 12), darkMat);
    leftLeg.position.y = -0.28;
    const leftShoe = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.16, 0.36), shoeMat);
    leftShoe.position.set(0, -0.56, 0.06);
    leftLegPivot.add(leftLeg, leftShoe);
    hipPivot.add(leftLegPivot);

    const rightLegPivot = new THREE.Group();
    rightLegPivot.position.set(0.18, 0.05, 0);
    const rightLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.11, 0.55, 12), darkMat);
    rightLeg.position.y = -0.28;
    const rightShoe = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.16, 0.36), shoeMat);
    rightShoe.position.set(0, -0.56, 0.06);
    rightLegPivot.add(rightLeg, rightShoe);
    hipPivot.add(rightLegPivot);

    // Floating Nameplate Sprite above head
    const nameCanvas = document.createElement("canvas");
    nameCanvas.width = 256;
    nameCanvas.height = 64;
    const nCtx = nameCanvas.getContext("2d");
    nCtx.fillStyle = "rgba(11, 16, 38, 0.75)";
    nCtx.roundRect(16, 12, 224, 40, 20);
    nCtx.fill();
    nCtx.strokeStyle = "#FDE900";
    nCtx.lineWidth = 3;
    nCtx.stroke();
    nCtx.fillStyle = "#FFFFFF";
    nCtx.font = "bold 22px Inter, sans-serif";
    nCtx.textAlign = "center";
    nCtx.fillText(playerName.slice(0, 14), 128, 39);

    const nameTex = new THREE.CanvasTexture(nameCanvas);
    const nameSprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: nameTex, transparent: true }));
    nameSprite.position.y = 2.45;
    nameSprite.scale.set(2.4, 0.6, 1);
    root.add(nameSprite);

    return {
        root,
        hipPivot,
        headPivot,
        leftArmPivot,
        rightArmPivot,
        leftLegPivot,
        rightLegPivot,
        bodyMat,
        animTime: 0,
        landingSquash: 0
    };
}

// Update skeletal procedural animation with smooth blending & foot-slide sync
function animateCharacterRig(rig, dt, speed, isGrounded, velY, animState) {
    const horizSpeed = speed;
    rig.animTime += dt * Math.max(2.5, horizSpeed * 1.45);

    // Landing squash recovery
    if (rig.landingSquash > 0) {
        rig.landingSquash = Math.max(0, rig.landingSquash - dt * 5);
    }
    const squashScale = 1 - rig.landingSquash * 0.22;
    rig.hipPivot.scale.set(1 + rig.landingSquash * 0.15, squashScale, 1 + rig.landingSquash * 0.15);

    if (animState === "VICTORY") {
        const bounce = Math.abs(Math.sin(rig.animTime * 1.6)) * 0.35;
        rig.hipPivot.position.y = 0.85 + bounce;
        rig.leftArmPivot.rotation.z = -2.6 + Math.sin(rig.animTime * 3) * 0.2;
        rig.rightArmPivot.rotation.z = 2.6 - Math.sin(rig.animTime * 3) * 0.2;
        rig.leftLegPivot.rotation.x = 0;
        rig.rightLegPivot.rotation.x = 0;
        return;
    }

    if (!isGrounded) {
        // Jumping / Falling Pose
        const airTilt = THREE.MathUtils.clamp(velY * 0.04, -0.35, 0.35);
        rig.leftArmPivot.rotation.x = -0.8 - airTilt;
        rig.rightArmPivot.rotation.x = -0.8 - airTilt;
        rig.leftArmPivot.rotation.z = -0.35;
        rig.rightArmPivot.rotation.z = 0.35;
        rig.leftLegPivot.rotation.x = 0.45;
        rig.rightLegPivot.rotation.x = -0.35;
        rig.hipPivot.position.y = 0.85;
    } else if (horizSpeed > 0.35) {
        // Walking / Running / Sprinting Blend
        const stride = Math.min(1.15, horizSpeed * 0.11);
        const swing = Math.sin(rig.animTime) * stride;
        rig.leftLegPivot.rotation.x = swing;
        rig.rightLegPivot.rotation.x = -swing;
        rig.leftArmPivot.rotation.x = -swing * 0.85;
        rig.rightArmPivot.rotation.x = swing * 0.85;
        rig.leftArmPivot.rotation.z = -0.12;
        rig.rightArmPivot.rotation.z = 0.12;
        rig.hipPivot.position.y = 0.85 + Math.abs(Math.cos(rig.animTime)) * 0.12 * stride;
        rig.hipPivot.rotation.x = stride * 0.14; // Forward lean when running
    } else {
        // Smooth Idle Breathing Blend
        const idleBreath = Math.sin(Date.now() * 0.004) * 0.04;
        rig.leftLegPivot.rotation.x = THREE.MathUtils.lerp(rig.leftLegPivot.rotation.x, 0, dt * 10);
        rig.rightLegPivot.rotation.x = THREE.MathUtils.lerp(rig.rightLegPivot.rotation.x, 0, dt * 10);
        rig.leftArmPivot.rotation.x = THREE.MathUtils.lerp(rig.leftArmPivot.rotation.x, 0, dt * 10);
        rig.rightArmPivot.rotation.x = THREE.MathUtils.lerp(rig.rightArmPivot.rotation.x, 0, dt * 10);
        rig.leftArmPivot.rotation.z = -0.1 + idleBreath;
        rig.rightArmPivot.rotation.z = 0.1 - idleBreath;
        rig.hipPivot.position.y = 0.85 + idleBreath * 0.5;
        rig.hipPivot.rotation.x = THREE.MathUtils.lerp(rig.hipPivot.rotation.x, 0, dt * 10);
    }
}

// Local Player Physics & State
const localPlayer = {
    correction: new THREE.Vector3(),
    rig: createChibiCharacterMesh(state.myProfile.outfitColor, state.myProfile.accessory, state.myProfile.name),
    pos: new THREE.Vector3(0, 1, 0),
    vel: new THREE.Vector3(0, 0, 0),
    rotY: Math.PI,
    isGrounded: true,
    coyoteTimer: 0,
    jumpBufferTimer: 0,
    stamina: 100,
    exhausted: false,
    checkpointPos: new THREE.Vector3(0, 1, 0),
    checkpointIndex: 0,
    activePowerup: null,
    powerupTimer: 0,
    stunTimer: 0,
    animState: "IDLE"
};
scene.add(localPlayer.rig.root);

function updateLocalCharacterAppearance() {
    scene.remove(localPlayer.rig.root);
    disposeObject(localPlayer.rig.root);
    localPlayer.rig = createChibiCharacterMesh(
        state.myProfile.outfitColor,
        state.myProfile.accessory,
        state.myProfile.name
    );
    localPlayer.rig.root.position.copy(localPlayer.pos);
    scene.add(localPlayer.rig.root);
}

// Remote Players Meshes Map
const remotePlayerRigs = new Map();

function clearRemoteRigs() {
    for (const id of remotePlayerRigs.keys()) removeRemoteRig(id);
}

function removeRemoteRig(id) {
    const entry = remotePlayerRigs.get(id);
    scene.remove(entry.rig.root);
    disposeObject(entry.rig.root);
    remotePlayerRigs.delete(id);
}

// =========================================================
// 11. INPUT CONTROLLER (KEYBOARD + MULTI-TOUCH VIRTUAL JOYSTICK)
// =========================================================
const input = {
    forward: 0,
    right: 0,
    jumpPressed: false,
    sprintHeld: false,
    camYaw: 0,
    camPitch: 0.38
};

const keysDown = {};
window.addEventListener("keydown", (e) => {
    if (state.screen !== "PLAYING" || isSpectator() || e.target.closest?.("input, select, textarea")) return;
    if (!e.repeat && (!audioReady || Tone.context.state !== "running")) initAudio();
    keysDown[e.code] = true;
    if (e.code === "Space" && !e.repeat) {
        if (e.target === document.body) e.preventDefault();
        localPlayer.jumpBufferTimer = 0.16; // Jump Buffering
    }
    if (e.code === "Escape" && state.screen === "PLAYING") {
        openModal("modal-settings");
    }
});
window.addEventListener("keyup", (e) => {
    keysDown[e.code] = false;
});

// Mouse Drag Camera Rotation
let isDraggingCam = false;
let lastMouseX = 0;
let lastMouseY = 0;
canvas.addEventListener("mousedown", (e) => {
    isDraggingCam = true;
    lastMouseX = e.clientX;
    lastMouseY = e.clientY;
});
window.addEventListener("mouseup", () => { isDraggingCam = false; });
window.addEventListener("mousemove", (e) => {
    if (!isDraggingCam) return;
    const dx = e.clientX - lastMouseX;
    const dy = e.clientY - lastMouseY;
    lastMouseX = e.clientX;
    lastMouseY = e.clientY;
    input.camYaw -= dx * 0.0065;
    input.camPitch = THREE.MathUtils.clamp(input.camPitch + dy * 0.005, 0.12, 1.15);
});

// Multi-Touch Virtual Joystick & Action Buttons
const joyZone = document.getElementById("joystick-zone");
const joyKnob = document.getElementById("joystick-knob");
let joyTouchId = null;
let joyCenter = { x: 0, y: 0 };
const joyVec = { x: 0, y: 0 };

joyZone.addEventListener("touchstart", (e) => {
    e.preventDefault();
    initAudio();
    const touch = e.changedTouches[0];
    if (joyTouchId !== null) return;
    joyTouchId = touch.identifier;
    const rect = joyZone.getBoundingClientRect();
    joyCenter = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    updateJoystick(touch.clientX, touch.clientY);
}, { passive: false });

joyZone.addEventListener("touchmove", (e) => {
    e.preventDefault();
    for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        if (t.identifier === joyTouchId) {
            updateJoystick(t.clientX, t.clientY);
        }
    }
}, { passive: false });

const resetJoystick = (e) => {
    for (let i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i].identifier === joyTouchId) {
            joyTouchId = null;
            joyVec.x = 0;
            joyVec.y = 0;
            joyKnob.style.transform = `translate(0px, 0px)`;
        }
    }
};
joyZone.addEventListener("touchend", resetJoystick);
joyZone.addEventListener("touchcancel", resetJoystick);

function updateJoystick(clientX, clientY) {
    const maxR = 44;
    let dx = clientX - joyCenter.x;
    let dy = clientY - joyCenter.y;
    const dist = Math.hypot(dx, dy);
    if (dist > maxR) {
        dx = (dx / dist) * maxR;
        dy = (dy / dist) * maxR;
    }
    joyKnob.style.transform = `translate(${dx}px, ${dy}px)`;
    joyVec.x = dx / maxR;
    joyVec.y = dy / maxR;
}

// Touch Action Buttons
const btnJump = document.getElementById("btn-touch-jump");
btnJump.addEventListener("touchstart", (e) => {
    e.preventDefault();
    initAudio();
    localPlayer.jumpBufferTimer = 0.16;
}, { passive: false });
btnJump.addEventListener("mousedown", () => { localPlayer.jumpBufferTimer = 0.16; });

const btnSprint = document.getElementById("btn-touch-sprint");
btnSprint.addEventListener("touchstart", (e) => { e.preventDefault(); input.sprintHeld = true; }, { passive: false });
for (const event of ["touchend", "touchcancel"]) {
    btnSprint.addEventListener(event, () => { input.sprintHeld = false; });
}
btnSprint.addEventListener("mousedown", () => { input.sprintHeld = true; });
window.addEventListener("mouseup", () => { input.sprintHeld = false; });
window.addEventListener("blur", () => {
    for (const key of Object.keys(keysDown)) keysDown[key] = false;
    input.sprintHeld = false;
    joyTouchId = null;
    joyVec.x = joyVec.y = 0;
    joyKnob.style.transform = "";
});

function toggleForceTouch(show) {
    state.settings.showTouch = show;
    document.getElementById("touch-controls-layer").classList.toggle("hidden", !show || isSpectator());
}

// =========================================================
// 12. 6 MINI GAMES 3D ARENA BUILDERS & GAMEPLAY MECHANICS
// =========================================================
const worldGroup = new THREE.Group();
scene.add(worldGroup);

let currentMiniGameId = "SHOWCASE";
let arenaPlatforms = []; // { mesh, minX, maxX, minZ, maxZ, topY, type, vx, vy, vz, basePos, colorIdx, active }
let arenaHazards = [];   // { mesh, type, radius, pos, vel, rotSpeed, basePos }
let arenaCollectibles = []; // { mesh, type, points, pos, collected, respawnTimer }
let arenaCheckpoints = [];  // { mesh, z, y, index, triggered }
let finishLineZ = -120;
let practiceFinish = null;

// Colour Panic State
let panicVisual = null;
let practiceSeed = 0;
let practiceElapsed = 0;
let currentElapsed = 0;

function clearWorldArena() {
    disposeObject(worldGroup);
    worldGroup.clear();
    arenaPlatforms = [];
    arenaHazards = [];
    arenaCollectibles = [];
    arenaCheckpoints = [];
}

function addPlatform(x, y, z, w, h, d, colorHex, opts = {}) {
    const geo = new THREE.BoxGeometry(w, h, d);
    const mat = new THREE.MeshStandardMaterial({
        color: colorHex,
        roughness: opts.ice ? 0.12 : 0.65,
        metalness: opts.ice ? 0.35 : 0.08
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y - h / 2, z);
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    worldGroup.add(mesh);

    const plat = {
        mesh,
        w, h, d,
        topY: y,
        basePos: new THREE.Vector3(x, y - h / 2, z),
        type: opts.type || "STATIC",
        ice: !!opts.ice,
        boost: !!opts.boost,
        jumpPad: !!opts.jumpPad,
        moveAxis: opts.moveAxis || null,
        moveRange: opts.moveRange || 0,
        moveSpeed: opts.moveSpeed || 1,
        rotSpeed: opts.rotSpeed || 0,
        colorIdx: opts.colorIdx !== undefined ? opts.colorIdx : -1,
        active: true
    };
    arenaPlatforms.push(plat);
    return plat;
}

// Showcase 3D Arena for Landing Page
function buildLandingShowcaseArena() {
    currentMiniGameId = "SHOWCASE";
    clearWorldArena();
    addPlatform(0, 0, 0, 28, 2, 28, 0x2F2F82);
    addPlatform(0, 0.2, 0, 18, 0.4, 18, 0x1E293B);
    // Decorative pillars & floating rings
    const ringGeo = new THREE.TorusGeometry(6, 0.25, 12, 36);
    const ringMat = new THREE.MeshStandardMaterial({ color: 0xFDE900, emissive: 0x665500 });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.set(0, 4.5, -6);
    worldGroup.add(ring);
    arenaHazards.push({ mesh: ring, type: "DECOR_SPIN", rotSpeed: 0.8 });

    localPlayer.pos.set(0, 1, 2);
    localPlayer.vel.set(0, 0, 0);
    localPlayer.animState = "VICTORY";
}

function buildMiniGameArena(mgId) {
    currentMiniGameId = mgId;
    clearWorldArena();
    finishLineZ = GameRules.buildArena(mgId, {
        addPlatform, spawnSpinningHammer, spawnRollingBall, spawnMovingWall,
        spawnCheckpoint, spawnFinishArch, spawnTreeProps, spawnCollectibleItem,
        decorateTile, decorateRiver, spawnLaser
    });
}

function decorateTile(plat, pc, px, pz) {
    // Add accessibility symbol decal on tile top
    const symCanvas = document.createElement("canvas");
    symCanvas.width = 128;
    symCanvas.height = 128;
    const sCtx = symCanvas.getContext("2d");
    sCtx.fillStyle = "rgba(11,16,38,0.45)";
    sCtx.font = "bold 76px sans-serif";
    sCtx.textAlign = "center";
    sCtx.textBaseline = "middle";
    sCtx.fillText(pc.symbol, 64, 68);
    const decal = new THREE.Mesh(
        new THREE.PlaneGeometry(3.2, 3.2),
        new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(symCanvas), transparent: true })
    );
    decal.rotation.x = -Math.PI / 2;
    decal.position.set(px, plat.topY + 0.018, pz);
    worldGroup.add(decal);
    plat.decal = decal;
}

function spawnLaser() {
    // Sweeping Virtual Laser Beam
    const laserGeo = new THREE.CylinderGeometry(0.22, 0.22, 26, 12);
    laserGeo.rotateZ(Math.PI / 2);
    const laserMat = new THREE.MeshStandardMaterial({ color: 0xEF4444, emissive: 0xFF0000, emissiveIntensity: 1.5 });
    const laser = new THREE.Mesh(laserGeo, laserMat);
    laser.position.set(0, 0.9, 0);
    worldGroup.add(laser);
    arenaHazards.push({ mesh: laser, type: "LASER_SWEEP", rotSpeed: 1.15, length: 13 });
}

function decorateRiver() {
    const river = new THREE.Mesh(
        new THREE.BoxGeometry(40, 0.5, 18),
        new THREE.MeshStandardMaterial({ color: 0x0284C7, roughness: 0.2 })
    );
    river.position.set(0, -1.5, -58);
    worldGroup.add(river);
}

function spawnSpinningHammer(x, y, z, radius, speed) {
    const group = new THREE.Group();
    group.position.set(x, y, z);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 3, 12), new THREE.MeshStandardMaterial({ color: 0xFDE900 }));
    post.position.y = 1.5;
    const bar = new THREE.Mesh(new THREE.BoxGeometry(radius * 2, 0.8, 0.8), new THREE.MeshStandardMaterial({ color: 0xFF7849 }));
    bar.position.y = 1.1;
    group.add(post, bar);
    worldGroup.add(group);
    arenaHazards.push({ mesh: group, type: "HAMMER", radius, rotSpeed: speed });
}

function spawnRollingBall(x, y, z, radius, vx) {
    const ball = new THREE.Mesh(
        new THREE.SphereGeometry(radius, 18, 18),
        new THREE.MeshStandardMaterial({ color: 0xEF4444, roughness: 0.3 })
    );
    ball.position.set(x, y, z);
    ball.castShadow = true;
    worldGroup.add(ball);
    arenaHazards.push({ mesh: ball, type: "BALL", radius, speed: vx, baseX: x });
}

function spawnMovingWall(x, y, z, w, h, d, rangeX, speed) {
    const wall = new THREE.Mesh(
        new THREE.BoxGeometry(w, h, d),
        new THREE.MeshStandardMaterial({ color: 0x8B5CF6 })
    );
    wall.position.set(x, y, z);
    wall.castShadow = true;
    worldGroup.add(wall);
    arenaHazards.push({ mesh: wall, type: "WALL", w, h, d, rangeX, speed, baseX: x });
}

function spawnCheckpoint(x, y, z, index) {
    const ring = new THREE.Mesh(
        new THREE.TorusGeometry(2.2, 0.18, 10, 28),
        new THREE.MeshStandardMaterial({ color: 0x10B981, emissive: 0x059669 })
    );
    ring.position.set(x, y + 2.2, z);
    worldGroup.add(ring);
    arenaCheckpoints.push({ mesh: ring, pos: new THREE.Vector3(x, y + 0.5, z), z, index, triggered: false });
}

function spawnFinishArch(x, y, z) {
    practiceFinish = { x, y, z };
    const arch = new THREE.Mesh(
        new THREE.TorusGeometry(4.5, 0.4, 12, 32, Math.PI),
        new THREE.MeshStandardMaterial({ color: 0xFDE900, emissive: 0x886600 })
    );
    arch.position.set(x, y, z);
    worldGroup.add(arch);
}

function spawnTreeProps(x, y, z) {
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.5, 3, 8), new THREE.MeshStandardMaterial({ color: 0x78350F }));
    trunk.position.set(x, y + 1.5, z);
    const leaves = new THREE.Mesh(new THREE.ConeGeometry(2.2, 4.5, 8), new THREE.MeshStandardMaterial({ color: 0x16A34A }));
    leaves.position.set(x, y + 4.2, z);
    worldGroup.add(trunk, leaves);
}

function spawnCollectibleItem(x, y, z, type) {
    const colors = {
        COIN: 0xFDE900,
        GOLDEN: 0xF59E0B,
        CRYSTAL: 0x00D4FF,
        MYSTERY: 0x8B5CF6,
        POWER_MAGNET: 0xEC4899,
        POWER_SPEED: 0x10B981,
        ENERGY_GEL: 0x10B981
    };
    const geo = type === "CRYSTAL"
        ? new THREE.OctahedronGeometry(0.65)
        : type === "MYSTERY"
            ? new THREE.BoxGeometry(0.95, 0.95, 0.95)
            : new THREE.CylinderGeometry(0.55, 0.55, 0.2, 16);
    if (type === "COIN" || type === "GOLDEN") geo.rotateX(Math.PI / 2);

    const mesh = new THREE.Mesh(
        geo,
        new THREE.MeshStandardMaterial({
            color: colors[type] || 0xFDE900,
            emissive: colors[type] || 0xFDE900,
            emissiveIntensity: 0.35
        })
    );
    mesh.position.set(x, y, z);
    worldGroup.add(mesh);
    arenaCollectibles.push({
        mesh,
        origin: mesh.position.clone(),
        type,
        points: GameRules.points[type],
        collected: false,
        respawnTimer: 0
    });
}

// Colour Panic Dynamic Tile Drop Controller

function updateColourPanicLogic(elapsed) {
    if (currentMiniGameId !== "COLOUR_PANIC") return;
    const next = GameRules.panicState(state.isPractice ? practiceSeed : roomState.seed, elapsed, state.difficulty);
    if (!panicVisual || next.cycle !== panicVisual.cycle || next.dropping !== panicVisual.dropping) {
        const target = PANIC_COLORS[next.target];
        byId("colour-panic-target").textContent = `${target.name} ${target.symbol}`;
        byId("colour-panic-target").style.color = target.css;
        for (const tile of arenaPlatforms) {
            tile.active = tile.mesh.visible = !next.dropping || tile.colorIdx === next.target;
            if (tile.decal) tile.decal.visible = tile.active;
        }
        if (state.isPractice && next.dropping && localPlayer.pos.y >= 0.5 && arenaPlatforms.some(tile =>
            tile.active && Math.abs(localPlayer.pos.x - tile.mesh.position.x) < tile.w / 2 + 0.3 &&
            Math.abs(localPlayer.pos.z - tile.mesh.position.z) < tile.d / 2 + 0.3)) {
            addRoundPoints(100);
            playSound("checkpoint");
        }
    }
    panicVisual = next;
}

function resetLocalPlayerForArena() {
    const spreadX = (Math.random() - 0.5) * 6;
    localPlayer.pos.set(spreadX, 1.5, 4);
    localPlayer.vel.set(0, 0, 0);
    localPlayer.correction.set(0, 0, 0);
    localPlayer.isGrounded = false;
    localPlayer.jumpBufferTimer = 0;
    localPlayer.coyoteTimer = 0;
    localPlayer.rig.root.position.copy(localPlayer.pos);
    localPlayer.checkpointPos.set(spreadX, 1.5, 4);
    localPlayer.checkpointIndex = 0;
    localPlayer.stamina = 100;
    localPlayer.exhausted = false;
    localPlayer.activePowerup = null;
    localPlayer.powerupTimer = 0;
    byId("hud-powerup-container").classList.add("hidden");
    localPlayer.stunTimer = 0;
    localPlayer.animState = "IDLE";
    input.camYaw = 0;
}

// Grand Final 3D Podium Scene
function buildPodium3DScene() {
    currentMiniGameId = "PODIUM";
    clearWorldArena();

    // Stage floor
    addPlatform(0, 0, 0, 26, 2, 20, 0x0B1026);
    // 1st Place Gold Podium (Center)
    addPlatform(0, 2.5, -2, 4.5, 2.5, 4.5, 0xFDE900);
    // 2nd Place Silver Podium (Left)
    addPlatform(-5.2, 1.7, -2, 4.2, 1.7, 4.2, 0xCBD5E1);
    // 3rd Place Bronze Podium (Right)
    addPlatform(5.2, 1.1, -2, 4.2, 1.1, 4.2, 0xD97706);

    // Golden Trophy Floating Above 1st
    const trophy = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.9),
        new THREE.MeshStandardMaterial({ color: 0xFDE900, emissive: 0x997700 })
    );
    trophy.position.set(0, 5.8, -2);
    worldGroup.add(trophy);
    arenaHazards.push({ mesh: trophy, type: "DECOR_SPIN", rotSpeed: 1.5 });

    // Place top 3 players on podium
    const overall = getSortedOverallPlayers();
    const podiumCoords = [
        new THREE.Vector3(0, 2.5, -2),
        new THREE.Vector3(-5.2, 1.7, -2),
        new THREE.Vector3(5.2, 1.1, -2)
    ];

    clearRemoteRigs();
    overall.slice(0, 3).forEach((p, index) => {
        if (p.id === clientId) return;
        const rig = createChibiCharacterMesh(p.outfitColor, p.accessory, p.name);
        rig.root.position.copy(podiumCoords[index]).y = arenaPlatforms[index + 1].topY;
        scene.add(rig.root);
        remotePlayerRigs.set(p.id, { rig });
    });
    const myOverallIdx = overall.findIndex(p => p.id === clientId);
    if (myOverallIdx >= 0 && myOverallIdx < 3) {
        localPlayer.pos.copy(podiumCoords[myOverallIdx]).y = arenaPlatforms[myOverallIdx + 1].topY;
    } else {
        localPlayer.pos.set(0, 0, 4);
    }
    localPlayer.rotY = 0;
    localPlayer.rig.root.position.copy(localPlayer.pos);
    localPlayer.rig.root.rotation.y = 0;
    localPlayer.animState = "VICTORY";
}

// =========================================================
// 13. FIXED TIMESTEP PHYSICS, COLLISION & CAMERA LOOP
// =========================================================
const FIXED_DT = 1 / 60;
let accumulator = 0;
let lastFrameTime = performance.now();

function stepPhysics(dt) {
    if (state.isPaused) return;
    const playing = state.screen === "PLAYING";
    if (playing && !state.isPractice && (!attachedToRoom || state.roundTimeLeft <= 0)) return;
    if (playing && state.isPractice) practiceElapsed += dt;
    const nowSec = playing ? (state.isPractice ? practiceElapsed : currentElapsed) : 0;

    // 1. Update Moving Platforms
    arenaPlatforms.forEach(p => {
        if (p.type === "MOVING" && p.moveAxis) {
            const offset = Math.sin(nowSec * p.moveSpeed) * p.moveRange;
            if (p.moveAxis === "x") p.mesh.position.x = p.basePos.x + offset;
            if (p.moveAxis === "y") {
                p.mesh.position.y = p.basePos.y + offset;
                p.topY = p.mesh.position.y + p.h / 2;
            }
        }
    });

    // 2. Update Hazards
    arenaHazards.forEach(h => {
        if (h.type === "DECOR_SPIN") {
            h.mesh.rotation.y += h.rotSpeed * dt;
        } else if (h.type === "HAMMER" || h.type === "LASER_SWEEP") {
            h.mesh.rotation.y = h.rotSpeed * nowSec;
        } else if (h.type === "BALL") {
            const offset = GameRules.ballOffset(nowSec, h.speed);
            h.mesh.position.x = h.baseX + offset;
            h.mesh.rotation.z = -offset * 0.8;
        } else if (h.type === "WALL" && h.rangeX > 0) {
            h.mesh.position.x = h.baseX + Math.sin(nowSec * h.speed) * h.rangeX;
        }
    });

    if (!playing) return;
    updateColourPanicLogic(nowSec);
    if (isSpectator()) {
        for (const item of arenaCollectibles) item.mesh.rotation.y += 2.2 * dt;
        return;
    }

    // Collectibles keep their own respawn state for each entrant, as in practice mode.
    arenaCollectibles.forEach((item, index) => {
        if (item.collected) {
            item.respawnTimer -= dt;
            if (item.respawnTimer <= 0) {
                item.collected = false;
                item.mesh.position.copy(item.origin);
                item.mesh.visible = true;
            }
            return;
        }
        item.mesh.rotation.y += 2.2 * dt;
        if (item.retryAt > nowSec) return;
        if (localPlayer.activePowerup === "MAGNET" && item.mesh.position.distanceTo(localPlayer.pos) < 10) {
            item.mesh.position.lerp(localPlayer.pos, dt * 6);
        }
        if (item.mesh.position.distanceTo(localPlayer.pos) >= 1.65) return;

        item.collected = true;
        item.mesh.visible = false;
        item.respawnTimer = 6;
        if (state.isPractice) {
            activatePickup(item);
            addRoundPoints(item.points);
        } else {
            const round = roomState.roundId;
            Network.sendAction(round, "pickup", localPlayer, index, (ok, score) => {
                if (roomState?.roundId !== round || state.screen !== "PLAYING") return;
                if (ok) {
                    setLocalScore(score);
                    activatePickup(item);
                } else {
                    item.retryAt = roomElapsed() + 0.65;
                    item.collected = false;
                    item.mesh.position.copy(item.origin);
                    item.mesh.visible = true;
                }
            });
        }
    });

    if (localPlayer.powerupTimer > 0) {
        localPlayer.powerupTimer -= dt;
        if (localPlayer.powerupTimer <= 0) {
            localPlayer.activePowerup = null;
            document.getElementById("hud-powerup-container").classList.add("hidden");
        }
    }

    // 4. Local Player Movement & Input Gathering
    let moveX = joyVec.x;
    let moveZ = joyVec.y;

    if (keysDown["KeyW"] || keysDown["ArrowUp"]) moveZ -= 1;
    if (keysDown["KeyS"] || keysDown["ArrowDown"]) moveZ += 1;
    if (keysDown["KeyA"] || keysDown["ArrowLeft"]) moveX -= 1;
    if (keysDown["KeyD"] || keysDown["ArrowRight"]) moveX += 1;

    const inputLen = Math.hypot(moveX, moveZ);
    if (inputLen > 1) {
        moveX /= inputLen;
        moveZ /= inputLen;
    }

    const wantsSprint = (keysDown["ShiftLeft"] || keysDown["ShiftRight"] || input.sprintHeld) && inputLen > 0.1;

    // Stamina Management (Mini Trail & Obstacle Rush)
    if (wantsSprint && !localPlayer.exhausted && localPlayer.stamina > 0) {
        localPlayer.stamina = Math.max(0, localPlayer.stamina - dt * 28);
        if (localPlayer.stamina === 0) {
            localPlayer.exhausted = true;
            showToast("Stamina habis! Perlahankan larian untuk pulih.");
        }
    } else {
        localPlayer.stamina = Math.min(100, localPlayer.stamina + dt * 22);
        if (localPlayer.stamina > 35) localPlayer.exhausted = false;
    }

    // Speed Calculation (Identical across all avatars & devices)
    let maxSpeed = 9.2;
    if (localPlayer.exhausted) maxSpeed = 5.4;
    else if (wantsSprint) maxSpeed = 13.0;
    if (localPlayer.activePowerup === "SPEED") maxSpeed *= 1.35;
    if (localPlayer.stunTimer > 0) {
        localPlayer.stunTimer -= dt;
        maxSpeed *= 0.35;
    }

    // Camera-relative movement direction
    const sinY = Math.sin(input.camYaw);
    const cosY = Math.cos(input.camYaw);
    const worldDirX = moveX * cosY + moveZ * sinY;
    const worldDirZ = -moveX * sinY + moveZ * cosY;

    // Check if standing on ice or speed boost platform
    let standingPlat = null;
    arenaPlatforms.forEach(p => {
        if (!p.active) return;
        const halfW = p.w / 2 + 0.35;
        const halfD = p.d / 2 + 0.35;
        if (Math.abs(localPlayer.pos.x - p.mesh.position.x) <= halfW &&
            Math.abs(localPlayer.pos.z - p.mesh.position.z) <= halfD &&
            localPlayer.pos.y >= p.topY - 0.5 && localPlayer.pos.y <= p.topY + 0.4) {
            standingPlat = p;
        }
    });

    if (standingPlat && standingPlat.boost) maxSpeed *= 1.45;
    const accel = (standingPlat && standingPlat.ice) ? 4.5 : 32.0;

    const targetVx = worldDirX * maxSpeed;
    const targetVz = worldDirZ * maxSpeed;

    localPlayer.vel.x = THREE.MathUtils.lerp(localPlayer.vel.x, targetVx, Math.min(1, accel * dt));
    localPlayer.vel.z = THREE.MathUtils.lerp(localPlayer.vel.z, targetVz, Math.min(1, accel * dt));

    // Smooth Character Rotation towards velocity
    const horizSpeed = Math.hypot(localPlayer.vel.x, localPlayer.vel.z);
    if (horizSpeed > 0.5) {
        const targetRot = Math.atan2(localPlayer.vel.x, localPlayer.vel.z);
        let diff = targetRot - localPlayer.rotY;
        while (diff < -Math.PI) diff += Math.PI * 2;
        while (diff > Math.PI) diff -= Math.PI * 2;
        localPlayer.rotY += diff * Math.min(1, 14 * dt);
    }

    // Coyote Time & Jump Buffering
    if (localPlayer.isGrounded) {
        localPlayer.coyoteTimer = 0.14;
    } else {
        localPlayer.coyoteTimer = Math.max(0, localPlayer.coyoteTimer - dt);
    }
    if (localPlayer.jumpBufferTimer > 0) {
        localPlayer.jumpBufferTimer = Math.max(0, localPlayer.jumpBufferTimer - dt);
    }

    if (localPlayer.jumpBufferTimer > 0 && localPlayer.coyoteTimer > 0) {
        localPlayer.vel.y = 11.8;
        localPlayer.isGrounded = false;
        localPlayer.coyoteTimer = 0;
        localPlayer.jumpBufferTimer = 0;
        playSound("jump");
    }

    // Gravity
    localPlayer.vel.y -= 28.0 * dt;

    // Integrate Position
    localPlayer.pos.x += localPlayer.vel.x * dt;
    localPlayer.pos.y += localPlayer.vel.y * dt;
    localPlayer.pos.z += localPlayer.vel.z * dt;
    localPlayer.pos.addScaledVector(localPlayer.correction, Math.min(1, dt * 15));
    localPlayer.correction.multiplyScalar(Math.max(0, 1 - dt * 15));

    // Platform Ground Collision
    let landedThisFrame = false;
    localPlayer.isGrounded = false;
    arenaPlatforms.forEach(p => {
        if (!p.active) return;
        const halfW = p.w / 2 + 0.32;
        const halfD = p.d / 2 + 0.32;
        if (Math.abs(localPlayer.pos.x - p.mesh.position.x) <= halfW &&
            Math.abs(localPlayer.pos.z - p.mesh.position.z) <= halfD) {
            if (localPlayer.vel.y <= 0 && localPlayer.pos.y <= p.topY + 0.15 && localPlayer.pos.y >= p.topY - 0.85) {
                if (!localPlayer.isGrounded && localPlayer.vel.y < -4) {
                    landedThisFrame = true;
                }
                localPlayer.pos.y = p.topY;
                localPlayer.vel.y = 0;
                localPlayer.isGrounded = true;

                if (p.jumpPad) {
                    localPlayer.vel.y = 18.5;
                    localPlayer.isGrounded = false;
                    playSound("powerup");
                }
            }
        }
    });

    if (landedThisFrame) {
        localPlayer.rig.landingSquash = 1.0;
    }

    // Hazard Collision Check
    arenaHazards.forEach(h => {
        if (localPlayer.stunTimer > 0) return;
        if (h.type === "BALL") {
            if (h.mesh.position.distanceTo(localPlayer.pos) < h.radius + 0.6) {
                triggerHazardHit();
            }
        } else if (h.type === "HAMMER") {
            const dx = localPlayer.pos.x - h.mesh.position.x;
            const dz = localPlayer.pos.z - h.mesh.position.z;
            const dist = Math.hypot(dx, dz);
            if (dist < h.radius && Math.abs(localPlayer.pos.y - h.mesh.position.y) < 1.8) {
                const armAngle = h.mesh.rotation.y;
                const armDirX = Math.cos(armAngle);
                const armDirZ = -Math.sin(armAngle);
                const cross = Math.abs(dx * armDirZ - dz * armDirX);
                if (cross < 0.75) triggerHazardHit();
            }
        } else if (h.type === "LASER_SWEEP") {
            const dist = Math.hypot(localPlayer.pos.x, localPlayer.pos.z);
            if (dist < h.length && localPlayer.pos.y < 1.35) {
                const angle = h.mesh.rotation.y;
                const dirX = Math.cos(angle);
                const dirZ = -Math.sin(angle);
                const cross = Math.abs(localPlayer.pos.x * dirZ - localPlayer.pos.z * dirX);
                if (cross < 0.55) triggerHazardHit();
            }
        } else if (h.type === "WALL") {
            if (Math.abs(localPlayer.pos.x - h.mesh.position.x) < h.w / 2 + 0.4 &&
                Math.abs(localPlayer.pos.z - h.mesh.position.z) < h.d / 2 + 0.4 &&
                localPlayer.pos.y < h.mesh.position.y + h.h / 2) {
                triggerHazardHit();
            }
        }
    });

    // Checkpoints & Finish Line Detection
    arenaCheckpoints.forEach(cp => {
        if (!cp.triggered && cp.index === localPlayer.checkpointIndex + 1 &&
            Math.abs(localPlayer.pos.z - cp.z) < 3.5 && Math.abs(localPlayer.pos.x - cp.pos.x) < 6 &&
            localPlayer.pos.y >= cp.pos.y && localPlayer.pos.y <= cp.pos.y + 6) {
            cp.triggered = true;
            localPlayer.checkpointPos.copy(cp.pos);
            localPlayer.checkpointIndex = cp.index;
            cp.mesh.material.color.setHex(0xFDE900);
            playSound("checkpoint");
            showToast(`Checkpoint ${cp.index} berjaya!`);
        }
    });

    // Race scores in a room come from the validated server trajectory.
    if (state.isPractice && isRaceGame(currentMiniGameId)) {
        const pct = THREE.MathUtils.clamp(((4 - localPlayer.pos.z) / (4 - finishLineZ)) * 100, 0, 99.9);
        if (localPlayer.pos.y > -1 && Math.abs(localPlayer.pos.x) <= 12) {
            state.myProfile.progress = Math.max(state.myProfile.progress, pct);
        }
        const finish = practiceFinish;
        if (state.myProfile.finishedTime == null && localPlayer.checkpointIndex === arenaCheckpoints.length &&
            localPlayer.pos.z <= finish.z && localPlayer.pos.z >= finish.z - 7 &&
            Math.abs(localPlayer.pos.x - finish.x) < 8 && localPlayer.pos.y >= finish.y + 0.5 &&
            localPlayer.pos.y <= finish.y + 8) {
            state.myProfile.progress = 100;
            announceFinish(practiceElapsed);
        }
    }

    // Fall / Out-of-Bounds Respawn at Last Valid Checkpoint
    if (localPlayer.pos.y < -8) {
        playSound("hit");
        const racing = isRaceGame(currentMiniGameId);
        if (!state.isPractice) Network.sendAction(roomState.roundId, "fall", localPlayer);
        if (state.isPractice && !racing) {
            localPlayer.pos.set((Math.random() - 0.5) * 6, 3.5, (Math.random() - 0.5) * 6);
            addRoundPoints(-30);
        } else {
            localPlayer.pos.copy(localPlayer.checkpointPos);
            localPlayer.pos.y += 1.5;
        }
        showToast(racing ? "Muncul semula di checkpoint terakhir!" : "Terjatuh! Muncul semula (-30 mata)");
        localPlayer.vel.set(0, 0, 0);
    }

    // Sync Mesh & Animation State
    localPlayer.rig.root.position.copy(localPlayer.pos);
    localPlayer.rig.root.rotation.y = localPlayer.rotY;
    localPlayer.animState = !localPlayer.isGrounded ? "JUMP" : horizSpeed > 0.35 ? "RUN" : "IDLE";
    animateCharacterRig(localPlayer.rig, dt, horizSpeed, localPlayer.isGrounded, localPlayer.vel.y, localPlayer.animState);
}

function triggerHazardHit() {
    localPlayer.stunTimer = 0.85;
    localPlayer.vel.y = 6.5;
    localPlayer.vel.z = 5.5;
    playSound("hit");
    if (currentMiniGameId === "DODGE_MADNESS") {
        if (state.isPractice) addRoundPoints(-40);
        else Network.sendAction(roomState.roundId, "hit", localPlayer);
        showToast("Terkena halangan! (-40 mata)");
    }
}

function activatePickup(item) {
    playSound("coin");
    if (item.type === "POWER_MAGNET" || item.type === "POWER_SPEED") {
        localPlayer.activePowerup = item.type === "POWER_MAGNET" ? "MAGNET" : "SPEED";
        localPlayer.powerupTimer = 8;
        showPowerupHUD(item.type === "POWER_MAGNET" ? "Magnet Mata (8s)" : "Speed Boost (8s)");
        playSound("powerup");
    } else if (item.type === "ENERGY_GEL") {
        localPlayer.stamina = 100;
        localPlayer.exhausted = false;
        showToast("Energy Gel! Stamina Pulih 100%");
    }
}

byId("btn-touch-powerup").addEventListener("click", () => {
    if (localPlayer.activePowerup) {
        const name = localPlayer.activePowerup === "MAGNET" ? "Magnet Mata" : "Speed Boost";
        showToast(`${name} aktif · ${Math.ceil(localPlayer.powerupTimer)}s`);
    } else {
        showToast("Kuasa diaktifkan secara automatik apabila anda mengutipnya.");
    }
});

function showPowerupHUD(label) {
    const box = document.getElementById("hud-powerup-container");
    box.classList.remove("hidden");
    box.classList.add("flex");
    document.getElementById("hud-powerup-name").textContent = label;
}


function announceFinish(seconds) {
    state.myProfile.finishedTime = seconds;
    byId("hud-status-text").textContent = "Tamat Perlumbaan!";
    playSound("win");
    showToast("TAHNIAH! Anda melepasi garisan penamat!");
}

function updatePlayerBars() {
    if (isSpectator()) return;
    const progress = Math.round(state.myProfile.progress || 0);
    const text = `${progress}%`;
    if (byId("hud-progress-text").textContent !== text) {
        byId("hud-progress-text").textContent = text;
        byId("hud-progress-bar").style.width = text;
    }
    const stamina = `${Math.round(localPlayer.stamina)}%`;
    const bar = byId("hud-stamina-bar");
    if (bar.style.width !== stamina) bar.style.width = stamina;
}

function syncRemotePlayerMeshes(dt) {
    if (state.screen === "PODIUM") {
        for (const { rig } of remotePlayerRigs.values()) animateCharacterRig(rig, dt, 0, true, 0, "VICTORY");
        return;
    }
    if (state.screen !== "PLAYING") return;
    const time = (roomState?.pausedAt ?? Network.now()) - Math.min(300, 110 + Network.latency() * 0.5);
    for (const id of remotePlayerRigs.keys()) {
        if (!state.players[id]?.connected) removeRemoteRig(id);
    }
    for (const [id, track] of remoteTracks) {
        const player = state.players[id];
        if (!player?.connected || !track.length) continue;
        let from = track[0];
        let to = from;
        for (const sample of track) {
            to = sample;
            if (sample.time >= time) break;
            from = sample;
        }
        const ratio = from === to || Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z) > 6
            ? 1 : THREE.MathUtils.clamp((time - from.time) / (to.time - from.time), 0, 1);
        if (!remotePlayerRigs.has(id)) {
            const rig = createChibiCharacterMesh(player.outfitColor, player.accessory, player.name);
            rig.root.position.set(to.x, to.y, to.z);
            scene.add(rig.root);
            remotePlayerRigs.set(id, { rig });
        }
        const { rig } = remotePlayerRigs.get(id);
        const oldX = rig.root.position.x;
        const oldZ = rig.root.position.z;
        rig.root.position.set(
            THREE.MathUtils.lerp(from.x, to.x, ratio),
            THREE.MathUtils.lerp(from.y, to.y, ratio),
            THREE.MathUtils.lerp(from.z, to.z, ratio)
        );
        const turn = Math.atan2(Math.sin(to.rot - from.rot), Math.cos(to.rot - from.rot));
        rig.root.rotation.y = from.rot + turn * ratio;
        const speed = Math.hypot(rig.root.position.x - oldX, rig.root.position.z - oldZ) / Math.max(dt, 0.001);
        if (!state.isPaused) animateCharacterRig(rig, dt, Math.min(speed, 18), to.anim !== 2, 0, ["IDLE", "RUN", "JUMP"][to.anim]);
    }
}

// Smooth Third-Person & Arena Camera Controller
const camTargetLook = new THREE.Vector3();
const overheadPosition = new THREE.Vector3(0, 34, 18);
let spectatorId = null;
function updateCamera(dt) {
    if (state.screen === "LANDING" || state.screen === "LOBBY") {
        const t = performance.now() * 0.00035;
        camera.position.set(Math.sin(t) * 14, 7.5, Math.cos(t) * 14);
        camera.lookAt(0, 1.8, 0);
        animateCharacterRig(localPlayer.rig, dt, 0, true, 0, "VICTORY");
        return;
    }

    if (state.screen === "PODIUM") {
        const t = performance.now() * 0.0005;
        camera.position.set(Math.sin(t) * 11, 5.5, 9);
        camera.lookAt(0, 2.2, -2);
        animateCharacterRig(localPlayer.rig, dt, 0, true, 0, "VICTORY");
        return;
    }

    // Projector Camera Modes
    if (state.isProjector) {
        if (state.projectorCamMode === "TOP-VIEW") {
            camera.position.lerp(overheadPosition, dt * 4);
            camera.lookAt(0, 0, -25);
            return;
        }
    }

    // Smooth Third-Person Follow Camera with Damping
    if (isSpectator()) {
        const leader = remotePlayerRigs.get(spectatorId);
        if (leader) localPlayer.pos.lerp(leader.rig.root.position, Math.min(1, dt * 9));
    }
    const dist = currentMiniGameId === "COLOUR_PANIC" || currentMiniGameId === "DODGE_MADNESS" ? 13.5 : 10.5;
    const height = currentMiniGameId === "COLOUR_PANIC" || currentMiniGameId === "DODGE_MADNESS" ? 9.5 : 5.2;

    const desiredX = localPlayer.pos.x + Math.sin(input.camYaw) * dist;
    const desiredZ = localPlayer.pos.z + Math.cos(input.camYaw) * dist;
    const desiredY = localPlayer.pos.y + height + (isSpectator() ? 3 : 0);

    const damping = state.settings.reduceMotion ? 12 : 7.5;
    camera.position.x = THREE.MathUtils.lerp(camera.position.x, desiredX, Math.min(1, dt * damping));
    camera.position.y = THREE.MathUtils.lerp(camera.position.y, desiredY, Math.min(1, dt * damping));
    camera.position.z = THREE.MathUtils.lerp(camera.position.z, desiredZ, Math.min(1, dt * damping));

    camTargetLook.set(localPlayer.pos.x, localPlayer.pos.y + 1.5, localPlayer.pos.z - 2.0);
    camera.lookAt(camTargetLook);
}

// Rendering stays independent of network and DOM update cadence.
function mainLoop(now) {
    requestAnimationFrame(mainLoop);
    const frameMs = now - lastFrameTime;
    const frameDt = Math.min(0.05, frameMs / 1000);
    lastFrameTime = now;
    if (document.hidden) {
        accumulator = 0;
        return;
    }

    currentElapsed = roomElapsed();
    accumulator += Math.min(0.1, frameMs / 1000);
    while (accumulator >= FIXED_DT) {
        stepPhysics(FIXED_DT);
        accumulator -= FIXED_DT;
    }
    syncRemotePlayerMeshes(frameDt);
    localPlayer.rig.root.visible = !isSpectator() || ["LANDING", "LOBBY"].includes(state.screen);
    updateCamera(frameDt);
    renderer.render(scene, camera);
    adaptGraphics(now, frameMs);
}

setInterval(() => {
    if (!state.isPractice && !isSpectator() && state.screen === "PLAYING" &&
        !state.isPaused && state.roundTimeLeft > 0 && !document.hidden) {
        Network.sendPose(roomState.roundId, localPlayer, localPlayer.animState !== "IDLE");
    }
}, 20);

setInterval(() => {
    if (document.hidden) return;
    updateRoundClock();
    if (state.screen !== "PLAYING") return;
    updatePlayerBars();
    if (state.isPractice || lastRankVersion !== liveVersion) {
        lastRankVersion = liveVersion;
        updateLiveLeaderboardUI();
        if (isSpectator()) {
            const connected = Object.values(state.players).filter(player => player.connected);
            spectatorId = connected.sort((a, b) => roundRanking(currentMiniGameId, a, b))[0]?.id;
        }
    }
    if (panicVisual && currentMiniGameId === "COLOUR_PANIC") {
        byId("colour-panic-bar").style.width = `${Math.round(panicVisual.fraction * 100)}%`;
    }
}, 125);

window.addEventListener("resize", () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight, false);
});

window.addEventListener("load", () => {
    buildLandingShowcaseArena();
    const room = new URLSearchParams(window.location.search).get("room")?.trim().toUpperCase();
    if (room) openJoinModal();
    Network.start(room);
    requestAnimationFrame(mainLoop);
});
