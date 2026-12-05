const RubricAIModel = require('../models/rubricAIModel'); 

class RubricAIRepository { 
    constructor() {
        this.rubricAIModel = new RubricAIModel();
    }
};

module.exports = RubricAIRepository;