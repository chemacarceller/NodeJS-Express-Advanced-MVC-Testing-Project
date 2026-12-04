const RollPlayEditorController = require('../MVC/controllers/rollplayeditorController');

const express = require('express');

// Create a modular and isolated router in Express
const router = express.Router();

const rollplayeditorController = new RollPlayEditorController();

// Manage the GET request to /users
router.get('/', rollplayeditorController.start);

module.exports = router;