const PDFAnalyzerAIController = require('../MVC/controllers/pdfanalyzerAIController');

const express = require('express');
const router = express.Router();

const pdfanalyzerAIController = new PDFAnalyzerAIController();

router.get('/', pdfanalyzerAIController.start);

module.exports = router;