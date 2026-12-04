const RollPlayEditorModel = require('../models/rollplayeditorModel'); 

class RollPlayEditorRepository { 
    constructor() {
        this.rollplayeditorModel = new RollPlayEditorModel();
    }
};

module.exports = RollPlayEditorRepository;