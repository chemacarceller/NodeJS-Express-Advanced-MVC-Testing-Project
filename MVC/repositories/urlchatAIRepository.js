const URLChatAIModel = require('../models/urlchatAIModel'); 

class URLChatAIRepository { 
    constructor() {
        this.urlchatAIModel = new URLChatAIModel();
    }
};

module.exports = URLChatAIRepository;