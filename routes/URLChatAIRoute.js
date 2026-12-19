const URLChatAIController = require('../MVC/controllers/urlchatAIController');

const express = require('express');
const router = express.Router();

const urlchatAIController = new URLChatAIController();

router.get('/', urlchatAIController.start); 

module.exports = router;