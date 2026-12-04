const RollPlayEditorRepository = require('../repositories/rollplayeditorRepository');

class RollPlayEditorService { 
    constructor() {
        this.rollplayeditorRepository = new RollPlayEditorRepository();
    }
};

module.exports = RollPlayEditorService;