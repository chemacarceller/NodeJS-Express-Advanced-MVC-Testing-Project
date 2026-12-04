const ImageAnalyzerAIController = require('../MVC/controllers/imageanalyzerAIController');

const express = require('express');

// Create a modular and isolated router in Express
const router = express.Router();

const imageanalyzerAIController = new ImageAnalyzerAIController();

// Manage the GET request to /users
router.get('/', imageanalyzerAIController.start);

module.exports = router;