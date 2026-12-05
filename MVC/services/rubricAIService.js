const RubricAIRepository = require('../repositories/rubricAIRepository');

class RubricAIService { 
    constructor() {
        this.rubricAIRepository = new RubricAIRepository();
    }
};

module.exports = RubricAIService;