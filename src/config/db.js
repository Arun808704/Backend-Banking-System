const mongoose = require('mongoose');

async function connnectDB() {
    await mongoose.connect(process.env.MONGO_URI)
        .then(()=>{
            console.log("connected to DB");
        })
        .catch((err)=>{
            console.log("Error  connecting to DB");
            process.exit(1);
        })
}

module.exports = connnectDB;