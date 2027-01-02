const RubricEditorController = require('../MVC/controllers/rubriceditorController');

const express = require('express');
const router = express.Router();

const rubriceditorController = new RubricEditorController();

router.get('/', rubriceditorController.start);

module.exports = router;