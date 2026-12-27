// @ts-check
/**
 * Adds the `js` flag class to <html> before the first paint so reveal
 * animations do not flash unstyled content when JavaScript is enabled.
 */
document.documentElement.classList.add('js');
