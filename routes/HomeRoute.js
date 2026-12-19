const HomeController = require('../MVC/controllers/homeController');

const express = require('express');
const router = express.Router();

const homeController = new HomeController();

router.get('/', homeController.start); 

module.exports = router;