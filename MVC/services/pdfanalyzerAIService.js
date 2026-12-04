const PDFAnalyzerAIRepository = require('../repositories/pdfanalyzerAIRepository');

class PDFAnalyzerAIService { 
    constructor() {
        this.pdfanalyzerAIRepository = new PDFAnalyzerAIRepository();
    }
};

module.exports = PDFAnalyzerAIService;