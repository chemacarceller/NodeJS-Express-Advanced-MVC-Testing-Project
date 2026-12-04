const PDFAnalyzerAIController = require('../MVC/controllers/pdfanalyzerAIController');

const express = require('express');

// Create a modular and isolated router in Express
const router = express.Router();

const pdfanalyzerAIController = new PDFAnalyzerAIController();

// Manage the GET request to /users
router.get('/', pdfanalyzerAIController.start);

module.exports = router;