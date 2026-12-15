const URLChatAIRepository = require('../repositories/urlchatAIRepository');

class URLChatAIService { 
    constructor() {
        this.urlchatAIRepository = new URLChatAIRepository();
    }
};

module.exports = URLChatAIService;