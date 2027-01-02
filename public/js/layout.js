// Retrieve server-exposed configuration from window.APP_CONFIG (defined in layout.ejs)
const config = window.APP_CONFIG || { 

    F5_CLOSE_SESSION: false, 
    EXPIRED_SESSION_CLIENT_CHECK_TIMEOUT: 10000, 
    IS_RELOADING: false,
    SESSION_ROUTES: {}

};


// Extract all sessionStorage keys defined in the centralized SESSION_ROUTES dictionary
const sessionKeys = Object.values(config.SESSION_ROUTES);


// Stores currently active session IDs
let activeSessionIds = [];


// Control flags
let alreadyNotify = false;
let isInternalNavigation = false;
let isVerifying = false;


// Flag to track if F5 / Ctrl+R / Cmd+R was pressed to suppress the exit prompt when F5_CLOSE_SESSION is false
let isF5Pressed = false;


// Clean up any pending closure flag if we landed on the error screen
if (window.location.pathname === '/force-error') sessionStorage.removeItem('pendingClosureNotify');


// Dynamically load all active session IDs registered in SESSION_ROUTES
const fillActiveSessionIds = () => {

    activeSessionIds = sessionKeys
    .map(key => sessionStorage.getItem(key))
    .filter(Boolean);

};


// Notify the server of a session closure during the pagehide event (server waits 10s before closing)
const notifySessionClosure = () => {

    if (isInternalNavigation || isF5Pressed) return;
    if (window.location.pathname === '/force-error') return;

    fillActiveSessionIds();

    if (activeSessionIds.length > 0 && !alreadyNotify) {

        alreadyNotify = true;
        sessionStorage.setItem('pendingClosureNotify', 'true');
        const url = '/api/iagent/closure-notify';
        const payload = JSON.stringify({ event: 'browser_exit', activeSessionIds });
        const blob = new Blob([payload], { type: 'application/json' });

        // Prefer sendBeacon for reliable delivery during page unload, fallback to fetch with keepalive
        const sent = navigator.sendBeacon ? navigator.sendBeacon(url, blob) : false;

        if (!sent) {

            fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: payload,
                keepalive: true
            }).catch(() => {});
        }
    }
};


// Cancel pending session closure if the user returns to the tab before the 10s server timeout expires
const cancelSessionClosure = () => {

    fillActiveSessionIds();

    if (activeSessionIds.length > 0 && alreadyNotify) {

        alreadyNotify = false;
        sessionStorage.removeItem('pendingClosureNotify');

        // Notify Node.js backend to clear the expiration timeout
        fetch('/api/iagent/closure-cancel', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ event: 'browser_return', activeSessionIds }),
            keepalive: true
        })
        .then((response) => response.ok ? response.json() : null)
        .then((data) => {
            if (data && Array.isArray(data.cancelledIds)) {
                // Automatically remove any storage key whose session ID is no longer active on the server
                sessionKeys.forEach((key) => {
                    const storedId = sessionStorage.getItem(key);
                    if (storedId && !data.cancelledIds.includes(storedId)) {
                        sessionStorage.removeItem(key);
                    }
                });
                fillActiveSessionIds();
            }
        })
        .catch(() => {});
    }
};


// Handle the beforeunload event to warn the user before leaving with active sessions
window.handleBeforeUnload = (event) => {

    // Do not prompt during internal navigation or when reloading with F5_CLOSE_SESSION disabled
    if (isInternalNavigation || isF5Pressed) return;
    if (window.location.pathname === '/force-error') return;

    fillActiveSessionIds();
    if (activeSessionIds.length === 0) return;

    event.preventDefault();
    event.returnValue = '';
};


// Helper for programmatic internal navigation (e.g., window.location.href triggered by scripts)
window.markInternalNavigation = () => {
    isInternalNavigation = true;
};


// --- Event Listeners ---


// Detect F5 or Ctrl+R / Cmd+R keystrokes to suppress the beforeunload confirmation dialog
document.addEventListener('keydown', (event) => {

    const isRefreshKey = event.key === 'F5' || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'r');

    if (isRefreshKey && config.F5_CLOSE_SESSION === false) {
        isF5Pressed = true;
        setTimeout(() => { isF5Pressed = false; }, 1000);
    }
});


// Detect clicks on internal links to bypass exit warnings without an arbitrary timeout
document.addEventListener('click', (event) => {

    // Ignore if default behavior was already prevented by another script
    if (event.defaultPrevented) return;

    const link = event.target.closest('a');
    if (!link) return;

    const rawHref = link.getAttribute('href');
    if (
        rawHref &&
        !rawHref.startsWith('#') &&
        !rawHref.startsWith('javascript:') &&
        link.host === window.location.host &&
        link.target !== '_blank' &&
        !link.hasAttribute('download')
    ) {
        isInternalNavigation = true;
    }
});


// Detect internal form submissions (supports slow uploads like audio/PDF without expiring prematurely)
document.addEventListener('submit', (event) => {

    if (event.defaultPrevented) return;

    const form = event.target;
    if (!form.target || form.target === '_self') isInternalNavigation = true;

});


// Dynamically verify the session associated with the current route
const verifyTabSessionsOnReturn = async () => {

    const path = window.location.pathname.replace(/\/$/, '') || '/';
    if (path === '/force-error' || isVerifying) return;
    isVerifying = true;

    try {

        // Match exact route segment or subroute against the configured SESSION_ROUTES dictionary
        const matchedEntry = Object.entries(config.SESSION_ROUTES).find(([routeSegment]) => {

            const cleanSegment = routeSegment.replace(/^\/+|\/+$/g, '');

            if (!cleanSegment) return path === '/';
            
            return path === `/${cleanSegment}` || path.startsWith(`/${cleanSegment}/`);
        });

        // Exit if the current route has no associated session
        if (!matchedEntry) return;

        const [ , storageKey ] = matchedEntry;
        const sessionId = sessionStorage.getItem(storageKey);

        if (!sessionId) return;

        // Check with the backend if the session is still valid
        const response = await fetch('/api/iagent/expired-session-consult', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sessionId })
        });

        if (!response.ok) return;

        const data = await response.json();
        if (data.status === 'expired') {

            // Clear expired session and disable exit prompt before redirecting to the error page
            sessionStorage.removeItem(storageKey);
            if (window.handleBeforeUnload) window.removeEventListener('beforeunload', window.handleBeforeUnload);
            window.onbeforeunload = null;
            window.location.href = `/force-error?msg=${encodeURIComponent(data.msg)}`;
        }
    } catch (error) {
        // Ignore transient network errors
    } finally {
        isVerifying = false;
    }
};


// Cancel pending closures and verify the active route session when returning to the tab
document.addEventListener('visibilitychange', () => {

    if (document.visibilityState === 'visible') {
        if (alreadyNotify && config.F5_CLOSE_SESSION === false) cancelSessionClosure();
        verifyTabSessionsOnReturn();
    }
});


// Ignore pagehide if the browser is only suspending the page into bfcache (e.g., Back/Forward navigation)
window.addEventListener('pagehide', (event) => {

    if (event.persisted) return;
    notifySessionClosure();
});


window.addEventListener('beforeunload', window.handleBeforeUnload);


// Reset navigation and notification flags when the page is restored (e.g., from bfcache)
window.addEventListener('pageshow', () => {

    isInternalNavigation = false;
    isF5Pressed = false;
    alreadyNotify = false;
});


// Highlight the active link in the navigation bar
const highlightActiveNav = () => {

    // Normalize current path by removing trailing slash (unless it's the root '/')
    const currentPath = window.location.pathname.replace(/\/$/, '') || '/';

    document.querySelectorAll('nav a').forEach((link) => {

        const linkPath = link.pathname.replace(/\/$/, '') || '/';

        // For Home ('/'), require an exact match so it doesn't highlight on every route
        if (linkPath === '/') {
            if (currentPath === '/') {
                link.classList.add('active');
            }
        } 
        // For all other sections, highlight on exact match or if it's a subroute (e.g., /users/123)
        else if (currentPath === linkPath || currentPath.startsWith(linkPath + '/')) link.classList.add('active');
    });
};


// Initialize active navigation link and load active session IDs on script load
highlightActiveNav();
fillActiveSessionIds();