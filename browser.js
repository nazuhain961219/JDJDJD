"use strict";

const assert = require("node:assert/strict");
const { once } = require("node:events");
const { accessSync, constants } = require("node:fs");
const { chromium, devices } = require("playwright");
const { createGameServer } = require("../server");
const { MINI_GAMES } = require("../public/js/game-rules");

const timeout = 18_000;
function systemChromium() {
    if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
    try {
        accessSync("/usr/bin/chromium", constants.X_OK);
        return "/usr/bin/chromium";
    } catch {
        return undefined;
    }
}

function watchPage(context, errors) {
    return context.newPage().then(page => {
        page.on("pageerror", error => errors.push(error.message));
        page.on("response", response => {
            if (response.status() >= 400) errors.push(`${response.status()} ${new URL(response.url()).pathname}`);
        });
        page.on("console", message => {
            if (message.type() === "error" && !/net::ERR_INTERNET_DISCONNECTED|net::ERR_NETWORK_CHANGED/.test(message.text())) {
                errors.push(message.text());
            }
        });
        return page;
    });
}

const visible = (page, selector) => page.locator(selector).waitFor({ state: "visible", timeout });
const contains = (page, selector, text) => page.waitForFunction(
    ([selector, text]) => document.querySelector(selector)?.textContent.includes(text), [selector, text], { timeout }
);

// The CI browser uses CPU-based WebGL. Cap test drawing work while keeping game input and networking live.
async function limitSoftwareDraws(page) {
    await page.addStyleTag({ content: "* { backdrop-filter: none !important; animation: none !important; transition: none !important }" });
    await page.evaluate(() => {
        setGraphicsQuality("LOW");
        renderer.setPixelRatio(0.45);
        const draw = renderer.render.bind(renderer);
        let lastDraw = 0;
        renderer.render = (...args) => {
            const now = performance.now();
            if (now - lastDraw < 90) return;
            lastDraw = now;
            draw(...args);
        };
    });
}

async function selectLow(page) {
    await page.locator('button[onclick="openModal(\'modal-settings\')"]:visible').first().click();
    await page.locator('.gfx-btn[data-q="LOW"]').click();
    await page.locator('#modal-settings button[onclick="closeModal(\'modal-settings\')"]').last().click();
    await limitSoftwareDraws(page);
}

async function join(page, url, name) {
    await page.goto(url);
    await limitSoftwareDraws(page);
    await page.locator("#input-player-name").fill(name);
    const observedToasts = [];
    await page.exposeFunction("observeJoinToast", value => observedToasts.push(value));
    await page.evaluate(() => new MutationObserver(() => {
        const value = document.getElementById("toast-container").textContent;
        if (value) window.observeJoinToast(value);
    }).observe(document.getElementById("toast-container"), { childList: true }));
    await page.getByRole("button", { name: "MASUK BILIK" }).click();
    try {
        await visible(page, "#view-lobby");
    } catch (error) {
        const debug = await page.evaluate(() => ({
            screen: state.screen, room: document.getElementById("input-room-code").value,
            name: document.getElementById("input-player-name").value,
            network: document.getElementById("net-status-label").textContent,
            toast: document.getElementById("toast-container").textContent
        }));
        console.error("Keadaan selepas klik masuk:", debug, observedToasts);
        throw error;
    }
}

async function position(page) {
    return page.evaluate(() => localPlayer.pos.toArray());
}

async function moveKey(page, key) {
    const start = await position(page);
    await page.keyboard.down(key);
    try {
        await page.waitForFunction(origin => Math.hypot(localPlayer.pos.x - origin[0], localPlayer.pos.z - origin[2]) > 2,
            start, { timeout });
    } finally {
        await page.keyboard.up(key);
    }
}

async function moveTouch(page, context) {
    const box = await page.locator("#joystick-zone").boundingBox();
    assert.ok(box);
    const x = Math.round(box.x + box.width / 2);
    const y = Math.round(box.y + box.height / 2);
    const cdp = await context.newCDPSession(page);
    const start = await position(page);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y - 38 }] });
    try {
        await page.waitForFunction(z => localPlayer.pos.z < z - 1, start[2], { timeout });
    } finally {
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        await cdp.detach();
    }
}

async function play() {
    const errors = [];
    const game = createGameServer({ summaryMs: 25_000 });
    game.server.listen(0, "127.0.0.1");
    await once(game.server, "listening");
    const url = `http://127.0.0.1:${game.server.address().port}/`;
    let browser;
    try {
        browser = await chromium.launch({
            headless: true, executablePath: systemChromium(),
            args: ["--no-sandbox", "--enable-webgl", "--use-gl=angle", "--use-angle=swiftshader",
                "--enable-unsafe-swiftshader", "--mute-audio", "--disable-background-timer-throttling", "--disable-renderer-backgrounding"]
        });
        const [hostContext, desktopContext, mobileContext] = await Promise.all([
            browser.newContext({ viewport: { width: 860, height: 660 }, deviceScaleFactor: 1 }),
            browser.newContext({ viewport: { width: 740, height: 580 }, deviceScaleFactor: 1 }),
            browser.newContext({ ...devices["Pixel 7"], deviceScaleFactor: 1 })
        ]);
        const [host, desktop, mobile] = await Promise.all([
            watchPage(hostContext, errors), watchPage(desktopContext, errors), watchPage(mobileContext, errors)
        ]);
        await host.goto(url);
        await selectLow(host);
        await host.locator('button[onclick="createHostRoom()"]').click();
        await visible(host, "#view-lobby");
        const invite = await host.locator("#lobby-join-link").getAttribute("href");
        const code = (await host.locator("#lobby-room-code").textContent()).trim();
        assert.equal(invite, `${url}?room=${code}`);
        await host.waitForFunction(() => document.querySelector("#lobby-qrcode img")?.naturalWidth > 0);
        await join(desktop, invite, "Nur & Aina");
        await join(mobile, invite, "Hakim");
        await contains(host, "#lobby-players-grid", "Nur & Aina");
        await contains(host, "#lobby-players-grid", "Hakim");
        await contains(host, "#lobby-player-counter", "2/18");
        await contains(host, "#lobby-players-grid", "ms");
        await mobile.locator("#btn-toggle-ready").click();
        await contains(host, "#lobby-ready-summary", "1 / 2");
        console.log("LULUS lobi desktop dan telefon, QR, latensi dan butang Sedia.");
        await host.locator("#select-duration-scale").selectOption("0.5");
        await host.waitForFunction(() => state.durationScale === 0.5);
        await host.locator("#btn-start-tournament").click();
        console.log("Hos menghantar arahan mula.");

        for (const [index, miniGame] of MINI_GAMES.entries()) {
            await Promise.all([host, desktop, mobile].map(page => visible(page, "#view-countdown")));
            const deadlines = await Promise.all([host, desktop, mobile].map(page => page.evaluate(() => roomState.startAt)));
            assert.equal(new Set(deadlines).size, 1);
            await Promise.all([host, desktop, mobile].map(page => contains(page, "#hud-minigame-name", miniGame.title)));
            await Promise.all([host, desktop, mobile].map(page => visible(page, "#view-hud")));
            const world = await desktop.evaluate(() => ({
                round: currentMiniGameId, platforms: arenaPlatforms.length, hazards: arenaHazards.length,
                items: arenaCollectibles.length, checkpoints: arenaCheckpoints.length,
                rendered: renderer.info.render.calls
            }));
            assert.equal(world.round, miniGame.id);
            assert.ok(world.platforms > 0 && world.rendered > 0);
            console.log(`Semak arena ${miniGame.title}`);

            if (index === 0) {
                assert.ok(world.hazards > 0 && world.checkpoints === 2);
                await Promise.all([moveKey(desktop, "KeyW"), moveTouch(mobile, mobileContext)]);
                console.log("Input papan kekunci dan sentuh diterima.");
                await contains(host, "#hud-leaderboard-list", "Nur & Aina");
                await host.waitForFunction(() => Object.values(state.players).some(player => player.progress >= 1));
                await desktop.waitForFunction(() => remotePlayerRigs.size === 1);
                const id = await mobile.evaluate(() => clientId);
                await mobileContext.setOffline(true);
                await mobile.evaluate(() => window.dispatchEvent(new Event("offline")));
                await contains(host, "#hud-leaderboard-list", "Hakim");
                await host.waitForFunction(id => state.players[id]?.connected === false, id, { timeout: 24_000 });
                await mobileContext.setOffline(false);
                await mobile.evaluate(() => window.dispatchEvent(new Event("online")));
                await host.waitForFunction(id => state.players[id]?.connected === true, id);
                assert.equal(await mobile.evaluate(() => clientId), id);
                await mobile.reload({ waitUntil: "load" });
                await visible(mobile, "#view-hud");
                assert.equal(await mobile.evaluate(() => clientId), id);
                await selectLow(mobile);
                console.log("Identiti yang sama dipulihkan selepas luar talian dan muat semula.");
            } else if (miniGame.id === "COLOUR_PANIC") {
                assert.equal(world.platforms, 36);
                const seeds = await Promise.all([desktop, mobile].map(page => page.evaluate(() => roomState.seed)));
                assert.equal(seeds[0], seeds[1]);
                await Promise.all([desktop, mobile].map(page => page.waitForFunction(() => {
                    if (!panicVisual?.dropping) return false;
                    const target = PANIC_COLORS[panicVisual.target];
                    const active = arenaPlatforms.filter(tile => tile.active);
                    return active.length === 6 && active.every(tile => tile.colorIdx === panicVisual.target) &&
                        document.getElementById("colour-panic-target").textContent === `${target.name} ${target.symbol}`;
                }, null, { timeout })));
            } else if (miniGame.id === "COIN_FRENZY") {
                assert.equal(world.items, 27);
                await desktop.waitForFunction(() => Number(document.getElementById("hud-round-score").textContent) > 0, null, { timeout });
                await host.waitForFunction(() => Object.values(state.players).some(p => p.roundScore > 0), null, { timeout });
            } else if (miniGame.id === "DODGE_MADNESS") {
                assert.equal(world.hazards, 3);
                await desktop.waitForFunction(() => state.myProfile.roundScore >= 15, null, { timeout });
            } else if (miniGame.id === "SKY_JUMP") {
                await desktop.waitForFunction(() => localPlayer.isGrounded, null, { timeout });
                const ground = await position(desktop);
                await desktop.keyboard.press("Space");
                await desktop.waitForFunction(height => localPlayer.pos.y > height + 0.75, ground[1], { timeout });
                assert.equal(world.checkpoints, 2);
            } else if (miniGame.id === "MINI_TRAIL") {
                assert.equal(world.checkpoints, 3);
                assert.equal(world.items, 3);
                await desktop.keyboard.down("ShiftLeft");
                await desktop.keyboard.down("KeyW");
                try {
                    await desktop.waitForFunction(() => localPlayer.stamina < 99, null, { timeout });
                } finally {
                    await desktop.keyboard.up("KeyW");
                    await desktop.keyboard.up("ShiftLeft");
                }
            }

            await host.getByTitle("Kawalan Hos").click();
            await host.locator('button[onclick="hostEndRound()"]').click();
            await Promise.all([host, desktop, mobile].map(page => visible(page, "#view-round-summary")));
            await contains(host, "#rs-standings-list", "Nur & Aina");
            await host.locator("#btn-next-round-now").click();
            console.log(`LULUS ${miniGame.title} · 3 penyemak imbas · WebGL dan keputusan pusingan`);
        }

        await Promise.all([host, desktop, mobile].map(page => visible(page, "#view-podium")));
        await contains(host, "#podium-full-table", "Hakim");
        await contains(host, "#podium-awards-grid", "Trail Champion");
        assert.deepEqual(errors, []);
        console.log("LULUS lobi, QR/rute jemputan, papan kekunci, sentuh, sambung semula, ranking dan podium.");
    } finally {
        if (errors.length) console.error("Ralat Chromium:", errors);
        await browser?.close();
        await game.close();
    }
}
play().catch(error => { console.error(error); process.exitCode = 1; });
