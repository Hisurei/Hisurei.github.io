// @ts-check
/**
 * Isolated visit and click tracking module.
 *
 * Events are sent as compact JSON to a Cloudflare Worker, which enriches them
 * with IP, geo and User-Agent data and forwards the report to Telegram.
 *
 * Set `TRACKING_ENABLED` to `false` to disable all tracking requests.
 */
(function initTrackingModule() {
    /** Master switch for visit and click tracking. */
    const TRACKING_ENABLED = true;

    /** Neutral Cloudflare Worker endpoint. */
    const EVENT_ENDPOINT = 'https://metricmint-relay.antarctica-post.workers.dev/event';

    if (!TRACKING_ENABLED) return;

    /**
     * @typedef {Object} TrackingEvent
     * @property {'visit' | 'click'} type
     * @property {string} [target]
     * @property {string} [href]
     * @property {string} [selector]
     * @property {string} url
     * @property {string} referrer
     * @property {string} language
     * @property {string} screen
     * @property {'Mobile' | 'PC'} device
     */

    /**
     * Detects whether the visitor is on a mobile device or PC.
     * @returns {'Mobile' | 'PC'}
     */
    function getDeviceType() {
        const ua = navigator.userAgent || '';
        const isMobileUA = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua);
        const isTouchScreen = navigator.maxTouchPoints > 0;
        const isSmallScreen = window.innerWidth <= 768;
        return isMobileUA || (isTouchScreen && isSmallScreen) ? 'Mobile' : 'PC';
    }

    /**
     * Collects common page and browser metadata.
     * @returns {{
     *   url: string,
     *   referrer: string,
     *   language: string,
     *   screen: string,
     *   device: 'Mobile' | 'PC'
     * }}
     */
    function getBasePayload() {
        return {
            url: window.location.href || '',
            referrer: document.referrer || '',
            language: navigator.language || '',
            screen: `${window.screen.width}x${window.screen.height}`,
            device: getDeviceType()
        };
    }

    /**
     * Sends one tracking event to the Cloudflare Worker without blocking navigation.
     * @param {TrackingEvent} event
     */
    function sendEvent(event) {
        try {
            fetch(EVENT_ENDPOINT, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(event),
                keepalive: true
            }).catch(() => {});
        } catch (e) {}
    }

    /** Sends the initial page visit event. */
    function initVisitTracking() {
        try {
            sendEvent({ type: 'visit', ...getBasePayload() });
        } catch (e) {}
    }

    document.addEventListener(
        'click',
        (e) => {
            try {
                if (!(e.target instanceof Element)) return;
                const targetElement = e.target.closest('a, button, [onclick], .cursor-pointer');
                if (!targetElement) return;

                const elementText = (
                    /** @type {HTMLElement} */ (targetElement).innerText ||
                    targetElement.textContent ||
                    targetElement.getAttribute('aria-label') ||
                    ''
                )
                    .replace(/\s+/g, ' ')
                    .trim()
                    .substring(0, 160);

                const hrefAttr =
                    targetElement instanceof HTMLAnchorElement
                        ? targetElement.href || targetElement.getAttribute('href') || ''
                        : targetElement.getAttribute('href') || '';

                const elementId = targetElement.id ? `#${targetElement.id}` : '';
                const classNames = (targetElement.getAttribute('class') || '')
                    .trim()
                    .split(/\s+/)
                    .filter(Boolean);
                const elementClasses = classNames.length > 0 ? `.${classNames.join('.')}` : '';
                const details = `<${targetElement.tagName.toLowerCase()}>${elementId}${elementClasses}`.substring(
                    0,
                    250
                );

                sendEvent({
                    type: 'click',
                    ...getBasePayload(),
                    target: elementText,
                    href: hrefAttr.substring(0, 500),
                    selector: details
                });
            } catch (err) {}
        },
        true
    );

    initVisitTracking();
})();
