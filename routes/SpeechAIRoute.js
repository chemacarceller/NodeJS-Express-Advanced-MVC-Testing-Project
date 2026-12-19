const SpeechAIController = require('../MVC/controllers/speechAIController');

const express = require('express');
const router = express.Router();

const speechAIController = new SpeechAIController();

router.get('/', speechAIController.start); 

module.exports = router;