const CharacterAIController = require('../MVC/controllers/characterAIController');

const express = require('express');
const router = express.Router();

const characterAIController = new CharacterAIController();

router.get('/', characterAIController.start);

module.exports = router;