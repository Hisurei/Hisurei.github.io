// @ts-check
/**
 * Typing effect for the browser tab title.
 * Automatically pauses when the tab is hidden to avoid unnecessary timers.
 */
(function initTypewriterTitle() {
    const FULL_TEXT = 'Hisurei';
    const EMPTY_TITLE = '|'; // Non-empty placeholder so browsers do not display the raw URL.
    const TYPE_SPEED = 200;
    const DELETE_SPEED = 100;
    const PAUSE_FULL = 2800;
    const PAUSE_EMPTY = 800;

    let index = 0;
    let isDeleting = false;
    /** @type {number | null} */
    let timer = null;

    /** Clears the currently scheduled title update timer, if any. */
    function clearTimer() {
        if (timer !== null) {
            clearTimeout(timer);
            timer = null;
        }
    }

    /**
     * Schedules the next callback after a delay, cancelling any previous timer.
     * @param {() => void} fn
     * @param {number} delay
     */
    function schedule(fn, delay) {
        clearTimer();
        timer = window.setTimeout(fn, delay);
    }

    /** Updates document.title according to the current slice index. */
    function setTitle() {
        document.title = index > 0 ? FULL_TEXT.slice(0, index) : EMPTY_TITLE;
    }

    /** Advances the typing/deleting state machine by one step. */
    function tick() {
        if (document.hidden) return;

        if (!isDeleting) {
            if (index < FULL_TEXT.length) {
                index++;
                setTitle();
                schedule(tick, TYPE_SPEED);
            } else {
                schedule(() => {
                    isDeleting = true;
                    tick();
                }, PAUSE_FULL);
            }
        } else if (index > 0) {
            index--;
            setTitle();
            schedule(tick, DELETE_SPEED);
        } else {
            schedule(() => {
                isDeleting = false;
                tick();
            }, PAUSE_EMPTY);
        }
    }

    document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
            clearTimer();
        } else {
            tick();
        }
    });

    setTitle();
    tick();
})();
