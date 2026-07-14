const transactionModel = require('../models/transaction.model');
const ledgerModel = require('../models/ledger.model');
const accountModel = require('../models/account.model');
const emailServices = require('../services/email.service');
const mongoose = require('mongoose');
const userModel = require('../models/user.model');


/*
 * THE 10-STEP TRANSFER FLOW:
 * 1. Validate request
 * 2. Validate idempotency key
 * 3. Check account status
 * 4. Derive sender balance from ledger
 * 5. Create transaction (PENDING)
 * 6. Create DEBIT ledger entry
 * 7. Create CREDIT ledger entry
 * 8. Mark transaction COMPLETED
 * 9. Commit MongoDB session
 * 10. Send email notification
 */

async function createTransaction(req,res){
    
    const {fromAccount,toAccount,amount,idempotencyKey} = req.body; 


    // 1. Validate request
    if(!fromAccount || !toAccount || !amount || !idempotencyKey){
        return res.status.json({
            message:"fromAccount , toAccount , amount , idempotencyKey"
        })
    }

    const fromUserAccount = await accountModel.findOne({
        _id:fromAccount
    })
    const toUserAccount = await accountModel.findOne({
        _id:toAccount
    })

    if(!fromUserAccount || !toUserAccount){
        return res.status.json({
            message:"Invalid fromAccount or toAccount",
        })
    }

    // 2. Validate idempotency key

    const isTransactionAlreadyExists = await transactionModel.findOne({
        idempotencyKey:idempotencyKey
    })

    if(isTransactionAlreadyExists){

        if(isTransactionAlreadyExists.status === 'COMPLETED'){
            return res.status(200).json({
                message:"transaction completed successfully",
                transaction:isTransactionAlreadyExists,
            })
        }

        if(isTransactionAlreadyExists.status === 'PENDING'){
            return res.status(200).json({
                message:"transaction still processing",
            })
        }

        if(isTransactionAlreadyExists.status === 'FAILED'){
            return res.status(500).json({
                message:"transaction is failed , retry",
            })
        }

        if(isTransactionAlreadyExists.status === 'REVERSED'){
            return res.status(500).json({
                message:"transaction is reversed , retry",
            })
        }
    }

    // 3. Check account status
    if(fromUserAccount.status !== 'ACTIVE' || toUserAccount.status !== "ACTIVE"){
        return res.status(500).json({
            message:"Both fromAccount and toAccount must be active to process transaction"
        })
    }

    // 4.Derive sender balance from ledger

    const balance = await fromUserAccount.getBalance();

    if(balance < amount){
        return res.status(400).json({
            message:`Insufficent Balance.Current Balance ${balance}. Requested amount is this ${amount}`
        })
    }

    //  5. Create transaction (PENDING)
    // step 5 , 6 , 7 , 8 all are done together , if anyone is fails then all are rollback
    // for this we are use session provided by mongoDB
    let transaction;
    try{
        const session = await mongoose.startSession();
        session.startTransaction();

        transaction = (await transactionModel.create([{
            fromAccount,
            toAccount,
            amount,
            idempotencyKey,
            status:"PENDING",
        }],{session}))[0]

        // 6. Create DEBIT ledger entry
        const debitLedgerEntry = await ledgerModel.create([{
            account:fromAccount,
            amount:amount,
            transaction:transaction._id,
            type:"DEBIT"
        }],{session});

        await (()=>{
            return new Promise((resolve)=> setTimeout(resolve,15*1000));
        })();

        // 7. Create CREDIT ledger entry
        const creditLedgerEntry = await ledgerModel.create([{
            account:toAccount,
            amount:amount,
            transaction:transaction._id,
            type:"CREDIT"
        }],{session});

        // 8. Mark transaction COMPLETED
        await transactionModel.findOneAndUpdate(
            {_id:transaction._id},
            {status:"COMPLETED"},
            {session}
        )

        // 9. Commit MongoDB session
        await session.commitTransaction();
        session.endSession();

    }
    catch(err){
        await transactionModel.findOneAndUpdate(
            {idempotencyKey:idempotencyKey},
            {status:"FAILED"}
        )

        return res.status(500).json({
            message:"Transaction pending due to some issue, Please retry after some time",
        })
    }

    await emailServices.sendTransactionEmail(req.user.email,req.user.name,amount,toAccount);

    return res.status(201).json({
        message:"Transaction completed successfully",
        transaction:transaction,
    })

}

async function createInitialFundsTransaction(req,res){

    const {toAccount,amount,idempotencyKey} = req.body;

    if(!toAccount || !amount || ! idempotencyKey){
        return res.status(400).json({
            message:"toAccount , amount , idempotencyKey must be required"
        })
    }

    const toUserAccount = await accountModel.findOne({
        _id:toAccount
    })

    if(!toUserAccount){
        return res.status(400).json({
            message:"Invalid Account"
        })
    }

    const fromUserAccount = await accountModel.findOne({
        user:req.user._id
    });

    console.log("req.user =", req.user);
    console.log("req.user._id =", req.user?._id);

    if(!fromUserAccount){
        return res.status(400).json({
            message:"System user account not found", 
        })
    }

    const session = await mongoose.startSession();
    session.startTransaction();

    const transaction = new transactionModel({
        fromAccount:fromUserAccount._id,
        toAccount,
        amount,
        idempotencyKey,
        status:"PENDING",
    })

    // 6. Create DEBIT ledger entry
    const debitLedgerEntry = await ledgerModel.create([{
        account:fromUserAccount._id,
        amount:amount,
        transaction:transaction._id,
        type:"DEBIT"
    }],{session});

    // 7. Create CREDIT ledger entry
    const creditLedgerEntry = await ledgerModel.create([{
        account:toAccount,
        amount:amount,
        transaction:transaction._id,
        type:"CREDIT"
    }],{session});

    // 8. Mark transaction COMPLETED
    transaction.status = "COMPLETED";
    await transaction.save({session});

    // 9. Commit MongoDB session
    await session.commitTransaction();
    session.endSession();

    // 10. Send email notification

    await emailServices.sendTransactionEmail(req.user.email,req.user.name,amount,toAccount);

    return res.status(201).json({
        message:"initial funds transaction completed",
        transaction:transaction,
    })
}

module.exports = {
    createTransaction,
    createInitialFundsTransaction
}