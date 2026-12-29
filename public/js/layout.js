// We extract the variables exposed by the server.
// We retrieve them from window.APP_CONFIG, which was created in the layout.ejs file.
const config = window.APP_CONFIG || { F5_CLOSE_SESSION: false, EXPIRED_SESSION_CLIENT_CHECK_TIMEOUT: 10000, IS_RELOADING: false };

// Stores the sessions active by now
let activeSessionIds = [];

// Flags used in the code...
let alreadyNotify = false;
let isInternalNavigation = false;
let isVerifying = false;

// Flag used to determine whether the user has pressed F5; if the session is not going to be closed, do not ask whether they want to exit.
let isF5Pressed = false;

// Clean up any pending closure flag if we landed on the error screen
if (window.location.pathname === '/force-error') {
    sessionStorage.removeItem('pendingClosureNotify');
}

// Helper method to load active sessions
const fillActiveSessionIds = () => {
    activeSessionIds = [];
    const speechAID = sessionStorage.getItem('speechAID');
    const translatorAID = sessionStorage.getItem('translatorAID');
    if (speechAID) activeSessionIds.push(speechAID);
    if (translatorAID) activeSessionIds.push(translatorAID);
};

// Helper method to notify Session Closure in the pagehide event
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

// Detects whether the user is browsing from a mobile phone or a tablet, returning true
const isMobileDevice = () => {
    return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent)
        || (navigator.maxTouchPoints && navigator.maxTouchPoints > 2);
};

// Helper method to cancel Session Closure (e.g., when user returns to the tab before 10s)
const cancelSessionClosure = () => {

    fillActiveSessionIds();

    if (activeSessionIds.length > 0 && alreadyNotify) {

        alreadyNotify = false;
        sessionStorage.removeItem('pendingClosureNotify');

        // Notify Node.js to clear the 10-second timeout
        fetch('/api/iagent/closure-cancel', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ event: 'browser_return', activeSessionIds }),
            keepalive: true
        })
        .then((response) => response.ok ? response.json() : null)
        .then((data) => {
            if (data && Array.isArray(data.cancelledIds)) {

                const speechAID = sessionStorage.getItem('speechAID');
                const translatorAID = sessionStorage.getItem('translatorAID');

                // If the session was already closed on the server (not in cancelledIds), clean it up immediately
                if (speechAID && !data.cancelledIds.includes(speechAID)) sessionStorage.removeItem('speechAID');
                if (translatorAID && !data.cancelledIds.includes(translatorAID)) sessionStorage.removeItem('translatorAID');

                fillActiveSessionIds();
            }
        })
        .catch(() => {});
    }
};

// Function that handles the beforeunload event
window.handleBeforeUnload = (event) => {

    // If it is internal navigation, or if F5 was pressed with F5_CLOSE_SESSION set to false, do not disturb the user
    if (isInternalNavigation || isF5Pressed) return;
    if (window.location.pathname === '/force-error') return;

    fillActiveSessionIds();
    if (activeSessionIds.length === 0) return;

    event.preventDefault();
    event.returnValue = '';
};

// Helper for programmatic internal navigation (e.g., window.location.href from buttons/scripts)
window.markInternalNavigation = () => {
    isInternalNavigation = true;
};

// AddEventListeners....

// Detect if the user presses F5 or Ctrl+R / Cmd+R, in order to avoid showing the exit popup in handleBeforeUnload
document.addEventListener('keydown', (event) => {
    const isRefreshKey = event.key === 'F5' || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'r');
    if (isRefreshKey && config.F5_CLOSE_SESSION === false) {
        isF5Pressed = true;
        setTimeout(() => { isF5Pressed = false; }, 1000);
    }
});

// Detect clicks on internal links
document.addEventListener('click', (event) => {
    const link = event.target.closest('a');
    if (
        link &&
        link.href &&
        link.host === window.location.host &&
        link.target !== '_blank' &&
        !link.getAttribute('href').startsWith('#')
    ) {
        isInternalNavigation = true;
        setTimeout(() => { isInternalNavigation = false; }, 1500);
    }
});

// Detect internal form submissions
document.addEventListener('submit', (event) => {
    const form = event.target;
    if (!form.target || form.target === '_self') {
        isInternalNavigation = true;
        setTimeout(() => { isInternalNavigation = false; }, 1500);
    }
});

// Check immediately ONLY the session belonging to the current view
const verifyTabSessionsOnReturn = async () => {
    const path = window.location.pathname;
    if (path === '/force-error' || isVerifying) return;
    isVerifying = true;

    try {
        // Determine which session belongs to the current view
        let currentSession = null;
        if (path.includes('speech')) {
            currentSession = { key: 'speechAID', id: sessionStorage.getItem('speechAID') };
        } else if (path.includes('translator')) {
            currentSession = { key: 'translatorAID', id: sessionStorage.getItem('translatorAID') };
        }

        // Do nothing if this route has no active session associated
        if (!currentSession || !currentSession.id) return;

        const response = await fetch('/api/iagent/expired-session-consult', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sessionId: currentSession.id })
        });

        if (!response.ok) return;

        const data = await response.json();
        if (data.status === 'expired') {
            sessionStorage.removeItem(currentSession.key);
            if (window.handleBeforeUnload) {
                window.removeEventListener('beforeunload', window.handleBeforeUnload);
            }
            window.onbeforeunload = null;
            window.location.href = `/force-error?msg=${encodeURIComponent(data.msg)}`;
        }
    } catch (error) {
        // Ignore transient network errors
    } finally {
        isVerifying = false;
    }
};

// When returning to a background tab, cancel pending closures and verify the current route session immediately
document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
        if (alreadyNotify) {
            cancelSessionClosure();
        }
        verifyTabSessionsOnReturn();
    }
});

// Ignore pagehide if the browser is only suspending the page into bfcache (e.g., switching tabs/history)
window.addEventListener('pagehide', (event) => {
    if (event.persisted) return;
    notifySessionClosure();
});

window.addEventListener('beforeunload', window.handleBeforeUnload);

// Reset flags when the page is restored (e.g., Back/Forward button)
window.addEventListener('pageshow', () => {
    isInternalNavigation = false;
    isF5Pressed = false;
    alreadyNotify = false;
});

fillActiveSessionIds();