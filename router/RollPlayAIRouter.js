const RollPlayAIController = require('../MVC/controllers/rollplayAIController');

const express = require('express');
const router = express.Router();

const rollplayAIController = new RollPlayAIController();

router.get('/', rollplayAIController.start);

module.exports = router;