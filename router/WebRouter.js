const express = require('express');
const router = express.Router();

const usersRouter = require('./UserRouter');
router.use('/users', usersRouter); 

const speechAIRouter = require('./SpeechAIRouter');
router.use('/speechAI', speechAIRouter); 

const translatorAIRouter = require('./TranslatorAIRouter');
router.use('/translatorAI', translatorAIRouter); 

const rollplayeditorRouter = require('./RollPlayEditorRouter');
router.use('/rollplayeditor', rollplayeditorRouter); 

const rubriceditorRouter = require('./RubricEditorRouter');
router.use('/rubriceditor', rubriceditorRouter); 

const rollplayAIRouter = require('./RollPlayAIRouter');
router.use('/rollplayAI', rollplayAIRouter); 

const rubricAIRouter = require('./RubricAIRouter');
router.use('/rubricAI', rubricAIRouter);

const audioanalyzerAIRouter = require('./AudioAnalyzerAIRouter');
router.use('/audioanalyzerAI', audioanalyzerAIRouter); 

const pdfanalyzerAIRouter = require('./PDFAnalyzerAIRouter');
router.use('/pdfanalyzerAI', pdfanalyzerAIRouter); 

const imageanalyzerAIRouter = require('./ImageAnalyzerAIRouter');
router.use('/imageanalyzerAI', imageanalyzerAIRouter); 

const characterAIRouter = require('./CharacterAIRouter');
router.use('/characterAI', characterAIRouter);

const lightbulbAIRouter = require('./LightBulbAIRouter');
router.use('/lightbulbAI', lightbulbAIRouter);

const urlchatAIRouter = require('./URLChatAIRouter');
router.use('/urlchatAI', urlchatAIRouter);

const homeRouter = require('./HomeRouter');
router.use('/', homeRouter);

// When an application is extracted, it will be accessible from the endpoint itself or from /
// Note, however, that all access to /api takes place via the endpoint

module.exports = router;