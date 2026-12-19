const RubricAIController = require('../MVC/controllers/rubricAIController');

const express = require('express');
const router = express.Router();

const rubricAIController = new RubricAIController();

router.get('/', rubricAIController.start);

module.exports = router;