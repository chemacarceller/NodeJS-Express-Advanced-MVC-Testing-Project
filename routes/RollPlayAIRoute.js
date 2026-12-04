const RollPlayAIController = require('../MVC/controllers/rollplayAIController');

const express = require('express');

// Create a modular and isolated router in Express
const router = express.Router();

const rollplayAIController = new RollPlayAIController();

// Manage the GET request to /users
router.get('/', rollplayAIController.start);

module.exports = router;