const RubricEditorRepository = require('../repositories/rubriceditorRepository');

class RubricEditorService { 
    constructor() {
        this.rubriceditorRepository = new RubricEditorRepository();
    }
};

module.exports = RubricEditorService;