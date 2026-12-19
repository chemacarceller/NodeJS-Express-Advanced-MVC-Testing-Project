const TranslatorAIController = require('../MVC/controllers/translatorAIController');

const express = require('express');
const router = express.Router();

const translatorAIController = new TranslatorAIController();

router.get('/', translatorAIController.start); 

module.exports = router;