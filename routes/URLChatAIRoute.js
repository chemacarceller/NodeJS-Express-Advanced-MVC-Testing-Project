const URLChatAIController = require('../MVC/controllers/urlchatAIController');

const express = require('express');

// Create a modular and isolated router in Express
const router = express.Router();

const urlchatAIController = new URLChatAIController();

// Manage the GET request to /users
router.get('/', urlchatAIController.start); 

module.exports = router;