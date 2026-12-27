// @ts-check
/**
 * Canvas-based soft pixel shimmer effect inside `.clear-glass` cards.
 * Uses one lightweight <canvas> per card with requestAnimationFrame and full
 * cleanup on mouseleave or tab hide.
 */
(function initPixelButtons() {
    /** @type {NodeListOf<HTMLElement>} */
    const cards = document.querySelectorAll('.clear-glass');
    if (!cards.length) return;

    const PIXEL_SIZE = 7;
    const ACTIVE_RATIO = 0.38;
    const OPACITY_MIN = 0.06;
    const OPACITY_MAX = 0.28;
    const FADE_IN_MS = 220;
    const HOLD_MIN_MS = 280;
    const HOLD_MAX_MS = 800;
    const FADE_OUT_MS = 450;
    const WAVE_MIN_MS = 90;
    const WAVE_MAX_MS = 230;


    /**
     * @typedef {Object} ShimmerCell
     * @property {number} alpha
     * @property {number} targetAlpha
     * @property {number} phase - 0 = idle, 1 = fading in, 2 = holding, 3 = fading out
     * @property {number} timer - remaining ms for current phase
     */

    /**
     * Returns a random shimmer alpha within [OPACITY_MIN, OPACITY_MAX].
     * @returns {number}
     */
    function randomOpacity() {
        return OPACITY_MIN + Math.random() * (OPACITY_MAX - OPACITY_MIN);
    }

    /**
     * Returns a random number between min and max.
     * @param {number} min
     * @param {number} max
     * @returns {number}
     */
    function randomRange(min, max) {
        return min + Math.random() * (max - min);
    }

    /** @type {Array<() => void>} */
    const stopCallbacks = [];

    cards.forEach((card) => {
        const canvas = document.createElement('canvas');
        canvas.className = 'pixel-canvas';
        canvas.setAttribute('aria-hidden', 'true');
        card.insertBefore(canvas, card.firstChild);

        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        let cols = 0;
        let rows = 0;
        let cssWidth = 0;
        let cssHeight = 0;
        /** @type {ShimmerCell[]} */
        let cells = [];
        let active = false;
        /** @type {number | null} */
        let rafId = null;
        let lastTime = 0;
        let nextWaveMs = 0;

        /** Resizes the canvas buffer to match the card dimensions and devicePixelRatio. */
        function syncCanvasSize() {
            const w = card.clientWidth || card.offsetWidth;
            const h = card.clientHeight || card.offsetHeight;
            if (w < 4 || h < 4) return;

            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            const nextCols = Math.max(1, Math.ceil(w / PIXEL_SIZE));
            const nextRows = Math.max(1, Math.ceil(h / PIXEL_SIZE));

            if (w === cssWidth && h === cssHeight && canvas.width === Math.round(w * dpr)) {
                return;
            }

            cssWidth = w;
            cssHeight = h;
            cols = nextCols;
            rows = nextRows;

            canvas.width = Math.round(w * dpr);
            canvas.height = Math.round(h * dpr);
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

            const total = cols * rows;
            cells = Array.from({ length: total }, () => ({
                alpha: 0,
                targetAlpha: 0,
                phase: 0,
                timer: 0
            }));
        }

        /**
         * Lights up a batch of random idle cells.
         * @param {number} count
         */
        function triggerWave(count) {
            const total = cells.length;
            if (!total) return;

            for (let i = 0; i < count; i++) {
                const cell = cells[Math.floor(Math.random() * total)];
                cell.targetAlpha = randomOpacity();
                cell.phase = 1;
                cell.timer = FADE_IN_MS;
            }
        }

        /** Clears the canvas completely and cancels any pending animation frame. */
        function clearAndCancel() {
            if (rafId !== null) {
                window.cancelAnimationFrame(rafId);
                rafId = null;
            }
            if (cssWidth > 0 && cssHeight > 0) {
                ctx.clearRect(0, 0, cssWidth, cssHeight);
            }
            for (let i = 0; i < cells.length; i++) {
                cells[i].alpha = 0;
                cells[i].targetAlpha = 0;
                cells[i].phase = 0;
                cells[i].timer = 0;
            }
        }

        /**
         * Main animation loop driven by requestAnimationFrame.
         * @param {number} now
         */
        function render(now) {
            if (!active) {
                rafId = null;
                return;
            }


            const dt = Math.min(64, lastTime ? now - lastTime : 16);
            lastTime = now;

            nextWaveMs -= dt;
            if (nextWaveMs <= 0) {
                const count = Math.max(2, Math.floor(cells.length * ACTIVE_RATIO * 0.18));
                triggerWave(count);
                nextWaveMs = randomRange(WAVE_MIN_MS, WAVE_MAX_MS);
            }

            ctx.clearRect(0, 0, cssWidth, cssHeight);

            for (let i = 0; i < cells.length; i++) {
                const cell = cells[i];
                if (cell.phase === 0) continue;

                cell.timer -= dt;
                if (cell.phase === 1) {
                    const progress = 1 - Math.max(0, cell.timer) / FADE_IN_MS;
                    cell.alpha = cell.targetAlpha * progress;
                    if (cell.timer <= 0) {
                        cell.alpha = cell.targetAlpha;
                        cell.phase = 2;
                        cell.timer = randomRange(HOLD_MIN_MS, HOLD_MAX_MS);
                    }
                } else if (cell.phase === 2) {
                    if (cell.timer <= 0) {
                        cell.phase = 3;
                        cell.timer = FADE_OUT_MS;
                    }
                } else if (cell.phase === 3) {
                    const progress = Math.max(0, cell.timer) / FADE_OUT_MS;
                    cell.alpha = cell.targetAlpha * progress;
                    if (cell.timer <= 0) {
                        cell.alpha = 0;
                        cell.phase = 0;
                        continue;
                    }
                }

                if (cell.alpha > 0.004) {
                    const col = i % cols;
                    const row = Math.floor(i / cols);
                    ctx.fillStyle = `rgba(255, 255, 255, ${cell.alpha.toFixed(3)})`;
                    ctx.fillRect(col * PIXEL_SIZE, row * PIXEL_SIZE, PIXEL_SIZE, PIXEL_SIZE);
                }
            }

            rafId = window.requestAnimationFrame(render);
        }

        /** Starts the shimmer animation on pointer hover. */
        function start() {
            if (active) return;

            syncCanvasSize();
            if (!cells.length) return;

            active = true;
            lastTime = 0;
            nextWaveMs = 160;

            const initialCount = Math.max(3, Math.floor(cells.length * ACTIVE_RATIO * 0.55));
            triggerWave(initialCount);

            rafId = window.requestAnimationFrame(render);
        }

        /** Stops the shimmer animation and cleans up canvas state. */
        function stop() {
            if (!active && rafId === null) return;
            active = false;
            clearAndCancel();
        }

        stopCallbacks.push(stop);

        card.addEventListener('mouseenter', start);
        card.addEventListener('mouseleave', stop);
    });

    document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
            stopCallbacks.forEach((stop) => stop());
        }
    });

})();
