export default class IAgent {

    #isUnloading = false;

    constructor(appName) {

        this.appName = appName;
        this.URL_PROXY = `${window.location.origin}/${appName}/api/iagent`;

        // Track page unload events to avoid redirecting to /force-error on aborted fetches
        window.addEventListener('beforeunload', () => { this.#isUnloading = true; });
        window.addEventListener('pagehide', () => { this.#isUnloading = true; });

        this.initAgent = this.initAgent.bind(this);
        this.createCustomModel = this.createCustomModel.bind(this);
        this.fixModelSystem = this.fixModelSystem.bind(this);
        this.sendMessage = this.sendMessage.bind(this);
        this.closureNotify = this.closureNotify.bind(this);
        this.exportHistory = this.exportHistory.bind(this);
    }


    // Private helper: redirect to the error screen and clear only the current app's session
    #errorHandler = (error) => {

        // Ignore aborted requests triggered by browser reload or navigation
        if (
            this.#isUnloading ||
            error?.name === 'AbortError' ||
            error?.message?.includes('Failed to fetch')
        ) return;

        // Remove only the session key mapped to this specific app instead of wiping all apps
        const storageKey = window.APP_CONFIG?.SESSION_ROUTES?.[this.appName];
        if (storageKey) sessionStorage.removeItem(storageKey);

        if (typeof window.markInternalNavigation === 'function') window.markInternalNavigation();
        
        if (window.handleBeforeUnload) window.removeEventListener('beforeunload', window.handleBeforeUnload);
        
        window.onbeforeunload = null;

        const message = error?.message || 'Unexpected error communicating with the AI agent.';
        window.location.href = `/force-error?msg=${encodeURIComponent(message)}`;
    };


    // Private helper: execute POST requests to the backend proxy with unified error handling
    async #postRequest(endpoint, payload) {

        const response = await fetch(`${this.URL_PROXY}/${endpoint}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        if (!response.ok) {

            let errorMessage = `HTTP Error ${response.status}`;

            try {

                const errorData = await response.json();
                errorMessage = errorData.details
                    ? `${errorData.error} : ${errorData.details}`
                    : (errorData.error || errorMessage);

            } catch {

                // Fallback if the server returned a non-JSON error response (e.g., HTML 502/504)
                errorMessage = `${errorMessage} : ${response.statusText}`;

            }
            throw new Error(errorMessage);
        }

        // Handle 204 No Content safely without calling response.json()
        return response.status !== 204 ? await response.json() : true;
    }


    // Initialize a new backend agent session and store its ID in sessionStorage
    async initAgent(key, mode = 'ContextLess') {

        try {

            const data = await this.#postRequest('init-agent', {
                mode,
                appName: this.appName
            });

            sessionStorage.setItem(key, data.sessionId);
            return data.sessionId;

        } catch (error) {
            this.#errorHandler(error);
        }
    }


    // Create a custom model configuration for the active session
    async createCustomModel(id, modelName, from, system, parameters) {

        try {

            return await this.#postRequest('create-custom-model', {
                sessionId: id,
                modelName,
                from,
                system,
                parameters
            });
        } catch (error) {
            this.#errorHandler(error);
        }
    }


    // Update the system prompt and parameters for an existing session model
    async fixModelSystem(id, system, parameters) {

        try {

            return await this.#postRequest('fix-model-system', {
                sessionId: id,
                system,
                parameters
            });
        } catch (error) {
            this.#errorHandler(error);
        }
    }


    // Send a prompt message to the AI agent and return the generated answer
    async sendMessage(id, text, typeText = 'chat', promptWrapperText = '', modelText = '') {

        try {

            const data = await this.#postRequest('send-message', {
                sessionId: id,
                message: text,
                type: typeText,
                promptWrapper: promptWrapperText,
                model: modelText
            });

            return data.answer;

        } catch (error) {
            this.#errorHandler(error);
        }
    }


    // Notify the backend to close one or more active sessions
    async closureNotify(sessionIds, event = 'manual_reset', immediate = true) {

        try {

            const activeSessionIds = Array.isArray(sessionIds) ? sessionIds : [sessionIds];

            return await this.#postRequest('closure-notify', {
                event,
                activeSessionIds,
                immediate
            });
        } catch (error) {
            this.#errorHandler(error);
        }
    }


    // Retrieve formatted conversation history for file export
    async exportHistory(sessionId) {
        
        try {
            return await this.#postRequest('export-history', { sessionId });
        } catch (error) {
            this.#errorHandler(error);
        }
    }
}