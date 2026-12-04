const PDFAnalyzerAIModel = require('../models/pdfanalyzerAIModel'); 

class PDFAnalyzerAIRepository { 
    constructor() {
        this.pdfanalyzerAIModel = new PDFAnalyzerAIModel();
    }
};

module.exports = PDFAnalyzerAIRepository;