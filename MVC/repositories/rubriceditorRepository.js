const RubricEditorModel = require('../models/rubriceditorModel'); 

class RubricEditorRepository { 
    constructor() {
        this.rubriceditorModel = new RubricEditorModel();
    }
};

module.exports = RubricEditorRepository;