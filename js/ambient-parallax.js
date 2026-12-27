// @ts-check
/**
 * Subtle rAF-throttled parallax for the ambient background layer.
 * Enabled only for fine pointers when `prefers-reduced-motion` is not set.
 */
(function initAmbientParallax() {
    /** @type {HTMLElement | null} */
    const layer = document.querySelector('.ambient-parallax');
    if (!layer || !window.matchMedia) return;

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const finePointer = window.matchMedia('(pointer: fine)');
    if (reduceMotion.matches || !finePointer.matches) return;

    const MAX_OFFSET = 30;
    let targetX = 0;
    let targetY = 0;
    let frame = 0;
    let active = true;

    /**
     * Clamps a pixel offset to [-MAX_OFFSET, MAX_OFFSET].
     * @param {number} value
     * @returns {number}
     */
    const clamp = (value) => Math.max(-MAX_OFFSET, Math.min(MAX_OFFSET, value));

    /** Applies the queued transform offset in the current animation frame. */
    const render = () => {
        frame = 0;
        if (!active) return;
        layer.style.transform = `translate3d(${targetX.toFixed(2)}px, ${targetY.toFixed(2)}px, 0)`;
    };

    /**
     * Handles mouse movement and schedules a single rAF transform update.
     * @param {MouseEvent} event
     */
    const onMouseMove = (event) => {
        if (!active) return;
        targetX = clamp((window.innerWidth / 2 - event.clientX) / 120);
        targetY = clamp((window.innerHeight / 2 - event.clientY) / 120);

        if (!frame) {
            frame = window.requestAnimationFrame(render);
        }
    };

    window.addEventListener('mousemove', onMouseMove, { passive: true });

    // Disable immediately if the user enables reduced motion while the page is open.
    reduceMotion.addEventListener('change', (event) => {
        if (event.matches) {
            active = false;
            if (frame) {
                window.cancelAnimationFrame(frame);
                frame = 0;
            }
            layer.style.transform = '';
            window.removeEventListener('mousemove', onMouseMove);
        }
    });
})();
