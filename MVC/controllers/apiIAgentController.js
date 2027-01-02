const HOST_IAGENT = process.env.HOST_IAGENT || '127.0.0.1';
const PORT_IAGENT = process.env.PORT_IAGENT || '4500';
const PRIVATE_AGENT_URL = `http://${HOST_IAGENT}:${PORT_IAGENT}/api`;

// In-memory map to store active expiration timers keyed by sessionId
const pendingClosures = new Map();

// Grace period before permanently closing sessions after browser/tab exit (10 seconds)
const GRACE_PERIOD_MS = 10000;

class ApiIAgentController {

    constructor() {}


    // Initialize a new AI agent session
    async initAgent(req, res) {

        try {

            const { mode, appName } = req.body;
            const { data, status } = await this.#forwardToAgent('init-agent', {
                mode: mode || 'NormalDB',
                appName: appName || 'NotDefinedApp'
            });

            return res.status(200).json({
                success: true,
                message: 'Intelligence Agent successfully initialized',
                sessionId: data.sessionId,
                status
            });

        } catch (error) {
            return this.#handleError(res, error, 'Error in the Agent API Controller Module: Failed to initialize the agent');
        }
    }


    // Create a custom model configuration for an active session
    async createCustomModel(req, res) {

        try {

            const { sessionId, modelName, from, system, parameters } = req.body;
            const { status } = await this.#forwardToAgent('create-custom-model', {
                sessionId,
                modelName,
                from,
                system,
                parameters
            });

            return res.status(200).json({
                success: true,
                message: 'Model created successfully',
                status
            });

        } catch (error) {
            return this.#handleError(res, error, 'Error in the Agent API Controller Module: Failed to create custom model');
        }
    }


    // Update the system prompt and parameters for an existing model
    async fixModelSystem(req, res) {

        try {

            const { sessionId, system, parameters } = req.body;
            const { status } = await this.#forwardToAgent('fix-model-system', {
                sessionId,
                system,
                parameters
            });

            return res.status(200).json({
                success: true,
                message: 'Model fixed successfully',
                status
            });

        } catch (error) {
            return this.#handleError(res, error, 'Error in the Agent API Controller Module: Failed to fix the model');
        }
    }


    // Forward a user prompt to the AI agent and return its response
    async sendMessage(req, res) {

        try {

            const { sessionId, message, type, promptWrapper, model } = req.body;
            const { data, status } = await this.#forwardToAgent('send-message', {
                sessionId,
                message,
                type,
                promptWrapper,
                model
            });

            return res.status(200).json({
                success: true,
                message: 'Message sent successfully',
                answer: data.answer,
                status
            });

        } catch (error) {
            return this.#handleError(res, error, 'Error in the Agent API Controller Module: Failed to send the message');
        }
    }


    // Check if an agent session has expired on the private AI service
    async expiredSessionConsult(req, res) {

        try {

            const { sessionId } = req.body;

            // If the session is currently in the 10-second grace period, consider it still active
            if (pendingClosures.has(sessionId)) {
                return res.status(200).json({
                    success: true,
                    msg: 'Session is in grace period',
                    status: 'active'
                });
            }

            const { data } = await this.#forwardToAgent('expired-session-consult', { sessionId });

            return res.status(200).json({
                success: true,
                msg: data.msg,
                status: data.status
            });

        } catch (error) {
            return this.#handleError(res, error, 'Error in the Agent API Controller Module: Failed to consult the expired session');
        }
    }


    // Schedule delayed session closure (or close immediately on manual reset)
    async closureNotify(req, res) {

        try {

            const { activeSessionIds, immediate = false } = req.body;

            console.log(`Requesting Intelligence Agent to close sessions (immediate=${immediate}):`, activeSessionIds);

            if (Array.isArray(activeSessionIds)) {

                for (const sessionId of activeSessionIds) {

                    // Clear any existing grace-period timer for this session
                    if (pendingClosures.has(sessionId)) {
                        clearTimeout(pendingClosures.get(sessionId));
                        pendingClosures.delete(sessionId);
                    }

                    // Close immediately when explicitly triggered by user action (e.g., New Session button)
                    if (immediate) {
                        await this.#closeSessionOnAgent(sessionId);
                        continue;
                    }

                    // Otherwise, schedule permanent deletion after the grace period
                    const timeoutId = setTimeout(async () => {

                        try {
                            await this.#closeSessionOnAgent(sessionId);
                        } finally {
                            pendingClosures.delete(sessionId);
                        }
                    }, GRACE_PERIOD_MS);

                    pendingClosures.set(sessionId, timeoutId);
                }
            }

            return res.sendStatus(204);

        } catch (error) {
            return this.#handleError(res, error, 'Error in the Agent API Controller Module: Failed to notify the closure');
        }
    }


    // Cancel pending session closures when the user returns to the tab or reloads within the grace period
    async closureCancel(req, res) {

        try {

            const { activeSessionIds } = req.body;
            const cancelledIds = [];

            console.log('Requesting Intelligence Agent to CANCEL closure for sessions:', activeSessionIds);

            if (Array.isArray(activeSessionIds)) {

                for (const sessionId of activeSessionIds) {

                    if (pendingClosures.has(sessionId)) {

                        clearTimeout(pendingClosures.get(sessionId));
                        pendingClosures.delete(sessionId);
                        console.log(`Closure cancelled for session: ${sessionId}`);
                        cancelledIds.push(sessionId);
                    } else {

                        // Verify if the session is still alive on the backend even if no timer was found
                        try {

                            const { data } = await this.#forwardToAgent('expired-session-consult', { sessionId });
                            if (data.status !== 'expired') cancelledIds.push(sessionId);
                            
                        } catch {
                            // If verification fails, omit from cancelledIds so the client cleans it up
                        }
                    }
                }
            }

            return res.status(200).json({ cancelledIds });

        } catch (error) {

            return res.status(500).json({
                success: false,
                error: 'Failed to cancel session closure',
                details: error.message
            });
        }
    }


    // Retrieve formatted conversation history for client-side download
    async exportHistory(req, res) {

        try {

            const { sessionId } = req.body;
            const { data } = await this.#forwardToAgent('export-history', { sessionId });

            return res.status(200).json(data);

        } catch (error) {
            return this.#handleError(res, error, 'Error in the Agent API Controller Module: Failed to export history');
        }
    }


    // Private helper: send permanent closure request to the private AI agent service
    async #closeSessionOnAgent(sessionId) {

        try {

            await this.#forwardToAgent('closure-notify', { activeSessionIds: [sessionId] });
            console.log(`Session permanently closed on agent server: ${sessionId}`);

        } catch (err) {
            console.error(`Error closing session on agent server (${sessionId}):`, err.message);
        }
    }


    // Private helper: forward POST requests to PRIVATE_AGENT_URL and safely parse JSON responses
    async #forwardToAgent(endpoint, payload) {

        const response = await fetch(`${PRIVATE_AGENT_URL}/${endpoint}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        if (response.status === 204) return { data: {}, status: 204 };

        const contentType = response.headers.get('content-type') || '';
        if (!contentType.includes('application/json')) {
            const textError = await response.text();
            throw new Error(`Agent server returned non-JSON (${response.status}): ${textError.slice(0, 120)}`);
        }

        const data = await response.json();

        if (!response.ok) throw new Error(JSON.stringify(data));

        return { data, status: response.status };
    }


    // Private helper: standardize error parsing and HTTP 500 JSON responses
    #handleError(res, error, defaultErrorMessage) {

        const realDetail = error.cause ? error.cause.message : error.message;

        let errorTarget = defaultErrorMessage;
        let detailsTarget = realDetail;

        if (this.#isJsonValid(realDetail)) {
            const parsedJson = JSON.parse(realDetail);
            errorTarget = parsedJson.error || errorTarget;
            detailsTarget = parsedJson.details || parsedJson;
        }

        return res.status(500).json({
            success: false,
            error: errorTarget,
            details: detailsTarget
        });
    }


    // Private helper: check whether a string contains valid JSON object data
    #isJsonValid(str) {

        if (typeof str !== 'string') return false;

        try {
            
            const result = JSON.parse(str);
            return typeof result === 'object' && result !== null;
        } catch {
            return false;
        }
    }
}

module.exports = ApiIAgentController;