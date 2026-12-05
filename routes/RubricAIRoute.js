const RubricAIController = require('../MVC/controllers/rubricAIController');

const express = require('express');

// Create a modular and isolated router in Express
const router = express.Router();

const rubricAIController = new RubricAIController();

// Manage the GET request to /users
router.get('/', rubricAIController.start);

module.exports = router;