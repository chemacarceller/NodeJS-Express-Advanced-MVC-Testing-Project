const ApiController = require('../MVC/controllers/apiController');

const express = require('express');
const router = express.Router();

const apiController = new ApiController();

router.get('/users', (req, res) => apiController.getUsers(req, res));
router.post('/reproduce', (req, res) => apiController.reproduce(req, res));

module.exports = router;