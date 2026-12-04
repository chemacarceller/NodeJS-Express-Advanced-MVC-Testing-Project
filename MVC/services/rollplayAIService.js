const RollPlayAIRepository = require('../repositories/rollplayAIRepository');

class RollPlayAIService { 
    constructor() {
        this.rollplayAIRepository = new RollPlayAIRepository();
    }
};

module.exports = RollPlayAIService;