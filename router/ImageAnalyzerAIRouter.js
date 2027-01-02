const ImageAnalyzerAIController = require('../MVC/controllers/imageanalyzerAIController');

const express = require('express');
const router = express.Router();

const imageanalyzerAIController = new ImageAnalyzerAIController();

router.get('/', imageanalyzerAIController.start);

module.exports = router;