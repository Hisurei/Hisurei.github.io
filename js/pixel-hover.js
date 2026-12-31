// @ts-check
/**
 * Pixel shimmer + click-wave effect for `.clear-glass` cards.
 *
 * - One transparent <canvas class="pixel-canvas"> per card, inserted before the
 *   existing content and clipped by the card's `overflow: hidden`.
 * - A single global requestAnimationFrame loop drives every active card and
 *   stops itself as soon as nothing is left to animate.
 * - Hover: independent per-cell state machine
 *   `idle -> fadeIn -> hold -> fadeOut -> idle`. Random batches of idle cells
 *   ignite every 70–160 ms inside a compact circle around the cursor. Both
 *   ignition probability and pixel alpha are multiplied by
 *   `1 - smoothstep(0, 1, dist / radius)`, so the circle has a soft pixelated
 *   edge and the centre stays noticeably denser than the rim.
 * - Proximity: the cursor is tracked globally on `document`; cards within
 *   90 px of the cursor (even without direct hover) show a dimmer version of
 *   the same shimmer on their nearest edge.
 * - Press: a global `pointerdown` listener (plus Enter/Space on a focused
 *   card) launches pixel rings from the real screen click point in every
 *   card's local coordinate space. Rings are not limited by the hover circle
 *   and expand to the farthest corner of each affected card.
 *
 * No dependencies, no network requests. Always animates, independent of
 * OS/browser `prefers-reduced-motion` settings.
 */
(function initPixelGlass() {
    /** @type {NodeListOf<HTMLElement>} */
    const cardNodes = document.querySelectorAll('.clear-glass');
    if (!cardNodes.length) return;

    // ---------------------------------------------------------------------
    // Tunables (CSS pixels and milliseconds)
    // ---------------------------------------------------------------------
    const COARSE_POINTER =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(pointer: coarse)').matches;
    const DESKTOP_PIXEL_SIZE = 7;
    const TOUCH_PIXEL_SIZE = 4; // ~40% smaller than desktop
    const PIXEL_GAP = 0;
    let activePixelSize = COARSE_POINTER ? TOUCH_PIXEL_SIZE : DESKTOP_PIXEL_SIZE;

    // Touch presses only fire the wave after a clean tap (no scroll/swipe).
    const TAP_MOVE_TOLERANCE = 9;

    // Hover / proximity circles
    const HOVER_RADIUS = 80;
    const PROXIMITY_RADIUS = 94;
    const PROXIMITY_DISTANCE = 90;
    const PROXIMITY_PRESENCE = 0.72;
    const PRESENCE_EASE_MS = 60;

    // Per-cell flicker state machine
    const SPAWN_MIN_MS = 70;
    const SPAWN_MAX_MS = 160;
    const IGNITE_RATE = 0.15; // ~45 % lit cells at the circle centre on hover
    const FADE_IN_MIN_MS = 90;
    const FADE_IN_MAX_MS = 170;
    const HOLD_MIN_MS = 180;
    const HOLD_MAX_MS = 480;
    const FADE_OUT_MIN_MS = 260;
    const FADE_OUT_MAX_MS = 520;
    const HOVER_ALPHA_MIN = 0.22;
    const HOVER_ALPHA_MAX = 0.62;

    // Press wave
    const WAVE_REACH = 300;
    const WAVE_MIN_MS = 580;
    const WAVE_MAX_MS = 740;
    const WAVE_RING_WIDTH = 22;
    const WAVE_RING_HALF = WAVE_RING_WIDTH * 0.5;
    const WAVE_CREST_ALPHA = 0.72;
    const WAVE_TRAIL_LENGTH = 84;
    const WAVE_TRAIL_ALPHA = 0.36;
    const WAVE_TRAIL_FADE_MS = 240;
    const MAX_WAVES_PER_CARD = 6;

    const TAU = Math.PI * 2;
    /** Soft white with restrained cold accents from the site palette. */
    const PALETTE = [
        [255, 255, 255], // soft white
        [195, 232, 255], // #c3e8ff
        [156, 202, 255]  // #9ccaff
    ];
    const PALETTE_CSS = ['#ffffff', '#c3e8ff', '#9ccaff'];

    // ---------------------------------------------------------------------
    // Small math helpers
    // ---------------------------------------------------------------------
    /**
     * @param {number} value
     * @returns {number}
     */
    function clamp01(value) {
        return value < 0 ? 0 : value > 1 ? 1 : value;
    }

    /**
     * Classic smoothstep clamped to [0, 1].
     * @param {number} value
     * @returns {number}
     */
    function smoothstep01(value) {
        const t = clamp01(value);
        return t * t * (3 - 2 * t);
    }

    /**
     * @param {number} min
     * @param {number} max
     * @returns {number}
     */
    function rand(min, max) {
        return min + Math.random() * (max - min);
    }

    /**
     * @param {number} value
     * @returns {number}
     */
    function fract(value) {
        return value - Math.floor(value);
    }

    /**
     * Backing-store scale, capped at 2 so the pixel size stays crisp without
     * exploding the grid on very high-density displays.
     * @returns {number}
     */
    function currentDpr() {
        return Math.max(1, Math.min(window.devicePixelRatio || 1, 2));
    }

    /**
     * @param {number} a
     * @param {number} b
     * @param {number} t
     * @returns {[number, number, number]}
     */
    function mixRgb(a, b, t) {
        const k = clamp01(t);
        return [
            Math.round(a[0] + (b[0] - a[0]) * k),
            Math.round(a[1] + (b[1] - a[1]) * k),
            Math.round(a[2] + (b[2] - a[2]) * k)
        ];
    }

    // ---------------------------------------------------------------------
    // Typedefs
    // ---------------------------------------------------------------------
    /**
     * @typedef {Object} Cell
     * @property {number} col
     * @property {number} row
     * @property {number} cx - cell centre in CSS px
     * @property {number} cy
     * @property {number} phase - 0 idle, 1 fadeIn, 2 hold, 3 fadeOut
     * @property {number} alpha - current state-machine alpha (0..targetAlpha)
     * @property {number} targetAlpha
     * @property {number} colorIndex - index in PALETTE
     * @property {number} timer - remaining ms of the current phase
     * @property {number} fadeInMs
     * @property {number} holdMs
     * @property {number} fadeOutMs
     * @property {number} noise - stable per-cell random 0..1
     * @property {number} sparkPhase - stable per-cell random phase
     */

    /**
     * @typedef {Object} Wave
     * @property {number} start - performance.now() timestamp
     * @property {number} duration - front travel time in ms
     * @property {number} maxR - farthest-corner radius of this card from the local click point
     * @property {Float32Array} dists - per-cell distance to the local click point
     * @property {number} seed - per-wave random seed for trail raggedness
     */

    /**
     * @typedef {Object} CardState
     * @property {HTMLElement} card
     * @property {HTMLCanvasElement} canvas
     * @property {CanvasRenderingContext2D} ctx
     * @property {boolean} hasSize
     * @property {number} cssW
     * @property {number} cssH
     * @property {number} dpr
     * @property {number} pixelSize
     * @property {number} cols
     * @property {number} rows
     * @property {Int32Array} x0s - device-pixel columns
     * @property {Int32Array} x1s
     * @property {Int32Array} y0s - device-pixel rows
     * @property {Int32Array} y1s
     * @property {Cell[]} cells
     * @property {number} presence - eased influence 0..1 (1 direct hover, 0.72 proximity)
     * @property {number} targetPresence
     * @property {number} localX - cursor in card canvas coordinates
     * @property {number} localY
     * @property {number} radius - current hover circle radius
     * @property {number} nextSpawnAt
     * @property {Wave[]} waves
     * @property {boolean} drawn
     */

    // ---------------------------------------------------------------------
    // Global state
    // ---------------------------------------------------------------------
    const pointer = { x: 0, y: 0, inside: false };

    /** @type {CardState[]} */
    const states = [];
    /** @type {Map<HTMLElement, CardState>} */
    const stateByCard = new Map();

    let running = false;
    let rafId = 0;
    let lastFrame = 0;

    // ---------------------------------------------------------------------
    // Card setup
    // ---------------------------------------------------------------------
    for (const card of Array.from(cardNodes)) {
        const canvas = document.createElement('canvas');
        canvas.className = 'pixel-canvas';
        canvas.setAttribute('aria-hidden', 'true');
        card.insertBefore(canvas, card.firstChild);

        const ctx = canvas.getContext('2d');
        if (!ctx) {
            canvas.remove();
            continue;
        }

        /** @type {CardState} */
        const state = {
            card,
            canvas,
            ctx,
            hasSize: false,
            cssW: 0,
            cssH: 0,
            dpr: 1,
            pixelSize: activePixelSize,
            cols: 0,
            rows: 0,
            x0s: new Int32Array(0),
            x1s: new Int32Array(0),
            y0s: new Int32Array(0),
            y1s: new Int32Array(0),
            cells: [],
            presence: 0,
            targetPresence: 0,
            localX: -9999,
            localY: -9999,
            radius: HOVER_RADIUS,
            nextSpawnAt: 0,
            waves: [],
            drawn: false
        };

        states.push(state);
        stateByCard.set(card, state);
    }

    if (!states.length) return;

    /**
     * Rebuilds the canvas backing store and pixel grid when the card size or
     * devicePixelRatio changes. Works in device pixels so every square stays
     * perfectly sharp regardless of the current DPR.
     * @param {CardState} state
     */
    function syncCardSize(state) {
        const cssW = state.card.clientWidth;
        const cssH = state.card.clientHeight;
        if (cssW < 4 || cssH < 4) {
            state.hasSize = false;
            return;
        }

        const dpr = currentDpr();
        const pixelSize = activePixelSize;
        const pixelStride = pixelSize + PIXEL_GAP;
        const bw = Math.max(1, Math.round(cssW * dpr));
        const bh = Math.max(1, Math.round(cssH * dpr));

        if (
            state.hasSize &&
            state.cssW === cssW &&
            state.cssH === cssH &&
            state.dpr === dpr &&
            state.pixelSize === pixelSize &&
            state.canvas.width === bw &&
            state.canvas.height === bh
        ) {
            return;
        }

        state.hasSize = true;
        state.cssW = cssW;
        state.cssH = cssH;
        state.dpr = dpr;
        state.pixelSize = pixelSize;
        state.canvas.width = bw;
        state.canvas.height = bh;

        const cols = Math.max(1, Math.ceil(cssW / pixelStride));
        const rows = Math.max(1, Math.ceil(cssH / pixelStride));
        state.cols = cols;
        state.rows = rows;

        const x0s = new Int32Array(cols);
        const x1s = new Int32Array(cols);
        const y0s = new Int32Array(rows);
        const y1s = new Int32Array(rows);

        for (let c = 0; c < cols; c++) {
            x0s[c] = Math.min(bw, Math.round(c * pixelStride * dpr));
            x1s[c] = Math.min(bw, Math.round((c * pixelStride + pixelSize) * dpr));
        }
        for (let r = 0; r < rows; r++) {
            y0s[r] = Math.min(bh, Math.round(r * pixelStride * dpr));
            y1s[r] = Math.min(bh, Math.round((r * pixelStride + pixelSize) * dpr));
        }
        state.x0s = x0s;
        state.x1s = x1s;
        state.y0s = y0s;
        state.y1s = y1s;

        /** @type {Cell[]} */
        const cells = [];
        for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
                cells.push({
                    col: c,
                    row: r,
                    cx: c * pixelStride + pixelSize / 2,
                    cy: r * pixelStride + pixelSize / 2,
                    phase: 0,
                    alpha: 0,
                    targetAlpha: 0,
                    colorIndex: 0,
                    timer: 0,
                    fadeInMs: 1,
                    holdMs: 1,
                    fadeOutMs: 1,
                    noise: Math.random(),
                    sparkPhase: Math.random() * TAU
                });
            }
        }
        state.cells = cells;
        state.waves = [];
        state.nextSpawnAt = 0;
        state.drawn = false;

        // A resize resets the context state; keep an explicit identity transform.
        state.ctx.setTransform(1, 0, 0, 1, 0, 0);
        state.ctx.globalAlpha = 1;
    }

    for (const state of states) syncCardSize(state);

    // ---------------------------------------------------------------------
    // Hover target tracking (global pointer + scroll-aware)
    // ---------------------------------------------------------------------
    function refreshTargets() {
        const dpr = currentDpr();
        for (let s = 0; s < states.length; s++) {
            const state = states[s];
            if (state.hasSize && state.dpr !== dpr) syncCardSize(state);
            if (!state.hasSize || !pointer.inside) {
                state.targetPresence = 0;
                continue;
            }

            const rect = state.card.getBoundingClientRect();
            const originX = rect.left + state.card.clientLeft;
            const originY = rect.top + state.card.clientTop;
            state.localX = pointer.x - originX;
            state.localY = pointer.y - originY;

            if (
                pointer.x >= rect.left &&
                pointer.x <= rect.right &&
                pointer.y >= rect.top &&
                pointer.y <= rect.bottom
            ) {
                state.targetPresence = 1;
                continue;
            }

            const dx = Math.max(rect.left - pointer.x, 0, pointer.x - rect.right);
            const dy = Math.max(rect.top - pointer.y, 0, pointer.y - rect.bottom);
            state.targetPresence =
                dx * dx + dy * dy <= PROXIMITY_DISTANCE * PROXIMITY_DISTANCE ? PROXIMITY_PRESENCE : 0;
        }
    }

    /**
     * @returns {boolean}
     */
    function needsLoop() {
        for (let s = 0; s < states.length; s++) {
            const state = states[s];
            if (
                state.targetPresence > 0 ||
                state.presence > 0 ||
                state.waves.length > 0 ||
                state.drawn
            ) {
                return true;
            }
        }
        return false;
    }

    /**
     * Lights a random batch of idle cells inside the current hover circle.
     * Ignition probability falls off radially, keeping the centre denser.
     * @param {CardState} state
     */
    function spawnBatch(state) {
        const cells = state.cells;
        const px = state.localX;
        const py = state.localY;
        const radius = state.radius;
        const presence = state.presence;
        if (!(radius > 0) || presence <= 0.01) return;

        const r2 = radius * radius;
        for (let i = 0; i < cells.length; i++) {
            const cell = cells[i];
            if (cell.phase !== 0) continue;

            const dx = cell.cx - px;
            const dy = cell.cy - py;
            const d2 = dx * dx + dy * dy;
            if (d2 >= r2) continue;

            const falloff = 1 - smoothstep01(Math.sqrt(d2) / radius);
            if (falloff <= 0.002) continue;
            if (Math.random() >= IGNITE_RATE * falloff * presence) continue;

            cell.phase = 1;
            cell.alpha = 0;
            cell.targetAlpha = rand(HOVER_ALPHA_MIN, HOVER_ALPHA_MAX);

            const colorRoll = Math.random();
            cell.colorIndex = colorRoll < 0.72 ? 0 : colorRoll < 0.88 ? 1 : 2;

            cell.fadeInMs = rand(FADE_IN_MIN_MS, FADE_IN_MAX_MS);
            cell.holdMs = rand(HOLD_MIN_MS, HOLD_MAX_MS);
            cell.fadeOutMs = rand(FADE_OUT_MIN_MS, FADE_OUT_MAX_MS);
            cell.timer = cell.fadeInMs;
        }
    }

    /**
     * @param {CardState} state
     */
    function resetCells(state) {
        const cells = state.cells;
        for (let i = 0; i < cells.length; i++) {
            const cell = cells[i];
            cell.phase = 0;
            cell.alpha = 0;
            cell.timer = 0;
        }
    }

    /**
     * @param {CardState} state
     */
    function clearCard(state) {
        if (!state.hasSize) return;
        state.ctx.clearRect(0, 0, state.canvas.width, state.canvas.height);
        state.ctx.globalAlpha = 1;
        state.drawn = false;
    }

    // ---------------------------------------------------------------------
    // Press waves
    // ---------------------------------------------------------------------
    /**
     * @param {CardState} state
     * @param {number} lx - click X in card canvas coordinates
     * @param {number} ly - click Y in card canvas coordinates
     * @param {number} start
     * @param {number} duration
     * @param {number} maxR
     */
    function addWave(state, lx, ly, start, duration, maxR) {
        const cells = state.cells;
        const dists = new Float32Array(cells.length);
        for (let i = 0; i < cells.length; i++) {
            const cell = cells[i];
            dists[i] = Math.hypot(cell.cx - lx, cell.cy - ly);
        }

        state.waves.push({
            start,
            duration,
            maxR,
            dists,
            seed: Math.random()
        });
        if (state.waves.length > MAX_WAVES_PER_CARD) {
            state.waves.shift();
        }
    }

    /**
     * Launches a pixel ring from a viewport-space point in every nearby card.
     * Each affected card gets its own local click point and its own radius to
     * the farthest corner; all cards share start time and duration, so each
     * ring starts at the same instant and fills its card within 580–740 ms.
     * @param {number} clientX
     * @param {number} clientY
     */
    function launchWaves(clientX, clientY) {
        const now = performance.now();
        /**
         * @type {Array<{state: CardState, lx: number, ly: number, maxR: number}>}
         */
        const affected = [];
        let insideMaxR = 0;
        let nearestEdge = Infinity;
        let nearestMaxR = 0;

        for (let s = 0; s < states.length; s++) {
            const state = states[s];
            if (!state.hasSize) continue;

            const rect = state.card.getBoundingClientRect();
            const dx = Math.max(rect.left - clientX, 0, clientX - rect.right);
            const dy = Math.max(rect.top - clientY, 0, clientY - rect.bottom);
            const edgeDist = Math.hypot(dx, dy);
            if (edgeDist > WAVE_REACH) continue;

            const lx = clientX - (rect.left + state.card.clientLeft);
            const ly = clientY - (rect.top + state.card.clientTop);
            const cardMaxR = Math.hypot(
                Math.max(lx, state.cssW - lx),
                Math.max(ly, state.cssH - ly)
            );
            if (edgeDist === 0 && cardMaxR > insideMaxR) insideMaxR = cardMaxR;
            if (edgeDist < nearestEdge) {
                nearestEdge = edgeDist;
                nearestMaxR = cardMaxR;
            }
            affected.push({ state, lx, ly, maxR: cardMaxR });
        }

        if (!affected.length) return;

        // Duration follows the clicked card, or the nearest card for a press
        // beside one. A small card can therefore never be swept through in a
        // few frames just because a larger neighbour has a farther corner.
        const baseMaxR = insideMaxR > 0 ? insideMaxR : nearestMaxR;
        const duration = Math.max(
            WAVE_MIN_MS,
            Math.min(WAVE_MAX_MS, 580 + baseMaxR * 0.45)
        );

        for (let i = 0; i < affected.length; i++) {
            const item = affected[i];
            addWave(item.state, item.lx, item.ly, now, duration, item.maxR);
        }

        startLoop();
    }

    // ---------------------------------------------------------------------
    // Rendering
    // ---------------------------------------------------------------------
    /**
     * @param {CardState} state
     * @param {number} now
     */
    function renderCard(state, now) {
        const ctx = state.ctx;
        const canvas = state.canvas;
        const cells = state.cells;
        const x0s = state.x0s;
        const x1s = state.x1s;
        const y0s = state.y0s;
        const y1s = state.y1s;
        const px = state.localX;
        const py = state.localY;
        const radius = state.radius;
        const r2 = radius * radius;
        const presence = state.presence;

        ctx.clearRect(0, 0, canvas.width, canvas.height);

        // Pre-compute per-wave front, fade envelope and colour for this frame.
        /**
         * @type {Array<{front: number, fade: number, elapsed: number, color: string, dists: Float32Array, seed: number}>}
         */
        const activeWaves = [];
        for (let w = 0; w < state.waves.length; w++) {
            const wave = state.waves[w];
            const elapsed = now - wave.start;
            if (elapsed < 0) continue;

            const p = clamp01(elapsed / wave.duration);
            // Ease-out cubic: quick start and a soft settle at the far corner.
            const eased = 1 - Math.pow(1 - p, 3);
            const front = eased * wave.maxR;
            const fade =
                elapsed > wave.duration
                    ? clamp01(1 - (elapsed - wave.duration) / WAVE_TRAIL_FADE_MS)
                    : 1;

            let rgb;
            if (p < 0.45) {
                rgb = mixRgb(PALETTE[0], PALETTE[1], p / 0.45);
            } else {
                rgb = mixRgb(PALETTE[1], PALETTE[2], (p - 0.45) / 0.55);
            }

            activeWaves.push({
                front,
                fade,
                elapsed,
                color: `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`,
                dists: wave.dists,
                seed: wave.seed
            });
        }

        for (let i = 0; i < cells.length; i++) {
            const cell = cells[i];

            // Hover shimmer contribution.
            let hoverA = 0;
            if (cell.phase !== 0 && cell.alpha > 0.001 && presence > 0.001) {
                const dx = cell.cx - px;
                const dy = cell.cy - py;
                const d2 = dx * dx + dy * dy;
                if (d2 < r2) {
                    const falloff = 1 - smoothstep01(Math.sqrt(d2) / radius);
                    hoverA = cell.alpha * falloff * presence;
                }
            }

            // Overlapping press waves: strongest contribution wins.
            let waveA = 0;
            let waveColor = '#9ccaff';
            for (let w = 0; w < activeWaves.length; w++) {
                const aw = activeWaves[w];
                if (aw.fade <= 0) continue;

                const d = aw.dists[i];
                let a = 0;

                // Bright crest band (~22 px wide, about 3 cells).
                const distToFront = Math.abs(d - aw.front);
                if (distToFront < WAVE_RING_HALF) {
                    const band = 1 - smoothstep01(distToFront / WAVE_RING_HALF);
                    a = WAVE_CREST_ALPHA * band * (0.86 + 0.14 * cell.noise) * aw.fade;
                }

                // Short, ragged, twinkling trail behind the front.
                if (d < aw.front) {
                    const gap = aw.front - d;
                    if (gap < WAVE_TRAIL_LENGTH) {
                        const gate = fract(
                            cell.noise * 7.31 + aw.seed * 3.17 + cell.sparkPhase * 0.731
                        );
                        if (gate < 0.72) {
                            const decay = 1 - gap / WAVE_TRAIL_LENGTH;
                            const twinkle =
                                0.5 +
                                0.5 *
                                    Math.sin(
                                        aw.elapsed * 0.022 + cell.sparkPhase + aw.seed * TAU
                                    );
                            const trailA =
                                WAVE_TRAIL_ALPHA * decay * decay * twinkle * aw.fade;
                            if (trailA > a) a = trailA;
                        }
                    }
                }

                if (a > waveA) {
                    waveA = a;
                    waveColor = aw.color;
                }
            }

            if (hoverA < 0.003 && waveA < 0.003) continue;

            let alpha;
            let color;
            if (waveA >= hoverA) {
                alpha = waveA;
                color = waveColor;
            } else {
                alpha = hoverA;
                color = PALETTE_CSS[cell.colorIndex];
            }

            const width = x1s[cell.col] - x0s[cell.col];
            const height = y1s[cell.row] - y0s[cell.row];
            if (width <= 0 || height <= 0) continue;

            if (alpha > 0.92) alpha = 0.92;
            ctx.globalAlpha = alpha;
            ctx.fillStyle = color;
            ctx.fillRect(x0s[cell.col], y0s[cell.row], width, height);
        }

        ctx.globalAlpha = 1;
    }

    // ---------------------------------------------------------------------
    // Main loop
    // ---------------------------------------------------------------------
    function startLoop() {
        if (document.hidden || running) return;
        running = true;
        lastFrame = 0;
        rafId = window.requestAnimationFrame(frame);
    }

    /**
     * @param {number} now
     */
    function frame(now) {
        rafId = 0;
        if (!running) return;

        const dt = lastFrame ? Math.min(64, now - lastFrame) : 16;
        lastFrame = now;

        refreshTargets();
        const ease = 1 - Math.exp(-dt / PRESENCE_EASE_MS);
        let keepRunning = false;

        for (let s = 0; s < states.length; s++) {
            const state = states[s];
            if (!state.hasSize) continue;

            // Eased hover/proximity presence.
            const delta = state.targetPresence - state.presence;
            if (delta !== 0) {
                state.presence += delta * ease;
                if (Math.abs(state.targetPresence - state.presence) < 0.002) {
                    state.presence = state.targetPresence;
                }
                if (state.targetPresence === 0 && state.presence < 0.004) {
                    state.presence = 0;
                }
            }

            // Radius shrinks from proximity (94) to direct hover (80).
            const blend = clamp01(
                (state.presence - PROXIMITY_PRESENCE) / (1 - PROXIMITY_PRESENCE)
            );
            state.radius = PROXIMITY_RADIUS + (HOVER_RADIUS - PROXIMITY_RADIUS) * blend;

            // Spawn new random batches every 70–160 ms while influenced.
            if (state.targetPresence > 0 && state.presence > 0.03) {
                if (state.nextSpawnAt === 0) state.nextSpawnAt = now;
                if (now >= state.nextSpawnAt) {
                    spawnBatch(state);
                    state.nextSpawnAt = now + rand(SPAWN_MIN_MS, SPAWN_MAX_MS);
                }
            } else {
                state.nextSpawnAt = 0;
            }

            // Independent per-cell state machine.
            let hasLitCells = false;
            const cells = state.cells;
            for (let i = 0; i < cells.length; i++) {
                const cell = cells[i];
                if (cell.phase === 0) continue;

                cell.timer -= dt;
                if (cell.phase === 1) {
                    const p = clamp01(1 - cell.timer / cell.fadeInMs);
                    cell.alpha = cell.targetAlpha * smoothstep01(p);
                    if (cell.timer <= 0) {
                        cell.alpha = cell.targetAlpha;
                        cell.phase = 2;
                        cell.timer = cell.holdMs;
                    }
                } else if (cell.phase === 2) {
                    cell.alpha = cell.targetAlpha;
                    if (cell.timer <= 0) {
                        cell.phase = 3;
                        cell.timer = cell.fadeOutMs;
                    }
                } else {
                    const p = clamp01(cell.timer / cell.fadeOutMs);
                    cell.alpha = cell.targetAlpha * smoothstep01(p);
                    if (cell.timer <= 0) {
                        cell.alpha = 0;
                        cell.phase = 0;
                    }
                }

                if (cell.phase !== 0) hasLitCells = true;
            }

            // Remove finished waves (front + trailing fade).
            if (state.waves.length > 0) {
                for (let w = state.waves.length - 1; w >= 0; w--) {
                    const wave = state.waves[w];
                    if (now - wave.start >= wave.duration + WAVE_TRAIL_FADE_MS) {
                        state.waves.splice(w, 1);
                    }
                }
            }

            // Hover cells are invisible once presence is zero (their alpha is
            // multiplied by presence), so drop them to let the loop sleep.
            if (state.presence === 0 && state.targetPresence === 0 && hasLitCells) {
                resetCells(state);
                hasLitCells = false;
            }

            const hasWaves = state.waves.length > 0;
            if (hasLitCells || hasWaves) {
                renderCard(state, now);
                state.drawn = true;
            } else if (state.drawn) {
                clearCard(state);
            }

            if (
                state.targetPresence > 0 ||
                state.presence > 0 ||
                hasLitCells ||
                hasWaves
            ) {
                keepRunning = true;
            }
        }

        if (keepRunning) {
            rafId = window.requestAnimationFrame(frame);
        } else {
            running = false;
            lastFrame = 0;
        }
    }

    /**
     * Stops the loop immediately and clears all transient state.
     */
    function hardStop() {
        if (rafId) {
            window.cancelAnimationFrame(rafId);
            rafId = 0;
        }
        running = false;
        lastFrame = 0;
        pointer.inside = false;
        pendingTouchPress = null;

        for (let s = 0; s < states.length; s++) {
            const state = states[s];
            state.presence = 0;
            state.targetPresence = 0;
            state.nextSpawnAt = 0;
            state.waves = [];
            if (state.cells.length) resetCells(state);
            if (state.hasSize) clearCard(state);
        }
    }

    // ---------------------------------------------------------------------
    // Event handling
    // ---------------------------------------------------------------------
    /**
     * Coarse pointers and touch pointer events use the mobile/touch behaviour.
     * @param {PointerEvent} event
     * @returns {boolean}
     */
    function isTouchInput(event) {
        return COARSE_POINTER || event.pointerType === 'touch';
    }

    /** Switches the pixel grid to the smaller touch size on first touch. */
    function activateTouchPixelSize() {
        if (activePixelSize === TOUCH_PIXEL_SIZE) return;
        activePixelSize = TOUCH_PIXEL_SIZE;
        for (let s = 0; s < states.length; s++) {
            syncCardSize(states[s]);
        }
        refreshTargets();
    }

    /** @type {{ pointerId: number, x: number, y: number } | null} */
    let pendingTouchPress = null;

    /**
     * @param {PointerEvent} event
     */
    function onPointerMove(event) {
        if (pendingTouchPress && event.pointerId === pendingTouchPress.pointerId) {
            const dx = event.clientX - pendingTouchPress.x;
            const dy = event.clientY - pendingTouchPress.y;
            // A finger that travels while down is scrolling/swiping, not tapping.
            if (Math.hypot(dx, dy) > TAP_MOVE_TOLERANCE) {
                pendingTouchPress = null;
            }
        }
        pointer.x = event.clientX;
        pointer.y = event.clientY;
        pointer.inside = true;
        refreshTargets();
        if (needsLoop()) startLoop();
    }

    function onPointerLeave() {
        pointer.inside = false;
        for (let s = 0; s < states.length; s++) {
            states[s].targetPresence = 0;
        }
    }

    /**
     * @param {PointerEvent} event
     */
    function onPointerDown(event) {
        if (event.button !== 0) return;

        if (!isTouchInput(event)) {
            // Desktop: keep the global press wave exactly as before.
            launchWaves(event.clientX, event.clientY);
            return;
        }

        activateTouchPixelSize();
        pendingTouchPress = null;
        if (event.isPrimary === false) return;

        // Touch/coarse: only presses that land on a card/button may wave.
        const target = event.target;
        const card = target instanceof Element ? target.closest('.clear-glass') : null;
        if (!card) return;

        pendingTouchPress = {
            pointerId: event.pointerId,
            x: event.clientX,
            y: event.clientY
        };
    }

    /**
     * @param {PointerEvent} event
     */
    function onPointerEnd(event) {
        if (pendingTouchPress && event.pointerId === pendingTouchPress.pointerId) {
            const press = pendingTouchPress;
            pendingTouchPress = null;

            if (event.type === 'pointerup') {
                const dx = event.clientX - press.x;
                const dy = event.clientY - press.y;
                if (dx * dx + dy * dy <= TAP_MOVE_TOLERANCE * TAP_MOVE_TOLERANCE) {
                    launchWaves(event.clientX, event.clientY);
                }
            }
        }
        if (event.pointerType === 'touch') onPointerLeave();
    }

    /**
     * @param {KeyboardEvent} event
     */
    function onKeyDown(event) {
        if (event.repeat) return;
        if (event.key !== 'Enter' && event.key !== ' ' && event.key !== 'Spacebar') return;

        const active = document.activeElement;
        if (!active || typeof active.closest !== 'function') return;
        const card = active.closest('.clear-glass');
        if (!(card instanceof HTMLElement) || !stateByCard.has(card)) return;

        const rect = card.getBoundingClientRect();
        launchWaves(rect.left + rect.width / 2, rect.top + rect.height / 2);
    }

    function onScroll() {
        pendingTouchPress = null;
        refreshTargets();
        if (needsLoop()) startLoop();
    }

    function onResize() {
        for (let s = 0; s < states.length; s++) {
            syncCardSize(states[s]);
        }
        refreshTargets();
        if (needsLoop()) startLoop();
    }

    // Global pointer tracking (hover + proximity).
    document.addEventListener('pointermove', onPointerMove, { passive: true });
    document.documentElement.addEventListener('pointerleave', onPointerLeave);
    document.addEventListener(
        'pointerout',
        (event) => {
            if (!event.relatedTarget) onPointerLeave();
        },
        { passive: true }
    );
    document.addEventListener('pointerup', onPointerEnd, { passive: true });
    document.addEventListener('pointercancel', onPointerEnd, { passive: true });
    window.addEventListener('blur', () => {
        pendingTouchPress = null;
        onPointerLeave();
    });

    // Press wave (desktop: anywhere within WAVE_REACH; touch: confirmed tap on a card).
    document.addEventListener('pointerdown', onPointerDown, { passive: true });
    document.addEventListener('keydown', onKeyDown);

    // Keep coordinates correct while scrolling/resizing.
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize, { passive: true });

    // ResizeObserver keeps backing-store size in sync with layout changes.
    if ('ResizeObserver' in window) {
        const observer = new ResizeObserver((entries) => {
            for (let i = 0; i < entries.length; i++) {
                const target = entries[i].target;
                if (!(target instanceof HTMLElement)) continue;
                const state = stateByCard.get(target);
                if (state) syncCardSize(state);
            }
            refreshTargets();
            if (needsLoop()) startLoop();
        });
        for (let s = 0; s < states.length; s++) {
            observer.observe(states[s].card);
        }
    }

    // Re-sync the backing stores when devicePixelRatio changes live (browser
    // zoom or moving between monitors with different densities).
    let dprQuery = null;
    function onDprChange() {
        watchDpr();
        onResize();
    }
    function watchDpr() {
        if (typeof window.matchMedia !== 'function') return;
        if (dprQuery) {
            if (typeof dprQuery.removeEventListener === 'function') {
                dprQuery.removeEventListener('change', onDprChange);
            } else if (typeof dprQuery.removeListener === 'function') {
                dprQuery.removeListener(onDprChange);
            }
        }
        dprQuery = window.matchMedia('(resolution: ' + (window.devicePixelRatio || 1) + 'dppx)');
        if (typeof dprQuery.addEventListener === 'function') {
            dprQuery.addEventListener('change', onDprChange);
        } else if (typeof dprQuery.addListener === 'function') {
            dprQuery.addListener(onDprChange);
        }
    }
    watchDpr();

    // Pause completely when the tab becomes hidden; wait for fresh pointer input.
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) hardStop();
    });
    window.addEventListener('pagehide', hardStop);
})();
