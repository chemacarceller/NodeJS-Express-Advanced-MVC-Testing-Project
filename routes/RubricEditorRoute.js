const RubricEditorController = require('../MVC/controllers/rubriceditorController');

const express = require('express');

// Create a modular and isolated router in Express
const router = express.Router();

const rubriceditorController = new RubricEditorController();

// Manage the GET request to /users
router.get('/', rubriceditorController.start);

module.exports = router;