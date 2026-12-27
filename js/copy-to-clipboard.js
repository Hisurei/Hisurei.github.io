// @ts-check
/**
 * Delegated click handler for keyboard-accessible copy buttons
 * (`button[type="button"][data-copy]`) with instant visual feedback.
 */
(function initCopyButtons() {
    const FEEDBACK_TEXT = 'COPIED //';
    const FEEDBACK_DURATION_MS = 1800;

    /**
     * Shows temporary "COPIED //" feedback inside the clicked button.
     * @param {HTMLElement} button
     */
    function triggerFeedback(button) {
        const textSpan = button.querySelector('.copy-target');
        if (!textSpan || button.dataset.isCopying === 'true') return;

        button.dataset.isCopying = 'true';
        const originalText = textSpan.textContent;

        textSpan.textContent = FEEDBACK_TEXT;
        textSpan.classList.add('text-primary');

        window.setTimeout(() => {
            textSpan.textContent = originalText;
            textSpan.classList.remove('text-primary');
            delete button.dataset.isCopying;
        }, FEEDBACK_DURATION_MS);
    }

    /**
     * Copies text using the async Clipboard API with a legacy fallback.
     * @param {HTMLElement} button
     * @param {string} textToCopy
     */
    function copyToClipboard(button, textToCopy) {
        if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') {
            const tempInput = document.createElement('input');
            tempInput.value = textToCopy;
            tempInput.setAttribute('readonly', '');
            tempInput.style.position = 'fixed';
            tempInput.style.opacity = '0';
            document.body.appendChild(tempInput);
            tempInput.select();
            try {
                document.execCommand('copy');
                triggerFeedback(button);
            } catch (err) {
                console.error('Failed to copy text:', err);
            } finally {
                document.body.removeChild(tempInput);
            }
            return;
        }

        navigator.clipboard
            .writeText(textToCopy)
            .then(() => {
                triggerFeedback(button);
            })
            .catch((err) => {
                console.error('Failed to copy text:', err);
            });
    }

    document.addEventListener('click', (event) => {
        if (!(event.target instanceof Element)) return;
        /** @type {HTMLButtonElement | null} */
        const button = event.target.closest('button[data-copy]');
        if (!button) return;

        const value = button.dataset.copy;
        if (!value) return;
        copyToClipboard(button, value);
    });
})();
