const ImageAnalyzerAIModel = require('../models/imageanalyzerAIModel'); 

class ImageAnalyzerAIRepository { 
    constructor() {
        this.imageanalyzerAIModel = new ImageAnalyzerAIModel();
    }
};

module.exports = ImageAnalyzerAIRepository;