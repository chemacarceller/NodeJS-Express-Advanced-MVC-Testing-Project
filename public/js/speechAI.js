import IAgent from './iAgent.js';
import SpeechAgent from './speechAgent.js';

// Intelligence agent and speech agent instances
const iAgent = new IAgent('speechAI');
const speechAgent = new SpeechAgent();

// Main UI DOM elements
const inputMessage = document.getElementById('inputMessage');
const btnVoice = document.getElementById('btnVoice');
const estadoMic = document.getElementById('estado-mic');
const btnSend = document.getElementById('btnSend');
const btnNewSession = document.getElementById('btnNewSession');
const outputResponse = document.getElementById('outputResponse');
const text2Voice = document.getElementById('Text2Voice');

// Confirmation modal DOM elements
const confirmModal = document.getElementById('confirmNewSessionModal');
const btnCancelNewSession = document.getElementById('btnCancelNewSession');
const btnConfirmNewSession = document.getElementById('btnConfirmNewSession');
const btnSaveChat = document.getElementById('btnSaveChat');

// Export the current conversation history as a downloadable .txt file
async function downloadConversation() {

    const currentSessionId = sessionStorage.getItem('speechAID');
    if (!currentSessionId) return;

    setControlsDisabled(true);

    try {

        const result = await iAgent.exportHistory(currentSessionId);
        if (!result || !result.content) return;

        // Create a plain-text Blob and trigger automatic file download
        const blob = new Blob([result.content], { type: 'text/plain;charset=utf-8' });
        const downloadUrl = URL.createObjectURL(blob);

        const tempLink = document.createElement('a');
        tempLink.href = downloadUrl;
        tempLink.download = result.fileName || `${currentSessionId}.txt`;
        document.body.appendChild(tempLink);
        tempLink.click();

        // Clean up temporary DOM link and object URL
        document.body.removeChild(tempLink);
        URL.revokeObjectURL(downloadUrl);

    } catch (error) {
        console.error("Error exporting conversation:", error);
    } finally {
        setControlsDisabled(false);
    }
}


// Synthetic input event to trigger draft auto-save and text-to-speech playback
const inputEvent = new Event('input', { bubbles: true });


// State and control variables
let sessionExpiredTimeoutSpeechAI = null;
let isUnloading = false;
let lastReadPosition = 0;


// Track page unload events to prevent false-positive network error redirects
window.addEventListener('beforeunload', () => { isUnloading = true; });
window.addEventListener('pagehide', () => { isUnloading = true; });


// Helper: enable or disable interactive UI controls during async operations
const setControlsDisabled = (disabled) => {

    btnSend.disabled = disabled;
    btnVoice.disabled = disabled;
    if (btnNewSession) btnNewSession.disabled = disabled;
    if (btnSaveChat) btnSaveChat.disabled = disabled;
    inputMessage.disabled = disabled;
};


// Helper: select all text inputs and textareas in the current view
const getDraftFields = () => document.querySelectorAll('input[type="text"], textarea');


// Helper: remove all saved field drafts for the current route from sessionStorage
const clearDrafts = () => {

    const path = window.location.pathname;
    getDraftFields().forEach((field) => {
        const identifier = field.id || field.name;
        if (identifier) sessionStorage.removeItem(`ejs_draft_${path}_${identifier}`);
    });
};


// Helper: restore previously saved field drafts from sessionStorage
const restoreDrafts = () => {

    const path = window.location.pathname;
    getDraftFields().forEach((field) => {
        const identifier = field.id || field.name;
        if (!identifier) return;
        const storedValue = sessionStorage.getItem(`ejs_draft_${path}_${identifier}`);
        if (storedValue !== null) field.value = storedValue;
    });
};


// Helper: attach input listeners to auto-save field values into sessionStorage
const bindDraftAutoSave = () => {

    const path = window.location.pathname;
    getDraftFields().forEach((field) => {
        const identifier = field.id || field.name;
        if (!identifier || field.dataset.draftBound) return;
        field.dataset.draftBound = 'true';
        field.addEventListener('input', () => {
            sessionStorage.setItem(`ejs_draft_${path}_${identifier}`, field.value);
        });
    });
};


// Helper: safely redirect to the error screen without triggering exit prompts or closure notifications
const redirectToForceError = (message) => {

    if (sessionExpiredTimeoutSpeechAI) {
        clearInterval(sessionExpiredTimeoutSpeechAI);
        sessionExpiredTimeoutSpeechAI = null;
    }

    if (typeof window.markInternalNavigation === 'function') window.markInternalNavigation();

    if (window.handleBeforeUnload) window.removeEventListener('beforeunload', window.handleBeforeUnload);
    
    window.onbeforeunload = null;

    window.location.href = `/force-error?msg=${encodeURIComponent(message)}`;
};


// Periodically consult the server to verify if the active agent session has expired
const checkSessionExpired = async () => {

    const currentSessionId = sessionStorage.getItem('speechAID');
    if (isUnloading || !currentSessionId) return;

    try {

        const response = await fetch('/api/iagent/expired-session-consult', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sessionId: currentSessionId })
        });

        const data = await response.json();

        if (!response.ok) throw new Error(`${data.error} : ${data.details}`);

        // Redirect to the error screen if the session expired on the backend
        if (data.status === 'expired') {
            sessionStorage.removeItem('speechAID');
            redirectToForceError(data.msg);
        }

    } catch (error) {

        // Ignore aborted requests caused by page navigation or reload
        if (isUnloading || error.name === 'AbortError' || error.message.includes('Failed to fetch')) return;

        redirectToForceError(error.message);
    }
};


// Initialize a new agent session or restore an existing one on page load
async function init() {

    bindDraftAutoSave();

    let speechAID = sessionStorage.getItem('speechAID');

    if (!speechAID) {

        speechAID = await iAgent.initAgent('speechAID', 'Normal');
        clearDrafts();
    } else restoreDrafts();

    console.log("=> speechAI.js... speechAID = " + speechAID);

    const timeoutMs = Number(window.APP_CONFIG?.EXPIRED_SESSION_CLIENT_CHECK_TIMEOUT) || 10000;

    // Perform an immediate session validity check upon entering the route
    await checkSessionExpired();

    // Schedule periodic session checks while the user stays on this view
    if (sessionExpiredTimeoutSpeechAI) clearInterval(sessionExpiredTimeoutSpeechAI);
    sessionExpiredTimeoutSpeechAI = setInterval(checkSessionExpired, timeoutMs);
}


// Permanently close the current session on the server and initialize a fresh one
async function executeNewSession() {

    speechAgent.stopHearing();
    speechAgent.stopSpeaking();
    setControlsDisabled(true);

    const previousOutput = outputResponse.value;
    outputResponse.value = "Closing current session and starting a new one...";

    try {

        // Stop the expiration polling interval for the previous session
        if (sessionExpiredTimeoutSpeechAI) {
            clearInterval(sessionExpiredTimeoutSpeechAI);
            sessionExpiredTimeoutSpeechAI = null;
        }

        // Request immediate closure of the current session through the IAgent helper
        const oldSessionId = sessionStorage.getItem('speechAID');
        if (oldSessionId) await iAgent.closureNotify(oldSessionId, 'manual_reset', true);

        // Clear local storage and reset UI fields
        sessionStorage.removeItem('speechAID');
        clearDrafts();
        inputMessage.value = "";
        outputResponse.value = "";
        lastReadPosition = 0;

        // Initialize a fresh session
        await init();

    } catch (error) {

        console.error("Error starting new session:", error);
        outputResponse.value = previousOutput || "Error starting a new session. Please try again.";

    } finally {

        setControlsDisabled(false);
        inputMessage.focus();
    }
}


// Bootstrap view logic and bind UI event listeners
async function bootstrapView() {

    // Keep controls disabled until initialization completes
    setControlsDisabled(true);
    try {
        await init();
    } catch (error) {
        console.error("Initialization error:", error);
    }
    setControlsDisabled(false);

    if (btnSaveChat) btnSaveChat.addEventListener('click', downloadConversation);

    // Handle message submission to the AI agent
    btnSend.addEventListener('click', async () => {

        speechAgent.stopHearing();
        speechAgent.stopSpeaking();

        const message = inputMessage.value.trim();
        if (message === "") {
            inputMessage.placeholder = "Please write a message before sending.";
            inputMessage.focus();
            return;
        }

        setControlsDisabled(true);
        outputResponse.value = "Thinking...";
        lastReadPosition = 0;

        try {

            const responseText = await iAgent.sendMessage(sessionStorage.getItem('speechAID'), message);

            // Append a trailing space to ensure the final word triggers text-to-speech playback
            outputResponse.value = responseText + " ";
            outputResponse.dispatchEvent(inputEvent);

            // Clear input box and sync sessionStorage draft
            inputMessage.value = "";
            inputMessage.dispatchEvent(inputEvent);

        } catch (error) {

            console.error("Send message error:", error);
            outputResponse.value = "Error communicating with the AI agent.";

        } finally {

            setControlsDisabled(false);
            inputMessage.focus();

        }
    });


    // Confirmation modal event listeners for starting a new session
    if (btnNewSession && confirmModal) {

        // Open confirmation modal
        btnNewSession.addEventListener('click', () => {
            speechAgent.stopHearing();
            confirmModal.showModal();
        });

        // Cancel and close modal
        btnCancelNewSession.addEventListener('click', () => {
            confirmModal.close();
        });

        // Close modal when clicking outside the dialog box (backdrop)
        confirmModal.addEventListener('click', (e) => {
            if (e.target === confirmModal) confirmModal.close();
        });

        // Confirm and start a new session
        btnConfirmNewSession.addEventListener('click', async () => {
            confirmModal.close();
            await executeNewSession();
        });
    }


    // Stream text-to-speech playback as words/sentences appear in the output box
    outputResponse.addEventListener('input', () => {

        const fullText = outputResponse.value;

        if (fullText.length < lastReadPosition) {
            lastReadPosition = fullText.length;
            return;
        }

        // Trigger speech synthesis on word or sentence boundaries
        const lastCharacter = fullText.slice(-1);

        if ([' ', '.', ',', '\n'].includes(lastCharacter)) {

            const newFragment = fullText.substring(lastReadPosition).trim();

            if (text2Voice.checked && newFragment.length > 0) speechAgent.speak(newFragment);

            // Advance the read pointer to the current end of text
            lastReadPosition = fullText.length;
        }
    });


    // Reset the read pointer if text is manually deleted
    outputResponse.addEventListener('keydown', (e) => {        
        if (e.key === 'Backspace' || e.key === 'Delete') setTimeout(() => { lastReadPosition = outputResponse.value.length; }, 10);
    });


    // Speech recognition callback: populate input textarea with transcribed text and sync draft
    const onReturnText = (text) => {

        inputMessage.value = text;
        inputMessage.scrollTop = inputMessage.scrollHeight;
        inputMessage.dispatchEvent(inputEvent);
    };


    // Speech recognition callback: update microphone button text and active state
    const onStateChange = (hearing) => {

        if (!btnVoice) return;
        if (hearing) {

            if (estadoMic) estadoMic.textContent = "Stop Dictation";
            btnVoice.classList.add('hearing');

        } else {

            if (estadoMic) estadoMic.textContent = "Start Dictation";
            btnVoice.classList.remove('hearing');

        }
    };


    // Speech recognition callback: automatically submit message when dictation finishes
    const onFinish = () => btnSend.click();

    // Start speech-to-text microphone listener
    btnVoice.addEventListener('click', () => speechAgent.hear(onReturnText, onStateChange, onFinish));
}


// Ensure bootstrap runs reliably whether the DOM is still loading or already ready
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bootstrapView);
else bootstrapView();