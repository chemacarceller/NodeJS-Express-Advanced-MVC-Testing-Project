const express = require('express');
const ApiIAgentController = require('../MVC/controllers/apiIAgentController');

const router = express.Router();
const apiIAgentController = new ApiIAgentController();

// Agent lifecycle and messaging routes
router.post('/init-agent', (req, res) => apiIAgentController.initAgent(req, res));
router.post('/send-message', (req, res) => apiIAgentController.sendMessage(req, res));
router.post('/create-custom-model', (req, res) => apiIAgentController.createCustomModel(req, res));
router.post('/fix-model-system', (req, res) => apiIAgentController.fixModelSystem(req, res));

// Session expiration and tab-closure grace period routes
router.post('/expired-session-consult', (req, res) => apiIAgentController.expiredSessionConsult(req, res));
router.post('/closure-cancel', (req, res) => apiIAgentController.closureCancel(req, res));
router.post('/closure-notify', (req, res) => apiIAgentController.closureNotify(req, res));

// Conversation history export route
router.post('/export-history', (req, res) => apiIAgentController.exportHistory(req, res));

module.exports = router;