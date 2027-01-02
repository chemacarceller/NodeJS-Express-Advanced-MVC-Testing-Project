// Ensure cross-browser compatibility for the Web Speech Recognition API
const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

export default class SpeechAgent {

    // Initialize speech recognition and speech synthesis with configurable BCP-47 language tags
    constructor({ inputLanguage = 'es-ES', outputLanguage = 'es-ES' } = {}) {

        this.lang = outputLanguage;
        this.rate = 1;
        this.pitch = 1;
        this.voice = null;

        this.messageQueue = [];
        this.speaking = false;
        this.hearing = false;
        this.recognition = null;

        // Track intentional stops vs. browser automatic pauses (e.g., silence timeouts)
        this.#manualStop = false;

        if (!SpeechRecognition) console.warn("This browser does not support SpeechRecognition.");
        else {
            this.recognition = new SpeechRecognition();
            this.recognition.lang = inputLanguage;
            this.recognition.continuous = true;
            this.recognition.interimResults = true;
        }

        if (typeof window !== 'undefined') this.setVoice(outputLanguage);
    }

    #manualStop = false;


    // Update the speech recognition language
    setRecognitionLanguage = (language = 'es-ES') => {
        if (this.recognition) this.recognition.lang = language;
    };


    // Select the preferred speech synthesis voice matching the target language
    setVoice(language = 'es-ES', favouriteVoice = '') {

        if (typeof window === 'undefined' || !window.speechSynthesis) {
            console.warn("SpeechSynthesis is not supported in this environment.");
            return;
        }

        const langPrefix = language.split('-')[0].toLowerCase();

        const loadVoice = () => {

            const voices = window.speechSynthesis.getVoices();
            if (voices.length === 0) return;

            // Match exact locale first (e.g., 'es-ES'), then fallback to base language (e.g., 'es')
            const voicesInLanguage = voices.filter(v =>
                v.lang.toLowerCase() === language.toLowerCase() ||
                v.lang.toLowerCase().startsWith(langPrefix)
            );

            if (voicesInLanguage.length > 0) {

                const favorite = favouriteVoice
                    ? voicesInLanguage.find(v => v.name.toLowerCase().includes(favouriteVoice.toLowerCase()))
                    : null;
                this.voice = favorite || voicesInLanguage[0];

            } else console.warn(`No synthesis voices found for language: ${language}`);

        };

        loadVoice();

        if (window.speechSynthesis.onvoiceschanged !== undefined) window.speechSynthesis.onvoiceschanged = loadVoice;
        
    }


    // Queue a text fragment for speech synthesis playback
    speak(text) {

        if (typeof window === 'undefined' || !window.speechSynthesis) return;

        // Strip standalone dots while preserving natural sentence pacing
        const cleanText = text.replace(/\.+/g, '').trim();
        if (!cleanText) return;

        this.messageQueue.push(cleanText);

        if (!this.speaking) this.#processQueue();
        
    }


    // Immediately stop current speech playback and clear any queued fragments
    stopSpeaking() {

        this.messageQueue = [];
        this.speaking = false;
        if (typeof window !== 'undefined' && window.speechSynthesis) window.speechSynthesis.cancel();
    }


    // Private helper: sequentially process queued speech utterances
    #processQueue() {

        if (this.messageQueue.length === 0) {
            this.speaking = false;
            return;
        }

        this.speaking = true;
        const nextItem = this.messageQueue.shift();

        const utterance = new SpeechSynthesisUtterance(nextItem);
        utterance.lang = this.lang;
        utterance.rate = this.rate;
        utterance.pitch = this.pitch;
        if (this.voice) utterance.voice = this.voice;

        utterance.onend = () => this.#processQueue();
        utterance.onerror = () => this.#processQueue();

        window.speechSynthesis.speak(utterance);
    }


    // Stop active voice recognition gracefully
    stopHearing() {

        if (!this.recognition) return;
        this.#manualStop = true;
        try {
            this.recognition.stop();
        } catch {
            // Ignore InvalidStateError if recognition is already stopped
        }
    }


    // Toggle voice recognition and process dictated voice commands
    hear(onReturnText, onStateChange, onFinish) {

        if (!this.recognition) {
            console.error("SpeechRecognition is unavailable in this browser.");
            return;
        }

        let fixedText = "";

        if (!this.hearing) {

            this.#manualStop = false;
            onReturnText(fixedText);

            try {
                this.recognition.start();
            } catch (error) {
                console.error("Failed to start SpeechRecognition:", error);
                return;
            }
        } else {
            this.stopHearing();
            return;
        }

        this.recognition.onstart = () => {
            this.hearing = true;
            onStateChange?.(this.hearing);
        };

        this.recognition.onend = () => {
            this.hearing = false;
            onStateChange?.(this.hearing);
        };

        this.recognition.onerror = (event) => {

            // 'no-speech' and 'aborted' are normal lifecycle events during dictation resets
            if (event.error !== 'no-speech' && event.error !== 'aborted') console.error("SpeechRecognition error:", event.error);

        };

        this.recognition.onresult = (event) => {
            let provisionalText = "";
            let currentFixedText = "";

            for (let i = 0; i < event.results.length; ++i) {

                const result = event.results[i];
                if (!result || !result[0] || typeof result[0].transcript === 'undefined') continue;

                const rawTranscript = result[0].transcript;
                const normalized = rawTranscript.trim().toLowerCase();

                // Voice command: wipe entire dictated text and restart recognition buffer
                if (normalized === "borrar todo") {

                    fixedText = "";
                    onReturnText("");
                    this.recognition.abort();
                    setTimeout(() => {

                        if (!this.#manualStop) {

                            try {
                                this.recognition.start();
                            } catch {
                                // Ignore if already restarting
                            }
                        }
                    }, 150);
                    return;
                }

                if (result.isFinal) {

                    if (normalized.includes("punto y final")) {

                        // Voice command: finalize dictation and trigger automatic submission
                        const cleanText = rawTranscript.replace(/punto y final/gi, '').trim();
                        if (cleanText) currentFixedText += cleanText + ". ";
                        fixedText = currentFixedText;
                        onReturnText(fixedText);
                        this.stopHearing();
                        onFinish?.();
                        return;
                    } else if (normalized.includes("punto y aparte")) {

                        // Voice command: insert paragraph line break
                        const textBeforeCommand = rawTranscript.replace(/punto y aparte/gi, '').trim();
                        currentFixedText += (textBeforeCommand ? textBeforeCommand + ".\n" : ".\n");
                    } else currentFixedText += rawTranscript + " ";
                    
                } else {

                    // Exclude partial voice commands from provisional UI preview
                    if (!normalized.includes("punto y aparte") && !normalized.includes("borrar todo")) provisionalText += rawTranscript;
                    
                }
            }

            fixedText = currentFixedText;
            onReturnText(fixedText + provisionalText);
        };
    }
}