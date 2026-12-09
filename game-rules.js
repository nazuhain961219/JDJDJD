(function (factory) {
    if (typeof module === "object" && module.exports) module.exports = factory();
    else globalThis.GameRules = factory();
})(function () {
    "use strict";
    const MINI_GAMES = [
        {
            id: "OBSTACLE_RUSH",
            title: "OBSTACLE RUSH",
            duration: 120,
            award: "Obstacle Master",
            desc: "Perlumbaan berhalangan 3D! Elakkan tukul berputar, bola gergasi, lantai licin dan dinding bergerak untuk melepasi garisan penamat."
        },
        {
            id: "COLOUR_PANIC",
            title: "COLOUR PANIC",
            duration: 90,
            award: "Colour Champion",
            desc: "Bergerak pantas ke platform warna dan simbol yang diumumkan sebelum jubin lain hilang!"
        },
        {
            id: "COIN_FRENZY",
            title: "COIN FRENZY",
            duration: 90,
            award: "Coin Master",
            desc: "Kumpul JD Points, Golden JD, Kristal JD dan Mystery Box serta aktifkan kuasa Magnet dan Speed Boost."
        },
        {
            id: "DODGE_MADNESS",
            title: "DODGE MADNESS",
            duration: 90,
            award: "Dodge Master",
            desc: "Bertahan dalam arena sambil mengelak pancaran laser maya berputar dan bola gergasi."
        },
        {
            id: "SKY_JUMP",
            title: "SKY JUMP",
            duration: 120,
            award: "Sky Jump Champion",
            desc: "Lompat merentasi platform terapung, platform bergerak dan jump pad untuk mencapai puncak tertinggi."
        },
        {
            id: "MINI_TRAIL",
            title: "MINI TRAIL CHALLENGE",
            duration: 180,
            award: "Trail Champion",
            desc: "Larian denai hutan tropika Malaysia! Urus stamina anda dan ambil Energy Gel di sepanjang laluan."
        }
    ];

    const PANIC_COLORS = [
        { name: "BIRU", symbol: "●", hex: 0x2563EB, css: "#60A5FA" },
        { name: "KUNING", symbol: "★", hex: 0xFDE900, css: "#FDE900" },
        { name: "MERAH", symbol: "▲", hex: 0xEF4444, css: "#F87171" },
        { name: "HIJAU", symbol: "■", hex: 0x10B981, css: "#34D399" },
        { name: "UNGU", symbol: "◆", hex: 0x8B5CF6, css: "#A78BFA" },
        { name: "JINGGA", symbol: "✚", hex: 0xFF7849, css: "#FB923C" }
    ];

    function buildArena(mgId, {
        addPlatform, spawnSpinningHammer, spawnRollingBall, spawnMovingWall,
        spawnCheckpoint, spawnFinishArch, spawnTreeProps, spawnCollectibleItem,
        decorateTile, decorateRiver, spawnLaser
    }) {
        let finishLineZ = null;

        if (mgId === "OBSTACLE_RUSH") {
            // Start Platform
            addPlatform(0, 0, 6, 18, 2, 16, 0x2F2F82);
            // Section 1: Spinning Hammers & Giant Balls
            addPlatform(0, 0, -18, 16, 2, 32, 0x1E293B);
            spawnSpinningHammer(0, 0.2, -16, 6.5, 2.2);
            spawnRollingBall(-5, 1.5, -24, 1.4, 7);
            spawnRollingBall(5, 1.5, -28, 1.4, -7);

            // Checkpoint 1
            addPlatform(0, 0, -40, 18, 2, 12, 0x10B981);
            spawnCheckpoint(0, 0.1, -40, 1);

            // Section 2: Moving Bridges, Narrow Path & Ice Floor
            addPlatform(-3.5, 0, -54, 5, 1.5, 14, 0x00D4FF, { type: "MOVING", moveAxis: "x", moveRange: 4, moveSpeed: 1.8 });
            addPlatform(3.5, 0, -70, 5, 1.5, 14, 0x8B5CF6, { type: "MOVING", moveAxis: "x", moveRange: 4, moveSpeed: -1.8 });
            addPlatform(0, 0, -88, 14, 2, 20, 0xBAE6FD, { ice: true }); // Lantai licin
            spawnMovingWall(0, 1.5, -88, 5, 3, 1.5, 4.5, 2.5);

            // Checkpoint 2
            addPlatform(0, 0, -104, 18, 2, 12, 0x10B981);
            spawnCheckpoint(0, 0.1, -104, 2);

            // Section 3: Speed Boost & Final Dash
            addPlatform(0, 0, -122, 14, 2, 22, 0xFDE900, { boost: true });
            spawnSpinningHammer(0, 0.2, -124, 6, -2.8);

            // Finish Line
            finishLineZ = -140;
            addPlatform(0, 0, -142, 20, 2, 14, 0xFDE900);
            spawnFinishArch(0, 0, -140);

        } else if (mgId === "COLOUR_PANIC") {
            // 6x6 Grid of 6 Distinct Colours + Symbols
            const tileSize = 4.6;
            const gap = 0.25;
            const offset = ((6 - 1) * (tileSize + gap)) / 2;

            for (let r = 0; r < 6; r++) {
                for (let c = 0; c < 6; c++) {
                    const colorIdx = (r * 2 + c) % PANIC_COLORS.length;
                    const pc = PANIC_COLORS[colorIdx];
                    const px = c * (tileSize + gap) - offset;
                    const pz = r * (tileSize + gap) - offset;
                    const plat = addPlatform(px, 0, pz, tileSize, 1.5, tileSize, pc.hex, { colorIdx });

                    decorateTile(plat, pc, px, pz);
                }
            }

        } else if (mgId === "COIN_FRENZY") {
            // Circular / Octagonal Corporate Arena with ramps & collectibles
            addPlatform(0, 0, 0, 36, 2, 36, 0x2F2F82);
            addPlatform(0, 1.2, 0, 10, 1.2, 10, 0x00D4FF); // Center elevated platform
            addPlatform(-11, 0.8, -11, 7, 0.8, 7, 0x8B5CF6);
            addPlatform(11, 0.8, 11, 7, 0.8, 7, 0x8B5CF6);

            // Spawn JD Points, Golden JD Points, Kristal JD, Mystery Boxes & Powerups
            for (let i = 0; i < 24; i++) {
                const angle = (i / 24) * Math.PI * 2;
                const rad = 5 + (i % 3) * 4.5;
                const cx = Math.cos(angle) * rad;
                const cz = Math.sin(angle) * rad;
                const type = i % 8 === 0 ? "MYSTERY" : i % 5 === 0 ? "CRYSTAL" : i % 3 === 0 ? "GOLDEN" : "COIN";
                spawnCollectibleItem(cx, 1.2, cz, type);
            }
            spawnCollectibleItem(0, 2.4, 0, "CRYSTAL");
            spawnCollectibleItem(-11, 2.0, -11, "POWER_MAGNET");
            spawnCollectibleItem(11, 2.0, 11, "POWER_SPEED");

        } else if (mgId === "DODGE_MADNESS") {
            // Shrinking Arena with Sweeping Laser, Giant Balls & Falling Blocks
            addPlatform(0, 0, 0, 28, 2, 28, 0x1E293B);
            addPlatform(0, 0.05, 0, 18, 0.1, 18, 0x2F2F82);

            spawnLaser();

            spawnRollingBall(-8, 1.5, -8, 1.5, 6);
            spawnRollingBall(8, 1.5, 8, 1.5, -6);

        } else if (mgId === "SKY_JUMP") {
            // Vertical Floating Island Ascent
            addPlatform(0, 0, 6, 14, 2, 14, 0x2F2F82);
            const steps = [
                { x: 0, y: 1.5, z: -6, w: 6, d: 6, c: 0x00D4FF },
                { x: -4, y: 3.2, z: -15, w: 5.5, d: 5.5, c: 0x8B5CF6 },
                { x: 4, y: 5.0, z: -24, w: 5.5, d: 5.5, c: 0x00D4FF, moveAxis: "x", moveRange: 3.5, moveSpeed: 1.6 },
                { x: 0, y: 6.5, z: -34, w: 8, d: 8, c: 0x10B981, cp: 1 },
                // Jump Pad Launch
                { x: 0, y: 6.7, z: -36, w: 3.5, d: 3.5, c: 0xFDE900, jumpPad: true },
                { x: 0, y: 13.0, z: -50, w: 7, d: 7, c: 0xFF7849 },
                { x: -4.5, y: 15.0, z: -61, w: 5, d: 5, c: 0x8B5CF6, moveAxis: "y", moveRange: 1.8, moveSpeed: 1.8 },
                { x: 4.5, y: 17.0, z: -72, w: 5, d: 5, c: 0x00D4FF },
                { x: 0, y: 19.0, z: -84, w: 10, d: 10, c: 0x10B981, cp: 2 },
                { x: 0, y: 21.0, z: -98, w: 6, d: 8, c: 0xFDE900, boost: true },
                { x: 0, y: 23.0, z: -115, w: 16, d: 14, c: 0xFDE900, finish: true }
            ];
            steps.forEach(s => {
                addPlatform(s.x, s.y, s.z, s.w, 1.5, s.d, s.c, {
                    type: s.moveAxis ? "MOVING" : "STATIC",
                    moveAxis: s.moveAxis,
                    moveRange: s.moveRange,
                    moveSpeed: s.moveSpeed,
                    jumpPad: s.jumpPad,
                    boost: s.boost
                });
                if (s.cp) spawnCheckpoint(s.x, s.y + 0.1, s.z, s.cp);
                if (s.finish) {
                    finishLineZ = s.z;
                    spawnFinishArch(s.x, s.y, s.z);
                }
            });

        } else if (mgId === "MINI_TRAIL") {
            // Malaysian Tropical Rainforest & Mountain Trail (Tanah Merah, Bukit, Jambatan Kayu, Puncak)
            addPlatform(0, 0, 6, 16, 2, 16, 0x15803D);
            // Tanah Merah Trail Segment 1
            addPlatform(0, 0.5, -20, 12, 2, 36, 0xB45309);
            spawnTreeProps(-7, 0.5, -15);
            spawnTreeProps(7, 0.5, -28);
            spawnCollectibleItem(0, 1.6, -22, "ENERGY_GEL");

            // Checkpoint 1 + Wooden Bridge over River
            addPlatform(0, 0.5, -44, 14, 2, 10, 0x10B981);
            spawnCheckpoint(0, 0.6, -44, 1);

            // River below & Wooden Bridge
            decorateRiver();
            addPlatform(0, 0.8, -58, 6.5, 0.8, 18, 0x78350F); // Jambatan kayu

            // Uphill Mountain Climb + Fallen Logs
            addPlatform(0, 2.2, -78, 12, 3, 22, 0x92400E);
            spawnMovingWall(0, 3.0, -76, 8, 1.1, 1.1, 0, 0); // Pokok tumbang (Jump over)
            spawnCollectibleItem(-3, 3.3, -82, "ENERGY_GEL");

            // Checkpoint 2
            addPlatform(0, 3.5, -96, 14, 3, 10, 0x10B981);
            spawnCheckpoint(0, 3.6, -96, 2);

            // Mountain Peak Ascent
            addPlatform(0, 5.5, -118, 11, 4, 32, 0xB45309);
            spawnCollectibleItem(2, 6.6, -115, "ENERGY_GEL");

            // Checkpoint 3 & Summit Finish
            addPlatform(0, 7.0, -140, 14, 4, 10, 0x10B981);
            spawnCheckpoint(0, 7.1, -140, 3);

            finishLineZ = -156;
            addPlatform(0, 8.0, -158, 18, 5, 14, 0xFDE900);
            spawnFinishArch(0, 8.0, -156);
        }
        return finishLineZ;
    }
    const raceGames = new Set(["OBSTACLE_RUSH", "SKY_JUMP", "MINI_TRAIL"]);
    const isRaceGame = id => raceGames.has(id);
    const points = {
        COIN: 10, GOLDEN: 50, CRYSTAL: 100, MYSTERY: 150,
        POWER_MAGNET: 25, POWER_SPEED: 25, ENERGY_GEL: 30
    };

    function arenaRules(id) {
        const arena = { platforms: [], checkpoints: [], items: [], hazards: [], finish: null };
        const noop = () => {};
        buildArena(id, {
            addPlatform(x, y, z, w, h, d, color, options) {
                const platform = { x, y, z, w, d, top: y + h / 2, ...options };
                arena.platforms.push(platform);
                return platform;
            },
            spawnCheckpoint(x, y, z, index) { arena.checkpoints.push({ x, y, z, index }); },
            spawnFinishArch(x, y, z) { arena.finish = { x, y, z }; },
            spawnCollectibleItem(x, y, z, type) { arena.items.push({ x, y, z, type }); },
            spawnRollingBall(x, y, z, radius, speed) {
                arena.hazards.push({ x, y, z, radius, speed, type: "BALL" });
            },
            spawnLaser() { arena.hazards.push({ speed: 1.15, length: 13, type: "LASER_SWEEP" }); },
            spawnTreeProps: noop, spawnMovingWall: noop, spawnSpinningHammer: noop,
            decorateTile: noop, decorateRiver: noop
        });
        return arena;
    }

    function panicState(seed, elapsed, difficulty) {
        const scale = difficulty === "HARD" ? 1.35 : difficulty === "EASY" ? 0.8 : 1;
        const time = Math.max(0, elapsed) * scale;
        const cycle = Math.floor(Math.max(0, time - 0.2) / 6.6);
        const offset = time - cycle * 6.6 - (cycle > 0 ? 0.2 : 0);
        const announce = cycle === 0 ? 4.2 : 4;
        let key = (seed + Math.imul(cycle, 0x9e3779b9)) >>> 0;
        key = Math.imul(key ^ (key >>> 16), 0x21f0aaad);
        key = Math.imul(key ^ (key >>> 15), 0x735a2d97);
        return {
            cycle,
            target: ((key ^ (key >>> 15)) >>> 0) % PANIC_COLORS.length,
            dropping: offset >= announce,
            fraction: Math.max(0, 1 - offset / announce)
        };
    }

    // Position and spin of the original rolling hazard from the shared round clock.
    function ballOffset(elapsed, speed) {
        const travel = (elapsed * Math.abs(speed) + 7.5) % 30;
        return (7.5 - Math.abs(travel - 15)) * Math.sign(speed);
    }

    function roundRanking(game, a, b) {
        if (!isRaceGame(game)) return (b.roundScore || 0) - (a.roundScore || 0);
        if (a.finishedTime != null) return b.finishedTime != null ? a.finishedTime - b.finishedTime : -1;
        if (b.finishedTime != null) return 1;
        return (b.progress || 0) - (a.progress || 0);
    }

    return { MINI_GAMES, PANIC_COLORS, buildArena, arenaRules, isRaceGame, roundRanking, panicState, ballOffset, points };
});
