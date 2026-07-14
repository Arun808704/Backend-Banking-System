require('dotenv').config();
const app = require('./src/app');
const connnectDB = require('./src/config/db')


connnectDB();

app.listen(3000,()=>{
    console.log("server is running on port 3000");
});

