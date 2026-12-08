// Accessing environment variables
let config = {};
try {
    const response = await fetch('/api/config');
    config = await response.json();
} catch (error) {
  console.error("Could not load the constants from the .env file: ", error);
}

// When the page loads, we detect whether it’s a reload
const [navigationEntry] = performance.getEntriesByType('navigation');
const isReloading = navigationEntry && navigationEntry.type === 'reload';

// Storing the active session ids
let activeSessionIds = []

// Tells us whether we have already been notified of the session closure
let alreadyNotify = false;

// Detects whether we arrived via internal site navigation
let isInternalNavidation = false;

// Function that fills the activeSessionIds
const fillActiveSessionIds = () => {

    activeSessionIds = [];

    let speechAID = sessionStorage.getItem('speechAID');
    let translatorAID = sessionStorage.getItem('translatorAID');
    if (speechAID) activeSessionIds.push(speechAID);
    if (translatorAID) activeSessionIds.push(translatorAID);
}
fillActiveSessionIds();

// If we are arriving from a page reload and have open sessions, 
// we trigger a potential cancellation of the closure process is F5_CLOSE_SESSION === false
// The idea is that if it is configured to prevent session termination upon an F5 refresh, any requested session termination should be cancelled.
// This is not yet implemented; as it stands, the session would be terminated, but the sessionStorage would not be cleared, which would eventually lead to errors.
if (isReloading && activeSessionIds.length > 0) {
    if (config && config.F5_CLOSE_SESSION === 'false') { 
        fetch('/api/iagent/closure-cancel', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ activeSessionIds })
        }).catch(() => {});
    }
}

// We detect whether we arrived via a click, which means we are navigating internally
document.addEventListener('click', (event) => {
    const link = event.target.closest('a');
    if (link && link.href && link.host === window.location.host) {
        isInternalNavidation = true; 
    }
});


window.handleBeforeUnload = (event) => { 
    // If we are arriving from internal navigation
    if (isInternalNavidation) return;

    // We ask whether we really want to leave the page
    // Non-configurable message; it uses the browser's default one
    event.preventDefault();
    event.returnValue = ''; 

    // If we continue, we proceed to pagehide...
};

const notifySessionClosure = () => {
    if (isInternalNavidation) return;
    if (window.location.pathname === '/force-error') return;

    fillActiveSessionIds();

    if (activeSessionIds.length > 0 && !alreadyNotify) {
        alreadyNotify = true;
        const url = '/api/iagent/closure-notify';
        const payload = JSON.stringify({ event: 'browser_exit', activeSessionIds });
        const blob = new Blob([payload], { type: 'application/json' });

        // 1. Primero sendBeacon: Firefox lo envía a nivel de sistema al cerrar la ventana
        const sent = navigator.sendBeacon ? navigator.sendBeacon(url, blob) : false;

        // 2. Solo si sendBeacon devuelve false, usamos fetch con keepalive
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

const isMobileDevice = () => {
    return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent) 
           || (navigator.maxTouchPoints && navigator.maxTouchPoints > 2);
};

if (isMobileDevice()) {
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') {
            notifySessionClosure();
        }
    });
}

window.addEventListener('pagehide', notifySessionClosure);
window.addEventListener('beforeunload', window.handleBeforeUnload);
window.addEventListener('unload', notifySessionClosure);