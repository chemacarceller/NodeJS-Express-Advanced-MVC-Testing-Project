const express = require('express');
const cors = require('cors');
const path = require('path');
const expressLayouts = require('express-ejs-layouts');

const WebRouter = require('./router/WebRouter');
const ApiRouter = require('./router/ApiRouter');

const app = express();
app.locals.title = 'My Testing Web Site';

// EJS template engine and layout configuration
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'MVC', 'views'));
app.set('layout extractStyles', true);
app.set('view cache', false);

// Body parsers (JSON and URL-encoded forms)
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// CORS configuration
const THIS_HOST = process.env.THIS_HOST || '127.0.0.1';
const THIS_PORT = process.env.THIS_PORT || '4501';
const THIS_URL = `http://${THIS_HOST}:${THIS_PORT}`;

const allowedOrigins = [...new Set([
    `http://localhost:${THIS_PORT}`,
    `http://127.0.0.1:${THIS_PORT}`,
    THIS_URL
])];

app.use(cors({
    origin: allowedOrigins,
    methods: ['GET', 'POST', 'PUT', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization']
}));

// Application route prefixes
const APP_PREFIXES = [
    '/audioanalyzerAI',
    '/characterAI',
    '/imageanalyzerAI',
    '/lightbulbAI',
    '/pdfanalyzerAI',
    '/rollplayAI',
    '/rollplayeditor',
    '/rubricAI',
    '/rubriceditor',
    '/speechAI',
    '/translatorAI',
    '/urlchatAI',
    '/users',
    '/home'
];

// Serve static files from 'public' at root and under each app prefix
const publicDir = path.join(__dirname, 'public');
app.use(express.static(publicDir));
APP_PREFIXES.forEach((prefix) => {
    app.use(prefix, express.static(publicDir));
});

// Expose Three.js library from node_modules
app.use('/three', express.static(path.join(__dirname, 'node_modules/three')));

// Expose server-side configuration variables to all EJS templates via res.locals
app.use((req, res, next) => {
    res.locals.F5_CLOSE_SESSION = process.env.F5_CLOSE_SESSION !== 'false';
    res.locals.EXPIRED_SESSION_CLIENT_CHECK_TIMEOUT = process.env.EXPIRED_SESSION_CLIENT_CHECK_TIMEOUT;
    next();
});

// Enable EJS layouts
app.use(expressLayouts);

// Mount web page routes
app.use('/', WebRouter);

// Mount API routes both at root '/api' (used by layout.ejs/layout.js) and under each app prefix (used by iAgent.js)
app.use('/api', ApiRouter);
APP_PREFIXES.forEach((prefix) => {
    app.use(`${prefix}/api`, ApiRouter);
});

// Silence automatic browser favicon requests
app.get('/favicon.ico', (req, res) => res.status(204).end());

// Route to display forced error messages (Express already decodes req.query.msg)
app.get('/force-error', (req, res, next) => {
    const finalMessage = req.query.msg || 'Oops! This is an error triggered for testing purposes.';
    return next(new Error(finalMessage));
});

/* --- Error Handling Middlewares (Must remain at the end) --- */

// 404 Not Found handler
app.use((req, res, next) => {
    res.status(404).render('error', {
        title: 'Error 404',
        errorCode: 404,
        message: "We're sorry, the page you are looking for does not exist."
    });
});

// 500 Internal Server Error handler
app.use((err, req, res, next) => {
    res.status(500).render('error', {
        title: 'Error 500',
        errorCode: 500,
        message: err.message || 'There was an internal server problem. Please try again later.',
        layout: 'layout'
    });
});

module.exports = app;