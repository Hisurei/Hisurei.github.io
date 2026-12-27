// @ts-check
/**
 * Scroll-reveal animations powered by IntersectionObserver.
 * Falls back to showing all elements immediately if unsupported.
 */
(function initScrollReveal() {
    /** @type {NodeListOf<Element>} */
    const revealElements = document.querySelectorAll('.fade-in-up, .reveal-head, .reveal-row');
    if (!revealElements.length) return;

    if (!('IntersectionObserver' in window)) {
        revealElements.forEach((el) => el.classList.add('is-visible'));
        return;
    }

    const fadeObserver = new IntersectionObserver(
        (entries, observer) => {
            entries.forEach((entry) => {
                if (entry.isIntersecting) {
                    entry.target.classList.add('is-visible');
                    observer.unobserve(entry.target);
                }
            });
        },
        {
            root: null,
            rootMargin: '0px 0px -32px 0px',
            threshold: 0.12
        }
    );

    revealElements.forEach((el) => {
        fadeObserver.observe(el);
    });
})();
