const LightBulbAIController = require('../MVC/controllers/lightbulbAIController');

const express = require('express');
const router = express.Router();

const lightbulbAIController = new LightBulbAIController();

router.get('/', lightbulbAIController.start);

module.exports = router;