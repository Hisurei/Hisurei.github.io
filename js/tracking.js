// @ts-check
/**
 * Isolated visit and click tracking module (Discord webhook).
 *
 * Set `TRACKING_ENABLED` to `false` to disable all tracking requests, or
 * replace `DISCORD_WEBHOOK_URL` with a server-side proxy endpoint when needed.
 */
(function initTrackingModule() {
    /** Master switch for visit and click tracking. */
    const TRACKING_ENABLED = true;

    const DISCORD_WEBHOOK_URL =
        'https://discord.com/api/webhooks/1539887086482489376/R8IrH4y1ufrb6pUXU1513TuYS3tGEj0nS35qIvoFWOR1AdZSSYqJVF-pU6ltSe9ZidY5';

    if (!TRACKING_ENABLED) return;

    let visitorIP = 'Unknown';

    /**
     * Formatter for UTC timestamp parts (YYYY-MM-DD HH:mm:ss).
     */
    const utcFormatter = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'UTC',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23'
    });

    /**
     * Formatter for Moscow timestamp parts (Europe/Moscow, YYYY-MM-DD HH:mm:ss).
     */
    const mskFormatter = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Moscow',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23'
    });

    /**
     * Formats a Date into `YYYY-MM-DD HH:mm:ss` using the given Intl.DateTimeFormat.
     * @param {Intl.DateTimeFormat} formatter
     * @param {Date} date
     * @returns {string}
     */
    function formatDateWithIntl(formatter, date) {
        const parts = formatter.formatToParts(date);
        /** @type {Record<string, string>} */
        const map = {};
        for (const part of parts) {
            map[part.type] = part.value;
        }
        return `${map.year}-${map.month}-${map.day} ${map.hour}:${map.minute}:${map.second}`;
    }

    /**
     * Returns current timestamps in UTC and Europe/Moscow.
     * @returns {{ utc: string, msk: string }}
     */
    function getFormattedTime() {
        const now = new Date();
        return {
            utc: `${formatDateWithIntl(utcFormatter, now)} UTC`,
            msk: `${formatDateWithIntl(mskFormatter, now)} MSK`
        };
    }

    /**
     * Sends a Discord webhook embed payload.
     * @param {Record<string, unknown>} embedData
     */
    function sendDiscordWebhook(embedData) {
        try {
            const payload = JSON.stringify({ embeds: [embedData] });
            fetch(DISCORD_WEBHOOK_URL, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: payload,
                keepalive: true
            }).catch(() => {});
        } catch (e) {}
    }

    /**
     * Resolves the visitor's public IP via fallback endpoints.
     * @returns {Promise<string>}
     */
    async function getVisitorIP() {
        try {
            const res = await fetch('https://api.ipify.org?format=json');
            if (res.ok) {
                const data = await res.json();
                if (data && data.ip) return data.ip;
            }
        } catch (e) {}

        try {
            const res = await fetch('https://api.ip.sb/json');
            if (res.ok) {
                const data = await res.json();
                if (data && data.ip) return data.ip;
            }
        } catch (e) {}

        try {
            const res = await fetch('https://api.ip.sb/ip');
            if (res.ok) {
                const text = await res.text();
                if (text) return text.trim();
            }
        } catch (e) {}

        return 'Unknown';
    }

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

    /** Sends the initial page visit event. */
    async function initVisitTracking() {
        try {
            visitorIP = await getVisitorIP();
            const time = getFormattedTime();

            const visitEmbed = {
                title: 'VISIT',
                color: 2105893,
                fields: [
                    { name: 'IP', value: visitorIP, inline: true },
                    { name: 'Time UTC', value: time.utc, inline: true },
                    { name: 'Time Moscow', value: time.msk, inline: true },
                    { name: 'Device', value: getDeviceType(), inline: true },
                    { name: 'Language', value: navigator.language || '—', inline: true },
                    { name: 'URL', value: window.location.href || '—', inline: false },
                    { name: 'Referrer', value: document.referrer || 'Direct', inline: false },
                    { name: 'User-Agent', value: navigator.userAgent || '—', inline: false }
                ]
            };

            sendDiscordWebhook(visitEmbed);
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
                    'Element'
                )
                    .replace(/\s+/g, ' ')
                    .trim();
                const hrefAttr =
                    targetElement.getAttribute('href') ||
                    (targetElement instanceof HTMLAnchorElement ? targetElement.href : '') ||
                    '—';
                const elementId = targetElement.id ? `#${targetElement.id}` : '';
                const elementClasses = targetElement.className
                    ? `.${targetElement.className.toString().split(' ').join('.')}`
                    : '';
                const details = `<${targetElement.tagName.toLowerCase()}>${elementId}${elementClasses}`.substring(
                    0,
                    150
                );
                const time = getFormattedTime();

                const clickEmbed = {
                    title: 'CLICK',
                    color: 3447003,
                    fields: [
                        { name: 'IP', value: visitorIP, inline: true },
                        { name: 'Time UTC', value: time.utc, inline: true },
                        { name: 'Time Moscow', value: time.msk, inline: true },
                        { name: 'Device', value: getDeviceType(), inline: true },
                        { name: 'Target', value: elementText.substring(0, 100) || '—', inline: true },
                        { name: 'Href', value: hrefAttr.substring(0, 200) || '—', inline: false },
                        { name: 'Selector', value: details || '—', inline: false }
                    ]
                };

                sendDiscordWebhook(clickEmbed);
            } catch (err) {}
        },
        true
    );

    initVisitTracking();
})();
