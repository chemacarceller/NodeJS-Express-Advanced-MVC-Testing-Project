const RollPlayAIModel = require('../models/rollplayAIModel'); 

class RollPlayAIRepository { 
    constructor() {
        this.rollplayAIModel = new RollPlayAIModel();
    }
};

module.exports = RollPlayAIRepository;