const ImageAnalyzerAIRepository = require('../repositories/imageanalyzerAIRepository');

class ImageAnalyzerAIService { 
    constructor() {
        this.imageanalyzerAIRepository = new ImageAnalyzerAIRepository();
    }
};

module.exports = ImageAnalyzerAIService;