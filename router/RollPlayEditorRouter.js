const RollPlayEditorController = require('../MVC/controllers/rollplayeditorController');

const express = require('express');
const router = express.Router();

const rollplayeditorController = new RollPlayEditorController();

router.get('/', rollplayeditorController.start);

module.exports = router;