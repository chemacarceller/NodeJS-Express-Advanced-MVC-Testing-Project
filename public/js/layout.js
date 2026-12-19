// We extract the variables exposed by the server.
// We retrieve them from window.APP_CONFIG, which was created in the layout.ejs file.
const config = window.APP_CONFIG || { F5_CLOSE_SESSION: false, EXPIRED_SESSION_CLIENT_CHECK_TIMEOUT:10000, IS_RELOADING: false };

// Stores the sessions active by now
let activeSessionIds = [];

// Flags used in the code...
let alreadyNotify = false;
let isInternalNavigation = false;

// Flag used to determine whether the user has pressed F5; if the session is not going to be closed, do not ask whether they want to exit.
let isF5Pressed = false; 


// Helper method to load active sessions
const fillActiveSessionIds = () => {
    activeSessionIds = [];
    const speechAID = sessionStorage.getItem('speechAID');
    const translatorAID = sessionStorage.getItem('translatorAID');
    if (speechAID) activeSessionIds.push(speechAID);
    if (translatorAID) activeSessionIds.push(translatorAID);
};


// Helper method to notify Session Closure in the pagehide and unload event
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


// Helper method to cancel Session Closure (e.g., when mobile user returns to the tab before 10s)
const cancelSessionClosure = () => {

    fillActiveSessionIds();

    if (activeSessionIds.length > 0 && alreadyNotify) {

        alreadyNotify = false;
        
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

    fillActiveSessionIds();
    if (activeSessionIds.length === 0) return;

    event.preventDefault();
    event.returnValue = '';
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
        setTimeout(() => { isInternalNavigation = false; }, 1000);
    }
});

// By Mobile devices...
if (isMobileDevice()) {
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') {
            notifySessionClosure();
        } else if (document.visibilityState === 'visible') {
            cancelSessionClosure();
        }
    });
}


window.addEventListener('pagehide', notifySessionClosure);
window.addEventListener('beforeunload', window.handleBeforeUnload);
window.addEventListener('unload', notifySessionClosure);

fillActiveSessionIds();