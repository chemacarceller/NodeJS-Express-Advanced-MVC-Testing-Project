import  IAgent from './iAgent.js';
import  SpeechAgent from './speechAgent.js';

// Intelligence agent and speech agent objects
const iAgent = new IAgent('speechAI');
const speechAgent = new SpeechAgent();   

// DOM page elements
const inputMessage = document.getElementById('inputMessage');
const btnVoice = document.getElementById('btnVoice');
const btnSend = document.getElementById('btnSend');
const outputResponse = document.getElementById('outputResponse');
const text2Voice = document.getElementById('Text2Voice');

// definition of an input event
const inputEvent = new Event('input', { bubbles: true });

// Declare the interval reference outside init() so it can be cleared safely
let sessionExpiredTimeoutSpeechAI = null;

// The init function is triggered when the page loads
async function init() {

    let speechAID = sessionStorage.getItem('speechAID');

    // Select all text inputs and textareas in the current view
    const fields = document.querySelectorAll('input[type="text"], textarea');
    const path = window.location.pathname;

    fields.forEach((field) => {

      // Use the id or the name as a unique identifier for the field in this path
      const identifier = field.id || field.name;
      if (!identifier) return;

      const storageKey = `ejs_draft_${path}_${identifier}`;

      // Automatically save each time the user types
      field.addEventListener('input', () => {
        sessionStorage.setItem(storageKey, field.value);
      });
    });

    if (!speechAID) { 

      speechAID = await iAgent.initAgent('speechAID', 'Normal');

      fields.forEach((field) => {

        // Use the id or the name as a unique identifier for the field in this path
        const identifier = field.id || field.name;
        if (!identifier) return;

        const storageKey = `ejs_draft_${path}_${identifier}`;
        sessionStorage.removeItem(storageKey);

      });

    } else {

      fields.forEach((field) => {

        // Use the id or the name as a unique identifier for the field in this path
        const identifier = field.id || field.name;
        if (!identifier) return;

        const storageKey = `ejs_draft_${path}_${identifier}`;

        // Restore the saved text when re-entering the path
        const storedvalue = sessionStorage.getItem(storageKey);
        if (storedvalue !== null) field.value = storedvalue;

      });
    }

    console.log("=> speechAI.js... speechAID = " + speechAID);

    // We read directly from window.APP_CONFIG (without a fetch to /api/config)
    const timeoutMs = Number(window.APP_CONFIG?.EXPIRED_SESSION_CLIENT_CHECK_TIMEOUT) || 10000;

    let isUnloading = false;
    window.addEventListener('beforeunload', () => { isUnloading = true; });
    window.addEventListener('pagehide', () => { isUnloading = true; });

    const checkSessionExpired = async () => {

        if (isUnloading) return;

        try {

            const response = await fetch('/api/iagent/expired-session-consult', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ sessionId: speechAID })
            });

            const data = await response.json();

            if (!response.ok) {
                throw new Error(data.error + " : " + data.details);
            }

            if (data.status === 'expired') {
                if (sessionExpiredTimeoutSpeechAI) {
                    clearInterval(sessionExpiredTimeoutSpeechAI);
                    sessionExpiredTimeoutSpeechAI = null;
                }
                sessionStorage.removeItem('speechAID');
                if (window.handleBeforeUnload) window.removeEventListener('beforeunload', window.handleBeforeUnload);
                window.onbeforeunload = null;
                window.location.href = `/force-error?msg=${encodeURIComponent(data.msg)}`;
            }
        } catch (error) {
            if (isUnloading || error.name === 'AbortError' || error.message.includes('Failed to fetch')) {
                return;
            }

            if (sessionExpiredTimeoutSpeechAI) {
                clearInterval(sessionExpiredTimeoutSpeechAI);
                sessionExpiredTimeoutSpeechAI = null;
            }
            if (window.handleBeforeUnload) window.removeEventListener('beforeunload', window.handleBeforeUnload);
            window.onbeforeunload = null;
            window.location.href = `/force-error?msg=${encodeURIComponent(error.message)}`;
        }
    };

    // 1. Check immediately upon entering the route (0s wait)
    await checkSessionExpired();

    // 2. Continue checking every 10 seconds while staying on the route
    if (sessionExpiredTimeoutSpeechAI) {
        clearInterval(sessionExpiredTimeoutSpeechAI);
    }
    sessionExpiredTimeoutSpeechAI = setInterval(checkSessionExpired, timeoutMs);
}


document.addEventListener('DOMContentLoaded', async () => {

  // We do not enable the buttons until the init() method has been executed.
  btnSend.disabled = true; btnVoice.disabled = true;
  try { await init(); }
  catch (error) { }
  btnSend.disabled = false; btnVoice.disabled = false;

  // Event capture ...
  // I click the submit button
  btnSend.addEventListener('click', async () => {

    // We stop listening
    speechAgent.stopHearing();

    // Indicate that we are thinking, disable the button to prevent it from being pressed again,
    // and disable the input text box to prevent any further text from being added.
    outputResponse.value = "Thinking...";
    btnSend.disabled = true; 
    inputMessage.disabled = true; 

  // Get the message to be sent
    const message = inputMessage.value.trim();
  
    if (message === "") {
      inputMessage.placeholder = "Please write a message before sending.";
      return;
    }
  
    // We make the request by sending the message, receive the response, and add a space to it 
    // so that it can be played back up to the very last word, and trigger the input event on that text box
    outputResponse.value = await iAgent.sendMessage(sessionStorage.getItem('speechAID'), message);
    outputResponse.value += " ";
    outputResponse.dispatchEvent(inputEvent);

    // We enable the button and the input message box, having cleared the latter.
    btnSend.disabled = false;
    inputMessage.disabled = false;  
    inputMessage.value = "";
    inputMessage.dispatchEvent(inputEvent);

  });


  // Capture the input event
  // Text begins to appear in the response text box   
  outputResponse.addEventListener('input', (e) => {

    let lastReadPosition = 0;  
    const fullText = outputResponse.value;

    lastReadPosition = fullText.length > lastReadPosition ? lastReadPosition : fullText.length;

    if (fullText.length < lastReadPosition) {
      lastReadPosition = fullText.length;
      return;
    }

    // Detects whether the last entered character is a read trigger (space, period, comma, line break)
    const lastCharacter = fullText.slice(-1);

    if ([' ', '.', ',', '\n'].includes(lastCharacter)) {
    
      const newFragment = fullText.substring(lastReadPosition).trim();

      // We reproduce the text
      if ((text2Voice.checked) && (newFragment.length > 0)) speechAgent.speak(newFragment);

      // Updates the pointer to track how far we have read
      lastReadPosition = fullText.length;
    }
  });

  // If the user deletes text manually, we reset the read pointer.
  outputResponse.addEventListener('keydown', (e) => {
    if (e.key === 'Backspace' || e.key === 'Delete') setTimeout(() => { lastReadPosition = outputResponse.value.length; }, 10);
  });

  // We launch the microphone listener
  btnVoice.addEventListener('click', () => speechAgent.hear(onReturnText, onStateChange, onFinish));

  // Methods to pass to the `hear` function of the microphone listener, in order to keep the code decoupled (callback functions)
  const onReturnText = text => {
    inputMessage.value = text;
    inputMessage.scrollTop = inputMessage.scrollHeight;
  }

  const onStateChange = hearing => {
    if (!btnVoice) return; 
    if (hearing) {
      btnVoice.textContent = "Stop Dictation";
      btnVoice.classList.add('hearing');
    } else {
      btnVoice.textContent = "Start Dictation";
      btnVoice.classList.remove('hearing');    
    }
  }

  const onFinish = () => btnSend.click();

});