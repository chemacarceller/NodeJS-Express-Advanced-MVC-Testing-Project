const express = require('express');
const router = express.Router();

const usersRouter = require('./UserRoute');
router.use('/users', usersRouter); 

const speechAIRouter = require('./SpeechAIRoute');
router.use('/speechAI', speechAIRouter); 

const translatorAIRouter = require('./TranslatorAIRoute');
router.use('/translatorAI', translatorAIRouter); 

const rollplayeditorRouter = require('./RollPlayEditorRoute');
router.use('/rollplayeditor', rollplayeditorRouter); 

const rubriceditorRouter = require('./RubricEditorRoute');
router.use('/rubriceditor', rubriceditorRouter); 

const rollplayAIRouter = require('./RollPlayAIRoute');
router.use('/rollplayAI', rollplayAIRouter); 

const rubricAIRouter = require('./RubricAIRoute');
router.use('/rubricAI', rubricAIRouter);

const audioanalyzerAIRouter = require('./AudioAnalyzerAIRoute');
router.use('/audioanalyzerAI', audioanalyzerAIRouter); 

const pdfanalyzerAIRouter = require('./PDFAnalyzerAIRoute');
router.use('/pdfanalyzerAI', pdfanalyzerAIRouter); 

const imageanalyzerAIRouter = require('./ImageAnalyzerAIRoute');
router.use('/imageanalyzerAI', imageanalyzerAIRouter); 

const characterAIRouter = require('./CharacterAIRoute');
router.use('/characterAI', characterAIRouter);

const lightbulbAIRouter = require('./LightBulbAIRoute');
router.use('/lightbulbAI', lightbulbAIRouter);

const urlchatAIRouter = require('./URLChatAIRoute');
router.use('/urlchatAI', urlchatAIRouter);

const homeRouter = require('./HomeRoute');
router.use('/', homeRouter);

module.exports = router;