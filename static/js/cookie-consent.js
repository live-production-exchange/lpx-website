(() => {
    const STORAGE_KEY = 'lpx-analytics-consent';
    const banner = document.querySelector('[data-cookie-banner]');
    if (!banner) {
        return;
    }

    const readConsent = () => {
        try {
            return localStorage.getItem(STORAGE_KEY);
        } catch (_err) {
            return null;
        }
    };

    const writeConsent = (value) => {
        try {
            localStorage.setItem(STORAGE_KEY, value);
        } catch (_err) {
            // Without storage the banner simply reappears on the next page.
        }
    };

    // PostHog names its storage ph_<token>_posthog; the cookie is set on the
    // parent domain, so it has to be expired there as well as on the host.
    const clearPosthogStorage = () => {
        try {
            Object.keys(localStorage)
                .filter((key) => key.startsWith('ph_'))
                .forEach((key) => localStorage.removeItem(key));
        } catch (_err) {}
        const hostParts = location.hostname.split('.');
        const domains = ['', location.hostname, '.' + hostParts.slice(-2).join('.')];
        document.cookie.split(';')
            .map((cookie) => cookie.split('=')[0].trim())
            .filter((name) => name.startsWith('ph_'))
            .forEach((name) => {
                domains.forEach((domain) => {
                    document.cookie = `${name}=; Max-Age=0; Path=/${domain ? `; Domain=${domain}` : ''}`;
                });
            });
    };

    const applyChoice = (choice) => {
        writeConsent(choice);
        banner.hidden = true;
        const posthog = window.posthog;
        if (!posthog) {
            return;
        }
        try {
            if (choice === 'granted') {
                posthog.set_config({ persistence: 'localStorage+cookie' });
                posthog.opt_in_capturing();
            } else {
                posthog.opt_out_capturing();
                posthog.set_config({ persistence: 'memory' });
                clearPosthogStorage();
            }
        } catch (_err) {
            // Analytics must never break the page.
        }
    };

    banner.querySelectorAll('[data-cookie-choice]').forEach((button) => {
        button.addEventListener('click', () => applyChoice(button.dataset.cookieChoice));
    });

    document.querySelectorAll('[data-cookie-settings]').forEach((button) => {
        button.addEventListener('click', () => {
            banner.hidden = false;
            banner.querySelector('[data-cookie-choice]').focus();
        });
    });

    if (readConsent() !== 'granted' && readConsent() !== 'denied') {
        banner.hidden = false;
    }
})();
