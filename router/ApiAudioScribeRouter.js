const ApiAudioScribeController = require('../MVC/controllers/apiAudioScribeController');
const express = require('express');
const router = express.Router();

const apiAudioScribeController = new ApiAudioScribeController();

router.post('/upload-audio', (req, res) => apiAudioScribeController.uploadAudioFile(req, res));
router.post('/transcribe', (req, res) => apiAudioScribeController.transcribe(req, res));
router.get('/status/:jobId?', (req, res) => apiAudioScribeController.getStatus(req, res));
router.post('/abort', (req, res) => apiAudioScribeController.abortTranscription(req, res));

module.exports = router;
